from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import tempfile
import threading
import time
import traceback
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field


@dataclass
class ServerConfig:
    host: str = "0.0.0.0"
    port: int = 8790
    device: str = "cuda"
    cache_dir: str | None = None
    voxcpm_src: str | None = None
    voxcpm_model: str = "openbmb/VoxCPM2"
    whisper_model: str = "small"
    whisper_compute_type: str = "float16"
    local_files_only: bool = False
    load_asr_on_start: bool = False
    load_tts_on_start: bool = False
    no_denoiser: bool = True
    no_optimize: bool = True
    api_token: str | None = None


class TtsRequest(BaseModel):
    text: str = Field(min_length=1)
    cfg_value: float = 2.0
    inference_timesteps: int = 10
    normalize: bool = False
    reference_wav_path: str | None = None
    prompt_wav_path: str | None = None
    prompt_text: str | None = None
    reference_audio_b64: str | None = None
    prompt_audio_b64: str | None = None
    retry_badcase: bool = False


class VoiceShellGpuState:
    def __init__(self, config: ServerConfig) -> None:
        self.config = config
        self.asr_model: Any | None = None
        self.tts_model: Any | None = None
        self.asr_lock = threading.Lock()
        self.tts_lock = threading.Lock()

    def get_asr_model(self) -> Any:
        with self.asr_lock:
            if self.asr_model is None:
                from faster_whisper import WhisperModel

                self.asr_model = WhisperModel(
                    self.config.whisper_model,
                    device=self.config.device,
                    compute_type=self.config.whisper_compute_type,
                    download_root=self.config.cache_dir,
                )
            return self.asr_model

    def get_tts_model(self) -> Any:
        with self.tts_lock:
            if self.tts_model is None:
                self._prepare_voxcpm_import()
                from voxcpm import VoxCPM

                self.tts_model = VoxCPM.from_pretrained(
                    hf_model_id=self.config.voxcpm_model,
                    load_denoiser=not self.config.no_denoiser,
                    cache_dir=self.config.cache_dir,
                    local_files_only=self.config.local_files_only,
                    optimize=not self.config.no_optimize,
                    device=self.config.device,
                )
            return self.tts_model

    def _prepare_voxcpm_import(self) -> None:
        candidates: list[Path] = []
        if self.config.voxcpm_src:
            candidates.append(Path(self.config.voxcpm_src))
        env_src = os.environ.get("VOXCPM_SRC")
        if env_src:
            candidates.append(Path(env_src))
        candidates.extend(
            [
                Path.cwd() / "VoxCPM" / "src",
                Path.cwd().parent / "VoxCPM" / "src",
                Path.home() / "VoxCPM" / "src",
                Path("/workspace/VoxCPM/src"),
            ]
        )
        for candidate in candidates:
            if (candidate / "voxcpm").exists():
                sys.path.insert(0, str(candidate))
                return


state: VoiceShellGpuState | None = None
app = FastAPI(title="VoiceShell GPU Inference Server", version="0.1")
MAX_WS_AUDIO_BYTES = 50 * 1024 * 1024


def get_state() -> VoiceShellGpuState:
    if state is None:
        raise RuntimeError("server state has not been initialized")
    return state


def torch_status() -> dict[str, Any]:
    try:
        import torch

        cuda_available = bool(torch.cuda.is_available())
        return {
            "torch": str(torch.__version__),
            "cuda_available": cuda_available,
            "cuda_device": torch.cuda.get_device_name(0) if cuda_available else None,
            "cuda_allocated_mb": round(torch.cuda.memory_allocated(0) / 1024 / 1024, 1)
            if cuda_available
            else None,
            "cuda_reserved_mb": round(torch.cuda.memory_reserved(0) / 1024 / 1024, 1)
            if cuda_available
            else None,
        }
    except Exception as exc:
        return {"torch_error": str(exc)}


@app.middleware("http")
async def require_service_token(request: Request, call_next):
    s = get_state()
    expected = s.config.api_token
    if expected:
        auth = request.headers.get("authorization", "")
        bearer = auth.removeprefix("Bearer").strip() if auth.lower().startswith("bearer") else ""
        received = request.headers.get("x-voiceshell-token") or bearer
        if received != expected:
            return JSONResponse({"error": "unauthorized"}, status_code=401)
    return await call_next(request)


@app.get("/health")
def health() -> dict[str, Any]:
    s = get_state()
    return {
        "ok": True,
        "device": s.config.device,
        "whisper_model": s.config.whisper_model,
        "voxcpm_model": s.config.voxcpm_model,
        "asr_loaded": s.asr_model is not None,
        "tts_loaded": s.tts_model is not None,
        "torch": torch_status(),
    }


