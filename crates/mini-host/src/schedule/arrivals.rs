//! What counts as "a file arrived" (docs/design/recipes-when.md, "Host: `schedule/set` with `when`"). Pure: listings and the
//! time go in, runs come out. `watching.rs` reads the folders and starts the runs.

use mini_caps::fs::FolderFile;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, VecDeque};

/// A file has arrived once its size has not changed for this long.
pub const SETTLE_MS: i64 = 2_000;
/// Files that have arrived wait for others still being written, so what comes together starts one run, but no longer than this.
const TOGETHER_MS: i64 = 10_000;
/// More starts than this inside [`FLOOD_MS`] switches the entry off.
pub const FLOOD_STARTS: usize = 12;
pub const FLOOD_MS: i64 = 10 * 60_000;
/// Names a program gives a file it is still writing.
const HALF_WRITTEN: [&str; 4] = [".part", ".crdownload", ".download", ".tmp"];

pub fn flood_reason() -> String {
    format!("It started {FLOOD_STARTS} times in {} minutes, so Mini paused it. It may be starting itself.", FLOOD_MS / 60_000)
}

fn half_written(name: &str) -> bool {
    let name = name.to_lowercase();
    name.starts_with("~$") || HALF_WRITTEN.iter().any(|end| name.ends_with(end))
}

fn hidden(name: &str) -> bool {
    name.starts_with('.')
}

/// Does `name` fit `*.pdf, report*`? As Recipes reads it (`fits` in `apps/recipes/src/when.ts`): capitals do not matter, any
/// one of the patterns is enough, and one without `*` or `?` may be anywhere in the name.
pub fn fits(pattern: Option<&str>, name: &str) -> bool {
    let name: Vec<char> = name.to_lowercase().chars().collect();
    let mut any = false;
    for p in pattern.unwrap_or_default().split(',').map(str::trim).filter(|p| !p.is_empty()) {
        any = true;
        let p = p.to_lowercase();
        let p = if p.contains(['*', '?']) { p } else { format!("*{p}*") };
        if wildcard(&p.chars().collect::<Vec<_>>(), &name) {
            return true;
        }
    }
    !any
}

/// `*` is any run of characters and `?` any one; the rest is literal. Linear in memory and never exponential.
fn wildcard(pattern: &[char], name: &[char]) -> bool {
    let (mut p, mut n) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while n < name.len() {
        match pattern.get(p) {
            Some('*') => {
                star = Some((p, n));
                p += 1;
            }
            Some(c) if *c == '?' || *c == name[n] => {
                p += 1;
                n += 1;
            }
            _ => {
                let Some((at, from)) = star else { return false };
                star = Some((at, from + 1));
                p = at + 1;
                n = from + 1;
            }
        }
    }
    pattern[p..].iter().all(|c| *c == '*')
}

/// Is a file called `name` named anywhere in a run's answer, by itself, at the end of a path or in a sentence?
pub fn named_in(answer: &Value, name: &str) -> bool {
    match answer {
        Value::String(s) => mentions(s, name),
        Value::Array(list) => list.iter().any(|v| named_in(v, name)),
        Value::Object(fields) => fields.iter().any(|(k, v)| mentions(k, name) || named_in(v, name)),
        _ => false,
    }
}

/// `name` as a whole name: `plan.md` is not in `my-plan.md` or `plan.md.sig`.
fn mentions(text: &str, name: &str) -> bool {
    let part_of_name = |c: char| c.is_alphanumeric() || matches!(c, '-' | '_');
    text.match_indices(name).any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let mut after = text[at + name.len()..].chars();
        let next = after.next();
        !before.is_some_and(|c| part_of_name(c) || c == '.')
            && !next.is_some_and(part_of_name)
            && !(next == Some('.') && after.next().is_some_and(char::is_alphanumeric))
    })
}

struct Settling {
    size: u64,
    /// The size has been the same since.
    since: i64,
    /// Its download is still going on under another name.
    waits: bool,
}

/// What a start gives.
#[derive(Debug, PartialEq, Eq)]
pub enum Start {
    /// One run for all of these.
    Run(Vec<FolderFile>),
    /// Too many starts: switch the entry off.
    Flood,
}

/// One watched folder's files. Times are milliseconds of any clock that only goes forward.
pub struct Arrivals {
    pattern: Option<String>,
    settle: i64,
    /// Every name that is there, or was until less than `settle` ago (`Some(when it went)`: a program that saves by taking a
    /// file away and putting it back has not made a new one). `None` until the folder is first seen.
    known: Option<HashMap<String, Option<i64>>>,
    settling: BTreeMap<String, Settling>,
    /// Arrived, waiting for a run.
    ready: BTreeMap<String, u64>,
    ready_since: i64,
    starts: VecDeque<i64>,
}

