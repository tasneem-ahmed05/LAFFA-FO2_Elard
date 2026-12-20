# LAFFA

**A little trip. A smarter orbit.**

Autonomous satellite mission management with Reinforcement Learning. Formerly OrbitMind AI; the existing folder, Python modules and model filenames are preserved for team compatibility.

A four-student project combining a compact, testable satellite environment, trained tabular RL agents and an immersive mission-control experience.

**Current status:** The complete team project includes the environment, Q-Learning, SARSA, Expected SARSA, ensemble, baseline, training/evaluation scripts and saved models/results. The FastAPI/Three.js application now includes the complete Live Mission flow: preparation, cinematic launch, real agent operations, environmental challenges, an optional Decision Trail, cinematic endings and actual mission results. AI Lab, AI Insights, replay and comparisons remain outside this release. See [Running the cinematic application](#12-running-the-cinematic-application).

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
11. [Expected SARSA and Ensemble](#11-person-4--expected-sarsa-and-ensemble-implemented)
12. [Cinematic application: run, controls and tests](#12-running-the-cinematic-application)

## 1. Project Overview

OrbitMind AI simulates an autonomous Earth-observation satellite deciding when to capture observations, transmit data, recharge or wait. Flood monitoring, wildfire observation and agriculture motivate the civilian missions; the project does not analyze real imagery or detect disasters.

The challenge is timely delivery despite limited battery/storage, short operational windows, clouds and communication failures. Capturing an image consumes resources; completing its mission requires delivery to Earth by the deadline.

RL is suitable because decisions have delayed consequences: a routine capture can prevent a later emergency observation, while charging can sacrifice a current opportunity to protect future operations. The team will compare Q-Learning, SARSA, Expected SARSA and their ensemble against a rule-based baseline, without assuming which will perform best.

Our academic goal is the complete RL workflow, fair comparisons and required interface/metrics. Our portfolio goal is a reproducible, clearly explained system with compelling visuals driven by real agent decisions and simulation outcomes.

```text
Trained agent selects a valid action
                |
                v
Implemented environment updates missions, resources and conditions
                |
                +--> Next state, reward and terminal flags --> Agent
                |
                +--> Telemetry and events --> Live Three.js visualization
                |
                +--> Outcome metrics --> Saved evaluation results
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
| Person 2 | Q-Learning, training pipeline and rule-based baseline | Implemented in the team delivery; maintains the common training/policy-saving workflow |
| Person 3 | SARSA, evaluation and performance analysis | SARSA and evaluation artifacts implemented; continues performance analysis with common configs/seeds |
| Person 4 | Expected SARSA, ensemble and agent integration | Implemented, including shared policy loading, ensemble and FastAPI integration |
| All four | Final integration, interactive GUI, documentation and presentation | Core integration and Live Mission implemented; future product sections and the final academic presentation remain shared work |

Development order:

1. **Handover:** review Person 1's simulator/contract, run tests and agree on the training config.
2. **Parallel agents:** Persons 2-4 implement their algorithms with common action-selection and saved-policy interfaces so Person 2's runner can serve all three.
3. **Training and experiments:** retain policies/logs and use common held-out conditions. Person 3 needs histories and runs; Person 4 needs all three compatible policies before ensemble comparison against individuals and the baseline.
4. **Shared product integration:** combine actual agent decisions, environment transitions and metrics in the animated experience, then complete the report and presentation.

Final comparisons should report Average Reward, Success Rate, Learning Curves, Learning Speed and evidence about stabilization/convergence. The ensemble is not guaranteed to outperform its members. Saved evaluation results and learning-curve data are included; final interpretation and academic reporting remain team work.

## 9. Future Product Vision

The planned product is an immersive, cinematic satellite simulation featuring smooth orbital movement, camera scanning, image capture, data transmission, solar charging, emergencies, replay and animated policy comparisons. Movement and interaction communicate the mission; compact metrics complement the experience instead of dominating a text-heavy dashboard.

Existing events, mission IDs, timestamps and telemetry support these visual representations. Retain each starting snapshot, call `step()` once, then animate its events before settling on the returned state. A successful transmission may finish outside contact; a capture may immediately expire.

Interpolation, cinematic cameras, illustrative terrain/images, panel articulation and effects belong to visualization. Camera motion is not spacecraft descent; previews are not real sensor imagery. Use actual policy decisions and keep rendering speed separate from logical time. The application now uses the team’s Three.js frontend and FastAPI backend. The team will agree on the later cinematic action sequences and interactive experiences together.

## 10. Current Project Status and Limitations

**Implemented:** the environment and its contract below, the team’s three tabular agents, baseline, ensemble, training/evaluation scripts, saved artifacts, backend, and the complete cinematic Live Mission. Environment replay records/API exist; a replay viewing experience is not yet implemented.

**Pending:** AI Lab, AI Insights, side-by-side animated comparisons, replay viewing, optional interactive interventions and final academic deliverables. The environment demonstration remains separate from the trained policies used by the GUI.

**Simulation assumptions:** one fixed orbit and ground station, two fixed target classes, one stored image, six sectors, normalized energy, binary clouds and bounded outages. Automatic emergencies occur at orbit boundaries; manual requests may be injected between steps. There are no geographic coordinates, attitude dynamics, generated image pixels, partial transfers, orbital maneuvers, explicit lower-priority target selection, cancellation or manual data discard. Contact/sunlight windows are configured, not calculated from physical geometry.

**Open team decisions:** later visual experiences, experiment coverage, final reporting and any future changes to the simulation formulation. The existing policy format, ensemble ties and Three.js/FastAPI stack are already implemented. This GUI update preserves the current rewards, states, actions, resources and model compatibility.

The original formulation used `RL PROJECT.pdf` and the attached `RL_Team Reference.docx`; the separately named Markdown team reference was unavailable. Reconcile newer team requirements before freezing the formulation. This is an educational, research-inspired simulator, not flight-control software or a claim of real spacecraft deployment.

## 11. Person 4 — Expected SARSA and Ensemble (implemented)

Run from the project directory using Python 3.10+ (standard library only):

```bash
python train_person4.py
python train_person4.py --evaluate-only
python -m unittest test_person4 test_environment
```

- `expected_sarsa_person4.py`: reuses Q-Learning's shared agent methods and replaces only the TD update with the epsilon-greedy expected value over feasible actions (zero bootstrap at terminal states).
- `ensemble_person4.py`: loads the three trained models and checks the training environment version and signature. Majority voting uses greedy feasible actions; a three-way tie is resolved by the sum of Q-values for the tied actions, then the lowest action ID. No fourth model is trained.
- `train_person4.py`: trains Expected SARSA with the same 10,000 episodes, hyperparameters and training seeds as the original 10k Q-Learning and SARSA models. Evaluates all three, the ensemble and the rule-based baseline without changing saved Q-tables. It intentionally uses the original 10k Q-Learning model, not the 100k tuned model, for matched training budgets.
- `test_person4.py`: tests expected value, terminal updates, valid-action voting, tie-breaking and the shared runner.
- Person 4 integration changes in `q_learning.py` and `train.py` are marked in comments. The latter preserves the original SARSA next-action behavior while allowing agents without `next_action` to train.

Outputs: `models/expected_sarsa_person4_model.json` and `results/person4/` (training history, per-scenario evaluations, comparison, and learning curves in 1,000-episode blocks). All existing team models and results are retained. Normal evaluation uses 1,000 episodes; each robustness scenario (`low_battery`, `cloudy`, `outage`, `stress`) uses 200 episodes, all with matched seeds starting at 20000 and no further learning. The robustness cases are distribution shifts from the training environment. Greedy tie-breaking RNG is reset to 12345 for each learned policy and scenario.

The ensemble is not guaranteed to outperform its individual members. The learning-curve CSV supports analysis of speed and stabilization, not a proof of convergence. Normal test seeds are held out from the three selected 10k models' training, but were previously used by SARSA evaluation; they are not a newly untouched test set for the entire team's development process.


## 12. Running the cinematic application

Run from the **complete project folder**, not from an environment-only copy. Python 3.12 and a modern WebGL2 browser are recommended. All Earth textures, fonts and Three.js modules are local; no frontend build, API keys, external datasets or runtime npm packages are required.

```powershell
cd E:\Downloads\OrbitMind-AI
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r gui/requirements.txt
.\.venv\Scripts\python.exe -B run_gui.py
```

Open **http://127.0.0.1:8765**. Opening the HTML directly does not run the API or trained agents. If Python is registered as `py` on Windows, use `py -3.12 -m venv .venv` for the first command. Stop the server with Ctrl+C.

### Experience and controls

- **Main menu:** LAFFA’s real-time Earth/satellite composition with exactly three destinations. Launch Mission opens preparation; AI Lab and AI Insights are marked Coming Soon. Asset credits and the existing orbit preview are accessible through Technical View.
- **Preparation:** select an existing controller, scenario and cinematic/follow/close-up/manual camera. Advanced settings retain environment and policy seeds, battery and event probabilities. Changes create a fresh run; model weights are never trained or overwritten.
- **Approach:** a skippable camera move from space to the spacecraft. The environment stays at tick 0 throughout. Finishing or skipping starts actual AI playback once; reduced-motion preferences bypass the approach. Hidden tabs never automatically resume a mission.
- **Live mission:** one full-viewport 3D scene, continuous interpolation between confirmed orbital sectors, automatic cameras and compact battery, onboard-image and delivery indicators. Manual camera control changes only the view. Play/Pause, Next step, 0.5×/1×/2×/5×, Restart and Main menu remain available. Pause allows an already accepted atomic step to finish but never submits the next one. Restart preserves seeds/settings.
- **Technical View:** Technical View pauses playback and exposes confirmed telemetry, mission history, Q-values/action feasibility, reward terms, episode metrics and paginated read-only saved academic results. This is not a new evaluation pipeline or the future Performance screen.
- **Sound:** original procedural ambient synthesis and layered event cues, unlocked by the first interaction. Mute and volume work independently of mission timing; background tabs are silent. Capture/transmit/charge cues require confirmed events, and rendering a frame twice cannot duplicate its cue. No licensed recordings or network audio are used.
- **Viewing:** fullscreen, graphics quality (inside Technical View), and hide/restore overlays. `H` toggles overlays; a small restore control remains reachable. `Space` plays/pauses when not operating a form/button, `N` steps, `Home` recenters, and `Escape` closes a dialog or returns to the menu. Use Play to resume after opening Technical View or switching tabs.

Camera, Earth rotation, ambient audio and menu motion are **presentation time**. Only the existing serialized backend step changes simulation time, battery, storage, missions or rewards. Earth/spacecraft scale, clouds and ground-station placement are illustrative; environmental sunlight/contact windows still come from the simulator. Moving the camera closer does not lower satellite altitude. The floating preview uses clearly labelled NASA historical reference imagery, not satellite-generated imagery.

### Code and validation

| File | Responsibility |
|---|---|
| `run_gui.py`, `gui/app.py`, `gui/session.py`, `gui/artifacts.py` | Existing launcher, API, isolated simulation sessions and read-only trained models/results; unchanged by this GUI update |
| `gui/static/index.html`, `styles/mission.css` | Full-screen menu, mission setup, floating controls and on-demand details |
| `gui/static/app.js` | Launch/cancel/restart flow, DOM telemetry, settings and navigation |
| `gui/static/playback.js` | Existing serialized playback and stale-response protection; unchanged |
| `gui/static/scene/scene.js` | One render loop, camera modes, preview and skippable approach; no environment stepping |
| `gui/static/scene/satellite.js` | Original spacecraft geometry, with visual radiator, fastener and panel detail |
| `gui/static/scene/earth.js`, `space.js` | Real-time Earth/cloud/atmosphere shaders, a procedural galactic sky and prefiltered reflection lighting |
| `gui/static/scene/effects.js`, `ground.js`, `transition.js` | Confirmed solar charging, transmission, illustrative receiving site and action validation |
| `gui/static/mission.js`, `scene/missions.js`, `ui/mission.js` | Capture/mission contracts, real-time optical presentation and mission storytelling |
| `gui/static/ui/story.js` | Pure event-to-caption mapping and snapshot-derived resource icons |
| `gui/static/audio.js` | Lazy Web Audio soundscape, prioritized condition cues and terminal music |
| `gui/static/live.js`, `ui/live.js`, `scene/challenges.js` | Condition/event rules, executed Decision Trail, environmental lighting and final results |
| `gui/static/operations.js`, `ui/operations.js` | Confirmed charging/transmission contracts and synchronized resource/preview presentation |
| `tests_gui/test_cinematic.mjs` | Browser checks for launch/playback, cancellation, controls, telemetry, responsive layout and recovery |
| `tests_gui/test_playback.mjs` | Scheduling/effect regressions plus procedural-audio event tests |
| `tests_gui/test_capture.mjs`, `test_capture_browser.mjs` | Capture identity, deadlines, storage, event audio and real-agent browser verification |
| `tests_gui/test_operations.mjs`, `test_live.mjs` | Operational gates, condition priority, trail history, endings and audio contracts |
| `tests_gui/test_live_browser.mjs` | All four trained controllers across all seven scenarios; actual decisions and final metrics |
| `tests_gui/test_feedback_browser.mjs` | Actual seeded challenge reproduction, startup pause, concise Technical View and compact feedback |
| `tests_gui/test_events_browser.mjs`, `live_fixtures.py` | Cinematic operation, event, ending and compact-screen checks; isolated real-environment rare-event fixtures |

Core/backend tests (the test requirements also include runtime dependencies):

```powershell
.\.venv\Scripts\python.exe -m pip install -r gui/requirements-test.txt
.\.venv\Scripts\python.exe -B -m unittest test_environment test_person4 tests_gui.test_backend
node tests_gui/test_playback.mjs tests_gui/fixtures/phase5_transitions.json
node tests_gui/test_capture.mjs
node tests_gui/test_operations.mjs
node tests_gui/test_live.mjs
```

Optional browser regression checks require Node.js and Playwright **for development only**. Keep the server running in another terminal:

```powershell
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests_gui/test_cinematic.mjs
node tests_gui/test_capture_browser.mjs
node tests_gui/test_live_browser.mjs
node tests_gui/test_events_browser.mjs
node tests_gui/test_feedback_browser.mjs
```

The browser tests include compact portrait (390×844) and landscape (844×390) layouts, preview dismissal, unobstructed playback controls, and access to credits/orbit preview.

The browser test defaults to localhost port 8765. `ORBITMIND_URL` can override it, `BROWSER_CHANNEL=chrome` selects an installed Chrome, and `PLAYWRIGHT_MODULE` can point to an existing Playwright `index.mjs`. Screenshots are off by default; set `SCREENSHOT_DIR` only when reviewing visuals. Test dependencies and review captures are not needed to run the app.

Verification results are summarized below after the current-build regression run. These are software checks, not trained-agent performance. Saved training/evaluation artifacts are unchanged. Documents in `docs/` describe the earlier Phase 5 delivery; this section supersedes their frontend layout and launch-flow descriptions.


### Completed Live Mission

The approved LAFFA home has exactly three destinations: **Launch Mission**, **AI Lab — Coming Soon**, and **AI Insights — Coming Soon**. The Earth, spacecraft, galaxy, Moon, launch, optical capture, reference-image preview, solar charging and receiving-site presentation are retained. No prerecorded scene or user reference screenshot is used as a background.

**Real decisions:** the GUI submits a serialized step without specifying an action. The backend executes the selected controller's cached decision, advances the environment once, and returns its reward, events and snapshots. Rendering illustrates this already-confirmed transition. It cannot choose an action, change mission success or advance the simulation by moving the camera. Individual controllers do not query the other policies; Ensemble uses its existing recorded votes.

**Seven existing scenarios:** Normal, Low Battery, Cloudy, Outage, Stress, Clear and Emergency use the original `scenario()` definitions. Scenario changes restore the corresponding parameter defaults; seeds and supported overrides are sent to the backend. Non-default conditions are robustness runs of the same saved models, without retraining. Visual effects depend on returned conditions/events, never the scenario name. Choosing Clear introduces no simulated cloud obstruction, outages or emergencies; the historical global Earth texture remains illustrative scenery.

**Capture and storage:** acquisition, curved scan, shutter and storage feedback require a matching confirmed capture. The preview remembers the actual mission ID and uses the same labelled historical NASA Amazon photograph. It is illustrative imagery, not generated sensor pixels or a geographical match. Immediate expiry/abort never produces a stored-success receipt. The preview retains actual delivered/expired/aborted status until dismissed or replaced.

**Energy and delivery:** successful charging focuses the cinematic camera on the arrays, adds sunlight shimmer, reflections and power flow, and interpolates the real battery endpoints. Transmission follows the same stored mission from spacecraft to an illustrative terrain/antenna facility. Layered signal pulses, reception rings and the receiving display accompany confirmed delivery. The satellite stays on its orbital radius; only the camera approaches Earth. Recovery from an outage does not imply delivery. Manual/follow cameras retain their selected view instead of taking the ground-site dive.

**Environmental challenges:** layered cloud patches cover the existing pending observation regions when the environment is cloudy; an observation-window caption distinguishes obstruction from a confirmed invalid capture. Broken communication rings and amber spacecraft lights accompany outages. Recovery restores the link status according to the actual contact window. The existing battery indicator and spacecraft lamps warn at the action-energy threshold, without a duplicate resource panel. Urgent missions emphasize the existing target rings and actual deadline. Expired observations update the preview and receive a missed-deadline cue. Significant rewards/penalties briefly reuse the existing reward readout; opening Technical View restores it there. Ordinary time costs do not create reward notifications.

**Event coordination:** completed action sequences take priority over new post-step conditions. Simultaneous condition feedback is ordered: missed deadline, emergency arrival, outage, recovery, low energy, obstruction, clearing. One main condition sound plays per returned frame. A short presentation hold makes important captions readable before the next decision; no extra environment step occurs. Every simultaneous event is included in the condition caption, and persistent low energy, cloud obstruction, outage and pending emergency conditions remain readable together in the existing warning area. One sound is prioritized to avoid overlapping alarms. Compact captions abbreviate secondary events; emergency warnings retain the actual priority and numerical deadline countdown. No environmental camera takes control from an ongoing operation.

**Mission brief and Technical View:** the existing left brief identifies the mission, routine/emergency priority, capture/delivery objective, actual status and numerical steps to its delivery deadline. Completing an operation exactly at that deadline is on time under the existing environment rules. Confirmed capture, storage and delivery captions name the affected mission even when another request has arrived. Technical View defaults to the selected controller/scenario, progress, last action/outcome/reward, next action, the actual selection mechanism, and relevant Q-values/availability or Ensemble votes. It does not invent agent reasoning. Raw snapshots, state vectors, configuration, seeds and decision/transition records are inside **Advanced Technical Details**. Saved academic results remain accessible in their own collapsed section; AI Insights is still unimplemented.

**Decision Trail:** toggle **Decision Trail** beside the viewing controls. It starts hidden and empty, then displays the selected controller, current confirmed step, the six latest executed actions and their step numbers. The latest action has a restrained gold accent. Ensemble additionally displays the recorded member votes for its latest executed decision. There are no predicted actions, Q-value duplicates or additional model queries. A new episode clears history. Compact layouts temporarily suppress the peripheral request brief while the trail is visible to preserve space; mission facts remain in Technical View.

**Ending and results:** a genuine terminal snapshot stops autonomous execution. A short closing view and distinct completion sound lead to the final results interface. It reports the actual controller, scenario, reward, steps, delivered/missed missions, weighted priority completion, battery and termination reason. Success uses `metrics.success`; raw mission count is not the threshold. Battery depletion fades warning lights/electronic ambience without inventing a crash. Failing the priority objective at the normal horizon leaves a functioning spacecraft illuminated. Exactly two final actions are provided: **Restart Mission** (same seeds/controller/scenario/settings, fresh episode) and **Return Home**. There is no replay interface.

**Timing and accessibility:** capture and recharge take 4.8 seconds at 1×; transmission takes 9.6 seconds. Playback speed changes presentation duration, not rewards or simulated time. Important condition holds last up to 2.6 seconds at 1×; the terminal closing lasts 5.6 seconds. Reduced-motion mode removes camera choreography and shortens these intervals. Pause immediately displays “Pausing — finishing current action” when an accepted action is still being presented, then “Paused.” It submits no next step. A pause request, opening Technical View, or hiding the tab during initial-condition presentation also cancels pending startup autoplay; only explicit Play resumes it. Restart/menu cancellation resolves pending presentations and stops transient sounds. Hidden tabs suspend visual progression and silence audio; playback requires explicit resume. Mute, volume, fullscreen, quality, camera modes, overlays and Technical View remain available.

**Audio and assets:** all event sounds are original layered Web Audio synthesis with filtered noise, short reverb and compression. Charging/transmission/capture sounds are retained; communication loss/recovery, low energy, urgent requests, missed deadlines, cloud-related capture failure and terminal outcomes have distinct cues. Sound requires a user gesture. Original procedural ground geometry, cloud-region shaders and warning lights reuse bundled materials/textures. All historical imagery, fonts and Three.js licenses remain in `gui/static/assets/ATTRIBUTION.html` and the asset manifest. No new runtime dependency or external service is required.

**Limits:** this is a discrete educational simulator, not orbital flight software. Cloud coverage is binary, communication windows are configured, and there are no attitude dynamics, partial transfers, physical radio propagation or live geographic targets. Ground terrain, signal arcs, illuminated panels and historical imagery explain confirmed operations; they are not new simulated hardware processes. Surface textures are 2048 pixels wide. Rendering performance depends on the laptop/browser; Low graphics mode reduces resolution/stars. Browser audio measurements verify finite, non-clipping output, not subjective sound quality. See Bonus Lab below for the current challenge comparisons.

To reproduce actual challenge states, select **Q-Learning**, environment seed **20000**, policy seed **12345**, and unchanged scenario defaults. Cloudy obstructs Mission 3 at step 14 and clears at 15; Low Battery starts at 2/6 energy and recharges to 5/6 on step 1; Outage starts offline and recovers at step 2; Emergency starts with Mission 2, priority 3, deadline 4; Stress combines an emergency and outage at step 6 and low energy with obstruction at step 9; Normal receives emergency Mission 5 at step 18 and cloud obstruction at 19. Use Pause and Next Step after the accepted presentation settles. These timings are confirmed states, not scripted GUI events. Invalid captures and rare battery-depletion endings are additionally checked through isolated real-environment test fixtures, never injected into production missions.

## Bonus Lab · discussion guide

From the project folder with the Python environment active, run
`python -m pip install -r gui/requirements.txt` and `python run_gui.py`.
Visit http://127.0.0.1:8765/ in Chrome or Edge.

### B1 · Voice in Launch Mission

Begin a mission and select Voice. Opening Voice during enrollment pauses playback.
Allow microphone access and record three examples each of Start, Stop and Reset.
Wait for Listening before each word and use a quiet room. Select Speak command
before each instruction. Start plays, Stop pauses and Reset restarts the same settings.
Try 0.5× playback to leave time for Stop. Spoken replies use browser speech synthesis.
Refresh or clear samples to enroll a different speaker.

The browser sends short 16 kHz clips to the local Python server. Samples stay
in tab memory between commands. No audio files are written by the app.
Each request extracts 13 MFCCs using 25 ms windows, 10 ms hops and 26 mel filters.
Uniform alignment initializes six ordered HMM states per word. EM fits two
diagonal Gaussians per state. Fixed transitions permit staying or advancing.
Viterbi scores are normalized by frame count. Silence and ambiguous scores
can be rejected. This small isolated-word model can confuse similar sounds.
It does not continuously listen or use browser speech recognition.

### B2–B5 · Bonus Lab on the main menu

Choose a comparison and seed, then press Run comparison. Expand Decision log for a
step-by-step example. The lab uses SatelliteEnv with fresh in-memory Q-tables,
leaving saved mission policies unchanged. Repeated identical requests may use
cached results. Each trained policy receives 200 missions, then 50 paired
missions on new seeds. The plotted values average 25 training missions each.
Compare raw mission reward and the simulator's success flag across several
seeds. Negative returns can reflect battery depletion. Results vary by seed.

* B2 uses two independent Q-learners sharing one satellite, battery, clock and
  mission queue. Payload requests capture, transmit or idle. Power requests
  charge or idle. Power wins simultaneous requests at battery ≤ 2, otherwise
  Payload wins. Both receive the environment reward minus 0.5 per conflict.
  Payload adds 1 for capture and Power adds 0.5 for recharging at battery ≤ 3.
  Compare with random legal actions and inspect both requests in the log.
* B3 compares identical pretrained lab policies under a change at test mission
  11. Both choose greedily. Only the online arm updates after each action.
  AI Challenge also offers interactive online updates on the existing agents.
* B4 uses the same frozen policy in both arms. Every ten missions average reward
  and success rate determine the next cloud and outage probabilities. The
  fixed arm stays at level 2. The objective is adjustable difficulty, so a
  higher adaptive score is not guaranteed.
* B5 uses semi-Markov Q-learning for a manager choosing Science or Energy.
  The manager learns from discounted reward over up to three steps and
  bootstraps with gamma raised to the option duration. Energy can end early at
  battery ≥ 5. A goal-conditioned worker receives mission reward plus battery
  change for Energy or a capture/transmit bonus for Science. Flat Q-learning
  uses the same state features and valid actions without goals.

### Live robot missions in AI Challenge

Select B2 or B5 under Experiment Mode, then Start Experiment. Next Step
advances one decision. Play introduces the robots in Arabic and waits for each
spoken explanation before advancing. With narration muted, steps are about
2.4 seconds apart. Test audio previews a sample. Arabic voice and Game sounds
can be switched independently. Volume defaults to 90%. The English interface
uses local MP3 files and Web Audio, with no microphone or speech service needed.
Pause interrupts commentary and Next Step replaces any unfinished line.
Restart replays the active mission. Start Experiment applies
new settings. The initial panel previews the next decision. Subsequent
panels report the executed step, battery change and immediate mission reward.

The two controllers train for 200 normal missions with policy seed 42 and
use frozen greedy policies during play. Mission seed 249 demonstrates both
conflicting requests and goal switches in Normal. Change the mission seed
or scenario to test other conditions. In B2, separate role scores include
incentives and should not be added to the satellite's reward. In B5 the
manager can renew the same goal. A goal guides the worker through training
incentives and does not force a particular action.

The end screen compares one mission against random valid actions (B2) or a
trained flat policy (B5) on the same configuration and seed. Manual outages
or emergency injections disable this comparison until reset. Bonus Lab runs
a separate 50-mission comparison on the standard configuration.
