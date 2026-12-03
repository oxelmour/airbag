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
}

impl From<AirbagError> for ProgramError {
    fn from(error: AirbagError) -> Self {
        Self::Custom(error as u32)
    }
}
