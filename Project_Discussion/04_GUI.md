# 04. GUI | 2 marks

Short excerpts for discussion. Open AI Challenge for the 2D orbit.

## 1. Show the environment and agent behavior
[challenge.js - render](../gui/static/challenge.js#L198)

```js
const s = frame.snapshot;
const position = positions[s.sector];
$("satellite").style.left = position[0] + "%";
$("satellite").style.top = position[1] + "%";
if (frame.transition?.executed_action)
    $("agent-action").textContent = frame.transition.executed_action.name;
```

## 2. Select and run a trained agent
[challenge.js - startExperiment](../gui/static/challenge.js) and [session.py - Policy](../gui/session.py#L100)

```js
const frame = await api.start({agent: selectedAgent, scenario: "normal", parameters: {}});
const nextFrame = await api.step(frame);
```

```python
agent, info = artifacts.load(member, policy_seed)
action = agent.select_action(state, valid_actions, training=False)
```

## 3. Display results
[challenge.js - render](../gui/static/challenge.js#L198) and [compare.js - success rate](../gui/static/compare.js#L1027)

```js
$("game-step").textContent = s.tick + " / " + s.config.horizon;
$("game-reward").textContent = Number(s.total_reward).toFixed(2);
```

One mission ends in success or failure. Compare Agents shows the
success rate over many missions. See file 05 for the calculation.
