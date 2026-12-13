# Person 4 — Expected SARSA
from q_learning import QLearningAgent


class ExpectedSARSAAgent(QLearningAgent):
    algorithm = "Expected SARSA"

    def update(self, state, action, reward, next_state, done, next_valid_actions):
        q_values = self.get_q_values(state)
        expected_q = 0.0

        if not done:
            next_q = self.get_q_values(next_state)
            values = [next_q[int(a)] for a in next_valid_actions]
            # Expected value of the epsilon-greedy policy over feasible actions.
            expected_q = (1 - self.epsilon) * max(values)
            expected_q += self.epsilon * sum(values) / len(values)

        target = reward + self.gamma * expected_q
        q_values[int(action)] += self.alpha * (target - q_values[int(action)])
