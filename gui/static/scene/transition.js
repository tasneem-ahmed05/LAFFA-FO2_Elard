// Person 4 — GUI Integration: effects are selected from confirmed backend events.
export function warningsFor(after) {
  const warnings = [];
  if (after.battery === 0) warnings.push('BATTERY DEPLETED');
  else if (after.battery <= Math.max(after.config.capture_cost, after.config.transmit_cost)) warnings.push('CRITICAL BATTERY');
  if (after.cloudy) warnings.push('CLOUD OBSTRUCTION');
  if (after.outage_left) warnings.push('COMMUNICATION OUTAGE');
  if (after.storage_used === after.storage_capacity) warnings.push('STORAGE FULL');
  if (after.events.some(e => e.type === 'mission_expired')) warnings.push('MISSED DEADLINE');
  if (after.terminated && !after.metrics.success) warnings.push('EPISODE UNSUCCESSFUL');
  return warnings;
}

export function transitionPlan(frame) {
  const t = frame.transition;
  if (!t?.executed_action) return null;
  const before = t.pre_snapshot, after = t.post_snapshot;
  const event = after.events.find(e => e.type === 'action' && e.action === t.executed_action.name);
  const action = t.executed_action.name;
  let success = Boolean(event?.valid);
  if (action === 'CAPTURE') success &&= after.events.some(e => e.type === 'capture' && e.mission_id === event.mission_id);
  if (action === 'TRANSMIT') success &&= after.events.some(e => e.type === 'mission_delivered' && e.mission_id === event.mission_id);
  if (action === 'RECHARGE') success &&= before.sunlight && after.battery > before.battery;
  return {action, success, effect: success ? action : 'ATTEMPT', mission_id: event?.mission_id ?? null,
    reasons: after.events.find(e => e.type === 'invalid_action')?.reasons ?? [],
    before, after, reward: t.reward, warnings: warningsFor(after)};
}
