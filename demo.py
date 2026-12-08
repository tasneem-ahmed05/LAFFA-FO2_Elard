"""Random valid-action smoke demonstration, not a trained agent or baseline."""

import argparse
from dataclasses import replace
import json
from pathlib import Path
import random

from orbitmind import Action, SatelliteEnv, replay, scenario


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", default="normal", choices=(
        "normal", "clear", "low_battery", "emergency", "cloudy", "outage", "stress"))
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--scripted", action="store_true",
                        help="six-tick clear-sky walkthrough with a live emergency injection")
    parser.add_argument("--save", type=Path, help="write a JSON command replay")
    parser.add_argument("--replay", type=Path, help="reconstruct a saved replay")
    args = parser.parse_args()
    if args.replay:
        env = replay(json.loads(args.replay.read_text(encoding="utf-8")))
        print(json.dumps(env.snapshot(), indent=2))
        return
    config = replace(scenario("clear"), horizon=6) if args.scripted else scenario(args.scenario)
    env = SatelliteEnv(config)
    state, info = env.reset(seed=args.seed)
    chooser = random.Random(args.seed + 1000)  # Separate policy randomness.
    if args.scripted:
        state, info = env.inject_emergency()
        script = iter((Action.CAPTURE, Action.RECHARGE, Action.TRANSMIT,
                       Action.CAPTURE, Action.RECHARGE, Action.TRANSMIT))
        print("SCRIPTED six-tick walkthrough; emergency injected at t=0; no learning")
    else:
        print(f"Scenario={args.scenario}, seed={args.seed}; RANDOM actions, no learning")
    print("Initial missions:", ", ".join(m["kind"] for m in info["missions"]))
    print("tick sector action     battery storage reward  events")
    while not info["terminated"]:
        action = next(script) if args.scripted else chooser.choice(env.valid_actions())
        tick, sector = info["tick"], info["sector"]
        state, reward, terminated, truncated, info = env.step(action)
        events = ", ".join(e["type"] for e in info["events"] if e["type"] != "action")
        print(f"{tick:4} {sector:6} {Action(action).name:10} {info['battery']:7} "
              f"{info['storage_used']:7} {reward:6.1f}  {events}")
    print(f"End: {info['termination_reason']}; total reward={info['total_reward']:.2f}")
    print(json.dumps(info["metrics"], indent=2))
    # This is an integrity check, not an evaluation of controller quality.
    assert replay(env.export_replay()).snapshot() == env.snapshot()
    print("Replay verified: identical final telemetry.")
    if args.save:
        args.save.parent.mkdir(parents=True, exist_ok=True)
        args.save.write_text(json.dumps(env.export_replay(), indent=2), encoding="utf-8")
        print(f"Saved replay to {args.save}")


if __name__ == "__main__":
    main()
