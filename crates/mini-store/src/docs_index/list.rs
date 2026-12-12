//! Notes lists over the document index's typed metadata. The app rechecks these ranks when it fetches the values.

use super::{limit_plus_one, DocsIndex, Fallback};
use mini_contract::{DocumentList, DocumentListRow, DocumentOrder};
use rusqlite::{params, OptionalExtension};

impl DocsIndex {
    pub(super) fn list(
        &self,
        order: DocumentOrder,
        limit: usize,
    ) -> Result<DocumentList, Fallback> {
        let rows = self.top_documents(order, limit)?;
        let built = self.state.as_ref().map_err(|&error| error)?;
        let count = match order {
            DocumentOrder::PinnedOnly => {
                "SELECT count(*) FROM docs WHERE trashed = 0 AND pinned = 1"
            }
            _ => "SELECT count(*) FROM docs WHERE trashed = 0",
        };
        let total = built
            .conn
            .prepare_cached(count)
            .and_then(|mut statement| statement.query_row([], |row| row.get::<_, i64>(0)))
            .map_err(|_| Fallback::Unavailable)?;
        let total = usize::try_from(total).map_err(|_| Fallback::Unavailable)?;
        Ok(DocumentList { rows, total })
    }

    /// Returns all ties at the cutoff, ordered by rank and then by key.
    pub(super) fn top_documents(
        &self,
        order: DocumentOrder,
        limit: usize,
    ) -> Result<Vec<DocumentListRow>, Fallback> {
        let built = self.state.as_ref().map_err(|&error| error)?;
        if built.totals.meta_bad > 0 {
            return Err(Fallback::MetadataUnusable);
        }
        if limit == 0 {
            return Ok(Vec::new());
        }

        let (nth, candidates) = statements(order);
        let rank = built
            .conn
            .prepare_cached(nth)
            .and_then(|mut statement| {
                statement.query_row([i64::try_from(limit - 1).unwrap_or(i64::MAX)], |row| {
                    Ok((row.get::<_, i64>(0)?, row.get::<_, f64>(1)?))
                })
            })
            .optional()
            .map_err(|_| Fallback::Unavailable)?
            .unwrap_or((i64::MIN, f64::NEG_INFINITY));
        let mut statement = built
            .conn
            .prepare_cached(candidates)
            .map_err(|_| Fallback::Unavailable)?;
        let rows = statement
            .query_map(
                params![rank.0, rank.1, limit_plus_one(self.limits.max_candidates)],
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

fn statements(order: DocumentOrder) -> (&'static str, &'static str) {
    match order {
        DocumentOrder::PinnedFirst => (
            "SELECT pinned, updated FROM docs WHERE trashed = 0
             ORDER BY pinned DESC, updated DESC LIMIT 1 OFFSET ?1",
            "SELECT key, pinned, updated FROM docs WHERE trashed = 0
             AND (pinned > ?1 OR (pinned = ?1 AND updated >= ?2))
             ORDER BY pinned DESC, updated DESC, key LIMIT ?3",
        ),
        DocumentOrder::Updated => (
            "SELECT 0, updated FROM docs WHERE trashed = 0 ORDER BY updated DESC LIMIT 1 OFFSET ?1",
            "SELECT key, pinned, updated FROM docs WHERE trashed = 0 AND updated >= ?2
             ORDER BY updated DESC, key LIMIT ?3",
        ),
        DocumentOrder::PinnedOnly => (
            "SELECT 1, updated FROM docs WHERE trashed = 0 AND pinned = 1
             ORDER BY updated DESC LIMIT 1 OFFSET ?1",
            "SELECT key, pinned, updated FROM docs WHERE trashed = 0 AND pinned = 1 AND updated >= ?2
             ORDER BY updated DESC, key LIMIT ?3",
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
            index.list(DocumentOrder::Updated, 1),
            Err(Fallback::TooManyCandidates)
        );
        assert_eq!(index.list(DocumentOrder::PinnedOnly, 1).unwrap().total, 0);
    }
}
