use sts2_content::cards::spec_index::{
    generate_scroll_box_bundles, is_multiplayer_only, roll_card_reward_cards,
};
use sts2_core::{
    CharacterId, GameVersion, RelicId, RunRngSet,
    runstate::{CardRewardGenerationOptions, RunState},
};

fn run(seed: i32, players: u8) -> RunState {
    let mut state = RunState::new();
    state.game_version = GameVersion::V0_111_0;
    state.character_id = CharacterId::Necrobinder;
    state.rng = RunRngSet::new(seed);
    state.lan_party_size = players;
    state
}

#[test]
fn scroll_boxes_can_offer_team_cards_only_when_opened_in_a_party() {
    for (size, expected) in [(1, false), (2, true), (4, true)] {
        let found = (0..64).any(|seed| {
            let mut state = run(seed, size);
            generate_scroll_box_bundles(&mut state, CharacterId::Necrobinder)
                .into_iter()
                .flatten()
                .any(is_multiplayer_only)
        });
        assert_eq!(found, expected, "Scroll Boxes for {size} players");
    }
}

#[test]
fn lasting_candy_can_add_a_coop_power_to_a_party_combat_reward() {
    for (size, expected) in [(1, false), (2, true), (4, true)] {
        let found = (0..100).any(|seed| {
            let mut state = run(seed, size);
            state.relics.push(RelicId::LastingCandy);
            state.relic_counters.insert(RelicId::LastingCandy, 1);
            let options = CardRewardGenerationOptions {
                is_from_combat: true,
                ..Default::default()
            };
            let cards = roll_card_reward_cards(&mut state, options, CharacterId::Necrobinder);
            assert_eq!(cards.len(), 4);
            is_multiplayer_only(cards[3].card_id)
        });
        assert_eq!(found, expected, "Lasting Candy for {size} players");
    }
}

#[test]
fn the_effective_v0111_card_pools_contain_the_37_shipped_team_cards_with_specs() {
    use std::collections::BTreeSet;
    use sts2_content::cards::{
        pool_order::{Pool, generate_all_cards},
        spec_index::spec_for_card_id,
    };
    // CardModel.MultiplayerConstraint overrides in the v0.111.1 game:
    // each of these 37 cards returns MultiplayerOnly; none return
    // SingleplayerOnly. Use the canonical ModelId instead of Rust aliases.
    let expected = "BeaconOfHope BelieveInYou BladeSymphony Blaze Cacophony Concoct Constellation Coordinate DemonicShield EnergySurge Fade Flanking GangUp GlimpseBeyond HammerTime Hibernate HuddleUp Ignition ImitationLearning Intercept Knockdown Largesse LegionOfBone Lift Midnight Mimic OneForAll Outrage Plot Rally Sneaky Soulbound TagTeam Tank TheBall Tutor Underworld"
        .split_whitespace().map(str::to_uppercase).collect::<BTreeSet<_>>();
    sts2_content::cards::dispatch::ensure_installed();
    let mut found = BTreeSet::new();
    for pool in [
        Pool::Character(CharacterId::Ironclad),
        Pool::Character(CharacterId::Silent),
        Pool::Character(CharacterId::Regent),
        Pool::Character(CharacterId::Defect),
        Pool::Character(CharacterId::Necrobinder),
        Pool::Colorless,
    ] {
        for &id in generate_all_cards(pool, GameVersion::V0_111_0) {
            if is_multiplayer_only(id) {
                assert_eq!(
                    spec_for_card_id(id)
                        .expect("card has an implemented spec")
                        .id,
                    id
                );
                assert!(
                    sts2_core::card_effects::lookup(id).is_some(),
                    "missing on-play handler for {id:?}"
                );
                found.insert(sts2_core::cards::card_model_entry(id).replace('_', ""));
            }
        }
    }
    assert_eq!(found, expected);
}
