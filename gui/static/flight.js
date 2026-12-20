const $ = id => document.getElementById(id);
const arabic = {IDLE:"انتظار", CAPTURE:"تصوير", TRANSMIT:"إرسال", RECHARGE:"شحن"};
const goalName = {Science:"جمع البيانات",Energy:"توفير الطاقة"};
const score = n => Number(n).toFixed(1);
export const isTeam = mode => ["crew","hierarchy"].includes(mode);

export function setupTeam(mode){
  $("team-setup").hidden = !isTeam(mode);
  $("solo-choice").hidden = isTeam(mode);
  $("team-help").textContent = mode==="crew"
    ? "روبو للمهام وفولت للطاقة. كل واحد بيطلب فعل، والقمر بينفّذ فعل واحد. ابدأ جولة واضغط Next Step لمتابعة القرار."
    : "نوفا بتختار الهدف، وروبو بينفّذ خطوة في كل مرة. ابدأ جولة واضغط Next Step لمتابعة الهدف.";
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
  const caption = i => team ? `نقاط الدور · <bdi>${score(team.totals[i])}</bdi>` : "في انتظار التنفيذ";
  const left = pod("ROBO · PAYLOAD",arabic[payload],caption(0),!priority&&!idle,false,
    conflict&&!priority?"surprised":payload==="IDLE"?"neutral":"happy");
  const right = pod("VOLT · POWER",arabic[power],caption(1),priority,true,
    battery<=2?"concerned":priority?"happy":"neutral");
  const reason = conflict ? (battery<=2 ?
    "الطلبين متعارضين. البطارية ٢ أو أقل، فالشحن له الأولوية." :
    "الطلبين متعارضين. البطارية فوق ٢، فطلب المهام له الأولوية.") :
    idle ? "الاتنين اختاروا الانتظار. الانتظار بيستهلك طاقة." :
    priority ? "روبو اختار الانتظار فالقمر يقدر ينفّذ طلب الشحن." :
    "فولت ما طلبش شحن، فالقمر يقدر ينفّذ طلب روبو.";
  return [left,right,conflict?"⚡":"+",reason];
}

function hierarchy(plan,action,team){
  const left = pod("NOVA · MANAGER",goalName[plan.goal],
    `الهدف · خطوة ${plan.step} من 3`,!!plan.reason,false,plan.reason?"surprised":"neutral");
  const right = pod("ROBO · WORKER",arabic[action],"تنفيذ خطوة واحدة",true,true,"happy");
  const intro = plan.reason==="initial" ? "نوفا اختارت أول هدف." :
    plan.reason ? (plan.previous===plan.goal?"نوفا جدّدت نفس الهدف.":"نوفا غيّرت الهدف.") :
    "روبو بيكمّل نفس الهدف.";
  const end = {terminal:"المهمة انتهت.",charged:"البطارية وصلت لـ٥ أو أكتر، فهدف الطاقة انتهى.",
    limit:"خلصت ٣ خطوات، ونوفا هتختار تاني."};
  return [left,right,"➜",intro+" "+(end[team?.end]||
    (plan.goal==="Energy"?"المنفّذ بياخد حافز على زيادة الطاقة.":"التصوير والإرسال لهم حافز إضافي."))];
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
    <div class="route"><b>${executed?"اتنفّذ":"القرار القادم"} · ${arabic[action]}</b><span>${stats}</span></div>
    <div class="reason" dir="rtl">${reason}</div>`;
  if(!s.terminated) return;
  const ref=frame.reference;
  const comparison=ref ? `${ref.mode==="flat"?"الوكيل المباشر (Flat)":"الاختيار العشوائي"} بنفس الظروف وصل لـ <bdi>${score(ref.reward)}</bdi> نقطة في ${ref.steps} خطوة (${ref.success?"نجح":"لم ينجح"}).` :
    "غيّرت الظروف يدويًا، فاتلغت المقارنة عشان تكون عادلة.";
  result.hidden=false;
  result.innerHTML=`<b>${mode==="crew"?"فريق الروبوتات":"المدير والمنفّذ"} · <bdi>${score(s.total_reward)}</bdi> نقطة</b>
    <div>${comparison}</div>${mode==="crew"?`<div>نقاط الأدوار بالحوافز منفصلة عن نتيجة القمر. روبو <bdi>${score(t.team.totals[0])}</bdi> وفولت <bdi>${score(t.team.totals[1])}</bdi>.</div>`:""}
    <small>دي نتيجة جولة واحدة. للمقارنة على 50 مهمة افتح Bonus Lab.</small>`;
}
