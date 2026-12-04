#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
program_id=EdFTX3LfK9boJL96gw9XdLseDv212XCWCqFKj1X348cE
rpc_url=http://127.0.0.1:8899
authority_keypair="${DEPLOYER_KEYPAIR_PATH:-${HOME}/.config/solana/id.json}"
program_keypair="${AIRBAG_PROGRAM_KEYPAIR_PATH:-${HOME}/.config/solana/airbag-program.json}"
keeper_keypair="${AIRBAG_KEEPER_KEYPAIR_PATH:-${HOME}/.config/solana/airbag-keeper.json}"
demo_keypair="${AIRBAG_DEMO_KEYPAIR_PATH:-${HOME}/.config/solana/airbag-demo.json}"

if [[ "${1:-start}" == stop ]]; then
  NO_DNA=1 surfpool stop --host 127.0.0.1 --port 8899
  for _ in {1..10}; do
    if ! pgrep -f '^surfpool start .*--port 8899 .*--daemon$' >/dev/null; then break; fi
    sleep 1
  done
  if pgrep -f '^surfpool start .*--port 8899 .*--daemon$' >/dev/null; then
    pkill -TERM -f '^surfpool start .*--port 8899 .*--daemon$'
    sleep 1
    if pgrep -f '^surfpool start .*--port 8899 .*--daemon$' >/dev/null; then
      pkill -KILL -f '^surfpool start .*--port 8899 .*--daemon$'
    fi
  fi
  printf 'Surfpool stopped.\n'
  exit 0
fi

if [[ $# -gt 1 || ( $# -eq 1 && "$1" != start ) ]]; then
  printf 'Usage: %s [start|stop]\n' "$0" >&2
  exit 2
fi

for keypair_path in "$authority_keypair" "$program_keypair" "$keeper_keypair" "$demo_keypair"; do
  if [[ ! -r "$keypair_path" ]]; then
    printf 'Keypair is missing or unreadable: %s\n' "$keypair_path" >&2
    exit 1
  fi
done

if [[ "$(solana-keygen pubkey "$program_keypair")" != "$program_id" ]]; then
  printf 'Program keypair does not match programs/airbag/program-id.txt.\n' >&2
  exit 1
fi

rpc_call() {
  curl --silent --fail --max-time 2 \
    --header 'Content-Type: application/json' \
    --data "$1" "$rpc_url"
}

surfpool_healthy() {
  rpc_call '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' |
    grep -Eq '"result"[[:space:]]*:[[:space:]]*"ok"'
}

if surfpool_healthy; then
  printf 'RPC port 8899 is already healthy; stop it before starting Surfpool.\n' >&2
  exit 1
fi
if curl --silent --max-time 2 "$rpc_url" >/dev/null; then
  printf 'RPC port 8899 is occupied by another server.\n' >&2
  exit 1
fi

# A stopped RPC can leave its daemon alive; require cleanup before restart.
if pgrep -f '^surfpool start .*--port 8899 .*--daemon$' >/dev/null; then
  printf 'Surfpool daemon still exists; run scripts/surfpool-up.sh stop before starting.\n' >&2
  exit 1
fi

start_args=(start --ci --host 127.0.0.1 --port 8899 --airdrop-amount 0)
if [[ -n "${SOLANA_RPC_URL:-}" ]]; then
  start_args+=(--rpc-url "$SOLANA_RPC_URL")
else
  start_args+=(--network devnet)
fi
env -u SURFPOOL_NETWORK_HOST NO_DNA=1 surfpool "${start_args[@]}" --daemon >/dev/null 2>&1

ready=false
for _ in {1..60}; do
  if surfpool_healthy; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  printf 'Surfpool did not become healthy at %s.\n' "$rpc_url" >&2
  exit 1
fi

# Refresh forked oracle accounts on access instead of retaining the initial clone.
for oracle in \
  7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE \
  APgzQGGdv2qCgBkX6aHVkrGePtBVDDg68GiqaM7rmtf5 \
  7odryi4WfoMFHtv2eubdMgP1pqQMmdiXSK1N2tqZ2nRH \
  99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR \
  6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe \
  669U43LNHx7LsVj95uYksnhXUfWKDsdzVqev3V4Jpw3P; do
  response=$(rpc_call \
    "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"surfnet_streamAccount\",\"params\":[\"$oracle\"]}")
  if [[ "$response" == *\"error\"* ]]; then
    printf 'Oracle streaming registration failed.\n' >&2
    exit 1
  fi
done

# The program keypair's address must remain unallocated until deployment.
for keypair_path in "$authority_keypair" "$keeper_keypair" "$demo_keypair"; do
  if ! balance=$(solana balance --lamports "$keypair_path" --url "$rpc_url" 2>/dev/null | awk '{print $1}'); then
    balance=0
  fi
  balance=${balance:-0}
  if (( balance < 5000000000 )); then
    solana airdrop 10 "$keypair_path" --url "$rpc_url" >/dev/null
  fi
done

cd "$repo_root/programs/airbag"
cargo build-sbf --arch v3
solana program deploy target/deploy/airbag.so \
  --url "$rpc_url" \
  --keypair "$authority_keypair" \
  --program-id "$program_keypair" \
  --upgrade-authority "$authority_keypair"

program_info=$(solana program show "$program_id" --url "$rpc_url")
authority_pubkey=$(solana-keygen pubkey "$authority_keypair")
if ! grep -Fq "Authority: $authority_pubkey" <<<"$program_info"; then
  printf 'Deployed program does not have the configured upgrade authority.\n' >&2
  exit 1
fi
printf '%s\n' "$program_info"
printf 'Surfpool is running at %s. Stop it with scripts/surfpool-up.sh stop.\n' "$rpc_url"
