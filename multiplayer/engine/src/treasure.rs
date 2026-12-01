use super::{RunSeat, VERSION, error};
use serde_json::{Value, json};
use sts2_core::{
    RelicId,
    card_rewards::RewardRarity,
    run_manager::{Phase, RunManager},
    runstate::RelicRarity,
};
use sts2_workbench::{
    assets::AssetResolver,
    localization::{Loc, class_name_to_loc_key, plain_owned_description},
};
use wasm_bindgen::JsError;

#[path = "treasure_awards.rs"]
mod treasure_awards;

pub(super) struct Treasure {
    relics: Vec<RelicId>,
    // Outer None means no submission; inner None is the player's explicit skip.
    votes: Vec<Option<Option<usize>>>,
    finished: bool,
}

fn manager(seat: &mut RunSeat) -> &mut RunManager {
    seat.game
        .native_run_mut()
        .expect("a seated run is initialized")
}

impl Treasure {
    pub(super) fn open_if_due(seats: &mut [RunSeat]) -> Result<Option<Self>, JsError> {
        if seats.is_empty()
            || !seats.iter().all(|s| {
                s.game
                    .native_run()
                    .is_some_and(|r| r.phase() == Phase::Treasure)
            })
        {
            return Ok(None);
        }

        // Each private shop or reward can remove an offered relic from the
        // run's shared bag. Keep the surviving intersection in the initial
        // shared bag's order before the party starts drawing from it.
        let mut bag = manager(&mut seats[0])
            .run_state
            .shared_relic_grab_bag_by_rarity
            .clone();
        for seat in &seats[1..] {
            let other = &seat
                .game
                .native_run()
                .expect("initialized")
                .run_state
                .shared_relic_grab_bag_by_rarity;
            for (rarity, bucket) in &mut bag {
                bucket.retain(|id| {
                    other
                        .get(rarity)
                        .is_some_and(|other_bucket| other_bucket.contains(id))
                });
            }
        }
        let mut eligible = 0;
        for seat in seats.iter_mut() {
            let rm = manager(seat);
            if sts2_core::run_effects::dispatch_should_generate_treasure(&mut rm.run_state) {
                eligible += 1;
                rm.grant_treasure_gold();
            }
        }
        let host = &mut manager(&mut seats[0]).run_state;
        host.shared_relic_grab_bag_by_rarity = bag;
        let mut relics = Vec::with_capacity(eligible);
        for _ in 0..eligible {
            let rarity = match host.roll_treasure_relic_rarity() {
                RewardRarity::Common => RelicRarity::Common,
                RewardRarity::Uncommon => RelicRarity::Uncommon,
                RewardRarity::Rare => RelicRarity::Rare,
            };
            relics.push(
                host.pop_relic_from_shared_grab_bag(rarity)
                    .unwrap_or(RelicId::Circlet),
            );
        }
        let remaining = host.shared_relic_grab_bag_by_rarity.clone();
        let stream = host.rng.treasure_room.clone();
        for seat in &mut seats[1..] {
            let state = &mut manager(seat).run_state;
            state.shared_relic_grab_bag_by_rarity = remaining.clone();
            state.rng.treasure_room = stream.clone();
        }
        if relics.is_empty() {
            for seat in seats {
                manager(seat).finish_treasure(None);
            }
            return Ok(None);
        }
        Ok(Some(Self {
            relics,
            votes: vec![None; seats.len()],
            finished: false,
        }))
    }

    pub(super) fn votes(&self) -> Value {
        json!(
            self.votes
                .iter()
                .map(|v| v.map(|choice| choice.map_or(-1, |index| index as i64)))
                .collect::<Vec<_>>()
        )
    }
    pub(super) fn finished(&self) -> bool {
        self.finished
    }
    pub(super) fn view(&self, seats: &mut [RunSeat], actor: usize) -> Result<Value, JsError> {
        let mut step: Value = serde_json::from_str(&seats[actor].view()?).map_err(error)?;
        let state = &mut step["state"];
        state["decision"] = json!("rewards");
        state["party_treasure"] = json!(true);
        state["treasure_votes"] = self.votes();
        let loc = Loc::embedded_for(VERSION);
        let english = Loc::english_for(VERSION);
        let assets = AssetResolver::embedded_for(VERSION);
        let mut rewards = Vec::new();
        let mut options = Vec::new();
        for (index, id) in self.relics.iter().enumerate() {
            let class = format!("{id:?}");
            let key = class_name_to_loc_key(&class);
            let title = format!("{key}.title");
            let name = loc.get(&title).unwrap_or(&class);
            let english_name = english.get(&title).unwrap_or(&class);
            let image = assets
                .relic(english_name)
                .or_else(|| assets.relic(&key))
                .map(|p| format!("/assets/{p}"));
            let description = plain_owned_description(Some(&key), loc)
                .or_else(|| loc.get(&format!("{key}.description")))
                .unwrap_or("");
            rewards.push(json!({"index":index,"id":key,"type":"relic","name":name,"description":description,"image":image}));
            options.push(json!({"action":"take_reward","args":{"reward_index":index},"enabled":true,"label":name}));
        }
        options.push(json!({"action":"skip_reward","args":{},"enabled":true,"label":"跳过"}));
        state["rewards"] = json!(rewards);
        state["options"] = json!(options);
        step["decision"] = json!("rewards");
        Ok(step)
    }

