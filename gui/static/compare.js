
import { api } from "./api.js";

const $ = id => document.getElementById(id);

const agents = [
    {
        id: "q_learning",
        name: "Q-Learning",
        color: "#64b5ff"
    },
    {
        id: "sarsa",
        name: "SARSA",
        color: "#4ce0a1"
    },
    {
        id: "expected_sarsa",
        name: "Expected SARSA",
        color: "#bd9aff"
    },
    {
        id: "ensemble",
        name: "Ensemble",
        color: "#e8c78e"
    }
];

let comparing = false;
let results = [];

// =============================
// Controller cards
// =============================

function getCard(agentId) {
    return document.querySelector(
        `[data-controller="${agentId}"]`
    );
}

function setField(card, field, value) {
    card.querySelector(
        `[data-field="${field}"]`
    ).textContent = value;
}

function resetCards() {
    agents.forEach(agent => {
        const card = getCard(agent.id);

        card.classList.remove("winner", "running");
        card.querySelector(".winner-label").hidden = true;

        card.querySelectorAll("[data-field]").forEach(field => {
            field.textContent = "—";
            field.classList.remove("success", "failure");
        });

        setField(card, "status", "Ready");
    });
}

function updateCard(agent, frame, finished = false) {
    const card = getCard(agent.id);
    const s = frame.snapshot;
    const m = s.metrics;
    const t = frame.transition;

    setField(
        card,
        "action",
        t?.executed_action?.name || "Ready"
    );

    setField(
        card,
        "reward",
        Number(s.total_reward).toFixed(2)
    );

    setField(
        card,
        "delivered",
        `${m.missions_delivered} / ${m.missions_offered}`
    );

    setField(card, "missed", m.missions_missed);

    setField(
        card,
        "battery",
        `${s.battery} / ${s.battery_capacity}`
    );

    setField(
        card,
        "completion",
        `${(m.weighted_delivery_fraction * 100).toFixed(1)}%`
    );

    const status = card.querySelector(
        '[data-field="status"]'
    );

    status.classList.remove("success", "failure");

    if (finished) {
        status.textContent =
            m.success ? "Successful" : "Unsuccessful";

        status.classList.add(
            m.success ? "success" : "failure"
        );
    } else {
        status.textContent =
            `Step ${s.tick}/${s.config.horizon}`;
    }
}

// =============================
// Run real controller experiment
// =============================

async function runAgent(agent, scenario, seed, policySeed) {
    const card = getCard(agent.id);

    let frame = null;
    const rewardHistory = [];
    const decisions = [];

    card.classList.add("running");

    try {
        frame = await api.start({
            agent: agent.id,
            scenario: scenario,
            seed: seed,
            policy_seed: policySeed,
            parameters: {}
        });

        rewardHistory.push({
            step: frame.snapshot.tick,
            reward: frame.snapshot.total_reward
        });

        updateCard(agent, frame);

        const horizon = frame.snapshot.config.horizon;

        let executedSteps = 0;

        while (!frame.snapshot.terminated) {
            if (executedSteps >= horizon) {
                throw new Error(
                    "The environment exceeded its expected horizon."
                );
            }

            frame = await api.step(frame);
            executedSteps++;

            const s = frame.snapshot;
            const t = frame.transition;

            rewardHistory.push({
                step: s.tick,
                reward: s.total_reward
            });

            if (t?.executed_action) {
                decisions.push({
                    step: s.tick,
                    action: t.executed_action.name,
                    reward: t.reward
                });
            }

            updateCard(agent, frame);

            await new Promise(resolve =>
                setTimeout(resolve, 35)
            );
        }

        updateCard(agent, frame, true);

        const s = frame.snapshot;
        const m = s.metrics;

        return {
            ...agent,
            reward: Number(s.total_reward),
            delivered: m.missions_delivered,
            offered: m.missions_offered,
            missed: m.missions_missed,
            battery: s.battery,
            batteryCapacity: s.battery_capacity,
            completion: m.weighted_delivery_fraction * 100,
            success: Boolean(m.success),
            steps: s.tick,
            horizon: s.config.horizon,
            termination: s.termination_reason,
            rewardHistory,
            decisions
        };

    } catch (error) {
        setField(card, "status", "Error");
        throw error;

    } finally {
        card.classList.remove("running");

        if (frame) {
            await api.remove(frame.session_id);
        }
    }
}

