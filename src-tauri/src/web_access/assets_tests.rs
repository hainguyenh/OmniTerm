use super::*;

fn file() -> Option<Asset> {
    Some(Asset {
        bytes: b"file".to_vec(),
        mime: "text/javascript".to_string(),
    })
}

#[test]
fn an_embedded_bundle_answers_only_for_the_files_it_holds() {
    let held = lookup("/assets/app.js", true, true, file).expect("a listed file");
    assert_eq!(held.bytes, b"file");
    // The resolver would fall back to index.html here.
    assert!(lookup("/assets/missing.js", true, false, file).is_none());
    assert!(lookup(INDEX, true, false, file).is_none());
}

#[test]
fn a_build_without_a_bundle_says_so_instead_of_a_blank_page() {
    let page = lookup(INDEX, false, false, || None).expect("an explanation");
    assert_eq!(page.mime, "text/html");
    assert!(String::from_utf8_lossy(&page.bytes).contains("pnpm build:frontend"));
    assert!(lookup("/assets/app.js", false, false, || None).is_none());
    let built = lookup(INDEX, false, false, file).expect("the built dist folder");
    assert_eq!(built.bytes, b"file");
}

#[test]
fn the_mock_app_has_no_bundle() {
    let app = crate::test_support::mock_app();
    assert!(from_app(app.handle(), "/assets/app.js").is_none());
    assert!(from_app(app.handle(), INDEX).is_some());
}
