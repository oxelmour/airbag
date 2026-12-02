use codama::CodamaInstructions;

/// Placeholder ABI only; not part of the final insurance interface.
#[repr(C, u8)]
#[derive(Clone, Debug, PartialEq, CodamaInstructions)]
pub enum AirbagInstruction {
    /// Stateless plumbing check that emits a placeholder event via CPI.
    #[codama(account(name = "event_authority"))]
    #[codama(account(name = "airbag_program"))]
    Placeholder {} = 0,

    /// Internal self-CPI receiver, following the official template.
    #[codama(account(name = "event_authority", signer))]
    EmitEvent {} = 228,
}
