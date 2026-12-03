use pinocchio::{account::AccountView, entrypoint, error::ProgramError, Address, ProgramResult};

use crate::events::{emit_placeholder, receive_event};

entrypoint!(process_instruction);

pub fn process_instruction(
    program_id: &Address,
    accounts: &[AccountView],
    data: &[u8],
) -> ProgramResult {
    if program_id != &crate::ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    let (discriminator, payload) = data
        .split_first()
        .ok_or(ProgramError::InvalidInstructionData)?;
    match discriminator {
        0 if payload.is_empty() => emit_placeholder(accounts),
        1 => crate::instructions::initialize_config(accounts, payload),
        2 => crate::instructions::set_params(accounts, payload),
        3 if payload.is_empty() => crate::instructions::pause(accounts, payload),
        4 if payload.is_empty() => crate::instructions::unpause(accounts, payload),
        5 => crate::instructions::set_keeper(accounts, payload),
        6 => crate::instructions::add_asset(accounts, payload),
        7 => crate::instructions::set_volatility(accounts, payload),
        8 => crate::instructions::initialize_vault(accounts, payload),
        9 => crate::instructions::deposit(accounts, payload),
        10 => crate::instructions::withdraw(accounts, payload),
        11 => crate::instructions::init_tape(accounts, payload),
        12 => crate::instructions::observe(accounts, payload),
        13 => crate::instructions::grow_tape(accounts, payload),
        14 => crate::instructions::quote_premium(accounts, payload),
        15 => crate::instructions::buy_cover(accounts, payload),
        16 => crate::instructions::trigger(accounts, payload),
        17 => crate::instructions::expire(accounts, payload),
        18 => crate::instructions::set_demo_price(accounts, payload),
        19 => crate::instructions::simulate_wick(accounts, payload),
        228 => receive_event(accounts, data),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}
