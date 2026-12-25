"""
Cloud-only Phase 2 POC motion-comic renderer.
Runs EXCLUSIVELY inside a non-persistent, deny-all Vercel Sandbox microVM.
Never executed on the owner's laptop in production.
"""

from __future__ import annotations

import json
import math
import os
import re
import resource
import subprocess
import sys
import time
import wave
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance

FFMPEG = "/opt/studio/bin/ffmpeg"
FFPROBE = "/opt/studio/bin/ffprobe"
FONTS_DIR = "/opt/studio/fonts"
VOICES_DIR = "/opt/studio/voices"

WIDTH = 720
HEIGHT = 1280
FPS = 24
MAX_DURATION_MS = 30_000
MIN_SCENE_MS = 3_000
LINE_GAP_MS = 120
SCENE_PAD_MS = 280
TRANSITION_MS = 260
ENTER_MS = 380
RMS_WINDOW_MS = 80

VOICE_PROFILES: dict[str, dict[str, Any]] = {
    "banti": {
        "model": f"{VOICES_DIR}/te_IN-padmavathi-medium.onnx",
        # Very gentle pitch nudge avoids chipmunk/warble artifacts from heavy asetrate/atempo
        "pitch_factor": 1.04,
        "speed_factor": 1.04,
    },
    "thatha": {
        "model": f"{VOICES_DIR}/te_IN-venkatesh-medium.onnx",
        # Pure un-shifted Venkatesh voice (scored 4.0/5 in Phase 1 bake-off!)
        "pitch_factor": 1.00,
        "speed_factor": 1.00,
    },
    "chitti": {
        "model": f"{VOICES_DIR}/te_IN-padmavathi-medium.onnx",
        "pitch_factor": 1.08,
        "speed_factor": 1.05,
    },
    "ammamma": {
        "model": f"{VOICES_DIR}/te_IN-padmavathi-medium.onnx",
        "pitch_factor": 0.95,
        "speed_factor": 0.96,
    },
}

ENGLISH_TO_TELUGU = {
    "youtube": "యూట్యూబ్",
    "happy": "హ్యాపీ",
    "tv": "టీవీ",
    "phone": "ఫోన్",
    "video": "వీడియో",
    "ok": "ఓకే",
    "okay": "ఓకే",
    "super": "సూపర్",
    "sorry": "సారీ",
    "hello": "హలో",
    "hi": "హాయ్",
    "bye": "బై",
}

DIGIT_WORDS_TE = {
    "0": "సున్నా",
    "1": "ఒకటి",
    "2": "రెండు",
    "3": "మూడు",
    "4": "నాలుగు",
    "5": "ఐదు",
    "6": "ఆరు",
    "7": "ఏడు",
    "8": "ఎనిమిది",
    "9": "తొమ్మిది",
    "10": "పది",
    "20": "ఇరవై",
    "30": "ముప్పై",
}


def normalize_for_tts(text: str) -> str:
    """Safety-net normalizer mirroring lib/tts-normalize.ts."""
    out = text.strip()
    # Strip literal laughter syllables so TTS never reads "హాహాహా" aloud
    out = re.sub(r"(?:హా|హి|హో|హె){2,}[!?.…\s]*", " ", out)
    out = re.sub(r"\b(?:ha(?:ha)+|he(?:he)+|lol)\b[!?.…\s]*", " ", out, flags=re.I)
    out = re.sub(
        r"\b[A-Za-z]+\b",
        lambda m: ENGLISH_TO_TELUGU.get(m.group(0).lower(), m.group(0)),
        out,
    )
    out = re.sub(
        r"\b\d+\b",
        lambda m: DIGIT_WORDS_TE.get(
            m.group(0),
            " ".join(DIGIT_WORDS_TE.get(ch, ch) for ch in m.group(0)),
        ),
        out,
    )
    return re.sub(r"\s+", " ", out).strip()


