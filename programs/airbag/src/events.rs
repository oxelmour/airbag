//! Minimal adaptation of the official template's authenticated event self-CPI.
use codama::CodamaType;
use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    cpi::{invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    Address, ProgramResult,
};

use crate::errors::AirbagError;

const EVENT_AUTHORITY_SEED: &[u8] = b"event_authority";
const EVENT_AUTHORITY_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[EVENT_AUTHORITY_SEED], crate::ID.as_array());
const EVENT_AUTHORITY: Address = Address::new_from_array(EVENT_AUTHORITY_AND_BUMP.0);
// Anchor-compatible event instruction prefix, followed by a one-byte event type.
const EVENT_IX_TAG: [u8; 8] = 0x1d9acb512ea545e4_u64.to_le_bytes();
const PLACEHOLDER_EVENT: [u8; 9] = [
    EVENT_IX_TAG[0],
    EVENT_IX_TAG[1],
    EVENT_IX_TAG[2],
    EVENT_IX_TAG[3],
    EVENT_IX_TAG[4],
    EVENT_IX_TAG[5],
    EVENT_IX_TAG[6],
    EVENT_IX_TAG[7],
    0,
];
const DEPOSIT_EVENT_TYPE: u8 = 1;
const WITHDRAW_EVENT_TYPE: u8 = 2;
const COVER_BOUGHT_EVENT_TYPE: u8 = 3;
const COVER_TRIGGERED_EVENT_TYPE: u8 = 4;
const COVER_EXPIRED_EVENT_TYPE: u8 = 5;
const DEMO_PRICE_SET_EVENT_TYPE: u8 = 6;
const DEMO_WICK_SIMULATED_EVENT_TYPE: u8 = 7;
const DEMO_PRICE_EVENT_LEN: usize = 8 + 1 + 32 + 8 + 8;
const COVER_EXPIRED_EVENT_LEN: usize = 8 + 1 + 32 + 32;
const COVER_TRIGGERED_EVENT_LEN: usize = 8 + 1 + 32 + 32 + 8 + 8 + 8 + 1;
const LIQUIDITY_EVENT_LEN: usize = 8 + 1 + 32 + 32 + 8 + 16;
const COVER_BOUGHT_EVENT_LEN: usize = 8 + 1 + 32 + 32 + 32 + 1 + 8 + 8 + 8 + 8 + 8;

/// Empty event payload; discriminator 0 is reserved for the skeleton placeholder.
#[derive(CodamaType)]
pub struct PlaceholderEvent {}

/// Deposit event type 1; amount is in raw token units and shares are u128.
#[derive(CodamaType)]
pub struct DepositEvent {
    pub vault: Address,
    pub owner: Address,
    pub amount: u64,
    pub shares: u128,
}

/// Withdraw event type 2; amount is in raw token units and shares burned are u128.
#[derive(CodamaType)]
pub struct WithdrawEvent {
    pub vault: Address,
    pub owner: Address,
    pub amount: u64,
    pub shares: u128,
}

/// Cover purchase event; prices and token amounts use protocol base units.
#[derive(CodamaType)]
pub struct CoverBoughtEvent {
    pub cover: Address,
    pub owner: Address,
    pub asset: Address,
    pub side: u8,
    pub limit: u64,
    pub payout: u64,
    pub premium: u64,
    pub start_ts: i64,
    pub expiry_ts: i64,
}

/// Paid cover event; source uses the price tape's Pyth/Chainlink/Demo tags.
#[derive(CodamaType)]
pub struct CoverTriggeredEvent {
    pub cover: Address,
    pub owner: Address,
    pub payout: u64,
    pub price: u64,
    pub ts: i64,
    pub source: u8,
}

/// Untouched cover closed; its premium stays in the vault and rent goes to owner.
#[derive(CodamaType)]
pub struct CoverExpiredEvent {
    pub cover: Address,
    pub owner: Address,
}

/// Controlled DEMO-SOL price update, with price in USD x 1e8.
#[derive(CodamaType)]
pub struct DemoPriceSetEvent {
    pub asset: Address,
    pub price: u64,
    pub ts: i64,
}

