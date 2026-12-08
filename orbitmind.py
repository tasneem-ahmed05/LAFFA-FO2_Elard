"""OrbitMind AI environment v1. Pure Python; no agents or rendering code.

Read README.md for the transition order, finite-horizon MDP and modeling limits.
All returned telemetry is detached from the environment's internal data.
"""

from dataclasses import asdict, dataclass
from enum import IntEnum
import hashlib
import json
import math
import random
from typing import NamedTuple


ENV_VERSION = "1.0.0"
ORBIT_SECTORS = 6


class Action(IntEnum):
    IDLE = 0
    CAPTURE = 1
    TRANSMIT = 2
    RECHARGE = 3


class State(NamedTuple):
    """Hashable Q-table key. Mission codes: 0 absent, 1 pending, 2 stored."""

    ticks_left: int
    battery: int
    cloudy: int
    outage_left: int
    routine_status: int
    routine_ttl: int
    emergency_status: int
    emergency_ttl: int


@dataclass(frozen=True)
class Config:
    horizon: int = 24
    battery_capacity: int = 6
    initial_battery: int = 6
    capture_cost: int = 2
    transmit_cost: int = 2
    charge_gain: int = 3  # Net gain: four solar units minus one housekeeping unit.
    routine_lifetime: int = 6
    emergency_lifetime: int = 4
    emergency_probability: float = 0.35  # At each orbit boundary, including reset.
    cloud_probability: float = 0.20  # Independent per decision tick.
    outage_probability: float = 0.10  # Start probability when no outage is active.
    outage_duration: int = 2
    sunlight_sectors: tuple[int, ...] = (0, 1, 4, 5)
    ground_sectors: tuple[int, ...] = (2, 5)
    routine_sectors: tuple[int, ...] = (2, 3)
    emergency_sectors: tuple[int, ...] = (0, 1)
    delivery_reward: float = 10.0  # Per priority unit.
    missed_penalty: float = 2.0  # Per priority unit, once per undelivered mission.
    step_penalty: float = 0.1
    invalid_penalty: float = 2.0
    success_threshold: float = 0.6

    def __post_init__(self):
        integer_fields = ("horizon", "battery_capacity", "initial_battery", "capture_cost",
                          "transmit_cost", "charge_gain", "routine_lifetime",
                          "emergency_lifetime", "outage_duration")
        for name in integer_fields:
            value = getattr(self, name)
            if type(value) is not int or value < 1:
                raise ValueError(f"{name} must be a positive integer")
        if self.horizon % ORBIT_SECTORS:
            raise ValueError("horizon must be a multiple of six ticks")
        if self.initial_battery > self.battery_capacity:
            raise ValueError("initial_battery exceeds capacity")
        if max(self.capture_cost, self.transmit_cost) > self.battery_capacity:
            raise ValueError("action costs exceed battery capacity")
        if max(self.routine_lifetime, self.emergency_lifetime) > ORBIT_SECTORS:
            raise ValueError("mission lifetimes cannot exceed one orbit (six ticks)")
        for name in ("emergency_probability", "cloud_probability", "outage_probability",
                     "success_threshold", "delivery_reward", "missed_penalty",
                     "step_penalty", "invalid_penalty"):
            value = getattr(self, name)
            if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                raise ValueError(f"{name} must be finite and nonnegative")
            if (name.endswith("probability") or name == "success_threshold") and value > 1:
                raise ValueError(f"{name} must be in [0, 1]")
        for name in ("sunlight_sectors", "ground_sectors", "routine_sectors", "emergency_sectors"):
            try:
                sectors = tuple(getattr(self, name))
            except TypeError as error:
                raise ValueError(f"{name} must be a sequence of sectors") from error
            if any(type(s) is not int or not 0 <= s < ORBIT_SECTORS for s in sectors):
                raise ValueError(f"{name} must contain sectors 0 through 5")
            if len(set(sectors)) != len(sectors):
                raise ValueError(f"{name} contains duplicate sectors")
            object.__setattr__(self, name, sectors)

    @property
    def failure_penalty(self) -> float:
        """Exceeds the worst remaining miss + time costs for valid-action play.

        At most four priority units arrive per tick, plus four initially. This
        deliberately loose bound also covers manual emergency injection. It
        prevents battery failure from being a cheap way to avoid future costs.
        """
        return self.missed_penalty * 4 * (self.horizon + 1) + self.step_penalty * self.horizon + 1

    @property
    def state_count_upper_bound(self) -> int:
        routine, emergency = self.routine_lifetime, self.emergency_lifetime
        mission_pairs = (1 + 2 * routine) * (1 + 2 * emergency) - routine * emergency
        return ((self.horizon + 1) * (self.battery_capacity + 1) * 2
                * (self.outage_duration + 1) * mission_pairs)

    @property
    def signature(self) -> str:
        data = {"environment_version": ENV_VERSION, "config": asdict(self)}
        return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def scenario(name: str = "normal") -> Config:
    """Small, reproducible scenario presets; randomness is controlled by reset."""
    presets = {
        "normal": {},
        "clear": {"cloud_probability": 0.0, "outage_probability": 0.0,
                  "emergency_probability": 0.0},
        "low_battery": {"initial_battery": 2},
        "emergency": {"emergency_probability": 1.0},
        "cloudy": {"cloud_probability": 0.65},
        "outage": {"outage_probability": 0.5},
        "stress": {"initial_battery": 2, "cloud_probability": 0.5,
                   "outage_probability": 0.35, "emergency_probability": 0.8},
    }
    if name not in presets:
        raise ValueError(f"unknown scenario {name!r}; choose from {', '.join(presets)}")
    return Config(**presets[name])


