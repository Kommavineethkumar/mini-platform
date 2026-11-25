use super::*;
use sha2::Digest;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

fn archive() -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .unix_permissions(0o755);
    zip.start_file("engine", opts).unwrap();
    zip.write_all(b"#!/bin/sh\nexit 0\n").unwrap();
    zip.start_file("README", opts).unwrap();
    zip.write_all(&[b'x'; 96 * 1024]).unwrap();
    zip.finish().unwrap().into_inner()
}

fn artifact(bytes: &[u8]) -> Artifact {
    Artifact {
        url: "https://example.invalid/engine.zip".into(),
        sha256: hex::encode(sha2::Sha256::digest(bytes)),
        size: bytes.len() as u64,
        entry: "engine".into(),
        team_id: None,
        publisher: None,
    }
}

async fn request(listener: &TcpListener) -> (TcpStream, Option<String>) {
    let (socket, _) = listener.accept().await.unwrap();
    let mut reader = BufReader::new(socket);
    let mut range = None;
    loop {
        let mut line = String::new();
        assert_ne!(
            reader.read_line(&mut line).await.unwrap(),
            0,
            "incomplete request"
        );
        if line == "\r\n" {
            return (reader.into_inner(), range);
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_owned());
            }
        }
    }
}

async fn terminal(engines: &Engines, id: &str) -> Progress {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let progress = engines.downloads.lock().unwrap()[id].0.clone();
            if matches!(progress.phase, "error" | "ready") {
                return progress;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("download did not finish")
}

#[tokio::test]
async fn interrupted_transfer_resumes_at_the_persisted_offset_and_clears_staging() {
    retry_interrupted_transfer(true).await;
}

#[tokio::test]
async fn retry_restarts_from_zero_when_the_server_ignores_range() {
    retry_interrupted_transfer(false).await;
}

async fn retry_interrupted_transfer(honor_range: bool) {
    let dir = tempfile::tempdir().unwrap();
    let engines = Engines::new(dir.path(), None);
    let (id, version) = ("test.engine", "1.0");
    let bytes = archive();
    let art = artifact(&bytes);
    let prefix = bytes.len() / 2;
    let size = bytes.len();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/engine.zip", listener.local_addr().unwrap());
    let (requested, first_request) = oneshot::channel();
    let (interrupt, interrupt_first) = oneshot::channel();
    let served = bytes.clone();
    let server = tokio::spawn(async move {
        let (mut first, range) = request(&listener).await;
        assert_eq!(range, None);
        requested.send(()).unwrap();
        interrupt_first.await.unwrap();
        first
            .write_all(
                format!("HTTP/1.1 200 OK\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n")
                    .as_bytes(),
            )
            .await
            .unwrap();
        first.write_all(&served[..prefix]).await.unwrap();
        first.shutdown().await.unwrap();
        drop(first);

        let (mut retry, range) = request(&listener).await;
        assert_eq!(range, Some(format!("bytes={prefix}-")));
        let (headers, body) = if honor_range {
            (format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {prefix}-{}/{size}\r\nConnection: close\r\n\r\n",
                size - prefix, size - 1
            ), &served[prefix..])
        } else {
            (
                format!("HTTP/1.1 200 OK\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n"),
                &served[..],
            )
        };
        retry.write_all(headers.as_bytes()).await.unwrap();
        retry.write_all(body).await.unwrap();
    });

    let staging = pack_root(dir.path(), id).join(".download");
    let work = staging.join(download_key(version, &art, &url));
    std::fs::create_dir_all(staging.join("job_old/unpack")).unwrap();
    std::fs::create_dir_all(work.join("unpack")).unwrap();
    std::fs::write(
        staging.join(format!("{version}.zip.part")),
        b"legacy prefix",
    )
    .unwrap();
    assert_eq!(
        engines.start_artifact_download(id, version.into(), art.clone(), url.clone())["phase"],
        "downloading"
    );
    tokio::time::timeout(Duration::from_secs(10), first_request)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        engines.start_artifact_download(id, version.into(), art.clone(), url.clone())
            ["alreadyRunning"],
        true
    );
    let lock_path = engines_root(dir.path()).join(".download-locks").join(id);
    let contender = std::fs::OpenOptions::new()
        .write(true)
        .open(lock_path)
        .unwrap();
    assert!(matches!(
        contender.try_lock(),
        Err(std::fs::TryLockError::WouldBlock)
    ));
    interrupt.send(()).unwrap();

    let failed = terminal(&engines, id).await;
    assert_eq!(failed.phase, "error", "{failed:?}");
    assert_eq!(failed.received, prefix as u64);
    assert_eq!(
        std::fs::read(work.join("artifact.zip.part")).unwrap(),
        &bytes[..prefix]
    );
    assert_eq!(staging.read_dir().unwrap().count(), 1);
    assert_eq!(work.read_dir().unwrap().count(), 1);
    let dest = version_dir(dir.path(), id, version);
    assert!(!dest.exists());

    engines.start_artifact_download(id, version.into(), art.clone(), url);
    let ready = terminal(&engines, id).await;
    assert_eq!(ready.phase, "ready", "{ready:?}");
    server.await.unwrap();
    assert!(is_exec(&dest.join("engine")));
    let marker: Value = serde_json::from_slice(&std::fs::read(dest.join(MARKER)).unwrap()).unwrap();
    assert_eq!(marker["sha256"], art.sha256);
    assert_eq!(marker["size"], art.size);
    assert!(!staging.exists());
}

#[tokio::test]
async fn checksum_mismatch_discards_staging_before_reporting_error() {
    let dir = tempfile::tempdir().unwrap();
    let engines = Engines::new(dir.path(), None);
    let (id, version) = ("test.engine", "1.0");
    let bytes = archive();
    let mut art = artifact(&bytes);
    art.sha256 = "ab".repeat(32);
    let source = dir.path().join("engine.zip");
    std::fs::write(&source, bytes).unwrap();
    engines.start_artifact_download(
        id,
        version.into(),
        art,
        format!("file://{}", source.display()),
    );

    let failed = terminal(&engines, id).await;
    assert_eq!(failed.phase, "error", "{failed:?}");
    assert!(failed.error.unwrap().contains("sha256"));
    assert!(!version_dir(dir.path(), id, version).exists());
    assert!(!pack_root(dir.path(), id).join(".download").exists());
}

#[test]
fn partial_identity_includes_version_artifact_and_size() {
    let art = artifact(b"example");
    let key = download_key("1.0", &art, &art.url);
    assert_ne!(key, download_key("2.0", &art, &art.url));
    assert_ne!(
        key,
        download_key("1.0", &art, "https://example.invalid/other.zip")
    );

    let different_digest = Artifact {
        sha256: "ab".repeat(32),
        ..art.clone()
    };
    let different_size = Artifact {
        size: art.size + 1,
        ..art.clone()
    };
    assert_ne!(key, download_key("1.0", &different_digest, &art.url));
    assert_ne!(key, download_key("1.0", &different_size, &art.url));
}
