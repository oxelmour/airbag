//! A buyer-owned cover and its fixed-width account encoding.

use codama::CodamaAccount;
use pinocchio::{error::ProgramError, Address, ProgramResult};

use super::AccountDiscriminator;

pub const COVER_SEED: &[u8] = b"cover";
pub const COVER_DISCRIMINATOR: u8 = AccountDiscriminator::Cover as u8;
pub const COVER_ACTIVE: u8 = 0;
pub const COVER_TRIGGERED: u8 = 1;
pub const COVER_EXPIRED: u8 = 2;

/// One-byte discriminator followed by fields in declaration order.
#[derive(CodamaAccount)]
#[codama(discriminator(field = "discriminator"))]
#[codama(pda = "cover")]
#[codama(seed(type = string(utf8), value = "cover"))]
#[codama(seed(name = "owner", type = public_key))]
#[codama(seed(name = "nonce", type = number(u64)))]
pub struct Cover {
    #[codama(default_value = 6)]
    pub discriminator: u8,
    pub owner: Address,
    pub asset_id: u8,
    pub vault: Address,
    pub side: u8,
    pub limit: u64,
    pub payout: u64,
    pub premium: u64,
    pub start_ts: i64,
    pub expiry_ts: i64,
    pub state: u8,
    /// Permanent per-cover rate limit, independent of retained tape entries.
    pub demo_wick_simulated: bool,
    pub bump: u8,
}

impl Cover {
    pub const LEN: usize = 1 + 32 + 1 + 32 + 1 + 8 + 8 + 8 + 8 + 8 + 1 + 1 + 1;

    pub fn read_from(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != Self::LEN || data[0] != COVER_DISCRIMINATOR {
            return Err(ProgramError::InvalidAccountData);
        }
        let cover = Self {
            discriminator: COVER_DISCRIMINATOR,
            owner: Address::new_from_array(read_array(data, 1)?),
            asset_id: data[33],
            vault: Address::new_from_array(read_array(data, 34)?),
            side: data[66],
            limit: u64::from_le_bytes(read_array(data, 67)?),
            payout: u64::from_le_bytes(read_array(data, 75)?),
            premium: u64::from_le_bytes(read_array(data, 83)?),
            start_ts: i64::from_le_bytes(read_array(data, 91)?),
            expiry_ts: i64::from_le_bytes(read_array(data, 99)?),
            state: data[107],
            demo_wick_simulated: match data[108] {
                0 => false,
                1 => true,
                _ => return Err(ProgramError::InvalidAccountData),
            },
            bump: data[109],
        };
        if cover.side > 1 || cover.state > COVER_EXPIRED {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(cover)
    }

    pub fn write_to(&self, data: &mut [u8]) -> ProgramResult {
        if data.len() != Self::LEN || self.side > 1 || self.state > COVER_EXPIRED {
            return Err(ProgramError::InvalidAccountData);
        }
        let mut offset = 0;
        write_bytes(data, &mut offset, &[self.discriminator]);
        write_bytes(data, &mut offset, self.owner.as_array());
        write_bytes(data, &mut offset, &[self.asset_id]);
        write_bytes(data, &mut offset, self.vault.as_array());
        write_bytes(data, &mut offset, &[self.side]);
        write_bytes(data, &mut offset, &self.limit.to_le_bytes());
        write_bytes(data, &mut offset, &self.payout.to_le_bytes());
        write_bytes(data, &mut offset, &self.premium.to_le_bytes());
        write_bytes(data, &mut offset, &self.start_ts.to_le_bytes());
        write_bytes(data, &mut offset, &self.expiry_ts.to_le_bytes());
        write_bytes(
            data,
            &mut offset,
            &[self.state, u8::from(self.demo_wick_simulated), self.bump],
        );
        Ok(())
    }
}

fn read_array<const N: usize>(data: &[u8], offset: usize) -> Result<[u8; N], ProgramError> {
    let end = offset
        .checked_add(N)
        .ok_or(ProgramError::InvalidAccountData)?;
    data.get(offset..end)
        .ok_or(ProgramError::InvalidAccountData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidAccountData)
}

fn write_bytes(data: &mut [u8], offset: &mut usize, bytes: &[u8]) {
    let end = *offset + bytes.len();
    data[*offset..end].copy_from_slice(bytes);
    *offset = end;
}
