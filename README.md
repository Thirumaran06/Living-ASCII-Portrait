# Living ASCII Portrait

Your photo, rebuilt out of ASCII characters, that comes alive: glyphs rain in and lock into place, your hair moves in a breeze, your eyes blink and follow the cursor, and the characters scatter and spring back when you touch them.

Plain HTML + CSS + JavaScript (WebGL2 for drawing). No build step, no frameworks.

## What it does

| Effect | Details |
|---|---|
| **Materialise** | Glyphs fall from above and lock into place, top to bottom, over ~5 s, with falling "dust" ahead of the front |
| **Fixed framing** | No zoom: the whole portrait stays in view. (Want the cinematic zoom back? set `zoom: true` in `CFG`, top of `js/engine.js`.) |
| **Hair breeze** | Wind-driven waves along the hair, stray glyphs drift off the edge and return |
| **Eyes** | Natural random blinks (sometimes double), iris + catch-light follow the cursor, tiny idle glances |
| **Cursor** | Characters are pushed away and spring back; hair reacts most, the face least |
| **Ripples** | Click / tap, or move the cursor quickly, to send ripple rings through the portrait |
| **Breathing** | Body, hand and face move at slightly different phases |
| **Glow + shimmer** | Soft bloom on bright glyphs, gentle flicker and glyph shimmer |

Controls: move the mouse / drag a finger · click or tap for ripples · **R** or the ↻ button to replay.

## Run it (VS Code)

1. Open this folder in VS Code (`File → Open Folder`).
2. Install the **Live Server** extension.
3. Right-click `index.html` → **Open with Live Server**.

(Opening `index.html` by double-click also works for this project, because the portrait is pre-baked into `data/portrait-data.js`.)

## Publish on GitHub Pages (your own link)

1. On github.com click **New repository** (any name, e.g. `living-portrait`, public).
2. In the VS Code terminal, inside this folder:
   ```bash
   git init
   git add .
   git commit -m "Living ASCII portrait"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<repo-name>.git
   git push -u origin main
   ```
3. On GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)` → Save**.
4. After about a minute your link is `https://<your-username>.github.io/<repo-name>/`.

## Performance

* All glyphs are drawn with **WebGL2 in a single instanced draw call**, so the graphics card does the work and the page can hold your screen's full refresh rate (60 / 120 Hz). Animation maths is frame-rate independent.
* Glyphs outside the screen (for example while zoomed in on the face) are skipped, and glyphs at rest cost almost nothing.
* Browsers without WebGL2 automatically fall back to a Canvas2D renderer. To compare, add `?2d=1` to the URL.
* If an older phone stutters: lower `COLS` in `tools/build_data.py` (for example 120), run the script again, and re-upload `data/portrait-data.js`.

## Files

```
index.html                page + canvas
css/style.css             full-screen layout
js/engine.js              animation engine (all effects)
data/portrait-data.js     generated glyph data for your portrait
assets/cutout.png         your photo with the background removed
assets/original-photo.png the photo you started from
tools/make_cutout.py      white background -> transparent cut-out
tools/build_data.py       regenerates data/portrait-data.js
tools/landmarks.json      where the eyes / face / hand are in cutout.png
```

## Tweaking

* **Timing, cursor strength, glow** – the `CFG` block at the top of `js/engine.js`.
* **Detail vs. speed** – `COLS` in `tools/build_data.py` (150 default; try 120 for older phones, 190 for more detail), then run the script.
* **Face brightness** – the `tone(...)` lines in `tools/build_data.py`.
* **Regenerate data** – `pip install pillow numpy` then `python tools/build_data.py`.

## Using a different photo

1. Make a transparent PNG of the person and save it as `assets/cutout.png`. For a photo with a plain white background run `python tools/make_cutout.py your-photo.png`; otherwise use a background remover such as remove.bg.
2. Edit `tools/landmarks.json`: the two eye centres/sizes, the face ellipse, the hand polygon and the chin line, in pixels of that image.
3. Run `python tools/build_data.py`.

All code in this project is original. The portrait is your own photo.