// =============================
// Run comparison
// =============================

async function runComparison() {
    if (comparing) return;

    comparing = true;
    results = [];

    resetCards();

    $("compare-error").textContent = "";
    $("run-comparison").disabled = true;
    $("compare-scenario").disabled = true;
    $("environment-seed").disabled = true;
    $("policy-seed").disabled = true;

    $("comparison-progress").hidden = false;
    $("compare-progress-bar").value = 0;

    $("comparison-table").replaceChildren();
    $("completion-chart").textContent = "Running comparison...";
    $("reward-legend").replaceChildren();

    drawRewardChart([]);

    const scenario = $("compare-scenario").value;
    const seed = $("environment-seed").valueAsNumber;
    const policySeed = $("policy-seed").valueAsNumber;

    try {
        if (
            !Number.isSafeInteger(seed) || seed < 0 ||
            !Number.isSafeInteger(policySeed) || policySeed < 0
        ) {
            throw new Error("Enter valid nonnegative integer seeds.");
        }

        for (let i = 0; i < agents.length; i++) {
            const agent = agents[i];

            $("comparison-message").textContent =
                `Running ${agent.name}...`;

            $("compare-progress-text").textContent =
                `${i + 1} / ${agents.length}: ${agent.name}`;

            const result = await runAgent(
                agent,
                scenario,
                seed,
                policySeed
            );

            results.push(result);

            $("compare-progress-bar").value = i + 1;

            drawRewardChart(results);
            drawCompletionChart(results);
            renderTable(results);
        }

        highlightWinner(results);

        $("compare-progress-text").textContent =
            "4 / 4 controllers completed";

    } catch (error) {
        $("compare-error").textContent = error.message;

        $("comparison-message").textContent =
            "Comparison interrupted. Partial results may be displayed.";

    } finally {
        comparing = false;

        $("run-comparison").disabled = false;
        $("compare-scenario").disabled = false;
        $("environment-seed").disabled = false;
        $("policy-seed").disabled = false;
    }
}

// =============================
// Best performance
// Highest total reward
// =============================

function highlightWinner(data) {
    if (data.length !== agents.length) return;

    const highestReward = Math.max(
        ...data.map(result => result.reward)
    );

    const winners = data.filter(
        result => result.reward === highestReward
    );

    winners.forEach(winner => {
        const card = getCard(winner.id);

        card.classList.add("winner");

        const label = card.querySelector(".winner-label");

        label.hidden = false;
        label.textContent = "HIGHEST TOTAL REWARD";
    });

    $("comparison-message").textContent =
        `${winners.map(w => w.name).join(" & ")} achieved ` +
        `the highest total reward (${highestReward.toFixed(2)}) ` +
        `in this comparison run.`;

    renderTable(data, winners.map(w => w.id));
}

// =============================
// Cumulative reward chart
// =============================

