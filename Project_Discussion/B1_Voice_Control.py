# B1. VOICE CONTROL | 1 bonus mark | Simplified study notes
# Source: gui/speech.py > mfcc, train, score, recognize

# 1. MFCC core after silence trimming. Audio is sampled at 16 kHz.
# Each frame has 400 samples. The next starts 160 samples later.
def features(frames, mel_bank, dct):
    import numpy as np
    signal = frames[:, 1:] - 0.97 * frames[:, :-1]
    spectrum = abs(np.fft.rfft(signal * np.hamming(399), 512)) ** 2
    mel_energy = spectrum @ mel_bank.T       # 26 mel filters
    return np.log(mel_energy + 1e-9) @ dct   # 13 coefficients

# 2. One GMM-HMM per word, three recordings per word.
# train splits each recording into 6 ordered states.
# Each state fits 2 Gaussian components over 8 EM iterations.
# score uses Viterbi to find the best path through the states.
# A non-final state can stay (0.88) or advance (0.12).
def identify(samples, query):
    from gui.speech import mfcc, train, score
    import numpy as np
    words = ["Start", "Stop", "Reset"]
    examples = [mfcc(x) for x in samples]
    data = np.vstack(examples)
    mean, scale = data.mean(0), data.std(0) + 1e-6
    examples = [(x - mean) / scale for x in examples]
    test = (mfcc(query) - mean) / scale
    scores = {}
    for i, word in enumerate(words):
        model = train(examples[3*i:3*i+3])
        scores[word] = score(model, test)

    # 3. Reject weak or ambiguous commands.
    best, second = sorted(scores.values(), reverse=True)[:2]
    if best > -32 and best - second > 0.25:
        return max(scores, key=scores.get)
    return None

# 4. gui/static/voice.js > record.onclick clicks the matching button.
buttons = {"Start": "play", "Stop": "pause", "Reset": "reset"}
# speechSynthesis reads the response after an accepted command.
