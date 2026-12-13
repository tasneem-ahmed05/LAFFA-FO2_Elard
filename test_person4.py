# Person 4 — Expected SARSA and ensemble integration tests
import unittest
from orbitmind import Action, SatelliteEnv
from q_learning import QLearningAgent
from sarsa import SARSAAgent
from expected_sarsa_person4 import ExpectedSARSAAgent
from ensemble_person4 import EnsembleAgent, load_agents
from train import run_episode


class Person4Tests(unittest.TestCase):
    def test_expected_value_and_terminal(self):
        agent = ExpectedSARSAAgent(alpha=1, gamma=1, epsilon=0.2)
        agent.q_table['next'] = [2, 4, 100, 0]
        agent.update('state', Action.IDLE, 1, 'next', False,
                     (Action.IDLE, Action.CAPTURE))
        self.assertAlmostEqual(agent.q_table['state'][0], 4.8)
        agent.update('state', Action.IDLE, 7, 'terminal', True, ())
        self.assertEqual(agent.q_table['state'][0], 7)
        self.assertNotIn('terminal', agent.q_table)

    def test_majority_and_three_way_tie(self):
        agents = [QLearningAgent(), SARSAAgent(), ExpectedSARSAAgent()]
        ensemble = EnsembleAgent(agents)
        valid = (Action.IDLE, Action.CAPTURE, Action.RECHARGE)
        for agent, values in zip(agents, ([0, 4, 100, 1], [0, 3, 100, 2], [0, 1, 100, 20])):
            agent.q_table['state'] = list(values)
        self.assertEqual(ensemble.select_action('state', valid), Action.CAPTURE)
        agents[1].q_table['state'] = [5, 0, 100, 0]
        self.assertEqual(ensemble.select_action('state', valid), Action.RECHARGE)

    def test_shared_runner_and_saved_models(self):
        env = SatelliteEnv()
        for agent in (QLearningAgent(), SARSAAgent(), ExpectedSARSAAgent()):
            result = run_episode(env, agent, seed=1000, training=True)
            self.assertEqual(result['invalid_actions'], 0)
            self.assertTrue(agent.q_table)
        agents = load_agents(env.config)
        result = run_episode(env, EnsembleAgent(agents), seed=20000, training=False)
        self.assertEqual(result['invalid_actions'], 0)


if __name__ == '__main__':
    unittest.main()