@dataclass
class _Mission:
    id: int
    kind: str
    priority: int
    created_at: int
    deadline: int
    status: str = "pending"
    captured_at: int | None = None
    resolved_at: int | None = None


class SatelliteEnv:
    """One satellite, two mission slots, one stored image, four actions.

    reset(seed=0) -> (State, info)
    step(action) -> (State, reward, terminated, truncated, info)

    This follows a familiar five-value convention but is not a Gymnasium Env.
    The built-in horizon is a true terminal condition, not a training cutoff.
    """

    def __init__(self, config: Config | None = None):
        if config is not None and not isinstance(config, Config):
            raise TypeError("config must be a Config")
        self.config = config if config is not None else Config()
        self._ready = False

    def reset(self, *, seed: int = 0) -> tuple[State, dict]:
        if type(seed) is not int or seed < 0:
            raise ValueError("seed must be a nonnegative integer")
        self._seed = seed
        self._rng = random.Random(seed)  # Never touches Python's global RNG.
        self._tick = 0
        self._battery = self.config.initial_battery
        self._cloudy = False
        self._outage_left = 0
        self._outage_source = None  # Event metadata only; never used by RL dynamics.
        self._missions: list[_Mission] = []
        self._slots: dict[str, _Mission | None] = {"routine": None, "emergency": None}
        self._events: list[dict] = []
        self._commands: list[dict] = []
        self._done = False
        self._termination_reason = None
        self._total_reward = 0.0
        self._energy_consumed = 0
        self._energy_charged = 0
        self._storage_ticks = 0
        self._invalid_actions = 0
        self._last_action = None
        self._reward_terms: dict[str, float] = {}
        self._ready = True
        self._event("reset", seed=seed)
        self._advance_conditions()
        return self.state(), self.snapshot()

    def _require_ready(self):
        if not self._ready:
            raise RuntimeError("call reset() before using the environment")

    def _require_active(self):
        self._require_ready()
        if self._done:
            raise RuntimeError("episode is over; call reset()")

    @property
    def sector(self) -> int:
        self._require_ready()
        return self._tick % ORBIT_SECTORS

    def _event(self, event_type: str, **details):
        self._events.append({"tick": self._tick, "type": event_type, **details})

    def _add_mission(self, kind: str):
        lifetime = getattr(self.config, f"{kind}_lifetime")
        mission = _Mission(len(self._missions) + 1, kind, 3 if kind == "emergency" else 1,
                           self._tick, min(self._tick + lifetime, self.config.horizon))
        self._missions.append(mission)
        self._slots[kind] = mission
        self._event("mission_arrived", mission_id=mission.id, kind=kind,
                    priority=mission.priority, deadline=mission.deadline)

    def _advance_conditions(self):
        # Exactly three draws per decision tick, independent of the policy.
        cloud_draw, outage_draw, emergency_draw = (self._rng.random() for _ in range(3))
        cloudy = cloud_draw < self.config.cloud_probability
        if cloudy != self._cloudy:
            self._event("cloud_changed", cloudy=cloudy)
        self._cloudy = cloudy
        if self._outage_left:
            self._outage_left -= 1
            if not self._outage_left:
                self._event("ground_station_restored", source=self._outage_source)
                self._outage_source = None
        elif outage_draw < self.config.outage_probability:
            self._outage_left = self.config.outage_duration
            self._outage_source = "automatic"
            self._event("ground_station_failed", duration=self._outage_left,
                        source=self._outage_source)
        if self._tick % ORBIT_SECTORS == 0:
            # Lifetime <= one orbit guarantees the routine slot is vacant.
            self._add_mission("routine")
            if emergency_draw < self.config.emergency_probability:
                if self._slots["emergency"] is None:
                    self._add_mission("emergency")
                else:
                    # Only manual injections can occupy a slot across a boundary.
                    self._event("emergency_arrival_suppressed", reason="slot occupied by intervention")

    def _stored(self) -> _Mission | None:
        return next((m for m in self._slots.values() if m and m.status == "stored"), None)

    def _capture_target(self) -> _Mission | None:
        candidates = [m for kind, m in self._slots.items()
                      if m and m.status == "pending"
                      and self.sector in getattr(self.config, f"{kind}_sectors")]
        return max(candidates, key=lambda m: m.priority, default=None)

    def action_constraints(self) -> dict[str, list[str]]:
        """Empty reason list means valid. Useful for a future decision inspector."""
        self._require_ready()
        if self._done:
            return {action.name: ["episode ended"] for action in Action}
        reasons = {action.name: [] for action in Action}
        if self._capture_target() is None:
            reasons["CAPTURE"].append("no pending mission in observation window")
        if self._cloudy:
            reasons["CAPTURE"].append("cloud cover blocks imaging")
        if self._stored():
            reasons["CAPTURE"].append("storage full")
        if self._battery < self.config.capture_cost:
            reasons["CAPTURE"].append("insufficient battery")
        if self._stored() is None:
            reasons["TRANSMIT"].append("no stored image")
        if self.sector not in self.config.ground_sectors:
            reasons["TRANSMIT"].append("outside communication window")
        if self._outage_left:
            reasons["TRANSMIT"].append("ground station unavailable")
        if self._battery < self.config.transmit_cost:
            reasons["TRANSMIT"].append("insufficient battery")
        if self.sector not in self.config.sunlight_sectors:
            reasons["RECHARGE"].append("satellite in eclipse")
        if self._battery == self.config.battery_capacity:
            reasons["RECHARGE"].append("battery already full")
        return reasons

    def valid_actions(self) -> tuple[Action, ...]:
        reasons = self.action_constraints()
        return tuple(action for action in Action if not reasons[action.name])

    def action_mask(self) -> tuple[bool, ...]:
        valid = self.valid_actions()
        return tuple(action in valid for action in Action)

    def state(self) -> State:
        self._require_ready()
        mission_state = []
        for kind in ("routine", "emergency"):
            mission = self._slots[kind]
            mission_state.extend((0, 0) if mission is None else
                                 (1 if mission.status == "pending" else 2,
                                  mission.deadline - self._tick))
        return State(self.config.horizon - self._tick, self._battery,
                     int(self._cloudy), self._outage_left, *mission_state)

    def _resolve(self, mission: _Mission, status: str):
        mission.status = status
        mission.resolved_at = self._tick
        self._slots[mission.kind] = None
        self._event(f"mission_{status}", mission_id=mission.id, kind=mission.kind)

    def step(self, action: Action | int) -> tuple[State, float, bool, bool, dict]:
        self._require_active()
        if isinstance(action, bool) or not isinstance(action, int):
            raise ValueError("action must be an Action or integer 0..3")
        try:
            action = Action(action)
        except ValueError as error:
            raise ValueError("action must be an Action or integer 0..3") from error
        reasons = self.action_constraints()[action.name]
        self._commands.append({"op": "step", "action": int(action)})
        self._events = []
        self._last_action = int(action)
        terms = {"time": -self.config.step_penalty, "invalid": 0.0,
                 "delivery": 0.0, "missed": 0.0, "failure": 0.0}
        start_tick, start_sector, start_battery = self._tick, self.sector, self._battery
        delivered = None
        affected_mission_id = None
        energy_cost = 1  # Housekeeping, including invalid attempts and recharge.
        if reasons:
            self._invalid_actions += 1
            terms["invalid"] = -self.config.invalid_penalty
            self._event("invalid_action", action=action.name, reasons=reasons)
        elif action == Action.CAPTURE:
            mission = self._capture_target()
            affected_mission_id = mission.id
            mission.status = "stored"
            mission.captured_at = self._tick + 1
            energy_cost = self.config.capture_cost
            self._event("capture", mission_id=mission.id, completes_at=self._tick + 1)
        elif action == Action.TRANSMIT:
            delivered = self._stored()
            affected_mission_id = delivered.id
            energy_cost = self.config.transmit_cost
        self._battery -= energy_cost
        self._energy_consumed += energy_cost
        if action == Action.RECHARGE and not reasons:
            self._battery = min(self.config.battery_capacity,
                                self._battery + self.config.charge_gain + 1)
            self._energy_charged += self._battery - start_battery + energy_cost
        # Occupancy during this tick: capture occupies it; transmit releases at end.
        self._storage_ticks += int(self._stored() is not None)
        self._event("action", action=action.name, valid=not bool(reasons),
                    mission_id=affected_mission_id,
                    battery_before=start_battery, battery_after=self._battery,
                    completes_at=self._tick + 1)
        self._tick += 1
        self._event("orbit_advanced", from_sector=start_sector, to_sector=self.sector,
                    from_tick=start_tick)
        # An operation ending exactly at a mission deadline is on time.
        if delivered is not None:
            self._resolve(delivered, "delivered")
            terms["delivery"] += self.config.delivery_reward * delivered.priority
        for mission in list(self._slots.values()):
            if mission is not None and mission.deadline <= self._tick:
                self._resolve(mission, "expired")
                terms["missed"] -= self.config.missed_penalty * mission.priority
        if self._battery == 0:
            self._done = True
            self._termination_reason = "battery_depleted"
            terms["failure"] = -self.config.failure_penalty
        elif self._tick == self.config.horizon:
            self._done = True
            self._termination_reason = "horizon_reached"
        if self._done:
            for mission in list(self._slots.values()):
                if mission is not None:
                    self._resolve(mission, "aborted")
                    terms["missed"] -= self.config.missed_penalty * mission.priority
            self._event("episode_ended", reason=self._termination_reason)
        else:
            self._advance_conditions()
        self._reward_terms = terms
        reward = sum(terms.values())
        self._total_reward += reward
        return self.state(), reward, self._done, False, self.snapshot()

    def inject_emergency(self) -> tuple[State, dict]:
        """Immediate, explicit presenter intervention; no clock or reward change.

        Raises ValueError if the emergency slot is occupied. Refresh the agent's
        state/mask after this call. Do not use interventions in standard training.
        """
        self._require_active()
        if self._slots["emergency"] is not None:
            raise ValueError("emergency slot already occupied")
        self._events = []
        self._commands.append({"op": "inject_emergency"})
        self._event("intervention", operation="inject_emergency")
        self._add_mission("emergency")
        return self.state(), self.snapshot()

    def force_outage(self, duration: int | None = None) -> tuple[State, dict]:
        """Set a temporary outage, bounded by the configured state vocabulary."""
        self._require_active()
        duration = self.config.outage_duration if duration is None else duration
        if type(duration) is not int or not 1 <= duration <= self.config.outage_duration:
            raise ValueError("duration must be 1..config.outage_duration")
        self._events = []
        self._commands.append({"op": "force_outage", "duration": duration})
        self._outage_left = duration
        self._outage_source = "manual"
        self._event("intervention", operation="force_outage", duration=duration)
        self._event("ground_station_failed", duration=self._outage_left,
                    source=self._outage_source)
        return self.state(), self.snapshot()

    def snapshot(self) -> dict:
        """JSON-compatible telemetry. Rich history is not part of the Q-table key."""
        self._require_ready()
        delivered = [m for m in self._missions if m.status == "delivered"]
        missed = [m for m in self._missions if m.status in ("expired", "aborted")]
        offered_weight = sum(m.priority for m in self._missions)
        delivered_weight = sum(m.priority for m in delivered)
        fraction = delivered_weight / offered_weight if offered_weight else 0.0
        survived = self._done and self._termination_reason == "horizon_reached"
        target = self._capture_target()
        # Construct new containers; callers may freely modify the returned dict.
        return {
            "environment_version": ENV_VERSION, "config_signature": self.config.signature,
            "seed": self._seed, "tick": self._tick, "sector": self.sector,
            "command_index": len(self._commands),
            "orbit_angle_degrees": self.sector * 360 / ORBIT_SECTORS,
            "orbit_sectors": ORBIT_SECTORS, "config": asdict(self.config),
            "state": tuple(self.state()), "state_fields": State._fields,
            "battery": self._battery, "battery_capacity": self.config.battery_capacity,
            "storage_used": int(self._stored() is not None), "storage_capacity": 1,
            "sunlight": self.sector in self.config.sunlight_sectors,
            "cloudy": self._cloudy, "outage_left": self._outage_left,
            "ground_window": self.sector in self.config.ground_sectors,
            "ground_available": self.sector in self.config.ground_sectors and not self._outage_left,
            "capture_target_id": target.id if target else None,
            "missions": [asdict(m) for m in self._missions],
            "valid_actions": tuple(int(a) for a in self.valid_actions()),
            "action_mask": self.action_mask(), "constraints": self.action_constraints(),
            "events": json.loads(json.dumps(self._events)),
            "last_action": self._last_action, "reward_terms": dict(self._reward_terms),
            "total_reward": self._total_reward,
            "terminated": self._done, "truncated": False,
            "termination_reason": self._termination_reason,
            "metrics": {
                "missions_offered": len(self._missions), "missions_delivered": len(delivered),
                "missions_missed": len(missed), "priority_offered": offered_weight,
                "priority_delivered": delivered_weight, "weighted_delivery_fraction": fraction,
                "completion_fraction": len(delivered) / len(self._missions) if self._missions else 0.0,
                "emergencies_missed": sum(m.kind == "emergency" for m in missed),
                "survived": survived,
                "success": bool(survived and offered_weight and fraction >= self.config.success_threshold),
                "energy_consumed": self._energy_consumed, "energy_charged": self._energy_charged,
                "storage_utilization": self._storage_ticks / self._tick if self._tick else 0.0,
                "invalid_actions": self._invalid_actions,
            },
        }

    def export_replay(self) -> dict:
        """Portable command record; replay from reset, not an arbitrary checkpoint."""
        self._require_ready()
        return {"environment_version": ENV_VERSION, "config": asdict(self.config),
                "config_signature": self.config.signature, "seed": self._seed,
                "commands": [dict(command) for command in self._commands]}


def replay(record: dict) -> SatelliteEnv:
    """Re-execute recorded actions/interventions and return the reconstructed env.

    Fails on incompatible version/config or malformed commands. Never runs code
    from a record. Use a JSON file from demo.py for an example.
    """
    if record.get("environment_version") != ENV_VERSION:
        raise ValueError("replay environment version mismatch")
    config = Config(**record["config"])
    if record.get("config_signature") != config.signature:
        raise ValueError("replay config signature mismatch")
    env = SatelliteEnv(config)
    env.reset(seed=record["seed"])
    for command in record["commands"]:
        if command.get("op") == "step" and set(command) == {"op", "action"}:
            env.step(command["action"])
        elif command.get("op") == "inject_emergency" and set(command) == {"op"}:
            env.inject_emergency()
        elif command.get("op") == "force_outage" and set(command) == {"op", "duration"}:
            env.force_outage(command["duration"])
        else:
            raise ValueError(f"invalid replay command: {command!r}")
    return env
