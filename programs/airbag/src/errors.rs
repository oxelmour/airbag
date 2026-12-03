use codama::CodamaErrors;
use pinocchio::error::ProgramError;
use thiserror::Error;

/// Stable custom error codes; later tickets append variants.
#[derive(Clone, Debug, Eq, PartialEq, Error, CodamaErrors)]
#[repr(u32)]
pub enum AirbagError {
    #[error("Event authority PDA is invalid")]
    InvalidEventAuthority = 0,
    #[error("Config account is already initialized")]
    ConfigAlreadyInitialized = 1,
    #[error("Signer is not the Config admin")]
    UnauthorizedAdmin = 2,
    #[error("Parameter is outside its allowed bounds")]
    ParamOutOfBounds = 3,
    #[error("Signer is not the Config keeper")]
    UnauthorizedKeeper = 4,
    #[error("Vault account is already initialized")]
    VaultAlreadyInitialized = 5,
    #[error("Withdrawal exceeds unlocked vault funds")]
    InsufficientUnlocked = 6,
}

impl From<AirbagError> for ProgramError {
    fn from(error: AirbagError) -> Self {
        Self::Custom(error as u32)
    }
}
