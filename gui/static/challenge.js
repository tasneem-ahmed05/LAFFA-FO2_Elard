
import { unlockSound, stopSound, intro, narrate } from "./commentary.js";
import { isTeam, setupTeam, renderTeam, teamLog } from "./flight.js";
import { api, request } from "./api.js";

// LAFFA - AI Challenge

const $ = id => document.getElementById(id);

let selectedAgent = "ensemble";
let frame = null;
let running = false;
let playbackId = 0;
let speech = Promise.resolve();
let introduced = false;
let busy = false;
let timer = null;
let history = [];
let lastVisualEvent = null;
let lastResultsKey = null;
let activeExperimentMode = "standard";

const agentNames = {
    q_learning: "Q-Learning",
    sarsa: "SARSA",
    expected_sarsa: "Expected SARSA",
    crew: "Multi-Agent RL", hierarchy: "Hierarchical RL",
    ensemble: "Ensemble"
};

const positions = [
    [50, 19],
    [82.9, 35.5],
    [82.9, 68.5],
    [50, 85],
    [17.1, 68.5],
    [17.1, 35.5]
];

const adaptiveState = {
    lastOutage: -6,
    lastEmergency: -6,
    interventions: 0
};

// ======================================
// Controller Selection
// ======================================

document.querySelectorAll("[data-agent]").forEach(button => {
    button.addEventListener("click", () => {
        if (busy || running) return;

        selectedAgent = button.dataset.agent;

        document.querySelectorAll("[data-agent]").forEach(btn => {
            btn.classList.toggle("selected", btn === button);
        });

        robotSay(
            `${agentNames[selectedAgent]} selected.`,
            "Choose your scenario and start a new experiment."
        );
    });
});

// ======================================
// Robot Companion
// ======================================

function robotSay(title, message) {
    const container = $("robot-message");
    const robotImage = $("robot-image");

    container.querySelector("strong").textContent = title;
    container.querySelector("p").textContent = message;

    let expression = "neutral";

    switch (title) {
        case "Mission accomplished!":
        case "Observation captured!":
        case "Mission delivered!":
        case "Battery recharged!":
            expression = "happy";
            break;

        case "Mission unsuccessful.":
        case "Communication lost!":
        case "Energy is running low.":
        case "Mission missed.":
            expression = "concerned";
            break;

        case "Emergency mission received!":
            expression = "surprised";
            break;

        default:
            expression = "neutral";
    }

    const imagePath =
        `/static/assets/robot/${expression}.png`;

    if (
        robotImage &&
        robotImage.getAttribute("src") !== imagePath
    ) {
        robotImage.src = imagePath;
    }
}

function updateRobot(currentFrame) {
    const s = currentFrame.snapshot;
    const t = currentFrame.transition;

    if (s.terminated) {
        robotSay(
            s.metrics.success
                ? "Mission accomplished!"
                : "Mission unsuccessful.",
            "Review your results and try another challenge."
        );
        return;
    }

    if (t?.operation === "inject_emergency") {
        robotSay(
            "Emergency mission received!",
            "Watch how your agent responds to the new request."
        );
        return;
    }

    if (s.outage_left > 0) {
        robotSay(
            "Communication lost!",
            `Outage remaining: ${s.outage_left} steps.`
        );
        return;
    }

    if (s.battery <= 2) {
        robotSay(
            "Energy is running low.",
            "Watch your agent's next decision."
        );
        return;
    }

    if (!t) {
        robotSay(
            "Your agent is ready!",
            "Let's begin the experiment."
        );
        return;
    }

    if (t.pre_snapshot && t.executed_action) {
        const before = t.pre_snapshot;

        if (s.storage_used > before.storage_used) {
            robotSay(
                "Observation captured!",
                "The image is now stored onboard."
            );
        } else if (
            s.metrics.missions_delivered >
            before.metrics.missions_delivered
        ) {
            robotSay(
                "Mission delivered!",
                "The observation has reached Earth."
            );
        } else if (
            s.metrics.missions_missed >
            before.metrics.missions_missed
        ) {
            robotSay(
                "Mission missed.",
                "A mission expired or was aborted."
            );
        } else if (s.battery > before.battery) {
            robotSay(
                "Battery recharged!",
                "The spacecraft has gained energy."
            );
        } else {
            robotSay(
                "Agent decision executed.",
                `${t.executed_action.name} | Reward: ${t.reward}`
            );
        }
    }
}

