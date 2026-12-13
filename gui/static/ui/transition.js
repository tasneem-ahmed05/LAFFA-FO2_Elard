// Person 4 — GUI Integration: separate confirmed before/after state and visual progress.
import {transitionPlan} from '../scene/transition.js';
import {renderStory} from './story.js';
const $ = id => document.getElementById(id);
const names = {q_learning:'Q-Learning',sarsa:'SARSA',expected_sarsa:'Expected SARSA',ensemble:'Ensemble',baseline:'Rule-Based'};

export function renderTransition(frame, animating = false) {
  const t = frame.transition, s = frame.snapshot, plan = transitionPlan(frame);
  $('cycle-before').textContent = 'tick ' + (t?.pre_snapshot.tick ?? s.tick);
  $('cycle-decision').textContent = t?.executed_decision?.selected_action.name ?? frame.next_decision?.selected_action.name ?? 'ENDED';
  $('cycle-action').textContent = t?.executed_action?.name ?? '—';
  $('cycle-reward').textContent = t?.reward == null ? '—' : t.reward.toFixed(1);
  $('cycle-next').textContent = t ? 'tick ' + s.tick : '—';
  $('cycle-strip').dataset.phase = animating ? 'transition' : 'settled';
  renderStory(frame,animating);
  $('survival').textContent = s.terminated
    ? `Survival: ${s.metrics.survived ? 'YES' : 'NO'} · Mission success: ${s.metrics.success ? 'YES' : 'NO'} · Delivered ${s.metrics.missions_delivered}/${s.metrics.missions_offered}`
    : `Survival: in progress · ${s.metrics.missions_delivered}/${s.metrics.missions_offered} delivered`;

  const details = $('transition-details'); details.replaceChildren();
  const state = document.createElement('pre');
  state.textContent = `Controller: ${names[frame.settings.agent]}\nState fields: ${s.state_fields.join(', ')}\nBefore: ${JSON.stringify(t?.pre_state ?? s.state)}\nAfter:  ${t ? JSON.stringify(t.next_state) : 'No transition yet'}\nExecuted: ${t?.executed_action?.name ?? '—'}\nImmediate reward: ${t?.reward ?? '—'}\nTotal reward: ${s.total_reward}\nReward terms: ${JSON.stringify(t?.reward_terms ?? {})}`;
  details.append(state);
  if (t?.executed_decision?.tie_breaking.used) {
    const tie = document.createElement('pre');
    tie.textContent = 'Executed tie-break: ' + t.executed_decision.tie_breaking.method + '\n' + t.executed_decision.tie_breaking.candidates.map(c => `${c.action.name}: votes=${c.votes}, Q sum=${c.q_sum}, −ID=${c.lowest_id_score}`).join('\n');
    details.append(tie);
  }
  for (const mission of s.missions) {
    const row = document.createElement('p');
    row.textContent = `#${mission.id} ${mission.kind} P${mission.priority} · ${mission.status} · deadline ${mission.deadline}`;
    details.append(row);
  }
}

export function renderResourceProgress(progress, plan) {
  const before = plan.before, after = plan.after;
  $('battery').textContent = `${before.battery} → ${after.battery} / ${after.battery_capacity}`;
  $('storage').textContent = `${before.storage_used} → ${after.storage_used} / ${after.storage_capacity}`;
  const fraction = before.battery + (after.battery - before.battery) * progress;
  document.querySelectorAll('#battery-meter i').forEach((element, i) => {
    element.classList.toggle('filled', i < fraction);
    element.style.opacity = i < fraction ? Math.max(.2, Math.min(1, fraction - i)) : 1;
  });
}
