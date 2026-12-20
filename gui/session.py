
"""Person 4 - GUI Integration: isolated sessions and online learning."""

from collections import Counter, OrderedDict
from copy import deepcopy
from dataclasses import asdict
from threading import RLock
from uuid import uuid4
import math

from orbitmind import Action, Config, SatelliteEnv, scenario
from ensemble_person4 import EnsembleAgent
from baseline import RuleBasedAgent
from .artifacts import AGENTS, MODEL_FILES, SCENARIOS, IntegrationError
from .bonus import FlightTeam
from .online_learning import OnlineLearner


# ======================================
# Environment Configuration
# ======================================

def configuration(name, overrides):

    if name not in SCENARIOS:
        raise IntegrationError(422, "Unknown scenario")

    try:
        config = Config(
            **(asdict(scenario(name)) | overrides)
        )

        if config.horizon > 240:
            raise ValueError(
                "GUI sessions are limited to 240 ticks"
            )

        if (
            config.battery_capacity > 100
            or config.outage_duration > 240
        ):
            raise ValueError(
                "GUI resource limits: "
                "battery_capacity<=100, outage_duration<=240"
            )

        if not math.isfinite(config.failure_penalty):
            raise ValueError(
                "Derived failure penalty must be finite"
            )

        return config

    except (ValueError, TypeError) as error:
        raise IntegrationError(422, str(error)) from error


def action_data(action):
    return {
        "id": int(action),
        "name": Action(action).name
    }


# ======================================
# Ensemble Recording Member
# ======================================

class RecordingMember:

    def __init__(self, name, agent):
        self.name = name
        self.agent = agent
        self.vote = None

    def select_action(
        self,
        state,
        valid_actions,
        training=False
    ):
        self.vote = self.agent.select_action(
            state,
            valid_actions,
            training=False
        )

        return self.vote

    def get_q_values(self, state):
        return self.agent.get_q_values(state)


# ======================================
# Original Inference Policy
# ======================================

class Policy:

    def __init__(
        self,
        artifacts,
        name,
        config,
        policy_seed,
        robustness
    ):

        if name not in AGENTS:
            raise IntegrationError(
                422,
                "Unknown agent"
            )

        self.name = name
        self.members = []
        self.models = []

        members = (
            MODEL_FILES
            if name == "ensemble"
            else (name,)
            if name in MODEL_FILES
            else ()
        )

        for member in members:

            agent, info = artifacts.load(
                member,
                policy_seed
            )

            if (
                info["metadata"]["config_signature"]
                != config.signature
                and not robustness
            ):
                raise IntegrationError(
                    409,
                    "Model/config mismatch; "
                    "choose explicit robustness mode"
                )

            self.members.append(
                RecordingMember(member, agent)
            )

            self.models.append(info)

        self.agent = (
            EnsembleAgent(self.members)
            if name == "ensemble"
            else self.members[0].agent
            if self.members
            else RuleBasedAgent()
        )

    def decide(
        self,
        state,
        valid_actions,
        revision
    ):

        if not valid_actions:
            return None

        selected = self.agent.select_action(
            state,
            valid_actions,
            training=False
        )

        recommendations = []

        for member in self.members:

            action = (
                member.vote
                if self.name == "ensemble"
                else selected
            )

            recommendations.append({
                "agent": member.name,
                "action": action_data(action),
                "state_seen": state in member.agent.q_table,
                "q_values": list(
                    member.agent.get_q_values(state)
                )
            })

        votes = (
            Counter(
                member.vote
                for member in self.members
            )
            if self.name == "ensemble"
            else Counter()
        )

        candidates = [
            {
                "action": action_data(a),
                "votes": votes[a],
                "q_sum": sum(
                    m.get_q_values(state)[int(a)]
                    for m in self.members
                ),
                "lowest_id_score": -int(a)
            }
            for a in sorted(votes)
        ]

        tie = bool(
            votes and max(votes.values()) == 1
        )

        method = None

        if tie:

            best = max(
                row["q_sum"]
                for row in candidates
            )

            method = (
                "lowest_action_id"
                if sum(
                    row["q_sum"] == best
                    for row in candidates
                ) > 1
                else "sum_q_values"
            )

        return {
            "decision_id": str(uuid4()),
            "revision": revision,
            "controller": self.name,
            "state": list(state),
            "selected_action": action_data(selected),

            "valid_actions": [
                int(a) for a in valid_actions
            ],

            "recommendations": recommendations,

            "votes": {
                Action(a).name: n
                for a, n in sorted(votes.items())
            },

            "selection_method": (
                method
                if tie
                else "majority"
                if votes
                else "rule_based"
                if not self.members
                else "greedy"
            ),

            "tie_breaking": {
                "used": tie,
                "method": method,
                "candidates": candidates
            },

            "q_value_order": [
                a.name for a in Action
            ],

            "note": (
                "Baseline has no Q-values"
                if not self.members
                else "Actual inherited greedy policy; "
                     "unknown states read zero"
            )
        }


