// Drive only controls exposed by the game. An unexpected action or differing
// arguments are evidence of a UI/engine mismatch and fail the replay.
const assert = require('node:assert/strict');

async function perform(page, action, args, view) {
  const step = view.step;
  const state = step.state;
  const scene = page.locator('[data-scene="' + step.decision + '"]');
  if (view.revision != null) await page.locator('[data-revision="' + view.revision + '"]').waitFor();
  await scene.waitFor();
  const reveal = page.locator('.gs-treasure-reveal .gs-treasure-dismiss');
  if (await reveal.isVisible()) await reveal.click();
  const touch = await page.evaluate(() => matchMedia('(hover:none)').matches);
  async function choose() {
    switch (action) {
      case 'select_map_node':
        if (!view.map && !state.full_map) {
          return scene.locator('.gsm-choice').filter({hasText:'(' + args.col + ',' + args.row + ')'}).click();
        }
        return scene.locator('g[data-can][data-map-row="' + args.row + '"][data-map-col="' + args.col + '"] [data-hit]').click();
      case 'choose_option':
        await scene.locator('[data-option-index="' + args.option_index + '"]').click();
        if (args.target_seat != null) await page.locator('[data-target-seat="' + args.target_seat + '"]').click();
        return;
      case 'use_potion': {
        const slot = page.locator('[data-potion-slot="' + args.potion_index + '"]');
        const socket = slot.locator('.gs-potion-filled');
        if (touch) await socket.tap(); else await socket.hover();
        await slot.locator('.gs-potion-btn:not(.gs-potion-btn-dim)').click();
        const choices = state.potion_actions.filter(p => p.potion_index === args.potion_index);
        if (choices.length > 1) {
          const target = args.target_seat != null ? '[data-potion-seat="' + args.target_seat + '"]' : '[data-potion-enemy="' + args.target_index + '"]';
          await page.locator(target).click();
        }
        return;
      }
      case 'end_turn':
      case 'undo_end_turn': return scene.locator('.gs-endturn:enabled').click();
      case 'play_card': {
        const i = state.hand.findIndex(c => c.index === args.card_index);
        assert.ok(i >= 0, 'card is in this hand');
        const enemies = state.enemies || [];
        if (!touch && i < 9) {
          await page.keyboard.press(String(i + 1));
          if (args.target_index != null && enemies.length > 1) {
            const n = enemies.findIndex(e => e.index === args.target_index);
            assert.ok(n >= 0 && n < 9, 'target has an enemy hotkey');
            await page.keyboard.press(String(n + 1));
          }
        } else {
          const slot = scene.locator('.gs-handslot').filter({has:page.locator('[data-card-index="' + args.card_index + '"]')});
          await slot.locator('.gs-handslot-hit').click();
          if (touch && (args.target_index == null || enemies.length === 1)) {
            await scene.locator('[data-zoom-index="' + args.card_index + '"] .gs-zoomcard-hit').click();
          } else if (args.target_index != null && enemies.length > 1) {
            await scene.locator('[data-enemy-index="' + args.target_index + '"]').click();
          }
        }
        if (args.target_seat != null) await scene.locator('[data-target-seat="' + args.target_seat + '"]').click();
        return;
      }
      case 'select_cards': {
        const indices = String(args.indices).split(',').filter(Boolean);
        const max = state.max_select ?? 1;
        for (const index of indices) {
          const card = scene.locator('[data-select-index="' + index + '"] .gs-card').first();
          await card.click();
          if (touch && max === 1 && /^(upgrade|upgrade_in_hand)$/.test(state.context) && state.cards.some(c => c.upgrade_preview)) {
            await card.click();
          }
        }
        if (max > 1 && (state.min_select ?? 1) < max) await scene.locator('[data-choice="done"]').click();
        return;
      }
      case 'skip_select': return scene.locator('[data-choice="skip"]').click();
      case 'select_card_reward': return scene.locator('[data-card-reward="' + args.card_index + '"] .gs-card').click();
      case 'skip_card_reward': return scene.locator('.gs-cardreward-skip').click();
      case 'select_bundle': return scene.locator('[data-bundle-index="' + args.bundle_index + '"]').click();
      case 'leave_room': return scene.locator('.gs-shop-hexbtn').click();
      case 'take_reward':
        if (await scene.locator('[data-reward-index]').count()) {
          return scene.locator('[data-reward-index="' + args.reward_index + '"]').click();
        }
        break;
      case 'skip_reward':
        if (await scene.locator('.gs-treasure-pick').count()) return scene.locator('.gs-treasure-dismiss').click();
        break;
    }
    const number = (state.options || []).findIndex(o => o.action === action && Object.keys(args).every(k => o.args[k] === args[k]));
    assert.ok(number >= 0, action + ' must have a visible option');
    await scene.locator('[data-choice-number="' + number + '"]').click();
  }
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/actions'), {timeout:10000}),
    choose(),
  ]);
  const submitted = response.request().postDataJSON();
  assert.equal(submitted.action, action);
  assert.deepEqual(submitted.args, args);
  const result = await response.json();
  assert.ok(response.ok(), action + ': ' + JSON.stringify(result));
  return result;
}
module.exports = {perform};
