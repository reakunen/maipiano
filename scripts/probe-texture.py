"""Leave-one-composer-out two-hand texture experiments on approved catalog scores.
Train transition counts on three composers. For each held-out composer, corrupt
the independent single/chord evidence at known left-hand attack ticks, then
denoise it using either neighboring attacks or equal positions across bars.
Also train a four-state predictor for a masked quarter note.
This measures synthetic error correction, not actual audio transcription.
"""
import json
import random
from collections import Counter
from pathlib import Path


WORKS = {
    "clair-de-lune": "Debussy",
    "fur-elise": "Beethoven",
    "maple-leaf-rag": "Joplin",
    "prelude-in-e-minor": "Chopin",
    "the-entertainer": "Joplin",
    "waltz-in-b-minor": "Chopin",
}


def read(name):
    path = Path(__file__).resolve().parents[1] / "private" / "scores" / (name + ".json")
    return json.loads(path.read_text())


def work(name, staff):
    score = read(name)
    bar = score["beats"] * 32 // score["denominator"]
    counts = Counter(t for t, _, _, _, hand in score["notes"] if hand == staff)
    positions = sorted(counts)
    index = {t: i for i, t in enumerate(positions)}
    labels = [int(counts[t] > 1) for t in positions]
    links = {
        "adjacent": [i - 1 for i in range(len(labels))],
        "phase": [index.get(t - bar, -1) for t in positions],
    }
    return labels, links


def train(works, heldout, key):
    # Estimate P(label_i == label_j) with Laplace smoothing, symmetric across states.
    same, total = 1, 2
    for name, (labels, links) in works.items():
        if WORKS[name] == heldout:
            continue
        for i, j in enumerate(links[key]):
            if j != -1:
                total += 1
                same += int(labels[i] == labels[j])
    return same / total


def update(p, observed, error):
    yes = p * (1 - error if observed else error)
    no = (1 - p) * (error if observed else 1 - error)
    return yes / (yes + no)


def denoise(observations, prev, same, error):
    # Two-pass exact marginal probabilities on independent chains.
    left = [0.5] * len(prev)
    right = [0.5] * len(prev)

    def propagate(p, observed):
        chord = update(p, observed, error)
        return chord * same + (1 - chord) * (1 - same)

    for i, j in enumerate(prev):
        if j >= 0:
            left[i] = propagate(left[j], observations[j])
    for i in reversed(range(len(prev))):
        j = prev[i]
        if j >= 0:
            right[j] = propagate(right[i], observations[i])
    out = []
    for i, o in enumerate(observations):
        p = update(left[i], o, error)
        out.append(int(p + right[i] > 1))
    return out


def texture_trial(works, error, correlation):
    rng = random.Random(1729)
    counts = Counter()
    for name, (labels, links) in works.items():
        models = {key: train(works, WORKS[name], key) for key in links}
        for _ in range(50):
            flips = []
            for j in links["phase"]:
                repeat = correlation and j >= 0 and rng.random() < correlation
                flips.append(flips[j] if repeat else int(rng.random() < error))
            noisy = [y ^ flip for y, flip in zip(labels, flips)]
            predictions = {"raw": noisy}
            for key, same in models.items():
                predictions[key] = denoise(noisy, links[key], same, error)
            for key, pred in predictions.items():
                counts[key] += sum(a == b for a, b in zip(labels, pred))
            counts["total"] += len(labels)
    print(f"flip={error:.0%} repeat={correlation:.0%}",
          *(f"{key}={counts[key] / counts['total']:.2%}" for key in ("raw", "adjacent", "phase")))


