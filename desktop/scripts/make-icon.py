"""Generate a PNG icon and a multi-size ICO from a source PNG.

Usage:
    python scripts/make-icon.py [source.png] [output-dir]
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image

ICON_SIZE = 1024
ICO_SIZES = (16, 24, 32, 48, 64, 128, 256)


def build_icon(source_path: Path) -> Image.Image:
    """Scale the source into a transparent square, keeping the aspect ratio."""
    with Image.open(source_path) as source:
        image = source.convert("RGBA")

    width, height = image.size
    scale = ICON_SIZE / max(width, height)
    target_size = (
        max(1, round(width * scale)),
        max(1, round(height * scale)),
    )

    resized = image.resize(target_size, Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (ICON_SIZE, ICON_SIZE), (0, 0, 0, 0))
    offset = (
        (ICON_SIZE - target_size[0]) // 2,
        (ICON_SIZE - target_size[1]) // 2,
    )
    canvas.paste(resized, offset)
    return canvas


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Generate icon.png and icon.ico from a source PNG.",
    )
    desktop = Path(__file__).resolve().parent.parent
    parser.add_argument("source", type=Path, nargs="?", default=desktop.parent / "logo" / "logo.png")
    parser.add_argument("output_dir", type=Path, nargs="?", default=desktop / "build")
    args = parser.parse_args(argv)

    output_dir: Path = args.output_dir
    output_dir.mkdir(parents=True, exist_ok=True)

    icon = build_icon(args.source)
    png_path = output_dir / "icon.png"
    ico_path = output_dir / "icon.ico"

    icon.save(png_path, format="PNG")
    icon.save(ico_path, format="ICO", sizes=[(size, size) for size in ICO_SIZES])

    print(f"Wrote {png_path}")
    print(f"Wrote {ico_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
