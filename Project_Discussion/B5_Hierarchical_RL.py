# B5. HIERARCHICAL RL | 1 bonus mark | Simplified study notes
# gui/bonus.py > boundary, episode, Policy.choose, FlightTeam.plan
from orbitmind import Action

# 1. Nova chooses a goal. Each goal lasts up to three actions.
def decide(nova, robo, state, battery, valid, goal, steps):
    charged = goal == "Energy" and battery >= 5
    if goal is None or steps >= 3 or charged:
        goal = nova.choose(state, ["Science", "Energy"], False)
        steps = 0

    # 2. Robo sees the state AND the goal before selecting an action.
    action = robo.choose((state, goal), valid, False)
    return goal, action, steps + 1

# 3. During training, Robo earns an extra goal-specific incentive.
def worker_reward(goal, action, points, before, after):
    if goal == "Energy":
        return points + (after - before)
    return points + int(action in (Action.CAPTURE, Action.TRANSMIT))

# 4. Nova learns from mission rewards over the whole goal.
# The next value is zero when the mission ends.
def manager_target(rewards, best_next_value):
    gamma = 0.95
    total = sum(gamma ** i * r for i, r in enumerate(rewards))
    return total + gamma ** len(rewards) * best_next_value

# 5. Flat Q-learning picks actions directly without a manager.
def compare():
    from gui.bonus import experiment
    hierarchical, flat = experiment("hierarchy", 42)
    return hierarchical, flat  # 200 training and 50 test missions each