def draw_background(scene_idx: int, prompt: str) -> Image.Image:
    """Clean warm flat-cartoon 720x1280 background placeholder (Phase 2 POC)."""
    img = Image.new("RGB", (WIDTH, HEIGHT), (252, 239, 220))
    d = ImageDraw.Draw(img)
    low = prompt.lower()

    if "garden" in low or "courtyard" in low or "tree" in low or scene_idx == 1:
        # Sunny sky gradient bands
        d.rectangle([0, 0, WIDTH, 780], fill=(166, 220, 250))
        d.rectangle([0, 240, WIDTH, 780], fill=(204, 236, 252))
        d.ellipse([520, 90, 650, 220], fill=(255, 224, 102))  # sun
        # Soft clouds
        for cx, cy in [(140, 180), (420, 140)]:
            d.ellipse([cx - 60, cy - 28, cx + 60, cy + 28], fill=(255, 255, 255))
            d.ellipse([cx - 30, cy - 48, cx + 35, cy + 20], fill=(255, 255, 255))
        # Garden wall + ground
        d.rectangle([0, 680, WIDTH, 810], fill=(238, 198, 152))
        d.rectangle([0, 675, WIDTH, 690], fill=(212, 165, 118))
        d.rectangle([0, 810, WIDTH, HEIGHT], fill=(122, 191, 103))
        d.rectangle([0, 1010, WIDTH, HEIGHT], fill=(216, 184, 145))  # courtyard path
        # Mango tree
        d.rectangle([90, 480, 148, 840], fill=(138, 92, 58))
        d.ellipse([-20, 290, 270, 560], fill=(78, 156, 72))
        d.ellipse([45, 260, 290, 500], fill=(98, 178, 82))
        for mx, my in [(85, 420), (165, 385), (125, 470)]:
            d.ellipse([mx, my, mx + 24, my + 30], fill=(255, 196, 52))
        # Potted plants
        for px in (545, 625):
            d.polygon([(px, 810), (px + 54, 810), (px + 44, 870), (px + 10, 870)], fill=(196, 106, 62))
            d.ellipse([px - 4, 760, px + 58, 818], fill=(64, 148, 70))

    elif "kitchen" in low or "dining" in low or "mirror" in low or scene_idx == 2:
        # Cheerful kitchen + wall mirror (matches scene 3 punchline!)
        d.rectangle([0, 0, WIDTH, 860], fill=(255, 241, 214))
        d.rectangle([0, 860, WIDTH, HEIGHT], fill=(224, 188, 146))
        # Floor tiles
        for x in range(0, WIDTH, 90):
            d.line([(x, 860), (x, HEIGHT)], fill=(205, 168, 128), width=2)
        for y in range(860, HEIGHT, 90):
            d.line([(0, y), (WIDTH, y)], fill=(205, 168, 128), width=2)
        # Wall mirror centered high
        d.rounded_rectangle([240, 150, 480, 490], radius=36, fill=(140, 92, 58))
        d.rounded_rectangle([258, 168, 462, 472], radius=26, fill=(214, 240, 250))
        d.line([(280, 240), (380, 185)], fill=(255, 255, 255), width=8)
        d.line([(295, 285), (425, 215)], fill=(255, 255, 255), width=5)
        # Kitchen shelf & jars
        d.rectangle([45, 340, 200, 358], fill=(158, 104, 62))
        d.rounded_rectangle([65, 285, 105, 340], radius=6, fill=(232, 114, 72))
        d.rounded_rectangle([120, 275, 165, 340], radius=6, fill=(244, 188, 76))
        # Counter
        d.rectangle([0, 740, WIDTH, 860], fill=(236, 178, 124))
        d.rectangle([0, 730, WIDTH, 748], fill=(192, 134, 88))
        # Festive bunting
        colors = [(239, 98, 62), (246, 194, 68), (82, 178, 120)]
        for i, bx in enumerate(range(40, WIDTH - 40, 76)):
            d.polygon([(bx, 55), (bx + 54, 55), (bx + 27, 110)], fill=colors[i % 3])

    else:
        # Warm cozy living room
        d.rectangle([0, 0, WIDTH, 850], fill=(253, 232, 202))
        d.rectangle([0, 850, WIDTH, HEIGHT], fill=(196, 146, 102))
        # Warm rug
        d.rounded_rectangle([80, 930, 640, 1120], radius=30, fill=(214, 102, 68))
        d.rounded_rectangle([106, 954, 614, 1096], radius=22, fill=(242, 192, 110))
        # Window with daylight
        d.rounded_rectangle([420, 160, 635, 420], radius=14, fill=(140, 90, 56))
        d.rounded_rectangle([438, 178, 617, 402], radius=8, fill=(196, 234, 252))
        d.line([(527, 178), (527, 402)], fill=(140, 90, 56), width=10)
        d.line([(438, 290), (617, 290)], fill=(140, 90, 56), width=10)
        # Wall frame
        d.rounded_rectangle([75, 195, 250, 350], radius=12, fill=(138, 86, 52))
        d.rectangle([92, 212, 233, 333], fill=(246, 206, 128))
        d.ellipse([135, 240, 190, 295], fill=(232, 108, 68))
        # Sofa
        d.rounded_rectangle([105, 650, 615, 860], radius=34, fill=(176, 86, 58))
        d.rounded_rectangle([135, 720, 585, 860], radius=20, fill=(208, 112, 78))
        d.rounded_rectangle([155, 675, 285, 738], radius=18, fill=(248, 202, 102))  # cushion
        d.rounded_rectangle([435, 675, 565, 738], radius=18, fill=(112, 186, 148))  # cushion

    return img


