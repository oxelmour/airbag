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
    #[error("Oracle account owner does not match the asset")]
    InvalidOracleOwner = 7,
    #[error("Oracle account discriminator is invalid")]
    InvalidOracleDiscriminator = 8,
    #[error("Oracle feed ID does not match the asset")]
    InvalidOracleFeedId = 9,
    #[error("Oracle update is not fully verified")]
    OracleNotFullyVerified = 10,
    #[error("Oracle account data is truncated")]
    TruncatedOracleData = 11,
    #[error("Oracle price is not positive in USD x 1e8")]
    InvalidOraclePrice = 12,
    #[error("Oracle price overflows USD x 1e8")]
    OraclePriceOverflow = 13,
    #[error("Oracle account does not match the asset")]
    InvalidOracleAccount = 14,
    #[error("No newer oracle prices were appended")]
    NothingNew = 15,
    #[error("Price tape account is already initialized")]
    TapeAlreadyInitialized = 16,
    #[error("Premium exceeds the buyer's maximum")]
    SlippageExceeded = 17,
    #[error("Cover window is outside the asset's allowed bounds")]
    WindowOutOfBounds = 18,
    #[error("Vault exposure cap would be exceeded")]
    ExposureCapExceeded = 19,
    #[error("Cover account is already initialized")]
    CoverAlreadyInitialized = 20,
    #[error("Cover purchases are paused")]
    PurchasesPaused = 21,
    #[error("Oracle price is stale, future-dated, or unavailable")]
    StaleOracle = 22,
    #[error("Limit must be at least the configured distance on the selected side")]
    LimitTooClose = 23,
    #[error("Cover purchases are paused")]
    Paused = 24,
    #[error("Oracle price is stale, future-dated, or unavailable")]
    StalePrice = 25,
    #[error("Limit is on the wrong side of the spot price")]
    LimitWrongSide = 26,
    #[error("Cover window is outside the allowed range")]
    WindowOutOfRange = 27,
    #[error("Payout exceeds the configured maximum")]
    PayoutTooLarge = 28,
    #[error("Payout must be greater than zero")]
    PayoutZero = 29,
    #[error("Locked payouts would exceed the vault balance")]
    VaultInsolvent = 30,
    #[error("Asset and vault do not match")]
    AssetVaultMismatch = 31,
    #[error("No recorded price touched the limit during the active window")]
    NoTouch = 32,
    #[error("Cover is not active")]
    NotActive = 33,
    #[error("Cover has not expired yet")]
    NotExpired = 34,
    #[error("A recorded touch exists; trigger the cover instead")]
    TouchExists = 35,
    #[error("Signer is not the Config demo authority")]
    UnauthorizedDemoAuthority = 36,
    #[error("Instruction requires DEMO-SOL in the demo vault")]
    NotDemoAsset = 37,
    #[error("A wick has already been simulated for this cover")]
    DemoWickAlreadySimulated = 38,
    #[error("Pyth confidence exceeds two percent of price")]
    OracleConfidenceTooWide = 39,
}

impl From<AirbagError> for ProgramError {
    fn from(error: AirbagError) -> Self {
        Self::Custom(error as u32)
    }
}
