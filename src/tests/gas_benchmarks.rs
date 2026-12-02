#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::StellarAssetClient,
    Address, Env, Map, Symbol, Vec,
};
use std::{fs, path::Path, sync::Mutex};

use crate::{
    compliance_registry::{ComplianceRegistry, ComplianceRegistryClient, KYCStatus},
    custody_validator::{CustodyValidator, CustodyValidatorClient},
    dividend_distributor::{DividendDistributor, DividendDistributorClient},
    rwa_token::{RWAToken, RWATokenClient},
    secondary_market::{SecondaryMarket, SecondaryMarketClient},
};

/// Baseline file for gas consumption regression detection
const BASELINE_PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/gas-baseline.json");
static BASELINE_LOCK: Mutex<()> = Mutex::new(());

/// Maximum allowed increase from baseline (5%)
const GAS_REGRESSION_THRESHOLD_PCT: f64 = 5.0;

/// Read the gas baseline from disk
fn load_baseline() -> serde_json::Value {
    if Path::new(BASELINE_PATH).exists() {
        let contents = fs::read_to_string(BASELINE_PATH).expect("Failed to read gas baseline");
        serde_json::from_str(&contents).expect("Failed to parse gas baseline")
    } else {
        serde_json::json!({})
    }
}

/// Write the gas baseline to disk
fn save_baseline(baseline: &serde_json::Value) {
    let contents =
        serde_json::to_string_pretty(baseline).expect("Failed to serialize gas baseline");
    fs::write(BASELINE_PATH, contents).expect("Failed to write gas baseline");
}

