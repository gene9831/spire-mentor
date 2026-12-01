const {test} = require('node:test');
const assert = require('node:assert/strict');
const {PartyRun} = require('../engine/pkg/party');
test('starting decks show their owner color, card category, cost and base damage at Neow', () => {
  const run = new PartyRun('LANPARTY',JSON.stringify(['Ironclad','Silent']),0);
  try {
    for(const [seat,color] of ['red','green'].entries()){
      const view=JSON.parse(run.view(seat));
      const strike=view.step.state.player.deck.find(c=>c.id.startsWith('STRIKE_'));
      assert.equal(strike.color,color);
      assert.equal(strike.type,'Attack');
      assert.equal(Number(strike.cost),1);
      assert.match(strike.description,/6/);
      assert.ok(view.map.boss.id);
    }
  } finally {run.free();}
});