# Separate, harder task. Hide contiguous quarter-note windows. No known
# onsets inside them. Predict each subdivision from visible context only.
def grid(name, hand, step):
    score = read(name)
    bar = score["beats"] * 32 // score["denominator"] // step
    assert bar >= 8 // step  # Prior and following bars must be outside the masked window.
    attacks = Counter()
    held = set()
    end = 0
    for t, _, length, _, staff in score["notes"]:
        end = max(end, t + length)
        if staff != hand:
            continue
        assert t % step == 0, "Off-grid attack"
        attacks[t // step] += 1
        held.update(range(t // step + 1, (t + length + step - 1) // step))
    labels = ["chord" if attacks[i] > 1 else "single" if attacks[i] else
              "hold" if i in held else "rest" for i in range((end + step - 1) // step)]
    return labels, bar


def contexts(labels, bar, start, use_phase, width):
    def visible(i):
        return labels[i] if 0 <= i < len(labels) else None

    edges = (visible(start - 1), visible(start + width))
    for i in range(start, min(start + width, len(labels))):
        # Back off to coarser contexts for rare combinations.
        base = (i % width,)
        if use_phase:
            previous, following = visible(i - bar), visible(i + bar)
            yield [base + edges + (previous, following), base + (previous, following),
                   base + edges, base]
        else:
            yield [base + edges, base]


def predict(works, width, phase, balance=False):
    # Keep every excerpt of one composer in the same fold.
    predictions = {}
    for composer in sorted(set(WORKS.values())):
        model = {}
        frequencies = Counter()
        for name, (labels, bar) in works.items():
            if WORKS[name] == composer:
                continue
            frequencies.update(labels)
            for start in range(0, len(labels), width):
                for i, keys in enumerate(contexts(labels, bar, start, phase, width), start):
                    for level, key in enumerate(keys):
                        model.setdefault((level, key), Counter())[labels[i]] += 1
        for name, (labels, bar) in works.items():
            if WORKS[name] != composer:
                continue
            predictions[name] = []
            for start in range(0, len(labels), width):
                for keys in contexts(labels, bar, start, phase, width):
                    for level, key in enumerate(keys):
                        counts = model.get((level, key), {})
                        if sum(counts.values()) >= 5:
                            prediction = max(counts, key=lambda label: counts[label] /
                                             (frequencies[label] if balance else 1))
                            predictions[name].append(prediction)
                            break
                    else:
                        raise ValueError("Missing training examples")
    return predictions


ATTACKS = {"single", "chord"}


def report(matrix):
    scores = []
    for label in ("rest", "hold", "single", "chord"):
        total = sum(n * ((a == label) + (b == label)) for (a, b), n in matrix.items())
        scores.append(2 * matrix[label, label] / total)
        print(f"{label} F1={scores[-1]:.3f}", end=" ")
    added = sum(n for (a, b), n in matrix.items() if a not in ATTACKS and b in ATTACKS)
    lost = sum(n for (a, b), n in matrix.items() if a in ATTACKS and b not in ATTACKS)
    print(f"macro F1={sum(scores) / len(scores):.3f}, false attacks={added}, missed attacks={lost}")


def masked_quarters():
    # Retain the original lower-staff sixteenth benchmark for comparison.
    works = {name: grid(name, 2, 2) for name in WORKS}
    for phase, balance in ((False, False), (True, False), (True, True)):
        predictions = predict(works, 4, phase, balance)
        matrix = Counter()
        for name, (labels, _) in works.items():
            matrix.update(zip(labels, predictions[name], strict=True))
        print("Left hand, sixteenths", "bar context" if phase else "local", "balanced" if balance else "")
        report(matrix)


def both_hands():
    # Preserve 32nds in the upper staff. Mask the SAME interval in both hands.
    right = {name: grid(name, 1, 1) for name in WORKS}
    left = {name: grid(name, 2, 1) for name in WORKS}
    pairs = {name: (list(zip(right[name][0], left[name][0], strict=True)), left[name][1])
             for name in WORKS}
    for mode in ("local", "separate", "joint"):
        if mode == "joint":
            predicted = predict(pairs, 8, True)
        else:
            r, l = (predict(hand, 8, mode != "local") for hand in (right, left))
            predicted = {name: list(zip(r[name], l[name], strict=True)) for name in WORKS}
        upper, lower = Counter(), Counter()
        correct = actual = proposed = 0
        for name, (truth, _) in pairs.items():
            for (r, l), (pr, pl) in zip(truth, predicted[name], strict=True):
                upper[r, pr] += 1
                lower[l, pl] += 1
                together = r in ATTACKS and l in ATTACKS
                guessed = pr in ATTACKS and pl in ATTACKS
                correct += together and guessed
                actual += together
                proposed += guessed
        print(f"{mode}, 32nds, simultaneous attack F1={2 * correct / (actual + proposed):.3f}")
        report(upper)
        report(lower)


if __name__ == "__main__":
    for hand in (2, 1):
        works = {name: work(name, hand) for name in WORKS}
        print("Left" if hand == 2 else "Right", sum(len(labels) for labels, _ in works.values()),
              "attacks,", sum(sum(labels) for labels, _ in works.values()), "chord attacks")
        for name, (labels, _) in works.items():
            states, _ = grid(name, hand, step=2 if hand == 2 else 1)
            print(f"{name}: {len(labels)} attacks, {sum(labels) / len(labels):.1%} chords, "
                  f"{states.count('rest') / len(states):.1%} of grid silent")
        for noise in (0, .1, .25):
            texture_trial(works, noise, 0)
        texture_trial(works, .25, .9)
    masked_quarters()
    both_hands()
