
import json
from pathlib import Path
from dataclasses import asdict

from orbitmind import SatelliteEnv, scenario
from q_learning import QLearningAgent
from train import train_agent, save_history
from tuning import evaluate_agent


# ==========================================
# 1. Experiment Settings
# ==========================================

EPISODES = 100000
TRAIN_SEED = 1000
AGENT_SEED = 42

VALIDATION_SEED = 200000
VALIDATION_EPISODES = 1000

TEST_SEED = 400000
TEST_EPISODES = 1000

MODEL_DIR = Path("models/hyperparameter_tuning")
RESULT_DIR = Path("results/hyperparameter_tuning")

MODEL_DIR.mkdir(parents=True, exist_ok=True)
RESULT_DIR.mkdir(parents=True, exist_ok=True)

CURRENT_MODEL = Path(
    "models/tuning/best_q_learning_model.json"
)

EXPERIMENTS = [
    {
        "name": "lower_alpha",
        "alpha": 0.05,
        "gamma": 0.99,
        "epsilon_decay": 0.999
    },
    {
        "name": "higher_alpha",
        "alpha": 0.2,
        "gamma": 0.99,
        "epsilon_decay": 0.999
    },
    {
        "name": "slower_epsilon_decay",
        "alpha": 0.1,
        "gamma": 0.99,
        "epsilon_decay": 0.9999
    },
    {
        "name": "lower_gamma",
        "alpha": 0.1,
        "gamma": 0.95,
        "epsilon_decay": 0.999
    }
]


# ==========================================
# 2. Validation
# ==========================================

def validate_model(agent, config, name, model_path):

    summary, results = evaluate_agent(
        agent,
        config,
        episodes=VALIDATION_EPISODES,
        start_seed=VALIDATION_SEED
    )

    save_history(
        results,
        RESULT_DIR / f"{name}_validation.csv"
    )

    result = {
        "experiment": name,
        "episodes": EPISODES,
        "alpha": agent.alpha,
        "gamma": agent.gamma,
        "epsilon_decay": agent.epsilon_decay,
        "q_table_states": len(agent.q_table),
        **summary,
        "model_path": str(model_path)
    }

    print("\nValidation Results")
    print("-" * 60)

    print(f"Average Reward: {summary['average_reward']:.2f}")
    print(f"Success Rate: {summary['success_rate']:.2f}%")
    print(f"Survival Rate: {summary['survival_rate']:.2f}%")

    return result


# ==========================================
# 3. Load Current Best Model
# ==========================================

def evaluate_current_model():

    print("\n" + "=" * 70)
    print("Evaluating Current Best Model")
    print("=" * 70)

    config = scenario("normal")

    agent = QLearningAgent()

    metadata = agent.load(CURRENT_MODEL)

    if metadata["config_signature"] != config.signature:
        raise ValueError("Environment configuration mismatch")

    return validate_model(
        agent,
        config,
        "current_best",
        CURRENT_MODEL
    )


# ==========================================
# 4. Train New Experiment
# ==========================================

def run_experiment(experiment):

    name = experiment["name"]

    print("\n" + "=" * 70)
    print(f"Experiment: {name}")
    print(f"Alpha: {experiment['alpha']}")
    print(f"Gamma: {experiment['gamma']}")
    print(f"Epsilon Decay: {experiment['epsilon_decay']}")
    print("=" * 70)

    config = scenario("normal")
    env = SatelliteEnv(config)

    agent = QLearningAgent(
        alpha=experiment["alpha"],
        gamma=experiment["gamma"],
        epsilon=1.0,
        epsilon_min=0.05,
        epsilon_decay=experiment["epsilon_decay"],
        seed=AGENT_SEED
    )

    # Train agent

    history = train_agent(
        env,
        agent,
        episodes=EPISODES,
        start_seed=TRAIN_SEED
    )

    # Save training history

    save_history(
        history,
        RESULT_DIR / f"{name}_history.csv"
    )

    # Save trained model

    model_path = MODEL_DIR / f"{name}_model.json"

    metadata = {
        "experiment": name,
        "scenario": "normal",
        "episodes": EPISODES,
        "agent_seed": AGENT_SEED,
        "training_seed_start": TRAIN_SEED,
        "training_seed_end": TRAIN_SEED + EPISODES - 1,
        "validation_seed_start": VALIDATION_SEED,
        "validation_episodes": VALIDATION_EPISODES,
        "environment_config": asdict(config),
        "config_signature": config.signature
    }

    agent.save(
        model_path,
        metadata=metadata
    )

    # Validate trained model

    return validate_model(
        agent,
        config,
        name,
        model_path
    )


