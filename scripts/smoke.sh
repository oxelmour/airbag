#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
rpc_url=http://127.0.0.1:18999
authority_keypair="${DEPLOYER_KEYPAIR_PATH:-${HOME}/.config/solana/id.json}"
program_keypair="${AIRBAG_PROGRAM_KEYPAIR_PATH:-${HOME}/.config/solana/airbag-program.json}"
scratch=$(mktemp -d)
surfpool_pid=
cleanup() {
  if [[ -n "$surfpool_pid" ]]; then
    kill "$surfpool_pid" 2>/dev/null || true
    wait "$surfpool_pid" 2>/dev/null || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Refuse occupied ports before starting; never connect to somebody else's fork.
node -e 'const net = require("node:net"); for (const port of [18999, 19000]) { const s = net.createServer(); s.on("error", () => process.exit(1)); s.listen(port, "127.0.0.1", () => s.close()); }'

cd "$repo_root/programs/airbag"
cargo build-sbf --arch v3
cd "$scratch"
env -u SURFPOOL_DATASOURCE_RPC_URL -u SURFPOOL_NETWORK_HOST NO_DNA=1 \
  surfpool start --ci --no-deploy --host 127.0.0.1 --port 18999 --ws-port 19000 \
  --network devnet --airdrop-amount 0 >"$scratch/surfpool.log" 2>&1 &
surfpool_pid=$!
ready=false
for _ in {1..60}; do
  kill -0 "$surfpool_pid" 2>/dev/null || { printf 'Smoke Surfpool exited.\n' >&2; exit 1; }
  if curl --silent --fail --max-time 2 --header 'Content-Type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$rpc_url" | grep -q '"ok"'; then
    ready=true
    break
  fi
  sleep 1
done
[[ "$ready" == true ]] || { printf 'Smoke Surfpool did not become healthy.\n' >&2; exit 1; }
solana airdrop 10 "$authority_keypair" --url "$rpc_url" >/dev/null
solana program deploy "$repo_root/programs/airbag/target/deploy/airbag.so" \
  --url "$rpc_url" --keypair "$authority_keypair" --program-id "$program_keypair" \
  --upgrade-authority "$authority_keypair"
cd "$repo_root"
export SOLANA_RPC_URL="$rpc_url" AIRBAG_CLUSTER=localnet
pnpm bootstrap
pnpm --filter @airbag/sdk exec tsx src/smoke-cli.ts
