from __future__ import annotations

import argparse
import contextlib
import math
import queue
import sys
import time
from pathlib import Path

import numpy as np
from scipy.io import wavfile
import sounddevice as sd


def dbfs(value: float) -> float:
    return 20.0 * math.log10(max(value, 1e-9))


def list_devices() -> None:
    print(sd.query_devices())
    print(f"default={sd.default.device}")


def find_device(query: str | None, want_input: bool) -> int | None:
    if query is None:
        default = sd.default.device[0 if want_input else 1]
        return None if default is None or default < 0 else int(default)

    if query.isdigit():
        idx = int(query)
        dev = sd.query_devices(idx)
        channels = int(dev["max_input_channels" if want_input else "max_output_channels"])
        if channels > 0:
            return idx

    query_l = query.lower()
    for idx, dev in enumerate(sd.query_devices()):
        channels = int(dev["max_input_channels" if want_input else "max_output_channels"])
        if channels <= 0:
            continue
        if query_l in str(dev["name"]).lower():
            return idx

    return None


def probe_input(
    device: int,
    seconds: float,
    samplerate: int,
    block_ms: int,
    output_keepalive: int | None = None,
    wav_path: str | None = None,
) -> None:
    blocksize = max(128, int(samplerate * block_ms / 1000))
    events: queue.Queue[np.ndarray] = queue.Queue()

    def callback(indata: np.ndarray, frames: int, time_info, status) -> None:
        if status:
            print(f"[audio] {status}", file=sys.stderr)
        events.put(indata.copy())

    print(
        f"[probe] input_device={device} samplerate={samplerate} "
        f"block_ms={block_ms} seconds={seconds} output_keepalive={output_keepalive}"
    )
    print("[probe] speak quietly now; Ctrl+C to stop")
    start = time.time()
    peak_rms = 0.0
    peak_abs = 0.0
    active_blocks = 0
    total_blocks = 0
    recorded_blocks: list[np.ndarray] = []

    def output_callback(outdata: np.ndarray, frames: int, time_info, status) -> None:
        if status:
            print(f"[audio-out] {status}", file=sys.stderr)
        outdata.fill(0)

    with contextlib.ExitStack() as stack:
        if output_keepalive is not None:
            stack.enter_context(
                sd.OutputStream(
                    device=output_keepalive,
                    samplerate=samplerate,
                    channels=1,
                    dtype="float32",
                    blocksize=blocksize,
                    callback=output_callback,
                )
            )
        stack.enter_context(
            sd.InputStream(
                device=device,
                samplerate=samplerate,
                channels=1,
                dtype="float32",
                blocksize=blocksize,
                callback=callback,
            )
        )
        while time.time() - start < seconds:
            try:
                block = events.get(timeout=0.5)
            except queue.Empty:
                continue
            total_blocks += 1
            recorded_blocks.append(block[:, 0].copy())
            rms = float(np.sqrt(np.mean(np.square(block), dtype=np.float64)))
            peak = float(np.max(np.abs(block)))
            peak_rms = max(peak_rms, rms)
            peak_abs = max(peak_abs, peak)
            active = rms > 0.006
            if active:
                active_blocks += 1
            print(
                f"[{time.time() - start:6.2f}s] "
                f"rms={dbfs(rms):6.1f} dBFS peak={dbfs(peak):6.1f} dBFS active={1 if active else 0}"
            )

    print(
        f"[summary] blocks={total_blocks} active={active_blocks} "
        f"peak_rms={dbfs(peak_rms):.1f} dBFS peak={dbfs(peak_abs):.1f} dBFS"
    )
    if wav_path:
        audio = np.concatenate(recorded_blocks) if recorded_blocks else np.zeros(0, dtype=np.float32)
        audio_i16 = np.clip(audio, -1.0, 1.0)
        audio_i16 = (audio_i16 * 32767.0).astype(np.int16)
        path = Path(wav_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        wavfile.write(path, samplerate, audio_i16)
        print(f"[summary] wrote_wav={path}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Probe PC/Bluetooth microphone level for VoiceShell.")
    parser.add_argument("--list", action="store_true", help="List PortAudio devices and exit.")
    parser.add_argument("--input", help="Input device id or name substring. Defaults to system default input.")
    parser.add_argument("--output-keepalive", help="Optional output device id/name to open with silence.")
    parser.add_argument("--wav", help="Optional path to save captured mono WAV.")
    parser.add_argument("--seconds", type=float, default=15.0)
    parser.add_argument("--samplerate", type=int, default=16000)
    parser.add_argument("--block-ms", type=int, default=100)
    args = parser.parse_args()

    if args.list:
        list_devices()
        return

    device = find_device(args.input, want_input=True)
    if device is None:
        raise SystemExit(f"Input device not found: {args.input!r}. Run --list first.")
    output_keepalive = None
    if args.output_keepalive:
        output_keepalive = find_device(args.output_keepalive, want_input=False)
        if output_keepalive is None:
            raise SystemExit(f"Output device not found: {args.output_keepalive!r}. Run --list first.")
    probe_input(
        device,
        args.seconds,
        args.samplerate,
        args.block_ms,
        output_keepalive=output_keepalive,
        wav_path=args.wav,
    )


if __name__ == "__main__":
    main()
