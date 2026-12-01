use serde_json::Value;
use sts2_core::GameVersion;
use sts2_workbench::{
    assets::AssetResolver,
    enrich::EnrichCtx,
    game::Game,
    localization::{Loc, embedded_monster_hp_ranges_for, set_display_language},
    step::live_step,
};
use wasm_bindgen::prelude::*;

const VERSION: GameVersion = GameVersion::V0_111_0;

fn error(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
pub struct RunSeat {
    game: Game,
}

#[wasm_bindgen]
impl RunSeat {
    #[wasm_bindgen(constructor)]
    pub fn new(
        character: &str,
        seed: &str,
        act: &str,
        ascension: u8,
        players: u8,
    ) -> Result<RunSeat, JsError> {
        Self::for_seat(character, seed, act, ascension, players, 0)
    }
    fn for_seat(
        character: &str,
        seed: &str,
        act: &str,
        ascension: u8,
        players: u8,
        slot: u8,
    ) -> Result<RunSeat, JsError> {
        if !(2..=4).contains(&players) {
            return Err(error("队伍需要 2 至 4 人"));
        }
        sts2_workbench::game::ensure_content_installed();
        set_display_language("zh");
        let mut game = Game::new();
        game.game_version = VERSION;
        game.start_for_roster(character, seed, ascension, act, Some((slot, players)))
            .map_err(error)?;
        let manager = game.native_run_mut().ok_or_else(|| error("缺少对局"))?;
        manager.debug_use_coop_maps().map_err(error)?;
        manager.run_state.reward_screen = true;
        Ok(Self { game })
    }

    pub fn map(&self) -> String {
        self.game.get_map(None).to_string()
    }

    pub fn view(&mut self) -> Result<String, JsError> {
        let raw = self.game.get_state().map_err(error)?;
        let ctx = EnrichCtx {
            assets: AssetResolver::embedded_for(VERSION),
            loc: Loc::embedded_for(VERSION),
            hp_ranges: Some(embedded_monster_hp_ranges_for(VERSION)),
            assets_base: "/assets",
        };
        let mut step = live_step(raw, &ctx);
        if let Some(run) = self.game.native_run() {
            rewards::present(&mut step, run);
        }
        Ok(step.to_string())
    }

    pub fn act(&mut self, action: &str, args: &str) -> Result<(), JsError> {
        let params: Value = serde_json::from_str(args).map_err(error)?;
        self.game.act(action, &params).map_err(error)?;
        Ok(())
    }
}

mod combat;
mod party;
mod rest;
mod rewards;
mod treasure;
pub use party::PartyRun;