@app.post("/warmup")
def warmup(load_asr: bool = True, load_tts: bool = True) -> dict[str, Any]:
    s = get_state()
    started = time.perf_counter()
    if load_asr:
        s.get_asr_model()
    if load_tts:
        s.get_tts_model()
    return {"ok": True, "elapsed_sec": round(time.perf_counter() - started, 3), **health()}


@app.post("/asr")
async def asr(
    audio: UploadFile = File(...),
    language: str | None = Form("zh"),
    initial_prompt: str | None = Form(None),
    vad_filter: bool = Form(True),
    beam_size: int = Form(5),
) -> JSONResponse:
    started = time.perf_counter()
    suffix = Path(audio.filename or "audio.wav").suffix or ".wav"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await audio.read())
        tmp_path = tmp.name
    try:
        payload = transcribe_path(
            tmp_path,
            language=language or None,
            beam_size=beam_size,
            vad_filter=vad_filter,
            initial_prompt=initial_prompt,
            started=started,
        )
        return JSONResponse(payload)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def transcribe_path(
    audio_path: str,
    *,
    language: str | None = "zh",
    initial_prompt: str | None = None,
    vad_filter: bool = True,
    beam_size: int = 5,
    started: float | None = None,
) -> dict[str, Any]:
    s = get_state()
    started = started or time.perf_counter()
    model = s.get_asr_model()
    segments, info = model.transcribe(
        audio_path,
        language=language or None,
        task="transcribe",
        beam_size=beam_size,
        vad_filter=vad_filter,
        initial_prompt=initial_prompt,
    )
    segment_items = [
        {"start": seg.start, "end": seg.end, "text": seg.text}
        for seg in segments
    ]
    text = "".join(item["text"] for item in segment_items).strip()
    return {
        "text": text,
        "language": getattr(info, "language", language),
        "duration": getattr(info, "duration", None),
        "segments": segment_items,
        "elapsed_sec": round(time.perf_counter() - started, 3),
    }


def websocket_token(websocket: WebSocket) -> str:
    auth = websocket.headers.get("authorization", "")
    bearer = auth.removeprefix("Bearer").strip() if auth.lower().startswith("bearer") else ""
    return websocket.headers.get("x-voiceshell-token") or websocket.query_params.get("token") or bearer


@app.websocket("/asr/ws")
async def asr_ws(websocket: WebSocket) -> None:
    s = get_state()
    expected = s.config.api_token
    if expected and websocket_token(websocket) != expected:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    started = time.perf_counter()
    sample_rate = 16000
    language: str | None = "zh"
    initial_prompt: str | None = None
    vad_filter = True
    beam_size = 5
    chunks: list[bytes] = []
    total_bytes = 0

    await websocket.send_json({"type": "ready", "sample_rate": sample_rate})
    try:
        while True:
            message = await websocket.receive()
            if message.get("type") == "websocket.disconnect":
                return

            audio_bytes = message.get("bytes")
            if audio_bytes:
                chunks.append(audio_bytes)
                total_bytes += len(audio_bytes)
                if total_bytes > MAX_WS_AUDIO_BYTES:
                    await websocket.send_json({"type": "error", "error": "audio stream is too large"})
                    await websocket.close(code=1009)
                    return
                continue

            text = message.get("text")
            if not text:
                continue

            try:
                event = json.loads(text)
            except json.JSONDecodeError:
                await websocket.send_json({"type": "error", "error": "invalid JSON control message"})
                continue

            event_type = event.get("type")
            if event_type == "start":
                sample_rate = int(event.get("sample_rate") or sample_rate)
                language = event.get("language", language)
                initial_prompt = event.get("initial_prompt") or initial_prompt
                vad_filter = bool(event.get("vad_filter", vad_filter))
                beam_size = int(event.get("beam_size") or beam_size)
                await websocket.send_json({"type": "ready", "sample_rate": sample_rate})
            elif event_type in {"end", "finalize"}:
                break
    except WebSocketDisconnect:
        return

    if not chunks:
        await websocket.send_json({"type": "final", "text": "", "message": "No audio detected"})
        await websocket.close()
        return

    tmp_path: str | None = None
    try:
        pcm = np.frombuffer(b"".join(chunks), dtype=np.int16)
        if pcm.size == 0:
            await websocket.send_json({"type": "final", "text": "", "message": "No audio detected"})
            await websocket.close()
            return

        audio = pcm.astype(np.float32) / 32768.0
        with tempfile.NamedTemporaryFile(delete=False, suffix=".wav") as tmp:
            tmp_path = tmp.name
        sf.write(tmp_path, audio, sample_rate, format="WAV", subtype="PCM_16")
        payload = transcribe_path(
            tmp_path,
            language=language,
            initial_prompt=initial_prompt,
            vad_filter=vad_filter,
            beam_size=beam_size,
            started=started,
        )
        await websocket.send_json({"type": "final", **payload, "audio_bytes": total_bytes})
        await websocket.close()
    except Exception as exc:
        tb = traceback.format_exc()
        print(tb, flush=True)
        await websocket.send_json(
            {
                "type": "error",
                "error": type(exc).__name__,
                "message": str(exc),
                "traceback": tb,
                "elapsed_sec": round(time.perf_counter() - started, 3),
            }
        )
        await websocket.close(code=1011)
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def write_temp_audio_from_b64(data: str | None, suffix: str = ".wav") -> str | None:
    if not data:
        return None
    raw = base64.b64decode(data)
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(raw)
        return tmp.name


