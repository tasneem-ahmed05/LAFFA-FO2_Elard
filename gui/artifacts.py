"""Person 4 — GUI Integration: read-only, project-relative artifact access."""
import csv
from hashlib import sha256
import json
import math
from pathlib import Path
from types import MappingProxyType

from orbitmind import Config, ENV_VERSION, State
from q_learning import QLearningAgent
from sarsa import SARSAAgent
from expected_sarsa_person4 import ExpectedSARSAAgent

PROJECT = Path(__file__).resolve().parents[1]
MODEL_FILES = {
    "q_learning": (QLearningAgent, "q_learning_model.json", "Q-Learning"),
    "sarsa": (SARSAAgent, "sarsa_model.json", "SARSA"),
    "expected_sarsa": (ExpectedSARSAAgent, "expected_sarsa_person4_model.json", "Expected SARSA"),
}
AGENTS = (*MODEL_FILES, "ensemble", "baseline")
SCENARIOS = ("normal", "low_battery", "cloudy", "outage", "stress", "clear", "emergency")


class IntegrationError(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


class InferenceOnly:
    """Keep inherited greedy selection; unknown states read zero without insertion."""
    def get_q_values(self, state):
        return self.q_table.get(state, (0.0,) * 4)

    def update(self, *args, **kwargs):
        raise RuntimeError("Inference agents cannot train")

    def save(self, *args, **kwargs):
        raise RuntimeError("Inference agents cannot overwrite model files")


class InferenceQ(InferenceOnly, QLearningAgent):
    pass


class InferenceSARSA(InferenceOnly, SARSAAgent):
    pass


class InferenceExpected(InferenceOnly, ExpectedSARSAAgent):
    pass


INFERENCE = dict(zip(MODEL_FILES, (InferenceQ, InferenceSARSA, InferenceExpected)))


class Artifacts:
    def __init__(self, project=PROJECT):
        self.project = Path(project).resolve()

    def model(self, agent_id):
        if agent_id not in MODEL_FILES:
            raise IntegrationError(422, "Unknown learned agent")
        _, filename, algorithm = MODEL_FILES[agent_id]
        path = self.project / "models" / filename
        try:
            raw = path.read_bytes()
            data = json.loads(raw)
            meta = data["metadata"]
            config = Config(**meta["environment_config"])
            if (data["algorithm"] != algorithm or meta.get("environment_version") != ENV_VERSION
                    or meta.get("config_signature") != config.signature):
                raise ValueError("algorithm, version or config signature mismatch")
            for name in ("alpha", "gamma", "epsilon", "epsilon_min", "epsilon_decay"):
                value = data[name]
                if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= 1:
                    raise ValueError(f"invalid {name}")
            seen = set()
            for row in data["q_table"]:
                state, values = row["state"], row["q_values"]
                if (len(state) != len(State._fields) or any(type(v) is not int for v in state)
                        or len(values) != 4 or any(type(v) not in (int, float) or not math.isfinite(v) for v in values)):
                    raise ValueError("invalid state or Q-value row")
                key = tuple(state)
                t, battery, cloud, outage, rs, rt, es, et = state
                if (key in seen or not 0 <= t <= config.horizon
                        or not 0 <= battery <= config.battery_capacity or cloud not in (0, 1)
                        or not 0 <= outage <= config.outage_duration
                        or rs not in (0, 1, 2) or es not in (0, 1, 2)
                        or not 0 <= rt <= config.routine_lifetime or not 0 <= et <= config.emergency_lifetime
                        or (rs == 0) != (rt == 0) or (es == 0) != (et == 0) or rs == es == 2):
                    raise ValueError("duplicate or out-of-range state")
                seen.add(key)
            return path, data, sha256(raw).hexdigest()
        except FileNotFoundError as error:
            raise IntegrationError(503, f"Missing trained model: {filename}") from error
        except (ValueError, KeyError, TypeError, OSError) as error:
            raise IntegrationError(503, f"Invalid trained model {filename}: {error}") from error

    def load(self, agent_id, seed):
        path, data, digest = self.model(agent_id)
        agent = INFERENCE[agent_id](seed=seed)
        # Reuse the original loader, then freeze its table for GUI inference.
        agent.load(path)
        agent.q_table = MappingProxyType({s: tuple(q) for s, q in agent.q_table.items()})
        return agent, {"agent": agent_id, "file": path.relative_to(self.project).as_posix(),
                       "sha256": digest, "metadata": data["metadata"], "states": len(agent.q_table)}

    def catalog(self):
        rows = []
        for name in AGENTS:
            row = {"id": name, "secondary": name == "baseline", "has_q_values": name in MODEL_FILES}
            try:
                sources = MODEL_FILES if name == "ensemble" else (name,) if name in MODEL_FILES else ()
                row["models"] = [{"agent": n, "sha256": self.model(n)[2]} for n in sources]
                row["available"] = True
            except IntegrationError as error:
                row.update(available=False, error=str(error))
            rows.append(row)
        return rows

    def datasets(self):
        root = self.project / "results"
        return [{"id": p.relative_to(root).as_posix(), "bytes": p.stat().st_size,
                 "kind": "json" if p.suffix == ".json" else "csv"}
                for p in sorted(root.rglob("*")) if p.suffix in (".csv", ".json") and p.is_file()]

    def read_result(self, dataset_id, offset=0, limit=100):
        available = {d["id"] for d in self.datasets()}
        if dataset_id not in available:
            raise IntegrationError(404, "Unknown saved result ID")
        path = (self.project / "results" / dataset_id).resolve()
        if not path.is_relative_to((self.project / "results").resolve()):
            raise IntegrationError(422, "Result path outside results directory")
        try:
            if path.suffix == ".json":
                return {"dataset_id": dataset_id, "data": json.loads(path.read_text(encoding="utf-8"))}
            with path.open(newline="", encoding="utf-8-sig") as stream:
                reader = csv.DictReader(stream)
                columns, page, count = reader.fieldnames, [], 0
                for count, row in enumerate(reader, 1):
                    if offset < count <= offset + limit:
                        page.append(row)
            return {"dataset_id": dataset_id, "columns": columns, "total_rows": count,
                    "offset": offset, "limit": limit, "rows": page,
                    "value_format": "CSV strings retained; booleans are True/False"}
        except (OSError, ValueError, csv.Error) as error:
            raise IntegrationError(503, f"Cannot read saved result: {error}") from error