function drawRewardChart(data) {
    const canvas = $("reward-chart");
    const ctx = canvas.getContext("2d");

    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    if (!data.length) {
        ctx.fillStyle = "#9caebe";
        ctx.font = "16px Inter, sans-serif";
        ctx.textAlign = "center";

        ctx.fillText(
            "Awaiting comparison results",
            w / 2,
            h / 2
        );

        return;
    }

    const padding = {
        left: 65,
        right: 25,
        top: 25,
        bottom: 50
    };

    const plotWidth =
        w - padding.left - padding.right;

    const plotHeight =
        h - padding.top - padding.bottom;

    const allRewards = data.flatMap(result =>
        result.rewardHistory.map(point => point.reward)
    );

    const minReward = Math.min(0, ...allRewards);
    const maxReward = Math.max(0, ...allRewards);

    const rewardRange =
        Math.max(1, maxReward - minReward);

    const maxStep = Math.max(
        1,
        ...data.map(result => result.horizon)
    );

    const x = step =>
        padding.left + step / maxStep * plotWidth;

    const y = reward =>
        padding.top +
        (maxReward - reward) / rewardRange * plotHeight;

    // Horizontal grid and reward labels

    ctx.font = "12px Inter, sans-serif";
    ctx.lineWidth = 1;

    for (let i = 0; i <= 5; i++) {
        const value =
            minReward + rewardRange * i / 5;

        const py = y(value);

        ctx.strokeStyle = "#263b50";
        ctx.beginPath();
        ctx.moveTo(padding.left, py);
        ctx.lineTo(w - padding.right, py);
        ctx.stroke();

        ctx.fillStyle = "#9caebe";
        ctx.textAlign = "right";

        ctx.fillText(
            value.toFixed(1),
            padding.left - 10,
            py + 4
        );
    }

    // Step labels

    const stepInterval = Math.max(
        1,
        Math.ceil(maxStep / 6)
    );

    for (let step = 0; step <= maxStep; step += stepInterval) {
        ctx.fillStyle = "#9caebe";
        ctx.textAlign = "center";

        ctx.fillText(
            step,
            x(step),
            h - 25
        );
    }

    ctx.fillText("Simulation Step", w / 2, h - 5);

    // Actual cumulative rewards

    data.forEach(result => {
        ctx.strokeStyle = result.color;
        ctx.lineWidth = 3;

        ctx.beginPath();

        result.rewardHistory.forEach((point, index) => {
            const px = x(point.step);
            const py = y(point.reward);

            if (index === 0) {
                ctx.moveTo(px, py);
            } else {
                ctx.lineTo(px, py);
            }
        });

        ctx.stroke();
    });

    // Chart legend

    const legend = $("reward-legend");

    legend.replaceChildren();

    data.forEach(result => {
        const item = document.createElement("div");
        item.className = "legend-item";

        const color = document.createElement("span");
        color.className = "legend-color";
        color.style.background = result.color;

        const label = document.createElement("span");
        label.textContent = result.name;

        item.append(color, label);
        legend.appendChild(item);
    });
}

// =============================
// Weighted completion chart
// =============================

function drawCompletionChart(data) {
    const container = $("completion-chart");

    container.replaceChildren();

    data.forEach(result => {
        const row = document.createElement("div");
        row.className = "bar-row";

        const label = document.createElement("div");
        label.className = "bar-label";

        const name = document.createElement("span");
        name.textContent = result.name;

        const value = document.createElement("strong");
        value.textContent =
            `${result.completion.toFixed(1)}%`;

        label.append(name, value);

        const track = document.createElement("div");
        track.className = "bar-track";

        const fill = document.createElement("div");
        fill.className = "bar-fill";

        fill.style.width =
            `${Math.max(0, Math.min(100, result.completion))}%`;

        fill.style.background = result.color;

        track.appendChild(fill);

        row.append(label, track);
        container.appendChild(row);
    });
}

// =============================
// Comparison table
// =============================

function renderTable(data, winnerIds = []) {
    const tbody = $("comparison-table");

    tbody.replaceChildren();

    data.forEach(result => {
        const row = document.createElement("tr");

        if (winnerIds.includes(result.id)) {
            row.classList.add("winner");
        }

        const values = [
            result.name,
            result.reward.toFixed(2),
            `${result.delivered} / ${result.offered}`,
            `${result.completion.toFixed(1)}%`,
            `${result.battery} / ${result.batteryCapacity}`,
            result.success ? "Successful" : "Unsuccessful"
        ];

        values.forEach((value, index) => {
            const cell = document.createElement("td");

            cell.textContent = value;

            if (index === 5) {
                cell.classList.add(
                    result.success ? "success" : "failure"
                );
            }

            row.appendChild(cell);
        });

        tbody.appendChild(row);
    });
}

// =============================
// Scenario and seed controls
// =============================