// ======================================
// Render Actual Environment
// ======================================

function render() {
    if (!frame) return;

    const s = frame.snapshot;
    const t = frame.transition;
    const m = s.metrics;

    $("game-step").textContent =
        `${s.tick} / ${s.config.horizon}`;

    $("game-battery").textContent =
        `${s.battery} / ${s.battery_capacity}`;

    $("game-storage").textContent =
        `${s.storage_used} / ${s.storage_capacity}`;

    $("game-reward").textContent =
        Number(s.total_reward).toFixed(2);

    $("game-delivered").textContent =
        `${m.missions_delivered} / ${m.missions_offered}`;

    $("current-sector").textContent =
        `Sector ${s.sector + 1} / ${s.orbit_sectors}`;

    $("game-progress").max = s.config.horizon;
    $("game-progress").value = s.tick;

    const position = positions[s.sector];

    if (position) {
        $("satellite").hidden = false;
        $("satellite").style.left = `${position[0]}%`;
        $("satellite").style.top = `${position[1]}%`;
    }

    document.querySelectorAll(".sector").forEach((sector, i) => {
        sector.classList.toggle("active", i === s.sector);
    });

    const conditions = [
        s.sunlight ? "Sunlight" : "Earth shadow",
        s.cloudy ? "Cloud obstruction" : "Clear sky",
        s.outage_left > 0
            ? `Outage: ${s.outage_left} steps`
            : s.ground_available
                ? "Ground link available"
                : "Ground link unavailable"
    ];

    $("environment-status").textContent =
        conditions.join(" • ");

    const missions = frame.readable.active_missions;

    $("mission-status").textContent = missions.length
        ? missions.map(mission =>
            `Priority ${mission.priority} | ` +
            `${mission.ticks_remaining} steps remaining`
        ).join(" • ")
        : "No active mission";

    if (t?.executed_action) {
        $("agent-action").textContent =
            t.executed_action.name;

        $("immediate-reward").textContent =
            Number(t.reward).toFixed(2);

        $("action-outcome").textContent =
            Object.entries(t.reward_terms || {})
                .map(([name, value]) =>
                    `${name.replaceAll("_", " ")}: ${value}`
                ).join(" • ") || "Action executed";

    } else if (t?.operation) {
        $("agent-action").textContent =
            "Environment intervention";

        $("action-outcome").textContent =
            t.operation.replaceAll("_", " ");

        $("immediate-reward").textContent = "—";

    } else {
        $("agent-action").textContent = "Ready";

        $("action-outcome").textContent =
            "Waiting for the first decision.";

        $("immediate-reward").textContent = "—";
    }

    updateRobot(frame);
    updateVisualEffects(frame);
    renderDecisionHistory();
    renderLearning();
    renderTeam(frame);
    $("sound-deck").hidden = !isTeam(frame.settings.agent);

    if (s.terminated) {
        pause();
        showResults();
        showExperimentResults();
    } else {
        lastResultsKey = null;
    }

    updateControls();
}

// ======================================
// Playback Safety
// ======================================

function updateControls() {
    const active = Boolean(
        frame && !frame.snapshot.terminated
    );

    const online = Boolean(frame?.learning?.enabled);

    $("test-audio").disabled = busy || running;
    $("game-play").disabled =
        !active || busy || running;

    $("game-pause").disabled = !running;

    $("game-next").disabled =
        !active || busy || running;

    $("game-restart").disabled =
        !frame || busy || running;

    $("trigger-outage").disabled =
        !active ||
        busy ||
        online ||
        frame.snapshot.outage_left > 0;

    $("add-emergency").disabled =
        !active || busy || online;

    $("start-experiment").disabled =
        busy || running;

    $("challenge-scenario").disabled =
        busy || running;

    $("mission-seed").disabled = busy || running;
    $("experiment-mode").disabled =
        busy || running;

    document.querySelectorAll("[data-agent]").forEach(btn => {
        btn.disabled =
            busy ||
            running ||
            (
                $("experiment-mode").value === "online" &&
                btn.dataset.agent === "ensemble"
            );
    });
}

function pause() {
    ++playbackId;
    stopSound();
    running = false;
    clearTimeout(timer);
    timer = null;
    updateControls();
}

