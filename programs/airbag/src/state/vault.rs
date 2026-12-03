//! Vault accounting. The custody token account's balance is the vault value.

use codama::CodamaAccount;
use pinocchio::{error::ProgramError, Address, ProgramResult};

use super::AccountDiscriminator;

pub const VAULT_SEED: &[u8] = b"vault";
pub const VAULT_TOKEN_SEED: &[u8] = b"vault_token";
pub const VAULT_DISCRIMINATOR: u8 = AccountDiscriminator::Vault as u8;
pub const MAIN_VAULT_ID: u8 = 0;
pub const DEMO_VAULT_ID: u8 = 1;

/// One-byte discriminator, then fields in declaration order, little-endian and unpadded.
#[derive(CodamaAccount)]
#[codama(discriminator(field = "discriminator"))]
#[codama(pda = "vault")]
#[codama(seed(type = string(utf8), value = "vault"))]
#[codama(seed(name = "vault_id", type = number(u8)))]
pub struct Vault {
    #[codama(default_value = 3)]
    pub discriminator: u8,
    pub vault_id: u8,
    pub mint: Address,
    pub token_account: Address,
    pub total_shares: u128,
    pub locked: u64,
    pub locked_by_asset_side: [[u64; 2]; 4],
    pub bump: u8,
}

impl Vault {
    pub const LEN: usize = 1 + 1 + 32 + 32 + 16 + 8 + 4 * 2 * 8 + 1;

    pub fn read_from(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != Self::LEN || data[0] != VAULT_DISCRIMINATOR {
            return Err(ProgramError::InvalidAccountData);
        }
        if data[1] != MAIN_VAULT_ID && data[1] != DEMO_VAULT_ID {
            return Err(ProgramError::InvalidAccountData);
        }
        let mut offset = 2;
        let mint = Address::new_from_array(read_array(data, &mut offset)?);
        let token_account = Address::new_from_array(read_array(data, &mut offset)?);
        let total_shares = u128::from_le_bytes(read_array(data, &mut offset)?);
        let locked = u64::from_le_bytes(read_array(data, &mut offset)?);
        let mut locked_by_asset_side = [[0; 2]; 4];
        for asset in &mut locked_by_asset_side {
            for side in asset {
                *side = u64::from_le_bytes(read_array(data, &mut offset)?);
            }
        }
        Ok(Self {
            discriminator: VAULT_DISCRIMINATOR,
            vault_id: data[1],
            mint,
            token_account,
            total_shares,
            locked,
            locked_by_asset_side,
            bump: data[offset],
        })
    }

    pub fn write_to(&self, data: &mut [u8]) -> ProgramResult {
        if data.len() != Self::LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        let mut offset = 0;
        write_bytes(data, &mut offset, &[self.discriminator, self.vault_id]);
        write_bytes(data, &mut offset, self.mint.as_array());
        write_bytes(data, &mut offset, self.token_account.as_array());
        write_bytes(data, &mut offset, &self.total_shares.to_le_bytes());
        write_bytes(data, &mut offset, &self.locked.to_le_bytes());
        for asset in &self.locked_by_asset_side {
            for side in asset {
                write_bytes(data, &mut offset, &side.to_le_bytes());
            }
        }
        data[offset] = self.bump;
        Ok(())
    }
}

fn read_array<const N: usize>(data: &[u8], offset: &mut usize) -> Result<[u8; N], ProgramError> {
    let end = offset
        .checked_add(N)
        .ok_or(ProgramError::InvalidAccountData)?;
    let bytes = data
        .get(*offset..end)
        .ok_or(ProgramError::InvalidAccountData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidAccountData)?;
    *offset = end;
    Ok(bytes)
}

fn write_bytes(data: &mut [u8], offset: &mut usize, bytes: &[u8]) {
    let end = *offset + bytes.len();
    data[*offset..end].copy_from_slice(bytes);
    *offset = end;
}
