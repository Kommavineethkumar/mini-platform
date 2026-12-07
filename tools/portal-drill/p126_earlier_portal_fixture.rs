// A disposable runner for an unchanged earlier mini-portal library, loopback only.
use mini_portal::{serve, PortalConfig};

fn main() {
    let args: Vec<_> = std::env::args().collect();
    assert_eq!(args.len(), 3, "data-directory and listen-address required");
    let data_dir = std::path::PathBuf::from(&args[1]);
    assert!(data_dir.is_dir(), "use an existing disposable fixture directory");
    let listen: std::net::SocketAddr = args[2].parse().expect("socket address");
    assert!(listen.ip().is_loopback() && listen.port() != 0);
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let portal = rt.block_on(serve(PortalConfig {
        data_dir, listen, public_url: Some(format!("http://{listen}")), seed_demo: false,
        closed: Some(false), seed_packages: vec![], federation: Some(true), federation_insecure_local: Some(true), shared_bots: None,
    })).expect("earlier Portal starts");
    println!("partner-compat-ready {}", portal.addr());
    let state = portal.state().clone();
    loop {
        rt.block_on(mini_portal::federation::outbox::deliver_due(&state, mini_contract::now_ms())).ok();
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}
