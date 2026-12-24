use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Address, Env, Map, Symbol, String, Vec,
};

use crate::asset_factory::{AssetClass, AssetConfig, ComplianceRules, DividendSchedule};

pub use crate::art;
pub use crate::carbon_credit;
pub use crate::commodity;
pub use crate::intellectual_property;
pub use crate::invoice;
pub use crate::real_estate;
pub use crate::renewable_energy;
pub use crate::security;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
pub enum AssetClassError {
    InvalidLocation = 1,
    InvalidPurityGrade = 2,
    InvalidDueDate = 3,
    InvalidCreditRating = 4,
    InvalidProvenance = 5,
    InvalidVintage = 6,
    UnauthorizedAccess = 7,
    InvalidParameters = 8,
    InvalidRegulationFramework = 9,
    InvalidVerificationStandard = 10,
}

// ── Shared Validation Helpers (Issue #179) ───────────────────────────────────

pub fn validate_metadata_size(env: &Env, metadata_len: u32, max_size: u32) {
    if metadata_len > max_size {
        panic_with_error!(env, AssetClassError::InvalidParameters);
    }
}

pub fn validate_address_not_zero(_env: &Env, _address: &Address) {
    // Address validity is guaranteed by Soroban SDK's Address type.
}

pub fn validate_date_range(env: &Env, start: u64, end: u64) {
    if start >= end {
        panic_with_error!(env, AssetClassError::InvalidDueDate);
    }
}

#[contract]
pub struct AssetClassHandlers;

#[contractimpl]
impl AssetClassHandlers {
    pub fn create_real_estate_config(
        env: Env,
        base_config: AssetConfig,
        real_estate_config: real_estate::RealEstateConfig,
    ) -> AssetConfig {
        real_estate::create_real_estate_config(env, base_config, real_estate_config)
    }

    pub fn create_commodity_config(
        env: Env,
        base_config: AssetConfig,
        commodity_config: commodity::CommodityConfig,
    ) -> AssetConfig {
        commodity::create_commodity_config(env, base_config, commodity_config)
    }

    /// Issue #172: agricultural commodity sub-type with harvest cycle metadata.
    pub fn create_agricultural_config(
        env: Env,
        base_config: AssetConfig,
        agricultural_config: commodity::AgriculturalConfig,
    ) -> AssetConfig {
        commodity::create_agricultural_config(env, base_config, agricultural_config)
    }

    pub fn create_invoice_config(
        env: Env,
        base_config: AssetConfig,
        invoice_config: invoice::InvoiceConfig,
    ) -> AssetConfig {
        invoice::create_invoice_config(env, base_config, invoice_config)
    }

    pub fn create_security_config(
        env: Env,
        base_config: AssetConfig,
        security_config: security::SecurityConfig,
    ) -> AssetConfig {
        security::create_security_config(env, base_config, security_config)
    }

    pub fn create_art_config(
        env: Env,
        base_config: AssetConfig,
        art_config: art::ArtConfig,
    ) -> AssetConfig {
        art::create_art_config(env, base_config, art_config)
    }

    pub fn create_carbon_credit_config(
        env: Env,
        base_config: AssetConfig,
        carbon_config: carbon_credit::CarbonCreditConfig,
    ) -> AssetConfig {
        carbon_credit::create_carbon_credit_config(env, base_config, carbon_config)
    }

    pub fn create_rec_config(
        env: Env,
        base_config: AssetConfig,
        rec_config: renewable_energy::RECConfig,
    ) -> AssetConfig {
        renewable_energy::create_rec_config(env, base_config, rec_config)
    }

    /// Issue #383: renewable-energy meter reading configuration with explicit
    /// reading period and energy unit.
    pub fn create_meter_reading_config(
        env: Env,
        base_config: AssetConfig,
        meter_config: renewable_energy::MeterReadingConfig,
    ) -> AssetConfig {
        renewable_energy::create_meter_reading_config(env, base_config, meter_config)
    }

    /// Issue #170: intellectual property asset class (patents, trademarks,
    /// copyrights and trade secrets).
    pub fn create_ip_config(
        env: Env,
        base_config: AssetConfig,
        ip_config: intellectual_property::IPConfig,
    ) -> AssetConfig {
        intellectual_property::create_ip_config(env, base_config, ip_config)
    }

