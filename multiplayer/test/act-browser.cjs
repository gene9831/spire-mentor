'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('../../sts2-pycli/web/node_modules/playwright');

async function snapshot(page, cmd) {
  return page.evaluate(async cmd => {
    const code = new URL(location.href).searchParams.get('room');
    const headers = {Authorization:'Bearer '+localStorage.getItem('spire-run-seat:'+code),'Content-Type':'application/json'};
    const response = await fetch('/api/rooms/'+code+(cmd?'/actions':''),{method:cmd?'POST':'GET',headers,body:cmd?JSON.stringify(cmd):undefined});
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    return data;
  },cmd || null);
}

async function checkRun(url,record,mode) {
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});
  const pages = [], errors = [], external = new Set(), seen = new Set();
  const roster=record.characters;
  let code, position=0, boss=false, floor=-1, captured=false;
  const capture=process.env.SPIRE_CAPTURE_DIR;
  try {
    for(let i=0;i<roster.length;i++){
      const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:800}});
      const page=await context.newPage();
      page.setDefaultTimeout(7000);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if(/^https?:/.test(r.url()) && new URL(r.url()).origin!==new URL(url).origin)external.add(new URL(r.url()).origin);});
      await page.goto(url,{waitUntil:'domcontentloaded'});
      if(i) await page.getByLabel('房间码',{exact:true}).fill(code);
      else await page.getByLabel('对局种子').fill(record.seed);
      await page.locator(i?'[data-action=join]':'[data-action=create]').click();
      await page.locator('strong[aria-label="房间码"]').waitFor();
      code=await page.locator('strong[aria-label="房间码"]').textContent();
      const opt=page.locator('[data-character="'+roster[i]+'"]');
      if(await opt.getAttribute('aria-checked')!=='true'){
        await opt.click();
        await page.waitForFunction(name=>document.querySelector('[data-character="'+name+'"]').getAttribute('aria-checked')==='true',roster[i]);
      }
      pages.push(page);
    }
    for(const page of pages) await page.locator('[data-action=ready]').click();
    await Promise.all(pages.map(p=>p.locator('[data-scene]').waitFor()));
    for(const [seat,action,args] of record.history) {
      const page=pages[seat], view=await snapshot(page);
      const s=view.step;
      const phase=s.meta.act+'/'+s.meta.floor+'/'+s.decision;
      if(!seen.has(phase)) {
        await page.locator('[data-scene="'+s.decision+'"][data-floor="'+s.meta.floor+'"][data-act="'+s.meta.act+'"]').waitFor();
        seen.add(phase);
        if(capture && !captured && s.decision==='combat_play'){
          fs.mkdirSync(capture,{recursive:true});
          await page.evaluate(()=>document.fonts.ready);
          await page.screenshot({path:require('node:path').join(capture,roster.length+'P-combat.png'),animations:'disabled'});
          captured=true;
        }
      }
      if(s.meta.act===1 && s.decision==='combat_play' && s.meta.bg_row===record.boss.row && s.meta.bg_col===record.boss.col) boss=true;
      if(s.meta.floor!==floor){floor=s.meta.floor;console.log(roster.length+'P',code,'floor',floor,'action',position);}
      if(mode==='ui'){
        const {perform}=require('./ui-action.cjs');
        await perform(page,action,args,view);
      } else {
        await snapshot(page,{epoch:view.epoch,sequence:view.sequence,action,args});
      }
      position++;
    }
    assert.ok(boss,'the fight at the first-act boss node was played');
    for(const page of pages) {
      await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('[data-scene="map_select"][data-act="2"]').waitFor();
      const view=await snapshot(page);
      assert.equal(view.players.length,roster.length);
      assert.equal(view.step.meta.act,2);
      assert.ok(view.step.state.choices.length);
      assert.equal(view.wait,null);
    }
    if(capture)await pages[0].screenshot({path:require('node:path').join(capture,roster.length+'P-act2.png'),animations:'disabled'});
    assert.deepEqual(errors,[]);
    assert.equal(external.size,0,'all requests must stay on LAN: '+[...external]);
    console.log(JSON.stringify({players:roster.length,seed:record.seed,mode,actions:position,boss:record.boss.id,checkpoints:seen.size,final:'全员重载后可操作第二幕地图'}));
  } catch(e) {
    throw Error(roster.length+'P '+code+' at '+position+' '+JSON.stringify(record.history[position])+': '+e.message,{cause:e});
  } finally { await browser.close(); }
}
if(require.main===module){
  const [url,file,mode='ui']=process.argv.slice(2);
  checkRun(url,JSON.parse(fs.readFileSync(file)),mode).catch(e=>{console.error(e);process.exitCode=1;});
}
