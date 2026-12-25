"""Rebuilds public/gallery/media: small image and signal datasets.

Run after "npm run setup:python":  python scripts/build_media_samples.py   (needs numpy and Pillow)
The digits are real data from the scikit-learn package; the others are invented, with faults planted on purpose.
What was planted is written to tests/fixtures/planted.json, which the tests compare with what the app finds.
"""

import gzip
import io
import json
import math
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

root = Path(__file__).resolve().parent.parent
out = root / "public" / "gallery" / "media"
out.mkdir(parents=True, exist_ok=True)
stamp = (2026, 1, 1, 0, 0, 0)
planted = {}


def archive(name, files):
    with zipfile.ZipFile(out / name, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for path, content in files:
            info = zipfile.ZipInfo(path, stamp)
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, content)


def npy(array):
    buffer = io.BytesIO()
    np.save(buffer, array)
    return buffer.getvalue()


def digits():
    wheel = next((root / "public" / "pyodide").glob("scikit_learn-*.whl"))
    with zipfile.ZipFile(wheel) as z:
        rows = np.loadtxt(io.StringIO(gzip.decompress(z.read("sklearn/datasets/data/digits.csv.gz")).decode()), delimiter=",")
    x, y = rows[:, :64].reshape(-1, 8, 8).astype(np.uint8), rows[:, 64].astype(np.int64)
    cut = 1400
    archive("digits.npz", [("x_train.npy", npy(x[:cut])), ("y_train.npy", npy(y[:cut])), ("x_test.npy", npy(x[cut:])), ("y_test.npy", npy(y[cut:]))])


def polygon(sides, turn, radius=0.8):
    return [(math.cos(turn + 2 * math.pi * k / sides) * radius, math.sin(turn + 2 * math.pi * k / sides) * radius) for k in range(sides)]


def sign(kind, rng):
    size = int(rng.integers(88, 200))
    ground = np.array([[96, 122, 92], [142, 158, 170], [120, 112, 104], [170, 176, 182]][rng.integers(4)]) + rng.normal(0, 14, 3)
    noise = np.asarray(Image.fromarray((rng.random((9, 9)) * 255).astype(np.uint8)).resize((size, size), Image.BICUBIC), dtype=float) - 128
    image = Image.fromarray(np.clip(ground + noise[..., None] * 0.28, 0, 255).astype(np.uint8)).resize((size * 2, size * 2))
    draw = ImageDraw.Draw(image)
    radius = size * rng.uniform(0.62, 0.84)
    cx, cy = size + rng.normal(0, size * 0.05), size + rng.normal(0, size * 0.05)
    turn = rng.normal(0, 0.06)
    red, white, blue, black = (188, 32, 40), (240, 240, 236), (28, 84, 168), (24, 24, 26)

    def shape(points, colour, scale=1.0):
        c, s = math.cos(turn), math.sin(turn)
        draw.polygon([(cx + radius * scale * (x * c - y * s), cy + radius * scale * (x * s + y * c)) for x, y in points], fill=colour)

    circle = polygon(48, 0)
    bar = lambda w, h: [(-w, -h), (w, -h), (w, h), (-w, h)]
    if kind == "stop":
        shape(polygon(8, math.pi / 8), white, 1.06)
        shape(polygon(8, math.pi / 8), red)
        shape(bar(0.5, 0.13), white)
    elif kind == "yield":
        shape(polygon(3, math.pi / 2), red, 1.15)
        shape(polygon(3, math.pi / 2), white, 0.72)
    elif kind == "no entry":
        shape(circle, red, 1.05)
        shape(bar(0.56, 0.14), white)
    elif kind == "speed limit":
        shape(circle, red, 1.05)
        shape(circle, white, 0.8)
        for x in (-0.24, 0.2):
            shape([(x - 0.13, -0.32), (x + 0.13, -0.32), (x + 0.13, 0.32), (x - 0.13, 0.32)], black)
            shape([(x - 0.05, -0.22), (x + 0.05, -0.22), (x + 0.05, 0.22), (x - 0.05, 0.22)], white)
    else:
        shape(bar(0.74, 0.74), blue)
        shape(polygon(3, -math.pi / 2), white, 0.78)
        shape(bar(0.07, 0.24), black)
    image = image.resize((size, size), Image.LANCZOS).filter(ImageFilter.GaussianBlur(rng.uniform(0, 1.3)))
    return ImageEnhance.Brightness(image).enhance(rng.uniform(0.6, 1.3))


