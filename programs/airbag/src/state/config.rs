//! Global protocol configuration account and its stable byte layout.

use codama::CodamaAccount;
use pinocchio::{error::ProgramError, Address, ProgramResult};

use super::AccountDiscriminator;

pub const CONFIG_SEED: &[u8] = b"config";
pub const CONFIG_DISCRIMINATOR: u8 = AccountDiscriminator::Config as u8;
pub const PREMIUM_MARGIN_MIN_BPS: u16 = 1_000;
pub const PREMIUM_MARGIN_MAX_BPS: u16 = 5_000;
pub const EXPOSURE_CAP_MIN_BPS: u16 = 1_000;
pub const EXPOSURE_CAP_MAX_BPS: u16 = 5_000;

const ADDRESS_LEN: usize = 32;
const CONFIG_FIELDS_LEN: usize = 3 * ADDRESS_LEN + 1 + 4 * 2 + 2 * 8 + 2 + 5 * 8 + 1;

/// The Config account is encoded with a one-byte discriminator followed by fields in declaration
/// order, using little-endian integers and no implicit alignment padding.
#[derive(CodamaAccount)]
#[codama(discriminator(field = "discriminator"))]
#[codama(pda = "config")]
#[codama(seed(type = string(utf8), value = "config"))]
pub struct Config {
    #[codama(default_value = 1)]
    pub discriminator: u8,
    pub admin: Address,
    pub keeper: Address,
    pub demo_authority: Address,
    pub paused: bool,
    pub premium_margin_bps: u16,
    pub exposure_cap_bps: u16,
    pub vol_min_bps: u16,
    pub vol_max_bps: u16,
    pub max_staleness_secs: u64,
    pub activation_delay_secs: u64,
    pub min_distance_bps: u16,
    pub min_premium: u64,
    pub max_payout: u64,
    pub min_window_secs: u64,
    pub max_window_secs: u64,
    pub demo_window_secs: u64,
    pub bump: u8,
}

impl Config {
    pub const LEN: usize = 1 + CONFIG_FIELDS_LEN;

    pub fn with_defaults(
        admin: Address,
        keeper: Address,
        demo_authority: Address,
        bump: u8,
    ) -> Self {
        Self {
            discriminator: CONFIG_DISCRIMINATOR,
            admin,
            keeper,
            demo_authority,
            paused: false,
            premium_margin_bps: 2_500,
            exposure_cap_bps: 2_500,
            vol_min_bps: 4_000,
            vol_max_bps: 20_000,
            max_staleness_secs: 120,
            activation_delay_secs: 120,
            min_distance_bps: 100,
            min_premium: 100_000,
            max_payout: 1_000_000_000,
            min_window_secs: 900,
            max_window_secs: 604_800,
            demo_window_secs: 300,
            bump,
        }
    }

    /// Serializes fields in declaration order without relying on Rust struct padding.
    pub fn write_to(&self, data: &mut [u8]) -> ProgramResult {
        if data.len() != Self::LEN {
            return Err(ProgramError::InvalidAccountData);
        }

        let mut offset = 0;
        data[offset] = self.discriminator;
        offset += 1;
        write_bytes(data, &mut offset, self.admin.as_array());
        write_bytes(data, &mut offset, self.keeper.as_array());
        write_bytes(data, &mut offset, self.demo_authority.as_array());
        data[offset] = u8::from(self.paused);
        offset += 1;
        write_u16(data, &mut offset, self.premium_margin_bps);
        write_u16(data, &mut offset, self.exposure_cap_bps);
        write_u16(data, &mut offset, self.vol_min_bps);
        write_u16(data, &mut offset, self.vol_max_bps);
        write_u64(data, &mut offset, self.max_staleness_secs);
        write_u64(data, &mut offset, self.activation_delay_secs);
        write_u16(data, &mut offset, self.min_distance_bps);
        write_u64(data, &mut offset, self.min_premium);
        write_u64(data, &mut offset, self.max_payout);
        write_u64(data, &mut offset, self.min_window_secs);
        write_u64(data, &mut offset, self.max_window_secs);
        write_u64(data, &mut offset, self.demo_window_secs);
        data[offset] = self.bump;
        Ok(())
    }
}

fn write_bytes(data: &mut [u8], offset: &mut usize, value: &[u8]) {
    let end = *offset + value.len();
    data[*offset..end].copy_from_slice(value);
    *offset = end;
}

fn write_u16(data: &mut [u8], offset: &mut usize, value: u16) {
    write_bytes(data, offset, &value.to_le_bytes());
}

fn write_u64(data: &mut [u8], offset: &mut usize, value: u64) {
    write_bytes(data, offset, &value.to_le_bytes());
}