function initializeSettings() {
    const scenarioSelect = $("compare-scenario");

    const scenarios = [
        ["normal", "Normal"],
        ["low_battery", "Low Battery"],
        ["cloudy", "Cloudy"],
        ["outage", "Outage"],
        ["stress", "Stress"],
        ["clear", "Clear"],
        ["emergency", "Emergency"]
    ];

    scenarioSelect.replaceChildren();

    scenarios.forEach(([value, name]) => {
        const option = document.createElement("option");

        option.value = value;
        option.textContent = name;

        scenarioSelect.appendChild(option);
    });

    const controls = document.querySelector(
        ".comparison-controls"
    );

    const runButton = $("run-comparison");

    [
        ["environment-seed", "Environment Seed"],
        ["policy-seed", "Policy Seed"]
    ].forEach(([id, title]) => {
        const label = document.createElement("label");

        label.htmlFor = id;
        label.textContent = title;

        const input = document.createElement("input");

        input.id = id;
        input.type = "number";
        input.min = "0";
        input.max = String(Number.MAX_SAFE_INTEGER);
        input.step = "1";
        input.style.width = "110px";

        controls.insertBefore(label, runButton);
        controls.insertBefore(input, runButton);
    });

    // Remember manual changes per scenario until the page reloads.
    const seeds = new Map([
        ["normal", [22775, 12346]],
        ["stress", [20202, 12346]]
    ]);
    const environment = $("environment-seed");
    const policy = $("policy-seed");
    let current = scenarioSelect.value;

    function applySeeds() {
        [environment.value, policy.value] = seeds.get(current) ?? [20000, 12345];
    }

    scenarioSelect.addEventListener("change", () => {
        seeds.set(current, [environment.value, policy.value]);
        current = scenarioSelect.value;
        applySeeds();
    });
    applySeeds();

    document.querySelector(".subtitle").textContent =
        "Compare four trained controllers using independent " +
        "environments, the same scenario and matching seeds. " +
        "External event sequences may differ.";

    const note = document.createElement("p");

    note.className = "subtitle";
    note.textContent =
        "Single-run comparison. Highlighting is based on total " +
        "reward, not aggregate success rate or overall superiority.";

    document.querySelector(".analytics-section")
        .prepend(note);
}

// =============================
// Initialize page
// =============================

initializeSettings();

$("run-comparison").addEventListener(
    "click",
    runComparison
);

drawRewardChart([]);

// ======================================
// LAFFA - Training & Evaluation
// ======================================

const academicColors = {
    q_learning: "#64b5ff",
    sarsa: "#4ce0a1",
    expected_sarsa: "#bd9aff",
    ensemble: "#e8c78e",
    baseline: "#a0a9b5"
};

const academicNames = {
    q_learning: "Q-Learning",
    sarsa: "SARSA",
    expected_sarsa: "Expected SARSA",
    ensemble: "Ensemble",
    baseline: "Baseline"
};

let academicOffset = 0;
const academicPageSize = 100;

// Read original saved results

async function academicRequest(path) {
    const response = await fetch(`/api/${path}`);
    const data = await response.json();

    if (!response.ok) {
        throw new Error(
            typeof data.detail === "string"
                ? data.detail
                : "Unable to load academic results."
        );
    }

    return data;
}

function datasetPath(id) {
    return id.split("/").map(encodeURIComponent).join("/");
}

function academicElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;

    return element;
}

// ======================================
// Academic dataset selector
// ======================================

async function initializeAcademicResults() {
    const select = $("academic-dataset");
    const button = $("load-academic-results");

    try {
        const datasets = await academicRequest("results");

        select.replaceChildren();

        datasets.forEach(dataset => {
            const option = document.createElement("option");

            option.value = dataset.id;
            option.textContent = dataset.id;

            select.appendChild(option);
        });

        select.value = "person4/comparison.csv";

        if (!select.value && datasets.length) {
            select.selectedIndex = 0;
        }

        select.disabled = datasets.length === 0;
        button.disabled = datasets.length === 0;

        await renderAcademicOverview();

    } catch (error) {
        $("academic-results").textContent = error.message;
    }
}

