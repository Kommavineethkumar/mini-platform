//! `speech`: download, check, unpack, remove, and the once-per-request runner (with a stand-in engine).
use super::*;
use std::sync::atomic::AtomicUsize;

/// A `.tar.bz2` with the given `(path, contents, mode)` files.
fn archive(files: &[(&str, &[u8], u32)]) -> Vec<u8> {
    let mut b = tar::Builder::new(bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::fast()));
    for (path, data, mode) in files {
        let mut h = tar::Header::new_gnu();
        h.set_size(data.len() as u64);
        h.set_mode(*mode);
        h.set_cksum();
        b.append_data(&mut h, path, *data).unwrap();
    }
    b.into_inner().unwrap().finish().unwrap()
}

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

fn pack(id: &'static str, role: Role, bytes: &[u8], keep: &'static [&'static str]) -> Pack {
    Pack {
        id,
        role,
        name: id,
        detail: "",
        version: "1",
        url: leak(format!("https://example.test/{id}.tar.bz2")),
        sha256: leak(hex::encode(Sha256::digest(bytes))),
        bytes: bytes.len() as u64,
        licence: "MIT",
        notice: "",
        keep,
    }
}

/// An engine and one model of each role, with the archives a fake server hands out.
struct World {
    dir: tempfile::TempDir,
    catalog: Catalog,
    files: HashMap<&'static str, Vec<u8>>,
}

fn world() -> World {
    let engine = archive(&[
        ("eng-1/bin/sherpa-onnx-offline", b"#!/bin/sh\n", 0o755),
        ("eng-1/bin/sherpa-onnx-offline-tts", b"#!/bin/sh\n", 0o755),
        ("eng-1/bin/unused-tool", b"x", 0o755),
        ("eng-1/lib/libone.dylib", b"lib", 0o644),
    ]);
    let stt = archive(&[("m/enc.onnx", b"encoder", 0o644), ("m/big-unused.onnx", &[7u8; 4096], 0o644), ("m/tokens.txt", b"t", 0o644)]);
    let tts = archive(&[("v/voice.onnx", b"voice", 0o644)]);
    let e = pack("eng", Role::Engine, &engine, &["bin/sherpa-onnx-offline", "bin/sherpa-onnx-offline-tts", "lib/"]);
    let s = pack("stt", Role::Transcribe, &stt, &["enc.onnx", "tokens.txt"]);
    let t = pack("tts", Role::Speak, &tts, &["voice.onnx"]);
    let files = HashMap::from([(e.url, engine), (s.url, stt), (t.url, tts)]);
    World { dir: tempfile::tempdir().unwrap(), catalog: Catalog { engine: Some(e), models: vec![s, t] }, files }
}

impl World {
    fn root(&self) -> PathBuf {
        self.dir.path().join("speech")
    }
    /// A server that honours byte offsets and counts requests.
    fn fetch(&self, hits: Arc<AtomicUsize>) -> impl Fn(&str, u64) -> MiniResult<(Box<dyn Read>, bool)> + Send + Sync + 'static {
        let files = self.files.clone();
        move |url, from| {
            hits.fetch_add(1, Ordering::Relaxed);
            let all = files.get(url).ok_or_else(|| MiniError::not_found("no such file"))?;
            Ok((Box::new(std::io::Cursor::new(all[from as usize..].to_vec())) as Box<dyn Read>, true))
        }
    }
    fn install(&self, id: &str) -> MiniResult<()> {
        install(&self.root(), &self.catalog, id, &Job::default(), &self.fetch(Arc::default()))
    }
    fn part(&self, p: &Pack) -> PathBuf {
        self.root().join("downloads").join(format!("{}-{}.part", p.id, p.version))
    }
}

