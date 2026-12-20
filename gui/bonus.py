"""Paired, reproducible experiments using the live mission dynamics."""

from random import Random
from statistics import mean
from functools import lru_cache
from orbitmind import SatelliteEnv, Action, Config

GAMMA = 0.95
TRAIN = 200
TEST = 50
IDLE, CAPTURE, TRANSMIT, RECHARGE = Action


class Policy:
    def __init__(self, seed):
        self.q = {}
        self.rng = Random(seed)
        self.epsilon = 0.18
        self.previous = None

    def choose(self, state, actions, training, elapsed=1, reward=0):
        values = [self.q.get((state, a), 0.0) for a in actions]
        if training and self.previous is not None:
            self.update(reward + GAMMA**elapsed * max(values))
        action = (
            self.rng.choice(actions)
            if training and self.rng.random() < self.epsilon
            else actions[values.index(max(values))]
        )
        self.previous = state, action
        return action

    def update(self, target):
        old = self.q.get(self.previous, 0.0)
        self.q[self.previous] = old + 0.25 * (target - old)

    def finish(self, reward, training):
        if training:
            self.update(reward)
        self.previous = None


def observation(sector, state):
    return (
        sector,
        state.battery,
        state.routine_status,
        state.emergency_status,
        state.cloudy,
        bool(state.outage_left),
    )


def resolve(payload, power, battery):
    return power if power and (not payload or battery <= 2) else payload


def team_rewards(r, action, battery, conflict):
    return [
        r + (action == CAPTURE) - 0.5 * conflict,
        r + 0.5 * (action == RECHARGE and battery <= 3) - 0.5 * conflict,
    ]


def boundary(goal, duration, battery):
    if goal is None:
        return "initial"
    if goal == "Energy" and battery >= 5:
        return "charged"
    if duration >= 3:
        return "limit"
    return None


def episode(mode, policies, seed, training, level=2, report=False, config=None):
    env = SatelliteEnv(
        config or Config(cloud_probability=0.1 * level, outage_probability=0.05 * level)
    )
    state, _ = env.reset(seed=seed)
    first, second = policies
    rewards = [0.0, 0.0]
    totals = [0.0, 0.0]
    trace = []
    duration = 0
    option_return = 0.0
    goal = None
    while True:
        actions = env.valid_actions()
        key = observation(env.sector, state)
        if mode == "crew":
            # Both agents submit simultaneous requests on one satellite bus.
            payload = first.choose(
                key, [a for a in actions if a != RECHARGE], training, reward=rewards[0]
            )
            power = second.choose(
                key,
                [a for a in actions if a in (IDLE, RECHARGE)],
                training,
                reward=rewards[1],
            )
            conflict = bool(payload and power)
            action = resolve(payload, power, state.battery)
            decision = f"{payload.name} / {power.name}"
        elif mode == "hierarchy":
            if boundary(goal, duration, state.battery):
                goal = first.choose(
                    key, ["Science", "Energy"], training, duration, option_return
                )
                duration, option_return = 0, 0.0
            action = second.choose((key, goal), actions, training, reward=rewards[1])
            decision = f"{goal} · step {duration+1}"
        elif mode == "flat":
            action = first.choose(key, actions, training, reward=rewards[0])
            decision = "Direct"
        else:
            action = first.rng.choice(actions)
            decision = "Random"
        nxt, r, done, _, info = env.step(action)
        if mode == "crew":
            rewards = team_rewards(r, action, state.battery, conflict)
        elif mode == "hierarchy":
            option_return += GAMMA**duration * r
            duration += 1
            intrinsic = (
                nxt.battery - state.battery
                if goal == "Energy"
                else int(action in (CAPTURE, TRANSMIT))
            )
            rewards = [r, r + intrinsic]
        else:
            rewards = [r, 0.0]
        for i in range(2):
            totals[i] += rewards[i]
        if not training or report:
            trace.append(
                [info["tick"], decision, action.name, nxt.battery, round(r, 2)]
            )
        if done:
            if mode != "random":
                first.finish(
                    option_return if mode == "hierarchy" else rewards[0], training
                )
                if mode != "flat":
                    second.finish(rewards[1], training)
            return info["total_reward"], info["metrics"]["success"], totals, trace
        state = nxt


