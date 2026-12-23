use serde_json::json;

use super::*;

#[test]
fn only_the_two_client_messages_parse() {
    assert_eq!(
        parse(r#"{"t":"invoke","id":3,"cmd":"c","args":{"a":{"$channel":1}}}"#),
        Some(Request::Invoke {
            id: 3,
            cmd: "c".to_owned(),
            args: json!({ "a": { "$channel": 1 } }),
        })
    );
    assert_eq!(parse(r#"{"t":"ping"}"#), Some(Request::Ping));
    for bad in [
        "",
        "[]",
        r#"{"t":"hello"}"#,
        r#"{"t":"invoke","cmd":"c"}"#,
        r#"{"t":"invoke","id":-1,"cmd":"c"}"#,
    ] {
        assert_eq!(parse(bad), None, "{bad}");
    }
}

#[test]
fn a_binary_frame_is_the_channel_id_little_endian_then_the_bytes() {
    assert_eq!(binary(1, b"ab"), [1, 0, 0, 0, b'a', b'b']);
    assert_eq!(binary(0x0102_0304, &[]), [4, 3, 2, 1]);
}

#[test]
fn server_messages_have_the_wire_shape() {
    let value = |text: String| serde_json::from_str::<serde_json::Value>(&text).expect("JSON");
    assert_eq!(
        value(result(1, Ok(json!(null)))),
        json!({ "t": "result", "id": 1, "ok": null })
    );
    assert_eq!(
        value(result(2, Err(error("forbidden", "no")))),
        json!({ "t": "result", "id": 2, "err": { "kind": "forbidden", "message": "no" } })
    );
    assert_eq!(value(PONG.to_owned()), json!({ "t": "pong" }));
}
