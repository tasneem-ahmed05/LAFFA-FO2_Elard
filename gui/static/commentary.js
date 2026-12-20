// Arabic voice clips are local. Only committed transitions drive the narrator.
const el = id => document.getElementById(id);
const clips = new Map();
let context, master, token = 0, release, previousAction;
const sources = new Set();

export function unlockSound(){
    try {
        if (!context) {
            context = new AudioContext();
            master = context.createGain();
            master.connect(context.destination);
            master.gain.value = el("mix").value / 100;
        }
        context.resume().catch(unavailable);
    } catch { unavailable(); }
}

function unavailable(){
    el("speaking").textContent = "Check browser audio";
}

export function stopSound(){
    token++;
    for (const src of sources) src.stop();
    sources.clear();
    release?.();
    release = null;
    document.body.classList.remove("speaking");
    el("speaking").textContent = "Standby";
}

function track(src){
    sources.add(src);
    src.onended = () => sources.delete(src);
}

function effect(notes){
    if (!el("effects").checked) return;
    notes.forEach((frequency,i)=>{
        const osc = context.createOscillator();
        const gain = context.createGain();
        const t = context.currentTime + i*.095;
        osc.type = "triangle";
        osc.frequency.setValueAtTime(frequency,t);
        osc.frequency.exponentialRampToValueAtTime(frequency*1.08,t+.09);
        gain.gain.setValueAtTime(0,t);
        gain.gain.linearRampToValueAtTime(.17,t+.012);
        gain.gain.exponentialRampToValueAtTime(.0001,t+.22);
        osc.connect(gain).connect(master);
        track(osc);
        osc.start(t);
        osc.stop(t+.24);
    });
}

function clip(name){
    if(!clips.has(name)){
        clips.set(name,fetch("/static/assets/commentary/"+name+".mp3")
            .then(r=>r.arrayBuffer()).then(bytes=>context.decodeAudioData(bytes))
            .catch(error=>{ clips.delete(name); throw error; }));
    }
    return clips.get(name);
}

async function announce(words, notes){
    stopSound();
    if (!context || !master || !+el("mix").value) return;
    const id = token;
    try {
        effect(notes);
        if (!el("narration").checked || !words.length) return;
        const cancelled = new Promise(resolve=>{release=resolve;});
        const buffers = await Promise.race([Promise.all(words.map(clip)),cancelled]);
        if(id!==token || !buffers) return;
        let time = context.currentTime + .12;
        let last;
        for(const buffer of buffers){
            last=context.createBufferSource();
            last.buffer=buffer;
            last.connect(master);
            track(last);
            last.start(time);
            time+=buffer.duration+.08;
        }
        el("speaking").textContent="On air";
        document.body.classList.add("speaking");
        const duration=(time-context.currentTime)*1000;
        let timer;
        await Promise.race([cancelled,new Promise(resolve=>{
            last.addEventListener("ended",resolve,{once:true});
            timer=setTimeout(resolve,duration+700);
        })]);
        clearTimeout(timer);
        if(id===token) stopSound();
    } catch {
        if(id===token){ stopSound(); unavailable(); }
    }
}

export function intro(mode){
    previousAction=null;
    return announce([mode],[392,523,784]);
}

export function commentary(frame, previous){
    const t=frame.transition;
    const s=frame.snapshot;
    if(t.operation) return [t.operation==="force_outage"?"outage":"emergency"];
    const plan=t.executed_decision.plan;
    const action=t.executed_action.name;
    const words=[];
    if(plan.goal){
        if(plan.reason) words.push(plan.previous===plan.goal?"renew":plan.goal.toLowerCase());
        words.push(action.toLowerCase());
        if(t.team.end==="charged" || t.team.end==="limit") words.push(t.team.end);
    } else if(plan.conflict && action==="RECHARGE"){
        words.push(plan.payload==="CAPTURE"?"critical":"urgent");
    } else {
        if(plan.conflict) words.push("priority");
        words.push(({IDLE:"both",RECHARGE:"volt"})[action] || action.toLowerCase());
    }
    if(s.terminated) words.push(s.metrics.success?"win":s.battery===0?"empty":"loss");
    else if(s.battery<=2 && t.pre_snapshot.battery>2) words.push("low");
    else if(previous==="IDLE" && action==="IDLE" && words.length===1) words[0]="wait";
    return words;
}

export function narrate(frame){
    const action=frame.transition.executed_action?.name;
    const words=commentary(frame,previousAction);
    previousAction=action;
    const notes={IDLE:[330],CAPTURE:[880,1320],TRANSMIT:[523,784,1047],RECHARGE:[392,494,587]};
    const s=frame.snapshot;
    return announce(words,s.terminated?(s.metrics.success?[523,659,784,1047]:[392,294,196]):
        notes[action] || [440,220,440]);
}

el("mix").oninput=()=>{
    if(master) master.gain.setTargetAtTime(el("mix").value/100,context.currentTime,.02);
    if(!+el("mix").value) stopSound();
};
el("narration").onchange=stopSound;
el("test-audio").onclick=()=>{
    unlockSound();
    announce(["science","capture"],[523,784]);
};