def jpeg(image, quality=84):
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=quality)
    return buffer.getvalue()


def signs():
    rng = np.random.default_rng(8)
    counts = {"stop": 130, "yield": 110, "speed limit": 150, "crossing": 90, "no entry": 40}
    made, files, wrong, copies = [], [], [], []
    for kind, count in counts.items():
        for i in range(count):
            made.append((kind, f"{kind.replace(' ', '-')}-{i:03}.jpg", "test" if i % 5 == 4 else "train", sign(kind, rng)))
    kinds = list(counts)
    train = [i for i, m in enumerate(made) if m[2] == "train"]
    chosen = rng.choice(train, 15, replace=False)
    mislabelled, copied = set(chosen[:7].tolist()), chosen[7:].tolist()
    for i, (kind, name, split, image) in enumerate(made):
        folder = kinds[(kinds.index(kind) + 2) % 5] if i in mislabelled else kind
        path = f"signs/{split}/{folder}/{name}"
        files.append((path, jpeg(image)))
        if i in mislabelled:
            wrong.append({"file": path, "true": kind})
    for n, i in enumerate(copied):
        kind, name, _, image = made[i]
        path = f"signs/test/{kind}/again-{n}.jpg"
        # Half are exact copies, half were resized and saved again.
        files.append((path, jpeg(image) if n % 2 == 0 else jpeg(image.resize((96, 96), Image.LANCZOS), 70)))
        copies.append([f"signs/train/{kind}/{name}", path])
    files.append(("signs/train/stop/broken.jpg", jpeg(made[0][3])[:300]))
    files.append(("signs/train/yield/blank.jpg", jpeg(Image.new("RGB", (120, 120), (128, 128, 128)))))
    archive("signs.zip", sorted(files))
    planted["signs"] = {"items": len(files) - 1, "wrong": wrong, "copies": copies, "unreadable": ["signs/train/stop/broken.jpg"], "blank": ["signs/train/yield/blank.jpg"]}


def gestures():
    rng = np.random.default_rng(3)
    names = ["wave", "circle", "push", "shake"]
    t = np.linspace(0, 1, 128)
    x, y = [], []
    for i in range(480):
        kind = i % 4
        speed, start, force = rng.uniform(0.85, 1.15), rng.uniform(0, 2 * np.pi), rng.uniform(0.8, 1.25)
        a = 2 * np.pi * t * speed
        if kind == 0:
            s = [1.6 * np.sin(3 * a + start), 0.3 * np.sin(6 * a), 0.2 * np.cos(3 * a)]
        elif kind == 1:
            s = [1.3 * np.cos(2 * a + start), 1.3 * np.sin(2 * a + start), 0.1 * np.sin(a)]
        elif kind == 2:
            c = rng.uniform(0.4, 0.6)
            s = [0.15 * np.sin(a), 0.2 * np.cos(a), 3 * np.exp(-((t - c) ** 2) / 0.004) - 2 * np.exp(-((t - c - 0.12) ** 2) / 0.006)]
        else:
            s = [1.2 * np.sin(13 * a + start), 1.1 * np.sin(14 * a), 0.5 * np.sin(12 * a)]
        x.append(np.stack(s, 1) * force + [0, 0, 9.81] + rng.normal(0, 0.16, (128, 3)))
        y.append(names[kind])
    x = np.array(x, dtype=np.float32)
    y = np.array(y)
    cut = 380
    wrong = [22, 101, 230, 311]
    truth = {i: str(y[i]) for i in wrong}
    for i in wrong:
        y[i] = names[(names.index(y[i]) + 1) % 4]
    x[60, 40:52, 1] = np.nan
    x[150] = 0
    copies = [[5, 400], [77, 431], [203, 466]]
    for a, b in copies:
        x[b], y[b] = x[a], y[a]
    archive("gestures.npz", [("x_train.npy", npy(x[:cut])), ("y_train.npy", npy(y[:cut])), ("x_test.npy", npy(x[cut:])), ("y_test.npy", npy(y[cut:]))])
    planted["gestures"] = {"items": 480, "wrong": truth, "copies": copies, "missing": [60], "constant": [150]}


digits()
signs()
gestures()
fixtures = root / "tests" / "fixtures"
fixtures.mkdir(exist_ok=True)
(fixtures / "planted.json").write_text(json.dumps(planted, indent=1) + "\n", encoding="utf-8")
for f in out.iterdir():
    print(f.name, f.stat().st_size)
