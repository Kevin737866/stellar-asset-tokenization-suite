use crate::asset_class_handlers::{
    set_legal_document_hash, validate_address_not_zero, validate_legal_document_hash,
    validate_metadata_size, AssetClassError,
};
use crate::asset_factory::AssetConfig;
#[cfg(target_arch = "wasm32")]
use alloc::string::ToString;
use soroban_sdk::{
    contracterror, contracttype, panic_with_error, Address, BytesN, Env, String, Symbol,
};

/// Issue #171: allowed range for a tokenized property's appraisal value,
/// expressed in the asset's base currency units.
pub const MIN_APPRAISAL_VALUE: i128 = 10_000;
pub const MAX_APPRAISAL_VALUE: i128 = 10_000_000_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
pub enum RealEstateError {
    InvalidLocationOracle = 1,
    InvalidRentalYieldRate = 2,
    AppraisalValueOutOfRange = 3,
}

#[contracttype]
#[derive(Clone)]
pub struct RealEstateConfig {
    pub property_address: Symbol,
    pub location_oracle: Address,
    pub rental_yield_rate: i64,
    pub property_management_voting: bool,
    pub insurance_status: bool,
    pub appraisal_value: i128,
    /// Issue #384: hash of the legal document backing this asset.
    pub legal_document_hash: BytesN<32>,
}

pub fn create_real_estate_config(
    env: Env,
    base_config: AssetConfig,
    real_estate_config: RealEstateConfig,
) -> AssetConfig {
    validate_address_not_zero(&env, &real_estate_config.location_oracle);

    if real_estate_config.rental_yield_rate < 0 || real_estate_config.rental_yield_rate > 10000 {
        panic_with_error!(&env, AssetClassError::InvalidParameters);
    }

    // Issue #171: reject appraisals that are implausible for real estate.
    if real_estate_config.appraisal_value < MIN_APPRAISAL_VALUE
        || real_estate_config.appraisal_value > MAX_APPRAISAL_VALUE
    {
        panic_with_error!(&env, RealEstateError::AppraisalValueOutOfRange);
    }

    validate_metadata_size(&env, base_config.metadata.len(), 100);
    validate_legal_document_hash(&env, &real_estate_config.legal_document_hash);

    let mut metadata = base_config.metadata;
    metadata.set(
        Symbol::new(&env, "property_address"),
        crate::symbol_metadata(&env, &real_estate_config.property_address),
    );
    metadata.set(Symbol::new(&env, "location_oracle"), {
        #[cfg(target_arch = "wasm32")]
        let value = String::from_str(&env, "location_oracle");
        #[cfg(not(target_arch = "wasm32"))]
        let value = String::from_str(&env, &format!("{:?}", real_estate_config.location_oracle));
        value
    });
    metadata.set(
        Symbol::new(&env, "rental_yield"),
        String::from_str(&env, &real_estate_config.rental_yield_rate.to_string()),
    );
    metadata.set(
        Symbol::new(&env, "insurance_status"),
        String::from_str(&env, &real_estate_config.insurance_status.to_string()),
    );
    metadata.set(
        Symbol::new(&env, "appraisal_value"),
        String::from_str(&env, &real_estate_config.appraisal_value.to_string()),
    );
    set_legal_document_hash(&env, &mut metadata, &real_estate_config.legal_document_hash);

    AssetConfig {
        metadata,
        ..base_config
    }
}
