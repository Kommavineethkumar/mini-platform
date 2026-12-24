use super::*;
use std::convert::Infallible;

/// Test-only change list, fed to the sink in order (production feeds the sink from inside `open_with`).
#[derive(Clone, Debug)]
enum DocChange {
    Put { key: String, json: String },
    Delete { key: String },
}

/// Iterator adapters over the scan API; each row is lent to the sink and dropped before the next is pulled.
trait Iterated: Sized {
    fn build_rows<E>(
        rows: impl IntoIterator<Item = Result<(String, String), E>>,
        f: &DocsFields,
        lim: DocsLimits,
    ) -> Self;
    fn apply_changes<E>(
        &mut self,
        changes: impl IntoIterator<Item = Result<DocChange, E>>,
    ) -> Result<usize, Fallback>;
}

impl Iterated for DocsIndex {
    fn build_rows<E>(
        rows: impl IntoIterator<Item = Result<(String, String), E>>,
        f: &DocsFields,
        lim: DocsLimits,
    ) -> Self {
        DocsIndex::build(f, lim, |sink| {
            for row in rows {
                let (k, j) = row?;
                if sink.put(&k, &j).is_err() {
                    break; // the sink's failure is sticky; the build reports it
                }
            }
            Ok::<(), E>(())
        })
    }

    fn apply_changes<E>(
        &mut self,
        changes: impl IntoIterator<Item = Result<DocChange, E>>,
    ) -> Result<usize, Fallback> {
        self.apply(|sink| {
            for c in changes {
                let done = match c? {
                    DocChange::Put { key, json } => sink.put(&key, &json),
                    DocChange::Delete { key } => sink.delete(&key),
                };
                if done.is_err() {
                    break;
                }
            }
            Ok::<(), E>(())
        })
    }
}

#[test]
fn sink_failures_are_sticky_even_when_the_scan_swallows_them() {
    let mut idx = build(&[("a", "seed text")]);
    let lim_row = DocsLimits::default().max_row_bytes;
    let r = idx.apply(|sink| {
        sink.put("b", &note("fine")).unwrap();
        let _ = sink.put("c", &note(&"x".repeat(lim_row))); // over budget, error dropped
        assert_eq!(sink.put("d", &note("later")), Err(Fallback::InputBudget)); // sticky
        assert_eq!(sink.delete("a"), Err(Fallback::InputBudget));
        Ok::<_, Infallible>(()) // the scan claims success
    });
    assert_eq!(r, Err(Fallback::InputBudget));
    assert_eq!(
        idx.candidates(&["fine"]),
        DocsAnswer::Fallback(Fallback::InputBudget)
    );
    // Build: a repeated key whose error the scan ignores still fails the build.
    let b = DocsIndex::build(&NOTES_FIELDS, DocsLimits::default(), |sink| {
        let _ = sink.put("k", &note("one"));
        let _ = sink.put("k", &note("two"));
        Ok::<_, Infallible>(())
    });
    assert_eq!(b.status(), Err(Fallback::BadInput));
    // A scan error with no sink failure is BadInput.
    let b = DocsIndex::build(&NOTES_FIELDS, DocsLimits::default(), |sink| {
        sink.put("k", &note("one")).unwrap();
        Err("source read failed")
    });
    assert_eq!(b.status(), Err(Fallback::BadInput));
}

#[test]
fn unusable_index_or_bad_paths_never_call_the_scan() {
    let mut called = false;
    let bad = DocsFields {
        text: "$.no-dash",
        ..NOTES_FIELDS
    };
    let b = DocsIndex::build(&bad, DocsLimits::default(), |_| {
        called = true;
        Ok::<_, Infallible>(())
    });
    assert_eq!((b.status(), called), (Err(Fallback::BadInput), false));
    let mut dead = build(&[("a", "x")]);
    assert_eq!(
        dead.apply_changes([Err::<DocChange, _>("broke")]),
        Err(Fallback::BadInput)
    );
    assert_eq!(
        dead.apply(|_| {
            called = true;
            Ok::<_, Infallible>(())
        }),
        Err(Fallback::BadInput)
    );
    assert!(!called);
}

#[test]
fn a_panicking_scan_leaves_nothing_queryable() {
    let mut idx = build(&[("a", "seed text")]);
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        idx.apply(|sink| {
            sink.put("b", &note("half applied")).unwrap();
            if sink.put("c", &note("more")).is_ok() {
                panic!("caller code panicked mid-batch");
            }
            Ok::<_, Infallible>(())
        })
    }));
    assert!(r.is_err());
    assert_eq!(idx.status(), Err(Fallback::Unavailable));
    assert_eq!(
        idx.candidates(&["half"]),
        DocsAnswer::Fallback(Fallback::Unavailable)
    );
}

/// Production shape: each raw row is a temporary that lives only for one sink call.
#[test]
fn rows_lent_one_at_a_time_from_temporaries() {
    let idx = DocsIndex::build(&NOTES_FIELDS, DocsLimits::default(), |sink| {
        for i in 0..50 {
            let key = format!("k{i:02}");
            let raw = note(&format!("lent row {i} needle{i}"));
            sink.put(&key, &raw)?;
            drop(raw); // nothing in the index borrows it
        }
        Ok::<_, Fallback>(())
    });
    assert_eq!(idx.status(), Ok(50));
    assert_eq!(keys(idx.candidates(&["needle42"])), ["k42"]);
    assert_eq!(keys(idx.candidates(&["lent"])).len(), 50);
}

fn note(text: &str) -> String {
    serde_json::json!({ "id": "x", "text": text, "pinned": false, "createdAt": 1, "updatedAt": 5 })
        .to_string()
}

fn build_raw(rows: &[(&str, String)], lim: DocsLimits) -> DocsIndex {
    let it = rows
        .iter()
        .map(|(k, j)| Ok::<_, Infallible>((k.to_string(), j.clone())));
    DocsIndex::build_rows(it, &NOTES_FIELDS, lim)
}

fn build(rows: &[(&str, &str)]) -> DocsIndex {
    let rows: Vec<(&str, String)> = rows.iter().map(|(k, t)| (*k, note(t))).collect();
    build_raw(&rows, DocsLimits::default())
}

fn keys(a: DocsAnswer) -> Vec<String> {
    match a {
        DocsAnswer::Keys(k) => k,
        DocsAnswer::Fallback(f) => panic!("unexpected fallback {f:?}"),
    }
}

/// The JS rule being preserved: every word is a substring of `text.toLowerCase()` (ASCII texts only here).
fn js_match(text: &str, words: &[&str]) -> bool {
    let low = text.to_ascii_lowercase();
    words.iter().all(|w| low.contains(w))
}

#[test]
fn ascii_punctuation_and_fts_syntax_are_literal_substrings() {
    let texts = [
        r#"He said "hi" to O'Neil"#,
        "a:b and *ab ^ab -ab (x) NEAR(a b)",
        r#"triple """ quotes and a"b"#,
        "nothing special here",
        "tabs\tand\nnewlines a;b,c",
    ];
    let rows: Vec<(String, &str)> = texts
        .iter()
        .enumerate()
        .map(|(i, t)| (format!("n_{i}"), *t))
        .collect();
    let refs: Vec<(&str, &str)> = rows.iter().map(|(k, t)| (k.as_str(), *t)).collect();
    let idx = build(&refs);
    for term in [
        r#"a"b"#, r#"""""#, "*ab", "^ab", "a:b", "-ab", "and", "near", "(x)", "o'neil", r#""hi""#,
        "a;b,c", "s\tand",
    ] {
        let got = idx.candidates(&[term]);
        let want: Vec<String> = rows
            .iter()
            .filter(|(_, t)| js_match(t, &[term]))
            .map(|(k, _)| k.clone())
            .collect();
        if term.contains('\t') {
            assert_eq!(
                got,
                DocsAnswer::Fallback(Fallback::NoSafeTerm),
                "tab is not graphic"
            );
        } else {
            assert_eq!(keys(got), want, "term {term:?}");
        }
    }
}

#[test]
fn rows_js_lowercases_to_other_ascii_and_nul_rows_are_always_left_to_js() {
    // U+212A KELVIN SIGN lowercases to ASCII 'k' in JS, so "\u{212A}elvin" matches "kelvin" in Notes.
    let rows = vec![
        ("a_raw", note("\u{212A}elvin raw")),
        (
            "b_esc",
            r#"{"text":"Kelvin escaped","pinned":false,"updatedAt":1}"#.to_string(),
        ),
        (
            "c_nul",
            r#"{"text":"kel\u0000vin","pinned":false,"updatedAt":1}"#.to_string(),
        ),
        (
            "d_surrogate",
            r#"{"text":"x\ud800y","pinned":false,"updatedAt":1}"#.to_string(),
        ),
        ("e_ascii", note("KELVIN upper")),
        ("f_other", note("unrelated")),
        ("g_dotted", note("\u{130}KELVIN")),
        (
            "h_accents",
            note("caf\u{e9} \u{1F680} \u{2019}Kelvin\u{2019}"),
        ),
        ("i_accents_other", note("caf\u{e9} \u{4F1A}\u{8B70}")),
    ];
    let idx = build_raw(&rows, DocsLimits::default());
    assert_eq!(
        keys(idx.candidates(&["kelvin"])),
        [
            "a_raw",
            "b_esc",
            "c_nul",
            "d_surrogate",
            "e_ascii",
            "g_dotted",
            "h_accents"
        ]
    );
    assert_eq!(
        keys(idx.candidates(&["zzz"])),
        ["a_raw", "b_esc", "c_nul", "d_surrogate", "g_dotted"]
    );
}

#[test]
fn short_terms_fall_back_or_defer_to_a_longer_word() {
    let idx = build(&[("a", "ab cd"), ("b", "abc")]);
    assert_eq!(
        idx.candidates(&["ab"]),
        DocsAnswer::Fallback(Fallback::NoSafeTerm)
    );
    assert_eq!(
        idx.candidates::<&str>(&[]),
        DocsAnswer::Fallback(Fallback::NoSafeTerm)
    );
    assert_eq!(
        idx.candidates(&["é1x"]),
        DocsAnswer::Fallback(Fallback::NoSafeTerm)
    ); // non-ASCII term
       // AND semantics: "ab" is unchecked here, JS verifies it.
    assert_eq!(keys(idx.candidates(&["ab", "abc"])), ["b"]);
    // Longest eligible word is chosen, earliest on ties.
    assert_eq!(pick_term(&["abc", "abcd", "wxyz"]), Some("abcd"));
}

#[test]
fn broad_terms_fall_back_instead_of_truncating() {
    let rows: Vec<(String, String)> = (0..501)
        .map(|i| (format!("k{i:04}"), note("the common word")))
        .collect();
    let it = rows
        .iter()
        .map(|(k, j)| Ok::<_, Infallible>((k.clone(), j.clone())));
    let idx = DocsIndex::build_rows(it, &NOTES_FIELDS, DocsLimits::default());
    assert_eq!(
        idx.candidates(&["the"]),
        DocsAnswer::Fallback(Fallback::TooManyCandidates)
    );
    let lim = DocsLimits {
        max_candidates: 501,
        ..DocsLimits::default()
    };
    let it = rows
        .iter()
        .map(|(k, j)| Ok::<_, Infallible>((k.clone(), j.clone())));
    assert_eq!(
        keys(DocsIndex::build_rows(it, &NOTES_FIELDS, lim).candidates(&["the"])).len(),
        501
    );
}

