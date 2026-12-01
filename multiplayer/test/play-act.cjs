// Choose from the same options presented to each browser. The recording contains
// ordinary PartyRun actions and can be replayed without access to engine state.
const assert = require('node:assert/strict');

function incoming(enemy) {
  return (enemy.intents || []).reduce((total, intent) =>
    total + (Number(intent.damage) || 0) * (Number(intent.hits || intent.repeat) || 1), 0);
}

function chooseCombat(s, view, seat) {
  if (view.ended[seat]) return null;
  const enemies = s.enemies.filter(e => e.hp > 0);
  const threat = enemies.reduce((total, enemy) => total + incoming(enemy), 0);
  const need = Math.max(0, threat - (s.player.block || 0));
  const choices = [];
  for (const card of s.hand.filter(c => c.can_play)) {
    const targets = card.target_type === 'AnyEnemy' ? enemies : [null];
    for (const enemy of targets) {
      const stats = card.stats || {};
      const hit = Number(card.damage_preview?.[enemy?.index] ?? stats.damage) || 0;
      const hits = Number(stats.hits || stats.repeat) || 1;
      let damage = hit * hits;
      if (card.target_type === 'AllEnemies') damage *= enemies.length;
      const cost = Math.max(1, Number(card.cost) || 1);
      let score = (damage + Math.min(need, stats.block || 0) * 1.55) / cost;
      if (enemy) {
        score += 4 / (1 + (enemy.hp + (enemy.block || 0)) / 15);
        if (damage >= enemy.hp + (enemy.block || 0)) score += 12 + incoming(enemy);
      }
      if (card.id === 'BASH' && enemy && !enemy.powers.some(p => /vulnerable/i.test(p.id || p.name))) score += 10;
      if (card.id === 'NEUTRALIZE') score += 10;
      if (/INFLAME|DEMON_FORM|FOOTWORK|ECHO_FORM|DEFRAGMENT|BIASED_COGNITION|AFTER_IMAGE|NOXIOUS_FUMES/.test(card.id)) score += 17;
      if (/BALL_LIGHTNING|COLD_SNAP|DOOM_AND_GLOOM|GLACIER|COMPILE_DRIVER|SWORD_BOOMERANG|BLADE_DANCE|FAN_OF_KNIVES/.test(card.id)) score += 6;
      if (/ZAP/.test(card.id)) score += 7;
      if (/DUALCAST/.test(card.id) && (s.player.orbs || []).length) score += 10;
      if (card.cost === 0) score += 3;
      const args = {card_index: card.index, card_uid: card.uid};
      if (enemy) args.target_index = enemy.index;
      if (card.target_seats?.length) args.target_seat = card.target_seats[0];
      choices.push({score, action:'play_card', args});
    }
  }
  choices.sort((a,b) => b.score - a.score);
  if (choices.length && choices[0].score > 0) return choices[0];
  return s.can_end_turn === false ? null : {action:'end_turn', args:{}};
}

function route(map, choices) {
  const nodes = new Map((map?.rows || []).flat().map(n => [n.row+','+n.col,n]));
  const memo = new Map();
  const weights = {RestSite:11, Rest:11, Treasure:7, Shop:4, Merchant:4, Unknown:2, Monster:0, Elite:-16};
  function value(n) {
    const key = n.row+','+n.col;
    if (memo.has(key)) return memo.get(key);
    const node = nodes.get(key) || n;
    const children = node.children || [];
    const next = children.length ? Math.max(...children.map(value)) : 0;
    const score = (weights[node.type] || 0) + 0.95 * next;
    memo.set(key, score);
    return score;
  }
  return choices.slice().sort((a,b) => value(b)-value(a))[0];
}

function cardReward(card) {
  if (!card) return -1;
  if (/INFLAME|DEMON_FORM|NOXIOUS_FUMES|BALL_LIGHTNING|GLACIER|BLADE_DANCE|AFTER_IMAGE|DEFRAGMENT|DASH|CARNAGE|BIASED_COGNITION|ELECTRODYNAMICS|GLASS_KNIFE|DOOM_AND_GLOOM|BLUDGEON/.test(card.id)) return 8;
  if (/COLD_SNAP|CLEAVE|IRON_WAVE|POMMEL_STRIKE|SHRUG_IT_OFF|SWEEPING_BEAM|RAMPAGE|THUNDERCLAP|DAGGER_SPRAY|POISONED_STAB|FLYING_KNEE|PERFECTED_STRIKE|CRUSH_UNDER|LEADING_STRIKE|SWORD_BOOMERANG/.test(card.id)) return 6;
  if (/对所有敌人造成|中毒|虚弱|易伤/.test(card.description) && /伤害/.test(card.description)) return 4;
  return 0;
}

