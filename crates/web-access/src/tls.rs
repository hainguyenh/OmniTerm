//! The self-signed certificate of network mode, kept between starts.

use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rcgen::{
    CertificateParams, DnType, ExtendedKeyUsagePurpose, KeyPair, KeyUsagePurpose, SanType,
};
use rustls::pki_types::pem::PemObject as _;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::ServerConfig;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::files::write_private;
use crate::WebError;

const CERT_FILE: &str = "cert.pem";
const KEY_FILE: &str = "key.pem";
const INFO_FILE: &str = "cert.json";
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
/// Apple's browsers refuse server certificates valid for more than 825 days.
const VALID_FOR: Duration = Duration::from_secs(820 * 24 * 60 * 60);

/// What is needed to decide whether the stored certificate can be used again.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CertInfo {
    /// Seconds since the Unix epoch.
    pub(crate) not_after: u64,
    pub(crate) addresses: Vec<Ipv4Addr>,
}

pub(crate) struct Certificate {
    pub(crate) config: Arc<ServerConfig>,
    /// SHA-256 of the certificate, as browsers show it: `AB:CD:…`.
    pub(crate) fingerprint: String,
}

/// The certificate in `dir`, replaced by a new one when it is missing,
/// unreadable, about to expire or does not name every one of `addresses`.
pub(crate) fn load_or_create(dir: &Path, addresses: &[Ipv4Addr]) -> Result<Certificate, WebError> {
    if let Some(certificate) = load(dir, addresses) {
        return Ok(certificate);
    }
    create(dir, addresses)?;
    load(dir, addresses).ok_or_else(|| failed("the new certificate cannot be read back"))
}

fn failed(error: impl std::fmt::Display) -> WebError {
    WebError::Certificate(error.to_string())
}

fn load(dir: &Path, addresses: &[Ipv4Addr]) -> Option<Certificate> {
    let info: CertInfo = serde_json::from_slice(&std::fs::read(dir.join(INFO_FILE)).ok()?).ok()?;
    let soon = SystemTime::now().checked_add(DAY)?;
    if UNIX_EPOCH.checked_add(Duration::from_secs(info.not_after))? <= soon
        || !addresses.iter().all(|a| info.addresses.contains(a))
    {
        return None;
    }
    let der = CertificateDer::from_pem_file(dir.join(CERT_FILE)).ok()?;
    let key = PrivateKeyDer::from_pem_file(dir.join(KEY_FILE)).ok()?;
    let fingerprint = fingerprint(&der);
    // Fails when the key does not belong to the certificate.
    let config = server_config(der, key).ok()?;
    Some(Certificate {
        config: Arc::new(config),
        fingerprint,
    })
}

fn server_config(
    certificate: CertificateDer<'static>,
    key: PrivateKeyDer<'static>,
) -> Result<ServerConfig, rustls::Error> {
    // The provider is named, so other crates' features cannot change it.
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let mut config = ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13, &rustls::version::TLS12])?
        .with_no_client_auth()
        .with_single_cert(vec![certificate], key)?;
    config.alpn_protocols = vec![b"http/1.1".to_vec()];
    Ok(config)
}

fn create(dir: &Path, addresses: &[Ipv4Addr]) -> Result<(), WebError> {
    let now = SystemTime::now();
    let expires = now + VALID_FOR;
    let mut params = CertificateParams::new(vec!["localhost".to_owned()]).map_err(failed)?;
    for address in [Ipv4Addr::LOCALHOST].iter().chain(addresses) {
        let san = SanType::IpAddress(IpAddr::V4(*address));
        params.subject_alt_names.push(san);
    }
    params
        .distinguished_name
        .push(DnType::CommonName, "OmniTerm Web Access");
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    // A day back, for a device whose clock is behind.
    params.not_before = (now - DAY).into();
    params.not_after = expires.into();
    let key = KeyPair::generate().map_err(failed)?;
    let certificate = params.self_signed(&key).map_err(failed)?;
    let info = CertInfo {
        not_after: expires
            .duration_since(UNIX_EPOCH)
            .map_err(failed)?
            .as_secs(),
        addresses: addresses.to_vec(),
    };
    write_private(&dir.join(KEY_FILE), key.serialize_pem().as_bytes())?;
    write_private(&dir.join(CERT_FILE), certificate.pem().as_bytes())?;
    let info = serde_json::to_vec(&info).map_err(failed)?;
    write_private(&dir.join(INFO_FILE), &info)?;
    Ok(())
}

pub(crate) fn fingerprint(der: &[u8]) -> String {
    Sha256::digest(der)
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

#[cfg(test)]
#[path = "tls_tests.rs"]
mod tls_tests;