impl Arrivals {
    pub fn new(pattern: Option<String>, settle: i64) -> Self {
        Arrivals { pattern, settle, known: None, settling: BTreeMap::new(), ready: BTreeMap::new(), ready_since: 0, starts: VecDeque::new() }
    }

    /// Take in what the folder holds now. The first look only learns what was there already.
    pub fn look(&mut self, files: &[FolderFile], now: i64) {
        let here: HashMap<&str, u64> = files.iter().filter(|f| !hidden(&f.name) && !half_written(&f.name)).map(|f| (f.name.as_str(), f.size)).collect();
        let Some(known) = self.known.as_mut() else {
            self.known = Some(here.keys().map(|n| (n.to_string(), None)).collect());
            return;
        };
        let (settling, ready, settle) = (&mut self.settling, &mut self.ready, self.settle);
        known.retain(|name, gone| match (here.contains_key(name.as_str()), *gone) {
            (true, None) => true,
            (true, Some(at)) => {
                *gone = None;
                now - at < settle
            }
            // Gone before a run had it: it never arrived, so it counts if it comes again.
            (false, None) if settling.remove(name).is_some() | ready.remove(name).is_some() => false,
            (false, None) => {
                *gone = Some(now);
                true
            }
            (false, Some(at)) => now - at < settle,
        });
        let unfinished: Vec<&str> = files.iter().map(|f| f.name.as_str()).filter(|n| half_written(n)).collect();
        for (name, size) in here {
            if !known.contains_key(name) {
                known.insert(name.into(), None);
                if fits(self.pattern.as_deref(), name) {
                    settling.insert(name.into(), Settling { size, since: now, waits: false });
                }
            }
            if let Some(s) = ready.get_mut(name) {
                *s = size;
            }
            let Some(s) = settling.get_mut(name) else { continue };
            // Some browsers put an empty file under the final name while the download goes on beside it.
            let waits = (size == 0 && !unfinished.is_empty()) || unfinished.iter().any(|u| u.strip_prefix(name).is_some_and(|rest| rest.starts_with('.')));
            if waits || s.waits || s.size != size {
                *s = Settling { size, since: now, waits };
            } else if now - s.since >= settle {
                settling.remove(name);
                if ready.is_empty() {
                    self.ready_since = now;
                }
                ready.insert(name.into(), size);
            }
        }
    }

    /// The folder is not there. What was there is remembered, so a drive that comes back brings no old files as new.
    pub fn folder_missing(&mut self) {
        let settling = std::mem::take(&mut self.settling).into_keys();
        let ready = std::mem::take(&mut self.ready).into_keys();
        if let Some(known) = self.known.as_mut() {
            for name in settling.chain(ready) {
                known.remove(&name);
            }
        }
    }

    fn writing(&self) -> impl Iterator<Item = &Settling> {
        self.settling.values().filter(|s| !s.waits)
    }

    /// When some file will have settled if nothing changes: look again then.
    pub fn next_look(&self) -> Option<i64> {
        self.writing().map(|s| s.since + self.settle).min()
    }

    /// When what is ready stops waiting for files still being written.
    pub fn next_start(&self) -> Option<i64> {
        (!self.ready.is_empty() && self.writing().next().is_some()).then_some(self.ready_since + TOGETHER_MS)
    }

    pub fn wants_run(&self, now: i64) -> bool {
        !self.ready.is_empty() && self.next_start().is_none_or(|at| now >= at)
    }

    /// Hand over everything that is ready, for one run.
    pub fn start(&mut self, now: i64) -> Start {
        while self.starts.front().is_some_and(|at| now - at >= FLOOD_MS) {
            self.starts.pop_front();
        }
        if self.starts.len() >= FLOOD_STARTS {
            return Start::Flood;
        }
        self.starts.push_back(now);
        Start::Run(std::mem::take(&mut self.ready).into_iter().map(|(name, size)| FolderFile { name, size }).collect())
    }

