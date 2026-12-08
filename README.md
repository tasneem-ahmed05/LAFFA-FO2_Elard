# OrbitMind AI

**Autonomous satellite mission management with Reinforcement Learning**

A four-student project combining a compact, testable satellite environment with planned tabular RL agents and an immersive mission-control experience.

**Current status:** Person 1's Environment Engineering is complete and tested. The learning algorithms, training/evaluation pipelines, ensemble and GUI are planned work.

> Simple and understandable RL code, a correct simulation environment, and an exceptional visual experience.

## Contents

1. [Project Overview](#1-project-overview)
2. [How the Simulation Works](#2-how-the-simulation-works)
3. [Reinforcement Learning Formulation](#3-reinforcement-learning-formulation)
4. [Completed Work: Person 1](#4-completed-work-person-1)
5. [Project Structure](#5-project-structure)
6. [Getting Started](#6-getting-started)
7. [Team Integration Guide](#7-team-integration-guide)
8. [Team Responsibilities and Roadmap](#8-team-responsibilities-and-roadmap)
9. [Future Product Vision](#9-future-product-vision)
10. [Current Project Status and Limitations](#10-current-project-status-and-limitations)

## 1. Project Overview

OrbitMind AI simulates an autonomous Earth-observation satellite deciding when to capture observations, transmit data, recharge or wait. Flood monitoring, wildfire observation and agriculture motivate the civilian missions; the project does not analyze real imagery or detect disasters.

The challenge is timely delivery despite limited battery/storage, short operational windows, clouds and communication failures. Capturing an image consumes resources; completing its mission requires delivery to Earth by the deadline.

RL is suitable because decisions have delayed consequences: a routine capture can prevent a later emergency observation, while charging can sacrifice a current opportunity to protect future operations. The team will compare Q-Learning, SARSA, Expected SARSA and their ensemble against a rule-based baseline, without assuming which will perform best.

Our academic goal is the complete RL workflow, fair comparisons and required interface/metrics. Our portfolio goal is a reproducible, clearly explained system with compelling visuals driven by real agent decisions and simulation outcomes.

```text
Planned agent selects a valid action
                |
                v
Implemented environment updates missions, resources and conditions
                |
                +--> Next state, reward and terminal flags --> Agent
                |
                +--> Telemetry and events --> Planned animated visualization
                |
                +--> Outcome metrics --> Planned evaluation pipeline
```

## 2. How the Simulation Works

One satellite advances automatically through a fixed **six-sector orbit**, starting at sector 0. Each operation takes one logical tick; the default episode lasts **24 ticks**, or four orbits. The controller manages operations, not the trajectory.

The battery starts at its capacity of **6 normalized units**. There are two active mission slots, routine and emergency, but only **one stored image** can be carried. Storage is released after delivery or when its mission expires or is aborted.

| Mission type | Priority | Default lifetime | Automatic arrivals |
|---|---:|---:|---|
| Routine | 1 | 6 ticks | Every orbit boundary: ticks 0, 6, 12 and 18 |
| Emergency | 3 | 4 ticks | Probability 0.35 at each orbit boundary, including reset |

Each mission has an ID, arrival time, deadline and status. Its lifecycle is `pending -> stored -> delivered`. Undelivered missions can become `expired`; early battery failure marks remaining unresolved missions `aborted`. Resolved missions remain in the telemetry archive.

| Operational window | Default sectors |
|---|---|
| Sunlight | 0, 1, 4, 5 |
| Ground-station contact | 2, 5 |
| Routine target visible | 2, 3 |
| Emergency target visible | 0, 1 |

Windows are independent and can overlap. Cloud cover is independently sampled each decision tick, including reset, with probability **0.20**; it blocks capture only. When no outage is active, a station failure starts with probability **0.10** and lasts **two decision ticks**. At least one operational tick separates automatic outages. Station failure blocks transmission only.

The operations are **IDLE**, **CAPTURE**, **TRANSMIT** and **RECHARGE**, defined below. Energy, image sizes and timing are normalized educational abstractions.

## 3. Reinforcement Learning Formulation

### State space

`State` is an immutable, hashable named tuple suitable for a sparse Q-table key. Preserve this exact field order:

| Index | Field | Default values |
|---:|---|---|
| 0 | `ticks_left` | 0..24 |
| 1 | `battery` | 0..6 |
| 2 | `cloudy` | 0 clear, 1 blocked |
| 3 | `outage_left` | 0..2 |
| 4 | `routine_status` | 0 absent, 1 pending, 2 stored |
| 5 | `routine_ttl` | 0 absent; otherwise 1..6 |
| 6 | `emergency_status` | 0 absent, 1 pending, 2 stored |
| 7 | `emergency_ttl` | 0 absent; otherwise 1..4 |

Time is `config.horizon - state.ticks_left`; sector is time modulo 6. Storage occupancy follows from the mission status codes, priority from mission type, and windows from the configuration. These derived values need not be added to the Q-table key.

With a fixed configuration and no external interventions, the state preserves the information needed for Markov transition/reward dynamics. Historical counts, mission IDs, cumulative reward and outage `source` are reporting metadata; they do not affect future dynamics or trigger termination.

The default conservative state bound is:

```text
Mission combinations = (1 + 2*6) * (1 + 2*4) - 6*4 = 93
States <= 25 * 7 * 2 * 3 * 93 = 97,650
State-action pairs <= 390,600
```

This excludes storing both missions simultaneously; many remaining combinations are unreachable. The bound does not establish training coverage.

### Action space and constraints

| ID | Action | Requirements | Default effect |
|---:|---|---|---|
| 0 | `IDLE` | Any active episode | Battery -1 |
| 1 | `CAPTURE` | Visible pending mission, clear sky, free storage, battery >=2 | Battery -2; store one image |
| 2 | `TRANSMIT` | Stored image, contact window, available station, battery >=2 | Battery -2; deliver image and release storage |
| 3 | `RECHARGE` | Sunlight and battery below capacity | Battery +3, capped at capacity |

Costs include housekeeping. Recharge consumes one housekeeping unit and accepts up to four solar units, giving net +3 with excess discarded. It can rescue battery level 1 in sunlight. There is no passive charging during other actions. CAPTURE selects the emergency if both pending targets are visible; one-image storage needs no transmission-order rule.

Feasible actions can consume the last battery unit and cause failure. IDLE is always available while active. Terminal valid-action tuples are empty and masks are all false.

An unavailable action performs no requested operation but consumes one tick and one housekeeping unit, incurs a penalty, and retains its attempted ID. Wrong types, booleans or IDs outside 0..3 raise `ValueError` without mutation. Pass a Python `int` or `Action`; convert library-specific numeric scalars if necessary.

### Reward function

All components are additive and exposed in `info["reward_terms"]`:

| Component | Default reward |
|---|---:|
| Every attempted step | -0.1 |
| Invalid action | Additional -2 |
| On-time delivery | +10 * priority: +10 routine, +30 emergency |
| Expired or aborted mission | -2 * priority, once per mission |
| Battery failure | -203.4 for the default 24-tick horizon, once |

Capture, recharge and episode success have no separate positive bonuses. Battery-failure magnitude is computed as:

```python
missed_penalty * 4 * (horizon + 1) + step_penalty * horizon + 1
```

The failure penalty exceeds a loose bound on remaining miss/time costs for valid-action play, discouraging deliberate early failure. That bound excludes invalid-attempt penalties. Reward weights still need experimental validation.

### Transition order and deadlines

Each action uses the conditions visible at time t:

1. Check feasibility and apply the operation, resource effects and storage occupancy for that tick.
2. Advance to t+1 and the next sector; capture completes at t+1.
3. Credit transmission. **Finishing exactly at the deadline is on time.**
4. Expire other missions whose deadlines have been reached and discard expired stored data.
5. Check battery depletion first, then horizon completion. Early failure aborts other unresolved missions; missed penalties are applied once per mission.
6. If still active, update clouds/outages and release boundary missions for the next decision. Return the transition and telemetry.

A last-tick capture can expire immediately without delivery or deadline extension. Resolving current missions does not end an episode early; no missions arrive after termination.

### Termination and success

Battery zero or horizon completion returns **`terminated=True, truncated=False`**. Both are true task terminal conditions; remaining horizon is in the state. A delivery can earn credit while exhausting the battery, but the episode fails. No external training cutoff is imposed.

Success requires surviving the full horizon and delivering at least **60% of released priority weight**, including blocked/inaccessible requests. Intermediate success/survival flags are false. Zero offered missions gives fraction 0 and success false; standard scenarios always offer routine missions.

Metrics include mission counts, completion/weighted-delivery fractions, emergencies missed, energy consumed/charged, storage utilization and invalid attempts. Early-failure fractions include only requests released so far; also report survival. Storage utilization is occupied tick intervals / elapsed ticks: capture reserves storage during its tick; transmission frees it at tick end. The evaluator must aggregate episode success into Success Rate.

## 4. Completed Work: Person 1

The implemented Environment Engineering scope includes:

- A shared, dependency-free simulator with the state/action contract above.
- Orbital progression, observation/contact windows and bounded battery/storage management.
- Mission identity, priority, deadlines, capture, delivery, expiration and failure cleanup.
- Dynamic cloud coverage, emergency arrivals and temporary station outages.
- Action feasibility checks, transparent reward components and terminal/success rules.
- Detached telemetry, timestamped events and mission-linked action events for later visualization.
- Recorded emergency/outage interventions, seven scenario presets and deterministic command replay.
- Automated tests for contracts, resources, lifecycle boundaries, reward accounting, events and reproducibility.

**Verification on December 8, 2026, using Python 3.12.16:** all **38 tests passed** from the project folder. The suite includes **140 seeded randomized episodes** across seven presets. The scripted walkthrough delivered both missions in six ticks, ended with battery **3** and total reward **39.4**, and reproduced its final telemetry through replay.

These verify environment behavior, not trained-agent performance or ensemble superiority.

## 5. Project Structure

```text
OrbitMind-AI/
|-- orbitmind.py
|-- demo.py
|-- test_environment.py
|-- README.md
`-- .gitignore
```

| File | Purpose |
|---|---|
| `orbitmind.py` | Environment, `Config`, `State`, `Action`, scenario presets and replay |
| `demo.py` | Scripted walkthrough, random-action demonstration and replay CLI |
| `test_environment.py` | Complete automated environment test suite |
| `README.md` | Project overview, technical contract and shared team reference |
| `.gitignore` | Excludes Python caches, local environments and generated replay files |

Configuration lives in the `Config` dataclass; no separate configuration file is needed. Generated caches and replays are not project deliverables.

## 6. Getting Started

Requires **Python 3.10+**, with no third-party packages, datasets, APIs, notebooks or GPU. Open a terminal in the project folder; on this computer:

```powershell
cd E:\Downloads\OrbitMind-AI
python -B demo.py --scripted
python -B -m unittest discover -s . -p "test_*.py" -v
```

On Windows, `py` can replace `python`. The `-B` option prevents bytecode caches. To run random valid actions and save/reconstruct the command sequence:

```powershell
python -B demo.py --scenario normal --seed 7 --save replays/normal.json
python -B demo.py --replay replays/normal.json
```

Random actions may deplete the battery. `--scripted` is an integration fixture, not a baseline or trained policy; it uses a clear six-tick configuration and ignores `--scenario`. `--replay` reconstructs the supplied run.

Minimal environment use:

```python
from orbitmind import Action, SatelliteEnv, scenario

env = SatelliteEnv(scenario("normal"))
state, info = env.reset(seed=42)
valid_actions = env.valid_actions()
next_state, reward, terminated, truncated, info = env.step(Action.IDLE)
```

This demonstrates the interface, not an RL policy. Keep `orbitmind.py` importable from the team project and use the same implementation for all agents.

## 7. Team Integration Guide

### API contract

| API | Returns or behavior |
|---|---|
| `SatelliteEnv(config=None)` | Constructs an environment; default is `Config()` |
| `reset(seed=0)` | `(State, info)`; resets resources, missions, metrics and command history |
| `step(action)` | `(next_state, reward, terminated, truncated, info)` |
| `state()` | Current immutable eight-integer Q-table key |
| `valid_actions()` | Ordered tuple of feasible `Action` values |
| `action_mask()` | Four booleans in action-ID order |
| `action_constraints()` | Action names mapped to rejection reasons; an empty list means valid |
| `snapshot()` | Detached, JSON-compatible telemetry |
| `inject_emergency()` | `(State, info)` after an immediate manual request |
| `force_outage(duration=None)` | `(State, info)` after setting a bounded manual outage |
| `export_replay()` | Configuration, seed, environment version/signature and commands |
| `replay(record)` | Reconstructed `SatelliteEnv`, including RNG continuation |

Call reset before querying or stepping. Stepping/intervening after termination raises `RuntimeError`; reset to begin another episode. This is a standalone Python environment using a familiar five-value convention, not a Gymnasium subclass.

### Rules for all three algorithms

- Preserve the state field order and action IDs in Section 3. Do not use the entire telemetry dictionary as a Q-table key.
- Apply the same valid-action set during exploration, greedy selection and applicable next-state calculations.
- On termination, use **zero future-value bootstrap**. Q-Learning must not maximize an empty terminal action set; SARSA must not choose a terminal next action; Expected SARSA must normalize its policy over valid actions in nonterminal states.
- If a future wrapper stops an episode early, define its truncation/bootstrap behavior separately from the environment's true horizon termination.
- Use a separate RNG for exploration. Reset accepts a nonnegative integer seed; the default restarts seed 0 every time. Vary training seeds explicitly and reserve held-out evaluation seeds.
- Save the environment version, full configuration, `config.signature`, seeds and Python version with learned policies. Agree on the saved-policy format together.

The private environment RNG takes three draws per active decision boundary, independently of actions. Equal config/seed gives equal external conditions at equal ticks unless interventions alter them. Changed presets are explicit distribution/task changes, even when tuple fields align.

### Configuration and scenarios

`Config` is frozen. Use `dataclasses.replace(config, ...)` and a new environment for alternatives. It covers horizon, battery/costs, charging, mission lifetimes, probabilities, outage duration, windows, rewards and success threshold. Never change a running environment's config.

Validation requires a positive horizon divisible by six, lifetimes 1..6, positive integer resource/count fields, and initial battery/action costs within capacity. Probabilities/threshold are finite in [0,1]; reward magnitudes are finite and nonnegative. Windows contain unique sectors 0..5. Empty windows are allowed but may make a task unsolvable.

| `scenario(name)` | Changes from the default `normal` configuration |
|---|---|
| `normal` | Defaults documented in Sections 2 and 3 |
| `clear` | No clouds, automatic emergencies or outages |
| `low_battery` | Initial battery 2 |
| `emergency` | Emergency probability 1.0 |
| `cloudy` | Cloud probability 0.65 |
| `outage` | Outage-start probability 0.50 |
| `stress` | Battery 2; clouds 0.50; outages 0.35; emergencies 0.80 |

### Telemetry, events and interventions

`info`/`snapshot()` exposes logical time, sector/angle, geometry/configuration, resources, conditions, mission records, masks/constraints, reward terms, cumulative reward and outcome metrics. Mission records contain `id`, `kind`, `priority`, `created_at`, `deadline`, `status`, `captured_at` and `resolved_at`.

| Event | Integration details |
|---|---|
| `action` | `action`, `valid`, `mission_id`, battery before/after and `completes_at`; `mission_id` is an integer for valid CAPTURE/TRANSMIT, otherwise `None`/JSON `null` |
| `capture` | Mission ID and completion tick; capture is not delivery |
| `mission_arrived` / `mission_delivered` / `mission_expired` / `mission_aborted` | Identify the actual mission and lifecycle change |
| `orbit_advanced` | Previous/current sectors and previous tick |
| `cloud_changed` | New imaging-blockage condition |
| `ground_station_failed` | Duration and `source="automatic"` or `"manual"` |
| `ground_station_restored` | Source of the outage being resolved |
| `invalid_action` / `intervention` / `episode_ended` | Rejected operation, explicit external command or terminal outcome |

All events carry `tick` and describe the **latest command**. Consume each list once per `command_index`; polling repeats it. Reset restarts indices and mission IDs. `last_action`/`reward_terms` retain the latest step across non-stepping interventions. `capture_target_id` identifies a geometrically eligible candidate; the mask determines feasibility.

`inject_emergency()` does not advance time or award reward. It rejects an occupied emergency slot and caps the injected deadline at the horizon. If that mission spans an automatic arrival boundary, the automatic request is suppressed and `emergency_arrival_suppressed` is logged. `force_outage()` sets 1..configured-duration ticks, defaulting to the configured maximum. It emits both an intervention record and the same failure event as an automatic outage; these describe one command and its effect, not two failures. Replacing an active outage makes its source `manual`, including its eventual recovery event.

Refresh state/masks after interventions. Presenter interactions should be kept out of ordinary comparisons unless their schedule and acceptance behavior are explicitly controlled.

JSON-compatible replay records contain actions/interventions, not policies or Q-values. `replay()` validates version/signature/commands and reconstructs from reset, returning the final environment. Animated playback must collect intermediate command results; arbitrary checkpoint loading is not provided. Preserve code/Python compatibility for archival replay.

## 8. Team Responsibilities and Roadmap

| Owner | Responsibility | Current status and dependencies |
|---|---|---|
| Person 1 | Environment Engineering | **Completed**; maintains the shared contract, tests and ongoing integration support |
| Person 2 | Q-Learning, training pipeline and rule-based baseline | Planned; uses the shared environment and provides a common training/policy-saving workflow |
| Person 3 | SARSA, evaluation and performance analysis | Planned; uses common configs/seeds and training logs/policies to build fair comparisons and learning curves |
| Person 4 | Expected SARSA, ensemble and agent integration | Planned; defines shared policy loading/decision integration and combines the three trained agents |
| All four | Final integration, interactive GUI, documentation and presentation | Planned shared work; agrees on formulation, experiment settings and the later interface approach |

Development order:

1. **Handover:** review Person 1's simulator/contract, run tests and agree on the training config.
2. **Parallel agents:** Persons 2-4 implement their algorithms with common action-selection and saved-policy interfaces so Person 2's runner can serve all three.
3. **Training and experiments:** retain policies/logs and use common held-out conditions. Person 3 needs histories and runs; Person 4 needs all three compatible policies before ensemble comparison against individuals and the baseline.
4. **Shared product integration:** combine actual agent decisions, environment transitions and metrics in the animated experience, then complete the report and presentation.

Final comparisons should report Average Reward, Success Rate, Learning Curves, Learning Speed and evidence about stabilization/convergence. The ensemble is not guaranteed to outperform its members. These analyses remain pending.

## 9. Future Product Vision

The planned product is an immersive, cinematic satellite simulation featuring smooth orbital movement, camera scanning, image capture, data transmission, solar charging, emergencies, replay and animated policy comparisons. Movement and interaction communicate the mission; compact metrics complement the experience instead of dominating a text-heavy dashboard.

Existing events, mission IDs, timestamps and telemetry support these visual representations. Retain each starting snapshot, call `step()` once, then animate its events before settling on the returned state. A successful transmission may finish outside contact; a capture may immediately expire.

Interpolation, cinematic cameras, illustrative terrain/images, panel articulation and effects belong to visualization. Camera motion is not spacecraft descent; previews are not real sensor imagery. Use actual policy decisions and keep rendering speed separate from logical time. The four members will choose the frontend and UI design together later.

## 10. Current Project Status and Limitations

**Implemented:** the environment, scenario presets, interventions, telemetry/events, replay, demonstrations and automated tests described above. Person 1's implementation is ready for team integration, with ongoing support.

**Pending:** Q-Learning, SARSA, Expected SARSA, training and model persistence, the baseline, ensemble, evaluation/plots, GUI and final academic deliverables. Neither demo is a trained agent or completed baseline.

**Simulation assumptions:** one fixed orbit and ground station, two fixed target classes, one stored image, six sectors, normalized energy, binary clouds and bounded outages. Automatic emergencies occur at orbit boundaries; manual requests may be injected between steps. There are no geographic coordinates, attitude dynamics, generated image pixels, partial transfers, orbital maneuvers, explicit lower-priority target selection, cancellation or manual data discard. Contact/sunlight windows are configured, not calculated from physical geometry.

**Open team decisions:** reward scaling, probabilities, resources, horizon, success threshold, training coverage/budgets, seeds, policy formats, ensemble ties, robustness scenarios and frontend choice. Review model changes for state-space growth and policy compatibility.

The original formulation used `RL PROJECT.pdf` and the attached `RL_Team Reference.docx`; the separately named Markdown team reference was unavailable. Reconcile newer team requirements before freezing the formulation. This is an educational, research-inspired simulator, not flight-control software or a claim of real spacecraft deployment.
