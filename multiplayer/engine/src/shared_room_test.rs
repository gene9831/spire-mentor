#[cfg(test)]
mod shared_room_tests {
    use super::PartyRun;
    use serde_json::json;
    use sts2_core::{
        EventId, RelicId,
        map::MapPointType,
        run_manager::RunAction,
        runstate::RoomType,
    };

    #[test]
    fn a_teammates_compass_and_private_purchases_determine_one_valid_unknown_room() {
        let mut party = PartyRun::new("UNKNOWNROOM", r#"["Ironclad","Silent"]"#, 0).unwrap();
        let mut destination = None;
        for (i, seat) in party.seats.iter_mut().enumerate() {
            let manager = seat.game.native_run_mut().unwrap();
            manager.run_state.exit_event_room();
            manager.enter_rest_site();
            manager.take_action(RunAction::RestOption { idx: 0 });
            let state = &mut manager.run_state;
            let map = state.current_act_map.as_mut().unwrap();
            let first = map.point(map.start.unwrap()).children[0];
            map.point_mut(first).point_type = MapPointType::Unknown;
            destination = Some(map.point(first).coord);
            state.unknown_map_point_odds.current.insert(RoomType::Monster, 1.0);
            state.generated_rooms[0].events_shuffled = vec!["TeaMaster", "TrashHeap"];
            state.acts[0].events_visited = 0;
            state.gold = if i == 0 {200} else {10};
            if i == 1 {
                state.relics.push(RelicId::GoldenCompass);
                state.relic_counters.insert(RelicId::GoldenCompass, 1);
            }
        }
        party.refresh().unwrap();
        let c = destination.unwrap();
        for i in 0..2 {
            party.vote(i, json!({"col":c.col,"row":c.row}), true).unwrap();
        }
        let states:Vec<_>=party.seats.iter().map(|s| &s.game.native_run().unwrap().run_state).collect();
        for state in &states {
            assert_eq!(state.current_room.unwrap().room_type,RoomType::Event);
            assert_eq!(state.current_event,Some(EventId::TrashHeap));
            assert_eq!(state.acts[0].events_visited,2);
        }
        assert_eq!(states[0].gold,200);
        assert_eq!(states[1].gold,10);
    }
}
