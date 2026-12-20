# B4. ADAPTIVE ENVIRONMENT | 1 bonus mark | Simplified study notes
# Bonus Lab: gui/bonus.py > experiment and episode
# AI Challenge has separate live events in challenge.js > applyAdaptiveEnvironment.

# 1. Review the last ten missions. Success is a fraction from 0 to 1.
def adjust(level, rewards, successes):
    average = sum(rewards) / len(rewards)
    rate = sum(successes) / len(successes)
    if average >= 20 and rate >= 0.50:
        return min(5, level + 1)
    if average < 0 or rate < 0.30:
        return max(0, level - 1)
    return level

# 2. Apply the new level to the next block of missions.
def conditions(level):
    cloud_probability = 0.10 * level
    outage_probability = 0.05 * level
    return cloud_probability, outage_probability

# 3. Same frozen policy and test seeds. Only difficulty can change.
def compare():
    from gui.bonus import experiment
    adaptive, fixed = experiment("adaptive", 42)
    for run in (adaptive, fixed):
        # Each row shows the level used during that block.
        for end, level, reward, percent in run["windows"]:
            print(run["mode"], end, level, reward, percent)

# Fixed stays at level 2. Adaptive starts at 2 and responds to results.
