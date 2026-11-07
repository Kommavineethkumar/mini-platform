//! Times Argon2id at a few settings on this machine, to choose `Argon2Params::recommended()`.
//!
//! ```sh
//! cargo run --release -p mini-seal --example kdf_bench --no-default-features
//! ```
//!
//! Uses a generated passphrase; prints timings only.

use mini_seal::kdf::Argon2Params;
use std::time::Instant;

fn main() {
    let settings = [
        (
            "OWASP minimum, 19 MiB / t=2 (the vault today)",
            19 * 1024,
            2,
        ),
        ("32 MiB / t=3", 32 * 1024, 3),
        ("64 MiB / t=3 (recommended)", 64 * 1024, 3),
        ("64 MiB / t=4", 64 * 1024, 4),
        ("128 MiB / t=3", 128 * 1024, 3),
        ("256 MiB / t=3", 256 * 1024, 3),
    ];
    let salt = [7u8; 16];
    for (name, m, t) in settings {
        let p = Argon2Params::new(m, t, 1).expect("valid");
        let mut runs = Vec::new();
        for i in 0..3 {
            let pass = format!("bench passphrase number {i}");
            let start = Instant::now();
            let key = mini_seal::kdf::derive_for_bench(&pass, &salt, &p).expect("derive");
            std::hint::black_box(key);
            runs.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        runs.sort_by(|a, b| a.total_cmp(b));
        println!(
            "{name:48} median {:7.0} ms  (min {:.0}, max {:.0})",
            runs[1], runs[0], runs[2]
        );
    }
}
