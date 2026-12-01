// Supply an origin serving the imported /assets/ tree. Only art comes from
// that host; the production UI and every room response are supplied locally.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {perform} = require('./ui-action.cjs');
const web = path.resolve(__dirname, '../../sts2-pycli/web');
const publicDir = path.resolve(__dirname, '../public');
const {chromium} = require(path.join(web, 'node_modules/playwright'));
const esbuild = require(path.join(web, 'node_modules/esbuild'));

function galleryFixtures() {
  const source = fs.readFileSync(path.join(web, 'src/gallery.tsx'), 'utf8');
  const {code} = esbuild.transformSync(source + '\nexport {screens};', {
    loader: 'tsx', format: 'cjs', jsxFactory: 'element',
  });
  // Read the fixture props rather than rendering a duplicate of the gallery.
  // Component markers let the test send each step to the normal room UI.
  const mod = {exports:{}};
  const imports = id => {
    if (id.endsWith('fixture-step.json')) return require(path.join(web, 'src', id));
    if (id.startsWith('./components/')) return path.basename(id);
    if (id === 'react-dom/client') return {createRoot:() => ({render(){}})};
    return {};
  };
  vm.runInNewContext(code, {
    require: imports, module: mod, exports: mod.exports, structuredClone,
    document: {getElementById:() => null},
    element:(type, props, ...children) => ({type, props, children}),
  });
  return mod.exports.screens;
}

function runFixtures() {
  // In the first act of this seed all three players meet the transform-two
  // event. Its minimum equals its maximum and its second pick submits both.
  const {PartyRun} = require('../engine/pkg/party');
  const {decide} = require('./play-act.cjs');
  const run = new PartyRun('LANPARTY',JSON.stringify(['Ironclad','Silent','Defect']),0);
  let loot;
  try {
    for (let round = 0; round < 250; round++) {
      for (let seat = 0; seat < 3; seat++) {
        const view = JSON.parse(run.view(seat));
        view.seat = seat;
        const state = view.step.state;
        if (!loot && state.party_combat_rewards) loot = view.step;
        if (loot && state.context === 'transform' && state.min_select === 2 && state.max_select === 2) {
          const indices = state.cards.slice(0,2).map(c => c.index).join(',');
          run.act(seat,'select_cards',JSON.stringify({indices}));
          assert.equal(JSON.parse(run.view(seat)).step.decision, 'map_select');
          return {loot,transform:view.step,indices};
        }
        const choice = decide(view);
        if (choice) run.act(seat,choice.action,JSON.stringify(choice.args));
      }
    }
    throw Error('Expected a two-card transformation in LANPARTY');
  } finally {
    run.free();
  }
}

const contentTypes = {
  '.html':'text/html', '.js':'application/javascript', '.css':'text/css',
  '.json':'application/json', '.ttf':'font/ttf', '.svg':'image/svg+xml',
};

