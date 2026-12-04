use codama::CodamaInstructions;
use pinocchio::Address;

mod admin;
mod asset;
mod buy_cover;
mod demo;
mod deposit;
mod expire;
mod initialize_config;
mod initialize_vault;
mod price_tape;
mod quote_premium;
mod trigger;
mod withdraw;

pub use admin::{pause, set_keeper, set_params, unpause};
pub use asset::{add_asset, set_volatility};
pub use buy_cover::buy_cover;
pub use demo::{set_demo_price, simulate_wick};
pub use deposit::deposit;
pub use expire::expire;
pub use initialize_config::initialize_config;
pub use initialize_vault::initialize_vault;
pub use price_tape::{grow_tape, init_tape, observe};
pub use quote_premium::quote_premium;
pub use trigger::trigger;
pub use withdraw::withdraw;

/// Placeholder ABI only; not part of the final insurance interface.
#[repr(C, u8)]
#[derive(Clone, Debug, PartialEq, CodamaInstructions)]
pub enum AirbagInstruction {
    /// Stateless plumbing check that emits a placeholder event via CPI.
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    Placeholder {} = 0,

    /// Create the global Config PDA with protocol defaults.
    #[codama(account(name = "payer", signer, writable))]
    #[codama(account(name = "config", writable))]
    #[codama(account(name = "system_program"))]
    #[codama(account(name = "program_data"))]
    InitializeConfig {
        admin: Address,
        keeper: Address,
        demo_authority: Address,
    } = 1,

    /// Update the bounded premium margin and exposure cap.
    #[codama(account(name = "admin", signer))]
    #[codama(account(name = "config", writable))]
    SetParams {
        premium_margin_bps: u16,
        exposure_cap_bps: u16,
    } = 2,

    /// Pause purchases of new covers.
    #[codama(account(name = "admin", signer))]
    #[codama(account(name = "config", writable))]
    Pause {} = 3,

    /// Resume purchases of new covers.
    #[codama(account(name = "admin", signer))]
    #[codama(account(name = "config", writable))]
    Unpause {} = 4,

    /// Rotate the keeper authority.
    #[codama(account(name = "admin", signer))]
    #[codama(account(name = "config", writable))]
    SetKeeper { keeper: Address } = 5,

    /// Create an asset configuration PDA.
    #[codama(account(name = "admin", signer, writable))]
    #[codama(account(name = "config"))]
    #[codama(account(name = "asset", writable))]
    #[codama(account(name = "system_program"))]
    AddAsset {
        asset_id: u8,
        kind: u8,
        vault: Address,
        pyth_account: Address,
        pyth_owner: Address,
        pyth_feed_id: [u8; 32],
        chainlink_account: Address,
        chainlink_owner: Address,
        tape: Address,
    } = 6,

    /// Update an asset's bounded volatility with the keeper authority.
    #[codama(account(name = "keeper", signer))]
    #[codama(account(name = "config"))]
    #[codama(account(name = "asset", writable))]
    SetVolatility { vol_bps: u16 } = 7,

    /// Create the main (0) or demo (1) vault and its SPL Token custody account.
    #[codama(account(name = "admin", signer, writable))]
    #[codama(account(name = "config"))]
    #[codama(account(name = "vault", writable))]
    #[codama(account(name = "mint_account"))]
    #[codama(account(name = "token_account", writable))]
    #[codama(account(name = "system_program"))]
    #[codama(account(name = "token_program"))]
    InitializeVault { vault_id: u8, mint: Address } = 8,

    /// Deposit SPL tokens and credit non-transferable LP shares at the pre-deposit value.
    #[codama(account(name = "owner", signer, writable))]
    #[codama(account(name = "vault", writable))]
    #[codama(account(name = "lp_position", writable))]
    #[codama(account(name = "owner_token_account", writable))]
    #[codama(account(name = "vault_token_account", writable))]
    #[codama(account(name = "system_program"))]
    #[codama(account(name = "token_program"))]
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    Deposit { amount: u64 } = 9,