#[test]
fn keys_come_back_in_byte_order_whatever_the_input_order() {
    let ks = ["b", "B", "a", "Z", "a-b", "a/b", "a_b", "\u{e9}", "A", "aa"];
    let mut want: Vec<String> = ks.iter().map(|s| s.to_string()).collect();
    want.sort(); // Rust str order is byte order, as SQLite BINARY.
    for rot in 0..ks.len() {
        let mut order: Vec<&str> = ks.to_vec();
        order.rotate_left(rot);
        let rows: Vec<(&str, &str)> = order.iter().map(|k| (*k, "shared token")).collect();
        assert_eq!(keys(build(&rows).candidates(&["token"])), want);
    }
}

#[test]
fn budgets_fail_closed() {
    let rows: Vec<(String, String)> = (0..300)
        .map(|i| (format!("k{i}"), note(&"lorem ipsum ".repeat(400))))
        .collect();
    let run = |lim: DocsLimits| {
        let it = rows
            .iter()
            .map(|(k, j)| Ok::<_, Infallible>((k.clone(), j.clone())));
        DocsIndex::build_rows(it, &NOTES_FIELDS, lim)
    };
    let small_db = run(DocsLimits {
        max_db_bytes: 256 << 10,
        ..DocsLimits::default()
    });
    assert_eq!(
        small_db.status(),
        Err(Fallback::MemoryBudget),
        "max_page_count must yield SQLITE_FULL"
    );
    assert_eq!(
        small_db.candidates(&["lorem"]),
        DocsAnswer::Fallback(Fallback::MemoryBudget)
    );
    assert_eq!(
        run(DocsLimits {
            max_rows: 299,
            ..DocsLimits::default()
        })
        .status(),
        Err(Fallback::RowBudget)
    );
    assert_eq!(
        run(DocsLimits {
            max_input_bytes: 100_000,
            ..DocsLimits::default()
        })
        .status(),
        Err(Fallback::InputBudget)
    );
    assert_eq!(
        run(DocsLimits {
            max_row_bytes: 1000,
            ..DocsLimits::default()
        })
        .status(),
        Err(Fallback::InputBudget)
    );
    let ok = run(DocsLimits::default());
    assert_eq!(ok.status(), Ok(300));
    assert!(
        ok.db_bytes().unwrap() > 256 << 10,
        "the small cap really was below the needed size"
    );
}