def draw_character(slug: str, emotion: str, mouth_open: bool, glasses_on_head: bool = True) -> Image.Image:
    """Draws expressive placeholder cartoon characters onto a 520x780 RGBA canvas (feet at bottom)."""
    cw, ch = 520, 780
    img = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx = cw // 2
    outline = (45, 34, 28, 255)

    if slug == "thatha":
        skin = (232, 184, 144, 255)
        hair = (242, 242, 245, 255)
        kurta = (246, 241, 224, 255)
        shawl = (212, 92, 54, 255)
        dhoti = (248, 246, 238, 255)
        # Shoes / feet
        d.ellipse([cx - 88, 726, cx - 18, 766], fill=(102, 66, 44, 255), outline=outline, width=4)
        d.ellipse([cx + 18, 726, cx + 88, 766], fill=(102, 66, 44, 255), outline=outline, width=4)
        # Dhoti
        d.rounded_rectangle([cx - 98, 535, cx + 98, 738], radius=24, fill=dhoti, outline=outline, width=5)
        d.line([(cx, 545), (cx, 732)], fill=(214, 186, 134, 255), width=6)
        # Kurta torso
        d.rounded_rectangle([cx - 112, 342, cx + 112, 565], radius=48, fill=kurta, outline=outline, width=6)
        # Arms
        d.rounded_rectangle([cx - 148, 368, cx - 92, 520], radius=26, fill=kurta, outline=outline, width=5)
        d.rounded_rectangle([cx + 92, 368, cx + 148, 520], radius=26, fill=kurta, outline=outline, width=5)
        d.ellipse([cx - 146, 505, cx - 96, 555], fill=skin, outline=outline, width=4)
        d.ellipse([cx + 96, 505, cx + 146, 555], fill=skin, outline=outline, width=4)
        # Shawl draped across shoulder
        d.polygon([(cx - 98, 350), (cx - 12, 350), (cx + 102, 545), (cx + 30, 545)], fill=shawl, outline=outline)
        # Neck + Head
        d.rounded_rectangle([cx - 32, 305, cx + 32, 360], radius=12, fill=skin, outline=outline, width=4)
        d.ellipse([cx - 122, 102, cx + 122, 336], fill=skin, outline=outline, width=6)
        # Ears
        d.ellipse([cx - 142, 195, cx - 104, 252], fill=skin, outline=outline, width=5)
        d.ellipse([cx + 104, 195, cx + 142, 252], fill=skin, outline=outline, width=5)
        # Side white hair tufts
        d.ellipse([cx - 130, 128, cx - 64, 206], fill=hair, outline=outline, width=5)
        d.ellipse([cx + 64, 128, cx + 130, 206], fill=hair, outline=outline, width=5)
        # White top fringe
        d.chord([cx - 114, 88, cx + 114, 192], 180, 360, fill=hair, outline=outline, width=5)
        # Round spectacles resting comical-style ON HIS HEAD!
        if glasses_on_head:
            gy = 128
            d.ellipse([cx - 82, gy - 26, cx - 16, gy + 26], fill=(220, 244, 255, 190), outline=(66, 50, 40, 255), width=7)
            d.ellipse([cx + 16, gy - 26, cx + 82, gy + 26], fill=(220, 244, 255, 190), outline=(66, 50, 40, 255), width=7)
            d.line([(cx - 16, gy), (cx + 16, gy)], fill=(66, 50, 40, 255), width=6)
        # Eyebrows
        by = 186 if emotion != "surprised" else 172
        d.arc([cx - 72, by, cx - 22, by + 22], 180, 360, fill=hair, width=9)
        d.arc([cx + 22, by, cx + 72, by + 22], 180, 360, fill=hair, width=9)
        # Eyes
        d.ellipse([cx - 58, 205, cx - 28, 236], fill=(255, 255, 255, 255), outline=outline, width=4)
        d.ellipse([cx + 28, 205, cx + 58, 236], fill=(255, 255, 255, 255), outline=outline, width=4)
        d.ellipse([cx - 48, 213, cx - 34, 229], fill=(35, 28, 24, 255))
        d.ellipse([cx + 34, 213, cx + 48, 229], fill=(35, 28, 24, 255))
        # Nose
        d.ellipse([cx - 16, 232, cx + 16, 258], fill=(218, 162, 120, 255), outline=outline, width=3)
        # Big mustache
        d.pieslice([cx - 68, 246, cx + 4, 294], 180, 360, fill=hair, outline=outline, width=4)
        d.pieslice([cx - 4, 246, cx + 68, 294], 180, 360, fill=hair, outline=outline, width=4)
        # Mouth
        if mouth_open:
            d.ellipse([cx - 28, 272, cx + 28, 314], fill=(154, 48, 46, 255), outline=outline, width=4)
            d.pieslice([cx - 18, 290, cx + 18, 316], 180, 360, fill=(235, 118, 112, 255))
        elif emotion == "happy":
            d.arc([cx - 32, 270, cx + 32, 304], 0, 180, fill=outline, width=6)
        elif emotion == "surprised":
            d.ellipse([cx - 18, 276, cx + 18, 308], fill=(154, 48, 46, 255), outline=outline, width=4)
        else:
            d.line([(cx - 24, 288), (cx + 24, 288)], fill=outline, width=6)
    else:
        # Banti (energetic, cheerful Telugu kid)
        skin = (238, 192, 152, 255)
        hair = (38, 30, 28, 255)
        shirt = (238, 108, 44, 255)
        shorts = (52, 104, 178, 255)
        # Shoes
        d.ellipse([cx - 78, 728, cx - 16, 766], fill=(224, 72, 54, 255), outline=outline, width=4)
        d.ellipse([cx + 16, 728, cx + 78, 766], fill=(224, 72, 54, 255), outline=outline, width=4)
        # Legs
        d.rounded_rectangle([cx - 64, 622, cx - 28, 738], radius=14, fill=skin, outline=outline, width=4)
        d.rounded_rectangle([cx + 28, 622, cx + 64, 738], radius=14, fill=skin, outline=outline, width=4)
        # Shorts
        d.rounded_rectangle([cx - 88, 558, cx + 88, 646], radius=22, fill=shorts, outline=outline, width=5)
        # Shirt torso
        d.rounded_rectangle([cx - 98, 396, cx + 98, 578], radius=44, fill=shirt, outline=outline, width=6)
        # Yellow collar star accent
        d.ellipse([cx - 26, 440, cx + 26, 492], fill=(255, 224, 102, 255), outline=outline, width=3)
        # Arms
        d.rounded_rectangle([cx - 134, 418, cx - 80, 544], radius=24, fill=shirt, outline=outline, width=5)
        d.rounded_rectangle([cx + 80, 418, cx + 134, 544], radius=24, fill=shirt, outline=outline, width=5)
        d.ellipse([cx - 132, 532, cx - 84, 578], fill=skin, outline=outline, width=4)
        d.ellipse([cx + 84, 532, cx + 132, 578], fill=skin, outline=outline, width=4)
        # Neck + bigger cute head
        d.rounded_rectangle([cx - 28, 355, cx + 28, 412], radius=12, fill=skin, outline=outline, width=4)
        d.ellipse([cx - 126, 136, cx + 126, 382], fill=skin, outline=outline, width=6)
        # Ears
        d.ellipse([cx - 146, 232, cx - 108, 286], fill=skin, outline=outline, width=5)
        d.ellipse([cx + 108, 232, cx + 146, 286], fill=skin, outline=outline, width=5)
        # Spiky hair
        d.chord([cx - 128, 118, cx + 128, 256], 180, 360, fill=hair, outline=outline, width=5)
        d.polygon([(cx - 48, 132), (cx - 18, 72), (cx + 10, 128)], fill=hair, outline=outline)
        d.polygon([(cx + 8, 132), (cx + 42, 78), (cx + 68, 138)], fill=hair, outline=outline)
        d.polygon([(cx - 94, 152), (cx - 88, 98), (cx - 42, 138)], fill=hair, outline=outline)
        # Brows
        by = 216 if emotion != "surprised" else 200
        d.line([(cx - 72, by + 6), (cx - 24, by)], fill=hair, width=8)
        d.line([(cx + 24, by), (cx + 72, by + 6)], fill=hair, width=8)
        # Big expressive eyes
        d.ellipse([cx - 64, 236, cx - 26, 276], fill=(255, 255, 255, 255), outline=outline, width=4)
        d.ellipse([cx + 26, 236, cx + 64, 276], fill=(255, 255, 255, 255), outline=outline, width=4)
        d.ellipse([cx - 52, 245, cx - 34, 267], fill=(35, 28, 24, 255))
        d.ellipse([cx + 34, 245, cx + 52, 267], fill=(35, 28, 24, 255))
        d.ellipse([cx - 48, 248, cx - 41, 255], fill=(255, 255, 255, 255))
        d.ellipse([cx + 38, 248, cx + 45, 255], fill=(255, 255, 255, 255))
        # Rosy cheeks
        d.ellipse([cx - 90, 278, cx - 56, 300], fill=(246, 154, 146, 160))
        d.ellipse([cx + 56, 278, cx + 90, 300], fill=(246, 154, 146, 160))
        # Mouth
        if mouth_open:
            d.chord([cx - 38, 294, cx + 38, 352], 0, 180, fill=(162, 48, 46, 255), outline=outline, width=5)
            d.pieslice([cx - 22, 320, cx + 22, 352], 180, 360, fill=(238, 120, 114, 255))
        elif emotion == "happy":
            d.arc([cx - 42, 292, cx + 42, 338], 10, 170, fill=outline, width=7)
        elif emotion == "surprised":
            d.ellipse([cx - 22, 302, cx + 22, 342], fill=(162, 48, 46, 255), outline=outline, width=5)
        else:
            d.line([(cx - 28, 318), (cx + 28, 318)], fill=outline, width=7)

    return img


