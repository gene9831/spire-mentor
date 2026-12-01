use crate::{RunSeat, error};
use serde_json::{Value, json};
use sts2_core::run_manager::ActionResult;
use sts2_core::{Action, CardUid, CombatPhase, CombatState, StepResult, coop};
use wasm_bindgen::JsError;

// A card's suspended handler belongs to the player who initiated it. The
// continuation and play pile must follow the same player when another
// browser acts before the choice is resolved.
#[derive(Clone, Default)]
struct Suspended {
    card: Option<CardUid>,
    choice: Option<sts2_core::PendingChoice>,
    play: Option<sts2_core::PendingPlay>,
    draw: Option<sts2_core::PendingDrawResume>,
    cluster: Option<sts2_core::PendingClusterResume>,
    collect: Option<sts2_core::PendingCollectResume>,
    autoplay: Option<Box<sts2_core::PendingAutoplayResume>>,
    potion: Option<sts2_core::PendingPotionHookResume>,
    curse_choice: Option<u8>,
    snecko: bool,
}
impl Suspended {
    fn exchange(&mut self, board: &mut CombatState) {
        use std::mem::swap;
        swap(&mut self.card, &mut board.resolving_card);
        swap(&mut self.choice, &mut board.pending_choice);
        swap(&mut self.play, &mut board.pending_play);
        swap(&mut self.draw, &mut board.pending_draw_resume);
        swap(&mut self.cluster, &mut board.pending_cluster_resume);
        swap(&mut self.collect, &mut board.pending_collect_resume);
        swap(&mut self.autoplay, &mut board.pending_autoplay_resume);
        swap(&mut self.potion, &mut board.pending_potion_hook_resume);
        swap(&mut self.curse_choice, &mut board.pending_curse_choice);
        swap(&mut self.snecko, &mut board.pending_snecko_cost_randomize);
    }
}

#[derive(Clone)]
struct Prompt {
    board: CombatState,
    owner: usize,
}

#[derive(Clone)]
enum Operation {
    Start,
    Player {
        actor: usize,
        verb: String,
        args: Value,
    },
}

// The upstream simulation calls its chooser synchronously inside some relic,
// teammate and monster hooks. Replay the same seeded action with the recorded
// human answers. Until every such callback has an answer the trial result is
// discarded; the UI receives the board at the first unanswered callback.
#[derive(Clone)]
struct Deferred {
    operation: Operation,
    answers: Vec<Action>,
    prompt: Prompt,
}
#[derive(Clone)]
pub struct SharedCombat {
    board: CombatState,
    ready: Vec<bool>,
    waiting: Vec<Suspended>,
    phase_owner: Option<usize>,
    deferred: Option<Box<Deferred>>,
}

fn player_at(board: &CombatState, seat: usize) -> &sts2_core::PlayerCombatState {
    match coop::ally_of_seat(board, seat as u8) {
        Some(ally) => &board.allies[ally],
        None => &board.player,
    }
}

fn switch_to(board: &mut CombatState, seat: usize) {
    if let Some(ally) = coop::ally_of_seat(board, seat as u8) {
        coop::swap_seat(board, ally);
    }
}

fn index(args: &Value, key: &str) -> Option<usize> {
    args.get(key)?.as_u64()?.try_into().ok()
}

fn card_action(board: &CombatState, args: &Value) -> Result<Action, JsError> {
    let slot = index(args, "card_index").ok_or_else(|| error("请选择手牌"))?;
    let uid = board
        .player
        .hand
        .get(slot)
        .ok_or_else(|| error("手牌已离开原位"))?;
    if let Some(seen) = args.get("card_uid") {
        if seen.as_u64() != Some(u64::from(uid.get())) {
            return Err(error("手牌已变化，请重新选择"));
        }
    }
    let target = index(args, "target_index");
    let target_seat = index(args, "target_seat");
    let only_ally = sole_target_for(board, *uid);
    let actions = sts2_core::legal_actions(board);
    let candidate = actions.iter().find(|a| match **a {
        Action::PlayCard {
            hand_index,
            target: t,
        } => {
            usize::from(hand_index) == slot
                && (target_seat.is_none() || target_seat == only_ally)
                && t.map(usize::from) == target
        }
        Action::PlayCardAtAlly { hand_index, ally } => {
            usize::from(hand_index) == slot
                && target.is_none()
                && target_seat == Some(usize::from(board.coop.stash[usize::from(ally)].seat))
        }
        _ => false,
    });
    candidate
        .cloned()
        .ok_or_else(|| error("当前不能将这张牌打向所选目标"))
}

