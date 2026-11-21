//! A disposable portal for the phone-review browser check (`tools/e2e/phone-review.e2e.mjs`): a temp data dir, a random
//! port, nothing seeded. `serve` prints the one-time `Setup code: <code>` banner itself; this adds `Mini portal running at <url>`, then serves until it is killed.

use mini_portal::{serve, PortalConfig};

fn main() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("runtime");
    let dir = tempfile::tempdir().expect("temp dir");
    let portal = rt
        .block_on(serve(PortalConfig {
            data_dir: dir.path().to_path_buf(),
            listen: "127.0.0.1:0".parse().unwrap(),
            public_url: None,
            seed_demo: false,
            closed: Some(false),
            seed_packages: vec![],
            federation: None,
            federation_insecure_local: None,
            shared_bots: None,
        }))
        .expect("portal starts");
    println!("Mini portal running at http://{}", portal.addr());
    loop {
        std::thread::park();
    }
}
