// Targeted stabilization checks using actual policies and unmodified scenario defaults.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{}),args:['--enable-unsafe-swiftshader']});
const base=process.env.ORBITMIND_URL||'http://127.0.0.1:8765',dir=process.env.SCREENSHOT_DIR;
let checks=0,commands=0,last=null;const errors=[];
const p=await browser.newPage({viewport:{width:1440,height:900}});
p.on('pageerror',e=>errors.push(e.message));
p.on('request',r=>{if(r.url().endsWith('/commands')){commands++;assert.ok(!Object.hasOwn(r.postDataJSON(),'action'));}});
p.on('response',async r=>{if(r.ok()&&r.request().method()==='POST'&&(/\/api\/sessions$|\/commands$/.test(r.url())))last=await r.json();});
async function picture(name){if(dir){await mkdir(dir,{recursive:true});await p.screenshot({path:path.join(dir,name+'.png')});}}
async function check(name,fn){await fn();checks++;console.log('PASS '+name);}
async function start(scenario){await p.click('#launch');await p.selectOption('#agent','q_learning');await p.selectOption('#scenario',scenario);await p.click('#begin');await p.click('#skip-intro');await p.waitForFunction(()=>document.body.dataset.view==='live');}
async function settled(){await p.waitForFunction(()=>!document.querySelector('#step').disabled,null,{timeout:60000});}
async function to(tick){while(last.snapshot.tick<tick){const response=p.waitForResponse(r=>r.url().endsWith('/commands'));await p.click('#step');const f=await(await response).json();assert.equal(f.transition.source,'policy');assert.deepEqual(f.transition.executed_action,f.transition.executed_decision.selected_action);await settled();}assert.equal(last.snapshot.tick,tick);}
try{
 await p.goto(base);await p.waitForFunction(()=>window.orbitmindReady,null,{timeout:60000});
 await check('Startup Technical View cancels autoplay until explicit resume',async()=>{
  await start('low_battery');assert.equal(last.snapshot.battery,2);
  await p.click('#telemetry');const n=commands;await p.waitForTimeout(2600);assert.equal(commands,n);assert.equal(last.snapshot.tick,0);assert.equal(await p.locator('#advanced-technical').getAttribute('open'),null);
  assert.equal(await p.locator('#raw-telemetry').isVisible(),false);assert.ok((await p.locator('#technical-last').textContent()).includes('No action'));
  await picture('technical-view');await p.locator('[data-close="telemetry-dialog"]').click();await settled();await p.waitForTimeout(300);assert.equal(commands,n);await picture('low-battery-initial');
 });
 await check('Accepted action finishes once with immediate pausing status; trail survives camera changes',async()=>{
  const accepted=p.waitForResponse(r=>r.url().endsWith('/commands'));await p.click('#play');await accepted;await p.click('#pause');const n=commands;
  assert.equal(await p.locator('#live-state-label').textContent(),'Pausing — finishing current action');assert.ok((await p.locator('#technical-last').textContent()).includes('Recharge'));await settled();await p.waitForTimeout(500);assert.equal(commands,n);assert.equal(await p.locator('#live-state-label').textContent(),'Paused');
  await p.click('#trail-toggle');const trail=await p.locator('#trail-actions').textContent();for(const mode of ['follow','closeup','manual','cinematic']){await p.selectOption('#camera-mode',mode);await p.click('#trail-toggle');assert.equal(await p.locator('#decision-trail').isVisible(),false);await p.click('#trail-toggle');assert.equal(await p.locator('#trail-actions').textContent(),trail);}await picture('decision-trail');await p.click('#trail-toggle');
  await p.click('#telemetry');assert.ok((await p.locator('#technical-last').textContent()).includes('Recharge'));assert.ok((await p.locator('#technical-outcome').textContent()).includes('recharged'));await p.click('#advanced-technical>summary');assert.ok(await p.locator('#settings-badge').isVisible());await p.click('#advanced-technical>summary');await picture('technical-view-executed');await p.locator('[data-close="telemetry-dialog"]').click();
 });
 await check('Pause during delayed restart creation cancels pending autoplay',async()=>{
  await p.route('**/api/sessions',async r=>{if(r.request().method()==='POST')await new Promise(resolve=>setTimeout(resolve,500));await r.continue();});
  await p.click('#reset');await p.click('#pause');const n=commands;await settled();await p.waitForTimeout(500);assert.equal(commands,n);assert.equal(last.snapshot.tick,0);await p.unroute('**/api/sessions');
 });
 await p.click('#return-menu');
 await check('Pause during initial warning also cancels pending launch autoplay',async()=>{await start('outage');await p.click('#pause');const n=commands;await p.waitForTimeout(2300);assert.equal(commands,n);assert.equal(last.snapshot.tick,0);await settled();});
 await p.selectOption('#speed','5');
 await check('Actual outage and recovery remain distinct; recovery does not deliver an image',async()=>{
  assert.equal(await p.locator('#link-status').textContent(),'Earth link unavailable');await picture('outage');await to(2);assert.ok(last.snapshot.events.some(e=>e.type==='ground_station_restored'));assert.equal(last.snapshot.metrics.missions_delivered,0);assert.equal(await p.locator('#environment-title').textContent(),'Ground station restored');await picture('recovery');await to(3);assert.equal(last.snapshot.storage_used,1);assert.equal(await p.locator('#preview-status').textContent(),'Awaiting transmission');await picture('outage-image-preserved');
 });await p.click('#return-menu');
 for(const [scenario,ticks] of [['cloudy',[14,15]],['normal',[18,19]],['stress',[6,9,12]],['emergency',[0]]]){
  await start(scenario);await p.click('#pause');await settled();await p.selectOption('#speed','5');
  await check('Confirmed '+scenario+' feedback at '+ticks.join(', '),async()=>{
   for(const tick of ticks){await to(tick);await p.waitForTimeout(350);const s=last.snapshot;
    if(s.cloudy&&s.capture_target_id!=null){assert.equal(await p.locator('#scene').getAttribute('data-cloud-obstruction'),'true');assert.ok((await p.locator('#warnings').textContent()).includes('Clouds blocking'));}
    if(scenario==='cloudy'&&tick===15){assert.equal(await p.locator('#scene').getAttribute('data-cloud-obstruction'),'false');assert.ok((await p.locator('#environment-title').textContent()).includes('clearing'));}
    if(scenario==='stress'&&tick===6){assert.ok((await p.locator('#environment-detail').textContent()).includes('Communication temporarily unavailable'));assert.ok((await p.locator('#warnings').textContent()).includes('Emergency 3'));}
    if(scenario==='stress'&&tick===9){const text=await p.locator('#warnings').textContent();assert.ok(text.includes('Battery')&&text.includes('Clouds'));}
    if(scenario==='emergency'){assert.ok((await p.locator('#request-title').textContent()).includes('Mission 2'));assert.ok((await p.locator('#request-meta').textContent()).includes('Priority 3'));assert.ok((await p.locator('#deadline-label').textContent()).includes('4 steps'));}
    await picture(scenario+'-'+tick);
   }
  });
  if(scenario==='stress')await check('Compact condition feedback, trail and Technical View stay usable',async()=>{
   for(const viewport of [{width:390,height:844},{width:844,height:390}]){await p.setViewportSize(viewport);await p.waitForTimeout(200);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);const caption=await p.locator('#environment-caption').boundingBox(),resources=await p.locator('.glance-strip').boundingBox();assert.ok(!caption||!resources||caption.y>=resources.y+resources.height||caption.x+caption.width<=resources.x||resources.x+resources.width<=caption.x,'Condition caption overlaps resources');await picture('conditions-'+viewport.width);await p.click('#trail-toggle');for(const id of ['camera-mode','trail-toggle','telemetry','play','reset','return-menu'])assert.ok(await p.locator('#'+id).evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),id);await picture('trail-conditions-'+viewport.width);await p.click('#telemetry');assert.equal(await p.locator('#advanced-technical').getAttribute('open'),null);assert.ok((await p.locator('#technical-outcome').textContent()).includes('Mission 2 missed'));await picture('technical-'+viewport.width);await p.locator('[data-close="telemetry-dialog"]').click();await p.click('#trail-toggle');}await p.setViewportSize({width:1440,height:900});
  });
  await p.click('#return-menu');
 }
 assert.deepEqual(errors,[]);console.log(`${checks} targeted feedback browser checks passed`);
}finally{await browser.close();}