/// A simulated touch was recorded; settlement still requires trigger.
#[derive(CodamaType)]
pub struct DemoWickSimulatedEvent {
    pub cover: Address,
    pub price: u64,
    pub ts: i64,
}

pub fn emit_demo_price_set(accounts: &[AccountView], event: &DemoPriceSetEvent) -> ProgramResult {
    emit_demo_price(
        accounts,
        DEMO_PRICE_SET_EVENT_TYPE,
        &event.asset,
        event.price,
        event.ts,
    )
}

pub fn emit_demo_wick_simulated(
    accounts: &[AccountView],
    event: &DemoWickSimulatedEvent,
) -> ProgramResult {
    emit_demo_price(
        accounts,
        DEMO_WICK_SIMULATED_EVENT_TYPE,
        &event.cover,
        event.price,
        event.ts,
    )
}

fn emit_demo_price(
    accounts: &[AccountView],
    event_type: u8,
    address: &Address,
    price: u64,
    ts: i64,
) -> ProgramResult {
    let mut data = [0; DEMO_PRICE_EVENT_LEN];
    data[..8].copy_from_slice(&EVENT_IX_TAG);
    data[8] = event_type;
    data[9..41].copy_from_slice(address.as_array());
    data[41..49].copy_from_slice(&price.to_le_bytes());
    data[49..57].copy_from_slice(&ts.to_le_bytes());
    emit_event(accounts, &data)
}

pub fn emit_cover_expired(accounts: &[AccountView], event: &CoverExpiredEvent) -> ProgramResult {
    let mut data = [0; COVER_EXPIRED_EVENT_LEN];
    data[..8].copy_from_slice(&EVENT_IX_TAG);
    data[8] = COVER_EXPIRED_EVENT_TYPE;
    data[9..41].copy_from_slice(event.cover.as_array());
    data[41..73].copy_from_slice(event.owner.as_array());
    emit_event(accounts, &data)
}

pub fn emit_cover_triggered(
    accounts: &[AccountView],
    event: &CoverTriggeredEvent,
) -> ProgramResult {
    let mut data = [0; COVER_TRIGGERED_EVENT_LEN];
    data[..8].copy_from_slice(&EVENT_IX_TAG);
    data[8] = COVER_TRIGGERED_EVENT_TYPE;
    data[9..41].copy_from_slice(event.cover.as_array());
    data[41..73].copy_from_slice(event.owner.as_array());
    data[73..81].copy_from_slice(&event.payout.to_le_bytes());
    data[81..89].copy_from_slice(&event.price.to_le_bytes());
    data[89..97].copy_from_slice(&event.ts.to_le_bytes());
    data[97] = event.source;
    emit_event(accounts, &data)
}

fn verify_event_authority(account: &AccountView) -> ProgramResult {
    if account.address() != &EVENT_AUTHORITY {
        return Err(AirbagError::InvalidEventAuthority.into());
    }
    Ok(())
}

pub(crate) fn validate_event_accounts(
    event_authority: &AccountView,
    program: &AccountView,
) -> ProgramResult {
    verify_event_authority(event_authority)?;
    if program.address() != &crate::ID || !program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    Ok(())
}

pub fn emit_placeholder(accounts: &[AccountView]) -> ProgramResult {
    emit_event(accounts, &PLACEHOLDER_EVENT)
}

pub fn emit_deposit(accounts: &[AccountView], event: &DepositEvent) -> ProgramResult {
    emit_liquidity_event(
        accounts,
        DEPOSIT_EVENT_TYPE,
        &event.vault,
        &event.owner,
        event.amount,
        event.shares,
    )
}

pub fn emit_withdraw(accounts: &[AccountView], event: &WithdrawEvent) -> ProgramResult {
    emit_liquidity_event(
        accounts,
        WITHDRAW_EVENT_TYPE,
        &event.vault,
        &event.owner,
        event.amount,
        event.shares,
    )
}