def synthesize_line(character: str, text_te: str, out_wav: Path) -> int:
    """Synthesizes one line with Piper te_IN + character pitch/speed tweak. Returns duration_ms."""
    profile = VOICE_PROFILES.get(character, VOICE_PROFILES["banti"])
    raw_wav = out_wav.with_suffix(".raw.wav")
    tts_text = normalize_for_tts(text_te)

    proc = subprocess.run(
        ["python3", "-m", "piper", "--model", profile["model"], "--output_file", str(raw_wav)],
        input=tts_text.encode("utf-8"),
        capture_output=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Piper failed for {character}: {proc.stderr.decode('utf-8', 'replace')[:300]}")

    with wave.open(str(raw_wav), "rb") as wf:
        sr = wf.getframerate()

    pf = float(profile["pitch_factor"])
    sf = float(profile["speed_factor"])
    filters: list[str] = [
        # Trim Piper's leading/trailing dead silence so dialogue feels snappy
        "silenceremove=start_periods=1:start_silence=0.04:start_threshold=-40dB",
        "areverse",
        "silenceremove=start_periods=1:start_silence=0.06:start_threshold=-40dB",
        "areverse",
    ]
    if abs(pf - 1.0) > 0.001:
        atempo = max(0.5, min(2.0, sf / pf))
        filters.append(f"asetrate={int(sr * pf)},aresample=48000,atempo={atempo:.4f}")
    elif abs(sf - 1.0) > 0.001:
        filters.append(f"atempo={max(0.5, min(2.0, sf)):.4f},aresample=48000")
    else:
        filters.append("aresample=48000")

    subprocess.run(
        [FFMPEG, "-y", "-i", str(raw_wav), "-af", ",".join(filters), "-ac", "1", "-ar", "48000", str(out_wav)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    raw_wav.unlink(missing_ok=True)

    with wave.open(str(out_wav), "rb") as wf:
        frames = wf.getnframes()
        rate = wf.getframerate()
    return int(round((frames / rate) * 1000))


def compute_mouth_envelope(wav_path: Path, window_ms: int = RMS_WINDOW_MS) -> list[bool]:
    """RMS per 80 ms window; open if RMS > 0.25 * max RMS."""
    with wave.open(str(wav_path), "rb") as wf:
        rate = wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32)
    if samples.size == 0:
        return []
    win = max(1, int(rate * window_ms / 1000))
    n_windows = int(math.ceil(samples.size / win))
    rms_vals: list[float] = []
    for i in range(n_windows):
        chunk = samples[i * win : (i + 1) * win]
        rms_vals.append(float(np.sqrt(np.mean(chunk * chunk))))
    peak = max(rms_vals) if rms_vals else 0.0
    threshold = 0.28 * peak
    raw_open = [v > threshold and peak > 140.0 for v in rms_vals]
    # Smooth 1-window flicker so mouth flaps read naturally instead of jittering
    smoothed = list(raw_open)
    for i in range(1, len(raw_open) - 1):
        if raw_open[i - 1] == raw_open[i + 1] and raw_open[i] != raw_open[i - 1]:
            smoothed[i] = raw_open[i - 1]
    return smoothed


def wrap_telugu_caption(text: str, max_chars: int = 24) -> str:
    words = text.strip().split()
    lines: list[str] = []
    current = ""
    for w in words:
        candidate = f"{current} {w}".strip()
        if len(candidate) <= max_chars or not current:
            current = candidate
        else:
            lines.append(current)
            current = w
    if current:
        lines.append(current)
    return r"\N".join(lines[:3])


def ass_time(ms: int) -> str:
    total_cs = max(0, int(round(ms / 10)))
    cs = total_cs % 100
    s = (total_cs // 100) % 60
    m = (total_cs // 6000) % 60
    h = total_cs // 360000
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def build_ass(timeline: dict[str, Any], out_ass: Path) -> None:
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans Telugu,50,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,4,1,2,42,42,185,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events: list[str] = []
    for scene in timeline["scenes"]:
        for line in scene["lines"]:
            txt = wrap_telugu_caption(line["text_te"], 24).replace("{", "").replace("}", "")
            start_s = ass_time(line["start_ms"])
            end_s = ass_time(line["end_ms"])
            events.append(f"Dialogue: 0,{start_s},{end_s},Default,,0,0,0,,{txt}")
    out_ass.write_text(header + "\n".join(events) + "\n", encoding="utf-8")


def dim_rgba(img: Image.Image, factor: float) -> Image.Image:
    rgb = ImageEnhance.Brightness(img.convert("RGB")).enhance(factor)
    rgb.putalpha(img.split()[3])
    return rgb


def ease_out_cubic(p: float) -> float:
    return 1.0 - pow(1.0 - max(0.0, min(1.0, p)), 3)


def load_character_sprite(
    packs_dir: Path | None,
    slug: str,
    emotion: str,
    mouth_open: bool,
    target_h: int,
) -> Image.Image:
    """Loads approved transparent PNG from packs_dir when available, else falls back to placeholder."""
    mouth = "open" if mouth_open else "closed"
    if packs_dir:
        candidates = [
            packs_dir / slug / f"{emotion}_{mouth}.png",
            packs_dir / slug / f"neutral_{mouth}.png",
            packs_dir / slug / "neutral_closed.png",
        ]
        for path in candidates:
            if path.is_file():
                try:
                    raw = Image.open(path).convert("RGBA")
                    scale = target_h / max(1, raw.height)
                    return raw.resize(
                        (max(1, int(round(raw.width * scale))), target_h),
                        Image.Resampling.LANCZOS,
                    )
                except Exception:
                    pass
    base = draw_character(slug, emotion, mouth_open, glasses_on_head=True)
    scale = target_h / base.height
    return base.resize((int(base.width * scale), target_h), Image.Resampling.LANCZOS)


def compose_scene_frame(
    bg_scaled: Image.Image,
    scene: dict[str, Any],
    scene_t_ms: int,
    char_cache: dict[tuple[str, str, bool], Image.Image],
    dim_cache: dict[tuple[str, str, bool], Image.Image],
    packs_dir: Path | None = None,
) -> Image.Image:
    dur = max(1, scene["duration_ms"])
    progress = max(0.0, min(1.0, scene_t_ms / dur))

    # Smooth sub-pixel camera push (1.00 -> 1.045) via floating-point affine transform
    # Avoids integer-crop judder on slow zoom!
    zoom = 1.0 + 0.045 * progress
    inv_z = 1.0 / zoom
    sx = (bg_scaled.width - WIDTH * inv_z) * 0.5
    sy = (bg_scaled.height - HEIGHT * inv_z) * 0.5
    frame = bg_scaled.transform(
        (WIDTH, HEIGHT),
        Image.Transform.AFFINE,
        (inv_z, 0.0, sx, 0.0, inv_z, sy),
        resample=Image.Resampling.BILINEAR,
    ).convert("RGBA")

    # Determine active speaking line
    active_line = None
    for ln in scene["lines"]:
        local_start = ln["start_ms"] - scene["start_ms"]
        local_end = ln["end_ms"] - scene["start_ms"]
        if local_start <= scene_t_ms < local_end:
            active_line = ln
            break

    # Character slots (up to 2 characters)
    slots = [
        ("thatha", int(WIDTH * 0.27), -1),
        ("banti", int(WIDTH * 0.73), 1),
    ]
    present = []
    seen = set()
    for ln in scene["lines"]:
        if ln["character"] not in seen:
            seen.add(ln["character"])
            present.append(ln["character"])
    if not present:
        present = ["thatha", "banti"]

    # Map ordered present characters to left/right slots deterministically
    slot_assignments = []
    for char_slug, x_center, dir_sign in slots:
        if char_slug in present:
            slot_assignments.append((char_slug, x_center, dir_sign))
    for p in present:
        if all(s[0] != p for s in slot_assignments) and len(slot_assignments) < 2:
            x_center = int(WIDTH * (0.27 if not slot_assignments else 0.73))
            dir_sign = -1 if not slot_assignments else 1
            slot_assignments.append((p, x_center, dir_sign))

    baseline_y = int(HEIGHT * 0.82)
    target_h = int(HEIGHT * 0.39)

    for char_slug, x_center, dir_sign in slot_assignments:
        is_speaking = active_line is not None and active_line["character"] == char_slug
        emotion = "neutral"
        mouth_open = False
        if active_line is not None:
            if is_speaking:
                emotion = active_line["emotion"]
                env = active_line["envelope"]
                offset_ms = scene_t_ms - (active_line["start_ms"] - scene["start_ms"])
                win_idx = max(0, int(offset_ms // RMS_WINDOW_MS))
                mouth_open = bool(env[win_idx]) if win_idx < len(env) else False
            else:
                emotion = "neutral"
        else:
            # Hold final/first emotion slightly
            emotion = scene["lines"][-1]["emotion"] if scene_t_ms > dur // 2 else scene["lines"][0]["emotion"]

        key = (char_slug, emotion, mouth_open)
        if key not in char_cache:
            resized = load_character_sprite(packs_dir, char_slug, emotion, mouth_open, target_h)
            char_cache[key] = resized
            dim_cache[key] = dim_rgba(resized, 0.90)

        sprite = char_cache[key] if (active_line is None or is_speaking) else dim_cache[key]

        # Slide-in 400 ms ease-out
        enter_p = ease_out_cubic(scene_t_ms / ENTER_MS)
        slide_offset = int((1.0 - enter_p) * 160 * dir_sign)

        # Idle vertical bob (+ gentle lively bob while speaking)
        bob_amp = 7 if is_speaking else 4
        bob_y = int(round(math.sin(2.0 * math.pi * 1.1 * (scene_t_ms / 1000.0) + dir_sign) * bob_amp))

        px = x_center - sprite.width // 2 + slide_offset
        py = baseline_y - sprite.height + bob_y
        frame.alpha_composite(sprite, (px, py))

    return frame.convert("RGB")


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: poc_render.py <script.json> [--packs-dir <dir>] [--voice-profiles <json>]")

    script_path = Path(sys.argv[1])
    packs_dir: Path | None = None
    if "--packs-dir" in sys.argv:
        idx = sys.argv.index("--packs-dir")
        if idx + 1 < len(sys.argv):
            packs_dir = Path(sys.argv[idx + 1])
    if "--voice-profiles" in sys.argv:
        idx = sys.argv.index("--voice-profiles")
        if idx + 1 < len(sys.argv):
            vp_path = Path(sys.argv[idx + 1])
            if vp_path.is_file():
                extra_profiles = json.loads(vp_path.read_text(encoding="utf-8"))
                for slug, vp in extra_profiles.items():
                    model_file = (
                        f"{VOICES_DIR}/te_IN-venkatesh-medium.onnx"
                        if vp.get("voice_id") == "piper_venkatesh"
                        else f"{VOICES_DIR}/te_IN-padmavathi-medium.onnx"
                    )
                    VOICE_PROFILES[slug] = {
                        "model": model_file,
                        "pitch_factor": float(vp.get("pitch_factor", 1.0)),
                        "speed_factor": float(vp.get("speed_factor", 1.0)),
                    }
    script = json.loads(script_path.read_text(encoding="utf-8"))
    work = Path("/tmp/poc_work")
    work.mkdir(parents=True, exist_ok=True)
    stages: list[dict[str, Any]] = []
    t_total = time.monotonic()

    # Stage 1 & 2: story/script loaded
    stages.append({"stage": "story", "status": "done", "ms": 0})
    stages.append({"stage": "script", "status": "done", "ms": 0})

    # Stage 3: backgrounds
    t0 = time.monotonic()
    bgs: list[Image.Image] = []
    for scene in script["scenes"]:
        bg = draw_background(scene["idx"], scene["background_prompt"])
        bg_big = bg.resize((int(WIDTH * 1.08), int(HEIGHT * 1.08)), Image.Resampling.BICUBIC)
        bgs.append(bg_big)
    stages.append({"stage": "backgrounds", "status": "done", "ms": int((time.monotonic() - t0) * 1000)})

    # Stage 4: TTS (Piper te_IN)
    t0 = time.monotonic()
    line_wavs: list[list[tuple[dict[str, Any], Path, int]]] = []
    for s_idx, scene in enumerate(script["scenes"]):
        s_items: list[tuple[dict[str, Any], Path, int]] = []
        for l_idx, line in enumerate(scene["lines"]):
            wav_path = work / f"s{s_idx}_l{l_idx}.wav"
            dur_ms = synthesize_line(line["character"], line["text_te"], wav_path)
            s_items.append((line, wav_path, dur_ms))
        line_wavs.append(s_items)
    stages.append({"stage": "tts", "status": "done", "ms": int((time.monotonic() - t0) * 1000)})

    # Stage 5: timing + RMS mouth envelopes (enforce <= 30 s cap)
    t0 = time.monotonic()
    timeline_scenes: list[dict[str, Any]] = []
    cursor_ms = 0
    for s_idx, s_items in enumerate(line_wavs):
        scene_start = cursor_ms
        local_cursor = 250  # brief entrance pause
        tl_lines: list[dict[str, Any]] = []
        for line, wav_path, dur_ms in s_items:
            if scene_start + local_cursor + dur_ms + 300 > MAX_DURATION_MS:
                break
            env = compute_mouth_envelope(wav_path)
            start_ms = scene_start + local_cursor
            end_ms = start_ms + dur_ms
            tl_lines.append({
                "character": line["character"],
                "text_te": line["text_te"],
                "emotion": line["emotion"],
                "wav_path": str(wav_path),
                "start_ms": start_ms,
                "end_ms": end_ms,
                "duration_ms": dur_ms,
                "envelope": env,
            })
            local_cursor += dur_ms + LINE_GAP_MS
        if not tl_lines:
            continue
        scene_dur = max(local_cursor + SCENE_PAD_MS, MIN_SCENE_MS)
        scene_dur = min(scene_dur, max(0, MAX_DURATION_MS - scene_start))
        timeline_scenes.append({
            "idx": s_idx,
            "start_ms": scene_start,
            "duration_ms": scene_dur,
            "end_ms": scene_start + scene_dur,
            "lines": tl_lines,
        })
        cursor_ms += scene_dur

    timeline = {"total_duration_ms": cursor_ms, "scenes": timeline_scenes}
    stages.append({"stage": "timing", "status": "done", "ms": int((time.monotonic() - t0) * 1000)})

    # Stage 6: Pillow compositor -> FFmpeg stdin (rawvideo rgb24, no PNG dump)
    t0 = time.monotonic()
    raw_mp4 = work / "video_raw.mp4"
    ff_proc = subprocess.Popen(
        [
            FFMPEG, "-y",
            "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS),
            "-i", "-", "-an",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
            str(raw_mp4),
        ],
        stdin=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert ff_proc.stdin is not None

    char_cache: dict[tuple[str, str, bool], Image.Image] = {}
    dim_cache: dict[tuple[str, str, bool], Image.Image] = {}

    total_frames = int(round((cursor_ms / 1000.0) * FPS))
    for frame_i in range(total_frames):
        t_ms = int(round((frame_i / FPS) * 1000.0))
        scene_i = len(timeline_scenes) - 1
        for idx, sc in enumerate(timeline_scenes):
            if sc["start_ms"] <= t_ms < sc["end_ms"]:
                scene_i = idx
                break
        sc = timeline_scenes[scene_i]
        local_t = max(0, t_ms - sc["start_ms"])
        img = compose_scene_frame(bgs[sc["idx"]], sc, local_t, char_cache, dim_cache, packs_dir)

        # 300 ms crossfade with previous scene at scene boundary
        if scene_i > 0 and local_t < TRANSITION_MS:
            prev_sc = timeline_scenes[scene_i - 1]
            prev_img = compose_scene_frame(
                bgs[prev_sc["idx"]], prev_sc, prev_sc["duration_ms"], char_cache, dim_cache, packs_dir
            )
            alpha = local_t / TRANSITION_MS
            img = Image.blend(prev_img, img, alpha)

        ff_proc.stdin.write(img.tobytes())

    ff_proc.stdin.close()
    _, ff_err = ff_proc.communicate()
    if ff_proc.returncode != 0:
        raise RuntimeError(f"FFmpeg compose failed: {ff_err.decode('utf-8', 'replace')[:400]}")
    stages.append({"stage": "compose", "status": "done", "ms": int((time.monotonic() - t0) * 1000)})

    # Stage 7: audio mix (adelay + loudnorm) + Telugu ASS subtitles -> final.mp4
    t0 = time.monotonic()
    ass_path = work / "subs.ass"
    build_ass(timeline, ass_path)

    all_lines = [ln for sc in timeline_scenes for ln in sc["lines"]]
    mix_wav = work / "mix.wav"
    if not all_lines:
        raise RuntimeError("No audio lines synthesized.")

    inputs: list[str] = []
    filter_parts: list[str] = []
    for idx, ln in enumerate(all_lines):
        inputs.extend(["-i", ln["wav_path"]])
        delay = max(0, int(ln["start_ms"]))
        filter_parts.append(f"[{idx}:a]adelay={delay}|{delay},apad[a{idx}]")
    labels = "".join(f"[a{i}]" for i in range(len(all_lines)))
    total_s = cursor_ms / 1000.0
    filter_complex = (
        ";".join(filter_parts)
        + f";{labels}amix=inputs={len(all_lines)}:normalize=0,atrim=0:{total_s:.3f},loudnorm=I=-16:TP=-1.5:LRA=11[out]"
    )
    subprocess.run(
        [FFMPEG, "-y", *inputs, "-filter_complex", filter_complex, "-map", "[out]", "-ar", "48000", "-ac", "2", str(mix_wav)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    final_mp4 = Path("/tmp/poc_final.mp4")
    subprocess.run(
        [
            FFMPEG, "-y",
            "-i", str(raw_mp4),
            "-i", str(mix_wav),
            "-vf", f"ass={ass_path}:fontsdir={FONTS_DIR}",
            "-r", str(FPS),
            "-fps_mode", "cfr",
            "-c:v", "libx264", "-profile:v", "main", "-level", "3.1",
            "-tune", "animation", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart",
            "-shortest",
            str(final_mp4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    stages.append({"stage": "mux", "status": "done", "ms": int((time.monotonic() - t0) * 1000)})

    # Extract ffprobe JSON metadata
    probe_out = subprocess.check_output(
        [FFPROBE, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", str(final_mp4)],
        text=True,
    )
    ffprobe_json = json.loads(probe_out)

    ru_self = resource.getrusage(resource.RUSAGE_SELF)
    ru_child = resource.getrusage(resource.RUSAGE_CHILDREN)
    cpu_seconds_est = round(
        ru_self.ru_utime + ru_self.ru_stime + ru_child.ru_utime + ru_child.ru_stime, 3
    )
    peak_rss_kb = int(max(ru_self.ru_maxrss, ru_child.ru_maxrss))

    result = {
        "ok": True,
        "title_te": script["title_te"],
        "output_path": str(final_mp4),
        "mp4_bytes": os.path.getsize(final_mp4),
        "duration_ms": cursor_ms,
        "scene_count": len(timeline_scenes),
        "line_count": len(all_lines),
        "total_frames": total_frames,
        "cpu_seconds_est": cpu_seconds_est,
        "peak_rss_kb": peak_rss_kb,
        "total_wall_ms": int((time.monotonic() - t_total) * 1000),
        "stages": stages,
        "ffprobe": ffprobe_json,
    }
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
