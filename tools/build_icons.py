#!/usr/bin/env python3
"""Генерирует иконки PWA (PNG) — iOS apple-touch-icon SVG не понимает.

    python tools/build_icons.py <путь-к-pwa/icons>
"""
import os
import sys

from PIL import Image, ImageDraw

BG = (9, 122, 56, 255)
FG = (250, 249, 245, 255)
ACCENT = (61, 220, 123, 255)


def icon(size):
    s = size * 8  # рисуем крупно, потом уменьшаем — гладкие края
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=s * 0.22, fill=BG)
    w = s * 0.15
    # «V» — VetVoice
    d.line([(s * 0.22, s * 0.24), (s * 0.5, s * 0.74)], fill=FG, width=int(w), joint="curve")
    d.line([(s * 0.78, s * 0.24), (s * 0.5, s * 0.74)], fill=FG, width=int(w), joint="curve")
    # ветеринарный крест
    cx, cy, arm, th = s * 0.5, s * 0.33, s * 0.11, s * 0.075
    d.rounded_rectangle((cx - arm, cy - th / 2, cx + arm, cy + th / 2), radius=s * 0.015, fill=ACCENT)
    d.rounded_rectangle((cx - th / 2, cy - arm, cx + th / 2, cy + arm), radius=s * 0.015, fill=ACCENT)
    return img.resize((size, size), Image.LANCZOS)


def main():
    dst = sys.argv[1]
    os.makedirs(dst, exist_ok=True)
    for size in (180, 192, 512):
        icon(size).save(os.path.join(dst, f"icon-{size}.png"), optimize=True)
    print("ok")


if __name__ == "__main__":
    main()
