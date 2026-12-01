#[cfg(test)]
mod tests {
    use crate::party::PartyRun;
    use serde_json::{Value, json};
    use sts2_core::RelicId;

    #[test]
    fn mend_spends_the_healers_pick_and_uses_the_selected_allies_relics() {
        let roster = json!(["Ironclad", "Silent", "Ironclad", "Silent"]);
        let mut party = PartyRun::new("MEND4", &roster.to_string(), 0).unwrap();
        for seat in &mut party.seats {
            let rm = seat.game.native_run_mut().unwrap();
            rm.enter_rest_site();
            rm.run_state.current_hp = 1;
        }
        let target = &mut party.seats[2].game.native_run_mut().unwrap().run_state;
        target.max_hp = 83;
        target
            .relics
            .extend([RelicId::RegalPillow, RelicId::DreamCatcher]);
        party.refresh().unwrap();
        let view: Value = serde_json::from_str(&party.view(0).unwrap()).unwrap();
        let options = view["step"]["state"]["rest_options"].as_array().unwrap();
        let mend = options
            .iter()
            .find(|item| item["option_id"] == "MEND")
            .expect("a party rest site offers Mend");
        party
            .act(
                0,
                "choose_option",
                &json!({"option_index":mend["index"],"target_seat":2}).to_string(),
            )
            .unwrap();
        let after: Value = serde_json::from_str(&party.view(0).unwrap()).unwrap();
        assert_eq!(after["step"]["decision"], "map_select");
        for slot in [1, 2, 3] {
            let view: Value = serde_json::from_str(&party.view(slot).unwrap()).unwrap();
            assert_eq!(view["step"]["decision"], "rest_site");
        }
        let hit_points: Vec<_> = party
            .seats
            .iter()
            .map(|s| s.game.native_run().unwrap().run_state.current_hp)
            .collect();
        assert_eq!(hit_points, [1, 1, 40, 1]);
        assert!(
            party.seats[2]
                .game
                .native_run()
                .unwrap()
                .run_state
                .pending_rewards
                .is_empty()
        );
    }
}