    /// Get default compliance rules for asset class
    pub fn get_default_compliance_rules(env: Env, asset_class: AssetClass) -> ComplianceRules {
        match asset_class {
            AssetClass::RealEstate => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 90,
                transfer_limits: 1000000,
            },
            AssetClass::Commodity => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 0,
                transfer_limits: 5000000,
            },
            AssetClass::Invoice => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: true,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 30,
                transfer_limits: 2500000,
            },
            AssetClass::Security => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: true,
                geographic_restrictions: Vec::from_array(
                    &env,
                    [
                        Symbol::new(&env, "US"),
                        Symbol::new(&env, "EU"),
                        Symbol::new(&env, "UK"),
                    ],
                ),
                holding_period_days: 365,
                transfer_limits: 100000,
            },
            AssetClass::Art => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 180,
                transfer_limits: 500000,
            },
            AssetClass::CarbonCredit => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 0,
                transfer_limits: 10000000,
            },
            AssetClass::RenewableEnergy => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 0,
                transfer_limits: 10000000,
            },
            AssetClass::IntellectualProperty => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: intellectual_property::IP_HOLDING_PERIOD_DAYS,
                transfer_limits: intellectual_property::IP_TRANSFER_LIMIT,
            },
        }
    }

    /// Get default dividend schedule for asset class
    pub fn get_default_dividend_schedule(
        env: Env,
        asset_class: AssetClass,
    ) -> Option<DividendSchedule> {
        match asset_class {
            AssetClass::RealEstate => Some(DividendSchedule {
                frequency_days: 90,
                next_distribution_date: env.ledger().timestamp() + (90 * 86400),
                total_distributed: 0,
                is_active: true,
            }),
            AssetClass::Commodity => None,
            AssetClass::Invoice => Some(DividendSchedule {
                frequency_days: 30,
                next_distribution_date: env.ledger().timestamp() + (30 * 86400),
                total_distributed: 0,
                is_active: true,
            }),
            AssetClass::Security => Some(DividendSchedule {
                frequency_days: 90,
                next_distribution_date: env.ledger().timestamp() + (90 * 86400),
                total_distributed: 0,
                is_active: true,
            }),
            AssetClass::Art => None,
            AssetClass::CarbonCredit => None,
            AssetClass::RenewableEnergy => None,
            AssetClass::IntellectualProperty => None,
        }
    }
}
use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Address, BytesN, Env, Map, String,
    Symbol, Vec,
};

use crate::asset_factory::{AssetClass, AssetConfig, ComplianceRules, DividendSchedule};

pub use crate::art;
pub use crate::carbon_credit;
pub use crate::commodity;
pub use crate::intellectual_property;
pub use crate::invoice;
pub use crate::real_estate;
pub use crate::renewable_energy;
pub use crate::security;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
pub enum AssetClassError {
    InvalidLocation = 1,
    InvalidPurityGrade = 2,
    InvalidDueDate = 3,
    InvalidCreditRating = 4,
    InvalidProvenance = 5,
    InvalidVintage = 6,
    UnauthorizedAccess = 7,
    InvalidParameters = 8,
    InvalidRegulationFramework = 9,
    InvalidVerificationStandard = 10,
    InvalidLegalDocumentHash = 11,
}

// ── Shared Validation Helpers (Issue #179) ───────────────────────────────────

pub fn validate_metadata_size(env: &Env, metadata_len: u32, max_size: u32) {
    if metadata_len > max_size {
        panic_with_error!(env, AssetClassError::InvalidParameters);
    }
}

pub fn validate_address_not_zero(_env: &Env, _address: &Address) {
    // Address validity is guaranteed by Soroban SDK's Address type.
}

pub fn validate_date_range(env: &Env, start: u64, end: u64) {
    if start >= end {
        panic_with_error!(env, AssetClassError::InvalidDueDate);
    }
}

// ── Legal document hash (Issue #384) ─────────────────────────────────────────

/// Metadata key under which every asset class records its legal-document hash.
///
/// Using one shared key and one shared encoding keeps the field consistent
/// across asset classes, and avoids a storage migration because the hash lives
/// in the existing `AssetConfig::metadata` map.
pub const LEGAL_DOCUMENT_HASH_KEY: &str = "legal_document_hash";

/// Reject an absent (all-zero) legal-document hash. A tokenized asset must
/// reference a real legal document, so the zero sentinel is never valid.
pub fn validate_legal_document_hash(env: &Env, hash: &BytesN<32>) {
    if hash == &BytesN::from_array(env, &[0u8; 32]) {
        panic_with_error!(env, AssetClassError::InvalidLegalDocumentHash);
    }
}

/// Validate and record the legal-document hash on an asset config's metadata.
///
/// Every asset-class config creator calls this helper so that the hash is
/// stored under the same key with the same encoding, whatever the asset class.
pub fn set_legal_document_hash(env: &Env, metadata: &mut Map<Symbol, String>, hash: &BytesN<32>) {
    validate_legal_document_hash(env, hash);
    metadata.set(
        Symbol::new(env, LEGAL_DOCUMENT_HASH_KEY),
        String::from_str(env, &format!("{:?}", hash)),
    );
}

#[contract]
pub struct AssetClassHandlers;