# ======================================
# Readable Environment Information
# ======================================

def readable(snapshot):

    active = [
        m for m in snapshot["missions"]
        if m["status"] in ("pending", "stored")
    ]

    return {
        "state_named": dict(
            zip(
                snapshot["state_fields"],
                snapshot["state"]
            )
        ),

        "sector_label": (
            f"S{snapshot['sector'] + 1}"
        ),

        "steps_remaining": (
            snapshot["config"]["horizon"]
            - snapshot["tick"]
        ),

        "active_missions": [
            dict(
                m,
                ticks_remaining=(
                    m["deadline"] - snapshot["tick"]
                )
            )
            for m in active
        ],

        "actions": [
            {
                **action_data(a),

                "valid": not snapshot[
                    "constraints"
                ][a.name],

                "reasons": snapshot[
                    "constraints"
                ][a.name]
            }
            for a in Action
        ]
    }


# ======================================
# Simulation Session
# ======================================

class Simulation:

    def __init__(self, artifacts, settings):

        self.id = str(uuid4())
        self.lock = RLock()

        self.artifacts = artifacts
        self.settings = settings.copy()

        self.revision = 0
        self.commands = OrderedDict()
        self.closed = False

        self.config = configuration(
            settings["scenario"],
            settings["parameters"]
        )

        self._reset(settings["seed"])


    # ==================================
    # Initialize or Reset Experiment
    # ==================================

    def _reset(self, seed):

        self.team = self.settings["agent"] in ("crew", "hierarchy")
        if self.team and self.settings.get("online_learning"):
            raise IntegrationError(422, "Select one experiment mode")
        if self.team:
            policy = FlightTeam(self.settings["agent"], self.settings["policy_seed"], seed, self.config)
        else:
            policy = Policy(
                self.artifacts, self.settings["agent"], self.config,
                self.settings["policy_seed"], self.settings["robustness"]
            )

        online = None

        if self.settings.get(
            "online_learning",
            False
        ):

            online = OnlineLearner(
                self.artifacts,
                self.settings["agent"],
                self.settings["policy_seed"]
            )

        env = SatelliteEnv(self.config)

        env.reset(seed=seed)

        self.policy = policy
        self.online = online
        self.env = env

        self.settings["seed"] = seed

        self.episode_id = str(uuid4())

        self.transition = None

        self.decision = self.make_decision()


    # ==================================
    # Agent Decision
    # ==================================

    def make_decision(
        self,
        selected_action=None
    ):

        state = self.env.state()

        valid_actions = self.env.valid_actions()

        if not valid_actions:
            return None

        if self.team:
            action, plan = self.policy.plan(self.env)
            return {
                "decision_id": str(uuid4()), "revision": self.revision,
                "controller": self.policy.mode, "state": list(state),
                "selected_action": action_data(action), "plan": plan,
                "valid_actions": [int(a) for a in valid_actions],
            }

        # Original inference mode.

        if self.online is None:

            return self.policy.decide(
                state,
                valid_actions,
                self.revision
            )

        # Online learning mode.

        action = selected_action

        if action is None:

            action = self.online.select_action(
                state,
                valid_actions
            )

        if action is None:
            return None

        return {
            "decision_id": str(uuid4()),

            "revision": self.revision,

            "controller": self.settings["agent"],

            "state": list(state),

            "selected_action": action_data(action),

            "valid_actions": [
                int(a)
                for a in valid_actions
            ],

            "recommendations": [],

            "votes": {},

            "selection_method": "epsilon_greedy",

            "tie_breaking": {
                "used": False,
                "method": None,
                "candidates": []
            },

            "q_value_order": [
                a.name for a in Action
            ],

            "note": "Session-local online learning"
        }


    # ==================================
    # API Telemetry
    # ==================================

    def frame(self):

        snapshot = self.env.snapshot()

        return {
            "schema_version": "1.0",
            **({"reference": deepcopy(self.policy.reference)} if self.team else {}),

            "session_id": self.id,

            "episode_id": self.episode_id,

            "revision": self.revision,

            "settings": deepcopy(
                self.settings
            ),

            "models": deepcopy(
                self.policy.models
            ),

            "snapshot": snapshot,

            "readable": readable(snapshot),

            "transition": deepcopy(
                self.transition
            ),

            "next_decision": deepcopy(
                self.decision
            ),

            "learning": (
                deepcopy(
                    self.online.telemetry()
                )
                if self.online is not None
                else {"enabled": False}
            )
        }


    def read(self):

        with self.lock:

            if self.closed:

                raise IntegrationError(
                    404,
                    "Session closed"
                )

            return self.frame()


    # ==================================
    # Execute Simulation Commands
    # ==================================

    def command(self, body):

        with self.lock:

            if self.closed:

                raise IntegrationError(
                    404,
                    "Session closed"
                )

            key = str(body["command_id"])

            # Prevent duplicate commands.

            if key in self.commands:

                previous, response = (
                    self.commands[key]
                )

                if previous != body:

                    raise IntegrationError(
                        409,
                        "Command ID reused with "
                        "a different payload"
                    )

                return deepcopy(response)

            # Validate session revision.

            if (
                body["expected_revision"]
                != self.revision
            ):

                raise IntegrationError(
                    409,
                    f"Stale revision; current revision "
                    f"is {self.revision}"
                )

            op = body["op"]

            if (
                op != "reset"
                and self.env.snapshot()["terminated"]
            ):

                raise IntegrationError(
                    409,
                    "Episode ended; reset before "
                    "another command"
                )

            # ==========================
            # Reset Experiment
            # ==========================

            if op == "reset":

                old_revision = self.revision

                self.revision += 1

                try:

                    seed = (
                        self.settings["seed"]
                        if body["seed"] is None
                        else body["seed"]
                    )

                    self._reset(seed)

                except IntegrationError:

                    self.revision = old_revision

                    raise

            else:

                before = self.env.snapshot()

                decision = deepcopy(
                    self.decision
                )

                next_action = None

                done = False

                if self.team and body["action"] is not None:
                    raise IntegrationError(409, "Robot controllers choose their own actions")

                # Online learning uses automatic
                # agent decisions only.

                if self.online is not None:

                    if (
                        op != "step"
                        or body["action"] is not None
                    ):

                        raise IntegrationError(
                            409,
                            "Online Learning uses "
                            "automatic agent decisions only."
                        )

                try:

                    # ==========================
                    # Execute Agent Action
                    # ==========================

                    if op == "step":

                        manual = (
                            body["action"] is not None
                        )

                        action = (
                            body["action"]
                            if manual
                            else decision[
                                "selected_action"
                            ]["id"]
                        )

                        old_state = self.env.state()

                        (
                            state,
                            reward,
                            terminated,
                            truncated,
                            after
                        ) = self.env.step(action)

                        done = (
                            terminated or truncated
                        )

                        self.transition = {

                            "pre_state": list(
                                before["state"]
                            ),

                            "pre_snapshot": before,

                            "executed_decision": decision,

                            "source": (
                                "manual"
                                if manual
                                else "policy"
                            ),

                            "executed_action": (
                                action_data(action)
                            ),

                            "reward": reward,

                            "reward_terms": (
                                after["reward_terms"]
                            ),

                            "total_reward": (
                                after["total_reward"]
                            ),

                            "next_state": list(state),

                            "post_snapshot": after,

                            "terminated": terminated,

                            "truncated": truncated
                        }

                        # ==========================
                        if self.team:
                            self.transition["team"] = self.policy.commit(
                                decision["plan"], action, old_state.battery, reward, after
                            )

                        # Actual Online Learning
                        # ==========================

                        if self.online is not None:

                            next_valid_actions = (
                                ()
                                if done
                                else self.env.valid_actions()
                            )

                            # SARSA must use the same
                            # next action for learning
                            # and execution.

                            if (
                                not done
                                and self.online.agent_id
                                == "sarsa"
                            ):

                                next_action = (
                                    self.online.select_action(
                                        state,
                                        next_valid_actions
                                    )
                                )

                            learning_update = (
                                self.online.learn(
                                    state=old_state,

                                    action=action,

                                    reward=reward,

                                    next_state=state,

                                    done=done,

                                    next_valid_actions=(
                                        next_valid_actions
                                    ),

                                    next_action=next_action
                                )
                            )

                            self.transition[
                                "learning_update"
                            ] = deepcopy(
                                learning_update
                            )

                    # ==========================
                    # Environment Interventions
                    # ==========================

                    else:

                        if op == "inject_emergency":

                            _, after = (
                                self.env.inject_emergency()
                            )

                        elif op == "force_outage":

                            _, after = (
                                self.env.force_outage(
                                    body["duration"]
                                )
                            )

                        else:

                            raise ValueError(
                                "Unknown operation"
                            )

                        if self.team:
                            self.policy.reference = None
                        self.transition = {

                            "operation": op,

                            "pre_snapshot": before,

                            "post_snapshot": after,

                            "reward": None,

                            "note": (
                                "Intervention; "
                                "no clock/reward advance"
                            )
                        }

                except (
                    ValueError,
                    RuntimeError
                ) as error:

                    raise IntegrationError(
                        409,
                        str(error)
                    ) from error

                self.revision += 1

                # Do not select another action
                # after online learning terminates.

                if (
                    self.online is not None
                    and done
                ):

                    self.decision = None

                else:

                    self.decision = self.make_decision(
                        selected_action=next_action
                    )

            # ==========================
            # Cache Command Response
            # ==========================

            response = self.frame()

            response["command_id"] = key

            self.commands[key] = (
                deepcopy(body),
                deepcopy(response)
            )

            if len(self.commands) > 512:

                self.commands.popitem(
                    last=False
                )

            return response


# ======================================
# Session Manager
# ======================================

class Sessions:

    def __init__(self, artifacts, limit=64):

        self.artifacts = artifacts

        self.limit = limit

        self.items = {}

        self.lock = RLock()


    def create(self, settings):

        with self.lock:

            if len(self.items) >= self.limit:

                raise IntegrationError(
                    409,
                    "Session limit reached; "
                    "delete unused sessions"
                )

            session = Simulation(
                self.artifacts,
                settings
            )

            self.items[session.id] = session

            return session.read()


    def get(self, session_id):

        with self.lock:

            if session_id not in self.items:

                raise IntegrationError(
                    404,
                    "Unknown session"
                )

            return self.items[session_id]


    def delete(self, session_id):

        with self.lock:

            session = self.get(session_id)

            with session.lock:

                session.closed = True

                del self.items[session_id]
