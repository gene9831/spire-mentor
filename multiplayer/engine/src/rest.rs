use super::{RunSeat, error};
use serde_json::Value;
use sts2_core::run_manager::RunAction;
use wasm_bindgen::JsError;

fn ally_index(args: &Value, actor: usize, count: usize) -> Result<usize, &'static str> {
    args["target_seat"]
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .filter(|&n| n < count && n != actor)
        .ok_or("请选择需要愈合的队友")
}

pub(super) fn act(
    seats: &mut [RunSeat],
    actor: usize,
    step: &Value,
    verb: &str,
    args: &Value,
) -> Result<(), JsError> {
    if verb == "leave_room"
        && seats[actor]
            .game
            .native_run()
            .unwrap()
            .get_available_actions()
            .contains(&RunAction::LeaveShop)
    {
        seats[actor].game.act(verb, args).map_err(error)?;
        return Ok(());
    }
    if verb != "choose_option" {
        return Err(error("请选择可用的营火行动"));
    }
    let option = step["state"]["rest_options"]
        .as_array()
        .and_then(|options| {
            options
                .iter()
                .find(|o| o["index"] == args["option_index"] && o["is_enabled"] == true)
        })
        .ok_or_else(|| error("此营火行动不可用"))?;
    if option["option_id"] != "MEND" {
        seats[actor].game.act(verb, args).map_err(error)?;
        return Ok(());
    }

    let ally = ally_index(args, actor, seats.len()).map_err(error)?;
    let target = &mut seats[ally].game.native_run_mut().unwrap().run_state;
    let amount = target.compute_rest_site_heal_amount(target.max_hp * 30 / 100);
    let healed = target.heal(amount.max(0));
    // Mend invokes AfterRestSiteHeal on the recipient. Unlike HealRestSiteOption
    // it does not call ModifyRestSiteHealRewards or open a reward screen.
    sts2_core::run_effects::dispatch_after_rest_site_heal(target, healed);
    seats[actor]
        .game
        .native_run_mut()
        .unwrap()
        .finish_party_mend();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mend_requires_an_explicit_other_seat_in_the_party() {
        for invalid in [
            json!({}),
            json!({"target_seat":1}),
            json!({"target_seat":3}),
        ] {
            assert!(ally_index(&invalid, 1, 3).is_err());
        }
        assert_eq!(ally_index(&json!({"target_seat":0}), 1, 3), Ok(0));
    }
}
