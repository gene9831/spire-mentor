use serde_json::json;
use std::collections::BTreeMap;
use sts2_content::cards::{spec_index::*, v0111};
use sts2_core::GameVersion;

fn main() {
    let version = GameVersion::V0_111_0;
    let mut cards = BTreeMap::new();
    for pool in [
        IRONCLAD_SPECS,
        SILENT_SPECS,
        DEFECT_SPECS,
        REGENT_SPECS,
        NECROBINDER_SPECS,
        COLORLESS_SPECS,
        STATUS_SPECS,
        V0111_ONLY_SPECS,
    ] {
        for factory in pool {
            let card = v0111::pool_spec(*factory, version);
            let owner = character_for_card_id(card.id).map(|character| format!("{character:?}"));
            let delta = v0111::upgrade_delta_for(card.id, version);
            let upgraded = delta.as_ref().and_then(|d| d.cost);
            let mut vars = Vec::new();
            for (key, base, plus) in [
                (
                    "Damage",
                    card.base_damage,
                    delta.as_ref().and_then(|d| d.base_damage),
                ),
                (
                    "Block",
                    card.base_block,
                    delta.as_ref().and_then(|d| d.base_block),
                ),
            ] {
                if base != 0 || plus.is_some() {
                    vars.push(
                        json!({"type":key,"base_value":base,"upgraded_value":plus.unwrap_or(base)}),
                    );
                }
            }
            cards.insert(card.name, json!({
                "loc_key": card.name, "vars":vars, "character": owner, "type": format!("{:?}",card.card_type),
                "rarity": format!("{:?}",card.rarity), "energy_cost": card.cost, "upgraded_cost": upgraded
            }));
        }
    }
    println!(
        "{}",
        serde_json::to_string(&cards.into_values().collect::<Vec<_>>()).unwrap()
    );
}
