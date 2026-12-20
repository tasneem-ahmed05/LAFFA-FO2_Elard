"""Speaker-dependent isolated word recognition at 16 kHz."""

import numpy as np
from fastapi import HTTPException
from pydantic import BaseModel, Field

WORDS = ("Start", "Stop", "Reset")
STATES = 6


class Speech(BaseModel):
    samples: list[list[float]] = Field(min_length=0, max_length=9)
    query: list[float]


def mfcc(audio):
    x = np.asarray(audio, dtype=float)
    if x.ndim != 1 or not 1600 <= len(x) <= 32000 or not np.isfinite(x).all():
        raise ValueError("Invalid recording")
    x = x - x.mean()
    frames = np.lib.stride_tricks.sliding_window_view(x, 400)[::160]
    energy = np.sqrt(np.mean(frames**2, axis=1))
    active = np.flatnonzero(energy > max(0.003, energy.max() * 0.075))
    if len(active) < 10:
        raise ValueError("Too quiet. Move closer and retry.")
    frames = frames[max(0, active[0] - 4) : active[-1] + 5]
    spectrum = (
        abs(np.fft.rfft((frames[:, 1:] - 0.97 * frames[:, :-1]) * np.hamming(399), 512))
        ** 2
    )
    hz = 700 * (np.exp(np.linspace(0, np.log1p(8000 / 700), 28)) - 1)
    freq = np.fft.rfftfreq(512, 1 / 16000)
    bank = np.array(
        [
            np.maximum(0, np.minimum((freq - a) / (b - a), (c - freq) / (c - b)))
            for a, b, c in zip(hz, hz[1:], hz[2:])
        ]
    )
    dct = np.cos(np.pi / 26 * (np.arange(26) + 0.5)[:, None] * np.arange(1, 14))
    return np.log(spectrum @ bank.T + 1e-9) @ dct


def train(examples):
    # Uniform temporal alignment. Fit two diagonal Gaussian components per state by EM.
    aligned = [np.array_split(x, STATES) for x in examples]
    models = []
    for block in zip(*aligned):
        x = np.vstack(block)
        means = x[[0, -1]]
        var = np.ones_like(means)
        weights = np.array([0.5, 0.5])
        for _ in range(8):
            scores = log_density(x, means, var, weights)
            resp = np.exp(scores - np.logaddexp.reduce(scores, axis=1, keepdims=True))
            counts = resp.sum(axis=0) + 1e-8
            weights = counts / counts.sum()
            means = resp.T @ x / counts[:, None]
            var = np.maximum(0.18, resp.T @ (x * x) / counts[:, None] - means**2)
        models.append((means, var, weights))
    return models


def log_density(x, means, var, weights):
    return np.log(weights) - 0.5 * (
        np.log(2 * np.pi * var) + (x[:, None] - means) ** 2 / var
    ).sum(axis=2)


def score(model, x):
    # Left-to-right Viterbi path, fixed self and advance probabilities.
    emissions = np.array(
        [np.logaddexp.reduce(log_density(x, *g), axis=1) for g in model]
    ).T
    path = np.full(STATES, -np.inf)
    path[0] = emissions[0, 0]
    for row in emissions[1:]:
        stay = path + np.log(0.88)
        stay[-1] = path[-1]
        path = row + np.maximum(stay, np.r_[-np.inf, path[:-1] + np.log(0.12)])
    return path[-1] / len(x)


def recognize(data: Speech):
    try:
        samples = [mfcc(x) for x in data.samples]
        query = mfcc(data.query)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if not samples:
        return {"ready": True}
    if len(samples) != 9:
        raise HTTPException(422, "Record three samples per command")
    stack = np.vstack(samples)
    center, scale = stack.mean(0), stack.std(0) + 1e-6
    samples = [(x - center) / scale for x in samples]
    scores = [
        score(train(samples[i : i + 3]), (query - center) / scale)
        for i in range(0, 9, 3)
    ]
    top, runner = sorted(scores, reverse=True)[:2]
    return {
        "command": (
            WORDS[int(np.argmax(scores))] if top - runner > 0.25 and top > -32 else None
        )
    }
