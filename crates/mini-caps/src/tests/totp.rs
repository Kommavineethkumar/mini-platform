use crate::{testutil::*, totp, vault::Vault, vault_cap::VaultCap};
use mini_contract::{Capability, ErrorCode};
use serde_json::json;

fn base32(bytes: &[u8]) -> String {
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let (mut acc, mut bits) = (0u32, 0u32);
    let mut out = String::new();
    for byte in bytes {
        acc = (acc << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(alphabet[((acc >> bits) & 31) as usize] as char);
        }
        acc &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(alphabet[(acc << (5 - bits)) as usize] as char);
    }
    out
}

#[test]
fn rfc_6238_appendix_b() {
    let vectors = [
        (59, ["94287082", "46119246", "90693936"]),
        (1_111_111_109, ["07081804", "68084774", "25091201"]),
        (1_111_111_111, ["14050471", "67062674", "99943326"]),
        (1_234_567_890, ["89005924", "91819424", "93441116"]),
        (2_000_000_000, ["69279037", "90698825", "38618901"]),
        (20_000_000_000, ["65353130", "77737706", "47863826"]),
    ];
    let keys = [
        "12345678901234567890",
        "12345678901234567890123456789012",
        "1234567890123456789012345678901234567890123456789012345678901234",
    ];
    for (timestamp, expected) in vectors {
        for (i, algorithm) in ["SHA1", "SHA256", "SHA512"].iter().enumerate() {
            let uri = format!(
                "otpauth://totp/test?secret={}&digits=8&algorithm={algorithm}",
                base32(keys[i].as_bytes())
            );
            assert_eq!(totp::generate(&uri, timestamp).unwrap().code, expected[i]);
        }
    }
}

#[test]
fn parsing_and_validation() {
    let code = totp::generate(
        "otpauth://totp/user?secret=jbsw%20y3-dp%3D%3D%3D&digits=6&period=45&algorithm=sha1",
        90,
    )
    .unwrap();
    assert_eq!(
        (code.digits, code.period, code.seconds_remaining),
        (6, 45, 45)
    );
    assert_eq!(code.code, totp::generate("JBSWY3DP", 60).unwrap().code);
    for input in [
        "",
        "A",
        "!",
        "otpauth://hotp/a?secret=JBSWY3DP",
        "otpauth://totp/a?secret=JBSWY3DP&period=0",
        "otpauth://totp/a?secret=JBSWY3DP&digits=7",
        "otpauth://totp/a?secret=JBSWY3DP&secret=JBSWY3DP",
    ] {
        assert!(totp::generate(input, 0).is_err(), "{input}");
    }
}

/// Services draw a key letter by letter, so its last letter may hold bits that fill no byte. Every authenticator leaves those out.
#[test]
fn a_key_of_a_length_that_fills_no_byte() {
    for (drawn, same) in [
        ("JBSWY3DPEHPK3PXPJBSWY3DPE7", "JBSWY3DPEHPK3PXPJBSWY3DPE4"),
        ("JBSWY3DPE7", "JBSWY3DPE4"),
    ] {
        assert_eq!(
            totp::generate(drawn, 60).unwrap().code,
            totp::generate(same, 60).unwrap().code
        );
    }
}

#[tokio::test]
async fn capability_dispatch_and_passwords() {
    let env = FakeEnv::temp();
    let vault = Vault::open(&env.profile).unwrap();
    let meta = vault.create(serde_json::from_value(json!({"kind":"login", "site":"example.com", "password":"pw", "totpSecret":"JBSWY3DP"})).unwrap()).unwrap();
    let call = |op, args| call_cap(&env, &VaultCap, None, "w", op, args, json!({}));
    let result = call("totpCode", json!({"id":meta.id})).await.unwrap();
    assert_eq!(result["code"].as_str().unwrap().len(), 6);
    assert!(!result.to_string().contains("JBSWY3DP"));
    let listed = call("list", json!({})).await.unwrap();
    assert_eq!(listed["items"][0]["hasTotp"], true);
    assert!(!listed.to_string().contains("JBSWY3DP"));
    let app_code = call_cap(
            &env,
            &VaultCap,
            Some("app"),
            "w",
            "totpCode",
            json!({"id":meta.id}),
            json!({})
        )
        .await
        .unwrap();
    assert_eq!(app_code["code"].as_str().unwrap().len(), 6);
    vault.lock();
    assert_eq!(
        call("totpCode", json!({"id":meta.id}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
    assert!(VaultCap.ops().contains(&"totpCode"));
    let generated = call("generatePassword", json!({"length": 24}))
        .await
        .unwrap();
    let password = generated["password"].as_str().unwrap();
    assert_eq!(password.len(), 24);
    assert!(
        password.chars().any(|c| c.is_ascii_uppercase())
            && password.chars().any(|c| c.is_ascii_lowercase())
            && password.chars().any(|c| c.is_ascii_digit())
            && password.chars().any(|c| c.is_ascii_punctuation())
    );
    let phrase = call("generatePassword", json!({"passphrase": true, "words": 5}))
        .await
        .unwrap();
    assert_eq!(phrase["password"].as_str().unwrap().split('-').count(), 5);
    assert!(call(
        "generatePassword",
        json!({"uppercase":false,"lowercase":false,"digits":false,"symbols":false})
    )
    .await
    .is_err());
    let weak = call("checkPassword", json!({"password":"password123"}))
        .await
        .unwrap();
    let strong = call("checkPassword", json!({"password": password}))
        .await
        .unwrap();
    assert!(weak["score"].as_u64().unwrap() < strong["score"].as_u64().unwrap());
}