#[test]
fn install_unpacks_only_the_kept_files() {
    let w = world();
    w.install("stt").unwrap();
    let root = w.root();
    let eng = root.join("eng").join("1");
    assert!(eng.join("bin/sherpa-onnx-offline").is_file() && eng.join("lib/libone.dylib").is_file());
    assert!(!eng.join("bin/unused-tool").exists(), "a tool nobody runs is left in the archive");
    let stt = root.join("stt").join("1");
    assert_eq!(fs::read(stt.join("enc.onnx")).unwrap(), b"encoder");
    assert!(!stt.join("big-unused.onnx").exists());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(eng.join("bin/sherpa-onnx-offline")).unwrap().permissions().mode() & 0o111, 0o111);
        assert_eq!(fs::metadata(stt.join("enc.onnx")).unwrap().permissions().mode() & 0o111, 0);
    }
    // The downloads are gone and nothing half-made is left behind.
    assert_eq!(fs::read_dir(root.join("downloads")).unwrap().count(), 0);
    assert!(!root.join("stt").join("1.unpacking").exists());
    assert!(ready(&root, &w.catalog, Role::Transcribe).is_some() && ready(&root, &w.catalog, Role::Speak).is_none());
}

#[test]
fn a_second_model_does_not_fetch_the_engine_again() {
    let w = world();
    w.install("stt").unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let job = Job::default();
    install(&w.root(), &w.catalog, "tts", &job, &w.fetch(hits.clone())).unwrap();
    assert_eq!(hits.load(Ordering::Relaxed), 1);
    let both = w.catalog.engine.as_ref().unwrap().bytes + w.catalog.models[1].bytes;
    assert_eq!(job.received.load(Ordering::Relaxed), both, "progress ends at the total the catalog reports");
}

#[test]
fn a_download_with_the_wrong_contents_is_deleted() {
    let mut w = world();
    let url = w.catalog.models[0].url;
    let n = w.files[url].len();
    w.files.get_mut(url).unwrap()[n / 2] ^= 0xff;
    let e = w.install("stt").unwrap_err();
    assert!(e.code == ErrorCode::UpstreamError && e.message.contains("did not match"), "{e:?}");
    assert!(!w.part(&w.catalog.models[0]).exists());
    assert!(!w.root().join("stt").exists(), "nothing is unpacked from a file that failed its check");
}

#[test]
fn an_interrupted_download_continues_where_it_stopped() {
    let w = world();
    let stt = w.catalog.models[0].clone();
    let all = w.files[stt.url].clone();
    // First try: the connection drops half way.
    let half = all[..all.len() / 2].to_vec();
    let cut = move |url: &str, from: u64| -> MiniResult<(Box<dyn Read>, bool)> {
        if url.contains("stt") {
            return Ok((Box::new(std::io::Cursor::new(half[from as usize..].to_vec())), true));
        }
        Err(MiniError::internal("unexpected"))
    };
    fs::create_dir_all(w.root().join("downloads")).unwrap();
    let e = download(&stt, &w.part(&stt), &Job::default(), &cut).unwrap_err();
    assert!(e.message.contains("stopped part way"), "{e:?}");
    assert_eq!(fs::metadata(w.part(&stt)).unwrap().len(), (all.len() / 2) as u64, "what arrived is kept");
    // Second try asks only for the rest.
    let asked = Arc::new(Mutex::new(Vec::new()));
    let (seen, files) = (asked.clone(), w.files.clone());
    let rest = move |url: &str, from: u64| -> MiniResult<(Box<dyn Read>, bool)> {
        seen.lock().unwrap().push(from);
        Ok((Box::new(std::io::Cursor::new(files[url][from as usize..].to_vec())), true))
    };
    download(&stt, &w.part(&stt), &Job::default(), &rest).unwrap();
    assert_eq!(*asked.lock().unwrap(), vec![(all.len() / 2) as u64]);
    assert_eq!(fs::read(w.part(&stt)).unwrap(), all);
}

#[test]
fn a_server_that_ignores_the_offset_starts_the_file_over() {
    let w = world();
    let stt = w.catalog.models[0].clone();
    let all = w.files[stt.url].clone();
    fs::create_dir_all(w.root().join("downloads")).unwrap();
    fs::write(w.part(&stt), &all[..10]).unwrap();
    let whole = all.clone();
    let from_start = move |_: &str, _: u64| -> MiniResult<(Box<dyn Read>, bool)> { Ok((Box::new(std::io::Cursor::new(whole.clone())), false)) };
    download(&stt, &w.part(&stt), &Job::default(), &from_start).unwrap();
    assert_eq!(fs::read(w.part(&stt)).unwrap(), all);
}

