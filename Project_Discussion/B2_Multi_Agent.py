# B2. MULTI-AGENT RL | 1 bonus mark | Simplified study notes
# gui/bonus.py > episode, resolve, team_rewards, FlightTeam.plan
# Both agents see the same satellite state and share one battery.
from orbitmind import Action

IDLE, CAPTURE, TRANSMIT, RECHARGE = Action

# 1. Each trained policy requests an action from its own valid set.
def cooperate(robo, volt, state, valid, battery):
    payload_actions = [a for a in valid if a != RECHARGE]
    power_actions = [a for a in valid if a in (IDLE, RECHARGE)]
    payload = robo.choose(state, payload_actions, False)
    power = volt.choose(state, power_actions, False)

    # 2. Only one action runs. Power wins conflicts at low charge.
    conflict = payload != IDLE and power != IDLE
    if power == RECHARGE and (payload == IDLE or battery <= 2):
        return power, conflict
    return payload, conflict

# 3. Both share the mission reward. Battery is measured before acting.
def rewards(points, action, battery, conflict):
    shared = points - 0.5 * conflict
    robo = shared + 1 * (action == CAPTURE)
    volt = shared + 0.5 * (action == RECHARGE and battery <= 3)
    return robo, volt

# 4. Two Q-tables learn over 200 missions, then play without updates.
# Compare raw satellite reward and success against random valid actions.
def evaluate():
    from gui.bonus import experiment
    crew, random_agent = experiment("crew", 42)
    return crew, random_agent  # 50 test missions each
