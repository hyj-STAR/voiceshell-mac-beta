import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path


def optional_audio_modules():
    import numpy as np
    import sounddevice as sd
    import soundfile as sf

    return np, sd, sf


def headers(token: str | None) -> dict[str, str]:
    if not token:
        return {}
    return {"Authorization": f"Bearer {token}"}


def post_json(url: str, payload: dict, request_headers: dict[str, str], timeout: float):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={**request_headers, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return response.status, response.headers, response.read()
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {body}") from exc


def split_outputs(raw: str) -> list[str]:
    return [part.strip() for part in raw.replace(",", ";").split(";") if part.strip()]


def resolve_outputs(sd, wanted: str) -> list[int | None]:
    if not wanted:
        return [None]
    if wanted.strip().lower() in {"default", "system"}:
        return [None]
    devices = sd.query_devices()
    wanted_lower = wanted.lower()
    try:
        return [int(wanted)]
    except ValueError:
        pass

    matches = [
        idx
        for idx, device in enumerate(devices)
        if device.get("max_output_channels", 0) > 0 and wanted_lower in str(device.get("name", "")).lower()
    ]
    if not matches:
        raise RuntimeError(f"Output device not found: {wanted}")
    return matches


def play_wav(path: Path, outputs: list[str]) -> list[dict[str, str | int | None]]:
    np, sd, sf = optional_audio_modules()
    audio, sample_rate = sf.read(str(path), dtype="float32", always_2d=True)
    if audio.shape[1] > 2:
        audio = audio[:, :2]
    played = []
    targets = outputs or [""]
    for target in targets:
        attempts = []
        for device in resolve_outputs(sd, target):
            try:
                sd.play(np.asarray(audio), samplerate=int(sample_rate), device=device, blocking=True)
                played.append({"requested": target or "default", "device": device})
                break
            except Exception as exc:
                attempts.append({"device": device, "error": str(exc)})
        else:
            played.append(
                {
                    "requested": target or "default",
                    "device": None,
                    "error": "; ".join(f"{item['device']}: {item['error']}" for item in attempts),
                }
            )
    if not any(item.get("device") is not None for item in played):
        raise RuntimeError(f"No output device could play {path}: {played}")
    return played


def speak(args: argparse.Namespace) -> dict:
    started = time.perf_counter()
    payload = {
        "text": args.text,
        "cfg_value": args.cfg_value,
        "inference_timesteps": args.inference_timesteps,
        "normalize": args.normalize,
        "retry_badcase": args.retry_badcase,
    }
    if args.reference_wav_path:
        payload["reference_wav_path"] = args.reference_wav_path
    if args.prompt_wav_path and args.prompt_text:
        payload["prompt_wav_path"] = args.prompt_wav_path
        payload["prompt_text"] = args.prompt_text

    status, response_headers, response_body = post_json(
        f"{args.server.rstrip('/')}/tts",
        payload,
        headers(args.api_token),
        args.timeout,
    )

    wav_out = Path(args.wav_out)
    wav_out.parent.mkdir(parents=True, exist_ok=True)
    wav_out.write_bytes(response_body)

    played = []
    if not args.no_play:
        played = play_wav(wav_out, split_outputs(args.outputs))

    return {
        "text": args.text,
        "wavPath": str(wav_out),
        "played": not args.no_play,
        "outputs": played,
        "status": status,
        "serverElapsedSec": response_headers.get("X-VoiceShell-Elapsed-Sec"),
        "sampleRate": response_headers.get("X-VoiceShell-Sample-Rate"),
        "elapsedMs": round((time.perf_counter() - started) * 1000),
    }


def list_outputs(_: argparse.Namespace) -> dict:
    _, sd, _ = optional_audio_modules()
    hostapis = sd.query_hostapis()
    devices = []
    for idx, device in enumerate(sd.query_devices()):
        if device.get("max_output_channels", 0) > 0:
            devices.append(
                {
                    "index": idx,
                    "name": device.get("name"),
                    "hostapi": hostapis[device.get("hostapi", 0)].get("name"),
                    "channels": device.get("max_output_channels"),
                    "default_samplerate": device.get("default_samplerate"),
                }
            )
    return {"outputs": devices}


def main() -> int:
    parser = argparse.ArgumentParser(description="VoiceShell VoxCPM bridge")
    subparsers = parser.add_subparsers(dest="command", required=True)

    speak_parser = subparsers.add_parser("speak")
    speak_parser.add_argument("--server", required=True)
    speak_parser.add_argument(
        "--api-token",
        default=os.environ.get("VOICESHELL_VOXCPM_TOKEN") or os.environ.get("VOICESHELL_API_TOKEN"),
    )
    speak_parser.add_argument("--text", required=True)
    speak_parser.add_argument("--wav-out", required=True)
    speak_parser.add_argument("--outputs", default="")
    speak_parser.add_argument("--timeout", type=float, default=120)
    speak_parser.add_argument("--cfg-value", type=float, default=2.0)
    speak_parser.add_argument("--inference-timesteps", type=int, default=10)
    speak_parser.add_argument("--normalize", action="store_true")
    speak_parser.add_argument("--retry-badcase", action="store_true")
    speak_parser.add_argument("--reference-wav-path")
    speak_parser.add_argument("--prompt-wav-path")
    speak_parser.add_argument("--prompt-text")
    speak_parser.add_argument("--no-play", action="store_true")

    subparsers.add_parser("list-outputs")

    args = parser.parse_args()
    try:
        result = speak(args) if args.command == "speak" else list_outputs(args)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"success": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
