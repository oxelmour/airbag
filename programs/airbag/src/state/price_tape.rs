//! Per-asset zero-copy price tape.

use codama::CodamaAccount;
use pinocchio::{error::ProgramError, ProgramResult};

use super::AccountDiscriminator;

pub const PRICE_TAPE_SEED: &[u8] = b"tape";
pub const PRICE_TAPE_DISCRIMINATOR: u8 = AccountDiscriminator::PriceTape as u8;
pub const PRICE_TAPE_CAPACITY: usize = 2_048;
pub const PRICE_TAPE_ENTRY_LEN: usize = 16;
pub const PRICE_TAPE_HEADER_LEN: usize = 18;
pub const PRICE_TAPE_LEN: usize =
    PRICE_TAPE_HEADER_LEN + PRICE_TAPE_CAPACITY * PRICE_TAPE_ENTRY_LEN;

pub const SOURCE_PYTH: u8 = 0;
pub const SOURCE_CHAINLINK: u8 = 1;
pub const SOURCE_DEMO: u8 = 2;

/// The tape is encoded without alignment padding. `head` is the next slot to write;
/// `count` is the number of populated slots, capped at `PRICE_TAPE_CAPACITY`.
#[derive(CodamaAccount)]
#[codama(discriminator(field = "discriminator"))]
#[codama(pda = "price_tape")]
#[codama(seed(type = string(utf8), value = "tape"))]
#[codama(seed(name = "asset_id", type = number(u8)))]
pub struct PriceTape {
    #[codama(default_value = 5)]
    pub discriminator: u8,
    pub asset_id: u8,
    pub head: u16,
    pub count: u16,
    pub last_ts_pyth: u32,
    pub last_ts_chainlink: u32,
    pub last_ts_demo: u32,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PriceTapeEntry {
    pub price: u64,
    pub ts: u32,
    pub source: u8,
}

impl PriceTape {
    pub const LEN: usize = PRICE_TAPE_LEN;

    pub fn read_from(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != Self::LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        Self::read_header(data)
    }

    /// Validate the same header while initialization is still growing the account.
    pub(crate) fn read_header(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() < PRICE_TAPE_HEADER_LEN || data[0] != PRICE_TAPE_DISCRIMINATOR {
            return Err(ProgramError::InvalidAccountData);
        }
        let tape = Self {
            discriminator: PRICE_TAPE_DISCRIMINATOR,
            asset_id: data[1],
            head: u16::from_le_bytes(read_array(data, 2)?),
            count: u16::from_le_bytes(read_array(data, 4)?),
            last_ts_pyth: u32::from_le_bytes(read_array(data, 6)?),
            last_ts_chainlink: u32::from_le_bytes(read_array(data, 10)?),
            last_ts_demo: u32::from_le_bytes(read_array(data, 14)?),
        };
        if usize::from(tape.head) >= PRICE_TAPE_CAPACITY
            || usize::from(tape.count) > PRICE_TAPE_CAPACITY
        {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(tape)
    }

    pub fn write_header(&self, data: &mut [u8]) -> ProgramResult {
        // The header is only 18 bytes, so this also works on a partially
        // grown tape during `init_tape`; `read_from` still requires the full
        // length before any price can be appended.
        if data.len() < PRICE_TAPE_HEADER_LEN
            || usize::from(self.head) >= PRICE_TAPE_CAPACITY
            || usize::from(self.count) > PRICE_TAPE_CAPACITY
        {
            return Err(ProgramError::InvalidAccountData);
        }
        data[0] = self.discriminator;
        data[1] = self.asset_id;
        data[2..4].copy_from_slice(&self.head.to_le_bytes());
        data[4..6].copy_from_slice(&self.count.to_le_bytes());
        data[6..10].copy_from_slice(&self.last_ts_pyth.to_le_bytes());
        data[10..14].copy_from_slice(&self.last_ts_chainlink.to_le_bytes());
        data[14..18].copy_from_slice(&self.last_ts_demo.to_le_bytes());
        Ok(())
    }

    pub fn append(&mut self, data: &mut [u8], entry: PriceTapeEntry) -> ProgramResult {
        if entry.source > SOURCE_DEMO {
            return Err(ProgramError::InvalidInstructionData);
        }
        let index = usize::from(self.head);
        let offset = PRICE_TAPE_HEADER_LEN
            .checked_add(
                index
                    .checked_mul(PRICE_TAPE_ENTRY_LEN)
                    .ok_or(ProgramError::ArithmeticOverflow)?,
            )
            .ok_or(ProgramError::ArithmeticOverflow)?;
        let end = offset
            .checked_add(PRICE_TAPE_ENTRY_LEN)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        let slot = data
            .get_mut(offset..end)
            .ok_or(ProgramError::InvalidAccountData)?;
        slot[..8].copy_from_slice(&entry.price.to_le_bytes());
        slot[8..12].copy_from_slice(&entry.ts.to_le_bytes());
        slot[12] = entry.source;
        slot[13..].fill(0);

        self.head = if self.head + 1 == PRICE_TAPE_CAPACITY as u16 {
            0
        } else {
            self.head + 1
        };
        self.count = self.count.saturating_add(1).min(PRICE_TAPE_CAPACITY as u16);
        match entry.source {
            SOURCE_PYTH => self.last_ts_pyth = entry.ts,
            SOURCE_CHAINLINK => self.last_ts_chainlink = entry.ts,
            SOURCE_DEMO => self.last_ts_demo = entry.ts,
            _ => return Err(ProgramError::InvalidInstructionData),
        }
        self.write_header(data)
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
