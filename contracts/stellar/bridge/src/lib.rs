#![no_std]
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, token, Address, Bytes, BytesN, Env,
};

/// Length in bytes of an Ethereum address.
const ETH_ADDRESS_LEN: u32 = 20;

/// Ledgers (~5s each): keep replay-protection entries alive for ~1 year.
const PROCESSED_TTL_THRESHOLD: u32 = 17_280 * 30;
const PROCESSED_TTL_EXTEND_TO: u32 = 17_280 * 365;

#[contracttype]
pub enum DataKey {
    Admin,
    TokenAddress,
    Processed(BytesN<32>),
}

#[contract]
pub struct BridgeContract;

#[contractimpl]
impl BridgeContract {
    /// Initialize the bridge with an admin and the SEP-41 token it manages.
    /// Panics if called more than once.
    pub fn initialize(env: Env, admin: Address, token: Address) {
        assert!(
            !env.storage().instance().has(&DataKey::Admin),
            "already initialized"
        );
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::TokenAddress, &token);
    }

    /// Transfer the admin role to a new address.
    pub fn set_admin(env: Env, new_admin: Address) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("not initialized");
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
    }

    /// Lock SEP-41 tokens in this contract so the relayer can mint ERC-20
    /// equivalents on Ethereum.
    pub fn deposit(env: Env, from: Address, amount: i128, eth_recipient: Bytes, nonce: u64) {
        from.require_auth();

        assert!(amount > 0, "amount must be positive");
        // An Ethereum address is exactly 20 bytes; anything else could never be
        // paid out on the other side, so reject it before locking funds.
        assert!(
            eth_recipient.len() == ETH_ADDRESS_LEN,
            "invalid eth recipient"
        );

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::TokenAddress)
            .expect("not initialized");

        // Transfer tokens from `from` into this contract
        token::Client::new(&env, &token_addr).transfer(
            &from,
            &env.current_contract_address(),
            &amount,
        );

        // Emit event so the relayer can observe and act
        env.events().publish(
            (symbol_short!("deposit"), from),
            (amount, eth_recipient, nonce),
        );
    }

    /// Release locked tokens to `to` after the relayer confirms an ETH deposit.
    ///
    /// Only the admin (relayer) may call this. Each `eth_tx_hash` can be
    /// released at most once (replay protection).
    pub fn release(env: Env, to: Address, amount: i128, eth_tx_hash: BytesN<32>) {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("not initialized");
        admin.require_auth();

        assert!(amount > 0, "amount must be positive");

        let key = DataKey::Processed(eth_tx_hash.clone());
        assert!(!env.storage().persistent().has(&key), "already processed");

        // Mark processed before the external transfer (checks-effects-interactions).
        env.storage().persistent().set(&key, &true);
        env.storage().persistent().extend_ttl(
            &key,
            PROCESSED_TTL_THRESHOLD,
            PROCESSED_TTL_EXTEND_TO,
        );

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&DataKey::TokenAddress)
            .expect("not initialized");
        token::Client::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );

        env.events()
            .publish((symbol_short!("release"), to), (amount, eth_tx_hash));
    }

    // ── View functions (already implemented) ─────────────────────────────────

    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .expect("not initialized")
    }

    pub fn token(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::TokenAddress)
            .expect("not initialized")
    }

    pub fn is_processed(env: Env, eth_tx_hash: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::Processed(eth_tx_hash))
    }
}

#[cfg(test)]
mod test;
