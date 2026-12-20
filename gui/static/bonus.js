const $ = id => document.getElementById(id);
const form = document.querySelector("form");
const experiments = {
  online: ["هل استمرار التعلّم بيساعد لما الجو يصعب؟",
    "الاتنين بدأوا بنفس التدريب. بعد أول 10 مهمات، احتمال السحب زاد من 20% لـ50% وانقطاع الاتصال من 10% لـ25%. الأول بيحدّث تقديره لقيمة كل قرار، والتاني بيفضل على اللي اتعلّمه في التدريب.",
    "المتعلّم (Online)", "الثابت (Frozen)"],
  crew: ["هل التعاون بين وكيلين أحسن من الاختيار العشوائي؟",
    "وكيل بيطلب التصوير أو الإرسال، ووكيل تاني بيطلب الشحن. الاتنين بيتشاركوا قمر واحد. لو الطلبين اتعارضوا، الشحن له الأولوية لما البطارية تكون 2 أو أقل. بنقارنهم بقمر بيختار عشوائيًا من الأفعال المتاحة.",
    "الفريق (Crew)", "العشوائي (Random)"],
  adaptive: ["هل الصعوبة بتتغير مع أداء القمر؟",
    "نفس الوكيل بيلعب في بيئتين. واحدة ثابتة عند المستوى 2، والتانية بتراجع متوسط النقاط ونسبة النجاح كل 10 مهمات. كل مستوى إضافي بيزوّد احتمال السحب 10 نقاط مئوية والانقطاع 5. هنا بنراقب تغيّر الصعوبة حتى لو النقاط ما زادتش.",
    "الوكيل في البيئة المتغيّرة (Adaptive)", "الوكيل في البيئة الثابتة (Fixed)"],
  hierarchy: ["هل تحديد هدف قبل كل مجموعة قرارات بيفرق؟",
    "في النظام الهرمي، المدير بيختار جمع البيانات أو توفير الطاقة لمدة تصل لـ3 خطوات، والمنفّذ بيختار الفعل. في النظام المباشر وكيل واحد بيختار الفعل من غير مدير.",
    "الهرمي (Hierarchical)", "المباشر (Flat)"]
};
const actions = {IDLE:"انتظار", CAPTURE:"تصوير", TRANSMIT:"إرسال", RECHARGE:"شحن"};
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
  $("status").textContent = "اضغط «شغّل المقارنة» لتجربة 50 مهمة لكل طرف.";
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
  const points = gap === 0 ? "الاتنين حققوا نفس متوسط النقاط" :
    `${names[gap>0?0:1]} حقق متوسط أعلى بفارق ${number(Math.abs(gap))} نقطة لكل مهمة`;
  const wins = counts[0]===counts[1] ? `الاتنين نجحوا في نفس العدد، ${counts[0]} من 50.` :
    `${names[counts[0]>counts[1]?0:1]} نجح في عدد أكبر بفارق ${Math.abs(counts[0]-counts[1])} من أصل 50.`;
  const levels = rows[0].windows.map(w=>w[1]);
  const adaptive = kind==="adaptive" ? `<p>${new Set(levels).size>1?"الصعوبة اتغيّرت فعلًا":"الصعوبة فضلت ثابتة في التجربة دي"}. ترتيب المستويات كل 10 مهمات ${number(levels.join(" → "))}.</p>` : "";
  return `<article class="lead"><small>الخلاصة في التجربة دي</small>${adaptive}<h2>${points}.</h2>${wins}</article>
    <div class="grid">
    ${metric("متوسط النقاط · Reward",rows.map(r=>number(r.reward)),
      "الإرسال الناجح بيضيف نقاط. الوقت وضياع الطلبات ونفاد البطارية بيخصموا نقاط. السالب معناه إن الخصومات كانت أكبر من المكافآت.")}
    ${metric("المهمات الناجحة · Success",rows.map(r=>`${r.success/2} من 50 (${r.success}%)`),
      "النجاح محتاج القمر يكمّل ببطارية شغّالة ويسلّم 60% على الأقل من إجمالي أولوية الطلبات. ممكن يجمع نقاط من غير ما يوصل للشرط ده.")}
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
    const marker = kind==="online" && i===1 ? '<div class="mark">من المهمة 11 زادت السحب والأعطال ↓</div>' : "";
    const bars = pair.map((v,j)=>`<div class="bar ${j?"second":""}" style="left:${zero+Math.min(0,v)*scale}%;width:${Math.abs(v)*scale}%"></div>`).join("");
    return `${marker}<div class="group"><bdi dir="ltr">${10*i+1}–${10*i+10}</bdi>
      <div class="values" dir="ltr"><div class="track" style="--zero:${zero}%">${bars}</div>
      <div>${pair.map((v,j)=>`<b style="display:block" class="${colors[j]}"><span hidden>${names[j]}</span>${v}${unit}</b>`).join("")}</div></div></div>`;
  }).join("");
  const first = pairs.findIndex(([a,b])=>a!==b);
  $("reading").innerHTML = (field===2?"الخط العمودي هو الصفر. يمينه نقاط موجبة وشماله نقاط سالبة. ":"") +
    (first<0?"القيم متساوية في كل المجموعات.":`أول فرق ظهر في المهمات ${number(10*first+1+"–"+(10*first+10))}. ${names[0]} سجّل ${number(pairs[first][0]+unit)} مقابل ${number(pairs[first][1]+unit)} لـ${names[1]}.`);
}

function example(){
  const {difference,mission} = rows[0];
  const cards = rows.map((r,i)=>{
    const step = r.trace[(difference||1)-1];
    const last = r.trace.at(-1);
    const end = last[3]===0?"نفدت البطارية":r.example_success?"نجحت المهمة":"اكتملت الخطوات من غير تحقيق شرط النجاح";
    return `<div><b class="${colors[i]}">${names[i]}</b><br>${actions[step[2]]} ← البطارية بعد القرار ${step[3]} من 6<br>${end} · ${number(r.example_reward)} نقطة</div>`;
  });
  return `<article><small>مثال واحد من الـ50 مهمة</small>
    <h2>${difference?`المهمة ${mission} · أول اختلاف في القرار عند الخطوة ${difference}`: "الأفعال متطابقة في المهمات المقارَنة"}</h2>
    <div class="grid">${cards.join("")}</div>
    <small>${difference?rows[0].example_reward===rows[1].example_reward?"اختلف القرار وتساوى مجموع النقاط.":"اخترنا أول مهمة اختلفت فيها القرارات ومجموع النقاط.":"بنعرض أول خطوة في المهمة "+mission+"."}
    ${kind==="online"?"المثال من بعد تغيّر الظروف.":""} النقاط المعروضة للمهمة كلها.</small></article>`;
}
function details(){
  const tables = rows.map((r,j)=>{
    const body = r.trace.map(([t,d,a,b,v])=>`<tr class="${t===r.difference?"highlight":""}"><td>${t}</td><td dir="ltr">${d}</td><td>${actions[a]}</td><td>${b}</td><td>${number(v)}</td></tr>`).join("");
    return `<h3 class="${colors[j]}">${names[j]}</h3><div class="scroll"><table><tr><th>الخطوة</th><th>القرار</th><th>الفعل</th><th>البطارية</th><th>نقاط الخطوة</th></tr>${body}</table></div>`;
  });
  return `<details><summary>سجل قرارات المهمة ${rows[0].mission} · Decision log</summary>
    <p>${({crew:"طلبات الفريق بالترتيب هي طلب المهام ثم طلب الطاقة.",hierarchy:"Science لجمع البيانات وEnergy للطاقة. الرقم يوضح الخطوة داخل الهدف."})[kind]||"Direct يعني اختيار الفعل مباشرة."}</p>${tables.join("")}</details>
    <details><summary>تفاصيل التدريب والاختبار</summary>
    <p>كل وكيل متعلّم اتدرّب على 200 مهمة. كل رقم هنا هو متوسط النقاط لـ25 مهمة تدريب متتالية، من اليسار لليمين. الاختبار استخدم 50 مهمة جديدة بأرقام من ${+$("seed").value+200} إلى ${+$("seed").value+249}.</p>
    ${rows.map((r,i)=>`<b>${names[i]}</b><p dir="ltr">${r.curve.join(" · ")||"اختيار عشوائي بدون تدريب"}</p>`).join("")}
    ${kind==="crew"?`متوسط المكافأة الخاصة بوكيل المهام ${number(rows[0].agents[0])} ووكيل الطاقة ${number(rows[0].agents[1])}.`:""}
    ${kind==="adaptive"?"الصعوبة بتزيد لو المتوسط 20 أو أعلى والنجاح 50% أو أكتر، وبتقل لو المتوسط سالب أو النجاح أقل من 30%.":" "}
    </details>`;
}
form.onsubmit = async e=>{
  e.preventDefault();
  reset();
  for(const el of form.elements) el.disabled=true;
  $("status").textContent="بنقارن الأداء على 50 مهمة لكل طرف…";
  try{
    const response=await fetch("/api/bonus/experiment?kind="+kind+"&seed="+$("seed").value);
    if(!response.ok) throw Error();
    rows=await response.json();
    $("results").innerHTML=conclusion()+example()+`
      <article><div class="toolbar"><h2>إيه اللي اتغيّر كل 10 مهمات؟</h2>
      <select id="measure" aria-label="المقياس"><option value="2">متوسط النقاط</option><option value="3">نسبة النجاح</option><option value="1">مستوى الصعوبة</option></select></div>
      <div class="legend"><b class="mint">━ فوق · ${names[0]}</b><b class="gold">┅ تحت · ${names[1]}</b></div>
      <div id="plot"></div><p id="reading" aria-live="polite"></p></article>`+details();
    $("measure").value=kind==="adaptive"?"1":"2";
    $("measure").onchange=chart;
    chart();
    $("status").textContent="";
  }catch{
    $("results").replaceChildren();
    $("status").textContent="تعذّر عرض المقارنة. أعد تشغيل السيرفر وحدّث الصفحة.";
  }finally{
    for(const el of form.elements) el.disabled=false;
  }
};
