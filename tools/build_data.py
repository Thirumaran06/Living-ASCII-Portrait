#!/usr/bin/env python3
"""
Builds data/portrait-data.js from assets/cutout.png (a transparent PNG cut-out of you)
and tools/landmarks.json (where the eyes / face / hand are).

    pip install pillow numpy
    python tools/build_data.py

Everything is original code for this project. Output = flat arrays (one entry per glyph).

Regions written to the data file (field "k"):
    1 hair   2 face   3 eye   4 hand   5 body
"""
import json, math, os
import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "assets", "cutout.png")
LM = os.path.join(HERE, "landmarks.json")
OUT = os.path.join(ROOT, "data", "portrait-data.js")

COLS = 130                 # glyph columns (more = finer detail, heavier to animate)
CELL_ASPECT = 1.32         # glyph cell height / width
RAMP = " .,:;-~=+*!?#%@08&$"   # dark -> bright, 19 glyphs

HAIR, FACE, EYE, HAND, BODY = 1, 2, 3, 4, 5


def point_in_poly(x, y, poly):
    inside, j = False, len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi:
            inside = not inside
        j = i
    return inside


def tone(v, lo, hi, gamma):
    t = min(1.0, max(0.0, (v - lo) / float(hi - lo)))
    return 255.0 * t ** gamma