async function checkViewport(browser, origin, screens, run, viewport, touch) {
  const context = await browser.newContext({
    viewport, isMobile:touch, hasTouch:touch, ignoreHTTPSErrors:true,
  });
  const page = await context.newPage();
  const roomCode = 'ABC234';
  const graph = screens.find(s => s.node.type === 'MapView').node.props.graphs[0].full_map;
  const room = {
    code:roomCode, seat:0, sequence:0, epoch:'0', revision:0, phase:'run',
    players:['Ironclad','Silent','Regent','Necrobinder'].map(character =>
      ({character, hp:60, max_hp:80, ready:true, ended:false})),
    map:graph, votes:[null,null,null,null], seed:'GALLERY', step:null, wait:null,
  };
  const errors = [];
  const loadedArt = new Set();
  page.on('response', response => {
    const url = new URL(response.url());
    if (response.ok() && url.origin === origin && url.pathname.startsWith('/assets/')) {
      loadedArt.add(url.pathname);
    }
  });
  let actions = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.addInitScript(code => {
    localStorage.setItem('spire-run-seat:' + code, crypto.randomUUID());
  }, roomCode);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      errors.push('Unexpected external request: ' + url.origin);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/rooms/')) {
      if (route.request().method() === 'POST') {
        room.sequence++;
        room.revision++;
      }
      return route.fulfill({json:room});
    }
    if (url.pathname.startsWith('/assets/') || url.pathname === '/wb-art-list.json') return route.continue();
    const file = path.join(publicDir, url.pathname === '/' ? 'index.html' : url.pathname);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return route.fulfill({path:file, contentType:contentTypes[path.extname(file)] || 'application/octet-stream'});
    }
    return route.fulfill({status:404, body:''});
  });

  async function display(step) {
    room.step = step;
    room.epoch = String(++room.revision);
    await page.locator('[data-revision="' + room.revision + '"]').waitFor();
  }
  async function use(verb, args) {
    await perform(page, verb, args, room);
    actions++;
  }
  function fixture(component) {
    return structuredClone(screens.find(s => s.node.type === component).node.props.step);
  }
  try {
    await page.goto(origin + '/?room=' + roomCode);
    for (const screen of screens) {
      const {node} = screen;
      const step = structuredClone(node.props?.step || {decision:'map_select',state:{},meta:{act:1,floor:1}});
      const state = step.state;
      room.map = node.type === 'MapChoices' ? null : graph;
      if (step.decision === 'map_select' && !state.choices) state.choices = graph.rows[0];
      if (node.type === 'div') state.room_reveal = node.children[0].props.reveal;
      if (!state.player?.name) state.player = {name:'Ironclad',hp:60,max_hp:80,block:0,gold:99};
      state.player.deck ??= [];
      state.player.relics ??= [];
      state.player.potions ??= [];
      await display(step);
      const fits = await page.locator('.lan-surface').evaluate(el =>
        el.clientWidth <= innerWidth + 1 && el.clientHeight > 90);
      assert.ok(fits, screen.label + ' must fit the viewport');
      if (node.type === 'div') {
        await page.locator('.gs-treasure-reveal .gs-treasure-dismiss').click();
        continue;
      }
      switch (step.decision) {
        case 'combat_play':
          if (screen.label === 'Combat (dark theme)') {
            const card = state.hand[0];
            const args = {card_index:card.index};
            if (card.target_type === 'AnyEnemy') args.target_index = state.enemies[0].index;
            await use('play_card', args);
          }
          await use('end_turn', {});
          break;
        case 'event_choice': await use('choose_option',{option_index:state.event_options[0].index}); break;
        case 'shop': await use('leave_room',{}); break;
        case 'rewards': await use('take_reward',{reward_index:0}); break;
        case 'rest_site': await use('choose_option',{option_index:0}); break;
        case 'card_reward':
          await use('select_card_reward',{card_index:1});
          await use('skip_card_reward',{});
          break;
        case 'card_select': await use('select_cards',{indices:state.max_select === 2 ? '0,1' : '0'}); break;
        case 'bundle_select': await use('select_bundle',{bundle_index:1}); break;
        case 'map_select': {
          const {col,row} = state.choices[1];
          await use('select_map_node',{col,row});
          break;
        }
        case 'game_over': await page.getByText(/胜利/).first().waitFor(); break;
        default: throw Error('Missing gallery action for ' + screen.label);
      }
      assert.deepEqual(errors, [], screen.label);
    }

    await display(run.transform);
    await use('select_cards',{indices:run.indices});
    await display(run.loot);
    await page.getByRole('heading',{name:'战利品'}).waitFor();
    const reward = run.loot.state.rewards.find(item => item.type === 'gold');
    assert.ok(reward.gold > 0);
    await page.getByRole('button',{name:'领取' + reward.name,exact:true}).waitFor();
    for (const option of [reward.take_option_index, reward.skip_option_index,
      run.loot.state.options.find(o => o.proceed).args.option_index]) {
      await use('choose_option',{option_index:option});
    }
    const camp = fixture('RestSite');
    camp.state.rest_options.push({index:3,option_id:'MEND',name:'愈合',is_enabled:true});
    await display(camp);
    await use('choose_option',{option_index:3,target_seat:2});

    const battle = fixture('Board');
    Object.assign(battle.state.hand[0], {index:0,uid:33,target_type:'AnyAlly',target_seats:[1,2,3],can_play:true});
    await display(battle);
    await use('play_card',{card_index:0,card_uid:33,target_seat:3});
    battle.state.player.potions = [{name:'敌人药水'},{name:'队友药水'},{name:'限定目标'}];
    battle.state.enemies.push({...battle.state.enemies[0],index:1,name:'第二个敌人'});
    battle.state.potion_actions = [
      {potion_index:0,target_index:0},{potion_index:0,target_index:1},
      {potion_index:1,target_seat:1},{potion_index:1,target_seat:2},{potion_index:2,target_index:0},
    ];
    await display(battle);
    for (const action of [1,3,4]) await use('use_potion',battle.state.potion_actions[action]);

    const map = fixture('MapChoices');
    room.map = graph;
    map.state.choices = graph.rows[0];
    const [oldVote,newVote] = map.state.choices;
    room.votes[0] = {col:oldVote.col,row:oldVote.row};
    room.wait = '已投票，等待其他玩家';
    await display(map);
    await use('select_map_node',{col:newVote.col,row:newVote.row});

    const chest = fixture('ChestRewards');
    chest.state.party_treasure = true;
    delete chest.state.chest_picks_left;
    room.votes[0] = 0;
    await display(chest);
    await use('take_reward',{reward_index:1});
    assert.deepEqual(errors,[]);
    assert.ok([...loadedArt].some(file => file.startsWith('/assets/character_sprites/')),
      'The supplied LAN origin must serve imported character art');
    console.log(JSON.stringify({viewport, touch, scenes:screens.length, actions, artFiles:loadedArt.size, errors:errors.length}));
  } finally {
    await context.close();
  }
}

async function main() {
  const origin = new URL(process.argv[2] || 'http://127.0.0.1:4173').origin;
  const screens = galleryFixtures();
  const run = runFixtures();
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']});
  try {
    await checkViewport(browser, origin, screens, run, {width:1280,height:800}, false);
    await checkViewport(browser, origin, screens, run, {width:390,height:844}, true);
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
