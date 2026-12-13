"""Real environment frames for isolated browser presentation tests; never production controls."""
import contextlib
import io
import json
from uuid import uuid4
from gui.artifacts import Artifacts
from gui.session import Simulation

def generate():
    cases = {}
    for name in ("normal", "clear", "cloudy", "outage", "emergency", "stress"):
        sim = Simulation(Artifacts(), dict(agent="q_learning", scenario=name, seed=20000,
                         policy_seed=12345, parameters={}, robustness=name != "normal"))
        frame = sim.read()
        while True:
            s = frame["snapshot"]
            if s["cloudy"] and s["capture_target_id"] is not None:
                cases.setdefault("cloud", frame)
            if s["battery"] > 0 and s["battery"] <= 2:
                cases.setdefault("low", frame)
            for kind, event in (("outage", "ground_station_failed"), ("recovery", "ground_station_restored"), ("expired", "mission_expired")):
                if any(e["type"] == event for e in s["events"]):
                    cases.setdefault(kind, frame)
            if any(e["type"] == "mission_arrived" and e.get("kind") == "emergency" for e in s["events"]):
                cases.setdefault("emergency", frame)
            if s["terminated"]:
                cases.setdefault("success" if s["metrics"]["success"] else "unsuccessful", frame)
                break
            frame = sim.command(dict(command_id=str(uuid4()), expected_revision=frame["revision"],
                                op="step", action=None, seed=None, duration=None))
    # Rare depletion is a real manual idle in an isolated test session, not an agent claim.
    sim = Simulation(Artifacts(), dict(agent="q_learning", scenario="low_battery", seed=20000,
                     policy_seed=12345, parameters={"initial_battery": 1}, robustness=True))
    cases["depleted"] = sim.command(dict(command_id=str(uuid4()), expected_revision=0,
                         op="step", action=0, seed=None, duration=None))
    return cases

if __name__ == "__main__":
    with contextlib.redirect_stdout(io.StringIO()):
        fixtures = generate()
    print(json.dumps(fixtures))
