//! "Search this project" (Prompt 24): one project's shared task titles, published notes and shared Browser research
//! packets, read live from the records that already hold them. There is no index and nothing is copied: every call
//! re-checks that the caller can still view the project, and only what the project's members already see comes back.
//!
//! - Tasks: titles of tasks on the project's board (`ReadTasks` on the project). Task notes are left out.
//! - Notes and research packets: live `org`-visibility snapshots scoped to the project (kind `note` / `report`).
//!   `link` snapshots (reachable only by their secret link) and other projects' or workspace-only snapshots never
//!   appear, not even for their creator or an org admin.
//! - Snapshots never change, so a revision is a new snapshot. Within the project, snapshots of one kind with the same
//!   base title form a chain: the newest (the highest packet revision) is current and the others are marked
//!   `historical` with `supersededBy` naming the current one.
use super::orgs::find_project;
use super::snapshots::live as is_live;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

/// Most results returned per call.
pub const MAX_RESULTS: usize = 100;
const MAX_QUERY_CHARS: usize = 200;
const SNIPPET_CHARS: usize = 160;

#[derive(Debug, Default, Deserialize)]
pub struct ProjectSearchQ {
    #[serde(default)]
    pub q: Option<String>,
}

/// One matched source, before it is turned into JSON.
struct Hit {
    source: &'static str,
    id: String,
    title: String,
    snippet: String,
    at: i64,
    by: Option<Value>,
    revision: Option<i64>,
    superseded_by: Option<String>,
}

/// `GET /projects/{p}/search?q=`: what the caller can find in this one project, newest first.
pub fn search(
    tx: &mut dyn Tx,
    user: &User,
    project_id: &str,
    q: &ProjectSearchQ,
) -> MiniResult<Value> {
    let project = find_project(tx, project_id)?;
    // Re-checked on every call: a revoked membership stops results at once (and hides that the project exists).
    perm::require(
        tx,
        user,
        Perm::ViewProject,
        &Target::Project(project.id.clone()),
    )?;
    let query = q.q.as_deref().unwrap_or("").trim().to_string();
    if query.chars().count() > MAX_QUERY_CHARS || query.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid("q must be at most 200 characters."));
    }
    let needle = query.to_lowercase();
    let workspace = tx
        .workspace_by_id(&project.workspace_id)?
        .map(|w| w.name)
        .unwrap_or_default();

    let mut hits: Vec<Hit> = Vec::new();
    if perm::can(
        tx,
        user,
        Perm::ReadTasks,
        &Target::Project(project.id.clone()),
    )? {
        for t in tx.tasks_for_project(&project.id)? {
            if t.project_id.as_deref() == Some(project.id.as_str()) && contains(&t.title, &needle) {
                hits.push(Hit {
                    source: "task",
                    id: t.id,
                    title: t.title,
                    snippet: String::new(),
                    at: t.updated_at,
                    by: None,
                    revision: None,
                    superseded_by: None,
                });
            }
        }
    }
    hits.extend(snapshot_hits(tx, &project, &needle)?);
    // Newest first. Two items written in the same millisecond tie on `at`; ids are time-ordered, so the later id is
    // the later item - the same rule the revision chain uses to pick a head (`snapshot_hits`).
    hits.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| b.id.cmp(&a.id)));
    let total = hits.len();
    hits.truncate(MAX_RESULTS);
    let results: Vec<Value> = hits
        .into_iter()
        .map(|h| {
            json!({
                "source": h.source, "id": h.id, "title": h.title, "snippet": h.snippet, "updatedAt": h.at,
                "createdBy": h.by, "revision": h.revision,
                "historical": h.superseded_by.is_some(), "supersededBy": h.superseded_by,
                "projectId": project.id, "projectName": project.name,
            })
        })
        .collect();
    Ok(json!({
        "project": {"id": project.id, "name": project.name, "workspaceId": project.workspace_id, "workspaceName": workspace},
        "query": query, "results": results, "total": total, "truncated": total > MAX_RESULTS,
    }))
}

/// The project's shared notes and packets that match, each marked current or historical.
fn snapshot_hits(tx: &mut dyn Tx, project: &Project, needle: &str) -> MiniResult<Vec<Hit>> {
    let now = now_ms();
    let shared: Vec<SnapshotRow> = tx
        .snapshots_for_project_search(&project.org_id, &project.id)?
        .into_iter()
        .filter(|s| {
            s.project_id.as_deref() == Some(project.id.as_str())
                && s.visibility == "org"
                && matches!(s.kind.as_str(), "note" | "report")
                && is_live(s, now)
        })
        .collect();
    // Machine-typed JSON notes (an evidence review, say) are records for an app to read, not text for
    // people: they never become results and never take part in a revision chain.
    let (shared, parsed): (Vec<SnapshotRow>, Vec<Parsed>) = shared
        .into_iter()
        .filter_map(|s| parse(&s).map(|p| (s, p)))
        .unzip();
    // Chains of revisions, over everything shared (not only what matched), so an old match still names its successor.
    let mut current: HashMap<(String, String), usize> = HashMap::new();
    for (i, p) in parsed.iter().enumerate() {
        let key = (p.source.to_string(), p.base.to_lowercase());
        let newer = match current.get(&key) {
            None => true,
            Some(&j) => {
                (p.revision, shared[i].created_at, &shared[i].id)
                    > (parsed[j].revision, shared[j].created_at, &shared[j].id)
            }
        };
        if newer {
            current.insert(key, i);
        }
    }
    let mut out = Vec::new();
    let mut authors: HashMap<String, Value> = HashMap::new();
    for (i, (s, p)) in shared.iter().zip(&parsed).enumerate() {
        if !p.haystack.iter().any(|h| contains(h, needle)) {
            continue;
        }
        let head = current[&(p.source.to_string(), p.base.to_lowercase())];
        let created_by = if let Some(by) = authors.get(&s.created_by) {
            by.clone()
        } else {
            let by = match tx.user_by_id(&s.created_by)? {
                Some(u) => json!({"id": u.id, "name": u.name}),
                None => json!({"id": s.created_by, "name": "Unknown"}),
            };
            authors.insert(s.created_by.clone(), by.clone());
            by
        };
        out.push(Hit {
            source: p.source,
            id: s.id.clone(),
            title: s.title.clone(),
            snippet: snippet(&p.text, needle),
            at: s.created_at,
            by: Some(created_by),
            revision: (p.source == "packet").then_some(p.revision),
            superseded_by: (head != i).then(|| shared[head].id.clone()),
        });
    }
    Ok(out)
}