function decide(view) {
  const {step,wait,seat=0} = view;
  const s = step.state;
  if (wait || !s) return null;
  if (step.decision === 'combat_play') return chooseCombat(s,view,seat);
  const opts = (s.options || []).filter(o => o.enabled !== false);
  if (!opts.length) return null;
  let option;
  if (step.decision === 'map_select') {
    const choice = route(view.map,s.choices);
    option = opts.find(o => o.args.col === choice.col && o.args.row === choice.row);
  } else if (step.decision === 'shop') {
    option = opts.find(o => /leave|proceed/.test(o.action));
  } else if (step.decision === 'rest_site') {
    option = opts.find(o => /休息|rest|heal/i.test(o.label));
  } else if (step.decision === 'card_reward') {
    const best = s.cards.slice().sort((a,b) => cardReward(b)-cardReward(a))[0];
    option = cardReward(best) > 0 ? opts.find(o => o.args.card_index === best.index) : opts.find(o => /skip/.test(o.action));
  } else if (step.decision === 'event_choice') {
    const safe = s.event_options?.find(e => !e.is_locked && /结伴同行/.test(e.title));
    if (safe) option = opts.find(o => o.args.option_index===safe.index);
  } else if (step.decision === 'card_select' && s.min_select > 1) {
    const picks = opts.filter(o => o.action === 'select_cards').slice(0,s.min_select);
    if (picks.length === s.min_select) {
      option = {action:'select_cards', args:{indices:picks.map(o=>o.args.indices).join(',')}};
    }
  } else if (step.decision === 'card_select' && /discard/i.test(s.context)) {
    const discard = s.cards.find(c => /DEFEND|STRIKE/.test(c.id));
    if (discard) option = opts.find(o => String(o.args.indices) === String(discard.index));
  }
  return option || opts[0];
}

function drive(count,seed,limit=3000) {
  const {PartyRun} = require('../engine/pkg/party');
  const characters = (process.env.ROSTER?.split(',') || ['Ironclad','Silent','Defect','Regent']).slice(0,count);
  assert.equal(characters.length,count);
  const run = new PartyRun(seed,JSON.stringify(characters),0);
  const history = [], screens = new Set();
  let floor=0, smallestHp=1000, bossPoint=null, boss=false;
  try {
    for (let k=0; k<limit; k++) {
      let acted=false;
      for (let seat=0; seat<count; seat++) {
        const view=JSON.parse(run.view(seat));
        view.seat=seat;
        const step=view.step;
        const s=step.state;
        if (step.meta.act===2 && step.decision==='map_select') {
          if (Array.from({length:count},(_,i)=>JSON.parse(run.view(i)).step).every(x=>x.meta.act===2 && x.decision==='map_select')) {
            assert.ok(boss,'first-act boss combat must have been played');
            return {count,seed,characters,history,screens:[...screens],floor,smallestHp,boss:bossPoint,final:{act:2,decision:'map_select'}};
          }
          continue;
        }
        if (step.decision==='game_over') throw Error('party lost');
        screens.add(step.decision);
        if (step.meta.floor>floor) {
          floor=step.meta.floor;
          if (process.env.VERBOSE) console.log('floor',floor,step.decision,s.player.hp);
        }
        if (step.meta.act===1 && view.map?.boss) bossPoint=view.map.boss;
        if (step.meta.act===1 && step.decision==='combat_play' && bossPoint &&
            step.meta.bg_row===bossPoint.row && step.meta.bg_col===bossPoint.col) boss=true;
        smallestHp=Math.min(smallestHp,s.player.hp);
        const action=decide(view);
        if (!action) continue;
        try {run.act(seat,action.action,JSON.stringify(action.args));}
        catch (e) {throw Error('seat '+seat+' '+step.decision+' '+JSON.stringify(action)+' '+e.message);}
        history.push([seat,action.action,action.args]);
        acted=true;
      }
      if (!acted) throw Error('no player can act');
    }
    throw Error('action limit');
  } catch (e) {throw Error(count+'p '+seed+' floor '+floor+' after '+history.length+' actions: '+e.message);}
  finally {run.free();}
}
module.exports={drive,decide};
if (require.main===module) {
  const count=Number(process.argv[2]) || 2;
  const {history,...result}=drive(count,process.argv[3] || (count===3 ? 'LANPARTY' : 'SPIRE18'));
  if (process.argv[4]) require('node:fs').writeFileSync(process.argv[4],JSON.stringify({...result,history}));
  console.log({...result,actions:history.length});
}