async function playLoop() {
    if (!running) return;

    const id = playbackId;
    const team = isTeam(activeExperimentMode);
    if (team && !introduced && frame.snapshot.tick === 0) {
        introduced = true;
        await intro(activeExperimentMode);
        if (id !== playbackId) return;
    }
    const started = performance.now();
    await adaptiveStep();
    if (team && id === playbackId) await speech;
    if (id !== playbackId) return;

    if (
        running &&
        frame &&
        !frame.snapshot.terminated
    ) {
        timer = setTimeout(playLoop, team ? Math.max(300, 2400 - (performance.now()-started)) : 1000);
    }
}

// ======================================
// Start Experiment
// ======================================

async function startExperiment() {
    if (busy) return;

    pause();

    busy = true;
    updateControls();

    $("game-error").textContent = "";

    try {
        const oldFrame = frame;
        const mode = $("experiment-mode").value;

        if (
            mode === "online" &&
            selectedAgent === "ensemble"
        ) {
            throw new Error(
                "Choose Q-Learning, SARSA or Expected SARSA."
            );
        }

        const team = isTeam(mode);
        if (team && (!$("mission-seed").value || !$("mission-seed").checkValidity())) {
            throw new Error("Choose a mission seed from 0 to 99999.");
        }
        const newFrame = await api.start({
            agent: team ? mode : selectedAgent,
            scenario: $("challenge-scenario").value,
            seed: team ? Number($("mission-seed").value) : 20000,
            policy_seed: team ? 42 : 12345,
            parameters: {},
            online_learning: mode === "online"
        });

        frame = newFrame;
        history = [];

        introduced = false;
        activeExperimentMode = mode;
        $("results-compare-agents").textContent = team ? "Bonus Lab · 50 missions →" : "Compare Agents →";

        resetAdaptiveEnvironment();

        if (oldFrame) {
            await api.remove(oldFrame.session_id);
        }

        render();

    } catch (error) {
        $("game-error").textContent = error.message;

    } finally {
        busy = false;
        updateControls();
    }
}

// ======================================
// Real Backend Commands
// ======================================

async function executeCommand(op) {
    if (busy || !frame) return;

    if (
        frame.snapshot.terminated &&
        op !== "reset"
    ) {
        return;
    }

    const commandPlayback = playbackId;
    if(isTeam(activeExperimentMode)) {
        unlockSound();
        stopSound();
    }
    busy = true;
    updateControls();

    $("game-error").textContent = "";

    try {
        frame = await request(
            `sessions/${frame.session_id}/commands`,
            {
                command_id: crypto.randomUUID(),
                expected_revision: frame.revision,
                op: op
            }
        );

        if (op === "reset") {
            introduced = false;
            history = [];
            resetAdaptiveEnvironment();
        }

        if (frame.transition?.executed_action) {
            history.push({
                step: frame.snapshot.tick,
                action: teamLog(frame.transition),
                reward: frame.transition.reward
            });
        }

        const audible = commandPlayback === playbackId && op !== "reset" && isTeam(activeExperimentMode);
        render();
        if (audible) speech = narrate(frame);

    } catch (error) {
        pause();

        $("game-error").textContent = error.message;

        try {
            frame = await api.read(frame.session_id);
            render();
        } catch {
            // Keep playback paused.
        }

    } finally {
        busy = false;
        updateControls();
    }
}

// ======================================
// Mission Visual Effects
// ======================================

function pulseEffect(element, className) {
    if (!element) return;

    element.classList.remove(className);

    void element.offsetWidth;

    element.classList.add(className);

    setTimeout(() => {
        element.classList.remove(className);
    }, 900);
}

function drawMissionBeam(target, type, sector) {
    const map = $("orbit-map");
    const position = positions[sector];

    if (!map || !target || !position) return;

    const mapRect = map.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();

    const x1 =
        map.clientWidth * position[0] / 100;

    const y1 =
        map.clientHeight * position[1] / 100;

    const x2 =
        targetRect.left +
        targetRect.width / 2 -
        mapRect.left;

    const y2 =
        targetRect.top +
        targetRect.height / 2 -
        mapRect.top;

    const dx = x2 - x1;
    const dy = y2 - y1;

    const beam = document.createElement("div");

    beam.className = `mission-beam ${type}`;

    beam.style.left = `${x1}px`;
    beam.style.top = `${y1}px`;

    beam.style.width =
        `${Math.hypot(dx, dy)}px`;

    beam.style.transform =
        `rotate(${Math.atan2(dy, dx)}rad)`;

    map.appendChild(beam);

    setTimeout(() => beam.remove(), 900);
}

