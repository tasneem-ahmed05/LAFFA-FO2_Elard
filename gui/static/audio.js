// Original procedural soundscape. Audio is presentation only, never a simulation clock.
import {challengeEvents} from './live.js';
import {operationRecord} from './operations.js';
import {captureRecord} from './mission.js';
import {transitionPlan} from './scene/transition.js';

export class MissionAudio {
  constructor(onChange = () => {}) {
    this.onChange = onChange;
    this.volume = .55;
    this.voices = new Set(); this.cues = new Set(); this.activeCapture = null; this.activeOperation=null;
    this.muted = false;
    this.context = null;
    this.lastEvent = null;
    this.mode = 'menu';
  }
  async unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return false;
        this.context = new Audio();
        const ctx = this.context;
        this.master = ctx.createGain(); this.master.gain.value = 0;
        // A soft dynamics stage leaves room for layered, noticeable effects.
        const compressor=ctx.createDynamicsCompressor();compressor.threshold.value=-16;compressor.knee.value=16;compressor.ratio.value=4;compressor.attack.value=.005;compressor.release.value=.25;
        this.master.connect(compressor).connect(ctx.destination);
        this.fx=ctx.createGain();this.fx.gain.value=1.25;this.fx.connect(this.master);
        const reverb=ctx.createConvolver(),wet=ctx.createGain();wet.gain.value=.22;
        const impulse=ctx.createBuffer(2,Math.floor(ctx.sampleRate*1.5),ctx.sampleRate);let impulseSeed=829;
        for(let c=0;c<2;c++){const data=impulse.getChannelData(c);for(let i=0;i<data.length;i++){impulseSeed=(impulseSeed*1664525+1013904223)>>>0;data[i]=(impulseSeed/4294967296*2-1)*Math.pow(1-i/data.length,3)*.55;}}
        reverb.buffer=impulse;this.fx.connect(reverb).connect(wet).connect(this.master);
        this.bed = ctx.createGain(); this.bed.gain.value = .12;
        this.bed.connect(this.master);
        // Quiet harmonic drone, not sampled music or a claim of sound in space.
        for (const [frequency, level] of [[55,.16],[82.41,.10],[110,.09],[164.81,.06],[220,.045],[329.63,.025]]) {
          const osc = ctx.createOscillator(), gain = ctx.createGain();
          osc.frequency.value = frequency; gain.gain.value = level;
          const pan=ctx.createStereoPanner();pan.pan.value=frequency%3>1?.45:-.45;
          osc.connect(gain).connect(pan).connect(this.bed); osc.start();
          const drift = ctx.createOscillator(), depth = ctx.createGain();
          drift.frequency.value = .06 + frequency / 4000; depth.gain.value = 1.8;
          drift.connect(depth).connect(osc.detune); drift.start();
        }
        const buffer = ctx.createBuffer(1, ctx.sampleRate * 6, ctx.sampleRate);
        const samples = buffer.getChannelData(0); let value = 0, seed = 37;
        for (let i = 0; i < samples.length; i++) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          value = (value + (seed / 4294967296 * 2 - 1) * .02) / 1.02;
          samples[i] = value * .15;
        }
        const noise = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
        noise.buffer = buffer; noise.loop = true; filter.type = 'lowpass'; filter.frequency.value = 350;
        noise.connect(filter).connect(this.bed); noise.start();
      }
      if (!document.hidden) await this.context.resume();
      this.apply(); this.setMode(this.mode); this.onChange();
      return this.context.state === 'running';
    } catch { this.onChange(); return false; }
  }
  apply() {
    if (!this.context) return;
    this.master.gain.setTargetAtTime(this.muted || document.hidden ? 0 : this.volume, this.context.currentTime, .2);
  }
  setVolume(value) { this.volume = Math.min(1, Math.max(0, value)); this.apply(); this.onChange(); }
  async toggle() {
    if (!this.context) { this.muted = false; await this.unlock(); }
    else { this.muted = !this.muted; if (!this.muted) await this.unlock(); }
    this.apply(); this.onChange();
  }
  setMode(mode) {
    this.mode = mode;
    if (this.context) this.bed.gain.setTargetAtTime(mode === 'intro' ? .34 : mode === 'live' ? .25 : mode==='ending'||mode==='results'?.08:.22, this.context.currentTime, 1.2);
  }
  available() { return this.context && !this.muted && !document.hidden && this.context.state==='running'; }
  voice(source, gain, end, nodes=[]) {
    this.voices.add(source);source.stop(end);
    source.onended=()=>{this.voices.delete(source);source.disconnect();gain.disconnect();nodes.forEach(n=>n.disconnect());};
  }
  tone(frequency, offset=0, duration=.55, level=.22, finish=frequency, type='sine') {
    if(!this.available())return;
    const ctx=this.context,time=ctx.currentTime+offset,osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.type=type;osc.frequency.setValueAtTime(frequency,time);osc.frequency.exponentialRampToValueAtTime(finish,time+duration);
    gain.gain.setValueAtTime(0,time);gain.gain.linearRampToValueAtTime(level,time+.025);gain.gain.exponentialRampToValueAtTime(.0001,time+duration);
    osc.connect(gain).connect(this.fx);osc.start(time);this.voice(osc,gain,time+duration+.03);
  }
  air(duration=.7, level=.2, start=600, end=2600, offset=0) {
    if(!this.available())return;
    const ctx=this.context,time=ctx.currentTime+offset,source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();
    const buffer=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*duration),ctx.sampleRate),data=buffer.getChannelData(0);let seed=7919;
    for(let i=0;i<data.length;i++){seed=(seed*1664525+1013904223)>>>0;data[i]=seed/4294967296*2-1;}
    source.buffer=buffer;filter.type='bandpass';filter.Q.value=.8;filter.frequency.setValueAtTime(start,time);filter.frequency.exponentialRampToValueAtTime(end,time+duration);
    gain.gain.setValueAtTime(0,time);gain.gain.linearRampToValueAtTime(level,time+duration*.2);gain.gain.exponentialRampToValueAtTime(.0001,time+duration);
    source.connect(filter).connect(gain).connect(this.fx);source.start(time);this.voice(source,gain,time+duration+.02,[filter]);
  }
  once(key,fn) {
    if(this.cues.has(key))return;this.cues.add(key);
    if(this.cues.size>300)this.cues.delete(this.cues.values().next().value);
    fn();
  }
  transition(frame) {
    const key=`${frame.session_id}:${frame.revision}`;
    if(key===this.lastEvent)return;this.lastEvent=key;
    const plan=transitionPlan(frame);this.activeCapture=captureRecord(frame)?key:null;this.activeOperation=operationRecord(frame)?key:null;
    if(!plan)return;
    if(!plan.success){if(plan.reasons.includes('cloud cover blocks imaging')){this.air(.6,.32,1900,280);this.tone(174,0,.65,.23,130);}else this.tone(130,0,.4,.16);return;}
    if(this.activeCapture){
      this.tone(660,0,.65,.15,740);this.tone(110,0,1.2,.21,165);this.air(1.1,.3,350,1800);
    }
    if(this.activeOperation&&plan.effect==='TRANSMIT'){this.tone(440,0,.45,.18);this.tone(660,.12,.6,.14);this.tone(880,.24,.85,.12);}
    if(this.activeOperation&&plan.effect==='RECHARGE'){this.tone(220,0,1.15,.2,330);this.tone(110,0,1.4,.17);this.air(.9,.13,300,900);}
  }
  progress(frame,p) {
    const key=`${frame.session_id}:${frame.revision}`;
    const operation=operationRecord(frame);
    if(this.activeOperation===key&&operation){
      if(operation.kind==='charge'){
        if(p>=.16)this.once(key+':absorb',()=>{this.air(1.6,.24,420,1800);this.tone(165,0,1.7,.23,330);this.tone(330,.12,1.2,.12,495);});
        if(p>=.8)this.once(key+':restored',()=>{this.tone(220,0,1.1,.25);this.tone(330,.06,1.25,.20);this.tone(440,.12,1.3,.14);this.air(.4,.12,1200,400);});
      }else{
        if(p>=.16)this.once(key+':send',()=>{this.air(1.6,.35,600,2400);this.tone(147,0,1.5,.22,294);this.tone(587,.1,1,.12,880);});
        if(p>=.58)this.once(key+':receive',()=>{this.air(.7,.32,1600,450);this.tone(98,0,.9,.3,73.4);this.tone(392,.1,1,.18);});
        if(p>=.72)this.once(key+':delivered',()=>{this.tone(261.63,0,1.4,.27);this.tone(523.25,.06,1.4,.22);this.tone(659.25,.12,1.5,.17);this.tone(783.99,.2,1.6,.13);this.air(.5,.18,1800,700);});
      }
    }
    if(this.activeCapture!==key)return;
    const record=captureRecord(frame);if(!record)return;
    if(p>=.58)this.once(key+':shutter',()=>{
      // Soft mechanical transient + deep body + a short optical resonance.
      this.air(.16,.85,3800,900);this.tone(95,0,.45,.5,48);this.tone(190,.01,.4,.25,130);this.tone(1320,.015,.24,.2,880);this.air(.5,.18,1500,450,.05);
    });
    if(p>=.76&&record.stored)this.once(key+':saved',()=>{
      this.tone(261.63,0,1.2,.27);this.tone(392,.07,1.3,.21);this.tone(523.25,.14,1.4,.16);this.tone(1046.5,.2,.8,.09);this.air(.55,.12,900,2400);
    });
  }
  settle(frame) {
    const key=`${frame.session_id}:${frame.revision}`,state=frame.snapshot;
    const important=challengeEvents(frame)[0];
    if(important)this.once(key+':condition',()=>{
      // One prioritized condition cue per frame; never stack a chorus of warnings.
      switch(important.kind){
        case 'emergency':this.air(.8,.30,280,2200);this.tone(196,0,.9,.28);this.tone(293.66,.12,1.1,.22);this.tone(440,.28,1.2,.17);break;
        case 'outage':this.air(.22,.38,3200,650);this.air(.25,.25,2100,300,.24);this.tone(185,0,.85,.25,92.5);break;
        case 'recovery':this.tone(293.66,0,.85,.23);this.tone(440,.12,1.1,.19);this.tone(587.33,.24,1.25,.14);this.air(.65,.14,700,1900);break;
        case 'low':this.tone(146.83,0,.65,.28);this.tone(146.83,.38,.7,.23);this.tone(73.42,0,1,.18);break;
        case 'expired':this.tone(164.81,0,.8,.26,146.83);this.tone(110,.18,1.1,.20);this.air(.65,.17,1100,220);break;
        case 'cloud':this.air(.9,.19,1800,400);this.tone(220,0,.8,.14,196);break;
        case 'clear':this.air(.65,.1,550,1600);this.tone(329.63,0,.7,.12);break;
      }
    });
    else if(state.events.some(e=>e.type==='mission_arrived'))this.once(key+':arrival',()=>{this.air(.9,.28,250,2100);this.tone(174.61,0,1,.26);this.tone(261.63,.12,1.1,.2);this.tone(349.23,.24,1.3,.16);});
    this.activeCapture=null;this.activeOperation=null;
  }
  ending(frame){
    if(!frame.snapshot.terminated)return;
    const key=`${frame.session_id}:${frame.revision}:ending`;
    this.once(key,()=>{
      this.cancelEffects();const success=frame.snapshot.metrics.success,depleted=frame.snapshot.termination_reason==='battery_depleted';
      if(this.context)this.bed.gain.setTargetAtTime(depleted?.018:.08,this.context.currentTime,1.4);
      if(success){this.tone(130.81,0,3,.25);this.tone(261.63,.15,2.7,.23);this.tone(392,.45,2.7,.2);this.tone(523.25,.8,2.8,.17);this.tone(659.25,1.15,2.5,.13);this.air(1.8,.16,500,1700);}
      else if(depleted){this.tone(165,0,2.8,.28,41.25);this.tone(110,.2,2.6,.18,35);this.air(1.6,.22,1200,120);}
      else{this.tone(146.83,0,2.6,.24);this.tone(220,.25,2.7,.18);this.tone(293.66,.6,2.8,.13);this.air(1.2,.12,900,300);}
    });
  }
  cancelEffects() {
    this.activeCapture=null;this.activeOperation=null;
    for(const source of this.voices){try{source.stop();}catch{/* Already ended. */}}
    this.voices.clear();
  }
  visibility() { if(document.hidden)this.cancelEffects(); this.apply(); }
  dispose() { this.cancelEffects();this.context?.close().catch(() => {}); }
}
