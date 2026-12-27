#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    Address, BytesN, Env, Map, Symbol, TryIntoVal as _, Vec,
};

use crate::custody_validator::{
    AssetRegistration, Coordinates, CustodyAttestation, CustodyProof, CustodyValidator,
    CustodyValidatorClient, InsuranceIntegration, PerformanceWeights, SatelliteProof,
    MAX_ITERATIONS, MAX_SATELLITE_IMAGE_AGE,
};

// ── helpers ──────────────────────────────────────────────────────────────────

fn setup() -> (Env, Address, Address, CustodyValidatorClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let oracle = Address::generate(&env);

    let contract_id = env.register_contract(None, CustodyValidator);
    let client = CustodyValidatorClient::new(&env, &contract_id);
    client.initialize(&admin, &admin, &Vec::from_array(&env, [oracle.clone()]));

    // SAFETY: the environment outlives the client for the duration of each test.
    let client: CustodyValidatorClient<'static> = unsafe { core::mem::transmute(client) };
    (env, admin, oracle, client)
}

fn register_custodian(
    env: &Env,
    client: &CustodyValidatorClient<'static>,
    admin: &Address,
    custodian: &Address,
    types: Vec<Symbol>,
) {
    client.register_custodian(
        admin,
        custodian,
        &Symbol::new(env, "Custodian"),
        &Symbol::new(env, "US"),
        &Symbol::new(env, "LIC_001"),
        &types,
        &0i128,
        &Symbol::new(env, "Insurer"),
    );
}

fn make_attestation(
    env: &Env,
    asset_id: &Address,
    custodian: &Address,
    verification_type: &Symbol,
    expires_in: u64,
) -> CustodyAttestation {
    CustodyAttestation {
        asset_id: asset_id.clone(),
        custodian: custodian.clone(),
        location: Symbol::new(env, "Vault"),
        condition: Symbol::new(env, "excellent"),
        value: 1_000_000i128,
        timestamp: env.ledger().timestamp(),
        proof_hash: BytesN::from_array(env, &[1u8; 32]),
        verification_type: verification_type.clone(),
        insurance_status: Symbol::new(env, "insured"),
        legal_title_hash: BytesN::from_array(env, &[2u8; 32]),
        audit_report_hash: BytesN::from_array(env, &[3u8; 32]),
        multi_sig_signatures: Vec::from_array(env, [BytesN::from_array(env, &[4u8; 64])]),
        metadata: Map::new(env),
        is_valid: false,
        expires_at: env.ledger().timestamp() + expires_in,
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #162: custodian verification-type authorization
// ═══════════════════════════════════════════════════════════════════════════════

#[test]
fn authorized_verification_type_succeeds() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "real_estate"),
        86400 * 30,
    );

    let id = client.submit_attestation(&attestation);
    assert_eq!(id, 1);
    assert!(client.is_attestation_valid(&id));
}

#[test]
#[should_panic]
fn unauthorized_verification_type_rejected() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "precious_metals"),
        86400 * 30,
    );

    client.submit_attestation(&attestation);
}

#[test]
fn update_verification_types_enables_new_type() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    client.update_custodian_types(
        &admin,
        &custodian,
        &Vec::from_array(&env, [Symbol::new(&env, "commodities")]),
    );

    let updated = client.get_custodian_info(&custodian);
    assert!(updated
        .verification_types
        .contains(&Symbol::new(&env, "commodities")));

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "commodities"),
        86400 * 30,
    );
    let id = client.submit_attestation(&attestation);
    assert_eq!(id, 1);
}

#[test]
#[should_panic]
fn update_verification_types_by_non_admin_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let attacker = Address::generate(&env);
    client.update_custodian_types(
        &attacker,
        &custodian,
        &Vec::from_array(&env, [Symbol::new(&env, "commodities")]),
    );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #166: immutable custody audit trail
// ═══════════════════════════════════════════════════════════════════════════════