@app.post("/tts")
def tts(req: TtsRequest) -> Response:
    if bool(req.prompt_wav_path or req.prompt_audio_b64) != bool(req.prompt_text):
        raise HTTPException(status_code=400, detail="prompt audio and prompt_text must be provided together")

    s = get_state()
    temp_paths: list[str] = []
    started = time.perf_counter()
    try:
        reference_path = req.reference_wav_path
        prompt_path = req.prompt_wav_path
        b64_ref = write_temp_audio_from_b64(req.reference_audio_b64)
        b64_prompt = write_temp_audio_from_b64(req.prompt_audio_b64)
        if b64_ref:
            temp_paths.append(b64_ref)
            reference_path = b64_ref
        if b64_prompt:
            temp_paths.append(b64_prompt)
            prompt_path = b64_prompt

        model = s.get_tts_model()
        with s.tts_lock:
            wav = model.generate(
                text=req.text,
                prompt_wav_path=prompt_path,
                prompt_text=req.prompt_text,
                reference_wav_path=reference_path,
                cfg_value=req.cfg_value,
                inference_timesteps=req.inference_timesteps,
                normalize=req.normalize,
                denoise=False,
                retry_badcase=req.retry_badcase,
            )
        sample_rate = int(model.tts_model.sample_rate)
        audio = np.asarray(wav, dtype=np.float32).reshape(-1)
        buf = io.BytesIO()
        sf.write(buf, np.clip(audio, -1.0, 1.0), sample_rate, format="WAV", subtype="PCM_16")
        elapsed = time.perf_counter() - started
        return Response(
            content=buf.getvalue(),
            media_type="audio/wav",
            headers={
                "X-VoiceShell-Sample-Rate": str(sample_rate),
                "X-VoiceShell-Elapsed-Sec": f"{elapsed:.3f}",
                "X-VoiceShell-Text-B64": base64.b64encode(req.text.encode("utf-8")).decode("ascii"),
            },
        )
    except Exception as exc:
        tb = traceback.format_exc()
        print(tb, flush=True)
        return JSONResponse(
            {
                "error": type(exc).__name__,
                "message": str(exc),
                "traceback": tb,
                "elapsed_sec": round(time.perf_counter() - started, 3),
            },
            status_code=500,
        )
    finally:
        for path in temp_paths:
            try:
                os.unlink(path)
            except OSError:
                pass


def parse_args() -> ServerConfig:
    parser = argparse.ArgumentParser(description="VoiceShell GPU server for faster-whisper + VoxCPM.")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--device", default="cuda")
    parser.add_argument("--cache-dir")
    parser.add_argument("--voxcpm-src", help="Path to VoxCPM/src on the server.")
    parser.add_argument("--voxcpm-model", default="openbmb/VoxCPM2")
    parser.add_argument("--whisper-model", default="small")
    parser.add_argument("--whisper-compute-type", default="float16")
    parser.add_argument("--local-files-only", action="store_true")
    parser.add_argument("--load-asr-on-start", action="store_true")
    parser.add_argument("--load-tts-on-start", action="store_true")
    parser.add_argument("--enable-denoiser", dest="no_denoiser", action="store_false")
    parser.add_argument("--no-denoiser", dest="no_denoiser", action="store_true", default=True)
    parser.add_argument("--enable-optimize", dest="no_optimize", action="store_false")
    parser.add_argument("--no-optimize", dest="no_optimize", action="store_true", default=True)
    parser.add_argument(
        "--api-token",
        default=os.environ.get("VOICESHELL_API_TOKEN"),
        help="Optional service token. Clients send Authorization: Bearer <token>.",
    )
    args = parser.parse_args()
    return ServerConfig(**vars(args))


def main() -> None:
    global state

    config = parse_args()
    state = VoiceShellGpuState(config)
    print(json.dumps({"event": "starting", **config.__dict__}, ensure_ascii=False), flush=True)

    if config.load_asr_on_start:
        print(json.dumps({"event": "loading_asr", "model": config.whisper_model}), flush=True)
        state.get_asr_model()
    if config.load_tts_on_start:
        print(json.dumps({"event": "loading_tts", "model": config.voxcpm_model}), flush=True)
        state.get_tts_model()

    import uvicorn

    uvicorn.run(app, host=config.host, port=config.port)


if __name__ == "__main__":
    main()
