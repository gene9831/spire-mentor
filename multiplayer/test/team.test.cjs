const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PartyRun}=require('../engine/pkg/party');
const {decide}=require('./play-act.cjs');

function reachMap(run, size) {
  for(let i=0;i<size;i++){
    let steps=0;
    for(;;){
      const view=JSON.parse(run.view(i));
      if(view.step.decision==='map_select')break;
      assert.ok(++steps<=20,'a seat can finish Neow');
      const option=decide({...view,seat:i});
      run.act(i,option.action,JSON.stringify(option.args));
    }
  }
}
test('players can revise their map vote before the last seat chooses; a defeat ends the run for everyone',()=>{
  const chars=['Ironclad','Silent','Defect','Regent'];
  const run=new PartyRun('X34PFXGPYZ1F',JSON.stringify(chars),0);
  const view=i=>JSON.parse(run.view(i));
  const act=(i,a,args)=>run.act(i,a,JSON.stringify(args));
  try {
    reachMap(run,4);
    const choices=view(0).step.state.options.filter(o=>o.action==='select_map_node');
    assert.ok(choices.length>=2);
    act(0,choices[0].action,choices[0].args);
    act(0,choices[1].action,choices[1].args);
    for(const seat of [1,2])act(seat,choices[0].action,choices[0].args);
    assert.deepEqual(view(3).votes,[choices[1].args,choices[0].args,choices[0].args,null]);
    assert.equal(view(3).step.decision,'map_select');
    act(3,choices[1].action,choices[1].args);
    const room=view(0).map.current;
    for(let i=0;i<4;i++){
      assert.equal(view(i).step.decision,'combat_play');
      assert.deepEqual(view(i).map.current,room);
    }
    for(let round=0;round<100 && view(0).step.decision!=='game_over';round++){
      for(let i=0;i<4;i++){
        const v=view(i);
        if(v.step.decision==='combat_play' && !v.ended[i])act(i,'end_turn',{});
        else if(v.step.decision==='card_select'){
          const option=decide({...v,seat:i});
          act(i,option.action,option.args);
        }
      }
    }
    for(let i=0;i<4;i++){
      const s=view(i).step;
      assert.equal(s.decision,'game_over');
      assert.equal(s.state.player.hp,0);
    }
  } finally {run.free();}
});

test('a shop purchase charges the buyer and leaves the other shopper’s gold and stock intact',()=>{
  const run=new PartyRun('SPIRE18',JSON.stringify(['Ironclad','Silent']),0);
  const view=i=>JSON.parse(run.view(i));
  try{
    for(let n=0;n<400;n++){
      const seat=n%2, before=view(seat);
      if(before.step.decision==='shop'){
        const state=before.step.state, other=1-seat;
        const teammate=view(other).step.state;
        const purchase=state.options.find(o=>o.action==='buy_card' && o.enabled);
        assert.ok(purchase);
        const card=state.cards.find(c=>c.index===purchase.args.card_index);
        run.act(seat,purchase.action,JSON.stringify(purchase.args));
        const after=view(seat).step.state;
        assert.equal(after.player.gold,state.player.gold-card.cost);
        assert.deepEqual(after.player.deck.map(c=>c.id),[...state.player.deck.map(c=>c.id),card.id]);
        assert.deepEqual(view(other).step.state.cards,teammate.cards);
        assert.equal(view(other).step.state.player.gold,teammate.player.gold);
        return;
      }
      const op=decide({...before,seat});
      if(op)run.act(seat,op.action,JSON.stringify(op.args));
    }
    assert.fail('the party did not reach a merchant');
  }finally{run.free();}
});