#[test]
fn a_file_larger_than_expected_is_refused() {
    let w = world();
    let stt = w.catalog.models[0].clone();
    let mut long = w.files[stt.url].clone();
    long.extend_from_slice(&[0u8; 100]);
    fs::create_dir_all(w.root().join("downloads")).unwrap();
    let more = move |_: &str, _: u64| -> MiniResult<(Box<dyn Read>, bool)> { Ok((Box::new(std::io::Cursor::new(long.clone())), false)) };
    let e = download(&stt, &w.part(&stt), &Job::default(), &more).unwrap_err();
    assert!(e.message.contains("larger than expected"), "{e:?}");
    assert!(!w.part(&stt).exists());
}

#[test]
fn a_cancelled_install_stops_and_keeps_what_it_downloaded() {
    let w = world();
    let job = Job::default();
    job.cancel.store(true, Ordering::Relaxed);
    let e = install(&w.root(), &w.catalog, "stt", &job, &w.fetch(Arc::default())).unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    assert!(!w.root().join("eng").join("1").exists());
}

#[test]
fn archive_paths_cannot_leave_their_folder() {
    assert_eq!(entry_path(Path::new("top/bin/tool")).unwrap(), Some("bin/tool".into()));
    assert_eq!(entry_path(Path::new("./top/a")).unwrap(), Some("a".into()));
    assert_eq!(entry_path(Path::new("top")).unwrap(), None);
    assert!(entry_path(Path::new("top/../../etc/passwd")).is_err());
    assert!(entry_path(Path::new("/etc/passwd")).is_err());
    assert!(kept(&["lib/", "a.txt"], "lib/x/y") && kept(&["lib/", "a.txt"], "a.txt"));
    assert!(!kept(&["lib/", "a.txt"], "library") && !kept(&["lib/", "a.txt"], "a.txt.bak"));
}

#[test]
fn an_archive_missing_a_needed_file_is_not_installed() {
    let mut w = world();
    let broken = archive(&[("m/enc.onnx", b"encoder", 0o644)]);
    let old = w.catalog.models[0].url;
    w.catalog.models[0] = pack("stt", Role::Transcribe, &broken, &["enc.onnx", "tokens.txt"]);
    w.files.insert(old, broken);
    let e = w.install("stt").unwrap_err();
    assert!(e.message.contains("tokens.txt"), "{e:?}");
    assert!(!w.root().join("stt").join("1").exists() && !w.root().join("stt").join("1.unpacking").exists());
}

