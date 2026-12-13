import random
import json
import platform
from pathlib import Path
from dataclasses import asdict
from orbitmind import Action, State

class QLearningAgent:

    algorithm = "Q-Learning"  # Person 4: shared model label

    def __init__(
        self,
        alpha=0.1,
        gamma=0.99,
        epsilon=1.0,
        epsilon_min=0.05,
        epsilon_decay=0.999,
        seed=42
    ):
        self.alpha = alpha
        self.gamma = gamma
        self.epsilon = epsilon
        self.epsilon_min = epsilon_min
        self.epsilon_decay = epsilon_decay

        self.q_table = {}
        self.rng = random.Random(seed)
    def get_q_values(self, state):
        if state not in self.q_table:
            self.q_table[state] = [0.0] * len(Action)

        return self.q_table[state]   
    def select_action(
        self, state, valid_actions, training=True
    ):
        valid_actions = tuple(valid_actions)

        if not valid_actions:
            raise ValueError("No valid actions available")

        q_values = self.get_q_values(state)

        if training and self.rng.random() < self.epsilon:
            return self.rng.choice(valid_actions)

        best_value = max(
            q_values[int(a)] for a in valid_actions
        )

        best_actions = [
            a for a in valid_actions
            if q_values[int(a)] == best_value
        ]

        return self.rng.choice(best_actions) 
    def update(
        self,
        state,
        action,
        reward,
        next_state,
        done,
        next_valid_actions
    ):
        q_values = self.get_q_values(state)
        old_q = q_values[int(action)]

        if done:
            next_max = 0.0
        else:
            next_q = self.get_q_values(next_state)

            next_max = max(
                next_q[int(a)]
                for a in next_valid_actions
            )

        target = reward + self.gamma * next_max

        q_values[int(action)] = (
            old_q + self.alpha * (target - old_q)
        )
    def decay_epsilon(self):
        self.epsilon = max(
            self.epsilon_min,
            self.epsilon * self.epsilon_decay
        )     
    def save(self, filename, metadata=None):

        path = Path(filename)
        path.parent.mkdir(parents=True, exist_ok=True)

        data = {
            "algorithm": self.algorithm,  # Person 4: subclass model label
            "python_version": platform.python_version(),
            "alpha": self.alpha,
            "gamma": self.gamma,
            "epsilon": self.epsilon,
            "epsilon_min": self.epsilon_min,
            "epsilon_decay": self.epsilon_decay,
            "metadata": metadata or {},
            "q_table": [
                {
                    "state": list(state),
                    "q_values": values
                }
                for state, values in self.q_table.items()
            ]
        }

        with path.open("w", encoding="utf-8") as file:
            json.dump(data, file, indent=2)

        print(f"Q-Table saved successfully: {path}")


    def load(self, filename):

        with open(filename, "r", encoding="utf-8") as file:
            data = json.load(file)

        self.alpha = data["alpha"]
        self.gamma = data["gamma"]
        self.epsilon = data["epsilon"]
        self.epsilon_min = data["epsilon_min"]
        self.epsilon_decay = data["epsilon_decay"]

        self.q_table = {
            State(*item["state"]): item["q_values"]
            for item in data["q_table"]
        }

        print(f"Q-Table loaded successfully: {filename}")

        return data["metadata"]