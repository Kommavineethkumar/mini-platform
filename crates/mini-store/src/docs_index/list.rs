//! Notes lists over the document index's typed metadata. The app rechecks these ranks when it fetches the values.

use super::{limit_plus_one, DocsIndex, Fallback, MAX_FACET_BYTES};
use mini_contract::{DocumentFacet, DocumentList, DocumentListRow, DocumentOrder};
use rusqlite::{params, OptionalExtension};

impl DocsIndex {
    pub(super) fn list(
        &self,
        order: DocumentOrder,
        limit: usize,
        facet: Option<&DocumentFacet>,
    ) -> Result<DocumentList, Fallback> {
        let rows = self.top_documents(order, limit, facet)?;
        let built = self.state.as_ref().map_err(|&error| error)?;
        let (set, wanted) = facet_params(facet)?;
        let pinned = match order {
            DocumentOrder::PinnedOnly => " AND pinned = 1",
            _ => "",
        };
        let count = format!(
            "SELECT count(*) FROM docs WHERE trashed = 0{pinned} AND {}",
            facet_sql(1)
        );
        let total = built
            .conn
            .prepare_cached(&count)
            .and_then(|mut statement| {
                statement.query_row(params![set, wanted], |row| row.get::<_, i64>(0))
            })
            .map_err(|_| Fallback::Unavailable)?;
        let total = usize::try_from(total).map_err(|_| Fallback::Unavailable)?;
        Ok(DocumentList { rows, total })
    }

    /// Returns all ties at the cutoff, ordered by rank and then by key.
    pub(super) fn top_documents(
        &self,
        order: DocumentOrder,
        limit: usize,
        facet: Option<&DocumentFacet>,
    ) -> Result<Vec<DocumentListRow>, Fallback> {
        let built = self.state.as_ref().map_err(|&error| error)?;
        if built.totals.meta_bad > 0 {
            return Err(Fallback::MetadataUnusable);
        }
        if limit == 0 {
            return Ok(Vec::new());
        }

        let (set, wanted) = facet_params(facet)?;
        let (nth, candidates) = statements(order);
        let rank = built
            .conn
            .prepare_cached(&nth)
            .and_then(|mut statement| {
                statement.query_row(
                    params![i64::try_from(limit - 1).unwrap_or(i64::MAX), set, wanted],
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, f64>(1)?)),
                )
            })
            .optional()
            .map_err(|_| Fallback::Unavailable)?
            .unwrap_or((i64::MIN, f64::NEG_INFINITY));
        let mut statement = built
            .conn
            .prepare_cached(&candidates)
            .map_err(|_| Fallback::Unavailable)?;
        let rows = statement
            .query_map(
                params![
                    rank.0,
                    rank.1,
                    limit_plus_one(self.limits.max_candidates),
                    set,
                    wanted
                ],
                |row| {
                    Ok(DocumentListRow {
                        key: row.get(0)?,
                        pinned: row.get(1)?,
                        updated_at: row.get(2)?,
                    })
                },
            )
            .and_then(|rows| rows.collect::<rusqlite::Result<Vec<_>>>())
            .map_err(|_| Fallback::Unavailable)?;
        if rows.len() > self.limits.max_candidates {
            return Err(Fallback::TooManyCandidates);
        }
        Ok(rows)
    }
}

/// The two values [`facet_sql`] binds: the facet's strings as a JSON array (NULL without a facet) and whether a
/// row must be among them (`Is`) or must not (`Not`).
pub(super) fn facet_params(
    facet: Option<&DocumentFacet>,
) -> Result<(Option<String>, bool), Fallback> {
    let (values, wanted) = match facet {
        None => return Ok((None, true)),
        Some(DocumentFacet::Is(value)) => (std::slice::from_ref(value), true),
        Some(DocumentFacet::Not(values)) => (values.as_slice(), false),
    };
    // A stored facet is never longer than `MAX_FACET_BYTES`, so a longer value could not be told from "no value".
    if values.iter().any(|value| value.len() > MAX_FACET_BYTES) {
        return Err(Fallback::BadInput);
    }
    serde_json::to_string(values)
        .map(|set| (Some(set), wanted))
        .map_err(|_| Fallback::BadInput)
}

/// The facet condition on `docs.kind`, binding [`facet_params`] at `?first` and the parameter after it. A row
/// without a facet value (`kind IS NULL`) is in no `Is` set and outside every `Not` set.
pub(super) fn facet_sql(first: usize) -> String {
    format!(
        "(?{first} IS NULL OR (kind IS NOT NULL AND kind IN (SELECT value FROM json_each(?{first}))) = ?{})",
        first + 1
    )
}

fn statements(order: DocumentOrder) -> (String, String) {
    let (nth_facet, facet) = (facet_sql(2), facet_sql(4));
    match order {
        DocumentOrder::PinnedFirst => (
            format!(
                "SELECT pinned, updated FROM docs WHERE trashed = 0 AND {nth_facet}
                 ORDER BY pinned DESC, updated DESC LIMIT 1 OFFSET ?1"
            ),
            format!(
                "SELECT key, pinned, updated FROM docs WHERE trashed = 0
                 AND (pinned > ?1 OR (pinned = ?1 AND updated >= ?2)) AND {facet}
                 ORDER BY pinned DESC, updated DESC, key LIMIT ?3"
            ),
        ),
        DocumentOrder::Updated => (
            format!(
                "SELECT 0, updated FROM docs WHERE trashed = 0 AND {nth_facet}
                 ORDER BY updated DESC LIMIT 1 OFFSET ?1"
            ),
            format!(
                "SELECT key, pinned, updated FROM docs WHERE trashed = 0 AND updated >= ?2
                 AND {facet}
                 ORDER BY updated DESC, key LIMIT ?3"
            ),
        ),
        DocumentOrder::PinnedOnly => (
            format!(
                "SELECT 1, updated FROM docs WHERE trashed = 0 AND pinned = 1 AND {nth_facet}
                 ORDER BY updated DESC LIMIT 1 OFFSET ?1"
            ),
            format!(
                "SELECT key, pinned, updated FROM docs WHERE trashed = 0 AND pinned = 1 AND updated >= ?2
                 AND {facet}
                 ORDER BY updated DESC, key LIMIT ?3"
            ),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::docs_index::{DocsLimits, NOTES_FIELDS};

    #[test]
    fn a_cutoff_tie_cannot_return_a_partial_list() {
        let limits = DocsLimits {
            max_candidates: 1,
            ..DocsLimits::default()
        };
        let index = DocsIndex::build(&NOTES_FIELDS, limits, |sink| {
            let value = r#"{"text":"note","pinned":false,"updatedAt":1}"#;
            sink.put("note:a", value)?;
            sink.put("note:b", value)
        });
        assert_eq!(
            index.list(DocumentOrder::Updated, 1, None),
            Err(Fallback::TooManyCandidates)
        );
        assert_eq!(
            index
                .list(DocumentOrder::PinnedOnly, 1, None)
                .unwrap()
                .total,
            0
        );
    }
}