    /// A run has ended: of the files that came meanwhile, those its answer names are its own work and start nothing.
    pub fn leave_out_named(&mut self, answer: &Value) {
        self.settling.retain(|name, _| !named_in(answer, name));
        self.ready.retain(|name, _| !named_in(answer, name));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn files(list: &[(&str, u64)]) -> Vec<FolderFile> {
        list.iter().map(|(name, size)| FolderFile { name: name.to_string(), size: *size }).collect()
    }
    fn watch(pattern: Option<&str>, there: &[(&str, u64)]) -> Arrivals {
        let mut a = Arrivals::new(pattern.map(String::from), SETTLE_MS);
        a.look(&files(there), 0);
        a
    }
    /// The names one run would get now.
    fn run(a: &mut Arrivals, now: i64) -> Vec<String> {
        if !a.wants_run(now) {
            return Vec::new();
        }
        match a.start(now) {
            Start::Run(f) => f.into_iter().map(|f| f.name).collect(),
            Start::Flood => vec!["flood".into()],
        }
    }

    #[test]
    fn a_new_file_starts_one_run_once_its_size_has_held_for_two_seconds() {
        let mut a = watch(None, &[("old.pdf", 5)]);
        assert_eq!((a.next_look(), a.wants_run(10_000)), (None, false), "what was there already is not new, and no timer runs");
        a.look(&files(&[("old.pdf", 5), ("new.pdf", 10)]), 100);
        assert_eq!(a.next_look(), Some(2_100));
        a.look(&files(&[("old.pdf", 5), ("new.pdf", 20)]), 1_500); // still being written
        a.look(&files(&[("old.pdf", 5), ("new.pdf", 20)]), 3_499);
        assert!(!a.wants_run(3_499));
        a.look(&files(&[("old.pdf", 5), ("new.pdf", 20)]), 3_500);
        assert_eq!(a.start(3_500), Start::Run(files(&[("new.pdf", 20)])));
        // a change to a file already there is not an arrival
        a.look(&files(&[("old.pdf", 9), ("new.pdf", 99)]), 5_000);
        assert_eq!((a.next_look(), a.wants_run(9_000)), (None, false));
    }

    #[test]
    fn hidden_and_half_written_files_do_not_count_until_they_get_their_name() {
        let mut a = watch(None, &[]);
        a.look(&files(&[(".DS_Store", 1), ("a.pdf.crdownload", 1), ("b.PART", 1), ("c.download", 1), ("d.tmp", 1), ("~$e.docx", 1)]), 0);
        assert_eq!(a.next_look(), None);
        a.look(&files(&[("a.pdf", 7)]), 1_000);
        a.look(&files(&[("a.pdf", 7)]), 3_000);
        assert_eq!(run(&mut a, 3_000), ["a.pdf"]);
    }

    #[test]
    fn an_empty_file_that_stands_in_for_a_download_waits_for_it() {
        // Firefox: `a.pdf` is empty until `a.x1.pdf.part` takes its name
        let mut a = watch(None, &[]);
        a.look(&files(&[("a.pdf", 0), ("a.x1.pdf.part", 10)]), 0);
        a.look(&files(&[("a.pdf", 0), ("a.x1.pdf.part", 90)]), 60_000);
        assert_eq!((a.next_look(), a.wants_run(60_000)), (None, false), "it waits, without a timer");
        a.look(&files(&[("a.pdf", 90)]), 61_000);
        a.look(&files(&[("a.pdf", 90)]), 62_999);
        assert!(!a.wants_run(62_999));
        a.look(&files(&[("a.pdf", 90)]), 63_000);
        assert_eq!(run(&mut a, 63_000), ["a.pdf"]);
        // an empty file on its own is a file
        a.look(&files(&[("a.pdf", 90), ("empty.txt", 0)]), 70_000);
        a.look(&files(&[("a.pdf", 90), ("empty.txt", 0)]), 72_000);
        assert_eq!(run(&mut a, 72_000), ["empty.txt"]);
    }

    #[test]
    fn files_that_come_together_start_one_run_and_a_slow_one_does_not_hold_the_rest_for_ever() {
        let mut a = watch(None, &[]);
        a.look(&files(&[("1.pdf", 1)]), 0);
        a.look(&files(&[("1.pdf", 1), ("2.pdf", 1)]), 500);
        a.look(&files(&[("1.pdf", 1), ("2.pdf", 1)]), 2_000);
        assert!(!a.wants_run(2_000), "1.pdf waits for 2.pdf");
        a.look(&files(&[("1.pdf", 1), ("2.pdf", 1)]), 2_500);
        assert_eq!(run(&mut a, 2_500), ["1.pdf", "2.pdf"]);

        let mut a = watch(None, &[]);
        let mut now = 0;
        a.look(&files(&[("done.pdf", 1), ("slow.mov", 0)]), now);
        while !a.wants_run(now) {
            now += 1_000;
            a.look(&files(&[("done.pdf", 1), ("slow.mov", now as u64)]), now);
            assert!(now < 60_000);
        }
        assert_eq!((now, run(&mut a, now)), (12_000, vec!["done.pdf".to_string()]));
    }

    #[test]
    fn only_names_that_fit_count_and_the_others_do_not_count_later() {
        let mut a = watch(Some("*.pdf, *.csv"), &[]);
        let both = files(&[("a.PDF", 1), ("b.png", 1), ("c.csv", 1)]);
        a.look(&both, 0);
        a.look(&both, 2_000);
        assert_eq!(run(&mut a, 2_000), ["a.PDF", "c.csv"]);
        assert!(fits(None, "x") && fits(Some(" , "), "x"));
        assert!(fits(Some("invoice"), "My Invoice 3.pdf"), "a word may be anywhere");
        assert!(fits(Some("in?oice*.pdf"), "invoice-3.pdf") && !fits(Some("in?oice*.pdf"), "invoice-3.pdf.txt"));
        assert!(fits(Some("a[1].*"), "a[1].txt") && !fits(Some("a[1].*"), "a1.txt"), "brackets are only brackets");
        assert!(!fits(Some("*a*a*a*a*a*a*a*b"), &"a".repeat(255)));
    }

    #[test]
    fn a_file_put_back_at_once_is_not_new_and_one_that_was_away_is() {
        let mut a = watch(None, &[("a.txt", 1)]);
        a.look(&files(&[]), 1_000);
        a.look(&files(&[("a.txt", 2)]), 1_300); // saved by replacing it
        assert_eq!(a.next_look(), None);
        a.look(&files(&[]), 5_000);
        a.look(&files(&[("a.txt", 2)]), 9_000);
        assert_eq!(a.next_look(), Some(11_000));
        // taken away before a run had it
        a.look(&files(&[]), 9_500);
        assert_eq!((a.next_look(), a.wants_run(60_000)), (None, false));
    }

    #[test]
    fn a_folder_that_comes_back_brings_only_new_files() {
        let mut a = watch(None, &[("old.pdf", 1)]);
        a.look(&files(&[("old.pdf", 1), ("late.pdf", 1)]), 0);
        a.folder_missing();
        assert_eq!(a.next_look(), None);
        let back = files(&[("old.pdf", 1), ("late.pdf", 1), ("new.pdf", 1)]);
        a.look(&back, 50_000);
        a.look(&back, 52_000);
        assert_eq!(run(&mut a, 52_000), ["late.pdf", "new.pdf"], "late.pdf was never handed to a run");
        // missing from the start: what it holds when it first shows is not new
        let mut a = Arrivals::new(None, SETTLE_MS);
        a.folder_missing();
        a.look(&back, 0);
        assert_eq!(a.next_look(), None);
    }

    #[test]
    fn a_file_the_runs_answer_names_starts_nothing() {
        let mut a = watch(None, &[]);
        a.look(&files(&[("summary.md", 1), ("other.pdf", 1)]), 0);
        a.look(&files(&[("summary.md", 1), ("other.pdf", 1), ("late.md", 1)]), 2_000);
        a.leave_out_named(&json!({ "steps": [{ "path": "Invoices/summary.md" }], "text": "Wrote late.md." }));
        a.look(&files(&[("summary.md", 1), ("other.pdf", 1), ("late.md", 1)]), 4_000);
        assert_eq!(run(&mut a, 4_000), ["other.pdf"]);

        assert!(named_in(&json!("C:\\in\\plan.md"), "plan.md") && named_in(&json!({ "plan.md": 1 }), "plan.md"));
        for other in ["my-plan.md", "plan.md.sig", "xplan.md", "plan.mdx", "plan"] {
            assert!(!named_in(&json!(other), "plan.md"), "{other}");
        }
    }

    #[test]
    fn the_thirteenth_start_in_ten_minutes_is_a_flood_and_a_steady_pace_is_not() {
        let mut a = watch(None, &[]);
        for i in 0..FLOOD_STARTS as i64 {
            assert_ne!(a.start(i * 1_000), Start::Flood);
        }
        assert_eq!(a.start(FLOOD_MS - 1), Start::Flood);
        assert_ne!(a.start(FLOOD_MS), Start::Flood, "the first one is ten minutes old");
        assert_eq!(flood_reason(), "It started 12 times in 10 minutes, so Mini paused it. It may be starting itself.");
    }
}
