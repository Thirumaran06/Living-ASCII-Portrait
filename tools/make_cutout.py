#!/usr/bin/env python3
"""
Turns a photo with a plain WHITE background into assets/cutout.png (transparent background).

    pip install pillow numpy scipy
    python tools/make_cutout.py assets/original-photo.png

White that is connected to the image border is removed; white inside the subject
(teeth, a white scarf, ...) is kept. For busy backgrounds use a remover such as remove.bg
and save the result as assets/cutout.png instead.
"""
import os, sys
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as ndi

src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "assets", "original-photo.png")
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "cutout.png")

im = Image.open(src).convert("RGB")
a = np.array(im)
white = a.min(axis=2) >= 252
lab, _ = ndi.label(white)
border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
fg = ~np.isin(lab, list(border))
l2, n2 = ndi.label(fg)
fg = l2 == 1 + int(np.argmax(ndi.sum(fg, l2, range(1, n2 + 1))))
fg = ndi.binary_opening(ndi.binary_fill_holes(fg), iterations=1)
alpha = Image.fromarray((fg * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1))
rgba = im.convert("RGBA"); rgba.putalpha(alpha); rgba.save(out)
print("wrote", os.path.normpath(out), rgba.size)
