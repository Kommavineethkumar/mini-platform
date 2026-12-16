//! The example commands in the agent skill, run through the real binary: if the CLI changes under it, this fails.

use std::process::Command;

const SKILL: &str = include_str!("../../../../developer/skills/mini-app/SKILL.md");

/// The skill's `mini app <sub> ...` examples, as argument lists, in the order they are written.
fn examples(sub: &str) -> Vec<Vec<String>> {
    SKILL
        .lines()
        .flat_map(|l| {
            l.split('`')
                .skip(1)
                .step_by(2)
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .filter(|c| c.starts_with(&format!("mini app {sub} ")))
        .map(|c| c.split_whitespace().skip(1).map(str::to_string).collect())
        .collect()
}

fn mini(dir: &std::path::Path, args: &[String]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_mini"))
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap()
}

#[test]
fn the_skills_new_and_check_examples_run_for_every_kind() {
    let new = examples("new");
    assert!(!new.is_empty(), "SKILL.md shows no `mini app new` example");
    assert!(
        examples("check")
            .iter()
            .any(|c| c.iter().any(|a| a == "<folder>")),
        "SKILL.md shows no `mini app check <folder>` example"
    );
    for kind in ["app", "service", "plugin", "pack", "extension"] {
        let dir = tempfile::tempdir().unwrap();
        let name = format!("demo-{kind}");
        let mut args: Vec<String> = new[0]
            .iter()
            .map(|a| a.replace("<name>", &name).replace("<kind>", kind))
            .collect();
        if matches!(kind, "plugin" | "pack") {
            args.extend(["--for".into(), "dev.mini.editor".into()]);
        }
        let out = mini(dir.path(), &args);
        assert!(
            out.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        for check in examples("check")
            .iter()
            .filter(|c| c.iter().any(|a| a == "<folder>"))
        {
            let args: Vec<String> = check.iter().map(|a| a.replace("<folder>", &name)).collect();
            let out = mini(dir.path(), &args);
            assert!(
                out.status.success(),
                "{args:?}: {}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
        }
    }
}
