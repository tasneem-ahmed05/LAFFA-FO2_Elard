# 03. ENSEMBLE AGENT | 2 marks | Simplified study notes
# Source: ensemble_person4.py > EnsembleAgent.select_action
from collections import Counter

# 1. Q-Learning, SARSA and Expected SARSA each vote once.
def vote(agents, state, valid):
    votes = Counter()
    for agent in agents:
        action = agent.select_action(state, valid, training=False)
        votes[action] += 1

    # 2. Compare vote counts first, then total Q, then lowest ID.
    def rank(action):
        total_q = sum(a.get_q_values(state)[action] for a in agents)
        return votes[action], total_q, -int(action)

    return max(votes, key=rank)

# 3. Compare trained policies on matching test seeds.
# Source: train_person4.py > compare, evaluate
def compare(policies, config):
    from copy import deepcopy
    from train_person4 import evaluate
    for name, policy in policies.items():
        summary, _ = evaluate(deepcopy(policy), config, 1000)
        print(name, summary["average_reward"], summary["success_rate"])

# Saved results: results/person4/comparison.csv (normal, 1000 runs)
# Policy              Mean reward    Success
# Q-Learning             44.4940      63.0%
# SARSA                  42.4754      61.9%
# Expected SARSA         44.8540      65.9%
# Ensemble               44.3980      64.9%
# Expected SARSA led on both metrics in this scenario.
