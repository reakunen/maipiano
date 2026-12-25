"""Map the current catalog engravings to the MIDI timeline, without publishing notes.
Run from the repository root with Python, PyMuPDF, Pillow and numpy.
"""

import numpy as np
from PIL import Image
from pathlib import Path
import pymupdf as pdf, json


def systems(p):
    d = [i["rect"] for i in p.get_drawings()]
    lines = sorted(set(round(i.y0, 1) for i in d if i.width > 380 and i.height < 1))
    lines = [
        y
        for j, y in enumerate(lines)
        if any(
            i >= 0
            and i + 4 < len(lines)
            and all(4.2 < lines[w + 1] - lines[w] < 5.3 for w in range(i, i + 4))
            for i in range(j - 4, j + 1)
        )
    ]
    assert len(lines) % 10 == 0, (p.number, lines)
    for k in range(0, len(lines), 10):
        t, upper, lower, b = [lines[k + j] for j in (0, 4, 5, 9)]
        num = [
            w[4]
            for w in p.get_text("words")
            if abs(w[3] - t) < 7 and w[0] < 31 and w[4].isdigit()
        ]
        hor = [i for i in d if i.width > 380 and abs(i.y0 - t) < 1]
        x0, x1 = min(i.x0 for i in hor), max(i.x1 for i in hor)
        bars = [x0]
        for x in sorted(
            set(
                (i.x0 + i.x1) / 2
                for i in d
                if i.width < 3 and abs(i.y0 - upper) < 0.8 and abs(i.y1 - lower) < 0.8
            )
        ):
            if x - bars[-1] > 5 and x1 - x > 5:
                bars.append(x)
        bars.append(x1)
        yield (t, b, bars, num)


# Printed repeats and courtesy key signatures can add non-musical columns.
skip_left = {
    "waltz-in-b-minor": ["33"],
    "gymnopedie": [""],
    "the-entertainer": ["5", "22"],
    "maple-leaf-rag": ["", "18", "68"],
}
skip_right = {
    "clair-de-lune": ["35", "41"],
    "the-entertainer": ["67"],
    "maple-leaf-rag": ["64"],
}
pickups = {"fur-elise", "waltz-in-b-minor", "prelude-in-e-minor"}


def geometry(name, path):
    pages = []
    for page in pdf.open(path):
        rows = []
        for t, b, bars, num in systems(page):
            label = num[0] if num else ""
            if label in skip_left.get(name, []):
                bars.pop(1)
            if label in skip_right.get(name, []) and bars[-1] - bars[-2] < 35:
                bars.pop(-2)
            rows.append(
                [round(y * 100 / page.rect.height, 3) for y in [t, b]]
                + [round(x * 100 / page.rect.width, 3) for x in bars]
            )
        pages.append(rows)
    return pages


def excerpt(name, rows):
    # The WebP is cropped. Match the staff extents before scaling its barlines.
    ink = (
        np.array(Image.open("public/sheet-music/" + name + ".webp").convert("L")) < 180
    )
    height, width = ink.shape
    ys = np.where(ink.mean(1) > 0.55)[0]
    lines = [
        round(np.mean(group))
        for group in np.split(ys, np.where(np.diff(ys) > 2)[0] + 1)
    ]
    assert len(lines) >= 20
    result = []
    for i, row in enumerate(rows[:2]):
        system = lines[i * 10 : i * 10 + 10]
        cols = np.where(ink[system].mean(0) > 0.7)[0]
        scale = (cols.max() - cols.min()) / (row[-1] - row[2])
        result.append(
            [round(y * 100 / height, 3) for y in [system[0], system[-1]]]
            + [
                round((cols.min() + (x - row[2]) * scale) * 100 / width, 3)
                for x in row[2:]
            ]
        )
    return result


result = {}
for path in sorted(Path("private/scores").glob("*.pdf")):
    name = path.stem
    score = json.loads(path.with_suffix(".json").read_text())
    unit = score["beats"] * 32 // score["denominator"]
    pages = geometry(name, path)
    letter = Path("public/sheet-music/" + name + "-letter.pdf")
    data = {"pages": pages}
    if letter.exists():
        data["letter"] = geometry(name, letter)
    else:
        data["excerpt"] = excerpt(name, pages[0])
    data["pickup"] = name in pickups
    data["duration"] = unit * 60 / 8 / score["bpm"]
    data["first"] = (
        score["notes"][0][0] * 60 / 8 / score["bpm"] if data["pickup"] else 0
    )
    result[name] = data
    print(name, sum(len(row) - 3 for p in pages for row in p))
Path("lib/measure-map.json").write_text(
    json.dumps(result, separators=(",", ":")) + "\n"
)
