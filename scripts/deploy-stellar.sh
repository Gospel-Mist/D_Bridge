#!/usr/bin/env bash
# Build, deploy and initialize the Soroban bridge contract.
#
# Required:
#   STELLAR_SOURCE   funded identity name (see `stellar keys`) or secret key that pays and deploys
#   STELLAR_TOKEN    contract id (C...) of the SEP-41 token the bridge will hold
#
# Optional:
#   STELLAR_NETWORK  network name known to the stellar CLI (default: testnet)
#   STELLAR_ADMIN    admin / relayer G... address (default: the address of STELLAR_SOURCE)
#   DRY_RUN=1        build the WASM and print the commands instead of running them
#
# Usage:
#   STELLAR_SOURCE=deployer STELLAR_TOKEN=C... ./scripts/deploy-stellar.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CRATE="$ROOT/contracts/stellar/bridge"
WASM="$CRATE/target/wasm32-unknown-unknown/release/stellar_bridge_contract.wasm"
NETWORK="${STELLAR_NETWORK:-testnet}"
DRY_RUN="${DRY_RUN:-0}"

die() { echo "error: $*" >&2; exit 1; }

[ -n "${STELLAR_SOURCE:-}" ] || die "STELLAR_SOURCE is required (funded identity name or secret key)"
[ -n "${STELLAR_TOKEN:-}" ]  || die "STELLAR_TOKEN is required (SEP-41 token contract id, C...)"
[[ "$STELLAR_TOKEN" =~ ^C[A-Z2-7]{55}$ ]] || die "STELLAR_TOKEN is not a valid contract id: $STELLAR_TOKEN"
if [ -n "${STELLAR_ADMIN:-}" ]; then
  [[ "$STELLAR_ADMIN" =~ ^G[A-Z2-7]{55}$ ]] || die "STELLAR_ADMIN is not a valid G... address: $STELLAR_ADMIN"
fi

run() {
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] $*" >&2
    [ -z "${FAKE_OUT:-}" ] || echo "$FAKE_OUT"
  else
    "$@"
  fi
}

if [ "$DRY_RUN" != "1" ]; then
  command -v stellar >/dev/null || die "stellar CLI not found: https://developers.stellar.org/docs/tools/cli/install-cli"
fi

echo "==> Building contract" >&2
(cd "$CRATE" && cargo build --release --target wasm32-unknown-unknown)
[ -f "$WASM" ] || die "expected WASM not found at $WASM"

if [ -z "${STELLAR_ADMIN:-}" ]; then
  if [ "$DRY_RUN" = "1" ]; then
    STELLAR_ADMIN="G_DRY_RUN_ADMIN"
  else
    STELLAR_ADMIN="$(stellar keys address "$STELLAR_SOURCE")" \
      || die "could not derive an admin address from STELLAR_SOURCE; set STELLAR_ADMIN"
  fi
fi

echo "==> Deploying to $NETWORK" >&2
CONTRACT_ID="$(FAKE_OUT=C_DRY_RUN_CONTRACT_ID run stellar contract deploy \
  --wasm "$WASM" \
  --source-account "$STELLAR_SOURCE" \
  --network "$NETWORK")"

echo "==> Initializing $CONTRACT_ID (admin $STELLAR_ADMIN)" >&2
run stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source-account "$STELLAR_SOURCE" \
  --network "$NETWORK" \
  -- initialize \
  --admin "$STELLAR_ADMIN" \
  --token "$STELLAR_TOKEN" >&2

if [ "$DRY_RUN" != "1" ]; then
  mkdir -p "$ROOT/contracts/stellar/deployments"
  cat > "$ROOT/contracts/stellar/deployments/$NETWORK.json" <<JSON
{
  "network": "$NETWORK",
  "contractId": "$CONTRACT_ID",
  "admin": "$STELLAR_ADMIN",
  "token": "$STELLAR_TOKEN",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON
fi

echo
echo "Bridge contract: $CONTRACT_ID"
echo "Set STELLAR_BRIDGE_CONTRACT_ID=$CONTRACT_ID in .env"