# ==========================================
# 5. Compare All Experiments
# ==========================================

def compare_experiments(results):

    print("\n" + "=" * 105)
    print("HYPERPARAMETER COMPARISON")
    print("=" * 105)

    print(
        f"{'Experiment':<25}"
        f"{'Alpha':<10}"
        f"{'Gamma':<10}"
        f"{'Decay':<12}"
        f"{'Reward':<12}"
        f"{'Success':<12}"
        f"{'Survival':<12}"
    )

    print("-" * 105)

    for r in results:

        print(
            f"{r['experiment']:<25}"
            f"{r['alpha']:<10.2f}"
            f"{r['gamma']:<10.2f}"
            f"{r['epsilon_decay']:<12.4f}"
            f"{r['average_reward']:<12.2f}"
            f"{r['success_rate']:<12.2f}"
            f"{r['survival_rate']:<12.2f}"
        )

    best = max(
        results,
        key=lambda r: (
            r["average_reward"],
            r["success_rate"],
            r["survival_rate"]
        )
    )

    save_history(
        results,
        RESULT_DIR / "hyperparameter_comparison.csv"
    )

    print("\n" + "=" * 70)
    print("BEST HYPERPARAMETERS")
    print("=" * 70)

    print(f"Experiment: {best['experiment']}")
    print(f"Alpha: {best['alpha']}")
    print(f"Gamma: {best['gamma']}")
    print(f"Epsilon Decay: {best['epsilon_decay']}")
    print(f"Average Reward: {best['average_reward']:.2f}")
    print(f"Success Rate: {best['success_rate']:.2f}%")
    print(f"Survival Rate: {best['survival_rate']:.2f}%")

    return best


# ==========================================
# 6. Final Test on Unseen Seeds
# ==========================================

def final_test(best):

    print("\n" + "=" * 70)
    print("FINAL TEST ON UNSEEN SEEDS")
    print("=" * 70)

    config = scenario("normal")

    agent = QLearningAgent()

    metadata = agent.load(best["model_path"])

    if metadata["config_signature"] != config.signature:
        raise ValueError("Environment configuration mismatch")

    summary, results = evaluate_agent(
        agent,
        config,
        episodes=TEST_EPISODES,
        start_seed=TEST_SEED
    )

    save_history(
        results,
        RESULT_DIR / "final_test.csv"
    )

    metadata["final_test_seed_start"] = TEST_SEED
    metadata["final_test_episodes"] = TEST_EPISODES
    metadata["final_test_results"] = summary

    final_model_path = (
        MODEL_DIR / "optimized_q_learning_model.json"
    )

    agent.save(
        final_model_path,
        metadata=metadata
    )

    final_summary = {
        "best_experiment": best,
        "final_test": summary,
        "final_model_path": str(final_model_path)
    }

    with (
        RESULT_DIR / "final_summary.json"
    ).open("w", encoding="utf-8") as file:

        json.dump(final_summary, file, indent=4)

    print("\nFinal Test Results")
    print("-" * 60)

    print(f"Average Reward: {summary['average_reward']:.2f}")
    print(f"Success Rate: {summary['success_rate']:.2f}%")
    print(f"Survival Rate: {summary['survival_rate']:.2f}%")

    print(f"\nFinal Model Saved: {final_model_path}")


# ==========================================
# 7. Main Function
# ==========================================

if __name__ == "__main__":

    print("=" * 70)
    print("OrbitMind AI - Hyperparameter Optimization")
    print("=" * 70)

    all_results = []

    # Evaluate the previously trained model

    current_result = evaluate_current_model()
    all_results.append(current_result)

    # Train new experiments

    for experiment in EXPERIMENTS:

        result = run_experiment(experiment)

        all_results.append(result)

        save_history(
            all_results,
            RESULT_DIR / "hyperparameter_comparison.csv"
        )

    # Select best configuration

    best = compare_experiments(all_results)

    # Test best model

    final_test(best)

    print("\n" + "=" * 70)
    print("HYPERPARAMETER OPTIMIZATION COMPLETED")
    print("=" * 70)