    pub(super) fn act(
        &mut self,
        seats: &mut [RunSeat],
        actor: usize,
        verb: &str,
        args: &Value,
    ) -> Result<(), JsError> {
        if self.finished || actor >= self.votes.len() {
            return Err(error("宝箱已经结算或座位无效"));
        }
        let index = match verb {
            "take_reward" => Some(
                args.get("reward_index")
                    .and_then(Value::as_u64)
                    .and_then(|i| usize::try_from(i).ok())
                    .filter(|i| *i < self.relics.len())
                    .ok_or_else(|| error("这个遗物选项不存在"))?,
            ),
            "skip_reward" => None,
            _ => return Err(error("请选择宝箱里的遗物或跳过")),
        };
        self.votes[actor] = Some(index);
        if self.votes.iter().any(Option::is_none) {
            return Ok(());
        }
        let choices = self
            .votes
            .iter()
            .map(|v| v.expect("all submitted"))
            .collect::<Vec<_>>();
        let rng = &mut manager(&mut seats[0]).run_state.rng.treasure_room;
        let ids: Vec<_> = self
            .relics
            .iter()
            .map(|id| class_name_to_loc_key(&format!("{id:?}")))
            .collect();
        let awards = treasure_awards::awards(
            self.relics.len(),
            &choices,
            rng,
            |rng| rng.next_int(0, 2) as u8,
            |rng, left| rng.stable_shuffle_by_for(VERSION, left, &|a, b| ids[a].cmp(&ids[b])),
        );
        let stream = rng.clone();
        for (seat, item) in seats.iter_mut().zip(awards) {
            let rm = manager(seat);
            rm.run_state.rng.treasure_room = stream.clone();
            rm.finish_treasure(item.map(|index| self.relics[index]));
        }
        self.finished = true;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sts2_core::map::MapCoord;

    #[test]
    fn four_seat_real_chest_has_one_offer_per_seat_and_pays_only_the_awarded_owners() {
        let seed = "X34PFXGPYZ1F";
        let mut seats: Vec<_> = ["Ironclad", "Silent", "Defect", "Regent"]
            .iter()
            .enumerate()
            .map(|(i, c)| RunSeat::for_seat(c, seed, "overgrowth", 0, 4, i as u8).unwrap())
            .collect();
        let map: Value = serde_json::from_str(&seats[0].map()).unwrap();
        let rows = map["rows"].as_array().unwrap();
        let chest = rows
            .iter()
            .flat_map(|row| row.as_array().unwrap())
            .find(|n| n["type"] == "Treasure")
            .unwrap();
        let position = |n: &Value| {
            MapCoord::new(
                n["col"].as_i64().unwrap() as i32,
                n["row"].as_i64().unwrap() as i32,
            )
        };
        let parent = rows
            .iter()
            .flat_map(|row| row.as_array().unwrap())
            .find(|n| {
                n["children"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|c| position(c) == position(chest))
            })
            .unwrap();
        for seat in &mut seats {
            let coord = position(parent);
            manager(seat)
                .debug_place_on_map(1, coord, vec![coord], coord.row + 1, coord.row + 1)
                .unwrap();
            seat.game
                .act(
                    "select_map_node",
                    &json!({"col":chest["col"],"row":chest["row"]}),
                )
                .unwrap();
        }
        let owned = |seat: &RunSeat| seat.game.native_run().unwrap().run_state.relics.clone();
        let before = seats.iter().map(owned).collect::<Vec<_>>();
        let mut chest = Treasure::open_if_due(&mut seats)
            .unwrap()
            .expect("shared treasure");
        let snapshot = chest.view(&mut seats, 0).unwrap();
        let pool = snapshot["state"]["rewards"].as_array().unwrap();
        assert_eq!(pool.len(), 4);
        assert_eq!(
            pool,
            chest.view(&mut seats, 3).unwrap()["state"]["rewards"]
                .as_array()
                .unwrap()
        );
        assert_eq!(before, seats.iter().map(owned).collect::<Vec<_>>());
        chest
            .act(&mut seats, 0, "take_reward", &json!({"reward_index":0}))
            .unwrap();
        chest
            .act(&mut seats, 0, "take_reward", &json!({"reward_index":1}))
            .unwrap();
        chest
            .act(&mut seats, 1, "take_reward", &json!({"reward_index":1}))
            .unwrap();
        chest.act(&mut seats, 2, "skip_reward", &json!({})).unwrap();
        assert_eq!(chest.votes(), json!([1, 1, -1, null]));
        chest
            .act(&mut seats, 3, "take_reward", &json!({"reward_index":2}))
            .unwrap();
        assert!(chest.finished());
        assert_eq!(owned(&seats[2]), before[2]);
        assert!(owned(&seats[3]).contains(&chest.relics[2]));
        let received = |i: usize| {
            chest
                .relics
                .iter()
                .filter(|r| owned(&seats[i]).contains(r))
                .count()
        };
        assert_eq!(
            (received(0), received(1), received(2), received(3)),
            (1, 1, 0, 1)
        );
        assert_ne!(
            owned(&seats[0]).contains(&chest.relics[1]),
            owned(&seats[1]).contains(&chest.relics[1])
        );
        assert!(Treasure::open_if_due(&mut seats).unwrap().is_none());
    }
}