#[test]
fn audit_records_registrations() {
    let (env, admin, oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let custodian_trail = client.get_audit_trail(&custodian, &0u64, &0u64);
    assert_eq!(custodian_trail.len(), 1);
    let entry = custodian_trail.get(0).unwrap();
    assert!(entry.event_type == Symbol::new(&env, "registered"));
    assert!(entry.actor == admin);

    client.register_oracle(
        &admin,
        &oracle,
        &Symbol::new(&env, "Oracle"),
        &Symbol::new(&env, "US"),
    );
    let oracle_trail = client.get_audit_trail(&oracle, &0u64, &0u64);
    assert_eq!(oracle_trail.len(), 1);
}

#[test]
fn audit_records_attestation_and_invalidation_with_time_filter() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "real_estate"),
        86400 * 30,
    );
    let id = client.submit_attestation(&attestation);

    let at_submission = client.get_audit_trail(&asset, &0u64, &0u64);
    assert_eq!(at_submission.len(), 1);
    assert!(
        at_submission.get(0).unwrap().event_type == Symbol::new(&env, "attestation_submitted")
    );

    env.ledger().set_timestamp(1_000);
    client.invalidate_attestation(&admin, &id);

    let all = client.get_audit_trail(&asset, &0u64, &0u64);
    assert_eq!(all.len(), 2);
    assert!(all.get(1).unwrap().event_type == Symbol::new(&env, "invalidated"));
    assert_eq!(all.get(1).unwrap().timestamp, 1_000);

    let later = client.get_audit_trail(&asset, &500u64, &0u64);
    assert_eq!(later.len(), 1);
    assert!(later.get(0).unwrap().event_type == Symbol::new(&env, "invalidated"));
}

#[test]
fn audit_records_dispute_and_resolution() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "real_estate"),
        86400 * 30,
    );
    let id = client.submit_attestation(&attestation);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[7u8; 32]),
    );
    client.resolve_dispute(&admin, &dispute_id, &Symbol::new(&env, "upheld"), &0i128);

    let trail = client.get_audit_trail(&asset, &0u64, &0u64);
    assert_eq!(trail.len(), 3);
    assert!(trail.get(1).unwrap().event_type == Symbol::new(&env, "dispute_filed"));
    assert!(trail.get(2).unwrap().event_type == Symbol::new(&env, "resolved"));
}

#[test]
fn audit_records_insurance_claim() {
    let (env, admin, _oracle, client) = setup();
    let asset = Address::generate(&env);

    let insurance = InsuranceIntegration {
        provider: Symbol::new(&env, "Insurer"),
        policy_number: Symbol::new(&env, "POL_1"),
        coverage_amount: 1_000_000i128,
        premium_amount: 1_000i128,
        valid_until: env.ledger().timestamp() + 86400 * 365,
        claim_auto_trigger: true,
        last_premium_paid: env.ledger().timestamp(),
        is_active: true,
    };
    client.setup_insurance_integration(&admin, &asset, &insurance);
    client.trigger_insurance_claim(
        &admin,
        &asset,
        &Symbol::new(&env, "damage"),
        &BytesN::from_array(&env, &[9u8; 32]),
    );

    let trail = client.get_audit_trail(&asset, &0u64, &0u64);
    assert_eq!(trail.len(), 1);
    assert!(trail.get(0).unwrap().event_type == Symbol::new(&env, "insurance_claimed"));
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #167: weighted custodian performance scoring
// ═══════════════════════════════════════════════════════════════════════════════

#[test]
fn performance_score_after_attestation() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "real_estate"),
        86400 * 30,
    );
    client.submit_attestation(&attestation);

    let score = client.get_performance_score(&custodian);
    assert_eq!(score.accuracy, 100);
    assert_eq!(score.timeliness, 100);
    assert_eq!(score.thoroughness, 100);
    assert_eq!(score.total_score, 100);
    assert_eq!(score.accuracy_weight, 50);
    assert_eq!(score.timeliness_weight, 25);
    assert_eq!(score.thoroughness_weight, 25);
}

#[test]
fn dispute_lowers_accuracy() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "real_estate"),
        86400 * 30,
    );
    let id = client.submit_attestation(&attestation);

    let before = client.get_performance_score(&custodian);
    assert_eq!(before.accuracy, 100);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[7u8; 32]),
    );
    client.resolve_dispute(&admin, &dispute_id, &Symbol::new(&env, "upheld"), &0i128);

    let after = client.get_performance_score(&custodian);
    assert_eq!(after.accuracy, 0);
    assert!(after.total_score < before.total_score);
}

