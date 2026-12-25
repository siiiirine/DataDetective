"""Rebuilds src/content/previews.json: small drawings of the sample datasets, made from their own rows.

Run after build_gallery.py and build_media_samples.py:  python scripts/build_previews.py   (needs numpy and Pillow)
"""

import csv
import io
import json
import random
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parent.parent
gallery = root / "public" / "gallery"
previews = {}


def table(name):
    with open(gallery / f"{name}.csv", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def number(text):
    try:
        return float(text)
    except ValueError:
        return None


def scaled(values, low=None, high=None):
    known = [v for v in values if v is not None]
    low, high = min(known) if low is None else low, max(known) if high is None else high
    return [None if v is None else round((v - low) / ((high - low) or 1), 3) for v in values]


def line(name, *columns, most=140):
    rows = table(name)
    step = max(1, len(rows) // most)
    previews[name] = {"type": "line", "lines": [scaled([number(r[c]) for r in rows[::step]]) for c in columns]}


def scatter(name, x, y, group=None, most=260):
    rows = [r for r in table(name) if number(r[x]) is not None and number(r[y]) is not None]
    rows = random.Random(1).sample(rows, min(most, len(rows)))
    names = sorted({r[group] for r in rows}) if group else []
    xs, ys = scaled([number(r[x]) for r in rows]), scaled([number(r[y]) for r in rows])
    previews[name] = {"type": "scatter", "points": [[a, b, names.index(r[group]) if group else 0] for a, b, r in zip(xs, ys, rows)]}


def bars(name, column, bins=None):
    values = [r[column].strip() for r in table(name) if r[column].strip()]
    if bins:
        counts, _ = np.histogram([float(v) for v in values], bins)
        heights = counts.tolist()
    else:
        heights = [n for _, n in Counter(values).most_common(9)]
    previews[name] = {"type": "bars", "values": scaled(heights, 0)}


line("co2", "co2 ppm")
line("nile", "flow")
line("electricity", "kwh")
line("us-economy", "gdp", "unemployment")
scatter("iris", "petal length", "petal width", "species")
scatter("marathon", "weekly km", "finish minutes")
scatter("server-traffic", "response kb", "latency ms")
scatter("us-states-2009", "poverty", "violent crime")
scatter("tutoring", "sleepless nights", "exam score", "tutoring")
scatter("travel-choice", "travel time", "waiting time", "mode")
bars("doctor-visits", "doctor visits", [0, 1, 2, 3, 4, 5, 6, 8, 10, 15])
bars("voters-1996", "party")
bars("shop-orders", "quantity")

with zipfile.ZipFile(gallery / "media" / "gestures.npz") as z:
    x = np.load(io.BytesIO(z.read("x_train.npy")))
previews["gestures"] = {"type": "line", "lines": [scaled([float(v) for v in x[1, :, c]], float(x[1].min()), float(x[1].max())) for c in range(3)]}
(root / "src" / "content" / "previews.json").write_text(json.dumps(previews, separators=(",", ":")) + "\n", encoding="utf-8")

sheet = Image.new("L", (12 * 8, 5 * 8))
with zipfile.ZipFile(gallery / "media" / "digits.npz") as z:
    d = np.load(io.BytesIO(z.read("x_train.npy")))
for i in range(60):
    sheet.paste(Image.fromarray((d[i] * 15.9).astype(np.uint8)), (i % 12 * 8, i // 12 * 8))
sheet.save(gallery / "media" / "digits.png", optimize=True)
sheet = Image.new("RGB", (6 * 90, 3 * 90))
with zipfile.ZipFile(gallery / "media" / "signs.zip") as z:
    names = [n for n in z.namelist() if "broken" not in n and "blank" not in n and "again" not in n]
    for i, n in enumerate(random.Random(4).sample(names, 18)):
        sheet.paste(Image.open(io.BytesIO(z.read(n))).resize((90, 90), Image.LANCZOS), (i % 6 * 90, i // 6 * 90))
sheet.save(gallery / "media" / "signs.jpg", quality=80)