def main():
    lm = json.load(open(LM))
    rgba = Image.open(SRC).convert("RGBA")
    W, H = rgba.size
    bg = Image.new("RGBA", rgba.size, (0, 0, 0, 255))
    gray = Image.alpha_composite(bg, rgba).convert("L")

    # local contrast so eyes / lips / hand edges survive the glyph quantisation
    blur_wide = gray.filter(ImageFilter.GaussianBlur(14))
    g = np.array(gray, dtype=float)
    wide = np.array(blur_wide, dtype=float)
    enh = np.clip(g + 0.6 * (g - wide), 0, 255)
    alpha = np.array(rgba.split()[3], dtype=float) / 255.0

    # brightness range of THIS photo (so light and dark skin both use the full glyph ramp)
    face_lm = lm["face"]
    yy, xx = np.mgrid[0:H, 0:W]
    in_face = (((xx - face_lm["cx"]) / face_lm["rx"]) ** 2 + ((yy - face_lm["cy"]) / face_lm["ry"]) ** 2 <= 1.0) & (alpha > 0.5)
    in_body = (yy > lm["chinY"]) & (alpha > 0.5)
    f_lo, f_hi = np.percentile(enh[in_face], [2, 99]) if in_face.any() else (14, 185)
    b_lo, b_hi = np.percentile(enh[in_body], [2, 99]) if in_body.any() else (18, 250)
    print("face lum range %.0f-%.0f   body %.0f-%.0f" % (f_lo, f_hi, b_lo, b_hi))

    cw = W / COLS
    ch = cw * CELL_ASPECT
    rows = int(math.ceil(H / ch))
    ch = H / rows

    face = lm["face"]
    eyes = lm["eyes"]
    hand = [tuple(p) for p in lm["hand"]]
    chin_y = lm["chinY"]

    def face_dist(x, y):  # <1 inside the face ellipse, grows outside
        return math.hypot((x - face["cx"]) / face["rx"], (y - face["cy"]) / face["ry"])

    def eye_local(x, y, e):
        dx, dy = x - e["cx"], y - e["cy"]
        c, s = math.cos(e["tilt"]), math.sin(e["tilt"])
        u = (dx * c + dy * s) / e["rx"]
        v = (-dx * s + dy * c) / e["ry"]
        if abs(u) >= 1.0:
            return None
        lid = (1.0 - u * u) ** 0.7          # almond outline
        if abs(v) <= lid:
            return u, v / (lid + 1e-6)
        return None

    out = {k: [] for k in ("c", "r", "g", "l", "k", "w", "u", "v", "s")}
    counts = {HAIR: 0, FACE: 0, EYE: 0, HAND: 0, BODY: 0}

    for r in range(rows):
        y0, y1 = int(r * ch), max(int(r * ch) + 1, int((r + 1) * ch))
        cy = (r + 0.5) * ch
        for c in range(COLS):
            x0, x1 = int(c * cw), max(int(c * cw) + 1, int((c + 1) * cw))
            cx = (c + 0.5) * cw
            if alpha[y0:y1, x0:x1].mean() < 0.35:
                continue
            raw = g[y0:y1, x0:x1]
            en = enh[y0:y1, x0:x1]
            lum_raw = 0.55 * raw.mean() + 0.45 * np.percentile(raw, 85)
            lum_enh = 0.55 * en.mean() + 0.45 * np.percentile(en, 85)

            u = v = 0.0
            region = None
            for e in eyes:
                loc = eye_local(cx, cy, e)
                if loc:
                    region, (u, v) = EYE, loc
                    break
            if region is None:
                if point_in_poly(cx, cy, hand):
                    region = HAND
                elif face_dist(cx, cy) <= 1.0:
                    region = FACE
                elif cy > chin_y:
                    region = BODY
                else:
                    region = HAIR

            # ---- brightness per region ----
            if region == EYE:
                val = tone(lum_enh, f_lo - 8, f_hi + 6, 0.95)   # same curve as the skin around it, so no dark halo
                thr = -1
            elif region in (FACE, HAND):
                val = tone(lum_enh, f_lo - 8, f_hi + 6, 0.95)
                thr = 12
            elif region == BODY:
                val = 0.86 * tone(lum_enh, b_lo - 6, b_hi, 1.12)
                thr = 12
            else:  # hair: lift the darks a little so strands read as texture
                val = min(255.0, max(0.0, (lum_raw - 4.0) * 1.5))
                val = 255.0 * (val / 255.0) ** 0.82
                thr = 10
            if val < thr:
                continue

            # hair "freedom": 0 at the scalp / beside the face, 1 for loose lower ends
            w = 0.0
            if region == HAIR:
                d = max(0.0, face_dist(cx, cy) - 1.0)
                w_dist = min(1.0, d / 0.9)
                w_vert = min(1.0, max(0.0, (cy - (face["cy"] - face["ry"])) / (face["ry"] * 2.2)))
                w = max(0.1, min(1.0, 0.3 * w_dist + 0.7 * (w_dist ** 0.7) * (0.35 + 0.65 * w_vert)))

            # edge flag for stray-strand particles (outer hair cells next to empty space)
            edge = 0
            if region == HAIR:
                for dx in (-3, 3):
                    xx = int(min(W - 1, max(0, cx + dx * cw)))
                    if alpha[int(cy), xx] < 0.2:
                        edge = 1
                        break

            idx = 0 if val < 10 else min(len(RAMP) - 1, max(1, int((val / 255.0) ** 0.9 * (len(RAMP) - 1))))
            lum = int(min(255, 0 if val < 10 else 48 + val * 0.82))

            out["c"].append(c)
            out["r"].append(r)
            out["g"].append(idx)
            out["l"].append(lum)
            out["k"].append(region)
            out["w"].append(int(round(w * 100)))
            out["u"].append(int(round(u * 100)))
            out["v"].append(int(round(v * 100)))
            out["s"].append(edge)
            counts[region] += 1

    payload = {
        "w": W, "h": H, "cols": COLS, "rows": rows, "ramp": RAMP,
        "face": [face["cx"], face["cy"], face["rx"], face["ry"]],
        "eyes": [[e["cx"], e["cy"], e["rx"], e["ry"], e["tilt"]] for e in eyes],
        "n": len(out["c"]),
        "cells": out,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        f.write("// Generated by tools/build_data.py from assets/cutout.png\n")
        f.write("window.PORTRAIT = ")
        json.dump(payload, f, separators=(",", ":"))
        f.write(";\n")
    print("glyphs:", payload["n"], "grid:", COLS, "x", rows, "regions:", counts)
    print("wrote", OUT, round(os.path.getsize(OUT) / 1024, 1), "KB")


if __name__ == "__main__":
    main()
