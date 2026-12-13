# Person 4 — Majority voting across the three trained agents
from collections import Counter
from orbitmind import ENV_VERSION
from q_learning import QLearningAgent
from sarsa import SARSAAgent
from expected_sarsa_person4 import ExpectedSARSAAgent


class EnsembleAgent:
    def __init__(self, agents):
        self.agents = tuple(agents)
        if len(self.agents) != 3:
            raise ValueError("Ensemble requires three trained agents")

    def select_action(self, state, valid_actions, training=False):
        votes = Counter(agent.select_action(state, valid_actions, training=False)
                        for agent in self.agents)
        # If all disagree, choose the highest total Q-value among tied votes.
        def score(action):
            return (votes[action], sum(agent.get_q_values(state)[int(action)]
                                       for agent in self.agents), -int(action))

        return max(votes, key=score)


def load_agents(config):
    models = (
        (QLearningAgent(), "models/q_learning_model.json"),
        (SARSAAgent(), "models/sarsa_model.json"),
        (ExpectedSARSAAgent(), "models/expected_sarsa_person4_model.json"),
    )
    for agent, path in models:
        metadata = agent.load(path)
        if (metadata["config_signature"] != config.signature or
                metadata["environment_version"] != ENV_VERSION):
            raise ValueError(f"Incompatible environment: {path}")
    return [agent for agent, _ in models]
