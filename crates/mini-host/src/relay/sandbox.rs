//! Named remote ingress cannot be trusted to preserve --url. Restrict the child itself.
use super::tunnel::{TunnelConfig, TunnelMode};
use std::process::Command;

pub fn command(config: &TunnelConfig) -> anyhow::Result<Command> {
    if matches!(config.mode, TunnelMode::Quick) {
        return Ok(Command::new(&config.binary));
    }
    #[cfg(target_os = "macos")]
    {
        anyhow::ensure!(
            std::path::Path::new("/usr/bin/sandbox-exec").is_file(),
            "Named tunnels require the macOS process sandbox."
        );
        let mut command = Command::new("/usr/bin/sandbox-exec");
        command
            .args(["-p", &profile(config.origin_port)])
            .arg(&config.binary);
        Ok(command)
    }
    #[cfg(not(target_os = "macos"))]
    anyhow::bail!("Named tunnels require a supported process network sandbox. Use a quick tunnel on this platform.")
}

#[cfg(target_os = "macos")]
fn profile(port: u16) -> String {
    // Seatbelt is inherited by the connector and denies arbitrary localhost/Unix-socket
    // origins even when Cloudflare sends new ingress. No OS networking settings change.
    format!(
        r#"(version 1)
        (allow default)
        (deny network-outbound)
        (allow network-outbound (remote ip "localhost:{port}"))
        (allow network-outbound (require-all (remote ip "*:7844") (require-not (remote ip "localhost:*"))))"#
    )
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[tokio::test]
    async fn process_sandbox_allows_gateway_but_denies_other_local_ports() {
        let allowed = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let denied = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = allowed.local_addr().unwrap().port();
        let blocked = denied.local_addr().unwrap().port();
        let service = tokio::spawn(async move {
            let _ = axum::serve(
                allowed,
                axum::Router::new().route("/", axum::routing::get(|| async { "ok" })),
            )
            .await;
        });
        let run = |target| {
            let profile = profile(port);
            tokio::task::spawn_blocking(move || {
                Command::new("/usr/bin/sandbox-exec")
                    .args([
                        "-p",
                        &profile,
                        "/usr/bin/curl",
                        "--noproxy",
                        "*",
                        "--max-time",
                        "2",
                        "--silent",
                        "--fail",
                        &format!("http://127.0.0.1:{target}"),
                    ])
                    .output()
                    .unwrap()
            })
        };
        assert!(run(port).await.unwrap().status.success());
        assert!(!run(blocked).await.unwrap().status.success());
        service.abort();
    }
}
