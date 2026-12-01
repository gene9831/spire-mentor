const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PartyRun}=require('../engine/pkg/party');
const {decide}=require('./play-act.cjs');
test('a defeated enemy offers named private rewards with a gold amount and a working take button',()=>{
  const run=new PartyRun('SPIRE18',JSON.stringify(['Ironclad','Silent']),0);
  try{
    for(let n=0;n<90;n++){
      const i=n%2, view=JSON.parse(run.view(i)), s=view.step.state;
      if(s.party_combat_rewards){
        const reward=s.rewards.find(r=>r.type==='gold');
        assert.ok(reward && reward.gold>0);
        assert.equal(view.step.decision,'rewards');
        const option=s.options[reward.take_option_index];
        assert.ok(option.label.includes(String(reward.gold)));
        run.act(i,option.action,JSON.stringify(option.args));
        assert.equal(JSON.parse(run.view(i)).step.state.player.gold,s.player.gold+reward.gold);
        return;
      }
      const op=decide({...view,seat:i});
      if(op)run.act(i,op.action,JSON.stringify(op.args));
    }
    assert.fail('combat reward screen was not presented');
  }finally{run.free();}
});
