//! Airbag program skeleton. No insurance instructions are implemented yet.
#![no_std]

pub mod errors;
pub mod events;
pub mod instructions;
pub mod oracle;
pub mod premium;
pub mod state;

#[cfg(not(feature = "no-entrypoint"))]
mod entrypoint;

// A single public address, generated from program-id.txt for program and tests.
include!(concat!(env!("OUT_DIR"), "/program_id.rs"));
