#!/usr/bin/env python3
"""Generate AI 비서실 PWA icons (three-dot triad: 뮤즈 · 피클 · dot).

Palette mirrors styles.css:
  --bg #f6f3ee, --line-strong #d9d2c5
  --lav-accent #7c5cfc (메타 뮤즈), --mint-accent #18a368 (피클), --dot-accent #2563eb (dot)

Run: python3 generate_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent

BG = (246, 243, 238, 255)  # #f6f3ee
LINK = (217, 210, 197, 255)  # #d9d2c5
MUSE = (124, 92, 252, 255)  # #7c5cfc
PICKLE = (24, 163, 104, 255)  # #18a368
DOT = (37, 99, 235, 255)  # #2563eb


def render(size: int, scale: float = 1.0, supersample: int = 4) -> Image.Image:
    """Render one square full-bleed icon at `size` px.

    Geometry is defined on a 512 canvas; `scale` enlarges the triad around the center.
    The maskable variant uses scale=1.0 so the motif stays inside the 80% safe zone
    (circle diameter 409.6px = radius 204.8px).
    """
    s = size * supersample
    k = s / 512.0

    cx, cy = 256.0, 256.0
    R = 120.0 * scale
    r = 78.0 * scale
    # Equilateral triangle, apex up, optically centered.
    centers = [
        (cx, cy - R, MUSE),  # 메타 뮤즈 (top)
        (cx - R * 0.8660254, cy + R * 0.5, PICKLE),  # 피클 (bottom-left)
        (cx + R * 0.8660254, cy + R * 0.5, DOT),  # dot (bottom-right)
    ]

    img = Image.new("RGBA", (s, s), BG)
    draw = ImageDraw.Draw(img)

    # Subtle triangle link behind the dots.
    lw = max(1, int(round(11 * scale * k)))
    pts = [(x * k, y * k) for x, y, _ in centers]
    for i in range(3):
        draw.line([pts[i], pts[(i + 1) % 3]], fill=LINK, width=lw)
    # round the joins
    for x, y in pts:
        jr = lw / 2
        draw.ellipse([x - jr, y - jr, x + jr, y + jr], fill=LINK)

    # Soft drop shadow for the dots.
    shadow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    dy = 9 * k
    for x, y, _ in centers:
        px, py, pr = x * k, y * k + dy, r * k
        sd.ellipse([px - pr, py - pr, px + pr, py + pr], fill=(23, 32, 28, 34))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=11 * k))
    img = Image.alpha_composite(img, shadow)

    draw = ImageDraw.Draw(img)
    for x, y, color in centers:
        px, py, pr = x * k, y * k, r * k
        draw.ellipse([px - pr, py - pr, px + pr, py + pr], fill=color)

    return img.resize((size, size), Image.LANCZOS).convert("RGB")


def main() -> None:
    targets = [
        ("icon-512.png", 512, 1.10),
        ("icon-192.png", 192, 1.10),
        ("icon-maskable-512.png", 512, 1.00),
        ("apple-touch-icon.png", 180, 1.08),
        ("favicon.png", 64, 1.20),
    ]
    for name, size, scale in targets:
        out = HERE / name
        render(size, scale).save(out, "PNG", optimize=True)
        print(f"wrote {out.name}: {size}x{size} (scale {scale})")


if __name__ == "__main__":
    main()
