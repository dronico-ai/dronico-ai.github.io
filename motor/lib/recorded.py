"""Narration from a real recording instead of the speech model.

The recording is played as it is, music and all, and the engine's synthesizer stays off.
Line, caption and cue times come from tiempos.<lang>.json (written by motor/align.py).
Two loudness curves are measured from the recording so the particles can follow it without
analysing audio in the browser: `env` follows the voice, `lvl` the whole mix.
"""
import json
import pathlib
import re
import subprocess

import numpy as np

SR = 24000
ENV_FPS = 30
LEAD = 0.08          # show a line this much before its first word
SEC_PER_CHAR = 0.07  # to guess how long the last word of a line lasts
SENT = re.compile(r"(?<=[.?!])\s+")


class RecordedError(ValueError):
    pass


def decode(path, sr=SR):
    """Any audio file -> mono float32 at `sr`, through ffmpeg."""
    path = pathlib.Path(path)
    if not path.exists():
        raise RecordedError(f"{path.name} not found in {path.parent}")
    p = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(path),
                        "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"], capture_output=True)
    if p.returncode or not p.stdout:
        raise RecordedError(f"ffmpeg could not read {path.name}: {p.stderr.decode(errors='replace').strip()[:200]}")
    return np.frombuffer(p.stdout, dtype="<f4").copy()


def load_times(path, lines):
    path = pathlib.Path(path)
    if not path.exists():
        raise RecordedError(f"{path.name} is missing; run: python3 motor/align.py {path.parent}")
    data = json.loads(path.read_text(encoding="utf-8"))
    if [l["say"] for l in data["lines"]] != [l["say"] for l in lines]:
        raise RecordedError(f"{path.name} no longer matches the script; run: python3 motor/align.py {path.parent}")
    return data


def _b36(v):
    return "".join(np.base_repr(int(round(x * 35)), 36).lower() for x in np.clip(v, 0, 1))


def _curve(x):
    """Scale so the loud moments reach 1."""
    top = np.percentile(x, 97) if len(x) else 0
    return np.clip(x / top, 0, 1) ** 0.8 if top > 0 else np.zeros_like(x)


def envelopes(a, spans):
    """(env, lvl) as base-36 strings at ENV_FPS. spans: [(start, end)] of speech, in seconds."""
    hop, win = SR // ENV_FPS, 2 * (SR // ENV_FPS)
    n = max(1, (len(a) - win) // hop + 1)
    idx = np.arange(win)[None, :] + hop * np.arange(n)[:, None]
    frames = np.pad(a, (0, max(0, win - len(a))))[idx] * np.hanning(win)
    spec = np.abs(np.fft.rfft(frames, axis=1)) ** 2
    freqs = np.fft.rfftfreq(win, 1 / SR)
    full = np.sqrt(spec.sum(axis=1))
    band = np.sqrt(spec[:, (freqs >= 300) & (freqs <= 3400)].sum(axis=1))  # where speech lives
    # The music also has energy there: take away its slowly moving floor (20th percentile over 6 s).
    half = 3 * ENV_FPS
    pad = np.pad(band, half, mode="edge")
    floor = np.array([np.percentile(pad[i: i + 2 * half + 1], 20) for i in range(n)])
    voice = _curve(np.maximum(0, band - floor))
    speaking = np.full(n, 0.25)
    for s, e in spans:
        speaking[max(0, int((s - 0.1) * ENV_FPS)): int((e + 0.25) * ENV_FPS) + 1] = 1
    smooth = np.convolve(full, np.ones(5) / 5, mode="same")
    return _b36(voice * speaking), _b36(_curve(smooth) * 0.8)


def timeline(lines, times, audio):
    """Timeline dict for the player from parsed script lines, word times and decoded audio."""
    duration = len(audio) / SR
    out, spans = [], []
    for i, (ln, tm) in enumerate(zip(lines, times["lines"])):
        words = tm["words"]
        say = ln["say"]

        def at(idx):  # when the word at (or right after) character idx is spoken
            for c, t in words:
                if c >= idx:
                    return t
            return words[-1][1]

        start = max(0.0, words[0][1] - LEAD)
        last_c, last_t = words[-1]
        end = last_t + max(0.3, SEC_PER_CHAR * (len(say) - last_c))
        nxt = times["lines"][i + 1]["words"][0][1] if i + 1 < len(lines) else duration
        end = min(end, max(last_t + 0.2, nxt - 0.1), duration)
        e = {"start": round(start, 3), "end": round(end, 3), "caption": ln["caption"]}
        for k in ("chapter", "music", "cue"):
            if k in ln:
                e[k] = ln[k]
        if ln.get("subcues"):
            e["subcues"] = [{"t": round(max(start, at(s["idx"]) - LEAD), 3), "cue": s["cue"]} for s in ln["subcues"]]
        say_s, cap_s = SENT.split(say), SENT.split(ln["caption"])
        if len(say_s) > 1 and len(say_s) == len(cap_s):
            caps, pos = [{"t": e["start"], "text": cap_s[0]}], 0
            for s_say, s_cap in zip(say_s[1:], cap_s[1:]):
                pos = say.find(s_say, pos + 1)
                caps.append({"t": round(max(start, at(pos) - LEAD), 3), "text": s_cap})
            e["caps"] = caps
        out.append(e)
        spans.append((start, end))
    env, lvl = envelopes(audio, spans)
    return {"duration": round(duration, 3), "envFps": ENV_FPS, "env": env, "lvl": lvl, "lines": out}


def write_track(src, dest, bitrate="128k"):
    """Put the recording where the page can play it: MP3 is copied, anything else is encoded."""
    src, dest = pathlib.Path(src), pathlib.Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src.suffix.lower() == ".mp3":
        dest.write_bytes(src.read_bytes())
    else:
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src),
                        "-vn", "-codec:a", "libmp3lame", "-b:a", bitrate, str(dest)], check=True)
    return dest