function updateVisualEffects(currentFrame) {
    const s = currentFrame.snapshot;
    const t = currentFrame.transition;

    const earth = document.querySelector(".earth");
    const satellite = $("satellite");
    const station = $("ground-station");
    const progress = document.querySelector(".progress-panel");

    station?.classList.toggle(
        "outage-effect",
        s.outage_left > 0
    );

    $("game-battery").classList.toggle(
        "low-battery",
        s.battery <= 2
    );

    const emergencyActive =
        (currentFrame.readable.active_missions || [])
            .some(mission => mission.priority >= 3);

    progress?.classList.toggle(
        "emergency-effect",
        emergencyActive
    );

    if (!t?.pre_snapshot || !t.executed_action) {
        return;
    }

    const eventKey =
        `${currentFrame.session_id}:${currentFrame.revision}`;

    if (lastVisualEvent === eventKey) return;

    lastVisualEvent = eventKey;

    const before = t.pre_snapshot;

    const action =
        String(t.executed_action.name).toLowerCase();

    // Capture

    if (
        action === "capture" &&
        s.storage_used > before.storage_used
    ) {
        pulseEffect(earth, "capture-effect");

        drawMissionBeam(
            earth,
            "capture",
            before.sector
        );
    }

    // Transmission

    if (
        action === "transmit" &&
        s.metrics.missions_delivered >
        before.metrics.missions_delivered
    ) {
        pulseEffect(station, "transmit-effect");

        drawMissionBeam(
            station?.querySelector("img"),
            "transmit",
            before.sector
        );
    }

    // Recharge

    if (
        action === "recharge" &&
        s.battery > before.battery
    ) {
        pulseEffect(
            satellite,
            "recharge-effect"
        );
    }
}

// ======================================
// Decision History
// ======================================

function renderDecisionHistory() {
    const container = $("decision-history");
    const list = $("history-list");

    container.hidden = history.length === 0;

    list.replaceChildren();

    history.slice().reverse().forEach(item => {
        const row = document.createElement("div");

        row.className = "history-item";

        const step = document.createElement("span");

        step.className = "history-step";
        step.textContent = `Step ${item.step}`;

        const action = document.createElement("strong");

        action.className = "history-action";
        action.textContent = item.action;

        const reward = document.createElement("span");

        const value = Number(item.reward);

        reward.className = "history-reward";

        if (value > 0) {
            reward.classList.add("positive");
        } else if (value < 0) {
            reward.classList.add("negative");
        }

        reward.textContent =
            `${value > 0 ? "+" : ""}${value.toFixed(2)}`;

        row.append(step, action, reward);

        list.appendChild(row);
    });
}

// ======================================
// Experiment Results
// ======================================

function formatResultName(value) {
    return String(value ?? "Unknown")
        .replaceAll("_", " ")
        .replace(/\b\w/g, letter =>
            letter.toUpperCase()
        );
}

function showResults() {
    const s = frame.snapshot;
    const m = s.metrics;

    $("agent-action").textContent =
        m.success
            ? "Mission Accomplished!"
            : "Mission Unsuccessful.";

    $("action-outcome").textContent =
        `Controller: ${agentNames[frame.settings.agent]} | ` +
        `Scenario: ${frame.settings.scenario} | ` +
        `Total reward: ${Number(s.total_reward).toFixed(2)} | ` +
        `Delivered: ${m.missions_delivered} | ` +
        `Missed: ${m.missions_missed} | ` +
        `Weighted completion: ` +
        `${(m.weighted_delivery_fraction * 100).toFixed(1)}% | ` +
        `Termination: ${s.termination_reason}`;
}

