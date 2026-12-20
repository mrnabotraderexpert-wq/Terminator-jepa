import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets" / "icon-source.png"
BG = (2, 5, 16)
BG_HEX = "#020510"
EMBLEM = (95, 118, 1219, 985)
CONTENT = (100, 120, 1215, 985)
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
SPLASH = {
    "drawable": (480, 320),
    "drawable-land-mdpi": (480, 320), "drawable-land-hdpi": (800, 480), "drawable-land-xhdpi": (1280, 720),
    "drawable-land-xxhdpi": (1600, 960), "drawable-land-xxxhdpi": (1920, 1280),
    "drawable-port-mdpi": (320, 480), "drawable-port-hdpi": (480, 800), "drawable-port-xhdpi": (720, 1280),
    "drawable-port-xxhdpi": (960, 1600), "drawable-port-xxxhdpi": (1280, 1920),
}


def load():
    return Image.open(SRC).convert("RGB")


def emblem_rgba(im):
    a = np.asarray(im).astype(np.float32)
    mx = a.max(axis=2)
    lab, n = ndi.label(mx > 110)
    keep = np.zeros(mx.shape, bool)
    x0, y0, x1, y1 = CONTENT
    for i, sl in enumerate(ndi.find_objects(lab), 1):
        if sl[1].start >= x0 and sl[1].stop <= x1 and sl[0].start >= y0 and sl[0].stop <= y1:
            keep |= lab == i
    grown = ndi.binary_dilation(keep, iterations=14)
    soft = np.clip(ndi.gaussian_filter(grown.astype(np.float32), 9) * 1.4, 0, 1)
    soft[:, 1212:] = 0
    alpha = np.clip((mx - 12.0) / 243.0, 0.0, 1.0) * soft
    rgb = np.clip(a / np.maximum(mx, 1.0)[..., None] * 255.0, 0, 255)
    full = Image.fromarray(np.dstack([rgb, alpha * 255.0]).astype(np.uint8), "RGBA")
    return full.crop(EMBLEM)


def place(emb, size, width_ratio):
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    w = round(size * width_ratio)
    h = round(emb.height * w / emb.width)
    e = emb.resize((w, h), Image.LANCZOS)
    canvas.alpha_composite(e, ((size - w) // 2, (size - h) // 2))
    return canvas


def on_bg(fg):
    base = Image.new("RGBA", fg.size, BG + (255,))
    base.alpha_composite(fg)
    return base.convert("RGB")


def circle(im):
    s = im.size[0]
    m = Image.new("L", (s * 4, s * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, s * 4 - 1, s * 4 - 1), fill=255)
    m = m.resize((s, s), Image.LANCZOS)
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(im.convert("RGBA"), (0, 0), m)
    return out


def rounded(im, ratio=0.2):
    s = im.size[0]
    m = Image.new("L", (s * 4, s * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, s * 4 - 1, s * 4 - 1), radius=round(s * 4 * ratio), fill=255)
    m = m.resize((s, s), Image.LANCZOS)
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(im.convert("RGBA"), (0, 0), m)
    return out


def save(im, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, optimize=True)


def main():
    im = load()
    emb = emblem_rgba(im)
    ui = ROOT / "ui" / "icons"
    for s in (192, 512):
        save(rounded(im.resize((s, s), Image.LANCZOS)), ui / f"icon-{s}.png")
    save(on_bg(place(emb, 512, 0.62)), ui / "icon-maskable-512.png")
    save(im.resize((180, 180), Image.LANCZOS), ui / "apple-touch-icon.png")

    res = ROOT / "android-res"
    fg_master = place(emb, 1024, 0.54)
    round_master = circle(on_bg(fg_master).crop((171, 171, 853, 853)).resize((1024, 1024), Image.LANCZOS))
    for d, k in DENSITIES.items():
        base = round(48 * k)
        save(rounded(im.resize((base, base), Image.LANCZOS)), res / f"mipmap-{d}" / "ic_launcher.png")
        save(round_master.resize((base, base), Image.LANCZOS), res / f"mipmap-{d}" / "ic_launcher_round.png")
        fs = round(108 * k)
        save(fg_master.resize((fs, fs), Image.LANCZOS), res / f"mipmap-{d}" / "ic_launcher_foreground.png")
    (res / "mipmap-anydpi-v26").mkdir(parents=True, exist_ok=True)
    adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n'
    for n in ("ic_launcher", "ic_launcher_round"):
        (res / "mipmap-anydpi-v26" / f"{n}.xml").write_text(adaptive)
    (res / "values").mkdir(parents=True, exist_ok=True)
    (res / "values" / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">%s</color>\n</resources>\n' % BG_HEX)

    for folder, (w, h) in SPLASH.items():
        canvas = Image.new("RGB", (w, h), BG)
        ew = round(min(w, h) * 0.72)
        eh = round(emb.height * ew / emb.width)
        e = emb.resize((ew, eh), Image.LANCZOS)
        layer = canvas.convert("RGBA")
        layer.alpha_composite(e, ((w - ew) // 2, (h - eh) // 2))
        save(layer.convert("RGB"), res / folder / "splash.png")
    print("ok")


if __name__ == "__main__":
    sys.exit(main())
