//! Storage rows for two-step sign-in (`crate::two_step`). The SQLite implementation lives in `sqlite/two_step.rs`;
//! `Tx` has this trait as a supertrait.

use mini_contract::MiniResult;

/// One account's authenticator. Deliberately not `Serialize` and without `Debug`: the secret goes to the person once,
/// from `two_step::setup`, and nowhere else.
#[derive(Clone)]
pub struct TwoStepRow {
    /// Base32, as the authenticator app holds it.
    pub secret: String,
    /// `false` while the person has a secret but has not confirmed a code yet; sign-in asks for nothing then.
    pub enabled: bool,
    /// The newest step a code was accepted for; that step and older ones are refused.
    pub last_step: i64,
}

pub trait TwoStepTx {
    fn two_step_get(&mut self, user_id: &str) -> MiniResult<Option<TwoStepRow>>;
    /// Stores a secret that is not in use yet, replacing any earlier one and its recovery codes.
    fn two_step_put_pending(&mut self, user_id: &str, secret: &str, now: i64) -> MiniResult<()>;
    fn two_step_enable(&mut self, user_id: &str, last_step: i64, now: i64) -> MiniResult<()>;
    fn two_step_set_last_step(&mut self, user_id: &str, last_step: i64) -> MiniResult<()>;
    /// Removes the secret and every recovery code.
    fn two_step_delete(&mut self, user_id: &str) -> MiniResult<()>;
    /// Replaces the account's recovery codes with these hashes.
    fn two_step_recovery_replace(&mut self, user_id: &str, hashes: &[String]) -> MiniResult<()>;
    /// Uses a recovery code up; `false` when the account has no such code.
    fn two_step_recovery_take(&mut self, user_id: &str, hash: &str) -> MiniResult<bool>;
    fn two_step_recovery_count(&mut self, user_id: &str) -> MiniResult<i64>;
}
