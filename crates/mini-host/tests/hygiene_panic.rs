//! A panic must not put its payload (which can be a secret or private text) into any log (DP10).

use std::io::Write;
use std::sync::Mutex;

static LOG: Mutex<Vec<u8>> = Mutex::new(Vec::new());

#[derive(Clone, Copy)]
struct W;
impl Write for W {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        LOG.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for W {
    type Writer = W;
    fn make_writer(&'a self) -> W {
        W
    }
}

#[test]
fn a_panic_logs_the_place_and_never_the_payload() {
    tracing_subscriber::fmt().with_max_level(tracing::Level::TRACE).with_ansi(false).with_writer(W).init();
    mini_host::hygiene::install_panic_hook();
    mini_host::hygiene::install_panic_hook(); // twice is fine
    let canary = "PANIC-CANARY-0e41-passphrase-hunter2";
    let r = std::panic::catch_unwind(|| {
        let v: Result<(), String> = Err(canary.to_string());
        #[allow(clippy::unnecessary_literal_unwrap)] // the panic is the point of this test
        v.expect(canary);
    });
    assert!(r.is_err());
    let r = std::panic::catch_unwind(|| panic!("{}", "PANIC-CANARY-0e41 formatted"));
    assert!(r.is_err());
    let log = String::from_utf8(LOG.lock().unwrap().clone()).unwrap();
    assert!(log.contains("internal error"), "the fact of the panic is logged: {log}");
    assert!(log.contains("hygiene_panic.rs"), "with its place: {log}");
    assert!(!log.contains("PANIC-CANARY"), "the payload reached the log: {log}");
    assert!(!log.contains("hunter2"));
}
