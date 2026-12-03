//! Per-market asset configuration and its stable byte layout.

use codama::CodamaAccount;
use pinocchio::{error::ProgramError, Address, ProgramResult};

use super::AccountDiscriminator;

pub const ASSET_SEED: &[u8] = b"asset";
pub const ASSET_DISCRIMINATOR: u8 = AccountDiscriminator::Asset as u8;
pub const ORACLE_KIND: u8 = 0;
pub const DEMO_KIND: u8 = 1;

const ADDRESS_LEN: usize = 32;
const ASSET_FIELDS_LEN: usize = 2 + 6 * ADDRESS_LEN + ADDRESS_LEN + 2 + 1;

/// The Asset account is encoded with a one-byte discriminator followed by the fields in
/// declaration order, using little-endian integers and no implicit alignment padding.
#[derive(CodamaAccount)]
#[codama(discriminator(field = "discriminator"))]
#[codama(pda = "asset")]
#[codama(seed(type = string(utf8), value = "asset"))]
#[codama(seed(name = "asset_id", type = number(u8)))]
pub struct Asset {
    #[codama(default_value = 2)]
    pub discriminator: u8,
    pub asset_id: u8,
    pub kind: u8,
    pub vault: Address,
    pub pyth_account: Address,
    pub pyth_owner: Address,
    pub pyth_feed_id: [u8; 32],
    pub chainlink_account: Address,
    pub chainlink_owner: Address,
    pub tape: Address,
    pub volatility_bps: u16,
    pub bump: u8,
}

impl Asset {
    pub const LEN: usize = 1 + ASSET_FIELDS_LEN;

    /// Deserializes the stable Asset byte layout, rejecting malformed accounts.
    pub fn read_from(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != Self::LEN || data[0] != ASSET_DISCRIMINATOR {
            return Err(ProgramError::InvalidAccountData);
        }

        let mut offset = 1;
        let asset_id = read_u8(data, &mut offset)?;
        let kind = read_u8(data, &mut offset)?;
        if kind != ORACLE_KIND && kind != DEMO_KIND {
            return Err(ProgramError::InvalidAccountData);
        }
        let vault = read_address(data, &mut offset)?;
        let pyth_account = read_address(data, &mut offset)?;
        let pyth_owner = read_address(data, &mut offset)?;
        let pyth_feed_id = read_array(data, &mut offset)?;
        let chainlink_account = read_address(data, &mut offset)?;
        let chainlink_owner = read_address(data, &mut offset)?;
        let tape = read_address(data, &mut offset)?;
        let volatility_bps = read_u16(data, &mut offset)?;
        let bump = read_u8(data, &mut offset)?;

        Ok(Self {
            discriminator: ASSET_DISCRIMINATOR,
            asset_id,
            kind,
            vault,
            pyth_account,
            pyth_owner,
            pyth_feed_id,
            chainlink_account,
            chainlink_owner,
            tape,
            volatility_bps,
            bump,
        })
    }

    /// Serializes fields in declaration order without relying on Rust struct padding.
    pub fn write_to(&self, data: &mut [u8]) -> ProgramResult {
        if data.len() != Self::LEN {
            return Err(ProgramError::InvalidAccountData);
        }

        let mut offset = 0;
        write_u8(data, &mut offset, self.discriminator);
        write_u8(data, &mut offset, self.asset_id);
        write_u8(data, &mut offset, self.kind);
        write_bytes(data, &mut offset, self.vault.as_array());
        write_bytes(data, &mut offset, self.pyth_account.as_array());
        write_bytes(data, &mut offset, self.pyth_owner.as_array());
        write_bytes(data, &mut offset, &self.pyth_feed_id);
        write_bytes(data, &mut offset, self.chainlink_account.as_array());
        write_bytes(data, &mut offset, self.chainlink_owner.as_array());
        write_bytes(data, &mut offset, self.tape.as_array());
        write_u16(data, &mut offset, self.volatility_bps);
        write_u8(data, &mut offset, self.bump);
        Ok(())
    }
}

fn read_u8(data: &[u8], offset: &mut usize) -> Result<u8, ProgramError> {
    let value = *data.get(*offset).ok_or(ProgramError::InvalidAccountData)?;
    *offset += 1;
    Ok(value)
}

fn read_address(data: &[u8], offset: &mut usize) -> Result<Address, ProgramError> {
    let bytes = read_array(data, offset)?;
    Ok(Address::new_from_array(bytes))
}

fn read_array(data: &[u8], offset: &mut usize) -> Result<[u8; ADDRESS_LEN], ProgramError> {
    let end = offset
        .checked_add(ADDRESS_LEN)
        .ok_or(ProgramError::InvalidAccountData)?;
    let bytes = data
        .get(*offset..end)
        .ok_or(ProgramError::InvalidAccountData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidAccountData)?;
    *offset = end;
    Ok(bytes)
}

fn read_u16(data: &[u8], offset: &mut usize) -> Result<u16, ProgramError> {
    let end = offset
        .checked_add(2)
        .ok_or(ProgramError::InvalidAccountData)?;
    let bytes = data
        .get(*offset..end)
        .ok_or(ProgramError::InvalidAccountData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidAccountData)?;
    *offset = end;
    Ok(u16::from_le_bytes(bytes))
}

fn write_bytes(data: &mut [u8], offset: &mut usize, value: &[u8]) {
    let end = *offset + value.len();
    data[*offset..end].copy_from_slice(value);
    *offset = end;
}

fn write_u8(data: &mut [u8], offset: &mut usize, value: u8) {
    write_bytes(data, offset, &[value]);
}

fn write_u16(data: &mut [u8], offset: &mut usize, value: u16) {
    write_bytes(data, offset, &value.to_le_bytes());
}