// ======================================
// Load complete small academic datasets
// ======================================

async function readAcademicRows(path) {
    let rows = [];
    let offset = 0;

    while (true) {
        const data = await academicRequest(
            `${path}?offset=${offset}&limit=1000`
        );

        rows.push(...data.rows);
        offset += data.rows.length;

        if (
            offset >= data.total_rows ||
            data.rows.length === 0
        ) {
            break;
        }
    }

    return rows;
}

// ======================================
// Training learning curves
// ======================================

function drawAcademicCurve(canvas, rows, field, unit) {
    const ctx = canvas.getContext("2d");

    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);

    const valid = rows.filter(row =>
        String(row[field] ?? "").trim() !== "" &&
        String(row.episode ?? "").trim() !== "" &&
        Number.isFinite(Number(row[field])) &&
        Number.isFinite(Number(row.episode))
    );

    if (!valid.length) return;

    const left = 75;
    const right = 25;
    const top = 25;
    const bottom = 55;

    const plotW = w - left - right;
    const plotH = h - top - bottom;

    const values = valid.map(row => Number(row[field]));

    const minY = unit === "%"
        ? 0
        : Math.min(0, ...values);

    const maxY = unit === "%"
        ? 100
        : Math.max(0, ...values);

    const maxEpisode = Math.max(
        1,
        ...valid.map(row => Number(row.episode))
    );

    const range = Math.max(1, maxY - minY);

    const x = episode =>
        left + episode / maxEpisode * plotW;

    const y = value =>
        top + (maxY - value) / range * plotH;

    ctx.font = "12px Inter, sans-serif";
    ctx.lineWidth = 1;

    // Grid and vertical axis

    for (let i = 0; i <= 5; i++) {
        const value = maxY - range * i / 5;
        const py = y(value);

        ctx.strokeStyle = "#263b50";

        ctx.beginPath();
        ctx.moveTo(left, py);
        ctx.lineTo(w - right, py);
        ctx.stroke();

        ctx.fillStyle = "#9caebe";
        ctx.textAlign = "right";

        ctx.fillText(
            value.toFixed(1) + unit,
            left - 10,
            py + 4
        );
    }

    // Episode labels

    for (let i = 0; i <= 5; i++) {
        const episode = Math.round(maxEpisode * i / 5);

        ctx.fillStyle = "#9caebe";
        ctx.textAlign = "center";

        ctx.fillText(
            episode.toLocaleString(),
            x(episode),
            h - 30
        );
    }

    ctx.fillText("Training Episodes", w / 2, h - 8);

    // Plot actual saved data

    const algorithms = [
        ...new Set(valid.map(row => row.algorithm))
    ];

    algorithms.forEach(algorithm => {
        const points = valid
            .filter(row => row.algorithm === algorithm)
            .sort((a, b) =>
                Number(a.episode) - Number(b.episode)
            );

        ctx.strokeStyle =
            academicColors[algorithm] || "#ffffff";

        ctx.lineWidth = 3;
        ctx.beginPath();

        points.forEach((point, index) => {
            const px = x(Number(point.episode));
            const py = y(Number(point[field]));

            if (index === 0) {
                ctx.moveTo(px, py);
            } else {
                ctx.lineTo(px, py);
            }
        });

        ctx.stroke();

        points.forEach(point => {
            ctx.fillStyle =
                academicColors[algorithm] || "#ffffff";

            ctx.beginPath();

            ctx.arc(
                x(Number(point.episode)),
                y(Number(point[field])),
                3,
                0,
                Math.PI * 2
            );

            ctx.fill();
        });
    });
}

