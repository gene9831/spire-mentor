const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {RoomStore}=require('../server/rooms.cjs');
const {PartyRun}=require('../engine/pkg/party');
const {decide}=require('./play-act.cjs');

test('reopening a saved fight restores both hands, damage, pending turn and seat credentials', t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'spire-run-'));
  const open=()=>new RoomStore(path.join(dir,'rooms.sqlite'),(s,r,a)=>new PartyRun(s,r,a),'test-current');
  let store=open();
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const host=store.admit(null,{seed:'LANPARTY'});
  const sessions=[host,store.admit(host.code,{})];
  const view=i=>store.read(host.code,sessions[i].token);
  const send=(i,action,args)=>{
    const {epoch,sequence}=view(i);
    return store.action(host.code,sessions[i].token,{action,args,epoch,sequence});
  };
  for(const i of [0,1])send(i,'ready',{ready:true});
  for(let n=0;n<60 && view(0).step.decision!=='combat_play';n++){
    for(const i of [0,1]){
      const v=view(i);
      if(v.step.decision==='combat_play')break;
      const opt=decide(v);
      if(opt)send(i,opt.action,opt.args);
    }
  }
  const s=view(0).step.state;
  const attack=s.hand.find(c=>c.can_play && c.target_type==='AnyEnemy');
  const enemy=s.enemies[0];
  send(0,'play_card',{card_index:attack.index,card_uid:attack.uid,target_index:enemy.index});
  send(0,'end_turn',{});
  const before=[view(0),view(1)];
  assert.deepEqual(before[1].ended,[true,false]);
  assert.ok(before[1].step.state.enemies[0].hp < enemy.hp);
  store.close();
  store=open();
  assert.deepEqual([view(0),view(1)],before);
  send(1,'end_turn',{});
  assert.equal(view(0).step.state.round,s.round+1);
});
