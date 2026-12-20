const $ = id => document.getElementById(id);
const actionNames = {IDLE:"Wait", CAPTURE:"Capture", TRANSMIT:"Transmit", RECHARGE:"Recharge"};
const goalName = {Science:"Collect data",Energy:"Restore energy"};
const score = n => Number(n).toFixed(1);
export const isTeam = mode => ["crew","hierarchy"].includes(mode);

export function setupTeam(mode){
  $("team-setup").hidden = !isTeam(mode);
  $("solo-choice").hidden = isTeam(mode);
  $("team-help").textContent = mode==="crew"
    ? "Robo handles data and Volt manages power. Only one request can run at a time. Start the mission and press Next Step to see which request wins."
    : "Nova sets the goal and Robo chooses each action. Start the mission and press Next Step to follow the plan.";
}

export function teamLog(t){
  const plan = t.executed_decision?.plan;
  const action = t.executed_action.name;
  if (!plan) return action;
  return plan.goal ? `${plan.goal} · ${plan.step}/3 → ${action}` :
    `${plan.payload} + ${plan.power} → ${action}`;
}

function pod(name, value, caption, active, violet, face){
  return `<div class="pod ${active?"active":""} ${violet?"violet":""}">
    <img alt="" src="/static/assets/robot/${face}.png">
    <div><b>${name}</b><strong>${value}</strong><small>${caption}</small></div>
  </div>`;
}

function crew(plan,action,battery,team){
  const {payload,power,conflict} = plan;
  const priority = action==="RECHARGE";
  const idle = action==="IDLE";
  const caption = i => team ? `Role score · <bdi>${score(team.totals[i])}</bdi>` : "Ready to act";
  const left = pod("ROBO · PAYLOAD",actionNames[payload],caption(0),!priority&&!idle,false,
    conflict&&!priority?"surprised":payload==="IDLE"?"neutral":"happy");
  const right = pod("VOLT · POWER",actionNames[power],caption(1),priority,true,
    battery<=2?"concerned":priority?"happy":"neutral");
  const reason = conflict ? (battery<=2 ?
    "Conflicting requests. Battery is at 2 or below, so Volt gets priority." :
    "Conflicting requests. Battery is above 2, so Robo gets priority.") :
    idle ? "Both robots chose to wait. Waiting still uses power." :
    priority ? "Robo chose to wait, so Volt can recharge." :
    "Volt did not request a recharge, so Robo can act.";
  return [left,right,conflict?"⚡":"+",reason];
}

function hierarchy(plan,action,team){
  const left = pod("NOVA · MANAGER",goalName[plan.goal],
    `Goal · Step ${plan.step} of 3`,!!plan.reason,false,plan.reason?"surprised":"neutral");
  const right = pod("ROBO · WORKER",actionNames[action],"One action per step",true,true,"happy");
  const intro = plan.reason==="initial" ? "Nova chose the first goal." :
    plan.reason ? (plan.previous===plan.goal?"Nova renewed the goal.":"Nova switched goals.") :
    "Robo is following the same goal.";
  const end = {terminal:"The mission ended.",charged:"Battery reached at least 5, ending the energy goal.",
    limit:"Three steps are up. Nova will choose again."};
  return [left,right,"➜",intro+" "+(end[team?.end]||
    (plan.goal==="Energy"?"Robo earns extra credit for increasing battery charge.":"Robo earns extra credit for capturing or transmitting data."))];
}

export function renderTeam(frame){
  const mode = frame.settings.agent;
  const panel = $("flight");
  const result = $("team-result");
  result.hidden=true;
  panel.hidden=!isTeam(mode);
  document.body.classList.toggle("team-live",isTeam(mode));
  if(panel.hidden) return;
  const t=frame.transition;
  const s=frame.snapshot;
  const executed=!!t?.executed_action;
  const decision=executed?t.executed_decision:frame.next_decision;
  if(!decision?.plan) return;
  const action=decision.selected_action.name;
  const before=executed?t.pre_snapshot.battery:s.battery;
  const [left,right,arrow,reason]=mode==="crew" ?
    crew(decision.plan,action,before,t?.team) : hierarchy(decision.plan,action,t?.team);
  const status=executed ? `STEP ${s.tick} · EXECUTED` : "NEXT · PREVIEW";
  const stats=executed ? `⚡ ${before} → ${s.battery} / ${s.battery_capacity}　★ ${score(t.reward)}` :
    "Press Next Step or Play";
  panel.innerHTML=`<div class="fleet-head"><span>${mode==="crew"?"B2 · MULTI-AGENT":"B5 · HIERARCHICAL"} / ${status}</span><span>SEED ${frame.settings.seed}</span></div>
    <div class="fleet-row">${left}<span class="link-pulse">${arrow}</span>${right}</div>
    <div class="route"><b>${executed?"Executed":"Next action"} · ${actionNames[action]}</b><span>${stats}</span></div>
    <div class="reason" dir="ltr">${reason}</div>`;
  if(!s.terminated) return;
  const ref=frame.reference;
  const comparison=ref ? `${ref.mode==="flat"?"Direct agent (Flat)":"Random agent"} under the same conditions scored <bdi>${score(ref.reward)}</bdi> points in ${ref.steps} steps (${ref.success?"success":"unsuccessful"}).` :
    "Manual events changed the conditions, so this run has no matching baseline.";
  result.hidden=false;
  result.innerHTML=`<b>${mode==="crew"?"Robot crew":"Manager and worker"} · <bdi>${score(s.total_reward)}</bdi> points</b>
    <div>${comparison}</div>${mode==="crew"?`<div>Role scores include incentives and are separate from the satellite score. Robo <bdi>${score(t.team.totals[0])}</bdi> and Volt <bdi>${score(t.team.totals[1])}</bdi>.</div>`:""}
    <small>These results cover one mission. To compare 50 missions, open Bonus Lab.</small>`;
}
