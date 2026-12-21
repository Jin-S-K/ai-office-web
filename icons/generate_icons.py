#!/usr/bin/env python3
"""Generate AI 비서실 PWA icons from the cute triad mascot illustration.

Source: downloads/ai-office-triad-cute-icon.png (1024x1024, warm cream background).
On the 1024 canvas the three buddies span x=212..810, y=280..743, centered at
(511.5, 511.5), with a max radial extent of ~311px from that center.

Targets (all Lanczos-resampled straight from the 1024 master):
  - icon-512.png / icon-192.png / apple-touch-icon.png / favicon.png
      -> 1.25x center crop (~819px box) so the triad fills ~73% of the tile and
         stays big and legible at small home-screen sizes.
  - icon-maskable-512.png
      -> original framing (1.0x): every pixel stays within ~156px of center,
         well inside the 204.8px (40% radius) Android maskable safe-zone circle,
         including the flame tuft.

Run: python3 generate_icons.py [source.png]
"""
from pathlib import Path
import sys

from PIL import Image

HERE = Path(__file__).resolve().parent
DEFAULT_SOURCE = HERE.parents[1] / "downloads" / "ai-office-triad-cute-icon.png"
SRC_SIZE = 1024
CENTER = (511.5, 511.5)

MAIN_ZOOM = 1.25
MASKABLE_ZOOM = 1.0


def crop_box(zoom: float):
    """Square crop box of side SRC_SIZE / zoom centered on CENTER, clamped to the canvas."""
    half = SRC_SIZE / zoom / 2.0
    left = max(0.0, CENTER[0] - half)
    top = max(0.0, CENTER[1] - half)
    right = min(float(SRC_SIZE), CENTER[0] + half)
    bottom = min(float(SRC_SIZE), CENTER[1] + half)
    return (left, top, right, bottom)


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SOURCE
    im = Image.open(src).convert("RGB")
    if im.size != (SRC_SIZE, SRC_SIZE):
        raise SystemExit(f"expected a {SRC_SIZE}x{SRC_SIZE} source, got {im.size} from {src}")

    main_box = crop_box(MAIN_ZOOM)
    mask_box = crop_box(MASKABLE_ZOOM)
    targets = [
        ("icon-512.png", 512, main_box, MAIN_ZOOM),
        ("icon-192.png", 192, main_box, MAIN_ZOOM),
        ("apple-touch-icon.png", 180, main_box, MAIN_ZOOM),
        ("favicon.png", 64, main_box, MAIN_ZOOM),
        ("icon-maskable-512.png", 512, mask_box, MASKABLE_ZOOM),
    ]
    for name, size, box, zoom in targets:
        out = HERE / name
        im.resize((size, size), Image.LANCZOS, box=box).save(out, "PNG", optimize=True)
        print(f"wrote {out.name}: {size}x{size} (zoom {zoom}x)")


if __name__ == "__main__":
    main()
