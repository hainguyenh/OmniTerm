use std::time::Duration;

use super::*;
use crate::test_support::{PASSWORD, PASSWORD_HASH, USERNAME};

#[test]
fn hashes_are_salted_argon2id() {
    let password = "p".repeat(12);
    let first = hash_password(&password).expect("hashes");
    let second = hash_password(&password).expect("hashes");
    assert!(
        first.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"),
        "{first}"
    );
    assert_ne!(first, second);
}

#[test]
fn lengths_are_counted_in_characters() {
    for length in [0, 11, 257] {
        let result = hash_password(&"é".repeat(length));
        assert!(matches!(result, Err(WebError::InvalidPassword)), "{length}");
    }
    assert!(hash_password(&"é".repeat(256)).is_ok());
    assert!(validate_username("u").is_ok());
    assert!(validate_username(&"é".repeat(64)).is_ok());
    for name in [String::new(), "u".repeat(65)] {
        let result = validate_username(&name);
        assert!(matches!(result, Err(WebError::InvalidUsername)));
    }
}

#[tokio::test]
async fn both_name_and_password_must_match() {
    let verifier = Verifier::new(&USERNAME, &PASSWORD_HASH).expect("configured");
    assert!(verifier.verify(&USERNAME, PASSWORD.clone()).await);
    assert!(!verifier.verify(&USERNAME, "wrong".to_owned()).await);
    assert!(!verifier.verify("stranger", PASSWORD.clone()).await);
    let prefix = &USERNAME[..USERNAME.len() - 1];
    assert!(!verifier.verify(prefix, PASSWORD.clone()).await);
}

#[tokio::test]
async fn hashes_wait_for_a_slot_whoever_asks() {
    let verifier = Verifier::new(&USERNAME, &PASSWORD_HASH).expect("configured");
    let held = verifier
        .slots
        .clone()
        .acquire_many_owned(u32::try_from(HASH_SLOTS).expect("small"))
        .await
        .expect("open");
    for name in [USERNAME.as_str(), "stranger"] {
        // An unknown name is hashed too, so it waits like a known one.
        let waiting = verifier.verify(name, PASSWORD.clone());
        let early = tokio::time::timeout(Duration::from_millis(200), waiting).await;
        assert!(early.is_err(), "{name}");
    }
    drop(held);
    assert!(verifier.verify(&USERNAME, PASSWORD.clone()).await);
}