fn sole_target_for(board: &CombatState, uid: CardUid) -> Option<usize> {
    let card = sts2_core::card_by_uid(&board.cards, uid)?;
    if !sts2_core::card_effects::card_is_any_ally(card.card_id) {
        return None;
    }
    let living = coop::any_ally_targets(board);
    if living.len() == 1 {
        Some(usize::from(board.coop.stash[usize::from(living[0])].seat))
    } else {
        None
    }
}

fn choice_indices(args: &Value) -> Result<Vec<u8>, JsError> {
    let v = &args["indices"];
    if let Some(values) = v.as_array() {
        return values
            .iter()
            .map(|v| {
                v.as_u64()
                    .and_then(|n| n.try_into().ok())
                    .ok_or_else(|| error("选牌索引无效"))
            })
            .collect();
    }
    if let Some(s) = v.as_str() {
        return s
            .split(',')
            .filter(|i| !i.trim().is_empty())
            .map(|i| i.trim().parse().map_err(|_| error("选牌索引无效")))
            .collect();
    }
    Err(error("缺少选牌索引"))
}

fn validated_choice(board: &CombatState, verb: &str, args: &Value) -> Result<Vec<u8>, JsError> {
    let pc = board
        .pending_choice
        .as_ref()
        .ok_or_else(|| error("当前没有需要处理的选牌"))?;
    let selected = if verb == "skip_select" {
        vec![]
    } else {
        choice_indices(args)?
    };
    let mut unique = selected.clone();
    unique.sort_unstable();
    unique.dedup();
    if selected.len() != unique.len()
        || selected.iter().any(|i| usize::from(*i) >= pc.options.len())
        || selected.len() > usize::from(pc.max_select)
        || (selected.len() < usize::from(pc.min_select) && !(selected.is_empty() && pc.can_skip))
    {
        return Err(error("所选卡牌或数量无效"));
    }
    Ok(selected)
}

