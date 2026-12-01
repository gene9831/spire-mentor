#[path = "shared_room.rs"]
mod shared_room;

use crate::{RunSeat, combat::SharedCombat, error, treasure::Treasure};
use serde_json::{Value, json};
use sts2_core::dotnet_rng::Rng;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct PartyRun {
    seats: Vec<RunSeat>,
    board: Option<SharedCombat>,
    treasure: Option<Treasure>,
    map_rng: Rng,
    event_rng: Rng,
    votes: Vec<Option<Value>>,
    steps: Vec<Value>,
    maps: Vec<(Value, Value)>,
    room_number: u32,
    event_page: u32,
}

fn shared_event(seat: &RunSeat) -> bool {
    use sts2_core::events::EventId::*;
    matches!(
        seat.game
            .native_run()
            .and_then(|r| r.run_state.current_event),
        Some(
            BattlewornDummy
                | DenseVegetation
                | FakeMerchant
                | JungleMazeAdventure
                | MorphicGrove
                | PunchOff
                | TheLanternKey
                | WarHistorianRepy
        )
    )
}

fn offered(step: &Value, action: &str, args: &Value) -> bool {
    step["state"]["options"].as_array().is_some_and(|options| {
        options
            .iter()
            .any(|o| o["enabled"] != false && o["action"] == action && o["args"] == *args)
    })
}

#[wasm_bindgen]
impl PartyRun {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: &str, roster: &str, ascension: u8) -> Result<Self, JsError> {
        let names: Vec<String> = serde_json::from_str(roster).map_err(error)?;
        if !(2..=4).contains(&names.len()) {
            return Err(error("需要 2 至 4 名玩家"));
        }
        let mut seats = Vec::new();
        for (slot, name) in names.iter().enumerate() {
            seats.push(RunSeat::for_seat(
                name,
                seed,
                "roll",
                ascension,
                names.len() as u8,
                slot as u8,
            )?);
        }
        let rng = &seats[0].game.native_run().unwrap().run_state.rng;
        let mut party = Self {
            map_rng: rng.named("map_point_selection"),
            event_rng: rng.named("event_synchronizer"),
            votes: vec![None; seats.len()],
            steps: Vec::new(),
            maps: vec![(Value::Null, Value::Null); seats.len()],
            seats,
            board: None,
            treasure: None,
            room_number: 0,
            event_page: 0,
        };
        party.refresh()?;
        Ok(party)
    }

    pub fn view(&self, seat: usize) -> Result<String, JsError> {
        let step = self.steps.get(seat).ok_or_else(|| error("座位不存在"))?;
        let decision = &step["decision"];
        let ended = self
            .board
            .as_ref()
            .map(SharedCombat::ended)
            .unwrap_or_else(|| vec![false; self.seats.len()]);
        let players:Vec<_>=self.board.as_ref().map(SharedCombat::players).unwrap_or_else(|| self.steps.iter().map(|s|{
            let p=&s["state"]["player"];
            json!({"hp":p["hp"],"max_hp":p["max_hp"],"block":p["block"],"energy":s["state"]["energy"]})
        }).collect());
        let votes = self
            .treasure
            .as_ref()
            .map(Treasure::votes)
            .unwrap_or_else(|| json!(self.votes));
        let waiting = if decision == "map_select" && !self.everyone_at_map() {
            Some("等待队友完成房间操作")
        } else if !votes[seat].is_null() {
            Some("已投票，等待其他玩家")
        } else {
            None
        };
        let round = step["state"]["round"].as_u64().unwrap_or(0);
        let epoch = format!(
            "{}:{}:{}:{}",
            self.room_number, self.event_page, decision, round
        );
        let map = &self.maps[seat].1;
        Ok(json!({"step":step,"ended":ended,"players":players,"epoch":epoch,"map":map,"wait":waiting,"votes":votes}).to_string())
    }

    pub fn act(&mut self, actor: usize, verb: &str, args: &str) -> Result<(), JsError> {
        let args: Value = serde_json::from_str(args).map_err(error)?;
        if !args.is_object() || actor >= self.seats.len() {
            return Err(error("座位或操作参数无效"));
        }
        if let Some(fight) = &mut self.board {
            fight.act(&mut self.seats, actor, verb, &args)?;
            if fight.finished() {
                fight.finish(&mut self.seats)?;
                self.board = None;
                self.event_page += 1;
            }
        } else if let Some(treasure) = &mut self.treasure {
            treasure.act(&mut self.seats, actor, verb, &args)?;
            if treasure.finished() {
                self.treasure = None;
                self.event_page += 1;
            }
        } else {
            let step = &self.steps[actor];
            match step["decision"].as_str() {
                Some("map_select") => {
                    if !self.everyone_at_map() {
                        return Err(error("等待队友完成当前房间"));
                    }
                    if verb != "select_map_node" || !offered(step, verb, &args) {
                        return Err(error("此房间不可达"));
                    }
                    self.vote(actor, args, true)?;
                }
                Some("event_choice")
                    if shared_event(&self.seats[actor]) && verb == "choose_option" =>
                {
                    if !offered(step, verb, &args) {
                        return Err(error("此选项不可用"));
                    }
                    self.vote(actor, args["option_index"].clone(), false)?;
                }
                Some("combat_play") => return Err(error("等待队友进入战斗")),
                Some("rest_site") => crate::rest::act(&mut self.seats, actor, step, verb, &args)?,
                Some("game_over") => return Err(error("本局已结束")),
                _ => {
                    self.seats[actor].game.act(verb, &args).map_err(error)?;
                }
            }
        }
        self.refresh()
    }
}