#[test]
fn activity_improves_accuracy_after_dispute() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400 * 30);
    let id = client.submit_attestation(&attestation);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[7u8; 32]),
    );
    client.resolve_dispute(&admin, &dispute_id, &Symbol::new(&env, "upheld"), &0i128);

    let low = client.get_performance_score(&custodian);
    assert_eq!(low.accuracy, 0);

    for _ in 0..4 {
        let new_asset = Address::generate(&env);
        let attestation =
            make_attestation(&env, &new_asset, &custodian, &verification_type, 86400 * 30);
        client.submit_attestation(&attestation);
    }

    let improved = client.get_performance_score(&custodian);
    assert!(improved.accuracy > low.accuracy);
    assert_eq!(improved.accuracy, 80);
}

#[test]
fn update_weights_recomputes_total() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(
        &env,
        &asset,
        &custodian,
        &Symbol::new(&env, "real_estate"),
        86400 * 30,
    );
    client.submit_attestation(&attestation);

    client.update_performance_weights(
        &admin,
        &PerformanceWeights {
            accuracy: 0,
            timeliness: 0,
            thoroughness: 100,
        },
    );

    let score = client.get_performance_score(&custodian);
    assert_eq!(score.thoroughness_weight, 100);
    assert_eq!(score.accuracy_weight, 0);
    assert_eq!(score.total_score, score.thoroughness);
}

#[test]
#[should_panic]
fn update_weights_by_non_admin_panics() {
    let (env, _admin, _oracle, client) = setup();
    let attacker = Address::generate(&env);
    client.update_performance_weights(
        &attacker,
        &PerformanceWeights {
            accuracy: 50,
            timeliness: 25,
            thoroughness: 25,
        },
    );
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #168: bounded iteration and pagination
// ═══════════════════════════════════════════════════════════════════════════════

#[test]
fn pagination_within_bounds() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    for _ in 0..3 {
        let asset = Address::generate(&env);
        let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400 * 30);
        client.submit_attestation(&attestation);
    }

    let (page, next) = client.get_attestations(&0u64, &10u32);
    assert_eq!(page.len(), 3);
    assert!(next.is_none());
}

#[test]
fn pagination_continuation_cursor() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    for _ in 0..5 {
        let asset = Address::generate(&env);
        let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400 * 30);
        client.submit_attestation(&attestation);
    }

    let (first, cursor1) = client.get_attestations(&0u64, &2u32);
    assert_eq!(first.len(), 2);
    assert!(cursor1 == Some(2u64));

    let (second, cursor2) = client.get_attestations(&cursor1.unwrap(), &2u32);
    assert_eq!(second.len(), 2);
    assert!(cursor2 == Some(4u64));

    let (third, cursor3) = client.get_attestations(&cursor2.unwrap(), &2u32);
    assert_eq!(third.len(), 1);
    assert!(cursor3.is_none());
}

#[test]
fn pagination_limit_capped_at_max_iterations() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    for _ in 0..3 {
        let asset = Address::generate(&env);
        let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400 * 30);
        client.submit_attestation(&attestation);
    }

    let (page, next) = client.get_attestations(&0u64, &1_000u32);
    assert_eq!(page.len(), 3);
    assert!(next.is_none());
}

#[test]
fn pagination_at_boundary_returns_continuation_cursor() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    for _ in 0..(MAX_ITERATIONS + 5) {
        let asset = Address::generate(&env);
        let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400 * 30);
        client.submit_attestation(&attestation);
    }

    let (page, next) = client.get_attestations(&0u64, &1_000u32);
    assert_eq!(page.len(), MAX_ITERATIONS);
    assert!(next == Some(MAX_ITERATIONS as u64));

    let (tail, tail_next) = client.get_attestations(&(MAX_ITERATIONS as u64), &5u32);
    assert_eq!(tail.len(), 5);
    assert!(tail_next.is_none());
}

#[test]
fn pagination_cursor_past_end_returns_empty() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    let asset = Address::generate(&env);
    let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400 * 30);
    client.submit_attestation(&attestation);

    let (page, next) = client.get_attestations(&999u64, &10u32);
    assert_eq!(page.len(), 0);
    assert!(next.is_none());
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #169: satellite imagery verification
// ═══════════════════════════════════════════════════════════════════════════════

fn asset_coordinates() -> Coordinates {
    Coordinates {
        latitude: 37_774_900,
        longitude: -122_419_400,
    }
}

fn satellite_proof(
    env: &Env,
    provider: &Address,
    coordinates: Coordinates,
    timestamp: u64,
) -> SatelliteProof {
    SatelliteProof {
        provider_address: provider.clone(),
        image_hash: BytesN::from_array(env, &[9u8; 32]),
        coordinates,
        timestamp,
        resolution: 1,
    }
}

