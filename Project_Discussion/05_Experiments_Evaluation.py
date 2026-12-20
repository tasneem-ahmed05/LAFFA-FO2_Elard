# 05. EXPERIMENTS AND EVALUATION | 2 marks | Study notes
# Source: train_person4.py > evaluate, learning_curves, compare

# 1. Rows from run_episode contain numeric rewards and boolean success.
def metrics(rows):
    n = len(rows)
    average_reward = sum(r["reward"] for r in rows) / n
    success_rate = 100 * sum(r["success"] for r in rows) / n
    return average_reward, success_rate

# 2. Each point summarizes a block of 1000 training episodes.
# Saved curve: results/person4/learning_curves.csv
def learning_curve(history):
    for start in range(0, len(history), 1000):
        block = history[start:start + 1000]
        reward, success = metrics(block)
        yield block[-1]["episode"], reward, success

# 3. Test the same trained policy under different conditions.
# evaluate uses training=False and seeds starting at 20000.
def test_conditions(agent):
    from copy import deepcopy
    from orbitmind import scenario
    from train_person4 import evaluate
    for name in ("normal", "low_battery", "cloudy", "outage", "stress"):
        episodes = 1000 if name == "normal" else 200
        summary, _ = evaluate(deepcopy(agent), scenario(name), episodes)
        print(name, summary)

# 4. Tuning examples from tuning.py and hyperparameter_tuning.py.
# Compare candidates on validation seeds before final testing.
episode_counts = [10000, 50000, 100000]
alpha_examples = [0.05, 0.2]
epsilon_decay_examples = [0.999, 0.9999]
