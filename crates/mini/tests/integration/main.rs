// Consolidated single-binary integration test harness.
// Keeping integration tests in one binary eliminates dozens of redundant link steps
// and gigabytes of duplicate test executables in target/debug/deps/.

mod agent_cli;
mod app_dev;
mod app_skill;
mod approve_e2e;
mod logs;
mod personal_portal;
mod private_catalog;
mod pty_host_subcommand;
mod relay;
mod remote_e2e;
mod serve_signals;
mod shortcuts;
mod stop_signals;
mod widget_runtime;