function createAcademicChart(title, rows, field, unit) {
    const panel = academicElement("article", "chart-panel");

    panel.appendChild(
        academicElement("h3", "", title)
    );

    const canvas = document.createElement("canvas");

    canvas.width = 800;
    canvas.height = 320;
    canvas.className = "academic-canvas";
    canvas.setAttribute("aria-label", title);

    panel.appendChild(canvas);

    drawAcademicCurve(canvas, rows, field, unit);

    const legend = academicElement("div", "academic-legend");

    const algorithms = [
        ...new Set(rows.map(row => row.algorithm))
    ];

    algorithms.forEach(algorithm => {
        const item = academicElement("div", "legend-item");
        const color = academicElement("span", "legend-color");

        color.style.background =
            academicColors[algorithm] || "#ffffff";

        const name = academicElement(
            "span",
            "",
            academicNames[algorithm] || algorithm
        );

        item.append(color, name);
        legend.appendChild(item);
    });

    panel.appendChild(legend);

    return panel;
}

// ======================================
// Saved evaluation comparison
// ======================================

function createEvaluationPanel(rows) {
    const panel = academicElement(
        "article",
        "chart-panel evaluation-panel"
    );

    panel.appendChild(
        academicElement(
            "h3",
            "",
            "Saved Evaluation Performance"
        )
    );

    const select = document.createElement("select");

    const scenarios = [
        ...new Set(rows.map(row => row.scenario))
    ];

    scenarios.forEach(scenario => {
        const option = document.createElement("option");

        option.value = scenario;
        option.textContent =
            scenario.replaceAll("_", " ");

        select.appendChild(option);
    });

    const charts = academicElement(
        "div",
        "evaluation-charts"
    );

    panel.append(select, charts);

    function renderEvaluation() {
        charts.replaceChildren();

        const selected = rows.filter(
            row => row.scenario === select.value
        );

        const metrics = [
            ["average_reward", "Average Reward", ""],
            ["success_rate", "Success Rate", "%"],
            ["survival_rate", "Survival Rate", "%"]
        ];

        metrics.forEach(([field, title, unit]) => {
            const group = academicElement(
                "div",
                "evaluation-group"
            );

            group.appendChild(
                academicElement("h4", "", title)
            );

            const values = selected
                .map(row => Number(row[field]))
                .filter(Number.isFinite);

            const min = unit === "%"
                ? 0
                : Math.min(0, ...values);

            const max = unit === "%"
                ? 100
                : Math.max(0, ...values);

            const range = Math.max(1, max - min);

            selected.forEach(row => {
                if (String(row[field] ?? "").trim() === "") return;

                const value = Number(row[field]);

                if (!Number.isFinite(value)) return;

                const bar = academicElement("div", "bar-row");
                const label = academicElement("div", "bar-label");

                label.append(
                    academicElement(
                        "span",
                        "",
                        academicNames[row.algorithm] ||
                        row.algorithm
                    ),
                    academicElement(
                        "strong",
                        "",
                        value.toFixed(2) + unit
                    )
                );

                const track = academicElement("div", "bar-track");
                const fill = academicElement("div", "bar-fill");

                const zero = (0 - min) / range * 100;
                const endpoint = (value - min) / range * 100;

                track.style.position = "relative";
                fill.style.position = "absolute";

                fill.style.left =
                    `${Math.min(zero, endpoint)}%`;

                fill.style.width =
                    `${Math.abs(endpoint - zero)}%`;

                fill.style.background =
                    academicColors[row.algorithm] ||
                    "#a0a9b5";

                track.appendChild(fill);
                bar.append(label, track);
                group.appendChild(bar);
            });

            charts.appendChild(group);
        });
    }

    select.addEventListener("change", renderEvaluation);

    renderEvaluation();

    return panel;
}

// ======================================
// Academic overview
// ======================================

