#!/usr/bin/env python3
"""Find when each word of a script is spoken in a recording.

    python3 motor/align.py motor/shows/<name>            # every language that has "audio" in show.json
    python3 motor/align.py motor/shows/<name> --lang es

For a show whose voice is a real recording (see "Con una grabación propia" in motor/README.md).
It listens to the recording with a speech recogniser, matches what it hears with the words
of the script, and writes tiempos.<lang>.json next to the script. build.py reads that file.

The recogniser (Parakeet TDT 0.6b v3 through sherpa-onnx, about 490 MB) is installed by
`bash motor/setup.sh --align`. It copes with background music; words it misses get a time
by interpolation, and the report at the end says how many.
"""
import argparse
import difflib
import json
import pathlib
import re
import sys
import unicodedata

import numpy as np

MOTOR = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(MOTOR / "lib"))

import guion  # noqa: E402
from recorded import decode  # noqa: E402

SR = 16000
MODEL = MOTOR / ".cache" / "models" / "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
WINS, SEARCH = (24.0, 17.0), 4.0   # window length of each pass, and how far to look for a quiet place to cut
SEC_PER_CHAR = 0.065      # speaking pace used only to guess unmatched words


def fail(msg):
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(1)


def norm(w):
    w = unicodedata.normalize("NFD", w.lower())
    return re.sub(r"[^a-z0-9]", "", "".join(c for c in w if unicodedata.category(c) != "Mn"))


def recogniser():
    try:
        import sherpa_onnx
    except ImportError:
        fail("sherpa-onnx is not installed; run: bash motor/setup.sh --align")
    if not (MODEL / "encoder.int8.onnx").exists():
        fail(f"speech model not found in {MODEL}; run: bash motor/setup.sh --align")
    return sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=str(MODEL / "encoder.int8.onnx"), decoder=str(MODEL / "decoder.int8.onnx"),
        joiner=str(MODEL / "joiner.int8.onnx"), tokens=str(MODEL / "tokens.txt"),
        model_type="nemo_transducer", num_threads=2)


def hear(rec, a, t0, t1):
    """Recognise a[t0:t1] and return [(time, normalised word)]."""
    s = rec.create_stream()
    s.accept_waveform(SR, a[int(t0 * SR): int(t1 * SR)])
    rec.decode_stream(s)
    words = []
    for tok, ts in zip(s.result.tokens, s.result.timestamps):
        if tok[:1] in (" ", "▁") or not words:
            words.append([t0 + float(ts), tok.strip(" ▁")])
        else:
            words[-1][1] += tok
    return [(t, norm(w)) for t, w in words if norm(w)]


def windows(a, win):
    """Cut points about `win` seconds apart, each at the quietest moment nearby."""
    hop = SR // 100
    n = len(a) // hop
    rms = np.sqrt(np.mean(a[: n * hop].reshape(n, hop) ** 2, axis=1))
    smooth = np.convolve(rms, np.ones(25) / 25, mode="same")
    total = len(a) / SR
    cuts, pos = [0.0], 0.0
    while total - pos > win + SEARCH:
        lo, hi = int((pos + win - SEARCH) * 100), int((pos + win + SEARCH) * 100)
        pos = (lo + int(np.argmin(smooth[lo:hi]))) / 100
        cuts.append(pos)
    return list(zip(cuts, cuts[1:] + [total]))


def match(ref, hyp, times, lo=0):
    """Give times[lo + i] to every reference word that lines up with a heard word."""
    sm = difflib.SequenceMatcher(None, ref, [w for _, w in hyp], autojunk=False)
    for tag, i0, i1, j0, j1 in sm.get_opcodes():
        if tag == "equal" or (tag == "replace" and i1 - i0 == j1 - j0):
            for k in range(i1 - i0):
                if times[lo + i0 + k] is None:
                    times[lo + i0 + k] = hyp[j0 + k][0]


def keep_rising(times):
    """Drop any time that would run backwards."""
    last = -1.0
    for i, t in enumerate(times):
        if t is None:
            continue
        if t < last:
            times[i] = None
        else:
            last = t


