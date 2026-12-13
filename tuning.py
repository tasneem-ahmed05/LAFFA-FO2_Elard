import json
from dataclasses import asdict
from pathlib import Path

from orbitmind import SatelliteEnv, scenario, ENV_VERSION
from q_learning import QLearningAgent
from train import train_agent, run_episode, save_history


# ==========================================
# 1. Experiment Settings
# ==========================================

EXPERIMENTS = [
    {"name": "exp_10k", "episodes": 10000},
    {"name": "exp_50k", "episodes": 50000},
    {"name": "exp_100k", "episodes": 100000}
]

TRAIN_SEED = 1000
AGENT_SEED = 42

VALIDATION_SEED = 200000
VALIDATION_EPISODES = 1000

TEST_SEED = 300000
TEST_EPISODES = 1000

MODEL_DIR = Path("models/tuning")
RESULT_DIR = Path("results/tuning")

# Person 4 — GUI Integration: importing the evaluator must not write to cwd.


# ==========================================
# 2. Evaluate Agent
# ==========================================

def evaluate_agent(agent, config, episodes, start_seed):

    env = SatelliteEnv(config)
    results = []

    original_table = agent.q_table
    original_rng_state = agent.rng.getstate()

    # Prevent evaluation from modifying the trained table
    agent.q_table = {
        state: values.copy()
        for state, values in original_table.items()
    }

    agent.rng.seed(12345)

    try:
        for i in range(episodes):

            result = run_episode(
                env,
                agent,
                seed=start_seed + i,
                training=False
            )

            results.append(result)

    finally:
        agent.q_table = original_table
        agent.rng.setstate(original_rng_state)

    avg_reward = sum(
        r["reward"] for r in results
    ) / episodes

    success_rate = sum(
        r["success"] for r in results
    ) / episodes * 100

    survival_rate = sum(
        r["survived"] for r in results
    ) / episodes * 100

    summary = {
        "average_reward": round(avg_reward, 4),
        "success_rate": round(success_rate, 4),
        "survival_rate": round(survival_rate, 4)
    }

    return summary, results


# ==========================================
# 3. Run One Experiment
# ==========================================

def run_experiment(experiment):

    name = experiment["name"]
    episodes = experiment["episodes"]

    print("\n" + "=" * 65)
    print(f"Experiment: {name}")
    print(f"Training Episodes: {episodes}")
    print("=" * 65)

    config = scenario("normal")
    env = SatelliteEnv(config)

    agent = QLearningAgent(
        alpha=0.1,
        gamma=0.99,
        epsilon=1.0,
        epsilon_min=0.05,
        epsilon_decay=0.999,
        seed=AGENT_SEED
    )

    # Train the agent

    history = train_agent(
        env,
        agent,
        episodes=episodes,
        start_seed=TRAIN_SEED
    )

    save_history(
        history,
        RESULT_DIR / f"{name}_history.csv"
    )

    # Save trained model

    model_path = MODEL_DIR / f"{name}_model.json"

    metadata = {
        "experiment": name,
        "scenario": "normal",
        "episodes": episodes,
        "agent_seed": AGENT_SEED,
        "training_seed_start": TRAIN_SEED,
        "training_seed_end": TRAIN_SEED + episodes - 1,
        "validation_seed_start": VALIDATION_SEED,
        "validation_episodes": VALIDATION_EPISODES,
        "environment_version": ENV_VERSION,
        "environment_config": asdict(config),
        "config_signature": config.signature
    }

    agent.save(
        model_path,
        metadata=metadata
    )

    # Validation

    print("\nStarting Validation...")

    summary, validation_results = evaluate_agent(
        agent,
        config,
        episodes=VALIDATION_EPISODES,
        start_seed=VALIDATION_SEED
    )

    save_history(
        validation_results,
        RESULT_DIR / f"{name}_validation.csv"
    )

    result = {
        "experiment": name,
        "episodes": episodes,
        "alpha": agent.alpha,
        "gamma": agent.gamma,
        "epsilon_decay": agent.epsilon_decay,
        "q_table_states": len(agent.q_table),
        **summary,
        "model_path": str(model_path)
    }

    print("\nValidation Results")
    print("-" * 50)

    print(f"Average Reward: {summary['average_reward']:.2f}")
    print(f"Success Rate: {summary['success_rate']:.2f}%")
    print(f"Survival Rate: {summary['survival_rate']:.2f}%")
    print(f"Q-Table States: {len(agent.q_table)}")

    return result