struct Parsed {
    source: &'static str,
    /// The title without a packet's " (vN)" suffix: what a revision chain shares.
    base: String,
    revision: i64,
    /// Plain text a result is matched on and quoted from.
    text: String,
    haystack: Vec<String>,
}

/// How a shared snapshot is searched, or `None` when it is a machine-typed JSON record: content that
/// parses as an object with a `type` this search does not deliberately render. The only typed content
/// rendered is a research packet shared as a report.
fn parse(s: &SnapshotRow) -> Option<Parsed> {
    if let Ok(v) = serde_json::from_str::<Value>(s.content.trim()) {
        if v.as_object().is_some_and(|o| o.contains_key("type")) {
            if s.kind == "report" && v["type"] == "research-packet" {
                let entries = v["entries"].as_array().cloned().unwrap_or_default();
                let mut hay = vec![s.title.clone()];
                let mut lines = Vec::new();
                for e in &entries {
                    let (t, u, n) = (
                        e["title"].as_str().unwrap_or(""),
                        e["url"].as_str().unwrap_or(""),
                        e["note"].as_str().unwrap_or(""),
                    );
                    hay.extend([t.to_string(), u.to_string(), n.to_string()]);
                    lines.push(if n.is_empty() {
                        format!("{t} — {u}")
                    } else {
                        format!("{t} — {u} — {n}")
                    });
                }
                let base = v["title"]
                    .as_str()
                    .map(str::trim)
                    .filter(|t| !t.is_empty())
                    .map(String::from)
                    .unwrap_or_else(|| strip_revision(&s.title));
                let n = entries.len();
                return Some(Parsed {
                    source: "packet",
                    base,
                    revision: v["revision"].as_i64().unwrap_or(1).max(1),
                    text: format!(
                        "{n} page{}: {}",
                        if n == 1 { "" } else { "s" },
                        lines.join("; ")
                    ),
                    haystack: hay,
                });
            }
            return None;
        }
    }
    Some(Parsed {
        source: "note",
        base: s.title.trim().to_string(),
        revision: 1,
        text: s.content.clone(),
        haystack: vec![s.title.clone(), s.content.clone()],
    })
}

/// "Vendor shortlist (v3)" → "Vendor shortlist".
fn strip_revision(title: &str) -> String {
    let t = title.trim();
    if let Some(open) = t.rfind(" (v") {
        let tail = &t[open + 3..];
        if let Some(num) = tail.strip_suffix(')') {
            if !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()) {
                return t[..open].trim().to_string();
            }
        }
    }
    t.to_string()
}

fn contains(hay: &str, needle: &str) -> bool {
    needle.is_empty() || hay.to_lowercase().contains(needle)
}

/// A short single-line excerpt around the first match (the start when nothing matched in the text itself).
fn snippet(text: &str, needle: &str) -> String {
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = flat.chars().collect();
    let lower: Vec<char> = flat.to_lowercase().chars().collect();
    let n: Vec<char> = needle.chars().collect();
    let at = if n.is_empty() || lower.len() != chars.len() {
        None
    } else {
        lower.windows(n.len()).position(|w| w == n.as_slice())
    };
    let start = at.map(|i| i.saturating_sub(SNIPPET_CHARS / 3)).unwrap_or(0);
    let end = (start + SNIPPET_CHARS).min(chars.len());
    let mut s: String = chars[start..end].iter().collect();
    if start > 0 {
        s = format!("…{s}");
    }
    if end < chars.len() {
        s.push('…');
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn revision_suffix_is_stripped_only_when_numeric() {
        assert_eq!(strip_revision("Vendor shortlist (v3)"), "Vendor shortlist");
        assert_eq!(
            strip_revision("Vendor shortlist (vendor)"),
            "Vendor shortlist (vendor)"
        );
        assert_eq!(strip_revision("Plain"), "Plain");
    }

    #[test]
    fn snippet_centres_on_the_match() {
        let text = format!(
            "{} decision: use Postgres {}",
            "x ".repeat(200),
            "y ".repeat(200)
        );
        let s = snippet(&text, "postgres");
        assert!(
            s.contains("use Postgres") && s.starts_with('…') && s.ends_with('…'),
            "{s}"
        );
        assert_eq!(snippet("short", ""), "short");
    }
}
