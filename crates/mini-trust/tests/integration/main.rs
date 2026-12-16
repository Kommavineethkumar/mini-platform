// Consolidated single-binary integration test harness.
// Keeping integration tests in one binary eliminates dozens of redundant link steps
// and gigabytes of duplicate test executables in target/debug/deps/.

mod artifact;
mod catalog;
mod detached;
mod root;