impl SharedCombat {
    pub fn open(seats: &mut [RunSeat]) -> Result<Self, JsError> {
        let prepared: Vec<_> = seats
            .iter()
            .map(|s| {
                s.game
                    .combat_state()
                    .cloned()
                    .ok_or_else(|| error("存在尚未进入战斗的座位"))
            })
            .collect::<Result<_, _>>()?;
        let mut boards = prepared.into_iter();
        let mut board = boards.next().ok_or_else(|| error("缺少参战玩家"))?;
        if board.phase != CombatPhase::Setup || board.allies.len() + 1 != seats.len() {
            return Err(error("队伍战斗初始化不完整"));
        }
        coop::open_seats(&mut board);
        board.coop.full = true;
        for (ally, mut other) in boards.enumerate() {
            if other.phase != CombatPhase::Setup {
                return Err(error("队友战斗阶段错误"));
            }
            let offset = board.cards.len() as u32;
            for card in other.cards.iter() {
                let mut owned = *card;
                owned.uid =
                    CardUid::new(offset + card.uid.get()).ok_or_else(|| error("牌组容量错误"))?;
                board.cards.push(owned);
            }
            for uid in &mut other.player.draw {
                *uid = CardUid::new(offset + uid.get()).unwrap();
            }
            other.player.creature_uid = None;
            board.allies[ally] = other.player;
            let stash = &mut board.coop.stash[ally];
            stash.relics = other.relics;
            stash.hosted = Some(Box::new(coop::HostedSeat {
                gold: other.gold,
                deck_link: other.deck_link.map(|mut link| {
                    link.first_uid += offset;
                    link
                }),
                rewards: other.run_rng.rewards,
                shops: other.run_rng.shops,
                transformations: other.run_rng.transformations,
                non_combat_generation: other.run_rng.non_combat_generation,
            }));
        }
        for uid in board.enemy_uids.clone() {
            board.apply_creature_spawn_buffs(uid);
        }
        let count = seats.len();
        let mut result = Self {
            board,
            ready: vec![false; count],
            waiting: vec![Suspended::default(); count],
            phase_owner: None,
            deferred: None,
        };
        result.attempt(Operation::Start, Vec::new())?;
        Ok(result)
    }
    fn attempt(&mut self, op: Operation, answers: Vec<Action>) -> Result<(), JsError> {
        use std::{cell::RefCell, rc::Rc};
        let captured = Rc::new(RefCell::new(None));
        let prompt_slot = Rc::clone(&captured);
        let mut supplied = answers.clone().into_iter();
        let callback = Box::new(
            move |board: &CombatState,
                  _ally: usize,
                  options: &[sts2_core::ChoiceOption],
                  actions: &[Action]| {
                if let Some(answer) = supplied.next() {
                    return Some(answer);
                }
                if prompt_slot.borrow().is_none() {
                    let mut projection = board.clone();
                    if projection.pending_choice.is_none() {
                        projection.pending_choice = Some(sts2_core::PendingChoice {
                            options: options.to_vec(),
                            min_select: 1,
                            max_select: 1,
                            ..Default::default()
                        });
                    }
                    *prompt_slot.borrow_mut() = Some(Prompt {
                        board: projection,
                        owner: usize::from(board.coop.seated),
                    });
                }
                actions.first().cloned()
            },
        );
        let mut candidate = self.clone();
        candidate.deferred = None;
        let outcome = coop::with_seat_chooser(callback, || match &op {
            Operation::Start => {
                let fur = candidate.board.combat_log.fur_coat_one_hp;
                sts2_core::combat_loop::start_combat(&mut candidate.board);
                candidate.board.combat_log.fur_coat_one_hp = fur;
                if !candidate.board.is_over {
                    sts2_core::combat_loop::start_player_turn(&mut candidate.board);
                }
                candidate.park(0);
                Ok(())
            }
            Operation::Player { actor, verb, args } => candidate.act_committed(*actor, verb, args),
        });
        if let Some(prompt) = captured.borrow_mut().take() {
            self.deferred = Some(Box::new(Deferred {
                operation: op,
                answers,
                prompt,
            }));
        } else {
            outcome?;
            *self = candidate;
        }
        Ok(())
    }
    fn park(&mut self, seat: usize) {
        self.phase_owner = if self.board.pending_choice.is_some()
            && (self.board.phase != CombatPhase::PlayerPlayPhase
                || self.board.pending_turn_setup_resume
                || self.board.pending_end_turn_resume.is_some()
                || self.board.pending_enemy_exec_resume.is_some())
        {
            Some(seat)
        } else {
            None
        };
        self.waiting[seat].exchange(&mut self.board);
        switch_to(&mut self.board, 0);
    }
    pub fn ended(&self) -> Vec<bool> {
        self.ready
            .iter()
            .enumerate()
            .map(|(s, e)| {
                *e || player_at(&self.board, s).request_end_turn_after_play
                    || player_at(&self.board, s).current_hp <= 0
            })
            .collect()
    }
    pub fn players(&self) -> Vec<Value> {
        (0..self.ready.len())
            .map(|seat| {
                let p = player_at(&self.board, seat);
                json!({"hp":p.current_hp,"max_hp":p.max_hp,"block":p.block,"energy":p.energy})
            })
            .collect()
    }
    pub fn finished(&self) -> bool {
        self.board.is_over
    }
    pub fn view(&self, seats: &mut [RunSeat], actor: usize) -> Result<Value, JsError> {
        let board = if let Some(replay) = &self.deferred {
            let mut at_choice = replay.prompt.board.clone();
            if replay.prompt.owner != actor {
                at_choice.pending_choice = None;
            }
            switch_to(&mut at_choice, actor);
            at_choice
        } else {
            let mut projection = self.board.clone();
            switch_to(&mut projection, actor);
            self.waiting[actor].clone().exchange(&mut projection);
            projection
        };
        let can_act = self.deferred.is_none()
            && !self.ended()[actor]
            && board.player.current_hp > 0
            && self.phase_owner.is_none_or(|owner| owner == actor);
        let hand = board.player.hand.clone();
        let sole: Vec<_> = hand.iter().map(|id| sole_target_for(&board, *id)).collect();
        let moves = if can_act {
            sts2_core::legal_actions(&board).to_vec()
        } else {
            Vec::new()
        };
        let target_seats: Vec<_> = board.coop.stash.iter().map(|s| s.seat).collect();
        let seat = &mut seats[actor];
        let previous = seat.game.native_run_mut().unwrap().combat.replace(board);
        let rendered = seat.view();
        seat.game.native_run_mut().unwrap().combat = previous;
        let mut step: Value = serde_json::from_str(&rendered?).map_err(error)?;
        if let Some(cards) = step["state"]["hand"].as_array_mut() {
            for card in cards {
                let Some(i) = index(card, "index") else {
                    continue;
                };
                let Some(uid) = hand.get(i) else { continue };
                card["uid"] = json!(uid.get());
                card["can_play"] = json!(moves.iter().any(|a| {
                    a.card_play()
                        .is_some_and(|(slot, _)| usize::from(slot) == i)
                }));
                let mut targets = moves
                    .iter()
                    .filter_map(|a| match a {
                        Action::PlayCardAtAlly { hand_index, ally }
                            if usize::from(*hand_index) == i =>
                        {
                            Some(target_seats[usize::from(*ally)])
                        }
                        _ => None,
                    })
                    .collect::<Vec<_>>();
                if let Some(seat) = sole[i] {
                    targets.push(seat as u8);
                }
                if !targets.is_empty() {
                    card["target_seats"] = json!(targets);
                    card["target_type"] = json!("AnyAlly");
                }
            }
        }
        let potion_actions: Vec<Value> = moves.iter().filter_map(|action| match action {
            Action::DrinkPotion { potion_slot, target } => {
                let mut args = json!({"potion_index":potion_slot});
                if let Some(enemy) = target { args["target_index"] = json!(enemy); }
                Some(args)
            }
            Action::DrinkPotionAtAlly { potion_slot, ally } =>
                Some(json!({"potion_index":potion_slot, "target_seat":target_seats[usize::from(*ally)]})),
            _ => None,
        }).collect();
        step["state"]["potion_actions"] = json!(potion_actions);
        step["state"]["can_end_turn"] = json!(can_act && self.waiting[actor].choice.is_none());
        step["state"]["can_undo_end_turn"] = json!(
            self.ready[actor]
                && !player_at(&self.board, actor).request_end_turn_after_play
                && player_at(&self.board, actor).current_hp > 0
        );
        Ok(step)
    }
    pub fn act(
        &mut self,
        _seats: &mut [RunSeat],
        actor: usize,
        verb: &str,
        args: &Value,
    ) -> Result<(), JsError> {
        if let Some(replay) = &self.deferred {
            if replay.prompt.owner != actor || !matches!(verb, "select_cards" | "skip_select") {
                return Err(error("请等待选牌玩家"));
            }
            let selected = validated_choice(&replay.prompt.board, verb, args)?;
            let mut answers = replay.answers.clone();
            answers.push(Action::ResolveChoice {
                selection: selected.into_iter().collect(),
            });
            return self.attempt(replay.operation.clone(), answers);
        }
        self.attempt(
            Operation::Player {
                actor,
                verb: verb.to_owned(),
                args: args.clone(),
            },
            Vec::new(),
        )
    }
    fn act_committed(&mut self, actor: usize, verb: &str, args: &Value) -> Result<(), JsError> {
        if self.board.is_over
            || self.phase_owner.is_some_and(|owner| owner != actor)
            || player_at(&self.board, actor).current_hp <= 0
        {
            return Err(error("当前座位无法行动"));
        }
        if verb == "undo_end_turn" {
            if !self.ready[actor] || player_at(&self.board, actor).request_end_turn_after_play {
                return Err(error("尚未结束行动"));
            }
            self.ready[actor] = false;
            return Ok(());
        }
        if self.ended()[actor] {
            return Err(error("请先撤回结束行动"));
        }
        if verb == "end_turn" {
            if self.waiting[actor].choice.is_some() {
                return Err(error("请先完成选牌"));
            }
            self.ready[actor] = true;
            self.advance_if_ready();
            return Ok(());
        }
        switch_to(&mut self.board, actor);
        self.waiting[actor].exchange(&mut self.board);
        let result = (|| {
            let result = match verb {
                "play_card" => {
                    let a = card_action(&self.board, args)?;
                    sts2_core::apply(&mut self.board, a)
                }
                "select_cards" | "skip_select" => {
                    let indices = validated_choice(&self.board, verb, args)?;
                    sts2_core::resolve_choice_atomic_apply(&mut self.board, &indices)
                }
                "use_potion" | "drink_potion" => {
                    let slot = index(args, "slot")
                        .or_else(|| index(args, "potion_index"))
                        .ok_or_else(|| error("缺少药水位置"))?;
                    let target = index(args, "target_index");
                    let ally = index(args, "target_seat");
                    let selected = sts2_core::legal_actions(&self.board)
                        .into_iter()
                        .find(|a| match *a {
                            Action::DrinkPotion {
                                potion_slot,
                                target: t,
                            } => {
                                usize::from(potion_slot) == slot
                                    && ally.is_none()
                                    && t.map(usize::from) == target
                            }
                            Action::DrinkPotionAtAlly {
                                potion_slot,
                                ally: i,
                            } => {
                                usize::from(potion_slot) == slot
                                    && ally
                                        == Some(self.board.coop.stash[usize::from(i)].seat as usize)
                            }
                            _ => false,
                        })
                        .ok_or_else(|| error("药水目标无效"))?;
                    sts2_core::apply(&mut self.board, selected)
                }
                _ => return Err(error("当前战斗不支持此操作")),
            };
            if matches!(result, StepResult::IllegalPlay | StepResult::InvalidTarget) {
                return Err(error("无效的战斗操作"));
            }
            Ok(())
        })();
        self.park(actor);
        if result.is_ok() {
            self.advance_if_ready();
        }
        result
    }
    fn advance_if_ready(&mut self) {
        if !self.board.is_over
            && self.phase_owner.is_none()
            && self.waiting.iter().all(|s| s.choice.is_none())
            && self.ended().iter().all(|e| *e)
        {
            self.board.coop.to_play = 0;
            sts2_core::apply(&mut self.board, Action::EndTurn);
            self.ready.fill(false);
            self.park(0);
        }
    }
    pub fn finish(&mut self, seats: &mut [RunSeat]) -> Result<(), JsError> {
        if !self.board.is_over {
            return Err(error("战斗尚未结束"));
        }
        for (actor, seat) in seats.iter_mut().enumerate() {
            let mut result = self.board.clone();
            switch_to(&mut result, actor);
            let phase = seat
                .game
                .native_run_mut()
                .unwrap()
                .settle_hosted_combat(result);
            if !matches!(phase, ActionResult::Advanced | ActionResult::RunOver) {
                return Err(error("战斗结果未结算"));
            }
        }
        Ok(())
    }
}
