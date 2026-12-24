"""Build the public-domain catalog from Mutopia. Run manually with Python + mido.
Existing local Mutopia MIDI and A4 PDF files can be supplied as a directory.
"""
import json
import shutil
import sys
from collections import defaultdict, deque
from pathlib import Path
from urllib.request import urlretrieve
from tempfile import TemporaryDirectory
import mido

# Mutopia ID, URL suffix, opening staff signature, leading rests for anacrusis
SOURCES = {
    "clair-de-lune": (1778, "DebussyC/L75/debussy_Ste_Bergamesq_Clair", -5, 0),
    "fur-elise": (931, "BeethovenLv/WoO59/fur_Elise_WoO59", 0, 1),
    "gymnopedie": (37, "SatieE/gymnopedie_1", 2, 0),
    "prelude-in-e-minor": (468, "ChopinFF/O28/Chop-28-4", 1, 3),
    "the-entertainer": (263, "JoplinS/entertainer", 0, 0),
    "prelude-in-c-major": (5, "BachJS/BWV846/wtk1-prelude1", 0, 0),
    "waltz-in-b-minor": (511, "ChopinFF/O69/w10-h-moll-cfi", 2, 2),
    "maple-leaf-rag": (23, "JoplinS/maple", -4, 0),
}
OUT = Path(__file__).parent

def convert(source, fifths, lead):
    song = mido.MidiFile(source)
    signature = next(m for m in song if m.type == "time_signature")
    bpm = round(mido.tempo2bpm(next(m.tempo for m in song if m.type == "set_tempo")))
    notes = []
    for track in song.tracks:
        staff = 2 if track.name.startswith(("down", "lower", "bass", "lh")) else 1
        tick = 0
        pending = defaultdict(deque)
        for event in track:
            tick += event.time
            if event.type not in ("note_on", "note_off"):
                continue
            # Store integer eighths of a quarter beat and original MIDI velocity.
            t = round(tick * 8 / song.ticks_per_beat) + lead * 8
            key = event.channel, event.note
            if event.type == "note_on" and event.velocity:
                pending[key].append((t, event.velocity))
            elif pending[key]:  # Some LilyPond tracks send duplicate note-offs.
                start, velocity = pending[key].popleft()
                notes.append((start, event.note, max(t - start, 1), velocity, staff))
        assert not any(pending.values())
    denominator = signature.denominator
    beats = signature.numerator
    if denominator == 2:
        denominator, beats = 4, beats * 2
    return dict(bpm=bpm, beats=beats, denominator=denominator, fifths=fifths, notes=sorted(notes))

def build(cache):
    for slug, (number, name, fifths, lead) in SOURCES.items():
        url = f"https://www.mutopiaproject.org/ftp/{name}/{name.split('/')[-1]}"
        pdf = cache / f"{number}-a4.pdf"
        mid = cache / f"{number}.mid"
        if not pdf.exists():
            urlretrieve(url + "-a4.pdf", pdf)
        if not mid.exists():
            urlretrieve(url + ".mid", mid)
        assert pdf.read_bytes().startswith(b"%PDF")
        score = convert(mid, fifths, lead)
        (OUT / f"{slug}.json").write_text(json.dumps(score, separators=(',', ':')) + "\n")
        shutil.copyfile(pdf, OUT / f"{slug}.pdf")
        end = max(start + duration for start, _, duration, *_ in score["notes"])
        seconds = round(end / 8 * 60 / score["bpm"])
        print(slug, len(score["notes"]), f"{seconds // 60}:{seconds % 60:02d}")

if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        build(Path(sys.argv[1] if len(sys.argv) > 1 else temp))
