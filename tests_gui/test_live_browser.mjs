// All 28 combinations run actual saved policies via the production UI and API.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{}),args:['--enable-unsafe-swiftshader']});
const base=process.env.ORBITMIND_URL||'http://127.0.0.1:8765',dir=process.env.SCREENSHOT_DIR;
let checks=0;const report=[];
async function picture(page,name){if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:path.join(dir,name+'.png')});}}
try{
 const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),errors=[],commands=[],reads=[];let frames=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/shader|WebGL|THREE/.test(m.text()))errors.push(m.text());});
 page.on('request',r=>{if(r.url().endsWith('/commands'))commands.push(r.postDataJSON());});
 page.on('response',r=>{if(r.ok()&&r.request().method()==='POST'&&(/\/api\/sessions$|\/commands$/.test(r.url())))reads.push(r.json().then(f=>frames.push(f)));});
 await page.goto(base);await page.waitForFunction(()=>window.orbitmindReady,null,{timeout:60000});
 // This sweep audits behavior; full cinematic rendering is covered separately.
 await page.evaluate(()=>{const quality=document.querySelector('#quality');quality.value='low';quality.dispatchEvent(new Event('change'));});
 const initials=new Map();
 for(const scenario of ['normal','low_battery','cloudy','outage','stress','clear','emergency'])for(const agent of ['q_learning','sarsa','expected_sarsa','ensemble']){
  frames=[];await page.click('#launch');await page.selectOption('#agent',agent);await page.selectOption('#scenario',scenario);
  await page.selectOption('#prepare-camera',agent==='sarsa'?'manual':'cinematic');
  const prep=await page.locator('#prepare-form').evaluate(e=>({battery:Number(e.querySelector('#initial-battery').value),cloud:Number(e.querySelector('#cloud-probability').value),outage:Number(e.querySelector('#outage-probability').value),emergency:Number(e.querySelector('#emergency-probability').value)}));
  await page.click('#begin');await page.waitForFunction(()=>document.body.dataset.view==='live');
  if(await page.locator('#decision-trail').isHidden())await page.click('#trail-toggle');
  await page.selectOption('#speed','5');
  await page.waitForFunction(()=>document.body.dataset.view==='results',null,{timeout:150000});await Promise.all(reads);
  const run=[...frames].sort((a,b)=>a.revision-b.revision),first=run[0],last=run.at(-1),s=last.snapshot;
  assert.equal(first.settings.agent,agent);assert.equal(first.settings.scenario,scenario);assert.equal(first.settings.seed,20000);assert.equal(first.settings.policy_seed,12345);
  assert.equal(first.snapshot.battery,prep.battery);assert.equal(first.snapshot.config.cloud_probability,prep.cloud);assert.equal(first.snapshot.config.outage_probability,prep.outage);assert.equal(first.snapshot.config.emergency_probability,prep.emergency);
  if(initials.has(scenario))assert.deepEqual(first.snapshot,initials.get(scenario));else initials.set(scenario,first.snapshot);
  assert.equal(run.length,25);
  for(let i=1;i<run.length;i++){const t=run[i].transition;assert.equal(t.source,'policy');assert.deepEqual(t.executed_decision,run[i-1].next_decision);assert.deepEqual(t.executed_action,run[i-1].next_decision.selected_action);assert.equal(t.executed_decision.controller,agent);}
  assert.equal(await page.locator('#result-controller').textContent(),{q_learning:'Q-Learning',sarsa:'SARSA',expected_sarsa:'Expected SARSA',ensemble:'Ensemble'}[agent]);
  for(const [id,value] of Object.entries({reward:s.total_reward.toFixed(2),steps:`${s.tick} / ${s.config.horizon}`,delivered:String(s.metrics.missions_delivered),missed:String(s.metrics.missions_missed),weighted:(s.metrics.weighted_delivery_fraction*100).toFixed(1)+'%',battery:`${s.battery} / ${s.battery_capacity}`}))assert.equal(await page.locator('#result-'+id).textContent(),value,id);
  assert.equal(await page.locator('#results-title').textContent(),s.metrics.success?'Mission Successful.':'Mission Unsuccessful.');assert.equal(await page.locator('.result-actions button').count(),2);
  assert.deepEqual(await page.locator('#trail-actions>span').evaluateAll(els=>els.map(e=>({step:Number(e.dataset.step),action:e.dataset.action}))),run.slice(-6).map(f=>({step:f.snapshot.tick,action:f.transition.executed_action.name})));
  const votes=await page.locator('#trail-votes').textContent();if(agent==='ensemble'){for(const r of last.transition.executed_decision.recommendations)assert.ok(votes.includes(r.action.name[0]+r.action.name.slice(1).toLowerCase()));}else assert.equal(votes,'');
  const n=commands.length;await page.waitForTimeout(250);assert.equal(commands.length,n);assert.equal(await page.locator('#scene').getAttribute('data-satellite-radius'),'2.9500');
  report.push({agent,scenario,reward:s.total_reward,delivered:s.metrics.missions_delivered,success:s.metrics.success,actions:run.slice(1).map(f=>f.transition.executed_action.name)});
  if(agent==='q_learning'&&['normal','clear'].includes(scenario))await picture(page,scenario==='clear'?'mission-success-results':'mission-unsuccessful-results');
  if(scenario==='normal'&&agent==='q_learning'){
   const made=page.waitForResponse(r=>r.url().endsWith('/api/sessions')&&r.request().method()==='POST');await page.click('#result-restart');const restart=await(await made).json();assert.deepEqual(restart.settings,first.settings);assert.deepEqual(restart.snapshot,first.snapshot);await page.click('#pause');await page.waitForFunction(()=>!document.querySelector('#step').disabled);await page.click('#return-menu');
  }else await page.click('#result-home');
  assert.equal(await page.locator('body').getAttribute('data-view'),'menu');checks++;console.log(`PASS ${agent} / ${scenario}: ${s.total_reward.toFixed(2)}, ${s.metrics.missions_delivered} delivered, ${s.metrics.success?'success':'unsuccessful'}`);
 }
 assert.ok(commands.every(c=>c.op==='step'&&!Object.hasOwn(c,'action')));assert.deepEqual(errors,[]);
 if(dir)await writeFile(path.join(dir,'controller-scenario-verification.json'),JSON.stringify(report,null,2));
 console.log(`${checks} complete controller/scenario browser runs passed; ${report.length*24} decisions audited`);
}finally{await browser.close();}