async function renderAcademicOverview() {
    const container = $("academic-results");

    container.replaceChildren();

    const status = academicElement(
        "p",
        "academic-note",
        "Loading original training and evaluation results..."
    );

    container.appendChild(status);

    try {
        const [curves, evaluation] = await Promise.all([
            readAcademicRows("learning-curves"),
            readAcademicRows("results/person4/comparison.csv")
        ]);

        container.replaceChildren();

        container.appendChild(
            academicElement(
                "p",
                "academic-note",
                "Original saved academic results. These are " +
                "separate from the live single-run comparison."
            )
        );

        const grid = academicElement(
            "div",
            "academic-chart-grid"
        );

        grid.append(
            createAcademicChart(
                "Average Reward Learning Curve",
                curves,
                "average_reward",
                ""
            ),
            createAcademicChart(
                "Success Rate Learning Curve",
                curves,
                "success_rate",
                "%"
            )
        );

        container.append(
            grid,
            createEvaluationPanel(evaluation)
        );

        const fullResults = academicElement(
            "div",
            "academic-full-results"
        );

        fullResults.id = "academic-full-results";

        container.appendChild(fullResults);

    } catch (error) {
        container.textContent = error.message;
    }
}

// ======================================
// View original CSV and JSON files
// ======================================

async function loadAcademicDataset(offset = 0) {
    const id = $("academic-dataset").value;

    if (!id) return;

    let container = $("academic-full-results");

    if (!container) {
        container = academicElement("div", "academic-full-results");
        container.id = "academic-full-results";

        $("academic-results").appendChild(container);
    }

    $("load-academic-results").disabled = true;
    $("academic-dataset").disabled = true;

    container.textContent = "Loading dataset...";

    try {
        const data = await academicRequest(
            `results/${datasetPath(id)}` +
            `?offset=${offset}&limit=${academicPageSize}`
        );

        academicOffset = offset;

        container.replaceChildren();

        container.appendChild(
            academicElement("h3", "", data.dataset_id)
        );

        // JSON results

        if (Object.hasOwn(data, "data")) {
            const pre = academicElement(
                "pre",
                "academic-json",
                JSON.stringify(data.data, null, 2)
            );

            container.appendChild(pre);
            return;
        }

        // CSV results

        const wrapper = academicElement("div", "table-scroll");
        const table = document.createElement("table");
        const thead = document.createElement("thead");
        const tbody = document.createElement("tbody");
        const headerRow = document.createElement("tr");

        data.columns.forEach(column => {
            headerRow.appendChild(
                academicElement(
                    "th",
                    "",
                    column.replaceAll("_", " ")
                )
            );
        });

        thead.appendChild(headerRow);

        data.rows.forEach(row => {
            const tr = document.createElement("tr");

            data.columns.forEach(column => {
                tr.appendChild(
                    academicElement(
                        "td",
                        "",
                        row[column] ?? ""
                    )
                );
            });

            tbody.appendChild(tr);
        });

        table.append(thead, tbody);
        wrapper.appendChild(table);
        container.appendChild(wrapper);

        // Pagination

        const pagination = academicElement(
            "div",
            "academic-pagination"
        );

        const previous = academicElement(
            "button",
            "",
            "Previous"
        );

        const next = academicElement(
            "button",
            "",
            "Next"
        );

        previous.disabled = academicOffset === 0;

        next.disabled =
            academicOffset + data.rows.length >=
            data.total_rows;

        const firstRow = data.total_rows
            ? academicOffset + 1
            : 0;

        const info = academicElement(
            "span",
            "",
            `${firstRow}–` +
            `${academicOffset + data.rows.length} ` +
            `of ${data.total_rows} rows`
        );

        previous.addEventListener("click", () => {
            loadAcademicDataset(
                Math.max(0, academicOffset - academicPageSize)
            );
        });

        next.addEventListener("click", () => {
            loadAcademicDataset(
                academicOffset + academicPageSize
            );
        });

        pagination.append(previous, info, next);
        container.appendChild(pagination);

    } catch (error) {
        container.textContent = error.message;

    } finally {
        $("load-academic-results").disabled = false;
        $("academic-dataset").disabled = false;
    }
}

// ======================================
// Initialize academic section
// ======================================

$("load-academic-results").addEventListener("click", () => {
    loadAcademicDataset(0);
});

$("academic-dataset").addEventListener("change", () => {
    academicOffset = 0;

    const container = $("academic-full-results");

    if (container) {
        container.replaceChildren();
    }
});

initializeAcademicResults();