# ==========================================
# 4. Compare Experiments
# ==========================================

def compare_experiments(results):

    print("\n" + "=" * 75)
    print("EXPERIMENT COMPARISON")
    print("=" * 75)

    print(
        f"{'Experiment':<15}"
        f"{'Episodes':<12}"
        f"{'Reward':<12}"
        f"{'Success':<12}"
        f"{'Survival':<12}"
    )

    print("-" * 75)

    for result in results:

        print(
            f"{result['experiment']:<15}"
            f"{result['episodes']:<12}"
            f"{result['average_reward']:<12.2f}"
            f"{result['success_rate']:<12.2f}"
            f"{result['survival_rate']:<12.2f}"
        )

    # Select best model by average reward.
    # Use success and survival rates as tie-breakers.

    best = max(
        results,
        key=lambda r: (
            r["average_reward"],
            r["success_rate"],
            r["survival_rate"]
        )
    )

    print("\n" + "=" * 75)
    print("BEST MODEL")
    print("=" * 75)

    print(f"Experiment: {best['experiment']}")
    print(f"Episodes: {best['episodes']}")
    print(f"Average Reward: {best['average_reward']:.2f}")
    print(f"Success Rate: {best['success_rate']:.2f}%")
    print(f"Survival Rate: {best['survival_rate']:.2f}%")

    save_history(
        results,
        RESULT_DIR / "experiment_comparison.csv"
    )

    return best


# ==========================================
# 5. Final Held-Out Test
# ==========================================

def test_best_model(best):

    print("\n" + "=" * 65)
    print("FINAL TEST ON UNSEEN SEEDS")
    print("=" * 65)

    config = scenario("normal")
    agent = QLearningAgent()

    metadata = agent.load(best["model_path"])

    if metadata["config_signature"] != config.signature:
        raise ValueError("Environment configuration mismatch")

    summary, test_results = evaluate_agent(
        agent,
        config,
        episodes=TEST_EPISODES,
        start_seed=TEST_SEED
    )

    save_history(
        test_results,
        RESULT_DIR / "best_model_test.csv"
    )

    metadata["final_test_seed_start"] = TEST_SEED
    metadata["final_test_episodes"] = TEST_EPISODES
    metadata["final_test_results"] = summary

    agent.save(
        MODEL_DIR / "best_q_learning_model.json",
        metadata=metadata
    )

    final_summary = {
        "best_experiment": best,
        "final_test": summary
    }

    with (RESULT_DIR / "best_model_summary.json").open(
        "w", encoding="utf-8"
    ) as file:

        json.dump(final_summary, file, indent=4)

    print("\nFinal Test Results")
    print("-" * 50)

    print(f"Average Reward: {summary['average_reward']:.2f}")
    print(f"Success Rate: {summary['success_rate']:.2f}%")
    print(f"Survival Rate: {summary['survival_rate']:.2f}%")


# ==========================================
# 6. Main Function
# ==========================================

if __name__ == "__main__":

    # Person 4 — GUI Integration: retain CLI setup without import side effects.
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    RESULT_DIR.mkdir(parents=True, exist_ok=True)

    print("=" * 65)
    print("OrbitMind AI - Q-Learning Hyperparameter Tuning")
    print("=" * 65)

    all_results = []

    for experiment in EXPERIMENTS:

        result = run_experiment(experiment)
        all_results.append(result)

        save_history(
            all_results,
            RESULT_DIR / "experiment_comparison.csv"
        )

    best_model = compare_experiments(all_results)

    test_best_model(best_model)

    print("\n" + "=" * 65)
    print("ALL EXPERIMENTS COMPLETED SUCCESSFULLY")
    print("=" * 65)