def align(a, words, log=print):
    """words: [normalised word]; returns ([time], number of words the recogniser found)."""
    rec = recogniser()
    total = len(a) / SR
    times = [None] * len(words)
    for win in WINS:  # two passes with different cut points, so no word sits on a cut twice
        hyp = []
        for t0, t1 in windows(a, win):
            hyp += hear(rec, a, t0, t1)
        match(words, hyp, times)
        keep_rising(times)
        log(f"  pass: {sum(t is not None for t in times)}/{len(words)} words placed")

    # Stretches the recogniser skipped: listen again to just that part. What it hears there can change
    # with where the window starts, so try a few and keep the one that finds the most words.
    i = 0
    while i < len(words):
        if times[i] is not None:
            i += 1
            continue
        j = i
        while j < len(words) and times[j] is None:
            j += 1
        before = times[i - 1] if i else 0.0
        after = times[j] if j < len(words) else total
        if j - i >= 3 and after - before > 2.5:
            lo, hi = max(0, i - 6), min(len(words), j + 6)
            best = {}
            for pad in (3.0, 2.0, 4.0, 1.0, 5.0):
                t0 = max(0.0, before - pad)
                t1 = min(total, max(after + pad, t0 + 8.0), t0 + 30.0)
                sub = [None] * len(words)
                match(words[lo:hi], hear(rec, a, t0, t1), sub, lo)
                found = {k: sub[k] for k in range(i, j) if sub[k] is not None and before <= sub[k] <= after}
                if len(found) > len(best):
                    best = found
                if len(best) >= 0.9 * (j - i):
                    break
            for k, t in best.items():
                times[k] = t
            keep_rising(times)
        i = j
    heard = sum(t is not None for t in times)

    # Whatever is still missing: spread it between its neighbours at speaking pace.
    known = [k for k, t in enumerate(times) if t is not None]
    if not known:
        fail("the recogniser matched nothing; is this the right recording and language?")
    for k in range(known[0] - 1, -1, -1):
        times[k] = max(0.0, times[k + 1] - SEC_PER_CHAR * (len(words[k]) + 1))
    for k0, k1 in zip(known, known[1:] + [None]):
        gap = range(k0 + 1, k1 if k1 is not None else len(words))
        t = times[k0]
        for k in gap:
            t += SEC_PER_CHAR * (len(words[k - 1]) + 1)
            times[k] = t
        if k1 is not None and gap and times[k1 - 1] >= times[k1]:  # did not fit: squeeze evenly
            for n, k in enumerate(gap, 1):
                times[k] = times[k0] + (times[k1] - times[k0]) * n / (len(gap) + 1)
    return [round(float(t), 3) for t in times], heard


def run(show_dir, only=None):
    show_dir = pathlib.Path(show_dir).resolve()
    cfg = json.loads((show_dir / "show.json").read_text(encoding="utf-8"))
    todo = {lang: lc for lang, lc in cfg["languages"].items() if lc.get("audio") and only in (None, lang)}
    if not todo:
        fail('no language with "audio" in show.json' + (f" matches --lang {only}" if only else ""))
    for lang, lc in todo.items():
        try:
            parsed = guion.parse(show_dir / lc["script"])
        except guion.GuionError as e:
            fail(str(e))
        print(f"[{lang}] {lc['audio']} with {lc['script']}")
        a = decode(show_dir / lc["audio"], SR)
        spans, flat = [], []   # per line: [(char index, word number)]
        for ln in parsed["lines"]:
            row = []
            for m in re.finditer(r"\S+", ln["say"]):
                if norm(m.group()):
                    row.append((m.start(), len(flat)))
                    flat.append(norm(m.group()))
            if not row:
                fail(f"{ln['src']}: no words to listen for in '{ln['say']}'")
            spans.append(row)
        times, heard = align(a, flat)
        out = {"audio": lc["audio"], "duration": round(len(a) / SR, 3),
               "lines": [{"say": ln["say"], "words": [[c, times[k]] for c, k in row]}
                         for ln, row in zip(parsed["lines"], spans)]}
        dest = show_dir / f"tiempos.{lang}.json"
        dest.write_text(json.dumps(out, ensure_ascii=False, indent=0).replace("\n", "") + "\n", encoding="utf-8")
        print(f"  heard {heard} of {len(flat)} words; {len(flat) - heard} placed by interpolation")
        print(f"  wrote {dest.relative_to(show_dir.parent.parent.parent)}")


def main():
    ap = argparse.ArgumentParser(description="Align a script with its recording (see motor/README.md).")
    ap.add_argument("show", help="show folder, e.g. motor/shows/regalo-navidad")
    ap.add_argument("--lang", help="only this language")
    args = ap.parse_args()
    run(args.show, args.lang)


if __name__ == "__main__":
    main()