fn setup_satellite_asset(
    env: &Env,
    client: &CustodyValidatorClient<'static>,
    admin: &Address,
    custodian: &Address,
    provider: &Address,
) -> Address {
    register_custodian(
        env,
        client,
        admin,
        custodian,
        Vec::from_array(env, [Symbol::new(env, "real_estate")]),
    );
    client.register_satellite_provider(
        admin,
        provider,
        &Symbol::new(env, "OrbitalImaging"),
    );

    let asset = Address::generate(env);
    client.register_asset_coordinates(admin, &asset, &asset_coordinates());
    asset
}

#[test]
fn satellite_proof_accepted_for_registered_provider() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let provider = Address::generate(&env);
    let asset = setup_satellite_asset(&env, &client, &admin, &custodian, &provider);

    assert!(client.is_satellite_provider_registered(&provider));

    let proof = satellite_proof(&env, &provider, asset_coordinates(), env.ledger().timestamp());
    let id = client.submit_satellite_proof(&custodian, &asset, &proof);

    assert_eq!(id, 1);
    let stored = client.get_satellite_proofs(&asset);
    assert_eq!(stored.len(), 1);
    assert_eq!(stored.get(0).unwrap().provider_address, provider);
}

#[test]
#[should_panic]
fn satellite_proof_from_unregistered_provider_rejected() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [Symbol::new(&env, "real_estate")]),
    );

    let provider = Address::generate(&env);
    let asset = Address::generate(&env);
    client.register_asset_coordinates(&admin, &asset, &asset_coordinates());

    let proof = satellite_proof(&env, &provider, asset_coordinates(), env.ledger().timestamp());
    client.submit_satellite_proof(&custodian, &asset, &proof);
}

#[test]
#[should_panic]
fn satellite_proof_from_deregistered_provider_rejected() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let provider = Address::generate(&env);
    let asset = setup_satellite_asset(&env, &client, &admin, &custodian, &provider);

    client.deregister_satellite_provider(&admin, &provider);
    assert!(!client.is_satellite_provider_registered(&provider));

    let proof = satellite_proof(&env, &provider, asset_coordinates(), env.ledger().timestamp());
    client.submit_satellite_proof(&custodian, &asset, &proof);
}

#[test]
#[should_panic]
fn stale_satellite_image_rejected() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let provider = Address::generate(&env);
    let asset = setup_satellite_asset(&env, &client, &admin, &custodian, &provider);

    env.ledger().set_timestamp(MAX_SATELLITE_IMAGE_AGE + 1);
    let proof = satellite_proof(&env, &provider, asset_coordinates(), 0);
    client.submit_satellite_proof(&custodian, &asset, &proof);
}

#[test]
#[should_panic]
fn satellite_coordinate_mismatch_rejected() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let provider = Address::generate(&env);
    let asset = setup_satellite_asset(&env, &client, &admin, &custodian, &provider);

    let elsewhere = Coordinates {
        latitude: 40_712_800,
        longitude: -74_006_000,
    };
    let proof = satellite_proof(&env, &provider, elsewhere, env.ledger().timestamp());
    client.submit_satellite_proof(&custodian, &asset, &proof);
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #358: explicit attestation revocation with auditable reason code
// ═══════════════════════════════════════════════════════════════════════════════

fn submit_real_estate_attestation(
    env: &Env,
    client: &CustodyValidatorClient<'static>,
    admin: &Address,
    custodian: &Address,
) -> (u64, Address) {
    let verification_type = Symbol::new(env, "real_estate");
    register_custodian(
        env,
        client,
        admin,
        custodian,
        Vec::from_array(env, [verification_type.clone()]),
    );
    let asset = Address::generate(env);
    let attestation = make_attestation(env, &asset, custodian, &verification_type, 86400 * 30);
    let id = client.submit_attestation(&attestation);
    (id, asset)
}

#[test]
fn revoke_attestation_marks_invalid_and_records_reason() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let reason = Symbol::new(&env, "fraud_detected");
    let record = client.revoke_attestation(&admin, &id, &reason);

    assert_eq!(record.attestation_id, id);
    assert_eq!(record.reason, reason);
    assert_eq!(record.revoked_by, admin);
    assert!(!client.is_attestation_valid(&id));

    let stored = client.get_revocation(&id).unwrap();
    assert_eq!(stored.reason, reason);

    let trail = client.get_audit_trail(&asset, &0u64, &0u64);
    let last = trail.get(trail.len() - 1).unwrap();
    assert_eq!(last.event_type, Symbol::new(&env, "revoked"));
}

