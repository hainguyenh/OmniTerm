use super::*;

fn dir() -> tempfile::TempDir {
    tempfile::tempdir().expect("a temporary folder")
}

fn address() -> Vec<Ipv4Addr> {
    vec![Ipv4Addr::new(192, 168, 1, 20)]
}

fn print(dir: &Path, addresses: &[Ipv4Addr]) -> String {
    load_or_create(dir, addresses)
        .expect("a certificate")
        .fingerprint
}

fn info(dir: &Path) -> CertInfo {
    let bytes = std::fs::read(dir.join(INFO_FILE)).expect("reads");
    serde_json::from_slice(&bytes).expect("parses")
}

#[test]
fn it_is_kept_and_reused() {
    let dir = dir();
    let first = print(dir.path(), &address());
    assert_eq!(first.len(), 32 * 3 - 1);
    assert_eq!(print(dir.path(), &address()), first);
    assert_eq!(print(dir.path(), &[]), first, "fewer addresses still fit");
    let days = info(dir.path()).not_after
        - SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("after 1970")
            .as_secs();
    assert!((819 * 86_400..=820 * 86_400).contains(&days), "{days}");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let key = std::fs::metadata(dir.path().join(KEY_FILE)).expect("metadata");
        assert_eq!(key.permissions().mode() & 0o777, 0o600);
    }
}

#[test]
fn a_new_address_gets_a_new_certificate() {
    let dir = dir();
    let first = print(dir.path(), &address());
    let mut more = address();
    more.push(Ipv4Addr::new(10, 1, 2, 3));
    assert_ne!(print(dir.path(), &more), first);
    assert_eq!(info(dir.path()).addresses, more);
}

#[test]
fn an_expired_or_damaged_one_is_replaced() {
    let dir = dir();
    let first = print(dir.path(), &address());
    let mut expired = info(dir.path());
    expired.not_after = 1;
    let bytes = serde_json::to_vec(&expired).expect("encodes");
    std::fs::write(dir.path().join(INFO_FILE), bytes).expect("writes");
    let second = print(dir.path(), &address());
    assert_ne!(second, first);

    std::fs::write(dir.path().join(KEY_FILE), "not a key").expect("writes");
    assert_ne!(print(dir.path(), &address()), second);
}

#[test]
fn a_key_of_another_certificate_is_not_used() {
    let (one, two) = (dir(), dir());
    let first = print(one.path(), &address());
    print(two.path(), &address());
    std::fs::copy(two.path().join(KEY_FILE), one.path().join(KEY_FILE)).expect("copies");
    assert_ne!(print(one.path(), &address()), first);
}
