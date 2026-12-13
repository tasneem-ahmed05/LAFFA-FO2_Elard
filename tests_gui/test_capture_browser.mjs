// Runs a real saved Q-Learning policy. No mocked API outcomes or forced actions.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const base=process.env.ORBITMIND_URL||'http://127.0.0.1:8765',dir=process.env.SCREENSHOT_DIR;
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{}),args:['--enable-unsafe-swiftshader']});
let passed=0;
async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
async function picture(page,name){if(dir){await mkdir(dir,{recursive:true});await page.screenshot({path:path.join(dir,name+'.png')});}}
// Half-speed Earth reception can exceed 30 seconds on software WebGL.
async function settled(page){try{await page.waitForFunction(()=>!document.querySelector('#step').disabled,null,{timeout:90000});}catch(error){console.error('Unsettled presentation',await page.evaluate(()=>({view:document.body.dataset.view,scene:{...document.querySelector('#scene').dataset},status:document.querySelector('#live-state-label').textContent,notice:document.querySelector('#notice').textContent})));throw error;}}
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],commands=[],frames=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&/shader|WebGL|THREE/.test(m.text()))errors.push(m.text());});
  page.on('request',r=>{if(r.url().endsWith('/commands'))commands.push(r.postDataJSON());});
  // Tap the actual mixed audio after compression, without changing its output or event sources.
  await page.addInitScript(()=>{
    const Native=window.AudioContext;
    window.AudioContext=class extends Native{
      createDynamicsCompressor(){
        const node=super.createDynamicsCompressor();window.audioMeter=this.createAnalyser();window.audioMeter.fftSize=2048;
        window.audioStream=this.createMediaStreamDestination();node.connect(window.audioMeter);node.connect(window.audioStream);return node;
      }
    };
  });
  await page.goto(base);await page.waitForFunction(()=>window.orbitmindReady);await page.click('#launch');await page.selectOption('#agent','q_learning');
  let response=page.waitForResponse(r=>r.url().endsWith('/api/sessions')&&r.request().method()==='POST');
  await page.click('#begin');frames.push(await (await response).json());await page.click('#skip-intro');await page.click('#pause');
  await settled(page);
  // Read the already accepted initial step, not an extra decision.
  frames.push(await (await page.request.get(`${base}/api/sessions/${frames[0].session_id}`)).json());
  async function step(){const next=page.waitForResponse(r=>r.url().endsWith('/commands'));await page.click('#step');const f=await (await next).json();frames.push(f);return f;}
  await check('Initial request names an actual pending mission and a delivery deadline',async()=>{
    const mission=frames[0].snapshot.missions.find(m=>m.status==='pending');assert.ok(mission);
    assert.equal(await page.locator('#request-brief').getAttribute('data-mission-id'),String(mission.id));
    assert.ok((await page.locator('#request-title').textContent()).includes('Mission '+mission.id));
    assert.ok((await page.locator('#request-brief').textContent()).includes('Illustrative region'));assert.ok((await page.locator('#deadline-label').textContent()).includes('deadline step'));
    await picture(page,'after-request');
  });
  while(frames.at(-1).snapshot.tick<2){await step();await settled(page);}
  await page.evaluate(()=>{
    window.audioLevels=[];window.audioTimer=setInterval(()=>{const a=new Float32Array(window.audioMeter.fftSize);window.audioMeter.getFloatTimeDomainData(a);window.audioLevels.push({peak:Math.max(...a.map(Math.abs)),rms:Math.sqrt(a.reduce((s,v)=>s+v*v,0)/a.length)});},20);
    window.audioChunks=[];window.audioRecorder=new MediaRecorder(window.audioStream.stream);window.audioRecorder.ondataavailable=e=>window.audioChunks.push(e.data);window.audioRecorder.start();
  });
  const captured=await step(),missionId=captured.snapshot.events.find(e=>e.type==='capture')?.mission_id;
  await check('Actual capture drives the optical scan and mission ID, with one backend command',async()=>{
    assert.equal(captured.transition.executed_action.name,'CAPTURE');assert.ok(missionId);
    const count=commands.length;
    await page.waitForFunction(()=>document.querySelector('#scene').dataset.capturePhase==='scan');await page.waitForTimeout(200);
    assert.equal(await page.locator('#scene').getAttribute('data-capture-mission'),String(missionId));
    assert.equal(await page.locator('#request-brief').getAttribute('data-mission-id'),String(missionId));
    assert.equal(await page.locator('#action-status').textContent(),'Capturing an image');
    assert.equal(await page.locator('#onboard-record').isVisible(),false);
    assert.ok(Number(await page.locator('#scene').getAttribute('data-draw-calls'))<150);
    await picture(page,'after-scan');assert.equal(commands.length,count);
  });
  await check('A distinct confirmed capture beat precedes onboard storage',async()=>{
    await page.waitForFunction(()=>document.querySelector('#scene').dataset.capturePhase==='capture');await page.waitForTimeout(150);
    assert.equal(await page.locator('#action-status').textContent(),'Observation recorded');await picture(page,'after-capture');
    await page.waitForFunction(()=>document.querySelector('#scene').dataset.capturePhase==='saved');await page.waitForTimeout(180);
    assert.equal(captured.snapshot.missions.find(m=>m.id===missionId).status,'stored');
    assert.equal(await page.locator('#onboard-record').getAttribute('data-mission-id'),String(missionId));
    assert.equal(await page.locator('#live-storage').textContent(),'Image onboard');
    assert.equal(await page.locator('#preview-status').textContent(),'Awaiting transmission');
    assert.ok((await page.locator('#onboard-record figcaption').textContent()).includes('Illustrative imagery'));
    await page.waitForFunction(()=>document.querySelector('#observation-preview').naturalWidth>0);
    await picture(page,'after-saved');
    await settled(page);
    assert.equal(Number(await page.locator('#scene').getAttribute('data-tick')),captured.snapshot.tick);
  });
  await check('Mixed procedural capture audio is audible, finite and below clipping',async()=>{
    await page.waitForTimeout(1300);
    const result=await page.evaluate(async()=>{
      clearInterval(window.audioTimer);await new Promise(r=>{window.audioRecorder.onstop=r;window.audioRecorder.stop();});
      const blob=new Blob(window.audioChunks,{type:'audio/webm'});
      return {levels:window.audioLevels,bytes:Array.from(new Uint8Array(await blob.arrayBuffer()))};
    });
    const peak=Math.max(...result.levels.map(v=>v.peak)),rms=Math.max(...result.levels.map(v=>v.rms));
    assert.ok(peak>.035&&peak<1,`peak ${peak}`);assert.ok(rms>.01,`RMS ${rms}`);
    console.log(`Actual mixed capture audio: peak ${peak.toFixed(3)}, max window RMS ${rms.toFixed(3)}`);
    if(dir)await writeFile(path.join(dir,'actual-capture-audio.webm'),Buffer.from(result.bytes));
  });
  await check('Portrait and landscape keep the real preview and playback controls usable',async()=>{
    const count=commands.length;
    for(const viewport of [{width:390,height:844},{width:844,height:390}]){
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      const box=await page.locator('#onboard-record').boundingBox();
      assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width&&box.y+box.height<=viewport.height);
      for(const id of ['play','reset','return-menu','camera-mode','telemetry','volume','dismiss-preview']){assert.equal(await page.locator('#'+id).isVisible(),true,id);assert.ok(await page.locator('#'+id).evaluate(e=>{const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),id+' unobstructed');}
      assert.ok(await page.locator('#dismiss-preview').evaluate(e=>{const b=e.getBoundingClientRect();return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===e;}));
      await picture(page,viewport.width<500?'compact-preview-portrait':'compact-preview-landscape');
      await page.click('#hide-overlays');assert.equal(await page.locator('#onboard-record').isVisible(),false);
      await page.click('#restore-overlays');assert.equal(await page.locator('#onboard-record').isVisible(),true);
    }
    assert.equal(commands.length,count);await page.setViewportSize({width:1440,height:900});
  });
  await check('Preview transmission status follows actual delivery and can be dismissed',async()=>{
    while(frames.at(-1).snapshot.tick<6){await step();await settled(page);}
    assert.ok(frames.at(-1).snapshot.events.some(e=>e.type==='mission_delivered'&&e.mission_id===missionId));
    assert.equal(await page.locator('#onboard-record').isVisible(),true);assert.equal(await page.locator('#live-storage').textContent(),'Storage empty');
    assert.equal(await page.locator('#preview-status').textContent(),'Delivered to Earth');
    await page.click('#dismiss-preview');assert.equal(await page.locator('#onboard-record').isVisible(),false);
    assert.ok(frames.at(-1).snapshot.events.some(e=>e.type==='mission_arrived'));
    await picture(page,'next-request');
  });
  await check('Every recorded transition executes the selected model decision exactly',async()=>{
    for(let i=1;i<frames.length;i++){
      assert.deepEqual(frames[i].transition.executed_decision,frames[i-1].next_decision);
      assert.equal(frames[i].transition.executed_action.id,frames[i-1].next_decision.selected_action.id);
    }
    assert.ok(commands.every(c=>c.op==='step'&&!Object.hasOwn(c,'action')));
    assert.deepEqual(errors,[]);
  });
  await check('Returning to menu during capture clears effects and stops autonomous commands',async()=>{
    await page.click('#reset');await page.click('#pause');await settled(page);
    while(Number(await page.locator('#scene').getAttribute('data-tick'))<2){await step();await settled(page);}
    await step();await page.waitForFunction(()=>document.querySelector('#scene').dataset.capturePhase==='scan');
    await page.click('#return-menu');const count=commands.length;await page.waitForTimeout(1500);
    assert.equal(await page.locator('#scene').getAttribute('data-capture-phase'),'none');
    assert.equal(await page.locator('#capture-sequence').isVisible(),false);assert.equal(commands.length,count);
  });
  await check('The three-option home remains usable on compact portrait and landscape screens',async()=>{
    const count=commands.length;
    for(const viewport of [{width:390,height:844},{width:844,height:390}]){
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      for(const id of ['launch','ai-lab','ai-insights']){
        const box=await page.locator('#'+id).boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width&&box.y+box.height<=viewport.height,id);
      }
      await picture(page,viewport.width<500?'compact-home-portrait':'compact-home-landscape');
    }
    assert.equal(commands.length,count);
  });
  console.log(`${passed} capture browser checks passed`);
}finally{await browser.close();}