    /// Burn LP shares for unlocked custody tokens at the current vault value.
    #[codama(account(name = "owner", signer, writable))]
    #[codama(account(name = "vault", writable))]
    #[codama(account(name = "lp_position", writable))]
    #[codama(account(name = "owner_token_account", writable))]
    #[codama(account(name = "vault_token_account", writable))]
    #[codama(account(name = "token_program"))]
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    Withdraw { shares: u128 } = 10,

    /// Create the zero-copy price tape for an asset.
    #[codama(account(name = "admin", signer, writable))]
    #[codama(account(name = "config"))]
    #[codama(account(name = "asset"))]
    #[codama(account(name = "tape", writable))]
    #[codama(account(name = "system_program"))]
    InitTape {} = 11,

    /// Grow a partially initialized price tape by one runtime chunk.
    #[codama(account(name = "admin", signer))]
    #[codama(account(name = "config"))]
    #[codama(account(name = "asset"))]
    #[codama(account(name = "tape", writable))]
    GrowTape {} = 13,

    /// Append newer Pyth and Chainlink prices for one or more assets.
    #[codama(account(name = "keeper", signer))]
    Observe {} = 12,

    /// Internal self-CPI receiver, following the official template.
    #[codama(account(name = "event_authority", signer))]
    EmitEvent {} = 228,

    /// Quote a wick cover premium using the on-chain fixed-point implementation.
    QuotePremium {
        spot: u64,
        limit: u64,
        window_secs: u64,
        payout: u64,
        vol_bps: u16,
        margin_bps: u16,
    } = 14,

    /// Buy a cover, pay its premium, and lock its payout amount.
    #[codama(account(name = "buyer", signer, writable))]
    #[codama(account(name = "config"))]
    #[codama(account(name = "asset"))]
    #[codama(account(name = "vault", writable))]
    #[codama(account(name = "cover", writable))]
    #[codama(account(name = "buyer_token_account", writable))]
    #[codama(account(name = "vault_token_account", writable))]
    #[codama(account(name = "pyth_account"))]
    #[codama(account(name = "chainlink_account"))]
    #[codama(account(name = "price_tape"))]
    #[codama(account(name = "system_program"))]
    #[codama(account(name = "token_program"))]
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    BuyCover {
        nonce: u64,
        side: u8,
        limit: u64,
        window_secs: u64,
        payout: u64,
        max_premium: u64,
    } = 15,

    /// Pay a touched cover to its owner; nonce verifies the original purchase PDA.
    #[codama(account(name = "caller", signer))]
    #[codama(account(name = "cover", writable))]
    #[codama(account(name = "vault", writable))]
    #[codama(account(name = "owner", writable))]
    #[codama(account(name = "owner_token_account", writable))]
    #[codama(account(name = "vault_token_account", writable))]
    #[codama(account(name = "price_tape"))]
    #[codama(account(name = "token_program"))]
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    Trigger { nonce: u64 } = 16,

    /// Close an untouched ended cover and return its rent to the owner.
    #[codama(account(name = "caller", signer))]
    #[codama(account(name = "cover", writable))]
    #[codama(account(name = "vault", writable))]
    #[codama(account(name = "owner", writable))]
    #[codama(account(name = "price_tape"))]
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    Expire { nonce: u64 } = 17,

    /// Append a positive USD x 1e8 DEMO-SOL price at the current clock time.
    #[codama(account(name = "demo_authority", signer))]
    #[codama(account(name = "config"))]
    #[codama(account(name = "asset"))]
    #[codama(account(name = "price_tape", writable))]
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    SetDemoPrice { price: u64 } = 18,

    /// Record one wick per active demo cover; nonce verifies its purchase PDA.
    #[codama(account(name = "caller", signer))]
    #[codama(account(name = "cover", writable))]
    #[codama(account(name = "asset"))]
    #[codama(account(name = "price_tape", writable))]
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    SimulateWick { nonce: u64 } = 19,
}