#[test]
fn malformed_rows_are_candidates_and_bad_streams_are_unavailable() {
    let rows = vec![
        ("a_invalid", "{not json".to_string()),
        ("b_json5", "{text:'abc'}".to_string()),
        (
            "c_number",
            r#"{"text":123,"pinned":false,"updatedAt":1}"#.to_string(),
        ),
        ("d_missing", r#"{"body":"abc"}"#.to_string()),
        (
            "e_dup",
            r#"{"text":"abc","text":"zzz","pinned":false,"updatedAt":1}"#.to_string(),
        ),
        (
            "f_dup_escaped",
            r#"{"text":"abc","text":"zzz","pinned":false,"updatedAt":1}"#.to_string(),
        ),
        ("g_array", "[1,2]".to_string()),
        ("h_ok", note("zzz")),
    ];
    let idx = build_raw(&rows, DocsLimits::default());
    let all_bad: Vec<&str> = rows.iter().map(|(k, _)| *k).collect();
    assert_eq!(keys(idx.candidates(&["zzz"])), all_bad);
    assert_eq!(
        idx.recent(10),
        DocsAnswer::Fallback(Fallback::MetadataUnusable)
    );

    let dup_keys = vec![("k", note("a")), ("k", note("b"))];
    assert_eq!(
        build_raw(&dup_keys, DocsLimits::default()).status(),
        Err(Fallback::BadInput)
    );
    let failing = vec![Ok(("k".to_string(), note("abc"))), Err("unseal failed")];
    assert_eq!(
        DocsIndex::build_rows(failing, &NOTES_FIELDS, DocsLimits::default()).status(),
        Err(Fallback::BadInput)
    );
    let bad_path = DocsFields {
        text: "$.text[0]",
        ..NOTES_FIELDS
    };
    assert_eq!(
        DocsIndex::build_rows(
            Vec::<Result<(String, String), Infallible>>::new(),
            &bad_path,
            DocsLimits::default()
        )
        .status(),
        Err(Fallback::BadInput)
    );
}

#[test]
fn deleted_rows_vanish_on_rebuild_and_json_is_not_retained() {
    let secret = "zqxsecretmarker";
    let mut rows: Vec<(&str, String)> = vec![
        ("n_1", serde_json::json!({ "text": "keep me", "pinned": false, "updatedAt": 1, "other": secret }).to_string()),
        ("n_2", note("delete me")),
    ];
    let idx = build_raw(&rows, DocsLimits::default());
    assert_eq!(
        idx.candidates(&["e m"]),
        DocsAnswer::Fallback(Fallback::NoSafeTerm)
    ); // space is not graphic
    assert_eq!(keys(idx.candidates(&["lete"])), ["n_2"]);
    let conn = &idx.state.as_ref().unwrap().conn;
    let tables: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").unwrap()
        .query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
    for t in &tables {
        let cols: Vec<String> = conn
            .prepare(&format!("SELECT name FROM pragma_table_info('{t}')"))
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for c in cols {
            let hits: i64 = conn.query_row(
                &format!("SELECT count(*) FROM \"{t}\" WHERE instr(CAST(\"{c}\" AS BLOB), CAST(?1 AS BLOB)) > 0 OR instr(CAST(\"{c}\" AS BLOB), CAST('updatedAt' AS BLOB)) > 0"),
                [secret], |r| r.get(0)).unwrap();
            assert_eq!(hits, 0, "{t}.{c} holds document JSON");
        }
    }
    let fts_text: Option<String> = conn
        .query_row(
            "SELECT text FROM docs_fts WHERE docs_fts MATCH '\"keep\"'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(fts_text, None, "contentless: no stored text column");
    rows.remove(1);
    assert_eq!(
        keys(build_raw(&rows, DocsLimits::default()).candidates(&["lete"])),
        Vec::<String>::new()
    );
}

#[test]
fn recent_includes_ties_and_skips_trash() {
    let mk = |p: bool, u: i64, trashed: bool| {
        let mut v = serde_json::json!({ "text": "t", "pinned": p, "updatedAt": u });
        if trashed {
            v["trashedAt"] = 9.into();
        }
        v.to_string()
    };
    let rows = vec![
        ("a", mk(false, 10, false)),
        ("b", mk(true, 1, false)),
        ("c", mk(false, 30, true)),
        ("d", mk(false, 20, false)),
        ("e", mk(false, 10, false)),
        ("f", mk(false, 5, false)),
    ];
    let idx = build_raw(&rows, DocsLimits::default());
    assert_eq!(keys(idx.recent(1)), ["b"]);
    assert_eq!(keys(idx.recent(3)), ["a", "b", "d", "e"]); // a/e tie at the 3rd place: both returned
    assert_eq!(keys(idx.recent(99)), ["a", "b", "d", "e", "f"]);
    let null_trash = vec![(
        "a",
        r#"{"text":"t","pinned":false,"updatedAt":1,"trashedAt":null}"#.to_string(),
    )];
    assert_eq!(
        build_raw(&null_trash, DocsLimits::default()).recent(1),
        DocsAnswer::Fallback(Fallback::MetadataUnusable)
    );
}

/// Differential check: random ASCII corpora and terms, oracle = JS rule on ASCII; candidates must be a superset,
/// and (ASCII rows being exact) equal.
#[test]
fn differential_superset_against_the_js_rule() {
    let mut seed: u64 = 0x5eed;
    let mut rnd = |n: u64| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    let alphabet: Vec<char> = "abcAB\"'*^:-() .\t\nxyz".chars().collect();
    for _round in 0..40 {
        let texts: Vec<String> = (0..60)
            .map(|_| {
                (0..rnd(40))
                    .map(|_| alphabet[rnd(alphabet.len() as u64) as usize])
                    .collect()
            })
            .collect();
        let rows: Vec<(String, String)> = texts
            .iter()
            .enumerate()
            .map(|(i, t)| (format!("k{i:03}"), note(t)))
            .collect();
        let it = rows
            .iter()
            .map(|(k, j)| Ok::<_, Infallible>((k.clone(), j.clone())));
        let idx = DocsIndex::build_rows(it, &NOTES_FIELDS, DocsLimits::default());
        for _ in 0..30 {
            let term: String = (0..3 + rnd(3))
                .map(|_| alphabet[rnd(alphabet.len() as u64) as usize])
                .collect::<String>()
                .to_ascii_lowercase();
            let want: Vec<String> = texts
                .iter()
                .enumerate()
                .filter(|(_, t)| js_match(t, &[&term]))
                .map(|(i, _)| format!("k{i:03}"))
                .collect();
            match idx.candidates(&[term.as_str()]) {
                DocsAnswer::Keys(got) => assert_eq!(got, want, "term {term:?}"),
                DocsAnswer::Fallback(f) => assert_eq!(f, Fallback::NoSafeTerm, "term {term:?}"),
            }
        }
    }
}

/// The same with letters of other scripts, accents, emoji and every character that folds to something unusual. Rust's
/// `to_lowercase` is the untailored Unicode mapping JS uses. A key too many is allowed, a missing one never.
#[test]
fn differential_superset_with_other_scripts() {
    let odd: Vec<char> = (0x80..=0x10FFFF)
        .filter_map(char::from_u32)
        .filter(|c| c.to_lowercase().any(|l| l.is_ascii()))
        .collect();
    assert_eq!(
        odd,
        ['\u{130}', '\u{212A}'],
        "the only two `folds_as_ascii` has to know"
    );
    let mut seed: u64 = 0xacce;
    let mut rnd = |n: u64| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    let alphabet: Vec<char> = "abkisABKIS -\u{130}\u{131}\u{212A}\u{17F}\u{e9}e\u{301}\u{df}\u{1E9E}\u{3A3}\u{3C2}\u{FB01}\u{FF21}\u{2019}\u{200D}\u{FEFF}\u{E000}\u{FFFD}\u{4F1A}\u{5D0}\u{1F680}"
        .chars()
        .collect();
    let mut found = 0;
    for _round in 0..40 {
        let texts: Vec<String> = (0..60)
            .map(|_| {
                // Most texts have a few of the letters only, so that not every one is left to JS.
                let from: Vec<char> = (0..6)
                    .map(|_| alphabet[rnd(alphabet.len() as u64) as usize])
                    .collect();
                (0..rnd(40)).map(|_| from[rnd(6) as usize]).collect()
            })
            .collect();
        let rows: Vec<(String, String)> = texts
            .iter()
            .enumerate()
            .map(|(i, t)| (format!("k{i:03}"), note(t)))
            .collect();
        let rows: Vec<(&str, String)> = rows.iter().map(|(k, j)| (k.as_str(), j.clone())).collect();
        let idx = build_raw(&rows, DocsLimits::default());
        for _ in 0..60 {
            let term: String = (0..3 + rnd(2))
                .map(|_| b"abkise-"[rnd(7) as usize] as char)
                .collect();
            let got = keys(idx.candidates(&[term.as_str()]));
            for (i, text) in texts.iter().enumerate() {
                if text.to_lowercase().contains(&term) {
                    found += 1;
                    assert!(
                        got.contains(&format!("k{i:03}")),
                        "term {term:?} text {text:?}"
                    );
                }
            }
        }
    }
    assert!(found > 300, "{found} matches were checked");
}

// ---- repair (apply) ----

fn put(k: &str, json: String) -> Result<DocChange, Infallible> {
    Ok(DocChange::Put {
        key: k.into(),
        json,
    })
}

fn del(k: &str) -> Result<DocChange, Infallible> {
    Ok(DocChange::Delete { key: k.into() })
}

type Row = (String, bool, Option<i64>, Option<f64>, Option<i64>, i64);

/// Everything observable by key (ids differ between repaired and rebuilt indexes).
fn dump(idx: &DocsIndex) -> Vec<Row> {
    let conn = &idx.state.as_ref().unwrap().conn;
    let mut st = conn
        .prepare("SELECT key, verify, pinned, updated, trashed, bytes FROM docs ORDER BY key")
        .unwrap();
    st.query_map([], |r| {
        Ok((
            r.get(0)?,
            r.get(1)?,
            r.get(2)?,
            r.get(3)?,
            r.get(4)?,
            r.get(5)?,
        ))
    })
    .unwrap()
    .collect::<rusqlite::Result<_>>()
    .unwrap()
}

fn assert_same(
    repaired: &DocsIndex,
    live: &std::collections::BTreeMap<String, String>,
    terms: &[&str],
) {
    let it = live
        .iter()
        .map(|(k, j)| Ok::<_, Infallible>((k.clone(), j.clone())));
    let rebuilt = DocsIndex::build_rows(it, &NOTES_FIELDS, DocsLimits::default());
    assert_eq!(repaired.status(), rebuilt.status());
    assert_eq!(dump(repaired), dump(&rebuilt));
    assert_eq!(repaired.recent(3), rebuilt.recent(3));
    for t in terms {
        assert_eq!(
            repaired.candidates(&[*t]),
            rebuilt.candidates(&[*t]),
            "term {t:?}"
        );
    }
}

#[test]
fn random_batches_equal_a_rebuild() {
    let words = ["alpha", "bravo", "caf\u{e9}", "delta", "echo"];
    let mut seed = 11u64;
    let mut rnd = |n: u64| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    let mut live = std::collections::BTreeMap::new();
    let mut idx = DocsIndex::build_rows(
        std::iter::empty::<Result<(String, String), Infallible>>(),
        &NOTES_FIELDS,
        DocsLimits::default(),
    );
    for step in 0..60 {
        let mut batch = Vec::new();
        for _ in 0..=rnd(4) {
            let k = format!("k{}", rnd(12));
            if rnd(4) == 0 {
                live.remove(&k);
                batch.push(del(&k));
            } else {
                let text = format!(
                    "{} {} s{step}",
                    words[rnd(5) as usize],
                    words[rnd(5) as usize]
                );
                let json = match rnd(6) {
                    0 => format!("{{\"text\":\"{text}\""), // invalid JSON
                    1 => serde_json::json!({ "text": text, "pinned": "no", "updatedAt": step }).to_string(), // bad meta
                    2 => serde_json::json!({ "text": text, "pinned": true, "updatedAt": step, "trashedAt": 1 }).to_string(),
                    _ => serde_json::json!({ "text": text, "pinned": rnd(2) == 0, "updatedAt": rnd(5) }).to_string(),
                };
                live.insert(k.clone(), json.clone());
                batch.push(put(&k, json));
            }
        }
        assert_eq!(idx.apply_changes(batch), Ok(live.len()));
        let obsolete: Vec<String> = (0..=step).map(|s| format!("s{s}")).collect();
        let mut terms: Vec<&str> = words.iter().copied().filter(|w| w.is_ascii()).collect();
        terms.extend(obsolete.iter().map(String::as_str).filter(|s| s.len() >= 3));
        assert_same(&idx, &live, &terms);
    }
}

#[test]
fn update_removes_obsolete_matches_and_keeps_the_rest() {
    let mut idx = build(&[("a", "old words here"), ("b", "old words there")]);
    assert_eq!(idx.apply_changes([put("a", note("brand new text"))]), Ok(2));
    assert_eq!(keys(idx.candidates(&["old"])), ["b"]);
    assert_eq!(keys(idx.candidates(&["brand"])), ["a"]);
    assert_eq!(keys(idx.candidates(&["words"])), ["b"]);
    // The same key twice in a batch: the last write wins.
    assert_eq!(
        idx.apply_changes([put("b", note("first pass")), put("b", note("second pass"))]),
        Ok(2)
    );
    assert_eq!(keys(idx.candidates(&["first"])), Vec::<String>::new());
    assert_eq!(keys(idx.candidates(&["second"])), ["b"]);
}

#[test]
fn value_and_kind_transitions() {
    let mut idx = build(&[("a", "kelvin ascii"), ("z", "other")]);
    let at = |idx: &DocsIndex, t: &str| keys(idx.candidates(&[t]));
    // ASCII -> non-ASCII: no trigrams left, always a candidate (JS verifies).
    idx.apply_changes([put("a", note("\u{212A}elvin"))])
        .unwrap();
    assert_eq!(
        (at(&idx, "kelvin"), at(&idx, "zzz")),
        (vec!["a".to_string()], vec!["a".to_string()])
    );
    // -> invalid JSON, -> text missing, -> text not a string: still verify rows.
    for j in [
        r#"{"text":"kelvin""#.to_string(),
        r#"{"pinned":true}"#.into(),
        r#"{"text":5}"#.into(),
    ] {
        idx.apply_changes([put("a", j)]).unwrap();
        assert_eq!(at(&idx, "zzz"), ["a"]);
    }
    // -> back to ASCII: indexed again, no longer an unconditional candidate.
    idx.apply_changes([put("a", note("kelvin again"))]).unwrap();
    assert_eq!(
        (at(&idx, "kelvin"), at(&idx, "zzz")),
        (vec!["a".to_string()], vec![])
    );
    // Metadata: bad type makes recent fall back; fixing it (or deleting the row) recovers.
    assert!(matches!(idx.recent(5), DocsAnswer::Keys(_)));
    idx.apply_changes([put(
        "z",
        serde_json::json!({ "text": "other", "pinned": false, "updatedAt": "5" }).to_string(),
    )])
    .unwrap();
    assert_eq!(
        idx.recent(5),
        DocsAnswer::Fallback(Fallback::MetadataUnusable)
    );
    idx.apply_changes([put("z", note("other"))]).unwrap();
    assert_eq!(keys(idx.recent(5)), ["a", "z"]);
    // Live -> trashed leaves recent, text search unaffected.
    let trashed =
        serde_json::json!({ "text": "other", "pinned": false, "updatedAt": 9, "trashedAt": 9 })
            .to_string();
    idx.apply_changes([put("z", trashed)]).unwrap();
    assert_eq!(
        (keys(idx.recent(5)), at(&idx, "other")),
        (vec!["a".to_string()], vec!["z".to_string()])
    );
    idx.apply_changes([put(
        "z",
        serde_json::json!({ "text": "x", "updatedAt": 1 }).to_string(),
    )])
    .unwrap(); // pinned missing
    assert_eq!(
        idx.recent(5),
        DocsAnswer::Fallback(Fallback::MetadataUnusable)
    );
    idx.apply_changes([del("z")]).unwrap();
    assert_eq!(keys(idx.recent(5)), ["a"]);
}

#[test]
fn deleted_keys_are_never_candidates() {
    let mut idx = build(&[
        ("a", "needle one"),
        ("b", "caf\u{e9} needle"),
        ("c", "needle three"),
    ]);
    assert_eq!(keys(idx.candidates(&["needle"])), ["a", "b", "c"]);
    // Delete an indexed row, a verify row, and an absent key (a no-op).
    assert_eq!(idx.apply_changes([del("a"), del("b"), del("nope")]), Ok(1));
    assert_eq!(keys(idx.candidates(&["needle"])), ["c"]);
    assert_eq!(keys(idx.candidates(&["one"])), Vec::<String>::new());
    // Deleting the max id and inserting a new key reuses that rowid; it must not inherit the old trigrams.
    idx.apply_changes([del("c")]).unwrap();
    idx.apply_changes([put("d", note("fresh"))]).unwrap();
    assert_eq!(keys(idx.candidates(&["three"])), Vec::<String>::new());
    assert_eq!(keys(idx.candidates(&["fresh"])), ["d"]);
    // A put after a delete of the same key in one batch is a fresh row.
    assert_eq!(
        idx.apply_changes([del("d"), put("d", note("again"))]),
        Ok(1)
    );
    assert_eq!(
        (
            keys(idx.candidates(&["fresh"])),
            keys(idx.candidates(&["again"]))
        ),
        (vec![], vec!["d".to_string()])
    );
}

#[test]
fn failed_or_over_budget_batches_make_the_index_unusable() {
    let rows: Vec<(String, String)> = (0..3)
        .map(|i| (format!("k{i}"), note("seed text")))
        .collect();
    let fresh = |lim: DocsLimits| {
        let it = rows
            .iter()
            .map(|(k, j)| Ok::<_, Infallible>((k.clone(), j.clone())));
        DocsIndex::build_rows(it, &NOTES_FIELDS, lim)
    };
    let unusable = |idx: &mut DocsIndex, f: Fallback| {
        assert_eq!(idx.status(), Err(f));
        assert_eq!(idx.candidates(&["seed"]), DocsAnswer::Fallback(f));
        assert_eq!(idx.recent(1), DocsAnswer::Fallback(f));
        assert_eq!(idx.apply_changes([put("k9", note("later"))]), Err(f)); // stays unusable until rebuilt
    };
    // A valid change first, then the fault: nothing of the batch is ever queryable.
    let mut idx = fresh(DocsLimits {
        max_rows: 3,
        ..DocsLimits::default()
    });
    assert_eq!(
        idx.apply_changes([
            put("k0", note("valid change")),
            put("k3", note("one too many"))
        ]),
        Err(Fallback::RowBudget)
    );
    unusable(&mut idx, Fallback::RowBudget);
    // Replacing in place does not count as a new row.
    let mut idx = fresh(DocsLimits {
        max_rows: 3,
        ..DocsLimits::default()
    });
    assert_eq!(
        idx.apply_changes([
            put("k0", note("fits")),
            del("k1"),
            put("k4", note("fits too"))
        ]),
        Ok(3)
    );

    let mut idx = fresh(DocsLimits {
        max_row_bytes: 200,
        ..DocsLimits::default()
    });
    assert_eq!(
        idx.apply_changes([put("k0", note("ok")), put("k1", note(&"x".repeat(300)))]),
        Err(Fallback::InputBudget)
    );
    unusable(&mut idx, Fallback::InputBudget);

    let mut idx = fresh(DocsLimits {
        max_db_bytes: 96 << 10,
        ..DocsLimits::default()
    });
    assert_eq!(idx.status(), Ok(3));
    let text = |i: usize| {
        (0..100)
            .map(|j| format!("w{i}x{j}"))
            .collect::<Vec<_>>()
            .join(" ")
    }; // many distinct trigrams
    let big: Vec<_> = (0..400)
        .map(|i| put(&format!("b{i}"), note(&text(i))))
        .collect();
    assert_eq!(idx.apply_changes(big), Err(Fallback::MemoryBudget));
    unusable(&mut idx, Fallback::MemoryBudget);

    let mut idx = fresh(DocsLimits::default());
    let bad = vec![
        Ok(DocChange::Delete { key: "k0".into() }),
        Err("stream broke"),
    ];
    assert_eq!(idx.apply_changes(bad), Err(Fallback::BadInput));
    unusable(&mut idx, Fallback::BadInput);
}

/// Agent chats: the projection of one stored `conv:*` value (hand-written cases), then the index built over it.
mod agent_chats {
    use super::super::agent_conv::{project, NeedsJs, ProjectLimits, Projection, MAX_BODY_BYTES};
    use super::*;

    fn with(json: &str, limits: ProjectLimits) -> Result<String, NeedsJs> {
        project(json, limits, |p| match p {
            Projection::Body(b) => Ok(b.to_owned()),
            Projection::NeedsJs(r) => Err(r),
        })
    }

    fn body(json: &str) -> Result<String, NeedsJs> {
        with(json, ProjectLimits::default())
    }

    fn user(text: &str) -> String {
        serde_json::json!({ "id": "c", "items": [{ "kind": "user", "text": text }] }).to_string()
    }

    #[test]
    fn selects_user_items_history_strings_and_top_level_text_blocks() {
        let json = r#"{"id":"c","title":"Ignored Title",
      "items":[{"kind":"user","text":"From User"},{"kind":"assistant","text":"assistant item"},{"kind":"tool","text":"tool item"}],
      "history":[{"role":"user","content":"History String"},
                 {"role":"assistant","content":[{"type":"text","text":"Reply Block"},{"type":"reasoning","text":"why"}]}]}"#;
        assert_eq!(
            body(json).unwrap(),
            "from user\nhistory string\nreply block"
        );
    }

    /// Every place a stored chat keeps text that a search must not read, around two texts it must.
    const SECRETS: &str = r#"{"id":"c","title":"secret-title","summary":"secret-summary","botInstructions":"secret-cfg",
      "__fence":["secret-fence"],"__writeId":"secret-wid","indexTokens":["secret-tok"],
      "branches":{"b":{"items":[{"kind":"user","text":"secret-branch"}],"history":[{"content":"secret-branch-h"}]}},
      "checkpoints":[{"history":[{"role":"user","content":"secret-ckpt"}]}],
      "items":[{"kind":"user","text":"visible","attachments":[{"name":"secret-att","excerpt":"secret-ex","text":"secret-at"}],
                "images":["data:image/png;base64,secret-img"]},
               {"kind":"tool","input":{"text":"secret-in"},"output":"secret-out"},
               {"kind":"thinking","text":"secret-think"}],
      "history":[{"role":"assistant","content":[
          {"type":"tool-call","input":{"text":"secret-call"}},
          {"type":"tool-result","output":{"type":"text","value":"secret-res"},
           "content":[{"type":"text","text":"secret-nested"}]},
          {"type":"reasoning","text":"secret-reason"},{"type":"thinking","thinking":"secret-th"},
          {"type":"image","image":"secret-image"},{"type":"file","data":"secret-file","text":"secret-ft"},
          {"type":"TEXT","text":"secret-case"},
          [{"type":"text","text":"secret-array-in-array"}],
          {"type":"text","text":"also visible","providerOptions":{"text":"secret-po"}}]},
        {"role":"tool","content":[{"type":"tool-result","content":[{"type":"text","text":"secret-tr"}]}]},
        {"role":"user","content":{"text":"secret-object-content"}}]}"#;

    #[test]
    fn keeps_every_secret_out() {
        let json = SECRETS;
        let b = body(json).unwrap();
        assert_eq!(b, "visible\nalso visible");
        assert!(!b.contains("secret"));
    }

    #[test]
    fn old_shapes_and_absent_lists() {
        // No lists, null lists, and empty lists are all an empty body (title-only search stays in JS).
        for json in [
            r#"{"id":"c"}"#,
            r#"{"id":"c","items":null,"history":null}"#,
            r#"{"id":"c","items":[],"history":[]}"#,
        ] {
            assert_eq!(body(json).unwrap(), "");
        }
        // Items-only (pre-history) and history-only (pre-items) records.
        assert_eq!(
            body(r#"{"id":"c","items":[{"kind":"user","text":"old"}]}"#).unwrap(),
            "old"
        );
        assert_eq!(
            body(r#"{"id":"c","history":[{"role":"user","content":"older"}]}"#).unwrap(),
            "older"
        );
        // Non-string text/content, non-object entries and blocks are skipped as JS skips them.
        let json = r#"{"id":"c","items":[1,"user",true,[],{"kind":"user","text":42},{"kind":"user"},{"text":"no kind"}],
      "history":[1,"x",{"content":7},{"content":null},{"content":[null,1,"text",{"type":"text"},{"type":"text","text":null}]}]}"#;
        assert_eq!(body(json).unwrap(), "");
        // Fields may come in any order, including `text` before `kind` / `type`. Texts are kept in stored order (here
        // history first) where JS puts items first: order inside the `\n`-joined body cannot change `contains(term)`.
        let json = r#"{"history":[{"content":[{"text":"Late Type","type":"text"}]}],"items":[{"text":"Late Kind","kind":"user"}],"id":"c"}"#;
        assert_eq!(body(json).unwrap(), "late type\nlate kind");
    }

    #[test]
    fn non_records_have_no_body() {
        for json in [
            "null",
            "[]",
            "\"x\"",
            "5",
            "true",
            "{}",
            r#"{"id":1,"items":[{"kind":"user","text":"t"}]}"#,
            r#"{"__fence":["w"]}"#,
        ] {
            assert_eq!(body(json).unwrap(), "", "{json}");
        }
    }

    #[test]
    fn folds_ascii_and_the_two_ascii_producing_code_points_only() {
        // U+0130 lower-cases (JS, untailored) to "i" + U+0307: the "i" is searchable, "istanbul" is not (in JS either).
        let b = body(&user("İstanbul")).unwrap();
        assert_eq!(b, "i\u{307}stanbul");
        assert!(b.contains("i") && b.contains("stanbul") && !b.contains("istanbul"));
        // U+212A KELVIN SIGN lower-cases to ASCII "k" in JS: "kelvin" must be found.
        assert_eq!(body(&user("\u{212A}ELVIN")).unwrap(), "kelvin");
        // Other non-ASCII is kept verbatim: no locale tailoring (Turkish I -> ı would hide "i"), no case-mapping that
        // could only ever produce non-ASCII anyway. ẞ, Σ, Ａ and the dotless ı stay as written.
        assert_eq!(
            body(&user("ẞIG ΣΟΦΙΑΣ ＡＢＣdef ıX straße")).unwrap(),
            "ẞig ΣΟΦΙΑΣ ＡＢＣdef ıx straße"
        );
        // Escaped spellings fold the same way, and escaped keys / kind / type values match after unescaping.
        assert_eq!(
            body(r#"{"id":"c","items":[{"kind":"user","text":"İKAK"}]}"#).unwrap(),
            "i\u{307}kak"
        );
        let json = r#"{"id":"c","items":[{"kind":"user","text":"Esc"}],
      "history":[{"content":[{"type":"text","text":"Aped"}]}]}"#;
        assert_eq!(body(json).unwrap(), "esc\naped");
    }

    #[test]
    fn separators_keep_terms_inside_one_fragment() {
        let json = r#"{"id":"c","items":[{"kind":"user","text":"foo"},{"kind":"user","text":"bar"}],
      "history":[{"content":[{"type":"text","text":"baz"},{"type":"text","text":"qux"}]}]}"#;
        let b = body(json).unwrap();
        assert_eq!(b, "foo\nbar\nbaz\nqux");
        for w in ["foobar", "barbaz", "bazqux"] {
            assert!(!b.contains(w));
        }
        // JS `\s` runs collapse to one space and are trimmed; U+0000 (kept by JS, never graphic) is a separator too.
        assert_eq!(
            body(&user("\t a \u{a0}\u{2028}\u{feff} b\u{0}c \u{3000}")).unwrap(),
            "a b c"
        );
        // Non-JS-whitespace stays (zero-width space, U+0085): neither is graphic ASCII, so no term spans it.
        assert_eq!(
            body(&user("zw\u{200b}j a\u{85}b")).unwrap(),
            "zw\u{200b}j a\u{85}b"
        );
        // Whitespace-only texts vanish; identical folded texts are kept once.
        let json = r#"{"id":"c","items":[{"kind":"user","text":"  "},{"kind":"user","text":"Same"},{"kind":"user","text":"same "}],
      "history":[{"content":"SAME"}]}"#;
        assert_eq!(body(json).unwrap(), "same");
    }

    #[test]
    fn duplicate_read_keys_are_never_guessed() {
        let dup = [
            r#"{"id":"a","id":"b"}"#,
            r#"{"id":"c","items":[],"items":[{"kind":"user","text":"x"}]}"#,
            r#"{"id":"c","history":null,"history":[]}"#,
            r#"{"id":"c","items":[{"kind":"user","text":"a","text":"b"}]}"#,
            r#"{"id":"c","items":[{"kind":"tool","kind":"user","text":"a"}]}"#,
            r#"{"id":"c","history":[{"content":"a","content":"b"}]}"#,
            r#"{"id":"c","history":[{"content":[{"type":"text","text":"a","type":"x"}]}]}"#,
            // The same key spelled with an escape is still the same key.
            r#"{"id":"c","items":[{"kind":"user","text":"a","text":"b"}]}"#,
            r#"{"id":"c","id":"c"}"#,
            r#"{"id":"c","history":[{"content":[{"type":"text","text":"a","type":"text"}]}]}"#,
        ];
        for json in dup {
            assert_eq!(body(json), Err(NeedsJs::DuplicateKey), "{json}");
        }
        // Duplicates of keys that are never read change nothing JS could search.
        assert_eq!(body(r#"{"id":"c","title":"a","title":"b","items":[{"kind":"user","x":1,"x":2,"text":"ok"}]}"#).unwrap(), "ok");
    }

    #[test]
    fn malformed_json_is_unreadable() {
        let bad = [
            "",
            "{",
            r#"{"id":"c""#,
            r#"{"id":"c"} trailing"#,
            r#"{"id":"c"}{"id":"d"}"#,
            r#"{"id":"c",}"#,
            r#"{'id':'c'}"#,
            r#"{"id":"c","items":[{"kind":"user","text":"\x"}]}"#,
            // A lone surrogate in a read string: JS would keep it, serde_json refuses, so JS decides.
            r#"{"id":"c","items":[{"kind":"user","text":"a\ud800"}]}"#,
            r#"{"id":"c","history":[{"content":"\udc00"}]}"#,
            r#"{"id":"c","history":[{"content":[{"type":"text","text":"\ud83dX"}]}]}"#,
        ];
        for json in bad {
            assert_eq!(body(json), Err(NeedsJs::Unreadable), "{json:?}");
        }
        // A raw control character inside a string is invalid JSON (JSON.parse refuses it too).
        assert_eq!(
            body("{\"id\":\"c\",\"items\":[{\"kind\":\"user\",\"text\":\"bad\u{1}ctl\"}]}"),
            Err(NeedsJs::Unreadable)
        );
        // A lone surrogate inside an ignored field is not detected (serde_json skips it unchecked): nothing JS could
        // search is affected, so the record stays indexable.
        assert_eq!(
            body(r#"{"id":"c","title":"\ud800","items":[{"kind":"user","text":"ok"}]}"#).unwrap(),
            "ok"
        );
        // Deep nesting: serde_json skips ignored values without recursion (no depth limit, no stack growth) and JSON.parse
        // accepts them too, so a million levels in an ignored field, an ignored entry or an ignored block is no text and no
        // crash; nesting through read values is at most 6 levels deep, far under serde_json's limit of 128.
        for (at, close) in [
            (r#""meta":"#, ""),
            (r#""items":[{"kind":"user","text":"t"},"#, "]"),
            (
                r#""history":[{"content":[{"type":"text","text":"t"},"#,
                "]}]",
            ),
        ] {
            let deep = format!(
                r#"{{"id":"c",{at}{}{}{close}}}"#,
                "[".repeat(1_000_000),
                "]".repeat(1_000_000)
            );
            let want = if at.contains("text") { "t" } else { "" };
            assert_eq!(body(&deep).as_deref(), Ok(want), "{at}");
        }
        // Unclosed deep nesting is still malformed.
        assert_eq!(
            body(&format!(r#"{{"id":"c","meta":{}}}"#, "[".repeat(100_000))),
            Err(NeedsJs::Unreadable)
        );
        // A well-formed surrogate pair is fine.
        assert_eq!(
            body(r#"{"id":"c","items":[{"kind":"user","text":"😀OK"}]}"#).unwrap(),
            "\u{1F600}ok"
        );
    }

    #[test]
    fn shapes_where_js_throws_or_iterates_strangely() {
        for json in [
            r#"{"id":"c","items":[null]}"#,
            r#"{"id":"c","history":[{"content":"a"},null]}"#,
            r#"{"id":"c","items":{}}"#,
            r#"{"id":"c","items":5}"#,
            r#"{"id":"c","items":true}"#,
            r#"{"id":"c","history":"abc"}"#,
        ] {
            assert_eq!(body(json), Err(NeedsJs::Shape), "{json}");
        }
        // The fallback is about the whole record: text found before the bad entry is not handed out.
        assert_eq!(
            body(r#"{"id":"c","items":[{"kind":"user","text":"early"},null]}"#),
            Err(NeedsJs::Shape)
        );
    }

    #[test]
    fn record_size_limits() {
        let max = ProjectLimits::default().max_body_bytes;
        assert_eq!(max, MAX_BODY_BYTES);
        assert!(max < 256 * 1024);
        // Exactly at the limit is a body; one byte over is overflow.
        assert_eq!(body(&user(&"a".repeat(max))).unwrap().len(), max);
        assert_eq!(body(&user(&"a".repeat(max + 1))), Err(NeedsJs::Overflow));
        // The separator counts.
        let two = |a: usize, b: usize| {
            serde_json::json!({"id":"c","items":[{"kind":"user","text":"a".repeat(a)},{"kind":"user","text":"b".repeat(b)}]}).to_string()
        };
        assert_eq!(body(&two(max - 11, 10)).unwrap().len(), max);
        assert_eq!(body(&two(max - 10, 10)), Err(NeedsJs::Overflow));
        // Folding growth counts (U+0130 is 2 bytes in, 3 bytes out).
        let small = ProjectLimits { max_body_bytes: 6 };
        assert_eq!(with(&user("İİ"), small).unwrap(), "i\u{307}i\u{307}");
        assert_eq!(with(&user("İİa"), small), Err(NeedsJs::Overflow));
        // Collapsing and de-duplication happen before the limit is judged: big input, small body.
        let json = serde_json::json!({"id":"c","items":(0..1000).map(|_| serde_json::json!({"kind":"user","text":"  Same   text  "})).collect::<Vec<_>>()}).to_string();
        assert_eq!(
            with(&json, ProjectLimits { max_body_bytes: 9 }).unwrap(),
            "same text"
        );
        // Huge excluded fields never count.
        let json = serde_json::json!({"id":"c","items":[{"kind":"tool","output":"x".repeat(4 << 20)},{"kind":"user","text":"hi"}]}).to_string();
        assert_eq!(body(&json).unwrap(), "hi");
        // A zero limit makes any text overflow but leaves empty records indexable.
        let zero = ProjectLimits { max_body_bytes: 0 };
        assert_eq!(with(r#"{"id":"c","items":[]}"#, zero).unwrap(), "");
        assert_eq!(with(&user("a"), zero), Err(NeedsJs::Overflow));
    }

    #[test]
    fn first_reason_wins_and_names_are_stable() {
        // Overflow seen first, then a duplicate: the record stops at the first reason.
        let json = format!(
            r#"{{"id":"c","items":[{{"kind":"user","text":"{}"}},{{"kind":"user","text":"a","text":"b"}}]}}"#,
            "a".repeat(10)
        );
        assert_eq!(
            with(&json, ProjectLimits { max_body_bytes: 4 }),
            Err(NeedsJs::Overflow)
        );
        let names: Vec<_> = [
            NeedsJs::Unreadable,
            NeedsJs::DuplicateKey,
            NeedsJs::Shape,
            NeedsJs::Overflow,
        ]
        .map(NeedsJs::as_str)
        .into();
        assert_eq!(names, ["unreadable", "duplicate_key", "shape", "overflow"]);
    }

    #[test]
    fn callback_result_is_returned_and_a_panic_in_it_propagates() {
        assert!(project(&user("Hi"), ProjectLimits::default(), |p| p
            == Projection::Body("hi")));
        let r = std::panic::catch_unwind(|| {
            project(&user("x"), ProjectLimits::default(), |_| -> () {
                panic!("sink failed")
            })
        });
        assert!(r.is_err());
    }

    // ---- the index over the projection ----

    fn index_with(rows: &[(&str, String)], lim: DocsLimits) -> DocsIndex {
        DocsIndex::build_profile(Profile::AgentChats, lim, |sink| {
            for (k, j) in rows {
                if sink.put(k, j).is_err() {
                    break;
                }
            }
            Ok::<(), Infallible>(())
        })
    }

    fn index(rows: &[(&str, String)]) -> DocsIndex {
        index_with(rows, DocsLimits::default())
    }

    /// A chat as the Agent stores it: what the person typed in `items`, the model's replies as `history` text blocks
    /// next to a tool call and its result, under a title.
    fn chat(said: &[&str], replied: &[&str]) -> String {
        let items: Vec<_> = said
            .iter()
            .map(|t| serde_json::json!({ "kind": "user", "text": t }))
            .chain([serde_json::json!({ "kind": "tool", "input": { "q": "toolinput" }, "output": "tooloutput" })])
            .collect();
        let history: Vec<_> = replied
            .iter()
            .map(|t| {
                serde_json::json!({ "role": "assistant", "content": [
                    { "type": "reasoning", "text": "reasoningtext" },
                    { "type": "text", "text": t },
                    { "type": "tool-call", "input": { "text": "callinput" } },
                ]})
            })
            .collect();
        serde_json::json!({ "id": "c", "title": "Titleword", "updatedAt": 5, "items": items, "history": history })
            .to_string()
    }

    /// `table.column` of every table of the index (shadow tables included) that holds `needle` in any row.
    fn holds(idx: &DocsIndex, needle: &str) -> Vec<String> {
        let conn = &idx.state.as_ref().unwrap().conn;
        let names = |sql: &str| -> Vec<String> {
            conn.prepare(sql)
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        };
        let mut found = Vec::new();
        for t in names("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'") {
            for c in names(&format!("SELECT name FROM pragma_table_info('{t}')")) {
                let hits: i64 = conn
                    .query_row(
                        &format!(
                            "SELECT count(*) FROM \"{t}\" WHERE instr(CAST(\"{c}\" AS BLOB), CAST(?1 AS BLOB)) > 0"
                        ),
                        [needle],
                        |r| r.get(0),
                    )
                    .unwrap();
                if hits > 0 {
                    found.push(format!("{t}.{c}"));
                }
            }
        }
        found
    }

    const NONE: [&str; 0] = [];

    #[test]
    fn candidates_are_exactly_the_chats_whose_message_text_holds_the_term() {
        // Fed out of key order; the answer is in ascending key order.
        let idx = index(&[
            ("conv:d", chat(&["PARSER and Lisbon"], &[])),
            (
                "conv:b",
                chat(
                    &["refactor the parser"],
                    &["Done: the parser is split in two"],
                ),
            ),
            (
                "conv:a",
                chat(&["Plan the Lisbon trip"], &["Lisbon in May is mild"]),
            ),
            ("conv:c", chat(&[], &[])),
        ]);
        assert_eq!(idx.status(), Ok(4));
        assert_eq!(keys(idx.candidates(&["lisbon"])), ["conv:a", "conv:d"]);
        assert_eq!(keys(idx.candidates(&["parser"])), ["conv:b", "conv:d"]);
        assert_eq!(keys(idx.candidates(&["split"])), ["conv:b"]);
        assert_eq!(keys(idx.candidates(&["may"])), ["conv:a"]);
        // Several words: candidates for the longest (earliest on ties), a superset JS narrows.
        assert_eq!(
            keys(idx.candidates(&["and", "parser", "lisbon"])),
            ["conv:b", "conv:d"]
        );
        // Messages are separate texts: no term spans two of them.
        assert_eq!(keys(idx.candidates(&["triplisbon"])), NONE);
        assert_eq!(keys(idx.candidates(&["parserdone"])), NONE);
        assert_eq!(keys(idx.candidates(&["absent"])), NONE);
        // Same refusals as Notes: nothing safe to ask the index.
        assert_eq!(
            idx.candidates(&["pa"]),
            DocsAnswer::Fallback(Fallback::NoSafeTerm)
        );
        assert_eq!(
            idx.candidates(&["the parser"]),
            DocsAnswer::Fallback(Fallback::NoSafeTerm)
        );
        // No note metadata is read from a chat: the Notes recency answer is never given from this index.
        assert_eq!(
            idx.recent(3),
            DocsAnswer::Fallback(Fallback::MetadataUnusable)
        );
    }

    #[test]
    fn tool_traffic_attachments_reasoning_and_titles_are_not_indexed() {
        let idx = index(&[
            ("conv:a", chat(&["first words"], &["second words"])),
            ("conv:b", chat(&["other"], &[])),
        ]);
        assert_eq!(keys(idx.candidates(&["words"])), ["conv:a"]);
        for excluded in [
            "toolinput",
            "tooloutput",
            "reasoningtext",
            "callinput",
            "titleword",
            "title",
            "kind",
            "user",
        ] {
            assert_eq!(keys(idx.candidates(&[excluded])), NONE, "{excluded}");
        }
        // The full exclusion fixture of the projection, through the index: two texts in, nothing else.
        let idx = index(&[("conv:s", SECRETS.to_string())]);
        assert_eq!(keys(idx.candidates(&["visible"])), ["conv:s"]);
        assert_eq!(keys(idx.candidates(&["also"])), ["conv:s"]);
        for excluded in ["secret", "sec", "cre", "base64", "png"] {
            assert_eq!(keys(idx.candidates(&[excluded])), NONE, "{excluded}");
        }
    }

    #[test]
    fn nothing_of_the_record_is_kept_beside_the_trigrams_of_its_message_text() {
        let idx = index(&[
            ("conv:s", SECRETS.to_string()),
            ("conv:a", chat(&["first words"], &["second words"])),
        ]);
        assert_eq!(
            holds(&idx, "conv:s"),
            ["docs.key"],
            "the scan itself finds what is stored"
        );
        // Excluded text, the body itself, the record's JSON and its other fields: in no table, column or shadow table.
        for needle in [
            "secret",
            "also visible",
            "first words",
            "second words",
            "tooloutput",
            "toolinput",
            "reasoningtext",
            "callinput",
            "Titleword",
            "titleword",
            "\"kind\"",
            "\"items\"",
            "history",
        ] {
            assert_eq!(holds(&idx, needle), NONE, "{needle}");
        }
        let conn = &idx.state.as_ref().unwrap().conn;
        // No FTS5 copy at all: the only per-chat data beside the row's numbers is its signature BLOB.
        let fts: i64 = conn
            .query_row("SELECT count(*) FROM docs_fts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fts, 0);
        let sigs: Vec<(String, i64)> = conn
            .prepare("SELECT typeof(sig), length(sig) FROM docs ORDER BY key")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(
            sigs.iter().all(|(t, n)| t == "blob" && *n < 100),
            "{sigs:?}"
        );
        let secure: i64 = conn
            .query_row("PRAGMA secure_delete", [], |r| r.get(0))
            .unwrap();
        assert_eq!(secure, 1);
    }

    #[test]
    fn records_the_projection_refuses_are_always_candidates_and_non_records_never() {
        let idx = index(&[
            (
                "conv:bad",
                r#"{"id":"c","items":[{"kind":"user","text":"needle"}"#.to_string(),
            ),
            (
                "conv:dup",
                r#"{"id":"c","items":[{"kind":"user","text":"a","text":"needle"}]}"#.to_string(),
            ),
            (
                "conv:dup2",
                r#"{"id":"c","history":[],"history":[{"content":"other"}]}"#.to_string(),
            ),
            ("conv:long", user(&"x".repeat(MAX_BODY_BYTES + 1))),
            ("conv:null", "null".to_string()),
            ("conv:ok", user("the needle is here")),
            ("conv:other", user("nothing to see")),
            (
                "conv:shape",
                r#"{"id":"c","items":[{"kind":"user","text":"needle"},null]}"#.to_string(),
            ),
            ("conv:stub", r#"{"__fence":["needle"]}"#.to_string()),
            (
                "conv:surrogate",
                r#"{"id":"c","items":[{"kind":"user","text":"needle \ud800"}]}"#.to_string(),
            ),
        ]);
        assert_eq!(idx.status(), Ok(10));
        let always = [
            "conv:bad",
            "conv:dup",
            "conv:dup2",
            "conv:long",
            "conv:shape",
            "conv:surrogate",
        ];
        assert_eq!(
            keys(idx.candidates(&["needle"])),
            [
                "conv:bad",
                "conv:dup",
                "conv:dup2",
                "conv:long",
                "conv:ok",
                "conv:shape",
                "conv:surrogate"
            ]
        );
        // Whatever the term: JS reads these and decides (or throws, as it does on a full scan).
        assert_eq!(keys(idx.candidates(&["absent"])), always);
        assert_eq!(
            keys(idx.candidates(&["nothing"])),
            [&always[..4], &["conv:other"][..], &always[4..]].concat()
        );
        let verify: Vec<(String, bool)> = dump(&idx).into_iter().map(|r| (r.0, r.1)).collect();
        for (key, v) in verify {
            assert_eq!(v, always.contains(&key.as_str()), "{key}");
        }
    }

    #[test]
    fn kelvin_sign_and_dotted_capital_i_match_as_in_js() {
        let idx = index(&[
            ("conv:i", user("İstanbul and İZMİR")),
            ("conv:k", user("300 \u{212A}ELVIN, 5 \u{212A}m")),
            ("conv:m", user("HeLLo ẞTRASSE Ünïcödé ＡＢＣ naïve")),
            ("conv:t", user("ISTANBUL kelvin")),
        ]);
        assert_eq!(idx.status(), Ok(4));
        // U+212A lower-cases to ASCII "k" in JS.
        assert_eq!(keys(idx.candidates(&["kelvin"])), ["conv:k", "conv:t"]);
        // U+0130 lower-cases to "i" + U+0307: "istanbul" is not in the first chat in JS either; "stanbul" is.
        assert_eq!(keys(idx.candidates(&["istanbul"])), ["conv:t"]);
        assert_eq!(keys(idx.candidates(&["stanbul"])), ["conv:i", "conv:t"]);
        assert_eq!(keys(idx.candidates(&["zmi"])), ["conv:i"]);
        assert_eq!(keys(idx.candidates(&["izmir"])), NONE);
        // ASCII next to non-ASCII is found case-insensitively; non-ASCII letters never turn into ASCII ones.
        assert_eq!(keys(idx.candidates(&["hello"])), ["conv:m"]);
        assert_eq!(keys(idx.candidates(&["trasse"])), ["conv:m"]);
        assert_eq!(keys(idx.candidates(&["nicode"])), NONE);
        assert_eq!(keys(idx.candidates(&["unicode"])), NONE);
        assert_eq!(keys(idx.candidates(&["abc"])), NONE);
        assert_eq!(keys(idx.candidates(&["naive"])), NONE);
    }

    #[test]
    fn long_chats_are_indexed_in_full_and_only_an_oversize_body_falls_to_js() {
        // ~200 KiB of message text over 4000 turns with the term in the very last one, beside 300 KiB of tool output.
        let said: Vec<String> = (0..4000)
            .map(|i| {
                format!(
                    "turn {i}: an ordinary question about topic {}",
                    (i * 7919) % 4001
                )
            })
            .chain(["and finally the zyzzyva".to_string()])
            .collect();
        let items: Vec<_> = said
            .iter()
            .map(|t| serde_json::json!({ "kind": "user", "text": t }))
            .chain([
                serde_json::json!({ "kind": "tool", "output": "quokka ".repeat(300 * 1024 / 7) }),
            ])
            .collect();
        let long = serde_json::json!({ "id": "c", "items": items }).to_string();
        let projected = body(&long).unwrap().len();
        assert!(
            (150 << 10..MAX_BODY_BYTES).contains(&projected),
            "{projected}"
        );
        // One byte over the body limit: nothing of it is indexed and it is always a candidate.
        let over = user(&"zebra ".repeat(MAX_BODY_BYTES / 6 + 1));
        let idx = index(&[
            ("conv:long", long),
            ("conv:over", over),
            ("conv:small", user("zyzzyva too")),
        ]);
        assert_eq!(idx.status(), Ok(3));
        assert_eq!(
            keys(idx.candidates(&["zyzzyva"])),
            ["conv:long", "conv:over", "conv:small"]
        );
        assert_eq!(keys(idx.candidates(&["topic"])), ["conv:long", "conv:over"]);
        assert_eq!(
            keys(idx.candidates(&["turn", "3999:"])),
            ["conv:long", "conv:over"]
        );
        assert_eq!(keys(idx.candidates(&["quokka"])), ["conv:over"]);
        assert_eq!(keys(idx.candidates(&["zebra"])), ["conv:over"]);
        let verify: Vec<bool> = dump(&idx).into_iter().map(|r| r.1).collect();
        assert_eq!(verify, [false, true, false]);
    }

    #[test]
    fn budgets_count_stored_bytes_and_the_page_cap_still_holds() {
        // Stored size, not projected size: a chat that is mostly tool output still spends the input budget.
        let big = serde_json::json!({ "id": "c", "items": [{ "kind": "tool", "output": "x".repeat(4096) }] }).to_string();
        let rows = [("conv:a", user("alpha")), ("conv:big", big)];
        let row = DocsLimits {
            max_row_bytes: 2048,
            ..DocsLimits::default()
        };
        assert_eq!(index_with(&rows, row).status(), Err(Fallback::InputBudget));
        let input = DocsLimits {
            max_input_bytes: 2048,
            ..DocsLimits::default()
        };
        assert_eq!(
            index_with(&rows, input).status(),
            Err(Fallback::InputBudget)
        );
        let count = DocsLimits {
            max_rows: 1,
            ..DocsLimits::default()
        };
        assert_eq!(index_with(&rows, count).status(), Err(Fallback::RowBudget));
        assert_eq!(index_with(&rows, DocsLimits::default()).status(), Ok(2));
        // The in-memory database cap is the same hard stop as for Notes.
        let texts: Vec<(String, String)> = (0..64)
            .map(|i| {
                let said: String = (0..2000)
                    .map(|j| format!("w{:x} ", (i * 2000 + j) * 2654435761u64 % 99991))
                    .collect();
                (format!("conv:{i:02}"), user(&said))
            })
            .collect();
        let rows: Vec<(&str, String)> =
            texts.iter().map(|(k, j)| (k.as_str(), j.clone())).collect();
        let pages = DocsLimits {
            max_db_bytes: 256 << 10,
            ..DocsLimits::default()
        };
        let idx = index_with(&rows, pages);
        assert_eq!(idx.status(), Err(Fallback::MemoryBudget));
        assert_eq!(
            idx.candidates(&["alpha"]),
            DocsAnswer::Fallback(Fallback::MemoryBudget)
        );
    }

    type Live = std::collections::BTreeMap<&'static str, String>;

    fn rows(live: &Live) -> Vec<(&'static str, String)> {
        live.iter().map(|(k, j)| (*k, j.clone())).collect()
    }

    /// The repaired index is, key by key and answer by answer, the one a fresh build of `live` gives.
    fn same(idx: &DocsIndex, live: &Live) {
        let rebuilt = index(&rows(live));
        assert_eq!(idx.status(), rebuilt.status());
        assert_eq!(dump(idx), dump(&rebuilt));
        for t in [
            "alpha",
            "beta",
            "gamma",
            "delta",
            "omega",
            "reply",
            "needle",
            "tooloutput",
            "absent",
        ] {
            assert_eq!(idx.candidates(&[t]), rebuilt.candidates(&[t]), "term {t:?}");
        }
    }

    #[test]
    fn updates_and_deletes_repair_to_what_a_rebuild_gives() {
        let mut live: Live = [
            ("conv:a", chat(&["alpha one"], &["reply alpha"])),
            ("conv:b", chat(&["beta two"], &[])),
            ("conv:c", chat(&["gamma three"], &[])),
        ]
        .into();
        let mut idx = index(&rows(&live));
        // A reply is added to one chat, one chat is deleted, one is new, one turns unreadable.
        live.insert(
            "conv:a",
            chat(&["alpha one"], &["reply alpha", "then omega"]),
        );
        live.remove("conv:b");
        live.insert("conv:d", chat(&["delta four"], &[]));
        live.insert(
            "conv:c",
            r#"{"id":"c","items":[{"kind":"user","text":"gamma","text":"needle"}]}"#.to_string(),
        );
        let changed = idx.apply(|sink| {
            sink.put("conv:a", &live["conv:a"]).ok();
            sink.delete("conv:b").ok();
            sink.delete("conv:never").ok();
            sink.put("conv:d", &live["conv:d"]).ok();
            sink.put("conv:c", &live["conv:c"]).ok();
            Ok::<(), Infallible>(())
        });
        assert_eq!(changed, Ok(3));
        assert_eq!(keys(idx.candidates(&["omega"])), ["conv:a", "conv:c"]);
        assert_eq!(keys(idx.candidates(&["beta"])), ["conv:c"]);
        assert_eq!(keys(idx.candidates(&["delta"])), ["conv:c", "conv:d"]);
        same(&idx, &live);
        // The unreadable chat is saved again in a readable shape with its text edited: the old words are gone.
        live.insert("conv:c", chat(&["epsilon five"], &[]));
        live.insert("conv:a", chat(&["alpha one"], &["rewritten"]));
        let changed = idx.apply(|sink| {
            sink.put("conv:c", &live["conv:c"]).ok();
            sink.put("conv:a", &live["conv:a"]).ok();
            Ok::<(), Infallible>(())
        });
        assert_eq!(changed, Ok(3));
        assert_eq!(keys(idx.candidates(&["omega"])), NONE);
        assert_eq!(keys(idx.candidates(&["reply"])), NONE);
        assert_eq!(keys(idx.candidates(&["gamma"])), NONE);
        assert_eq!(keys(idx.candidates(&["epsilon"])), ["conv:c"]);
        assert_eq!(keys(idx.candidates(&["rewritten"])), ["conv:a"]);
        same(&idx, &live);
    }

    // ---- signatures: superset, repair and scale ----

    fn lcg(seed: &mut u64) -> usize {
        *seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (*seed >> 33) as usize
    }

    /// `(key, sig)` of every row, for comparing a repaired index with a rebuilt one.
    fn sigs(idx: &DocsIndex) -> Vec<(String, Option<Vec<u8>>)> {
        let conn = &idx.state.as_ref().unwrap().conn;
        conn.prepare("SELECT key, sig FROM docs ORDER BY key")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    /// The JS rule over the message texts (ASCII-only fixtures and the two ASCII-producing code points, whose Rust
    /// and JS lower cases agree).
    fn js_holds(said: &[String], replied: &[String], term: &str) -> bool {
        said.iter()
            .chain(replied)
            .map(|t| t.to_lowercase())
            .collect::<Vec<_>>()
            .join("\n")
            .contains(term)
    }

    /// Keys of `idx` must include every key of `truth` and every `always` key; returns the false candidates.
    fn superset(idx: &DocsIndex, term: &str, truth: &[String], always: &[&str]) -> usize {
        let got = match idx.candidates(&[term]) {
            DocsAnswer::Keys(k) => k,
            other => panic!("{term:?}: {other:?}"),
        };
        let mut sorted = got.clone();
        sorted.sort_unstable();
        assert_eq!(got, sorted, "{term:?}: key order");
        for k in truth
            .iter()
            .map(String::as_str)
            .chain(always.iter().copied())
        {
            assert!(got.iter().any(|g| g == k), "{term:?}: missed {k}");
        }
        got.len()
            - truth.len()
            - always
                .iter()
                .filter(|a| !truth.iter().any(|t| t == *a))
                .count()
    }

    const VOCAB: [&str; 24] = [
        "ab",
        "cat",
        "Lisbon",
        "PARSER",
        "refactor",
        "c++",
        "foo.bar()",
        "a-b_c",
        "\"quoted\"",
        "x[0]!",
        "50%",
        "e-mail@host.io",
        "KeLvIn",
        "\u{212A}elvin",
        "\u{0130}stanbul",
        "na\u{ef}ve",
        "zyzzyva",
        "pneumonoultra",
        "MiXeD-CaSe",
        "::path::to",
        "it's",
        "$HOME/.cfg",
        "rare_needle_42",
        "the",
    ];

    fn random_text(seed: &mut u64, words: usize) -> String {
        (0..words)
            .map(|_| VOCAB[lcg(seed) % VOCAB.len()])
            .collect::<Vec<_>>()
            .join(if lcg(seed).is_multiple_of(4) {
                "  "
            } else {
                " "
            })
    }

    #[test]
    fn signature_candidates_are_a_superset_of_the_js_rule() {
        let mut seed = 42;
        let mut chats = Vec::new();
        for i in 0..240 {
            let n = [0, 1, 3, 12][i % 4];
            let words = [2, 9, 40, 400][(i / 4) % 4];
            let said: Vec<String> = (0..n).map(|_| random_text(&mut seed, words)).collect();
            let replied: Vec<String> = (0..n / 2 + 1)
                .map(|_| random_text(&mut seed, words))
                .collect();
            chats.push((format!("conv:{i:03}"), said, replied));
        }
        let jsons: Vec<(&str, String)> = chats
            .iter()
            .map(|(k, s, r)| {
                let s: Vec<&str> = s.iter().map(String::as_str).collect();
                let r: Vec<&str> = r.iter().map(String::as_str).collect();
                (k.as_str(), chat(&s, &r))
            })
            .chain([
                (
                    "conv:x-dup",
                    r#"{"id":"c","items":[{"kind":"user","text":"a","text":"zyzzyva"}]}"#
                        .to_string(),
                ),
                (
                    "conv:x-long",
                    user(&"zebra ".repeat(MAX_BODY_BYTES / 6 + 1)),
                ),
            ])
            .collect();
        let idx = index(&jsons);
        assert_eq!(idx.status(), Ok(242));
        let always = ["conv:x-dup", "conv:x-long"];
        // Every word of the vocabulary, every 3..=8-byte slice of it, words joined across a space (never in one
        // text), and terms that occur nowhere.
        let mut terms: Vec<String> = Vec::new();
        for w in VOCAB {
            let w = w.to_lowercase();
            if !w.is_ascii() {
                continue;
            }
            for n in 3..=w.len().min(8) {
                for at in 0..=w.len() - n {
                    terms.push(w[at..at + n].to_string());
                }
            }
            terms.push(w);
        }
        terms.extend(
            [
                "kelvin",
                "stanbul",
                "lisbonparser",
                "cat\"quoted",
                "zzzq",
                "qqq",
                "toolinput",
                "titleword",
            ]
            .map(String::from),
        );
        let (mut checked, mut false_candidates, mut negatives) = (0, 0, 0);
        for term in &terms {
            if pick_term(&[term]).is_none() {
                continue;
            }
            let truth: Vec<String> = chats
                .iter()
                .filter(|(_, s, r)| js_holds(s, r, term))
                .map(|(k, _, _)| k.clone())
                .collect();
            false_candidates += superset(&idx, term, &truth, &always);
            negatives += chats.len() - truth.len();
            checked += 1;
        }
        assert!(checked > 150, "{checked}");
        // Lossy, but not useless: across all checked terms, few non-matching chats come back.
        assert!(
            false_candidates * 20 < negatives,
            "{false_candidates} false of {negatives}"
        );
        // Upper case in the query folds like the index.
        assert_eq!(idx.candidates(&["ZYZZYVA"]), idx.candidates(&["zyzzyva"]));
    }

    #[test]
    fn tokens_only_in_excluded_fields_never_make_a_chat_a_candidate() {
        // 300 varied chats whose tool traffic, reasoning, title and attachments hold tokens their messages never do.
        let mut seed = 9;
        let rows: Vec<(String, String)> = (0..300)
            .map(|i| {
                let said = random_text(&mut seed, 60);
                let json = serde_json::json!({
                    "id": "c", "title": "titleonlytoken",
                    "items": [
                        { "kind": "user", "text": said, "attachments": [{ "name": "attachonlytoken.png" }] },
                        { "kind": "tool", "input": { "q": "toolinputonly" }, "output": format!("tooloutputonly {i}") },
                    ],
                    "history": [{ "role": "assistant", "content": [
                        { "type": "thinking", "text": "reasoningonlytoken" },
                        { "type": "tool_result", "content": [{ "type": "text", "text": "nestedresultonly" }] },
                        { "type": "text", "text": random_text(&mut seed, 60) },
                    ]}],
                });
                (format!("conv:{i:03}"), json.to_string())
            })
            .collect();
        let rows: Vec<(&str, String)> = rows.iter().map(|(k, j)| (k.as_str(), j.clone())).collect();
        let idx = index(&rows);
        assert_eq!(idx.status(), Ok(300));
        for token in [
            "titleonlytoken",
            "attachonlytoken",
            "toolinputonly",
            "tooloutputonly",
            "reasoningonlytoken",
            "nestedresultonly",
        ] {
            assert_eq!(keys(idx.candidates(&[token])), NONE, "{token}");
        }
    }

    #[test]
    fn replacements_deletes_and_oversize_bodies_repair_like_a_rebuild() {
        let keys_pool = ["conv:a", "conv:b", "conv:c", "conv:d", "conv:e", "conv:f"];
        let mut seed = 5;
        let mut live: Live = Live::new();
        let mut texts: std::collections::BTreeMap<&str, (Vec<String>, Vec<String>)> =
            Default::default();
        let mut idx = index(&[]);
        for round in 0..40 {
            let mut batch: Vec<(&str, Option<String>)> = Vec::new();
            for _ in 0..1 + lcg(&mut seed) % 4 {
                let k = keys_pool[lcg(&mut seed) % keys_pool.len()];
                let json = match lcg(&mut seed) % 6 {
                    0 => None,                                                 // delete
                    1 => Some(user(&"zebra ".repeat(MAX_BODY_BYTES / 6 + 1))), // oversize: always a candidate
                    2 => Some(
                        r#"{"id":"c","items":[{"kind":"user","text":"x","text":"y"}]}"#.to_string(),
                    ),
                    _ => {
                        let (ns, nr) = (1 + lcg(&mut seed) % 30, 1 + lcg(&mut seed) % 30);
                        let s = vec![random_text(&mut seed, ns)];
                        let r = vec![random_text(&mut seed, nr)];
                        let j = chat(&[&s[0]], &[&r[0]]);
                        texts.insert(k, (s, r));
                        batch.push((k, Some(j)));
                        continue;
                    }
                };
                texts.remove(k);
                batch.push((k, json));
            }
            for (k, j) in &batch {
                match j {
                    Some(j) => live.insert(k, j.clone()),
                    None => live.remove(k),
                };
            }
            let applied = idx.apply(|sink| {
                for (k, j) in &batch {
                    match j {
                        Some(j) => sink.put(k, j)?,
                        None => sink.delete(k)?,
                    }
                }
                Ok::<(), Fallback>(())
            });
            assert_eq!(applied, Ok(live.len()), "round {round}");
            let rebuilt = index(&rows(&live));
            assert_eq!(dump(&idx), dump(&rebuilt), "round {round}");
            assert_eq!(sigs(&idx), sigs(&rebuilt), "round {round}");
            // Rows without a readable body (oversize, duplicate key) have no signature and are always candidates.
            let always: Vec<&str> = live
                .keys()
                .copied()
                .filter(|k| !texts.contains_key(k))
                .collect();
            for (k, sig) in sigs(&idx) {
                assert_eq!(
                    sig.is_none(),
                    always.contains(&k.as_str()),
                    "round {round} {k}"
                );
            }
            for term in ["lisbon", "cat", "zyzzyva", "foo.bar()", "absent", "zebra"] {
                let truth: Vec<String> = texts
                    .iter()
                    .filter(|(_, (s, r))| js_holds(s, r, term))
                    .map(|(k, _)| k.to_string())
                    .collect();
                superset(&idx, term, &truth, &always);
                assert_eq!(idx.candidates(&[term]), rebuilt.candidates(&[term]));
            }
        }
        // A batch that fails part-way leaves nothing queryable, and its failure is sticky inside the batch.
        let tiny = DocsLimits {
            max_db_bytes: 256 << 10,
            ..DocsLimits::default()
        };
        let mut small = index_with(&[("conv:a", user("alpha"))], tiny);
        assert_eq!(small.status(), Ok(1));
        let mut seed = 77;
        let failed = small.apply(|sink| {
            let mut first = None;
            for i in 0..200 {
                // Random letters: a varied chat whose signature keeps its full lanes.
                let said: String = (0..20_000)
                    .map(|j| {
                        if j % 7 == 6 {
                            ' '
                        } else {
                            (b'a' + (lcg(&mut seed) % 26) as u8) as char
                        }
                    })
                    .collect();
                if let Err(f) = sink.put(&format!("conv:{i:03}"), &user(&said)) {
                    first.get_or_insert(f);
                    assert_eq!(sink.put("conv:z", &user("alpha")), Err(f));
                    assert_eq!(sink.delete("conv:a"), Err(f));
                }
            }
            assert_eq!(first, Some(Fallback::MemoryBudget));
            Ok::<(), Infallible>(())
        });
        assert_eq!(failed, Err(Fallback::MemoryBudget));
        assert_eq!(
            small.candidates(&["alpha"]),
            DocsAnswer::Fallback(Fallback::MemoryBudget)
        );
    }

    /// Release-ish bound on the real shape: 1,500 chats x 40 turns of varied dictionary text (~44 MB of projected
    /// text), built under the store's Agent limits. Prints true vs candidate counts and timings.
    /// `cargo test -p mini-store --release --lib agent_signature_scale -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn agent_signature_scale_1500x40_varied() {
        use std::time::{Duration, Instant};
        let dictionary = std::fs::read_to_string("/usr/share/dict/words").unwrap_or_default();
        let mut words: Vec<String> = dictionary
            .lines()
            .filter(|w| (3..=12).contains(&w.len()) && w.bytes().all(|b| b.is_ascii_lowercase()))
            .map(String::from)
            .collect();
        if words.len() < 2000 {
            // No system dictionary: a deterministic pseudo-dictionary of the same shape.
            let mut seed = 11;
            words = (0..200_000)
                .map(|_| {
                    (0..3 + lcg(&mut seed) % 10)
                        .map(|_| (b'a' + (lcg(&mut seed) % 26) as u8) as char)
                        .collect()
                })
                .collect();
        }
        let (chats, turns, words_per_turn) = (1500, 40, 75);
        let mut seed = 1_729;
        let mut texts: Vec<Vec<String>> = Vec::with_capacity(chats);
        let mut rows: Vec<(String, String)> = Vec::with_capacity(chats);
        let mut projected = 0;
        for c in 0..chats {
            let mut said = Vec::new();
            let mut replied = Vec::new();
            for t in 0..turns {
                let mut text: String = (0..words_per_turn)
                    .map(|_| words[lcg(&mut seed) % words.len()].as_str())
                    .collect::<Vec<_>>()
                    .join(" ");
                if c % 397 == 11 && t == turns - 1 {
                    text.push_str(" Rosetta_Candidate crossover[]! KELVINprobek");
                }
                // Even turns are typed (`items`), odd turns are replies (`history` text blocks).
                if t % 2 == 0 {
                    said.push(text)
                } else {
                    replied.push(text)
                }
            }
            let (s, r): (Vec<&str>, Vec<&str>) = (
                said.iter().map(String::as_str).collect(),
                replied.iter().map(String::as_str).collect(),
            );
            let all: Vec<String> = s.iter().chain(&r).map(|t| t.to_string()).collect();
            projected += all.iter().map(|t| t.len() + 1).sum::<usize>();
            rows.push((format!("conv:{c:05}"), chat(&s, &r)));
            texts.push(all);
        }
        let stored: usize = rows.iter().map(|(k, j)| k.len() + j.len()).sum();
        let lim = DocsLimits {
            max_db_bytes: 16 << 20,
            max_input_bytes: 128 << 20,
            ..DocsLimits::default()
        };
        let start = Instant::now();
        let mut idx = DocsIndex::build_profile(Profile::AgentChats, lim, |sink| {
            for (k, j) in &rows {
                sink.put(k, j)?;
            }
            Ok::<(), Fallback>(())
        });
        let build = start.elapsed();
        assert_eq!(idx.status(), Ok(chats));
        let db = idx.db_bytes().unwrap();
        let sig_bytes: i64 = idx
            .state
            .as_ref()
            .unwrap()
            .conn
            .query_row("SELECT sum(length(sig)) FROM docs", [], |r| r.get(0))
            .unwrap();
        println!(
            "built {chats} chats ({stored} B stored, {projected} B projected) in {:.1} ms; db {db} B (cap {}), signatures {sig_bytes} B",
            build.as_secs_f64() * 1e3,
            16 << 20
        );
        assert!(db <= 16 << 20);
        assert!(build < Duration::from_secs(10), "{build:?}");
        let queries = [
            "rosetta_candidate",
            "candidate",
            "rose",
            "crossover[]!",
            "kelvinprobek",
            "project",
            "cell",
            "function",
            "instrument",
            "translation",
            "infrastructure",
            "toolinput",
            "tooloutput",
            "titleword",
            "reasoningtext",
            "zyzzyva",
            "abc",
            "qxz",
        ];
        for term in queries {
            let truth: Vec<String> = texts
                .iter()
                .enumerate()
                .filter(|(_, t)| t.iter().any(|x| x.to_lowercase().contains(term)))
                .map(|(c, _)| format!("conv:{c:05}"))
                .collect();
            idx.limits.max_candidates = usize::MAX - 1;
            let uncapped = superset(&idx, term, &truth, &[]) + truth.len();
            idx.limits.max_candidates = 500;
            let mut samples: Vec<Duration> = (0..60)
                .map(|_| {
                    let t = Instant::now();
                    std::hint::black_box(idx.candidates(&[term]));
                    t.elapsed()
                })
                .collect();
            samples.sort_unstable();
            let answer = match idx.candidates(&[term]) {
                DocsAnswer::Keys(k) => format!("{} keys", k.len()),
                DocsAnswer::Fallback(f) => format!("{f:?}"),
            };
            println!(
                "{term:>18}: {:>4} true / {uncapped:>4} candidates -> {answer}; p50 {:>6} us, p95 {:>6} us",
                truth.len(),
                samples[30].as_micros(),
                samples[56].as_micros(),
            );
            assert!(
                samples[56] < Duration::from_millis(100),
                "{term}: {:?}",
                samples[56]
            );
        }
    }
}

#[test]
fn a_facet_is_kept_exactly_or_the_row_is_not_trusted() {
    use mini_contract::{DocumentFacet, DocumentOrder};
    let row = |key: &str, kind: &str| {
        let kind = if kind.is_empty() {
            String::new()
        } else {
            format!(r#","kind":{kind}"#)
        };
        Ok::<_, Infallible>((
            key.to_string(),
            format!(r#"{{"text":"shared words","pinned":false,"updatedAt":1{kind}}}"#),
        ))
    };
    let long = format!("\"{}\"", "k".repeat(65));
    let plain = [
        row("note:absent", ""),
        row("note:clip", r#""clip""#),
        row("note:empty", r#""""#),
        row("note:long", &long),
        row("note:null", "null"),
        row("note:number", "7"),
        row("note:object", r#"{"is":"clip"}"#),
        row("note:unicode", r#""café""#),
    ];
    let index = DocsIndex::build_rows(plain, &NOTES_FIELDS, DocsLimits::default());
    let is = |kind: &str| DocumentFacet::Is(kind.into());
    let listed = |index: &DocsIndex, facet: &DocumentFacet| {
        let page = index.list(DocumentOrder::Updated, 20, Some(facet)).unwrap();
        assert_eq!(page.total, page.rows.len());
        let keys: Vec<_> = page.rows.into_iter().map(|row| row.key).collect();
        keys.join(" ")
    };
    assert_eq!(listed(&index, &is("clip")), "note:clip");
    assert_eq!(listed(&index, &is("café")), "note:unicode");
    assert_eq!(listed(&index, &is("is")), "");
    // Everything that is not a string a filter could name counts as having no facet, as `kindOf` reads it.
    assert_eq!(
        listed(
            &index,
            &DocumentFacet::Not(vec!["clip".into(), "café".into()])
        ),
        "note:absent note:empty note:long note:null note:number note:object"
    );
    assert_eq!(
        index.candidates_within(&["shared"], Some(&is("clip"))),
        DocsAnswer::Keys(vec!["note:clip".into()])
    );

    // An escaped or duplicated facet could decode differently in JS: the row is always a candidate and the list,
    // which cannot rank it, falls back.
    for kind in [
        r#""cl\u0069p""#,
        r#""clip\u0000""#,
        r#""a\ud800""#,
        r#""clip","kind":"recipe""#,
    ] {
        let rows = [
            row("note:clip", r#""clip""#),
            row("note:odd", kind),
            row("note:plain", ""),
        ];
        let index = DocsIndex::build_rows(rows, &NOTES_FIELDS, DocsLimits::default());
        assert_eq!(
            index.list(DocumentOrder::Updated, 20, Some(&is("clip"))),
            Err(Fallback::MetadataUnusable),
            "{kind}"
        );
        for (facet, keys) in [
            (is("clip"), vec!["note:clip", "note:odd"]),
            (is("recipe"), vec!["note:odd"]),
            (
                DocumentFacet::Not(vec!["clip".into()]),
                vec!["note:odd", "note:plain"],
            ),
        ] {
            let keys = keys.into_iter().map(String::from).collect();
            assert_eq!(
                index.candidates_within(&["shared"], Some(&facet)),
                DocsAnswer::Keys(keys),
                "{kind}"
            );
        }
    }
}

#[test]
fn a_repair_replaces_and_clears_a_rows_facet() {
    use mini_contract::{DocumentFacet, DocumentOrder};
    let note =
        |kind: &str| format!(r#"{{"text":"shared words","pinned":false,"updatedAt":1{kind}}}"#);
    let rows = [Ok::<_, Infallible>((
        "note:a".to_string(),
        note(r#","kind":"clip""#),
    ))];
    let mut index = DocsIndex::build_rows(rows, &NOTES_FIELDS, DocsLimits::default());
    let clips = |index: &DocsIndex| {
        index
            .list(
                DocumentOrder::Updated,
                5,
                Some(&DocumentFacet::Is("clip".into())),
            )
            .unwrap()
            .total
    };
    assert_eq!(clips(&index), 1);
    let put = |json: String| {
        [Ok::<_, Infallible>(DocChange::Put {
            key: "note:a".into(),
            json,
        })]
    };
    index.apply_changes(put(note(""))).unwrap();
    assert_eq!(clips(&index), 0);
    index.apply_changes(put(note(r#","kind":"clip""#))).unwrap();
    assert_eq!(clips(&index), 1);
    index.apply_changes(put("not json".into())).unwrap();
    assert_eq!(
        index.candidates_within(&["shared"], Some(&DocumentFacet::Is("recipe".into()))),
        DocsAnswer::Keys(vec!["note:a".into()])
    );
}