#[test]
fn removing_the_last_model_removes_the_engine_too() {
    let w = world();
    w.install("stt").unwrap();
    w.install("tts").unwrap();
    remove(&w.root(), &w.catalog, "stt", false).unwrap();
    assert!(!w.root().join("stt").exists() && w.root().join("eng").join("1").is_dir(), "the voice still needs the engine");
    remove(&w.root(), &w.catalog, "tts", false).unwrap();
    assert!(!w.root().join("eng").exists());
    // Removing what is not there is fine; an unknown name is not.
    remove(&w.root(), &w.catalog, "tts", false).unwrap();
    assert_eq!(remove(&w.root(), &w.catalog, "nope", false).unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn the_engine_stays_while_another_install_needs_it() {
    let w = world();
    w.install("stt").unwrap();
    remove(&w.root(), &w.catalog, "stt", true).unwrap();
    assert!(w.root().join("eng").join("1").is_dir());
}

#[test]
fn the_catalog_reports_each_state() {
    let w = world();
    let jobs = Jobs::default();
    let state = |jobs: &Jobs, i: usize| catalog_json(&w.root(), &w.catalog, jobs)["items"][i].clone();
    let (e, s) = (w.catalog.engine.as_ref().unwrap().bytes, w.catalog.models[0].bytes);
    assert_eq!(state(&jobs, 0)["state"], "available");
    assert_eq!(state(&jobs, 0)["bytes"], e + s, "the first install also fetches the engine");
    assert_eq!(state(&jobs, 0)["role"], "transcribe");

    let job = Arc::new(Job::default());
    job.total.store(e + s, Ordering::Relaxed);
    job.received.store(5, Ordering::Relaxed);
    jobs.lock().unwrap().insert((w.root(), "stt".into()), job.clone());
    let row = state(&jobs, 0);
    assert_eq!((row["state"].as_str(), row["received"].as_u64(), row["total"].as_u64()), (Some("installing"), Some(5), Some(e + s)));
    *job.failed.lock().unwrap() = Some("no network".into());
    let row = state(&jobs, 0);
    assert_eq!((row["state"].as_str(), row["error"].as_str()), (Some("failed"), Some("no network")));
    assert!(row.get("received").is_none());

    jobs.lock().unwrap().clear();
    w.install("stt").unwrap();
    assert_eq!(state(&jobs, 0)["state"], "installed");
    assert_eq!(state(&jobs, 1)["state"], "available");
    assert_eq!(state(&jobs, 1)["bytes"], w.catalog.models[1].bytes, "the engine is already here");

    let none = Catalog { engine: None, models: w.catalog.models.clone() };
    let v = catalog_json(&w.root(), &none, &jobs);
    assert_eq!(v["supported"], false);
    assert_eq!(v["items"][0]["state"], "unsupported");
}

#[test]
fn start_install_runs_in_the_background_and_clears_itself() {
    let w = world();
    let jobs: Arc<Jobs> = Arc::default();
    start_install(w.root(), w.catalog.clone(), jobs.clone(), "tts".into(), Arc::new(w.fetch(Arc::default()))).unwrap();
    let until = Instant::now() + Duration::from_secs(20);
    while !jobs.lock().unwrap().is_empty() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(catalog_json(&w.root(), &w.catalog, &jobs)["items"][1]["state"], "installed");
    // A failure stays visible until the next try.
    let failing: Arc<Fetch> = Arc::new(|_: &str, _: u64| Err(MiniError::new(ErrorCode::UpstreamError, "offline")));
    start_install(w.root(), w.catalog.clone(), jobs.clone(), "stt".into(), failing).unwrap();
    let until = Instant::now() + Duration::from_secs(20);
    while catalog_json(&w.root(), &w.catalog, &jobs)["items"][0]["state"] != "failed" && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(catalog_json(&w.root(), &w.catalog, &jobs)["items"][0]["error"], "offline");
    assert_eq!(start_install(w.root(), w.catalog.clone(), jobs, "nope".into(), Arc::new(w.fetch(Arc::default()))).unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn warm_reads_the_engine_and_the_models_once_and_leaves_nothing_behind() {
    let w = world();
    let warmed = Warmed::default();
    let both = [Role::Transcribe, Role::Speak];
    assert_eq!(warm(&w.root(), &w.catalog, &both, &warmed), (vec![], 0), "nothing installed is no error");
    w.install("stt").unwrap();
    let engine = (b"#!/bin/sh\n".len() * 2 + b"lib".len()) as u64;
    let stt = (b"encoder".len() + b"t".len()) as u64;
    assert_eq!(warm(&w.root(), &w.catalog, &both, &warmed), (vec!["stt"], engine + stt));
    assert_eq!(warm(&w.root(), &w.catalog, &both, &warmed), (vec!["stt"], 0), "read a moment ago");
    // A model installed since is read; the engine it shares is not read again.
    w.install("tts").unwrap();
    assert_eq!(warm(&w.root(), &w.catalog, &[Role::Speak], &warmed), (vec!["tts"], b"voice".len() as u64));
    remove(&w.root(), &w.catalog, "stt", false).unwrap();
    assert_eq!(warm(&w.root(), &w.catalog, &[Role::Transcribe], &warmed), (vec![], 0), "a removed model is not ready, however lately it was read");
}

#[cfg(unix)]
#[test]
fn warm_does_not_follow_a_link_out_of_the_folder() {
    let dir = tempfile::tempdir().unwrap();
    let outside = dir.path().join("outside");
    fs::write(&outside, [1u8; 64]).unwrap();
    let pack = dir.path().join("pack");
    fs::create_dir(&pack).unwrap();
    fs::write(pack.join("model"), b"12345").unwrap();
    std::os::unix::fs::symlink(&outside, pack.join("link")).unwrap();
    std::os::unix::fs::symlink(dir.path(), pack.join("loop")).unwrap();
    assert_eq!(read_ahead(&pack).unwrap(), 5);
}

#[test]
fn each_json_line_with_text_is_a_transcript() {
    let out = "loading\n{\"text\": \"one\"}\nnoise {\n{\"lang\": \"\", \"text\": \" Hello there. \", \"tokens\": []}\n\n";
    assert_eq!(transcripts(out), vec!["one", "Hello there."]);
    assert!(transcripts("no json here\n{\"other\": 1}").is_empty());
    assert!(is_wav(&[b"RIFF\0\0\0\0WAVEfmt ".as_slice(), &[0u8; 40]].concat()));
    assert!(!is_wav(b"RIFF") && !is_wav(&[0u8; 64]));
}

/// The real model file names, with a shell script standing in for each engine tool.
#[cfg(unix)]
fn with_fake_engine(offline: &str, tts: &str) -> (tempfile::TempDir, Catalog) {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let catalog = Catalog { engine: Some(pack("eng", Role::Engine, b"", &[])), models: MODELS.to_vec() };
    let bin = dir.path().join("eng").join("1").join("bin");
    fs::create_dir_all(&bin).unwrap();
    for (name, body) in [("sherpa-onnx-offline", offline), ("sherpa-onnx-offline-tts", tts)] {
        fs::write(bin.join(name), format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(bin.join(name), fs::Permissions::from_mode(0o755)).unwrap();
    }
    for m in MODELS {
        fs::create_dir_all(dir.path().join(m.id).join(m.version)).unwrap();
    }
    (dir, catalog)
}

/// Put stand-in tools where the built-in catalog's engine and models are looked for under `profile`, as if
/// they had been installed. False where this kind of computer has no engine in the catalog.
#[cfg(unix)]
pub(crate) fn fake_install(profile: &Path, offline: &str, tts: &str) -> bool {
    use std::os::unix::fs::PermissionsExt;
    let catalog = Catalog::builtin();
    let Some(engine) = catalog.engine.as_ref() else { return false };
    let bin = pack_dir(&root(profile), engine).join("bin");
    fs::create_dir_all(&bin).unwrap();
    for (name, body) in [("sherpa-onnx-offline", offline), ("sherpa-onnx-offline-tts", tts)] {
        fs::write(bin.join(name), format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(bin.join(name), fs::Permissions::from_mode(0o755)).unwrap();
    }
    for m in &catalog.models {
        fs::create_dir_all(pack_dir(&root(profile), m)).unwrap();
    }
    true
}

/// A 16-bit mono WAV of `secs` seconds at 8 kHz: loud throughout, silent for the half second before each
/// mark in `quiet_at` (seconds).
pub(crate) fn tone(secs: usize, quiet_at: &[usize]) -> Vec<u8> {
    let rate = 8000usize;
    let mut body = Vec::with_capacity(secs * rate * 2);
    for i in 0..secs * rate {
        let quiet = quiet_at.iter().any(|q| i + rate / 2 >= q * rate && i < q * rate);
        let v: i16 = if quiet { 0 } else if i % 2 == 0 { 9000 } else { -9000 };
        body.extend_from_slice(&v.to_le_bytes());
    }
    let mut w = b"RIFF".to_vec();
    w.extend_from_slice(&(36 + body.len() as u32).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    w.extend_from_slice(&(rate as u32).to_le_bytes());
    w.extend_from_slice(&(rate as u32 * 2).to_le_bytes());
    w.extend_from_slice(b"\x02\0\x10\0data");
    w.extend_from_slice(&(body.len() as u32).to_le_bytes());
    w.extend_from_slice(&body);
    w
}

fn wav() -> Vec<u8> {
    tone(1, &[])
}

#[test]
fn a_long_recording_is_cut_at_quiet_moments() {
    // 30 seconds or less goes through untouched.
    let short = tone(30, &[]);
    assert_eq!(split_wav(&short).unwrap(), vec![short]);
    // 70 seconds with pauses at 22 s and 44 s: three pieces, cut inside the pauses, nothing lost.
    let long = tone(70, &[22, 44]);
    let pieces = split_wav(&long).unwrap();
    let secs: Vec<f64> = pieces.iter().map(|p| (p.len() - 44) as f64 / 16000.0).collect();
    assert_eq!(pieces.len(), 3, "{secs:?}");
    assert!((secs[0] - 21.75).abs() < 0.3 && (secs[0] + secs[1] - 43.75).abs() < 0.3, "{secs:?}");
    assert!(secs.iter().all(|s| *s <= 30.0) && (secs.iter().sum::<f64>() - 70.0).abs() < 1e-9, "{secs:?}");
    assert!(pieces.iter().all(|p| is_wav(p) && split_wav(p).unwrap().len() == 1), "each piece is a WAV of its own");
    assert_eq!(pieces.iter().flat_map(|p| p[44..].to_vec()).collect::<Vec<u8>>(), long[44..].to_vec());
    // No pause anywhere still ends up in pieces the model can hear.
    assert!(split_wav(&tone(61, &[])).unwrap().iter().all(|p| p.len() - 44 <= 25 * 16000));
}

#[test]
fn only_16_bit_pcm_wav_is_accepted() {
    let needs = |e: MiniError| e.code == ErrorCode::InvalidInput && e.detail.is_some_and(|d| d["needs"] == "audio/wav");
    assert!(needs(split_wav(b"\x1a\x45\xdf\xa3 this is a WebM recording, long enough to pass a length check").unwrap_err()));
    let mut float = wav();
    float[20] = 3; // IEEE float samples
    assert!(needs(split_wav(&float).unwrap_err()));
    let mut eight = wav();
    eight[34] = 8;
    assert!(needs(split_wav(&eight).unwrap_err()));
    assert!(needs(split_wav(&wav()[..40]).unwrap_err()), "a file cut off inside its header");
    // A recorder that never filled in the data length: what is there is used.
    let mut open_ended = wav();
    open_ended[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(split_wav(&open_ended).unwrap().len(), 1);
    let mut empty = wav();
    empty.truncate(44);
    empty.extend_from_slice(&[0u8; 1]);
    assert!(split_wav(&empty).unwrap_err().message.contains("nothing was recorded"));
}

#[cfg(unix)]
#[test]
fn transcribe_runs_the_engine_on_the_clip_and_cleans_up() {
    // The stand-in prints its arguments, then a transcript that proves the clip was readable.
    let (dir, catalog) = with_fake_engine(
        r#"for a in "$@"; do last="$a"; echo "arg $a" >&2; done; echo "{\"text\": \" got $(/usr/bin/wc -c < "$last" | /usr/bin/tr -d ' ') bytes \"}""#,
        "exit 1",
    );
    let text = transcribe_with(dir.path(), &catalog, &wav(), &AtomicBool::new(false)).unwrap();
    assert_eq!(text, format!("got {} bytes", wav().len()));
    assert_eq!(fs::read_dir(dir.path().join("tmp")).unwrap().count(), 0, "the recording is deleted afterwards");
    let e = transcribe_with(dir.path(), &catalog, b"not audio at all, but long enough to pass a length check....", &AtomicBool::new(false)).unwrap_err();
    assert!(e.code == ErrorCode::InvalidInput && e.detail.as_ref().is_some_and(|d| d["needs"] == "audio/wav"), "{e:?}");
}

#[cfg(unix)]
#[test]
fn a_long_recording_is_transcribed_piece_by_piece_in_one_run() {
    // One line per recording it was given, numbered, so the order and the count are both visible.
    let script = r#"n=0; for a in "$@"; do case "$a" in --*) ;; *) n=$((n+1)); echo "{\"text\": \"part $n\"}";; esac; done"#;
    let (dir, catalog) = with_fake_engine(script, "exit 1");
    assert_eq!(transcribe_with(dir.path(), &catalog, &tone(70, &[22, 44]), &AtomicBool::new(false)).unwrap(), "part 1 part 2 part 3");
    assert_eq!(fs::read_dir(dir.path().join("tmp")).unwrap().count(), 0);
    // A tool that answers for fewer recordings than it was given is an error, not half a transcript.
    let (dir, catalog) = with_fake_engine(r#"echo "{\"text\": \"only one\"}""#, "exit 1");
    assert_eq!(transcribe_with(dir.path(), &catalog, &tone(70, &[22, 44]), &AtomicBool::new(false)).unwrap_err().code, ErrorCode::UpstreamError);
}

#[cfg(unix)]
#[test]
fn speak_passes_the_text_after_a_double_dash_and_returns_the_file() {
    // Writes "<speed flag>|<text>" to the output file, so the test sees exactly what the tool was given.
    let script = r#"out=""; speed=""; text=""; seen=0
for a in "$@"; do
  if [ "$seen" = 1 ]; then text="$a"; continue; fi
  case "$a" in --output-filename=*) out="${a#--output-filename=}";; --speed=*) speed="$a";; --) seen=1;; esac
done
printf '%s|%s' "$speed" "$text" > "$out""#;
    let (dir, catalog) = with_fake_engine("exit 1", script);
    let audio = speak_with(dir.path(), &catalog, "--help me\nplease", Some(1.5), &AtomicBool::new(false)).unwrap();
    assert_eq!(String::from_utf8(audio).unwrap(), "--speed=1.5|--help me please");
    assert_eq!(String::from_utf8(speak_with(dir.path(), &catalog, " hi ", None, &AtomicBool::new(false)).unwrap()).unwrap(), "|hi");
    assert_eq!(fs::read_dir(dir.path().join("tmp")).unwrap().count(), 0);
    assert_eq!(speak_with(dir.path(), &catalog, " \n ", None, &AtomicBool::new(false)).unwrap_err().code, ErrorCode::InvalidInput);
}

#[cfg(unix)]
#[test]
fn an_engine_failure_is_an_upstream_error_with_its_last_line() {
    let (dir, catalog) = with_fake_engine("echo first >&2; echo 'model file is broken' >&2; exit 3", "exit 0");
    let e = transcribe_with(dir.path(), &catalog, &wav(), &AtomicBool::new(false)).unwrap_err();
    assert!(e.code == ErrorCode::UpstreamError && e.message.contains("model file is broken"), "{e:?}");
    // A tool that exits cleanly without writing audio is an error too, not an empty clip.
    assert_eq!(speak_with(dir.path(), &catalog, "hi", None, &AtomicBool::new(false)).unwrap_err().code, ErrorCode::UpstreamError);
}

#[test]
fn nothing_installed_is_a_clear_not_found() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(local_models(dir.path()), (None, None));
    let e = transcribe(dir.path(), &[0u8; 64], &AtomicBool::new(false)).unwrap_err();
    assert!(e.code == ErrorCode::NotFound && e.message.contains("install one in Voice"), "{e:?}");
    assert_eq!(speak(dir.path(), "hi", None, &AtomicBool::new(false)).unwrap_err().code, ErrorCode::NotFound);
}

#[test]
fn the_builtin_catalog_is_well_formed() {
    let c = Catalog::builtin();
    let mut ids = std::collections::HashSet::new();
    for p in c.engine.iter().chain(&c.models) {
        assert!(ids.insert(p.id), "duplicate id {}", p.id);
        assert!(p.url.starts_with("https://github.com/k2-fsa/sherpa-onnx/releases/download/") && p.url.ends_with(".tar.bz2"));
        assert!(p.sha256.len() == 64 && p.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
        assert!(p.bytes > 1 << 20 && !p.keep.is_empty() && !p.licence.is_empty());
        assert!(p.id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'));
    }
    assert!(c.models.iter().any(|m| m.role == Role::Transcribe) && c.models.iter().any(|m| m.role == Role::Speak));
    assert!(c.models.iter().all(|m| m.role != Role::Engine));
}

/// The real thing: downloads the engine and both models (about 350 MB), then speaks a sentence and
/// transcribes it back. Run by hand: `cargo test -p mini-caps speech::tests::live -- --ignored --nocapture`.
/// `MINI_SPEECH_ARCHIVES=<folder>` reads the archives from disk (by file name) instead of the network.
#[cfg(target_os = "macos")]
#[test]
#[ignore]
fn live_install_speak_and_transcribe() {
    let dir = tempfile::tempdir().unwrap();
    let (root, catalog) = (root(dir.path()), Catalog::builtin());
    let fetch: Box<Fetch> = match std::env::var("MINI_SPEECH_ARCHIVES") {
        Ok(folder) => Box::new(move |url: &str, from: u64| {
            let mut all = fs::read(Path::new(&folder).join(url.rsplit('/').next().unwrap())).map_err(|e| io(e, "archive"))?;
            Ok((Box::new(std::io::Cursor::new(all.split_off(from as usize))) as Box<dyn Read>, true))
        }),
        Err(_) => Box::new(http_fetch),
    };
    for m in &catalog.models {
        let t = Instant::now();
        install(&root, &catalog, m.id, &Job::default(), &*fetch).unwrap();
        println!("installed {} in {:?}", m.id, t.elapsed());
    }
    assert_eq!(local_models(dir.path()), (Some("whisper-base-en"), Some("pocket-tts")));
    let t = Instant::now();
    let audio = speak(dir.path(), "The quick brown fox jumps over the lazy dog.", None, &AtomicBool::new(false)).unwrap();
    println!("spoke {} bytes in {:?}", audio.len(), t.elapsed());
    assert!(is_wav(&audio));
    let t = Instant::now();
    let text = transcribe(dir.path(), &audio, &AtomicBool::new(false)).unwrap();
    println!("heard {text:?} in {:?}", t.elapsed());
    assert!(text.to_lowercase().contains("quick brown fox"), "{text}");
    // Longer than the model can hear at once: the last word must still arrive.
    if let Ok(long) = std::env::var("MINI_SPEECH_LONG_WAV") {
        let t = Instant::now();
        let text = transcribe(dir.path(), &fs::read(long).unwrap(), &AtomicBool::new(false)).unwrap();
        println!("long: heard {} characters in {:?}: ...{}", text.len(), t.elapsed(), &text[text.len().saturating_sub(120)..]);
        assert_eq!(text.to_lowercase().matches("pineapple").count(), 2, "{text}");
    }
}

fn sh_tool(script: &str) -> Command {
    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", script]);
    cmd
}

#[test]
fn a_cancelled_run_stops_the_engine_and_frees_the_turn() {
    let cancel = Arc::new(AtomicBool::new(false));
    let c = cancel.clone();
    let run = std::thread::spawn(move || run_tool(sh_tool("exec /bin/sleep 30"), "Test", &c));
    std::thread::sleep(Duration::from_millis(200));
    let t = Instant::now();
    cancel.store(true, Ordering::Relaxed);
    assert_eq!(run.join().unwrap().unwrap_err().code, ErrorCode::Timeout);
    let released = t.elapsed();
    assert_eq!(run_tool(sh_tool("echo ok"), "Test", &AtomicBool::new(false)).unwrap().trim(), "ok");
    println!("MEASURE speech: turn released {released:?} after cancel");
    assert!(released < Duration::from_secs(1), "took {released:?}");
}

#[tokio::test]
async fn dropping_the_caller_cancels_the_engine() {
    let call = async {
        let cancel = CancelOnDrop::default();
        let flag = cancel.flag();
        blocking(move || run_tool(sh_tool("exec /bin/sleep 30"), "Test", &flag)).await
    };
    assert!(tokio::time::timeout(Duration::from_millis(300), call).await.is_err());
    let t = Instant::now();
    let next = blocking(|| run_tool(sh_tool("echo ok"), "Test", &AtomicBool::new(false))).await.unwrap();
    assert_eq!(next.trim(), "ok");
    assert!(t.elapsed() < Duration::from_secs(2), "the next run waited {:?}", t.elapsed());
}
