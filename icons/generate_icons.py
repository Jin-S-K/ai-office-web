#!/usr/bin/env python3
"""Generate AI 비서실 PWA icons from the final cute triad mascot illustration (v2).

Source: downloads/ai-office-triad-cute-icon-v2.png (1024x1024, warm cream background).
On the 1024 canvas the three buddies plus their head charms (yellow star, green
sprout, orange flame) span x=154..812, y=279..744; the visual center is therefore
(483.0, 511.5), and the farthest content pixel sits ~358px from the canvas center.

Targets (all Lanczos-resampled straight from the 1024 master):
  - icon-512.png / icon-192.png / apple-touch-icon.png / favicon.png
      -> 1.22x center crop (~839px box) centered on the artwork's visual center so
         all three buddies AND their head charms fit with generous, even breathing
         room (content fills ~78% of the tile width, ~38px side margins at 512).
  - icon-maskable-512.png
      -> original framing (1.0x): every pixel stays within ~358px of the canvas
         center, well inside the 409.6px (40% radius) Android maskable safe-zone
         circle, including the star, sprout, and flame charms.

Run: python3 generate_icons.py [source.png]
"""
from pathlib import Path
import sys

from PIL import Image

HERE = Path(__file__).resolve().parent
DEFAULT_SOURCE = HERE.parents[1] / "downloads" / "ai-office-triad-cute-icon-v2.png"
SRC_SIZE = 1024

# v2 artwork spans x=154..812, y=279..744 -> visual center (483.0, 511.5).
ART_CENTER = (483.0, 511.5)
CANVAS_CENTER = (511.5, 511.5)

MAIN_ZOOM = 1.22
MASKABLE_ZOOM = 1.0


def crop_box(zoom: float, center: tuple[float, float]):
    """Square crop box of side SRC_SIZE / zoom centered on center, clamped to the canvas."""
    half = SRC_SIZE / zoom / 2.0
    left = max(0.0, center[0] - half)
    top = max(0.0, center[1] - half)
    right = min(float(SRC_SIZE), center[0] + half)
    bottom = min(float(SRC_SIZE), center[1] + half)
    return (left, top, right, bottom)


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SOURCE
    im = Image.open(src).convert("RGB")
    if im.size != (SRC_SIZE, SRC_SIZE):
        raise SystemExit(f"expected a {SRC_SIZE}x{SRC_SIZE} source, got {im.size} from {src}")

    main_box = crop_box(MAIN_ZOOM, ART_CENTER)
    mask_box = crop_box(MASKABLE_ZOOM, CANVAS_CENTER)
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
