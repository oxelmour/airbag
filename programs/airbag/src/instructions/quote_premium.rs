//! Stateless on-chain premium quote instruction.

use pinocchio::{account::AccountView, cpi::set_return_data, error::ProgramError, ProgramResult};

use crate::premium::{calculate_premium, PremiumInput, MIN_WINDOW_SECS};

/// Compute and return one premium from the six fixed-width quote parameters.
pub fn quote_premium(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if !accounts.is_empty() || data.len() != 36 {
        return Err(ProgramError::InvalidInstructionData);
    }

    let spot = read_u64(&data[..8]);
    let limit = read_u64(&data[8..16]);
    let window_secs = read_u64(&data[16..24]);
    let payout = read_u64(&data[24..32]);
    let vol_bps = read_u16(&data[32..34]);
    let margin_bps = read_u16(&data[34..36]);
    let premium = calculate_premium(PremiumInput {
        spot,
        limit,
        min_window_secs: MIN_WINDOW_SECS,
        window_secs,
        payout,
        vol_bps,
        margin_bps,
    })
    .ok_or(ProgramError::InvalidInstructionData)?;

    set_return_data(&premium.to_le_bytes());
    Ok(())
}

fn read_u64(bytes: &[u8]) -> u64 {
    u64::from_le_bytes(bytes.try_into().expect("validated quote data length"))
}

fn read_u16(bytes: &[u8]) -> u16 {
    u16::from_le_bytes(bytes.try_into().expect("validated quote data length"))
}
