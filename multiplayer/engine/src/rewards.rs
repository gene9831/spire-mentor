use super::VERSION;
use serde_json::{Value, json};
use sts2_core::run_manager::{Phase, RunAction, RunManager};
use sts2_core::runstate::ScreenReward;
use sts2_workbench::{
    assets::AssetResolver,
    localization::{Loc, class_name_to_loc_key},
};

fn reward_icon(kind: &str) -> String {
    format!("/assets/ui/reward_screen/reward_icon_{kind}.png")
}

fn item(reward: &ScreenReward, loc: &Loc, assets: &AssetResolver) -> Value {
    let name_for = |id: &str| loc.get(&format!("{id}.title")).unwrap_or(id).to_owned();
    match reward {
        ScreenReward::Gold(amount) => {
            json!({"type":"gold","gold":amount,"name":format!("{amount} 金币"),"image":reward_icon("money")})
        }
        ScreenReward::Card(_) => {
            json!({"type":"card","name":"选择一张卡牌","image":reward_icon("card")})
        }
        ScreenReward::CardRemoval(count) => {
            json!({"type":"remove","name":format!("移除 {count} 张卡牌"),"image":reward_icon("card_removal")})
        }
        ScreenReward::SpecialCard(c) => {
            let id = c.card_id.to_python_name();
            json!({"type":"card","name":name_for(id),"image":reward_icon("special_card")})
        }
        ScreenReward::Potion(potion) => {
            let id = class_name_to_loc_key(&format!("{potion:?}"));
            let img = assets.potion(&id).map(|p| format!("/assets/{p}"));
            json!({"type":"potion","name":name_for(&id),"image":img})
        }
        ScreenReward::Relic { relic, .. } | ScreenReward::ChestRelic(relic) => {
            let id = relic.to_python_name();
            let img = assets.relic(id).map(|p| format!("/assets/{p}"));
            json!({"type":"relic","name":name_for(id),"image":img})
        }
    }
}

// The upstream generic event page stores an index into Game.option_actions.
// Keep those indices intact when presenting the actual rolled reward entries.
pub fn present(step: &mut Value, run: &RunManager) {
    if run.phase() != Phase::Rewards {
        return;
    }
    let Some(entries) = run.reward_screen() else {
        return;
    };
    let loc = Loc::embedded_for(VERSION);
    let assets = AssetResolver::embedded_for(VERSION);
    let mut rewards: Vec<_> = entries
        .iter()
        .map(|entry| {
            let mut value = item(&entry.reward, loc, assets);
            value["index"] = json!(entry.index);
            value
        })
        .collect();
    let Some(options) = step["state"]["options"].as_array_mut() else {
        return;
    };
    for (action, option) in run.get_available_actions().iter().zip(options) {
        let Some(i) = option["args"]["option_index"].as_u64() else {
            continue;
        };
        match action {
            RunAction::TakeReward { idx } | RunAction::SkipReward { idx } => {
                let Some(r) = rewards
                    .iter_mut()
                    .find(|r| r["index"].as_u64() == Some(*idx as u64))
                else {
                    continue;
                };
                let take = matches!(action, RunAction::TakeReward { .. });
                r[if take {
                    "take_option_index"
                } else {
                    "skip_option_index"
                }] = json!(i);
                option["label"] = json!(format!(
                    "{}{}",
                    if take { "领取" } else { "跳过" },
                    r["name"].as_str().unwrap_or("奖励")
                ));
            }
            RunAction::ProceedRewards => {
                option["label"] = json!("继续");
                option["proceed"] = json!(true);
            }
            _ => {}
        }
    }
    step["decision"] = json!("rewards");
    let state = &mut step["state"];
    state["decision"] = json!("rewards");
    state["party_combat_rewards"] = json!(true);
    state["rewards"] = json!(rewards);
    if let Some(fields) = state.as_object_mut() {
        fields.remove("event_options");
    }
}