function showExperimentResults() {
    if (!frame || !frame.snapshot.terminated) return;

    const s = frame.snapshot;
    const m = s.metrics;

    const success = Boolean(m.success);

    const resultKey =
        `${frame.session_id}:${frame.revision}`;

    if (lastResultsKey === resultKey) return;

    lastResultsKey = resultKey;

    const overlay = $("experiment-results");

    const windowPanel =
        overlay.querySelector(".results-window");

    $("experiment-result-title").textContent =
        success
            ? "Mission Accomplished!"
            : "Mission Unsuccessful.";

    $("experiment-result-description").textContent =
        success
            ? "Your agent successfully completed the mission."
            : "Review your agent's performance and try another challenge.";

    $("result-robot").src =
        `/static/assets/robot/${success ? "happy" : "concerned"}.png`;

    windowPanel.classList.toggle(
        "success",
        success
    );

    windowPanel.classList.toggle(
        "failure",
        !success
    );

    $("exp-result-controller").textContent =
        agentNames[frame.settings.agent] ||
        formatResultName(frame.settings.agent);

    $("exp-result-scenario").textContent =
        formatResultName(frame.settings.scenario);

    $("exp-result-mode").textContent =
        frame.learning?.enabled
            ? "Online Learning"
            : activeExperimentMode === "adaptive"
                ? "Adaptive Environment"
                : isTeam(activeExperimentMode) ? agentNames[activeExperimentMode] : "Standard Mission";

    $("exp-result-reward").textContent =
        Number(s.total_reward).toFixed(2);

    $("exp-result-steps").textContent =
        `${s.tick} / ${s.config.horizon}`;

    $("exp-result-delivered").textContent =
        `${m.missions_delivered} / ${m.missions_offered}`;

    $("exp-result-missed").textContent =
        m.missions_missed;

    $("exp-result-weighted").textContent =
        `${(m.weighted_delivery_fraction * 100).toFixed(1)}%`;

    $("exp-result-battery").textContent =
        `${s.battery} / ${s.battery_capacity}`;

    $("exp-result-status").textContent =
        success ? "Successful" : "Unsuccessful";

    $("exp-result-status").className =
        success ? "success" : "failure";

    $("exp-result-termination").textContent =
        formatResultName(s.termination_reason);

    pause();

    overlay.hidden = false;

    document.querySelector(".game-layout").inert = true;

    document.querySelector(".challenge-header").inert = true;

    document.body.style.overflow = "hidden";

    $("close-experiment-results").focus();
}

function closeExperimentResults() {
    stopSound();
    $("experiment-results").hidden = true;

    document.querySelector(".game-layout").inert = false;

    document.querySelector(".challenge-header").inert = false;

    document.body.style.overflow = "";

    $("start-experiment").focus();
}

// ======================================
// Adaptive Environment
// ======================================

function resetAdaptiveEnvironment() {
    adaptiveState.lastOutage = -6;
    adaptiveState.lastEmergency = -6;
    adaptiveState.interventions = 0;
}

async function applyAdaptiveEnvironment() {
    if (
        activeExperimentMode !== "adaptive" ||
        !frame ||
        busy ||
        frame.snapshot.terminated
    ) {
        return;
    }

    const s = frame.snapshot;
    const tick = s.tick;

    if (tick < 3) return;

    const missions =
        frame.readable.active_missions || [];

    const emergencyActive = missions.some(
        mission => mission.kind === "emergency"
    );

    // Automatic communication outage

    if (
        s.ground_available &&
        s.storage_used > 0 &&
        s.outage_left === 0 &&
        tick - adaptiveState.lastOutage >= 6
    ) {
        adaptiveState.lastOutage = tick;

        await executeCommand("force_outage");

        if (
            frame.transition?.operation === "force_outage"
        ) {
            adaptiveState.interventions++;

            robotSay(
                "Communication lost!",
                "Adaptive environment: automatic ground link outage."
            );
        }

        return;
    }

    // Automatic emergency mission

    if (
        !emergencyActive &&
        s.battery >= 3 &&
        tick - adaptiveState.lastEmergency >= 6 &&
        s.config.horizon - tick >= 4
    ) {
        adaptiveState.lastEmergency = tick;

        await executeCommand("inject_emergency");

        if (
            frame.transition?.operation === "inject_emergency"
        ) {
            adaptiveState.interventions++;

            robotSay(
                "Emergency mission received!",
                "Adaptive environment: automatic high-priority request."
            );
        }
    }
}

async function adaptiveStep() {
    if (
        busy ||
        !frame ||
        frame.snapshot.terminated
    ) {
        return;
    }

    await applyAdaptiveEnvironment();

    if (
        !busy &&
        frame &&
        !frame.snapshot.terminated
    ) {
        await executeCommand("step");
    }
}

// ======================================
// Online Learning
// ======================================

