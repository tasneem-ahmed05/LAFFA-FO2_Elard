# B3. ONLINE RL | 1 bonus mark | Simplified study notes
# Live game: gui/online_learning.py > OnlineLearner.learn
# Session: gui/session.py > Simulation.command

# 1. Update one entry after an actual step, using the loaded agent.
def learn(learner, state, action, reward, next_state, done, valid, next_action=None):
    table = learner.agent
    before = table.get_q_values(state)[action]
    # SARSA also needs the action that will actually run next.
    learner.learn(state, action, reward, next_state, done, valid, next_action)
    after = table.get_q_values(state)[action]
    return before, after

# 2. Paired Bonus Lab test: gui/bonus.py > experiment and episode
# Start each run with the same trained flat policy and zero exploration.
def test(online):
    from gui.bonus import episode, frozen_pair
    policies = frozen_pair("flat", 42)
    for policy in policies:
        policy.epsilon = 0

    for i in range(50):
        level = 2 if i < 10 else 5
        # Mission 11 raises clouds from 20% to 50%, outages from 10% to 25%.
        # Only the online policy keeps updating. No restart of training.
        result = episode("flat", policies, 242 + i, online, level, report=True)
        yield result[0], result[1]  # Mission reward and success

# 3. Compare test(True) with test(False) over the same 50 seeds.
# The live game uses a private copy. Saved models stay unchanged.
