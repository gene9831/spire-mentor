const {test}=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('../../sts2-pycli/tests/fixtures/realgame_instinct/coop_map_choice.json');
test('the native multiplayer recording has the same first act graph, boss and starting paths',()=>{
  const {RunSeat}=require('../engine/pkg/party.js');
  const game=new RunSeat('Ironclad',fixture.seed,'overgrowth',0,2);
  try {
    const map=JSON.parse(game.map());
    const byCoord=(left,right)=>left.row-right.row||left.col-right.col;
    const coords=nodes=>nodes.map(({row,col})=>({row,col})).sort(byCoord);
    const graph=nodes=>nodes.filter(n=>n.row>0 && n.row<fixture.map.boss.row).map(n=>({row:n.row,col:n.col,type:n.type,children:coords(n.children)})).sort(byCoord);
    assert.deepEqual(graph(map.rows.flat()),graph(fixture.map.nodes));
    assert.deepEqual(coords([map.boss]),coords([fixture.map.boss]));
    assert.equal(map.boss.id,fixture.map.boss.id);
    assert.deepEqual(coords(map.rows[0][0].children),coords(fixture.nodes));
  }finally{game.free();}
});

test('Massive Scroll grants one selected multiplayer card or allows skipping the offer',()=>{
  const {PartyRun}=require('../engine/pkg/party.js');
  const rec=require('../../sts2-pycli/tests/fixtures/realgame_instinct/coop_neow_massive_scroll.json');
  for (const take of [true,false]) {
    const party=new PartyRun(rec.seed,JSON.stringify(['Silent','Ironclad']),0);
    const step=seat=>JSON.parse(party.view(seat)).step;
    try {
      const before=step(1).state.player.deck.map(c=>c.id);
      party.act(1,'choose_option',JSON.stringify({option_index:rec.options.find(o=>o.relic_id==='MASSIVE_SCROLL').index}));
      const choice=step(1);
      assert.equal(choice.decision,'card_select');
      assert.equal(choice.state.can_skip,true);
      assert.equal(choice.state.max_select,1);
      const ids=choice.state.cards.map(c=>c.id);
      assert.equal(new Set(ids).size,3);
      if(take) party.act(1,'select_cards',JSON.stringify({indices:'1'}));
      else party.act(1,'skip_select','{}');
      assert.equal(step(1).decision,'map_select');
      assert.deepEqual(step(1).state.player.deck.map(c=>c.id),take?[...before,ids[1]]:before);
      assert.equal(step(0).decision,'event_choice');
    } finally {party.free();}
  }
});
test('a real two-player Neow roll includes the multiplayer relic in recorded order',()=>{
  const {PartyRun}=require('../engine/pkg/party.js');
  const rec=require('../../sts2-pycli/tests/fixtures/realgame_instinct/coop_neow_massive_scroll.json');
  // The recording's player has Burning Blood. The private event RNG matches seat 1.
  const party=new PartyRun(rec.seed,JSON.stringify(['Silent','Ironclad']),0);
  try {
    const offers=JSON.parse(party.view(1)).step.state.event_options.map(o=>o.image);
    assert.deepEqual(offers,rec.options.map(o=>`/assets/relic_atlas/${o.relic_id.toLowerCase()}.png`));
  }finally{party.free();}
});
