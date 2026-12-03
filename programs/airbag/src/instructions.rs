use codama::CodamaInstructions;
use pinocchio::Address;

mod initialize_config;

pub use initialize_config::initialize_config;

/// Placeholder ABI only; not part of the final insurance interface.
#[repr(C, u8)]
#[derive(Clone, Debug, PartialEq, CodamaInstructions)]
pub enum AirbagInstruction {
    /// Stateless plumbing check that emits a placeholder event via CPI.
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    Placeholder {} = 0,

    /// Create the global Config PDA with protocol defaults.
    #[codama(account(name = "payer", signer, writable))]
    #[codama(account(name = "config", writable))]
    #[codama(account(name = "system_program"))]
    InitializeConfig {
        admin: Address,
        keeper: Address,
        demo_authority: Address,
    } = 1,

    /// Internal self-CPI receiver, following the official template.
    #[codama(account(name = "event_authority", signer))]
    EmitEvent {} = 228,
}
