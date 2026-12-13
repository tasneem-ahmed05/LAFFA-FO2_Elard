
from orbitmind import SatelliteEnv, scenario, Action
from q_learning import QLearningAgent
from train import run_episode, save_history
from tuning import evaluate_agent


# ==========================================
# 1. Rule-Based Baseline Agent
# ==========================================

class RuleBasedAgent:

    def __init__(self, battery_threshold=3):
        self.battery_threshold = battery_threshold

    def select_action(
        self,
        state,
        valid_actions,
        training=False
    ):

        # Rule 1: Recharge when battery is low
        if state.battery <= self.battery_threshold:
            if Action.RECHARGE in valid_actions:
                return Action.RECHARGE

        # Rule 2: Transmit stored data
        if Action.TRANSMIT in valid_actions:
            return Action.TRANSMIT

        # Rule 3: Capture images
        if Action.CAPTURE in valid_actions:
            return Action.CAPTURE

        # Rule 4: Recharge when possible
        if Action.RECHARGE in valid_actions:
            return Action.RECHARGE

        # Rule 5: Wait
        if Action.IDLE in valid_actions:
            return Action.IDLE

        return valid_actions[0]


# ==========================================
# 2. Evaluate Baseline
# ==========================================

def evaluate_baseline(config, episodes, start_seed):

    env = SatelliteEnv(config)
    agent = RuleBasedAgent()

    results = []

    for i in range(episodes):

        result = run_episode(
            env,
            agent,
            seed=start_seed + i,
            training=False
        )

        results.append(result)

    summary = {
        "average_reward": sum(
            r["reward"] for r in results
        ) / episodes,

        "success_rate": sum(
            r["success"] for r in results
        ) / episodes * 100,

        "survival_rate": sum(
            r["survived"] for r in results
        ) / episodes * 100
    }

    return summary, results


# ==========================================
# 3. Print Results
# ==========================================

def print_results(name, summary):

    print("\n" + "=" * 60)
    print(name)
    print("=" * 60)

    print(
        f"Average Reward: "
        f"{summary['average_reward']:.2f}"
    )

    print(
        f"Success Rate: "
        f"{summary['success_rate']:.2f}%"
    )

    print(
        f"Survival Rate: "
        f"{summary['survival_rate']:.2f}%"
    )


# ==========================================
# 4. Main Function
# ==========================================

if __name__ == "__main__":

    EPISODES = 1000
    TEST_SEED = 500000

    config = scenario("normal")

    print("=" * 60)
    print("OrbitMind AI - Baseline Comparison")
    print("=" * 60)

    # Evaluate Rule-Based Baseline

    print("\nEvaluating Rule-Based Agent...")

    baseline_summary, baseline_results = (
        evaluate_baseline(
            config,
            episodes=EPISODES,
            start_seed=TEST_SEED
        )
    )

    save_history(
        baseline_results,
        "results/baseline/baseline_test.csv"
    )

    print_results(
        "RULE-BASED BASELINE RESULTS",
        baseline_summary
    )

    # Load Optimized Q-Learning Agent

    print("\nLoading Optimized Q-Learning Agent...")

    q_agent = QLearningAgent()

    metadata = q_agent.load(
        "models/hyperparameter_tuning/"
        "optimized_q_learning_model.json"
    )

    if metadata["config_signature"] != config.signature:
        raise ValueError(
            "Environment configuration mismatch"
        )

    # Evaluate Q-Learning on the same seeds

    q_summary, q_results = evaluate_agent(
        q_agent,
        config,
        episodes=EPISODES,
        start_seed=TEST_SEED
    )

    save_history(
        q_results,
        "results/baseline/q_learning_test.csv"
    )

    print_results(
        "Q-LEARNING RESULTS",
        q_summary
    )

    # Compare both agents

    comparison = [
        {
            "algorithm": "Rule-Based Baseline",
            **baseline_summary
        },
        {
            "algorithm": "Q-Learning",
            **q_summary
        }
    ]

    save_history(
        comparison,
        "results/baseline/comparison.csv"
    )

    print("\n" + "=" * 75)
    print("FINAL COMPARISON")
    print("=" * 75)

    print(
        f"{'Algorithm':<25}"
        f"{'Reward':<15}"
        f"{'Success %':<15}"
        f"{'Survival %':<15}"
    )

    print("-" * 75)

    for result in comparison:

        print(
            f"{result['algorithm']:<25}"
            f"{result['average_reward']:<15.2f}"
            f"{result['success_rate']:<15.2f}"
            f"{result['survival_rate']:<15.2f}"
        )

    reward_difference = (
        q_summary["average_reward"]
        - baseline_summary["average_reward"]
    )

    success_difference = (
        q_summary["success_rate"]
        - baseline_summary["success_rate"]
    )

    print("\nQ-Learning vs Baseline")

    print(
        f"Reward Difference: "
        f"{reward_difference:+.2f}"
    )

    print(
        f"Success Difference: "
        f"{success_difference:+.2f} percentage points"
    )

    print("\nBASELINE COMPARISON COMPLETED")
