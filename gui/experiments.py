"""Person 4 — GUI Integration: opt-in Python helpers, never run by inference routes."""
from dataclasses import asdict
from uuid import uuid4
import json

from orbitmind import ENV_VERSION, SatelliteEnv
from train import train_agent, save_history
from train_person4 import evaluate
from .artifacts import Artifacts, MODEL_FILES, PROJECT
from .session import Policy


def evaluate_saved(agent_id, config, episodes=100, policy_seed=12345):
    """Reuse Person4 evaluation on seeds20000 onward, with private frozen policies."""
    if type(episodes) is not int or not 1 <= episodes <= 10000:
        raise ValueError("episodes must be1..10000")
    policy = Policy(Artifacts(), agent_id, config, policy_seed, robustness=True)
    return evaluate(policy.agent, config, episodes)


def train_new(agent_id, config, episodes=10000, start_seed=1000, policy_seed=42):
    """Fresh training only; explicit call, original train_agent and unique output path."""
    if agent_id not in MODEL_FILES or type(episodes) is not int or not 1 <= episodes <= 100000:
        raise ValueError("Choose a learned agent and1..100000 episodes")
    if any(type(s) is not int or s < 0 for s in (start_seed, policy_seed)):
        raise ValueError("Seeds must be nonnegative integers")
    folder = PROJECT / "gui_runs" / str(uuid4())
    folder.mkdir(parents=True, exist_ok=False)
    agent = MODEL_FILES[agent_id][0](seed=policy_seed)
    history = train_agent(SatelliteEnv(config), agent, episodes, start_seed)
    metadata = {"environment_version": ENV_VERSION, "environment_config": asdict(config),
                "config_signature": config.signature, "episodes": episodes,
                "training_seed_start": start_seed, "training_seed_end": start_seed + episodes - 1,
                "agent_seed": policy_seed, "marker": "Person 4 — GUI Integration"}
    agent.save(folder / "model.json", metadata=metadata)
    save_history(history, folder / "history.csv")
    (folder / "manifest.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return folder
