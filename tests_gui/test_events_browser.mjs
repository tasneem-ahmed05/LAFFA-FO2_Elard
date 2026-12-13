// Full-speed operation review plus isolated REAL recorded environment frames for rare events.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{}),args:['--enable-unsafe-swiftshader']});
const base=process.env.ORBITMIND_URL||'http://127.0.0.1:8765',dir=process.env.SCREENSHOT_DIR;
const python=process.env.PYTHON|| (process.platform==='win32'?'.venv/Scripts/python.exe':'python3');
const fixtures=JSON.parse(execFileSync(python,['-B','-m','tests_gui.live_fixtures'],{encoding:'utf8',maxBuffer:8*1024*1024}));
const invalid=JSON.parse(await readFile(new URL('./fixtures/phase5_transitions.json',import.meta.url),'utf8')).invalid;
let checks=0;const errors=[];
async function check(name,fn){await fn();checks++;console.log('PASS '+name);}
async function picture(p,name){if(dir){await mkdir(dir,{recursive:true});await p.screenshot({path:path.join(dir,name+'.png')});}}
async function ready(p){await p.goto(base);await p.waitForFunction(()=>window.orbitmindReady,null,{timeout:60000});}
function watch(p){p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error'&&/THREE|shader|WebGL/.test(m.text()))errors.push(m.text());});}
try{
 let p=await browser.newPage({viewport:{width:1440,height:900}});watch(p);
 await p.addInitScript(()=>{const Native=window.AudioContext;window.AudioContext=class extends Native{createDynamicsCompressor(){const n=super.createDynamicsCompressor();window.meter=this.createAnalyser();window.meter.fftSize=2048;n.connect(window.meter);return n;}};});
 await ready(p);await p.click('#launch');await p.selectOption('#agent','q_learning');await p.click('#begin');await p.click('#skip-intro');await p.click('#pause');await p.waitForFunction(()=>!document.querySelector('#step').disabled,null,{timeout:90000});await p.click('#trail-toggle');await p.selectOption('#speed','0.5');
 let commands=0;p.on('request',r=>{if(r.url().endsWith('/commands'))commands++;});
 await p.evaluate(()=>{window.levels=[];window.audioTimer=setInterval(()=>{if(window.meter){const a=new Float32Array(window.meter.fftSize);window.meter.getFloatTimeDomainData(a);window.levels.push(Math.max(...a.map(Math.abs)));}},30);window.samples=[];window.sampleTimer=setInterval(()=>{const s=document.querySelector('#scene');window.samples.push({phase:s.dataset.operationPhase,radius:s.dataset.satelliteRadius,view:s.dataset.viewpoint,tick:s.dataset.tick,storage:document.querySelector('#live-storage').textContent,preview:document.querySelector('#preview-status').textContent,battery:document.querySelector('#live-battery').textContent});},30);});
 async function step(){const response=p.waitForResponse(r=>r.url().endsWith('/commands'));await p.click('#step');return(await response).json();}
 await check('Charging is a real positive battery delta, with a cinematic solar presentation',async()=>{
  const f=await step();assert.equal(f.transition.executed_action.name,'RECHARGE');assert.ok(f.snapshot.battery>f.transition.pre_snapshot.battery);
  await p.waitForFunction(()=>document.querySelector('#scene').dataset.operationPhase==='charging');await p.waitForTimeout(350);await picture(p,'charging');
  await p.waitForFunction(()=>!document.querySelector('#step').disabled,null,{timeout:90000});assert.equal(await p.locator('#live-battery').textContent(),Math.round(f.snapshot.battery/f.snapshot.battery_capacity*100)+'%');
 });
 while(Number(await p.locator('#scene').getAttribute('data-tick'))<5){await step();await p.waitForFunction(()=>!document.querySelector('#step').disabled,null,{timeout:90000});}
 const photo=await p.locator('#observation-preview').getAttribute('src'),mission=await p.locator('#onboard-record').getAttribute('data-mission-id');
 await check('Transmission, reception and delivery retain the actual observation and orbital satellite',async()=>{
  const f=await step();assert.equal(f.transition.executed_action.name,'TRANSMIT');assert.ok(f.snapshot.events.some(e=>e.type==='mission_delivered'&&String(e.mission_id)===mission));const count=commands;
  for(const phase of ['sending','receiving','delivered']){await p.waitForFunction(v=>document.querySelector('#scene').dataset.operationPhase===v,phase);await p.waitForTimeout(180);await picture(p,phase==='sending'?'transmission':phase==='receiving'?'ground-reception':'ground-delivery');}
  await p.waitForFunction(()=>!document.querySelector('#step').disabled,null,{timeout:90000});assert.equal(commands,count);assert.equal(await p.locator('#observation-preview').getAttribute('src'),photo);assert.equal(await p.locator('#preview-status').textContent(),'Delivered to Earth');assert.equal(await p.locator('#live-storage').textContent(),'Storage empty');
  const samples=await p.evaluate(()=>window.samples);assert.ok(samples.some(s=>s.view==='ground'));assert.ok(samples.every(s=>s.radius==='2.9500'));assert.ok(samples.some(s=>s.phase==='receiving'&&s.storage==='Image onboard'));assert.ok(samples.some(s=>s.phase==='delivered'&&s.storage==='Storage empty'));
 });
 await check('Operational audio has finite, audible, non-clipping output',async()=>{const levels=await p.evaluate(()=>{clearInterval(window.audioTimer);clearInterval(window.sampleTimer);return window.levels;});const peak=Math.max(...levels);assert.ok(peak>.035&&peak<1,'peak '+peak);console.log('Mixed audio peak '+peak.toFixed(3));});
 await check('Transparent Decision Trail and preview avoid overlap on desktop and compact screens',async()=>{
  for(const v of [{width:1440,height:900},{width:390,height:844},{width:844,height:390}]){
   await p.setViewportSize(v);await p.waitForTimeout(150);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   const a=await p.locator('#decision-trail').boundingBox();assert.ok(a.x>=0&&a.y>=0&&a.x+a.width<=v.width&&a.y+a.height<=v.height);
   for(const id of ['onboard-record','action-status','camera-mode','play','reset']){const b=await p.locator('#'+id).boundingBox();assert.ok(!b||a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,id+' overlaps trail');}
   for(const id of ['trail-toggle','camera-mode','telemetry','volume','play','reset','return-menu'])assert.ok(await p.locator('#'+id).evaluate(e=>{const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),id+' obstructed');
   await picture(p,'decision-trail-'+v.width);await p.click('#hide-overlays');assert.equal(await p.locator('#decision-trail').isVisible(),false);await p.click('#restore-overlays');assert.equal(await p.locator('#decision-trail').isVisible(),true);
  }
 });
 await p.close();
 // Isolated playback of authentic recorded states. No fixture reaches the live API.
 for(const [name,f] of Object.entries({...fixtures,invalid_cloud:invalid.find(f=>f.transition.post_snapshot.events.some(e=>e.type==='invalid_action'&&e.reasons.includes('cloud cover blocks imaging')))})){
  p=await browser.newPage({viewport:{width:1440,height:900}});watch(p);
  await p.addInitScript(()=>{const Native=window.AudioContext;window.AudioContext=class extends Native{createDynamicsCompressor(){const n=super.createDynamicsCompressor();window.eventMeter=this.createAnalyser();n.connect(window.eventMeter);window.eventPeaks=[];window.eventTimer=setInterval(()=>{const a=new Float32Array(window.eventMeter.fftSize);window.eventMeter.getFloatTimeDomainData(a);window.eventPeaks.push(Math.max(...a.map(Math.abs)));},30);return n;}};});
  const initial=structuredClone(f);initial.transition=null;initial.snapshot=f.transition?.pre_snapshot??f.snapshot;initial.revision=Math.max(0,f.revision-1);initial.next_decision=f.transition?.executed_decision??f.next_decision;
  await p.route('**/api/sessions',r=>r.request().method()==='POST'?r.fulfill({json:initial,status:201}):r.continue());
  await p.route('**/api/sessions/*/commands',async r=>{await p.evaluate(()=>document.querySelector('#pause').click());await r.fulfill({json:{...f,revision:initial.revision+1}});});
  await p.route('**/api/sessions/*',r=>r.request().method()==='DELETE'?r.fulfill({status:204}):r.continue());
  await ready(p);await p.click('#launch');await p.selectOption('#agent',f.settings.agent);await p.selectOption('#scenario',f.settings.scenario);await p.click('#begin');await p.click('#skip-intro');
  if(f.snapshot.terminated){
   await p.waitForFunction(()=>document.body.dataset.view==='ending',null,{timeout:60000});await p.waitForTimeout(900);await picture(p,'ending-'+name);await p.waitForFunction(()=>document.body.dataset.view==='results');
   assert.equal(await p.locator('#results-title').textContent(),f.snapshot.metrics.success?'Mission Successful.':'Mission Unsuccessful.');
   if(name==='depleted'){assert.ok((await p.locator('#results-reason').textContent()).includes('ran out of energy'));assert.equal(await p.locator('#scene').getAttribute('data-power'),'0.000');}else assert.equal(await p.locator('#scene').getAttribute('data-power'),'1.000');
   for(const v of [{width:390,height:844},{width:844,height:390}]){await p.setViewportSize(v);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await p.locator('#result-home').scrollIntoViewIfNeeded();assert.ok(await p.locator('#result-home').isVisible());await picture(p,`results-${name}-${v.width}`);}
  }else{
   await p.waitForFunction(()=>!document.querySelector('#step').disabled,null,{timeout:60000});await p.waitForTimeout(300);
   if(name==='invalid_cloud'){assert.equal(await p.locator('#scene').getAttribute('data-effect'),'NONE');assert.equal(await p.locator('#onboard-record').isVisible(),false);assert.ok((await p.locator('#story-detail').textContent()).includes('Clouds blocked'));}
   if(name==='cloud')assert.equal(await p.locator('#scene').getAttribute('data-cloud-obstruction'),'true');
   if(name==='outage')assert.equal(await p.locator('#link-status').textContent(),'Earth link unavailable');
   if(name==='recovery')assert.ok(!(await p.locator('#link-status').textContent()).includes('unavailable'));
   await picture(p,'event-'+name);
  }
  const peak=await p.evaluate(()=>{clearInterval(window.eventTimer);return Math.max(...window.eventPeaks);});assert.ok(Number.isFinite(peak)&&peak<1&&peak>.01,`${name} peak ${peak}`);checks++;console.log('PASS isolated actual-environment frame: '+name+'; audio peak '+peak.toFixed(3));await p.close();
 }
 assert.deepEqual(errors,[]);console.log(`${checks} operation, event, ending and responsive browser checks passed`);
}finally{await browser.close();}
