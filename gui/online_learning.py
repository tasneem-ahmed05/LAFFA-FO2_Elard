
# ======================================
# LAFFA - Online Learning
# Isolated, session-local learning
# ======================================

from .artifacts import MODEL_FILES, IntegrationError


class OnlineLearner:

    def __init__(self, artifacts, agent_id, policy_seed):

        if agent_id not in MODEL_FILES:
            raise IntegrationError(
                422,
                "Online Learning supports Q-Learning, "
                "SARSA and Expected SARSA only."
            )

        agent_class = MODEL_FILES[agent_id][0]

        path, data, digest = artifacts.model(agent_id)

        # Create a private, mutable agent.
        self.agent = agent_class(seed=policy_seed)

        # Load original trained values into memory.
        self.agent.load(path)

        self.agent_id = agent_id

        # Allow limited exploration during online learning.
        self.agent.epsilon = 0.10

        self.updates = 0
        self.last_update = None

        self.initial_states = len(self.agent.q_table)

        self.model_info = {
            "agent": agent_id,
            "sha256": digest,
            "file": path.relative_to(
                artifacts.project
            ).as_posix(),
            "metadata": data["metadata"],
            "states": self.initial_states
        }

    def select_action(self, state, valid_actions):

        if not valid_actions:
            return None

        return self.agent.select_action(
            state,
            valid_actions,
            training=True
        )

    def learn(
        self,
        state,
        action,
        reward,
        next_state,
        done,
        next_valid_actions,
        next_action=None
    ):

        old_q = float(
            self.agent.get_q_values(state)[int(action)]
        )

        if self.agent_id == "sarsa":

            self.agent.update(
                state,
                action,
                reward,
                next_state,
                done,
                next_valid_actions,
                next_action=next_action
            )

        else:

            self.agent.update(
                state,
                action,
                reward,
                next_state,
                done,
                next_valid_actions
            )

        new_q = float(
            self.agent.get_q_values(state)[int(action)]
        )

        self.updates += 1

        self.last_update = {
            "action": int(action),
            "reward": float(reward),
            "old_q": old_q,
            "new_q": new_q,
            "delta": new_q - old_q
        }

        if done:
            self.agent.decay_epsilon()

        return self.last_update

    def telemetry(self):

        return {
            "enabled": True,
            "algorithm": self.agent_id,
            "updates": self.updates,
            "epsilon": float(self.agent.epsilon),
            "initial_states": self.initial_states,
            "current_states": len(self.agent.q_table),
            "last_update": self.last_update,
            "storage": "session_memory_only"
        }