#[test]
fn get_revocation_returns_none_for_active_attestation() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);
    assert!(client.get_revocation(&id).is_none());
}

#[test]
#[should_panic]
fn revoke_attestation_twice_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let reason = Symbol::new(&env, "fraud");
    client.revoke_attestation(&admin, &id, &reason);
    client.revoke_attestation(&admin, &id, &reason);
}

#[test]
#[should_panic]
fn revoke_attestation_by_non_admin_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);
    let attacker = Address::generate(&env);
    client.revoke_attestation(&attacker, &id, &Symbol::new(&env, "fraud"));
}

#[test]
#[should_panic]
fn revoke_attestation_with_empty_reason_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);
    client.revoke_attestation(&admin, &id, &Symbol::new(&env, ""));
}

#[test]
#[should_panic]
fn revoke_unknown_attestation_panics() {
    let (env, admin, _oracle, client) = setup();
    client.revoke_attestation(&admin, &999u64, &Symbol::new(&env, "fraud"));
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #359: dispute lifecycle for challenged custody proofs
// ═══════════════════════════════════════════════════════════════════════════════

#[test]
fn dispute_under_review_can_be_resolved() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[7u8; 32]),
    );
    assert_eq!(
        client.get_dispute(&dispute_id).status,
        Symbol::new(&env, "pending")
    );

    client.begin_dispute_review(&admin, &dispute_id);
    assert_eq!(
        client.get_dispute(&dispute_id).status,
        Symbol::new(&env, "under_review")
    );

    client.resolve_dispute(
        &admin,
        &dispute_id,
        &Symbol::new(&env, "rejected"),
        &0i128,
    );
    assert_eq!(
        client.get_dispute(&dispute_id).status,
        Symbol::new(&env, "resolved_rejected")
    );
}

#[test]
fn withdraw_dispute_returns_bond_and_ends_lifecycle() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[8u8; 32]),
    );

    client.withdraw_dispute(&challenger, &dispute_id);
    let dispute = client.get_dispute(&dispute_id);
    assert_eq!(dispute.status, Symbol::new(&env, "withdrawn"));
    assert_eq!(dispute.resolution, Symbol::new(&env, "withdrawn"));
    assert!(dispute.bond_returned);

    let trail = client.get_audit_trail(&asset, &0u64, &0u64);
    let last = trail.get(trail.len() - 1).unwrap();
    assert_eq!(last.event_type, Symbol::new(&env, "dispute_withdrawn"));
}

#[test]
#[should_panic]
fn resolve_withdrawn_dispute_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[8u8; 32]),
    );
    client.withdraw_dispute(&challenger, &dispute_id);
    client.resolve_dispute(&admin, &dispute_id, &Symbol::new(&env, "upheld"), &0i128);
}

#[test]
#[should_panic]
fn withdraw_dispute_by_non_challenger_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[8u8; 32]),
    );
    let attacker = Address::generate(&env);
    client.withdraw_dispute(&attacker, &dispute_id);
}

#[test]
#[should_panic]
fn begin_dispute_review_by_non_admin_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[8u8; 32]),
    );
    let attacker = Address::generate(&env);
    client.begin_dispute_review(&attacker, &dispute_id);
}

#[test]
#[should_panic]
fn begin_dispute_review_twice_panics() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let (id, _asset) = submit_real_estate_attestation(&env, &client, &admin, &custodian);

    let challenger = Address::generate(&env);
    let dispute_id = client.dispute_attestation(
        &id,
        &challenger,
        &Symbol::new(&env, "fraud"),
        &0i128,
        &BytesN::from_array(&env, &[8u8; 32]),
    );
    client.begin_dispute_review(&admin, &dispute_id);
    client.begin_dispute_review(&admin, &dispute_id);
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #360: configurable oracle freshness windows for new attestations
// ═══════════════════════════════════════════════════════════════════════════════

