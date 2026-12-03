//! Non-transferable LP shares for one owner in one vault.

use codama::CodamaAccount;
use pinocchio::{error::ProgramError, Address, ProgramResult};

use super::AccountDiscriminator;

pub const LP_SEED: &[u8] = b"lp";
pub const LP_POSITION_DISCRIMINATOR: u8 = AccountDiscriminator::LpPosition as u8;

/// One-byte discriminator, then fields in declaration order, little-endian and unpadded.
#[derive(CodamaAccount)]
#[codama(discriminator(field = "discriminator"))]
#[codama(pda = "lp_position")]
#[codama(seed(type = string(utf8), value = "lp"))]
#[codama(seed(name = "vault", type = public_key))]
#[codama(seed(name = "owner", type = public_key))]
pub struct LpPosition {
    #[codama(default_value = 4)]
    pub discriminator: u8,
    pub owner: Address,
    pub vault: Address,
    pub shares: u128,
    pub bump: u8,
}

impl LpPosition {
    pub const LEN: usize = 1 + 32 + 32 + 16 + 1;

    pub fn read_from(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != Self::LEN || data[0] != LP_POSITION_DISCRIMINATOR {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Self {
            discriminator: data[0],
            owner: Address::new_from_array(data[1..33].try_into().unwrap()),
            vault: Address::new_from_array(data[33..65].try_into().unwrap()),
            shares: u128::from_le_bytes(data[65..81].try_into().unwrap()),
            bump: data[81],
        })
    }

    pub fn write_to(&self, data: &mut [u8]) -> ProgramResult {
        if data.len() != Self::LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        data[0] = self.discriminator;
        data[1..33].copy_from_slice(self.owner.as_array());
        data[33..65].copy_from_slice(self.vault.as_array());
        data[65..81].copy_from_slice(&self.shares.to_le_bytes());
        data[81] = self.bump;
        Ok(())
    }
}
