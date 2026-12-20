const $ = id => document.getElementById(id);
const form = document.querySelector("form");
const experiments = {
  online: ["Does learning during flight help when conditions get worse?",
    "Both agents start with the same training. After the first 10 missions, cloud probability rises from 20% to 50% and outage probability from 10% to 25%. The online agent keeps updating its action values while the frozen agent keeps its original values.",
    "Online agent", "Frozen agent"],
  crew: ["Can two robots working together beat random choices?",
    "Robo requests capture or transmission and Volt requests charging. They share one satellite. When requests conflict, charging takes priority at a battery level of 2 or less. The other satellite chooses randomly among valid actions.",
    "Robot team", "Random agent"],
  adaptive: ["Does difficulty respond to performance?",
    "The same agent flies in two environments. One stays at level 2, while the other checks average reward and success every 10 missions. Each level raises cloud probability by 10 percentage points and outage probability by 5. Watch how difficulty changes even when scores do not improve.",
    "Adaptive environment", "Fixed environment"],
  hierarchy: ["Does choosing a goal first help?",
    "The manager chooses data collection or energy recovery for up to 3 steps and the worker selects each action. The flat agent selects actions directly.",
    "Hierarchical agent", "Flat agent"]
};
const actions = {IDLE:"Wait", CAPTURE:"Capture", TRANSMIT:"Transmit", RECHARGE:"Recharge"};
const number = n => `<bdi dir="ltr">${n}</bdi>`;
const colors = ["mint","gold"];
let kind, names, rows;
function reset(){
  kind = $("kind").value;
  const [question,intro,...labels] = experiments[kind];
  names = labels;
  $("question").textContent = question;
  $("intro").textContent = intro;
  $("results").replaceChildren();
  $("status").textContent = "Select “Run comparison” to test 50 missions per side.";
}
const requested = new URLSearchParams(location.search).get("mode");
if (Object.hasOwn(experiments,requested)) $("kind").value = requested;
form.oninput = reset;
reset();

function metric(title, values, help){
  return `<article><h2>${title}</h2>${values.map((v,i)=>
    `<div class="row"><b class="${colors[i]}">${names[i]}</b><strong>${v}</strong></div>`
  ).join("")}<small>${help}</small></article>`;
}
function conclusion(){
  const [a,b] = rows;
  const gap = +(a.reward-b.reward).toFixed(2);
  const counts = rows.map(r=>r.success/2);
  const points = gap === 0 ? "Both sides earned the same average reward" :
    `${names[gap>0?0:1]} averaged an extra ${number(Math.abs(gap))} points per mission`;
  const wins = counts[0]===counts[1] ? `Both succeeded in ${counts[0]} of 50.` :
    `${names[counts[0]>counts[1]?0:1]} had more successes, with a lead of ${Math.abs(counts[0]-counts[1])} out of 50.`;
  const levels = rows[0].windows.map(w=>w[1]);
  const adaptive = kind==="adaptive" ? `<p>${new Set(levels).size>1?"Difficulty changed":"Difficulty stayed constant in this run"}. Levels across blocks of 10 missions ${number(levels.join(" → "))}.</p>` : "";
  return `<article class="lead"><small>This run</small>${adaptive}<h2>${points}.</h2>${wins}</article>
    <div class="grid">
    ${metric("Average reward",rows.map(r=>number(r.reward)),
      "Transmitting data earns points. Time, missed requests and battery depletion cost points. A negative score means penalties exceeded rewards.")}
    ${metric("Successful missions",rows.map(r=>`${r.success/2} of 50 (${r.success}%)`),
      "To succeed, finish with power remaining and deliver at least 60% of the total request priority. A mission can earn points and still fall short.")}
    </div>`;
}

function chart(){
  const field = +$("measure").value;
  const pairs = rows[0].windows.map((w,i)=>rows.map(r=>r.windows[i][field]));
  const min = Math.min(0,...pairs.flat());
  const max = field===3?100:field===1?5:Math.max(0,...pairs.flat());
  const scale = 100/(max-min||1);
  const zero = -min*scale;
  const unit = field===3?"%":"";
  $("plot").innerHTML = pairs.map((pair,i)=>{
    const marker = kind==="online" && i===1 ? '<div class="mark">From mission 11 clouds and outages become more likely ↓</div>' : "";
    const bars = pair.map((v,j)=>`<div class="bar ${j?"second":""}" style="left:${zero+Math.min(0,v)*scale}%;width:${Math.abs(v)*scale}%"></div>`).join("");
    return `${marker}<div class="group"><bdi dir="ltr">${10*i+1}–${10*i+10}</bdi>
      <div class="values" dir="ltr"><div class="track" style="--zero:${zero}%">${bars}</div>
      <div>${pair.map((v,j)=>`<b style="display:block" class="${colors[j]}"><span hidden>${names[j]}</span>${v}${unit}</b>`).join("")}</div></div></div>`;
  }).join("");
  const first = pairs.findIndex(([a,b])=>a!==b);
  $("reading").innerHTML = (field===2?"The vertical line marks zero. Positive scores extend right and negative scores extend left. ":"") +
    (first<0?"Both sides matched in every block.":`The first difference appeared in missions ${number(10*first+1+"–"+(10*first+10))}. ${names[0]} recorded ${number(pairs[first][0]+unit)} versus ${number(pairs[first][1]+unit)} for ${names[1]}.`);
}