#[test]
fn freshness_window_defaults_and_is_configurable() {
    let (env, admin, _oracle, client) = setup();
    let default_window = client.get_oracle_freshness_window();
    assert!(default_window > 0);

    client.set_oracle_freshness_window(&admin, &3600u64);
    assert_eq!(client.get_oracle_freshness_window(), 3600u64);

    env.ledger().set_timestamp(10_000);
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    let asset = Address::generate(&env);
    let fresh = make_attestation(&env, &asset, &custodian, &verification_type, 86400);
    env.ledger().set_timestamp(10_000 + 3600);
    let id = client.submit_attestation(&fresh);
    assert!(client.is_attestation_valid(&id));
}

#[test]
#[should_panic]
fn stale_attestation_timestamp_rejected() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );
    client.set_oracle_freshness_window(&admin, &3600u64);

    env.ledger().set_timestamp(10_000);
    let asset = Address::generate(&env);
    let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400);
    env.ledger().set_timestamp(10_000 + 3601);
    client.submit_attestation(&attestation);
}

#[test]
#[should_panic]
fn future_attestation_timestamp_rejected() {
    let (env, admin, _oracle, client) = setup();
    let custodian = Address::generate(&env);
    let verification_type = Symbol::new(&env, "real_estate");
    register_custodian(
        &env,
        &client,
        &admin,
        &custodian,
        Vec::from_array(&env, [verification_type.clone()]),
    );

    env.ledger().set_timestamp(10_000);
    let asset = Address::generate(&env);
    let attestation = make_attestation(&env, &asset, &custodian, &verification_type, 86400);
    env.ledger().set_timestamp(5_000);
    client.submit_attestation(&attestation);
}

#[test]
#[should_panic]
fn set_freshness_window_by_non_admin_panics() {
    let (env, _admin, _oracle, client) = setup();
    let attacker = Address::generate(&env);
    client.set_oracle_freshness_window(&attacker, &3600u64);
}

