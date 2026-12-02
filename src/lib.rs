#![cfg_attr(target_arch = "wasm32", no_std)]
#![allow(clippy::too_many_arguments)]

#[cfg(target_arch = "wasm32")]
extern crate alloc;

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn symbol_metadata(env: &Env, symbol: &Symbol) -> String {
    String::from_str(env, &symbol.to_string())
}

use soroban_sdk::{contract, contractimpl, contracttype, Address, Map, String, Symbol};
#[cfg(not(target_arch = "wasm32"))]
use soroban_sdk::{Env, Vec};

#[cfg(not(target_arch = "wasm32"))]
pub mod art;
#[cfg(not(target_arch = "wasm32"))]
pub mod asset_class_handlers;
#[cfg(not(target_arch = "wasm32"))]
pub mod asset_factory;
#[cfg(not(target_arch = "wasm32"))]
pub mod auth;
#[cfg(not(target_arch = "wasm32"))]
pub mod carbon_credit;
#[cfg(not(target_arch = "wasm32"))]
pub mod commodity;
#[cfg(not(target_arch = "wasm32"))]
pub mod compliance_registry;
#[cfg(not(target_arch = "wasm32"))]
pub mod custody_validator;
#[cfg(not(target_arch = "wasm32"))]
pub mod dividend_distributor;
#[cfg(not(target_arch = "wasm32"))]
pub mod intellectual_property;
#[cfg(not(target_arch = "wasm32"))]
pub mod invoice;
#[cfg(not(target_arch = "wasm32"))]
pub mod real_estate;
#[cfg(not(target_arch = "wasm32"))]
pub mod renewable_energy;
#[cfg(not(target_arch = "wasm32"))]
pub mod rwa_token;
#[cfg(not(target_arch = "wasm32"))]
pub mod secondary_market;
#[cfg(not(target_arch = "wasm32"))]
pub mod security;
#[cfg(not(target_arch = "wasm32"))]
pub mod shared_admin;
#[cfg(not(target_arch = "wasm32"))]
pub mod shared_governance;

#[cfg(test)]
mod tests;

#[cfg(not(target_arch = "wasm32"))]
use compliance_registry::ComplianceRegistryClient;
#[cfg(not(target_arch = "wasm32"))]
use custody_validator::CustodyValidatorClient;
#[cfg(not(target_arch = "wasm32"))]
use dividend_distributor::DividendDistributorClient;
#[cfg(not(target_arch = "wasm32"))]
use secondary_market::SecondaryMarketClient;

/// Bundled arguments for RWA deployment (Soroban exports allow at most 10 function parameters).
#[contracttype]
#[derive(Clone)]
pub struct RwaDeploySpec {
    pub token_contract: Address,
    pub asset_name: Symbol,
    pub asset_symbol: Symbol,
    pub total_supply: i128,
    pub decimals: u32,
    pub asset_type: Symbol,
    pub metadata: Map<Symbol, String>,
    pub compliance_registry: Address,
    pub dividend_distributor: Address,
}

#[contract]
pub struct StellarRWASuite;

#[cfg(not(target_arch = "wasm32"))]
#[contractimpl]
impl StellarRWASuite {
    pub fn init_compliance_registry(
        env: Env,
        auth: Address,
        registry: Address,
        admin: Address,
        kyc_required: bool,
        transfer_restrictions: bool,
    ) {
        let c = ComplianceRegistryClient::new(&env, &registry);
        c.initialize(&auth, &admin, &kyc_required, &transfer_restrictions);
    }

    pub fn init_dividend_distributor(
        env: Env,
        auth: Address,
        distributor: Address,
        admin: Address,
        supported_currencies: Vec<Symbol>,
    ) {
        let c = DividendDistributorClient::new(&env, &distributor);
        c.initialize(&auth, &admin, &supported_currencies);
    }

    pub fn init_secondary_market(
        env: Env,
        _auth: Address,
        market: Address,
        admin: Address,
        base_currency: Address,
        compliance_registry: Address,
        dividend_distributor: Address,
        fee_rate: i64,
        min_order_size: i128,
        max_price_deviation_bps: i64,
    ) {
        let c = SecondaryMarketClient::new(&env, &market);
        c.initialize(
            &admin,
            &base_currency,
            &compliance_registry,
            &dividend_distributor,
            &fee_rate,
            &min_order_size,
            &max_price_deviation_bps,
        );
    }

    pub fn init_custody_validator(
        env: Env,
        auth: Address,
        validator: Address,
        admin: Address,
        oracle_addresses: Vec<Address>,
    ) {
        let c = CustodyValidatorClient::new(&env, &validator);
        c.initialize(&auth, &admin, &oracle_addresses);
    }
}

#[cfg(target_arch = "wasm32")]
#[contractimpl]
impl StellarRWASuite {
    pub fn ping() -> bool {
        true
    }
}
