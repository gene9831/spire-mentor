use crate::{RunSeat, error};
use serde_json::Value;
use sts2_content::events::dispatch::{begin_event_in_entered_room, pick_event_for_party};
use sts2_core::{
    map::{MapCoord, MapPointType},
    run_manager::{ActionResult, Phase, RunManager},
    runstate::RoomType,
};
use wasm_bindgen::JsError;

fn manager(seat: &RunSeat) -> &RunManager {
    seat.game.native_run().expect("initialized player")
}

fn manager_mut(seat: &mut RunSeat) -> &mut RunManager {
    seat.game.native_run_mut().expect("initialized player")
}

fn room_for_group(seats: &mut [RunSeat], coord: MapCoord, point: MapPointType) -> RoomType {
    if point != MapPointType::Unknown {
        return point.to_room_type();
    }
    let mut candidates: Option<std::collections::BTreeSet<RoomType>> = None;
    for seat in seats.iter_mut() {
        let manager = manager_mut(seat);
        let excluded = manager.build_unknown_room_blacklist(coord);
        let available = manager.run_state.unknown_room_candidates(excluded);
        candidates = Some(match candidates {
            None => available,
            Some(mut previous) => {
                previous.retain(|kind| available.contains(kind));
                previous
            }
        });
    }
    let (first, others) = seats.split_first_mut().expect("nonempty party");
    let state = &mut manager_mut(first).run_state;
    let result = state
        .unknown_map_point_odds
        .roll(&mut state.rng.unknown_map_point, &candidates.unwrap());
    for seat in others {
        let player = &mut manager_mut(seat).run_state;
        player.unknown_map_point_odds = state.unknown_map_point_odds.clone();
        player.rng.unknown_map_point = state.rng.unknown_map_point.clone();
    }
    result
}

fn bind_group_event(seats: &mut [RunSeat]) {
    let (first, others) = seats.split_first_mut().expect("nonempty party");
    let state = &mut manager_mut(first).run_state;
    let players: Vec<_> = others.iter().map(|s| &manager(s).run_state).collect();
    let Some(id) = pick_event_for_party(state, None, &players) else {
        return;
    };
    let act = usize::from(state.act_index()) - 1;
    let cursor = state.acts[act].events_visited;
    begin_event_in_entered_room(state, id);
    for seat in others {
        let state = &mut manager_mut(seat).run_state;
        state.acts[act].events_visited = cursor;
        state.visited_event_ids.insert(id);
        begin_event_in_entered_room(state, id);
    }
}

pub(super) fn enter(seats: &mut [RunSeat], args: &Value) -> Result<(), JsError> {
    let number = |field: &str| {
        args[field]
            .as_i64()
            .and_then(|n| i32::try_from(n).ok())
            .ok_or_else(|| error("地图位置无效"))
    };
    let coord = MapCoord::new(number("col")?, number("row")?);
    let first = manager(&seats[0]);
    let map = first
        .run_state
        .current_act_map
        .as_ref()
        .ok_or_else(|| error("缺少地图"))?;
    let point = map
        .get_point(coord)
        .or_else(|| map.boss.map(|i| map.point(i)).filter(|p| p.coord == coord))
        .ok_or_else(|| error("地图位置不存在"))?
        .point_type;
    // Every seat still fires its own OnRoomEntered and builds its own shop,
    // deck, gold and event page. Only the node and encounter sequence belong
    // to the party. Keep a failed move from leaving a subset in a new room.
    let previous: Vec<_> = seats.iter().map(|s| manager(s).clone()).collect();
    let room = room_for_group(seats, coord, point);
    let (normal, elite) = (
        previous[0].run_state.monster_combats_this_act,
        previous[0].run_state.elite_combats_this_act,
    );
    for seat in seats.iter_mut() {
        let manager = manager_mut(seat);
        manager.run_state.monster_combats_this_act = normal;
        manager.run_state.elite_combats_this_act = elite;
        if manager.enter_shared_map_destination(coord.col, room) != ActionResult::Advanced {
            for (seat, backup) in seats.iter_mut().zip(previous) {
                *manager_mut(seat) = backup;
            }
            return Err(error("队伍无法进入选中的房间"));
        }
    }
    if room == RoomType::Event && seats.iter().all(|s| manager(s).phase() == Phase::Event) {
        bind_group_event(seats);
    }
    Ok(())
}
