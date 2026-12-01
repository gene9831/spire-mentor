const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PartyRun}=require('../engine/pkg/party.js');

for(const size of [2,3,4]) test(size+' seats share an enemy, retain their own energy and advance one enemy turn together',()=>{
  const chars=['Ironclad','Silent','Defect','Regent'].slice(0,size);
  const run=new PartyRun('X34PFXGPYZ1F',JSON.stringify(chars),0);
  const view=s=>JSON.parse(run.view(s));
  const act=(s,verb,args={})=>run.act(s,verb,JSON.stringify(args));
  try {
    for(let i=0;i<size;i++){
      for(let n=0;n<12;n++){
        const {step,wait}=view(i);
        if(wait||['map_select','combat_play'].includes(step.decision))break;
        const o=step.state.options.find(o=>o.enabled);
        assert.ok(o,'legal Neow option'); act(i,o.action,o.args);
      }
    }
    const options=view(0).step.state.options;
    const node=options.find(o=>o.action==='select_map_node');
    assert.ok(node,'reachable combat');for(let i=0;i<size;i++)act(i,node.action,node.args);
    const first=view(0).step.state;
    assert.ok(first.enemies.length>0);
    assert.equal(first.enemies[0].max_hp,Math.floor(39*size*11/10));
    for(let i=0;i<size;i++){
      assert.ok(view(i).step.state.hand.length>0,chars[i]+' drew cards');
      assert.deepEqual(view(i).step.state.enemies.map(e=>e.hp),first.enemies.map(e=>e.hp));
    }
    const last=size-1;
    let hit;
    for(let n=0;n<3;n++){
      hit=view(last).step.state.hand.find(c=>c.id.startsWith('STRIKE_') && c.can_play);
      if(hit)break;
      for(let i=0;i<size;i++) act(i,'end_turn');
    }
    assert.ok(hit,'active player drew a strike');
    const before=view(0).step.state;
    const attackerEnergy=view(last).step.state.energy;
    act(last,'play_card',{card_index:hit.index,target_index:0});
    assert.ok(view(0).step.state.enemies[0].hp<before.enemies[0].hp);
    assert.equal(view(0).step.state.energy,before.energy);
    assert.equal(view(last).step.state.energy,attackerEnergy-hit.cost);
    for(let i=1;i<size;i++)act(i,'end_turn');
    assert.equal(view(0).step.state.round,before.round);
    act(0,'end_turn');
    for(let i=0;i<size;i++)assert.equal(view(i).step.state.round,before.round+1);
  }finally{run.free();}
});

test('two owners finish concurrent discard choices, in either order, while a third teammate attacks',()=>{
  const run=new PartyRun('X34PFXGPYZ1F',JSON.stringify(['Silent','Silent','Defect']),0);
  const view=i=>JSON.parse(run.view(i)).step;
  const act=(i,action,args)=>run.act(i,action,JSON.stringify(args));
  try {
    for(let i=0;i<3;i++){
      for(let n=0;n<12 && view(i).decision!=='map_select';n++){
        const {action,args}=view(i).state.options.find(o=>o.enabled);act(i,action,args);
      }
    }
    const node=view(0).state.options.find(o=>o.action==='select_map_node');
    for(let i=0;i<3;i++)act(i,node.action,node.args);
    // Both Silent characters need their discard card in hand in the same
    // round. The choice of Neow gift can shift the seeded opening shuffle.
    let ready;
    for(let turn=0;turn<8;turn++){
      ready=[0,1].every(i=>view(i).state.hand.some(c=>c.id==='SURVIVOR')) &&
        view(2).state.hand.some(c=>c.id==='STRIKE_DEFECT');
      if(ready) break;
      for(let i=0;i<3;i++) act(i,'end_turn',{});
    }
    assert.ok(ready,'all three players drew their test cards');
    for(let i=0;i<2;i++){
      const card=view(i).state.hand.find(c=>c.id==='SURVIVOR');
      act(i,'play_card',{card_index:card.index,card_uid:card.uid});
      assert.equal(view(i).decision,'card_select');
    }
    const third=view(2).state.hand.find(c=>c.id==='STRIKE_DEFECT');
    const hp=view(2).state.enemies[0].hp;
    act(2,'play_card',{card_index:third.index,card_uid:third.uid,target_index:0});
    assert.ok(view(2).state.enemies[0].hp<hp);
    for(const i of [1,0]){
      const {action,args}=view(i).state.options.find(o=>o.enabled);act(i,action,args);
      assert.equal(view(i).decision,'combat_play');
      if(i===1)assert.equal(view(0).decision,'card_select');
    }
  } finally {run.free();}
});

test('a four-player Massive Scroll card grants block to the chosen teammate alone',()=>{
  const characters=['Silent','Ironclad','Defect','Regent'];
  const party=new PartyRun('KZUFM0ANBN5Q',JSON.stringify(characters),0);
  const view=seat=>JSON.parse(party.view(seat));
  const act=(seat,action,args)=>party.act(seat,action,JSON.stringify(args));
  try {
    for(let seat=0;seat<characters.length;seat++) {
      const options=view(seat).step.state.event_options;
      const scroll=options.find(o=>o.image?.includes('massive_scroll'));
      act(seat,'choose_option',{option_index:scroll?.index??0});
    }
    const shield=view(1).step.state.cards.find(c=>c.id==='DEMONIC_SHIELD');
    assert.ok(shield,'Massive Scroll offers Demonic Shield');
    act(1,'select_cards',{indices:String(shield.index)});
    const node=view(0).step.state.choices.find(c=>c.col===1);
    for(let seat=0;seat<4;seat++)act(seat,'select_map_node',{col:node.col,row:node.row});
    const defend=view(1).step.state.hand.find(c=>c.can_play && c.stats?.block>0);
    act(1,'play_card',{card_index:defend.index,card_uid:defend.uid});
    const before=view(1),card=before.step.state.hand.find(c=>c.id==='DEMONIC_SHIELD');
    assert.deepEqual(card.target_seats,[0,2,3]);
    act(1,'play_card',{card_index:card.index,card_uid:card.uid,target_seat:3});
    const after=view(1).players;
    assert.equal(after[1].hp,before.players[1].hp-1);
    assert.deepEqual(after.map(p=>p.block),[0,5,0,5]);
  } finally {party.free();}
});
