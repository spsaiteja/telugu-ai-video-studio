"""
Character pack validator CLI (VIDEO_PIPELINE.md §7 — AC-CHAR-1).
Checks required transparent PNG files, RGBA alpha pixels, and matching canvas dimensions.
Usage: python worker/tools/validate_pack.py assets/characters/banti
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image

REQUIRED_FILES = [
    "neutral_closed.png",
    "neutral_open.png",
    "happy_closed.png",
    "happy_open.png",
]


def validate_pack_dir(folder: Path) -> dict[str, object]:
    issues: list[str] = []
    if not folder.is_dir():
        return {"valid": False, "folder": str(folder), "issues": ["Directory not found"]}

    missing = [name for name in REQUIRED_FILES if not (folder / name).is_file()]
    if missing:
        issues.append(f"Missing required files: {', '.join(missing)}")

    ref_size: tuple[int, int] | None = None
    checked: list[dict[str, object]] = []

    for png_path in sorted(folder.glob("*.png")):
        try:
            with Image.open(png_path) as img:
                if img.format != "PNG":
                    issues.append(f"{png_path.name}: not a PNG image")
                    continue
                if img.mode not in ("RGBA", "LA") and "transparency" not in img.info:
                    issues.append(f"{png_path.name}: missing alpha/transparency channel (mode={img.mode})")
                    continue
                rgba = img.convert("RGBA")
                alpha_min, alpha_max = rgba.getchannel("A").getextrema()
                if alpha_min >= 255:
                    issues.append(f"{png_path.name}: image is fully opaque (no transparent pixels)")
                if ref_size is None:
                    ref_size = rgba.size
                elif rgba.size != ref_size:
                    issues.append(f"{png_path.name}: size {rgba.size} != expected {ref_size}")
                checked.append({
                    "file": png_path.name,
                    "width": rgba.size[0],
                    "height": rgba.size[1],
                    "alpha_min": alpha_min,
                    "alpha_max": alpha_max,
                })
        except Exception as exc:
            issues.append(f"{png_path.name}: failed reading image ({exc})")

    return {
        "valid": len(issues) == 0,
        "folder": str(folder),
        "canvas_size": list(ref_size) if ref_size else None,
        "checked_files": checked,
        "issues": issues,
    }


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: validate_pack.py <character-pack-dir>")
    result = validate_pack_dir(Path(sys.argv[1]))
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result["valid"] else 1)


if __name__ == "__main__":
    main()
