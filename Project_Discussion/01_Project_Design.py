# 01. PROJECT DESIGN | 3 marks | Simplified study notes
# Source: orbitmind.py > State, Action, Config, SatelliteEnv.step

# 1. Objective: capture observations and send them before deadlines.
# Deliver high-priority data while keeping the satellite powered.

# 2. State: eight values. TTL means ticks left before expiry.
# Mission status: 0 absent, 1 pending, 2 stored.
def state(s):
    return (s.ticks_left, s.battery, s.cloudy, s.outage_left,
            s.routine_status, s.routine_ttl,
            s.emergency_status, s.emergency_ttl)

# 3. Actions: one per tick, subject to env.valid_actions().
IDLE, CAPTURE, TRANSMIT, RECHARGE = 0, 1, 2, 3

# 4. Reward per tick under the default configuration.
# Missed priority includes expired and aborted requests this tick.
def reward(delivered_priority, missed_priority, invalid, battery):
    points = -0.1
    points += 10 * delivered_priority
    points -= 2 * missed_priority
    if invalid:
        points -= 2
    if battery == 0:
        points -= 203.4  # Config.failure_penalty for 24 ticks
    return points

# 5. Termination and success are different checks.
def done(s):
    return s.battery == 0 or s.ticks_left == 0

# Success requires survival and at least 60% of offered priority.
# 6. Challenges in the normal scenario.
battery_capacity = 6
cloud_probability = 0.20       # Clouds block capture
outage_probability = 0.10      # Outages block transmission
emergency_probability = 0.35   # At each orbit boundary
routine_lifetime = 6
emergency_lifetime = 4