function renderLearning() {
    const learning = frame?.learning;
    const panel = $("learning-panel");

    if (!panel) return;

    panel.hidden = !learning?.enabled;

    if (!learning?.enabled) return;

    const last = learning.last_update;

    const fmt = value =>
        value == null
            ? "—"
            : Number(value).toFixed(4);

    $("learning-updates").textContent =
        learning.updates;

    $("learning-epsilon").textContent =
        fmt(learning.epsilon);

    $("learning-initial-states").textContent =
        learning.initial_states;

    $("learning-current-states").textContent =
        learning.current_states;

    $("learning-old-q").textContent =
        fmt(last?.old_q);

    $("learning-new-q").textContent =
        fmt(last?.new_q);

    $("learning-delta").textContent =
        fmt(last?.delta);

    $("learning-reward").textContent =
        fmt(last?.reward);

    $("learning-delta").classList.toggle(
        "positive",
        last?.delta > 0
    );

    $("learning-delta").classList.toggle(
        "negative",
        last?.delta < 0
    );
}

// ======================================
// Experiment Mode Selection
// ======================================

function syncExperimentMode() {
    setupTeam($("experiment-mode").value);
    const mode = $("experiment-mode").value;

    if (
        mode === "online" &&
        selectedAgent === "ensemble"
    ) {
        selectedAgent = "q_learning";

        document.querySelectorAll("[data-agent]").forEach(btn => {
            btn.classList.toggle(
                "selected",
                btn.dataset.agent === selectedAgent
            );
        });

        robotSay(
            "Online Learning selected.",
            "Choose a learning agent and observe real Q-Table updates."
        );
    }

    updateControls();
}

$("experiment-mode").addEventListener(
    "change",
    syncExperimentMode
);

// ======================================
// Button Events
// ======================================

$("start-experiment").addEventListener(
    "click",
    startExperiment
);

$("game-play").addEventListener("click", () => {
    if (busy || running || !frame) return;

    if (frame.snapshot.terminated) return;

    if (isTeam(activeExperimentMode)) unlockSound();
    running = true;

    updateControls();

    playLoop();
});

$("game-pause").addEventListener(
    "click",
    pause
);

$("game-next").addEventListener("click", () => {
    adaptiveStep();
});

$("game-restart").addEventListener("click", () => {
    pause();

    executeCommand("reset");
});

$("trigger-outage").addEventListener("click", () => {
    pause();

    executeCommand("force_outage");
});

$("add-emergency").addEventListener("click", () => {
    pause();

    executeCommand("inject_emergency");
});

$("compare-agents").addEventListener("click", () => {
    pause();

    window.location.href =
        "/static/compare.html";
});

// ======================================
// Results Buttons
// ======================================

$("close-experiment-results").addEventListener(
    "click",
    closeExperimentResults
);

$("try-another-challenge").addEventListener("click", () => {
    closeExperimentResults();

    robotSay(
        "Ready for another challenge?",
        "Choose your agent and scenario, then start a new experiment."
    );

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
});

$("results-compare-agents").addEventListener("click", () => {
    closeExperimentResults();

    if (isTeam(activeExperimentMode)) {
        location.href = "/static/bonus.html?mode=" + activeExperimentMode;
    } else $("compare-agents").click();
});

// ======================================
// Keyboard Accessibility
// ======================================

document.addEventListener("keydown", event => {
    const overlay = $("experiment-results");

    if (overlay.hidden) return;

    if (event.key === "Escape") {
        closeExperimentResults();
    }

    if (event.key === "Tab") {
        const controls = Array.from(
            overlay.querySelectorAll("button, a[href]")
        ).filter(element => !element.disabled);

        const first = controls[0];
        const last = controls[controls.length - 1];

        if (
            event.shiftKey &&
            document.activeElement === first
        ) {
            event.preventDefault();
            last.focus();

        } else if (
            !event.shiftKey &&
            document.activeElement === last
        ) {
            event.preventDefault();
            first.focus();
        }
    }
});

// ======================================
// Session Cleanup
// ======================================

window.addEventListener("pagehide", () => {
    pause();

    if (frame) {
        api.remove(frame.session_id);
    }
});

// ======================================
// Initialize
// ======================================

syncExperimentMode();
updateControls();

document.addEventListener("visibilitychange", () => {
    if (document.hidden && isTeam(activeExperimentMode)) pause();
});