#[contractimpl]
impl AssetClassHandlers {
    pub fn create_real_estate_config(
        env: Env,
        base_config: AssetConfig,
        real_estate_config: real_estate::RealEstateConfig,
    ) -> AssetConfig {
        real_estate::create_real_estate_config(env, base_config, real_estate_config)
    }

    pub fn create_commodity_config(
        env: Env,
        base_config: AssetConfig,
        commodity_config: commodity::CommodityConfig,
    ) -> AssetConfig {
        commodity::create_commodity_config(env, base_config, commodity_config)
    }

    /// Issue #172: agricultural commodity sub-type with harvest cycle metadata.
    pub fn create_agricultural_config(
        env: Env,
        base_config: AssetConfig,
        agricultural_config: commodity::AgriculturalConfig,
    ) -> AssetConfig {
        commodity::create_agricultural_config(env, base_config, agricultural_config)
    }

    pub fn create_invoice_config(
        env: Env,
        base_config: AssetConfig,
        invoice_config: invoice::InvoiceConfig,
    ) -> AssetConfig {
        invoice::create_invoice_config(env, base_config, invoice_config)
    }

    pub fn create_security_config(
        env: Env,
        base_config: AssetConfig,
        security_config: security::SecurityConfig,
    ) -> AssetConfig {
        security::create_security_config(env, base_config, security_config)
    }

    pub fn create_art_config(
        env: Env,
        base_config: AssetConfig,
        art_config: art::ArtConfig,
    ) -> AssetConfig {
        art::create_art_config(env, base_config, art_config)
    }

    pub fn create_carbon_credit_config(
        env: Env,
        base_config: AssetConfig,
        carbon_config: carbon_credit::CarbonCreditConfig,
    ) -> AssetConfig {
        carbon_credit::create_carbon_credit_config(env, base_config, carbon_config)
    }

    pub fn create_rec_config(
        env: Env,
        base_config: AssetConfig,
        rec_config: renewable_energy::RECConfig,
    ) -> AssetConfig {
        renewable_energy::create_rec_config(env, base_config, rec_config)
    }

    /// Issue #170: intellectual property asset class (patents, trademarks,
    /// copyrights and trade secrets).
    pub fn create_ip_config(
        env: Env,
        base_config: AssetConfig,
        ip_config: intellectual_property::IPConfig,
    ) -> AssetConfig {
        intellectual_property::create_ip_config(env, base_config, ip_config)
    }

    /// Get default compliance rules for asset class
    pub fn get_default_compliance_rules(env: Env, asset_class: AssetClass) -> ComplianceRules {
        match asset_class {
            AssetClass::RealEstate => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 90,
                transfer_limits: 1000000,
            },
            AssetClass::Commodity => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 0,
                transfer_limits: 5000000,
            },
            AssetClass::Invoice => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: true,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 30,
                transfer_limits: 2500000,
            },
            AssetClass::Security => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: true,
                geographic_restrictions: Vec::from_array(
                    &env,
                    [
                        Symbol::new(&env, "US"),
                        Symbol::new(&env, "EU"),
                        Symbol::new(&env, "UK"),
                    ],
                ),
                holding_period_days: 365,
                transfer_limits: 100000,
            },
            AssetClass::Art => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 180,
                transfer_limits: 500000,
            },
            AssetClass::CarbonCredit => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 0,
                transfer_limits: 10000000,
            },
            AssetClass::RenewableEnergy => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: 0,
                transfer_limits: 10000000,
            },
            AssetClass::IntellectualProperty => ComplianceRules {
                kyc_required: true,
                accredited_investor_only: false,
                geographic_restrictions: Vec::new(&env),
                holding_period_days: intellectual_property::IP_HOLDING_PERIOD_DAYS,
                transfer_limits: intellectual_property::IP_TRANSFER_LIMIT,
            },
        }
    }

    /// Get default dividend schedule for asset class
    pub fn get_default_dividend_schedule(
        env: Env,
        asset_class: AssetClass,
    ) -> Option<DividendSchedule> {
        match asset_class {
            AssetClass::RealEstate => Some(DividendSchedule {
                frequency_days: 90,
                next_distribution_date: env.ledger().timestamp() + (90 * 86400),
                total_distributed: 0,
                is_active: true,
            }),
            AssetClass::Commodity => None,
            AssetClass::Invoice => Some(DividendSchedule {
                frequency_days: 30,
                next_distribution_date: env.ledger().timestamp() + (30 * 86400),
                total_distributed: 0,
                is_active: true,
            }),
            AssetClass::Security => Some(DividendSchedule {
                frequency_days: 90,
                next_distribution_date: env.ledger().timestamp() + (90 * 86400),
                total_distributed: 0,
                is_active: true,
            }),
            AssetClass::Art => None,
            AssetClass::CarbonCredit => None,
            AssetClass::RenewableEnergy => None,
            AssetClass::IntellectualProperty => None,
        }
    }
}