impl PartyRun {
    fn everyone_at_map(&self) -> bool {
        self.steps.iter().all(|s| {
            s["decision"] == "map_select"
                && s["meta"]["act"] == self.steps[0]["meta"]["act"]
                && s["meta"]["floor"] == self.steps[0]["meta"]["floor"]
        })
    }

    fn vote(&mut self, actor: usize, vote: Value, map: bool) -> Result<(), JsError> {
        self.votes[actor] = Some(vote);
        if self.votes.iter().any(Option::is_none) {
            return Ok(());
        }
        let rng = if map {
            &mut self.map_rng
        } else {
            &mut self.event_rng
        };
        let selected = rng.next_int_exclusive(0, self.votes.len() as i32) as usize;
        let chosen = self.votes[selected].as_ref().unwrap().clone();
        let (verb, args) = if map {
            ("select_map_node", chosen)
        } else {
            ("choose_option", json!({"option_index":chosen}))
        };
        if map {
            shared_room::enter(&mut self.seats, &args)?;
        } else {
            for seat in &mut self.seats {
                seat.game.act(verb, &args).map_err(error)?;
            }
        }
        self.votes.fill(None);
        if map {
            self.room_number += 1;
            self.event_page = 0;
        } else {
            self.event_page += 1;
        }
        Ok(())
    }

    fn refresh(&mut self) -> Result<(), JsError> {
        if self.board.is_none()
            && self
                .seats
                .iter()
                .all(|seat| seat.game.combat_state().is_some())
        {
            self.board = Some(SharedCombat::open(&mut self.seats)?);
        }
        if self.board.is_none() && self.treasure.is_none() {
            self.treasure = Treasure::open_if_due(&mut self.seats)?;
        }
        self.steps.clear();
        for actor in 0..self.seats.len() {
            let step = match &self.board {
                Some(board) => board.view(&mut self.seats, actor)?,
                None => match &self.treasure {
                    Some(chest) => chest.view(&mut self.seats, actor)?,
                    None => serde_json::from_str(&self.seats[actor].view()?).map_err(error)?,
                },
            };
            let meta = &step["meta"];
            let position = json!([meta["act"], meta["floor"], meta["bg_col"], meta["bg_row"]]);
            if self.maps[actor].0 != position {
                self.maps[actor] = (position, self.seats[actor].game.get_map(None));
            }
            self.steps.push(step);
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "rest_test.rs"]
mod rest_test;

include!("shared_room_test.rs");
