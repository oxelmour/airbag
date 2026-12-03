//! Shared account discriminators and persistent program state.

pub mod asset;
pub mod config;
pub mod lp_position;
pub mod vault;

/// First byte of every Airbag-owned account; each account type gets a unique value.
#[repr(u8)]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AccountDiscriminator {
    Config = 1,
    Asset = 2,
    Vault = 3,
    LpPosition = 4,
}
