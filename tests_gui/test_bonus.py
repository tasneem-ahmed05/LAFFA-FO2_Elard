import unittest
import numpy as np
from fastapi.testclient import TestClient
from gui.app import app
from gui.bonus import Policy, episode, experiment
from gui.speech import WORDS


class BonusTests(unittest.TestCase):
    def test_both_agents_learn_and_freeze(self):
        for mode in ("crew", "hierarchy"):
            pair = Policy(42), Policy(43)
            for seed in range(10):
                episode(mode, pair, seed, True)
            saved = [p.q.copy() for p in pair]
            self.assertTrue(all(saved))
            trace = episode(mode, pair, 100, False)[3]
            self.assertTrue(trace)
            self.assertEqual(saved, [p.q for p in pair])

    def test_paired_runs(self):
        for kind in ("crew", "hierarchy", "adaptive", "online"):
            a, b = experiment(kind, 42)
            self.assertEqual(len(a["curve"]), 8)
            self.assertEqual(len(b["windows"]), 5)
            if kind == "adaptive":
                self.assertEqual({r[1] for r in b["windows"]}, {2})
                self.assertGreater(len({r[1] for r in a["windows"]}), 1)
            if kind == "online":
                self.assertEqual(a["curve"], b["curve"])
                self.assertEqual([r[1] for r in a["windows"]], [2, 5, 5, 5, 5])

    def test_voice_api(self):
        client = TestClient(app)

        def tone(hz):
            t = np.arange(8000) / 16000
            return (0.3 * np.sin(2 * np.pi * hz * t)).tolist()

        self.assertEqual(
            client.post(
                "/api/bonus/voice", json=dict(samples=[], query=[0] * 8000)
            ).status_code,
            422,
        )
        samples = [tone(f + d) for f in (300, 800, 1500) for d in (-2, 0, 2)]
        for word, f in zip(WORDS, (300, 800, 1500)):
            response = client.post(
                "/api/bonus/voice", json=dict(samples=samples, query=tone(f + 1))
            )
            self.assertEqual(response.json()["command"], word)

    def test_live_robots_match_lab_and_reset(self):
        from uuid import uuid4
        from gui.bonus import frozen_pair

        client = TestClient(app)
        for mode in ("crew", "hierarchy"):
            frame = client.post(
                "/api/sessions", json=dict(agent=mode, seed=249, policy_seed=42)
            ).json()
            path = "/api/sessions/" + frame["session_id"] + "/commands"

            def advance(op):
                body = dict(
                    command_id=str(uuid4()), expected_revision=frame["revision"], op=op
                )
                response = client.post(path, json=body)
                self.assertEqual(response.status_code, 200)
                return response.json()

            original = frame["next_decision"]["plan"]
            reward, success, totals, trace = episode(
                mode, frozen_pair(mode, 42), 249, False
            )
            for tick, decision, action, battery, points in trace:
                plan = frame["next_decision"]["plan"]
                frame = advance("step")
                transition = frame["transition"]
                self.assertEqual(transition["executed_decision"]["plan"], plan)
                self.assertEqual(transition["executed_action"]["name"], action)
                self.assertEqual(frame["snapshot"]["battery"], battery)
                self.assertEqual(frame["snapshot"]["tick"], tick)
                self.assertAlmostEqual(transition["reward"], points)
                if mode == "crew":
                    self.assertEqual(decision, plan["payload"] + " / " + plan["power"])
                else:
                    self.assertEqual(decision, f'{plan["goal"]} · step {plan["step"]}')
            self.assertEqual(frame["snapshot"]["metrics"]["success"], success)
            self.assertAlmostEqual(frame["snapshot"]["total_reward"], reward)
            if mode == "crew":
                self.assertEqual(
                    transition["team"]["totals"], [round(x, 2) for x in totals]
                )
            frame = advance("reset")
            self.assertEqual(frame["next_decision"]["plan"], original)
            self.assertIsNone(frame["transition"])
            frame = advance("force_outage")
            self.assertIsNone(frame["reference"])
            self.assertEqual(frame["snapshot"]["tick"], 0)
            frame = advance("step")
            if mode == "hierarchy":
                self.assertEqual(
                    frame["transition"]["executed_decision"]["plan"]["step"], 1
                )
            else:
                self.assertEqual(
                    frame["transition"]["team"]["totals"],
                    [round(x, 2) for x in frame["transition"]["team"]["rewards"]],
                )
            frame = advance("reset")
            self.assertIsNotNone(frame["reference"])
