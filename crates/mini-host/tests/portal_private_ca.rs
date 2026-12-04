//! Each child initializes both Portal connection pools with its own environment.
use mini_contract::{Actor, CapCall, Capability, Context, ErrorCode, MiniError};
use serde_json::json;
use mini_host::portal;
use rustls::pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;

const FIXTURE: &str = "fixture_f_ac1_private_ca_file_enables_portal_tls";
const SCENARIO: &str = "MINI_TEST_F_AC1_SCENARIO";
const CA: &str = "MINI_PORTAL_CA_FILE";

fn openssl(dir: &Path, args: &[&str]) {
    let out = Command::new("openssl").current_dir(dir).args(args).output().unwrap();
    assert!(out.status.success(), "openssl: {}", String::from_utf8_lossy(&out.stderr));
}

#[test]
fn fixture_f_ac1_private_ca_file_enables_portal_tls() {
    if let Ok(scenario) = std::env::var(SCENARIO) {
        run_child(&scenario);
        return;
    }
    let dir = private_ca();
    let p = dir.path();
    let mut malformed = std::fs::read(p.join("ca.pem")).unwrap();
    malformed.extend_from_slice(b"-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n");
    std::fs::write(p.join("malformed.pem"), malformed).unwrap();

    for (scenario, file) in [("trusted",Some("ca.pem")), ("unset",None), ("missing",Some("missing.pem")), ("malformed",Some("malformed.pem"))] {
        spawn_child(p, FIXTURE, SCENARIO, scenario, file);
    }
}

fn private_ca() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path();
    openssl(p, &["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=Fixture CA",
        "-addext","basicConstraints=critical,CA:TRUE","-keyout","ca.key","-out","ca.pem"]);
    openssl(p, &["req","-new","-newkey","rsa:2048","-nodes","-subj","/CN=localhost","-keyout","leaf.key","-out","leaf.csr"]);
    std::fs::write(p.join("extensions"), "basicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n").unwrap();
    openssl(p, &["x509","-req","-in","leaf.csr","-CA","ca.pem","-CAkey","ca.key","-CAcreateserial",
        "-days","1","-extfile","extensions","-out","leaf.pem"]);
    dir
}

fn spawn_child(p: &Path, fixture: &str, marker: &str, scenario: &str, file: Option<&str>) {
    let mut child = Command::new(std::env::current_exe().unwrap());
    child.current_dir(p).args(["--exact", fixture, "--nocapture"]).env(marker, scenario)
        .env_remove(CA);
    for proxy in ["http_proxy","https_proxy","all_proxy","HTTP_PROXY","HTTPS_PROXY","ALL_PROXY"] {
        child.env_remove(proxy);
    }
    if let Some(file) = file { child.env(CA, p.join(file)); }
    assert!(child.status().unwrap().success(), "{scenario}");
}

#[test]
fn fixture_f_ac2_private_ca_not_trusted_for_non_portal_requests() {
    const NAME: &str = "fixture_f_ac2_private_ca_not_trusted_for_non_portal_requests";
    const CHILD: &str = "MINI_TEST_F_AC2_CHILD";
    if std::env::var_os(CHILD).is_none() {
        let dir = private_ca();
        spawn_child(dir.path(), NAME, CHILD, "isolation", Some("ca.pem"));
        return;
    }

    let url = server();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    rt.block_on(async {
        let response = portal::request("GET", url.clone(), None, None).await.unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"{}");

        let profile = tempfile::tempdir().unwrap();
        let host = mini_host::HostBuilder::new(profile.path())
            .os_keystore(mini_host::seal::osstore::MemoryKeyStore::new())
            .build().unwrap();
        let env = host.env();
        let call = |op: &str, args, constraints| CapCall {
            actor: Actor::User,
            app_id: None,
            context: Context { account: None, org: None, workspace: "local:fixture".into(), project: None },
            op: op.into(),
            args,
            constraints,
            env: env.clone(),
        };

        let fetch = mini_caps::net::NetCap.call(call(
            "request", json!({"url": url}), json!({"hosts": ["127.0.0.1"]}),
        )).await;
        assert_unknown_issuer("net.fetch", fetch.err().expect("net.fetch trusted the Portal CA"));

        env.kv_set("core:models", "providers", &json!([{
            "id": "fixture", "kind": "openai_compatible", "baseUrl": url, "models": ["fixture-model"]
        }])).unwrap();
        let model = mini_caps::model::ModelCap::default().call(call(
            "complete", json!({"messages": [{"role": "user", "content": "hello"}]}), json!({}),
        )).await;
        assert_unknown_issuer("model completion", model.err().expect("model completion trusted the Portal CA"));
    });
}

fn assert_unknown_issuer(path: &str, error: MiniError) {
    assert_eq!(error.code, ErrorCode::UpstreamError, "{path}: {error}");
    assert!(error.message.contains("UnknownIssuer"), "{path}: {error}");
}

fn server() -> String {
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions().unwrap().with_no_client_auth()
        .with_single_cert(vec![CertificateDer::from_pem_file("leaf.pem").unwrap()], PrivateKeyDer::from_pem_file("leaf.key").unwrap()).unwrap();
    let config = Arc::new(config);
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        for socket in listener.incoming() {
            let conn = rustls::ServerConnection::new(config.clone()).unwrap();
            let mut stream = rustls::StreamOwned::new(conn, socket.unwrap());
            let mut reader = BufReader::new(&mut stream);
            let mut headers = String::new();
            loop {
                match reader.read_line(&mut headers) {
                    Ok(0) | Err(_) => break, // Expected when the private issuer is rejected.
                    Ok(_) if headers.ends_with("\r\n\r\n") => {
                        let (mime, body) = if headers.lines().any(|h| h.eq_ignore_ascii_case("accept: text/event-stream")) {
                            ("text/event-stream", "data: ready\n\n")
                        } else { ("application/json", "{}") };
                        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                        stream.flush().unwrap();
                        break;
                    }
                    _ => {}
                }
            }
        }
    });
    format!("https://{addr}/portal/v1")
}

fn run_child(scenario: &str) {
    let url = if matches!(scenario, "trusted" | "unset") { server() } else { "https://127.0.0.1:1".into() };
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let normal = rt.block_on(portal::request("GET", url.clone(), None, None));
    let stream = portal::request_event_stream(&url, "Bearer fixture", Some(1));
    if scenario == "trusted" {
        let response = normal.unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"{}");
        let mut response = stream.unwrap();
        assert_eq!(response.status(), 200);
        assert_eq!(response.headers()["content-type"], "text/event-stream");
        let mut body = String::new();
        response.body_mut().as_reader().read_to_string(&mut body).unwrap();
        assert_eq!(body, "data: ready\n\n");
    } else {
        let check = |error: MiniError| {
            assert_eq!(error.code, ErrorCode::UpstreamError);
            let needle = if scenario == "unset" { "UnknownIssuer" } else { CA };
            assert!(error.message.contains(needle), "{error}");
        };
        check(normal.err().expect("ordinary request should fail"));
        check(stream.err().expect("SSE request should fail"));
    }
}