#[test]
#[should_panic]
fn set_zero_freshness_window_panics() {
    let (env, admin, _oracle, client) = setup();
    client.set_oracle_freshness_window(&admin, &0u64);
// Issue #364: events for custody proof acceptance and rejection
// ═══════════════════════════════════════════════════════════════════════════════

fn assert_event_published(env: &Env, name: &str) {
    for event in env.events().all().iter() {
        let topics = event.1;
        if let Some(topic) = topics.get(0) {
            let symbol: Option<Symbol> = topic.try_into_val(env).ok();
            if symbol == Some(Symbol::new(env, name)) {
                return;
            }
        }
    }
    panic!("expected event `{name}` to be published");
}

fn seed_registered_asset(
    env: &Env,
    client: &CustodyValidatorClient<'static>,
    asset: &Address,
) {
    let registration = AssetRegistration {
        asset_address: asset.clone(),
        asset_type: Symbol::new(env, "real_estate"),
        legal_identifier: Symbol::new(env, "LEGAL_001"),
        jurisdiction: Symbol::new(env, "US"),
        custody_requirements: Vec::new(env),
        verification_frequency: 86400,
        required_oracles: 1,
        last_verified: env.ledger().timestamp(),
        is_active: true,
    };
    env.as_contract(&client.address, || {
        let key = Symbol::new(env, "registered_assets");
        let mut assets: Map<Address, AssetRegistration> = env
            .storage()
            .instance()
            .get(&key)
            .unwrap_or(Map::new(env));
        assets.set(asset.clone(), registration);
        env.storage().instance().set(&key, &assets);
    });
}

fn make_proof(env: &Env, asset: &Address, provider: &Address) -> CustodyProof {
    let now = env.ledger().timestamp();
    CustodyProof {
        proof_id: 1,
        asset_address: asset.clone(),
        asset_type: Symbol::new(env, "real_estate"),
        custody_provider: provider.clone(),
        verification_timestamp: now,
        expiry_timestamp: now + 86400,
        asset_value: 1_000_000i128,
        asset_location: Symbol::new(env, "Vault"),
        legal_title: Symbol::new(env, "Title"),
        insurance_coverage: 1_000_000i128,
        audit_report_hash: BytesN::from_array(env, &[3u8; 32]),
        oracle_signatures: Vec::from_array(env, [BytesN::from_array(env, &[4u8; 64])]),
        metadata: Map::new(env),
        is_valid: false,
    }
}

#[test]
fn valid_custody_proof_is_accepted_and_emits_event() {
    let (env, _admin, oracle, client) = setup();
    let asset = Address::generate(&env);
    seed_registered_asset(&env, &client, &asset);

    let proof = make_proof(&env, &asset, &oracle);
    assert!(client.validate_proof(&proof));
    assert_event_published(&env, "custody_proof_accepted");
}

#[test]
fn unregistered_asset_proof_is_rejected_and_emits_event() {
    let (env, _admin, oracle, client) = setup();
    let asset = Address::generate(&env);

    let proof = make_proof(&env, &asset, &oracle);
    assert!(!client.validate_proof(&proof));
    assert_event_published(&env, "custody_proof_rejected");
}

#[test]
fn stale_custody_proof_is_rejected_and_emits_event() {
    let (env, _admin, oracle, client) = setup();
    // Move past the proof age window so a 31-day-old proof is genuinely old.
    env.ledger().set_timestamp(86400 * 40);
    let asset = Address::generate(&env);
    seed_registered_asset(&env, &client, &asset);

    let mut proof = make_proof(&env, &asset, &oracle);
    // Older than the configured 30-day maximum proof age.
    proof.verification_timestamp = env.ledger().timestamp() - 86400 * 31;

    assert!(!client.validate_proof(&proof));
    assert_event_published(&env, "custody_proof_rejected");
}

#[test]
fn future_dated_custody_proof_is_rejected() {
    let (env, _admin, oracle, client) = setup();
    let asset = Address::generate(&env);
    seed_registered_asset(&env, &client, &asset);

    let mut proof = make_proof(&env, &asset, &oracle);
    proof.verification_timestamp = env.ledger().timestamp() + 1;

    assert!(!client.validate_proof(&proof));
    assert_event_published(&env, "custody_proof_rejected");
}

#[test]
fn inactive_oracle_proof_is_rejected() {
    let (env, admin, oracle, client) = setup();
    let asset = Address::generate(&env);
    seed_registered_asset(&env, &client, &asset);
    client.update_oracle_status(&admin, &oracle, &false);

    let proof = make_proof(&env, &asset, &oracle);
    assert!(!client.validate_proof(&proof));
    assert_event_published(&env, "custody_proof_rejected");
}

#[test]
fn proof_with_insufficient_insurance_is_rejected() {
    let (env, _admin, oracle, client) = setup();
    let asset = Address::generate(&env);
    seed_registered_asset(&env, &client, &asset);

    let mut proof = make_proof(&env, &asset, &oracle);
    proof.insurance_coverage = 0;

    assert!(!client.validate_proof(&proof));
    assert_event_published(&env, "custody_proof_rejected");
}

// ═══════════════════════════════════════════════════════════════════════════════
// Issue #363: expiry query for custody proofs nearing expiration
// ═══════════════════════════════════════════════════════════════════════════════

fn submit_expiring_attestation(
    env: &Env,
    client: &CustodyValidatorClient<'static>,
    admin: &Address,
    custodian: &Address,
    expires_in: u64,
) -> u64 {
    let asset = Address::generate(env);
    let attestation = make_attestation(
        env,
        &asset,
        custodian,
        &Symbol::new(env, "real_estate"),
        expires_in,
    );
    client.submit_attestation(&attestation)
}

fn setup_custodian_with_asset_type(
    env: &Env,
    client: &CustodyValidatorClient<'static>,
    admin: &Address,
) -> Address {
    let custodian = Address::generate(env);
    register_custodian(
        env,
        client,
        admin,
        &custodian,
        Vec::from_array(env, [Symbol::new(env, "real_estate")]),
    );
    custodian
}

#[test]
fn expiring_query_returns_empty_when_no_attestations() {
    let (env, _admin, _oracle, client) = setup();
    let (page, cursor) = client.get_expiring_attestations(&86400, &0, &10);

    assert!(page.is_empty());
    assert_eq!(cursor, None);
    assert!(!client.is_attestation_expiring(&1, &86400));
}

#[test]
fn expiring_query_filters_by_window() {
    let (env, admin, _oracle, client) = setup();
    let custodian = setup_custodian_with_asset_type(&env, &client, &admin);

    let soon = submit_expiring_attestation(&env, &client, &admin, &custodian, 3600);
    let later = submit_expiring_attestation(&env, &client, &admin, &custodian, 86400 * 30);

    let (page, cursor) = client.get_expiring_attestations(&7200, &0, &10);
    let mut ids = Vec::<u64>::new(&env);
    for entry in page.iter() {
        ids.push_back(entry.attestation_id);
    }

    assert_eq!(ids, Vec::from_array(&env, [soon]));
    assert_eq!(cursor, None);
    assert!(client.is_attestation_expiring(&soon, &7200));
    assert!(!client.is_attestation_expiring(&later, &7200));
}

#[test]
fn expiring_query_reports_seconds_remaining() {
    let (env, admin, _oracle, client) = setup();
    let custodian = setup_custodian_with_asset_type(&env, &client, &admin);
    let now = env.ledger().timestamp();

    let id = submit_expiring_attestation(&env, &client, &admin, &custodian, 3600);
    let (page, _cursor) = client.get_expiring_attestations(&7200, &0, &10);
    let entry = page.get(0).unwrap();

    assert_eq!(entry.attestation_id, id);
    assert_eq!(entry.expires_at, now + 3600);
    assert_eq!(entry.seconds_remaining, 3600);
    assert!(!entry.is_expired);
}

#[test]
fn expiring_query_includes_expired_attestations() {
    let (env, admin, _oracle, client) = setup();
    let custodian = setup_custodian_with_asset_type(&env, &client, &admin);

    let id = submit_expiring_attestation(&env, &client, &admin, &custodian, 3600);
    env.ledger().set_timestamp(env.ledger().timestamp() + 7200);

    let (page, _cursor) = client.get_expiring_attestations(&0, &0, &10);
    let entry = page.get(0).unwrap();

    assert_eq!(entry.attestation_id, id);
    assert!(entry.is_expired);
    assert_eq!(entry.seconds_remaining, 0);
}

#[test]
fn expiring_query_skips_invalidated_attestations() {
    let (env, admin, _oracle, client) = setup();
    let custodian = setup_custodian_with_asset_type(&env, &client, &admin);

    let id = submit_expiring_attestation(&env, &client, &admin, &custodian, 3600);
    client.invalidate_attestation(&admin, &id);

    let (page, _cursor) = client.get_expiring_attestations(&86400, &0, &10);
    assert!(page.is_empty());
    assert!(!client.is_attestation_expiring(&id, &86400));
}

#[test]
fn expiring_query_paginates_with_cursor() {
    let (env, admin, _oracle, client) = setup();
    let custodian = setup_custodian_with_asset_type(&env, &client, &admin);

    let first = submit_expiring_attestation(&env, &client, &admin, &custodian, 3600);
    let second = submit_expiring_attestation(&env, &client, &admin, &custodian, 7200);
    let third = submit_expiring_attestation(&env, &client, &admin, &custodian, 10800);

    let (page, cursor) = client.get_expiring_attestations(&86400, &0, &2);
    let mut ids = Vec::<u64>::new(&env);
    for entry in page.iter() {
        ids.push_back(entry.attestation_id);
    }
    assert_eq!(ids, Vec::from_array(&env, [first, second]));
    assert_eq!(cursor, Some(second));

    let (page, cursor) = client.get_expiring_attestations(&86400, &second, &2);
    let mut ids = Vec::<u64>::new(&env);
    for entry in page.iter() {
        ids.push_back(entry.attestation_id);
    }
    assert_eq!(ids, Vec::from_array(&env, [third]));
    assert_eq!(cursor, None);
}

#[test]
fn expiring_query_cursor_past_end_returns_empty_page() {
    let (env, admin, _oracle, client) = setup();
    let custodian = setup_custodian_with_asset_type(&env, &client, &admin);
    let id = submit_expiring_attestation(&env, &client, &admin, &custodian, 3600);

    let (page, cursor) = client.get_expiring_attestations(&86400, &id, &10);
    assert!(page.is_empty());
    assert_eq!(cursor, None);
}

#[test]
fn expiring_query_cursor_advances_past_non_matching_attestations() {
    let (env, admin, _oracle, client) = setup();
    let custodian = setup_custodian_with_asset_type(&env, &client, &admin);

    let _far = submit_expiring_attestation(&env, &client, &admin, &custodian, 86400 * 300);
    let _far_again = submit_expiring_attestation(&env, &client, &admin, &custodian, 86400 * 300);
    let soon = submit_expiring_attestation(&env, &client, &admin, &custodian, 600);

    let (page, cursor) = client.get_expiring_attestations(&3600, &0, &10);
    let mut ids = Vec::<u64>::new(&env);
    for entry in page.iter() {
        ids.push_back(entry.attestation_id);
    }

    assert_eq!(ids, Vec::from_array(&env, [soon]));
    assert_eq!(cursor, None);
}
