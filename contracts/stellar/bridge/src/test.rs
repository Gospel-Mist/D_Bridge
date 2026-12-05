#![allow(clippy::inconsistent_digit_grouping)] // 7-decimal Stellar amounts, e.g. 100_0000000
#![cfg(test)]
use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, Bytes, BytesN, Env,
};

fn setup() -> (Env, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    let token_id = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = token_id.address();
    StellarAssetClient::new(&env, &token_addr).mint(&user, &1_000_0000000_i128);

    (env, admin, user, token_addr)
}

// ── initialize ────────────────────────────────────────────────────────────────

#[test]
fn test_initialize() {
    let (env, admin, _user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);
    assert_eq!(client.admin(), admin);
    assert_eq!(client.token(), token_addr);
}

#[test]
#[should_panic(expected = "already initialized")]
fn test_double_initialize_panics() {
    let (env, admin, _user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);
    client.initialize(&admin, &token_addr);
}

// ── set_admin ─────────────────────────────────────────────────────────────────

#[test]
fn test_set_admin() {
    let (env, admin, _user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);

    let new_admin = Address::generate(&env);
    client.set_admin(&new_admin);
    assert_eq!(client.admin(), new_admin);
}

// ── deposit (SB-002) ──────────────────────────────────────────────────────────

#[test]
fn test_deposit_locks_tokens() {
    let (env, admin, user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);

    let token = TokenClient::new(&env, &token_addr);
    let before = token.balance(&user);
    client.deposit(
        &user,
        &100_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 20]),
        &1u64,
    );

    // Tokens moved from user into the contract
    assert_eq!(before - token.balance(&user), 100_0000000_i128);
    assert_eq!(token.balance(&contract_id), 100_0000000_i128);
}

#[test]
#[should_panic(expected = "invalid eth recipient")]
fn test_deposit_rejects_short_eth_recipient() {
    let (env, admin, user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);
    client.deposit(
        &user,
        &1_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 19]),
        &1u64,
    );
}

#[test]
#[should_panic(expected = "invalid eth recipient")]
fn test_deposit_rejects_long_eth_recipient() {
    let (env, admin, user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);
    client.deposit(
        &user,
        &1_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 21]),
        &1u64,
    );
}

#[test]
#[should_panic(expected = "invalid eth recipient")]
fn test_deposit_rejects_empty_eth_recipient() {
    let (env, admin, user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);
    client.deposit(&user, &1_0000000_i128, &Bytes::new(&env), &1u64);
}

#[test]
fn test_rejected_deposit_leaves_funds_with_the_user() {
    let (env, admin, user, token_addr) = setup();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);

    let token = TokenClient::new(&env, &token_addr);
    let before = token.balance(&user);
    let res = client.try_deposit(
        &user,
        &1_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 19]),
        &1u64,
    );

    assert!(res.is_err());
    assert_eq!(token.balance(&user), before);
    assert_eq!(token.balance(&contract_id), 0);
}

// ── release + replay protection (SB-003) ─────────────────────────────────────

fn deployed(
    env: &Env,
    admin: &Address,
    token_addr: &Address,
) -> (Address, BridgeContractClient<'static>) {
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(env, &contract_id);
    client.initialize(admin, token_addr);
    (contract_id, client)
}

#[test]
fn test_release_transfers_tokens_and_marks_processed() {
    let (env, admin, user, token_addr) = setup();
    let (contract_id, client) = deployed(&env, &admin, &token_addr);
    client.deposit(
        &user,
        &200_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 20]),
        &1u64,
    );

    let to = Address::generate(&env);
    let hash = BytesN::from_array(&env, &[1u8; 32]);
    assert!(!client.is_processed(&hash));

    client.release(&to, &100_0000000_i128, &hash);

    let token = TokenClient::new(&env, &token_addr);
    assert_eq!(token.balance(&to), 100_0000000_i128);
    assert_eq!(token.balance(&contract_id), 100_0000000_i128);
    assert!(client.is_processed(&hash));
}

#[test]
#[should_panic(expected = "already processed")]
fn test_replay_protection() {
    let (env, admin, user, token_addr) = setup();
    let (_id, client) = deployed(&env, &admin, &token_addr);
    client.deposit(
        &user,
        &200_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 20]),
        &1u64,
    );

    let hash = BytesN::from_array(&env, &[1u8; 32]);
    client.release(&Address::generate(&env), &100_0000000_i128, &hash);
    client.release(&Address::generate(&env), &100_0000000_i128, &hash);
}

#[test]
fn test_distinct_hashes_release_independently() {
    let (env, admin, user, token_addr) = setup();
    let (_id, client) = deployed(&env, &admin, &token_addr);
    client.deposit(
        &user,
        &200_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 20]),
        &1u64,
    );

    let to = Address::generate(&env);
    client.release(&to, &50_0000000_i128, &BytesN::from_array(&env, &[1u8; 32]));
    client.release(&to, &50_0000000_i128, &BytesN::from_array(&env, &[2u8; 32]));
    assert_eq!(
        TokenClient::new(&env, &token_addr).balance(&to),
        100_0000000_i128
    );
}

#[test]
#[should_panic(expected = "amount must be positive")]
fn test_release_rejects_non_positive_amount() {
    let (env, admin, _user, token_addr) = setup();
    let (_id, client) = deployed(&env, &admin, &token_addr);
    client.release(
        &Address::generate(&env),
        &0_i128,
        &BytesN::from_array(&env, &[3u8; 32]),
    );
}

#[test]
#[should_panic]
fn test_release_requires_admin_auth() {
    // No mock_all_auths: the admin never authorizes, so release must fail.
    let env = Env::default();
    let admin = Address::generate(&env);
    let token_addr = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let contract_id = env.register(BridgeContract, ());
    let client = BridgeContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_addr);
    client.release(
        &Address::generate(&env),
        &1_i128,
        &BytesN::from_array(&env, &[4u8; 32]),
    );
}

#[test]
fn test_release_emits_event() {
    use soroban_sdk::testutils::Events;
    let (env, admin, user, token_addr) = setup();
    let (_id, client) = deployed(&env, &admin, &token_addr);
    client.deposit(
        &user,
        &10_0000000_i128,
        &Bytes::from_array(&env, &[0u8; 20]),
        &1u64,
    );
    client.release(
        &Address::generate(&env),
        &5_0000000_i128,
        &BytesN::from_array(&env, &[5u8; 32]),
    );
    assert!(!env.events().all().is_empty());
}
