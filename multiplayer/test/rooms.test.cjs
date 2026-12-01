'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {createRoomServer}=require('../server/index.cjs');

// The transport owns replay, seat authority and ordering. This deterministic
// engine records a seat's choices so those contracts can be tested in isolation.
class RecordingRun {
  constructor(seed, roster) { this.seed=seed; this.choices=JSON.parse(roster).map(()=>[]); }
  view(seat) {
    return JSON.stringify({epoch:'floor-1',step:{decision:'event_choice',state:{own:this.choices[seat]}},
      map:null,ended:this.choices.map(()=>false),votes:this.choices.map(()=>null),players:[]});
  }
  act(seat, action, json) {
    const args=JSON.parse(json);
    this.choices[seat].push(args.value);
    if(action!=='choose') throw new Error('选择无效');
  }
  free() {}
}

async function start(t) {
  const dir=await mkdtemp(join(tmpdir(),'spire-rooms-test-'));
  const dbPath=join(dir,'rooms.sqlite');
  let app, base;
  async function boot(){
    app=createRoomServer({dbPath,engineFactory:(seed,roster)=>new RecordingRun(seed,roster)});
    await new Promise((ok,no)=>{app.server.once('error',no);app.server.listen(0,'127.0.0.1',ok);});
    base='http://127.0.0.1:'+app.server.address().port;
  }
  await boot();
  t.after(async()=>{await app.close();await rm(dir,{recursive:true});});
  async function call(path,{token,data,key}={}) {
    const headers={};
    if(token)headers.Authorization='Bearer '+token;
    if(key)headers['Idempotency-Key']=key;
    if(data)headers['Content-Type']='application/json';
    const r=await fetch(base+'/api/rooms'+path,{method:data?'POST':'GET',headers,body:data?JSON.stringify(data):undefined});
    return {status:r.status,body:await r.json()};
  }
  async function get(session){return (await call('/'+session.code,{token:session.token})).body;}
  function action(session,cmd){return call('/'+session.code+'/actions',{token:session.token,data:cmd});}
  async function issue(session,name,args){
    const view=await get(session);
    return action(session,{sequence:view.sequence,epoch:view.epoch,action:name,args});
  }
  return {call,get,action,issue,restart:async()=>{await app.close();await boot();}};
}
async function room(f,size) {
  const first=(await f.call('',{data:{seed:'ACT1TEST'}})).body;
  const players=[first];
  for(let i=1;i<size;i++)players.push((await f.call('/'+first.code+'/join',{data:{}})).body);
  return players;
}

test('a 2, 3 or 4 player lobby starts only when every joined seat is ready',async t=>{
  const f=await start(t);
  for (const size of [2,3,4]){
    const players=await room(f,size);
    const code=players[0].code;
    assert.equal((await f.call('/'+code)).status,403);
    assert.equal((await f.call('/'+code,{token:randomUUID()})).status,403);
    if(size===4)assert.equal((await f.call('/'+code+'/join',{data:{}})).status,409);
    for(let i=0;i<size;i++){
      assert.equal((await f.issue(players[i],'select_character',{character:'Defect'})).status,200);
      const view=(await f.issue(players[i],'ready',{ready:true})).body;
      assert.equal(view.phase,i===size-1?'run':'lobby');
    }
    assert.equal((await f.call('/'+code+'/join',{data:{}})).status,409);
    for(const p of players){
      const view=await f.get(p);assert.equal(view.seed,'ACT1TEST');
      assert.deepEqual(view.players.map(x=>x.character),Array(size).fill('Defect'));
      assert.equal(view.step.decision,'event_choice');
      assert.deepEqual(view.players.map(x=>x.ready),Array(size).fill(true));
    }
  }
});

test('retried room creation and joining restore the originally allocated seat',async t=>{
  const f=await start(t),key=randomUUID();
  const first=await f.call('',{data:{seed:'RETRY'},key});
  const retry=await f.call('',{data:{seed:'RETRY'},key});
  assert.equal(retry.body.token,first.body.token);
  assert.equal(retry.body.code,first.body.code);
  const route='/'+first.body.code+'/join', joinKey=randomUUID();
  const [a,b]=await Promise.all([f.call(route,{data:{},key:joinKey}),f.call(route,{data:{},key:joinKey})]);
  assert.equal(a.body.token,b.body.token);
  assert.equal((await f.get(first.body)).players.length,2);
});

test('same-seat retries settle once, other seats can act, restart restores each private view',async t=>{
  const f=await start(t),[a,b]=await room(f,2);
  await f.issue(a,'ready',{ready:true});await f.issue(b,'ready',{ready:true});
  const va=await f.get(a), vb=await f.get(b);
  const cmd={sequence:va.sequence,epoch:va.epoch,action:'choose',args:{value:'A'}};
  const [r1,r2,r3]=await Promise.all([
    f.action(a,cmd),f.action(a,cmd),
    f.action(b,{...cmd,sequence:vb.sequence,epoch:vb.epoch,args:{value:'B'}})
  ]);
  assert.deepEqual([r1.status,r2.status,r3.status],[200,200,200]);
  assert.equal((await f.action(a,{...cmd,args:{value:'C'}})).status,409);
  assert.equal((await f.action(a,{...cmd,sequence:va.sequence+1,epoch:'previous'})).status,409);
  assert.equal((await f.issue(a,'invalid',{value:'rejected'})).status,409);
  assert.deepEqual((await f.get(a)).step.state.own,['A']);
  await f.restart();
  assert.deepEqual((await f.get(a)).step.state.own,['A']);
  assert.deepEqual((await f.get(b)).step.state.own,['B']);
  assert.equal((await f.action(a,cmd)).body.sequence,va.sequence+1);
  assert.equal((await f.get(a)).revision,(await f.get(b)).revision);
});
