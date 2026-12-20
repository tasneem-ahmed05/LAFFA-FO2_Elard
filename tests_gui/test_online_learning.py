
"""LAFFA - Online Learning Integration Tests."""

import unittest
from hashlib import sha256
from uuid import uuid4

from fastapi.testclient import TestClient
from gui.app import create_app
from gui.artifacts import PROJECT, MODEL_FILES


class OnlineLearningTests(unittest.TestCase):

    def setUp(self):
        self.app = create_app()
        self.client = TestClient(self.app)

    def start(self, agent="q_learning", online=True):
        response = self.client.post(
            "/api/sessions",
            json={
                "agent": agent,
                "scenario": "normal",
                "seed": 20000,
                "policy_seed": 12345,
                "online_learning": online
            }
        )

        self.assertEqual(
            response.status_code, 201, response.text
        )

        return response.json()

    def command(self, frame, op="step", **kwargs):
        return self.client.post(
            f"/api/sessions/{frame['session_id']}/commands",
            json={
                "command_id": str(uuid4()),
                "expected_revision": frame["revision"],
                "op": op,
                **kwargs
            }
        )

    def model_hashes(self):
        return {
            name: sha256(
                (PROJECT / "models" / info[1]).read_bytes()
            ).hexdigest()
            for name, info in MODEL_FILES.items()
        }

    # Test 1: Online learning initialization

    def test_online_learning_initialization(self):
        for agent in MODEL_FILES:
            with self.subTest(agent=agent):
                frame = self.start(agent)

                self.assertTrue(
                    frame["learning"]["enabled"]
                )

                self.assertEqual(
                    frame["learning"]["updates"], 0
                )

                self.assertAlmostEqual(
                    frame["learning"]["epsilon"], 0.10
                )

    # Test 2: Actual Q-table updates

    def test_actual_q_table_updates(self):
        for agent in MODEL_FILES:
            with self.subTest(agent=agent):
                frame = self.start(agent)

                session = self.app.state.sessions.get(
                    frame["session_id"]
                )

                changed = False

                while not frame["snapshot"]["terminated"]:
                    response = self.command(frame)

                    self.assertEqual(
                        response.status_code,
                        200,
                        response.text
                    )

                    frame = response.json()
                    learning = frame["learning"]
                    update = learning["last_update"]

                    self.assertEqual(
                        learning["updates"],
                        frame["snapshot"]["tick"]
                    )

                    self.assertAlmostEqual(
                        update["new_q"] - update["old_q"],
                        update["delta"]
                    )

                    state = tuple(
                        frame["transition"]["pre_state"]
                    )

                    actual_q = session.online.agent.q_table[
                        state
                    ][update["action"]]

                    self.assertAlmostEqual(
                        actual_q, update["new_q"]
                    )

                    if abs(update["delta"]) > 1e-10:
                        changed = True

                self.assertTrue(changed)
                self.assertIsNone(frame["next_decision"])

    # Test 3: Original model files remain unchanged

    def test_original_models_protected(self):
        before = self.model_hashes()

        for agent in MODEL_FILES:
            frame = self.start(agent)

            while not frame["snapshot"]["terminated"]:
                response = self.command(frame)

                self.assertEqual(
                    response.status_code, 200, response.text
                )

                frame = response.json()

        after = self.model_hashes()

        self.assertEqual(before, after)

    # Test 4: Independent learning sessions

    def test_learning_sessions_are_independent(self):
        first = self.start()
        second = self.start()

        s1 = self.app.state.sessions.get(
            first["session_id"]
        )

        s2 = self.app.state.sessions.get(
            second["session_id"]
        )

        self.assertIsNot(
            s1.online.agent.q_table,
            s2.online.agent.q_table
        )

        response = self.command(first)
        self.assertEqual(response.status_code, 200)

        self.assertEqual(s1.online.updates, 1)
        self.assertEqual(s2.online.updates, 0)

    # Test 5: Restart restores original learning state

    def test_restart_resets_learning(self):
        frame = self.start()

        response = self.command(frame)
        self.assertEqual(response.status_code, 200)

        frame = response.json()

        response = self.command(frame, "reset")
        self.assertEqual(response.status_code, 200)

        reset = response.json()

        self.assertEqual(reset["snapshot"]["tick"], 0)
        self.assertEqual(reset["learning"]["updates"], 0)
        self.assertIsNone(reset["learning"]["last_update"])

    # Test 6: Ensemble and baseline cannot learn online

    def test_unsupported_online_agents(self):
        for agent in ("ensemble", "baseline"):
            response = self.client.post(
                "/api/sessions",
                json={
                    "agent": agent,
                    "online_learning": True
                }
            )

            self.assertEqual(response.status_code, 422)

    # Test 7: Standard mode remains inference-only

    def test_standard_mode_unchanged(self):
        frame = self.start(
            agent="ensemble",
            online=False
        )

        self.assertFalse(frame["learning"]["enabled"])

        response = self.command(frame)
        self.assertEqual(response.status_code, 200)

        self.assertFalse(
            response.json()["learning"]["enabled"]
        )

    # Test 8: Manual interventions are blocked

    def test_online_interventions_blocked(self):
        frame = self.start()

        for operation in (
            "force_outage",
            "inject_emergency"
        ):
            response = self.command(frame, operation)

            self.assertEqual(response.status_code, 409)

        response = self.command(frame, action=0)
        self.assertEqual(response.status_code, 409)

        current = self.client.get(
            f"/api/sessions/{frame['session_id']}"
        ).json()

        self.assertEqual(current["snapshot"]["tick"], 0)
        self.assertEqual(current["learning"]["updates"], 0)

    # Test 9: Duplicate commands do not repeat learning

    def test_duplicate_command_does_not_learn_twice(self):
        frame = self.start()

        path = (
            f"/api/sessions/{frame['session_id']}/commands"
        )

        body = {
            "command_id": str(uuid4()),
            "expected_revision": frame["revision"],
            "op": "step"
        }

        first = self.client.post(path, json=body)
        second = self.client.post(path, json=body)

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)

        self.assertEqual(first.json(), second.json())

        self.assertEqual(
            second.json()["learning"]["updates"], 1
        )

    # Test 10: SARSA executes its cached next action

    def test_sarsa_cached_next_action(self):
        frame = self.start("sarsa")

        while not frame["snapshot"]["terminated"]:
            expected = frame["next_decision"]

            response = self.command(frame)

            self.assertEqual(
                response.status_code, 200, response.text
            )

            frame = response.json()

            self.assertEqual(
                frame["transition"]["executed_decision"],
                expected
            )

            self.assertEqual(
                frame["transition"]["executed_action"],
                expected["selected_action"]
            )


if __name__ == "__main__":
    unittest.main()