@lru_cache(maxsize=8)
def experiment(kind, seed):
    rows = []
    runs = []
    pairs = {
        "crew": ("crew", "random"),
        "hierarchy": ("hierarchy", "flat"),
        "adaptive": ("adaptive", "fixed"),
        "online": ("online", "frozen"),
    }
    for label in pairs[kind]:
        mode = label if kind in ("crew", "hierarchy") else "flat"
        policies = Policy(seed), Policy(seed + 1)
        curve = []
        if mode != "random":
            for start in range(0, TRAIN, 25):
                curve.append(
                    round(
                        mean(
                            episode(mode, policies, seed + i, True)[0]
                            for i in range(start, start + 25)
                        ),
                        2,
                    )
                )
        # Match greedy action selection during evaluation, including the online arm.
        for policy in policies:
            policy.epsilon = 0.0
        results = []
        windows = []
        level = 2
        for i in range(TEST):
            if kind == "online" and i == 10:
                level = 5
            results.append(
                episode(
                    mode, policies, seed + TRAIN + i, label == "online", level, True
                )
            )
            if (i + 1) % 10 == 0:
                avg = mean(r[0] for r in results[-10:])
                rate = mean(r[1] for r in results[-10:])
                windows.append([i + 1, level, round(avg, 2), round(100 * rate)])
                if label == "adaptive":
                    if avg >= 20 and rate >= 0.5:
                        level = min(5, level + 1)
                    elif avg < 0 or rate < 0.3:
                        level = max(0, level - 1)
        runs.append(results)
        rows.append(
            dict(
                mode=label,
                windows=windows,
                curve=curve,
                reward=round(mean(r[0] for r in results), 2),
                success=round(100 * mean(r[1] for r in results), 1),
                agents=[round(mean(r[2][i] for r in results), 2) for i in range(2)],
            )
        )
    # Prefer the first different score, regardless of which arm scores higher.
    start = 10 if kind == "online" else 0
    example = start
    difference = None
    indices = sorted(
        range(start, TEST),
        key=lambda i: round(runs[0][i][0], 2) == round(runs[1][i][0], 2),
    )
    for i in indices:
        left, right = (run[i][3] for run in runs)
        difference = next((a[0] for a, b in zip(left, right) if a[2] != b[2]), None)
        if difference is not None:
            example = i
            break
    for row, run in zip(rows, runs):
        reward, success, _, trace = run[example]
        row.update(
            trace=trace,
            mission=example + 1,
            difference=difference,
            example_reward=round(reward, 2),
            example_success=success,
        )
    return rows


@lru_cache(maxsize=6)
def trained(mode, seed):
    """Share only learned values. Episode state belongs to each session."""
    pair = Policy(seed), Policy(seed + 1)
    for i in range(TRAIN):
        episode(mode, pair, seed + i, True)
    return tuple(p.q for p in pair)


def frozen_pair(mode, seed):
    pair = Policy(seed), Policy(seed + 1)
    if mode != "random":
        for policy, values in zip(pair, trained(mode, seed)):
            policy.q = values.copy()
    return pair


class FlightTeam:
    models = []

    def __init__(self, mode, policy_seed, seed, config):
        self.mode = mode
        self.first, self.second = frozen_pair(mode, policy_seed)
        self.goal = None
        self.duration = 0
        self.totals = [0.0, 0.0]
        baseline = "flat" if mode == "hierarchy" else "random"
        score, success, _, trace = episode(
            baseline, frozen_pair(baseline, policy_seed), seed, False, config=config
        )
        self.reference = dict(
            mode=baseline, reward=round(score, 2), success=success, steps=len(trace)
        )

    def plan(self, env):
        state = env.state()
        key = observation(env.sector, state)
        actions = env.valid_actions()
        if self.mode == "crew":
            payload = self.first.choose(
                key, [a for a in actions if a != RECHARGE], False
            )
            power = self.second.choose(
                key, [a for a in actions if a in (IDLE, RECHARGE)], False
            )
            return resolve(payload, power, state.battery), dict(
                payload=payload.name, power=power.name, conflict=bool(payload and power)
            )
        reason = boundary(self.goal, self.duration, state.battery)
        goal = (
            self.first.choose(key, ["Science", "Energy"], False)
            if reason
            else self.goal
        )
        action = self.second.choose((key, goal), actions, False)
        return action, dict(
            goal=goal,
            step=1 if reason else self.duration + 1,
            reason=reason,
            previous=self.goal,
        )

    def commit(self, plan, action, battery, r, after):
        if self.mode == "crew":
            rewards = team_rewards(r, action, battery, plan["conflict"])
            self.totals = [a + b for a, b in zip(self.totals, rewards)]
            return dict(totals=[round(x, 2) for x in self.totals], rewards=rewards)
        self.goal, self.duration = plan["goal"], plan["step"]
        end = (
            "terminal"
            if after["terminated"]
            else boundary(self.goal, self.duration, after["battery"])
        )
        return dict(end=end)
