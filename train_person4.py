# Person 4 — Train Expected SARSA and evaluate the ensemble
import argparse
import csv
from copy import deepcopy
from dataclasses import asdict
from pathlib import Path

from orbitmind import ENV_VERSION, SatelliteEnv, scenario
from baseline import RuleBasedAgent
from train import train_agent, run_episode, save_history
from expected_sarsa_person4 import ExpectedSARSAAgent
from ensemble_person4 import EnsembleAgent, load_agents

RESULTS = Path("results/person4")
MODEL = "models/expected_sarsa_person4_model.json"
EPISODES = 10000
TRAIN_SEED = 1000
TEST_SEED = 20000
TEST_EPISODES = 1000
ROBUSTNESS_EPISODES = 200
AGENT_SEED = 42
EVAL_SEED = 12345
SCENARIOS = ("normal", "low_battery", "cloudy", "outage", "stress")
NAMES = ("q_learning", "sarsa", "expected_sarsa", "ensemble", "baseline")


def train_expected(config):
    agent = ExpectedSARSAAgent(seed=AGENT_SEED)
    history = train_agent(SatelliteEnv(config), agent, EPISODES, TRAIN_SEED)
    save_history(history, RESULTS / "expected_sarsa_history.csv")
    agent.save(MODEL, metadata={
        "algorithm": agent.algorithm, "scenario": "normal", "episodes": EPISODES,
        "training_seed_start": TRAIN_SEED,
        "training_seed_end": TRAIN_SEED + EPISODES - 1,
        "agent_seed": AGENT_SEED, "environment_version": ENV_VERSION,
        "environment_config": asdict(config), "config_signature": config.signature,
    })


def evaluate(agent, config, episodes):
    env = SatelliteEnv(config)
    rows = [run_episode(env, agent, TEST_SEED + i, training=False)
            for i in range(episodes)]
    summary = {
        "average_reward": round(sum(r["reward"] for r in rows) / len(rows), 4),
        "success_rate": round(100 * sum(r["success"] for r in rows) / len(rows), 4),
        "survival_rate": round(100 * sum(r["survived"] for r in rows) / len(rows), 4),
    }
    return summary, rows


def compare(agents):
    comparison = []
    for name in SCENARIOS:
        # Evaluate copies so unknown states and tie-breaking cannot alter saved agents.
        members = deepcopy(agents)
        for agent in members:
            agent.rng.seed(EVAL_SEED)
        policies = [*members, EnsembleAgent(deepcopy(members)), RuleBasedAgent()]
        episodes = TEST_EPISODES if name == "normal" else ROBUSTNESS_EPISODES
        for label, agent in zip(NAMES, policies):
            summary, rows = evaluate(agent, scenario(name), episodes)
            save_history(rows, RESULTS / f"{name}_{label}_evaluation.csv")
            comparison.append({"scenario": name, "algorithm": label, "episodes": episodes, **summary})
            print(name, label, summary)
    save_history(comparison, RESULTS / "comparison.csv")


def learning_curves():
    rows = []
    paths = ("results/q_learning_history.csv", "results/sarsa_history.csv",
             RESULTS / "expected_sarsa_history.csv")
    for name, path in zip(NAMES[:3], paths):
        with open(path, newline="", encoding="utf-8") as file:
            history = list(csv.DictReader(file))
        for start in range(0, len(history), 1000):
            block = history[start:start + 1000]
            rows.append({"algorithm": name, "episode": block[-1]["episode"],
                         "average_reward": round(sum(float(r["reward"]) for r in block) / len(block), 4),
                         "success_rate": round(100 * sum(r["success"] == "True" for r in block) / len(block), 4)})
    save_history(rows, RESULTS / "learning_curves.csv")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Person 4: train and evaluate")
    parser.add_argument("--evaluate-only", action="store_true")
    args = parser.parse_args()
    config = scenario("normal")
    if not args.evaluate_only:
        train_expected(config)
    compare(load_agents(config))
    learning_curves()
