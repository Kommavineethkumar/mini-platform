// Consolidated single-binary integration test harness.
// Keeping integration tests in one binary eliminates dozens of redundant link steps
// and gigabytes of duplicate test executables in target/debug/deps/.

mod hot_paths;
mod kv_batch;
mod perf;
mod perf_opt_bench;
mod task_expiry;