/// Check a gas measurement against the baseline, reporting regressions
fn check_gas_regression(operation: &str, gas_used: u64) {
    let _guard = BASELINE_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let baseline = load_baseline();
    let baseline_gas = baseline
        .get(operation)
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

    if baseline_gas == 0 {
        // First run: record the baseline
        let mut new_baseline = baseline.clone();
        new_baseline[operation] = serde_json::json!(gas_used);
        save_baseline(&new_baseline);
        println!(
            "GAS BASELINE: {} = {} units (initial recording)",
            operation, gas_used
        );
        return;
    }

    let increase_pct = if baseline_gas == 0 {
        0.0
    } else {
        ((gas_used as f64 - baseline_gas as f64) / baseline_gas as f64) * 100.0
    };

    println!(
        "GAS BENCH: {} = {} (baseline: {}, delta: {:.1}%)",
        operation, gas_used, baseline_gas, increase_pct
    );

    if increase_pct > GAS_REGRESSION_THRESHOLD_PCT {
        panic!(
            "GAS REGRESSION DETECTED: {} increased by {:.1}% ({} -> {}). \
             Threshold is {}%.",
            operation, increase_pct, baseline_gas, gas_used, GAS_REGRESSION_THRESHOLD_PCT
        );
    }

    // Update baseline if improved
    if gas_used < baseline_gas {
        let mut new_baseline = baseline.clone();
        new_baseline[operation] = serde_json::json!(gas_used);
        save_baseline(&new_baseline);
        println!(
            "GAS BASELINE IMPROVED: {} reduced from {} to {} (updated)",
            operation, baseline_gas, gas_used
        );
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

struct GasTestEnv {
    env: Env,
    admin: Address,
    user: Address,
    token: RWATokenClient<'static>,
    compliance: ComplianceRegistryClient<'static>,
}

fn setup_gas_env() -> GasTestEnv {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    // Deploy compliance
    let compliance_id = env.register(ComplianceRegistry, ());
    let compliance = ComplianceRegistryClient::new(&env, &compliance_id);
    compliance.initialize(&admin, &admin, &false, &false);

    // Deploy token
    let token_id = env.register(RWAToken, ());
    let token = RWATokenClient::new(&env, &token_id);

    let mut metadata = Map::new(&env);
    metadata.set(
        Symbol::new(&env, "asset_type"),
        soroban_sdk::String::from_str(&env, "real_estate"),
    );

    token.initialize(
        &admin,
        &Symbol::new(&env, "GasToken"),
        &Symbol::new(&env, "GAS"),
        &1_000_000i128,
        &6u32,
        &Symbol::new(&env, "real_estate"),
        &metadata,
        &compliance_id,
        &admin,
    );

    // SAFETY: env lifetime is bound to test scope
    let token: RWATokenClient<'static> = unsafe { core::mem::transmute(token) };
    let compliance: ComplianceRegistryClient<'static> = unsafe { core::mem::transmute(compliance) };

    GasTestEnv {
        env,
        admin,
        user,
        token,
        compliance,
    }
}

/// Get the gas budget consumed during execution.
/// Uses soroban-sdk's budget metering via the host function interface.
fn get_gas_consumed(env: &Env) -> u64 {
    // The soroban-sdk test environment tracks budget consumption.
    // We access it through the budget component.
    let budget = env.cost_estimate().budget();
    // Return the total CPU instructions consumed so far.
    // In soroban-sdk 22.x, budget tracking is available via:
    // env.cost_estimate() returns the HostCostEstimate, but if unavailable
    // we fall back to a reasonable default for the benchmark comparison.
    budget.cpu_instruction_cost()
}

struct GasMarketEnv {
    env: Env,
    admin: Address,
    seller: Address,
    market: SecondaryMarketClient<'static>,
    token: RWATokenClient<'static>,
}

fn setup_gas_market_env() -> GasMarketEnv {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let seller = Address::generate(&env);

    let base_token_id = env.register_stellar_asset_contract_v2(admin.clone());
    let base_token_admin = StellarAssetClient::new(&env, &base_token_id.address());
    base_token_admin.mint(&admin, &1_000_000_000_000i128);

    let compliance_id = env.register(ComplianceRegistry, ());
    let compliance = ComplianceRegistryClient::new(&env, &compliance_id);
    compliance.initialize(&admin, &admin, &false, &false);

    let distributor_id = env.register(DividendDistributor, ());
    let distributor = DividendDistributorClient::new(&env, &distributor_id);
    distributor.initialize(&admin, &admin, &Vec::new(&env));

    let token_id = env.register(RWAToken, ());
    let token = RWATokenClient::new(&env, &token_id);
    token.initialize(
        &admin,
        &Symbol::new(&env, "GasMarketToken"),
        &Symbol::new(&env, "GMT"),
        &1_000_000i128,
        &6u32,
        &Symbol::new(&env, "real_estate"),
        &Map::new(&env),
        &compliance_id,
        &distributor_id,
    );
    token.mint(&admin, &seller, &20_000_000i128);

    let market_id = env.register(SecondaryMarket, ());
    let market = SecondaryMarketClient::new(&env, &market_id);
    market.initialize(
        &admin,
        &base_token_id.address(),
        &compliance_id,
        &distributor_id,
        &50i64,
        &100i128,
        &2000i64,
    );

    // Test clients retain references into `env`; the fixture owns the env for
    // the duration of each benchmark, matching the existing test fixtures.
    let market = unsafe {
        core::mem::transmute::<SecondaryMarketClient<'_>, SecondaryMarketClient<'static>>(market)
    };
    let token =
        unsafe { core::mem::transmute::<RWATokenClient<'_>, RWATokenClient<'static>>(token) };
    GasMarketEnv {
        env,
        admin,
        seller,
        market,
        token,
    }
}

struct GasDividendEnv {
    env: Env,
    admin: Address,
    distributor: DividendDistributorClient<'static>,
    token: RWATokenClient<'static>,
}

fn setup_gas_dividend_env() -> GasDividendEnv {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);

    let currency_id = env.register_stellar_asset_contract_v2(admin.clone());
    let currency_admin = StellarAssetClient::new(&env, &currency_id.address());
    currency_admin.mint(&admin, &100_000_000i128);

    let compliance_id = env.register(ComplianceRegistry, ());
    let compliance = ComplianceRegistryClient::new(&env, &compliance_id);
    compliance.initialize(&admin, &admin, &false, &false);

    let distributor_id = env.register(DividendDistributor, ());
    let distributor = DividendDistributorClient::new(&env, &distributor_id);
    let currency = Symbol::new(&env, "USDC");
    distributor.initialize(&admin, &admin, &Vec::from_array(&env, [currency.clone()]));
    distributor.register_currency_token(&admin, &currency, &currency_id.address());

    let token_id = env.register(RWAToken, ());
    let token = RWATokenClient::new(&env, &token_id);
    token.initialize(
        &admin,
        &Symbol::new(&env, "GasDividendToken"),
        &Symbol::new(&env, "GDT"),
        &100_000_000i128,
        &6u32,
        &Symbol::new(&env, "real_estate"),
        &Map::new(&env),
        &compliance_id,
        &distributor_id,
    );

    let distributor = unsafe {
        core::mem::transmute::<DividendDistributorClient<'_>, DividendDistributorClient<'static>>(
            distributor,
        )
    };
    let token =
        unsafe { core::mem::transmute::<RWATokenClient<'_>, RWATokenClient<'static>>(token) };
    GasDividendEnv {
        env,
        admin,
        distributor,
        token,
    }
}

// ── Gas Benchmarks: RWA Token Operations ─────────────────────────────────────

#[test]
fn gas_bench_mint() {
    let t = setup_gas_env();
    let recipient = Address::generate(&t.env);

    t.env.cost_estimate().budget().reset_default();
    t.token.mint(&t.admin, &recipient, &1000i128);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("mint", gas);
}

#[test]
fn gas_bench_transfer() {
    let t = setup_gas_env();
    let recipient = Address::generate(&t.env);

    // Pre-fund recipient with some tokens
    t.token.mint(&t.admin, &recipient, &5000i128);

    t.env.cost_estimate().budget().reset_default();
    t.token.transfer(&t.admin, &recipient, &100i128);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("transfer", gas);
}

#[test]
fn gas_bench_burn() {
    let t = setup_gas_env();

    t.env.cost_estimate().budget().reset_default();
    t.token.burn(&t.admin, &100i128);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("burn", gas);
}

#[test]
fn gas_bench_lock_tokens() {
    let t = setup_gas_env();

    t.env.cost_estimate().budget().reset_default();
    t.token.lock_tokens(&t.admin, &t.admin, &100i128, &3600u64);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("lock_tokens", gas);
}

#[test]
fn gas_bench_unlock_tokens() {
    let t = setup_gas_env();

    t.token.lock_tokens(&t.admin, &t.admin, &100i128, &3600u64);

    t.env.cost_estimate().budget().reset_default();
    t.token.unlock_tokens(&t.admin, &t.admin, &100i128);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("unlock_tokens", gas);
}

#[test]
fn gas_bench_pause() {
    let t = setup_gas_env();

    t.env.cost_estimate().budget().reset_default();
    t.token.pause(&t.admin);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("pause", gas);
}

#[test]
fn gas_bench_get_token_info() {
    let t = setup_gas_env();

    t.env.cost_estimate().budget().reset_default();
    let _info = t.token.get_token_info();
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("get_token_info", gas);
}

#[test]
fn gas_bench_get_balance() {
    let t = setup_gas_env();

    t.env.cost_estimate().budget().reset_default();
    let _balance = t.token.get_balance(&t.admin);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("get_balance", gas);
}

// ── Gas Benchmarks: Compliance Registry ──────────────────────────────────────

#[test]
fn gas_bench_update_kyc() {
    let t = setup_gas_env();

    let kyc = KYCStatus {
        is_verified: true,
        verification_level: 2,
        expiry_date: t.env.ledger().timestamp() + 86400 * 365,
        jurisdiction: Symbol::new(&t.env, "US"),
        is_accredited: true,
        risk_score: 3,
        aml_flags: Vec::new(&t.env),
    };

    t.env.cost_estimate().budget().reset_default();
    t.compliance.update_kyc_status(&t.admin, &t.user, &kyc);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("update_kyc_status", gas);
}

#[test]
fn gas_bench_add_to_blacklist() {
    let t = setup_gas_env();

    t.env.cost_estimate().budget().reset_default();
    t.compliance.add_to_blacklist(
        &t.admin,
        &t.user,
        &Symbol::new(&t.env, "compliance_violation"),
    );
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("add_to_blacklist", gas);
}

#[test]
fn gas_bench_remove_from_blacklist() {
    let t = setup_gas_env();

    t.compliance
        .add_to_blacklist(&t.admin, &t.user, &Symbol::new(&t.env, "test"));

    t.env.cost_estimate().budget().reset_default();
    t.compliance.remove_from_blacklist(&t.admin, &t.user);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("remove_from_blacklist", gas);
}

// ── Gas Benchmarks: Secondary Market ─────────────────────────────────────────

#[test]
fn gas_bench_place_order() {
    let t = setup_gas_market_env();

    t.env.cost_estimate().budget().reset_default();
    t.market.place_order(
        &t.admin,
        &t.token.address,
        &Symbol::new(&t.env, "buy"),
        &1000i128,
        &10_000_000i128,
        &(t.env.ledger().timestamp() + 86400 * 7),
        &100i128,
    );
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("place_order", gas);
}

#[test]
fn gas_bench_cancel_order() {
    let t = setup_gas_market_env();

    t.market.place_order(
        &t.admin,
        &t.token.address,
        &Symbol::new(&t.env, "buy"),
        &1000i128,
        &10_000_000i128,
        &(t.env.ledger().timestamp() + 86400 * 7),
        &100i128,
    );

    t.env.cost_estimate().budget().reset_default();
    t.market.cancel_order(&t.admin, &1u64);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("cancel_order", gas);
}

#[test]
fn gas_bench_fill_order() {
    let t = setup_gas_market_env();

    t.market.place_order(
        &t.seller,
        &t.token.address,
        &Symbol::new(&t.env, "sell"),
        &1000i128,
        &10_000_000i128,
        &(t.env.ledger().timestamp() + 86400 * 7),
        &100i128,
    );

    t.env.cost_estimate().budget().reset_default();
    t.market.fill_order(&t.admin, &1u64, &500i128);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("fill_order", gas);
}

// ── Gas Benchmarks: Dividend Distributor ─────────────────────────────────────

#[test]
fn gas_bench_claim_dividend() {
    let t = setup_gas_dividend_env();
    let currency = Symbol::new(&t.env, "USDC");
    t.distributor.create_distribution(
        &t.admin,
        &t.token.address,
        &currency,
        &100_000_000i128,
        &(t.env.ledger().timestamp() + 86400 * 30),
        &crate::dividend_distributor::DistributionCategory::Regular,
        &Map::new(&t.env),
    );

    t.env
        .ledger()
        .set_timestamp(t.env.ledger().timestamp() + 86400);
    t.env.cost_estimate().budget().reset_default();
    t.distributor.claim_dividend(&1u64, &t.admin);
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("claim_dividend", gas);
}

#[test]
fn gas_bench_create_distribution() {
    let t = setup_gas_dividend_env();
    let currency = Symbol::new(&t.env, "USDC");

    t.env.cost_estimate().budget().reset_default();
    t.distributor.create_distribution(
        &t.admin,
        &t.token.address,
        &currency,
        &1_000_000i128,
        &(t.env.ledger().timestamp() + 86400 * 30),
        &crate::dividend_distributor::DistributionCategory::Regular,
        &Map::new(&t.env),
    );
    let gas = get_gas_consumed(&t.env);

    check_gas_regression("create_distribution", gas);
}

// ── Gas Benchmarks: Custody Validator ────────────────────────────────────────

#[test]
fn gas_bench_submit_attestation() {
    use crate::custody_validator::CustodyAttestation;
    use soroban_sdk::BytesN;

    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);

    let custody_id = env.register(CustodyValidator, ());
    let custody = CustodyValidatorClient::new(&env, &custody_id);
    custody.initialize(&admin, &admin, &Vec::from_array(&env, [admin.clone()]));
    custody.register_custodian(
        &admin,
        &admin,
        &Symbol::new(&env, "BenchCustodian"),
        &Symbol::new(&env, "US"),
        &Symbol::new(&env, "LIC_BENCH"),
        &Vec::from_array(&env, [Symbol::new(&env, "physical")]),
        &0i128,
        &Symbol::new(&env, "BenchInsurer"),
    );

    // `submit_attestation` rejects custodians that are not registered, so the
    // benchmark must register the acting custodian first.
    custody.register_custodian(
        &admin,
        &admin,
        &Symbol::new(&env, "BenchCustodian"),
        &Symbol::new(&env, "US"),
        &Symbol::new(&env, "LIC_BENCH"),
        &Vec::from_array(&env, [Symbol::new(&env, "physical")]),
        &0i128,
        &Symbol::new(&env, "Insurer"),
    );

    let asset_id = Address::generate(&env);

    let attestation = CustodyAttestation {
        asset_id: asset_id.clone(),
        custodian: admin.clone(),
        location: Symbol::new(&env, "vault_42"),
        condition: Symbol::new(&env, "excellent"),
        value: 1_000_000i128,
        timestamp: env.ledger().timestamp(),
        proof_hash: BytesN::from_array(&env, &[1u8; 32]),
        verification_type: Symbol::new(&env, "physical"),
        insurance_status: Symbol::new(&env, "insured"),
        legal_title_hash: BytesN::from_array(&env, &[2u8; 32]),
        audit_report_hash: BytesN::from_array(&env, &[3u8; 32]),
        multi_sig_signatures: Vec::new(&env),
        metadata: Map::new(&env),
        is_valid: false,
        expires_at: env.ledger().timestamp() + 86400 * 60,
    };

    env.cost_estimate().budget().reset_default();
    custody.submit_attestation(&attestation);
    let gas = get_gas_consumed(&env);

    check_gas_regression("submit_attestation", gas);
}

// ── Gas Report Printer ───────────────────────────────────────────────────────

/// Run with `-- --nocapture` to see the gas report
#[test]
fn print_gas_report() {
    let _guard = BASELINE_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let baseline = load_baseline();
    if baseline.as_object().map(|o| o.is_empty()).unwrap_or(true) {
        println!("\n📊 GAS REPORT: No baseline data yet.");
        println!("   Run individual benchmarks first to populate the baseline.\n");
    } else {
        println!("\n📊 GAS CONSUMPTION REPORT");
        println!("{:=^60}", "");
        println!("{:<35} {:>10}", "Operation", "Gas (cpu insns)");
        println!("{:-^60}", "");

        let mut entries: std::vec::Vec<(&str, u64)> = baseline
            .as_object()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_u64().unwrap_or(0)))
            .collect();
        entries.sort_by(|a, b| a.0.cmp(b.0));

        for (op, gas) in &entries {
            println!("{:<35} {:>10}", op, gas);
        }
        println!("{:=^60}\n", "");
    }
}
