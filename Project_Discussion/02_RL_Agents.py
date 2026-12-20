# 02. RL AGENTS | 3 marks | Simplified study notes
# Sources: q_learning.py, sarsa.py, expected_sarsa_person4.py > update
# Training: train.py > run_episode and train_agent

# 1. Q-Learning defaults. Each state starts with four zero values.
alpha, gamma = 0.1, 0.99
Q = {}

# 2. Epsilon-greedy selection among valid actions during training.
def choose(state, valid, epsilon, rng):
    values = Q.setdefault(state, [0.0] * 4)
    if rng.random() < epsilon:
        return rng.choice(valid)
    best = max(values[a] for a in valid)
    return rng.choice([a for a in valid if values[a] == best])

# 3. The three algorithms differ in the next value they use.
# next_q contains Q(s', a) for all four actions.
def next_value(method, next_q, valid, done, epsilon, next_action=None):
    if done:
        return 0
    values = [next_q[a] for a in valid]
    if method == "q_learning":  # Best possible next action
        return max(values)
    if method == "sarsa":       # Actual next action
        return next_q[next_action]
    if method == "expected_sarsa":  # Average under epsilon-greedy
        mean = sum(values) / len(values)
        return (1 - epsilon) * max(values) + epsilon * mean
    raise ValueError(method)

# 4. Shared update. Each real agent owns a separate table.
def update(state, action, reward, future):
    values = Q.setdefault(state, [0.0] * 4)
    target = reward + gamma * future
    values[action] += alpha * (target - values[action])

# 5. One episode runs until termination. Exploration decays after it.
def train(env, agent, episodes=10000):
    from train import run_episode
    for i in range(episodes):
        run_episode(env, agent, seed=1000 + i, training=True)
        agent.decay_epsilon()
