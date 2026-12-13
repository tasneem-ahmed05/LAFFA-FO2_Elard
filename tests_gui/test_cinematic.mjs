// Browser integration tests. Start run_gui.py first; install Playwright for development only.
// Optional: PLAYWRIGHT_MODULE points at an existing installation, BROWSER_CHANNEL=chrome,
// SCREENSHOT_DIR writes review images outside the project. No model or result files are written.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch({headless:true,
  ...(process.env.BROWSER_CHANNEL ? {channel:process.env.BROWSER_CHANNEL} : {}),
  args:['--enable-unsafe-swiftshader']});
const base = process.env.ORBITMIND_URL || 'http://127.0.0.1:8765';
let passed=0;
async function check(name, fn) {await fn();console.log('PASS '+name);passed++;}
async function picture(page,name){if(process.env.SCREENSHOT_DIR){await mkdir(process.env.SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,name+'.png')});}}
async function ready(page){await page.goto(base);await page.waitForFunction(()=>window.orbitmindReady,null,{timeout:60000});await page.waitForFunction(()=>!document.querySelector('#begin').disabled);}
async function view(page,name){await page.waitForFunction(v=>document.body.dataset.view===v,name);}
async function pause(page){if(await page.locator('#pause').isEnabled())await page.locator('#pause').click();await page.waitForFunction(()=>document.querySelector('#scene').dataset.effect==='NONE'&&!document.querySelector('#step').disabled);}
async function launch(page,agent='ensemble',scenario='normal',skip=true){
  await page.locator('#launch').click();await page.locator('#agent').selectOption(agent);await page.locator('#scenario').selectOption(scenario);
  const created=page.waitForResponse(r=>r.url().endsWith('/api/sessions')&&r.request().method()==='POST');
  await page.locator('#begin').click();const initial=await (await created).json();
  await view(page,'intro');if(skip)await page.locator('#skip-intro').click();return initial;
}
try {
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  await context.addInitScript(()=>{
    window.testAudio=[];const Native=window.AudioContext;
    if(Native)window.AudioContext=class extends Native{constructor(...args){super(...args);window.testAudio.push(this);}};
  });
  const page=await context.newPage(), errors=[], external=[], commands=[], received=[], reads=[];
  page.on('console',message=>{if(message.type()==='error'&&/shader|WebGL|THREE/.test(message.text()))errors.push(message.text());});
  page.on('response',response=>{
    if(response.ok()&&response.request().method()==='POST'&&(/\/api\/sessions$|\/commands$/.test(response.url())))
      reads.push(response.json().then(frame=>received.push(frame)));
  });
  let creations=0;
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{
    if(!req.url().startsWith(base)&&!req.url().startsWith('data:'))external.push(req.url());
    if(req.method()==='POST'&&req.url().endsWith('/api/sessions'))creations++;
    if(req.url().endsWith('/commands'))commands.push(req.postDataJSON());
  });
  await check('Full-screen animated menu creates no mission or audio before interaction',async()=>{
    await ready(page);await view(page,'menu');
    const box=await page.locator('canvas').boundingBox();assert.deepEqual(box,{x:0,y:0,width:1440,height:900});
    assert.equal(await page.locator('.home-navigation button:disabled').count(),2);
    assert.equal(await page.locator('.home-navigation button').count(),3);
    assert.equal(await page.locator('#menu-title').textContent(),'LAFFA');
    assert.equal(await page.locator('.intro-copy').textContent(),'A little trip. A smarter orbit.');
    assert.equal(await page.locator('#about').count(),0);
    assert.equal(creations,0);assert.equal(commands.length,0);
    assert.equal(await page.evaluate(()=>window.testAudio.length),0);
    await picture(page,'cinematic-menu');
  });
  await check('Home interaction remains a preview; unfinished destinations are disabled',async()=>{
    await page.mouse.move(850,400);await page.mouse.move(1000,450,{steps:10});
    assert.equal(creations,0);assert.equal(commands.length,0);
    for(const id of ['ai-lab','ai-insights']){assert.equal(await page.locator('#'+id).isDisabled(),true);assert.ok((await page.locator('#'+id).textContent()).includes('Coming Soon'));}
  });
  let first;
  await check('Skippable intro holds tick zero until actual autoplay begins',async()=>{
    first=await launch(page,'ensemble','normal',false);
    assert.equal(first.snapshot.tick,0);await page.waitForTimeout(800);
    assert.equal(commands.length,0);assert.equal(await page.locator('#scene').getAttribute('data-tick'),'0');
    await picture(page,'mission-approach');await page.locator('#skip-intro').click();await view(page,'live');
    await page.waitForFunction(()=>document.querySelector('#scene').dataset.tick!=='0');await pause(page);
    assert.ok(commands.length>0);await picture(page,'live-mission');
  });
  await check('Pause, next step and camera changes keep one logical clock',async()=>{
    const before=Number(await page.locator('#scene').getAttribute('data-tick')), count=commands.length;
    await page.locator('#camera-mode').selectOption('closeup');await page.locator('#camera').click();
    assert.equal(commands.length,count);await picture(page,'spacecraft-closeup');
    await page.locator('#camera-mode').selectOption('manual');
    await page.mouse.move(850,400);await page.mouse.down();await page.mouse.move(930,420,{steps:8});await page.mouse.up();
    await page.locator('#camera').click();await page.locator('#camera-mode').selectOption('follow');
    assert.equal(commands.length,count);
    await page.locator('#step').click();await pause(page);
    assert.equal(Number(await page.locator('#scene').getAttribute('data-tick')),before+1);
    assert.equal(commands.length,count+1);
  });
  await check('All overlays can be hidden and restored by pointer or keyboard',async()=>{
    await page.locator('#hide-overlays').click();assert.equal(await page.locator('#play').isVisible(),false);
    await page.locator('#restore-overlays').click();assert.equal(await page.locator('#play').isVisible(),true);
    await page.keyboard.press('h');assert.equal(await page.locator('#play').isVisible(),false);
    await page.keyboard.press('h');assert.equal(await page.locator('#play').isVisible(),true);
  });
  await check('Audio gesture, mute, volume and fullscreen controls work',async()=>{
    assert.equal(await page.evaluate(()=>window.testAudio.length),1);
    await page.locator('#audio-toggle').click();assert.equal(await page.locator('#audio-toggle').getAttribute('aria-pressed'),'false');
    await page.locator('#audio-toggle').click();assert.equal(await page.locator('#audio-toggle').getAttribute('aria-pressed'),'true');
    await page.locator('#volume').focus();await page.keyboard.press('Home');assert.equal(await page.locator('#audio-toggle').getAttribute('aria-pressed'),'false');await page.keyboard.press('End');
    await page.locator('#fullscreen').click();await page.waitForFunction(()=>!!document.fullscreenElement);
    await page.locator('#fullscreen').click();await page.waitForFunction(()=>!document.fullscreenElement);
  });
  await check('Detailed telemetry and saved academic results remain accessible',async()=>{
    const count=commands.length;await page.locator('#telemetry').click();
    assert.ok((await page.locator('#raw-metrics').textContent()).includes('missions_delivered'));
    await page.locator('summary').filter({hasText:'Saved academic results'}).click();
    await page.locator('#dataset').selectOption('person4/comparison.csv');await page.locator('#load-results').click();
    await page.waitForFunction(()=>document.querySelector('#saved-results tbody')||document.querySelectorAll('#saved-results tr').length===26);
    assert.equal(await page.locator('#saved-results tr').count(),26);assert.equal(commands.length,count);
    await page.locator('[data-close="telemetry-dialog"]').click();
  });
  await check('Real AI autoplay reaches terminal and stops sending commands',async()=>{
    await page.locator('#speed').selectOption('5');await page.locator('#play').click();
    await page.waitForFunction(()=>/MISSION SUCCESS|MISSION ENDED/.test(document.querySelector('#status-label').textContent),null,{timeout:120000});
    const count=commands.length;await page.waitForTimeout(600);assert.equal(commands.length,count);assert.equal(await page.locator('#play').isDisabled(),true);
    await view(page,'results');await picture(page,'mission-complete');
  });
  await check('Restart preserves seeds and reset snapshot; return to menu removes session',async()=>{
    const created=page.waitForResponse(r=>r.url().endsWith('/api/sessions')&&r.request().method()==='POST');
    await page.locator('#result-restart').click();const again=await (await created).json();assert.deepEqual(again.snapshot,first.snapshot);await view(page,'live');
    await page.locator('#return-menu').click();await view(page,'menu');
    const count=commands.length;await page.waitForTimeout(500);assert.equal(commands.length,count);
    const response=await page.request.get(base+'/api/sessions/'+again.session_id);assert.equal(response.status(),404);
  });
  await check('Canceling an intro cannot start a background mission',async()=>{
    const count=commands.length;await launch(page,'sarsa','normal',false);await page.keyboard.press('Escape');await view(page,'menu');
    await page.waitForTimeout(600);assert.equal(commands.length,count);
  });
  await check('Natural approach automatically launches the selected trained agent',async()=>{
    const f=await launch(page,'expected_sarsa','cloudy',false);assert.equal(f.settings.agent,'expected_sarsa');assert.equal(f.settings.scenario,'cloudy');
    await view(page,'live');await page.waitForFunction(()=>document.querySelector('#scene').dataset.tick!=='0');await pause(page);
    assert.ok((await page.locator('#mission-heading').textContent()).includes('Expected SARSA'));
    await page.locator('#return-menu').click();
  });
  await check('Delayed session creation canceled from setup is discarded',async()=>{
    let delayed=false;
    await page.route('**/api/sessions',async route=>{if(route.request().method()==='POST'){delayed=true;await new Promise(r=>setTimeout(r,700));}await route.continue();});
    await page.locator('#launch').click();await page.locator('#begin').click();
    await page.waitForTimeout(80);await page.keyboard.press('Escape');await page.waitForTimeout(1000);
    assert.ok(delayed);assert.equal(await page.locator('body').getAttribute('data-view'),'menu');
    await page.unroute('**/api/sessions');
  });
  await check('Hidden-tab intro completion stays paused until explicitly resumed',async()=>{
    const count=commands.length;await launch(page,'ensemble','normal',false);
    await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
    await page.locator('#skip-intro').click();await view(page,'live');
    await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
    assert.equal(commands.length,count);assert.equal(await page.locator('#scene').getAttribute('data-tick'),'0');
    assert.equal(await page.locator('#play').isEnabled(),true);await page.locator('#return-menu').click();
  });
  await check('Failed command recovery leaves restart available and a new run recovers',async()=>{
    await launch(page);await view(page,'live');await pause(page);
    await page.route('**/api/sessions/*',route=>route.abort());
    await page.route('**/commands',route=>route.abort());
    await page.locator('#step').click();await page.waitForFunction(()=>document.querySelector('#notice').classList.contains('error'));
    assert.equal(await page.locator('#play').isDisabled(),true);assert.equal(await page.locator('#reset').isEnabled(),true);
    await page.unroute('**/api/sessions/*');await page.unroute('**/commands');
    await page.locator('#reset').click();await page.waitForFunction(()=>!document.querySelector('#pause').disabled);
    await pause(page);await page.locator('#return-menu').click();
  });
  await check('Responsive layout preserves controls and volume without horizontal overflow',async()=>{
    await page.setViewportSize({width:390,height:844});await picture(page,'mobile-menu');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await launch(page,'q_learning','normal');await view(page,'live');await pause(page);
    for(const id of ['play','reset','return-menu','volume','telemetry'])assert.equal(await page.locator('#'+id).isVisible(),true,id);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await picture(page,'mobile-live');await page.locator('#return-menu').click();
  });
  await check('Reduced motion bypasses the camera approach and still launches real playback',async()=>{
    await page.emulateMedia({reducedMotion:'reduce'});await page.locator('#launch').click();await page.locator('#begin').click();await view(page,'live');
    await pause(page);await page.locator('#return-menu').click();await page.emulateMedia({reducedMotion:'no-preference'});
  });
  await check('Live UI hides technical data and keeps captions/resource pictograms visible',async()=>{
    await page.setViewportSize({width:1440,height:900});await launch(page);await view(page,'live');await pause(page);
    for(const id of ['settings-badge','tick','reward','total','q-values','vote-count'])assert.equal(await page.locator('#'+id).isVisible(),false,id);
    for(const id of ['action-status','battery-icon','image-icon','live-delivered','mission-progress'])assert.equal(await page.locator('#'+id).isVisible(),true,id);
    assert.ok(!/TRANSITION|IDLE|RECHARGE|REWARD/.test(await page.locator('#action-status').textContent()));
    assert.ok(Number(await page.locator('#scene').getAttribute('data-draw-calls'))<150);
    assert.ok(Number(await page.locator('#scene').getAttribute('data-triangles'))<100000);
    await page.locator('#return-menu').click();
  });
  await check('Asset credits and the retained orbit preview stay accessible through Technical View',async()=>{
    await launch(page);await view(page,'live');await pause(page);const count=commands.length;
    await page.click('#telemetry');await page.click('#credits');assert.equal(await page.locator('#credits-dialog').isVisible(),true);
    await page.click('[data-close="credits-dialog"]');await page.click('#explore');await view(page,'explore');
    assert.equal(await page.locator('#telemetry-dialog').isVisible(),false);
    await page.mouse.move(850,400);await page.mouse.down();await page.mouse.move(930,420,{steps:6});await page.mouse.up();
    assert.equal(commands.length,count);await page.click('#explore-back');await view(page,'menu');
  });
  await check('All three selected learned controllers execute their own real decisions',async()=>{
    for(const agent of ['q_learning','sarsa','expected_sarsa']){
      await launch(page,agent);await view(page,'live');await pause(page);await page.locator('#return-menu').click();
    }
    await Promise.all(reads);
    const sessions=new Map();
    for(const frame of received){if(!sessions.has(frame.session_id))sessions.set(frame.session_id,[]);sessions.get(frame.session_id).push(frame);}
    const seen=new Set();let audited=0;
    for(const frames of sessions.values()){
      frames.sort((a,b)=>a.revision-b.revision);
      for(let i=1;i<frames.length;i++){
        const previous=frames[i-1],next=frames[i];if(!next.transition?.executed_action)continue;
        assert.deepEqual(next.transition.executed_decision,previous.next_decision);
        assert.equal(next.transition.executed_action.id,previous.next_decision.selected_action.id);
        assert.equal(next.transition.executed_decision.controller,next.settings.agent);
        seen.add(next.settings.agent);audited++;
      }
    }
    for(const id of ['q_learning','sarsa','expected_sarsa','ensemble'])assert.ok(seen.has(id),id);
    assert.ok(audited>=24);
    assert.ok(commands.every(c=>c.op==='step'&&!Object.hasOwn(c,'action')));
    console.log(`Audited ${audited} real transitions against cached selected-agent decisions`);
  });
  await check('No JavaScript errors or external asset requests',async()=>{assert.deepEqual(errors,[]);assert.deepEqual(external,[]);});
  await context.close();console.log(`${passed} browser checks passed`);
} finally {await browser.close();}