pub fn emit_cover_bought(accounts: &[AccountView], event: &CoverBoughtEvent) -> ProgramResult {
    let mut data = [0; COVER_BOUGHT_EVENT_LEN];
    data[..8].copy_from_slice(&EVENT_IX_TAG);
    data[8] = COVER_BOUGHT_EVENT_TYPE;
    data[9..41].copy_from_slice(event.cover.as_array());
    data[41..73].copy_from_slice(event.owner.as_array());
    data[73..105].copy_from_slice(event.asset.as_array());
    data[105] = event.side;
    data[106..114].copy_from_slice(&event.limit.to_le_bytes());
    data[114..122].copy_from_slice(&event.payout.to_le_bytes());
    data[122..130].copy_from_slice(&event.premium.to_le_bytes());
    data[130..138].copy_from_slice(&event.start_ts.to_le_bytes());
    data[138..146].copy_from_slice(&event.expiry_ts.to_le_bytes());
    emit_event(accounts, &data)
}

fn emit_liquidity_event(
    accounts: &[AccountView],
    event_type: u8,
    vault: &Address,
    owner: &Address,
    amount: u64,
    shares: u128,
) -> ProgramResult {
    let mut data = [0; LIQUIDITY_EVENT_LEN];
    data[..8].copy_from_slice(&EVENT_IX_TAG);
    data[8] = event_type;
    data[9..41].copy_from_slice(vault.as_array());
    data[41..73].copy_from_slice(owner.as_array());
    data[73..81].copy_from_slice(&amount.to_le_bytes());
    data[81..97].copy_from_slice(&shares.to_le_bytes());
    emit_event(accounts, &data)
}

fn emit_event(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let [event_authority, program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    validate_event_accounts(event_authority, program)?;
    let bump = [EVENT_AUTHORITY_AND_BUMP.1];
    let seeds = [Seed::from(EVENT_AUTHORITY_SEED), Seed::from(&bump)];
    let signer = Signer::from(&seeds);
    let metas = [InstructionAccount::readonly_signer(
        event_authority.address(),
    )];
    let instruction = InstructionView {
        program_id: &crate::ID,
        accounts: &metas,
        data,
    };
    invoke_signed(&instruction, &[event_authority, program], &[signer])
}

pub fn receive_event(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let [event_authority] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    verify_event_authority(event_authority)?;
    if !event_authority.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let is_liquidity = data.len() == LIQUIDITY_EVENT_LEN
        && data[..8] == EVENT_IX_TAG
        && matches!(data[8], DEPOSIT_EVENT_TYPE | WITHDRAW_EVENT_TYPE);
    let is_cover_bought = data.len() == COVER_BOUGHT_EVENT_LEN
        && data[..8] == EVENT_IX_TAG
        && data[8] == COVER_BOUGHT_EVENT_TYPE;
    let is_cover_triggered = data.len() == COVER_TRIGGERED_EVENT_LEN
        && data[..8] == EVENT_IX_TAG
        && data[8] == COVER_TRIGGERED_EVENT_TYPE;
    let is_cover_expired = data.len() == COVER_EXPIRED_EVENT_LEN
        && data[..8] == EVENT_IX_TAG
        && data[8] == COVER_EXPIRED_EVENT_TYPE;
    let is_demo_price = data.len() == DEMO_PRICE_EVENT_LEN
        && data[..8] == EVENT_IX_TAG
        && matches!(
            data[8],
            DEMO_PRICE_SET_EVENT_TYPE | DEMO_WICK_SIMULATED_EVENT_TYPE
        );
    if data != PLACEHOLDER_EVENT
        && !is_liquidity
        && !is_cover_bought
        && !is_cover_triggered
        && !is_cover_expired
        && !is_demo_price
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    if is_liquidity || is_cover_bought || is_cover_triggered || is_cover_expired || is_demo_price {
        #[cfg(target_os = "solana")]
        {
            let fields = [&data[8..]];
            // SAFETY: fields holds one valid byte slice alive for the syscall.
            unsafe { pinocchio::syscalls::sol_log_data(fields.as_ptr().cast(), 1) };
        }
    }
    Ok(())
}
