"""Environment contract, lifecycle, boundary, reproducibility and invariant tests."""

from dataclasses import replace
import json
import random
import unittest

from orbitmind import Action, Config, SatelliteEnv, State, replay, scenario


class EnvironmentTests(unittest.TestCase):
    def make_env(self, **changes):
        config = replace(scenario("clear"), **changes)
        env = SatelliteEnv(config)
        env.reset(seed=7)
        return env

    def test_reset_contract_and_encoding(self):
        env = SatelliteEnv()
        state, info = env.reset(seed=3)
        self.assertIsInstance(state, State)
        self.assertEqual(len(state), 8)
        self.assertEqual(tuple(state), info["state"])
        self.assertEqual(state.ticks_left, 24)
        self.assertEqual(state.routine_status, 1)
        self.assertEqual(state.routine_ttl, 6)
        self.assertEqual(hash(state), hash(tuple(state)))
        self.assertEqual(tuple(int(a) for a in Action), (0, 1, 2, 3))
        self.assertEqual(Config().state_count_upper_bound, 97650)

    def test_reset_is_required_and_repeatable(self):
        env = SatelliteEnv()
        for operation in (env.state, env.snapshot, env.valid_actions, env.export_replay,
                          lambda: env.step(0), env.inject_emergency, env.force_outage):
            with self.assertRaises(RuntimeError):
                operation()
        first = env.reset(seed=9)
        env.step(Action.IDLE)
        self.assertEqual(first, env.reset(seed=9))
        self.assertEqual(env.export_replay()["commands"], [])

    def test_config_and_seed_validation(self):
        bad_configs = (
            {"horizon": 7}, {"horizon": True}, {"initial_battery": 0},
            {"initial_battery": 7}, {"capture_cost": 7}, {"charge_gain": 0},
            {"outage_duration": 0}, {"routine_lifetime": 7},
            {"emergency_probability": 1.1}, {"cloud_probability": float("nan")},
            {"step_penalty": -1}, {"success_threshold": float("inf")},
            {"ground_sectors": [6]}, {"sunlight_sectors": [True]},
            {"ground_sectors": [1, 1]}, {"ground_sectors": None},
        )
        for changes in bad_configs:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                Config(**changes)
        for seed in (None, True, -1, 1.0, "7"):
            with self.subTest(seed=seed), self.assertRaises(ValueError):
                SatelliteEnv().reset(seed=seed)
        with self.assertRaises(TypeError):
            SatelliteEnv({})
        with self.assertRaises(ValueError):
            scenario("unknown")

    def test_malformed_action_does_not_mutate_or_advance(self):
        env = self.make_env()
        before, record = env.snapshot(), env.export_replay()
        for action in (-1, 4, True, 1.0, "CAPTURE", None):
            with self.subTest(action=action), self.assertRaises(ValueError):
                env.step(action)
            self.assertEqual(before, env.snapshot())
            self.assertEqual(record, env.export_replay())

    def test_invalid_known_action_consumes_time_and_housekeeping_only(self):
        env = self.make_env()
        state, reward, terminated, truncated, info = env.step(Action.TRANSMIT)
        self.assertEqual(state.battery, 5)
        self.assertEqual(info["tick"], 1)
        self.assertAlmostEqual(reward, -2.1)
        self.assertFalse(terminated or truncated)
        self.assertEqual(info["last_action"], int(Action.TRANSMIT))
        self.assertEqual(info["metrics"]["invalid_actions"], 1)
        self.assertIn("invalid_action", [e["type"] for e in info["events"]])

    def test_valid_mask_matches_constraints_and_idle_fallback(self):
        env = self.make_env()
        for action, valid in zip(Action, env.action_mask()):
            self.assertEqual(valid, action in env.valid_actions())
            self.assertEqual(valid, not env.action_constraints()[action.name])
        self.assertIn(Action.IDLE, env.valid_actions())
        self.assertNotIn(Action.RECHARGE, env.valid_actions())  # Already full.

    def test_charge_cap_and_eclipse(self):
        env = self.make_env(initial_battery=5)
        env.step(Action.RECHARGE)
        self.assertEqual(env.state().battery, 6)
        self.assertEqual(env.snapshot()["metrics"]["energy_consumed"], 1)
        self.assertEqual(env.snapshot()["metrics"]["energy_charged"], 2)
        env.step(Action.IDLE)  # Now sector 2 is in eclipse.
        self.assertNotIn(Action.RECHARGE, env.valid_actions())
        self.assertIn("satellite in eclipse", env.action_constraints()["RECHARGE"])

    def test_one_unit_battery_can_charge_but_idle_fails(self):
        env = self.make_env(initial_battery=1)
        env.step(Action.RECHARGE)
        self.assertEqual(env.state().battery, 4)
        other = self.make_env(initial_battery=1)
        self.assertNotIn(Action.CAPTURE, other.valid_actions())
        _, _, terminated, _, info = other.step(Action.IDLE)
        self.assertTrue(terminated)
        self.assertEqual(info["termination_reason"], "battery_depleted")

    def test_capture_requires_window_clear_sky_energy_and_storage(self):
        env = self.make_env()
        self.assertNotIn(Action.CAPTURE, env.valid_actions())  # Routine target not visible.
        env.step(Action.IDLE)
        env.step(Action.RECHARGE)
        self.assertIn(Action.CAPTURE, env.valid_actions())
        _, reward, _, _, info = env.step(Action.CAPTURE)
        self.assertAlmostEqual(reward, -0.1)  # No reward for undelivered images.
        self.assertEqual(info["storage_used"], 1)
        self.assertEqual(info["missions"][0]["status"], "stored")
        self.assertNotIn(Action.CAPTURE, env.valid_actions())
        blocked = self.make_env(cloud_probability=1, routine_sectors=(0,))
        self.assertNotIn(Action.CAPTURE, blocked.valid_actions())
        low = self.make_env(initial_battery=1, routine_sectors=(0,))
        self.assertNotIn(Action.CAPTURE, low.valid_actions())

    def test_transmission_requires_ground_window_and_station(self):
        env = self.make_env(routine_sectors=(0,))
        env.step(Action.CAPTURE)
        self.assertNotIn(Action.TRANSMIT, env.valid_actions())  # Sector 1.
        env.step(Action.RECHARGE)
        self.assertIn(Action.TRANSMIT, env.valid_actions())  # Sector 2.
        env.force_outage()
        self.assertNotIn(Action.TRANSMIT, env.valid_actions())
        low = self.make_env(initial_battery=3, routine_sectors=(0,), ground_sectors=(1,))
        low.step(Action.CAPTURE)
        self.assertNotIn(Action.TRANSMIT, low.valid_actions())

    def test_delivery_exactly_at_deadline_and_no_duplicate_credit(self):
        env = self.make_env(horizon=12)
        # Capture at t=3, then transmit at t=5, completing at deadline t=6.
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE,
                       Action.CAPTURE, Action.RECHARGE):
            env.step(action)
        _, reward, done, _, info = env.step(Action.TRANSMIT)
        self.assertFalse(done)
        self.assertAlmostEqual(reward, 9.9)
        self.assertEqual(info["missions"][0]["status"], "delivered")
        self.assertEqual(info["missions"][0]["resolved_at"], 6)
        self.assertEqual(info["storage_used"], 0)
        self.assertEqual(info["metrics"]["missions_delivered"], 1)
        self.assertEqual(info["missions"][1]["created_at"], 6)
        _, _, _, _, next_info = env.step(Action.TRANSMIT)
        self.assertEqual(next_info["reward_terms"]["delivery"], 0)
        self.assertEqual(next_info["metrics"]["missions_delivered"], 1)

    def test_pending_and_stored_expire_once_and_free_storage(self):
        for capture in (False, True):
            with self.subTest(capture=capture):
                env = self.make_env(horizon=12)
                actions = (Action.IDLE, Action.RECHARGE, Action.IDLE,
                           Action.CAPTURE if capture else Action.IDLE,
                           Action.RECHARGE, Action.IDLE)
                for action in actions:
                    _, _, _, _, info = env.step(action)
                self.assertEqual(info["missions"][0]["status"], "expired")
                self.assertEqual(info["reward_terms"]["missed"], -2)
                self.assertEqual(info["storage_used"], 0)
                _, _, _, _, info = env.step(Action.RECHARGE)
                self.assertEqual(info["reward_terms"]["missed"], 0)

    def test_capture_on_last_tick_does_not_deliver_or_extend_deadline(self):
        env = self.make_env(horizon=6, routine_lifetime=1, routine_sectors=(0,))
        _, reward, _, _, info = env.step(Action.CAPTURE)
        self.assertEqual(info["missions"][0]["status"], "expired")
        self.assertEqual(info["storage_used"], 0)
        self.assertAlmostEqual(reward, -2.1)

    def test_emergency_priority_wins_overlapping_observation_windows(self):
        env = self.make_env(emergency_probability=1, routine_sectors=(0,))
        env.step(Action.CAPTURE)
        info = env.snapshot()
        self.assertEqual(info["missions"][0]["status"], "pending")
        self.assertEqual(info["missions"][1]["status"], "stored")
        env.step(Action.RECHARGE)
        _, reward, _, _, info = env.step(Action.TRANSMIT)
        self.assertAlmostEqual(reward, 29.9)
        self.assertEqual(info["metrics"]["priority_delivered"], 3)

    def test_emergency_arrivals_and_natural_expiry_precede_new_orbit(self):
        env = self.make_env(emergency_probability=1)
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE,
                       Action.IDLE, Action.RECHARGE, Action.IDLE):
            env.step(action)
        info = env.snapshot()
        self.assertEqual([m["created_at"] for m in info["missions"]], [0, 0, 6, 6])
        self.assertEqual([m["status"] for m in info["missions"]],
                         ["expired", "expired", "pending", "pending"])

    def test_outage_countdown_and_recovery_have_no_hidden_timer(self):
        env = self.make_env()
        state, _ = env.force_outage(2)
        self.assertEqual(state.outage_left, 2)
        env.step(Action.IDLE)
        self.assertEqual(env.state().outage_left, 1)
        _, _, _, _, info = env.step(Action.RECHARGE)
        self.assertEqual(info["outage_left"], 0)
        self.assertTrue(info["ground_available"])
        self.assertIn("ground_station_restored", [e["type"] for e in info["events"]])

    def test_natural_outages_recover_for_at_least_one_tick(self):
        env = self.make_env(outage_probability=1)
        countdowns = [env.state().outage_left]
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE):
            env.step(action)
            countdowns.append(env.state().outage_left)
        self.assertEqual(countdowns, [2, 1, 0, 2])

    def test_horizon_is_terminal_and_success_requires_survival_and_delivery(self):
        env = self.make_env(horizon=6)
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE,
                       Action.CAPTURE, Action.RECHARGE, Action.TRANSMIT):
            _, _, done, truncated, info = env.step(action)
        self.assertTrue(done)
        self.assertFalse(truncated)
        self.assertTrue(info["metrics"]["success"])
        self.assertTrue(info["metrics"]["survived"])
        self.assertEqual(info["metrics"]["weighted_delivery_fraction"], 1)
        self.assertEqual(info["termination_reason"], "horizon_reached")
        self.assertEqual(info["valid_actions"], ())
        self.assertEqual(info["action_mask"], (False,) * 4)
        self.assertEqual(len(info["missions"]), 1)  # No arrivals at horizon.
        for operation in (lambda: env.step(0), env.inject_emergency, env.force_outage):
            with self.assertRaises(RuntimeError):
                operation()

    def test_survival_without_delivery_is_not_success(self):
        env = self.make_env(horizon=6)
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE,
                       Action.IDLE, Action.RECHARGE, Action.IDLE):
            env.step(action)
        metrics = env.snapshot()["metrics"]
        self.assertTrue(metrics["survived"])
        self.assertFalse(metrics["success"])
        self.assertEqual(metrics["weighted_delivery_fraction"], 0)

    def test_depletion_on_final_tick_takes_precedence_over_survival(self):
        env = self.make_env(horizon=6)
        for _ in range(6):
            _, _, _, _, info = env.step(Action.IDLE)
        self.assertEqual(info["tick"], 6)
        self.assertEqual(info["termination_reason"], "battery_depleted")
        self.assertFalse(info["metrics"]["success"])
        self.assertFalse(info["metrics"]["survived"])
        self.assertEqual(info["reward_terms"]["missed"], -2)  # No duplicate abort cost.

    def test_failure_resolves_undelivered_missions_once(self):
        env = self.make_env(initial_battery=1, emergency_probability=1)
        _, reward, done, _, info = env.step(Action.IDLE)
        self.assertTrue(done)
        self.assertEqual([m["status"] for m in info["missions"]], ["aborted", "aborted"])
        self.assertEqual(info["reward_terms"]["missed"], -8)
        self.assertEqual(info["reward_terms"]["failure"], -env.config.failure_penalty)
        self.assertAlmostEqual(reward, -0.1 - 8 - env.config.failure_penalty)

    def test_delivery_and_battery_failure_can_coexist(self):
        env = self.make_env(initial_battery=4, routine_sectors=(0,), ground_sectors=(1,))
        env.step(Action.CAPTURE)
        _, _, done, _, info = env.step(Action.TRANSMIT)
        self.assertTrue(done)
        self.assertEqual(info["metrics"]["missions_delivered"], 1)
        self.assertFalse(info["metrics"]["success"])
        self.assertEqual(info["reward_terms"]["delivery"], 10)
        self.assertEqual(info["reward_terms"]["missed"], 0)

    def test_interventions_refresh_state_without_time_or_reward_and_are_bounded(self):
        env = self.make_env()
        before = env.snapshot()
        state, info = env.inject_emergency()
        self.assertEqual(info["tick"], before["tick"])
        self.assertEqual(info["total_reward"], before["total_reward"])
        self.assertEqual(state.emergency_status, 1)
        self.assertIn(Action.CAPTURE, env.valid_actions())
        record = env.export_replay()
        with self.assertRaises(ValueError):
            env.inject_emergency()
        for duration in (0, 3, True, 1.5):
            with self.assertRaises(ValueError):
                env.force_outage(duration)
        self.assertEqual(record, env.export_replay())

    def test_intervention_deadline_is_capped_at_horizon(self):
        env = self.make_env(horizon=6)
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE,
                       Action.IDLE, Action.RECHARGE):
            env.step(action)
        _, info = env.inject_emergency()
        self.assertEqual(info["missions"][-1]["deadline"], 6)
        _, _, _, _, info = env.step(Action.IDLE)
        self.assertEqual(info["missions"][-1]["status"], "expired")

    def test_injection_across_boundary_does_not_overwrite_active_mission(self):
        env = self.make_env(emergency_probability=1)
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE, Action.IDLE):
            env.step(action)
        env.inject_emergency()  # Natural urgent request expired at t=4.
        env.step(Action.RECHARGE)
        _, _, _, _, info = env.step(Action.IDLE)
        active = [m for m in info["missions"] if m["kind"] == "emergency" and m["status"] == "pending"]
        self.assertEqual(len(active), 1)
        self.assertEqual(active[0]["created_at"], 4)
        self.assertIn("emergency_arrival_suppressed", [e["type"] for e in info["events"]])

    def test_snapshot_cannot_mutate_environment(self):
        env = self.make_env()
        before = env.snapshot()
        info = env.snapshot()
        info["missions"][0]["status"] = "delivered"
        info["events"][0]["type"] = "corrupted"
        info["constraints"]["CAPTURE"].clear()
        info["metrics"]["missions_offered"] = -1
        info["config"]["horizon"] = -1
        self.assertEqual(before, env.snapshot())

    def test_replay_roundtrip_including_interventions_and_json(self):
        env = self.make_env()
        env.inject_emergency()
        env.step(Action.CAPTURE)
        env.force_outage(1)
        env.step(Action.RECHARGE)
        env.step(Action.TRANSMIT)
        record = json.loads(json.dumps(env.export_replay()))
        restored = replay(record)
        self.assertEqual(restored.snapshot(), env.snapshot())
        # Continuation also consumes the same future random sequence.
        self.assertEqual(restored.step(Action.IDLE), env.step(Action.IDLE))
        record["commands"].append({"op": "unknown"})
        with self.assertRaises(ValueError):
            replay(record)
        record = env.export_replay()
        record["config"]["cloud_probability"] = 1
        with self.assertRaises(ValueError):
            replay(record)
        record = env.export_replay()
        record["environment_version"] = "future"
        with self.assertRaises(ValueError):
            replay(record)

    def test_action_events_identify_captured_and_transmitted_missions(self):
        env = self.make_env(horizon=6, emergency_probability=1)
        ids = {m["kind"]: m["id"] for m in env.snapshot()["missions"]}
        operations = (
            (Action.CAPTURE, ids["emergency"]),
            (Action.RECHARGE, None),
            (Action.TRANSMIT, ids["emergency"]),
            (Action.CAPTURE, ids["routine"]),
            (Action.RECHARGE, None),
            (Action.TRANSMIT, ids["routine"]),
        )
        for action, mission_id in operations:
            _, _, _, _, info = env.step(action)
            event = next(e for e in info["events"] if e["type"] == "action")
            self.assertTrue(event["valid"])
            self.assertEqual(event["mission_id"], mission_id)
            if mission_id is not None:
                outcome_type = "capture" if action == Action.CAPTURE else "mission_delivered"
                outcome = next(e for e in info["events"] if e["type"] == outcome_type)
                self.assertEqual(event["mission_id"], outcome["mission_id"])
        self.assertTrue(info["terminated"])
        self.assertEqual(info["metrics"]["missions_delivered"], 2)

    def test_unaffected_or_invalid_action_events_have_no_mission_id(self):
        cases = (
            (Action.IDLE, {}),
            (Action.RECHARGE, {"initial_battery": 5}),
            (Action.CAPTURE, {"routine_sectors": (0,), "cloud_probability": 1}),
            (Action.TRANSMIT, {}),
        )
        for action, changes in cases:
            with self.subTest(action=action):
                env = self.make_env(**changes)
                _, _, _, _, info = env.step(action)
                event = next(e for e in info["events"] if e["type"] == "action")
                self.assertIsNone(event["mission_id"])
        # Even with an image onboard, a rejected transmission affects no mission.
        env = self.make_env(routine_sectors=(0,), ground_sectors=(1,))
        env.step(Action.CAPTURE)
        env.force_outage()
        _, _, _, _, info = env.step(Action.TRANSMIT)
        event = next(e for e in info["events"] if e["type"] == "action")
        self.assertFalse(event["valid"])
        self.assertIsNone(event["mission_id"])
        self.assertEqual(info["missions"][0]["status"], "stored")

    def test_capture_action_keeps_mission_id_when_image_immediately_expires(self):
        env = self.make_env(routine_lifetime=1, routine_sectors=(0,))
        mission_id = env.snapshot()["missions"][0]["id"]
        _, _, _, _, info = env.step(Action.CAPTURE)
        event = next(e for e in info["events"] if e["type"] == "action")
        self.assertEqual(event["mission_id"], mission_id)
        self.assertEqual(info["missions"][0]["status"], "expired")
        self.assertEqual(info["storage_used"], 0)

    def test_manual_and_automatic_outages_share_event_schema(self):
        for source in ("manual", "automatic"):
            with self.subTest(source=source):
                env = self.make_env(outage_probability=1 if source == "automatic" else 0)
                if source == "manual":
                    before = env.snapshot()
                    _, info = env.force_outage(2)
                    self.assertEqual(info["tick"], before["tick"])
                    self.assertEqual(info["total_reward"], before["total_reward"])
                    self.assertIn("intervention", [e["type"] for e in info["events"]])
                else:
                    info = env.snapshot()
                failures = [e for e in info["events"] if e["type"] == "ground_station_failed"]
                self.assertEqual(failures, [{"tick": 0, "type": "ground_station_failed",
                                             "duration": 2, "source": source}])
                env.step(Action.IDLE)
                _, _, _, _, info = env.step(Action.RECHARGE)
                recoveries = [e for e in info["events"] if e["type"] == "ground_station_restored"]
                self.assertEqual(recoveries, [{"tick": 2, "type": "ground_station_restored",
                                              "source": source}])
                self.assertEqual(info["outage_left"], 0)

    def test_outage_source_survives_replay_and_resets_after_override(self):
        env = self.make_env(outage_probability=1)
        env.force_outage(1)  # Replaces the automatic outage's remaining duration.
        restored = replay(json.loads(json.dumps(env.export_replay())))
        self.assertEqual(restored.snapshot(), env.snapshot())
        before = env.snapshot()
        with self.assertRaises(ValueError):
            env.force_outage(0)
        self.assertEqual(before, env.snapshot())
        transition = env.step(Action.IDLE)
        self.assertEqual(transition, restored.step(Action.IDLE))
        recovery = next(e for e in transition[4]["events"] if e["type"] == "ground_station_restored")
        self.assertEqual(recovery["source"], "manual")
        _, _, _, _, info = env.step(Action.RECHARGE)
        failure = next(e for e in info["events"] if e["type"] == "ground_station_failed")
        self.assertEqual(failure["source"], "automatic")
        env.force_outage(1)
        _, info = env.reset(seed=7)
        failure = next(e for e in info["events"] if e["type"] == "ground_station_failed")
        self.assertEqual(failure["source"], "automatic")
        env.step(Action.IDLE)
        _, _, _, _, info = env.step(Action.RECHARGE)
        recovery = next(e for e in info["events"] if e["type"] == "ground_station_restored")
        self.assertEqual(recovery["source"], "automatic")

    def test_global_random_is_untouched(self):
        random.seed(123)
        before = random.getstate()
        env = SatelliteEnv()
        env.reset(seed=12)
        env.step(Action.IDLE)
        self.assertEqual(before, random.getstate())

    def test_exogenous_conditions_are_policy_independent_at_equal_ticks(self):
        for seed in range(20):
            a, b = SatelliteEnv(), SatelliteEnv()
            a.reset(seed=seed)
            b.reset(seed=seed)
            for tick in range(24):
                action_a = (Action.IDLE, Action.RECHARGE, Action.IDLE,
                            Action.IDLE, Action.RECHARGE, Action.IDLE)[tick % 6]
                action_b = (Action.IDLE, Action.RECHARGE, Action.CAPTURE,
                            Action.IDLE, Action.RECHARGE, Action.TRANSMIT)[tick % 6]
                a.step(action_a if action_a in a.valid_actions() else Action.IDLE)
                b.step(action_b if action_b in b.valid_actions() else Action.IDLE)
                sa, sb = a.snapshot(), b.snapshot()
                self.assertEqual(sa["cloudy"], sb["cloudy"])
                self.assertEqual(sa["outage_left"], sb["outage_left"])
                self.assertEqual([(m["created_at"], m["kind"]) for m in sa["missions"]],
                                 [(m["created_at"], m["kind"]) for m in sb["missions"]])

    def test_history_is_not_needed_for_future_transition_rewards(self):
        # One satellite missed its first mission; the other delivered it.
        # By t=8 they have identical live state but different outcome histories.
        a, b = self.make_env(), self.make_env()
        for action in (Action.IDLE, Action.RECHARGE, Action.IDLE, Action.IDLE,
                       Action.RECHARGE, Action.IDLE, Action.IDLE, Action.RECHARGE):
            a.step(action)
        for action in (Action.IDLE, Action.RECHARGE, Action.CAPTURE, Action.IDLE,
                       Action.RECHARGE, Action.TRANSMIT, Action.IDLE, Action.RECHARGE):
            b.step(action)
        self.assertEqual(a.state(), b.state())
        self.assertNotEqual(a.snapshot()["metrics"]["missions_delivered"],
                            b.snapshot()["metrics"]["missions_delivered"])
        for action in (Action.CAPTURE, Action.IDLE, Action.RECHARGE, Action.TRANSMIT):
            self.assertEqual(a.valid_actions(), b.valid_actions())
            self.assertEqual(a.step(action)[:4], b.step(action)[:4])

    def test_clouds_are_dynamic_and_seeds_change_scenarios(self):
        traces = []
        for seed in range(10):
            env = SatelliteEnv(replace(scenario("clear"), cloud_probability=0.5))
            env.reset(seed=seed)
            trace = [env.state().cloudy]
            for action in (Action.IDLE, Action.RECHARGE, Action.IDLE):
                env.step(action)
                trace.append(env.state().cloudy)
            traces.append(tuple(trace))
        self.assertGreater(len(set(traces)), 1)
        self.assertTrue(any(len(set(trace)) == 2 for trace in traces))

    def test_state_key_separates_deadlines_and_stored_priority(self):
        # Same time, battery and occupancy; different deadline => different key.
        a, b = self.make_env(), self.make_env()
        a.inject_emergency()
        a.step(Action.IDLE)
        b.step(Action.IDLE)
        b.inject_emergency()
        self.assertEqual(a.state()[:4], b.state()[:4])
        self.assertNotEqual(a.state(), b.state())
        cfg = replace(scenario("clear"), routine_sectors=(0,))
        c, d = SatelliteEnv(cfg), SatelliteEnv(cfg)
        c.reset(seed=1)
        d.reset(seed=1)
        d.inject_emergency()
        c.step(Action.CAPTURE)
        d.step(Action.CAPTURE)
        self.assertEqual(c.snapshot()["storage_used"], d.snapshot()["storage_used"])
        self.assertNotEqual(c.state(), d.state())

    def test_randomized_resource_lifecycle_reward_and_replay_invariants(self):
        # 140 seeded episodes, all presets; intentionally try invalid actions too.
        for preset in ("normal", "clear", "low_battery", "emergency", "cloudy", "outage", "stress"):
            for seed in range(20):
                with self.subTest(preset=preset, seed=seed):
                    env = SatelliteEnv(scenario(preset))
                    _, info = env.reset(seed=seed)
                    chooser = random.Random(seed + 500)
                    total = 0.0
                    previous_delivered = set()
                    while not info["terminated"]:
                        action = chooser.choice(list(Action) if seed % 2 else env.valid_actions())
                        state, reward, done, truncated, info = env.step(action)
                        total += reward
                        self.assertEqual(info["terminated"], done)
                        self.assertFalse(truncated)
                        self.assertAlmostEqual(reward, sum(info["reward_terms"].values()))
                        self.assertAlmostEqual(total, info["total_reward"])
                        self.assertTrue(0 <= state.battery <= env.config.battery_capacity)
                        self.assertEqual(state.battery, env.config.initial_battery
                                         + info["metrics"]["energy_charged"]
                                         - info["metrics"]["energy_consumed"])
                        self.assertTrue(0 <= info["storage_used"] <= 1)
                        self.assertTrue(0 <= state.outage_left <= env.config.outage_duration)
                        self.assertTrue(0 <= info["metrics"]["storage_utilization"] <= 1)
                        self.assertEqual(info["sector"], info["tick"] % 6)
                        self.assertEqual(state.ticks_left, env.config.horizon - info["tick"])
                        stored = [m for m in info["missions"] if m["status"] == "stored"]
                        self.assertEqual(len(stored), info["storage_used"])
                        delivered = {m["id"] for m in info["missions"] if m["status"] == "delivered"}
                        self.assertTrue(previous_delivered <= delivered)
                        newly_delivered = [m for m in info["missions"]
                                           if m["id"] in delivered - previous_delivered]
                        self.assertEqual(info["reward_terms"]["delivery"],
                                         sum(m["priority"] * env.config.delivery_reward for m in newly_delivered))
                        previous_delivered = delivered
                        for m in info["missions"]:
                            if m["status"] in ("pending", "stored"):
                                self.assertGreater(m["deadline"], info["tick"])
                            if m["status"] == "delivered":
                                self.assertLessEqual(m["resolved_at"], m["deadline"])
                                self.assertIsNotNone(m["captured_at"])
                        if not done:
                            self.assertIn(Action.IDLE, env.valid_actions())
                    self.assertEqual(replay(env.export_replay()).snapshot(), info)


if __name__ == "__main__":
    unittest.main()
