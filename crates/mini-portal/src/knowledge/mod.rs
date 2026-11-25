//! The organisation knowledge repository: the portal clones a git repository per organisation, indexes it and serves
//! it. `git` is the only program this module runs, and only through [`git`].

pub mod access;
pub mod git;
pub mod indexer;
pub mod jobs;
pub mod layout;

/// The most bytes one entry may have to be indexed and shown.
pub const MAX_ENTRY_BYTES: usize = 256 * 1024;
/// The most bytes the `ACCESS` file may have.
pub const MAX_ACCESS_BYTES: usize = 16 * 1024;
/// Seconds between two fetches of a connected repository.
pub const FETCH_INTERVAL_SECS: u64 = 300;
/// Seconds one `git` run may take before it is killed.
pub const GIT_TIMEOUT_SECS: u64 = 120;
/// The oldest `git` the portal works with.
pub const MIN_GIT: (u32, u32) = (2, 31);
/// The ref in each clone that holds the fetched branch.
pub const HEAD_REF: &str = "refs/mini/head";
/// The most skipped entries a status lists.
pub const MAX_SKIPPED_SHOWN: i64 = 200;
/// The most characters a search query may have.
pub const MAX_QUERY_CHARS: usize = 200;
/// Default search result count; the most a caller may ask for is 50.
pub const SEARCH_LIMIT: i64 = 20;
/// Entries per write transaction while indexing.
pub const CHUNK_ENTRIES: usize = 200;
/// Bytes per write transaction while indexing.
pub const CHUNK_BYTES: usize = 8 * 1024 * 1024;