function example(){
  const {difference,mission} = rows[0];
  const cards = rows.map((r,i)=>{
    const step = r.trace[(difference||1)-1];
    const last = r.trace.at(-1);
    const end = last[3]===0?"Battery depleted":r.example_success?"Mission successful":"Finished below the success target";
    return `<div><b class="${colors[i]}">${names[i]}</b><br>${actions[step[2]]} → Battery after action ${step[3]} of 6<br>${end} · ${number(r.example_reward)} points</div>`;
  });
  return `<article><small>One example from 50 missions</small>
    <h2>${difference?`Mission ${mission} · First different action at step ${difference}`: "Both sides took the same actions throughout the comparison"}</h2>
    <div class="grid">${cards.join("")}</div>
    <small>${difference?rows[0].example_reward===rows[1].example_reward?"Different actions led to equal scores.":"This is the first mission with different actions and scores.":"Showing the first step of mission "+mission+"."}
    ${kind==="online"?"This example comes after the change in conditions.":""} Scores cover the entire mission.</small></article>`;
}
function details(){
  const tables = rows.map((r,j)=>{
    const body = r.trace.map(([t,d,a,b,v])=>`<tr class="${t===r.difference?"highlight":""}"><td>${t}</td><td dir="ltr">${d}</td><td>${actions[a]}</td><td>${b}</td><td>${number(v)}</td></tr>`).join("");
    return `<h3 class="${colors[j]}">${names[j]}</h3><div class="scroll"><table><tr><th>Step</th><th>Decision</th><th>Action</th><th>Battery</th><th>Step reward</th></tr>${body}</table></div>`;
  });
  return `<details><summary>Mission ${rows[0].mission} · Decision log</summary>
    <p>${({crew:"The first request comes from Payload and the second from Power.",hierarchy:"Science means collecting data and Energy means restoring power. The number shows the step within the goal."})[kind]||"Direct means choosing an action directly."}</p>${tables.join("")}</details>
    <details><summary>Training and test details</summary>
    <p>Each learning agent trained on 200 missions. Each value averages rewards over 25 consecutive training missions, from left to right. Testing used 50 new missions with seeds from ${+$("seed").value+200} to ${+$("seed").value+249}.</p>
    ${rows.map((r,i)=>`<b>${names[i]}</b><p dir="ltr">${r.curve.join(" · ")||"Random actions without training"}</p>`).join("")}
    ${kind==="crew"?`Mean role reward for Payload ${number(rows[0].agents[0])} and Power ${number(rows[0].agents[1])}.`:""}
    ${kind==="adaptive"?"Difficulty increases when average reward is 20 or higher and success is 50% or higher. It decreases when average reward is negative or success falls below 30%.":" "}
    </details>`;
}
form.onsubmit = async e=>{
  e.preventDefault();
  reset();
  for(const el of form.elements) el.disabled=true;
  $("status").textContent="Comparing 50 missions per side…";
  try{
    const response=await fetch("/api/bonus/experiment?kind="+kind+"&seed="+$("seed").value);
    if(!response.ok) throw Error();
    rows=await response.json();
    $("results").innerHTML=conclusion()+example()+`
      <article><div class="toolbar"><h2>What changed every 10 missions?</h2>
      <select id="measure" aria-label="Metric"><option value="2">Average reward</option><option value="3">Success rate</option><option value="1">Difficulty level</option></select></div>
      <div class="legend"><b class="mint">━ Top · ${names[0]}</b><b class="gold">┅ Bottom · ${names[1]}</b></div>
      <div id="plot"></div><p id="reading" aria-live="polite"></p></article>`+details();
    $("measure").value=kind==="adaptive"?"1":"2";
    $("measure").onchange=chart;
    chart();
    $("status").textContent="";
  }catch{
    $("results").replaceChildren();
    $("status").textContent="Could not display the comparison. Restart the server and refresh this page.";
  }finally{
    for(const el of form.elements) el.disabled=false;
  }
};
