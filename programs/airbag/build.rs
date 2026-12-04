//! Build-configured program address and optional Codama IDL generation.
use std::{env, fs, path::PathBuf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed=program-id.txt");
    println!("cargo:rerun-if-changed=src/");
    println!("cargo:rerun-if-env-changed=GENERATE_IDL");
    println!("cargo:rerun-if-env-changed=CODAMA_IDL_OUT");
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR")?);
    let program_id = fs::read_to_string(root.join("program-id.txt"))?;
    let program_id = program_id.trim();
    // Only permit a base58 literal in the generated Rust source.
    assert!(
        (32..=44).contains(&program_id.len())
            && program_id.bytes().all(|byte| {
                b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".contains(&byte)
            }),
        "program-id.txt must contain a base58 program address"
    );
    let out = PathBuf::from(env::var("OUT_DIR")?);
    // pinocchio 0.10 re-exports solana-address without the "decode" feature,
    // so declare_id! and from_str_const are unavailable. Decode the base58
    // address here on the host and emit the ID as a byte array instead.
    let decoded = bs58::decode(program_id)
        .into_vec()
        .map_err(|e| format!("program-id.txt is not valid base58: {e}"))?;
    assert_eq!(decoded.len(), 32, "program-id.txt must decode to 32 bytes");
    let bytes = decoded
        .iter()
        .map(|b| b.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    fs::write(
        out.join("program_id.rs"),
        format!(
            "pub static ID: pinocchio::Address = pinocchio::Address::new_from_array([{bytes}]);\n"
        ),
    )?;

    // Like the template, use Codama's Rust attributes as the IDL source.
    // Keep generation opt-in so ordinary SBF builds only generate the address.
    if env::var("GENERATE_IDL").as_deref() == Ok("1") {
        let codama = codama::Codama::load(&root)?;
        let mut idl: serde_json::Value = serde_json::from_str(&codama.get_json_idl()?)?;
        // The address is generated into OUT_DIR, so set it from the same build config.
        idl["program"]["publicKey"] = program_id.into();
        let mut json = serde_json::to_string_pretty(&idl)?;
        json.push('\n');
        let idl_path = env::var_os("CODAMA_IDL_OUT")
            .map(PathBuf::from)
            .unwrap_or_else(|| out.join("airbag.json"));
        if let Some(parent) = idl_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(idl_path, json)?;
    }
    Ok(())
}
