const panel = document.createElement("dialog");
panel.style.cssText = "width:min(420px,92vw);padding:24px;background:#0c1929;color:white;border:1px solid #527689;border-radius:18px";
panel.innerHTML = `<button style="float:right" id="voice-close">Close</button>
<h2>Voice control</h2>
<p>Record Start, Stop and Reset three times each. Speak after “Listening”. Your samples stay in this tab and are processed by the local server.</p>
<p id="voice-status" role="status">Microphone off</p>
<button id="record-word" style="background:#95eedc;color:#032330;padding:12px;border-radius:8px"></button>
<button id="forget">Clear samples</button>`;
document.body.append(panel);
const el = id => document.getElementById(id);
const words = ["Start","Stop","Reset"];
const samples = [];
const record = el("record-word");
const status = el("voice-status");
function refresh(){
    record.textContent = samples.length === 9 ? "Speak command" :
        "Record " + words[Math.floor(samples.length/3)] + " · " + (samples.length%3+1) + "/3";
}
refresh();
el("voice-open").onclick = () => {
    if (samples.length < 9) el("pause").click();
    panel.showModal();
};
el("voice-close").onclick = () => panel.close();
el("forget").onclick = () => {
    samples.length = 0;
    status.textContent = "Samples cleared";
    refresh();
};
panel.addEventListener("keydown", e => e.stopPropagation());
let generation = 0;
let stream;
function stopMic(){
    stream?.getTracks().forEach(track => track.stop());
}
panel.onclose = () => {
    generation++;
    stopMic();
    status.textContent = "Microphone off";
};
async function capture(token){
    const context = new AudioContext({sampleRate:16000});
    try {
        await context.resume();
        stream = await navigator.mediaDevices.getUserMedia({audio:true});
        if(token !== generation) return;
        const source = context.createMediaStreamSource(stream);
        const node = context.createScriptProcessor(1024,1,1);
        const audio = [];
        node.onaudioprocess = e => audio.push(...e.inputBuffer.getChannelData(0));
        source.connect(node);
        node.connect(context.destination);
        status.textContent = "Listening…";
        await new Promise(resolve => setTimeout(resolve,1600));
        return audio.slice(0,25600);
    } finally {
        stopMic();
        await context.close();
    }
}
record.onclick = async () => {
    const token = generation;
    record.disabled = el("forget").disabled = true;
    try {
        status.textContent = "Waiting for microphone…";
        const query = await capture(token);
        if(token !== generation) return;
        const response = await fetch("/api/bonus/voice",{
            method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({samples:samples.length===9?samples:[],query})
        });
        const result = await response.json();
        if(token !== generation) return;
        if(!response.ok) throw Error(typeof result.detail==="string"?result.detail:"Check recording");
        if(samples.length<9){
            samples.push(query);
            status.textContent = samples.length===9?"Ready. Say Start, Stop or Reset.":"Sample saved";
            refresh();
            return;
        }
        const word = result.command;
        if(!word) throw Error("Unclear command. Please repeat.");
        const button = el({Start:"play",Stop:"pause",Reset:"reset"}[word]);
        if(button.disabled || el("live-ui").hidden) throw Error(word+" unavailable right now");
        button.click();
        status.textContent = word+" received";
        if(window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(
            {Start:"Starting mission",Stop:"Paused",Reset:"Restarting mission"}[word]));
        if(word==="Reset") panel.close();
    } catch(e){
        if(token===generation) status.textContent=e.message;
    } finally {
        record.disabled=el("forget").disabled=false;
        refresh();
    }
};
