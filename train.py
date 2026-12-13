
import csv
import platform
import orbitmind

from dataclasses import asdict
from pathlib import Path

from orbitmind import SatelliteEnv, scenario
from sarsa import SARSAAgent


# ==========================================
# 1. Run a Single Episode
# ==========================================

def run_episode(env, agent, seed, training=True):

    state, info = env.reset(seed=seed)

    total_reward = 0.0
    steps = 0
    done = False

    action = None

    while not done:

        valid_actions = env.valid_actions()

        # Select the first action
        if action is None:
            action = agent.select_action(
                state,
                valid_actions,
                training=training
            )

        # Execute action
        next_state, reward, terminated, truncated, info = (
            env.step(action)
        )

        done = terminated or truncated

        next_valid_actions = (
            () if done else env.valid_actions()
        )

        next_action = None

        if training:

            # Person 4: only SARSA needs a sampled next action.
            update_kwargs = {}
            if getattr(agent, "requires_next_action", False):
                if not done:
                    next_action = agent.select_action(
                        next_state, next_valid_actions, training=True
                    )
                update_kwargs["next_action"] = next_action

            agent.update(
                state, action, reward, next_state, done,
                next_valid_actions, **update_kwargs
            )

        # Move to next state
        state = next_state

        total_reward += reward
        steps += 1

        # Continue with the selected next action
        action = next_action

    return {
        "seed": seed,
        "reward": total_reward,
        "steps": steps,
        **info["metrics"]
    }


# ==========================================
# 2. Training Loop
# ==========================================

def train_agent(
    env,
    agent,
    episodes=10000,
    start_seed=1000
):

    history = []

    for episode in range(episodes):

        result = run_episode(
            env,
            agent,
            seed=start_seed + episode,
            training=True
        )

        result["episode"] = episode + 1
        result["epsilon"] = agent.epsilon

        history.append(result)

        agent.decay_epsilon()

        if (episode + 1) % 1000 == 0:

            recent = history[-1000:]

            avg_reward = sum(
                r["reward"] for r in recent
            ) / len(recent)

            success_rate = sum(
                r["success"] for r in recent
            ) / len(recent) * 100

            print(
                f"Episode: {episode + 1}/{episodes} | "
                f"Reward: {avg_reward:.2f} | "
                f"Success: {success_rate:.2f}% | "
                f"Epsilon: {agent.epsilon:.3f}"
            )

    return history


# ==========================================
# 3. Save Training Results
# ==========================================

def save_history(history, filename):

    if not history:
        raise ValueError("Cannot save empty training history")

    path = Path(filename)
    path.parent.mkdir(parents=True, exist_ok=True)

    with path.open(
        "w",
        newline="",
        encoding="utf-8"
    ) as file:

        writer = csv.DictWriter(
            file,
            fieldnames=list(history[0].keys())
        )

        writer.writeheader()
        writer.writerows(history)

    print(f"Results saved: {path}")


# ==========================================
# 4. Main Function
# ==========================================

if __name__ == "__main__":

    config = scenario("normal")

    env = SatelliteEnv(config)

    agent = SARSAAgent()

    print("=" * 60)
    print("OrbitMind AI - SARSA Training")
    print("=" * 60)

    print("Starting SARSA Training...")

    # Training
    history = train_agent(
        env,
        agent,
        episodes=10000,
        start_seed=1000
    )

    save_history(
        history,
        "results/sarsa_history.csv"
    )

    print("\nTraining Completed!")

    print("Q-Table States:", len(agent.q_table))
    print("Final Epsilon:", agent.epsilon)

    # Save model metadata
    metadata = {
        "algorithm": "SARSA",
        "scenario": "normal",
        "episodes": 10000,
        "training_seed_start": 1000,
        "training_seed_end": 10999,
        "agent_seed": 42,

        "environment_version": getattr(
            orbitmind,
            "ENV_VERSION",
            getattr(orbitmind, "__version__", "unknown")
        ),

        "environment_config": asdict(config),
        "config_signature": config.signature
    }

    agent.save(
        "models/sarsa_model.json",
        metadata=metadata
    )

    # ======================================
    # 5. Evaluation
    # ======================================

    print("\nStarting SARSA Evaluation...")

    evaluation_results = []

    for i in range(1000):

        result = run_episode(
            env,
            agent,
            seed=20000 + i,
            training=False
        )

        evaluation_results.append(result)

    avg_reward = sum(
        r["reward"] for r in evaluation_results
    ) / len(evaluation_results)

    success_rate = sum(
        r["success"] for r in evaluation_results
    ) / len(evaluation_results) * 100

    survival_rate = sum(
        r["survived"] for r in evaluation_results
    ) / len(evaluation_results) * 100

    print("\n" + "=" * 50)
    print("SARSA Evaluation Results")
    print("=" * 50)

    print(f"Average Reward: {avg_reward:.2f}")
    print(f"Success Rate: {success_rate:.2f}%")
    print(f"Survival Rate: {survival_rate:.2f}%")

    save_history(
        evaluation_results,
        "results/sarsa_evaluation.csv"
    )

    print("\nSARSA Training and Evaluation Finished!")
