//! SQLite implementation of [`Tx`]: WAL, foreign keys on, migrations by name (`schema_migrations`), a small
//! connection pool. SQL is kept portable: TEXT ids, INTEGER unix-ms timestamps and booleans, TEXT JSON.

mod announcement;
pub mod app_keeping;
mod app_use;
mod builder_starters;
mod knowledge;
pub mod message_later;
pub mod message_polls;
pub mod thanks;
mod p32_doc_review;

mod p34_check_digest;
mod p39_external_review;
mod p93_review_coverage;
mod p106_service_rehearsals;
mod p59_escalation;
mod workspace_access;
mod profiles;
mod project_access_request;
mod project_shares;
mod time_away;
mod vibe;
mod webhook_inbox;
pub mod collab_past;
pub mod sent_once;
pub mod deleted_tasks;

use super::{BatchJobOut, Tx, CountTable, DirtyInfo, OrgTaskQuery, PacketReservation, PacketRevision, PreparedPacket, PlaybookRef, PlaybookRow, PlaybookSuccessor, PortfolioDependency, PortfolioReview, PortfolioRow, PortfolioShare, RolloutPromotionOutcome, WalkthroughShareReceipt};
use crate::events::{MembershipDelta, StreamScopes};
use crate::model::*;
use super::review_coverage::CoverageScope;
use crate::tasks::{Board, Column, TaskComment, TaskPlace, TaskRow};
use mini_contract::{ErrorCode, MiniError, MiniResult, ScopeKind};
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction, TransactionBehavior};
use serde_json::Value;
use std::path::Path;
use std::sync::{Condvar, Mutex};
use std::time::Duration;

mod release_decision_sql;

const MIGRATIONS: &[Migration] = &[
    Migration { name: "base", hooks: &[], sql: r#"
CREATE TABLE users(
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  is_operator INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE devices(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  os TEXT NOT NULL, mini_version TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL);
CREATE INDEX devices_user ON devices(user_id);
CREATE TABLE tokens(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, device_id TEXT NULL REFERENCES devices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL);
CREATE INDEX tokens_user ON tokens(user_id);
CREATE INDEX tokens_device ON tokens(device_id);
CREATE TABLE orgs(
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, logo_svg TEXT NULL, color TEXT NULL,
  created_at INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES users(id));
CREATE TABLE org_members(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL, status TEXT NOT NULL, joined_at INTEGER NOT NULL, offboard_at INTEGER NULL, transfer_to TEXT NULL,
  PRIMARY KEY(org_id, user_id));
CREATE INDEX org_members_user ON org_members(user_id);
CREATE INDEX org_members_status ON org_members(status, offboard_at);
CREATE TABLE workspaces(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, slug TEXT NOT NULL,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, UNIQUE(org_id, slug));
CREATE TABLE workspace_members(
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL,
  PRIMARY KEY(workspace_id, user_id));
CREATE INDEX workspace_members_user ON workspace_members(user_id);
CREATE TABLE projects(
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, slug TEXT NOT NULL,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, UNIQUE(workspace_id, slug));
CREATE TABLE project_members(
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL,
  PRIMARY KEY(project_id, user_id));
CREATE INDEX project_members_user ON project_members(user_id);
CREATE TABLE invites(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, email TEXT NOT NULL,
  role TEXT NOT NULL, workspace_ids_json TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, message TEXT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  accepted_at INTEGER NULL, accepted_by TEXT NULL, revoked_at INTEGER NULL);
CREATE INDEX invites_org ON invites(org_id);
CREATE TABLE packages(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, icon_svg TEXT NULL,
  publisher_user_id TEXT NOT NULL REFERENCES users(id), publisher_org_id TEXT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE package_versions(
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE, version TEXT NOT NULL,
  manifest_json TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL, blob_key TEXT NOT NULL,
  scan_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(package_id, version));
CREATE TABLE listings(
  id TEXT PRIMARY KEY, package_id TEXT NOT NULL, version TEXT NOT NULL, scope_kind TEXT NOT NULL,
  scope_id TEXT NULL, org_id TEXT NULL, availability TEXT NOT NULL, status TEXT NOT NULL,
  requested_by TEXT NOT NULL, requested_at INTEGER NOT NULL, decided_by TEXT NULL, decided_at INTEGER NULL,
  note TEXT NULL,
  FOREIGN KEY(package_id, version) REFERENCES package_versions(package_id, version) ON DELETE CASCADE);
CREATE INDEX listings_status ON listings(status);
CREATE INDEX listings_scope ON listings(scope_kind, scope_id);
CREATE INDEX listings_package ON listings(package_id);
CREATE INDEX listings_org ON listings(org_id, status);
CREATE TABLE templates(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL, name TEXT NOT NULL, items_json TEXT NOT NULL, updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL);
CREATE INDEX templates_org ON templates(org_id);
CREATE TABLE policies(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, area TEXT NOT NULL,
  version INTEGER NOT NULL, json TEXT NOT NULL, published_by TEXT NOT NULL, published_at INTEGER NOT NULL,
  is_draft INTEGER NOT NULL);
CREATE INDEX policies_org_area ON policies(org_id, area, is_draft, version);
CREATE TABLE agent_requests(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
  summary TEXT NOT NULL, detail_json TEXT NOT NULL, risk TEXT NOT NULL, status TEXT NOT NULL,
  routed_to_role TEXT NOT NULL, decided_by TEXT NULL, decided_at INTEGER NULL, note TEXT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX agent_requests_org ON agent_requests(org_id, status);
CREATE TABLE audit(
  id TEXT PRIMARY KEY, org_id TEXT NULL, actor_user_id TEXT NULL, actor_kind TEXT NOT NULL, action TEXT NOT NULL,
  target_kind TEXT NOT NULL, target_id TEXT NOT NULL, detail_json TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX audit_org_at ON audit(org_id, at);
CREATE INDEX audit_actor ON audit(actor_user_id);
"# },
    // 2: operator-wide block of a package version (scoped blocks stay on the listing)
    Migration { name: "package_version_block", hooks: &[], sql: r#"
ALTER TABLE package_versions ADD COLUMN blocked_at INTEGER NULL;
ALTER TABLE package_versions ADD COLUMN blocked_by TEXT NULL;
"# },
    // 3: Team board (boards per workspace or project, tasks, comments)
    Migration { name: "team_board", hooks: &[], sql: r#"
CREATE TABLE task_boards(
  id TEXT PRIMARY KEY, scope_key TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  columns_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX task_boards_org ON task_boards(org_id);
CREATE TABLE tasks(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL, workspace_id TEXT NOT NULL, project_id TEXT NULL,
  title TEXT NOT NULL, notes TEXT NOT NULL, column_id TEXT NOT NULL, position INTEGER NOT NULL,
  assignee_kind TEXT NULL, assignee_id TEXT NULL, due TEXT NULL, labels_json TEXT NOT NULL,
  created_by TEXT NOT NULL, via TEXT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL);
CREATE INDEX tasks_board ON tasks(board_id, column_id, position);
CREATE INDEX tasks_assignee ON tasks(org_id, assignee_kind, assignee_id);
CREATE TABLE task_comments(
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL, via TEXT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX task_comments_task ON task_comments(task_id, created_at);
"# },
    // 4: per-app organisation configuration (org / workspace / project levels), custom board templates, typed task fields.
    // Boards that already exist keep their columns: they are pinned at their own level so a later org default cannot move them.
    Migration { name: "app_config", hooks: &[], sql: r#"
CREATE TABLE app_config(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, app_id TEXT NOT NULL,
  level TEXT NOT NULL, scope_id TEXT NOT NULL, values_json TEXT NOT NULL,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(org_id, app_id, level, scope_id));
CREATE INDEX app_config_scope ON app_config(level, scope_id);
CREATE TABLE board_templates(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
  description TEXT NOT NULL, config_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX board_templates_org ON board_templates(org_id);
ALTER TABLE tasks ADD COLUMN fields_json TEXT NOT NULL DEFAULT '{}';
INSERT INTO app_config(id, org_id, app_id, level, scope_id, values_json, updated_by, updated_at)
  SELECT 'acf_' || id, org_id, 'dev.mini.teamboard',
         CASE WHEN project_id IS NULL THEN 'workspace' ELSE 'project' END,
         COALESCE(project_id, workspace_id),
         '{"columns":' || columns_json || '}', 'system', updated_at
  FROM task_boards;
"# },
    // 5: team skills (versioned, org level).
    Migration { name: "team_skills", hooks: &[], sql: r#"
CREATE TABLE skills(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL, version INTEGER NOT NULL,
  description TEXT NOT NULL, body TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  retracted_at INTEGER,
  PRIMARY KEY(org_id, name, version));
"# },
    // 6: devices policy `approval` (auto | if_compliant | manual) replaces the boolean `requireApproval`. The
    // rewrite of stored rows is code (see `migrate_device_policies`), the SQL only needs to be a valid statement.
    Migration { name: "device_policy_approval", hooks: &[migrate_device_policies], sql: "SELECT 1;" },
    // 7: the one-time operator setup code (hash only).
    Migration { name: "setup_code", hooks: &[], sql: r#"
CREATE TABLE setup_code(
  id INTEGER PRIMARY KEY CHECK(id = 1), code_hash TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
"# },
    // 8: shared read-only snapshots (E1). Only the hash of the link token is stored.
    Migration { name: "snapshots", hooks: &[], sql: r#"
CREATE TABLE snapshots(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL, visibility TEXT NOT NULL,
  workspace_id TEXT NULL, project_id TEXT NULL, created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER NULL, revoked_by TEXT NULL);
CREATE INDEX snapshots_org ON snapshots(org_id, created_at);
CREATE INDEX snapshots_expiry ON snapshots(expires_at);
"# },
    // 9: org model gateway (config + providers, usage ledger), shared team bots, org access (join mode / domains / SSO).
    // The ledger is one row per (org, workspace, user, UTC day): month and day sums are cheap and a metering call is one upsert.
    // `workspace_id` is '' for usage with no workspace. Gateway provider secrets live in `config_json` and never leave the server.
    Migration { name: "org_gateway", hooks: &[], sql: r#"
CREATE TABLE org_gateway_config(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, config_json TEXT NOT NULL,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE org_gateway_usage(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
  month_ym TEXT NOT NULL, day_ymd TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0, requests_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(org_id, workspace_id, user_id, day_ymd));
CREATE INDEX org_gateway_usage_month ON org_gateway_usage(org_id, month_ym);
CREATE TABLE org_bots(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, role TEXT NOT NULL, instructions TEXT NOT NULL, default_mode TEXT NOT NULL,
  recommended_model TEXT NULL, schedule_hint TEXT NULL, allowed_actions_json TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX org_bots_org ON org_bots(org_id, created_at);
CREATE TABLE org_access(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, join_mode TEXT NOT NULL,
  config_json TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX org_access_mode ON org_access(join_mode);
"# },
    // 10: project management metadata, milestones, dependencies and status updates.
    Migration { name: "project_management", hooks: &[migrate_pm_columns], sql: r#"
CREATE TABLE IF NOT EXISTS milestones(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT NOT NULL, due_date TEXT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','closed')), created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS milestones_workspace_project ON milestones(workspace_id, project_id);
CREATE INDEX IF NOT EXISTS milestones_org ON milestones(org_id);
CREATE TABLE IF NOT EXISTS task_dependencies(
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL,
  PRIMARY KEY(task_id, depends_on_task_id));
CREATE INDEX IF NOT EXISTS task_dependencies_depends_on ON task_dependencies(depends_on_task_id);
CREATE TABLE IF NOT EXISTS project_updates(
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id), health TEXT NOT NULL CHECK(health IN ('on_track','at_risk','off_track')),
  title TEXT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS project_updates_project_created ON project_updates(project_id, created_at DESC);
"# },
    // 11: project health, agent task approvals, scoped skills and enterprise governance records.
    Migration { name: "governance", hooks: &[migrate_governance_columns], sql: r#"
CREATE TABLE IF NOT EXISTS scoped_skills(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL, description TEXT NOT NULL,
  body TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, retracted_at INTEGER NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, name, version));
CREATE INDEX IF NOT EXISTS scoped_skills_lookup ON scoped_skills(org_id, scope_kind, scope_id, name, retracted_at);
CREATE TABLE IF NOT EXISTS org_webhooks(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL, events_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS org_webhooks_org ON org_webhooks(org_id);
CREATE TABLE IF NOT EXISTS webhook_deliveries(
  id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL REFERENCES org_webhooks(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, event_action TEXT NOT NULL,
  payload_json TEXT NOT NULL, signature TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NULL, created_at INTEGER NOT NULL, delivered_at INTEGER NULL);
CREATE INDEX IF NOT EXISTS webhook_deliveries_hook ON webhook_deliveries(webhook_id, created_at DESC);
CREATE TABLE IF NOT EXISTS org_sso(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, issuer_url TEXT NOT NULL,
  authorization_endpoint TEXT NOT NULL, token_endpoint TEXT NOT NULL, client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL, scopes TEXT NOT NULL, default_role TEXT NOT NULL, allow_jit INTEGER NOT NULL,
  enabled INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oidc_states(
  state TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  code_verifier TEXT NOT NULL, nonce TEXT NOT NULL, redirect_uri TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_identities(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, provider_issuer TEXT NOT NULL,
  subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(org_id, subject));
CREATE TABLE IF NOT EXISTS access_reviews(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
  due_at INTEGER NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER NULL);
CREATE INDEX IF NOT EXISTS access_reviews_org ON access_reviews(org_id, status, created_at DESC);
CREATE TABLE IF NOT EXISTS access_review_items(
  review_id TEXT NOT NULL REFERENCES access_reviews(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role_snapshot TEXT NOT NULL,
  decision TEXT NOT NULL DEFAULT 'pending', reviewer_id TEXT NULL, note TEXT NULL, decided_at INTEGER NULL,
  PRIMARY KEY(review_id, user_id));
"# },
    // 12: collab rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.2). One `head` counter per room; an entry row is
    // the latest value (or tombstone) of one key, so the higher `seq` always wins and `?since=` is an index range.
    Migration { name: "collab_rooms", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS collab_rooms(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('workspace','project')), scope_id TEXT NOT NULL,
  app_id TEXT NOT NULL, room TEXT NOT NULL, head INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room));
CREATE INDEX IF NOT EXISTS collab_rooms_scope ON collab_rooms(scope_kind, scope_id);
CREATE TABLE IF NOT EXISTS collab_entries(
  org_id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, app_id TEXT NOT NULL, room TEXT NOT NULL,
  ns TEXT NOT NULL CHECK(ns IN ('e','a')), key TEXT NOT NULL, value_json TEXT NOT NULL, seq INTEGER NOT NULL,
  by_user TEXT NOT NULL, at INTEGER NOT NULL, tomb INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room, ns, key),
  FOREIGN KEY(org_id, scope_kind, scope_id, app_id, room)
    REFERENCES collab_rooms(org_id, scope_kind, scope_id, app_id, room) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS collab_entries_seq ON collab_entries(org_id, scope_kind, scope_id, app_id, room, seq);
"# },
    Migration { name: "comment_threads", hooks: &[collab_field_versions], sql: r#"
CREATE TABLE IF NOT EXISTS task_comment_threads(comment_id TEXT PRIMARY KEY REFERENCES task_comments(id) ON DELETE CASCADE,parent_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS task_reactions(comment_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,emoji TEXT NOT NULL,PRIMARY KEY(comment_id,user_id,emoji));
CREATE TABLE IF NOT EXISTS org_notifications(id TEXT PRIMARY KEY,org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,comment_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE,recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,sender_id TEXT NOT NULL REFERENCES users(id),body TEXT NOT NULL,created_at INTEGER NOT NULL,read_at INTEGER,UNIQUE(comment_id,recipient_id));
CREATE INDEX IF NOT EXISTS org_notifications_inbox ON org_notifications(org_id,recipient_id,created_at DESC);
"# },
    // 14: conversations and messages (docs/design/collaboration-framework.md). A member is an address (`user:<id>` or
    // `bot:<owner>/<bot>`) with the user who answers for it. `org_notifications` is rebuilt so a row can point at a
    // message instead of a task comment: SQLite cannot drop the NOT NULL of a column in place.
    Migration { name: "conversations", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS conversations(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('channel','dm','mail')), title TEXT NULL,
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('org','workspace','project')), scope_id TEXT NOT NULL, workspace_id TEXT NULL,
  dm_key TEXT NULL, client_id TEXT NULL, created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, head INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL,
  UNIQUE(org_id, dm_key), UNIQUE(org_id, created_by, client_id));
CREATE INDEX IF NOT EXISTS conversations_scope ON conversations(scope_kind, scope_id);
CREATE TABLE IF NOT EXISTS conversation_members(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  address TEXT NOT NULL, owner_id TEXT NOT NULL, read_seq INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL,
  PRIMARY KEY(conversation_id, address));
CREATE INDEX IF NOT EXISTS conversation_members_owner ON conversation_members(owner_id, conversation_id);
CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, from_address TEXT NOT NULL, sender_id TEXT NOT NULL, via TEXT NULL, client_id TEXT NULL,
  subject TEXT NULL, body TEXT NOT NULL, mentions_json TEXT NOT NULL DEFAULT '[]', reply_to TEXT NULL,
  hops INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
  UNIQUE(conversation_id, seq), UNIQUE(conversation_id, sender_id, client_id));
CREATE TABLE org_notifications_v14(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  task_id TEXT NULL REFERENCES tasks(id) ON DELETE CASCADE, comment_id TEXT NULL REFERENCES task_comments(id) ON DELETE CASCADE,
  conversation_id TEXT NULL REFERENCES conversations(id) ON DELETE CASCADE, message_id TEXT NULL REFERENCES messages(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER,
  UNIQUE(comment_id, recipient_id), UNIQUE(message_id, recipient_id),
  CHECK((task_id IS NOT NULL AND comment_id IS NOT NULL) <> (conversation_id IS NOT NULL AND message_id IS NOT NULL)));
INSERT INTO org_notifications_v14(id,org_id,task_id,comment_id,recipient_id,sender_id,body,created_at,read_at)
  SELECT id,org_id,task_id,comment_id,recipient_id,sender_id,body,created_at,read_at FROM org_notifications;
DROP TABLE org_notifications;
ALTER TABLE org_notifications_v14 RENAME TO org_notifications;
CREATE INDEX IF NOT EXISTS org_notifications_inbox ON org_notifications(org_id,recipient_id,created_at DESC);
"# },
    // 15: a bot's latest messages, for the hop count that carries across conversations.
    Migration { name: "messages_from", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS messages_from ON messages(from_address, at);
"# },
    // 16: an open channel is found by its title in its scope, and joined by asking for it again (the column and its index:
    // `open_channels`).
    Migration { name: "open_channels", hooks: &[open_channels], sql: r#"
SELECT 1;
"# },
    // A task's assignee is an address (docs/design/company-and-federation.md § Foundation): a person becomes `user:<id>`.
    // A free-text agent name has no address yet and is kept as the label. The columns change in place: rebuilding `tasks`
    // would cascade into its comments, dependencies and notifications.
    Migration { name: "task_assignee_address", hooks: &[assignee_columns], sql: r#"
-- tasks ADD COLUMN assignee, ADD COLUMN assignee_label, then DROP COLUMN assignee_kind and assignee_id (assignee_columns)
SELECT 1;
"# },
    // An assignment notification points at a task with no comment, and names the address the task went to (the recipient
    // or one of their bots). `org_notifications` is rebuilt for its `kind`: SQLite cannot change a CHECK in place.
    Migration { name: "notification_kinds", hooks: &[notifications_shape], sql: r#"
-- org_notifications gains kind and address (notifications_shape)
SELECT 1;
"# },
    // Company structure (docs/design/company-and-federation.md § 1): a person's title and manager, a team's description and
    // lead (a workspace is the team), and the projects an invite adds.
    Migration { name: "company_structure", hooks: &[company_columns], sql: r#"
-- org_members ADD COLUMN title, manager_user_id; workspaces ADD COLUMN description, lead_user_id;
-- invites ADD COLUMN project_ids_json (company_columns)
SELECT 1;
"# },
    // Bot work (docs/design/company-and-federation.md § 2): registered bots, each bot task's place in its work, who assigned it,
    // the task a lead bot split it from, comments a bot wrote, and a notification when a bot's work ends or waits.
    Migration { name: "bot_work", hooks: &[bot_work_columns, notifications_shape], sql: r#"
CREATE TABLE IF NOT EXISTS org_bot_members(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '',
  accepts_from TEXT NOT NULL DEFAULT 'owner' CHECK(accepts_from IN ('owner','team','org')),
  workspace_id TEXT NULL REFERENCES workspaces(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, address));
CREATE INDEX IF NOT EXISTS org_bot_members_owner ON org_bot_members(org_id, owner_user_id);
-- tasks ADD COLUMN work_state, work_wait, claimed_by_host, claimed_at, work_error, assigned_by, parent_task_id;
-- task_comments ADD COLUMN from_address (bot_work_columns, then notifications_shape for kind task_work)
"# },
    // Who wrote each task's title and notes (`tasks.content_by_json`), set only when they change, so a bot's work knows whether
    // its task is its owner's words. A task from before is taken to be its creator's and its last changer's (`task_writers`).
    Migration { name: "task_writers", hooks: &[task_writers], sql: "SELECT 1;" },
    // Why work failed is a code with a fixed message (`WorkError`), never free text every board reader sees: free text written
    // before becomes `run_failed` on failed work and goes from anything else.
    Migration { name: "work_error_codes", hooks: &[work_error_codes], sql: "SELECT 1;" },
    // A report waiting for its owner's yes is known by the run that wrote it and a hash of its text (`work_held_report`).
    Migration { name: "work_held_report", hooks: &[work_held_report], sql: "SELECT 1;" },
    // Queued work a host gave back because its bot is over its runs per hour waits until then (`tasks.deferred_until`).
    Migration { name: "work_deferral", hooks: &[work_deferral], sql: "SELECT 1;" },
    // An assignment an agent or app made for someone (`via`) is not that person's choice (`tasks.assigned_via`).
    Migration { name: "task_assigned_via", hooks: &[task_assigned_via], sql: "SELECT 1;" },
    // Federation (docs/design/company-and-federation.md § 3). An org's policy; the org a person receives outside mail in;
    // which conversations are copies of one that started elsewhere (`<portal>/<id>`, `local/<id>` for another org here)
    // and which of their messages came from where (stored once per copy); "not delivered" notices; the outbox; the people
    // of this portal outside the org a conversation was opened to (so a former member is never one); and the nonces of
    // signed requests, kept for the skew window. In tables of their own, so conversations and messages keep
    // their columns.
    Migration { name: "federation", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS fed_org_policy(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0, allow_json TEXT NOT NULL DEFAULT '[]', deny_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fed_user_settings(
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  receive_org_id TEXT NULL REFERENCES orgs(id) ON DELETE SET NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fed_conversations(
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, origin TEXT NOT NULL,
  UNIQUE(org_id, origin));
CREATE INDEX IF NOT EXISTS fed_conversations_origin ON fed_conversations(origin);
CREATE TABLE IF NOT EXISTS fed_messages(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  key TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY(conversation_id, key));
CREATE TABLE IF NOT EXISTS fed_notices(
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, detail_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fed_outbox(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, message_id TEXT NOT NULL, dest TEXT NOT NULL, payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, next_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','refused','failed')), last_error TEXT NULL,
  UNIQUE(message_id, dest));
CREATE INDEX IF NOT EXISTS fed_outbox_due ON fed_outbox(state, next_at);
CREATE TABLE IF NOT EXISTS fed_outside(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, address TEXT NOT NULL,
  PRIMARY KEY(conversation_id, address));
CREATE TABLE IF NOT EXISTS fed_nonces(host TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(host, nonce));
"# },
    Migration { name: "federation_reply_parents", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS fed_pending_replies(
  message_id TEXT PRIMARY KEY NOT NULL REFERENCES fed_messages(message_id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  parent_key TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS fed_pending_replies_parent ON fed_pending_replies(conversation_id, parent_key);
"# },
    // A member reads a conversation from the seq it joined at: someone added to mail later, here or by the portal the
    // conversation started on, does not read what was said before (docs/design/company-and-federation.md § 3).
    Migration { name: "conversation_member_from_seq", hooks: &[member_from_seq], sql: "SELECT 1;" },
    // An org of this portal in a federation policy is stored by id (`local/<org id>`), not by slug. An entry that already
    // names an org by id is left alone, so this runs again harmlessly.
    Migration { name: "fed_policy_local_ids", hooks: &[], sql: r#"
UPDATE fed_org_policy SET
  allow_json = (SELECT json_group_array(CASE WHEN j.value LIKE 'local/%' AND NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = substr(j.value, 7))
      THEN COALESCE('local/' || (SELECT o.id FROM orgs o WHERE o.slug = substr(j.value, 7)), j.value) ELSE j.value END)
    FROM json_each(fed_org_policy.allow_json) j),
  deny_json = (SELECT json_group_array(CASE WHEN j.value LIKE 'local/%' AND NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = substr(j.value, 7))
      THEN COALESCE('local/' || (SELECT o.id FROM orgs o WHERE o.slug = substr(j.value, 7)), j.value) ELSE j.value END)
    FROM json_each(fed_org_policy.deny_json) j);
"# },
    // Who wrote each outbox row's message, so an org and a sender each have a cap on rows waiting (`fed_outbox_sender`).
    Migration { name: "fed_outbox_sender", hooks: &[fed_outbox_sender], sql: "SELECT 1;" },
    // Whether colleagues see and assign each other's bots (`orgs.shared_bots`, null: the portal's default), and the portal's
    // own settings, such as that default (`portal_settings`; docs/design/company-and-federation.md § 2, Decisions).
    Migration { name: "bot_sharing", hooks: &[bot_sharing], sql: "CREATE TABLE IF NOT EXISTS portal_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);" },
    // The app a host named as writing or assigning for someone (`viaApp`): an assignment's (`tasks.assigned_app`; a writer's is
    // in `content_by_json`, `via:<user>:<app>`), and whether a bot takes work from colleagues at all (`org_bot_members.colleagues`,
    // mirrored from the owner's rules for the bot: `start`, `ask` or `never`).
    Migration { name: "bot_work_rules", hooks: &[bot_work_rules], sql: "SELECT 1;" },
    // A report waiting for its owner's yes, kept here so any of the owner's devices shows, edits and posts it; read only through
    // the owner's work view, never with the task (`task_held_reports`; docs/design/company-and-federation.md § 2, Reporting back).
    Migration { name: "held_report_text", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS task_held_reports(
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  run TEXT NOT NULL, hash TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
"# },
    // A held report waits a week at most (`tasks::work::expire_held_reports`, on the portal's 30-second sweep): its age is indexed
    // so the sweep reads only the rows it drops.
    Migration { name: "held_report_expiry", hooks: &[], sql: "CREATE INDEX IF NOT EXISTS task_held_reports_created ON task_held_reports(created_at);" },
    // Decision records (`service::decisions`): append-only versions on an ordinary "Decision" task, and the work reviewed under
    // each. Additive: no existing row changes, and a database with no versions behaves as before. A version's content is never
    // updated; only `status` moves once from 'suggested' (with `decided_by`/`decided_at`). `evidence_json` is a JSON array of
    // {"kind":"task"|"snapshot","id":…}.
    Migration { name: "decision_records", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS decision_versions(
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK(version >= 1),
  base_version INTEGER,
  status TEXT NOT NULL CHECK(status IN ('suggested','approved','declined')),
  owner_id TEXT NOT NULL REFERENCES users(id),
  outcome TEXT NOT NULL,
  rationale TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  review_date TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  decided_by TEXT REFERENCES users(id),
  decided_at INTEGER,
  PRIMARY KEY(task_id, version));
CREATE TABLE IF NOT EXISTS decision_refs(
  decision_task_id TEXT NOT NULL,
  ref_kind TEXT NOT NULL CHECK(ref_kind IN ('task','snapshot')),
  ref_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(decision_task_id, ref_kind, ref_id, version),
  FOREIGN KEY(decision_task_id, version) REFERENCES decision_versions(task_id, version) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS decision_refs_work ON decision_refs(ref_kind, ref_id);
"# },
    // Work one workspace asks of another in the same org. The unique key is what makes a repeated submission return
    // the first order; `status` is only ever changed by a compare-and-set (`update_work_order`).
    Migration { name: "work_orders", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS work_orders(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  from_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  to_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL, dedupe_key TEXT NOT NULL,
  objective TEXT NOT NULL, acceptance TEXT NOT NULL, links_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL, decided_by TEXT NULL, decided_at INTEGER NULL,
  owner_user_id TEXT NULL, bot_id TEXT NULL, result_json TEXT NULL, history_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(from_workspace_id, dedupe_key));
CREATE INDEX IF NOT EXISTS work_orders_to ON work_orders(to_workspace_id, created_at);
"# },
    // A project-scoped snapshot pinned to its project's home (Prompt 21): when and by whom. The pin lives on the snapshot itself,
    // so revoking or expiring the snapshot takes the pin with it (`service::snapshots::pin`).
    Migration { name: "snapshot_pins", hooks: &[snapshot_pin_columns], sql: "SELECT 1;" },
    Migration { name: "workspace_kits", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS kits(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL, version INTEGER NOT NULL,
  description TEXT NOT NULL, body TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  retracted_at INTEGER,
  PRIMARY KEY(org_id, name, version));
"# },
    // The shared compute pool: pools, per-team grants, runners and jobs (`crate::compute_pool`, Prompt 53).
    Migration { name: "p53_compute_pool", hooks: &[], sql: crate::compute_pool::sqlite::MIGRATION_SQL },
    // An impact report of an Agent policy draft, pinned to the exact draft content it evaluated (`draft_hash`) so a draft
    // edited afterwards is seen as stale (`policy_preview.rs`, Prompt 57).
    Migration { name: "p57_policy_previews", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS policy_previews(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, area TEXT NOT NULL,
  draft_hash TEXT NOT NULL, draft_version INTEGER NOT NULL, base_version INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, report TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS policy_previews_org ON policy_previews(org_id, area, created_at DESC);
"# },
    Migration { name: "p58_joint_runs", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS joint_runs(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, id TEXT NOT NULL, work_order_id TEXT NOT NULL,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, id));
CREATE INDEX IF NOT EXISTS joint_runs_work_order ON joint_runs(org_id, work_order_id);
"# },

    // Prompt 59: blocked-job escalation (owners per work order, pending decisions with their single escalation).
    Migration { name: "p59_blocked_escalation", hooks: &[], sql: p59_escalation::SCHEMA },

    // Release readiness decision records (Prompt 60, `crate::release_decision`). Versions and actions are append-only, and nothing
    // can be added to a frozen record: the triggers back up the service's checks.
    Migration { name: "p60_release_decision_records", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS release_records(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, title TEXT NOT NULL,
  workspace_a TEXT NOT NULL, workspace_b TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  frozen_version INTEGER, frozen_at INTEGER, outcome TEXT);
CREATE INDEX IF NOT EXISTS release_records_org ON release_records(org_id, created_at);
CREATE TABLE IF NOT EXISTS release_versions(
  record_id TEXT NOT NULL REFERENCES release_records(id) ON DELETE CASCADE, version INTEGER NOT NULL,
  content_hash TEXT NOT NULL, items_json TEXT NOT NULL, reason TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(record_id, version));
CREATE TABLE IF NOT EXISTS release_actions(
  id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES release_records(id) ON DELETE CASCADE, version INTEGER NOT NULL,
  workspace_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('signoff','decision')),
  choice TEXT CHECK(choice IS NULL OR choice IN ('proceed','hold')), user_id TEXT NOT NULL,
  seen_hash TEXT NOT NULL, seen_items_json TEXT NOT NULL, note TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(record_id, version, workspace_id, kind));
CREATE TRIGGER IF NOT EXISTS release_versions_frozen BEFORE INSERT ON release_versions
  WHEN (SELECT frozen_version FROM release_records WHERE id = NEW.record_id) IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'record_frozen'); END;
CREATE TRIGGER IF NOT EXISTS release_actions_frozen BEFORE INSERT ON release_actions
  WHEN (SELECT frozen_version FROM release_records WHERE id = NEW.record_id) IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'record_frozen'); END;
CREATE TRIGGER IF NOT EXISTS release_versions_immutable BEFORE UPDATE ON release_versions
  BEGIN SELECT RAISE(ABORT, 'release versions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS release_actions_immutable BEFORE UPDATE ON release_actions
  BEGIN SELECT RAISE(ABORT, 'sign-offs and decisions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS release_records_frozen_stays BEFORE UPDATE ON release_records
  WHEN OLD.frozen_version IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'record_frozen'); END;
"# },
    // Prompt 56: pausing new dispatch for one work order (a root task and its subtasks). One row per order, `revision` is the
    // compare-and-set fence between supervisors; a task deleted takes its row with it.
    Migration { name: "p56_dispatch_pauses", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p56_dispatch_pauses(
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL, paused INTEGER NOT NULL, revision INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '',
  paused_by TEXT, paused_at INTEGER, resumed_by TEXT, resumed_at INTEGER);
CREATE INDEX IF NOT EXISTS p56_dispatch_pauses_org ON p56_dispatch_pauses(org_id);
"# },
    // An org's staged rollouts of a new version (pilot workspaces first, broader only after checks pass); the record is JSON in
    // `body`, with the columns the catalog filters by kept beside it (docs/design/staged-rollout.md).
    Migration { name: "staged_rollouts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS rollouts(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL, stage TEXT NOT NULL,
  body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS rollouts_org ON rollouts(org_id, created_at);
"# },
    Migration { name: "rollouts_subject", hooks: &[], sql: "CREATE INDEX IF NOT EXISTS rollouts_subject ON rollouts(subject_id, created_at);" },
    // A request for a high-risk task's approval reaches the people who can decide it, once per task (notifications_shape).
    Migration { name: "review_request_notifications", hooks: &[notifications_shape], sql: "SELECT 1;" },
    // Why someone no longer sees a project or workspace they were removed from (`access_notices`): their next request there,
    // and their own `/me/access-notices`, explain it instead of a bare 404 (service::project_access).
    Migration { name: "access_notices", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS access_notices(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL,
  scope_name TEXT NOT NULL, removed_by TEXT NULL, via TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS access_notices_user ON access_notices(user_id, at DESC);
"# },
    // Notices name their project or workspace without a foreign key (the scope is one of two tables). Deleting a project
    // or workspace now drops its notices (`delete_project` / `delete_workspace`); this clears the ones left by earlier deletes.
    Migration { name: "access_notices_orphans", hooks: &[], sql: r#"
DELETE FROM access_notices WHERE (scope_kind = 'project' AND scope_id NOT IN (SELECT id FROM projects))
  OR (scope_kind = 'workspace' AND scope_id NOT IN (SELECT id FROM workspaces));
"# },
    // Each model-gateway decision (allowed, declined, waiting, failed) with its reason and cost, never the prompt, the reply
    // or a key: what a teammate sees about their own runs and an admin about the org's (`service::gateway_log`).
    Migration { name: "gateway_requests", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS org_gateway_requests(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL,
  client_request_id TEXT, run_id TEXT, model TEXT NOT NULL, provider_kind TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting','allowed','declined','failed')), reason TEXT, scope TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cost_micros INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS org_gateway_requests_at ON org_gateway_requests(org_id, at);
CREATE INDEX IF NOT EXISTS org_gateway_requests_run ON org_gateway_requests(org_id, run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS org_gateway_requests_client ON org_gateway_requests(org_id, client_request_id) WHERE client_request_id IS NOT NULL;
"# },
    // Prompt 52: an action parked at a team boundary until both teams have authorised the same terms. The terms and
    // both decisions live in `body`; `state` only ever moves away from 'parked' once.
    Migration { name: "boundary_releases", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS boundary_releases(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS boundary_releases_work_order ON boundary_releases(work_order_id, created_at);
"# },
    // Prompt 54: a frozen, redacted excerpt lent to one named run on a work order. The excerpt, its terms and who
    // read it live in `body`; `state` only ever moves from 'active' to 'revoked'.
    Migration { name: "evidence_grants", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS evidence_grants(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS evidence_grants_work_order ON evidence_grants(work_order_id, created_at);
"# },
    // Prompt 55: what a work order is to hand over and whether the asking team accepted it. One row per work order
    // (the unique key is what makes a second delivery impossible); the contract, every revision sent and every
    // verdict live in `body`.
    Migration { name: "deliverables", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS deliverables(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL UNIQUE REFERENCES work_orders(id) ON DELETE CASCADE,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
"# },
    // Portfolios (`service::portfolio`): projects a lead coordinates, the commitments each project chose to share, and the
    // cross-project dependencies on them. A withdrawn share keeps its row so a dependency can say it is no longer visible.
    Migration { name: "portfolios", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS portfolios(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
  lead_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS portfolio_projects(
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, PRIMARY KEY(portfolio_id, project_id));
CREATE TABLE IF NOT EXISTS portfolio_viewers(
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(portfolio_id, user_id));
CREATE TABLE IF NOT EXISTS portfolio_shares(
  id TEXT PRIMARY KEY, portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL, item_id TEXT NOT NULL,
  shared_by TEXT NOT NULL, shared_at INTEGER NOT NULL, withdrawn_at INTEGER NULL,
  UNIQUE(portfolio_id, kind, item_id));
CREATE TABLE IF NOT EXISTS portfolio_dependencies(
  id TEXT PRIMARY KEY, portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  share_id TEXT NOT NULL REFERENCES portfolio_shares(id) ON DELETE CASCADE,
  dependent_kind TEXT NOT NULL, dependent_id TEXT NOT NULL,
  dependent_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(share_id, dependent_kind, dependent_id));
"# },
    // The lead's review marks, for "changed since the last review".
    Migration { name: "portfolio_reviews", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS portfolio_reviews(
  id TEXT PRIMARY KEY, portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  reviewed_by TEXT NOT NULL, reviewed_at INTEGER NOT NULL, snapshot TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS portfolio_reviews_latest ON portfolio_reviews(portfolio_id, reviewed_at DESC);
"# },
    // Partner review pilot (docs/design/partner-review.md): an org's switch for it, and each read-only project artifact it
    // shared with one person on another portal. The record outlives its snapshot (no foreign key: the snapshot sweep
    // hard-deletes expired snapshots, and the origin team still sees what was shared, with whom, and how often it was
    // opened). At most one live partner share per snapshot.
    Migration { name: "fed_partner_shares", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS fed_share_pilot(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fed_shares(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  snapshot_id TEXT NOT NULL,
  title TEXT NOT NULL,
  recipient TEXT NOT NULL,
  conversation_id TEXT NULL,
  message_id TEXT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER NULL,
  revoked_by TEXT NULL,
  open_count INTEGER NOT NULL DEFAULT 0,
  last_opened_at INTEGER NULL);
CREATE INDEX IF NOT EXISTS fed_shares_org ON fed_shares(org_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS fed_shares_live ON fed_shares(snapshot_id) WHERE revoked_at IS NULL;
"# },
    // Person-to-person handoff of a parked Agent run (`service::handoffs`). A run has at most one live offer (`offered`)
    // or one taker (`accepted`), so two offers can never race; every transition is a compare-and-set on
    // `status = 'offered' AND version = ?`. Rows are never deleted while the project exists: the decided offers are the
    // run's change-of-owner trail.
    Migration { name: "run_handoffs", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS run_handoffs(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, run_id TEXT NOT NULL,
  from_user_id TEXT NOT NULL, to_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('offered','accepted','declined','withdrawn','expired')),
  version INTEGER NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL,
  completed_steps TEXT NOT NULL, evidence TEXT NOT NULL, decision TEXT NOT NULL, next_steps TEXT NOT NULL,
  choice TEXT NULL, continue_step TEXT NULL, reason TEXT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER NULL, decided_by TEXT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS run_handoffs_one_live ON run_handoffs(from_user_id, run_id) WHERE status IN ('offered','accepted');
CREATE INDEX IF NOT EXISTS run_handoffs_from ON run_handoffs(org_id, from_user_id, created_at);
CREATE INDEX IF NOT EXISTS run_handoffs_to ON run_handoffs(org_id, to_user_id, created_at);
CREATE INDEX IF NOT EXISTS run_handoffs_expiry ON run_handoffs(expires_at) WHERE status = 'offered';
"# },
    // Prompt 39: an external pull request or issue linked to the Mini task that holds its review (`service::external_review`).
    // A source per project and provider scope, one link per external item (`UNIQUE(source_id, item_ref)`), and each
    // signed delivery id recorded once, so a duplicate delivery is never applied twice.
    Migration { name: "p39_external_review", hooks: &[], sql: p39_external_review::SCHEMA },
    // Prompt 34: a recurring project check publishes each period's digest once (`service::check_digests`), and a project
    // update records who opened it.
    Migration { name: "p34_project_check_digest", hooks: &[], sql: p34_check_digest::SCHEMA },

    // Prompt 32: reviewing a versioned PDF together (reviews, revisions pointing at `document` snapshots, revision-tied comments).
    Migration { name: "p32_document_reviews", hooks: &[], sql: p32_doc_review::SCHEMA },

    // The organisation knowledge repository's index: repo connection, folders, entries, skipped paths and the
    // full-text table over the entries.
    Migration { name: "knowledge_index", hooks: &[], sql: knowledge::SCHEMA },
    // A team bot's tagline and look (`org_bots.tagline`, `org_bots.look_json`; null look: draw it from the bot's id, which is
    // what every bot made before this has). Added by the hook, not in the table's `CREATE`, as `orgs.shared_bots` was.
    Migration { name: "bot_identity", hooks: &[bot_identity], sql: "SELECT 1;" },
    Migration { name: "p83_playbook_publications", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS project_playbook_revisions (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  publisher_id TEXT NOT NULL, playbook_id TEXT NOT NULL, revision INTEGER NOT NULL,
  method_hash TEXT NOT NULL, title TEXT NOT NULL, method_json TEXT NOT NULL,
  published_at INTEGER NOT NULL, retired_at INTEGER,
  PRIMARY KEY(project_id, publisher_id, playbook_id, revision));
CREATE INDEX IF NOT EXISTS project_playbook_revisions_live
  ON project_playbook_revisions(project_id, published_at DESC) WHERE retired_at IS NULL;
"# },
    Migration { name: "p87_research_packet_revisions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS research_packet_revisions (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  packet_id TEXT NOT NULL, revision INTEGER NOT NULL,
  author_id TEXT NOT NULL, submission_id TEXT NOT NULL, content_hash TEXT NOT NULL,
  snapshot_id TEXT NOT NULL, published_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, packet_id, revision),
  UNIQUE (project_id, packet_id, submission_id));
"# },
    Migration { name: "p87_packet_snapshot_lookup", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS research_packet_snapshot ON research_packet_revisions(snapshot_id, project_id);
"# },
    Migration { name: "p43_handoff_preparations", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS handoff_preparations (
  id TEXT PRIMARY KEY, handoff_id TEXT NOT NULL REFERENCES run_handoffs(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL, instruction TEXT NOT NULL, prepared_at INTEGER NOT NULL, canceled_at INTEGER,
  UNIQUE (handoff_id, request_id));
CREATE UNIQUE INDEX IF NOT EXISTS handoff_one_preparation
  ON handoff_preparations(handoff_id) WHERE canceled_at IS NULL;
"# },
    Migration { name: "p43_handoff_dispatch", hooks: &[handoff_dispatch_columns], sql: "SELECT 1;" },
    Migration { name: "p61_agent_service_revisions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS agent_service_revisions (
  id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0),
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL, spec_json TEXT NOT NULL, retired INTEGER NOT NULL CHECK(retired IN (0,1)),
  created_at INTEGER NOT NULL, PRIMARY KEY(id, revision));
CREATE INDEX IF NOT EXISTS agent_service_org ON agent_service_revisions(org_id, created_at DESC, id);
"# },
    Migration { name: "p61_work_order_service", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS work_order_services (
  work_order_id TEXT PRIMARY KEY REFERENCES work_orders(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL, service_revision INTEGER NOT NULL,
  FOREIGN KEY(service_id,service_revision) REFERENCES agent_service_revisions(id,revision) ON DELETE CASCADE);
"# },
    Migration { name: "p65_service_stewardship", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS agent_service_transfers (
  id TEXT PRIMARY KEY, service_id TEXT NOT NULL, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  proposer_id TEXT NOT NULL, nominee_id TEXT NOT NULL, listing_revision INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('offered','accepted','declined','cancelled')),
  accepted_revision INTEGER, created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_agent_service_transfer ON agent_service_transfers(service_id) WHERE state='offered';
CREATE INDEX IF NOT EXISTS agent_service_transfer_history ON agent_service_transfers(service_id,created_at DESC,id DESC);
"# },
    Migration { name: "p44_workshop_publication_receipts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS workshop_publications (
  board_id TEXT NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL, workshop_key TEXT NOT NULL, digest TEXT NOT NULL, receipt_json TEXT NOT NULL,
  PRIMARY KEY(board_id,author_id,workshop_key));
"# },
    // Indexes only: no table or column changes. Three groups, each `IF NOT EXISTS` so a database that
    // already carries some of them (the first group used to be created on every open) takes the rest.
    Migration { name: "missing_indexes", hooks: &[], sql: r#"
-- Hot read paths and periodic sweeps.
CREATE INDEX IF NOT EXISTS tasks_workspace ON tasks(workspace_id);
CREATE INDEX IF NOT EXISTS tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tokens_expires ON tokens(expires_at);
CREATE INDEX IF NOT EXISTS project_updates_workspace ON project_updates(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS milestones_project ON milestones(project_id);
CREATE INDEX IF NOT EXISTS webhook_deliveries_org_pending ON webhook_deliveries(org_id, status, created_at);
CREATE INDEX IF NOT EXISTS fed_nonces_at ON fed_nonces(at);
CREATE INDEX IF NOT EXISTS oidc_states_expires ON oidc_states(expires_at);
CREATE INDEX IF NOT EXISTS portfolios_org ON portfolios(org_id);
CREATE INDEX IF NOT EXISTS portfolio_viewers_user ON portfolio_viewers(user_id);
CREATE INDEX IF NOT EXISTS portfolio_dependencies_portfolio ON portfolio_dependencies(portfolio_id);
CREATE INDEX IF NOT EXISTS org_gateway_requests_waiting ON org_gateway_requests(org_id, at) WHERE state = 'waiting';
CREATE INDEX IF NOT EXISTS org_gateway_requests_idempotency ON org_gateway_requests(org_id, user_id, client_request_id, at)
  WHERE client_request_id IS NOT NULL AND state IN ('waiting', 'allowed');
CREATE INDEX IF NOT EXISTS compute_jobs_runner ON compute_jobs(runner_id);
CREATE INDEX IF NOT EXISTS snapshots_org_project ON snapshots(org_id, project_id);
-- Child keys of rows the portal deletes (a workspace, a project, a task, a conversation, and what
-- those cascade to). Without an index on the child key, every deleted parent row scans the child table.
CREATE INDEX IF NOT EXISTS task_comment_threads_parent ON task_comment_threads(parent_id);
CREATE INDEX IF NOT EXISTS org_notifications_task ON org_notifications(task_id);
CREATE INDEX IF NOT EXISTS org_notifications_conversation ON org_notifications(conversation_id);
CREATE INDEX IF NOT EXISTS task_boards_workspace ON task_boards(workspace_id);
CREATE INDEX IF NOT EXISTS task_boards_project ON task_boards(project_id);
CREATE INDEX IF NOT EXISTS run_handoffs_project ON run_handoffs(project_id);
CREATE INDEX IF NOT EXISTS org_bots_workspace ON org_bots(workspace_id);
CREATE INDEX IF NOT EXISTS org_bot_members_workspace ON org_bot_members(workspace_id);
CREATE INDEX IF NOT EXISTS agent_service_revisions_workspace ON agent_service_revisions(workspace_id);
CREATE INDEX IF NOT EXISTS agent_service_transfers_workspace ON agent_service_transfers(workspace_id);
CREATE INDEX IF NOT EXISTS work_order_services_service ON work_order_services(service_id, service_revision);
CREATE INDEX IF NOT EXISTS p59_work_orders_decider ON p59_work_orders(decider_ws);
CREATE INDEX IF NOT EXISTS p59_work_orders_requester ON p59_work_orders(requester_ws);
CREATE INDEX IF NOT EXISTS portfolio_projects_project ON portfolio_projects(project_id);
CREATE INDEX IF NOT EXISTS portfolio_shares_project ON portfolio_shares(project_id);
CREATE INDEX IF NOT EXISTS portfolio_dependencies_dependent ON portfolio_dependencies(dependent_project_id);
-- Filters that had no index to use.
CREATE INDEX IF NOT EXISTS deliverables_org ON deliverables(org_id);
CREATE INDEX IF NOT EXISTS access_notices_scope ON access_notices(scope_kind, scope_id);
CREATE INDEX IF NOT EXISTS templates_scope ON templates(scope_kind, scope_id);
"# },
    Migration { name: "p91_playbook_successors", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS playbook_successors (
  project_id TEXT NOT NULL, publisher_id TEXT NOT NULL, playbook_id TEXT NOT NULL, revision INTEGER NOT NULL,
  next_publisher_id TEXT NOT NULL, next_playbook_id TEXT NOT NULL, next_revision INTEGER NOT NULL, next_hash TEXT NOT NULL,
  PRIMARY KEY (project_id, publisher_id, playbook_id, revision),
  FOREIGN KEY (project_id, publisher_id, playbook_id, revision)
    REFERENCES project_playbook_revisions(project_id, publisher_id, playbook_id, revision) ON DELETE CASCADE
);
"# },    // An org's tasks newest first ("My tasks", its keyset pages), all of them or one assignee's, without sorting.
    Migration { name: "tasks_org_created", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS tasks_org_created ON tasks(org_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS tasks_org_assignee_created ON tasks(org_id, assignee, created_at DESC, id);
"# },
    Migration { name: "p91_playbook_comparison", hooks: &[playbook_comparison_column], sql: "SELECT 1;" },
    Migration { name: "p91_retired_playbook_listing", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS project_playbook_revisions_retired
 ON project_playbook_revisions(project_id, publisher_id, published_at DESC, playbook_id, revision)
 WHERE retired_at IS NOT NULL;
"# },
    Migration { name: "p93_review_coverage", hooks: &[], sql: p93_review_coverage::SCHEMA },
    Migration { name: "p93_review_coverage_acceptance", hooks: &[review_coverage_acceptance], sql: "SELECT 1;" },
    Migration { name: "account_recovery", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS recovery_codes (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 code_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL
);
"# },
    Migration { name: "p93_review_coverage_proof", hooks: &[review_coverage_proof_column], sql: "SELECT 1;" },
    Migration { name: "p93_review_coverage_recipient", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS task_review_coverage_recipient
    ON task_review_coverage(to_user,expires_at) WHERE status IN ('offered','accepted');
"# },
    // `reviewed_completion_at`: a reviewer's newest completion of one task, from only the completion rows, instead of
    // every row of the actor (`audit_actor`) or of the org (`audit_org_at`).
    Migration { name: "p94_audit_review_completion", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS audit_review_completion
    ON audit(org_id, target_id, actor_user_id, at) WHERE action = 'task.review.complete';
"# },
    Migration { name: "p106_service_rehearsal_publications", hooks: &[], sql: p106_service_rehearsals::SCHEMA },
    Migration { name: "p106_service_rehearsal_decisions", hooks: &[], sql: p106_service_rehearsals::DECISIONS_SCHEMA },
    Migration { name: "p106_service_rehearsal_discovery", hooks: &[], sql: p106_service_rehearsals::DISCOVERY_INDEXES },
    Migration { name: "p66_shared_action_fixture_publications", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p66_shared_action_fixture_publications (
    owner_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision > 0),
    audience_workspace_id TEXT NOT NULL,
    contract_json TEXT NOT NULL,
    retired INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(owner_workspace_id, revision)
);
"# },
    Migration { name: "p66_shared_action_fixture_offers", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS p66_shared_action_fixture_offers
    ON p66_shared_action_fixture_publications(audience_workspace_id, owner_workspace_id, revision) WHERE retired=0;
"# },
    Migration { name: "p66_fixture_rehearsal_receipts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p66_fixture_rehearsal_receipts (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    actor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    request_fingerprint TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY(project_id, actor_user_id, request_id)
);
"# },
    Migration { name: "p67_goal_proposals", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p67_goal_proposals (
    portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    requesting_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision > 0),
    author_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    proposal_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(portfolio_id, requesting_workspace_id, revision),
    UNIQUE(portfolio_id, requesting_workspace_id, author_id, request_id)
);
"# },
    Migration { name: "p67_goal_options_index", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS p67_goal_options_orders ON work_orders(from_workspace_id, id);
"# },
    Migration { name: "p67_goal_team_reviews", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p67_goal_team_reviews (
    id TEXT PRIMARY KEY,
    portfolio_id TEXT NOT NULL,
    requester_workspace_id TEXT NOT NULL,
    proposal_revision INTEGER NOT NULL,
    recipient_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    review_binding TEXT NOT NULL,
    projection_json TEXT NOT NULL,
    shared_at INTEGER NOT NULL,
    FOREIGN KEY(portfolio_id, requester_workspace_id, proposal_revision)
      REFERENCES p67_goal_proposals(portfolio_id, requesting_workspace_id, revision) ON DELETE CASCADE,
    UNIQUE(portfolio_id, requester_workspace_id, proposal_revision, recipient_workspace_id)
);
"# },
    Migration { name: "p67_goal_team_decisions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p67_goal_team_decisions (
    share_id TEXT PRIMARY KEY REFERENCES p67_goal_team_reviews(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL,
    binding TEXT NOT NULL,
    choice TEXT NOT NULL CHECK (choice IN ('acknowledged','changes_requested')),
    reason TEXT,
    decided_at INTEGER NOT NULL
);
"# },
    Migration { name: "p67_goal_review_inbox_index", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS p67_goal_reviews_recipient ON p67_goal_team_reviews(recipient_workspace_id, id);
"# },
    Migration { name: "p67_goal_acceptance_holds", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p67_goal_acceptance_holds (
    id TEXT PRIMARY KEY,
    work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
    share_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    binding TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    released_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS p67_one_active_goal_hold ON p67_goal_acceptance_holds(work_order_id) WHERE released_at IS NULL;
"# },
    Migration { name: "p107_fixture_dispatches", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p107_fixture_dispatches (
    work_order_id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL UNIQUE,
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    binding TEXT NOT NULL,
    draft TEXT NOT NULL,
    queued_at INTEGER NOT NULL
);
-- Versions survive grant removals and ignore queue fairness and identical rewrites.
CREATE TABLE IF NOT EXISTS p107_pool_policy_versions (
    pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE,
    team_scope TEXT NOT NULL,
    version INTEGER NOT NULL,
    PRIMARY KEY(pool_id, team_scope)
);
CREATE TRIGGER IF NOT EXISTS p107_pool_status_version AFTER UPDATE OF status ON compute_pools
WHEN OLD.status IS NOT NEW.status BEGIN
    INSERT INTO p107_pool_policy_versions VALUES(NEW.id, '', 1)
    ON CONFLICT(pool_id, team_scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS p107_grant_insert_version AFTER INSERT ON compute_grants BEGIN
    INSERT INTO p107_pool_policy_versions VALUES(NEW.pool_id, NEW.team_org_id, 1)
    ON CONFLICT(pool_id, team_scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS p107_grant_policy_version AFTER UPDATE OF max_concurrent, max_queued, terms_ref ON compute_grants
WHEN OLD.max_concurrent IS NOT NEW.max_concurrent OR OLD.max_queued IS NOT NEW.max_queued OR OLD.terms_ref IS NOT NEW.terms_ref BEGIN
    INSERT INTO p107_pool_policy_versions VALUES(NEW.pool_id, NEW.team_org_id, 1)
    ON CONFLICT(pool_id, team_scope) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER IF NOT EXISTS p107_grant_delete_version AFTER DELETE ON compute_grants
WHEN EXISTS (SELECT 1 FROM compute_pools WHERE id=OLD.pool_id) BEGIN
    INSERT INTO p107_pool_policy_versions VALUES(OLD.pool_id, OLD.team_org_id, 1)
    ON CONFLICT(pool_id, team_scope) DO UPDATE SET version=version+1;
END;
"# },
    Migration { name: "p107_fixture_dispatch_controls", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p107_fixture_dispatch_controls (
    job_id TEXT NOT NULL REFERENCES p107_fixture_dispatches(job_id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('hold','release')),
    binding TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY(job_id, version),
    UNIQUE(job_id, actor_id, request_id)
);
"# },
    Migration { name: "p107_fixture_dispatch_review_revisions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p107_fixture_dispatch_review_revisions (
    job_id TEXT NOT NULL REFERENCES p107_fixture_dispatches(job_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    binding TEXT NOT NULL,
    contract_binding TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY(job_id, revision),
    UNIQUE(job_id, actor_id, request_id)
);
"# },
    Migration { name: "p107_fixture_result_publications", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p107_fixture_result_publications (
    job_id TEXT PRIMARY KEY NOT NULL REFERENCES p107_fixture_dispatches(job_id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL, request_id TEXT NOT NULL, review_binding TEXT NOT NULL,
    approval_revision INTEGER NOT NULL, sum INTEGER NOT NULL,
    observed_at INTEGER NOT NULL, published_at INTEGER NOT NULL
);
"# },
    Migration { name: "p109_task_merge_receipts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p109_task_merge_receipts (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL, request_id TEXT NOT NULL, merge_revision TEXT NOT NULL,
    fingerprint TEXT NOT NULL, applied INTEGER NOT NULL, recorded_at INTEGER NOT NULL,
    PRIMARY KEY(task_id, actor_id, request_id)
);
"# },
    Migration { name: "p69_partner_order_drafts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_order_drafts (
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    review_digest TEXT NOT NULL,
    recipient TEXT NOT NULL,
    objective TEXT NOT NULL,
    acceptance_condition TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    PRIMARY KEY(org_id, author_id, request_id)
);
"# },
    Migration { name: "p69_partner_draft_discovery", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS p69_partner_drafts_by_author_and_time
    ON p69_partner_order_drafts(org_id, author_id, saved_at DESC, request_id DESC);
"# },
    Migration { name: "p69_partner_draft_discard", hooks: &[partner_draft_discard_column], sql: "SELECT 1;" },
    Migration { name: "p69_partner_proposals", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_proposals (
    org_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    send_digest TEXT NOT NULL,
    message_id TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(org_id, author_id, request_id),
    FOREIGN KEY(org_id, author_id, request_id) REFERENCES p69_partner_order_drafts(org_id, author_id, request_id) ON DELETE CASCADE
);
"# },
    Migration { name: "p69_partner_proposal_history", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS p69_partner_proposals_by_author_and_time
    ON p69_partner_proposals(org_id, author_id, created_at DESC, request_id DESC);
"# },
    Migration { name: "p69_partner_proposal_delivery_result", hooks: &[partner_proposal_delivery_column], sql: "SELECT 1;" },
    Migration { name: "p69_partner_proposal_acceptance", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_proposal_acceptance (
    message_id TEXT NOT NULL PRIMARY KEY REFERENCES p69_partner_proposals(message_id) ON DELETE CASCADE,
    review_digest TEXT NOT NULL,
    accepted_at INTEGER NOT NULL
);
"# },
    Migration { name: "p69_partner_proposal_counters", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_proposal_counters (
    message_id TEXT NOT NULL PRIMARY KEY REFERENCES p69_partner_proposals(message_id) ON DELETE CASCADE,
    base_digest TEXT NOT NULL,
    counter_digest TEXT NOT NULL,
    objective TEXT NOT NULL,
    acceptance_condition TEXT NOT NULL,
    proposed_at INTEGER NOT NULL
);
"# },
    Migration { name: "p69_partner_counter_decisions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_counter_decisions (
    message_id TEXT NOT NULL PRIMARY KEY REFERENCES p69_partner_proposal_counters(message_id) ON DELETE CASCADE,
    counter_digest TEXT NOT NULL,
    choice TEXT NOT NULL CHECK(choice IN ('accept','decline')),
    decided_at INTEGER NOT NULL
);
"# },
    Migration { name: "p69_partner_proposal_withdrawals", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_proposal_withdrawals (
    message_id TEXT NOT NULL PRIMARY KEY REFERENCES p69_partner_proposals(message_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision IN (1,2)),
    digest TEXT NOT NULL,
    withdrawn_at INTEGER NOT NULL
);
"# },
    Migration { name: "p69_partner_proposal_results", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_proposal_results (
    message_id TEXT NOT NULL PRIMARY KEY REFERENCES p69_partner_proposals(message_id) ON DELETE CASCADE,
    agreement_revision INTEGER NOT NULL CHECK(agreement_revision IN (1,2)),
    agreement_digest TEXT NOT NULL,
    share_id TEXT NOT NULL,
    result_digest TEXT NOT NULL,
    attached_at INTEGER NOT NULL
);
"# },
    Migration { name: "p69_partner_result_acceptance", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p69_partner_result_acceptance (
    message_id TEXT NOT NULL PRIMARY KEY REFERENCES p69_partner_proposal_results(message_id) ON DELETE CASCADE,
    result_digest TEXT NOT NULL,
    accepted_at INTEGER NOT NULL
);
"# },
    Migration { name: "p110_assigned_agent_admissions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p110_assigned_agent_admissions (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    assignee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reviewed_revision TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    intent_digest TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    UNIQUE(task_id, assignee_id, operation_id),
    UNIQUE(task_id, reviewed_revision)
);
"# },
    Migration { name: "p110_assigned_agent_plan_results", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p110_assigned_agent_plan_results (
    id TEXT PRIMARY KEY,
    admission_id TEXT NOT NULL UNIQUE REFERENCES p110_assigned_agent_admissions(id) ON DELETE CASCADE,
    output TEXT NOT NULL,
    digest TEXT NOT NULL,
    saved_at INTEGER NOT NULL
);
"# },
    Migration { name: "p110_assigned_agent_review_receipts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p110_assigned_agent_review_receipts (
    admission_id TEXT PRIMARY KEY REFERENCES p110_assigned_agent_admissions(id) ON DELETE CASCADE,
    result_id TEXT NOT NULL UNIQUE REFERENCES p110_assigned_agent_plan_results(id) ON DELETE CASCADE,
    reviewer_id TEXT NOT NULL,
    workflow_revision TEXT NOT NULL,
    review_column TEXT NOT NULL,
    preview_digest TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    request_digest TEXT NOT NULL
);
"# },
    Migration { name: "p110_assigned_agent_review_task_revision", hooks: &[assigned_agent_review_task_revision_column], sql: "SELECT 1;" },
    Migration { name: "p110_assigned_agent_plan_signoffs", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p110_assigned_agent_plan_signoffs (
    result_id TEXT PRIMARY KEY REFERENCES p110_assigned_agent_review_receipts(result_id) ON DELETE CASCADE,
    recorded_at INTEGER NOT NULL
);
"# },
    Migration { name: "p115_fixture_review_goal_replacement", hooks: &[fixture_review_goal_replacement_column], sql: "SELECT 1;" },
    Migration { name: "p119_compute_submission_receipts", hooks: &[], sql: crate::compute_pool::sqlite::SUBMISSION_RECEIPTS_SQL },
    Migration { name: "p119_compute_submission_closures", hooks: &[], sql: crate::compute_pool::sqlite::SUBMISSION_CLOSURES_SQL },
    Migration { name: "p121_packet_reservations", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS research_packet_reservations (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    packet_id TEXT NOT NULL,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    base_revision INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS packet_reservation_author ON research_packet_reservations(author_id, expires_at);
CREATE INDEX IF NOT EXISTS packet_reservation_expiry ON research_packet_reservations(expires_at);
"# },
    Migration { name: "p121_packet_reservation_closure", hooks: &[packet_reservation_closed_column], sql: "SELECT 1;" },
    Migration { name: "p121_packet_prepare_key", hooks: &[packet_prepare_key_column], sql: "SELECT 1;" },
    Migration { name: "p122_rehearsal_decision_feedback", hooks: &[rehearsal_decision_feedback_column], sql: "SELECT 1;" },
    Migration { name: "p125_partner_result_change_requests", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p125_partner_result_change_requests (
    message_id TEXT NOT NULL PRIMARY KEY REFERENCES p69_partner_proposal_results(message_id) ON DELETE CASCADE,
    result_digest TEXT NOT NULL,
    note TEXT NOT NULL,
    requested_at INTEGER NOT NULL
);
"# },
    Migration { name: "p126_private_partner_result_replacements", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p126_private_partner_result_replacements (
    message_id TEXT NOT NULL REFERENCES p69_partner_proposal_results(message_id) ON DELETE CASCADE,
    previous_result_digest TEXT NOT NULL,
    share_id TEXT NOT NULL,
    result_digest TEXT NOT NULL,
    review_digest TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    PRIMARY KEY(message_id, previous_result_digest)
);
"# },
    Migration { name: "p126_published_partner_result_replacements", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p126_published_partner_result_replacements (
    message_id TEXT NOT NULL,
    previous_result_digest TEXT NOT NULL,
    published_at INTEGER NOT NULL,
    PRIMARY KEY(message_id, previous_result_digest),
    FOREIGN KEY(message_id, previous_result_digest) REFERENCES p126_private_partner_result_replacements(message_id, previous_result_digest) ON DELETE CASCADE
);
"# },
    Migration { name: "p126_partner_result_revision_approvals", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p126_partner_result_revision_approvals (
    message_id TEXT NOT NULL,
    previous_result_digest TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version=2),
    result_digest TEXT NOT NULL,
    recipient TEXT NOT NULL,
    accepted_at INTEGER NOT NULL,
    PRIMARY KEY(message_id, previous_result_digest),
    FOREIGN KEY(message_id, previous_result_digest) REFERENCES p126_published_partner_result_replacements(message_id, previous_result_digest) ON DELETE CASCADE
);
"# },
    Migration { name: "p129_work_order_assignment_offers", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS work_order_assignment_offers (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
    lead_id TEXT NOT NULL,
    nominee_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    review_binding TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('offered','accepted','declined','withdrawn')),
    UNIQUE(order_id, lead_id, request_id)
);
CREATE INDEX IF NOT EXISTS work_order_assignment_offers_active ON work_order_assignment_offers(order_id,state,expires_at);
"# },
    Migration { name: "gateway_usage_review_refs", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS org_gateway_usage_review_refs(
  request_id TEXT PRIMARY KEY REFERENCES org_gateway_requests(id) ON DELETE CASCADE,
  provider_reference TEXT NOT NULL);
"# },
    Migration { name: "gateway_usage_hold_releases", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS org_gateway_usage_hold_releases(
  request_id TEXT PRIMARY KEY REFERENCES org_gateway_requests(id) ON DELETE CASCADE,
  reviewed_updated_at INTEGER NOT NULL, released_micros INTEGER NOT NULL,
  provider_reference TEXT NOT NULL, evidence_reference TEXT NOT NULL,
  released_by TEXT NOT NULL, released_at INTEGER NOT NULL);
"# },
    Migration { name: "gateway_usage_hold_charges", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS org_gateway_usage_hold_charges(
  request_id TEXT PRIMARY KEY REFERENCES org_gateway_requests(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  reviewed_updated_at INTEGER NOT NULL, held_micros INTEGER NOT NULL,
  provider_kind TEXT NOT NULL, provider_reference TEXT NOT NULL, evidence_reference TEXT NOT NULL,
  recorded_by TEXT NOT NULL, recorded_at INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cost_micros INTEGER NOT NULL,
  UNIQUE(org_id, provider_kind, provider_reference));
"# },
    Migration { name: "gateway_usage_review_closures", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS org_gateway_usage_review_closures(
  request_id TEXT NOT NULL REFERENCES org_gateway_requests(id) ON DELETE CASCADE,
  reviewed_updated_at INTEGER NOT NULL, next_reviewed_updated_at INTEGER NOT NULL,
  held_micros INTEGER NOT NULL, provider_reference TEXT NOT NULL, closed_by TEXT NOT NULL, closed_at INTEGER NOT NULL,
  PRIMARY KEY(request_id, reviewed_updated_at),
  CHECK(next_reviewed_updated_at > reviewed_updated_at));
"# },
    Migration { name: "gateway_estimate_corrections", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS org_gateway_estimate_corrections(
  request_id TEXT PRIMARY KEY REFERENCES org_gateway_requests(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  provider_kind TEXT NOT NULL, provider_reference TEXT NOT NULL, receipt_json TEXT NOT NULL,
  UNIQUE(org_id, provider_kind, provider_reference));
"# },
    Migration { name: "p133_assigned_agent_plan_changes", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p133_assigned_agent_plan_changes (
    result_id TEXT PRIMARY KEY REFERENCES p110_assigned_agent_review_receipts(result_id) ON DELETE CASCADE,
    feedback TEXT NOT NULL CHECK(length(feedback) BETWEEN 1 AND 2000),
    recorded_at INTEGER NOT NULL
);
"# },
    Migration { name: "p133_assigned_agent_revision_drafts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p133_assigned_agent_revision_drafts (
    id TEXT PRIMARY KEY,
    admission_id TEXT NOT NULL UNIQUE REFERENCES p110_assigned_agent_admissions(id) ON DELETE CASCADE,
    original_result_id TEXT NOT NULL UNIQUE REFERENCES p133_assigned_agent_plan_changes(result_id) ON DELETE CASCADE,
    output TEXT NOT NULL, digest TEXT NOT NULL, preview_digest TEXT NOT NULL,
    saved_at INTEGER NOT NULL
);
"# },
    Migration { name: "p133_assigned_agent_revision_publications", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p133_assigned_agent_revision_publications (
    draft_id TEXT PRIMARY KEY REFERENCES p133_assigned_agent_revision_drafts(id) ON DELETE CASCADE,
    reviewer_id TEXT NOT NULL, workflow_revision TEXT NOT NULL, reviewed_revision TEXT NOT NULL,
    published_at INTEGER NOT NULL, request_digest TEXT NOT NULL
);
"# },
    Migration { name: "p133_assigned_agent_revision_decisions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p133_assigned_agent_revision_decisions (
    draft_id TEXT PRIMARY KEY REFERENCES p133_assigned_agent_revision_publications(draft_id) ON DELETE CASCADE,
    decision TEXT NOT NULL, feedback TEXT, recorded_at INTEGER NOT NULL,
    CHECK((decision='signed-off' AND feedback IS NULL) OR
          (decision='changes-requested' AND feedback IS NOT NULL AND length(feedback) BETWEEN 1 AND 2000))
);
"# },
    Migration { name: "p136_assigned_plan_change_notifications", hooks: &[notifications_shape], sql: "SELECT 1;" },
    Migration { name: "p136_assigned_plan_revision_notifications", hooks: &[notifications_shape], sql: "SELECT 1;" },
    Migration { name: "p136_assigned_plan_decision_notifications", hooks: &[notifications_shape], sql: "SELECT 1;" },
    Migration { name: "p137_assigned_plan_successor_drafts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p137_assigned_plan_successor_drafts (
    id TEXT PRIMARY KEY,
    admission_id TEXT NOT NULL REFERENCES p110_assigned_agent_admissions(id) ON DELETE CASCADE,
    original_result_id TEXT NOT NULL,
    parent_id TEXT NOT NULL,
    output TEXT NOT NULL,
    digest TEXT NOT NULL,
    preview_digest TEXT NOT NULL,
    request_digest TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    UNIQUE(admission_id,parent_id)
);
"# },
    Migration { name: "p137_assigned_plan_successor_publications", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p137_assigned_plan_successor_publications (
    draft_id TEXT PRIMARY KEY REFERENCES p137_assigned_plan_successor_drafts(id) ON DELETE CASCADE,
    reviewer_id TEXT NOT NULL,
    workflow_revision TEXT NOT NULL,
    reviewed_revision TEXT NOT NULL,
    published_at INTEGER NOT NULL,
    request_digest TEXT NOT NULL
);
"# },
    Migration { name: "p137_assigned_plan_successor_decisions", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS p137_assigned_plan_successor_decisions (
    draft_id TEXT PRIMARY KEY REFERENCES p137_assigned_plan_successor_publications(draft_id) ON DELETE CASCADE,
    decision TEXT NOT NULL,
    feedback TEXT,
    recorded_at INTEGER NOT NULL,
    CHECK((decision='signed-off' AND feedback IS NULL) OR
          (decision='changes-requested' AND feedback IS NOT NULL AND length(feedback) BETWEEN 1 AND 2000))
);
"# },
    Migration { name: "p138_assigned_plan_successor_notifications", hooks: &[notifications_shape], sql: "SELECT 1;" },
    Migration { name: "canvas_workshop_close_receipts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS canvas_workshop_close_receipts(
  org_id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, app_id TEXT NOT NULL, room TEXT NOT NULL,
  workshop_id TEXT NOT NULL, seal TEXT NOT NULL, counted_json TEXT NOT NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room, workshop_id),
  FOREIGN KEY(org_id, scope_kind, scope_id, app_id, room)
    REFERENCES collab_rooms(org_id, scope_kind, scope_id, app_id, room) ON DELETE CASCADE);
"# },
    Migration { name: "service_pilot_plan_reviews", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS service_pilot_plans (
    publication_id TEXT PRIMARY KEY NOT NULL REFERENCES service_rehearsal_publications(id) ON DELETE CASCADE,
    digest TEXT NOT NULL CHECK(length(digest) = 64), snapshot_json TEXT NOT NULL, shared_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS service_pilot_plan_decisions (
    publication_id TEXT NOT NULL REFERENCES service_pilot_plans(publication_id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('owner', 'independentReviewer')),
    choice TEXT NOT NULL CHECK(choice IN ('recommend', 'hold')),
    recorded_at INTEGER NOT NULL,
    PRIMARY KEY(publication_id, role)
);
CREATE TRIGGER IF NOT EXISTS service_pilot_plan_immutable BEFORE UPDATE ON service_pilot_plans
BEGIN SELECT RAISE(ABORT, 'pilot plan snapshot is immutable'); END;
CREATE TRIGGER IF NOT EXISTS service_pilot_plan_decision_immutable BEFORE UPDATE ON service_pilot_plan_decisions
BEGIN SELECT RAISE(ABORT, 'pilot plan decision is immutable'); END;
"# },
    Migration { name: "research_packet_correction_requests", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS research_packet_corrections (
    project_id TEXT NOT NULL, packet_id TEXT NOT NULL, revision INTEGER NOT NULL,
    snapshot_id TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
    id TEXT PRIMARY KEY NOT NULL, author_id TEXT NOT NULL, requester_id TEXT NOT NULL, request_key TEXT NOT NULL,
    note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 500), created_at INTEGER NOT NULL,
    CHECK(author_id <> requester_id), UNIQUE(project_id, packet_id, requester_id, request_key),
    FOREIGN KEY(project_id, packet_id, revision) REFERENCES research_packet_revisions(project_id, packet_id, revision) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS research_packet_corrections_scope ON research_packet_corrections(project_id,packet_id,revision,created_at,id);
CREATE TRIGGER IF NOT EXISTS research_packet_correction_immutable BEFORE UPDATE ON research_packet_corrections
BEGIN SELECT RAISE(ABORT, 'packet correction request is immutable'); END;
"# },
    Migration { name: "research_packet_correction_responses", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS research_packet_correction_responses (
    correction_id TEXT PRIMARY KEY NOT NULL REFERENCES research_packet_corrections(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK(action IN ('acknowledged','declined')), recorded_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS research_packet_correction_response_immutable BEFORE UPDATE ON research_packet_correction_responses
BEGIN SELECT RAISE(ABORT, 'packet correction response is immutable'); END;
"# },
    #[cfg(feature = "agent-progress-checkpoints")]
    Migration { name: "agent_progress_checkpoints", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS agent_progress_checkpoints (
    id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_key TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','waiting-for-review','outcome-unknown','not-running')),
    observed_at INTEGER NOT NULL, shared_at INTEGER NOT NULL, revoked_at INTEGER,
    CHECK(from_user_id <> to_user_id), UNIQUE(project_id,from_user_id,request_key)
);
CREATE TRIGGER IF NOT EXISTS agent_progress_immutable
BEFORE UPDATE ON agent_progress_checkpoints
WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.id <> OLD.id OR NEW.project_id <> OLD.project_id
    OR NEW.from_user_id <> OLD.from_user_id OR NEW.to_user_id <> OLD.to_user_id
    OR NEW.request_key <> OLD.request_key OR NEW.status <> OLD.status OR NEW.observed_at <> OLD.observed_at OR NEW.shared_at <> OLD.shared_at
BEGIN SELECT RAISE(ABORT, 'progress checkpoint is immutable'); END;
"# },
    #[cfg(feature = "agent-progress-checkpoints")]
    Migration { name: "agent_progress_checkpoint_retention", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS agent_progress_due ON agent_progress_checkpoints(shared_at,id);
CREATE INDEX IF NOT EXISTS agent_progress_recent ON agent_progress_checkpoints(project_id,from_user_id,shared_at);
"# },
    Migration { name: "research_packet_correction_follow_ups", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS research_packet_correction_follow_ups (
    correction_id TEXT PRIMARY KEY NOT NULL REFERENCES research_packet_correction_responses(correction_id) ON DELETE CASCADE,
    target_revision INTEGER NOT NULL CHECK(target_revision > 0), target_snapshot_id TEXT NOT NULL, recorded_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS research_packet_correction_follow_up_immutable BEFORE UPDATE ON research_packet_correction_follow_ups
BEGIN SELECT RAISE(ABORT, 'packet correction follow-up is immutable'); END;
"# },
    Migration { name: "research_packet_correction_follow_up_closures", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS research_packet_correction_follow_up_closures (
    correction_id TEXT NOT NULL REFERENCES research_packet_correction_responses(correction_id) ON DELETE CASCADE,
    attempt_id TEXT NOT NULL, target_revision INTEGER NOT NULL CHECK(target_revision > 0),
    target_snapshot_id TEXT NOT NULL, closed_at INTEGER NOT NULL,
    PRIMARY KEY(correction_id, attempt_id)
);
CREATE TRIGGER IF NOT EXISTS research_packet_correction_follow_up_closure_immutable
BEFORE UPDATE ON research_packet_correction_follow_up_closures
BEGIN SELECT RAISE(ABORT, 'packet correction follow-up closure is immutable'); END;
"# },
    Migration { name: "rollout_reviewed_promotion_receipts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS rollout_reviewed_promotion_receipts (
    rollout_id TEXT PRIMARY KEY NOT NULL REFERENCES rollouts(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL, expected_review TEXT NOT NULL, offered_version TEXT NOT NULL, promoted_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS rollout_reviewed_promotion_receipt_immutable
BEFORE UPDATE ON rollout_reviewed_promotion_receipts
BEGIN SELECT RAISE(ABORT, 'reviewed rollout promotion receipt is immutable'); END;
"# },
    Migration { name: "rollout_promotion_attempt_outcomes", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS rollout_promotion_attempt_outcomes (
    rollout_id TEXT NOT NULL REFERENCES rollouts(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL, attempt_id TEXT NOT NULL, expected_review TEXT NOT NULL,
    offered_version TEXT NOT NULL, recorded INTEGER NOT NULL CHECK(recorded IN (0,1)),
    decided_at INTEGER NOT NULL CHECK(decided_at > 0),
    PRIMARY KEY(rollout_id, actor_id, attempt_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_recorded_rollout_promotion_attempt
ON rollout_promotion_attempt_outcomes(rollout_id) WHERE recorded=1;
CREATE TRIGGER IF NOT EXISTS rollout_promotion_attempt_outcome_immutable
BEFORE UPDATE ON rollout_promotion_attempt_outcomes
BEGIN SELECT RAISE(ABORT, 'rollout promotion attempt outcome is immutable'); END;
"# },
    Migration { name: "walkthrough_share_receipts", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS walkthrough_share_receipts(
  org_id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, app_id TEXT NOT NULL, room TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, operation_id TEXT NOT NULL,
  started INTEGER NOT NULL, portal_epoch INTEGER NOT NULL, revision INTEGER NOT NULL, step INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room, actor_id, operation_id),
  FOREIGN KEY(org_id, scope_kind, scope_id, app_id, room)
    REFERENCES collab_rooms(org_id, scope_kind, scope_id, app_id, room) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS walkthrough_share_receipt_expiry ON walkthrough_share_receipts(expires_at);
"# },
    // What people say about themselves (service::profiles). Their hours stay in the room `core/about`.
    Migration { name: "member_profiles", hooks: &[], sql: profiles::SCHEMA },
    Migration { name: "workspace_access_requests", hooks: &[], sql: workspace_access::SCHEMA },
    // A removed teammate asking to be let back into a project, and the notices they have put away (service::project_access).
    Migration { name: "project_access_requests", hooks: &[project_access_request::dismissed_column], sql: project_access_request::SCHEMA },
    Migration { name: "manual_checkin_operations", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS project_checkin_operations(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  update_id TEXT UNIQUE REFERENCES project_updates(id) ON DELETE SET NULL,
  PRIMARY KEY(org_id, project_id, author_id, operation_id));
CREATE INDEX IF NOT EXISTS project_checkin_operations_project ON project_checkin_operations(project_id);
"# },
    Migration { name: "workspace_access_withdrawal_receipts", hooks: &[], sql: workspace_access::WITHDRAWAL_RECEIPTS },
    Migration { name: "workspace_access_withdrawal_history_index", hooks: &[], sql: r#"
CREATE INDEX IF NOT EXISTS workspace_access_withdrawal_history
ON workspace_access_withdrawal_receipts(org_id, user_id, withdrawn_at DESC, id DESC);
"# },
    Migration { name: "template_creation_operations", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS template_creation_operations(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  template_id TEXT UNIQUE REFERENCES templates(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, actor_id, operation_id));
"# },
    // The column is added by a hook, so the migration runs again harmlessly over a database that has it (a database from
    // before names runs every later migration again).
    Migration { name: "template_creation_closure", hooks: &[template_creation_closed_column], sql: "SELECT 1;" },
    // An admin's yes on an agent request covers this one request (`once`) or the rest of its task (`task`), where the Mac's
    // card offered a task yes (TRUST-SPEC.md 5.11, plan row 12). Never a lasting rule (T7). The column is added by a hook,
    // so the migration runs again harmlessly over a database that has it.
    Migration { name: "agent_request_allowed_for", hooks: &[agent_request_allowed_for_column], sql: "SELECT 1;" },
    // Webhook inboxes: a public address the portal answers for a host that has none, and the deliveries waiting for
    // that host to drain (`service::webhook_inbox`).
    Migration { name: "webhook_inboxes", hooks: &[], sql: webhook_inbox::SCHEMA },
    // The highest delivery a drain has returned, which an acknowledgement may not pass (`webhook_inboxes.read_seq`).
    // The column is added by a hook, so the migration runs again harmlessly over a database that has it.
    Migration { name: "webhook_inbox_read_seq", hooks: &[webhook_inbox_read_seq_column], sql: "SELECT 1;" },
    Migration { name: "collab_room_generation", hooks: &[collab_room_generation_column], sql: "SELECT 1;" },
    Migration { name: "perf_collab_and_mentions_v1", hooks: &[perf_collab_and_mentions_columns], sql: r#"
CREATE INDEX IF NOT EXISTS collab_entries_tomb
  ON collab_entries(org_id, scope_kind, scope_id, app_id, room, at) WHERE tomb = 1;
CREATE INDEX IF NOT EXISTS users_name_compact ON users(REPLACE(name, ' ', ''));
"# },
    // An organisation page (D93) is a shared snapshot its author can bring up to date: which revision it is, and who changed it when.
    Migration { name: "org_pages", hooks: &[org_page_columns], sql: "SELECT 1;" },
    // An app shared with named people of a workspace or project (`listings.people_json`), and the inbox rows that tell people
    // about a shared app (docs/design/builder-share.md). In a table of their own: they point at a listing, not at a task or message.
    Migration { name: "listing_people", hooks: &[listing_people_column], sql: r#"
CREATE TABLE IF NOT EXISTS listing_notices(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  listing_id TEXT NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('app_shared','app_review','app_decided')),
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL, read_at INTEGER NULL,
  UNIQUE(listing_id, kind, recipient_id));
CREATE INDEX IF NOT EXISTS listing_notices_inbox ON listing_notices(org_id, recipient_id, created_at DESC);
"# },
    // What somebody gave their teammates, for the inbox's "Waiting on others".
    Migration { name: "tasks_given", hooks: &[], sql: "CREATE INDEX IF NOT EXISTS tasks_org_giver_created ON tasks(org_id, assigned_by, created_at DESC, id) WHERE assigned_by IS NOT NULL;" },
    // Marks on a message (docs/design/collaboration-framework.md § Answering with one press).
    Migration { name: "message_reactions", hooks: &[], sql: "CREATE TABLE IF NOT EXISTS message_reactions(message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, emoji TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(message_id, emoji, user_id)) WITHOUT ROWID;" },
    // When its author corrected a message, or took it back (docs/design/collaboration-framework.md § Correcting a message).
    Migration { name: "message_changes", hooks: &[message_change_columns], sql: "SELECT 1;" },
    // Messages kept at the top of their conversation (docs/design/collaboration-framework.md § Kept at the top).
    Migration { name: "message_pins", hooks: &[], sql: "CREATE TABLE IF NOT EXISTS message_pins(conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, by_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(conversation_id, message_id)) WITHOUT ROWID;" },
    // Polls in a conversation, and the votes (docs/design/collaboration-framework.md § Polls).
    Migration { name: "message_polls", hooks: &[], sql: message_polls::SCHEMA },
    // A person's own messages that wait for their time, and the ones they saved (docs/design/collaboration-framework.md).
    Migration { name: "messages_later", hooks: &[], sql: message_later::LATER },
    Migration { name: "messages_saved", hooks: &[], sql: message_later::SAVED },
    // Thanks between people (docs/PORTAL_API.md, "Thanks").
    Migration { name: "thanks", hooks: &[], sql: thanks::SCHEMA },
    // What somebody asked their teammates to look at, for the inbox's "Waiting on others" (`org_notifications_look`).
    Migration { name: "looks_asked", hooks: &[notifications_shape], sql: "SELECT 1;" },
    // Tasks a team deleted, kept for 30 days so they can be brought back (docs/design/shared-history.md § Board).
    Migration { name: "deleted_tasks", hooks: &[], sql: deleted_tasks::SCHEMA },
    // Who an entry of a core room has named, so an Undo can put a teammate's name back (service/collab_actors.rs).
    Migration { name: "collab_named", hooks: &[], sql: r#"
CREATE TABLE IF NOT EXISTS collab_named(
  org_id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, app_id TEXT NOT NULL, room TEXT NOT NULL,
  key TEXT NOT NULL, named_json TEXT NOT NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room, key),
  FOREIGN KEY(org_id, scope_kind, scope_id, app_id, room)
    REFERENCES collab_rooms(org_id, scope_kind, scope_id, app_id, room) ON DELETE CASCADE);
"# },
    // What a removal or a deletion ends from now on, for the ones before it: open invites to and from a removed member,
    // their portfolio seats, and the snapshots of a deleted project or workspace.
    Migration { name: "ended_with_their_scope", hooks: &[], sql: r#"
UPDATE invites SET revoked_at = CAST(strftime('%s','now') AS INTEGER) * 1000
WHERE accepted_at IS NULL AND revoked_at IS NULL AND EXISTS (
  SELECT 1 FROM org_members m JOIN users u ON u.id = m.user_id
  WHERE m.org_id = invites.org_id AND m.status = 'removed'
    AND ((m.user_id = invites.created_by AND u.is_operator = 0) OR (u.email = invites.email AND invites.created_at <= m.offboard_at)));
DELETE FROM portfolio_viewers WHERE EXISTS (
  SELECT 1 FROM portfolios p JOIN org_members m ON m.org_id = p.org_id
  WHERE p.id = portfolio_viewers.portfolio_id AND m.user_id = portfolio_viewers.user_id AND m.status = 'removed');
UPDATE snapshots SET revoked_at = CAST(strftime('%s','now') AS INTEGER) * 1000
WHERE revoked_at IS NULL AND CASE WHEN project_id IS NOT NULL THEN project_id NOT IN (SELECT id FROM projects)
  ELSE workspace_id IS NOT NULL AND workspace_id NOT IN (SELECT id FROM workspaces) END;
"# },
    // What admins tell the organisation or a workspace, and who read it (service/announcements.rs).
    Migration { name: "announcements", hooks: &[], sql: announcement::SCHEMA },
    // Whether a shared app keeps to the style and rules of its place, and who looked (service/vibe.rs).
    Migration { name: "vibe_checks", hooks: &[], sql: vibe::SCHEMA },
    // Who is away on which days, and who covers (service/time_away.rs).
    Migration { name: "time_away", hooks: &[], sql: time_away::SCHEMA },
    // Organisation-shared Builder starters (service/builder_starters.rs).
    Migration { name: "builder_starters", hooks: &[], sql: builder_starters::SCHEMA },
    // How many people opened a shared app in a week, never who (service/app_use.rs).
    Migration { name: "app_use", hooks: &[], sql: app_use::SCHEMA },
    // Who looks after a shared app, who is asked to, and the apps an organisation retired (service/app_keeping.rs).
    Migration { name: "app_keeping", hooks: &[], sql: app_keeping::SCHEMA },
    // One project shared between two workspaces, and who takes part from the second (service/project_shares.rs).
    Migration { name: "project_shares", hooks: &[], sql: project_shares::SCHEMA },
    // What the shared records of an app made in Builder were before each change (service/collab_past.rs).
    Migration { name: "collab_past", hooks: &[], sql: collab_past::SCHEMA },
    // Up to where a room has forgotten what was deleted: who last read before that reads the room whole (service/collab.rs).
    Migration { name: "collab_forgotten", hooks: &[collab_forgotten_column], sql: "SELECT 1;" },
    // Which task or comment a request that was sent twice made the first time (tasks.rs).
    Migration { name: "sent_once", hooks: &[], sql: sent_once::SCHEMA },
];

fn collab_forgotten_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("collab_rooms", "forgotten", "ALTER TABLE collab_rooms ADD COLUMN forgotten INTEGER NOT NULL DEFAULT 0")])
}

fn message_change_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("messages", "edited_at", "ALTER TABLE messages ADD COLUMN edited_at INTEGER NULL"),
            ("messages", "removed_at", "ALTER TABLE messages ADD COLUMN removed_at INTEGER NULL"),
        ],
    )
}

fn listing_people_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("listings", "people_json", "ALTER TABLE listings ADD COLUMN people_json TEXT NULL")])
}

fn perf_collab_and_mentions_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            (
                "collab_rooms",
                "live_count",
                "ALTER TABLE collab_rooms ADD COLUMN live_count INTEGER NOT NULL DEFAULT 0;",
            ),
            (
                "collab_rooms",
                "live_bytes",
                "ALTER TABLE collab_rooms ADD COLUMN live_bytes INTEGER NOT NULL DEFAULT 0;\
                 UPDATE collab_rooms SET \
                   live_count = COALESCE((SELECT COUNT(*) FROM collab_entries e WHERE e.org_id = collab_rooms.org_id AND e.scope_kind = collab_rooms.scope_kind AND e.scope_id = collab_rooms.scope_id AND e.app_id = collab_rooms.app_id AND e.room = collab_rooms.room AND e.tomb = 0), 0),\
                   live_bytes = COALESCE((SELECT SUM(LENGTH(CAST(e.value_json AS BLOB)) + LENGTH(CAST(e.field_versions_json AS BLOB))) FROM collab_entries e WHERE e.org_id = collab_rooms.org_id AND e.scope_kind = collab_rooms.scope_kind AND e.scope_id = collab_rooms.scope_id AND e.app_id = collab_rooms.app_id AND e.room = collab_rooms.room AND e.tomb = 0), 0);",
            ),
        ],
    )
}

fn collab_room_generation_column(c: &Connection) -> MiniResult<()> {
    // Generations are compared only within one room path. Existing rooms need no backfill.
    ensure_columns(c, &[("collab_rooms", "generation",
        "ALTER TABLE collab_rooms ADD COLUMN generation TEXT NOT NULL DEFAULT 'legacy'")])
}

/// An inbox from before the mark starts at its `last_seq`: what its host had read was not recorded, and a host that
/// read a page before the upgrade must still be able to acknowledge it after. The backfill is part of adding the
/// column, so it happens once and never over a mark that is already kept.
fn webhook_inbox_read_seq_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("webhook_inboxes", "read_seq",
        "ALTER TABLE webhook_inboxes ADD COLUMN read_seq INTEGER NOT NULL DEFAULT 0; UPDATE webhook_inboxes SET read_seq = last_seq;")])
}

fn template_creation_closed_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("template_creation_operations", "closed",
        "ALTER TABLE template_creation_operations ADD COLUMN closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1) AND (closed=0 OR template_id IS NULL))")])
}

fn agent_request_allowed_for_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("agent_requests", "allowed_for",
        "ALTER TABLE agent_requests ADD COLUMN allowed_for TEXT NULL CHECK(allowed_for IS NULL OR allowed_for IN ('once','task'))")])
}

fn rehearsal_decision_feedback_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("service_rehearsal_decisions", "feedback",
        "ALTER TABLE service_rehearsal_decisions ADD COLUMN feedback TEXT CHECK (feedback IS NULL OR (decision='request_changes' AND length(feedback) BETWEEN 1 AND 500))")])
}

fn packet_prepare_key_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("research_packet_reservations", "prepare_key",
        "ALTER TABLE research_packet_reservations ADD COLUMN prepare_key TEXT")])?;
    c.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS packet_prepare_key ON research_packet_reservations(author_id,prepare_key) WHERE prepare_key IS NOT NULL")
        .map_err(db_err)
}

fn packet_reservation_closed_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("research_packet_reservations", "closed_at",
        "ALTER TABLE research_packet_reservations ADD COLUMN closed_at INTEGER")])
}

fn assigned_agent_review_task_revision_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("p110_assigned_agent_review_receipts", "reviewed_task_revision",
        "ALTER TABLE p110_assigned_agent_review_receipts ADD COLUMN reviewed_task_revision TEXT")])
}

fn fixture_review_goal_replacement_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("p107_fixture_dispatch_review_revisions", "replacement_goal_review_id",
        "ALTER TABLE p107_fixture_dispatch_review_revisions ADD COLUMN replacement_goal_review_id TEXT")])
}

fn partner_proposal_delivery_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("p69_partner_proposals", "final_delivery", "ALTER TABLE p69_partner_proposals ADD COLUMN final_delivery TEXT")])
}

fn partner_draft_discard_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("p69_partner_order_drafts", "discarded_at", "ALTER TABLE p69_partner_order_drafts ADD COLUMN discarded_at INTEGER")])
}

/// One step of the schema, known by a name that never changes. A database records the names it applied
/// (`schema_migrations`), so a migration another branch appended is applied wherever it is in the list after a merge,
/// whatever the database applied first.
struct Migration {
    name: &'static str,
    sql: &'static str,
    /// What the SQL cannot do safely when it runs again over a database that has it: add or drop columns, rebuild a table,
    /// rewrite rows. Each checks the schema first.
    hooks: &'static [Hook],
}

type Hook = fn(&Connection) -> MiniResult<()>;

/// Before migrations had names, `user_version` counted them. Every branch shares the first [`NUMBERED`] in this order, so
/// a database without `schema_migrations` is taken to have applied those of them its `user_version` covers. Each later
/// migration is applied by name only: one a numbered database already has runs once more, so every one of them must be
/// safe to run again (`every_migration_after_the_numbered_ones_runs_again_harmlessly`).
const NUMBERED: usize = 16;

// A restored schema can already have some or all of these columns. Re-recording the migration must not
// overwrite an admitted dispatch, make it runnable again, or drop its completed output.
fn handoff_dispatch_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("handoff_preparations", "dispatch_id", "ALTER TABLE handoff_preparations ADD COLUMN dispatch_id TEXT"),
            ("handoff_preparations", "started_at", "ALTER TABLE handoff_preparations ADD COLUMN started_at INTEGER"),
            ("handoff_preparations", "finished_at", "ALTER TABLE handoff_preparations ADD COLUMN finished_at INTEGER"),
            ("handoff_preparations", "output", "ALTER TABLE handoff_preparations ADD COLUMN output TEXT"),
        ],
    )
}

fn playbook_comparison_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("playbook_successors", "comparison_json", "ALTER TABLE playbook_successors ADD COLUMN comparison_json TEXT")])
}

fn review_coverage_acceptance(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("task_review_coverage", "accepted_at",
        "ALTER TABLE task_review_coverage ADD COLUMN accepted_at INTEGER")])?;
    c.execute_batch("CREATE INDEX IF NOT EXISTS task_review_coverage_accepted
        ON task_review_coverage(task_id,workflow_revision,accepted_at DESC,id)
        WHERE accepted_at IS NOT NULL").map_err(db_err)
}

fn review_coverage_proof_column(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("task_review_coverage", "accepted_task_revision",
        "ALTER TABLE task_review_coverage ADD COLUMN accepted_task_revision TEXT")])
}

fn collab_field_versions(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("collab_entries", "field_versions_json", "ALTER TABLE collab_entries ADD COLUMN field_versions_json TEXT NOT NULL DEFAULT '{}'")])
}

fn open_channels(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("conversations", "open", "ALTER TABLE conversations ADD COLUMN open INTEGER NOT NULL DEFAULT 0")])?;
    c.execute_batch("CREATE INDEX IF NOT EXISTS conversations_open ON conversations(org_id, scope_kind, scope_id, title) WHERE open = 1").map_err(db_err)
}

fn columns_of(c: &Connection, table: &str) -> MiniResult<Vec<String>> {
    let mut st = c.prepare(&format!("PRAGMA table_info({table})")).map_err(db_err)?;
    let cols = st.query_map([], |r| r.get::<_, String>(1)).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
    Ok(cols)
}

fn assignee_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("tasks", "assignee", "ALTER TABLE tasks ADD COLUMN assignee TEXT NULL"),
            ("tasks", "assignee_label", "ALTER TABLE tasks ADD COLUMN assignee_label TEXT NULL"),
        ],
    )?;
    if columns_of(c, "tasks")?.iter().any(|x| x == "assignee_kind") {
        c.execute_batch(
            "UPDATE tasks SET assignee = 'user:' || assignee_id
               WHERE assignee IS NULL AND assignee_kind = 'user' AND length(assignee_id) BETWEEN 1 AND 128 AND assignee_id NOT GLOB '*[^A-Za-z0-9_.-]*';
             UPDATE tasks SET assignee_label = substr(trim(assignee_id), 1, 60)
               WHERE assignee IS NULL AND assignee_label IS NULL AND assignee_kind IS NOT NULL AND trim(COALESCE(assignee_id, '')) <> '';
             DROP INDEX IF EXISTS tasks_assignee;
             ALTER TABLE tasks DROP COLUMN assignee_kind;
             ALTER TABLE tasks DROP COLUMN assignee_id;",
        )
        .map_err(db_err)?;
    }
    c.execute_batch("CREATE INDEX IF NOT EXISTS tasks_assignee ON tasks(org_id, assignee)").map_err(db_err)
}

fn company_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("org_members", "title", "ALTER TABLE org_members ADD COLUMN title TEXT NULL"),
            ("org_members", "manager_user_id", "ALTER TABLE org_members ADD COLUMN manager_user_id TEXT NULL"),
            ("workspaces", "description", "ALTER TABLE workspaces ADD COLUMN description TEXT NOT NULL DEFAULT ''"),
            ("workspaces", "lead_user_id", "ALTER TABLE workspaces ADD COLUMN lead_user_id TEXT NULL"),
            ("invites", "project_ids_json", "ALTER TABLE invites ADD COLUMN project_ids_json TEXT NOT NULL DEFAULT '[]'"),
        ],
    )?;
    c.execute_batch("CREATE INDEX IF NOT EXISTS org_members_manager ON org_members(org_id, manager_user_id)").map_err(db_err)
}

fn bot_work_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("tasks", "work_state", "ALTER TABLE tasks ADD COLUMN work_state TEXT NULL CHECK(work_state IS NULL OR work_state IN ('queued','claimed','running','waiting_owner','done','failed'))"),
            ("tasks", "work_wait", "ALTER TABLE tasks ADD COLUMN work_wait TEXT NULL CHECK(work_wait IS NULL OR work_wait IN ('start','approval','result'))"),
            ("tasks", "claimed_by_host", "ALTER TABLE tasks ADD COLUMN claimed_by_host TEXT NULL"),
            ("tasks", "claimed_at", "ALTER TABLE tasks ADD COLUMN claimed_at INTEGER NULL"),
            ("tasks", "work_error", "ALTER TABLE tasks ADD COLUMN work_error TEXT NULL"),
            ("tasks", "assigned_by", "ALTER TABLE tasks ADD COLUMN assigned_by TEXT NULL"),
            ("tasks", "parent_task_id", "ALTER TABLE tasks ADD COLUMN parent_task_id TEXT NULL REFERENCES tasks(id) ON DELETE SET NULL"),
            ("task_comments", "from_address", "ALTER TABLE task_comments ADD COLUMN from_address TEXT NULL"),
        ],
    )?;
    c.execute_batch(
        "CREATE INDEX IF NOT EXISTS tasks_work ON tasks(org_id, work_state) WHERE work_state IS NOT NULL;
         CREATE INDEX IF NOT EXISTS tasks_parent ON tasks(parent_task_id) WHERE parent_task_id IS NOT NULL;",
    )
    .map_err(db_err)
}

fn task_writers(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("tasks", "content_by_json", "ALTER TABLE tasks ADD COLUMN content_by_json TEXT NOT NULL DEFAULT '[]'")])?;
    // An agent's task (`via`) was not its creator's own words; whoever changed it last may have written in it.
    c.execute_batch(
        "UPDATE tasks SET content_by_json = CASE
           WHEN updated_by <> created_by THEN json_array(CASE WHEN COALESCE(via, '') <> '' THEN 'via:' ELSE 'user:' END || created_by, 'user:' || updated_by)
           ELSE json_array(CASE WHEN COALESCE(via, '') <> '' THEN 'via:' ELSE 'user:' END || created_by) END
         WHERE content_by_json = '[]';",
    )
    .map_err(db_err)
}

fn member_from_seq(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("conversation_members", "from_seq", "ALTER TABLE conversation_members ADD COLUMN from_seq INTEGER NOT NULL DEFAULT 0")])
}

fn fed_outbox_sender(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("fed_outbox", "sender_id", "ALTER TABLE fed_outbox ADD COLUMN sender_id TEXT NOT NULL DEFAULT ''")])?;
    c.execute_batch(
        "CREATE INDEX IF NOT EXISTS fed_outbox_org ON fed_outbox(org_id, state);
         CREATE INDEX IF NOT EXISTS fed_outbox_sender ON fed_outbox(sender_id, state);",
    )
    .map_err(db_err)
}

fn bot_work_rules(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("tasks", "assigned_app", "ALTER TABLE tasks ADD COLUMN assigned_app TEXT NULL"),
            ("org_bot_members", "colleagues", "ALTER TABLE org_bot_members ADD COLUMN colleagues TEXT NOT NULL DEFAULT 'ask'"),
        ],
    )
}

fn bot_sharing(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("orgs", "shared_bots", "ALTER TABLE orgs ADD COLUMN shared_bots INTEGER NULL")])
}

fn bot_identity(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("org_bots", "tagline", "ALTER TABLE org_bots ADD COLUMN tagline TEXT NOT NULL DEFAULT ''"),
            ("org_bots", "look_json", "ALTER TABLE org_bots ADD COLUMN look_json TEXT NULL"),
        ],
    )
}

fn task_assigned_via(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("tasks", "assigned_via", "ALTER TABLE tasks ADD COLUMN assigned_via INTEGER NOT NULL DEFAULT 0")])
}

fn work_deferral(c: &Connection) -> MiniResult<()> {
    ensure_columns(c, &[("tasks", "deferred_until", "ALTER TABLE tasks ADD COLUMN deferred_until INTEGER NULL")])
}

fn work_held_report(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[("tasks", "held_run", "ALTER TABLE tasks ADD COLUMN held_run TEXT NULL"), ("tasks", "held_hash", "ALTER TABLE tasks ADD COLUMN held_hash TEXT NULL")],
    )?;
    // a report held before this is not known: it waits to be run again, never let go blind
    c.execute_batch(
        "UPDATE tasks SET work_state = 'failed', work_wait = NULL, work_error = 'run_stopped'
           WHERE work_state = 'waiting_owner' AND work_wait = 'result' AND held_run IS NULL;",
    )
    .map_err(db_err)
}

fn work_error_codes(c: &Connection) -> MiniResult<()> {
    let codes = WorkError::ALL.iter().map(|e| format!("'{e}'")).collect::<Vec<_>>().join(",");
    c.execute_batch(&format!(
        "UPDATE tasks SET work_error = CASE WHEN work_state = 'failed' THEN 'run_failed' ELSE NULL END
           WHERE work_error IS NOT NULL AND (work_state IS NOT 'failed' OR work_error NOT IN ({codes}));"
    ))
    .map_err(db_err)
}

/// Kinds of `org_notifications` rows. A merge that adds kinds on two branches unions them here.
const NOTIFICATION_KINDS: &[&str] = &["mention", "task_assigned", "task_work", "review_requested", "assigned_plan_changes", "assigned_plan_revision_ready", "assigned_plan_revision_decided", "assigned_plan_successor_ready", "assigned_plan_successor_decided"];
/// The kinds kept once per (task, recipient): a newer one refreshes the row, so reassigning (or asking again) in a loop
/// cannot flood an inbox.
const ONE_PER_TASK: &str = "kind IN ('task_assigned','task_work','review_requested','assigned_plan_changes','assigned_plan_revision_ready','assigned_plan_revision_decided','assigned_plan_successor_ready','assigned_plan_successor_decided')";

/// `state` of an assignment or a hand-over note that waits on nobody any more.
const SETTLED: &str = "settled";
/// `state` of an assignment that an agent, or a rule of the team, made for its sender: this, and its name.
const VIA: &str = "via:";
/// A task comment that hands the task to its recipient, or gives it back to them (`handoverBody`, `giveBackBody` in `@mini/briefs/handover`).
const HANDED: [&str; 2] = ["Handed over to", "Giving this back."];
/// The note that asks whoever has the task to give it back.
const ASKED_BACK: &str = "Can I have this back?";
/// Notes that ask something of whoever has the task: to give it back, or to change what was not approved or is not finished yet.
const WANTED: [&str; 3] = [ASKED_BACK, "Sent back.", "Not finished yet."];
/// The note that asks somebody to look at work that stays with the person who did it.
const TO_REVIEW: [&str; 1] = ["Ready for review."];
/// SQL for a notification of a "Ready for review.": the index `org_notifications_look` is of these.
const LOOK_ASKED: &str = "state IS NULL AND instr(body, 'Ready for review.') = 1";
/// SQL for a comment's notification whose text starts with one of `firsts` and names the person it is for.
fn note_to_reader(firsts: &[&str]) -> String {
    let any = firsts.iter().flat_map(|f| ["@{", "@{user:"].map(|at| format!("instr(body, '{f} {at}' || recipient_id || '}}') = 1"))).collect::<Vec<_>>().join(" OR ");
    format!("(kind = 'mention' AND comment_id IS NOT NULL AND ({any}))")
}

fn notifications_ddl(table: &str) -> String {
    let kinds = NOTIFICATION_KINDS.iter().map(|k| format!("'{k}'")).collect::<Vec<_>>().join(",");
    format!(
        "CREATE TABLE {table}(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'mention' CHECK(kind IN ({kinds})),
  task_id TEXT NULL REFERENCES tasks(id) ON DELETE CASCADE, comment_id TEXT NULL REFERENCES task_comments(id) ON DELETE CASCADE,
  conversation_id TEXT NULL REFERENCES conversations(id) ON DELETE CASCADE, message_id TEXT NULL REFERENCES messages(id) ON DELETE CASCADE,
  address TEXT NULL, state TEXT NULL,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER,
  UNIQUE(comment_id, recipient_id), UNIQUE(message_id, recipient_id),
  CHECK(CASE kind
    WHEN 'task_assigned' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND address IS NOT NULL
    WHEN 'task_work' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND address IS NOT NULL AND state IS NOT NULL
    WHEN 'review_requested' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL
    WHEN 'assigned_plan_changes' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND state IS NOT NULL
    WHEN 'assigned_plan_revision_ready' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND state IS NOT NULL
    WHEN 'assigned_plan_revision_decided' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND state IS NOT NULL
    WHEN 'assigned_plan_successor_ready' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND state IS NOT NULL
    WHEN 'assigned_plan_successor_decided' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND state IS NOT NULL
    ELSE (task_id IS NOT NULL AND comment_id IS NOT NULL) <> (conversation_id IS NOT NULL AND message_id IS NOT NULL) END))"
    )
}

/// `org_notifications` with every kind of [`NOTIFICATION_KINDS`], rebuilt when it lacks one (SQLite cannot change a CHECK in
/// place). Rows keep their kind, address and state when the old table had those columns.
fn notifications_shape(c: &Connection) -> MiniResult<()> {
    let cols = columns_of(c, "org_notifications")?;
    let sql: String = c.query_row("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'org_notifications'", [], |r| r.get(0)).map_err(db_err)?;
    let current = cols.iter().any(|x| x == "state") && NOTIFICATION_KINDS.iter().all(|k| sql.contains(&format!("'{k}'")));
    if !current {
        let mut copy: Vec<&str> = vec!["id", "org_id", "task_id", "comment_id", "conversation_id", "message_id", "recipient_id", "sender_id", "body", "created_at", "read_at"];
        copy.extend(["kind", "address", "state"].into_iter().filter(|k| cols.iter().any(|x| x == k)));
        let list = copy.join(",");
        c.execute_batch(&format!(
            "DROP TABLE IF EXISTS org_notifications_next;
             {};
             INSERT INTO org_notifications_next({list}) SELECT {list} FROM org_notifications;
             DROP TABLE org_notifications;
             ALTER TABLE org_notifications_next RENAME TO org_notifications;",
            notifications_ddl("org_notifications_next")
        ))
        .map_err(db_err)?;
    }
    c.execute_batch(&format!(
        "CREATE INDEX IF NOT EXISTS org_notifications_inbox ON org_notifications(org_id,recipient_id,created_at DESC);
         CREATE INDEX IF NOT EXISTS org_notifications_task ON org_notifications(task_id);
         CREATE INDEX IF NOT EXISTS org_notifications_conversation ON org_notifications(conversation_id);
         CREATE INDEX IF NOT EXISTS org_notifications_look ON org_notifications(org_id,sender_id,created_at DESC) WHERE {LOOK_ASKED};
         DELETE FROM org_notifications AS o WHERE {ONE_PER_TASK} AND EXISTS
           (SELECT 1 FROM org_notifications n WHERE n.kind = o.kind AND n.task_id = o.task_id AND n.recipient_id = o.recipient_id
              AND (n.created_at > o.created_at OR (n.created_at = o.created_at AND n.rowid > o.rowid)));
         CREATE UNIQUE INDEX IF NOT EXISTS org_notifications_per_task ON org_notifications(kind, task_id, recipient_id) WHERE {ONE_PER_TASK};"
    ))
    .map_err(db_err)
}

/// The `user_version` of a database with every migration applied: how many it applied. Branches append migrations, so
/// tests compare with this instead of a number.
pub const SCHEMA_VERSION: i64 = MIGRATIONS.len() as i64;

const SHARE_SELECT: &str = "SELECT id, portfolio_id, project_id, kind, item_id, shared_by, shared_at, withdrawn_at FROM portfolio_shares";

fn share_row(r: &Row) -> rusqlite::Result<PortfolioShare> {
    Ok(PortfolioShare {
        id: r.get(0)?,
        portfolio_id: r.get(1)?,
        project_id: r.get(2)?,
        kind: r.get(3)?,
        item_id: r.get(4)?,
        shared_by: r.get(5)?,
        shared_at: r.get(6)?,
        withdrawn_at: r.get(7)?,
    })
}

fn ensure_columns(c: &Connection, specs: &[(&str, &str, &str)]) -> MiniResult<()> {
    for &(table, column, ddl) in specs {
        let mut st = c.prepare(&format!("PRAGMA table_info({table})")).map_err(db_err)?;
        let exists = st
            .query_map([], |r| r.get::<_, String>(1))
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?
            .iter()
            .any(|col| col == column);
        if !exists {
            c.execute_batch(ddl).map_err(db_err)?;
        }
    }
    Ok(())
}

fn migrate_pm_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("projects", "description", "ALTER TABLE projects ADD COLUMN description TEXT NOT NULL DEFAULT ''"),
            ("projects", "status", "ALTER TABLE projects ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('planned','active','at_risk','paused','completed','archived'))"),
            ("projects", "target_date", "ALTER TABLE projects ADD COLUMN target_date TEXT NULL"),
            ("projects", "lead_user_id", "ALTER TABLE projects ADD COLUMN lead_user_id TEXT NULL"),
            ("tasks", "milestone_id", "ALTER TABLE tasks ADD COLUMN milestone_id TEXT NULL REFERENCES milestones(id) ON DELETE SET NULL"),
        ],
    )?;
    c.execute_batch("CREATE INDEX IF NOT EXISTS tasks_milestone ON tasks(milestone_id)")
        .map_err(db_err)
}

/// A project snapshot pinned to its project's home (Prompt 21): when, and by whom. `NULL` means not pinned.
fn snapshot_pin_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("snapshots", "pinned_at", "ALTER TABLE snapshots ADD COLUMN pinned_at INTEGER NULL"),
            ("snapshots", "pinned_by", "ALTER TABLE snapshots ADD COLUMN pinned_by TEXT NULL"),
        ],
    )
}

/// An organisation page (D93): a snapshot of kind `page`, the one kind that can change after it was shared.
fn org_page_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("snapshots", "revision", "ALTER TABLE snapshots ADD COLUMN revision INTEGER NOT NULL DEFAULT 1"),
            ("snapshots", "updated_at", "ALTER TABLE snapshots ADD COLUMN updated_at INTEGER NULL"),
            ("snapshots", "updated_by", "ALTER TABLE snapshots ADD COLUMN updated_by TEXT NULL"),
        ],
    )
}

fn migrate_governance_columns(c: &Connection) -> MiniResult<()> {
    ensure_columns(
        c,
        &[
            ("projects", "health", "ALTER TABLE projects ADD COLUMN health TEXT NULL CHECK(health IS NULL OR health IN ('on_track','at_risk','off_track'))"),
            ("tasks", "risk", "ALTER TABLE tasks ADD COLUMN risk TEXT NOT NULL DEFAULT 'low' CHECK(risk IN ('low','medium','high'))"),
            ("tasks", "approval_status", "ALTER TABLE tasks ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'none' CHECK(approval_status IN ('none','pending','approved','rejected'))"),
            ("tasks", "approved_by", "ALTER TABLE tasks ADD COLUMN approved_by TEXT NULL"),
            ("tasks", "approved_at", "ALTER TABLE tasks ADD COLUMN approved_at INTEGER NULL"),
            ("org_webhooks", "description", "ALTER TABLE org_webhooks ADD COLUMN description TEXT NOT NULL DEFAULT ''"),
        ],
    )
}

/// Migration 6: stored `devices` policies (published, older versions and drafts) that only say `requireApproval`
/// get the equivalent `approval`; the boolean is dropped so the two can never disagree. A row with both keeps
/// `approval`: the Portal form wrote it, the boolean is a leftover nothing used to read.
fn migrate_device_policies(c: &Connection) -> MiniResult<()> {
    let rows: Vec<(String, String)> = {
        let mut st = c
            .prepare("SELECT id, json FROM policies WHERE area = 'devices'")
            .map_err(db_err)?;
        let it = st
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(db_err)?;
        it.collect::<Result<_, _>>().map_err(db_err)?
    };
    for (id, text) in rows {
        let Ok(Value::Object(mut obj)) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        let Some(old) = obj.remove("requireApproval") else {
            continue;
        };
        if !matches!(
            obj.get("approval").and_then(Value::as_str),
            Some("auto" | "if_compliant" | "manual")
        ) {
            let mode = if old.as_bool() == Some(true) {
                "manual"
            } else {
                "auto"
            };
            obj.insert("approval".into(), Value::String(mode.into()));
        }
        c.execute(
            "UPDATE policies SET json = ?1 WHERE id = ?2",
            params![Value::Object(obj).to_string(), id],
        )
        .map_err(db_err)?;
    }
    Ok(())
}

pub struct SqliteBackend {
    /// Dedicated serialized writer connection: eliminates SQLite C-level busy_timeout spin contention
    /// among concurrent writers and prevents writers from starving the reader pool.
    writer: Mutex<Connection>,
    /// Pool of concurrent WAL reader connections.
    readers: Mutex<Vec<Connection>>,
    available: Condvar,
}

#[cfg(debug_assertions)]
fn fast_test_db() -> bool {
    crate::http::fast_test_mode()
}

#[cfg(not(debug_assertions))]
#[inline]
const fn fast_test_db() -> bool {
    false
}

/// Runs all `MIGRATIONS` once per test process into a clean, WAL-checkpointed SQLite image so
/// fresh test databases initialize in <1ms instead of re-executing 180 DDL transactions per test.
/// Compiled out of release builds; existing/non-empty databases always run the live migration path.
#[cfg(debug_assertions)]
fn pristine_migrated_db() -> Option<&'static [u8]> {
    static TEMPLATE: std::sync::OnceLock<Option<Vec<u8>>> = std::sync::OnceLock::new();
    TEMPLATE
        .get_or_init(|| {
            let uniq = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir()
                .join(format!("mini-portal-pristine-{}-{uniq}.db", std::process::id()));
            let result = (|| -> Option<Vec<u8>> {
                {
                    let c = open_conn(&path).ok()?;
                    migrate(&c).ok()?;
                    let _ = c.pragma_update(None, "journal_mode", "DELETE");
                }
                std::fs::read(&path).ok()
            })();
            let _ = std::fs::remove_file(&path);
            let _ = std::fs::remove_file(format!("{}-wal", path.display()));
            let _ = std::fs::remove_file(format!("{}-shm", path.display()));
            result
        })
        .as_deref()
}

impl SqliteBackend {
    /// Opens (and migrates) `path`, keeping 1 dedicated writer + `size` concurrent WAL readers.
    pub fn open(path: &Path, size: usize) -> MiniResult<Self> {
        #[cfg(debug_assertions)]
        if fast_test_db() {
            let is_file_path = !path
                .to_str()
                .is_some_and(|s| s == ":memory:" || s.starts_with("file:"));
            let is_fresh = is_file_path
                && (!path.exists()
                    || path.metadata().ok().is_some_and(|m| m.len() == 0));
            if is_fresh {
                if let Some(bytes) = pristine_migrated_db() {
                    let _ = std::fs::write(path, bytes);
                }
            }
        }
        let writer = open_conn(path)?;
        migrate(&writer)?;
        let reader_count = size.max(1);
        let mut readers = Vec::with_capacity(reader_count);
        for _ in 0..reader_count {
            readers.push(open_reader_conn(path)?);
        }
        Ok(Self {
            writer: Mutex::new(writer),
            readers: Mutex::new(readers),
            available: Condvar::new(),
        })
    }

    fn checkout_reader(&self) -> MiniResult<Connection> {
        let mut pool = self
            .readers
            .lock()
            .map_err(|_| MiniError::internal("pool poisoned"))?;
        loop {
            if let Some(c) = pool.pop() {
                return Ok(c);
            }
            pool = self
                .available
                .wait(pool)
                .map_err(|_| MiniError::internal("pool poisoned"))?;
        }
    }

    fn checkin_reader(&self, c: Connection) {
        if let Ok(mut pool) = self.readers.lock() {
            pool.push(c);
            self.available.notify_one();
        }
    }
}

impl Drop for SqliteBackend {
    fn drop(&mut self) {
        if fast_test_db() {
            return;
        }
        // Clean-shutdown passive WAL checkpoint + bounded query-plan optimize:
        // guarantees instant 0ms WAL replay on next restart with minimal flash writes.
        if let Ok(writer) = self.writer.lock() {
            let _ = writer.pragma_update(None, "analysis_limit", 400i64);
            let _ = writer.execute_batch("PRAGMA optimize; PRAGMA wal_checkpoint(PASSIVE);");
        }
    }
}

fn host_ram_mib() -> Option<u64> {
    let meminfo = std::fs::read_to_string("/proc/meminfo").ok()?;
    for line in meminfo.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            let kib: u64 = rest.split_whitespace().next()?.parse().ok()?;
            return Some(kib / 1024);
        }
    }
    None
}

/// Automatically engages compact caches & 16 MiB WAL limits on constrained hosts (`<= 4 GiB RAM`),
/// and full-speed caches on larger machines; `MINI_PORTAL_COMPACT_MODE=1|0` overrides explicitly.
fn compact_mode() -> bool {
    if let Ok(val) = std::env::var("MINI_PORTAL_COMPACT_MODE") {
        return matches!(val.as_str(), "1" | "true" | "yes" | "on");
    }
    static AUTO_COMPACT: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *AUTO_COMPACT.get_or_init(|| host_ram_mib().is_some_and(|mib| mib <= 4096))
}

fn open_reader_conn(path: &Path) -> MiniResult<Connection> {
    let c = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(db_err)?;
    c.busy_timeout(Duration::from_secs(10)).map_err(db_err)?;
    let fast_test = fast_test_db();
    let compact = compact_mode();
    let _ = c.pragma_update(None, "query_only", "ON");
    let _ = c.pragma_update(
        None,
        "cache_size",
        if fast_test { -1_000i64 } else if compact { -4_000i64 } else { -16_000i64 },
    );
    let _ = c.pragma_update(None, "temp_store", "MEMORY");
    let _ = c.pragma_update(
        None,
        "mmap_size",
        if fast_test { 0i64 } else if compact { 67_108_864i64 } else { 268_435_456i64 },
    );
    c.set_prepared_statement_cache_capacity(if fast_test { 64 } else if compact { 128 } else { 256 });
    Ok(c)
}

fn open_conn(path: &Path) -> MiniResult<Connection> {
    let c = Connection::open(path).map_err(db_err)?;
    c.busy_timeout(Duration::from_secs(10)).map_err(db_err)?;
    // On fresh databases: 4 KiB SSD flash-page alignment + incremental vacuum to keep 2 GB-disk hosts lean.
    let page_count: i64 = c.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap_or(1);
    if page_count == 0 {
        let _ = c.pragma_update(None, "page_size", 4096i64);
        let _ = c.pragma_update(None, "auto_vacuum", "INCREMENTAL");
    }
    let fast_test = fast_test_db();
    let compact = compact_mode();
    c.pragma_update(None, "journal_mode", "WAL")
        .map_err(db_err)?;
    c.pragma_update(None, "foreign_keys", "ON")
        .map_err(db_err)?;
    c.pragma_update(None, "synchronous", if fast_test { "OFF" } else { "NORMAL" })
        .map_err(db_err)?;
    // Deleted rows (revoked tokens, removed messages, offboarded people's data) are overwritten with zeros instead of
    // lingering in free pages. Every connection that can write sets it, before migrations run.
    c.pragma_update(None, "secure_delete", "ON").map_err(db_err)?;
    let _ = c.pragma_update(
        None,
        "cache_size",
        if fast_test { -2_000i64 } else if compact { -16_000i64 } else { -64_000i64 },
    );
    let _ = c.pragma_update(None, "temp_store", "MEMORY");
    let _ = c.pragma_update(
        None,
        "mmap_size",
        if fast_test { 0i64 } else if compact { 67_108_864i64 } else { 268_435_456i64 },
    );
    let _ = c.pragma_update(
        None,
        "journal_size_limit",
        if compact { 16_777_216i64 } else { 67_108_864i64 },
    );
    // Batch WAL checkpoints at 8 MiB (compact) / 16 MiB (normal): 4x fewer fsyncs & lower SSD write amplification
    // while keeping crash recovery WAL replay under a few milliseconds.
    let _ = c.pragma_update(None, "wal_autocheckpoint", if compact { 2000i64 } else { 4000i64 });
    let _ = c.pragma_update(None, "analysis_limit", 400i64);
    c.set_prepared_statement_cache_capacity(if fast_test { 64 } else if compact { 128 } else { 256 });
    Ok(c)
}

fn migrate(c: &Connection) -> MiniResult<()> {
    migrate_list(c, MIGRATIONS, None)
}

/// The names of the migrations `c` has applied. A database from before names gets them from its `user_version`, for the
/// numbered migrations only ([`NUMBERED`]).
fn applied(c: &Connection, list: &[Migration]) -> MiniResult<std::collections::HashSet<String>> {
    let named: bool = c.query_row("SELECT COUNT(*) > 0 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'", [], |r| r.get(0)).map_err(db_err)?;
    if !named {
        let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(db_err)?;
        let trusted = (version.max(0) as usize).min(NUMBERED).min(list.len());
        let mut batch = String::from("BEGIN; CREATE TABLE schema_migrations(name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);");
        for m in &list[..trusted] {
            batch.push_str(&format!("INSERT INTO schema_migrations(name, applied_at) VALUES('{}', 0);", m.name));
        }
        batch.push_str(" COMMIT;");
        c.execute_batch(&batch).map_err(db_err)?;
    }
    let mut st = c.prepare("SELECT name FROM schema_migrations").map_err(db_err)?;
    let names = st.query_map([], |r| r.get::<_, String>(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
    Ok(names)
}

/// A database that applied a migration this binary does not know came from a newer portal (a downgrade): its schema may
/// hold columns, constraints or rows this code would misread or overwrite, so the portal refuses to open it rather than
/// run silently on it. Restore the backup taken before the upgrade, or run the newer binary.
fn refuse_unknown(done: &std::collections::HashSet<String>, list: &[Migration]) -> MiniResult<()> {
    let mut unknown: Vec<&str> = done.iter().map(String::as_str).filter(|n| list.iter().all(|m| m.name != *n)).collect();
    if unknown.is_empty() {
        return Ok(());
    }
    unknown.sort_unstable();
    Err(MiniError::internal(format!(
        "the database was migrated by a newer portal (unknown migrations: {}); refusing to open it. Run the newer binary or restore the backup taken before the upgrade",
        unknown.join(", ")
    )))
}

/// Applies every migration of `list` that `c` has not applied, in list order (tests stop before `until` to write old rows).
/// Each step and the record of its name commit together; `user_version` counts what is applied.
fn migrate_list(c: &Connection, list: &[Migration], until: Option<&str>) -> MiniResult<()> {
    debug_assert!(list.iter().enumerate().all(|(i, m)| list[..i].iter().all(|x| x.name != m.name)), "migration names are unique");
    let mut done = applied(c, list)?;
    refuse_unknown(&done, list)?;
    for m in list {
        if Some(m.name) == until {
            break;
        }
        if done.contains(m.name) {
            continue;
        }
        let step = (|| -> MiniResult<()> {
            c.execute_batch(&format!("BEGIN; {}", m.sql)).map_err(db_err)?;
            for hook in m.hooks {
                hook(c)?;
            }
            c.execute("INSERT INTO schema_migrations(name, applied_at) VALUES(?1, ?2)", params![m.name, mini_contract::now_ms()]).map_err(db_err)?;
            done.insert(m.name.to_string());
            let count = list.iter().filter(|x| done.contains(x.name)).count();
            c.execute_batch(&format!("PRAGMA user_version = {count}; COMMIT;")).map_err(db_err)
        })();
        if let Err(e) = step {
            let _ = c.execute_batch("ROLLBACK");
            return Err(e);
        }
    }
    Ok(())
}

impl SqliteBackend {
    pub fn run(&self, write: bool, f: &mut dyn FnMut(&mut Tx<'_>) -> MiniResult<()>) -> MiniResult<()> {
        if write {
            // A closure that panicked while holding this lock unwound through its transaction, which
            // rolled back as it dropped: the connection is clean, so the poison flag carries no meaning.
            let mut conn = self.writer.lock().unwrap_or_else(|e| e.into_inner());
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(db_err)?;
            let mut stx = SqliteTx::new(&tx);
            f(&mut stx)?;
            return tx.commit().map_err(db_err);
        }
        let mut lease = ReaderLease { pool: self, conn: Some(self.checkout_reader()?) };
        let Some(conn) = lease.conn.as_mut() else {
            return Err(MiniError::internal("reader lease is empty"));
        };
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Deferred)
            .map_err(db_err)?;
        let mut stx = SqliteTx::new(&tx);
        f(&mut stx)?;
        tx.commit().map_err(db_err)
    }

    /// Runs `jobs` in order, together in one transaction where that holds, each on its own feet: one that fails takes back only
    /// what it wrote itself.
    pub fn run_write_batch(
        &self,
        jobs: &mut [super::WriteJob],
    ) -> Vec<BatchJobOut> {
        let mut out = Vec::with_capacity(jobs.len());
        let mut conn = self.writer.lock().unwrap_or_else(|e| e.into_inner());
        // More than one round only when SQLite itself ended the transaction under a job (a full disk does that).
        while out.len() < jobs.len() {
            let done = out.len();
            out.extend(Self::run_together(&mut conn, &mut jobs[done..]));
        }
        out
    }

    /// The results of the jobs that ran, in order: of every job, or of those up to the one that lost the transaction.
    fn run_together(conn: &mut Connection, jobs: &mut [super::WriteJob]) -> Vec<BatchJobOut> {
        let failed = |e: MiniError| BatchJobOut { res: Err(e), audit: Vec::new(), dirty: DirtyInfo::default() };
        let mut out = Vec::with_capacity(jobs.len());
        let tx = match conn.transaction_with_behavior(TransactionBehavior::Immediate) {
            Ok(tx) => tx,
            Err(e) => {
                let err = db_err(e);
                out.extend(jobs.iter().map(|_| failed(err.clone())));
                return out;
            }
        };
        if jobs.len() == 1 {
            let mut stx = SqliteTx::new(&tx);
            let res = jobs[0](&mut stx);
            let (audit, dirty) = if res.is_ok() {
                (stx.take_audit_log(), stx.take_dirty_info())
            } else {
                (Vec::new(), DirtyInfo::default())
            };
            drop(stx);
            let final_res = match res {
                Ok(()) => tx.commit().map_err(db_err),
                Err(e) => Err(e),
            };
            out.push(BatchJobOut {
                res: final_res,
                audit,
                dirty,
            });
            return out;
        }
        let mut any_ok = false;
        for job in jobs.iter_mut() {
            if let Err(e) = tx.execute_batch("SAVEPOINT sp_batch") {
                out.push(failed(db_err(e)));
                continue;
            }
            let mut stx = SqliteTx::new(&tx);
            // A job that panics costs its own caller the answer, never the others who happened to save at the same moment.
            let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| job(&mut stx))).unwrap_or_else(|_| {
                tracing::error!(thread = "portal-db-w", "a database write panicked; what it wrote was rolled back");
                Err(MiniError::internal("database worker cancelled"))
            });
            let (audit, dirty) = if res.is_ok() {
                (stx.take_audit_log(), stx.take_dirty_info())
            } else {
                (Vec::new(), DirtyInfo::default())
            };
            drop(stx);
            // A full disk (or no memory) can make SQLite roll back everything, not the one statement. What the jobs before
            // this one wrote went with it, so they failed too; the jobs after it start again in a transaction of their own,
            // or each would be saved by itself and then be reported as failed.
            if tx.is_autocommit() {
                let err = res.err().unwrap_or_else(|| MiniError::internal("the transaction ended before it was saved"));
                for before in &mut out {
                    if before.res.is_ok() {
                        *before = failed(err.clone());
                    }
                }
                out.push(failed(err));
                return out;
            }
            match res {
                Ok(()) => {
                    if let Err(e) = tx.execute_batch("RELEASE SAVEPOINT sp_batch") {
                        let _ = tx.execute_batch("ROLLBACK TO SAVEPOINT sp_batch; RELEASE SAVEPOINT sp_batch");
                        out.push(failed(db_err(e)));
                    } else {
                        any_ok = true;
                        out.push(BatchJobOut {
                            res: Ok(()),
                            audit,
                            dirty,
                        });
                    }
                }
                Err(e) => {
                    let _ = tx.execute_batch("ROLLBACK TO SAVEPOINT sp_batch; RELEASE SAVEPOINT sp_batch");
                    out.push(failed(e));
                }
            }
        }
        if any_ok {
            if let Err(e) = tx.commit() {
                let err = db_err(e);
                for item in &mut out {
                    if item.res.is_ok() {
                        *item = failed(err.clone());
                    }
                }
            }
        }
        out
    }
}

/// A reader connection out of the pool, handed back when this drops: on the way out of a read that
/// returned, that failed, or that panicked. A connection lost to a panic would never come back, and once
/// the last one is gone every read waits for a connection that no one holds.
struct ReaderLease<'a> {
    pool: &'a SqliteBackend,
    conn: Option<Connection>,
}

impl Drop for ReaderLease<'_> {
    fn drop(&mut self) {
        if let Some(c) = self.conn.take() {
            self.pool.checkin_reader(c);
        }
    }
}

pub fn db_err(e: rusqlite::Error) -> MiniError {
    if let rusqlite::Error::SqliteFailure(ref f, _) = e {
        if f.code == rusqlite::ErrorCode::ConstraintViolation {
            return MiniError::new(ErrorCode::Conflict, "already exists or still referenced");
        }
        // Whoever reads these can do nothing about them but tell the right person, so they say who.
        let cannot = match f.code {
            rusqlite::ErrorCode::DiskFull => Some("The disk of the Portal is full, so nothing was saved. Whoever runs the Portal needs to free some space on it."),
            rusqlite::ErrorCode::ReadOnly => Some("The Portal may not write to its data folder, so nothing was saved. Whoever runs the Portal needs to make the folder writable for it."),
            _ => None,
        };
        if let Some(words) = cannot {
            return MiniError::internal(words).with_detail(serde_json::json!({"cause": e.to_string()}));
        }
    }
    MiniError::internal(format!("database error: {e}"))
}

pub struct SqliteTx<'a> {
    tx: &'a Transaction<'a>,
    /// Audit rows inserted in this transaction (see [`Tx::take_audit_log`]).
    audit_log: Vec<AuditRow>,
    auth_dirty: std::cell::Cell<bool>,
    perm_dirty: std::cell::Cell<bool>,
    dirty: std::cell::RefCell<DirtyInfo>,
}

impl<'a> SqliteTx<'a> {
    pub(crate) fn new(tx: &'a Transaction<'a>) -> Self {
        Self {
            tx,
            audit_log: Vec::new(),
            auth_dirty: std::cell::Cell::new(false),
            perm_dirty: std::cell::Cell::new(false),
            dirty: std::cell::RefCell::new(DirtyInfo::default()),
        }
    }
}

// ---------------------------------------------------------------- row mapping

fn parse_col<T>(r: &Row, idx: usize, f: fn(&str) -> MiniResult<T>) -> rusqlite::Result<T> {
    let s: String = r.get(idx)?;
    f(&s).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
    })
}
const GOAL_HOLD_COLS: &str = "id,work_order_id,share_id,actor_id,binding,created_at,released_at";
fn goal_hold_row(r: &Row) -> rusqlite::Result<crate::service::portfolio::goal_change::team_review::holds::Hold> {
    Ok(crate::service::portfolio::goal_change::team_review::holds::Hold {
        id:r.get(0)?, order:r.get(1)?, share:r.get(2)?, actor:r.get(3)?, binding:r.get(4)?, created_at:r.get(5)?, released_at:r.get(6)?,
    })
}

const GOAL_TEAM_REVIEW_COLS: &str = "id,portfolio_id,requester_workspace_id,proposal_revision,recipient_workspace_id,review_binding,projection_json,shared_at";
fn goal_review_share_row(r: &Row) -> rusqlite::Result<crate::service::portfolio::goal_change::team_review::Share> {
    Ok(crate::service::portfolio::goal_change::team_review::Share {
        id:r.get(0)?, portfolio:r.get(1)?, requester:r.get(2)?, revision:r.get(3)?, recipient:r.get(4)?,
        binding:r.get(5)?, projection:json_col(r,6)?, shared_at:r.get(7)?,
    })
}

fn goal_proposal_row(r: &Row) -> rusqlite::Result<crate::service::portfolio::goal_change::Proposal> {
    Ok(crate::service::portfolio::goal_change::Proposal {
        author_id: r.get(0)?, request_id: r.get(1)?, revision: r.get(2)?, fingerprint: r.get(3)?,
        body: json_col(r, 4)?, created_at: r.get(5)?,
    })
}

fn json_col(r: &Row, idx: usize) -> rusqlite::Result<Value> {
    let s: String = r.get(idx)?;
    serde_json::from_str(&s).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
    })
}
fn js(v: &impl serde::Serialize) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "null".into())
}

const USER_COLS: &str = "id, email, name, is_operator, created_at";
fn user_row(r: &Row) -> rusqlite::Result<User> {
    Ok(User {
        id: r.get(0)?,
        email: r.get(1)?,
        name: r.get(2)?,
        is_operator: r.get::<_, i64>(3)? != 0,
        created_at: r.get(4)?,
    })
}
const TOKEN_COLS: &str = "id, user_id, device_id, kind, created_at, expires_at, last_used_at";
fn token_row(r: &Row) -> rusqlite::Result<TokenRow> {
    Ok(TokenRow {
        id: r.get(0)?,
        user_id: r.get(1)?,
        device_id: r.get(2)?,
        kind: parse_col(r, 3, TokenKind::parse)?,
        created_at: r.get(4)?,
        expires_at: r.get(5)?,
        last_used_at: r.get(6)?,
    })
}
const DEVICE_COLS: &str =
    "d.id, d.user_id, d.name, d.os, d.mini_version, d.status, d.created_at, d.last_seen_at";
fn device_row(r: &Row) -> rusqlite::Result<Device> {
    Ok(Device {
        id: r.get(0)?,
        user_id: r.get(1)?,
        name: r.get(2)?,
        os: r.get(3)?,
        mini_version: r.get(4)?,
        status: parse_col(r, 5, DeviceStatus::parse)?,
        created_at: r.get(6)?,
        last_seen_at: r.get(7)?,
    })
}
const ORG_COLS: &str = "o.id, o.slug, o.name, o.logo_svg, o.color, o.created_at, o.created_by, o.shared_bots";
fn rollout_from(body: &str) -> MiniResult<Rollout> {
    serde_json::from_str(body).map_err(|e| MiniError::internal(format!("bad rollout record: {e}")))
}

fn org_row(r: &Row) -> rusqlite::Result<Org> {
    Ok(Org {
        id: r.get(0)?,
        slug: r.get(1)?,
        name: r.get(2)?,
        logo_svg: r.get(3)?,
        color: r.get(4)?,
        created_at: r.get(5)?,
        created_by: r.get(6)?,
        shared_bots: r.get(7)?,
    })
}
const MEMBER_COLS: &str =
    "m.org_id, m.user_id, m.role, m.status, m.joined_at, m.offboard_at, m.transfer_to, m.title, m.manager_user_id";
const MEMBER_COL_COUNT: usize = 9;
fn member_row_at(r: &Row, o: usize) -> rusqlite::Result<OrgMember> {
    Ok(OrgMember {
        org_id: r.get(o)?,
        user_id: r.get(o + 1)?,
        role: parse_col(r, o + 2, OrgRole::parse)?,
        status: parse_col(r, o + 3, MemberStatus::parse)?,
        joined_at: r.get(o + 4)?,
        offboard_at: r.get(o + 5)?,
        transfer_to: r.get(o + 6)?,
        title: r.get(o + 7)?,
        manager_user_id: r.get(o + 8)?,
    })
}
const WS_COLS: &str = "id, org_id, slug, name, created_at, created_by, description, lead_user_id";
fn ws_row(r: &Row) -> rusqlite::Result<Workspace> {
    Ok(Workspace {
        id: r.get(0)?,
        org_id: r.get(1)?,
        slug: r.get(2)?,
        name: r.get(3)?,
        created_at: r.get(4)?,
        created_by: r.get(5)?,
        description: r.get(6)?,
        lead_user_id: r.get(7)?,
    })
}
const PROJECT_SELECT: &str = "SELECT p.id, p.workspace_id, w.org_id, p.slug, p.name, p.description, p.status, p.target_date, p.lead_user_id, p.health, p.created_at, p.created_by \
    FROM projects p JOIN workspaces w ON w.id = p.workspace_id";
fn project_row(r: &Row) -> rusqlite::Result<Project> {
    Ok(Project {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        org_id: r.get(2)?,
        slug: r.get(3)?,
        name: r.get(4)?,
        description: r.get(5)?,
        status: parse_col(r, 6, ProjectStatus::parse)?,
        target_date: r.get(7)?,
        lead_user_id: r.get(8)?,
        health: r.get::<_, Option<String>>(9)?.as_deref().map(|s| ProjectHealth::parse(s).map_err(|e| rusqlite::Error::FromSqlConversionFailure(9, rusqlite::types::Type::Text, Box::new(e)))).transpose()?,
        created_at: r.get(10)?,
        created_by: r.get(11)?,
    })
}
const INVITE_COLS: &str =
    "id, org_id, email, role, workspace_ids_json, message, created_by, created_at, expires_at, \
    accepted_at, accepted_by, revoked_at, project_ids_json";
fn invite_row(r: &Row) -> rusqlite::Result<Invite> {
    let ws: Value = json_col(r, 4)?;
    Ok(Invite {
        id: r.get(0)?,
        org_id: r.get(1)?,
        email: r.get(2)?,
        role: parse_col(r, 3, OrgRole::parse)?,
        workspace_ids: serde_json::from_value(ws).unwrap_or_default(),
        message: r.get(5)?,
        created_by: r.get(6)?,
        created_at: r.get(7)?,
        expires_at: r.get(8)?,
        accepted_at: r.get(9)?,
        accepted_by: r.get(10)?,
        revoked_at: r.get(11)?,
        project_ids: serde_json::from_value(json_col(r, 12)?).unwrap_or_default(),
    })
}

const MILESTONE_COLS: &str = "id, org_id, workspace_id, project_id, title, description, due_date, status, created_by, created_at, updated_at";
fn milestone_row(r: &Row) -> rusqlite::Result<Milestone> {
    Ok(Milestone {
        id: r.get(0)?,
        org_id: r.get(1)?,
        workspace_id: r.get(2)?,
        project_id: r.get(3)?,
        title: r.get(4)?,
        description: r.get(5)?,
        due_date: r.get(6)?,
        status: parse_col(r, 7, MilestoneStatus::parse)?,
        created_by: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}
const PROJECT_UPDATE_COLS: &str =
    "id, project_id, org_id, workspace_id, author_id, health, title, body, created_at";
fn project_update_row(r: &Row) -> rusqlite::Result<ProjectUpdate> {
    Ok(ProjectUpdate {
        id: r.get(0)?,
        project_id: r.get(1)?,
        org_id: r.get(2)?,
        workspace_id: r.get(3)?,
        author_id: r.get(4)?,
        health: parse_col(r, 5, ProjectHealth::parse)?,
        title: r.get(6)?,
        body: r.get(7)?,
        created_at: r.get(8)?,
    })
}
const PACKAGE_COLS: &str =
    "id, name, description, category, icon_svg, publisher_user_id, publisher_org_id, created_at, updated_at";
fn package_row(r: &Row) -> rusqlite::Result<Package> {
    Ok(Package {
        id: r.get(0)?,
        name: r.get(1)?,
        description: r.get(2)?,
        category: r.get(3)?,
        icon_svg: r.get(4)?,
        publisher_user_id: r.get(5)?,
        publisher_org_id: r.get(6)?,
        created_at: r.get(7)?,
        updated_at: r.get(8)?,
    })
}
const VERSION_COLS: &str =
    "package_id, version, manifest_json, sha256, size, blob_key, scan_json, created_by, created_at, blocked_at, blocked_by";
fn version_row(r: &Row) -> rusqlite::Result<PackageVersion> {
    Ok(PackageVersion {
        package_id: r.get(0)?,
        version: r.get(1)?,
        manifest: json_col(r, 2)?,
        sha256: r.get(3)?,
        size: r.get(4)?,
        blob_key: r.get(5)?,
        scan: json_col(r, 6)?,
        created_by: r.get(7)?,
        created_at: r.get(8)?,
        blocked_at: r.get(9)?,
        blocked_by: r.get(10)?,
    })
}
const LISTING_COLS: &str =
    "id, package_id, version, scope_kind, scope_id, org_id, availability, status, \
    requested_by, requested_at, decided_by, decided_at, note, people_json";
fn listing_row(r: &Row) -> rusqlite::Result<Listing> {
    Ok(Listing {
        id: r.get(0)?,
        package_id: r.get(1)?,
        version: r.get(2)?,
        scope_kind: parse_col(r, 3, parse_scope)?,
        scope_id: r.get(4)?,
        org_id: r.get(5)?,
        availability: parse_col(r, 6, Availability::parse)?,
        status: parse_col(r, 7, ListingStatus::parse)?,
        requested_by: r.get(8)?,
        requested_at: r.get(9)?,
        decided_by: r.get(10)?,
        decided_at: r.get(11)?,
        note: r.get(12)?,
        people: r.get::<_, Option<String>>(13)?.map(|p| serde_json::from_str(&p).unwrap_or_default()),
    })
}
const TEMPLATE_COLS: &str =
    "id, org_id, scope_kind, scope_id, name, items_json, updated_by, updated_at";
fn template_row(r: &Row) -> rusqlite::Result<Template> {
    let items: Value = json_col(r, 5)?;
    Ok(Template {
        id: r.get(0)?,
        org_id: r.get(1)?,
        scope_kind: parse_col(r, 2, parse_scope)?,
        scope_id: r.get(3)?,
        name: r.get(4)?,
        items: serde_json::from_value(items).unwrap_or_default(),
        updated_by: r.get(6)?,
        updated_at: r.get(7)?,
    })
}
const POLICY_COLS: &str = "id, org_id, area, version, json, published_by, published_at, is_draft";
fn policy_row(r: &Row) -> rusqlite::Result<Policy> {
    Ok(Policy {
        id: r.get(0)?,
        org_id: r.get(1)?,
        area: parse_col(r, 2, PolicyArea::parse)?,
        version: r.get(3)?,
        json: json_col(r, 4)?,
        published_by: r.get(5)?,
        published_at: r.get(6)?,
        is_draft: r.get::<_, i64>(7)? != 0,
    })
}
const AREQ_COLS: &str =
    "id, org_id, user_id, summary, detail_json, risk, status, routed_to_role, decided_by, \
    decided_at, note, created_at, expires_at, allowed_for";
fn areq_row(r: &Row) -> rusqlite::Result<AgentRequest> {
    Ok(AgentRequest {
        id: r.get(0)?,
        org_id: r.get(1)?,
        user_id: r.get(2)?,
        summary: r.get(3)?,
        detail: json_col(r, 4)?,
        risk: parse_col(r, 5, Risk::parse)?,
        status: parse_col(r, 6, AgentRequestStatus::parse)?,
        routed_to_role: r.get(7)?,
        decided_by: r.get(8)?,
        decided_at: r.get(9)?,
        note: r.get(10)?,
        created_at: r.get(11)?,
        expires_at: r.get(12)?,
        allowed_for: r.get(13)?,
    })
}
const AUDIT_COLS: &str =
    "id, org_id, actor_user_id, actor_kind, action, target_kind, target_id, detail_json, at";
fn audit_row(r: &Row) -> rusqlite::Result<AuditRow> {
    Ok(AuditRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        actor_user_id: r.get(2)?,
        actor_kind: r.get(3)?,
        action: r.get(4)?,
        target_kind: r.get(5)?,
        target_id: r.get(6)?,
        detail: json_col(r, 7)?,
        at: r.get(8)?,
    })
}

const BOARD_COLS: &str =
    "id, scope_key, org_id, workspace_id, project_id, columns_json, created_at, updated_at";
fn board_row(r: &Row) -> rusqlite::Result<Board> {
    let cols: Value = json_col(r, 5)?;
    Ok(Board {
        id: r.get(0)?,
        key: r.get(1)?,
        org_id: r.get(2)?,
        workspace_id: r.get(3)?,
        project_id: r.get(4)?,
        columns: serde_json::from_value::<Vec<Column>>(cols).unwrap_or_default(),
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
    })
}
const TASK_COLS: &str = "id, board_id, org_id, workspace_id, project_id, title, notes, column_id, position, assignee, \
    assignee_label, due, labels_json, created_by, via, created_at, updated_at, updated_by, fields_json, milestone_id, risk, approval_status, approved_by, approved_at, \
    work_state, work_wait, claimed_by_host, claimed_at, work_error, assigned_by, parent_task_id, content_by_json, held_run, held_hash, deferred_until, assigned_via, assigned_app";
fn opt_col<T>(r: &Row, idx: usize, f: fn(&str) -> MiniResult<T>) -> rusqlite::Result<Option<T>> {
    match r.get::<_, Option<String>>(idx)? {
        Some(_) => parse_col(r, idx, f).map(Some),
        None => Ok(None),
    }
}
fn writers_json(w: &std::collections::BTreeSet<Writer>) -> String {
    Value::Array(w.iter().map(|w| Value::String(w.to_string())).collect()).to_string()
}
const PAUSE_COLS: &str = "task_id, org_id, paused, revision, reason, paused_by, paused_at, resumed_by, resumed_at";

fn pause_row(r: &Row) -> rusqlite::Result<DispatchPause> {
    Ok(DispatchPause {
        task_id: r.get(0)?,
        org_id: r.get(1)?,
        paused: r.get(2)?,
        revision: r.get(3)?,
        reason: r.get(4)?,
        paused_by: r.get(5)?,
        paused_at: r.get(6)?,
        resumed_by: r.get(7)?,
        resumed_at: r.get(8)?,
    })
}

fn task_row(r: &Row) -> rusqlite::Result<TaskRow> {
    let labels: Value = json_col(r, 12)?;
    let work = match opt_col(r, 24, WorkState::parse)? {
        Some(state) => {
            // a code this portal does not know is still a failure, never text to show
            let error = r.get::<_, Option<String>>(28)?.map(|e| WorkError::parse(&e).unwrap_or(WorkError::RunFailed)).filter(|_| state == WorkState::Failed);
            let held = match (r.get::<_, Option<String>>(32)?, r.get::<_, Option<String>>(33)?) {
                (Some(run), Some(hash)) => Some(HeldReport { run, hash }),
                _ => None,
            };
            Some(TaskWork { state, wait: opt_col(r, 25, WorkWait::parse)?, host: r.get(26)?, claimed_at: r.get(27)?, error, held, deferred_until: r.get(34)? })
        }
        None => None,
    };
    Ok(TaskRow {
        work,
        assigned_by: opt_col(r, 29, address_of)?,
        assigned_via: r.get::<_, i64>(35)? != 0,
        assigned_app: r.get(36)?,
        parent_id: r.get(30)?,
        // a writer this portal cannot read is no one's own words
        content_by: match json_col(r, 31)? {
            Value::Array(a) => a.iter().map(|w| w.as_str().and_then(Writer::parse).unwrap_or_else(|| Writer::Via(String::new(), None))).collect(),
            _ => [Writer::Via(String::new(), None)].into(),
        },
        id: r.get(0)?,
        board_id: r.get(1)?,
        org_id: r.get(2)?,
        workspace_id: r.get(3)?,
        project_id: r.get(4)?,
        title: r.get(5)?,
        notes: r.get(6)?,
        column_id: r.get(7)?,
        position: r.get(8)?,
        assignee: match r.get::<_, Option<String>>(9)? {
            Some(_) => Some(parse_col(r, 9, address_of)?),
            None => None,
        },
        assignee_label: r.get(10)?,
        due: r.get(11)?,
        labels: serde_json::from_value(labels).unwrap_or_default(),
        created_by: r.get(13)?,
        via: r.get(14)?,
        created_at: r.get(15)?,
        updated_at: r.get(16)?,
        updated_by: r.get(17)?,
        fields: match json_col(r, 18)? {
            Value::Object(m) => m,
            _ => Default::default(),
        },
        milestone_id: r.get(19)?,
        risk: parse_col(r, 20, Risk::parse)?,
        approval_status: r.get(21)?,
        approved_by: r.get(22)?,
        approved_at: r.get(23)?,
    })
}
/// The `+` keeps SQLite from looking for the blocker among all tasks of the organisation, once for each task in the scope: with
/// tens of thousands of tasks that took minutes.
fn summary_edges_sql(scope_column: &str) -> String {
    format!(
        "SELECT d.task_id, d.depends_on_task_id FROM tasks a JOIN task_dependencies d ON d.task_id = a.id \
         JOIN tasks b ON b.id = d.depends_on_task_id AND +b.org_id = a.org_id WHERE a.{scope_column} = ?1 AND a.project_id IS NOT NULL"
    )
}
const PLACE_COLS: &str = "id, board_id, org_id, workspace_id, project_id, column_id, due";
fn place_row(r: &Row) -> rusqlite::Result<TaskPlace> {
    Ok(TaskPlace {
        id: r.get(0)?,
        board_id: r.get(1)?,
        org_id: r.get(2)?,
        workspace_id: r.get(3)?,
        project_id: r.get(4)?,
        column_id: r.get(5)?,
        due: r.get(6)?,
    })
}
fn comment_row(r: &Row) -> rusqlite::Result<TaskComment> {
    Ok(TaskComment {
        from: opt_col(r, 6, address_of)?,
        id: r.get(0)?,
        task_id: r.get(1)?,
        author_id: r.get(2)?,
        via: r.get(3)?,
        body: r.get(4)?,
        created_at: r.get(5)?,
    })
}

const FED_SHARE_COLS: &str = "id, org_id, snapshot_id, title, recipient, conversation_id, message_id, created_by, created_at, revoked_at, revoked_by, open_count, last_opened_at";
fn fed_share_row(r: &Row) -> rusqlite::Result<crate::federation::share::ShareRow> {
    Ok(crate::federation::share::ShareRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        snapshot_id: r.get(2)?,
        title: r.get(3)?,
        recipient: r.get(4)?,
        conversation_id: r.get(5)?,
        message_id: r.get(6)?,
        created_by: r.get(7)?,
        created_at: r.get(8)?,
        revoked_at: r.get(9)?,
        revoked_by: r.get(10)?,
        open_count: r.get(11)?,
        last_opened_at: r.get(12)?,
    })
}
const SNAP_COLS: &str = "id, org_id, token_hash, title, kind, content, visibility, workspace_id, project_id, created_by, created_at, expires_at, revoked_at, revoked_by, pinned_at, pinned_by, revision, updated_at, updated_by";
const PACKET_COLS: &str = "revision,author_id,snapshot_id,published_at,content_hash";
fn packet_revision_row(r: &Row) -> rusqlite::Result<PacketRevision> {
    Ok(PacketRevision { revision: r.get(0)?, author_id: r.get(1)?, snapshot_id: r.get(2)?,
        published_at: r.get(3)?, content_hash: r.get(4)? })
}

const PLAYBOOK_COLS: &str = "project_id,publisher_id,playbook_id,revision,method_hash,title,method_json,published_at,retired_at";
fn playbook_row(r: &Row) -> rusqlite::Result<PlaybookRow> {
    Ok(PlaybookRow {
        project_id: r.get(0)?, publisher_id: r.get(1)?, playbook_id: r.get(2)?,
        revision: r.get(3)?, method_hash: r.get(4)?, title: r.get(5)?,
        method: r.get::<_, String>(6)?.parse().map_err(|e: serde_json::Error|
            rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(e)))?,
        published_at: r.get(7)?, retired_at: r.get(8)?,
    })
}

/// Is there room for `more` bytes of shared content under the organisation's allowance, when it set one?
fn snapshot_storage_room(tx: &mut SqliteTx<'_>, org_id: &str, more: u64) -> MiniResult<()> {
    let limit = tx.policy_published(org_id, PolicyArea::Data)?
        .and_then(|p| p.json.get("snapshotPayloadLimitBytes").and_then(Value::as_u64))
        .filter(|n| *n > 0);
    if let Some(limit) = limit.filter(|_| more > 0) {
        if tx.snapshot_payload_bytes(org_id)?.saturating_add(more) > limit {
            return Err(MiniError::new(ErrorCode::Conflict,
                "This organisation has reached its shared snapshot storage limit. Ask an administrator to review the limit.")
                .with_detail(serde_json::json!({"code":"snapshot_storage_limit"})));
        }
    }
    Ok(())
}

fn snap_row(r: &Row) -> rusqlite::Result<SnapshotRow> {
    Ok(SnapshotRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        token_hash: r.get(2)?,
        title: r.get(3)?,
        kind: r.get(4)?,
        content: r.get(5)?,
        visibility: r.get(6)?,
        workspace_id: r.get(7)?,
        project_id: r.get(8)?,
        created_by: r.get(9)?,
        created_at: r.get(10)?,
        expires_at: r.get(11)?,
        revoked_at: r.get(12)?,
        revoked_by: r.get(13)?,
        pinned_at: r.get(14)?,
        pinned_by: r.get(15)?,
        revision: r.get(16)?,
        updated_at: r.get(17)?,
        updated_by: r.get(18)?,
    })
}

const WORK_ORDER_COLS: &str = "id, org_id, from_workspace_id, to_workspace_id, requested_by, dedupe_key, objective, acceptance, links_json, status, decided_by, decided_at, owner_user_id, bot_id, result_json, history_json, created_at, updated_at";
fn work_order_row(r: &Row) -> rusqlite::Result<WorkOrderRow> {
    let bad = |idx: usize, why: String| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, why.into())
    };
    let status: String = r.get(9)?;
    let result: Option<String> = r.get(14)?;
    Ok(WorkOrderRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        from_workspace_id: r.get(2)?,
        to_workspace_id: r.get(3)?,
        requested_by: r.get(4)?,
        dedupe_key: r.get(5)?,
        objective: r.get(6)?,
        acceptance: r.get(7)?,
        links: serde_json::from_value(json_col(r, 8)?).map_err(|e| bad(8, e.to_string()))?,
        status: WorkOrderStatus::parse(&status).map_err(|_| bad(9, format!("unknown work order status '{status}'")))?,
        decided_by: r.get(10)?,
        decided_at: r.get(11)?,
        owner_user_id: r.get(12)?,
        bot_id: r.get(13)?,
        result: result.map(|s| serde_json::from_str(&s)).transpose().map_err(|e| bad(14, e.to_string()))?,
        history: serde_json::from_value(json_col(r, 15)?).map_err(|e| bad(15, e.to_string()))?,
        created_at: r.get(16)?,
        updated_at: r.get(17)?,
    })
}
type ServiceTransfer = crate::service::agent_services::stewardship::Transfer;
const TRANSFER_COLS: &str = "id,service_id,workspace_id,proposer_id,nominee_id,listing_revision,state,accepted_revision";
fn service_transfer(row: &Row<'_>) -> rusqlite::Result<ServiceTransfer> {
    Ok(ServiceTransfer { id:row.get(0)?, service:row.get(1)?, workspace:row.get(2)?, proposer:row.get(3)?,
        nominee:row.get(4)?, revision:row.get(5)?, state:row.get(6)?, accepted_revision:row.get(7)? })
}

type ServiceRevision = crate::service::agent_services::ServiceRevision;
const SERVICE_COLS: &str = "id,revision,org_id,workspace_id,owner_id,spec_json,retired,created_at";
fn service_revision(row: &Row<'_>) -> rusqlite::Result<ServiceRevision> {
    let raw: String = row.get(5)?;
    let spec = serde_json::from_str(&raw).map_err(|e| rusqlite::Error::FromSqlConversionFailure(5, rusqlite::types::Type::Text, Box::new(e)))?;
    Ok(ServiceRevision { id: row.get(0)?, revision: row.get(1)?, org_id: row.get(2)?, workspace_id: row.get(3)?,
        owner_id: row.get(4)?, spec, retired: row.get(6)?, created_at: row.get(7)? })
}

const PREPARATION_COLS: &str = "id,handoff_id,request_id,instruction,prepared_at,canceled_at,dispatch_id,started_at,finished_at,output";
fn handoff_preparation_row(r: &Row) -> rusqlite::Result<HandoffPreparation> {
    Ok(HandoffPreparation { id: r.get(0)?, handoff_id: r.get(1)?, request_id: r.get(2)?,
        instruction: r.get(3)?, prepared_at: r.get(4)?, canceled_at: r.get(5)?,
        dispatch_id: r.get(6)?, started_at: r.get(7)?, finished_at: r.get(8)?, output: r.get(9)? })
}

const HANDOFF_COLS: &str = "id, org_id, project_id, run_id, from_user_id, to_user_id, status, version, title, summary, completed_steps, evidence, decision, next_steps, choice, continue_step, reason, created_at, expires_at, decided_at, decided_by";
fn handoff_row(r: &Row) -> rusqlite::Result<HandoffRow> {
    Ok(HandoffRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        project_id: r.get(2)?,
        run_id: r.get(3)?,
        from_user_id: r.get(4)?,
        to_user_id: r.get(5)?,
        status: parse_col(r, 6, HandoffStatus::parse)?,
        version: r.get(7)?,
        title: r.get(8)?,
        summary: r.get(9)?,
        completed_steps: json_col(r, 10)?,
        evidence: json_col(r, 11)?,
        decision: json_col(r, 12)?,
        next_steps: json_col(r, 13)?,
        choice: r.get(14)?,
        continue_step: r.get(15)?,
        reason: r.get(16)?,
        created_at: r.get(17)?,
        expires_at: r.get(18)?,
        decided_at: r.get(19)?,
        decided_by: r.get(20)?,
    })
}
fn webhook_row(r: &Row) -> rusqlite::Result<WebhookRow> {
    let events: Value=json_col(r,5)?;
    Ok(WebhookRow {id:r.get(0)?,org_id:r.get(1)?,url:r.get(2)?,description:r.get(3)?,secret:r.get(4)?,events:serde_json::from_value(events).unwrap_or_default(),enabled:r.get::<_,i64>(6)?!=0,created_by:r.get(7)?,created_at:r.get(8)?})
}
fn webhook_delivery_row(r: &Row) -> rusqlite::Result<WebhookDeliveryRow> {
    Ok(WebhookDeliveryRow {id:r.get(0)?,webhook_id:r.get(1)?,org_id:r.get(2)?,event_action:r.get(3)?,payload:json_col(r,4)?,signature:r.get(5)?,status:r.get(6)?,attempts:r.get(7)?,last_error:r.get(8)?,created_at:r.get(9)?,delivered_at:r.get(10)?})
}
fn webhook_event_name(action: &str) -> &str {
    match action {
        "task.create" | "task.restore" => "task.created", "task.update" => "task.updated", "task.move" => "task.moved", "task.assign" => "task.assigned",
        "task.delete" => "task.deleted", "task.comment" => "task.commented", "task.approval.request" => "task.approval.requested",
        "task.approval.decide" => "task.approval.decided", "task.dependency.add" => "task.dependency.added",
        "task.dependency.remove" => "task.dependency.removed", "project.update" => "project.updated",
        "milestone.create" => "milestone.created", "milestone.update" => "milestone.updated", "milestone.delete" => "milestone.deleted",
        "project_update.create" => "project_update.created", "project_update.delete" => "project_update.deleted",
        "policy.publish" => "policy.published", "skill.publish" => "skill.published", "skill.retract" => "skill.retracted",
        "snapshot.create" => "snapshot.created", "snapshot.update" => "snapshot.updated", "snapshot.revoke" => "snapshot.revoked",
        "board.columns" => "board.updated", "board.template.apply" => "board.template.applied",
        "appconfig.update" => "appconfig.updated", "listing.approve" | "listing.reject" | "listing.block" | "listing.withdraw" => "listing.decided",
        "device.approve" | "device.revoke" => "device.decided", "agent_request.create" => "agent_request.created",
        "agent_request.decide" => "agent_request.decided", _ => action,
    }
}
fn access_review_row(r: &Row) -> rusqlite::Result<AccessReviewRow> {
    Ok(AccessReviewRow{id:r.get(0)?,org_id:r.get(1)?,scope_kind:r.get(2)?,scope_id:r.get(3)?,title:r.get(4)?,status:r.get(5)?,due_at:r.get(6)?,created_by:r.get(7)?,created_at:r.get(8)?,closed_at:r.get(9)?})
}
fn access_notice_row(r: &Row) -> rusqlite::Result<AccessNotice> {
    Ok(AccessNotice{id:r.get(0)?,user_id:r.get(1)?,org_id:r.get(2)?,scope_kind:r.get(3)?,scope_id:r.get(4)?,scope_name:r.get(5)?,removed_by:r.get(6)?,via:r.get(7)?,at:r.get(8)?})
}
fn access_review_item_row(r: &Row) -> rusqlite::Result<AccessReviewItemRow> {
    Ok(AccessReviewItemRow{review_id:r.get(0)?,user_id:r.get(1)?,role_snapshot:r.get(2)?,decision:r.get(3)?,reviewer_id:r.get(4)?,note:r.get(5)?,decided_at:r.get(6)?})
}

const BOUNDARY_RELEASE_COLS: &str = "org_id, id, work_order_id, state, body, created_at, updated_at";
fn boundary_release_row(r: &Row) -> rusqlite::Result<BoundaryReleaseRow> {
    Ok(BoundaryReleaseRow { org_id: r.get(0)?, id: r.get(1)?, work_order_id: r.get(2)?, state: r.get(3)?, body: r.get(4)?, created_at: r.get(5)?, updated_at: r.get(6)? })
}
const EVIDENCE_GRANT_COLS: &str = "org_id, id, work_order_id, state, body, created_at, updated_at";
fn evidence_grant_row(r: &Row) -> rusqlite::Result<EvidenceGrantRow> {
    Ok(EvidenceGrantRow { org_id: r.get(0)?, id: r.get(1)?, work_order_id: r.get(2)?, state: r.get(3)?, body: r.get(4)?, created_at: r.get(5)?, updated_at: r.get(6)? })
}
const DELIVERABLE_COLS: &str = "org_id, id, work_order_id, state, body, created_at, updated_at";
fn deliverable_row(r: &Row) -> rusqlite::Result<DeliverableRow> {
    Ok(DeliverableRow { org_id: r.get(0)?, id: r.get(1)?, work_order_id: r.get(2)?, state: r.get(3)?, body: r.get(4)?, created_at: r.get(5)?, updated_at: r.get(6)? })
}
const DECISION_VERSION_COLS: &str = "task_id, version, base_version, status, owner_id, outcome, rationale, evidence_json, \
     review_date, created_by, created_at, decided_by, decided_at";
fn decision_version_row(r: &Row) -> rusqlite::Result<DecisionVersion> {
    let evidence: String = r.get(7)?;
    Ok(DecisionVersion {
        task_id: r.get(0)?,
        version: r.get(1)?,
        base_version: r.get(2)?,
        status: parse_col(r, 3, DecisionStatus::parse)?,
        owner_id: r.get(4)?,
        outcome: r.get(5)?,
        rationale: r.get(6)?,
        evidence: serde_json::from_str(&evidence).map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(7, rusqlite::types::Type::Text, Box::new(e))
        })?,
        review_date: r.get(8)?,
        created_by: r.get(9)?,
        created_at: r.get(10)?,
        decided_by: r.get(11)?,
        decided_at: r.get(12)?,
    })
}
const DECISION_REF_COLS: &str = "decision_task_id, ref_kind, ref_id, version, created_by, created_at";
fn decision_ref_row(r: &Row) -> rusqlite::Result<DecisionRef> {
    Ok(DecisionRef {
        decision_task_id: r.get(0)?,
        ref_kind: parse_col(r, 1, DecisionLinkKind::parse)?,
        ref_id: r.get(2)?,
        version: r.get(3)?,
        created_by: r.get(4)?,
        created_at: r.get(5)?,
    })
}
const JOINT_RUN_COLS: &str = "org_id, id, work_order_id, state, body, created_at, updated_at";
fn joint_run_row(r: &Row) -> rusqlite::Result<JointRunRow> {
    Ok(JointRunRow { org_id: r.get(0)?, id: r.get(1)?, work_order_id: r.get(2)?, state: r.get(3)?, body: r.get(4)?, created_at: r.get(5)?, updated_at: r.get(6)? })
}
const KIT_COLS: &str = "org_id, name, version, description, body, created_by, created_at, retracted_at";
fn kit_row(r: &Row) -> rusqlite::Result<KitRow> {
    Ok(KitRow {
        org_id: r.get(0)?,
        name: r.get(1)?,
        version: r.get(2)?,
        description: r.get(3)?,
        body: r.get(4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
        retracted_at: r.get(7)?,
    })
}

const SKILL_COLS: &str =
    "org_id, name, version, description, body, created_by, created_at, retracted_at";
fn skill_row(r: &Row) -> rusqlite::Result<SkillRow> {
    Ok(SkillRow {
        org_id: r.get(0)?,
        name: r.get(1)?,
        version: r.get(2)?,
        description: r.get(3)?,
        body: r.get(4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
        retracted_at: r.get(7)?,
    })
}
fn scoped_skill_row(r: &Row) -> rusqlite::Result<ScopedSkillRow> {
    Ok(ScopedSkillRow {
        org_id: r.get(0)?, scope_kind: r.get(1)?, scope_id: r.get(2)?, name: r.get(3)?,
        version: r.get(4)?, description: r.get(5)?, body: r.get(6)?, created_by: r.get(7)?,
        created_at: r.get(8)?, retracted_at: r.get(9)?,
    })
}

const BOT_MEMBER_COLS: &str = "org_id, address, owner_user_id, name, role, accepts_from, workspace_id, created_at, updated_at, colleagues";
fn bot_member_row(r: &Row) -> rusqlite::Result<BotMember> {
    Ok(BotMember {
        org_id: r.get(0)?,
        address: parse_col(r, 1, address_of)?,
        owner_user_id: r.get(2)?,
        name: r.get(3)?,
        role: r.get(4)?,
        accepts_from: parse_col(r, 5, AcceptsFrom::parse)?,
        workspace_id: r.get(6)?,
        created_at: r.get(7)?,
        updated_at: r.get(8)?,
        colleagues: parse_col(r, 9, StartRule::parse)?,
    })
}
const BOT_COLS: &str = "id, org_id, workspace_id, name, role, instructions, default_mode, recommended_model, schedule_hint, allowed_actions_json, created_by, created_at, updated_at, tagline, look_json";
fn bot_row(r: &Row) -> rusqlite::Result<BotRow> {
    let actions: Vec<String> = serde_json::from_value(json_col(r, 9)?).unwrap_or_default();
    Ok(BotRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        workspace_id: r.get(2)?,
        name: r.get(3)?,
        role: r.get(4)?,
        instructions: r.get(5)?,
        default_mode: r.get(6)?,
        recommended_model: r.get(7)?,
        schedule_hint: r.get(8)?,
        allowed_actions: actions,
        created_by: r.get(10)?,
        created_at: r.get(11)?,
        updated_at: r.get(12)?,
        tagline: r.get(13)?,
        look_json: r.get(14)?,
    })
}
fn access_row(r: &Row) -> rusqlite::Result<OrgAccessRow> {
    Ok(OrgAccessRow { org_id: r.get(0)?, config: json_col(r, 1)?, updated_by: r.get(2)?, updated_at: r.get(3)? })
}

const APPCFG_COLS: &str = "id, org_id, app_id, level, scope_id, values_json, updated_by, updated_at";
fn appcfg_row(r: &Row) -> rusqlite::Result<AppConfigRow> {
    Ok(AppConfigRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        app_id: r.get(2)?,
        level: r.get(3)?,
        scope_id: r.get(4)?,
        values: match json_col(r, 5)? {
            Value::Object(m) => m,
            _ => Default::default(),
        },
        updated_by: r.get(6)?,
        updated_at: r.get(7)?,
    })
}
const BTPL_COLS: &str = "id, org_id, name, description, config_json, created_by, created_at";
fn btpl_row(r: &Row) -> rusqlite::Result<BoardTemplateRow> {
    Ok(BoardTemplateRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        name: r.get(2)?,
        description: r.get(3)?,
        config: json_col(r, 4)?,
        created_by: r.get(5)?,
        created_at: r.get(6)?,
    })
}

const COLLAB_ROOM_WHERE: &str = "org_id = ?1 AND scope_kind = ?2 AND scope_id = ?3 AND app_id = ?4 AND room = ?5";
const COLLAB_ENTRY_COLS: &str = "ns, key, value_json, seq, by_user, at, tomb, field_versions_json";

fn collab_entry_row(r: &Row) -> rusqlite::Result<CollabEntryRow> {
    Ok(CollabEntryRow {
        ns: r.get(0)?,
        key: r.get(1)?,
        value: json_col(r, 2)?,
        seq: r.get(3)?,
        by_user: r.get(4)?,
        at: r.get(5)?,
        tomb: r.get::<_, i64>(6)? != 0,
        field_versions: json_col(r,7)?,
    })
}

const CONVERSATION_COLS: &str =
    "id, org_id, kind, title, scope_kind, scope_id, workspace_id, dm_key, client_id, created_by, created_at, head, last_at, open";
const CONVERSATION_COLS_C: &str =
    "c.id, c.org_id, c.kind, c.title, c.scope_kind, c.scope_id, c.workspace_id, c.dm_key, c.client_id, c.created_by, c.created_at, c.head, c.last_at, c.open";
const MESSAGE_COLS: &str =
    "id, conversation_id, seq, from_address, sender_id, via, client_id, subject, body, mentions_json, reply_to, hops, at, edited_at, removed_at";
const MESSAGE_COLS_M: &str =
    "m.id, m.conversation_id, m.seq, m.from_address, m.sender_id, m.via, m.client_id, m.subject, m.body, m.mentions_json, m.reply_to, m.hops, m.at, m.edited_at, m.removed_at";

/// A stored address: also the portal's own `system:` author of the notices it wrote.
fn address_of(s: &str) -> MiniResult<Address> {
    Address::parse_stored(s).ok_or_else(|| MiniError::internal(format!("stored address '{s}' is malformed")))
}

/// `(scope_kind, scope_id, workspace_id)`; an org-wide conversation's scope id is the org.
fn scope_cols<'a>(org: &'a str, s: &'a ConversationScope) -> (&'static str, &'a str, Option<&'a str>) {
    match s {
        ConversationScope::Org => ("org", org, None),
        ConversationScope::Workspace(w) => ("workspace", w, None),
        ConversationScope::Project { workspace, project } => ("project", project, Some(workspace)),
    }
}

fn conversation_row(r: &Row) -> rusqlite::Result<ConversationRow> {
    let scope_kind: String = r.get(4)?;
    let scope_id: String = r.get(5)?;
    let scope = match scope_kind.as_str() {
        "workspace" => ConversationScope::Workspace(scope_id),
        "project" => ConversationScope::Project { workspace: r.get::<_, Option<String>>(6)?.unwrap_or_default(), project: scope_id },
        _ => ConversationScope::Org,
    };
    Ok(ConversationRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        kind: parse_col(r, 2, ConversationKind::parse)?,
        title: r.get(3)?,
        scope,
        dm_key: r.get(7)?,
        client_id: r.get(8)?,
        created_by: r.get(9)?,
        created_at: r.get(10)?,
        head: r.get(11)?,
        last_at: r.get(12)?,
        open: r.get::<_, i64>(13)? != 0,
    })
}

fn message_row(r: &Row) -> rusqlite::Result<MessageRow> {
    let mentions_raw = r.get_ref(9)?.as_str()?;
    let mentions: Vec<Address> = if mentions_raw == "[]" || mentions_raw.is_empty() {
        Vec::new()
    } else {
        serde_json::from_str(mentions_raw)
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(9, rusqlite::types::Type::Text, Box::new(e)))?
    };
    Ok(MessageRow {
        id: r.get(0)?,
        conversation_id: r.get(1)?,
        seq: r.get(2)?,
        from: parse_col(r, 3, address_of)?,
        sender_id: r.get(4)?,
        via: r.get(5)?,
        client_id: r.get(6)?,
        subject: r.get(7)?,
        body: r.get(8)?,
        mentions,
        reply_to: r.get(10)?,
        hops: r.get(11)?,
        at: r.get(12)?,
        edited_at: r.get(13)?,
        removed_at: r.get(14)?,
    })
}

const OUTBOX_COLS: &str = "id, org_id, conversation_id, message_id, dest, payload, attempts, created_at, next_at, state, last_error, sender_id";

fn outbox_row(r: &Row) -> rusqlite::Result<crate::federation::OutboxRow> {
    let bad = |i: usize, e: MiniError| rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e));
    let dest: String = r.get(4)?;
    Ok(crate::federation::OutboxRow {
        id: r.get(0)?,
        org_id: r.get(1)?,
        conversation_id: r.get(2)?,
        message_id: r.get(3)?,
        dest: crate::federation::policy::Peer::parse(&dest).ok_or_else(|| bad(4, MiniError::internal(format!("stored destination '{dest}' is malformed"))))?,
        payload: r.get(5)?,
        attempts: r.get(6)?,
        created_at: r.get(7)?,
        next_at: r.get(8)?,
        state: parse_col(r, 9, crate::federation::OutboxState::parse)?,
        last_error: r.get(10)?,
        sender_id: r.get(11)?,
    })
}

fn member_table(s: MemberScope) -> (&'static str, &'static str) {
    match s {
        MemberScope::Workspace => ("workspace_members", "workspace_id"),
        MemberScope::Project => ("project_members", "project_id"),
    }
}

#[cfg(debug_assertions)]
thread_local!(static STATEMENTS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) });

/// How many statements store transactions have run on this thread, in debug builds (0 in release): what a test counts
/// to pin the reads one request makes. A transaction runs on one thread, so a delta taken inside it is exact.
pub fn statements_run() -> u64 {
    #[cfg(debug_assertions)]
    return STATEMENTS.with(std::cell::Cell::get);
    #[cfg(not(debug_assertions))]
    0
}

impl SqliteTx<'_> {
    /// Every cached statement a transaction runs is prepared here (and counted, see [`statements_run`]).
    fn prepare(&self, sql: &str) -> MiniResult<rusqlite::CachedStatement<'_>> {
        #[cfg(debug_assertions)]
        STATEMENTS.with(|n| n.set(n.get() + 1));
        self.tx.prepare_cached(sql).map_err(db_err)
    }
    pub(crate) fn one<T>(
        &self,
        sql: &str,
        p: impl rusqlite::Params,
        f: impl FnOnce(&Row) -> rusqlite::Result<T>,
    ) -> MiniResult<Option<T>> {
        let mut st = self.prepare(sql)?;
        st.query_row(p, f).optional().map_err(db_err)
    }
    pub(crate) fn many<T>(
        &self,
        sql: &str,
        p: impl rusqlite::Params,
        f: impl FnMut(&Row) -> rusqlite::Result<T>,
    ) -> MiniResult<Vec<T>> {
        let mut st = self.prepare(sql)?;
        let rows = st.query_map(p, f).map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }
    pub(crate) fn exec(&self, sql: &str, p: impl rusqlite::Params) -> MiniResult<u64> {
        let mut st = self.prepare(sql)?;
        st.execute(p).map(|n| n as u64).map_err(db_err)
    }
    /// [`Self::exec`] for a write that changes what the auth or visibility caches answer. The `Tx` methods that change
    /// memberships, scopes, policies, orgs, workspaces, projects or conversations call it with `auth: false` (the
    /// visibility cache is flushed); those that revoke or delete tokens, change a device or the operator flag with
    /// `auth: true` (both caches). Message heads, read receipts, sliding touches and new tokens/devices/users change
    /// neither and use plain `exec`. `tests::every_cache_relevant_write_invalidates` lists each method.
    fn exec_dirty(&self, auth: bool, sql: &str, p: impl rusqlite::Params) -> MiniResult<u64> {
        let n = self.exec(sql, p)?;
        if n > 0 {
            self.perm_dirty.set(true);
            let mut d = self.dirty.borrow_mut();
            d.global_perm = true;
            if auth {
                self.auth_dirty.set(true);
                d.global_auth = true;
            }
        }
        Ok(n)
    }
    /// Like [`Self::exec_dirty`], preserving `auth_dirty`/`perm_dirty` flags for callers that emit
    /// surgical [`DirtyInfo`] invalidations instead of a global cache flush.
    fn exec_dirty_targeted(&self, auth: bool, sql: &str, p: impl rusqlite::Params) -> MiniResult<u64> {
        let n = self.exec(sql, p)?;
        if n > 0 {
            self.perm_dirty.set(true);
            if auth {
                self.auth_dirty.set(true);
            }
        }
        Ok(n)
    }
    /// Deletes matching rows from `tokens` via `RETURNING token_hash` so only the revoked tokens are
    /// evicted from the auth cache and disconnected from live streams (0 impact on other sessions).
    fn delete_tokens_returning(&self, sql: &str, p: impl rusqlite::Params) -> MiniResult<u64> {
        let mut st = self.prepare(sql)?;
        let hashes: Vec<String> = st
            .query_map(p, |r| r.get::<_, String>(0))
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        let n = hashes.len() as u64;
        if n > 0 {
            self.auth_dirty.set(true);
            self.perm_dirty.set(true);
            self.dirty.borrow_mut().revoked_token_hashes.extend(hashes);
        }
        Ok(n)
    }
    fn count(&self, sql: &str) -> MiniResult<i64> {
        let mut st = self.prepare(sql)?;
        st.query_row([], |r| r.get(0)).map_err(db_err)
    }
}

/// The edges of a list of tasks (a JSON array of ids), by task and, within one task, as [`Tx::task_dependencies`] has them.
const TASK_DEPENDENCIES_FOR: &str = "SELECT task_id, depends_on_task_id FROM task_dependencies \
     WHERE task_id IN (SELECT value FROM json_each(?1)) ORDER BY task_id, depends_on_task_id";
const COMMENT_COUNTS_BY_BOARD: &str = "SELECT t.id, COUNT(*) FROM tasks t JOIN task_comments c ON c.task_id = t.id \
     WHERE t.board_id = ?1 AND (?2 IS NULL OR t.org_id = ?2) GROUP BY t.id";
const COMMENT_COUNTS_BY_ORG: &str =
    "SELECT t.id, COUNT(*) FROM tasks t JOIN task_comments c ON c.task_id = t.id WHERE t.org_id = ?1 GROUP BY t.id";
const COMMENT_COUNTS_FOR: &str =
    "SELECT c.task_id, COUNT(*) FROM json_each(?1) j JOIN task_comments c ON c.task_id = j.value GROUP BY c.task_id";

/// The statement and arguments of [`Tx::tasks_for_org_query`]: only the conditions `q` sets, so each shape gets a plan
/// of its own (`tasks_org_assignee_created` for one assignee, `tasks_org_created` for the newest-first walk).
fn org_task_sql(org_id: &str, q: &OrgTaskQuery) -> (String, Vec<rusqlite::types::Value>) {
    use rusqlite::types::Value as V;
    let mut sql = format!("SELECT {TASK_COLS} FROM tasks WHERE org_id = ?1");
    let mut args = vec![V::Text(org_id.to_string())];
    let mut arg = |sql: &mut String, clause: &str, v: V| {
        args.push(v);
        sql.push_str(&clause.replace('?', &format!("?{}", args.len())));
    };
    if let Some(a) = &q.assignee {
        arg(&mut sql, " AND assignee = ?", V::Text(a.clone()));
    }
    if let Some(a) = &q.assignee_like {
        arg(&mut sql, " AND assignee LIKE ?", V::Text(a.clone()));
    }
    if let Some(a) = &q.given_by {
        arg(&mut sql, " AND assigned_by = ? AND assignee LIKE 'user:%' AND assignee <> ?", V::Text(a.clone()));
    }
    if q.unassigned {
        sql.push_str(" AND assignee IS NULL AND assignee_label IS NULL");
    }
    if q.bots {
        sql.push_str(" AND (assignee LIKE 'bot:%' OR (assignee IS NULL AND assignee_label IS NOT NULL))");
    }
    if let Some(l) = &q.assignee_label {
        arg(&mut sql, " AND assignee IS NULL AND assignee_label = ?", V::Text(l.clone()));
    }
    if let Some(c) = &q.column {
        arg(&mut sql, " AND column_id = ?", V::Text(c.clone()));
    }
    match &q.milestone {
        Some(Some(m)) => arg(&mut sql, " AND milestone_id = ?", V::Text(m.clone())),
        Some(None) => sql.push_str(" AND milestone_id IS NULL"),
        None => {}
    }
    if let Some((at, id)) = &q.after {
        args.push(V::Integer(*at));
        args.push(V::Text(id.clone()));
        let n = args.len();
        // `created_at <= ?` alone bounds the index range; the rest drops the rows of the last page's instant.
        sql.push_str(&format!(" AND created_at <= ?{0} AND (created_at < ?{0} OR id > ?{n})", n - 1));
    }
    sql.push_str(" ORDER BY created_at DESC, id");
    if let Some(l) = q.limit {
        args.push(V::Integer(l as i64));
        sql.push_str(&format!(" LIMIT ?{}", args.len()));
    }
    (sql, args)
}

/// The audit view's statement: only the filters given, so the planner sees `org_id = ? AND at >= ?` (the
/// `audit_org_at` range, newest first) or `actor_user_id = ?` instead of a scan that has to allow for every filter.
/// One cached statement per combination of filters (at most 32).
fn audit_sql(q: &AuditQuery) -> (String, Vec<rusqlite::types::Value>) {
    use rusqlite::types::Value as V;
    let mut sql = format!("SELECT {AUDIT_COLS} FROM audit WHERE 1");
    let mut args: Vec<V> = Vec::new();
    let mut add = |sql: &mut String, clause: &str, v: V| {
        args.push(v);
        sql.push_str(&clause.replace("?N", &format!("?{}", args.len())));
    };
    if let Some(o) = &q.org_id {
        add(&mut sql, " AND org_id = ?N", V::Text(o.clone()));
    }
    if let Some(a) = &q.actor {
        add(&mut sql, " AND actor_user_id = ?N", V::Text(a.clone()));
    }
    if let Some(a) = &q.action {
        add(&mut sql, " AND (action = ?N OR action LIKE ?N || '.%')", V::Text(a.clone()));
    }
    if let Some(t) = q.since {
        add(&mut sql, " AND at >= ?N", V::Integer(t));
    }
    if let Some(t) = &q.target {
        add(&mut sql, " AND (target_kind = ?N OR target_id LIKE '%' || ?N || '%')", V::Text(t.clone()));
    }
    add(&mut sql, " ORDER BY at DESC, id DESC LIMIT ?N", V::Integer(q.limit));
    (sql, args)
}

const FIXTURE_DISPATCH_COLS: &str = "work_order_id, job_id, actor_id, request_id, fingerprint, binding, draft, queued_at";
fn fixture_dispatch_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<crate::service::p107_fixture_dispatch::Dispatch> {
    Ok(crate::service::p107_fixture_dispatch::Dispatch {
        order: r.get(0)?, job: r.get(1)?, actor: r.get(2)?, request: r.get(3)?,
        fingerprint: r.get(4)?, binding: r.get(5)?, draft: r.get(6)?, queued_at: r.get(7)?,
    })
}

const FIXTURE_REVIEW_COLS: &str = "job_id,revision,actor_id,request_id,binding,contract_binding,recorded_at,replacement_goal_review_id";
fn fixture_review_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<crate::service::p107_fixture_dispatch::ReviewRevision> {
    Ok(crate::service::p107_fixture_dispatch::ReviewRevision {
        job:r.get(0)?, revision:r.get(1)?, actor:r.get(2)?, request:r.get(3)?, binding:r.get(4)?, contract_binding:r.get(5)?, recorded_at:r.get(6)?, replacement_goal_review_id:r.get(7)?,
    })
}

type AssignmentOffer = crate::service::work_orders::assignment::Offer;
const ASSIGNMENT_OFFER_SELECT: &str = "SELECT id,order_id,lead_id,nominee_id,request_id,review_binding,created_at,expires_at,state FROM work_order_assignment_offers";

fn assignment_offer_row(r: &Row<'_>) -> rusqlite::Result<AssignmentOffer> {
    Ok(AssignmentOffer {
        id:r.get(0)?, order:r.get(1)?, lead:r.get(2)?, nominee:r.get(3)?, request:r.get(4)?,
        review_binding:r.get(5)?, created_at:r.get(6)?, expires_at:r.get(7)?, state:r.get(8)?,
    })
}

use crate::service::research_packets::corrections::PacketCorrection;

#[cfg(feature = "agent-progress-checkpoints")]
use crate::service::agent_progress::Checkpoint as AgentProgress;
#[cfg(feature = "agent-progress-checkpoints")]
const AGENT_PROGRESS_COLS: &str = "id,project_id,from_user_id,to_user_id,request_key,status,observed_at,shared_at,revoked_at";

#[cfg(feature = "agent-progress-checkpoints")]
fn agent_progress_row(r: &Row<'_>) -> rusqlite::Result<AgentProgress> {
    Ok(AgentProgress { id:r.get(0)?, project_id:r.get(1)?, from_user_id:r.get(2)?, to_user_id:r.get(3)?,
        request_key:r.get(4)?, status:r.get(5)?, observed_at:r.get(6)?, shared_at:r.get(7)?, revoked_at:r.get(8)? })
}

fn packet_correction_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<PacketCorrection> {
    Ok(PacketCorrection {
        project_id:r.get(0)?, packet_id:r.get(1)?, revision:r.get(2)?, snapshot_id:r.get(3)?,
        id:r.get(4)?, author_id:r.get(5)?, requester_id:r.get(6)?, request_key:r.get(7)?,
        note:r.get(8)?, created_at:r.get(9)?,
    })
}

// --- Tx methods ---
impl SqliteTx<'_> {
    pub fn setup_code_put(
        &mut self,
        code_hash: &str,
        created_at: i64,
        expires_at: i64,
    ) -> MiniResult<()> {
        self.exec(
            "INSERT INTO setup_code(id, code_hash, created_at, expires_at) VALUES (1,?1,?2,?3) \
             ON CONFLICT(id) DO UPDATE SET code_hash = ?1, created_at = ?2, expires_at = ?3",
            params![code_hash, created_at, expires_at],
        )?;
        Ok(())
    }
    pub fn setup_code_get(&mut self) -> MiniResult<Option<(String, i64)>> {
        self.one(
            "SELECT code_hash, expires_at FROM setup_code WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    pub fn setup_code_delete(&mut self) -> MiniResult<()> {
        self.exec("DELETE FROM setup_code", [])?;
        Ok(())
    }
    pub fn user_count(&mut self) -> MiniResult<i64> {
        self.count("SELECT COUNT(*) FROM users")
    }
    pub fn insert_user(&mut self, u: &User, password_hash: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO users(id, email, name, password_hash, is_operator, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
            params![u.id, u.email, u.name, password_hash, u.is_operator as i64, u.created_at],
        )?;
        Ok(())
    }
    pub fn user_by_id(&mut self, id: &str) -> MiniResult<Option<User>> {
        self.one(
            &format!("SELECT {USER_COLS} FROM users WHERE id = ?1"),
            [id],
            user_row,
        )
    }
    pub fn user_by_email(&mut self, email: &str) -> MiniResult<Option<(User, String)>> {
        self.one(
            &format!("SELECT {USER_COLS}, password_hash FROM users WHERE email = ?1"),
            [email],
            |r| Ok((user_row(r)?, r.get(5)?)),
        )
    }
    pub fn set_operator(&mut self, user_id: &str, value: bool) -> MiniResult<()> {
        self.exec_dirty(
            true,
            "UPDATE users SET is_operator = ?2 WHERE id = ?1",
            params![user_id, value as i64],
        )?;
        if !value {
            self.reconcile_review_coverage_access(CoverageScope::All, user_id)?;
        }
        Ok(())
    }

    pub fn recovery_put(&mut self, user_id: &str, hash: &str, expires_at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO recovery_codes(user_id,code_hash,expires_at) VALUES(?1,?2,?3)
            ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at",
            params![user_id,hash,expires_at])?;
        Ok(())
    }
    pub fn recovery_get(&mut self, user_id: &str) -> MiniResult<Option<(String, i64)>> {
        self.one("SELECT code_hash,expires_at FROM recovery_codes WHERE user_id=?1", [user_id], |r| Ok((r.get(0)?,r.get(1)?)))
    }
    pub fn recovery_delete(&mut self, user_id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM recovery_codes WHERE user_id=?1",[user_id])?;
        Ok(())
    }
    pub fn set_password_hash(&mut self, user_id: &str, hash: &str) -> MiniResult<()> {
        self.exec_dirty(true, "UPDATE users SET password_hash=?2 WHERE id=?1",params![user_id,hash])?;
        Ok(())
    }

    pub fn insert_token(&mut self, t: &TokenRow, token_hash: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO tokens(id, user_id, token_hash, device_id, kind, created_at, expires_at, last_used_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![t.id, t.user_id, token_hash, t.device_id, t.kind.as_str(), t.created_at, t.expires_at, t.last_used_at],
        )?;
        Ok(())
    }
    pub fn token_by_hash(&mut self, token_hash: &str) -> MiniResult<Option<TokenRow>> {
        self.one(
            &format!("SELECT {TOKEN_COLS} FROM tokens WHERE token_hash = ?1"),
            [token_hash],
            token_row,
        )
    }
    pub fn touch_token(&mut self, id: &str, now: i64, expires_at: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE tokens SET last_used_at = ?2, expires_at = ?3 WHERE id = ?1",
            params![id, now, expires_at],
        )?;
        Ok(())
    }
    pub fn touch_device(&mut self, id: &str, now: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE devices SET last_seen_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
        Ok(())
    }
    pub fn delete_token(&mut self, id: &str) -> MiniResult<()> {
        self.delete_tokens_returning("DELETE FROM tokens WHERE id = ?1 RETURNING token_hash", [id])?;
        Ok(())
    }
    pub fn delete_user_tokens(&mut self, user_id: &str) -> MiniResult<u64> {
        self.delete_tokens_returning("DELETE FROM tokens WHERE user_id = ?1 RETURNING token_hash", [user_id])
    }
    pub fn delete_user_tokens_except(&mut self, user_id: &str, keep_id: &str) -> MiniResult<u64> {
        self.delete_tokens_returning(
            "DELETE FROM tokens WHERE user_id = ?1 AND id <> ?2 RETURNING token_hash",
            [user_id, keep_id],
        )
    }
    pub fn delete_device_tokens(&mut self, device_id: &str) -> MiniResult<u64> {
        self.delete_tokens_returning("DELETE FROM tokens WHERE device_id = ?1 RETURNING token_hash", [device_id])
    }
    pub fn delete_expired_tokens(&mut self, now: i64, limit: usize) -> MiniResult<u64> {
        self.delete_tokens_returning(
            "DELETE FROM tokens WHERE id IN (SELECT id FROM tokens WHERE expires_at <= ?1 LIMIT ?2) RETURNING token_hash",
            params![now, limit as i64],
        )
    }
    pub fn user_has_token(&mut self, user_id: &str, now: i64) -> MiniResult<bool> {
        self.one("SELECT 1 FROM tokens WHERE user_id = ?1 AND expires_at > ?2 LIMIT 1", params![user_id, now], |_| Ok(())).map(|r| r.is_some())
    }
    pub fn any_token_expired(&mut self, now: i64) -> MiniResult<bool> {
        self.one("SELECT 1 FROM tokens WHERE expires_at <= ?1 LIMIT 1", [now], |_| Ok(())).map(|r| r.is_some())
    }

    pub fn insert_device(&mut self, d: &Device) -> MiniResult<()> {
        self.exec(
            "INSERT INTO devices(id, user_id, name, os, mini_version, status, created_at, last_seen_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![d.id, d.user_id, d.name, d.os, d.mini_version, d.status.as_str(), d.created_at, d.last_seen_at],
        )?;
        Ok(())
    }
    pub fn device_by_id(&mut self, id: &str) -> MiniResult<Option<Device>> {
        self.one(
            &format!("SELECT {DEVICE_COLS} FROM devices d WHERE d.id = ?1"),
            [id],
            device_row,
        )
    }
    pub fn update_device(&mut self, d: &Device) -> MiniResult<()> {
        let n = self.exec_dirty_targeted(
            true,
            "UPDATE devices SET name = ?2, os = ?3, mini_version = ?4, status = ?5, last_seen_at = ?6 WHERE id = ?1",
            params![d.id, d.name, d.os, d.mini_version, d.status.as_str(), d.last_seen_at],
        )?;
        if n > 0 {
            let hashes: Vec<String> = self.many(
                "SELECT token_hash FROM tokens WHERE device_id = ?1",
                [&d.id],
                |r| r.get(0),
            )?;
            let mut dirty = self.dirty.borrow_mut();
            if d.status == DeviceStatus::Approved {
                dirty.evicted_token_hashes.extend(hashes);
            } else {
                dirty.revoked_token_hashes.extend(hashes);
            }
        }
        Ok(())
    }
    pub fn devices_for_user(&mut self, user_id: &str) -> MiniResult<Vec<Device>> {
        self.many(
            &format!(
                "SELECT {DEVICE_COLS} FROM devices d WHERE d.user_id = ?1 ORDER BY d.created_at"
            ),
            [user_id],
            device_row,
        )
    }
    /// The devices of the org's people. Of somebody removed, only the ones that were revoked with them: what they sign in on
    /// afterwards is no business of an org they left.
    pub fn devices_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Device>> {
        self.many(
            &format!(
                "SELECT {DEVICE_COLS} FROM devices d JOIN org_members m ON m.user_id = d.user_id \
                 WHERE m.org_id = ?1 AND (m.status <> 'removed' OR (d.status = 'revoked' AND d.created_at <= m.offboard_at)) \
                 ORDER BY d.created_at"
            ),
            [org_id],
            device_row,
        )
    }

    pub fn insert_org(&mut self, o: &Org) -> MiniResult<()> {
        self.exec_dirty(
            false,
            "INSERT INTO orgs(id, slug, name, logo_svg, color, created_at, created_by, shared_bots) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![o.id, o.slug, o.name, o.logo_svg, o.color, o.created_at, o.created_by, o.shared_bots],
        )?;
        Ok(())
    }
    pub fn org_by_id(&mut self, id: &str) -> MiniResult<Option<Org>> {
        self.one(
            &format!("SELECT {ORG_COLS} FROM orgs o WHERE o.id = ?1"),
            [id],
            org_row,
        )
    }
    pub fn org_by_slug(&mut self, slug: &str) -> MiniResult<Option<Org>> {
        self.one(
            &format!("SELECT {ORG_COLS} FROM orgs o WHERE o.slug = ?1"),
            [slug],
            org_row,
        )
    }
    pub fn update_org(&mut self, o: &Org) -> MiniResult<()> {
        self.exec_dirty(
            false,
            "UPDATE orgs SET slug = ?2, name = ?3, logo_svg = ?4, color = ?5, shared_bots = ?6 WHERE id = ?1",
            params![o.id, o.slug, o.name, o.logo_svg, o.color, o.shared_bots],
        )?;
        Ok(())
    }
    pub fn portal_setting(&mut self, key: &str) -> MiniResult<Option<String>> {
        self.one("SELECT value FROM portal_settings WHERE key = ?1", [key], |r| r.get(0))
    }
    pub fn put_portal_setting(&mut self, key: &str, value: &str) -> MiniResult<()> {
        self.exec("INSERT INTO portal_settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value])?;
        Ok(())
    }
    pub fn rollouts_in_org(&mut self, org_id: &str) -> MiniResult<Vec<Rollout>> {
        let rows: Vec<String> =
            self.many("SELECT body FROM rollouts WHERE org_id = ?1 ORDER BY created_at DESC, id DESC", [org_id], |r| r.get(0))?;
        rows.iter().map(|b| rollout_from(b)).collect()
    }
    pub fn rollouts_of_subject(&mut self, subject_id: &str) -> MiniResult<Vec<Rollout>> {
        let rows: Vec<String> = self.many(
            "SELECT body FROM rollouts WHERE subject_id = ?1 ORDER BY created_at DESC, id DESC",
            [subject_id],
            |r| r.get(0),
        )?;
        rows.iter().map(|b| rollout_from(b)).collect()
    }
    pub fn rollout_by_id(&mut self, id: &str) -> MiniResult<Option<Rollout>> {
        let row: Option<String> = self.one("SELECT body FROM rollouts WHERE id = ?1", [id], |r| r.get(0))?;
        row.as_deref().map(rollout_from).transpose()
    }
    pub fn rollout_promotion_receipt(&mut self, id: &str) -> MiniResult<Option<(String, String, String, i64)>> {
        self.one("SELECT actor_id,expected_review,offered_version,promoted_at FROM rollout_reviewed_promotion_receipts WHERE rollout_id=?1",
            params![id], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)))
    }

    pub fn insert_rollout_promotion_receipt(&mut self, id: &str, actor: &str, review: &str, version: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO rollout_reviewed_promotion_receipts(rollout_id,actor_id,expected_review,offered_version,promoted_at) VALUES (?1,?2,?3,?4,?5)",
            params![id,actor,review,version,at])?;
        Ok(())
    }

    pub fn rollout_promotion_outcome(&mut self, rollout: &str, actor: &str, attempt: &str) -> MiniResult<Option<RolloutPromotionOutcome>> {
        self.one("SELECT expected_review,offered_version,recorded,decided_at FROM rollout_promotion_attempt_outcomes WHERE rollout_id=?1 AND actor_id=?2 AND attempt_id=?3",
            params![rollout,actor,attempt], |row| Ok(RolloutPromotionOutcome {
                review: row.get(0)?, version: row.get(1)?, recorded: row.get(2)?, decided_at: row.get(3)?,
            }))
    }

    pub fn insert_rollout_promotion_outcome(&mut self, rollout: &str, actor: &str, attempt: &str, outcome: &RolloutPromotionOutcome) -> MiniResult<()> {
        self.exec("INSERT INTO rollout_promotion_attempt_outcomes(rollout_id,actor_id,attempt_id,expected_review,offered_version,recorded,decided_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![rollout,actor,attempt,outcome.review,outcome.version,outcome.recorded,outcome.decided_at])?;
        Ok(())
    }

    pub fn count_closed_rollout_promotion_attempts(&mut self, rollout: &str, actor: &str) -> MiniResult<i64> {
        Ok(self.one("SELECT COUNT(*) FROM rollout_promotion_attempt_outcomes WHERE rollout_id=?1 AND actor_id=?2 AND recorded=0",
            params![rollout,actor], |r| r.get(0))?.unwrap_or(0))
    }

    pub fn put_rollout(&mut self, r: &Rollout) -> MiniResult<()> {
        let body = serde_json::to_string(r).map_err(|e| MiniError::internal(e.to_string()))?;
        self.exec(
            "INSERT INTO rollouts(id, org_id, subject_kind, subject_id, stage, body, created_at, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(id) DO UPDATE SET \
             stage = excluded.stage, body = excluded.body, updated_at = excluded.updated_at",
            params![r.id, r.org_id, r.subject.kind.as_str(), r.subject.id, r.stage.as_str(), body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    pub fn all_orgs(&mut self) -> MiniResult<Vec<Org>> {
        self.many(
            &format!("SELECT {ORG_COLS} FROM orgs o ORDER BY o.created_at"),
            [],
            org_row,
        )
    }
    pub fn orgs_for_user(&mut self, user_id: &str) -> MiniResult<Vec<(Org, OrgMember)>> {
        self.many(
            &format!(
                "SELECT {ORG_COLS}, {MEMBER_COLS} FROM orgs o JOIN org_members m ON m.org_id = o.id \
                 WHERE m.user_id = ?1 AND m.status <> 'removed' ORDER BY o.name"
            ),
            [user_id],
            |r| Ok((org_row(r)?, member_row_at(r, 8)?)),
        )
    }
    pub fn upsert_org_member(&mut self, m: &OrgMember) -> MiniResult<()> {
        let changed = self.org_member(&m.org_id, &m.user_id)?
            .is_some_and(|old| old.role != m.role || old.status != m.status);
        let n = self.exec_dirty_targeted(
            false,
            "INSERT INTO org_members(org_id, user_id, role, status, joined_at, offboard_at, transfer_to, title, manager_user_id) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role, \
             status = excluded.status, joined_at = excluded.joined_at, offboard_at = excluded.offboard_at, \
             transfer_to = excluded.transfer_to, title = excluded.title, manager_user_id = excluded.manager_user_id",
            params![m.org_id, m.user_id, m.role.as_str(), m.status.as_str(), m.joined_at, m.offboard_at, m.transfer_to, m.title, m.manager_user_id],
        )?;
        if n > 0 {
            let mut d = self.dirty.borrow_mut();
            d.dirty_perm_users.push(m.user_id.clone());
            d.membership_deltas.push(MembershipDelta::OrgMember {
                org_id: m.org_id.clone(),
                user_id: m.user_id.clone(),
                is_admin: m.role.is_admin(),
                is_approver: m.role.is_admin() || m.role == OrgRole::Approver,
                active: m.status == MemberStatus::Active,
            });
        }
        if changed {
            self.reconcile_review_coverage_access(CoverageScope::Org(&m.org_id), &m.user_id)?;
        }
        Ok(())
    }
    pub fn org_member(&mut self, org_id: &str, user_id: &str) -> MiniResult<Option<OrgMember>> {
        self.one(
            &format!(
                "SELECT {MEMBER_COLS} FROM org_members m WHERE m.org_id = ?1 AND m.user_id = ?2"
            ),
            [org_id, user_id],
            |r| member_row_at(r, 0),
        )
    }
    pub fn active_org_members_of(
        &mut self,
        org_id: &str,
        user_ids: &[&str],
    ) -> MiniResult<std::collections::HashSet<String>> {
        if user_ids.is_empty() {
            return Ok(std::collections::HashSet::new());
        }
        let j = serde_json::to_string(user_ids).map_err(|e| MiniError::internal(e.to_string()))?;
        let rows: Vec<String> = self.many(
            "SELECT m.user_id FROM json_each(?1) j \
             CROSS JOIN org_members m ON m.org_id = ?2 AND m.user_id = j.value AND m.status = 'active'",
            params![j, org_id],
            |r| r.get(0),
        )?;
        Ok(rows.into_iter().collect())
    }
    pub fn org_members(&mut self, org_id: &str) -> MiniResult<Vec<(OrgMember, User)>> {
        self.many(
            &format!(
                "SELECT {MEMBER_COLS}, u.id, u.email, u.name, u.is_operator, u.created_at FROM org_members m \
                 JOIN users u ON u.id = m.user_id WHERE m.org_id = ?1 ORDER BY u.name"
            ),
            [org_id],
            |r| {
                Ok((
                    member_row_at(r, 0)?,
                    User {
                        id: r.get(MEMBER_COL_COUNT)?,
                        email: r.get(MEMBER_COL_COUNT + 1)?,
                        name: r.get(MEMBER_COL_COUNT + 2)?,
                        is_operator: r.get::<_, i64>(MEMBER_COL_COUNT + 3)? != 0,
                        created_at: r.get(MEMBER_COL_COUNT + 4)?,
                    },
                ))
            },
        )
    }
    pub fn org_members_after(&mut self, org_id: &str, after: &str, limit: usize) -> MiniResult<Vec<(OrgMember, User)>> {
        self.many(
            &format!(
                "SELECT {MEMBER_COLS}, u.id, u.email, u.name, u.is_operator, u.created_at FROM org_members m \
                 JOIN users u ON u.id = m.user_id WHERE m.org_id = ?1 AND m.user_id > ?2 ORDER BY m.user_id LIMIT ?3"
            ),
            params![org_id, after, limit as i64],
            |r| Ok((member_row_at(r, 0)?, User {
                id: r.get(MEMBER_COL_COUNT)?,
                email: r.get(MEMBER_COL_COUNT + 1)?,
                name: r.get(MEMBER_COL_COUNT + 2)?,
                is_operator: r.get::<_, i64>(MEMBER_COL_COUNT + 3)? != 0,
                created_at: r.get(MEMBER_COL_COUNT + 4)?,
            })),
        )
    }
    pub fn offboarding_due(&mut self, now: i64) -> MiniResult<Vec<OrgMember>> {
        self.many(
            &format!(
                "SELECT {MEMBER_COLS} FROM org_members m WHERE m.status = 'offboarding' AND m.offboard_at <= ?1 ORDER BY m.offboard_at, m.org_id, m.user_id"
            ),
            [now],
            |r| member_row_at(r, 0),
        )
    }

    pub fn insert_workspace(&mut self, w: &Workspace) -> MiniResult<()> {
        self.exec_dirty(
            false,
            "INSERT INTO workspaces(id, org_id, slug, name, created_at, created_by, description, lead_user_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![w.id, w.org_id, w.slug, w.name, w.created_at, w.created_by, w.description, w.lead_user_id],
        )?;
        Ok(())
    }
    pub fn workspace_by_id(&mut self, id: &str) -> MiniResult<Option<Workspace>> {
        self.one(
            &format!("SELECT {WS_COLS} FROM workspaces WHERE id = ?1"),
            [id],
            ws_row,
        )
    }
    pub fn workspaces_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Workspace>> {
        self.many(
            &format!("SELECT {WS_COLS} FROM workspaces WHERE org_id = ?1 ORDER BY name"),
            [org_id],
            ws_row,
        )
    }
    pub fn update_workspace(&mut self, w: &Workspace) -> MiniResult<()> {
        self.exec_dirty(
            false,
            "UPDATE workspaces SET slug = ?2, name = ?3, description = ?4, lead_user_id = ?5 WHERE id = ?1",
            params![w.id, w.slug, w.name, w.description, w.lead_user_id],
        )?;
        Ok(())
    }
    pub fn delete_workspace(&mut self, id: &str) -> MiniResult<()> {
        self.exec_dirty(
            false,
            "DELETE FROM access_notices WHERE (scope_kind = 'workspace' AND scope_id = ?1) \
             OR (scope_kind = 'project' AND scope_id IN (SELECT id FROM projects WHERE workspace_id = ?1))",
            [id],
        )?;
        self.exec_dirty(false, "DELETE FROM workspaces WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn insert_project(&mut self, p: &Project) -> MiniResult<()> {
        let n = self.exec_dirty_targeted(
            false,
            "INSERT INTO projects(id, workspace_id, slug, name, description, status, target_date, lead_user_id, health, created_at, created_by) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![p.id, p.workspace_id, p.slug, p.name, p.description, p.status.as_str(), p.target_date, p.lead_user_id, p.health.map(ProjectHealth::as_str), p.created_at, p.created_by],
        )?;
        if n > 0 {
            if let Some(org_id) = self.one("SELECT org_id FROM workspaces WHERE id = ?1", [&p.workspace_id], |r| r.get::<_, String>(0))? {
                self.dirty.borrow_mut().membership_deltas.push(MembershipDelta::ProjectCreated {
                    org_id,
                    project_id: p.id.clone(),
                    workspace_id: p.workspace_id.clone(),
                });
            }
        }
        Ok(())
    }
    pub fn project_by_id(&mut self, id: &str) -> MiniResult<Option<Project>> {
        self.one(
            &format!("{PROJECT_SELECT} WHERE p.id = ?1"),
            [id],
            project_row,
        )
    }
    pub fn projects_for_workspace(&mut self, ws_id: &str) -> MiniResult<Vec<Project>> {
        self.many(
            &format!("{PROJECT_SELECT} WHERE p.workspace_id = ?1 ORDER BY p.name"),
            [ws_id],
            project_row,
        )
    }
    pub fn project_member_counts_for_workspace(
        &mut self,
        workspace_id: &str,
    ) -> MiniResult<Vec<(String, i64)>> {
        self.many("SELECT p.id, COUNT(pm.user_id) FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id WHERE p.workspace_id = ?1 GROUP BY p.id", [workspace_id], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    /// The newest check-in a person wrote in each project of a workspace, or in one project. The digest of a recurring check is
    /// a report and none of them, however many came since.
    pub fn latest_checkins(&mut self, workspace_id: &str, project_id: Option<&str>) -> MiniResult<Vec<ProjectUpdate>> {
        self.many(
            &format!(
                "SELECT {PROJECT_UPDATE_COLS} FROM project_updates WHERE id IN (SELECT (SELECT u.id FROM project_updates u \
                 WHERE u.project_id = p.id AND NOT EXISTS (SELECT 1 FROM p34_check_publications c WHERE c.update_id = u.id) \
                 ORDER BY u.created_at DESC, u.id DESC LIMIT 1) FROM projects p WHERE p.workspace_id = ?1 AND (?2 IS NULL OR p.id = ?2))"
            ),
            params![workspace_id, project_id],
            project_update_row,
        )
    }
    pub fn project_summary_dependency_edges(
        &mut self,
        workspace_id: &str,
        project_id: Option<&str>,
    ) -> MiniResult<Vec<(String, String)>> {
        let (scope_column, scope_id) = match project_id {
            Some(id) => ("project_id", id),
            None => ("workspace_id", workspace_id),
        };
        self.many(&summary_edges_sql(scope_column), [scope_id], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    pub fn update_project(&mut self, p: &Project) -> MiniResult<()> {
        self.exec_dirty(false, "UPDATE projects SET slug = ?2, name = ?3, description = ?4, status = ?5, target_date = ?6, lead_user_id = ?7, health = ?8 WHERE id = ?1", params![p.id, p.slug, p.name, p.description, p.status.as_str(), p.target_date, p.lead_user_id, p.health.map(ProjectHealth::as_str)])?;
        Ok(())
    }
    pub fn delete_project(&mut self, id: &str) -> MiniResult<()> {
        self.exec_dirty(false, "DELETE FROM access_notices WHERE scope_kind = 'project' AND scope_id = ?1", [id])?;
        self.exec_dirty(false, "DELETE FROM projects WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn milestones_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<Milestone>> {
        self.many(&format!("SELECT {MILESTONE_COLS} FROM milestones WHERE workspace_id = ?1 ORDER BY due_date, created_at, id"), [workspace_id], milestone_row)
    }
    pub fn milestones_for_project(&mut self, project_id: &str) -> MiniResult<Vec<Milestone>> {
        self.many(&format!("SELECT {MILESTONE_COLS} FROM milestones WHERE project_id = ?1 ORDER BY due_date, created_at, id"), [project_id], milestone_row)
    }
    pub fn milestone_by_id(&mut self, id: &str) -> MiniResult<Option<Milestone>> {
        self.one(
            &format!("SELECT {MILESTONE_COLS} FROM milestones WHERE id = ?1"),
            [id],
            milestone_row,
        )
    }
    pub fn insert_milestone(&mut self, m: &Milestone) -> MiniResult<()> {
        self.exec("INSERT INTO milestones(id, org_id, workspace_id, project_id, title, description, due_date, status, created_by, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)", params![m.id, m.org_id, m.workspace_id, m.project_id, m.title, m.description, m.due_date, m.status.as_str(), m.created_by, m.created_at, m.updated_at])?;
        Ok(())
    }
    pub fn update_milestone(&mut self, m: &Milestone) -> MiniResult<()> {
        self.exec("UPDATE milestones SET title = ?2, description = ?3, due_date = ?4, status = ?5, updated_at = ?6 WHERE id = ?1", params![m.id, m.title, m.description, m.due_date, m.status.as_str(), m.updated_at])?;
        Ok(())
    }
    pub fn delete_milestone(&mut self, id: &str) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET milestone_id = NULL WHERE milestone_id = ?1",
            [id],
        )?;
        self.exec("DELETE FROM milestones WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn insert_task_dependency(
        &mut self,
        task_id: &str,
        depends_on_task_id: &str,
        created_by: &str,
        created_at: i64,
    ) -> MiniResult<()> {
        self.exec("INSERT INTO task_dependencies(task_id, depends_on_task_id, created_by, created_at) VALUES (?1,?2,?3,?4)", params![task_id, depends_on_task_id, created_by, created_at])?;
        Ok(())
    }
    pub fn delete_task_dependency(
        &mut self,
        task_id: &str,
        depends_on_task_id: &str,
    ) -> MiniResult<()> {
        self.exec(
            "DELETE FROM task_dependencies WHERE task_id = ?1 AND depends_on_task_id = ?2",
            params![task_id, depends_on_task_id],
        )?;
        Ok(())
    }
    pub fn task_dependencies(&mut self, task_id: &str) -> MiniResult<Vec<(String, String)>> {
        self.many("SELECT task_id, depends_on_task_id FROM task_dependencies WHERE task_id = ?1 ORDER BY depends_on_task_id", [task_id], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    pub fn task_dependencies_for(&mut self, task_ids: &[&str]) -> MiniResult<Vec<(String, String)>> {
        if task_ids.is_empty() {
            return Ok(Vec::new());
        }
        let ids = serde_json::to_string(task_ids).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(TASK_DEPENDENCIES_FOR, [ids], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    pub fn task_ids_of_milestone(&mut self, milestone: &str) -> MiniResult<Vec<String>> {
        self.many("SELECT id FROM tasks WHERE milestone_id = ?1 ORDER BY id", [milestone], |r| r.get(0))
    }
    pub fn task_dependency_count(&mut self, task_id: &str) -> MiniResult<i64> {
        self.one(
            "SELECT COUNT(*) FROM task_dependencies WHERE task_id = ?1",
            [task_id],
            |r| r.get(0),
        )?
        .ok_or_else(|| MiniError::internal("dependency count query returned no row"))
    }
    pub fn insert_portfolio(&mut self, p: &PortfolioRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO portfolios(id, org_id, name, lead_user_id, created_at) VALUES (?1,?2,?3,?4,?5)",
            params![p.id, p.org_id, p.name, p.lead_user_id, p.created_at],
        )?;
        for project_id in &p.project_ids {
            self.exec(
                "INSERT INTO portfolio_projects(portfolio_id, project_id) VALUES (?1,?2)",
                params![p.id, project_id],
            )?;
        }
        for user_id in &p.viewer_ids {
            self.exec(
                "INSERT INTO portfolio_viewers(portfolio_id, user_id) VALUES (?1,?2)",
                params![p.id, user_id],
            )?;
        }
        Ok(())
    }
    pub fn portfolio_ids_for_user(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<String>> {
        self.many(
            "SELECT id FROM portfolios WHERE org_id = ?1 AND (lead_user_id = ?2 OR id IN (SELECT portfolio_id FROM portfolio_viewers WHERE user_id = ?2)) ORDER BY name, id",
            [org_id, user_id],
            |r| r.get(0),
        )
    }
    pub fn portfolio_by_id(&mut self, id: &str) -> MiniResult<Option<PortfolioRow>> {
        let head = self.one(
            "SELECT id, org_id, name, lead_user_id, created_at FROM portfolios WHERE id = ?1",
            [id],
            |r| {
                Ok(PortfolioRow {
                    id: r.get(0)?,
                    org_id: r.get(1)?,
                    name: r.get(2)?,
                    lead_user_id: r.get(3)?,
                    created_at: r.get(4)?,
                    project_ids: Vec::new(),
                    viewer_ids: Vec::new(),
                })
            },
        )?;
        let Some(mut row) = head else {
            return Ok(None);
        };
        row.project_ids = self.many(
            "SELECT project_id FROM portfolio_projects WHERE portfolio_id = ?1 ORDER BY project_id",
            [id],
            |r| r.get(0),
        )?;
        row.viewer_ids = self.many(
            "SELECT user_id FROM portfolio_viewers WHERE portfolio_id = ?1 ORDER BY user_id",
            [id],
            |r| r.get(0),
        )?;
        Ok(Some(row))
    }
    pub fn insert_portfolio_share(&mut self, s: &PortfolioShare) -> MiniResult<()> {
        self.exec(
            "INSERT INTO portfolio_shares(id, portfolio_id, project_id, kind, item_id, shared_by, shared_at, withdrawn_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![s.id, s.portfolio_id, s.project_id, s.kind, s.item_id, s.shared_by, s.shared_at, s.withdrawn_at],
        )?;
        Ok(())
    }
    pub fn portfolio_share_by_id(&mut self, id: &str) -> MiniResult<Option<PortfolioShare>> {
        self.one(
            &format!("{SHARE_SELECT} WHERE id = ?1"),
            [id],
            share_row,
        )
    }
    pub fn portfolio_share_by_item(
        &mut self,
        portfolio_id: &str,
        kind: &str,
        item_id: &str,
    ) -> MiniResult<Option<PortfolioShare>> {
        self.one(
            &format!("{SHARE_SELECT} WHERE portfolio_id = ?1 AND kind = ?2 AND item_id = ?3"),
            params![portfolio_id, kind, item_id],
            share_row,
        )
    }
    pub fn portfolio_shares(&mut self, portfolio_id: &str) -> MiniResult<Vec<PortfolioShare>> {
        self.many(
            &format!("{SHARE_SELECT} WHERE portfolio_id = ?1 ORDER BY shared_at, id"),
            [portfolio_id],
            share_row,
        )
    }
    pub fn set_portfolio_share_withdrawn(&mut self, id: &str, at: Option<i64>) -> MiniResult<()> {
        self.exec(
            "UPDATE portfolio_shares SET withdrawn_at = ?2 WHERE id = ?1",
            params![id, at],
        )?;
        Ok(())
    }
    pub fn insert_portfolio_dependency(&mut self, d: &PortfolioDependency) -> MiniResult<()> {
        self.exec(
            "INSERT INTO portfolio_dependencies(id, portfolio_id, share_id, dependent_kind, dependent_id, dependent_project_id, created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![d.id, d.portfolio_id, d.share_id, d.dependent_kind, d.dependent_id, d.dependent_project_id, d.created_by, d.created_at],
        )?;
        Ok(())
    }
    pub fn portfolio_dependencies(
        &mut self,
        portfolio_id: &str,
    ) -> MiniResult<Vec<PortfolioDependency>> {
        self.many(
            "SELECT id, portfolio_id, share_id, dependent_kind, dependent_id, dependent_project_id, created_by, created_at FROM portfolio_dependencies WHERE portfolio_id = ?1 ORDER BY created_at, id",
            [portfolio_id],
            |r| {
                Ok(PortfolioDependency {
                    id: r.get(0)?,
                    portfolio_id: r.get(1)?,
                    share_id: r.get(2)?,
                    dependent_kind: r.get(3)?,
                    dependent_id: r.get(4)?,
                    dependent_project_id: r.get(5)?,
                    created_by: r.get(6)?,
                    created_at: r.get(7)?,
                })
            },
        )
    }
    pub fn portfolio_dependency_edges(
        &mut self,
        org_id: &str,
    ) -> MiniResult<Vec<(String, String, String, String)>> {
        self.many(
            "SELECT d.dependent_kind, d.dependent_id, s.kind, s.item_id FROM portfolio_dependencies d JOIN portfolio_shares s ON s.id = d.share_id JOIN portfolios p ON p.id = d.portfolio_id WHERE p.org_id = ?1 ORDER BY d.id",
            [org_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
    }
    pub fn insert_portfolio_review(&mut self, r: &PortfolioReview) -> MiniResult<()> {
        self.exec(
            "INSERT INTO portfolio_reviews(id, portfolio_id, reviewed_by, reviewed_at, snapshot) VALUES (?1,?2,?3,?4,?5)",
            params![r.id, r.portfolio_id, r.reviewed_by, r.reviewed_at, r.snapshot],
        )?;
        Ok(())
    }
    pub fn latest_portfolio_review(
        &mut self,
        portfolio_id: &str,
    ) -> MiniResult<Option<PortfolioReview>> {
        self.one(
            "SELECT id, portfolio_id, reviewed_by, reviewed_at, snapshot FROM portfolio_reviews WHERE portfolio_id = ?1 ORDER BY reviewed_at DESC, rowid DESC LIMIT 1",
            [portfolio_id],
            |r| {
                Ok(PortfolioReview {
                    id: r.get(0)?,
                    portfolio_id: r.get(1)?,
                    reviewed_by: r.get(2)?,
                    reviewed_at: r.get(3)?,
                    snapshot: r.get(4)?,
                })
            },
        )
    }
    pub fn insert_project_update(&mut self, u: &ProjectUpdate) -> MiniResult<()> {
        self.exec("INSERT INTO project_updates(id, project_id, org_id, workspace_id, author_id, health, title, body, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)", params![u.id, u.project_id, u.org_id, u.workspace_id, u.author_id, u.health.as_str(), u.title, u.body, u.created_at])?;
        Ok(())
    }
    pub fn project_update_by_id(&mut self, id: &str) -> MiniResult<Option<ProjectUpdate>> {
        self.one(
            &format!("SELECT {PROJECT_UPDATE_COLS} FROM project_updates WHERE id = ?1"),
            [id],
            project_update_row,
        )
    }
    pub fn project_updates(&mut self, project_id: &str, limit: i64) -> MiniResult<Vec<ProjectUpdate>> {
        self.many(&format!("SELECT {PROJECT_UPDATE_COLS} FROM project_updates WHERE project_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2"), params![project_id, limit], project_update_row)
    }
    /// The ones that come after the update `id` of the time `at` in `project_updates`. An empty `id` leaves out that whole moment.
    pub fn project_updates_before(&mut self, project_id: &str, at: i64, id: &str, limit: i64) -> MiniResult<Vec<ProjectUpdate>> {
        self.many(&format!("SELECT {PROJECT_UPDATE_COLS} FROM project_updates WHERE project_id = ?1 AND created_at <= ?2 AND (created_at < ?2 OR id < ?3) ORDER BY created_at DESC, id DESC LIMIT ?4"), params![project_id, at, id, limit], project_update_row)
    }
    pub fn checkin_operation(&mut self, org: &str, project: &str, author: &str, operation: &str) -> MiniResult<Option<Option<String>>> {
        self.one("SELECT update_id FROM project_checkin_operations WHERE org_id=?1 AND project_id=?2 AND author_id=?3 AND operation_id=?4",
            params![org, project, author, operation], |r| r.get(0))
    }
    pub fn insert_checkin_operation(&mut self, update: &ProjectUpdate, operation: &str) -> MiniResult<()> {
        self.exec("INSERT INTO project_checkin_operations(org_id, project_id, author_id, operation_id, update_id) VALUES (?1,?2,?3,?4,?5)",
            params![update.org_id, update.project_id, update.author_id, operation, update.id])?;
        Ok(())
    }
    pub fn delete_project_update(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM project_updates WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn insert_decision_version(&mut self, v: &DecisionVersion) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO decision_versions({DECISION_VERSION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)"),
            params![
                v.task_id, v.version, v.base_version, v.status.as_str(), v.owner_id, v.outcome, v.rationale,
                js(&v.evidence), v.review_date, v.created_by, v.created_at, v.decided_by, v.decided_at
            ],
        )?;
        Ok(())
    }
    pub fn decision_versions(&mut self, task_id: &str) -> MiniResult<Vec<DecisionVersion>> {
        self.many(
            &format!("SELECT {DECISION_VERSION_COLS} FROM decision_versions WHERE task_id = ?1 ORDER BY version"),
            [task_id],
            decision_version_row,
        )
    }
    pub fn decide_decision_version(
        &mut self,
        task_id: &str,
        version: i64,
        status: DecisionStatus,
        by: &str,
        at: i64,
    ) -> MiniResult<bool> {
        Ok(self.exec(
            "UPDATE decision_versions SET status = ?3, decided_by = ?4, decided_at = ?5 \
             WHERE task_id = ?1 AND version = ?2 AND status = 'suggested'",
            params![task_id, version, status.as_str(), by, at],
        )? == 1)
    }
    pub fn insert_decision_ref(&mut self, r: &DecisionRef) -> MiniResult<bool> {
        Ok(self.exec(
            &format!("INSERT OR IGNORE INTO decision_refs({DECISION_REF_COLS}) VALUES (?1,?2,?3,?4,?5,?6)"),
            params![r.decision_task_id, r.ref_kind.as_str(), r.ref_id, r.version, r.created_by, r.created_at],
        )? == 1)
    }
    pub fn decision_refs_for_work(&mut self, kind: DecisionLinkKind, id: &str) -> MiniResult<Vec<DecisionRef>> {
        self.many(
            &format!("SELECT {DECISION_REF_COLS} FROM decision_refs WHERE ref_kind = ?1 AND ref_id = ?2 ORDER BY created_at, version"),
            params![kind.as_str(), id],
            decision_ref_row,
        )
    }
    pub fn decision_refs_for_decision(&mut self, task_id: &str) -> MiniResult<Vec<DecisionRef>> {
        self.many(
            &format!("SELECT {DECISION_REF_COLS} FROM decision_refs WHERE decision_task_id = ?1 ORDER BY created_at, version"),
            [task_id],
            decision_ref_row,
        )
    }
    pub fn scope_members(&mut self, scope: MemberScope, id: &str) -> MiniResult<Vec<ScopeMember>> {
        let (table, col) = member_table(scope);
        self.many(
            &format!(
                "SELECT u.id, u.email, u.name, s.role FROM {table} s JOIN users u ON u.id = s.user_id \
                 WHERE s.{col} = ?1 ORDER BY u.name"
            ),
            [id],
            |r| Ok(ScopeMember { user_id: r.get(0)?, email: r.get(1)?, name: r.get(2)?, role: r.get(3)? }),
        )
    }
    pub fn scope_member_role(
        &mut self,
        scope: MemberScope,
        id: &str,
        user_id: &str,
    ) -> MiniResult<Option<String>> {
        let (table, col) = member_table(scope);
        self.one(
            &format!("SELECT role FROM {table} WHERE {col} = ?1 AND user_id = ?2"),
            [id, user_id],
            |r| r.get(0),
        )
    }
    pub fn scope_roles_for_user(&mut self, user_id: &str) -> MiniResult<Vec<(MemberScope, String, String)>> {
        self.many(
            "SELECT 'workspace', workspace_id, role FROM workspace_members WHERE user_id = ?1 \
             UNION ALL \
             SELECT 'project', project_id, role FROM project_members WHERE user_id = ?1",
            [user_id],
            |r| {
                let kind: String = r.get(0)?;
                let scope = if kind == "workspace" { MemberScope::Workspace } else { MemberScope::Project };
                Ok((scope, r.get(1)?, r.get(2)?))
            },
        )
    }
    fn scope_org_id(&mut self, scope: MemberScope, id: &str) -> MiniResult<Option<String>> {
        match scope {
            MemberScope::Workspace => self.one("SELECT org_id FROM workspaces WHERE id = ?1", [id], |r| r.get(0)),
            MemberScope::Project => self.one(
                "SELECT w.org_id FROM projects p JOIN workspaces w ON w.id = p.workspace_id WHERE p.id = ?1",
                [id],
                |r| r.get(0),
            ),
        }
    }
    pub fn set_scope_member(
        &mut self,
        scope: MemberScope,
        id: &str,
        user_id: &str,
        role: &str,
    ) -> MiniResult<()> {
        let (table, col) = member_table(scope);
        let n = self.exec_dirty_targeted(
            false,
            &format!(
                "INSERT INTO {table}({col}, user_id, role) VALUES (?1,?2,?3) \
                 ON CONFLICT({col}, user_id) DO UPDATE SET role = excluded.role"
            ),
            [id, user_id, role],
        )?;
        if n > 0 {
            let org_id = self.scope_org_id(scope, id)?;
            let mut d = self.dirty.borrow_mut();
            d.dirty_perm_users.push(user_id.to_string());
            d.membership_deltas.push(MembershipDelta::ScopeAdd {
                org_id,
                scope,
                scope_id: id.to_string(),
                user_id: user_id.to_string(),
            });
        }
        self.reconcile_review_coverage_access(CoverageScope::member(scope, id), user_id)
    }
    pub fn clear_scope_members(&mut self, scope: MemberScope, id: &str) -> MiniResult<()> {
        let org_id = self.scope_org_id(scope, id)?;
        let (table, col) = member_table(scope);
        let mut st = self.prepare(&format!("DELETE FROM {table} WHERE {col} = ?1 RETURNING user_id"))?;
        let users: Vec<String> = st
            .query_map([id], |r| r.get::<_, String>(0))
            .map_err(db_err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_err)?;
        if !users.is_empty() {
            self.perm_dirty.set(true);
            let mut d = self.dirty.borrow_mut();
            for uid in users {
                d.dirty_perm_users.push(uid.clone());
                d.membership_deltas.push(MembershipDelta::ScopeRemove {
                    org_id: org_id.clone(),
                    scope,
                    scope_id: id.to_string(),
                    user_id: uid,
                });
            }
        }
        Ok(())
    }
    pub fn remove_scope_member(&mut self, scope: MemberScope, id: &str, user_id: &str) -> MiniResult<u64> {
        let (table,col)=member_table(scope);
        let changed = self.exec_dirty_targeted(false, &format!("DELETE FROM {table} WHERE {col}=?1 AND user_id=?2"),params![id,user_id])?;
        if changed != 0 {
            let org_id = self.scope_org_id(scope, id)?;
            {
                let mut d = self.dirty.borrow_mut();
                d.dirty_perm_users.push(user_id.to_string());
                d.membership_deltas.push(MembershipDelta::ScopeRemove {
                    org_id,
                    scope,
                    scope_id: id.to_string(),
                    user_id: user_id.to_string(),
                });
            }
            self.reconcile_review_coverage_access(CoverageScope::member(scope, id), user_id)?;
        }
        Ok(changed)
    }
    pub fn remove_user_from_org_scopes(&mut self, org_id: &str, user_id: &str) -> MiniResult<()> {
        let n1 = self.exec_dirty_targeted(
            false,
            "DELETE FROM project_members WHERE user_id = ?2 AND project_id IN \
             (SELECT p.id FROM projects p JOIN workspaces w ON w.id = p.workspace_id WHERE w.org_id = ?1)",
            [org_id, user_id],
        )?;
        let n2 = self.exec_dirty_targeted(
            false,
            "DELETE FROM workspace_members WHERE user_id = ?2 AND workspace_id IN \
             (SELECT id FROM workspaces WHERE org_id = ?1)",
            [org_id, user_id],
        )?;
        self.exec(
            "DELETE FROM portfolio_viewers WHERE user_id = ?2 AND portfolio_id IN (SELECT id FROM portfolios WHERE org_id = ?1)",
            [org_id, user_id],
        )?;
        self.exec(
            "DELETE FROM project_share_people WHERE user_id = ?2 AND share_id IN (SELECT id FROM project_shares WHERE org_id = ?1)",
            [org_id, user_id],
        )?;
        if n1 > 0 || n2 > 0 {
            let mut d = self.dirty.borrow_mut();
            d.dirty_perm_users.push(user_id.to_string());
            d.membership_deltas.push(MembershipDelta::RemoveUserFromOrgScopes {
                org_id: org_id.to_string(),
                user_id: user_id.to_string(),
            });
        }
        self.reconcile_review_coverage_access(CoverageScope::Org(org_id), user_id)
    }

    pub fn insert_invite(&mut self, i: &Invite, token_hash: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO invites(id, org_id, email, role, workspace_ids_json, token_hash, message, created_by, \
             created_at, expires_at, accepted_at, accepted_by, revoked_at, project_ids_json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
            params![
                i.id,
                i.org_id,
                i.email,
                i.role.as_str(),
                js(&i.workspace_ids),
                token_hash,
                i.message,
                i.created_by,
                i.created_at,
                i.expires_at,
                i.accepted_at,
                i.accepted_by,
                i.revoked_at,
                js(&i.project_ids)
            ],
        )?;
        Ok(())
    }
    pub fn invite_by_id(&mut self, id: &str) -> MiniResult<Option<Invite>> {
        self.one(
            &format!("SELECT {INVITE_COLS} FROM invites WHERE id = ?1"),
            [id],
            invite_row,
        )
    }
    pub fn invite_by_token_hash(&mut self, token_hash: &str) -> MiniResult<Option<Invite>> {
        self.one(
            &format!("SELECT {INVITE_COLS} FROM invites WHERE token_hash = ?1"),
            [token_hash],
            invite_row,
        )
    }
    pub fn invites_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Invite>> {
        self.many(
            &format!(
                "SELECT {INVITE_COLS} FROM invites WHERE org_id = ?1 ORDER BY created_at DESC"
            ),
            [org_id],
            invite_row,
        )
    }
    pub fn update_invite(&mut self, i: &Invite) -> MiniResult<()> {
        self.exec(
            "UPDATE invites SET accepted_at = ?2, accepted_by = ?3, revoked_at = ?4 WHERE id = ?1",
            params![i.id, i.accepted_at, i.accepted_by, i.revoked_at],
        )?;
        Ok(())
    }

    pub fn package_by_id(&mut self, id: &str) -> MiniResult<Option<Package>> {
        self.one(
            &format!("SELECT {PACKAGE_COLS} FROM packages WHERE id = ?1"),
            [id],
            package_row,
        )
    }
    pub fn catalog_packages(&mut self, ids: &[&str]) -> MiniResult<Vec<(Package, Option<String>)>> {
        let list = serde_json::to_string(ids).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(
            &format!("SELECT {PACKAGE_COLS}, (SELECT name FROM users WHERE id = packages.publisher_user_id) \
                      FROM packages WHERE id IN (SELECT value FROM json_each(?1))"),
            [list],
            |r| Ok((package_row(r)?, r.get(9)?)),
        )
    }
    pub fn versions_for_listings(&mut self, listing_ids: &[&str]) -> MiniResult<Vec<PackageVersion>> {
        let list = serde_json::to_string(listing_ids).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(
            &format!("SELECT {VERSION_COLS} FROM package_versions WHERE (package_id, version) IN \
                      (SELECT package_id, version FROM listings WHERE id IN (SELECT value FROM json_each(?1)))"),
            [list],
            version_row,
        )
    }
    pub fn insert_package(&mut self, p: &Package) -> MiniResult<()> {
        self.exec(
            "INSERT INTO packages(id, name, description, category, icon_svg, publisher_user_id, publisher_org_id, \
             created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![
                p.id,
                p.name,
                p.description,
                p.category,
                p.icon_svg,
                p.publisher_user_id,
                p.publisher_org_id,
                p.created_at,
                p.updated_at
            ],
        )?;
        Ok(())
    }
    pub fn update_package(&mut self, p: &Package) -> MiniResult<()> {
        self.exec(
            "UPDATE packages SET name = ?2, description = ?3, category = ?4, icon_svg = ?5, publisher_user_id = ?6, \
             publisher_org_id = ?7, updated_at = ?8 WHERE id = ?1",
            params![p.id, p.name, p.description, p.category, p.icon_svg, p.publisher_user_id, p.publisher_org_id, p.updated_at],
        )?;
        Ok(())
    }
    pub fn package_count(&mut self) -> MiniResult<i64> {
        self.count("SELECT COUNT(*) FROM packages")
    }
    pub fn insert_version(&mut self, v: &PackageVersion) -> MiniResult<()> {
        self.exec(
            "INSERT INTO package_versions(package_id, version, manifest_json, sha256, size, blob_key, scan_json, \
             created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![v.package_id, v.version, js(&v.manifest), v.sha256, v.size, v.blob_key, js(&v.scan), v.created_by, v.created_at],
        )?;
        Ok(())
    }
    pub fn version(&mut self, package_id: &str, version: &str) -> MiniResult<Option<PackageVersion>> {
        self.one(
            &format!("SELECT {VERSION_COLS} FROM package_versions WHERE package_id = ?1 AND version = ?2"),
            [package_id, version],
            version_row,
        )
    }
    pub fn versions(&mut self, package_id: &str) -> MiniResult<Vec<PackageVersion>> {
        self.many(
            &format!("SELECT {VERSION_COLS} FROM package_versions WHERE package_id = ?1 ORDER BY created_at"),
            [package_id],
            version_row,
        )
    }
    pub fn set_version_block(
        &mut self,
        package_id: &str,
        version: &str,
        block: Option<(i64, &str)>,
    ) -> MiniResult<()> {
        let (at, by) = match block {
            Some((at, by)) => (Some(at), Some(by.to_string())),
            None => (None, None),
        };
        self.exec(
            "UPDATE package_versions SET blocked_at = ?3, blocked_by = ?4 WHERE package_id = ?1 AND version = ?2",
            params![package_id, version, at, by],
        )?;
        Ok(())
    }
    pub fn version_count(&mut self) -> MiniResult<(i64, i64)> {
        let mut st = self
            .tx
            .prepare_cached("SELECT COUNT(*), COALESCE(SUM(size), 0) FROM package_versions")
            .map_err(db_err)?;
        st.query_row([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)
    }
    pub fn insert_listing(&mut self, l: &Listing) -> MiniResult<()> {
        self.exec(
            "INSERT INTO listings(id, package_id, version, scope_kind, scope_id, org_id, availability, status, \
             requested_by, requested_at, decided_by, decided_at, note, people_json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
            params![
                l.id,
                l.package_id,
                l.version,
                scope_str(l.scope_kind),
                l.scope_id,
                l.org_id,
                l.availability.as_str(),
                l.status.as_str(),
                l.requested_by,
                l.requested_at,
                l.decided_by,
                l.decided_at,
                l.note,
                l.people.as_ref().map(|p| serde_json::json!(p).to_string())
            ],
        )?;
        Ok(())
    }
    pub fn listing_notice_put(&mut self, org: &str, listing: &str, kind: ListingNoticeKind, recipient: &str, sender: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO listing_notices(id, org_id, listing_id, kind, recipient_id, sender_id, created_at) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT DO NOTHING",
            params![mini_contract::new_id("ntf"), org, listing, kind.as_str(), recipient, sender, mini_contract::now_ms()],
        )?;
        Ok(())
    }
    /// The recipient's inbox rows about shared apps, newest first: `(listing id, row)`. Who may still read one is the caller's to check.
    pub fn listing_notices(&mut self, org: &str, recipient: &str) -> MiniResult<Vec<(String, Value)>> {
        self.many(
            "SELECT n.id, n.kind, n.listing_id, n.created_at, n.read_at, u.name FROM listing_notices n JOIN users u ON u.id = n.sender_id \
             WHERE n.org_id = ?1 AND n.recipient_id = ?2 ORDER BY n.created_at DESC LIMIT 100",
            params![org, recipient],
            |r| {
                let listing: String = r.get(2)?;
                let row = serde_json::json!({"id": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?, "listingId": listing,
                    "createdAt": r.get::<_, i64>(3)?, "readAt": r.get::<_, Option<i64>>(4)?, "sender": r.get::<_, String>(5)?});
                Ok((listing, row))
            },
        )
    }
    pub fn listing_by_id(&mut self, id: &str) -> MiniResult<Option<Listing>> {
        self.one(
            &format!("SELECT {LISTING_COLS} FROM listings WHERE id = ?1"),
            [id],
            listing_row,
        )
    }
    pub fn update_listing(&mut self, l: &Listing) -> MiniResult<()> {
        self.exec(
            "UPDATE listings SET availability = ?2, status = ?3, decided_by = ?4, decided_at = ?5, note = ?6 WHERE id = ?1",
            params![l.id, l.availability.as_str(), l.status.as_str(), l.decided_by, l.decided_at, l.note],
        )?;
        Ok(())
    }
    pub fn listings(
        &mut self,
        status: Option<ListingStatus>,
        org_id: Option<&str>,
    ) -> MiniResult<Vec<Listing>> {
        self.many(
            &format!(
                "SELECT {LISTING_COLS} FROM listings WHERE (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR org_id = ?2) \
                 ORDER BY requested_at DESC"
            ),
            params![status.map(|s| s.as_str()), org_id],
            listing_row,
        )
    }
    pub fn listings_for_package(&mut self, package_id: &str) -> MiniResult<Vec<Listing>> {
        self.many(
            &format!(
                "SELECT {LISTING_COLS} FROM listings WHERE package_id = ?1 ORDER BY requested_at"
            ),
            [package_id],
            listing_row,
        )
    }
    pub fn approved_listings_in(
        &mut self,
        scopes: &[(ScopeKind, Option<String>)],
    ) -> MiniResult<Vec<Listing>> {
        if scopes.is_empty() {
            return Ok(vec![]);
        }
        let mut clauses = Vec::new();
        let mut args: Vec<String> = Vec::new();
        for (kind, id) in scopes {
            args.push(scope_str(*kind).to_string());
            let k = args.len();
            match id {
                Some(id) => {
                    args.push(id.clone());
                    clauses.push(format!("(scope_kind = ?{k} AND scope_id = ?{})", k + 1));
                }
                None => clauses.push(format!("(scope_kind = ?{k})")),
            }
        }
        // The status index visits every approved app, including other tenants'
        // private catalogs. Seek the caller's scopes before checking approval.
        let sql = format!(
            "SELECT {LISTING_COLS} FROM listings INDEXED BY listings_scope WHERE status = 'approved' AND ({}) ORDER BY requested_at",
            clauses.join(" OR ")
        );
        self.many(&sql, rusqlite::params_from_iter(args.iter()), listing_row)
    }
    pub fn listings_for_scope(&mut self, kind: ScopeKind, scope_id: &str) -> MiniResult<Vec<Listing>> {
        self.many(
            &format!("SELECT {LISTING_COLS} FROM listings WHERE scope_kind = ?1 AND scope_id = ?2"),
            [scope_str(kind), scope_id],
            listing_row,
        )
    }

    pub fn template_creation(&mut self, org: &str, actor: &str, operation: &str) -> MiniResult<Option<super::TemplateCreation>> {
        self.one(
            "SELECT template_id, created_at, closed FROM template_creation_operations WHERE org_id=?1 AND actor_id=?2 AND operation_id=?3",
            params![org, actor, operation],
            |r| Ok(super::TemplateCreation { template_id: r.get(0)?, created_at: r.get(1)?, closed: r.get(2)? }),
        )
    }
    pub fn record_template_creation(&mut self, t: &Template, operation: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO template_creation_operations(org_id, actor_id, operation_id, template_id, created_at) VALUES (?1,?2,?3,?4,?5)",
            params![t.org_id, t.updated_by, operation, t.id, t.updated_at],
        )?;
        Ok(())
    }
    pub fn close_template_creation(&mut self, org: &str, actor: &str, operation: &str, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO template_creation_operations(org_id, actor_id, operation_id, created_at, closed) VALUES (?1,?2,?3,?4,1)",
            params![org, actor, operation, at],
        )?;
        Ok(())
    }
    pub fn insert_template(&mut self, t: &Template) -> MiniResult<()> {
        self.exec(
            "INSERT INTO templates(id, org_id, scope_kind, scope_id, name, items_json, updated_by, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![t.id, t.org_id, scope_str(t.scope_kind), t.scope_id, t.name, js(&t.items), t.updated_by, t.updated_at],
        )?;
        Ok(())
    }
    pub fn template_by_id(&mut self, id: &str) -> MiniResult<Option<Template>> {
        self.one(
            &format!("SELECT {TEMPLATE_COLS} FROM templates WHERE id = ?1"),
            [id],
            template_row,
        )
    }
    pub fn update_template(&mut self, t: &Template) -> MiniResult<()> {
        self.exec(
            "UPDATE templates SET scope_kind = ?2, scope_id = ?3, name = ?4, items_json = ?5, updated_by = ?6, \
             updated_at = ?7 WHERE id = ?1",
            params![t.id, scope_str(t.scope_kind), t.scope_id, t.name, js(&t.items), t.updated_by, t.updated_at],
        )?;
        Ok(())
    }
    pub fn delete_template(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM templates WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn templates_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Template>> {
        self.many(
            &format!("SELECT {TEMPLATE_COLS} FROM templates WHERE org_id = ?1 ORDER BY updated_at"),
            [org_id],
            template_row,
        )
    }
    pub fn delete_templates_for_scope(&mut self, kind: ScopeKind, scope_id: &str) -> MiniResult<()> {
        self.exec(
            "DELETE FROM templates WHERE scope_kind = ?1 AND scope_id = ?2",
            [scope_str(kind), scope_id],
        )?;
        Ok(())
    }

    pub fn policy_draft(&mut self, org_id: &str, area: PolicyArea) -> MiniResult<Option<Policy>> {
        self.one(
            &format!("SELECT {POLICY_COLS} FROM policies WHERE org_id = ?1 AND area = ?2 AND is_draft = 1"),
            [org_id, area.as_str()],
            policy_row,
        )
    }
    pub fn policy_published(&mut self, org_id: &str, area: PolicyArea) -> MiniResult<Option<Policy>> {
        self.one(
            &format!(
                "SELECT {POLICY_COLS} FROM policies WHERE org_id = ?1 AND area = ?2 AND is_draft = 0 \
                 ORDER BY version DESC LIMIT 1"
            ),
            [org_id, area.as_str()],
            policy_row,
        )
    }
    pub fn insert_policy(&mut self, p: &Policy) -> MiniResult<()> {
        self.exec_dirty(
            false,
            "INSERT INTO policies(id, org_id, area, version, json, published_by, published_at, is_draft) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![p.id, p.org_id, p.area.as_str(), p.version, js(&p.json), p.published_by, p.published_at, p.is_draft as i64],
        )?;
        Ok(())
    }
    pub fn update_policy(&mut self, p: &Policy) -> MiniResult<()> {
        self.exec_dirty(
            false,
            "UPDATE policies SET version = ?2, json = ?3, published_by = ?4, published_at = ?5, is_draft = ?6 WHERE id = ?1",
            params![p.id, p.version, js(&p.json), p.published_by, p.published_at, p.is_draft as i64],
        )?;
        Ok(())
    }
    pub fn insert_policy_preview(&mut self, p: &crate::policy_preview::PreviewRow) -> MiniResult<()> {
        let report = serde_json::to_string(&p.report).map_err(|e| MiniError::internal(e.to_string()))?;
        self.exec(
            "INSERT INTO policy_previews(id, org_id, area, draft_hash, draft_version, base_version, created_by, created_at, report) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![p.id, p.org_id, p.area, p.draft_hash, p.draft_version, p.base_version, p.created_by, p.created_at, report],
        )?;
        Ok(())
    }
    pub fn policy_preview(&mut self, org_id: &str, id: &str) -> MiniResult<Option<crate::policy_preview::PreviewRow>> {
        let row = self.one(
            "SELECT id, org_id, area, draft_hash, draft_version, base_version, created_by, created_at, report \
             FROM policy_previews WHERE org_id = ?1 AND id = ?2",
            [org_id, id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, String>(8)?,
                ))
            },
        )?;
        row.map(|(id, org_id, area, draft_hash, draft_version, base_version, created_by, created_at, report)| {
            let report = serde_json::from_str(&report).map_err(|e| MiniError::internal(e.to_string()))?;
            Ok(crate::policy_preview::PreviewRow { id, org_id, area, draft_hash, draft_version, base_version, created_by, created_at, report })
        })
        .transpose()
    }

    pub fn insert_agent_request(&mut self, r: &AgentRequest) -> MiniResult<()> {
        self.exec(
            "INSERT INTO agent_requests(id, org_id, user_id, summary, detail_json, risk, status, routed_to_role, \
             decided_by, decided_at, note, created_at, expires_at, allowed_for) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
            params![
                r.id,
                r.org_id,
                r.user_id,
                r.summary,
                js(&r.detail),
                r.risk.as_str(),
                r.status.as_str(),
                r.routed_to_role,
                r.decided_by,
                r.decided_at,
                r.note,
                r.created_at,
                r.expires_at,
                r.allowed_for
            ],
        )?;
        Ok(())
    }
    pub fn agent_request_by_id(&mut self, id: &str) -> MiniResult<Option<AgentRequest>> {
        self.one(
            &format!("SELECT {AREQ_COLS} FROM agent_requests WHERE id = ?1"),
            [id],
            areq_row,
        )
    }
    pub fn update_agent_request(&mut self, r: &AgentRequest) -> MiniResult<()> {
        self.exec(
            "UPDATE agent_requests SET status = ?2, decided_by = ?3, decided_at = ?4, note = ?5, allowed_for = ?6 WHERE id = ?1",
            params![r.id, r.status.as_str(), r.decided_by, r.decided_at, r.note, r.allowed_for],
        )?;
        Ok(())
    }
    pub fn agent_requests_for_org(
        &mut self,
        org_id: &str,
        status: Option<AgentRequestStatus>,
    ) -> MiniResult<Vec<AgentRequest>> {
        self.many(
            &format!(
                "SELECT {AREQ_COLS} FROM agent_requests WHERE org_id = ?1 AND (?2 IS NULL OR status = ?2) \
                 ORDER BY created_at DESC"
            ),
            params![org_id, status.map(|s| s.as_str())],
            areq_row,
        )
    }

    pub fn insert_audit(&mut self, a: &AuditRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO audit(id, org_id, actor_user_id, actor_kind, action, target_kind, target_id, detail_json, at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![a.id, a.org_id, a.actor_user_id, a.actor_kind, a.action, a.target_kind, a.target_id, js(&a.detail), a.at],
        )?;
        // Review receipts are for the audit readers, not org webhook consumers. The ordinary task.move still queues.
        if let Some(org_id) = a.org_id.as_deref().filter(|_| !matches!(a.action.as_str(), "webhook.test" | "task.review.complete")) {
            let event_name = webhook_event_name(&a.action);
            let webhooks = self.many(
                "SELECT id,org_id,url,description,secret,events_json,enabled,created_by,created_at \
                 FROM org_webhooks WHERE org_id=?1 AND enabled=1 ORDER BY created_at,id",
                [org_id],
                webhook_row,
            )?;
            let matching: Vec<_> = webhooks
                .into_iter()
                .filter(|w| w.events.iter().any(|event| event == "*" || event == &a.action || event == event_name))
                .collect();
            if !matching.is_empty() {
                let payload = serde_json::to_value(a).map_err(|e| MiniError::internal(e.to_string()))?;
                let body = serde_json::to_vec(&payload).map_err(|e| MiniError::internal(e.to_string()))?;
                for webhook in matching {
                    let signature = format!("sha256={}", crate::crypto::hmac_sha256(webhook.secret.as_bytes(), &body));
                    self.insert_webhook_delivery(&WebhookDeliveryRow {
                        id: mini_contract::new_id("whd"), webhook_id: webhook.id, org_id: org_id.into(),
                        event_action: event_name.into(), payload: payload.clone(), signature, status: "pending".into(),
                        attempts: 0, last_error: None, created_at: a.at, delivered_at: None,
                    })?;
                }
            }
        }
        self.audit_log.push(a.clone());
        Ok(())
    }
    pub fn audit_day_counts(&mut self, org_id: &str, since: i64) -> MiniResult<Vec<(i64, i64)>> {
        self.many(
            "SELECT (at / 86400000) AS day_bucket, COUNT(*) FROM audit WHERE org_id = ?1 AND at >= ?2 GROUP BY day_bucket ORDER BY day_bucket",
            params![org_id, since],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    pub fn pool(&mut self) -> &mut Self {
        self
    }
    pub fn take_audit_log(&mut self) -> Vec<AuditRow> {
        std::mem::take(&mut self.audit_log)
    }
    pub fn dirty_flags(&mut self) -> (bool, bool) {
        (self.auth_dirty.get(), self.perm_dirty.get())
    }
    pub fn take_dirty_info(&mut self) -> DirtyInfo {
        std::mem::take(&mut *self.dirty.borrow_mut())
    }
    pub fn user_stream_scopes(
        &mut self,
        org_id: &str,
        user_id: &str,
        is_operator: bool,
    ) -> MiniResult<StreamScopes> {
        let org_role: Option<OrgRole> = self.one(
            "SELECT role FROM org_members WHERE org_id = ?1 AND user_id = ?2 AND status = 'active'",
            [org_id, user_id],
            |r| parse_col(r, 0, OrgRole::parse),
        )?;
        if !is_operator && org_role.is_none() {
            return Ok(StreamScopes::default());
        }
        let is_admin = is_operator || org_role.is_some_and(|r| r.is_admin());
        let is_approver = is_admin || org_role == Some(OrgRole::Approver);
        let (workspaces, projects) = if is_admin {
            (Vec::new(), Vec::new())
        } else {
            let ws: Vec<String> = self.many(
                "SELECT wm.workspace_id FROM workspace_members wm \
                 JOIN workspaces w ON w.id = wm.workspace_id \
                 WHERE w.org_id = ?1 AND wm.user_id = ?2",
                [org_id, user_id],
                |r| r.get(0),
            )?;
            let mut projs: Vec<(String, String)> = self.many(
                "SELECT pm.project_id, p.workspace_id FROM project_members pm \
                 JOIN projects p ON p.id = pm.project_id \
                 JOIN workspaces w ON w.id = p.workspace_id \
                 WHERE w.org_id = ?1 AND pm.user_id = ?2",
                [org_id, user_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if !ws.is_empty() {
                let ws_json = serde_json::to_string(&ws).map_err(|e| MiniError::internal(e.to_string()))?;
                let child_projs: Vec<(String, String)> = self.many(
                    "SELECT p.id, p.workspace_id FROM projects p \
                     JOIN json_each(?1) j ON p.workspace_id = j.value",
                    [ws_json],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?;
                for cp in child_projs {
                    if !projs.iter().any(|(pid, _)| pid == &cp.0) {
                        projs.push(cp);
                    }
                }
            }
            (ws, projs)
        };
        let conversations: Vec<(String, i64)> = self.many(
            "SELECT m.conversation_id, MIN(m.from_seq) FROM conversation_members m \
             JOIN conversations c ON c.id = m.conversation_id \
             WHERE c.org_id = ?1 AND m.owner_id = ?2 \
             GROUP BY m.conversation_id",
            [org_id, user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok(StreamScopes {
            active: true,
            is_admin,
            is_approver,
            workspaces,
            projects,
            conversations,
        })
    }
    pub fn board_task_stats(&mut self, board_id: &str, column_id: &str) -> MiniResult<(usize, i64)> {
        let (count, next_pos): (i64, i64) = self
            .one(
                "SELECT COUNT(*), COALESCE(MAX(CASE WHEN column_id = ?2 THEN position + 1 END), 0) \
                 FROM tasks WHERE board_id = ?1",
                params![board_id, column_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?
            .unwrap_or((0, 0));
        Ok((count.max(0) as usize, next_pos))
    }
    pub fn task_comment_count(&mut self, task_id: &str) -> MiniResult<i64> {
        Ok(self
            .one(
                "SELECT COUNT(*) FROM task_comments WHERE task_id = ?1",
                [task_id],
                |r| r.get(0),
            )?
            .unwrap_or(0))
    }
    pub fn task_positions_for_board(&mut self, board_id: &str) -> MiniResult<Vec<(String, String, i64, i64)>> {
        self.many(
            "SELECT id, column_id, position, created_at FROM tasks WHERE board_id = ?1 \
             ORDER BY column_id, position, created_at",
            [board_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
    }
    pub fn mentioned_org_users(
        &mut self,
        org_id: &str,
        author: &str,
        ids: &[&str],
        emails: &[&str],
        compact_names: &[&str],
    ) -> MiniResult<Vec<User>> {
        if ids.is_empty() && emails.is_empty() && compact_names.is_empty() {
            return Ok(Vec::new());
        }
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        let mut collect = |rows: Vec<User>| {
            for u in rows {
                if u.id != author && seen.insert(u.id.clone()) {
                    out.push(u);
                }
            }
        };
        if !ids.is_empty() {
            let j = serde_json::to_string(ids).map_err(|e| MiniError::internal(e.to_string()))?;
            let rows = self.many(
                "SELECT u.id, u.email, u.name, u.is_operator, u.created_at \
                 FROM json_each(?1) j \
                 CROSS JOIN users u ON u.id = j.value \
                 CROSS JOIN org_members m ON m.org_id = ?2 AND m.user_id = u.id AND m.status = 'active'",
                params![j, org_id],
                user_row,
            )?;
            collect(rows);
        }
        if !emails.is_empty() {
            let j = serde_json::to_string(emails).map_err(|e| MiniError::internal(e.to_string()))?;
            let rows = self.many(
                "SELECT u.id, u.email, u.name, u.is_operator, u.created_at \
                 FROM json_each(?1) j \
                 CROSS JOIN users u ON u.email = j.value \
                 CROSS JOIN org_members m ON m.org_id = ?2 AND m.user_id = u.id AND m.status = 'active'",
                params![j, org_id],
                user_row,
            )?;
            collect(rows);
        }
        if !compact_names.is_empty() {
            let j = serde_json::to_string(compact_names).map_err(|e| MiniError::internal(e.to_string()))?;
            let rows = self.many(
                "SELECT u.id, u.email, u.name, u.is_operator, u.created_at \
                 FROM json_each(?1) j \
                 CROSS JOIN users u ON REPLACE(u.name, ' ', '') = j.value \
                 CROSS JOIN org_members m ON m.org_id = ?2 AND m.user_id = u.id AND m.status = 'active'",
                params![j, org_id],
                user_row,
            )?;
            collect(rows);
        }
        Ok(out)
    }
    pub fn users_by_ids(&mut self, ids: &[&str]) -> MiniResult<Vec<User>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let j = serde_json::to_string(ids).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(
            "SELECT u.id, u.email, u.name, u.is_operator, u.created_at \
             FROM json_each(?1) j CROSS JOIN users u ON u.id = j.value",
            [j],
            user_row,
        )
    }
    /// Those of `people` whose email address `viewer` may not see: `viewer` is a guest somewhere, and shares no org with
    /// them in which `viewer` is more than a guest. Somebody who is nowhere a guest is answered with nobody.
    pub fn addresses_hidden_from(&mut self, viewer: &str, people: &[String]) -> MiniResult<Vec<User>> {
        let j = serde_json::to_string(people).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(
            "SELECT u.id, u.email, u.name, u.is_operator, u.created_at \
             FROM json_each(?1) j CROSS JOIN users u ON u.id = j.value \
             WHERE u.id <> ?2 \
               AND EXISTS (SELECT 1 FROM org_members g WHERE g.user_id = ?2 AND g.role = 'guest') \
               AND NOT EXISTS (SELECT 1 FROM org_members v JOIN org_members p ON p.org_id = v.org_id AND p.user_id = u.id \
                               WHERE v.user_id = ?2 AND v.role <> 'guest')",
            params![j, viewer],
            user_row,
        )
    }
    pub fn messages_tail_of(&mut self, conv_ids: &[&str]) -> MiniResult<Vec<(String, MessageRow)>> {
        if conv_ids.is_empty() {
            return Ok(Vec::new());
        }
        let j = serde_json::to_string(conv_ids).map_err(|e| MiniError::internal(e.to_string()))?;
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!(
                "SELECT {MESSAGE_COLS_M} FROM json_each(?1) j \
                 CROSS JOIN conversations c ON c.id = j.value \
                 CROSS JOIN messages m ON m.conversation_id = c.id AND m.seq = c.head"
            )
        });
        self.many(
            sql,
            [j],
            |r| {
                let row = message_row(r)?;
                Ok((row.conversation_id.clone(), row))
            },
        )
    }
    pub fn fed_message_meta_of(
        &mut self,
        msg_ids: &[&str],
    ) -> MiniResult<(
        std::collections::HashMap<String, String>,
        std::collections::HashMap<String, Value>,
    )> {
        if msg_ids.is_empty() {
            return Ok((std::collections::HashMap::new(), std::collections::HashMap::new()));
        }
        let j = serde_json::to_string(msg_ids).map_err(|e| MiniError::internal(e.to_string()))?;
        let keys: std::collections::HashMap<String, String> = self
            .many(
                "SELECT fm.message_id, fm.key FROM json_each(?1) j CROSS JOIN fed_messages fm ON fm.message_id = j.value",
                [&j],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?
            .into_iter()
            .collect();
        let notices: std::collections::HashMap<String, Value> = self
            .many(
                "SELECT fn.message_id, fn.detail_json FROM json_each(?1) j CROSS JOIN fed_notices fn ON fn.message_id = j.value",
                [&j],
                |r| Ok((r.get(0)?, json_col(r, 1)?)),
            )?
            .into_iter()
            .collect();
        Ok((keys, notices))
    }
    pub fn audit(&mut self, q: &AuditQuery) -> MiniResult<Vec<AuditRow>> {
        let (sql, args) = audit_sql(q);
        let mut st = self.prepare(&sql)?;
        let rows = st.query_map(rusqlite::params_from_iter(args), audit_row).map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }

    pub fn reviewed_completion_at(&mut self, org: &str, actor: &str, task: &str, task_rev: &str, workflow_rev: &str) -> MiniResult<Option<i64>> {
        self.one(
            "SELECT at FROM audit WHERE org_id = ?1 AND actor_user_id = ?2 AND target_id = ?3 \
             AND target_kind = 'task' AND action = 'task.review.complete' \
             AND json_extract(detail_json, '$.taskRevision') = ?4 AND json_extract(detail_json, '$.workflowRevision') = ?5 \
             ORDER BY at DESC LIMIT 1",
            params![org, actor, task, task_rev, workflow_rev],
            |row| row.get(0),
        )
    }

    pub fn board_by_key(&mut self, key: &str) -> MiniResult<Option<Board>> {
        self.one(
            &format!("SELECT {BOARD_COLS} FROM task_boards WHERE scope_key = ?1"),
            [key],
            board_row,
        )
    }
    pub fn insert_board(&mut self, b: &Board) -> MiniResult<()> {
        self.exec(
            "INSERT INTO task_boards(id, scope_key, org_id, workspace_id, project_id, columns_json, created_at, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![b.id, b.key, b.org_id, b.workspace_id, b.project_id, js(&b.columns), b.created_at, b.updated_at],
        )?;
        Ok(())
    }
    pub fn tasks_for_board(&mut self, board_id: &str) -> MiniResult<Vec<TaskRow>> {
        self.many(&format!("SELECT {TASK_COLS} FROM tasks WHERE board_id = ?1 ORDER BY position, created_at, id"), [board_id], task_row)
    }
    pub fn tasks_for_org(&mut self, org_id: &str, assignee: Option<&Address>) -> MiniResult<Vec<TaskRow>> {
        self.many(
            &format!("SELECT {TASK_COLS} FROM tasks WHERE org_id = ?1 AND (?2 IS NULL OR assignee = ?2) ORDER BY created_at DESC, id"),
            params![org_id, assignee.map(Address::to_string)],
            task_row,
        )
    }
    /// The org's tasks that bots have or had, and the tasks those were split from. Everything else on its boards says nothing
    /// about bots, and a large org has thousands of it.
    pub fn bot_tasks_for_org(&mut self, org_id: &str) -> MiniResult<Vec<TaskRow>> {
        self.many(
            &format!(
                "WITH RECURSIVE k(id) AS (\
                 SELECT id FROM tasks WHERE org_id = ?1 AND (work_state IS NOT NULL OR assignee LIKE 'bot:%') \
                 UNION SELECT t.parent_task_id FROM k JOIN tasks t ON t.id = k.id WHERE t.parent_task_id IS NOT NULL) \
                 SELECT {TASK_COLS} FROM tasks WHERE id IN (SELECT id FROM k) AND org_id = ?1 ORDER BY created_at DESC, id"
            ),
            [org_id],
            task_row,
        )
    }
    pub fn tasks_for_org_query(&mut self, org_id: &str, q: &OrgTaskQuery) -> MiniResult<Vec<TaskRow>> {
        let (sql, args) = org_task_sql(org_id, q);
        let mut st = self.prepare(&sql)?;
        let rows = st.query_map(rusqlite::params_from_iter(args), task_row).map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }
    pub fn workshop_publication(&mut self, board: &str, author: &str, key: &str) -> MiniResult<Option<(String, String)>> {
        self.one(
            "SELECT digest, receipt_json FROM workshop_publications WHERE board_id=?1 AND author_id=?2 AND workshop_key=?3",
            params![board, author, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }

    pub fn insert_workshop_publication(&mut self, board: &str, author: &str, key: &str, digest: &str, receipt: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO workshop_publications (board_id,author_id,workshop_key,digest,receipt_json) VALUES (?1,?2,?3,?4,?5)",
            params![board, author, key, digest, receipt],
        )?;
        Ok(())
    }

    pub fn task_by_id(&mut self, id: &str) -> MiniResult<Option<TaskRow>> {
        self.one(
            &format!("SELECT {TASK_COLS} FROM tasks WHERE id = ?1"),
            [id],
            task_row,
        )
    }
    pub fn tasks_by_ids(&mut self, ids: &[&str]) -> MiniResult<Vec<TaskRow>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let list = serde_json::to_string(ids).map_err(|e| MiniError::internal(e.to_string()))?;
        // Not a join: `json_each` has an `id` column of its own and `TASK_COLS` is unqualified.
        self.many(&format!("SELECT {TASK_COLS} FROM tasks WHERE id IN (SELECT value FROM json_each(?1))"), [list], task_row)
    }
    /// Where every task of a workspace, or of one of its projects, stands: what a summary counts, without its words.
    pub fn task_places(&mut self, workspace_id: &str, project_id: Option<&str>) -> MiniResult<Vec<TaskPlace>> {
        let (scope, id) = match project_id {
            Some(id) => ("project_id", id),
            None => ("workspace_id", workspace_id),
        };
        self.many(&format!("SELECT {PLACE_COLS} FROM tasks WHERE {scope} = ?1"), [id], place_row)
    }
    pub fn task_place(&mut self, id: &str) -> MiniResult<Option<TaskPlace>> {
        self.one(&format!("SELECT {PLACE_COLS} FROM tasks WHERE id = ?1"), [id], place_row)
    }
    /// How many tasks each of these milestones has in each column of each board: `(milestone, a task there, how many)`.
    pub fn milestone_places(&mut self, milestones: &[&str]) -> MiniResult<Vec<(String, TaskPlace, i64)>> {
        if milestones.is_empty() {
            return Ok(Vec::new());
        }
        let ids = serde_json::to_string(milestones).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(
            &format!("SELECT {PLACE_COLS}, milestone_id, COUNT(*) FROM tasks WHERE milestone_id IN (SELECT value FROM json_each(?1)) GROUP BY milestone_id, board_id, column_id"),
            [ids],
            |r| Ok((r.get(7)?, place_row(r)?, r.get(8)?)),
        )
    }
    pub fn tasks_for_project(&mut self, project_id: &str) -> MiniResult<Vec<TaskRow>> {
        self.many(
            &format!(
                "SELECT {TASK_COLS} FROM tasks WHERE project_id = ?1 ORDER BY created_at DESC, id"
            ),
            [project_id],
            task_row,
        )
    }
    pub fn insert_task(&mut self, t: &TaskRow) -> MiniResult<()> {
        let w = t.work.as_ref();
        self.exec(
            &format!("INSERT INTO tasks({TASK_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30,?31,?32,?33,?34,?35,?36,?37)"),
            params![
                t.id, t.board_id, t.org_id, t.workspace_id, t.project_id, t.title, t.notes, t.column_id, t.position,
                t.assignee.as_ref().map(Address::to_string), t.assignee_label, t.due, js(&t.labels), t.created_by, t.via, t.created_at, t.updated_at, t.updated_by,
                js(&t.fields), t.milestone_id, t.risk.as_str(), t.approval_status, t.approved_by, t.approved_at,
                w.map(|w| w.state.as_str()), w.and_then(|w| w.wait).map(WorkWait::as_str), w.and_then(|w| w.host.clone()), w.and_then(|w| w.claimed_at),
                w.and_then(|w| w.error).map(WorkError::as_str), t.assigned_by.as_ref().map(Address::to_string), t.parent_id, writers_json(&t.content_by),
                w.and_then(|w| w.held.as_ref()).map(|h| h.run.clone()), w.and_then(|w| w.held.as_ref()).map(|h| h.hash.clone()),
                w.and_then(|w| w.deferred_until), t.assigned_via as i64, t.assigned_app
            ],
        )?;
        Ok(())
    }
    pub fn set_task_assignment(&mut self, id: &str, assigned_by: Option<&Address>, assigned_via: bool, assigned_app: Option<&str>, work: Option<&TaskWork>) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET assigned_by = ?2, work_state = ?3, work_wait = ?4, claimed_by_host = ?5, claimed_at = ?6, work_error = ?7, \
             held_run = ?8, held_hash = ?9, deferred_until = ?10, assigned_via = ?11, assigned_app = ?12 WHERE id = ?1",
            params![
                id, assigned_by.map(Address::to_string), work.map(|w| w.state.as_str()), work.and_then(|w| w.wait).map(WorkWait::as_str),
                work.and_then(|w| w.host.clone()), work.and_then(|w| w.claimed_at), work.and_then(|w| w.error).map(WorkError::as_str),
                work.and_then(|w| w.held.as_ref()).map(|h| h.run.clone()), work.and_then(|w| w.held.as_ref()).map(|h| h.hash.clone()),
                work.and_then(|w| w.deferred_until), assigned_via as i64, assigned_app
            ],
        )?;
        // a new assignee starts over: no report waits any more
        self.delete_held_report(id)
    }
    pub fn held_report_text(&mut self, task_id: &str, run: &str, hash: &str) -> MiniResult<Option<String>> {
        self.one("SELECT body FROM task_held_reports WHERE task_id = ?1 AND run = ?2 AND hash = ?3", params![task_id, run, hash], |r| r.get(0))
    }
    pub fn put_held_report(&mut self, task_id: &str, run: &str, hash: &str, body: &str, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO task_held_reports(task_id, run, hash, body, created_at) VALUES (?1,?2,?3,?4,?5) \
             ON CONFLICT(task_id) DO UPDATE SET run = excluded.run, hash = excluded.hash, body = excluded.body, created_at = excluded.created_at",
            params![task_id, run, hash, body, at],
        )?;
        Ok(())
    }
    pub fn delete_held_report(&mut self, task_id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM task_held_reports WHERE task_id = ?1", [task_id])?;
        Ok(())
    }
    pub fn held_reports_before(&mut self, before: i64, limit: usize) -> MiniResult<Vec<(String, String, String)>> {
        self.many(
            "SELECT task_id, run, hash FROM task_held_reports WHERE created_at < ?1 ORDER BY created_at LIMIT ?2",
            params![before, limit as i64],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    }
    pub fn task_work_swap(&mut self, id: &str, from: WorkState, fence: WorkFence<'_>, next: &TaskWork, at: i64) -> MiniResult<bool> {
        let (mode, host, before, held) = match fence {
            WorkFence::Any => (0, None, None, None),
            WorkFence::Host(h) => (1, Some(h), None, None),
            WorkFence::StaleBefore(t) => (2, None, Some(t), None),
            WorkFence::Held(h) => (3, None, None, Some(h)),
            WorkFence::ReadyAt(t) => (4, None, Some(t), None),
        };
        let n = self.exec(
            "UPDATE tasks SET work_state = ?2, work_wait = ?3, claimed_by_host = ?4, claimed_at = ?5, work_error = ?6, updated_at = ?7, \
               held_run = ?12, held_hash = ?13, deferred_until = ?16 \
             WHERE id = ?1 AND work_state = ?8 \
               AND (?9 = 0 OR (?9 = 1 AND claimed_by_host = ?10) OR (?9 = 2 AND COALESCE(claimed_at, 0) < ?11) \
                 OR (?9 = 3 AND held_run = ?14 AND held_hash = ?15) OR (?9 = 4 AND COALESCE(deferred_until, 0) <= ?11))",
            params![
                id, next.state.as_str(), next.wait.map(WorkWait::as_str), next.host, next.claimed_at, next.error.map(WorkError::as_str), at,
                from.as_str(), mode, host, before, next.held.as_ref().map(|h| h.run.clone()), next.held.as_ref().map(|h| h.hash.clone()),
                held.map(|h| h.run.clone()), held.map(|h| h.hash.clone()), next.deferred_until
            ],
        )?;
        Ok(n == 1)
    }
    pub fn task_work_renew(&mut self, id: &str, host: &str, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE tasks SET claimed_at = ?3 WHERE id = ?1 AND work_state IN ('claimed','running') AND claimed_by_host = ?2",
            params![id, host, at],
        )?;
        Ok(n == 1)
    }
    pub fn work_for_owner(&mut self, org_id: &str, owner: &str) -> MiniResult<Vec<TaskRow>> {
        // `bot:<owner>/…` and never a remote address that only names the owner (`…@host`).
        let prefix = format!("bot:{owner}/");
        self.many(
            &format!(
                "SELECT {TASK_COLS} FROM tasks WHERE org_id = ?1 AND work_state IS NOT NULL AND work_state <> 'done' \
                 AND substr(assignee, 1, length(?2)) = ?2 AND instr(assignee, '@') = 0 ORDER BY created_at, id"
            ),
            params![org_id, prefix],
            task_row,
        )
    }
    pub fn dispatch_pause(&mut self, task_id: &str) -> MiniResult<Option<DispatchPause>> {
        self.one(&format!("SELECT {PAUSE_COLS} FROM p56_dispatch_pauses WHERE task_id = ?1"), [task_id], pause_row)
    }
    pub fn dispatch_pauses_for_org(&mut self, org_id: &str) -> MiniResult<Vec<DispatchPause>> {
        self.many(&format!("SELECT {PAUSE_COLS} FROM p56_dispatch_pauses WHERE org_id = ?1 ORDER BY task_id"), [org_id], pause_row)
    }
    pub fn dispatch_pause_swap(&mut self, n: &DispatchPause, expect: i64) -> MiniResult<bool> {
        let rows = if expect == 0 {
            self.exec(
                "INSERT OR IGNORE INTO p56_dispatch_pauses(task_id, org_id, paused, revision, reason, paused_by, paused_at, resumed_by, resumed_at) \
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![n.task_id, n.org_id, n.paused, n.revision, n.reason, n.paused_by, n.paused_at, n.resumed_by, n.resumed_at],
            )?
        } else {
            self.exec(
                "UPDATE p56_dispatch_pauses SET paused = ?3, revision = ?4, reason = ?5, paused_by = ?6, paused_at = ?7, resumed_by = ?8, resumed_at = ?9 \
                 WHERE task_id = ?1 AND revision = ?10",
                params![n.task_id, n.org_id, n.paused, n.revision, n.reason, n.paused_by, n.paused_at, n.resumed_by, n.resumed_at, expect],
            )?
        };
        Ok(rows == 1)
    }
    pub fn adopt_legacy_bot_tasks(&mut self, org_id: &str, creator: &str, label: &str, address: &Address) -> MiniResult<Vec<String>> {
        let ids: Vec<String> = self.many(
            "SELECT id FROM tasks WHERE org_id = ?1 AND created_by = ?2 AND assignee IS NULL AND assignee_label = ?3 ORDER BY id",
            params![org_id, creator, label],
            |r| r.get(0),
        )?;
        self.exec(
            "UPDATE tasks SET assignee = ?4 WHERE org_id = ?1 AND created_by = ?2 AND assignee IS NULL AND assignee_label = ?3",
            params![org_id, creator, label, address.to_string()],
        )?;
        Ok(ids)
    }
    pub fn rename_bot_tasks(&mut self, org_id: &str, address: &Address, name: &str) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET assignee_label = ?3 WHERE org_id = ?1 AND assignee = ?2 AND COALESCE(assignee_label, '') <> ?3",
            params![org_id, address.to_string(), name],
        )?;
        Ok(())
    }
    pub fn bot_members(&mut self, org_id: &str) -> MiniResult<Vec<BotMember>> {
        self.many(&format!("SELECT {BOT_MEMBER_COLS} FROM org_bot_members WHERE org_id = ?1 ORDER BY name COLLATE NOCASE, address"), [org_id], bot_member_row)
    }
    pub fn bot_member(&mut self, org_id: &str, address: &Address) -> MiniResult<Option<BotMember>> {
        self.one(&format!("SELECT {BOT_MEMBER_COLS} FROM org_bot_members WHERE org_id = ?1 AND address = ?2"), params![org_id, address.to_string()], bot_member_row)
    }
    pub fn put_bot_member(&mut self, m: &BotMember) -> MiniResult<()> {
        self.exec(
            &format!(
                "INSERT INTO org_bot_members({BOT_MEMBER_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10) \
                 ON CONFLICT(org_id, address) DO UPDATE SET name = excluded.name, role = excluded.role, accepts_from = excluded.accepts_from, \
                 workspace_id = excluded.workspace_id, updated_at = excluded.updated_at, colleagues = excluded.colleagues"
            ),
            params![m.org_id, m.address.to_string(), m.owner_user_id, m.name, m.role, m.accepts_from.as_str(), m.workspace_id, m.created_at, m.updated_at, m.colleagues.as_str()],
        )?;
        Ok(())
    }
    pub fn delete_bot_member(&mut self, org_id: &str, address: &Address) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM org_bot_members WHERE org_id = ?1 AND address = ?2", params![org_id, address.to_string()])? == 1)
    }
    pub fn update_task(&mut self, t: &TaskRow) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET title = ?2, notes = ?3, column_id = ?4, position = ?5, assignee = ?6, assignee_label = ?7, \
             due = ?8, labels_json = ?9, updated_at = ?10, updated_by = ?11, fields_json = ?12, milestone_id = ?13,
             risk = ?14, approval_status = ?15, approved_by = ?16, approved_at = ?17, content_by_json = ?18 WHERE id = ?1",
            params![t.id, t.title, t.notes, t.column_id, t.position, t.assignee.as_ref().map(Address::to_string), t.assignee_label, t.due, js(&t.labels), t.updated_at, t.updated_by, js(&t.fields), t.milestone_id, t.risk.as_str(), t.approval_status, t.approved_by, t.approved_at, writers_json(&t.content_by)],
        )?;
        Ok(())
    }
    /// Numbers a column's tasks 0..n in the order they have, in one statement however many there are.
    pub fn compact_task_column(&mut self, board: &str, column: &str) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET position = r.n FROM (SELECT id, row_number() OVER (ORDER BY position, created_at, id) - 1 AS n \
             FROM tasks WHERE board_id = ?1 AND column_id = ?2) r WHERE tasks.id = r.id AND tasks.position <> r.n",
            params![board, column],
        )?;
        Ok(())
    }
    /// The tasks of a column from `position` on move down by one.
    pub fn make_room_in_column(&mut self, board: &str, column: &str, position: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET position = position + 1 WHERE board_id = ?1 AND column_id = ?2 AND position >= ?3",
            params![board, column, position],
        )?;
        Ok(())
    }
    pub fn set_task_position(&mut self, id: &str, column: &str, position: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET column_id = ?2, position = ?3 WHERE id = ?1",
            params![id, column, position],
        )?;
        Ok(())
    }
    pub fn task_delete_links(&mut self, id: &str) -> MiniResult<Vec<(String, String)>> {
        self.many(
            "SELECT 'blocks' AS side, task_id AS related FROM task_dependencies WHERE depends_on_task_id=?1
             UNION ALL SELECT 'needs', depends_on_task_id FROM task_dependencies WHERE task_id=?1
             UNION ALL SELECT 'parent-of', id FROM tasks WHERE parent_task_id=?1
             ORDER BY 1, 2",
            [id], |row| Ok((row.get(0)?, row.get(1)?)),
        )
    }
    pub fn delete_task(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM tasks WHERE id = ?1", [id])?;
        Ok(())
    }
    pub fn discussion_meta(&mut self, comment: &str) -> MiniResult<Value> {
        let parent: Option<String> = self.one("SELECT parent_id FROM task_comment_threads WHERE comment_id=?1", [comment], |r| r.get(0))?;
        let reactions = self.many("SELECT emoji,user_id FROM task_reactions WHERE comment_id=?1 ORDER BY emoji,user_id", [comment], |r| Ok(serde_json::json!({"emoji":r.get::<_,String>(0)?,"userId":r.get::<_,String>(1)?})))?;
        Ok(serde_json::json!({"parentId":parent,"reactions":reactions}))
    }
    pub fn discussion_thread(&mut self, comment: &str, parent: &str) -> MiniResult<()> {
        self.exec("INSERT INTO task_comment_threads(comment_id,parent_id) VALUES(?1,?2)", params![comment,parent])?; Ok(())
    }
    /// With `on`, the reaction is there or not as it says; without, it is turned round. Answers whether anything changed.
    pub fn discussion_react(&mut self, comment: &str, user: &str, emoji: &str, on: Option<bool>) -> MiniResult<bool> {
        let exists: Option<i64> = self.one("SELECT 1 FROM task_reactions WHERE comment_id=?1 AND user_id=?2 AND emoji=?3", params![comment,user,emoji], |r| r.get(0))?;
        if on == Some(exists.is_some()) { return Ok(false); }
        if exists.is_some() { self.exec("DELETE FROM task_reactions WHERE comment_id=?1 AND user_id=?2 AND emoji=?3",params![comment,user,emoji])?; }
        else { self.exec("INSERT INTO task_reactions(comment_id,user_id,emoji) VALUES(?1,?2,?3)",params![comment,user,emoji])?; }
        Ok(true)
    }
    pub fn notification_put(&mut self, org: &str, about: NotificationAbout<'_>, recipient: &str, sender: &str, body: &str) -> MiniResult<()> {
        let done_via;
        let (kind, task, comment, conversation, message, address, state) = match about {
            NotificationAbout::TaskComment { task, comment } => ("mention", Some(task), Some(comment), None, None, None, None),
            NotificationAbout::Message { conversation, message } => ("mention", None, None, Some(conversation), Some(message), None, None),
            NotificationAbout::TaskAssigned { task, assignee, via } => {
                done_via = via.map(|v| format!("{VIA}{v}"));
                ("task_assigned", Some(task), None, None, None, Some(assignee.to_string()), done_via.as_deref())
            }
            NotificationAbout::TaskWork { task, assignee, state } => ("task_work", Some(task), None, None, None, Some(assignee.to_string()), Some(state.as_str())),
            NotificationAbout::ReviewRequested { task } => ("review_requested", Some(task), None, None, None, None, None),
            NotificationAbout::AssignedPlanChanges { task, result } => ("assigned_plan_changes", Some(task), None, None, None, None, Some(result)),
            NotificationAbout::AssignedPlanRevisionReady { task, original } => ("assigned_plan_revision_ready", Some(task), None, None, None, None, Some(original)),
            NotificationAbout::AssignedPlanRevisionDecided { task, original } => ("assigned_plan_revision_decided", Some(task), None, None, None, None, Some(original)),
            NotificationAbout::AssignedPlanSuccessorReady { task, binding } => ("assigned_plan_successor_ready", Some(task), None, None, None, None, Some(binding)),
            NotificationAbout::AssignedPlanSuccessorDecided { task, binding } => ("assigned_plan_successor_decided", Some(task), None, None, None, None, Some(binding)),
        };
        // A mention is kept once; an assignment, a work change or a new review request refreshes the one row of its task
        // (unread again, newest first).
        let on_conflict = if matches!(kind,"assigned_plan_changes" | "assigned_plan_revision_ready" | "assigned_plan_revision_decided" | "assigned_plan_successor_ready" | "assigned_plan_successor_decided") {
            // Keep read state on a duplicate. Give a new exact action another id so a late read cannot mark it.
            format!("ON CONFLICT(kind,task_id,recipient_id) WHERE {ONE_PER_TASK} DO UPDATE SET
                id=excluded.id,state=excluded.state,sender_id=excluded.sender_id,body=excluded.body,
                created_at=excluded.created_at,read_at=NULL WHERE org_notifications.state <> excluded.state")
        } else if kind != "mention" {
            format!(
                "ON CONFLICT(kind, task_id, recipient_id) WHERE {ONE_PER_TASK} DO UPDATE SET address = excluded.address, state = excluded.state, \
                 sender_id = excluded.sender_id, body = excluded.body, created_at = excluded.created_at, read_at = NULL"
            )
        } else {
            "ON CONFLICT DO NOTHING".to_string()
        };
        self.exec(
            &format!(
                "INSERT INTO org_notifications(id,org_id,kind,task_id,comment_id,conversation_id,message_id,address,state,recipient_id,sender_id,body,created_at) \
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) {on_conflict}"
            ),
            params![mini_contract::new_id("ntf"), org, kind, task, comment, conversation, message, address, state, recipient, sender, body, mini_contract::now_ms()],
        )?;
        Ok(())
    }
    pub fn notifications(&mut self, org: &str, recipient: &str) -> MiniResult<Vec<Value>> {
        self.many(
            "SELECT n.id,n.task_id,n.comment_id,n.body,n.created_at,n.read_at,u.name,t.workspace_id,t.project_id,t.title, \
             n.conversation_id,n.message_id,c.scope_kind,c.scope_id,c.workspace_id,c.title,n.kind,n.address,n.state, \
             CASE WHEN c.kind='dm' THEN 'direct' WHEN EXISTS(SELECT 1 FROM messages m JOIN messages p ON p.id=m.reply_to \
               WHERE m.id=n.message_id AND p.from_address='user:'||n.recipient_id) THEN 'reply' END, t.due, \
             EXISTS(SELECT 1 FROM messages m WHERE m.id=n.message_id AND m.subject='question' AND m.body=n.body) \
             FROM org_notifications n JOIN users u ON u.id=n.sender_id LEFT JOIN tasks t ON t.id=n.task_id LEFT JOIN conversations c ON c.id=n.conversation_id \
             WHERE n.org_id=?1 AND n.recipient_id=?2 ORDER BY n.created_at DESC LIMIT 100",
            params![org, recipient],
            |r| {
                let mut v = serde_json::json!({"id":r.get::<_,String>(0)?,"body":r.get::<_,String>(3)?,"createdAt":r.get::<_,i64>(4)?,"readAt":r.get::<_,Option<i64>>(5)?,"sender":r.get::<_,String>(6)?});
                if let Some(task) = r.get::<_, Option<String>>(1)? {
                    let kind = r.get::<_, String>(16)?;
                    if kind == "task_assigned" || kind == "task_work" {
                        v["assignee"] = r.get::<_, Option<String>>(17)?.into();
                        let state = r.get::<_, Option<String>>(18)?;
                        if kind == "task_work" {
                            v["state"] = state.into();
                        } else if state.as_deref() == Some(SETTLED) {
                            v["settled"] = true.into();
                        } else if let Some(via) = state.as_deref().and_then(|s| s.strip_prefix(VIA)) {
                            v["via"] = via.into();
                        }
                        v["kind"] = kind.into();
                    } else if matches!(kind.as_str(), "review_requested" | "assigned_plan_changes" | "assigned_plan_revision_ready" | "assigned_plan_revision_decided" | "assigned_plan_successor_ready" | "assigned_plan_successor_decided") {
                        if kind != "review_requested" {
                            // Internal input for the current-receipt visibility check; not in the API response.
                            v["planResultId"] = r.get::<_, Option<String>>(18)?.into();
                        }
                        v["kind"] = kind.into();
                    } else {
                        v["kind"] = "task".into();
                        v["commentId"] = r.get::<_, Option<String>>(2)?.into();
                        if r.get::<_, Option<String>>(18)?.as_deref() == Some(SETTLED) {
                            v["settled"] = true.into();
                        }
                    }
                    v["taskId"] = task.into();
                    v["workspaceId"] = r.get::<_, Option<String>>(7)?.into();
                    v["projectId"] = r.get::<_, Option<String>>(8)?.into();
                    v["title"] = r.get::<_, Option<String>>(9)?.into();
                    if let Some(due) = r.get::<_, Option<String>>(20)? {
                        v["due"] = due.into();
                    }
                } else {
                    let scope_kind = r.get::<_, Option<String>>(12)?;
                    let scope_id = r.get::<_, Option<String>>(13)?;
                    v["kind"] = "message".into();
                    v["conversationId"] = r.get::<_, Option<String>>(10)?.into();
                    v["messageId"] = r.get::<_, Option<String>>(11)?.into();
                    if let Some(why) = r.get::<_, Option<String>>(19)? {
                        v["why"] = why.into();
                    }
                    // A question with answers to pick (sdk/types/itemQuestion.ts), when `body` has all of them.
                    if r.get::<_, bool>(21)? {
                        v["question"] = true.into();
                    }
                    v["workspaceId"] = match scope_kind.as_deref() {
                        Some("workspace") => scope_id.clone().into(),
                        Some("project") => r.get::<_, Option<String>>(14)?.into(),
                        _ => Value::Null,
                    };
                    v["projectId"] = if scope_kind.as_deref() == Some("project") { scope_id.into() } else { Value::Null };
                    v["title"] = r.get::<_, Option<String>>(15)?.into();
                }
                Ok(v)
            },
        )
    }
    pub fn notification_read(&mut self, org: &str, recipient: &str, id: &str) -> MiniResult<()> {
        self.exec("UPDATE org_notifications SET read_at=?1 WHERE id=?2 AND org_id=?3 AND recipient_id=?4",params![mini_contract::now_ms(),id,org,recipient])?;
        self.exec("UPDATE listing_notices SET read_at=?1 WHERE id=?2 AND org_id=?3 AND recipient_id=?4",params![mini_contract::now_ms(),id,org,recipient])?;
        self.exec("UPDATE app_notices SET read_at=?1 WHERE id=?2 AND org_id=?3 AND recipient_id=?4",params![mini_contract::now_ms(),id,org,recipient])?;
        Ok(())
    }
    /// A task changed hands or was finished: what gave it to somebody it no longer waits on (its assignment, and the hand-over
    /// notes of `ui/briefs/src/handover.ts` that name them) is read and `settled`. Assigning it again starts a new row.
    pub fn notifications_settle(&mut self, task: &str, assignee: Option<&Address>, done: bool) -> MiniResult<()> {
        let (theirs, review) = (note_to_reader(&[&HANDED[..], &WANTED].concat()), note_to_reader(&TO_REVIEW));
        self.exec(
            &format!(
                "UPDATE org_notifications SET read_at = COALESCE(read_at, ?4), state = '{SETTLED}' WHERE task_id = ?1 AND state IS NOT '{SETTLED}' AND ( \
                 (kind = 'task_assigned' AND (?3 OR address IS NOT ?2)) OR \
                 ({theirs} AND (?3 OR 'user:' || recipient_id IS NOT ?2)) OR (?3 AND {review}))"
            ),
            params![task, assignee.map(Address::to_string), done, mini_contract::now_ms()],
        )?;
        Ok(())
    }
    /// `user` said "I have this": what gave them the task is read, and so is what asked for it back or sent the work back, which it answers.
    pub fn notifications_taken(&mut self, task: &str, user: &str) -> MiniResult<()> {
        self.exec(
            &format!("UPDATE org_notifications SET read_at = ?3 WHERE task_id = ?1 AND recipient_id = ?2 AND read_at IS NULL AND (kind = 'task_assigned' OR {})", note_to_reader(&[&HANDED[..], &WANTED].concat())),
            params![task, user, mini_contract::now_ms()],
        )?;
        Ok(())
    }
    /// `user` wrote on the task: what teammates wrote to them there is read. What gives them the task or asks for work on it
    /// waits for its own answer.
    pub fn notifications_answered(&mut self, task: &str, user: &str) -> MiniResult<()> {
        let waits = note_to_reader(&[&HANDED[..], &WANTED, &TO_REVIEW].concat());
        self.exec(
            &format!("UPDATE org_notifications SET read_at = ?3 WHERE task_id = ?1 AND recipient_id = ?2 AND read_at IS NULL AND kind = 'mention' AND NOT {waits}"),
            params![task, user, mini_contract::now_ms()],
        )?;
        Ok(())
    }
    /// `user` looked at the task's comments up to the one with id `upto`: what teammates wrote to them there is read. What waits
    /// for an answer stays: the task or a request for it, and a question.
    pub fn notifications_looked(&mut self, task: &str, user: &str, upto: &str) -> MiniResult<()> {
        let waits = note_to_reader(&[&HANDED[..], &WANTED, &TO_REVIEW].concat());
        self.exec(
            &format!(
                "UPDATE org_notifications SET read_at = ?3 WHERE task_id = ?1 AND recipient_id = ?2 AND read_at IS NULL AND kind = 'mention' AND NOT {waits} \
                 AND instr(body, '?') = 0 AND instr(body, '\u{ff1f}') = 0 \
                 AND comment_id IN (SELECT c.id FROM task_comments c JOIN task_comments last ON last.id = ?4 AND last.task_id = c.task_id \
                   WHERE c.task_id = ?1 AND (c.created_at, c.id) <= (last.created_at, last.id))"
            ),
            params![task, user, mini_contract::now_ms(), upto],
        )?;
        Ok(())
    }
    /// `user` sent the work back, or said that it looks good: what asked them to look at it is read, up to the time of the request
    /// they answered where they answered one.
    pub fn notifications_reviewed(&mut self, task: &str, user: &str, upto: Option<i64>) -> MiniResult<()> {
        self.exec(
            &format!(
                "UPDATE org_notifications SET read_at = ?3 WHERE task_id = ?1 AND recipient_id = ?2 AND read_at IS NULL AND {} \
                 AND (?4 IS NULL OR comment_id IN (SELECT id FROM task_comments WHERE task_id = ?1 AND created_at <= ?4))",
                note_to_reader(&TO_REVIEW)
            ),
            params![task, user, mini_contract::now_ms(), upto],
        )?;
        Ok(())
    }
    pub fn assigned_plan_notice(&mut self, org: &str, recipient: &str, id: &str, kind: &str) -> MiniResult<Option<(String, String)>> {
        self.one("SELECT task_id,state FROM org_notifications
                  WHERE org_id=?1 AND recipient_id=?2 AND id=?3 AND kind=?4",
            params![org,recipient,id,kind], |r| Ok((r.get(0)?,r.get(1)?)))
    }
    /// When `holder` was given the task they have now.
    pub fn task_given_at(&mut self, task_id: &str, holder: &str) -> MiniResult<Option<i64>> {
        self.one(
            "SELECT created_at FROM org_notifications WHERE kind = 'task_assigned' AND task_id = ?1 AND recipient_id = ?2",
            params![task_id, holder],
            |r| r.get(0),
        )
    }
    /// Tasks of `org` that `user` asked a teammate to look at and that waits for their word: the task, who was asked and when, newest first.
    /// `answers` is how a comment starts that is one. A task that is done was settled, so it is not here.
    pub fn looks_asked(&mut self, org: &str, user: &str, answers: &[&str], limit: usize) -> MiniResult<Vec<(String, String, i64)>> {
        let answered = answers.iter().map(|a| format!("instr(c.body, '{a}') = 1")).collect::<Vec<_>>().join(" OR ");
        self.many(
            &format!(
                "SELECT task_id, recipient_id, MAX(created_at) AS asked FROM org_notifications AS n \
                 WHERE org_id = ?1 AND sender_id = ?2 AND {LOOK_ASKED} AND {} \
                 AND EXISTS (SELECT 1 FROM org_members m WHERE m.org_id = n.org_id AND m.user_id = n.recipient_id) \
                 AND NOT EXISTS (SELECT 1 FROM task_comments c WHERE c.task_id = n.task_id AND c.author_id = n.recipient_id AND c.from_address IS NULL AND c.created_at >= n.created_at AND ({answered})) \
                 GROUP BY task_id, recipient_id ORDER BY asked DESC, task_id LIMIT ?3",
                note_to_reader(&TO_REVIEW)
            ),
            params![org, user, limit as i64],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    }
    /// The newest `limit` comments of a task from `since` on, oldest first.
    pub fn task_comments_since(&mut self, task_id: &str, since: i64, limit: usize) -> MiniResult<Vec<TaskComment>> {
        let mut rows = self.many(
            "SELECT id, task_id, author_id, via, body, created_at, from_address FROM task_comments WHERE task_id = ?1 AND created_at >= ?2 ORDER BY created_at DESC, id DESC LIMIT ?3",
            params![task_id, since, limit as i64],
            comment_row,
        )?;
        rows.reverse();
        Ok(rows)
    }
    pub fn task_comments(&mut self, task_id: &str) -> MiniResult<Vec<TaskComment>> {
        self.many(
            "SELECT id, task_id, author_id, via, body, created_at, from_address FROM task_comments WHERE task_id = ?1 ORDER BY created_at, id",
            [task_id],
            comment_row,
        )
    }
    pub fn insert_task_comment(&mut self, c: &TaskComment) -> MiniResult<()> {
        self.exec(
            "INSERT INTO task_comments(id, task_id, author_id, via, body, created_at, from_address) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![c.id, c.task_id, c.author_id, c.via, c.body, c.created_at, c.from.as_ref().map(Address::to_string)],
        )?;
        Ok(())
    }
    pub fn task_comment_counts(
        &mut self,
        board_id: Option<&str>,
        org_id: Option<&str>,
    ) -> MiniResult<Vec<(String, i64)>> {
        // One statement per shape, so each walks its index (`tasks_board` / `tasks_org_created`, then
        // `task_comments_task`) instead of a plan that has to serve every combination.
        let count = |r: &Row| Ok((r.get(0)?, r.get(1)?));
        match (board_id, org_id) {
            (Some(b), _) => self.many(COMMENT_COUNTS_BY_BOARD, params![b, org_id], count),
            (None, Some(o)) => self.many(COMMENT_COUNTS_BY_ORG, [o], count),
            (None, None) => self.many("SELECT task_id, COUNT(*) FROM task_comments GROUP BY task_id", [], count),
        }
    }
    pub fn task_comment_counts_for(&mut self, task_ids: &[&str]) -> MiniResult<Vec<(String, i64)>> {
        if task_ids.is_empty() {
            return Ok(Vec::new());
        }
        let ids = serde_json::to_string(task_ids).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(
            COMMENT_COUNTS_FOR,
            [ids],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }

    pub fn boards_in_scope(
        &mut self,
        org_id: &str,
        workspace_id: Option<&str>,
        project_id: Option<&str>,
    ) -> MiniResult<Vec<Board>> {
        self.many(
            &format!(
                "SELECT {BOARD_COLS} FROM task_boards WHERE org_id = ?1 AND (?2 IS NULL OR workspace_id = ?2) \
                 AND (?3 IS NULL OR project_id = ?3) ORDER BY created_at, id"
            ),
            params![org_id, workspace_id, project_id],
            board_row,
        )
    }

    pub fn app_config(
        &mut self,
        org_id: &str,
        app_id: &str,
        level: &str,
        scope_id: &str,
    ) -> MiniResult<Option<AppConfigRow>> {
        self.one(
            &format!("SELECT {APPCFG_COLS} FROM app_config WHERE org_id = ?1 AND app_id = ?2 AND level = ?3 AND scope_id = ?4"),
            params![org_id, app_id, level, scope_id],
            appcfg_row,
        )
    }
    pub fn put_app_config(&mut self, row: &AppConfigRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO app_config(id, org_id, app_id, level, scope_id, values_json, updated_by, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8) \
             ON CONFLICT(org_id, app_id, level, scope_id) DO UPDATE SET values_json = excluded.values_json, \
             updated_by = excluded.updated_by, updated_at = excluded.updated_at",
            params![row.id, row.org_id, row.app_id, row.level, row.scope_id, js(&row.values), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    pub fn delete_app_config(
        &mut self,
        org_id: &str,
        app_id: &str,
        level: &str,
        scope_id: &str,
    ) -> MiniResult<()> {
        self.exec(
            "DELETE FROM app_config WHERE org_id = ?1 AND app_id = ?2 AND level = ?3 AND scope_id = ?4",
            params![org_id, app_id, level, scope_id],
        )?;
        Ok(())
    }
    pub fn app_configs_for_app(&mut self, org_id: &str, app_id: &str) -> MiniResult<Vec<AppConfigRow>> {
        self.many(
            &format!("SELECT {APPCFG_COLS} FROM app_config WHERE org_id = ?1 AND app_id = ?2 ORDER BY level, scope_id"),
            params![org_id, app_id],
            appcfg_row,
        )
    }
    pub fn app_configs_for_org(&mut self, org_id: &str) -> MiniResult<Vec<AppConfigRow>> {
        self.many(&format!("SELECT {APPCFG_COLS} FROM app_config WHERE org_id = ?1 ORDER BY app_id, level, scope_id"), [org_id], appcfg_row)
    }
    pub fn delete_app_config_scope(&mut self, level: &str, scope_id: &str) -> MiniResult<()> {
        self.exec(
            "DELETE FROM app_config WHERE level = ?1 AND scope_id = ?2",
            params![level, scope_id],
        )?;
        Ok(())
    }

    pub fn skills_latest(&mut self, org_id: &str) -> MiniResult<Vec<SkillRow>> {
        self.many(
            &format!(
                "SELECT {SKILL_COLS} FROM skills s WHERE org_id = ?1 AND retracted_at IS NULL \
                 AND version = (SELECT MAX(version) FROM skills WHERE org_id = s.org_id AND name = s.name AND retracted_at IS NULL) \
                 ORDER BY name"
            ),
            [org_id],
            skill_row,
        )
    }
    pub fn skill_versions(&mut self, org_id: &str, name: &str) -> MiniResult<Vec<SkillRow>> {
        self.many(
            &format!("SELECT {SKILL_COLS} FROM skills WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL ORDER BY version DESC"),
            [org_id, name],
            skill_row,
        )
    }
    pub fn skill_max_version(&mut self, org_id: &str, name: &str) -> MiniResult<i64> {
        let rows = self.many(
            "SELECT MAX(version) FROM skills WHERE org_id = ?1 AND name = ?2",
            [org_id, name],
            |r| r.get::<_, Option<i64>>(0),
        )?;
        Ok(rows.into_iter().flatten().next().unwrap_or(0))
    }
    pub fn insert_skill(&mut self, s: &SkillRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO skills(org_id, name, version, description, body, created_by, created_at, retracted_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,NULL)",
            params![s.org_id, s.name, s.version, s.description, s.body, s.created_by, s.created_at],
        )?;
        Ok(())
    }
    pub fn retract_skill(&mut self, org_id: &str, name: &str, at: i64) -> MiniResult<u64> {
        self.exec(
            "UPDATE skills SET retracted_at = ?3 WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL",
            params![org_id, name, at],
        )
    }
    // org model gateway
    pub fn gateway_config(&mut self, org_id: &str) -> MiniResult<Option<GatewayConfigRow>> {
        self.one("SELECT org_id, config_json, updated_by, updated_at FROM org_gateway_config WHERE org_id = ?1", [org_id], |r| {
            Ok(GatewayConfigRow { org_id: r.get(0)?, config: json_col(r, 1)?, updated_by: r.get(2)?, updated_at: r.get(3)? })
        })
    }
    pub fn put_gateway_config(&mut self, row: &GatewayConfigRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO org_gateway_config(org_id, config_json, updated_by, updated_at) VALUES (?1,?2,?3,?4) \
             ON CONFLICT(org_id) DO UPDATE SET config_json = excluded.config_json, updated_by = excluded.updated_by, \
             updated_at = excluded.updated_at",
            params![row.org_id, js(&row.config), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    pub fn gateway_usage_record(&mut self, org_id: &str, workspace_id: &str, user_id: &str, month_ym: &str, day_ymd: &str, add: &UsageTotals) -> MiniResult<()> {
        self.exec(
            "INSERT INTO org_gateway_usage(org_id, workspace_id, user_id, month_ym, day_ymd, input_tokens, output_tokens, cost_micros, requests_count) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) \
             ON CONFLICT(org_id, workspace_id, user_id, day_ymd) DO UPDATE SET \
             input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens, \
             cost_micros = cost_micros + excluded.cost_micros, requests_count = requests_count + excluded.requests_count",
            params![org_id, workspace_id, user_id, month_ym, day_ymd, add.input_tokens, add.output_tokens, add.cost_micros, add.requests],
        )?;
        Ok(())
    }
    pub fn gateway_usage_sum(&mut self, org_id: &str, filter: &UsageFilter) -> MiniResult<UsageTotals> {
        // NULL parameters switch a condition off, so one statement serves every combination.
        let rows = self.many(
            "SELECT COALESCE(SUM(input_tokens),0), COALESCE(SUM(output_tokens),0), COALESCE(SUM(cost_micros),0), COALESCE(SUM(requests_count),0) \
             FROM org_gateway_usage WHERE org_id = ?1 AND month_ym = ?2 AND (?3 IS NULL OR day_ymd = ?3) \
             AND (?4 IS NULL OR workspace_id = ?4) AND (?5 IS NULL OR user_id = ?5)",
            params![org_id, filter.month_ym, filter.day_ymd, filter.workspace_id, filter.user_id],
            |r| Ok(UsageTotals { input_tokens: r.get(0)?, output_tokens: r.get(1)?, cost_micros: r.get(2)?, requests: r.get(3)? }),
        )?;
        Ok(rows.into_iter().next().unwrap_or_default())
    }
    pub fn gateway_usage_by_workspace(&mut self, org_id: &str, month_ym: &str) -> MiniResult<Vec<(String, UsageTotals)>> {
        self.many(
            "SELECT workspace_id, SUM(input_tokens), SUM(output_tokens), SUM(cost_micros), SUM(requests_count) \
             FROM org_gateway_usage WHERE org_id = ?1 AND month_ym = ?2 GROUP BY workspace_id ORDER BY SUM(cost_micros) DESC, workspace_id",
            params![org_id, month_ym],
            |r| Ok((r.get(0)?, UsageTotals { input_tokens: r.get(1)?, output_tokens: r.get(2)?, cost_micros: r.get(3)?, requests: r.get(4)? })),
        )
    }
    pub fn gateway_usage_by_user(&mut self, org_id: &str, month_ym: &str) -> MiniResult<Vec<(String, UsageTotals)>> {
        self.many(
            "SELECT user_id, SUM(input_tokens), SUM(output_tokens), SUM(cost_micros), SUM(requests_count) \
             FROM org_gateway_usage WHERE org_id = ?1 AND month_ym = ?2 GROUP BY user_id ORDER BY SUM(cost_micros) DESC, user_id",
            params![org_id, month_ym],
            |r| Ok((r.get(0)?, UsageTotals { input_tokens: r.get(1)?, output_tokens: r.get(2)?, cost_micros: r.get(3)?, requests: r.get(4)? })),
        )
    }
    pub fn gateway_request_insert(&mut self, g: &GatewayRequestRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO org_gateway_requests(id, org_id, workspace_id, user_id, at, client_request_id, run_id, model, provider_kind, state, reason, scope, \
             input_tokens, output_tokens, cost_micros, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
            params![
                g.id, g.org_id, g.workspace_id, g.user_id, g.at, g.client_request_id, g.run_id, g.model, g.provider_kind, g.state, g.reason, g.scope,
                g.usage.input_tokens, g.usage.output_tokens, g.usage.cost_micros, g.updated_at
            ],
        )?;
        Ok(())
    }
    pub fn gateway_request_finish(&mut self, id: &str, state: &str, reason: Option<&str>, u: &UsageTotals, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE org_gateway_requests SET state = ?2, reason = COALESCE(?3, reason), input_tokens = ?4, output_tokens = ?5, cost_micros = ?6, updated_at = ?7 \
             WHERE id = ?1 AND state = 'waiting'",
            params![id, state, reason, u.input_tokens, u.output_tokens, u.cost_micros, at],
        )?;
        Ok(n > 0)
    }
    pub fn gateway_note_usage_reference(&mut self, id: &str, provider_reference: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO org_gateway_usage_review_refs(request_id, provider_reference) VALUES (?1, ?2)",
            params![id, provider_reference],
        )?;
        Ok(())
    }
    pub fn gateway_estimate_review(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayEstimateReview>> {
        self.one(
            "SELECT r.workspace_id, r.model, r.provider_kind, r.updated_at, r.input_tokens, r.output_tokens, r.cost_micros,
                    e.provider_reference, r.user_id FROM org_gateway_requests r
             LEFT JOIN org_gateway_usage_review_refs e ON e.request_id = r.id
             WHERE r.org_id = ?1 AND r.id = ?2 AND r.state = 'allowed' AND r.reason = 'usage_estimated'",
            params![org, id],
            |r| Ok(GatewayEstimateReview {
                workspace_id:r.get(0)?, model:r.get(1)?, provider_kind:r.get(2)?, settled_at:r.get(3)?,
                usage:UsageTotals { input_tokens:r.get(4)?, output_tokens:r.get(5)?, cost_micros:r.get(6)?, requests:1 },
                provider_reference:r.get(7)?, user_id:r.get(8)?,
            }),
        )
    }
    pub fn gateway_estimate_correction(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayEstimateCorrection>> {
        self.one(
            "SELECT receipt_json FROM org_gateway_estimate_corrections WHERE org_id = ?1 AND request_id = ?2",
            params![org, id], |r| serde_json::from_str(&r.get::<_, String>(0)?)
                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))),
        )
    }
    pub fn gateway_correct_estimate(&mut self, org: &str, c: &GatewayEstimateCorrection) -> MiniResult<bool> {
        let changed = self.exec(
            "UPDATE org_gateway_requests SET reason = 'usage_attested_correction',
                input_tokens = ?10, output_tokens = ?11, cost_micros = ?12
             WHERE org_id = ?1 AND id = ?2 AND state = 'allowed' AND reason = 'usage_estimated'
               AND updated_at = ?3 AND workspace_id = ?4 AND user_id = ?5 AND provider_kind = ?6
               AND input_tokens = ?7 AND output_tokens = ?8 AND cost_micros = ?9
               AND EXISTS(SELECT 1 FROM org_gateway_usage_review_refs WHERE request_id = ?2 AND provider_reference = ?13)",
            params![org, c.request_id, c.settled_at, c.workspace_id, c.requester_id, c.provider_kind,
                c.before.input_tokens, c.before.output_tokens, c.before.cost_micros,
                c.after.input_tokens, c.after.output_tokens, c.after.cost_micros, c.provider_reference],
        )?;
        if changed != 1 { return Ok(false); }
        let inserted = self.exec(
            "INSERT INTO org_gateway_estimate_corrections(request_id, org_id, provider_kind, provider_reference, receipt_json)
             SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (
                SELECT 1 FROM org_gateway_usage_hold_charges WHERE org_id = ?2 AND provider_kind = ?3 AND provider_reference = ?4)
             ON CONFLICT(org_id, provider_kind, provider_reference) DO NOTHING",
            params![c.request_id, org, c.provider_kind, c.provider_reference, js(c)],
        )?;
        if inserted != 1 {
            return Err(MiniError::new(ErrorCode::Conflict, "This provider reference already has recorded Gateway usage."));
        }
        let updated = self.exec(
            "UPDATE org_gateway_usage SET input_tokens = input_tokens - ?6 + ?9,
                 output_tokens = output_tokens - ?7 + ?10, cost_micros = cost_micros - ?8 + ?11
             WHERE org_id = ?1 AND workspace_id = ?2 AND user_id = ?3 AND month_ym = ?4 AND day_ymd = ?5
               AND requests_count >= 1 AND input_tokens >= ?6 AND output_tokens >= ?7 AND cost_micros >= ?8
               AND input_tokens - ?6 <= 9223372036854775807 - ?9
               AND output_tokens - ?7 <= 9223372036854775807 - ?10
               AND cost_micros - ?8 <= 9223372036854775807 - ?11",
            params![org, c.workspace_id, c.requester_id, c.billing_month, c.billing_day,
                c.before.input_tokens, c.before.output_tokens, c.before.cost_micros,
                c.after.input_tokens,c.after.output_tokens,c.after.cost_micros],
        )?;
        if updated != 1 {
            return Err(MiniError::new(ErrorCode::Conflict, "The original Gateway ledger totals no longer match this correction."));
        }
        Ok(true)
    }
    pub fn gateway_note_usage_unconfirmed(&mut self, id: &str, at: i64, provider_reference: Option<&str>) -> MiniResult<()> {
        let changed = self.exec(
            "UPDATE org_gateway_requests SET reason = 'usage_unconfirmed', updated_at = ?2
             WHERE id = ?1 AND state = 'waiting' AND reason IS NULL",
            params![id, at],
        )?;
        if let Some(reference) = provider_reference.filter(|_| changed == 1) {
            self.gateway_note_usage_reference(id, reference)?;
        }
        Ok(())
    }
    pub fn gateway_usage_hold_review(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayUsageHoldReview>> {
        self.one(
            "SELECT r.workspace_id, r.model, r.provider_kind, r.cost_micros, r.updated_at, evidence.provider_reference, r.user_id
             FROM org_gateway_requests r LEFT JOIN org_gateway_usage_review_refs evidence ON evidence.request_id = r.id
             WHERE r.org_id = ?1 AND r.id = ?2 AND r.state = 'waiting' AND r.reason = 'usage_unconfirmed'",
            params![org, id],
            |r| Ok(GatewayUsageHoldReview {
                workspace_id: r.get(0)?, model: r.get(1)?, provider_kind: r.get(2)?,
                held_micros: r.get(3)?, updated_at: r.get(4)?, provider_reference: r.get(5)?, user_id: r.get(6)?,
            }),
        )
    }
    pub fn gateway_usage_review_closure(&mut self, org: &str, id: &str, revision: i64) -> MiniResult<Option<GatewayUsageReviewClosure>> {
        self.one(
            "SELECT d.request_id, d.reviewed_updated_at, d.next_reviewed_updated_at, d.held_micros, d.provider_reference,
                    d.closed_by, d.closed_at
             FROM org_gateway_usage_review_closures d JOIN org_gateway_requests r ON r.id = d.request_id
             WHERE r.org_id = ?1 AND d.request_id = ?2 AND d.reviewed_updated_at = ?3",
            params![org, id, revision],
            |r| Ok(GatewayUsageReviewClosure {
                request_id:r.get(0)?, reviewed_updated_at:r.get(1)?, next_reviewed_updated_at:r.get(2)?,
                held_micros:r.get(3)?, provider_reference:r.get(4)?, closed_by:r.get(5)?, closed_at:r.get(6)?,
            }),
        )
    }
    pub fn gateway_close_usage_review(&mut self, org: &str, closure: &GatewayUsageReviewClosure) -> MiniResult<bool> {
        // The existing CAS token must advance even for clients that don't know about closure receipts.
        // A waiting hold is counted by its admission time and reason, not by this review timestamp.
        let changed = self.exec(
            "UPDATE org_gateway_requests SET updated_at = ?4
             WHERE org_id = ?1 AND id = ?2 AND state = 'waiting' AND reason = 'usage_unconfirmed'
               AND updated_at = ?3 AND cost_micros = ?5
               AND EXISTS(SELECT 1 FROM org_gateway_usage_review_refs WHERE request_id = ?2 AND provider_reference = ?6)",
            params![org, closure.request_id, closure.reviewed_updated_at, closure.next_reviewed_updated_at,
                closure.held_micros, closure.provider_reference],
        )?;
        if changed != 1 { return Ok(false); }
        self.exec(
            "INSERT INTO org_gateway_usage_review_closures(request_id, reviewed_updated_at, next_reviewed_updated_at,
                 held_micros, provider_reference, closed_by, closed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![closure.request_id, closure.reviewed_updated_at, closure.next_reviewed_updated_at,
                closure.held_micros, closure.provider_reference, closure.closed_by, closure.closed_at],
        )?;
        Ok(true)
    }

    pub fn gateway_usage_hold_release_receipt(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayUsageHoldRelease>> {
        self.one(
            "SELECT d.request_id, d.reviewed_updated_at, d.released_micros, d.provider_reference,
                    d.evidence_reference, d.released_by, d.released_at
             FROM org_gateway_usage_hold_releases d JOIN org_gateway_requests r ON r.id = d.request_id
             WHERE r.org_id = ?1 AND r.id = ?2",
            params![org, id],
            |r| Ok(GatewayUsageHoldRelease {
                request_id:r.get(0)?, reviewed_updated_at:r.get(1)?, released_micros:r.get(2)?,
                provider_reference:r.get(3)?, evidence_reference:r.get(4)?, released_by:r.get(5)?, released_at:r.get(6)?,
            }),
        )
    }
    pub fn gateway_release_usage_hold(&mut self, org: &str, release: &GatewayUsageHoldRelease) -> MiniResult<bool> {
        let changed = self.exec(
            "UPDATE org_gateway_requests SET state = 'failed', reason = 'usage_hold_released', cost_micros = 0, updated_at = ?6
             WHERE org_id = ?1 AND id = ?2 AND state = 'waiting' AND reason = 'usage_unconfirmed'
               AND updated_at = ?3 AND cost_micros = ?4
               AND EXISTS(SELECT 1 FROM org_gateway_usage_review_refs WHERE request_id = ?2 AND provider_reference = ?5)",
            params![org, release.request_id, release.reviewed_updated_at, release.released_micros, release.provider_reference, release.released_at],
        )?;
        if changed != 1 { return Ok(false); }
        self.exec(
            "INSERT INTO org_gateway_usage_hold_releases(request_id, reviewed_updated_at, released_micros,
                provider_reference, evidence_reference, released_by, released_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![release.request_id, release.reviewed_updated_at, release.released_micros, release.provider_reference,
                release.evidence_reference, release.released_by, release.released_at],
        )?;
        Ok(true)
    }
    pub fn gateway_usage_hold_charge_receipt(&mut self, org: &str, id: &str) -> MiniResult<Option<GatewayUsageHoldCharge>> {
        self.one(
            "SELECT request_id, reviewed_updated_at, held_micros, provider_reference, provider_kind,
                    evidence_reference, recorded_by, recorded_at, input_tokens, output_tokens, cost_micros
             FROM org_gateway_usage_hold_charges WHERE org_id = ?1 AND request_id = ?2",
            params![org, id],
            |r| Ok(GatewayUsageHoldCharge {
                request_id:r.get(0)?, reviewed_updated_at:r.get(1)?, held_micros:r.get(2)?, provider_reference:r.get(3)?,
                provider_kind:r.get(4)?, evidence_reference:r.get(5)?, recorded_by:r.get(6)?, recorded_at:r.get(7)?,
                usage:UsageTotals { input_tokens:r.get(8)?, output_tokens:r.get(9)?, cost_micros:r.get(10)?, requests:1 },
            }),
        )
    }
    pub fn gateway_book_usage_hold(&mut self, org: &str, charge: &GatewayUsageHoldCharge) -> MiniResult<bool> {
        let changed = self.exec(
            "UPDATE org_gateway_requests SET state = 'allowed', reason = 'usage_attested_charge',
                cost_micros = ?6, input_tokens = ?7, output_tokens = ?8, updated_at = ?9
             WHERE org_id = ?1 AND id = ?2 AND state = 'waiting' AND reason = 'usage_unconfirmed'
               AND updated_at = ?3 AND cost_micros = ?4
               AND EXISTS(SELECT 1 FROM org_gateway_usage_review_refs WHERE request_id = ?2 AND provider_reference = ?5)",
            params![org, charge.request_id, charge.reviewed_updated_at, charge.held_micros, charge.provider_reference,
                charge.usage.cost_micros, charge.usage.input_tokens, charge.usage.output_tokens, charge.recorded_at],
        )?;
        if changed != 1 { return Ok(false); }
        let inserted = self.exec(
            "INSERT INTO org_gateway_usage_hold_charges(request_id, org_id, reviewed_updated_at, held_micros, provider_kind,
                provider_reference, evidence_reference, recorded_by, recorded_at, input_tokens, output_tokens, cost_micros)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12 WHERE NOT EXISTS (
                SELECT 1 FROM org_gateway_estimate_corrections WHERE org_id = ?2 AND provider_kind = ?5 AND provider_reference = ?6)
             ON CONFLICT(org_id, provider_kind, provider_reference) DO NOTHING",
            params![charge.request_id, org, charge.reviewed_updated_at, charge.held_micros, charge.provider_kind,
                charge.provider_reference, charge.evidence_reference, charge.recorded_by, charge.recorded_at,
                charge.usage.input_tokens, charge.usage.output_tokens, charge.usage.cost_micros],
        )?;
        // The update must roll back as well if this provider request already has a booking.
        if inserted != 1 {
            return Err(MiniError::new(ErrorCode::Conflict, "This provider reference already has recorded Gateway usage."));
        }
        Ok(true)
    }
    pub fn gateway_idempotency_candidates(&mut self, org_id: &str, user_id: &str, key: &str) -> MiniResult<Vec<super::GatewayIdempotencyCandidate>> {
        self.many(
            "SELECT id, state, at, reason FROM org_gateway_requests \
             WHERE org_id = ?1 AND user_id = ?2 AND client_request_id = ?3 AND (state IN ('waiting', 'allowed') OR reason = 'usage_hold_released') \
             ORDER BY at DESC, rowid DESC",
            params![org_id, user_id, key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
    }
    pub fn gateway_inflight_micros(&mut self, org_id: &str, workspace_id: Option<&str>, user_id: Option<&str>, since: i64) -> MiniResult<i64> {
        let v: Option<i64> = self.one(
            "SELECT COALESCE(SUM(cost_micros), 0) FROM org_gateway_requests WHERE org_id = ?1 AND state = 'waiting' AND (at >= ?2 OR reason = 'usage_unconfirmed') \
             AND (?3 IS NULL OR workspace_id = ?3) AND (?4 IS NULL OR user_id = ?4)",
            params![org_id, since, workspace_id, user_id],
            |r| r.get(0),
        )?;
        Ok(v.unwrap_or(0))
    }
    pub fn gateway_inflight_by_workspace(&mut self, org_id: &str, since: i64) -> MiniResult<Vec<(String, i64, i64)>> {
        self.many(
            "SELECT workspace_id, COALESCE(SUM(cost_micros), 0),
                 COALESCE(SUM(cost_micros) FILTER (WHERE reason = 'usage_unconfirmed'), 0)
             FROM org_gateway_requests \
             WHERE org_id = ?1 AND state = 'waiting' AND (at >= ?2 OR reason = 'usage_unconfirmed') GROUP BY workspace_id",
            params![org_id, since], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    }
    pub fn gateway_booked_estimates_by_workspace(&mut self, org_id: &str, from: i64, through: i64) -> MiniResult<Vec<(String, i64)>> {
        self.many(
            "SELECT workspace_id, COALESCE(SUM(cost_micros), 0) FROM org_gateway_requests \
             WHERE org_id = ?1 AND state = 'allowed' AND reason = 'usage_estimated' AND updated_at BETWEEN ?2 AND ?3 GROUP BY workspace_id",
            params![org_id, from, through], |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    pub fn gateway_requests(&mut self, org_id: &str, f: &GatewayRequestFilter) -> MiniResult<Vec<GatewayRequestRow>> {
        let limit = if f.limit > 0 { f.limit.min(1000) } else { 200 };
        let run = if f.run_id.is_some() { "AND run_id = ?5" } else { "" };
        self.many(
            &format!("SELECT id, org_id, workspace_id, user_id, at, client_request_id, run_id, model, provider_kind, state, reason, scope, \
             input_tokens, output_tokens, cost_micros, updated_at FROM org_gateway_requests \
             WHERE org_id = ?1 AND at >= ?2 AND (?3 IS NULL OR user_id = ?3) AND (?4 IS NULL OR workspace_id = ?4) \
             {run} AND (?6 IS NULL OR client_request_id = ?6) ORDER BY at DESC, rowid DESC LIMIT ?7"),
            params![org_id, f.since_ms, f.user_id, f.workspace_id, f.run_id, f.client_request_id, limit],
            |r| {
                Ok(GatewayRequestRow {
                    id: r.get(0)?,
                    org_id: r.get(1)?,
                    workspace_id: r.get(2)?,
                    user_id: r.get(3)?,
                    at: r.get(4)?,
                    client_request_id: r.get(5)?,
                    run_id: r.get(6)?,
                    model: r.get(7)?,
                    provider_kind: r.get(8)?,
                    state: r.get(9)?,
                    reason: r.get(10)?,
                    scope: r.get(11)?,
                    usage: UsageTotals { input_tokens: r.get(12)?, output_tokens: r.get(13)?, cost_micros: r.get(14)?, requests: 1 },
                    updated_at: r.get(15)?,
                })
            },
        )
    }
    pub fn gateway_run_totals(&mut self, org_id: &str, run_id: &str, user_id: Option<&str>) -> MiniResult<Vec<GatewayRunMemberTotals>> {
        self.many(
            "SELECT user_id,
                COALESCE(SUM(input_tokens) FILTER (WHERE state = 'allowed'), 0),
                COALESCE(SUM(output_tokens) FILTER (WHERE state = 'allowed'), 0),
                COALESCE(SUM(cost_micros) FILTER (WHERE state = 'allowed'), 0),
                COUNT(*) FILTER (WHERE state = 'allowed'), COUNT(*) FILTER (WHERE state = 'waiting'),
                COUNT(*) FILTER (WHERE state = 'declined'),
                COUNT(*) FILTER (WHERE state = 'failed' AND COALESCE(reason, '') <> 'usage_hold_released'),
                COUNT(*) FILTER (WHERE state = 'allowed' AND reason = 'usage_estimated'),
                COUNT(*) FILTER (WHERE reason = 'usage_hold_released')
             FROM org_gateway_requests WHERE org_id = ?1 AND run_id = ?2 AND at >= 0 AND (?3 IS NULL OR user_id = ?3)
             GROUP BY user_id ORDER BY user_id",
            params![org_id, run_id, user_id],
            |r| Ok(GatewayRunMemberTotals {
                user_id: r.get(0)?,
                usage: UsageTotals { input_tokens: r.get(1)?, output_tokens: r.get(2)?, cost_micros: r.get(3)?, requests: r.get(4)? },
                waiting: r.get(5)?, declined: r.get(6)?, failed: r.get(7)?, estimated: r.get(8)?, released: r.get(9)?,
            }),
        )
    }

    // shared team bots
    pub fn bots_for_org(&mut self, org_id: &str) -> MiniResult<Vec<BotRow>> {
        self.many(&format!("SELECT {BOT_COLS} FROM org_bots WHERE org_id = ?1 ORDER BY name COLLATE NOCASE, created_at"), [org_id], bot_row)
    }
    pub fn bot_by_id(&mut self, id: &str) -> MiniResult<Option<BotRow>> {
        self.one(&format!("SELECT {BOT_COLS} FROM org_bots WHERE id = ?1"), [id], bot_row)
    }
    pub fn insert_bot(&mut self, b: &BotRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO org_bots({BOT_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)"),
            params![b.id, b.org_id, b.workspace_id, b.name, b.role, b.instructions, b.default_mode, b.recommended_model, b.schedule_hint, js(&b.allowed_actions), b.created_by, b.created_at, b.updated_at, b.tagline, b.look_json],
        )?;
        Ok(())
    }
    pub fn update_bot(&mut self, b: &BotRow) -> MiniResult<()> {
        self.exec(
            "UPDATE org_bots SET workspace_id = ?2, name = ?3, role = ?4, instructions = ?5, default_mode = ?6, recommended_model = ?7, \
             schedule_hint = ?8, allowed_actions_json = ?9, updated_at = ?10, tagline = ?11, look_json = ?12 WHERE id = ?1",
            params![b.id, b.workspace_id, b.name, b.role, b.instructions, b.default_mode, b.recommended_model, b.schedule_hint, js(&b.allowed_actions), b.updated_at, b.tagline, b.look_json],
        )?;
        Ok(())
    }
    pub fn delete_bot(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM org_bots WHERE id = ?1", [id])?;
        Ok(())
    }

    // org access
    pub fn org_access(&mut self, org_id: &str) -> MiniResult<Option<OrgAccessRow>> {
        self.one("SELECT org_id, config_json, updated_by, updated_at FROM org_access WHERE org_id = ?1", [org_id], access_row)
    }
    pub fn put_org_access(&mut self, row: &OrgAccessRow) -> MiniResult<()> {
        let mode = row.config.get("joinMode").and_then(Value::as_str).unwrap_or("invite_only").to_string();
        self.exec(
            "INSERT INTO org_access(org_id, join_mode, config_json, updated_by, updated_at) VALUES (?1,?2,?3,?4,?5) \
             ON CONFLICT(org_id) DO UPDATE SET join_mode = excluded.join_mode, config_json = excluded.config_json, \
             updated_by = excluded.updated_by, updated_at = excluded.updated_at",
            params![row.org_id, mode, js(&row.config), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    pub fn auto_join_access(&mut self) -> MiniResult<Vec<OrgAccessRow>> {
        self.many("SELECT org_id, config_json, updated_by, updated_at FROM org_access WHERE join_mode = 'domain_auto_join'", [], access_row)
    }

    pub fn insert_playbook_revision(&mut self, r: &PlaybookRow) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO project_playbook_revisions ({PLAYBOOK_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)"),
            params![r.project_id, r.publisher_id, r.playbook_id, r.revision, r.method_hash, r.title, r.method.to_string(), r.published_at, r.retired_at])?;
        Ok(())
    }
    pub fn playbook_revision(&mut self, project: &str, publisher: &str, id: &str, revision: i64) -> MiniResult<Option<PlaybookRow>> {
        self.one(&format!("SELECT {PLAYBOOK_COLS} FROM project_playbook_revisions WHERE project_id=?1 AND publisher_id=?2 AND playbook_id=?3 AND revision=?4"),
            params![project, publisher, id, revision], playbook_row)
    }
    pub fn live_playbook_revisions(&mut self, project: &str, title: &str, limit: usize, after: Option<(i64, &str, &str, i64)>) -> MiniResult<Vec<PlaybookRow>> {
        // Discovery is metadata-only: do not load method bodies just to build the list.
        self.many("SELECT project_id,publisher_id,playbook_id,revision,method_hash,title,'null',published_at,retired_at FROM project_playbook_revisions WHERE project_id=?1 AND retired_at IS NULL AND (?2='' OR instr(lower(title), lower(?2)) > 0)
            AND (?4 IS NULL OR published_at < ?4 OR (published_at = ?4 AND (publisher_id,playbook_id,revision) > (?5,?6,?7)))
            ORDER BY published_at DESC,publisher_id,playbook_id,revision LIMIT ?3",
            params![project, title, limit as i64, after.map(|r|r.0), after.map(|r|r.1), after.map(|r|r.2), after.map(|r|r.3)], playbook_row)
    }
    pub fn retired_playbook_revisions(&mut self, project: &str, publisher: &str, title: &str, limit: usize,
        after: Option<(i64, &str, i64)>) -> MiniResult<Vec<PlaybookRow>> {
        self.many("SELECT project_id,publisher_id,playbook_id,revision,method_hash,title,'null',published_at,retired_at
            FROM project_playbook_revisions WHERE project_id=?1 AND publisher_id=?2 AND retired_at IS NOT NULL
            AND (?3='' OR instr(lower(title), lower(?3)) > 0)
            AND (?5 IS NULL OR published_at < ?5 OR (published_at = ?5 AND (playbook_id,revision) > (?6,?7)))
            ORDER BY published_at DESC,playbook_id,revision LIMIT ?4",
            params![project, publisher, title, limit as i64, after.map(|r|r.0), after.map(|r|r.1), after.map(|r|r.2)], playbook_row)
    }
    pub fn playbook_successor(&mut self, r: &PlaybookRow) -> MiniResult<Option<PlaybookSuccessor>> {
        self.one("SELECT next_publisher_id,next_playbook_id,next_revision,next_hash,comparison_json FROM playbook_successors
                  WHERE project_id=?1 AND publisher_id=?2 AND playbook_id=?3 AND revision=?4",
            params![r.project_id, r.publisher_id, r.playbook_id, r.revision],
            |row| Ok(PlaybookSuccessor {
                reference: PlaybookRef { publisher_id: row.get(0)?, playbook_id: row.get(1)?,
                    revision: row.get(2)?, method_hash: row.get(3)? },
                comparison: row.get::<_, Option<String>>(4)?.and_then(|v| serde_json::from_str(&v).ok()),
            }))
    }
    pub fn delete_playbook_successor(&mut self, r: &PlaybookRow) -> MiniResult<()> {
        self.exec("DELETE FROM playbook_successors WHERE project_id=?1 AND publisher_id=?2 AND playbook_id=?3 AND revision=?4",
            params![r.project_id, r.publisher_id, r.playbook_id, r.revision])?;
        Ok(())
    }
    pub fn insert_playbook_successor(&mut self, r: &PlaybookRow, n: &PlaybookRef, comparison: &Value) -> MiniResult<()> {
        self.exec("INSERT INTO playbook_successors (project_id,publisher_id,playbook_id,revision,next_publisher_id,
                  next_playbook_id,next_revision,next_hash,comparison_json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![r.project_id, r.publisher_id, r.playbook_id, r.revision,
                n.publisher_id, n.playbook_id, n.revision, n.method_hash, comparison.to_string()])?;
        Ok(())
    }
    pub fn retire_playbook_revision(&mut self, project: &str, publisher: &str, id: &str, revision: i64, at: i64) -> MiniResult<()> {
        self.exec("UPDATE project_playbook_revisions SET retired_at=?5,method_json='null' WHERE project_id=?1 AND publisher_id=?2 AND playbook_id=?3 AND revision=?4 AND retired_at IS NULL",
            params![project,publisher,id,revision,at])?;
        Ok(())
    }

    pub fn insert_packet_revision(&mut self, project: &str, packet: &str, submission: &str, r: &PacketRevision) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO research_packet_revisions (project_id,packet_id,submission_id,{PACKET_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)"),
            params![project, packet, submission, r.revision, r.author_id, r.snapshot_id, r.published_at, r.content_hash])?;
        Ok(())
    }

    #[cfg(feature = "agent-progress-checkpoints")]
    pub fn insert_agent_progress(&mut self, c: &AgentProgress) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO agent_progress_checkpoints ({AGENT_PROGRESS_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)"),
            params![c.id,c.project_id,c.from_user_id,c.to_user_id,c.request_key,c.status,c.observed_at,c.shared_at,c.revoked_at])?;
        Ok(())
    }
    #[cfg(feature = "agent-progress-checkpoints")]
    pub fn agent_progress_by_id(&mut self, project: &str, id: &str) -> MiniResult<Option<AgentProgress>> {
        self.one(&format!("SELECT {AGENT_PROGRESS_COLS} FROM agent_progress_checkpoints WHERE project_id=?1 AND id=?2"),
            params![project,id], agent_progress_row)
    }
    #[cfg(feature = "agent-progress-checkpoints")]
    pub fn agent_progress_receipt(&mut self, project: &str, author: &str, key: &str) -> MiniResult<Option<AgentProgress>> {
        self.one(&format!("SELECT {AGENT_PROGRESS_COLS} FROM agent_progress_checkpoints WHERE project_id=?1 AND from_user_id=?2 AND request_key=?3"),
            params![project,author,key], agent_progress_row)
    }
    #[cfg(feature = "agent-progress-checkpoints")]
    pub fn agent_progress_limit_at(&mut self, project: &str, author: &str, cutoff: i64, cap: usize) -> MiniResult<Option<i64>> {
        // Include revoked rows: revoke followed by share must not defeat the write bound.
        self.one("SELECT shared_at FROM agent_progress_checkpoints WHERE project_id=?1 AND from_user_id=?2 AND shared_at>?3 ORDER BY shared_at DESC LIMIT 1 OFFSET ?4",
            params![project,author,cutoff,cap.saturating_sub(1) as i64], |row| row.get(0))
    }
    #[cfg(feature = "agent-progress-checkpoints")]
    pub fn any_agent_progress_expired(&mut self, cutoff: i64) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM agent_progress_checkpoints WHERE shared_at<=?1 LIMIT 1", params![cutoff], |_| Ok(()))?.is_some())
    }
    #[cfg(feature = "agent-progress-checkpoints")]
    pub fn delete_expired_agent_progress(&mut self, cutoff: i64, limit: usize) -> MiniResult<u64> {
        self.exec("DELETE FROM agent_progress_checkpoints WHERE id IN (SELECT id FROM agent_progress_checkpoints WHERE shared_at<=?1 ORDER BY shared_at,id LIMIT ?2)",
            params![cutoff,limit as i64])
    }
    #[cfg(feature = "agent-progress-checkpoints")]
    pub fn revoke_agent_progress(&mut self, project: &str, id: &str, at: i64) -> MiniResult<()> {
        self.exec("UPDATE agent_progress_checkpoints SET revoked_at=?3 WHERE project_id=?1 AND id=?2 AND revoked_at IS NULL",
            params![project,id,at])?;
        Ok(())
    }

    pub fn insert_packet_correction(&mut self, row: &PacketCorrection) -> MiniResult<()> {
        self.exec("INSERT INTO research_packet_corrections(project_id,packet_id,revision,snapshot_id,id,author_id,requester_id,request_key,note,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![row.project_id,row.packet_id,row.revision,row.snapshot_id,row.id,row.author_id,row.requester_id,row.request_key,row.note,row.created_at])?;
        Ok(())
    }
    pub fn packet_correction_by_request(&mut self, project: &str, packet: &str, requester: &str, request: &str) -> MiniResult<Option<PacketCorrection>> {
        self.one("SELECT project_id,packet_id,revision,snapshot_id,id,author_id,requester_id,request_key,note,created_at FROM research_packet_corrections WHERE project_id=?1 AND packet_id=?2 AND requester_id=?3 AND request_key=?4",
            params![project,packet,requester,request], packet_correction_row)
    }
    pub fn packet_correction_by_id(&mut self, project: &str, packet: &str, id: &str) -> MiniResult<Option<PacketCorrection>> {
        self.one("SELECT project_id,packet_id,revision,snapshot_id,id,author_id,requester_id,request_key,note,created_at FROM research_packet_corrections WHERE project_id=?1 AND packet_id=?2 AND id=?3",
            params![project,packet,id], packet_correction_row)
    }
    pub fn packet_correction_response(&mut self, id: &str) -> MiniResult<Option<(String, i64)>> {
        self.one("SELECT action,recorded_at FROM research_packet_correction_responses WHERE correction_id=?1",
            params![id], |r| Ok((r.get(0)?,r.get(1)?)))
    }
    pub fn insert_packet_correction_response(&mut self, id: &str, action: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO research_packet_correction_responses(correction_id,action,recorded_at) VALUES (?1,?2,?3)",
            params![id,action,at])?;
        Ok(())
    }
    pub fn packet_correction_follow_up_closure(&mut self, id: &str, attempt: &str) -> MiniResult<Option<(i64, String, i64)>> {
        self.one("SELECT target_revision,target_snapshot_id,closed_at FROM research_packet_correction_follow_up_closures WHERE correction_id=?1 AND attempt_id=?2",
            params![id,attempt], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)))
    }

    pub fn packet_correction_follow_up_closure_count(&mut self, id: &str) -> MiniResult<i64> {
        self.one("SELECT COUNT(*) FROM research_packet_correction_follow_up_closures WHERE correction_id=?1",
            params![id], |row| row.get(0)).map(|count| count.unwrap_or(0))
    }

    pub fn insert_packet_correction_follow_up_closure(&mut self, id: &str, attempt: &str, revision: i64, snapshot: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO research_packet_correction_follow_up_closures(correction_id,attempt_id,target_revision,target_snapshot_id,closed_at) VALUES (?1,?2,?3,?4,?5)",
            params![id,attempt,revision,snapshot,at])?;
        Ok(())
    }

    pub fn packet_correction_follow_up(&mut self, id: &str) -> MiniResult<Option<(i64, String, i64)>> {
        self.one("SELECT target_revision,target_snapshot_id,recorded_at FROM research_packet_correction_follow_ups WHERE correction_id=?1",
            params![id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
    }

    pub fn insert_packet_correction_follow_up(&mut self, id: &str, revision: i64, snapshot: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO research_packet_correction_follow_ups(correction_id,target_revision,target_snapshot_id,recorded_at) VALUES (?1,?2,?3,?4)",
            params![id,revision,snapshot,at])?;
        Ok(())
    }

    pub fn packet_corrections(&mut self, project: &str, packet: &str, revision: i64, actor: &str) -> MiniResult<Vec<PacketCorrection>> {
        self.many("SELECT project_id,packet_id,revision,snapshot_id,id,author_id,requester_id,request_key,note,created_at FROM research_packet_corrections WHERE project_id=?1 AND packet_id=?2 AND revision=?3 AND (author_id=?4 OR requester_id=?4) ORDER BY created_at DESC,id DESC LIMIT 51",
            params![project,packet,revision,actor], packet_correction_row)
    }
    pub fn packet_revisions(&mut self, project: &str, packet: &str, before: i64, limit: usize) -> MiniResult<Vec<PacketRevision>> {
        self.many(&format!("SELECT {PACKET_COLS} FROM research_packet_revisions WHERE project_id=?1 AND packet_id=?2 AND revision<?3 ORDER BY revision DESC LIMIT ?4"),
            params![project, packet, before, limit as i64], packet_revision_row)
    }

    pub fn packet_lineage(&mut self, project: &str, snapshot: &str) -> MiniResult<Option<(String, i64)>> {
        self.one("SELECT packet_id,revision FROM research_packet_revisions WHERE snapshot_id=?1 AND project_id=?2",
            params![snapshot, project], |r| Ok((r.get(0)?, r.get(1)?)))
    }

    pub fn live_packet_lineages(&mut self, project: &str, now: i64) -> MiniResult<Vec<(String, String)>> {
        self.many("SELECT r.snapshot_id,r.packet_id FROM research_packet_revisions r
            JOIN snapshots s ON s.id=r.snapshot_id WHERE r.project_id=?1 AND s.project_id=?1
            AND s.revoked_at IS NULL AND s.expires_at>?2",
            params![project, now], |r| Ok((r.get(0)?, r.get(1)?)))
    }

    pub fn packet_snapshot_live(&mut self, project: &str, snapshot: &str, now: i64) -> MiniResult<bool> {
        let exists: Option<i64> = self.one(
            "SELECT 1 FROM snapshots WHERE id=?1 AND project_id=?2 AND visibility='org' AND revoked_at IS NULL AND expires_at>?3",
            params![snapshot, project, now], |r| r.get(0),
        )?;
        Ok(exists.is_some())
    }

    pub fn packet_reservation(&mut self, project: &str, packet: &str, id: &str) -> MiniResult<Option<PacketReservation>> {
        self.one("SELECT author_id,base_revision,expires_at,closed_at FROM research_packet_reservations WHERE id=?1 AND project_id=?2 AND packet_id=?3",
            params![id, project, packet], |r| Ok(PacketReservation { author_id:r.get(0)?, base_revision:r.get(1)?, expires_at:r.get(2)?, closed_at:r.get(3)? }))
    }

    pub fn packet_prepare_receipt(&mut self, actor: &str, key: &str) -> MiniResult<Option<PreparedPacket>> {
        self.one("SELECT id,project_id,packet_id,base_revision,expires_at,closed_at FROM research_packet_reservations WHERE author_id=?1 AND prepare_key=?2",
            params![actor, key], |r| Ok(PreparedPacket { id:r.get(0)?, project_id:r.get(1)?, packet_id:r.get(2)?,
                base_revision:r.get(3)?, expires_at:r.get(4)?, closed_at:r.get(5)? }))
    }

    pub fn reserve_packet_submission(&mut self, project: &str, packet: &str, id: &str, key: Option<&str>, row: &PacketReservation, now: i64) -> MiniResult<bool> {
        // Keep expired receipts bounded; a missing managed ID never becomes usable again.
        self.exec("DELETE FROM research_packet_reservations WHERE expires_at<=?1 AND (closed_at IS NULL OR closed_at<=?1)",
            [now - 7 * 24 * 60 * 60 * 1_000])?;
        let count: Option<i64> = self.one("SELECT COUNT(*) FROM research_packet_reservations p WHERE p.author_id=?1 AND
            NOT EXISTS (SELECT 1 FROM research_packet_revisions r WHERE r.project_id=p.project_id AND r.packet_id=p.packet_id AND r.submission_id=p.id)",
            [&row.author_id], |r| r.get(0))?;
        if count.unwrap_or(0) >= 32 { return Ok(false); }
        self.exec("INSERT INTO research_packet_reservations(id,project_id,packet_id,author_id,base_revision,expires_at,prepare_key) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![id, project, packet, row.author_id, row.base_revision, row.expires_at, key])?;
        Ok(true)
    }

    pub fn close_packet_reservation(&mut self, id: &str, now: i64) -> MiniResult<()> {
        self.exec("UPDATE research_packet_reservations SET closed_at=?2 WHERE id=?1 AND closed_at IS NULL", params![id, now])?;
        Ok(())
    }

    pub fn delete_packet_reservation(&mut self, id: &str) -> MiniResult<()> {
        // Keyed rows remain during the receipt window. Replaying a prepare must not allocate again.
        self.exec("DELETE FROM research_packet_reservations WHERE id=?1 AND prepare_key IS NULL", [id])?;
        Ok(())
    }

    pub fn packet_submission(&mut self, project: &str, packet: &str, submission: &str) -> MiniResult<Option<PacketRevision>> {
        self.one(&format!("SELECT {PACKET_COLS} FROM research_packet_revisions WHERE project_id=?1 AND packet_id=?2 AND submission_id=?3"),
            params![project, packet, submission], packet_revision_row)
    }

    pub fn snapshot_payload_bytes(&mut self, org_id: &str) -> MiniResult<u64> {
        let bytes: Option<i64> = self.one(
            "SELECT COALESCE(SUM(length(CAST(content AS BLOB))), 0) FROM snapshots WHERE org_id = ?1",
            [org_id], |r| r.get(0),
        )?;
        Ok(bytes.unwrap_or(0).max(0) as u64)
    }
    pub fn insert_snapshot(&mut self, s: &SnapshotRow) -> MiniResult<()> {
        // Every publishing route writes here in the same immediate transaction as its other records.
        snapshot_storage_room(self, &s.org_id, s.content.len() as u64)?;
        self.exec(
            &format!("INSERT INTO snapshots({SNAP_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)"),
            params![
                s.id, s.org_id, s.token_hash, s.title, s.kind, s.content, s.visibility, s.workspace_id, s.project_id,
                s.created_by, s.created_at, s.expires_at, s.revoked_at, s.revoked_by, s.pinned_at, s.pinned_by,
                s.revision, s.updated_at, s.updated_by
            ],
        )?;
        Ok(())
    }
    pub fn snapshot_by_id(&mut self, id: &str) -> MiniResult<Option<SnapshotRow>> {
        self.one(
            &format!("SELECT {SNAP_COLS} FROM snapshots WHERE id = ?1"),
            [id],
            snap_row,
        )
    }
    pub fn snapshot_lifecycle_dates(&mut self, id: &str) -> MiniResult<Option<(i64, Option<i64>)>> {
        self.one(
            "SELECT expires_at,revoked_at FROM snapshots WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    pub fn snapshot_by_token_hash(&mut self, token_hash: &str) -> MiniResult<Option<SnapshotRow>> {
        self.one(
            &format!("SELECT {SNAP_COLS} FROM snapshots WHERE token_hash = ?1"),
            [token_hash],
            snap_row,
        )
    }
    /// What an org shared, newest first, each without its content (`content` is empty) and with how many bytes that has: a list
    /// says how large they are and never what is in them, and one alone can be half a megabyte.
    pub fn snapshots_for_org(&mut self, org_id: &str) -> MiniResult<Vec<(SnapshotRow, usize)>> {
        self.many(
            &format!(
                "SELECT {}, octet_length(content) FROM snapshots WHERE org_id = ?1 ORDER BY created_at DESC, id DESC",
                SNAP_COLS.replace("content", "'' AS content")
            ),
            [org_id],
            |r| Ok((snap_row(r)?, r.get::<_, i64>(19)? as usize)),
        )
    }
    pub fn task_edit_proposals(&mut self, org: &str, project: &str, task: &str, base: &str, now: i64) -> MiniResult<Vec<SnapshotRow>> {
        self.many(
            &format!("SELECT {SNAP_COLS} FROM snapshots WHERE org_id=?1 AND project_id=?2
                AND visibility='org' AND kind=?6 AND revoked_at IS NULL AND expires_at>?5
                AND CASE WHEN json_valid(content) THEN json_extract(content, '$.taskId')=?3
                    AND json_extract(content, '$.baseRevision')=?4 ELSE 0 END
                ORDER BY created_at DESC, id DESC LIMIT 50"),
            params![org, project, task, base, now, crate::service::snapshots::TASK_PROPOSAL_KIND],
            snap_row,
        )
    }
    pub fn snapshots_for_project_search(&mut self, org_id: &str, project_id: &str) -> MiniResult<Vec<SnapshotRow>> {
        self.many(
            &format!(
                "SELECT {SNAP_COLS} FROM snapshots WHERE org_id = ?1 AND project_id = ?2 AND visibility = 'org' \
                 AND kind IN ('note', 'report') AND revoked_at IS NULL ORDER BY created_at DESC, id DESC"
            ),
            [org_id, project_id],
            snap_row,
        )
    }
    pub fn update_page(&mut self, id: &str, from: i64, title: &str, content: &str, expires_at: i64, at: i64, by: &str) -> MiniResult<bool> {
        let was: Option<(String, i64)> =
            self.one("SELECT org_id, length(CAST(content AS BLOB)) FROM snapshots WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let Some((org, bytes)) = was else { return Ok(false) };
        snapshot_storage_room(self, &org, (content.len() as u64).saturating_sub(bytes.max(0) as u64))?;
        Ok(self.exec(
            "UPDATE snapshots SET title = ?3, content = ?4, expires_at = ?5, updated_at = ?6, updated_by = ?7, revision = revision + 1
             WHERE id = ?1 AND revision = ?2 AND kind = 'page' AND revoked_at IS NULL",
            params![id, from, title, content, expires_at, at, by],
        )? > 0)
    }
    pub fn revoke_snapshot(&mut self, id: &str, at: i64, by: &str) -> MiniResult<bool> {
        Ok(self.exec("UPDATE snapshots SET revoked_at = ?2, revoked_by = ?3 WHERE id = ?1 AND revoked_at IS NULL", params![id, at, by])? > 0)
    }
    /// Ends everything shared from a project that is about to be deleted.
    pub fn revoke_snapshots_of_project(&mut self, project: &str, at: i64, by: &str) -> MiniResult<u64> {
        self.exec("UPDATE snapshots SET revoked_at = ?2, revoked_by = ?3 WHERE project_id = ?1 AND revoked_at IS NULL", params![project, at, by])
    }
    /// Ends everything shared from a workspace that is about to be deleted, its projects included.
    pub fn revoke_snapshots_of_workspace(&mut self, workspace: &str, at: i64, by: &str) -> MiniResult<u64> {
        self.exec(
            "UPDATE snapshots SET revoked_at = ?2, revoked_by = ?3 WHERE revoked_at IS NULL \
             AND ((project_id IS NULL AND workspace_id = ?1) OR project_id IN (SELECT id FROM projects WHERE workspace_id = ?1))",
            params![workspace, at, by],
        )
    }
    pub fn set_snapshot_pin(&mut self, id: &str, pin: Option<(i64, &str)>) -> MiniResult<bool> {
        let (at, by) = pin.map_or((None, None), |(at, by)| (Some(at), Some(by)));
        Ok(self.exec("UPDATE snapshots SET pinned_at = ?2, pinned_by = ?3 WHERE id = ?1", params![id, at, by])? > 0)
    }
    pub fn delete_expired_snapshots(&mut self, before: i64) -> MiniResult<u64> {
        self.exec("DELETE FROM snapshots WHERE expires_at < ?1", [before])
    }
    pub fn snapshots_expired_before(&mut self, before: i64) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM snapshots WHERE expires_at < ?1 LIMIT 1", [before], |_| Ok(()))?.is_some())
    }

    pub fn insert_handoff_preparation(&mut self, p: &HandoffPreparation) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO handoff_preparations ({PREPARATION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)"),
            params![p.id, p.handoff_id, p.request_id, p.instruction, p.prepared_at, p.canceled_at, p.dispatch_id, p.started_at, p.finished_at, p.output])?;
        Ok(())
    }

    pub fn handoff_preparation(&mut self, handoff: &str) -> MiniResult<Option<HandoffPreparation>> {
        self.one(&format!("SELECT {PREPARATION_COLS} FROM handoff_preparations WHERE handoff_id=?1 AND canceled_at IS NULL"),
            [handoff], handoff_preparation_row)
    }

    pub fn handoff_preparation_by_request(&mut self, handoff: &str, request: &str) -> MiniResult<Option<HandoffPreparation>> {
        self.one(&format!("SELECT {PREPARATION_COLS} FROM handoff_preparations WHERE handoff_id=?1 AND request_id=?2"),
            params![handoff, request], handoff_preparation_row)
    }

    pub fn closed_handoff_attempt(&mut self, handoff: &str, id: Option<&str>) -> MiniResult<Option<HandoffPreparation>> {
        let closed = "handoff_id=?1 AND canceled_at IS NOT NULL AND dispatch_id IS NOT NULL AND started_at IS NOT NULL AND finished_at IS NULL";
        match id {
            Some(id) => self.one(&format!("SELECT {PREPARATION_COLS} FROM handoff_preparations WHERE {closed} AND id=?2"),
                params![handoff, id], handoff_preparation_row),
            // One live preparation is allowed at a time, so row insertion orders successive closures even if the clock changes.
            None => self.one(&format!("SELECT {PREPARATION_COLS} FROM handoff_preparations WHERE {closed} ORDER BY rowid DESC LIMIT 1"),
                [handoff], handoff_preparation_row),
        }
    }

    pub fn close_handoff_attempt(&mut self, handoff: &str, id: &str, at: i64) -> MiniResult<bool> {
        // Release the live slot but retain dispatch and request identity. The same canceled_at fence excludes late results.
        Ok(self.exec("UPDATE handoff_preparations SET canceled_at=?3, instruction='' WHERE handoff_id=?1 AND id=?2
            AND canceled_at IS NULL AND dispatch_id IS NOT NULL AND started_at IS NOT NULL AND finished_at IS NULL",
            params![handoff, id, at])? == 1)
    }

    pub fn cancel_handoff_preparation(&mut self, handoff: &str, id: &str, now: i64) -> MiniResult<bool> {
        // Keep the request identity as a tombstone, but no longer retain the canceled instruction.
        Ok(self.exec("UPDATE handoff_preparations SET canceled_at=?3, instruction='' WHERE handoff_id=?1 AND id=?2 AND canceled_at IS NULL AND dispatch_id IS NULL",
            params![handoff, id, now])? == 1)
    }

    pub fn start_handoff_preparation(&mut self, handoff: &str, id: &str, dispatch: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec("UPDATE handoff_preparations SET dispatch_id=?3, started_at=?4
            WHERE handoff_id=?1 AND id=?2 AND canceled_at IS NULL AND dispatch_id IS NULL",
            params![handoff, id, dispatch, at])? == 1)
    }

    pub fn finish_handoff_preparation(&mut self, handoff: &str, id: &str, dispatch: &str, output: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec("UPDATE handoff_preparations SET output=?4, finished_at=?5
            WHERE handoff_id=?1 AND id=?2 AND dispatch_id=?3 AND canceled_at IS NULL AND finished_at IS NULL",
            params![handoff, id, dispatch, output, at])? == 1)
    }

    pub fn insert_handoff(&mut self, h: &HandoffRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO run_handoffs({HANDOFF_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)"),
            params![
                h.id, h.org_id, h.project_id, h.run_id, h.from_user_id, h.to_user_id, h.status.as_str(), h.version, h.title,
                h.summary, js(&h.completed_steps), js(&h.evidence), js(&h.decision), js(&h.next_steps), h.choice,
                h.continue_step, h.reason, h.created_at, h.expires_at, h.decided_at, h.decided_by
            ],
        )?;
        Ok(())
    }
    pub fn handoff_by_id(&mut self, id: &str) -> MiniResult<Option<HandoffRow>> {
        self.one(&format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE id = ?1"), [id], handoff_row)
    }
    pub fn open_handoff_for_run(&mut self, from_user_id: &str, run_id: &str) -> MiniResult<Option<HandoffRow>> {
        self.one(
            &format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE from_user_id = ?1 AND run_id = ?2 AND status = 'offered'"),
            [from_user_id, run_id],
            handoff_row,
        )
    }
    pub fn handoffs_sent(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<HandoffRow>> {
        self.many(
            &format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE org_id = ?1 AND from_user_id = ?2 ORDER BY created_at DESC, id DESC"),
            [org_id, user_id],
            handoff_row,
        )
    }
    pub fn handoffs_received(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<HandoffRow>> {
        self.many(
            &format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE org_id = ?1 AND to_user_id = ?2 ORDER BY created_at DESC, id DESC"),
            [org_id, user_id],
            handoff_row,
        )
    }
    pub fn decide_handoff(&mut self, d: &HandoffDecision) -> MiniResult<bool> {
        let changed = self.exec(
            "UPDATE run_handoffs SET status = ?3, version = version + 1, decided_at = ?4, decided_by = ?5, choice = ?6, \
             continue_step = ?7, reason = ?8 WHERE id = ?1 AND version = ?2 AND status = 'offered'",
            params![d.id, d.expected_version, d.status.as_str(), d.decided_at, d.decided_by, d.choice, d.continue_step, d.reason],
        )?;
        Ok(changed > 0)
    }
    pub fn expire_handoffs(&mut self, now: i64) -> MiniResult<Vec<HandoffRow>> {
        let due: Vec<String> = self.many(
            "SELECT id FROM run_handoffs WHERE status = 'offered' AND expires_at <= ?1 ORDER BY expires_at, id",
            [now],
            |r| r.get(0),
        )?;
        let mut expired = Vec::with_capacity(due.len());
        for id in due {
            let changed = self.exec(
                "UPDATE run_handoffs SET status = 'expired', version = version + 1, decided_at = ?2 WHERE id = ?1 AND status = 'offered'",
                params![id, now],
            )?;
            if changed > 0 {
                expired.extend(self.handoff_by_id(&id)?);
            }
        }
        Ok(expired)
    }

    pub fn latest_service_transfer(&mut self, service: &str) -> MiniResult<Option<ServiceTransfer>> {
        self.one(&format!("SELECT {TRANSFER_COLS} FROM agent_service_transfers WHERE service_id=?1 ORDER BY created_at DESC,rowid DESC LIMIT 1"),
            [service], service_transfer)
    }
    pub fn service_transfer(&mut self, id: &str) -> MiniResult<Option<ServiceTransfer>> {
        self.one(&format!("SELECT {TRANSFER_COLS} FROM agent_service_transfers WHERE id=?1"), [id], service_transfer)
    }
    pub fn insert_service_transfer(&mut self, row: &ServiceTransfer) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO agent_service_transfers({TRANSFER_COLS},created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)"),
            params![row.id,row.service,row.workspace,row.proposer,row.nominee,row.revision,row.state,row.accepted_revision,mini_contract::now_ms()])?;
        Ok(())
    }
    pub fn settle_service_transfer(&mut self, row: &ServiceTransfer) -> MiniResult<bool> {
        Ok(self.exec("UPDATE agent_service_transfers SET state=?2, accepted_revision=?3 WHERE id=?1 AND state='offered'",
            params![row.id,row.state,row.accepted_revision])? == 1)
    }
    pub fn insert_service_revision(&mut self, r: &ServiceRevision) -> MiniResult<()> {
        let spec = serde_json::to_string(&r.spec).map_err(|_| MiniError::internal("Could not encode service listing."))?;
        self.exec(&format!("INSERT INTO agent_service_revisions({SERVICE_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)"),
            params![r.id,r.revision,r.org_id,r.workspace_id,r.owner_id,spec,r.retired,r.created_at])?;
        Ok(())
    }
    pub fn link_work_order_service(&mut self, order: &str, id: &str, revision: i64) -> MiniResult<()> {
        self.exec("INSERT INTO work_order_services(work_order_id,service_id,service_revision) VALUES (?1,?2,?3)",
            params![order, id, revision])?;
        Ok(())
    }
    pub fn work_order_service(&mut self, order: &str) -> MiniResult<Option<ServiceRevision>> {
        self.one(&format!("SELECT {SERVICE_COLS} FROM agent_service_revisions
            WHERE (id,revision)=(SELECT service_id,service_revision FROM work_order_services WHERE work_order_id=?1)"),
            [order], service_revision)
    }
    pub fn latest_service(&mut self, id: &str) -> MiniResult<Option<ServiceRevision>> {
        self.one(&format!("SELECT {SERVICE_COLS} FROM agent_service_revisions WHERE id=?1 ORDER BY revision DESC LIMIT 1"), [id], service_revision)
    }
    pub fn fixture_rehearsal_receipt(&mut self, project: &str, actor: &str, request: &str)
        -> MiniResult<Option<crate::service::playbooks::fixture_rehearsal::Receipt>> {
        self.one("SELECT workspace_id,request_fingerprint,result_json FROM p66_fixture_rehearsal_receipts
            WHERE project_id=?1 AND actor_user_id=?2 AND request_id=?3",
            params![project, actor, request], |r| Ok(crate::service::playbooks::fixture_rehearsal::Receipt {
                workspace_id: r.get(0)?, fingerprint: r.get(1)?, result: json_col(r, 2)?,
            }))
    }

    pub fn insert_fixture_rehearsal_receipt(&mut self, project: &str, actor: &str, request: &str,
        receipt: &crate::service::playbooks::fixture_rehearsal::Receipt) -> MiniResult<()> {
        self.exec("INSERT INTO p66_fixture_rehearsal_receipts(project_id,actor_user_id,request_id,workspace_id,request_fingerprint,result_json)
            VALUES(?1,?2,?3,?4,?5,?6)", params![project, actor, request, receipt.workspace_id, receipt.fingerprint, receipt.result.to_string()])?;
        Ok(())
    }

    pub fn goal_proposal_order_options(&mut self, org: &str, workspace: &str, destinations: &[String], after: &str, limit: usize)
        -> MiniResult<Vec<crate::service::portfolio::goal_change::OrderOption>> {
        self.many("SELECT o.id,o.to_workspace_id,w.name,substr(o.objective,1,100),o.status
            FROM work_orders o JOIN workspaces w ON w.id=o.to_workspace_id
            WHERE o.from_workspace_id=?1 AND o.org_id=?2 AND w.org_id=?2 AND o.id>?3
                AND o.to_workspace_id IN (SELECT value FROM json_each(?4))
            ORDER BY o.id LIMIT ?5",
            params![workspace, org, after, js(&destinations), limit as i64], |r| {
                Ok(crate::service::portfolio::goal_change::OrderOption {
                    id:r.get(0)?, to:r.get(1)?, recipient_name:r.get(2)?, objective_excerpt:r.get(3)?, status:r.get(4)?,
                })
            })
    }

    pub fn partner_order_draft(&mut self, org: &str, author: &str, request: &str) -> MiniResult<Option<crate::federation::partner_orders::Draft>> {
        use crate::federation::partner_orders::{Draft, ProposalIn};
        self.one("SELECT org_id, author_id, request_id, review_digest, recipient, objective, acceptance_condition, saved_at, discarded_at
                  FROM p69_partner_order_drafts WHERE org_id=?1 AND author_id=?2 AND request_id=?3",
            params![org,author,request], |r| Ok(Draft {
                org:r.get(0)?, author:r.get(1)?, request:r.get(2)?, digest:r.get(3)?,
                proposal:ProposalIn { recipient:r.get(4)?, objective:r.get(5)?, acceptance_condition:r.get(6)? },
                saved_at:r.get(7)?, discarded_at:r.get(8)?,
            }))
    }

    pub fn insert_partner_order_draft(&mut self, row: &crate::federation::partner_orders::Draft) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_order_drafts
                (org_id,author_id,request_id,review_digest,recipient,objective,acceptance_condition,saved_at)
                VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![row.org,row.author,row.request,row.digest,row.proposal.recipient,row.proposal.objective,row.proposal.acceptance_condition,row.saved_at])?;
        Ok(())
    }

    pub fn discard_partner_order_draft(&mut self, org: &str, author: &str, request: &str, now: i64) -> MiniResult<()> {
        // Keep only the scoped request identity and timestamps so a delayed save cannot restore the draft.
        self.exec("UPDATE p69_partner_order_drafts
            SET discarded_at=?4, review_digest='', recipient='', objective='', acceptance_condition=''
            WHERE org_id=?1 AND author_id=?2 AND request_id=?3 AND discarded_at IS NULL",
            params![org,author,request,now])?;
        Ok(())
    }

    pub fn partner_order_draft_page(&mut self, org: &str, author: &str, before_at: i64, before_request: &str, limit: usize)
        -> MiniResult<Vec<crate::federation::partner_orders::DraftSummary>> {
        use crate::federation::partner_orders::DraftSummary;
        self.many("SELECT d.request_id, d.recipient, d.saved_at FROM p69_partner_order_drafts d
            WHERE d.org_id=?1 AND d.author_id=?2 AND d.discarded_at IS NULL AND (d.saved_at,d.request_id)<(?3,?4)
              AND NOT EXISTS (SELECT 1 FROM p69_partner_proposals p WHERE p.org_id=d.org_id AND p.author_id=d.author_id AND p.request_id=d.request_id)
            ORDER BY d.saved_at DESC, d.request_id DESC LIMIT ?5",
            params![org,author,before_at,before_request,limit as i64], |r|
                Ok(DraftSummary { request_id:r.get(0)?, recipient:r.get(1)?, saved_at:r.get(2)? }))
    }

    pub fn partner_order_proposal(&mut self, org: &str, author: &str, request: &str) -> MiniResult<Option<crate::federation::partner_orders::ProposalReceipt>> {
        use crate::federation::partner_orders::ProposalReceipt;
        self.one("SELECT org_id, author_id, request_id, send_digest, message_id, created_at, final_delivery
            FROM p69_partner_proposals WHERE org_id=?1 AND author_id=?2 AND request_id=?3",
            params![org,author,request], |r| Ok(ProposalReceipt {
              org:r.get(0)?, author:r.get(1)?, request:r.get(2)?, binding:r.get(3)?, message:r.get(4)?, created_at:r.get(5)?, final_delivery:r.get(6)?,
            }))
    }

    pub fn partner_order_proposal_by_message(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::ProposalReceipt>> {
        use crate::federation::partner_orders::ProposalReceipt;
        self.one("SELECT org_id, author_id, request_id, send_digest, message_id, created_at, final_delivery
            FROM p69_partner_proposals WHERE message_id=?1", [message], |r| Ok(ProposalReceipt {
                org:r.get(0)?, author:r.get(1)?, request:r.get(2)?, binding:r.get(3)?, message:r.get(4)?, created_at:r.get(5)?, final_delivery:r.get(6)?,
            }))
    }

    pub fn insert_partner_order_proposal(&mut self, r: &crate::federation::partner_orders::ProposalReceipt) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_proposals (org_id,author_id,request_id,send_digest,message_id,created_at) VALUES(?1,?2,?3,?4,?5,?6)",
            params![r.org,r.author,r.request,r.binding,r.message,r.created_at])?;
        Ok(())
    }

    pub fn record_partner_proposal_delivery(&mut self, message: &str, result: &str) -> MiniResult<()> {
        self.exec("UPDATE p69_partner_proposals SET final_delivery=?2 WHERE message_id=?1 AND final_delivery IS NULL", params![message,result])?;
        Ok(())
    }

    pub fn partner_proposal_acceptance(&mut self, message: &str) -> MiniResult<Option<(String, i64)>> {
        self.one("SELECT review_digest, accepted_at FROM p69_partner_proposal_acceptance WHERE message_id=?1",
            [message], |r| Ok((r.get(0)?,r.get(1)?)))
    }

    pub fn insert_partner_proposal_acceptance(&mut self, message: &str, digest: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_proposal_acceptance(message_id, review_digest, accepted_at) VALUES(?1,?2,?3)",
            params![message,digest,at])?;
        Ok(())
    }

    pub fn partner_proposal_counter(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::CounterRecord>> {
        use crate::federation::partner_orders::CounterRecord;
        self.one("SELECT base_digest, counter_digest, objective, acceptance_condition, proposed_at
            FROM p69_partner_proposal_counters WHERE message_id=?1", [message], |r| Ok(CounterRecord {
                base_digest:r.get(0)?, digest:r.get(1)?, objective:r.get(2)?, acceptance_condition:r.get(3)?, proposed_at:r.get(4)?,
            }))
    }

    pub fn insert_partner_proposal_counter(&mut self, message: &str, row: &crate::federation::partner_orders::CounterRecord) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_proposal_counters
            (message_id,base_digest,counter_digest,objective,acceptance_condition,proposed_at) VALUES(?1,?2,?3,?4,?5,?6)",
            params![message,row.base_digest,row.digest,row.objective,row.acceptance_condition,row.proposed_at])?;
        Ok(())
    }

    pub fn partner_result_replacement(&mut self, message: &str, previous: &str)
        -> MiniResult<Option<crate::federation::partner_orders::result::Replacement>> {
        use crate::federation::partner_orders::result::Replacement;
        self.one("SELECT r.share_id,r.result_digest,r.review_digest,r.saved_at,p.published_at
            FROM p126_private_partner_result_replacements r LEFT JOIN p126_published_partner_result_replacements p
            USING(message_id, previous_result_digest) WHERE r.message_id=?1 AND r.previous_result_digest=?2",
            [message, previous], |r| Ok(Replacement {
                share_id:r.get(0)?, result_digest:r.get(1)?, review_digest:r.get(2)?, saved_at:r.get(3)?, published_at:r.get(4)?,
            }))
    }

    pub fn insert_partner_result_replacement(&mut self, message: &str, previous: &str, row: &crate::federation::partner_orders::result::Replacement)
        -> MiniResult<()> {
        self.exec("INSERT INTO p126_private_partner_result_replacements
            (message_id,previous_result_digest,share_id,result_digest,review_digest,saved_at) VALUES(?1,?2,?3,?4,?5,?6)",
            params![message,previous,row.share_id,row.result_digest,row.review_digest,row.saved_at])?;
        Ok(())
    }

    pub fn partner_result_revision_approval(&mut self, message: &str, previous: &str) -> MiniResult<Option<(String, String, i64)>> {
        self.one("SELECT result_digest,recipient,accepted_at FROM p126_partner_result_revision_approvals
            WHERE message_id=?1 AND previous_result_digest=?2 AND version=2",
            params![message,previous], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
    }

    pub fn insert_partner_result_revision_approval(&mut self, message: &str, previous: &str, digest: &str, recipient: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO p126_partner_result_revision_approvals(message_id,previous_result_digest,version,result_digest,recipient,accepted_at)
            VALUES(?1,?2,2,?3,?4,?5)", params![message,previous,digest,recipient,at])?;
        Ok(())
    }

    pub fn publish_partner_result_replacement(&mut self, message: &str, previous: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO p126_published_partner_result_replacements(message_id,previous_result_digest,published_at)
            VALUES(?1,?2,?3)", params![message,previous,at])?;
        Ok(())
    }

    pub fn partner_result_change_request(&mut self, message: &str) -> MiniResult<Option<(String, String, i64)>> {
        self.one("SELECT result_digest,note,requested_at FROM p125_partner_result_change_requests WHERE message_id=?1",
            [message], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
    }

    pub fn insert_partner_result_change_request(&mut self, message: &str, digest: &str, note: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO p125_partner_result_change_requests(message_id,result_digest,note,requested_at) VALUES(?1,?2,?3,?4)",
            params![message,digest,note,at])?;
        Ok(())
    }

    pub fn partner_result_acceptance(&mut self, message: &str) -> MiniResult<Option<(String, i64)>> {
        self.one("SELECT result_digest,accepted_at FROM p69_partner_result_acceptance WHERE message_id=?1",
            [message], |r| Ok((r.get(0)?,r.get(1)?)))
    }

    pub fn insert_partner_result_acceptance(&mut self, message: &str, digest: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_result_acceptance(message_id,result_digest,accepted_at) VALUES(?1,?2,?3)",
            params![message,digest,at])?;
        Ok(())
    }

    pub fn partner_proposal_result(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::result::Attachment>> {
        use crate::federation::partner_orders::result::{AgreementKey, Attachment};
        self.one("SELECT agreement_revision,agreement_digest,share_id,result_digest,attached_at FROM p69_partner_proposal_results WHERE message_id=?1",
            [message], |r| Ok(Attachment {
                agreement: AgreementKey { revision:r.get(0)?, digest:r.get(1)? },
                share_id:r.get(2)?, result_digest:r.get(3)?, attached_at:r.get(4)?,
            }))
    }

    pub fn insert_partner_proposal_result(&mut self, message: &str, row: &crate::federation::partner_orders::result::Attachment) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_proposal_results(message_id,agreement_revision,agreement_digest,share_id,result_digest,attached_at) VALUES(?1,?2,?3,?4,?5,?6)",
            params![message,row.agreement.revision,row.agreement.digest,row.share_id,row.result_digest,row.attached_at])?;
        Ok(())
    }

    pub fn partner_proposal_withdrawal(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::Withdrawal>> {
        use crate::federation::partner_orders::Withdrawal;
        self.one("SELECT revision,digest,withdrawn_at FROM p69_partner_proposal_withdrawals WHERE message_id=?1",
            [message], |r| Ok(Withdrawal { revision:r.get(0)?, digest:r.get(1)?, withdrawn_at:r.get(2)? }))
    }

    pub fn insert_partner_proposal_withdrawal(&mut self, message: &str, row: &crate::federation::partner_orders::Withdrawal) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_proposal_withdrawals(message_id,revision,digest,withdrawn_at) VALUES(?1,?2,?3,?4)",
            params![message,row.revision,row.digest,row.withdrawn_at])?;
        Ok(())
    }

    pub fn partner_counter_decision(&mut self, message: &str) -> MiniResult<Option<crate::federation::partner_orders::CounterDecision>> {
        use crate::federation::partner_orders::CounterDecision;
        self.one("SELECT counter_digest, choice, decided_at FROM p69_partner_counter_decisions WHERE message_id=?1",
            [message], |r| Ok(CounterDecision { digest:r.get(0)?, choice:r.get(1)?, decided_at:r.get(2)? }))
    }

    pub fn insert_partner_counter_decision(&mut self, message: &str, row: &crate::federation::partner_orders::CounterDecision) -> MiniResult<()> {
        self.exec("INSERT INTO p69_partner_counter_decisions(message_id,counter_digest,choice,decided_at) VALUES(?1,?2,?3,?4)",
            params![message,row.digest,row.choice,row.decided_at])?;
        Ok(())
    }

    pub fn partner_order_proposal_page(&mut self, org: &str, author: &str, before_at: i64, before_request: &str, limit: usize)
        -> MiniResult<Vec<crate::federation::partner_orders::ProposalListRow>> {
        use crate::federation::partner_orders::{ProposalListRow, ProposalReceipt};
        self.many("SELECT p.org_id, p.author_id, p.request_id, p.send_digest, p.message_id, p.created_at, p.final_delivery, d.recipient
            FROM p69_partner_proposals p
            JOIN p69_partner_order_drafts d ON (d.org_id,d.author_id,d.request_id)=(p.org_id,p.author_id,p.request_id)
            WHERE p.org_id=?1 AND p.author_id=?2 AND (p.created_at,p.request_id)<(?3,?4)
            ORDER BY p.created_at DESC, p.request_id DESC LIMIT ?5",
            params![org,author,before_at,before_request,limit as i64], |r| Ok(ProposalListRow {
                receipt: ProposalReceipt { org:r.get(0)?, author:r.get(1)?, request:r.get(2)?, binding:r.get(3)?, message:r.get(4)?, created_at:r.get(5)?, final_delivery:r.get(6)? },
                recipient:r.get(7)?,
            }))
    }

    pub fn task_merge_receipt(&mut self, task: &str, actor: &str, request: &str) -> MiniResult<Option<crate::tasks::TaskMergeReceipt>> {
        self.one("SELECT task_id,actor_id,request_id,merge_revision,fingerprint,applied,recorded_at
                FROM p109_task_merge_receipts WHERE task_id=?1 AND actor_id=?2 AND request_id=?3",
            params![task,actor,request], |r| Ok(crate::tasks::TaskMergeReceipt {
                task_id:r.get(0)?, actor_id:r.get(1)?, request_id:r.get(2)?, merge_revision:r.get(3)?,
                fingerprint:r.get(4)?, applied:r.get(5)?, recorded_at:r.get(6)?,
            }))
    }

    pub fn insert_task_merge_receipt(&mut self, r: &crate::tasks::TaskMergeReceipt) -> MiniResult<()> {
        self.exec("INSERT INTO p109_task_merge_receipts(task_id,actor_id,request_id,merge_revision,fingerprint,applied,recorded_at)
                   VALUES(?1,?2,?3,?4,?5,?6,?7)",params![r.task_id,r.actor_id,r.request_id,r.merge_revision,r.fingerprint,r.applied,r.recorded_at])?;
        Ok(())
    }

    pub fn assigned_agent_admission(&mut self, task: &str, assignee: &str, operation: &str) -> MiniResult<Option<crate::tasks::AssignedAgentAdmission>> {
        self.one("SELECT id, task_id, assignee_id, reviewed_revision, operation_id, intent_digest, recorded_at
            FROM p110_assigned_agent_admissions WHERE task_id=?1 AND assignee_id=?2 AND operation_id=?3",
            params![task, assignee, operation], |r| Ok(crate::tasks::AssignedAgentAdmission {
                id:r.get(0)?, task_id:r.get(1)?, assignee_id:r.get(2)?, reviewed_revision:r.get(3)?, operation_id:r.get(4)?, intent_digest:r.get(5)?, recorded_at:r.get(6)?,
            }))
    }

    pub fn assigned_agent_review_admitted(&mut self, task: &str, revision: &str) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM p110_assigned_agent_admissions WHERE task_id=?1 AND reviewed_revision=?2",
            params![task, revision], |r| r.get::<_, i64>(0))?.is_some())
    }

    pub fn insert_assigned_agent_admission(&mut self, a: &crate::tasks::AssignedAgentAdmission) -> MiniResult<()> {
        self.exec("INSERT INTO p110_assigned_agent_admissions(id, task_id, assignee_id, reviewed_revision, operation_id, intent_digest, recorded_at)
            VALUES(?1,?2,?3,?4,?5,?6,?7)", params![a.id,a.task_id,a.assignee_id,a.reviewed_revision,a.operation_id,a.intent_digest,a.recorded_at])?;
        Ok(())
    }

    pub fn assigned_agent_result(&mut self, admission: &str) -> MiniResult<Option<crate::tasks::AssignedAgentResult>> {
        self.one("SELECT id, admission_id, output, digest, saved_at FROM p110_assigned_agent_plan_results WHERE admission_id=?1",
            [admission], |r| Ok(crate::tasks::AssignedAgentResult {
                id:r.get(0)?, admission_id:r.get(1)?, output:r.get(2)?, digest:r.get(3)?, saved_at:r.get(4)?,
            }))
    }

    pub fn insert_assigned_agent_result(&mut self, r: &crate::tasks::AssignedAgentResult) -> MiniResult<()> {
        self.exec("INSERT INTO p110_assigned_agent_plan_results(id,admission_id,output,digest,saved_at) VALUES(?1,?2,?3,?4,?5)",
            params![r.id,r.admission_id,r.output,r.digest,r.saved_at])?;
        Ok(())
    }

    pub fn assigned_agent_review_receipt(&mut self, admission: &str) -> MiniResult<Option<crate::tasks::AssignedAgentReviewReceipt>> {
        self.one("SELECT admission_id,result_id,reviewer_id,workflow_revision,review_column,preview_digest,recorded_at,request_digest,reviewed_task_revision
            FROM p110_assigned_agent_review_receipts WHERE admission_id=?1", [admission],
            |r| Ok(crate::tasks::AssignedAgentReviewReceipt {
                admission_id:r.get(0)?, result_id:r.get(1)?, reviewer_id:r.get(2)?, workflow_revision:r.get(3)?,
                review_column:r.get(4)?, preview_digest:r.get(5)?, recorded_at:r.get(6)?, request_digest:r.get(7)?,
                reviewed_task_revision:r.get(8)?,
            }))
    }

    pub fn insert_assigned_agent_review_receipt(&mut self, r: &crate::tasks::AssignedAgentReviewReceipt) -> MiniResult<()> {
        self.exec("INSERT INTO p110_assigned_agent_review_receipts
            (admission_id,result_id,reviewer_id,workflow_revision,review_column,preview_digest,recorded_at,request_digest,reviewed_task_revision)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![r.admission_id,r.result_id,r.reviewer_id,r.workflow_revision,r.review_column,r.preview_digest,r.recorded_at,r.request_digest,r.reviewed_task_revision])?;
        Ok(())
    }

    pub fn assigned_agent_plan_for_review(&mut self, task: &str, reviewer: &str, workflow: &str, revision: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentResult>> {
        self.one("SELECT p.id,p.admission_id,p.output,p.digest,p.saved_at FROM p110_assigned_agent_admissions a
            JOIN p110_assigned_agent_review_receipts r ON r.admission_id=a.id
            JOIN p110_assigned_agent_plan_results p ON p.admission_id=a.id AND p.id=r.result_id
            WHERE a.task_id=?1 AND r.reviewer_id=?2 AND r.workflow_revision=?3 AND r.reviewed_task_revision=?4
            ORDER BY r.recorded_at DESC,r.admission_id LIMIT 1", params![task,reviewer,workflow,revision],
            |r| Ok(crate::tasks::AssignedAgentResult {
                id:r.get(0)?, admission_id:r.get(1)?, output:r.get(2)?, digest:r.get(3)?, saved_at:r.get(4)?,
            }))
    }

    pub fn assigned_agent_plan_signoff(&mut self, task: &str, result: &str, reviewer: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentPlanSignoff>> {
        self.one("SELECT a.task_id,r.result_id,r.reviewer_id,p.digest,r.workflow_revision,r.reviewed_task_revision,s.recorded_at
            FROM p110_assigned_agent_plan_signoffs s
            JOIN p110_assigned_agent_review_receipts r ON r.result_id=s.result_id
            JOIN p110_assigned_agent_admissions a ON a.id=r.admission_id
            JOIN p110_assigned_agent_plan_results p ON p.id=r.result_id AND p.admission_id=a.id
            WHERE a.task_id=?1 AND r.result_id=?2 AND r.reviewer_id=?3", params![task,result,reviewer],
            |r| Ok(crate::tasks::AssignedAgentPlanSignoff {
                task_id:r.get(0)?, result_id:r.get(1)?, reviewer_id:r.get(2)?, plan_digest:r.get(3)?,
                workflow_revision:r.get(4)?, reviewed_revision:r.get(5)?, recorded_at:r.get(6)?,
            }))
    }

    pub fn insert_assigned_agent_plan_signoff(&mut self, result: &str, recorded_at: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p110_assigned_agent_plan_signoffs(result_id,recorded_at)
             SELECT ?1,?2 WHERE NOT EXISTS(SELECT 1 FROM p133_assigned_agent_plan_changes WHERE result_id=?1)",
            params![result,recorded_at],
        )? == 1)
    }

    pub fn assigned_agent_plan_changes(&mut self, task: &str, result: &str, actor: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentPlanChanges>> {
        self.one("SELECT a.task_id,r.result_id,r.reviewer_id,p.digest,r.workflow_revision,r.reviewed_task_revision,
                    c.recorded_at,c.feedback
            FROM p133_assigned_agent_plan_changes c
            JOIN p110_assigned_agent_review_receipts r ON r.result_id=c.result_id
            JOIN p110_assigned_agent_admissions a ON a.id=r.admission_id
            JOIN p110_assigned_agent_plan_results p ON p.id=r.result_id AND p.admission_id=a.id
            WHERE a.task_id=?1 AND r.result_id=?2 AND (r.reviewer_id=?3 OR a.assignee_id=?3)", params![task,result,actor],
            |r| Ok(crate::tasks::AssignedAgentPlanChanges {
                task_id:r.get(0)?, result_id:r.get(1)?, reviewer_id:r.get(2)?, plan_digest:r.get(3)?,
                workflow_revision:r.get(4)?, reviewed_revision:r.get(5)?, recorded_at:r.get(6)?, feedback:r.get(7)?,
            }))
    }

    pub fn assigned_agent_revision_decision(&mut self, task: &str, original: &str, draft: &str, actor: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentRevisionDecision>> {
        self.one(
            "SELECT a.task_id,d.original_result_id,d.id,d.digest,p.reviewer_id,p.workflow_revision,p.reviewed_revision,
                    v.decision,v.feedback,v.recorded_at
             FROM p133_assigned_agent_revision_decisions v
             JOIN p133_assigned_agent_revision_publications p ON p.draft_id=v.draft_id
             JOIN p133_assigned_agent_revision_drafts d ON d.id=p.draft_id
             JOIN p110_assigned_agent_admissions a ON a.id=d.admission_id
             WHERE a.task_id=?1 AND d.original_result_id=?2 AND d.id=?3
               AND (p.reviewer_id=?4 OR a.assignee_id=?4)",
            params![task,original,draft,actor],
            |r| Ok(crate::tasks::AssignedAgentRevisionDecision {
                task_id:r.get(0)?, original_result_id:r.get(1)?, draft_id:r.get(2)?, plan_digest:r.get(3)?,
                reviewer_id:r.get(4)?, workflow_revision:r.get(5)?, reviewed_revision:r.get(6)?,
                decision:r.get(7)?, feedback:r.get(8)?, recorded_at:r.get(9)?,
            }),
        )
    }

    pub fn insert_assigned_agent_revision_decision(&mut self, r: &crate::tasks::AssignedAgentRevisionDecision)
        -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p133_assigned_agent_revision_decisions(draft_id,decision,feedback,recorded_at)
             VALUES (?1,?2,?3,?4) ON CONFLICT(draft_id) DO NOTHING",
            params![r.draft_id,r.decision,r.feedback,r.recorded_at],
        )? == 1)
    }

    pub fn assigned_agent_revision_publication(&mut self, draft: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentRevisionPublication>> {
        self.one(
            "SELECT a.task_id,d.id,d.original_result_id,d.digest,p.reviewer_id,p.workflow_revision,
                    p.reviewed_revision,p.published_at,p.request_digest
             FROM p133_assigned_agent_revision_publications p
             JOIN p133_assigned_agent_revision_drafts d ON d.id=p.draft_id
             JOIN p110_assigned_agent_admissions a ON a.id=d.admission_id
             WHERE p.draft_id=?1",
            [draft],
            |r| Ok(crate::tasks::AssignedAgentRevisionPublication {
                task_id:r.get(0)?, draft_id:r.get(1)?, original_result_id:r.get(2)?, digest:r.get(3)?,
                reviewer_id:r.get(4)?, workflow_revision:r.get(5)?, reviewed_revision:r.get(6)?,
                published_at:r.get(7)?, request_digest:r.get(8)?,
            }),
        )
    }

    pub fn insert_assigned_agent_revision_publication(&mut self, r: &crate::tasks::AssignedAgentRevisionPublication)
        -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p133_assigned_agent_revision_publications(draft_id,reviewer_id,workflow_revision,
                reviewed_revision,published_at,request_digest) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(draft_id) DO NOTHING",
            params![r.draft_id,r.reviewer_id,r.workflow_revision,r.reviewed_revision,r.published_at,r.request_digest],
        )? == 1)
    }

    pub fn assigned_agent_revision_draft(&mut self, admission: &str) -> MiniResult<Option<crate::tasks::AssignedAgentRevisionDraft>> {
        self.one(
            "SELECT id,admission_id,original_result_id,output,digest,preview_digest,saved_at
             FROM p133_assigned_agent_revision_drafts WHERE admission_id=?1",
            [admission],
            |r| Ok(crate::tasks::AssignedAgentRevisionDraft {
                id:r.get(0)?, admission_id:r.get(1)?, original_result_id:r.get(2)?, output:r.get(3)?,
                digest:r.get(4)?, preview_digest:r.get(5)?, saved_at:r.get(6)?,
            }),
        )
    }

    pub fn insert_assigned_agent_revision_draft(&mut self, draft: &crate::tasks::AssignedAgentRevisionDraft) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p133_assigned_agent_revision_drafts(id,admission_id,original_result_id,output,digest,preview_digest,saved_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(admission_id) DO NOTHING",
            params![draft.id,draft.admission_id,draft.original_result_id,draft.output,draft.digest,draft.preview_digest,draft.saved_at],
        )? == 1)
    }

    pub fn assigned_plan_successor_draft(&mut self, admission: &str, parent: &str)
        -> MiniResult<Option<crate::tasks::AssignedPlanSuccessorDraft>> {
        self.one(
            "SELECT id,admission_id,original_result_id,parent_id,output,digest,preview_digest,request_digest,saved_at
             FROM p137_assigned_plan_successor_drafts WHERE admission_id=?1 AND parent_id=?2",
            params![admission,parent],
            |r| Ok(crate::tasks::AssignedPlanSuccessorDraft {
                id:r.get(0)?,admission_id:r.get(1)?,original_result_id:r.get(2)?,parent_id:r.get(3)?,
                output:r.get(4)?,digest:r.get(5)?,preview_digest:r.get(6)?,request_digest:r.get(7)?,saved_at:r.get(8)?,
            }),
        )
    }

    pub fn insert_assigned_plan_successor_draft(&mut self, d: &crate::tasks::AssignedPlanSuccessorDraft) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p137_assigned_plan_successor_drafts(id,admission_id,original_result_id,parent_id,output,digest,preview_digest,request_digest,saved_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(admission_id,parent_id) DO NOTHING",
            params![d.id,d.admission_id,d.original_result_id,d.parent_id,d.output,d.digest,d.preview_digest,d.request_digest,d.saved_at],
        )? == 1)
    }

    pub fn assigned_plan_successor_publication(&mut self, draft: &str) -> MiniResult<Option<crate::tasks::AssignedPlanSuccessorPublication>> {
        self.one(
            "SELECT a.task_id,d.original_result_id,d.parent_id,d.id,d.digest,p.reviewer_id,p.workflow_revision,
                    p.reviewed_revision,p.published_at,p.request_digest
             FROM p137_assigned_plan_successor_publications p
             JOIN p137_assigned_plan_successor_drafts d ON d.id=p.draft_id
             JOIN p110_assigned_agent_admissions a ON a.id=d.admission_id
             WHERE p.draft_id=?1",
            [draft],
            |r| Ok(crate::tasks::AssignedPlanSuccessorPublication {
                task_id:r.get(0)?,original_result_id:r.get(1)?,parent_id:r.get(2)?,draft_id:r.get(3)?,digest:r.get(4)?,
                reviewer_id:r.get(5)?,workflow_revision:r.get(6)?,reviewed_revision:r.get(7)?,published_at:r.get(8)?,request_digest:r.get(9)?,
            }),
        )
    }

    pub fn has_assigned_plan_published_child(&mut self, parent: &str) -> MiniResult<bool> {
        Ok(self.one(
            "SELECT 1 FROM p137_assigned_plan_successor_drafts d
             JOIN p137_assigned_plan_successor_publications p ON p.draft_id=d.id WHERE d.parent_id=?1 LIMIT 1",
            [parent], |r| r.get::<_,i32>(0),
        )?.is_some())
    }

    pub fn insert_assigned_plan_successor_publication(&mut self, p: &crate::tasks::AssignedPlanSuccessorPublication) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p137_assigned_plan_successor_publications(draft_id,reviewer_id,workflow_revision,reviewed_revision,published_at,request_digest)
             VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(draft_id) DO NOTHING",
            params![p.draft_id,p.reviewer_id,p.workflow_revision,p.reviewed_revision,p.published_at,p.request_digest],
        )? == 1)
    }

    pub fn assigned_plan_successor_decision(&mut self, task: &str, original: &str, parent: &str, child: &str, actor: &str)
        -> MiniResult<Option<crate::tasks::AssignedAgentRevisionDecision>> {
        self.one(
            "SELECT a.task_id,d.original_result_id,d.id,d.digest,p.reviewer_id,p.workflow_revision,p.reviewed_revision,
                    v.decision,v.feedback,v.recorded_at
             FROM p137_assigned_plan_successor_decisions v
             JOIN p137_assigned_plan_successor_publications p ON p.draft_id=v.draft_id
             JOIN p137_assigned_plan_successor_drafts d ON d.id=p.draft_id
             JOIN p110_assigned_agent_admissions a ON a.id=d.admission_id
             WHERE a.task_id=?1 AND d.original_result_id=?2 AND d.parent_id=?3 AND d.id=?4
               AND (p.reviewer_id=?5 OR a.assignee_id=?5)",
            params![task,original,parent,child,actor],
            |r| Ok(crate::tasks::AssignedAgentRevisionDecision {
                task_id:r.get(0)?,original_result_id:r.get(1)?,draft_id:r.get(2)?,plan_digest:r.get(3)?,
                reviewer_id:r.get(4)?,workflow_revision:r.get(5)?,reviewed_revision:r.get(6)?,
                decision:r.get(7)?,feedback:r.get(8)?,recorded_at:r.get(9)?,
            }),
        )
    }

    pub fn insert_assigned_plan_successor_decision(&mut self, r: &crate::tasks::AssignedAgentRevisionDecision) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p137_assigned_plan_successor_decisions(draft_id,decision,feedback,recorded_at)
             VALUES (?1,?2,?3,?4) ON CONFLICT(draft_id) DO NOTHING",
            params![r.draft_id,r.decision,r.feedback,r.recorded_at],
        )? == 1)
    }

    pub fn insert_assigned_agent_plan_changes(&mut self, result: &str, feedback: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT INTO p133_assigned_agent_plan_changes(result_id,feedback,recorded_at)
             SELECT ?1,?2,?3 WHERE NOT EXISTS(SELECT 1 FROM p110_assigned_agent_plan_signoffs WHERE result_id=?1)",
            params![result,feedback,at],
        )? == 1)
    }

    pub fn fixture_result_publication(&mut self, job: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::result::Publication>> {
        self.one("SELECT job_id,actor_id,request_id,review_binding,approval_revision,sum,observed_at,published_at FROM p107_fixture_result_publications WHERE job_id=?1",
            [job], |r| Ok(crate::service::p107_fixture_dispatch::result::Publication {
                job:r.get(0)?, actor:r.get(1)?, request:r.get(2)?, binding:r.get(3)?, approval_revision:r.get(4)?,
                sum:r.get(5)?, observed_at:r.get(6)?, published_at:r.get(7)?,
            }))
    }

    pub fn insert_fixture_result_publication(&mut self, p: &crate::service::p107_fixture_dispatch::result::Publication) -> MiniResult<()> {
        self.exec("INSERT INTO p107_fixture_result_publications(job_id,actor_id,request_id,review_binding,approval_revision,sum,observed_at,published_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![p.job,p.actor,p.request,p.binding,p.approval_revision,p.sum,p.observed_at,p.published_at])?;
        Ok(())
    }

    pub fn latest_fixture_review(&mut self, job: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::ReviewRevision>> {
        self.one(&format!("SELECT {FIXTURE_REVIEW_COLS} FROM p107_fixture_dispatch_review_revisions WHERE job_id=?1 ORDER BY revision DESC LIMIT 1"),
            [job], fixture_review_row)
    }

    pub fn latest_fixture_replacement_goal(&mut self, job: &str) -> MiniResult<Option<String>> {
        self.one("SELECT replacement_goal_review_id FROM p107_fixture_dispatch_review_revisions WHERE job_id=?1 AND replacement_goal_review_id IS NOT NULL ORDER BY revision DESC LIMIT 1",
            [job], |r| r.get(0))
    }

    pub fn fixture_review_request(&mut self, job: &str, actor: &str, request: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::ReviewRevision>> {
        self.one(&format!("SELECT {FIXTURE_REVIEW_COLS} FROM p107_fixture_dispatch_review_revisions WHERE job_id=?1 AND actor_id=?2 AND request_id=?3"),
            params![job,actor,request], fixture_review_row)
    }

    pub fn insert_fixture_review(&mut self, r: &crate::service::p107_fixture_dispatch::ReviewRevision) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO p107_fixture_dispatch_review_revisions({FIXTURE_REVIEW_COLS}) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)"),
            params![r.job,r.revision,r.actor,r.request,r.binding,r.contract_binding,r.recorded_at,r.replacement_goal_review_id])?;
        Ok(())
    }

    pub fn fixture_control_version(&mut self, job: &str) -> MiniResult<i64> {
        Ok(self.one("SELECT version FROM p107_fixture_dispatch_controls WHERE job_id=?1 ORDER BY version DESC LIMIT 1", [job], |r| r.get(0))?.unwrap_or(0))
    }

    pub fn fixture_control_request(&mut self, job: &str, actor: &str, request: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::Control>> {
        self.one("SELECT job_id,version,actor_id,request_id,action,binding,recorded_at FROM p107_fixture_dispatch_controls WHERE job_id=?1 AND actor_id=?2 AND request_id=?3",
            params![job,actor,request], |r| Ok(crate::service::p107_fixture_dispatch::Control {
                job:r.get(0)?, version:r.get(1)?, actor:r.get(2)?, request:r.get(3)?, action:r.get(4)?, binding:r.get(5)?, at:r.get(6)?,
            }))
    }

    pub fn insert_fixture_control(&mut self, c: &crate::service::p107_fixture_dispatch::Control) -> MiniResult<()> {
        self.exec("INSERT INTO p107_fixture_dispatch_controls(job_id,version,actor_id,request_id,action,binding,recorded_at) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![c.job,c.version,c.actor,c.request,c.action,c.binding,c.at])?;
        Ok(())
    }

    pub fn fixture_pool_policy_version(&mut self, pool: &str, team: &str) -> MiniResult<(i64, i64)> {
        let find = |this: &mut Self, scope| this.one(
            "SELECT version FROM p107_pool_policy_versions WHERE pool_id=?1 AND team_scope=?2",
            params![pool,scope], |r| r.get(0));
        Ok((find(self, "")?.unwrap_or(0), find(self, team)?.unwrap_or(0)))
    }

    pub fn fixture_dispatch_for_order(&mut self, order: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::Dispatch>> {
        self.one(&format!("SELECT {FIXTURE_DISPATCH_COLS} FROM p107_fixture_dispatches WHERE work_order_id=?1"), [order], fixture_dispatch_row)
    }

    pub fn fixture_dispatch_for_job(&mut self, job: &str) -> MiniResult<Option<crate::service::p107_fixture_dispatch::Dispatch>> {
        self.one(&format!("SELECT {FIXTURE_DISPATCH_COLS} FROM p107_fixture_dispatches WHERE job_id=?1"), [job], fixture_dispatch_row)
    }

    pub fn insert_fixture_dispatch(&mut self, d: &crate::service::p107_fixture_dispatch::Dispatch) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO p107_fixture_dispatches({FIXTURE_DISPATCH_COLS}) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)"),
            params![d.order,d.job,d.actor,d.request,d.fingerprint,d.binding,d.draft,d.queued_at])?;
        Ok(())
    }

    pub fn goal_hold_by_binding(&mut self, binding: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::holds::Hold>> {
        self.one(&format!("SELECT {GOAL_HOLD_COLS} FROM p67_goal_acceptance_holds WHERE binding=?1"), [binding], goal_hold_row)
    }

    pub fn last_released_goal_hold(&mut self, order: &str) -> MiniResult<Option<String>> {
        self.one("SELECT id FROM p67_goal_acceptance_holds WHERE work_order_id=?1 AND released_at IS NOT NULL
            ORDER BY released_at DESC, rowid DESC LIMIT 1", [order], |r| r.get(0))
    }

    pub fn active_goal_hold(&mut self, order: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::holds::Hold>> {
        self.one(&format!("SELECT {GOAL_HOLD_COLS} FROM p67_goal_acceptance_holds WHERE work_order_id=?1 AND released_at IS NULL"), [order], goal_hold_row)
    }

    pub fn goal_hold(&mut self, id: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::holds::Hold>> {
        self.one(&format!("SELECT {GOAL_HOLD_COLS} FROM p67_goal_acceptance_holds WHERE id=?1"), [id], goal_hold_row)
    }

    pub fn insert_goal_hold(&mut self, h: &crate::service::portfolio::goal_change::team_review::holds::Hold) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO p67_goal_acceptance_holds({GOAL_HOLD_COLS}) VALUES(?1,?2,?3,?4,?5,?6,?7)"),
            params![h.id,h.order,h.share,h.actor,h.binding,h.created_at,h.released_at])?;
        Ok(())
    }

    pub fn release_goal_hold(&mut self, id: &str, now: i64) -> MiniResult<()> {
        self.exec("UPDATE p67_goal_acceptance_holds SET released_at=?2 WHERE id=?1 AND released_at IS NULL", params![id,now])?;
        Ok(())
    }

    pub fn goal_team_decision(&mut self, share: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::Decision>> {
        self.one("SELECT actor_id,binding,choice,reason,decided_at FROM p67_goal_team_decisions WHERE share_id=?1",
            [share], |r| Ok(crate::service::portfolio::goal_change::team_review::Decision {
                actor:r.get(0)?, binding:r.get(1)?, choice:r.get(2)?, reason:r.get(3)?, decided_at:r.get(4)?,
            }))
    }

    pub fn insert_goal_team_decision(&mut self, share: &str, d: &crate::service::portfolio::goal_change::team_review::Decision) -> MiniResult<()> {
        self.exec("INSERT INTO p67_goal_team_decisions(share_id,actor_id,binding,choice,reason,decided_at) VALUES(?1,?2,?3,?4,?5,?6)",
            params![share,d.actor,d.binding,d.choice,d.reason,d.decided_at])?;
        Ok(())
    }

    pub fn goal_reviews_for_team(&mut self, recipient: &str, org: &str, after: &str, limit: usize)
        -> MiniResult<Vec<crate::service::portfolio::goal_change::team_review::Share>> {
        self.many(&format!("SELECT {GOAL_TEAM_REVIEW_COLS} FROM p67_goal_team_reviews
            WHERE recipient_workspace_id=?1 AND id>?2
              AND portfolio_id IN (SELECT id FROM portfolios WHERE org_id=?3) ORDER BY id LIMIT ?4"),
            params![recipient, after, org, limit as i64], goal_review_share_row)
    }

    pub fn goal_review_share(&mut self, id: &str) -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::Share>> {
        self.one(&format!("SELECT {GOAL_TEAM_REVIEW_COLS} FROM p67_goal_team_reviews WHERE id=?1"), [id], goal_review_share_row)
    }

    pub fn goal_review_share_for_team(&mut self, portfolio: &str, requestor: &str, revision: i64, recipient: &str)
        -> MiniResult<Option<crate::service::portfolio::goal_change::team_review::Share>> {
        self.one(&format!("SELECT {GOAL_TEAM_REVIEW_COLS} FROM p67_goal_team_reviews
            WHERE portfolio_id=?1 AND requester_workspace_id=?2 AND proposal_revision=?3 AND recipient_workspace_id=?4"),
            params![portfolio, requestor, revision, recipient], goal_review_share_row)
    }

    pub fn insert_goal_review_share(&mut self, s: &crate::service::portfolio::goal_change::team_review::Share) -> MiniResult<()> {
        self.exec(&format!("INSERT INTO p67_goal_team_reviews({GOAL_TEAM_REVIEW_COLS}) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)"),
            params![s.id,s.portfolio,s.requester,s.revision,s.recipient,s.binding,s.projection.to_string(),s.shared_at])?;
        Ok(())
    }

    pub fn latest_goal_proposal_revision(&mut self, portfolio: &str, workspace: &str) -> MiniResult<i64> {
        Ok(self.one("SELECT revision FROM p67_goal_proposals WHERE portfolio_id=?1 AND requesting_workspace_id=?2 ORDER BY revision DESC LIMIT 1",
            params![portfolio, workspace], |r| r.get(0))?.unwrap_or(0))
    }

    pub fn goal_proposal(&mut self, portfolio: &str, workspace: &str, revision: i64)
        -> MiniResult<Option<crate::service::portfolio::goal_change::Proposal>> {
        self.one("SELECT author_id,request_id,revision,fingerprint,proposal_json,created_at FROM p67_goal_proposals
            WHERE portfolio_id=?1 AND requesting_workspace_id=?2 AND revision=?3",
            params![portfolio, workspace, revision], goal_proposal_row)
    }

    pub fn goal_proposal_by_request(&mut self, portfolio: &str, workspace: &str, author: &str, request: &str)
        -> MiniResult<Option<crate::service::portfolio::goal_change::Proposal>> {
        self.one("SELECT author_id,request_id,revision,fingerprint,proposal_json,created_at FROM p67_goal_proposals
            WHERE portfolio_id=?1 AND requesting_workspace_id=?2 AND author_id=?3 AND request_id=?4",
            params![portfolio, workspace, author, request], goal_proposal_row)
    }

    pub fn insert_goal_proposal(&mut self, portfolio: &str, workspace: &str, proposal: &crate::service::portfolio::goal_change::Proposal)
        -> MiniResult<()> {
        self.exec("INSERT INTO p67_goal_proposals(portfolio_id,requesting_workspace_id,revision,author_id,request_id,fingerprint,proposal_json,created_at)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![portfolio, workspace, proposal.revision, proposal.author_id, proposal.request_id, proposal.fingerprint,
                proposal.body.to_string(), proposal.created_at])?;
        Ok(())
    }

    pub fn offered_shared_action_fixtures(&mut self, org: &str, viewer: &str, after_owner: &str, after_revision: i64, limit: usize)
        -> MiniResult<Vec<(String, String, i64)>> {
        self.many(
            "SELECT p.owner_workspace_id, w.name, p.revision
             FROM p66_shared_action_fixture_publications p JOIN workspaces w ON w.id=p.owner_workspace_id
             WHERE p.audience_workspace_id=?1 AND w.org_id=?2 AND p.retired=0
               AND (p.owner_workspace_id, p.revision) > (?3, ?4)
             ORDER BY p.owner_workspace_id, p.revision LIMIT ?5",
            params![viewer, org, after_owner, after_revision, limit as i64],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    }

    pub fn shared_action_fixture(&mut self, owner: &str, revision: i64) -> MiniResult<Option<crate::service::shared_action_fixture::Publication>> {
        let row: Option<(String, String, bool)> = self.tx.query_row(
            "SELECT audience_workspace_id, contract_json, retired FROM p66_shared_action_fixture_publications WHERE owner_workspace_id=?1 AND revision=?2",
            params![owner, revision], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ).optional().map_err(db_err)?;
        row.map(|(audience_workspace_id, contract, retired)| {
            let contract = serde_json::from_str(&contract).map_err(|_| MiniError::internal("Stored fixture contract is invalid."))?;
            Ok(crate::service::shared_action_fixture::Publication { audience_workspace_id, contract, retired })
        }).transpose()
    }

    pub fn insert_shared_action_fixture(&mut self, owner: &str, revision: i64, audience: &str, contract: &Value) -> MiniResult<()> {
        self.tx.execute(
            "INSERT INTO p66_shared_action_fixture_publications(owner_workspace_id, revision, audience_workspace_id, contract_json) VALUES(?1,?2,?3,?4)",
            params![owner, revision, audience, contract.to_string()],
        ).map_err(db_err)?;
        Ok(())
    }

    pub fn retire_shared_action_fixture(&mut self, owner: &str, revision: i64) -> MiniResult<()> {
        self.tx.execute(
            "UPDATE p66_shared_action_fixture_publications SET retired=1 WHERE owner_workspace_id=?1 AND revision=?2",
            params![owner, revision],
        ).map_err(db_err)?;
        Ok(())
    }

    pub fn service_directory(&mut self, org: &str, ws: &str, lead: bool) -> MiniResult<Vec<ServiceRevision>> {
        self.many(&format!("SELECT {SERVICE_COLS} FROM agent_service_revisions s WHERE org_id=?1
          AND NOT EXISTS (SELECT 1 FROM agent_service_revisions n WHERE n.id=s.id AND n.revision>s.revision)
          AND ((?3 AND workspace_id=?2) OR (NOT retired AND EXISTS(
            SELECT 1 FROM json_each(s.spec_json, '$.requesterWorkspaceIds') WHERE value=?2)))
          ORDER BY created_at DESC,id DESC LIMIT 100"), params![org,ws,lead], service_revision)
    }
    pub fn insert_service_rehearsal(&mut self, row: &p106_service_rehearsals::Publication) -> MiniResult<()> {
        p106_service_rehearsals::insert(self, row)
    }
    pub fn service_rehearsal(&mut self, id: &str) -> MiniResult<Option<p106_service_rehearsals::Publication>> {
        p106_service_rehearsals::get(self, id)
    }
    pub fn service_rehearsal_by_request(&mut self, service: &str, author: &str, request: &str)
        -> MiniResult<Option<p106_service_rehearsals::Publication>> {
        p106_service_rehearsals::by_request(self, service, author, request)
    }
    pub fn service_pilot_plan(&mut self, publication: &str) -> MiniResult<Option<(String, String, i64)>> {
        self.one("SELECT digest, snapshot_json, shared_at FROM service_pilot_plans WHERE publication_id=?1",
            params![publication], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
    }
    pub fn insert_service_pilot_plan(&mut self, publication: &str, digest: &str, snapshot: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO service_pilot_plans(publication_id,digest,snapshot_json,shared_at) VALUES (?1,?2,?3,?4)",
            params![publication, digest, snapshot, at])?;
        Ok(())
    }
    pub fn service_pilot_plan_decisions(&mut self, publication: &str) -> MiniResult<Vec<(String, String, i64)>> {
        self.many("SELECT role, choice, recorded_at FROM service_pilot_plan_decisions WHERE publication_id=?1 ORDER BY role",
            params![publication], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
    }
    pub fn insert_service_pilot_plan_decision(&mut self, publication: &str, role: &str, choice: &str, at: i64) -> MiniResult<()> {
        self.exec("INSERT INTO service_pilot_plan_decisions(publication_id,role,choice,recorded_at) VALUES (?1,?2,?3,?4)",
            params![publication, role, choice, at])?;
        Ok(())
    }
    pub fn service_rehearsal_decision(&mut self, id: &str) -> MiniResult<Option<(String, i64, Option<String>)>> {
        p106_service_rehearsals::decision(self, id)
    }
    pub fn insert_service_rehearsal_decision(&mut self, id: &str, action: &str, at: i64, feedback: Option<&str>) -> MiniResult<()> {
        p106_service_rehearsals::insert_decision(self, id, action, at, feedback)
    }
    pub fn service_rehearsal_summaries(
        &mut self, direction: p106_service_rehearsals::ReviewDirection, ws: &str, actor: &str,
        before_at: i64, before_id: &str, limit: i64,
    ) -> MiniResult<Vec<p106_service_rehearsals::ReviewSummary>> {
        p106_service_rehearsals::summaries(self, direction, ws, actor, before_at, before_id, limit)
    }
    pub fn insert_assignment_offer(&mut self, row: &AssignmentOffer) -> MiniResult<()> {
        self.exec("INSERT INTO work_order_assignment_offers(id,order_id,lead_id,nominee_id,request_id,review_binding,created_at,expires_at,state)
            VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![row.id,row.order,row.lead,row.nominee,row.request,row.review_binding,row.created_at,row.expires_at,row.state])?;
        Ok(())
    }
    pub fn assignment_offer(&mut self, order: &str, offer: &str) -> MiniResult<Option<AssignmentOffer>> {
        self.one(&format!("{ASSIGNMENT_OFFER_SELECT} WHERE order_id=?1 AND id=?2"), params![order,offer], assignment_offer_row)
    }
    pub fn assignment_offer_receipt(&mut self, order: &str, lead: &str, request: &str) -> MiniResult<Option<AssignmentOffer>> {
        self.one(&format!("{ASSIGNMENT_OFFER_SELECT} WHERE order_id=?1 AND lead_id=?2 AND request_id=?3"),
            params![order,lead,request], assignment_offer_row)
    }
    pub fn recent_assignment_offer(&mut self, order: &str, actor: &str, incoming: bool) -> MiniResult<Option<AssignmentOffer>> {
        let column = if incoming { "nominee_id" } else { "lead_id" };
        self.one(&format!("{ASSIGNMENT_OFFER_SELECT} WHERE order_id=?1 AND {column}=?2 ORDER BY created_at DESC, id DESC LIMIT 1"),
            params![order,actor], assignment_offer_row)
    }
    pub fn has_open_assignment_offer(&mut self, order: &str, now: i64) -> MiniResult<bool> {
        Ok(self.one("SELECT 1 FROM work_order_assignment_offers WHERE order_id=?1 AND state='offered' AND expires_at>?2 LIMIT 1",
            params![order,now], |_| Ok(()))?.is_some())
    }
    pub fn accept_assignment_offer(&mut self, order: &str, offer: &str, nominee: &str, now: i64) -> MiniResult<bool> {
        Ok(self.exec("UPDATE work_order_assignment_offers SET state='accepted'
            WHERE order_id=?1 AND id=?2 AND nominee_id=?3 AND state='offered' AND expires_at>?4",
            params![order,offer,nominee,now])? > 0)
    }
    pub fn dismiss_assignment_offer(&mut self, order: &str, offer: &str, state: &str, now: i64) -> MiniResult<bool> {
        Ok(self.exec("UPDATE work_order_assignment_offers SET state=?3 WHERE order_id=?1 AND id=?2
            AND state='offered' AND expires_at>?4 AND ?3 IN ('declined','withdrawn')",
            params![order,offer,state,now])? > 0)
    }
    pub fn insert_work_order(&mut self, w: &WorkOrderRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO work_orders({WORK_ORDER_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)"),
            params![
                w.id, w.org_id, w.from_workspace_id, w.to_workspace_id, w.requested_by, w.dedupe_key, w.objective,
                w.acceptance, js(&w.links), w.status.as_str(), w.decided_by, w.decided_at, w.owner_user_id, w.bot_id,
                w.result.as_ref().map(js), js(&w.history), w.created_at, w.updated_at
            ],
        )?;
        Ok(())
    }
    pub fn work_order_by_id(&mut self, id: &str) -> MiniResult<Option<WorkOrderRow>> {
        self.one(&format!("SELECT {WORK_ORDER_COLS} FROM work_orders WHERE id = ?1"), [id], work_order_row)
    }
    pub fn work_order_by_key(&mut self, from_workspace_id: &str, dedupe_key: &str) -> MiniResult<Option<WorkOrderRow>> {
        self.one(
            &format!("SELECT {WORK_ORDER_COLS} FROM work_orders WHERE from_workspace_id = ?1 AND dedupe_key = ?2"),
            [from_workspace_id, dedupe_key],
            work_order_row,
        )
    }
    pub fn work_orders_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<WorkOrderRow>> {
        self.many(
            &format!("SELECT {WORK_ORDER_COLS} FROM work_orders WHERE from_workspace_id = ?1 OR to_workspace_id = ?1 ORDER BY created_at DESC, id DESC"),
            [workspace_id],
            work_order_row,
        )
    }
    pub fn update_work_order(&mut self, w: &WorkOrderRow, was: WorkOrderStatus) -> MiniResult<bool> {
        Ok(self.exec(
            "UPDATE work_orders SET status = ?3, decided_by = ?4, decided_at = ?5, owner_user_id = ?6, bot_id = ?7, result_json = ?8, history_json = ?9, updated_at = ?10 WHERE id = ?1 AND status = ?2",
            params![
                w.id, was.as_str(), w.status.as_str(), w.decided_by, w.decided_at, w.owner_user_id, w.bot_id,
                w.result.as_ref().map(js), js(&w.history), w.updated_at
            ],
        )? > 0)
    }

    pub fn release_insert_record(&mut self, r: &crate::release_decision::RecordRow) -> MiniResult<()> {
        self.release_insert_record_sql(r)
    }
    pub fn release_record(&mut self, id: &str) -> MiniResult<Option<crate::release_decision::RecordRow>> {
        self.release_record_sql(id)
    }
    pub fn release_records_for_org(&mut self, org_id: &str) -> MiniResult<Vec<crate::release_decision::RecordRow>> {
        self.release_records_for_org_sql(org_id)
    }
    pub fn release_freeze(&mut self, id: &str, version: i64, outcome: &str, at: i64) -> MiniResult<bool> {
        self.release_freeze_sql(id, version, outcome, at)
    }
    pub fn release_insert_version(&mut self, v: &crate::release_decision::VersionRow) -> MiniResult<()> {
        self.release_insert_version_sql(v)
    }
    pub fn release_versions(&mut self, record_id: &str) -> MiniResult<Vec<crate::release_decision::VersionRow>> {
        self.release_versions_sql(record_id)
    }
    pub fn release_insert_action(&mut self, a: &crate::release_decision::ActionRow) -> MiniResult<()> {
        self.release_insert_action_sql(a)
    }
    pub fn release_actions(&mut self, record_id: &str) -> MiniResult<Vec<crate::release_decision::ActionRow>> {
        self.release_actions_sql(record_id)
    }

    pub fn kits_latest(&mut self, org_id: &str) -> MiniResult<Vec<KitRow>> {
        self.many(
            &format!(
                "SELECT {KIT_COLS} FROM kits k WHERE org_id = ?1 AND retracted_at IS NULL \
                 AND version = (SELECT MAX(version) FROM kits WHERE org_id = k.org_id AND name = k.name AND retracted_at IS NULL) \
                 ORDER BY name"
            ),
            [org_id],
            kit_row,
        )
    }
    pub fn kit_versions(&mut self, org_id: &str, name: &str) -> MiniResult<Vec<KitRow>> {
        self.many(
            &format!("SELECT {KIT_COLS} FROM kits WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL ORDER BY version DESC"),
            [org_id, name],
            kit_row,
        )
    }
    pub fn kit_max_version(&mut self, org_id: &str, name: &str) -> MiniResult<i64> {
        let rows = self.many("SELECT MAX(version) FROM kits WHERE org_id = ?1 AND name = ?2", [org_id, name], |r| {
            r.get::<_, Option<i64>>(0)
        })?;
        Ok(rows.into_iter().flatten().next().unwrap_or(0))
    }
    pub fn insert_kit(&mut self, k: &KitRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO kits(org_id, name, version, description, body, created_by, created_at, retracted_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,NULL)",
            params![k.org_id, k.name, k.version, k.description, k.body, k.created_by, k.created_at],
        )?;
        Ok(())
    }
    pub fn retract_kit(&mut self, org_id: &str, name: &str, at: i64) -> MiniResult<u64> {
        self.exec(
            "UPDATE kits SET retracted_at = ?3 WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL",
            params![org_id, name, at],
        )
    }
    pub fn joint_run(&mut self, org_id: &str, id: &str) -> MiniResult<Option<JointRunRow>> {
        Ok(self.many(&format!("SELECT {JOINT_RUN_COLS} FROM joint_runs WHERE org_id = ?1 AND id = ?2"), [org_id, id], joint_run_row)?.into_iter().next())
    }
    pub fn joint_runs_for_org(&mut self, org_id: &str) -> MiniResult<Vec<JointRunRow>> {
        self.many(&format!("SELECT {JOINT_RUN_COLS} FROM joint_runs WHERE org_id = ?1 ORDER BY created_at DESC, id"), [org_id], joint_run_row)
    }
    pub fn put_joint_run(&mut self, r: &JointRunRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO joint_runs(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(org_id, id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    pub fn boundary_release(&mut self, id: &str) -> MiniResult<Option<BoundaryReleaseRow>> {
        Ok(self.many(&format!("SELECT {BOUNDARY_RELEASE_COLS} FROM boundary_releases WHERE id = ?1"), [id], boundary_release_row)?.into_iter().next())
    }
    pub fn boundary_releases_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Vec<BoundaryReleaseRow>> {
        self.many(
            &format!("SELECT {BOUNDARY_RELEASE_COLS} FROM boundary_releases WHERE work_order_id = ?1 ORDER BY created_at DESC, id"),
            [work_order_id],
            boundary_release_row,
        )
    }
    pub fn put_boundary_release(&mut self, r: &BoundaryReleaseRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO boundary_releases(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    pub fn evidence_grant(&mut self, id: &str) -> MiniResult<Option<EvidenceGrantRow>> {
        Ok(self.many(&format!("SELECT {EVIDENCE_GRANT_COLS} FROM evidence_grants WHERE id = ?1"), [id], evidence_grant_row)?.into_iter().next())
    }
    pub fn evidence_grants_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Vec<EvidenceGrantRow>> {
        self.many(
            &format!("SELECT {EVIDENCE_GRANT_COLS} FROM evidence_grants WHERE work_order_id = ?1 ORDER BY created_at DESC, id DESC"),
            [work_order_id],
            evidence_grant_row,
        )
    }
    pub fn put_evidence_grant(&mut self, r: &EvidenceGrantRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO evidence_grants(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    pub fn deliverable_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Option<DeliverableRow>> {
        Ok(self
            .many(&format!("SELECT {DELIVERABLE_COLS} FROM deliverables WHERE work_order_id = ?1"), [work_order_id], deliverable_row)?
            .into_iter()
            .next())
    }
    pub fn put_deliverable(&mut self, r: &DeliverableRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO deliverables(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(work_order_id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    pub fn kit_names(&mut self, org_id: &str) -> MiniResult<Vec<String>> {
        self.many("SELECT DISTINCT name FROM kits WHERE org_id = ?1 AND retracted_at IS NULL", [org_id], |r| r.get(0))
    }
    pub fn skill_names(&mut self, org_id: &str) -> MiniResult<Vec<String>> {
        self.many(
            "SELECT DISTINCT name FROM skills WHERE org_id = ?1 AND retracted_at IS NULL",
            [org_id],
            |r| r.get(0),
        )
    }
    pub fn webhooks_for_org(&mut self, org_id: &str) -> MiniResult<Vec<WebhookRow>> {
        self.many("SELECT id,org_id,url,description,secret,events_json,enabled,created_by,created_at FROM org_webhooks WHERE org_id=?1 ORDER BY created_at,id",[org_id],webhook_row)
    }
    pub fn webhook_by_id(&mut self, org_id: &str, id: &str) -> MiniResult<Option<WebhookRow>> {
        self.one("SELECT id,org_id,url,description,secret,events_json,enabled,created_by,created_at FROM org_webhooks WHERE org_id=?1 AND id=?2",params![org_id,id],webhook_row)
    }
    pub fn insert_webhook(&mut self, w: &WebhookRow) -> MiniResult<()> {
        self.exec("INSERT INTO org_webhooks(id,org_id,url,description,secret,events_json,enabled,created_by,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![w.id,w.org_id,w.url,w.description,w.secret,js(&w.events),w.enabled as i64,w.created_by,w.created_at])?; Ok(())
    }
    pub fn update_webhook(&mut self, w: &WebhookRow) -> MiniResult<()> {
        self.exec("UPDATE org_webhooks SET url=?3,description=?4,secret=?5,events_json=?6,enabled=?7 WHERE org_id=?1 AND id=?2",params![w.org_id,w.id,w.url,w.description,w.secret,js(&w.events),w.enabled as i64])?; Ok(())
    }
    pub fn delete_webhook(&mut self, org_id: &str, id: &str) -> MiniResult<u64> { self.exec("DELETE FROM org_webhooks WHERE org_id=?1 AND id=?2",params![org_id,id]) }
    pub fn insert_webhook_delivery(&mut self, d: &WebhookDeliveryRow) -> MiniResult<()> {
        self.exec("INSERT INTO webhook_deliveries(id,webhook_id,org_id,event_action,payload_json,signature,status,attempts,last_error,created_at,delivered_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",params![d.id,d.webhook_id,d.org_id,d.event_action,js(&d.payload),d.signature,d.status,d.attempts,d.last_error,d.created_at,d.delivered_at])?; Ok(())
    }
    pub fn webhook_deliveries(&mut self, org_id: &str, webhook_id: &str, limit: i64) -> MiniResult<Vec<WebhookDeliveryRow>> {
        self.many("SELECT id,webhook_id,org_id,event_action,payload_json,signature,status,attempts,last_error,created_at,delivered_at FROM webhook_deliveries WHERE org_id=?1 AND webhook_id=?2 ORDER BY created_at DESC,id DESC LIMIT ?3",params![org_id,webhook_id,limit],webhook_delivery_row)
    }
    pub fn pending_webhook_deliveries(&mut self, org_id: &str, limit: i64) -> MiniResult<Vec<WebhookDeliveryRow>> {
        self.many("SELECT id,webhook_id,org_id,event_action,payload_json,signature,status,attempts,last_error,created_at,delivered_at FROM webhook_deliveries WHERE org_id=?1 AND status='pending' ORDER BY created_at,id LIMIT ?2",params![org_id,limit],webhook_delivery_row)
    }
    pub fn update_webhook_delivery(&mut self, d: &WebhookDeliveryRow) -> MiniResult<u64> {
        self.exec("UPDATE webhook_deliveries SET status=?3,attempts=?4,last_error=?5,delivered_at=?6 WHERE org_id=?1 AND id=?2",params![d.org_id,d.id,d.status,d.attempts,d.last_error,d.delivered_at])
    }
    pub fn access_reviews_for_org(&mut self, org_id: &str) -> MiniResult<Vec<AccessReviewRow>> {
        self.many("SELECT id,org_id,scope_kind,scope_id,title,status,due_at,created_by,created_at,closed_at FROM access_reviews WHERE org_id=?1 ORDER BY created_at DESC,id DESC",[org_id],access_review_row)
    }
    pub fn access_review_by_id(&mut self, id: &str) -> MiniResult<Option<AccessReviewRow>> {
        self.one("SELECT id,org_id,scope_kind,scope_id,title,status,due_at,created_by,created_at,closed_at FROM access_reviews WHERE id=?1",[id],access_review_row)
    }
    pub fn insert_access_review(&mut self, r: &AccessReviewRow) -> MiniResult<()> {
        self.exec("INSERT INTO access_reviews(id,org_id,scope_kind,scope_id,title,status,due_at,created_by,created_at,closed_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",params![r.id,r.org_id,r.scope_kind,r.scope_id,r.title,r.status,r.due_at,r.created_by,r.created_at,r.closed_at])?; Ok(())
    }
    pub fn close_access_review(&mut self, id: &str, at: i64) -> MiniResult<()> { self.exec("UPDATE access_reviews SET status='closed',closed_at=?2 WHERE id=?1 AND status='open'",params![id,at])?; Ok(()) }
    pub fn access_review_items(&mut self, review_id: &str) -> MiniResult<Vec<AccessReviewItemRow>> {
        self.many("SELECT review_id,user_id,role_snapshot,decision,reviewer_id,note,decided_at FROM access_review_items WHERE review_id=?1 ORDER BY user_id",[review_id],access_review_item_row)
    }
    pub fn insert_access_review_item(&mut self, i: &AccessReviewItemRow) -> MiniResult<()> {
        self.exec("INSERT INTO access_review_items(review_id,user_id,role_snapshot,decision,reviewer_id,note,decided_at) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![i.review_id,i.user_id,i.role_snapshot,i.decision,i.reviewer_id,i.note,i.decided_at])?; Ok(())
    }
    pub fn decide_access_review_item(&mut self, review_id: &str, user_id: &str, decision: &str, reviewer_id: &str, note: &str, at: i64) -> MiniResult<u64> {
        self.exec("UPDATE access_review_items SET decision=?3,reviewer_id=?4,note=?5,decided_at=?6 WHERE review_id=?1 AND user_id=?2",params![review_id,user_id,decision,reviewer_id,note,at])
    }
    pub fn insert_access_notice(&mut self, n: &AccessNotice) -> MiniResult<()> {
        self.exec("INSERT INTO access_notices(id,user_id,org_id,scope_kind,scope_id,scope_name,removed_by,via,at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![n.id,n.user_id,n.org_id,n.scope_kind,n.scope_id,n.scope_name,n.removed_by,n.via,n.at])?; Ok(())
    }
    pub fn access_notices_for_user(&mut self, user_id: &str) -> MiniResult<Vec<AccessNotice>> {
        self.many("SELECT id,user_id,org_id,scope_kind,scope_id,scope_name,removed_by,via,at FROM access_notices WHERE user_id=?1 ORDER BY at DESC,id DESC LIMIT 100",[user_id],access_notice_row)
    }
    pub fn delete_access_notice(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM access_notices WHERE id=?1",[id])?; Ok(())
    }
    pub fn scoped_skills_latest(&mut self, org_id: &str, scope_kind: &str, scope_id: &str) -> MiniResult<Vec<ScopedSkillRow>> {
        self.many(
            "SELECT s.org_id,s.scope_kind,s.scope_id,s.name,s.version,s.description,s.body,s.created_by,s.created_at,s.retracted_at \
             FROM scoped_skills s WHERE s.org_id=?1 AND s.scope_kind=?2 AND s.scope_id=?3 AND s.retracted_at IS NULL \
             AND s.version=(SELECT MAX(version) FROM scoped_skills WHERE org_id=s.org_id AND scope_kind=s.scope_kind AND scope_id=s.scope_id AND name=s.name AND retracted_at IS NULL) ORDER BY s.name",
            params![org_id, scope_kind, scope_id], scoped_skill_row)
    }
    pub fn scoped_skill_versions(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<Vec<ScopedSkillRow>> {
        self.many(
            "SELECT org_id,scope_kind,scope_id,name,version,description,body,created_by,created_at,retracted_at \
             FROM scoped_skills WHERE org_id=?1 AND scope_kind=?2 AND scope_id=?3 AND name=?4 ORDER BY version DESC",
            params![org_id, scope_kind, scope_id, name], scoped_skill_row)
    }
    pub fn scoped_skill_max_version(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<i64> {
        let rows = self.many("SELECT MAX(version) FROM scoped_skills WHERE org_id=?1 AND scope_kind=?2 AND scope_id=?3 AND name=?4", params![org_id, scope_kind, scope_id, name], |r| r.get::<_, Option<i64>>(0))?;
        Ok(rows.into_iter().flatten().next().unwrap_or(0))
    }
    pub fn insert_scoped_skill(&mut self, s: &ScopedSkillRow) -> MiniResult<()> {
        self.exec("INSERT INTO scoped_skills(org_id,scope_kind,scope_id,name,version,description,body,created_by,created_at,retracted_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,NULL)", params![s.org_id,s.scope_kind,s.scope_id,s.name,s.version,s.description,s.body,s.created_by,s.created_at])?;
        Ok(())
    }
    pub fn retract_scoped_skill(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str, at: i64) -> MiniResult<u64> {
        self.exec("UPDATE scoped_skills SET retracted_at=?5 WHERE org_id=?1 AND scope_kind=?2 AND scope_id=?3 AND name=?4 AND retracted_at IS NULL", params![org_id,scope_kind,scope_id,name,at])
    }

    pub fn board_templates(&mut self, org_id: &str) -> MiniResult<Vec<BoardTemplateRow>> {
        self.many(
            &format!(
                "SELECT {BTPL_COLS} FROM board_templates WHERE org_id = ?1 ORDER BY created_at, id"
            ),
            [org_id],
            btpl_row,
        )
    }
    pub fn board_template(&mut self, id: &str) -> MiniResult<Option<BoardTemplateRow>> {
        self.one(
            &format!("SELECT {BTPL_COLS} FROM board_templates WHERE id = ?1"),
            [id],
            btpl_row,
        )
    }
    pub fn insert_board_template(&mut self, t: &BoardTemplateRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO board_templates(id, org_id, name, description, config_json, created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![t.id, t.org_id, t.name, t.description, js(&t.config), t.created_by, t.created_at],
        )?;
        Ok(())
    }
    pub fn delete_board_template(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM board_templates WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn org_sso(&mut self, org_id: &str) -> MiniResult<Option<SsoRow>> {
        self.one(
            "SELECT org_id, issuer_url, authorization_endpoint, token_endpoint, client_id, client_secret, scopes, default_role, allow_jit, enabled, updated_by, updated_at FROM org_sso WHERE org_id = ?1",
            [org_id],
            |r| {
                Ok(SsoRow {
                    org_id: r.get(0)?,
                    issuer_url: r.get(1)?,
                    authorization_endpoint: r.get(2)?,
                    token_endpoint: r.get(3)?,
                    client_id: r.get(4)?,
                    client_secret: r.get(5)?,
                    scopes: r.get(6)?,
                    default_role: r.get(7)?,
                    allow_jit: r.get::<_, i64>(8)? != 0,
                    enabled: r.get::<_, i64>(9)? != 0,
                    updated_by: r.get(10)?,
                    updated_at: r.get(11)?,
                })
            },
        )
    }

    pub fn upsert_org_sso(&mut self, row: &SsoRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO org_sso(org_id, issuer_url, authorization_endpoint, token_endpoint, client_id, client_secret, scopes, default_role, allow_jit, enabled, updated_by, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(org_id) DO UPDATE SET
               issuer_url = excluded.issuer_url,
               authorization_endpoint = excluded.authorization_endpoint,
               token_endpoint = excluded.token_endpoint,
               client_id = excluded.client_id,
               client_secret = excluded.client_secret,
               scopes = excluded.scopes,
               default_role = excluded.default_role,
               allow_jit = excluded.allow_jit,
               enabled = excluded.enabled,
               updated_by = excluded.updated_by,
               updated_at = excluded.updated_at",
            params![
                row.org_id,
                row.issuer_url,
                row.authorization_endpoint,
                row.token_endpoint,
                row.client_id,
                row.client_secret,
                row.scopes,
                row.default_role,
                i64::from(row.allow_jit),
                i64::from(row.enabled),
                row.updated_by,
                row.updated_at,
            ],
        )?;
        Ok(())
    }

    pub fn user_identity(&mut self, org_id: &str, subject: &str) -> MiniResult<Option<UserIdentityRow>> {
        self.one(
            "SELECT org_id, provider_issuer, subject, user_id, email, created_at FROM user_identities WHERE org_id = ?1 AND subject = ?2",
            params![org_id, subject],
            |r| {
                Ok(UserIdentityRow {
                    org_id: r.get(0)?,
                    provider_issuer: r.get(1)?,
                    subject: r.get(2)?,
                    user_id: r.get(3)?,
                    email: r.get(4)?,
                    created_at: r.get(5)?,
                })
            },
        )
    }

    pub fn upsert_user_identity(&mut self, row: &UserIdentityRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO user_identities(org_id, provider_issuer, subject, user_id, email, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(org_id, subject) DO UPDATE SET
               provider_issuer = excluded.provider_issuer,
               user_id = excluded.user_id,
               email = excluded.email",
            params![row.org_id, row.provider_issuer, row.subject, row.user_id, row.email, row.created_at],
        )?;
        Ok(())
    }

    pub fn walkthrough_share_receipt(&mut self, k: &CollabRoomKey, actor: &str, operation: &str) -> MiniResult<Option<WalkthroughShareReceipt>> {
        self.one(
            &format!("SELECT started, portal_epoch, revision, step, expires_at FROM walkthrough_share_receipts WHERE {COLLAB_ROOM_WHERE} AND actor_id = ?6 AND operation_id = ?7"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, actor, operation],
            |r| Ok(WalkthroughShareReceipt { started: r.get(0)?, epoch: r.get(1)?, revision: r.get(2)?, step: r.get(3)?, expires_at: r.get(4)? }),
        )
    }

    pub fn insert_walkthrough_share_receipt(&mut self, k: &CollabRoomKey, actor: &str, operation: &str, r: &WalkthroughShareReceipt, now: i64) -> MiniResult<()> {
        self.exec("DELETE FROM walkthrough_share_receipts WHERE expires_at <= ?1", params![now])?;
        self.exec(
            "INSERT INTO walkthrough_share_receipts(org_id, scope_kind, scope_id, app_id, room, actor_id, operation_id, started, portal_epoch, revision, step, expires_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, actor, operation, r.started, r.epoch, r.revision, r.step, r.expires_at],
        )?;
        Ok(())
    }

    pub fn canvas_workshop_live_entries(&mut self, k: &CollabRoomKey) -> MiniResult<Vec<CollabEntryRow>> {
        self.many(
            &format!("SELECT {COLLAB_ENTRY_COLS} FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND ns = 'e' AND tomb = 0 ORDER BY seq LIMIT 2001"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
            collab_entry_row,
        )
    }

    pub fn canvas_close_receipt(&mut self, k: &CollabRoomKey, workshop: &str) -> MiniResult<Option<(String, String)>> {
        self.one(
            &format!("SELECT seal, counted_json FROM canvas_workshop_close_receipts WHERE {COLLAB_ROOM_WHERE} AND workshop_id = ?6"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, workshop],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }

    pub fn insert_canvas_close_receipt(&mut self, k: &CollabRoomKey, workshop: &str, seal: &str, counted: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO canvas_workshop_close_receipts(org_id, scope_kind, scope_id, app_id, room, workshop_id, seal, counted_json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, workshop, seal, counted],
        )?;
        Ok(())
    }

    pub fn collab_room_head(&mut self, k: &CollabRoomKey) -> MiniResult<Option<i64>> {
        self.one(
            &format!("SELECT head FROM collab_rooms WHERE {COLLAB_ROOM_WHERE}"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
            |r| r.get(0),
        )
    }
    pub fn collab_room_cursor(&mut self, k: &CollabRoomKey) -> MiniResult<Option<(i64, String)>> {
        self.one(
            &format!("SELECT head, generation FROM collab_rooms WHERE {COLLAB_ROOM_WHERE}"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    pub fn collab_room_create(&mut self, k: &CollabRoomKey, created_at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT OR IGNORE INTO collab_rooms(org_id, scope_kind, scope_id, app_id, room, head, created_at, generation) VALUES (?1,?2,?3,?4,?5,0,?6,hex(randomblob(16)))",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, created_at],
        )?;
        Ok(())
    }
    pub fn collab_entry(&mut self, k: &CollabRoomKey, ns: &str, key: &str) -> MiniResult<Option<CollabEntryRow>> {
        self.one(
            &format!("SELECT {COLLAB_ENTRY_COLS} FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND ns = ?6 AND key = ?7"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, ns, key],
            collab_entry_row,
        )
    }
    pub fn collab_entries_since(&mut self, k: &CollabRoomKey, since: i64) -> MiniResult<Vec<CollabEntryRow>> {
        self.many(
            &format!("SELECT {COLLAB_ENTRY_COLS} FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND seq > ?6 ORDER BY seq"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, since],
            collab_entry_row,
        )
    }
    pub fn collab_put_entry_raw(
        &mut self,
        k: &CollabRoomKey,
        e: &CollabEntryRow,
        val_json: &str,
        fv_json: &str,
    ) -> MiniResult<()> {
        self.exec(
            "INSERT INTO collab_entries(org_id, scope_kind, scope_id, app_id, room, ns, key, value_json, seq, by_user, at, tomb, field_versions_json) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) \
             ON CONFLICT(org_id, scope_kind, scope_id, app_id, room, ns, key) DO UPDATE SET \
             value_json = excluded.value_json, seq = excluded.seq, by_user = excluded.by_user, at = excluded.at, tomb = excluded.tomb, field_versions_json = excluded.field_versions_json",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, e.ns, e.key, val_json, e.seq, e.by_user, e.at, e.tomb as i64, fv_json],
        )?;
        self.levels_changed(k, Some(&e.key));
        Ok(())
    }
    pub fn collab_room_finish_batch(
        &mut self,
        k: &CollabRoomKey,
        head: i64,
        delta_count: i64,
        delta_bytes: i64,
    ) -> MiniResult<(i64, i64)> {
        Ok(self
            .one(
                &format!(
                    "UPDATE collab_rooms \
                     SET head = ?6, live_count = MAX(0, live_count + ?7), live_bytes = MAX(0, live_bytes + ?8) \
                     WHERE {COLLAB_ROOM_WHERE} \
                     RETURNING live_count, live_bytes"
                ),
                params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, head, delta_count, delta_bytes],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?
            .unwrap_or((0, 0)))
    }
    /// The newest deletion this room no longer knows of: a change list read on from before it would not say so.
    pub fn collab_forgotten(&mut self, k: &CollabRoomKey) -> MiniResult<i64> {
        Ok(self
            .one(
                &format!("SELECT forgotten FROM collab_rooms WHERE {COLLAB_ROOM_WHERE}"),
                params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
                |r| r.get(0),
            )?
            .unwrap_or(0))
    }
    pub fn collab_purge_tombstones(&mut self, k: &CollabRoomKey, before: i64) -> MiniResult<u64> {
        self.exec(
            &format!(
                "UPDATE collab_rooms SET forgotten = MAX(forgotten, COALESCE((SELECT MAX(seq) FROM collab_entries \
                 WHERE {COLLAB_ROOM_WHERE} AND tomb = 1 AND at < ?6), 0)) WHERE {COLLAB_ROOM_WHERE}"
            ),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, before],
        )?;
        self.exec(
            &format!(
                "DELETE FROM collab_named WHERE {COLLAB_ROOM_WHERE} AND key IN \
                 (SELECT key FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND ns = 'e' AND tomb = 1 AND at < ?6)"
            ),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, before],
        )?;
        self.exec(
            &format!("DELETE FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND tomb = 1 AND at < ?6"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, before],
        )
    }
    pub fn collab_named(&mut self, k: &CollabRoomKey, key: &str) -> MiniResult<Option<String>> {
        self.one(
            &format!("SELECT named_json FROM collab_named WHERE {COLLAB_ROOM_WHERE} AND key = ?6"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, key],
            |r| r.get(0),
        )
    }
    pub fn collab_put_named(&mut self, k: &CollabRoomKey, key: &str, named: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO collab_named(org_id, scope_kind, scope_id, app_id, room, key, named_json) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(org_id, scope_kind, scope_id, app_id, room, key) DO UPDATE SET named_json = excluded.named_json",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, key, named],
        )?;
        Ok(())
    }
    /// Who can do what in an app made in Builder may be another now: what is cached of it is read again.
    fn levels_changed(&self, k: &CollabRoomKey, entry: Option<&str>) {
        if let Some(key) = crate::service::collab::collab_roles::changed_levels(&k.app_id, &k.room, entry) {
            self.dirty.borrow_mut().dirty_conversations.push(key);
        }
    }
    pub fn collab_delete_room(&mut self, k: &CollabRoomKey) -> MiniResult<bool> {
        self.levels_changed(k, None);
        // entries go with the room (ON DELETE CASCADE)
        Ok(self.exec(
            &format!("DELETE FROM collab_rooms WHERE {COLLAB_ROOM_WHERE}"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
        )? > 0)
    }
    pub fn collab_delete_scope(&mut self, scope_kind: &str, scope_id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM collab_rooms WHERE scope_kind = ?1 AND scope_id = ?2", params![scope_kind, scope_id])?;
        Ok(())
    }
    /// What people kept for themselves in a workspace: everyone's, or one person's (`service::collab::person_scope`).
    pub fn collab_delete_own(&mut self, workspace: &str, user: Option<&str>) -> MiniResult<()> {
        match user {
            Some(user) => self.collab_delete_scope("workspace", &crate::service::collab::person_scope(workspace, user)),
            // `~` is 0x7E: every id after it sorts before 0x7F.
            None => {
                self.exec("DELETE FROM collab_rooms WHERE scope_kind = 'workspace' AND scope_id > ?1 AND scope_id < ?2", params![format!("{workspace}~"), format!("{workspace}\u{7f}")])?;
                Ok(())
            }
        }
    }
    /// How many rooms the scope of this one has.
    pub fn collab_rooms_in(&mut self, k: &CollabRoomKey) -> MiniResult<i64> {
        Ok(self
            .one("SELECT COUNT(*) FROM collab_rooms WHERE scope_kind = ?1 AND scope_id = ?2", params![k.scope_kind, k.scope_id], |r| r.get(0))?
            .unwrap_or(0))
    }

    pub fn conversation_insert(&mut self, c: &ConversationRow, members: &[Address]) -> MiniResult<()> {
        let (kind, id, ws) = scope_cols(&c.org_id, &c.scope);
        let n = self.exec_dirty_targeted(
            false,
            &format!("INSERT INTO conversations({CONVERSATION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)"),
            params![c.id, c.org_id, c.kind.as_str(), c.title, kind, id, ws, c.dm_key, c.client_id, c.created_by, c.created_at, c.head, c.last_at, c.open as i64],
        )?;
        if n > 0 {
            self.dirty.borrow_mut().dirty_conversations.push(c.id.clone());
        }
        for a in members {
            self.conversation_add_member(&c.id, a, c.created_at, 0)?;
        }
        Ok(())
    }
    fn conversation_org_id(&mut self, id: &str) -> MiniResult<Option<String>> {
        self.one("SELECT org_id FROM conversations WHERE id = ?1", [id], |r| r.get(0))
    }
    pub fn conversation_add_member(&mut self, id: &str, address: &Address, at: i64, from_seq: i64) -> MiniResult<bool> {
        let owner = address.owner();
        let added = self.exec_dirty_targeted(
            false,
            "INSERT OR IGNORE INTO conversation_members(conversation_id, address, owner_id, read_seq, joined_at, from_seq) VALUES (?1,?2,?3,?5,?4,?5)",
            params![id, address.to_string(), owner.as_ref(), at, from_seq],
        )? > 0;
        if added {
            let org_id = self.conversation_org_id(id)?;
            let mut d = self.dirty.borrow_mut();
            d.dirty_conversations.push(id.to_string());
            d.membership_deltas.push(MembershipDelta::ConvAdd {
                org_id,
                conv_id: id.to_string(),
                user_id: owner.into_owned(),
                from_seq,
            });
        }
        Ok(added)
    }
    pub fn conversation_remove_member(&mut self, id: &str, address: &Address) -> MiniResult<bool> {
        let removed = self.exec_dirty_targeted(
            false,
            "DELETE FROM conversation_members WHERE conversation_id = ?1 AND address = ?2",
            params![id, address.to_string()],
        )? > 0;
        if removed {
            let org_id = self.conversation_org_id(id)?;
            let owner = address.owner();
            let floor: Option<i64> = self
                .one(
                    "SELECT MIN(from_seq) FROM conversation_members WHERE conversation_id = ?1 AND owner_id = ?2",
                    params![id, owner.as_ref()],
                    |r| r.get(0),
                )?
                .flatten();
            let mut d = self.dirty.borrow_mut();
            d.dirty_conversations.push(id.to_string());
            d.membership_deltas.push(MembershipDelta::ConvSetFloor {
                org_id,
                conv_id: id.to_string(),
                user_id: owner.into_owned(),
                floor,
            });
        }
        Ok(removed)
    }
    pub fn conversation_open_channel(&mut self, org: &str, scope: &ConversationScope, title: &str) -> MiniResult<Option<ConversationRow>> {
        let (kind, id, _) = scope_cols(org, scope);
        self.one(
            &format!(
                "SELECT {CONVERSATION_COLS} FROM conversations WHERE org_id = ?1 AND scope_kind = ?2 AND scope_id = ?3 AND title = ?4 \
                 AND open = 1 AND kind = 'channel' ORDER BY created_at, id LIMIT 1"
            ),
            params![org, kind, id, title],
            conversation_row,
        )
    }
    pub fn conversation_rename(&mut self, id: &str, title: &str) -> MiniResult<()> {
        self.exec("UPDATE conversations SET title = ?2 WHERE id = ?1", params![id, title]).map(|_| ())
    }
    pub fn conversation_by_id(&mut self, id: &str) -> MiniResult<Option<ConversationRow>> {
        self.one(&format!("SELECT {CONVERSATION_COLS} FROM conversations WHERE id = ?1"), params![id], conversation_row)
    }
    pub fn conversation_by_client_id(&mut self, org: &str, created_by: &str, client_id: &str) -> MiniResult<Option<ConversationRow>> {
        self.one(
            &format!("SELECT {CONVERSATION_COLS} FROM conversations WHERE org_id = ?1 AND created_by = ?2 AND client_id = ?3"),
            params![org, created_by, client_id],
            conversation_row,
        )
    }
    pub fn conversation_by_dm_key(&mut self, org: &str, dm_key: &str) -> MiniResult<Option<ConversationRow>> {
        self.one(&format!("SELECT {CONVERSATION_COLS} FROM conversations WHERE org_id = ?1 AND dm_key = ?2"), params![org, dm_key], conversation_row)
    }
    pub fn conversation_members(&mut self, id: &str) -> MiniResult<Vec<ConversationMember>> {
        self.many(
            "SELECT address, read_seq, from_seq FROM conversation_members WHERE conversation_id = ?1 ORDER BY joined_at, address",
            params![id],
            |r| Ok(ConversationMember { address: parse_col(r, 0, address_of)?, read_seq: r.get(1)?, from_seq: r.get(2)? }),
        )
    }
    pub fn conversation_members_of(&mut self, ids: &[&str]) -> MiniResult<Vec<(String, ConversationMember)>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let ids = serde_json::to_string(ids).map_err(|e| MiniError::internal(e.to_string()))?;
        self.many(
            "SELECT m.conversation_id, m.address, m.read_seq, m.from_seq FROM json_each(?1) j \
             JOIN conversation_members m ON m.conversation_id = j.value ORDER BY m.conversation_id, m.joined_at, m.address",
            [ids],
            |r| Ok((r.get(0)?, ConversationMember { address: parse_col(r, 1, address_of)?, read_seq: r.get(2)?, from_seq: r.get(3)? })),
        )
    }
    pub fn conversations_for_owner(&mut self, org: &str, owner: &str, kind: Option<ConversationKind>) -> MiniResult<Vec<ConversationRow>> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!(
                "SELECT {CONVERSATION_COLS_C} FROM \
                 (SELECT DISTINCT conversation_id FROM conversation_members WHERE owner_id = ?2) um \
                 CROSS JOIN conversations c ON c.id = um.conversation_id \
                 WHERE c.org_id = ?1 AND (?3 IS NULL OR c.kind = ?3) \
                 ORDER BY c.last_at DESC, c.id DESC LIMIT 500"
            )
        });
        self.many(
            sql,
            params![org, owner, kind.map(|k| k.as_str())],
            conversation_row,
        )
    }
    /// The channels of a workspace and of its projects that `owner` or a bot of theirs is in.
    pub fn channels_of_owner_in_workspace(&mut self, workspace: &str, owner: &str) -> MiniResult<Vec<ConversationRow>> {
        self.many(
            &format!(
                "SELECT {CONVERSATION_COLS_C} FROM \
                 (SELECT DISTINCT conversation_id FROM conversation_members WHERE owner_id = ?2) um \
                 CROSS JOIN conversations c ON c.id = um.conversation_id \
                 WHERE c.kind = 'channel' AND ((c.scope_kind = 'workspace' AND c.scope_id = ?1) \
                 OR (c.scope_kind = 'project' AND c.workspace_id = ?1))"
            ),
            params![workspace, owner],
            conversation_row,
        )
    }
    pub fn conversation_mark_read(&mut self, id: &str, address: &Address, seq: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE conversation_members SET read_seq = MAX(read_seq, ?3) WHERE conversation_id = ?1 AND address = ?2",
            params![id, address.to_string(), seq],
        )?;
        // The inbox's rows about those messages are read with them. A bot reading its mail reads nothing for its owner.
        if let Address::User { id: reader, host: None } = address {
            self.exec(
                "UPDATE org_notifications SET read_at = ?4 WHERE conversation_id = ?1 AND recipient_id = ?2 AND read_at IS NULL \
                 AND message_id IN (SELECT id FROM messages WHERE conversation_id = ?1 AND seq <= ?3)",
                params![id, reader, seq, mini_contract::now_ms()],
            )?;
        }
        Ok(())
    }
    pub fn notifications_drop_conversation(&mut self, conversation: &str, recipient: &str) -> MiniResult<()> {
        self.exec("DELETE FROM org_notifications WHERE conversation_id = ?1 AND recipient_id = ?2", params![conversation, recipient])?;
        Ok(())
    }
    pub fn conversations_delete_scope(&mut self, scope: &ConversationScope) -> MiniResult<()> {
        let (kind, id, _) = scope_cols("", scope);
        self.exec_dirty(false, "DELETE FROM conversations WHERE scope_kind = ?1 AND scope_id = ?2", params![kind, id])?;
        Ok(())
    }
    pub fn message_insert(&mut self, m: &MessageRow) -> MiniResult<()> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!("INSERT INTO messages({MESSAGE_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)")
        });
        self.exec(
            sql,
            params![
                m.id, m.conversation_id, m.seq, m.from.to_string(), m.sender_id, m.via, m.client_id, m.subject, m.body,
                js(&m.mentions), m.reply_to, m.hops, m.at, m.edited_at, m.removed_at
            ],
        )?;
        let moved = self.exec(
            "UPDATE conversations SET head = ?2, last_at = ?3 WHERE id = ?1 AND head = ?2 - 1",
            params![m.conversation_id, m.seq, m.at],
        )?;
        if moved != 1 {
            return Err(MiniError::internal("message seq is not the conversation's next"));
        }
        Ok(())
    }
    pub fn message_by_id(&mut self, id: &str) -> MiniResult<Option<MessageRow>> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| format!("SELECT {MESSAGE_COLS} FROM messages WHERE id = ?1"));
        self.one(sql, params![id], message_row)
    }
    /// What its author changed: the words, who is named in them, and when. Its place in the conversation stays.
    pub fn message_change(&mut self, m: &MessageRow) -> MiniResult<()> {
        self.exec(
            "UPDATE messages SET subject = ?2, body = ?3, mentions_json = ?4, edited_at = ?5, removed_at = ?6 WHERE id = ?1",
            params![m.id, m.subject, m.body, js(&m.mentions), m.edited_at, m.removed_at],
        )?;
        Ok(())
    }
    pub fn message_marks_clear(&mut self, message: &str) -> MiniResult<()> {
        self.exec("DELETE FROM message_reactions WHERE message_id = ?1", params![message])?;
        Ok(())
    }
    /// What the inbox says of a message, as it reads now.
    pub fn notifications_reword(&mut self, message: &str, body: &str) -> MiniResult<()> {
        self.exec("UPDATE org_notifications SET body = ?2 WHERE message_id = ?1", params![message, body])?;
        Ok(())
    }
    /// Takes a message out of the inbox: one person's, or everyone's.
    pub fn notifications_drop_message(&mut self, message: &str, recipient: Option<&str>) -> MiniResult<()> {
        self.exec("DELETE FROM org_notifications WHERE message_id = ?1 AND (?2 IS NULL OR recipient_id = ?2)", params![message, recipient])?;
        Ok(())
    }
    /// `(message, seq, emoji, user)` of the marks on the messages after `after` up to `to`, by message, each kind in the
    /// order it first appeared and its people in the order they marked.
    pub fn message_marks(&mut self, conversation: &str, after: i64, to: i64) -> MiniResult<Vec<(String, i64, String, String)>> {
        self.many(
            "SELECT m.id, m.seq, r.emoji, r.user_id FROM messages m JOIN message_reactions r ON r.message_id = m.id \
             WHERE m.conversation_id = ?1 AND m.seq > ?2 AND m.seq <= ?3 ORDER BY m.seq, r.at, r.emoji, r.user_id",
            params![conversation, after, to],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
    }
    /// Puts a person's mark on a message or takes it off; whether that changed anything.
    pub fn message_mark_set(&mut self, message: &str, user: &str, emoji: &str, on: bool, at: i64) -> MiniResult<bool> {
        let n = if on {
            self.exec("INSERT OR IGNORE INTO message_reactions(message_id, user_id, emoji, at) VALUES(?1, ?2, ?3, ?4)", params![message, user, emoji, at])?
        } else {
            self.exec("DELETE FROM message_reactions WHERE message_id = ?1 AND user_id = ?2 AND emoji = ?3", params![message, user, emoji])?
        };
        Ok(n > 0)
    }
    /// `(message, who, when)` of what is kept at the top of a conversation, the newest first.
    pub fn message_pins(&mut self, conversation: &str) -> MiniResult<Vec<(MessageRow, String, i64)>> {
        let kept: Vec<(String, String, i64)> = self.many(
            "SELECT message_id, by_id, at FROM message_pins WHERE conversation_id = ?1 ORDER BY at DESC, message_id",
            params![conversation],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let mut out = Vec::with_capacity(kept.len());
        for (id, by, at) in kept {
            if let Some(m) = self.message_by_id(&id)? {
                out.push((m, by, at));
            }
        }
        Ok(out)
    }
    /// Keeps a message at the top (by whom, when) or takes it down; whether that changed anything.
    pub fn message_pin_set(&mut self, conversation: &str, message: &str, keep: Option<(&str, i64)>) -> MiniResult<bool> {
        let n = match keep {
            Some((by, at)) => self.exec("INSERT OR IGNORE INTO message_pins(conversation_id, message_id, by_id, at) VALUES(?1, ?2, ?3, ?4)", params![conversation, message, by, at])?,
            None => self.exec("DELETE FROM message_pins WHERE conversation_id = ?1 AND message_id = ?2", params![conversation, message])?,
        };
        Ok(n > 0)
    }
    pub fn message_by_client_id(&mut self, conversation: &str, sender: &str, client_id: &str) -> MiniResult<Option<MessageRow>> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!("SELECT {MESSAGE_COLS} FROM messages WHERE conversation_id = ?1 AND sender_id = ?2 AND client_id = ?3")
        });
        self.one(sql, params![conversation, sender, client_id], message_row)
    }
    pub fn messages_after(&mut self, conversation: &str, since: i64, limit: usize) -> MiniResult<Vec<MessageRow>> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!("SELECT {MESSAGE_COLS} FROM messages WHERE conversation_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3")
        });
        self.many(sql, params![conversation, since, limit as i64], message_row)
    }
    /// The questions with answers to pick that `from` asked since then, newest first.
    pub fn messages_asked(&mut self, org: &str, from: &Address, since: i64, limit: usize) -> MiniResult<Vec<MessageRow>> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!(
                "SELECT {MESSAGE_COLS_M} FROM messages m JOIN conversations c ON c.id = m.conversation_id \
                 WHERE m.from_address = ?1 AND m.at >= ?2 AND m.subject = 'question' AND c.org_id = ?3 ORDER BY m.at DESC LIMIT ?4"
            )
        });
        self.many(sql, params![from.to_string(), since, org, limit as i64], message_row)
    }
    pub fn message_latest_bot_to(&mut self, org: &str, to: &Address, since: i64) -> MiniResult<Option<MessageRow>> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!(
                "SELECT {MESSAGE_COLS_M} FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id \
                 JOIN messages m ON m.conversation_id = cm.conversation_id \
                 WHERE cm.owner_id = ?4 AND cm.address = ?2 AND c.org_id = ?1 \
                 AND m.from_address >= 'bot:' AND m.from_address < 'bot;' AND m.from_address <> ?2 AND m.at >= ?3 \
                 ORDER BY m.at DESC, m.rowid DESC LIMIT 1"
            )
        });
        // From `to`'s own memberships (`conversation_members_owner`; `owner_id` is always `address.owner()`), not
        // every message of the org. Addresses are stored as `Address` prints them, so bots are exactly the range
        // `bot:` ≤ a < `bot;` — which, unlike `LIKE` (case-insensitive), an index can serve.
        self.one(
            sql,
            params![org, to.to_string(), since, to.owner().as_ref()],
            message_row,
        )
    }
    pub fn messages_tail(&mut self, conversation: &str, limit: usize) -> MiniResult<Vec<MessageRow>> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!("SELECT {MESSAGE_COLS} FROM messages WHERE conversation_id = ?1 ORDER BY seq DESC LIMIT ?2")
        });
        let mut rows = self.many(sql, params![conversation, limit as i64], message_row)?;
        rows.reverse();
        Ok(rows)
    }

    /// The newest `limit` messages after `since` are looked at one by one, and those `wanted` says yes to are kept. Gives how
    /// many were looked at, and the kept ones, newest first.
    pub fn messages_matching(&mut self, conversation: &str, since: i64, limit: usize, mut wanted: impl FnMut(&MessageRow) -> bool) -> MiniResult<(usize, Vec<MessageRow>)> {
        static SQL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        let sql = SQL.get_or_init(|| {
            format!("SELECT {MESSAGE_COLS} FROM messages WHERE conversation_id = ?1 AND seq > ?2 ORDER BY seq DESC LIMIT ?3")
        });
        let rows = self.many(sql, params![conversation, since, limit as i64], |r| message_row(r).map(|m| wanted(&m).then_some(m)))?;
        Ok((rows.len(), rows.into_iter().flatten().collect()))
    }

    // ---------------------------------------------------------------- federation (docs/design/company-and-federation.md § 3)

    pub fn fed_policy(&mut self, org_id: &str) -> MiniResult<Option<crate::federation::PolicyRow>> {
        self.one(
            "SELECT org_id, enabled, allow_json, deny_json, updated_by, updated_at FROM fed_org_policy WHERE org_id = ?1",
            params![org_id],
            |r| {
                let list = |i: usize| -> rusqlite::Result<Vec<String>> { Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or_default()) };
                Ok(crate::federation::PolicyRow {
                    org_id: r.get(0)?,
                    policy: crate::federation::policy::OrgPolicy::from_stored(r.get::<_, i64>(1)? != 0, &list(2)?, &list(3)?),
                    updated_by: r.get(4)?,
                    updated_at: r.get(5)?,
                })
            },
        )
    }
    pub fn fed_put_policy(&mut self, row: &crate::federation::PolicyRow) -> MiniResult<()> {
        let list = |l: &[crate::federation::policy::Entry]| js(&l.iter().map(|e| e.to_string()).collect::<Vec<_>>());
        self.exec(
            "INSERT INTO fed_org_policy(org_id, enabled, allow_json, deny_json, updated_by, updated_at) VALUES (?1,?2,?3,?4,?5,?6) \
             ON CONFLICT(org_id) DO UPDATE SET enabled = ?2, allow_json = ?3, deny_json = ?4, updated_by = ?5, updated_at = ?6",
            params![row.org_id, row.policy.enabled as i64, list(&row.policy.allow), list(&row.policy.deny), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    pub fn fed_policies_enabled(&mut self) -> MiniResult<Vec<crate::federation::policy::OrgPolicy>> {
        self.many("SELECT allow_json, deny_json FROM fed_org_policy WHERE enabled = 1", params![], |r| {
            let list = |i: usize| -> rusqlite::Result<Vec<String>> { Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or_default()) };
            Ok(crate::federation::policy::OrgPolicy::from_stored(true, &list(0)?, &list(1)?))
        })
    }
    pub fn fed_receive_org(&mut self, user_id: &str) -> MiniResult<Option<String>> {
        Ok(self.one("SELECT receive_org_id FROM fed_user_settings WHERE user_id = ?1", params![user_id], |r| r.get::<_, Option<String>>(0))?.flatten())
    }
    pub fn fed_put_receive_org(&mut self, user_id: &str, org_id: Option<&str>, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO fed_user_settings(user_id, receive_org_id, updated_at) VALUES (?1,?2,?3) \
             ON CONFLICT(user_id) DO UPDATE SET receive_org_id = ?2, updated_at = ?3",
            params![user_id, org_id, at],
        )?;
        Ok(())
    }
    pub fn fed_copy_insert(&mut self, conversation_id: &str, org_id: &str, origin: &str) -> MiniResult<()> {
        self.exec("INSERT INTO fed_conversations(conversation_id, org_id, origin) VALUES (?1,?2,?3)", params![conversation_id, org_id, origin])?;
        Ok(())
    }
    pub fn fed_copy_by_origin(&mut self, org_id: &str, origin: &str) -> MiniResult<Option<String>> {
        self.one("SELECT conversation_id FROM fed_conversations WHERE org_id = ?1 AND origin = ?2", params![org_id, origin], |r| r.get(0))
    }
    pub fn fed_copies(&mut self, origin: &str) -> MiniResult<Vec<(String, String)>> {
        self.many("SELECT conversation_id, org_id FROM fed_conversations WHERE origin = ?1 ORDER BY conversation_id", params![origin], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    pub fn fed_copy_origin(&mut self, conversation_id: &str) -> MiniResult<Option<String>> {
        self.one("SELECT origin FROM fed_conversations WHERE conversation_id = ?1", params![conversation_id], |r| r.get(0))
    }
    pub fn fed_message_insert(&mut self, conversation_id: &str, key: &str, message_id: &str, pending_parent: Option<&str>) -> MiniResult<()> {
        self.exec("INSERT INTO fed_messages(conversation_id, key, message_id) VALUES (?1,?2,?3)", params![conversation_id, key, message_id])?;
        if let Some(parent) = pending_parent {
            self.exec(
                "INSERT INTO fed_pending_replies(message_id, conversation_id, parent_key) VALUES (?1,?2,?3)",
                params![message_id, conversation_id, parent],
            )?;
        }
        // The new parent's sequence is after the waiting replies, so their readers can also see it.
        // Exclude its ancestors to avoid closing a cycle through a peer-supplied reply reference.
        self.exec(
            "WITH RECURSIVE ancestors(id) AS (
                 SELECT reply_to FROM messages WHERE id = ?3 AND conversation_id = ?1 AND reply_to IS NOT NULL
                 UNION
                 SELECT m.reply_to FROM messages m JOIN ancestors a ON a.id = m.id
                 WHERE m.conversation_id = ?1 AND m.reply_to IS NOT NULL
             )
             UPDATE messages SET reply_to = ?3
             WHERE conversation_id = ?1 AND reply_to IS NULL
               AND seq < (SELECT seq FROM messages WHERE id = ?3 AND conversation_id = ?1)
               AND id IN (SELECT message_id FROM fed_pending_replies WHERE conversation_id = ?1 AND parent_key = ?2)
               AND id NOT IN (SELECT id FROM ancestors)",
            params![conversation_id, key, message_id],
        )?;
        self.exec("DELETE FROM fed_pending_replies WHERE conversation_id = ?1 AND parent_key = ?2", params![conversation_id, key])?;
        Ok(())
    }
    pub fn fed_message_by_key(&mut self, conversation_id: &str, key: &str) -> MiniResult<Option<String>> {
        self.one("SELECT message_id FROM fed_messages WHERE conversation_id = ?1 AND key = ?2", params![conversation_id, key], |r| r.get(0))
    }
    pub fn fed_message_key(&mut self, message_id: &str) -> MiniResult<Option<String>> {
        self.one("SELECT key FROM fed_messages WHERE message_id = ?1", params![message_id], |r| r.get(0))
    }
    pub fn fed_notice_insert(&mut self, message_id: &str, detail: &Value) -> MiniResult<()> {
        self.exec("INSERT INTO fed_notices(message_id, detail_json) VALUES (?1,?2)", params![message_id, js(detail)])?;
        Ok(())
    }
    pub fn fed_outbox_insert(&mut self, row: &crate::federation::OutboxRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT OR IGNORE INTO fed_outbox({OUTBOX_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)"),
            params![
                row.id, row.org_id, row.conversation_id, row.message_id, row.dest.as_str(), row.payload, row.attempts,
                row.created_at, row.next_at, row.state.as_str(), row.last_error, row.sender_id
            ],
        )?;
        Ok(())
    }
    pub fn fed_outbox_due(&mut self, now: i64, limit: usize, per_dest: usize, local: bool) -> MiniResult<Vec<crate::federation::OutboxRow>> {
        self.many(
            &format!(
                "SELECT {OUTBOX_COLS} FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY dest ORDER BY next_at, rowid) AS n, rowid AS r FROM fed_outbox \
                 WHERE state = 'pending' AND next_at <= ?1 AND (dest = 'local') = ?4) WHERE n <= ?3 ORDER BY next_at, r LIMIT ?2"
            ),
            params![now, limit as i64, per_dest as i64, local],
            outbox_row,
        )
    }
    pub fn fed_outbox_pending(&mut self, org_id: &str, sender_id: &str) -> MiniResult<(i64, i64)> {
        let org = self.one("SELECT COUNT(*) FROM fed_outbox WHERE org_id = ?1 AND state = 'pending'", params![org_id], |r| r.get(0))?.unwrap_or(0);
        let sender = self.one("SELECT COUNT(*) FROM fed_outbox WHERE sender_id = ?1 AND state = 'pending'", params![sender_id], |r| r.get(0))?.unwrap_or(0);
        Ok((org, sender))
    }
    pub fn fed_outbox_for_message(&mut self, message_id: &str) -> MiniResult<Vec<crate::federation::OutboxRow>> {
        self.many(&format!("SELECT {OUTBOX_COLS} FROM fed_outbox WHERE message_id = ?1 ORDER BY dest"), params![message_id], outbox_row)
    }
    pub fn fed_outbox_update(&mut self, id: &str, state: crate::federation::OutboxState, attempts: i64, next_at: i64, last_error: Option<&str>) -> MiniResult<()> {
        self.exec(
            "UPDATE fed_outbox SET state = ?2, attempts = ?3, next_at = ?4, last_error = ?5 WHERE id = ?1",
            params![id, state.as_str(), attempts, next_at, last_error],
        )?;
        Ok(())
    }
    pub fn fed_outside_add(&mut self, conversation_id: &str, address: &Address) -> MiniResult<()> {
        self.exec("INSERT OR IGNORE INTO fed_outside(conversation_id, address) VALUES (?1,?2)", params![conversation_id, address.to_string()])?;
        Ok(())
    }
    pub fn fed_outside(&mut self, conversation_id: &str) -> MiniResult<Vec<Address>> {
        self.many("SELECT address FROM fed_outside WHERE conversation_id = ?1 ORDER BY address", params![conversation_id], |r| parse_col(r, 0, address_of))
    }
    pub fn fed_share_pilot(&mut self, org_id: &str) -> MiniResult<Option<(bool, String, i64)>> {
        self.one("SELECT enabled, updated_by, updated_at FROM fed_share_pilot WHERE org_id = ?1", params![org_id], |r| {
            Ok((r.get::<_, i64>(0)? != 0, r.get(1)?, r.get(2)?))
        })
    }
    pub fn fed_put_share_pilot(&mut self, org_id: &str, enabled: bool, by: &str, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO fed_share_pilot(org_id, enabled, updated_by, updated_at) VALUES (?1,?2,?3,?4)
             ON CONFLICT(org_id) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
            params![org_id, enabled as i64, by, at],
        )?;
        Ok(())
    }
    pub fn fed_share_insert(&mut self, s: &crate::federation::share::ShareRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO fed_shares({FED_SHARE_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)"),
            params![
                s.id,
                s.org_id,
                s.snapshot_id,
                s.title,
                s.recipient,
                s.conversation_id,
                s.message_id,
                s.created_by,
                s.created_at,
                s.revoked_at,
                s.revoked_by,
                s.open_count,
                s.last_opened_at
            ],
        )?;
        Ok(())
    }
    pub fn fed_share_by_id(&mut self, id: &str) -> MiniResult<Option<crate::federation::share::ShareRow>> {
        self.one(&format!("SELECT {FED_SHARE_COLS} FROM fed_shares WHERE id = ?1"), params![id], fed_share_row)
    }
    pub fn fed_shares_for_org(&mut self, org_id: &str) -> MiniResult<Vec<crate::federation::share::ShareRow>> {
        self.many(&format!("SELECT {FED_SHARE_COLS} FROM fed_shares WHERE org_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 500"), params![org_id], fed_share_row)
    }
    pub fn fed_share_revoke(&mut self, id: &str, at: i64, by: &str) -> MiniResult<bool> {
        Ok(self.exec("UPDATE fed_shares SET revoked_at = ?2, revoked_by = ?3 WHERE id = ?1 AND revoked_at IS NULL", params![id, at, by])? > 0)
    }
    pub fn fed_share_opened(&mut self, id: &str, at: i64) -> MiniResult<()> {
        self.exec("UPDATE fed_shares SET open_count = open_count + 1, last_opened_at = ?2 WHERE id = ?1", params![id, at])?;
        Ok(())
    }
    pub fn fed_nonce_seen(&mut self, host: &str, nonce: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec("INSERT OR IGNORE INTO fed_nonces(host, nonce, at) VALUES (?1,?2,?3)", params![host, nonce, at])? == 0)
    }
    pub fn fed_sweep(&mut self, nonces_before: i64, done_before: i64) -> MiniResult<()> {
        self.exec("DELETE FROM fed_nonces WHERE at < ?1", params![nonces_before])?;
        self.exec("DELETE FROM fed_outbox WHERE state <> 'pending' AND next_at < ?1", params![done_before])?;
        Ok(())
    }
    pub fn fed_sweep_due(&mut self, nonces_before: i64, done_before: i64) -> MiniResult<bool> {
        let due = self.one(
            "SELECT EXISTS(SELECT 1 FROM fed_nonces WHERE at < ?1) \
             OR EXISTS(SELECT 1 FROM fed_outbox WHERE state <> 'pending' AND next_at < ?2)",
            params![nonces_before, done_before],
            |r| r.get::<_, bool>(0),
        )?;
        Ok(due.unwrap_or(false))
    }

    pub fn table_count(&mut self, table: CountTable) -> MiniResult<i64> {
        self.count(match table {
            CountTable::Users => "SELECT COUNT(*) FROM users",
            CountTable::Orgs => "SELECT COUNT(*) FROM orgs",
            CountTable::Devices => "SELECT COUNT(*) FROM devices",
            CountTable::Listings => "SELECT COUNT(*) FROM listings",
            CountTable::Invites => "SELECT COUNT(*) FROM invites",
            CountTable::AuditRows => "SELECT COUNT(*) FROM audit",
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A database with every migration before `name` applied, as it was before that one existed.
    fn migrate_before(c: &Connection, name: &str) {
        assert!(MIGRATIONS.iter().any(|m| m.name == name), "no migration {name}");
        migrate_list(c, MIGRATIONS, Some(name)).unwrap();
    }

    fn names(c: &Connection) -> Vec<String> {
        let mut st = c.prepare("SELECT name FROM schema_migrations ORDER BY name").unwrap();
        let rows = st.query_map([], |r| r.get::<_, String>(0)).unwrap();
        rows.map(Result::unwrap).collect()
    }

    const fn step(name: &'static str, sql: &'static str) -> Migration {
        Migration { name, sql, hooks: &[] }
    }

    #[test]
    fn federation_reply_parent_migration_preserves_history_and_cascades() {
        let c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate_before(&c, "federation_reply_parents");
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO conversations(id,org_id,kind,scope_kind,scope_id,created_by,created_at,last_at,head)
               VALUES('c','o','mail','org','o','u',1,2,2);
             INSERT INTO messages(id,conversation_id,seq,from_address,sender_id,body,at,reply_to) VALUES
               ('parent','c',1,'user:u','u','parent',1,NULL),('reply','c',2,'user:u','u','reply',2,'parent');
             INSERT INTO fed_messages(conversation_id,key,message_id) VALUES
               ('c','peer.test/m1','parent'),('c','peer.test/m2','reply');
             CREATE TRIGGER fail_migration BEFORE INSERT ON schema_migrations WHEN NEW.name = 'federation_reply_parents'
             BEGIN SELECT RAISE(ABORT, 'failed migration'); END;",
        ).unwrap();
        let count = |sql: &str| -> i64 { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        let before = count("PRAGMA user_version");
        assert!(migrate(&c).is_err());
        assert!(c.is_autocommit());
        assert_eq!(count("PRAGMA user_version"), before);
        assert_eq!(count("SELECT COUNT(*) FROM sqlite_schema WHERE name LIKE 'fed_pending_replies%'"), 0);
        assert!(!names(&c).iter().any(|name| name == "federation_reply_parents"));

        c.execute_batch("DROP TRIGGER fail_migration").unwrap();
        migrate(&c).unwrap();
        assert_eq!(count("PRAGMA user_version"), SCHEMA_VERSION);
        assert_eq!(count("SELECT COUNT(*) FROM messages WHERE id = 'reply' AND reply_to = 'parent'"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM fed_messages"), 2);
        assert_eq!(count("SELECT COUNT(*) FROM fed_pending_replies"), 0);

        c.execute_batch(
            "INSERT INTO fed_pending_replies VALUES('parent','c','peer.test/m3');
             INSERT INTO fed_pending_replies VALUES('reply','c','peer.test/m4');
             DELETE FROM schema_migrations WHERE name = 'federation_reply_parents';",
        ).unwrap();
        migrate(&c).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM fed_pending_replies"), 2);
        c.execute_batch("DELETE FROM messages WHERE id = 'reply'").unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM fed_pending_replies"), 1);
        c.execute_batch("DELETE FROM conversations WHERE id = 'c'").unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM fed_pending_replies"), 0);
        assert_eq!(count("SELECT COUNT(*) FROM fed_messages"), 0);
        assert_eq!(count("SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
    }

    /// Two branches append a migration each; after the merge, a database from either branch gets the other's, wherever the
    /// merge put it in the list.
    #[test]
    fn a_migration_appended_on_another_branch_is_applied_after_the_merge() {
        let (a, b, c2) = (step("a", "CREATE TABLE ta(x);"), step("b", "CREATE TABLE tb(x);"), step("c", "CREATE TABLE tc(x);"));
        for (branch, merged) in [(vec![step("a", a.sql), step("c", c2.sql)], [&a, &b, &c2]), (vec![step("a", a.sql), step("b", b.sql)], [&a, &c2, &b])] {
            let c = Connection::open_in_memory().unwrap();
            migrate_list(&c, &branch, None).unwrap();
            let merged: Vec<Migration> = merged.iter().map(|m| step(m.name, m.sql)).collect();
            migrate_list(&c, &merged, None).unwrap();
            let tables: i64 = c.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('ta','tb','tc')", [], |r| r.get(0)).unwrap();
            assert_eq!(tables, 3, "the other branch's migration was applied");
            assert_eq!(names(&c), ["a", "b", "c"]);
            assert_eq!(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), 3);
            migrate_list(&c, &merged, None).unwrap();
        }
    }

    /// A downgrade: an older binary opening a database a newer one migrated refuses, names the unknown migration, and
    /// leaves the database exactly as it was.
    #[test]
    fn a_database_migrated_by_a_newer_portal_is_refused() {
        let (a, b) = (step("a", "CREATE TABLE ta(x);"), step("b", "CREATE TABLE tb(x);"));
        let c = Connection::open_in_memory().unwrap();
        migrate_list(&c, &[step("a", a.sql), step("b", b.sql)], None).unwrap();
        let err = migrate_list(&c, &[a], None).unwrap_err();
        assert!(err.to_string().contains("newer portal") && err.to_string().contains(": b)"), "{err}");
        assert_eq!(names(&c), ["a", "b"]);
        assert_eq!(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
        // The real list too: an extra name in schema_migrations is a newer portal's.
        let real = Connection::open_in_memory().unwrap();
        migrate(&real).unwrap();
        real.execute("INSERT INTO schema_migrations(name, applied_at) VALUES('from_the_future', 0)", []).unwrap();
        assert!(migrate(&real).unwrap_err().to_string().contains("from_the_future"));
    }

    /// The real list: a database that applied later migrations but not an earlier one gets the missing one.
    #[test]
    fn a_missing_earlier_migration_is_applied_by_name() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch("DROP INDEX conversations_open; ALTER TABLE conversations DROP COLUMN open; DELETE FROM schema_migrations WHERE name = 'open_channels';").unwrap();
        migrate(&c).unwrap();
        assert!(columns_of(&c, "conversations").unwrap().iter().any(|x| x == "open"));
        assert_eq!(names(&c).len(), MIGRATIONS.len());
        assert_eq!(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), SCHEMA_VERSION);
    }

    /// A database from before names: its `user_version` vouches for the numbered migrations only. Every later one runs again
    /// under its name, so a branch that put a different migration at the same number still gets its own.
    #[test]
    fn a_numbered_database_is_trusted_for_the_numbered_migrations_only() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch(&format!("DROP TABLE schema_migrations; DROP TABLE org_bot_members; PRAGMA user_version = {SCHEMA_VERSION};")).unwrap();
        migrate(&c).unwrap();
        let back: i64 = c.query_row("SELECT COUNT(*) FROM sqlite_master WHERE name = 'org_bot_members'", [], |r| r.get(0)).unwrap();
        assert_eq!(back, 1, "a migration after the numbered ones is applied though user_version counted it");
        assert_eq!(names(&c).len(), MIGRATIONS.len());
    }

    #[test]
    fn a_partial_handoff_dispatch_schema_is_completed_without_dropping_its_columns() {
        let c = Connection::open_in_memory().unwrap();
        migrate_before(&c, "p43_handoff_dispatch");
        c.execute_batch("ALTER TABLE handoff_preparations ADD COLUMN dispatch_id TEXT;").unwrap();
        migrate(&c).unwrap();
        let cols = columns_of(&c, "handoff_preparations").unwrap();
        for name in ["dispatch_id", "started_at", "finished_at", "output"] {
            assert_eq!(cols.iter().filter(|c| *c == name).count(), 1, "{name}");
        }
        assert!(names(&c).iter().any(|n| n == "p43_handoff_dispatch"));
    }

    /// A board written before task assignees were addresses: a person becomes `user:<id>`, a free-text agent keeps its name
    /// as the label, and the task's comments, dependencies and notifications stay.
    #[test]
    fn assignees_become_addresses_and_agents_keep_their_names() {
        let dir = tempfile::tempdir().unwrap();
        let c = Connection::open(dir.path().join("portal.db")).unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate_before(&c, "task_assignee_address");
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('usr_u','a@b.c','A','x',1,1),('usr_v','v@b.c','V','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'usr_u');
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'usr_u');
             INSERT INTO task_boards(id,scope_key,org_id,workspace_id,columns_json,created_at,updated_at) VALUES('b','w','o','w','[]',1,1);
             INSERT INTO tasks(id,board_id,org_id,workspace_id,title,notes,column_id,position,assignee_kind,assignee_id,labels_json,created_by,created_at,updated_at,updated_by) VALUES
               ('t_user','b','o','w','Person','','todo',0,'user','usr_v','[]','usr_u',1,1,'usr_u'),
               ('t_agent','b','o','w','Agent','','todo',1,'agent','Release agent','[]','usr_u',1,1,'usr_u'),
               ('t_none','b','o','w','Nobody','','todo',2,NULL,NULL,'[]','usr_u',1,1,'usr_u');
             INSERT INTO task_comments(id,task_id,author_id,body,created_at) VALUES('tc','t_user','usr_u','hi @{usr_v}',1);
             INSERT INTO task_dependencies(task_id,depends_on_task_id,created_by,created_at) VALUES('t_user','t_agent','usr_u',1);
             INSERT INTO org_notifications(id,org_id,task_id,comment_id,recipient_id,sender_id,body,created_at) VALUES('n1','o','t_user','tc','usr_v','usr_u','hi',2);",
        )
        .unwrap();
        migrate(&c).unwrap();
        let task = |id: &str| c.query_row(&format!("SELECT {TASK_COLS} FROM tasks WHERE id = ?1"), [id], task_row).unwrap();
        let (person, agent, nobody) = (task("t_user"), task("t_agent"), task("t_none"));
        assert_eq!((person.assignee, person.assignee_label), (Address::user("usr_v"), None));
        assert_eq!((agent.assignee, agent.assignee_label.as_deref()), (None, Some("Release agent")));
        assert_eq!((nobody.assignee, nobody.assignee_label), (None, None));
        let count = |sql: &str| -> i64 { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        assert_eq!(count("SELECT COUNT(*) FROM task_comments WHERE task_id = 't_user'"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM task_dependencies"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM org_notifications WHERE id = 'n1'"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name IN ('assignee_kind', 'assignee_id')"), 0);
        assert_eq!(count("SELECT COUNT(*) FROM pragma_index_info('tasks_assignee') WHERE name = 'assignee'"), 1);
        assert_eq!(count("PRAGMA user_version"), SCHEMA_VERSION);
    }

    /// Mentions written before notifications had a kind stay mentions; an assignment points at a task and an address only.
    #[test]
    fn notifications_keep_their_mentions_and_take_assignments() {
        let dir = tempfile::tempdir().unwrap();
        let c = Connection::open(dir.path().join("portal.db")).unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate_before(&c, "notification_kinds");
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1),('v','v@b.c','V','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'u');
             INSERT INTO task_boards(id,scope_key,org_id,workspace_id,columns_json,created_at,updated_at) VALUES('b','w','o','w','[]',1,1);
             INSERT INTO tasks(id,board_id,org_id,workspace_id,title,notes,column_id,position,labels_json,created_by,created_at,updated_at,updated_by) VALUES('t','b','o','w','T','','todo',0,'[]','u',1,1,'u');
             INSERT INTO task_comments(id,task_id,author_id,body,created_at) VALUES('tc','t','u','hi @{v}',1);
             INSERT INTO org_notifications(id,org_id,task_id,comment_id,recipient_id,sender_id,body,created_at,read_at) VALUES('n1','o','t','tc','v','u','hi',2,5);",
        )
        .unwrap();
        migrate(&c).unwrap();
        let kept: (String, Option<i64>) = c.query_row("SELECT kind, read_at FROM org_notifications WHERE id = 'n1'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(kept, ("mention".to_string(), Some(5)));
        let put = |id: &str, cols: &str, vals: &str| {
            c.execute(&format!("INSERT INTO org_notifications(id,org_id,kind,recipient_id,sender_id,body,created_at,{cols}) VALUES('{id}','o','task_assigned','v','u','T',3,{vals})"), [])
        };
        assert!(put("a1", "task_id,address", "'t','user:v'").is_ok());
        assert!(put("a2", "task_id", "'t'").is_err(), "an assignment names its address");
        assert!(put("a3", "task_id,comment_id,address", "'t','tc','user:v'").is_err(), "an assignment is not about a comment");
        assert!(c.execute("INSERT INTO org_notifications(id,org_id,kind,recipient_id,sender_id,body,created_at) VALUES('a4','o','other','v','u','x',3)", []).is_err());
        assert!(put("a5", "task_id,address", "'t','bot:v/b'").is_err(), "one assignment row per task and recipient");
        // the task takes its notifications with it
        c.execute("DELETE FROM tasks WHERE id = 't'", []).unwrap();
        let left: i64 = c.query_row("SELECT COUNT(*) FROM org_notifications", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 0);
    }

    /// Removals and deletions made before the `ended_with_their_scope` step end what they would end today, and nothing else.
    #[test]
    fn what_earlier_removals_and_deletions_left_open_is_ended() {
        let c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate_before(&c, "ended_with_their_scope");
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('op','op@b.c','Op','x',1,1),('a','a@b.c','A','x',0,1),('gone','g@b.c','G','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'op');
             INSERT INTO org_members(org_id,user_id,role,status,joined_at,offboard_at) VALUES('o','op','owner','removed',1,50),('o','a','admin','active',1,NULL),('o','gone','admin','removed',1,50);
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'a');
             INSERT INTO projects(id,workspace_id,slug,name,created_at,created_by) VALUES('p','w','api','API',1,'a');
             INSERT INTO invites(id,org_id,email,role,workspace_ids_json,token_hash,created_by,created_at,expires_at) VALUES
               ('by_gone','o','n@b.c','member','[]','1','gone',10,99),('to_gone','o','g@b.c','member','[]','2','a',10,99),
               ('back','o','g@b.c','member','[]','3','a',60,99),('by_a','o','m@b.c','member','[]','4','a',10,99),('by_op','o','k@b.c','member','[]','5','op',10,99);
             INSERT INTO portfolios(id,org_id,name,lead_user_id,created_at) VALUES('pf','o','Q3','a',1);
             INSERT INTO portfolio_viewers(portfolio_id,user_id) VALUES('pf','gone'),('pf','a');
             INSERT INTO snapshots(id,org_id,token_hash,title,kind,content,visibility,workspace_id,project_id,created_by,created_at,expires_at) VALUES
               ('s_p','o','1','T','note','x','link','w','p','a',1,99),('s_p0','o','2','T','note','x','link','w','p0','a',1,99),
               ('s_w','o','3','T','note','x','link','w',NULL,'a',1,99),('s_w0','o','4','T','note','x','link','w0',NULL,'a',1,99),('s_o','o','5','T','note','x','link',NULL,NULL,'a',1,99);",
        )
        .unwrap();
        migrate(&c).unwrap();
        let all = |sql: &str| -> Vec<String> {
            let mut st = c.prepare(sql).unwrap();
            let rows = st.query_map([], |r| r.get(0)).unwrap();
            rows.map(Result::unwrap).collect()
        };
        assert_eq!(all("SELECT id FROM invites WHERE revoked_at IS NOT NULL ORDER BY id"), ["by_gone", "to_gone"]);
        assert_eq!(all("SELECT id FROM snapshots WHERE revoked_at IS NOT NULL ORDER BY id"), ["s_p0", "s_w0"]);
        assert_eq!(all("SELECT user_id FROM portfolio_viewers"), ["a"]);
    }

    /// Every migration after the numbered ones runs again over a database that has it (a numbered database, or one whose
    /// record of it was lost) without failing and without losing what they wrote: addresses, kinds, work.
    #[test]
    fn every_migration_after_the_numbered_ones_runs_again_harmlessly() {
        let dir = tempfile::tempdir().unwrap();
        let c = Connection::open(dir.path().join("portal.db")).unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate(&c).unwrap();
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1),('v','v@b.c','V','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'u');
             INSERT INTO task_boards(id,scope_key,org_id,workspace_id,columns_json,created_at,updated_at) VALUES('b','w','o','w','[]',1,1);
             INSERT INTO tasks(id,board_id,org_id,workspace_id,title,notes,column_id,position,labels_json,created_by,created_at,updated_at,updated_by,assignee,assignee_label,work_state,assigned_by)
               VALUES('t','b','o','w','T','','todo',0,'[]','u',1,1,'u','bot:v/b','B','queued','user:u');
             INSERT INTO org_notifications(id,org_id,kind,task_id,address,recipient_id,sender_id,body,created_at) VALUES('n','o','task_assigned','t','bot:v/b','v','u','T',2);
             INSERT INTO org_notifications(id,org_id,kind,task_id,address,state,recipient_id,sender_id,body,created_at) VALUES('m','o','task_work','t','bot:v/b','done','u','v','T',3);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o2','beta','Beta',1,'u');
             INSERT INTO org_members(org_id,user_id,role,status,joined_at,title,manager_user_id) VALUES('o','v','member','active',1,'Engineer','u');
             UPDATE workspaces SET description = 'The team', lead_user_id = 'v' WHERE id = 'w';
             INSERT INTO conversations(id,org_id,kind,scope_kind,scope_id,created_by,created_at,last_at) VALUES('cv','o','mail','org','o','u',1,1);
             INSERT INTO conversation_members(conversation_id,address,owner_id,joined_at,from_seq) VALUES('cv','user:v','v',1,4);
             INSERT INTO messages(id,conversation_id,seq,from_address,sender_id,body,at) VALUES('msg','cv',1,'user:u','u','hi',1);
             INSERT INTO fed_org_policy(org_id,enabled,allow_json,deny_json,updated_by,updated_at) VALUES('o',1,'[\"local/o2\",\"other.test\"]','[\"local/beta\"]','u',1);
             INSERT INTO fed_conversations(conversation_id,org_id,origin) VALUES('cv','o','other.test/c9');
             INSERT INTO fed_messages(conversation_id,key,message_id) VALUES('cv','other.test/m9','msg');
             INSERT INTO fed_outbox(id,org_id,conversation_id,message_id,dest,payload,created_at,next_at,sender_id) VALUES('ob','o','cv','msg','other.test','{}',1,1,'u');",
        )
        .unwrap();
        c.execute_batch(
            "INSERT INTO p66_shared_action_fixture_publications
                (owner_workspace_id, revision, audience_workspace_id, contract_json, retired)
                VALUES ('w', 2, 'w', '{}', 1);
             INSERT INTO work_orders
                (id, org_id, from_workspace_id, to_workspace_id, requested_by, dedupe_key, objective, acceptance, status, created_at, updated_at)
                VALUES ('test_order', 'o', 'w', 'w', 'u', 'test_replay', 'Review', 'Two notes', 'accepted', 1, 1);
             INSERT INTO p67_goal_acceptance_holds
                (id, work_order_id, share_id, actor_id, binding, created_at, released_at)
                VALUES ('test_hold', 'test_order', 'test_share', 'u', 'test_binding', 1, NULL);
             INSERT INTO p69_partner_order_drafts
                (org_id, author_id, request_id, review_digest, recipient, objective, acceptance_condition, saved_at)
                VALUES ('o', 'u', 'test_draft', 'test_digest', 'user:a@other.test', 'Review', 'Two edits', 1);",
        ).unwrap();
        let again: Vec<&str> = MIGRATIONS[NUMBERED..].iter().map(|m| m.name).collect();
        for name in &again {
            c.execute("DELETE FROM schema_migrations WHERE name = ?1", [name]).unwrap();
        }
        migrate(&c).unwrap();
        // and once more as a numbered database, which runs every one of them again
        c.execute_batch(&format!("DROP TABLE schema_migrations; PRAGMA user_version = {SCHEMA_VERSION};")).unwrap();
        migrate(&c).unwrap();
        assert_eq!(names(&c).len(), MIGRATIONS.len());
        let task = c.query_row(&format!("SELECT {TASK_COLS} FROM tasks WHERE id = 't'"), [], task_row).unwrap();
        assert_eq!((task.assignee, task.assignee_label.as_deref()), (Address::bot("v", "b"), Some("B")));
        assert_eq!((task.work.map(|w| w.state), task.assigned_by), (Some(WorkState::Queued), Address::user("u")));
        assert_eq!(task.content_by, [Writer::By(Address::user("u").unwrap())].into(), "a task from before is its creator's");
        let kinds: Vec<(String, Option<String>, Option<String>)> = {
            let mut st = c.prepare("SELECT kind, address, state FROM org_notifications ORDER BY id").unwrap();
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
            rows.map(Result::unwrap).collect()
        };
        assert_eq!(kinds, [("task_work".into(), Some("bot:v/b".into()), Some("done".into())), ("task_assigned".into(), Some("bot:v/b".into()), None)]);
        let text = |sql: &str| -> String { c.query_row(sql, [], |r| r.get(0)).unwrap() };
        // Replaying schema steps must preserve records and still allow at most one active hold per work order.
        assert_eq!(text("SELECT revision || '/' || retired || '/' || contract_json FROM p66_shared_action_fixture_publications WHERE owner_workspace_id = 'w'"), "2/1/{}");
        assert_eq!(text("SELECT binding || '/' || (released_at IS NULL) FROM p67_goal_acceptance_holds WHERE id = 'test_hold'"), "test_binding/1");
        assert_eq!(text("SELECT review_digest || '/' || objective || '/' || acceptance_condition FROM p69_partner_order_drafts WHERE request_id = 'test_draft'"), "test_digest/Review/Two edits");
        let duplicate = c.execute("INSERT INTO p67_goal_acceptance_holds
            (id, work_order_id, share_id, actor_id, binding, created_at)
            VALUES ('new_hold', 'test_order', 'test_share', 'u', 'new_binding', 2)", []).unwrap_err();
        assert_eq!(duplicate.sqlite_error_code(), Some(rusqlite::ErrorCode::ConstraintViolation));
        // company structure and federation keep what they wrote, and a policy that names an org by id is left alone
        assert_eq!(text("SELECT title || '/' || manager_user_id FROM org_members WHERE user_id = 'v'"), "Engineer/u");
        assert_eq!(text("SELECT description || '/' || lead_user_id FROM workspaces WHERE id = 'w'"), "The team/v");
        assert_eq!(text("SELECT allow_json || ' ' || deny_json FROM fed_org_policy WHERE org_id = 'o'"), r#"["local/o2","other.test"] ["local/o2"]"#);
        assert_eq!(text("SELECT origin FROM fed_conversations WHERE conversation_id = 'cv'"), "other.test/c9");
        assert_eq!(text("SELECT message_id FROM fed_messages WHERE key = 'other.test/m9'"), "msg");
        assert_eq!(text("SELECT sender_id FROM fed_outbox WHERE id = 'ob'"), "u");
        assert_eq!(c.query_row("SELECT from_seq FROM conversation_members WHERE address = 'user:v'", [], |r| r.get::<_, i64>(0)).unwrap(), 4);
        assert_eq!(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), SCHEMA_VERSION);
    }

    /// Assignment notifications from before they were kept once per task (several for one task and person) keep the newest
    /// by time, whatever order the rows were written in: the newest says who assigned it last, and whether it was read.
    #[test]
    fn one_assignment_notification_per_task_keeps_the_newest() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch(
            "DROP INDEX org_notifications_per_task;
             INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1),('v','v@b.c','V','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'u');
             INSERT INTO task_boards(id,scope_key,org_id,workspace_id,columns_json,created_at,updated_at) VALUES('b','w','o','w','[]',1,1);
             INSERT INTO tasks(id,board_id,org_id,workspace_id,title,notes,column_id,position,labels_json,created_by,created_at,updated_at,updated_by) VALUES('t','b','o','w','T','','todo',0,'[]','u',1,1,'u');
             INSERT INTO org_notifications(id,org_id,kind,task_id,address,recipient_id,sender_id,body,created_at,read_at) VALUES
               ('new','o','task_assigned','t','user:v','v','u','T',30,NULL),('old','o','task_assigned','t','user:v','v','u','T',10,12),('mid','o','task_assigned','t','user:v','v','u','T',20,21);
             DELETE FROM schema_migrations WHERE name = 'notification_kinds';",
        )
        .unwrap();
        migrate(&c).unwrap();
        let left: Vec<(String, Option<i64>)> = {
            let mut st = c.prepare("SELECT id, read_at FROM org_notifications").unwrap();
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
            rows.map(Result::unwrap).collect()
        };
        assert_eq!(left, [("new".to_string(), None)]);
    }

    /// A task mention written before migration 14 survives the rebuild of `org_notifications`, and a row can then point
    /// at a message instead (but never at both or neither).
    #[test]
    fn migration_14_keeps_task_notifications_and_takes_message_ones() {
        let dir = tempfile::tempdir().unwrap();
        let c = Connection::open(dir.path().join("portal.db")).unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate_before(&c, "conversations");
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1),('v','v@b.c','V','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'u');
             INSERT INTO task_boards(id,scope_key,org_id,workspace_id,columns_json,created_at,updated_at) VALUES('b','w','o','w','[]',1,1);
             INSERT INTO tasks(id,board_id,org_id,workspace_id,title,notes,column_id,position,labels_json,created_by,created_at,updated_at,updated_by) VALUES('t','b','o','w','T','','todo',0,'[]','u',1,1,'u');
             INSERT INTO task_comments(id,task_id,author_id,body,created_at) VALUES('tc','t','u','hi @{v}',1);
             INSERT INTO org_notifications(id,org_id,task_id,comment_id,recipient_id,sender_id,body,created_at) VALUES('n1','o','t','tc','v','u','hi @{v}',2);",
        )
        .unwrap();
        migrate(&c).unwrap();
        let kept: (String, Option<String>, Option<String>) = c
            .query_row("SELECT task_id, conversation_id, message_id FROM org_notifications WHERE id = 'n1'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap();
        assert_eq!(kept, ("t".to_string(), None, None));
        c.execute_batch(
            "INSERT INTO conversations(id,org_id,kind,scope_kind,scope_id,created_by,created_at,last_at) VALUES('cv','o','channel','org','o','u',1,1);
             INSERT INTO messages(id,conversation_id,seq,from_address,sender_id,body,at) VALUES('m','cv',1,'user:u','u','hi @{v}',3);
             INSERT INTO org_notifications(id,org_id,conversation_id,message_id,recipient_id,sender_id,body,created_at) VALUES('n2','o','cv','m','v','u','hi',3);",
        )
        .unwrap();
        let neither = c.execute("INSERT INTO org_notifications(id,org_id,recipient_id,sender_id,body,created_at) VALUES('n3','o','v','u','x',4)", []);
        let both = c.execute("INSERT INTO org_notifications(id,org_id,task_id,comment_id,conversation_id,message_id,recipient_id,sender_id,body,created_at) VALUES('n4','o','t','tc','cv','m','v','u','x',4)", []);
        assert!(neither.is_err() && both.is_err());
        // Dropping the conversation takes its notifications with it.
        c.execute("DELETE FROM conversations WHERE id = 'cv'", []).unwrap();
        let left: i64 = c.query_row("SELECT COUNT(*) FROM org_notifications", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 1);
    }

    /// The company-structure migration runs again over a database that has its columns (a numbered database, or one whose
    /// record of it was lost), and a database from before it gets them on open.
    #[test]
    fn company_structure_is_safe_to_rerun_or_skip() {
        let has = |c: &Connection| -> (i64, i64) {
            let cols: i64 = c
                .query_row(
                    "SELECT (SELECT COUNT(*) FROM pragma_table_info('org_members') WHERE name IN ('title','manager_user_id'))
                          + (SELECT COUNT(*) FROM pragma_table_info('workspaces') WHERE name IN ('description','lead_user_id'))
                          + (SELECT COUNT(*) FROM pragma_table_info('invites') WHERE name = 'project_ids_json')",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            let index: i64 = c.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'org_members_manager'", [], |r| r.get(0)).unwrap();
            (cols, index)
        };
        let dir = tempfile::tempdir().unwrap();
        let again = Connection::open(dir.path().join("again.db")).unwrap();
        migrate(&again).unwrap();
        again.execute("DELETE FROM schema_migrations WHERE name = 'company_structure'", []).unwrap();
        migrate(&again).unwrap();
        assert_eq!(has(&again), (5, 1));
        assert_eq!(names(&again).len(), MIGRATIONS.len());
        let ver: i64 = again.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(ver, SCHEMA_VERSION);

        let skipped = Connection::open(dir.path().join("skipped.db")).unwrap();
        migrate_before(&skipped, "company_structure");
        assert_eq!(has(&skipped), (0, 0));
        migrate(&skipped).unwrap();
        assert_eq!(has(&skipped), (5, 1));
    }

    /// What an admin's yes covers (`once` or `task`, plan row 12) is a column added by a hook: a request decided before it
    /// reads as no answer (the Mac takes it as once), the column is added once however often the migration runs, and it
    /// holds nothing but `once` or `task`. Nothing here can make a lasting rule.
    #[test]
    fn agent_requests_gain_what_an_allow_covers_and_older_rows_keep_none() {
        let c = Connection::open_in_memory().unwrap();
        migrate_before(&c, "agent_request_allowed_for");
        assert!(!columns_of(&c, "agent_requests").unwrap().iter().any(|n| n == "allowed_for"));
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO agent_requests(id, org_id, user_id, summary, detail_json, risk, status, routed_to_role, decided_by, decided_at, note, created_at, expires_at)
             VALUES('areq_old','o','u','Push to main','{}','high','allowed','admin','u',2,NULL,1,9);",
        )
        .unwrap();
        migrate(&c).unwrap();
        agent_request_allowed_for_column(&c).unwrap();
        assert_eq!(columns_of(&c, "agent_requests").unwrap().iter().filter(|n| *n == "allowed_for").count(), 1);
        let old: Option<String> = c.query_row("SELECT allowed_for FROM agent_requests WHERE id = 'areq_old'", [], |r| r.get(0)).unwrap();
        assert_eq!(old, None);
        c.execute_batch("UPDATE agent_requests SET allowed_for = 'task' WHERE id = 'areq_old';").unwrap();
        assert!(c.execute_batch("UPDATE agent_requests SET allowed_for = 'always' WHERE id = 'areq_old';").is_err(), "an admin never makes a lasting yes");
    }

    /// A database from before the read mark gains the column in place. An inbox it already held starts at its
    /// `last_seq` (its host may have read all of it), and running the hook again never moves a mark that is kept.
    #[test]
    fn webhook_inboxes_gain_a_read_mark_and_older_inboxes_start_at_their_last_delivery() {
        let c = Connection::open_in_memory().unwrap();
        migrate_before(&c, "webhook_inbox_read_seq");
        assert!(!columns_of(&c, "webhook_inboxes").unwrap().iter().any(|n| n == "read_seq"));
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1);
             INSERT INTO webhook_inboxes(id, user_id, key_hash, verify_hash, label, created_at, last_seq, acked_seq, last_received_at)
             VALUES('whi_old','u','k','v','',1,5,3,2);",
        )
        .unwrap();
        migrate(&c).unwrap();
        assert_eq!(columns_of(&c, "webhook_inboxes").unwrap().iter().filter(|n| *n == "read_seq").count(), 1);
        let mark = |id: &str| c.query_row("SELECT read_seq FROM webhook_inboxes WHERE id = ?1", [id], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(mark("whi_old"), 5);
        // An inbox made afterwards starts at nothing read, and a delivery raises `last_seq` alone.
        c.execute_batch(
            "INSERT INTO webhook_inboxes(id, user_id, key_hash, verify_hash, label, created_at) VALUES('whi_new','u','k2','v','',1);
             UPDATE webhook_inboxes SET last_seq = last_seq + 1;",
        )
        .unwrap();
        webhook_inbox_read_seq_column(&c).unwrap();
        assert_eq!((mark("whi_old"), mark("whi_new")), (5, 0));
    }

    /// A portal database written by version 5 (before `devices.approval`) is rewritten on open, and not twice.
    #[test]
    fn migration_6_turns_require_approval_into_approval() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("portal.db");
        let c = Connection::open(&path).unwrap();
        migrate_before(&c, "device_policy_approval");
        c.execute_batch("INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1); INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');").unwrap();
        let rows = [
            (
                "p1",
                "devices",
                r#"{"requireApproval":true,"minVersion":"1.0.0"}"#,
            ),
            ("p2", "devices", r#"{"requireApproval":false}"#),
            (
                "p3",
                "devices",
                r#"{"requireApproval":true,"approval":"if_compliant"}"#,
            ),
            ("p4", "devices", r#"{"approval":"manual"}"#),
            ("p5", "devices", "not json"),
            ("p6", "agent", r#"{"requireApproval":true}"#),
        ];
        for (id, area, json) in rows {
            c.execute("INSERT INTO policies(id,org_id,area,version,json,published_by,published_at,is_draft) VALUES(?1,'o',?2,1,?3,'u',1,0)", params![id, area, json]).unwrap();
        }
        migrate(&c).unwrap();
        let get = |id: &str| -> String {
            c.query_row("SELECT json FROM policies WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .unwrap()
        };
        let v = |id: &str| -> Value { serde_json::from_str(&get(id)).unwrap() };
        assert_eq!(
            v("p1"),
            serde_json::json!({"approval": "manual", "minVersion": "1.0.0"}),
            "true meant 'an admin approves each device'"
        );
        assert_eq!(v("p2"), serde_json::json!({"approval": "auto"}));
        assert_eq!(
            v("p3"),
            serde_json::json!({"approval": "if_compliant"}),
            "the form's choice wins over the leftover boolean"
        );
        assert_eq!(v("p4"), serde_json::json!({"approval": "manual"}));
        assert_eq!(get("p5"), "not json", "an unreadable row is left alone");
        assert_eq!(
            v("p6"),
            serde_json::json!({"requireApproval": true}),
            "only the devices area is touched"
        );
        let ver: i64 = c
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ver, MIGRATIONS.len() as i64);
        migrate(&c).unwrap();
        assert_eq!(
            v("p1")["approval"],
            "manual",
            "a second open changes nothing"
        );
    }

    /// A migrated Portal with one org `o`, a project `p` in it, a project `q` in a second org `o2`, and users u/v/w.
    fn handoff_store(dir: &Path) -> SqliteBackend {
        let path = dir.join("portal.db");
        let b = SqliteBackend::open(&path, 1).unwrap();
        let c = Connection::open(&path).unwrap();
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES
               ('usr_u','u@b.c','U','x',0,1),('usr_v','v@b.c','V','x',0,1),('usr_w','w@b.c','W','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'usr_u'),('o2','other','Other',1,'usr_u');
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'usr_u'),('w2','o2','eng','Eng',1,'usr_u');
             INSERT INTO projects(id,workspace_id,slug,name,created_at,created_by) VALUES('p','w','app','App',1,'usr_u'),('q','w2','app','App',1,'usr_u');",
        )
        .unwrap();
        b
    }

    fn offer(id: &str, org: &str, project: &str, run: &str, to: &str, created_at: i64, expires_at: i64) -> HandoffRow {
        HandoffRow {
            id: id.into(),
            org_id: org.into(),
            project_id: project.into(),
            run_id: run.into(),
            from_user_id: "usr_u".into(),
            to_user_id: to.into(),
            status: HandoffStatus::Offered,
            version: 1,
            title: "Release notes".into(),
            summary: "Drafted, waiting on the tone decision".into(),
            completed_steps: serde_json::json!([{"id": "s1", "title": "Collect changes"}]),
            evidence: serde_json::json!([{"kind": "snapshot", "id": "snap_1"}]),
            decision: serde_json::json!({"step": "s2", "question": "Formal or casual?", "options": ["formal", "casual"]}),
            next_steps: serde_json::json!([{"id": "s3", "title": "Publish", "localOnly": false}]),
            choice: None,
            continue_step: None,
            reason: None,
            created_at,
            expires_at,
            decided_at: None,
            decided_by: None,
        }
    }

    /// Runs `f` in one write transaction and returns what it produced.
    fn in_tx<T>(b: &SqliteBackend, f: impl Fn(&mut Tx<'_>) -> MiniResult<T>) -> MiniResult<T> {
        let mut out = None;
        b.run(true, &mut |tx| {
            out = Some(f(tx)?);
            Ok(())
        })?;
        Ok(out.expect("the transaction ran its closure"))
    }

    fn decision<'a>(id: &'a str, expected_version: i64, status: HandoffStatus, by: &'a str) -> HandoffDecision<'a> {
        HandoffDecision {
            id,
            expected_version,
            status,
            decided_by: by,
            decided_at: 50,
            choice: None,
            continue_step: None,
            reason: None,
        }
    }

    #[test]
    fn handoffs_round_trip_and_list_by_sender_and_recipient_within_one_org() {
        let dir = tempfile::tempdir().unwrap();
        let b = handoff_store(dir.path());
        in_tx(&b, |tx| {
            tx.insert_handoff(&offer("h1", "o", "p", "run_a", "usr_v", 10, 1000))?;
            tx.insert_handoff(&offer("h2", "o", "p", "run_b", "usr_w", 20, 1000))?;
            tx.insert_handoff(&offer("h3", "o2", "q", "run_c", "usr_v", 30, 1000))
        })
        .unwrap();

        let got = in_tx(&b, |tx| tx.handoff_by_id("h1")).unwrap().expect("stored");
        assert_eq!(got.status, HandoffStatus::Offered);
        assert_eq!((got.version, got.from_user_id.as_str(), got.to_user_id.as_str()), (1, "usr_u", "usr_v"));
        assert_eq!(got.decision["question"], "Formal or casual?");
        assert_eq!(got.completed_steps[0]["id"], "s1");
        assert_eq!(got.evidence[0]["id"], "snap_1");
        assert_eq!(got.next_steps[0]["localOnly"], false);
        assert_eq!((got.choice, got.decided_at, got.decided_by), (None, None, None));
        assert!(in_tx(&b, |tx| tx.handoff_by_id("missing")).unwrap().is_none());

        let ids = |rows: Vec<HandoffRow>| rows.into_iter().map(|h| h.id).collect::<Vec<_>>();
        assert_eq!(ids(in_tx(&b, |tx| tx.handoffs_sent("o", "usr_u")).unwrap()), ["h2", "h1"], "newest first, this org only");
        assert_eq!(ids(in_tx(&b, |tx| tx.handoffs_received("o", "usr_v")).unwrap()), ["h1"]);
        assert_eq!(ids(in_tx(&b, |tx| tx.handoffs_received("o2", "usr_v")).unwrap()), ["h3"]);
        assert!(in_tx(&b, |tx| tx.handoffs_received("o", "usr_u")).unwrap().is_empty());
    }

    #[test]
    fn only_one_of_two_transitions_from_the_same_version_lands() {
        let dir = tempfile::tempdir().unwrap();
        let b = handoff_store(dir.path());
        in_tx(&b, |tx| tx.insert_handoff(&offer("h1", "o", "p", "run_a", "usr_v", 10, 1000))).unwrap();

        let accept = HandoffDecision {
            choice: Some("casual"),
            continue_step: Some("s3"),
            ..decision("h1", 1, HandoffStatus::Accepted, "usr_v")
        };
        assert!(in_tx(&b, |tx| tx.decide_handoff(&accept)).unwrap(), "the first accept wins");
        assert!(!in_tx(&b, |tx| tx.decide_handoff(&accept)).unwrap(), "a second accept from the same version loses");
        let withdraw = decision("h1", 1, HandoffStatus::Withdrawn, "usr_u");
        assert!(!in_tx(&b, |tx| tx.decide_handoff(&withdraw)).unwrap(), "a withdrawal racing the accept loses");
        let late = decision("h1", 2, HandoffStatus::Withdrawn, "usr_u");
        assert!(!in_tx(&b, |tx| tx.decide_handoff(&late)).unwrap(), "an accepted offer is no longer open");

        let got = in_tx(&b, |tx| tx.handoff_by_id("h1")).unwrap().unwrap();
        assert_eq!((got.status, got.version), (HandoffStatus::Accepted, 2));
        assert_eq!((got.decided_at, got.decided_by.as_deref()), (Some(50), Some("usr_v")));
        assert_eq!((got.choice.as_deref(), got.continue_step.as_deref(), got.reason), (Some("casual"), Some("s3"), None));
        assert!(in_tx(&b, |tx| tx.open_handoff_for_run("usr_u", "run_a")).unwrap().is_none());
    }

    #[test]
    fn a_run_has_at_most_one_live_offer() {
        let dir = tempfile::tempdir().unwrap();
        let b = handoff_store(dir.path());
        in_tx(&b, |tx| tx.insert_handoff(&offer("h1", "o", "p", "run_a", "usr_v", 10, 1000))).unwrap();
        let open = in_tx(&b, |tx| tx.open_handoff_for_run("usr_u", "run_a")).unwrap();
        assert_eq!(open.map(|h| h.id).as_deref(), Some("h1"));

        let err = in_tx(&b, |tx| tx.insert_handoff(&offer("h2", "o", "p", "run_a", "usr_w", 20, 1000))).unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict, "a second open offer for the run is refused");
        assert!(in_tx(&b, |tx| tx.handoff_by_id("h2")).unwrap().is_none());

        let decline = HandoffDecision {
            reason: Some("on leave"),
            ..decision("h1", 1, HandoffStatus::Declined, "usr_v")
        };
        assert!(in_tx(&b, |tx| tx.decide_handoff(&decline)).unwrap());
        in_tx(&b, |tx| tx.insert_handoff(&offer("h2", "o", "p", "run_a", "usr_w", 20, 1000))).unwrap();

        let accept = decision("h2", 1, HandoffStatus::Accepted, "usr_w");
        assert!(in_tx(&b, |tx| tx.decide_handoff(&accept)).unwrap());
        let err = in_tx(&b, |tx| tx.insert_handoff(&offer("h3", "o", "p", "run_a", "usr_v", 30, 1000))).unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict, "a run already handed over cannot be offered again");
    }

    #[test]
    fn the_sweep_expires_only_overdue_open_offers() {
        let dir = tempfile::tempdir().unwrap();
        let b = handoff_store(dir.path());
        in_tx(&b, |tx| {
            tx.insert_handoff(&offer("due", "o", "p", "run_a", "usr_v", 10, 100))?;
            tx.insert_handoff(&offer("later", "o", "p", "run_b", "usr_v", 20, 200))?;
            tx.insert_handoff(&offer("decided", "o", "p", "run_c", "usr_v", 30, 100))?;
            tx.decide_handoff(&decision("decided", 1, HandoffStatus::Declined, "usr_v")).map(|_| ())
        })
        .unwrap();

        let expired = in_tx(&b, |tx| tx.expire_handoffs(100)).unwrap();
        assert_eq!(expired.len(), 1);
        let due = &expired[0];
        assert_eq!((due.id.as_str(), due.status, due.version), ("due", HandoffStatus::Expired, 2));
        assert_eq!((due.decided_at, due.decided_by.as_deref()), (Some(100), None));
        assert!(in_tx(&b, |tx| tx.expire_handoffs(100)).unwrap().is_empty(), "a second sweep finds nothing");

        let status = |id: &'static str| in_tx(&b, move |tx| tx.handoff_by_id(id)).unwrap().unwrap().status;
        assert_eq!(status("later"), HandoffStatus::Offered);
        assert_eq!(status("decided"), HandoffStatus::Declined);
    }

    /// Decision records are additive: existing tasks are untouched, versions are decided once, reviews are recorded once.
    #[test]
    fn decision_records_are_additive_and_append_only() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = Connection::open(dir.path().join("portal.db")).unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate_before(&c, "decision_records");
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',1,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'u');
             INSERT INTO task_boards(id,scope_key,org_id,workspace_id,columns_json,created_at,updated_at) VALUES('b','w','o','w','[]',1,1);
             INSERT INTO tasks(id,board_id,org_id,workspace_id,title,notes,column_id,position,labels_json,created_by,created_at,updated_at,updated_by)
               VALUES('d','b','o','w','Storage','## Decision','todo',0,'[\"Decision\"]','u',1,1,'u'),
                     ('t','b','o','w','Work','','todo',1,'[]','u',1,1,'u');",
        )
        .unwrap();
        let rows = |c: &Connection| -> Vec<String> {
            let mut st = c.prepare(&format!("SELECT {TASK_COLS} FROM tasks ORDER BY id")).unwrap();
            let r = st.query_map([], task_row).unwrap();
            r.map(|t| format!("{:?}", t.unwrap())).collect()
        };
        let before = rows(&c);
        migrate(&c).unwrap();
        assert_eq!(rows(&c), before, "existing task rows are untouched");

        let tx = c.transaction().unwrap();
        let mut stx = SqliteTx::new(&tx);
        assert!(stx.decision_versions("d").unwrap().is_empty());
        assert!(stx.decision_refs_for_work(DecisionLinkKind::Task, "t").unwrap().is_empty());
        let v = DecisionVersion {
            task_id: "d".into(),
            version: 1,
            base_version: None,
            status: DecisionStatus::Suggested,
            owner_id: "u".into(),
            outcome: "Use SQLite".into(),
            rationale: "Small and local.".into(),
            evidence: vec![DecisionEvidence { kind: DecisionLinkKind::Task, id: "t".into() }],
            review_date: Some("2027-01-15".into()),
            created_by: "u".into(),
            created_at: 2,
            decided_by: None,
            decided_at: None,
        };
        stx.insert_decision_version(&v).unwrap();
        assert!(stx.insert_decision_version(&v).is_err(), "a version number is written once");
        assert!(stx.decide_decision_version("d", 1, DecisionStatus::Approved, "u", 3).unwrap());
        assert!(!stx.decide_decision_version("d", 1, DecisionStatus::Declined, "u", 4).unwrap(), "decided once");
        let stored = stx.decision_versions("d").unwrap();
        assert_eq!(stored.len(), 1);
        assert_eq!((stored[0].status, stored[0].decided_at), (DecisionStatus::Approved, Some(3)));
        assert_eq!((stored[0].evidence.clone(), stored[0].review_date.clone()), (v.evidence.clone(), v.review_date.clone()));
        let r = DecisionRef {
            decision_task_id: "d".into(),
            ref_kind: DecisionLinkKind::Task,
            ref_id: "t".into(),
            version: 1,
            created_by: "u".into(),
            created_at: 5,
        };
        assert!(stx.insert_decision_ref(&r).unwrap());
        assert!(!stx.insert_decision_ref(&r).unwrap(), "the same review is recorded once");
        assert_eq!(stx.decision_refs_for_work(DecisionLinkKind::Task, "t").unwrap(), vec![r.clone()]);
        assert_eq!(stx.decision_refs_for_decision("d").unwrap(), vec![r]);
        drop(stx);
        tx.commit().unwrap();
        // Deleting the decision task takes its versions and reviews with it.
        c.execute("DELETE FROM tasks WHERE id = 'd'", []).unwrap();
        let left: i64 = c
            .query_row("SELECT (SELECT COUNT(*) FROM decision_versions) + (SELECT COUNT(*) FROM decision_refs)", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    fn index_names(c: &Connection) -> Vec<String> {
        let mut st = c.prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").unwrap();
        let rows = st.query_map([], |r| r.get::<_, String>(0)).unwrap();
        rows.map(Result::unwrap).collect()
    }

    fn plan(c: &Connection, sql: &str) -> String {
        let mut st = c.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
        let rows = st.query_map([], |r| r.get::<_, String>(3)).unwrap();
        rows.map(Result::unwrap).collect::<Vec<_>>().join(" | ")
    }

    /// The index migration adds every index it names to a database from before it, also to one that already
    /// carries some of them (those used to be created on every open), and the filters it is for use them.
    #[test]
    fn missing_indexes_are_added_once_and_used() {
        const ADDED: &[&str] = &[
            "deliverables_org",
            "portfolios_org",
            "portfolio_projects_project",
            "portfolio_viewers_user",
            "portfolio_shares_project",
            "portfolio_dependencies_portfolio",
            "portfolio_dependencies_dependent",
            "task_comment_threads_parent",
            "p59_work_orders_decider",
            "templates_scope",
        ];
        let dir = tempfile::tempdir().unwrap();
        let c = Connection::open(dir.path().join("before.db")).unwrap();
        migrate_before(&c, "missing_indexes");
        let before = index_names(&c);
        for name in ADDED {
            assert!(!before.iter().any(|n| n == name), "{name} exists before the migration");
        }
        // What the old open-time step left behind on a running portal.
        c.execute_batch("CREATE INDEX IF NOT EXISTS portfolios_org ON portfolios(org_id); CREATE INDEX IF NOT EXISTS tasks_workspace ON tasks(workspace_id);")
            .unwrap();
        migrate(&c).unwrap();
        let after = index_names(&c);
        for name in ADDED {
            assert!(after.iter().any(|n| n == name), "{name} is missing after the migration");
        }
        assert_eq!(names(&c).len(), MIGRATIONS.len());
        migrate(&c).unwrap();
        assert_eq!(index_names(&c), after);

        for (sql, index) in [
            ("SELECT 1 FROM deliverables WHERE org_id = 'o'", "deliverables_org"),
            ("SELECT 1 FROM portfolios WHERE org_id = 'o'", "portfolios_org"),
            ("SELECT 1 FROM portfolio_projects WHERE project_id = 'p'", "portfolio_projects_project"),
            ("SELECT 1 FROM portfolio_viewers WHERE user_id = 'u'", "portfolio_viewers_user"),
            ("SELECT 1 FROM portfolio_shares WHERE project_id = 'p'", "portfolio_shares_project"),
            ("SELECT 1 FROM portfolio_dependencies WHERE portfolio_id = 'f'", "portfolio_dependencies_portfolio"),
            ("SELECT 1 FROM portfolio_dependencies WHERE dependent_project_id = 'p'", "portfolio_dependencies_dependent"),
        ] {
            let plan = plan(&c, sql);
            assert!(plan.contains(index), "{sql}: {plan}");
        }
    }

    /// A closure that panics inside a transaction costs that one call: the reader it held goes back to the
    /// pool and the writer is usable again, so the next read and write are answered.
    #[test]
    fn a_panic_in_a_transaction_leaves_the_pool_usable() {
        let dir = tempfile::tempdir().unwrap();
        let backend = SqliteBackend::open(&dir.path().join("p.db"), 1).unwrap();
        for write in [false, true] {
            let blown = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                backend.run(write, &mut |_tx| -> MiniResult<()> { unreachable!("the closure under test gives up") })
            }));
            assert!(blown.is_err());
            let mut users = -1;
            backend
                .run(write, &mut |tx| {
                    users = tx.table_count(CountTable::Users)?;
                    Ok(())
                })
                .unwrap();
            assert_eq!(users, 0);
        }
    }

    /// The same through the store's worker threads: the call that panicked is an error, and the worker
    /// that ran it is still there for the next one.
    #[test]
    fn a_panic_in_a_job_does_not_take_its_worker_thread() {
        let dir = tempfile::tempdir().unwrap();
        let store = crate::store::Store::new(std::sync::Arc::new(SqliteBackend::open(&dir.path().join("w.db"), 1).unwrap()));
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            // More panics than there are workers of either kind, so a lost thread would show.
            for _ in 0..12 {
                let blown = store.write(|_tx| -> MiniResult<()> { unreachable!("the job under test gives up") }).await;
                assert!(blown.is_err());
                let blown = store.read(|_tx| -> MiniResult<()> { unreachable!("the job under test gives up") }).await;
                assert!(blown.is_err());
            }
            assert_eq!(store.write(|tx| tx.table_count(CountTable::Users)).await.unwrap(), 0);
            assert_eq!(store.read(|tx| tx.table_count(CountTable::Users)).await.unwrap(), 0);
        });
    }

    fn setting(key: &'static str, len: usize) -> crate::store::WriteJob {
        Box::new(move |tx| tx.put_portal_setting(key, &"x".repeat(len)))
    }

    fn saved(backend: &SqliteBackend, keys: [&str; 3]) -> [bool; 3] {
        let mut out = [false; 3];
        backend
            .run(false, &mut |tx| {
                for (i, k) in keys.iter().enumerate() {
                    out[i] = tx.portal_setting(k)?.is_some();
                }
                Ok(())
            })
            .unwrap();
        out
    }

    /// A disk that fills up under one write takes back the whole transaction in SQLite. Whoever saved in the same batch is told
    /// the truth: what is gone is an error, and what is there is not.
    #[test]
    fn a_full_disk_under_one_write_leaves_every_answer_true() {
        let dir = tempfile::tempdir().unwrap();
        let backend = SqliteBackend::open(&dir.path().join("full.db"), 1).unwrap();
        {
            let c = backend.writer.lock().unwrap();
            let pages: i64 = c.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
            c.query_row(&format!("PRAGMA max_page_count = {}", pages + 20), [], |r| r.get::<_, i64>(0)).unwrap();
        }
        let mut jobs = [setting("before", 10), setting("huge", 4 << 20), setting("after", 10)];
        let told: Vec<bool> = backend.run_write_batch(&mut jobs).iter().map(|o| o.res.is_ok()).collect();
        assert_eq!(told, saved(&backend, ["before", "huge", "after"]));
        assert_eq!(told, [false, false, true], "the write after it had room and was kept");
    }

    /// One write that panics fails for whoever sent it; the writes beside it in the batch are saved.
    #[test]
    fn a_panic_in_one_write_of_a_batch_does_not_fail_the_others() {
        let dir = tempfile::tempdir().unwrap();
        let backend = SqliteBackend::open(&dir.path().join("b.db"), 1).unwrap();
        let mut jobs: [crate::store::WriteJob; 3] = [
            setting("one", 1),
            Box::new(|tx| {
                tx.put_portal_setting("two", "x")?;
                unreachable!("the job under test gives up")
            }),
            setting("three", 1),
        ];
        let told: Vec<bool> = backend.run_write_batch(&mut jobs).iter().map(|o| o.res.is_ok()).collect();
        assert_eq!(told, [true, false, true]);
        assert_eq!(saved(&backend, ["one", "two", "three"]), [true, false, true]);
    }

    /// The federation sweep's read says "nothing to delete" on an idle portal and "yes" once a row is old enough.
    #[test]
    fn fed_sweep_due_matches_what_fed_sweep_would_delete() {
        let dir = tempfile::tempdir().unwrap();
        let backend = SqliteBackend::open(&dir.path().join("f.db"), 1).unwrap();
        let mut seen = Vec::new();
        backend
            .run(true, &mut |tx| {
                seen.push(tx.fed_sweep_due(100, 100)?);
                tx.fed_nonce_seen("peer.example", "n1", 50)?;
                seen.push(tx.fed_sweep_due(50, 50)?);
                seen.push(tx.fed_sweep_due(100, 100)?);
                tx.fed_sweep(100, 100)?;
                seen.push(tx.fed_sweep_due(100, 100)?);
                Ok(())
            })
            .unwrap();
        assert_eq!(seen, [false, false, true, false]);
    }

    fn query_plan(c: &Connection, sql: &str, args: &[rusqlite::types::Value]) -> String {
        let mut st = c.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
        let rows = st.query_map(rusqlite::params_from_iter(args), |r| r.get::<_, String>(3)).unwrap();
        rows.map(Result::unwrap).collect::<Vec<_>>().join(" | ")
    }

    /// "My tasks" and the comment counts walk indexes, whatever the filters.
    #[test]
    fn task_listing_queries_use_indexes() {
        use rusqlite::types::Value as V;
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch("ANALYZE").unwrap();
        let q = |f: fn(&mut OrgTaskQuery)| {
            let mut q = OrgTaskQuery::default();
            f(&mut q);
            let (sql, args) = org_task_sql("o", &q);
            query_plan(&c, &sql, &args)
        };
        let all = q(|_| {});
        assert!(all.contains("tasks_org_created") && !all.contains("TEMP B-TREE"), "{all}");
        let page = q(|q| {
            q.after = Some((5, "t".into()));
            q.limit = Some(51);
        });
        assert!(page.contains("tasks_org_created (org_id=? AND created_at<?)") && !page.contains("TEMP B-TREE"), "{page}");
        let mine = q(|q| q.assignee = Some("user:u".into()));
        assert!(mine.contains("tasks_org_assignee_created (org_id=? AND assignee=?)") && !mine.contains("TEMP B-TREE"), "{mine}");
        let my_page = q(|q| {
            q.assignee = Some("user:u".into());
            q.after = Some((5, "t".into()));
            q.limit = Some(51);
        });
        assert!(my_page.contains("tasks_org_assignee_created (org_id=? AND assignee=? AND created_at<?)"), "{my_page}");
        let given = q(|q| {
            q.given_by = Some("user:u".into());
            q.limit = Some(300);
        });
        assert!(given.contains("tasks_org_giver_created (org_id=? AND assigned_by=?)") && !given.contains("TEMP B-TREE"), "{given}");
        let filtered = q(|q| {
            q.bots = true;
            q.column = Some("doing".into());
            q.milestone = Some(None);
        });
        assert!(filtered.contains("USING INDEX") && !filtered.contains("SCAN tasks |") && !filtered.ends_with("SCAN tasks"), "{filtered}");
        let by_board = query_plan(&c, COMMENT_COUNTS_BY_BOARD, &[V::Text("b".into()), V::Null]);
        assert!(by_board.contains("tasks_board (board_id=?)") && by_board.contains("task_comments_task (task_id=?)"), "{by_board}");
        let by_org = query_plan(&c, COMMENT_COUNTS_BY_ORG, &[V::Text("o".into())]);
        assert!(by_org.contains("(org_id=?)") && by_org.contains("task_comments_task (task_id=?)"), "{by_org}");
        let some = query_plan(&c, COMMENT_COUNTS_FOR, &[V::Text("[\"a\"]".into())]);
        assert!(some.contains("task_comments_task (task_id=?)"), "{some}");
    }

    /// Summing up a project looks up what each of its tasks waits on by that task, never among all tasks of the organisation.
    #[test]
    fn a_project_summary_finds_blockers_by_their_id() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        for scope in ["project_id", "workspace_id"] {
            let plan = query_plan(&c, &summary_edges_sql(scope), &[rusqlite::types::Value::Text("x".into())]);
            assert!(!plan.contains("org_id=?") && plan.contains(&format!("({scope}=?)")), "{plan}");
        }
    }

    /// The latest bot message to an address: the same answer as the old whole-org query, read from the address's own
    /// memberships.
    #[test]
    fn latest_bot_message_to_reads_from_memberships() {
        use rusqlite::types::Value as V;
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',0,1),('v','v@b.c','V','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u'),('p','beta','Beta',1,'u');
             INSERT INTO conversations(id,org_id,kind,scope_kind,scope_id,created_by,created_at,last_at,head) VALUES
               ('c1','o','mail','org','o','u',1,1,9),('c2','o','mail','org','o','u',1,1,9),('c3','o','mail','org','o','u',1,1,9),('c4','p','mail','org','p','u',1,1,9);
             INSERT INTO conversation_members(conversation_id,address,owner_id,joined_at,from_seq) VALUES
               ('c1','bot:u/a','u',1,0),('c2','bot:u/a','u',1,0),('c4','bot:u/a','u',1,0),('c3','user:v','v',1,0),('c1','user:v','v',1,0);
             INSERT INTO messages(id,conversation_id,seq,from_address,sender_id,body,at) VALUES
               ('m1','c1',1,'bot:v/x','v','.',10),('m2','c2',1,'bot:u/a','u','.',50),('m3','c2',2,'user:v','v','.',60),
               ('m4','c3',1,'bot:v/y','v','.',70),('m5','c4',1,'bot:v/z','v','.',80),('m6','c2',3,'bot:v/x','v','.',40),
               ('m7','c1',2,'system:x','u','.',90);",
        )
        .unwrap();
        let mut conn = c;
        let tx = conn.transaction().unwrap();
        let mut stx = SqliteTx::new(&tx);
        let mut answers = Vec::new();
        for (org, to) in [("o", "bot:u/a"), ("o", "user:v"), ("p", "bot:u/a"), ("o", "bot:v/x")] {
            for since in [0, 20, 45, 75, 100] {
                let got = stx.message_latest_bot_to(org, &Address::parse(to).unwrap(), since).unwrap().map(|m| m.id);
                answers.push((org, to, since, got));
            }
        }
        // The conversation list's one read of members gives each conversation's members as reading them one by one.
        let batch = stx.conversation_members_of(&["c1", "c2", "c4", "missing"]).unwrap();
        for id in ["c1", "c2", "c4", "missing"] {
            let one: Vec<String> = stx.conversation_members(id).unwrap().iter().map(|m| format!("{}/{}/{}", m.address, m.read_seq, m.from_seq)).collect();
            let of: Vec<String> = batch.iter().filter(|(c, _)| c == id).map(|(_, m)| format!("{}/{}/{}", m.address, m.read_seq, m.from_seq)).collect();
            assert_eq!(of, one, "{id}");
        }
        assert_eq!(batch.len(), 4);
        drop(stx);
        drop(tx);
        let c = conn;
        let old = |org: &str, to: &str, since: i64| -> Option<String> {
            c.query_row(
                "SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id \
                 WHERE c.org_id = ?1 AND m.from_address LIKE 'bot:%' AND m.from_address <> ?2 AND m.at >= ?3 \
                 AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = m.conversation_id AND cm.address = ?2) \
                 ORDER BY m.at DESC, m.rowid DESC LIMIT 1",
                params![org, to, since],
                |r| r.get(0),
            )
            .optional()
            .unwrap()
        };
        let mut found = 0;
        for (org, to, since, got) in answers {
            assert_eq!(got, old(org, to, since), "{org} {to} since {since}");
            found += usize::from(got.is_some());
        }
        assert!(found >= 6, "the fixture has answers to compare ({found})");
        let plan = query_plan(
            &c,
            "SELECT m.id FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id \
             JOIN messages m ON m.conversation_id = cm.conversation_id \
             WHERE cm.owner_id = ?4 AND cm.address = ?2 AND c.org_id = ?1 \
             AND m.from_address >= 'bot:' AND m.from_address < 'bot;' AND m.from_address <> ?2 AND m.at >= ?3",
            &[V::Text("o".into()), V::Text("bot:u/a".into()), V::Integer(0), V::Text("u".into())],
        );
        assert!(plan.contains("conversation_members_owner (owner_id=?") && !plan.contains("SCAN"), "{plan}");
    }

    /// The audit view answers as the catch-all statement did, and uses `audit_org_at` for an org's newest rows.
    #[test]
    fn audit_view_builds_only_the_filters_given() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u'),('p','beta','Beta',1,'u');",
        )
        .unwrap();
        let cols: Vec<(String, i64)> = {
            let mut st = c.prepare("SELECT name, \"notnull\" FROM pragma_table_info('audit')").unwrap();
            st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).unwrap().map(Result::unwrap).collect()
        };
        let names: Vec<&str> = cols.iter().map(|(n, _)| n.as_str()).collect();
        for i in 0..60i64 {
            let vals: Vec<String> = cols
                .iter()
                .map(|(col, not_null)| match col.as_str() {
                    "id" => format!("'a{i:02}'"),
                    "org_id" => (if i % 3 == 0 { "'p'" } else { "'o'" }).to_string(),
                    "actor_user_id" => (if i % 4 == 0 { "NULL" } else { "'u'" }).to_string(),
                    "action" => format!("'{}'", ["task.create", "task.comment", "member.add", "taskx"][i as usize % 4]),
                    "at" => format!("{}", i / 2),
                    "target_kind" => format!("'{}'", ["task", "member"][i as usize % 2]),
                    "target_id" => format!("'tgt{}'", i % 7),
                    "detail_json" => "'{}'".into(),
                    _ if *not_null == 1 => "'x'".into(),
                    _ => "NULL".into(),
                })
                .collect();
            c.execute(&format!("INSERT INTO audit({}) VALUES({})", names.join(","), vals.join(",")), []).unwrap();
        }
        let old = |q: &AuditQuery| -> Vec<String> {
            let mut st = c
                .prepare(
                    "SELECT id FROM audit WHERE (?1 IS NULL OR org_id = ?1) AND (?2 IS NULL OR actor_user_id = ?2) \
                     AND (?3 IS NULL OR action = ?3 OR action LIKE ?3 || '.%') AND (?4 IS NULL OR at >= ?4) \
                     AND (?5 IS NULL OR target_kind = ?5 OR target_id LIKE '%' || ?5 || '%') \
                     ORDER BY at DESC, id DESC LIMIT ?6",
                )
                .unwrap();
            st.query_map(params![q.org_id, q.actor, q.action, q.since, q.target, q.limit], |r| r.get(0)).unwrap().map(Result::unwrap).collect()
        };
        let new = |q: &AuditQuery| -> Vec<String> {
            let (sql, args) = audit_sql(q);
            let mut st = c.prepare(&sql).unwrap();
            st.query_map(rusqlite::params_from_iter(args), |r| r.get(0)).unwrap().map(Result::unwrap).collect()
        };
        let s = |v: &str| Some(v.to_string());
        let mut checked = 0;
        for org in [None, s("o"), s("p")] {
            for actor in [None, s("u")] {
                for action in [None, s("task"), s("member.add")] {
                    for since in [None, Some(10)] {
                        for target in [None, s("task"), s("tgt3")] {
                            let q = AuditQuery { org_id: org.clone(), actor: actor.clone(), action: action.clone(), target, since, limit: 7 };
                            assert_eq!(new(&q), old(&q), "{q:?}");
                            checked += usize::from(!old(&q).is_empty());
                        }
                    }
                }
            }
        }
        assert!(checked > 50, "{checked}");
        let q = AuditQuery { org_id: s("o"), actor: None, action: None, target: None, since: Some(10), limit: 50 };
        let (sql, args) = audit_sql(&q);
        let plan = query_plan(&c, &sql, &args);
        assert!(plan.contains("audit_org_at (org_id=? AND at>?)"), "{plan}");
    }

    /// A reviewer's newest completion of a task walks the completion-only index, newest first, with no sort.
    #[test]
    fn reviewed_completion_uses_partial_index() {
        use rusqlite::types::Value as V;
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        let tx = c.unchecked_transaction().unwrap();
        // Enough other audit rows that a scan of the org's or the actor's rows would be the expensive plan.
        for i in 0..400i64 {
            let action = if i % 40 == 0 { "task.review.complete" } else { "task.update" };
            tx.execute(
                "INSERT INTO audit (id, org_id, actor_user_id, actor_kind, action, target_kind, target_id, detail_json, at) \
                 VALUES (?1, 'o', 'u', 'user', ?2, 'task', ?3, ?4, ?5)",
                params![format!("a{i}"), action, format!("t{}", i % 20), r#"{"taskRevision":"r1","workflowRevision":"w1"}"#, i],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        c.execute_batch("ANALYZE").unwrap();
        let src = include_str!("sqlite.rs");
        let start = src.find("fn reviewed_completion_at(").unwrap();
        let body = &src[start..];
        let sql: String = body[body.find('"').unwrap() + 1..body.find("\",\n").unwrap()]
            .split("\\\n")
            .map(str::trim)
            .collect::<Vec<_>>()
            .join(" ");
        assert!(sql.starts_with("SELECT at FROM audit") && sql.ends_with("LIMIT 1"), "{sql}");
        let args = ["o", "u", "t0", "r1", "w1"].map(|a| V::Text(a.into()));
        let plan = query_plan(&c, &sql, &args);
        assert!(plan.contains("USING INDEX audit_review_completion (org_id=? AND target_id=? AND actor_user_id=?)"), "{plan}");
        assert!(!plan.contains("TEMP B-TREE"), "{plan}");
        let at: Option<i64> = c.query_row(&sql, rusqlite::params_from_iter(args.iter()), |r| r.get(0)).optional().unwrap();
        // Completions are rows 0, 40, ..., 360, all on t0: the newest wins.
        assert_eq!(at, Some(360));
        // Idempotent: the step applied again changes nothing.
        let step = MIGRATIONS.iter().find(|m| m.name == "p94_audit_review_completion").unwrap();
        c.execute_batch(step.sql).unwrap();
    }

    /// Deleted rows are zeroed on disk: the writer (the only connection that writes) has `secure_delete` on.
    #[test]
    fn writer_connection_has_secure_delete() {
        let dir = tempfile::tempdir().unwrap();
        let b = SqliteBackend::open(&dir.path().join("portal.db"), 1).unwrap();
        let on: i64 = b.writer.lock().unwrap().pragma_query_value(None, "secure_delete", |r| r.get(0)).unwrap();
        assert_eq!(on, 1);
    }

    /// A member of a team read "database error: database or disk is full", which says nobody what to do.
    #[test]
    fn a_full_disk_and_a_folder_that_is_read_only_are_said_in_plain_words() {
        let dir = tempfile::tempdir().unwrap();
        let c = Connection::open(dir.path().join("x.db")).unwrap();
        c.execute_batch("CREATE TABLE t(b BLOB); PRAGMA max_page_count = 4;").unwrap();
        let full = db_err(c.execute("INSERT INTO t VALUES (zeroblob(100000))", []).unwrap_err());
        c.pragma_update(None, "query_only", "ON").unwrap();
        let closed = db_err(c.execute("INSERT INTO t VALUES (1)", []).unwrap_err());
        for (e, word) in [(full, "disk"), (closed, "folder")] {
            assert_eq!(e.code, ErrorCode::Internal);
            assert!(e.message.contains(word) && e.message.contains("nothing was saved") && !e.message.contains("database"), "{}", e.message);
            assert!(e.detail.unwrap()["cause"].is_string());
        }
    }

    /// Every write that changes authentication or visibility marks the transaction dirty (so the caches are flushed on
    /// commit), and the frequent writes that change neither (message heads, read receipts, touches, new tokens) do not.
    #[test]
    fn every_cache_relevant_write_invalidates() {
        let c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate(&c).unwrap();
        c.execute_batch(
            "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('u','a@b.c','A','x',0,1),('v','v@b.c','V','x',0,1);
             INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('o','acme','Acme',1,'u');
             INSERT INTO org_members(org_id,user_id,role,status,joined_at) VALUES('o','u','owner','active',1),('o','v','member','active',1);
             INSERT INTO workspaces(id,org_id,slug,name,created_at,created_by) VALUES('w','o','eng','Eng',1,'u');
             INSERT INTO projects(id,workspace_id,slug,name,created_at,created_by) VALUES('p','w','app','App',1,'u');
             INSERT INTO workspace_members(workspace_id,user_id,role) VALUES('w','v','member');
             INSERT INTO project_members(project_id,user_id,role) VALUES('p','v','member');
             INSERT INTO policies(id,org_id,area,version,json,published_by,published_at,is_draft) VALUES('pol','o','publishing',1,'{}','u',1,0);
             INSERT INTO devices(id,user_id,name,os,mini_version,status,created_at,last_seen_at) VALUES('d','u','Mac','macos','1','approved',1,1);
             INSERT INTO tokens(id,user_id,token_hash,device_id,kind,created_at,expires_at,last_used_at)
               VALUES('t','u','h','d','session',1,2,1),('t2','u','h2',NULL,'session',1,9999999999999,1);
             INSERT INTO conversations(id,org_id,kind,scope_kind,scope_id,created_by,created_at,last_at,head) VALUES('c','o','mail','org','o','u',1,1,1),('cw','o','mail','workspace','w','u',1,1,0);
             INSERT INTO conversation_members(conversation_id,address,owner_id,joined_at,from_seq) VALUES('c','user:u','u',1,0);
             INSERT INTO messages(id,conversation_id,seq,from_address,sender_id,body,at) VALUES('m','c',1,'user:u','u','hi',1);",
        )
        .unwrap();
        type Write = Box<dyn Fn(&mut SqliteTx)>;
        let w = |f: fn(&mut SqliteTx)| -> Write { Box::new(f) };
        // (method, expected (auth_dirty, perm_dirty), the call)
        let cases: Vec<(&str, (bool, bool), Write)> = vec![
            ("set_operator", (true, true), w(|t| t.set_operator("v", true).unwrap())),
            ("set_password_hash", (true, true), w(|t| t.set_password_hash("v", "changed").unwrap())),
            ("delete_token", (true, true), w(|t| t.delete_token("t").unwrap())),
            ("delete_user_tokens", (true, true), w(|t| assert_eq!(t.delete_user_tokens("u").unwrap(), 2))),
            ("delete_user_tokens_except", (true, true), w(|t| assert_eq!(t.delete_user_tokens_except("u", "t2").unwrap(), 1))),
            ("delete_device_tokens", (true, true), w(|t| assert_eq!(t.delete_device_tokens("d").unwrap(), 1))),
            ("delete_expired_tokens", (true, true), w(|t| assert_eq!(t.delete_expired_tokens(5, 10).unwrap(), 1))),
            ("update_device", (true, true), w(|t| {
                let mut d = t.device_by_id("d").unwrap().unwrap();
                d.status = DeviceStatus::Revoked;
                t.update_device(&d).unwrap()
            })),
            ("insert_org", (false, true), w(|t| {
                let mut o = t.org_by_id("o").unwrap().unwrap();
                (o.id, o.slug) = ("o2".into(), "beta".into());
                t.insert_org(&o).unwrap()
            })),
            ("update_org", (false, true), w(|t| {
                let mut o = t.org_by_id("o").unwrap().unwrap();
                o.shared_bots = Some(true);
                t.update_org(&o).unwrap()
            })),
            ("upsert_org_member", (false, true), w(|t| {
                let mut m = t.org_member("o", "v").unwrap().unwrap();
                m.status = MemberStatus::Offboarding;
                t.upsert_org_member(&m).unwrap()
            })),
            ("insert_workspace", (false, true), w(|t| {
                let mut x = t.workspace_by_id("w").unwrap().unwrap();
                (x.id, x.slug) = ("w2".into(), "ops".into());
                t.insert_workspace(&x).unwrap()
            })),
            ("update_workspace", (false, true), w(|t| {
                let x = t.workspace_by_id("w").unwrap().unwrap();
                t.update_workspace(&x).unwrap()
            })),
            ("delete_workspace", (false, true), w(|t| t.delete_workspace("w").unwrap())),
            ("insert_project", (false, true), w(|t| {
                let mut x = t.project_by_id("p").unwrap().unwrap();
                (x.id, x.slug) = ("p2".into(), "web".into());
                t.insert_project(&x).unwrap()
            })),
            ("update_project", (false, true), w(|t| {
                let x = t.project_by_id("p").unwrap().unwrap();
                t.update_project(&x).unwrap()
            })),
            ("delete_project", (false, true), w(|t| t.delete_project("p").unwrap())),
            ("set_scope_member", (false, true), w(|t| t.set_scope_member(MemberScope::Workspace, "w", "u", "admin").unwrap())),
            ("clear_scope_members", (false, true), w(|t| t.clear_scope_members(MemberScope::Project, "p").unwrap())),
            ("remove_scope_member", (false, true), w(|t| assert_eq!(t.remove_scope_member(MemberScope::Workspace, "w", "v").unwrap(), 1))),
            ("remove_user_from_org_scopes", (false, true), w(|t| t.remove_user_from_org_scopes("o", "v").unwrap())),
            ("insert_policy", (false, true), w(|t| {
                let mut x = t.policy_published("o", PolicyArea::Publishing).unwrap().unwrap();
                (x.id, x.version) = ("pol2".into(), 2);
                t.insert_policy(&x).unwrap()
            })),
            ("update_policy", (false, true), w(|t| {
                let mut x = t.policy_published("o", PolicyArea::Publishing).unwrap().unwrap();
                x.version = 3;
                t.update_policy(&x).unwrap()
            })),
            ("conversation_insert", (false, true), w(|t| {
                let mut x = t.conversation_by_id("c").unwrap().unwrap();
                x.id = "c2".into();
                t.conversation_insert(&x, &[]).unwrap()
            })),
            ("conversation_add_member", (false, true), w(|t| assert!(t.conversation_add_member("c", &Address::user("v").unwrap(), 2, 1).unwrap()))),
            ("conversation_remove_member", (false, true), w(|t| assert!(t.conversation_remove_member("c", &Address::user("u").unwrap()).unwrap()))),
            ("conversations_delete_scope", (false, true), w(|t| t.conversations_delete_scope(&ConversationScope::Workspace("w".into())).unwrap())),
            // Writes that change neither cache.
            ("insert_user", (false, false), w(|t| {
                let mut x = t.user_by_id("u").unwrap().unwrap();
                (x.id, x.email) = ("n".into(), "n@b.c".into());
                t.insert_user(&x, "x").unwrap()
            })),
            ("insert_token", (false, false), w(|t| {
                let mut x = t.token_by_hash("h2").unwrap().unwrap();
                x.id = "t3".into();
                t.insert_token(&x, "h3").unwrap()
            })),
            ("insert_device", (false, false), w(|t| {
                let mut x = t.device_by_id("d").unwrap().unwrap();
                x.id = "d2".into();
                t.insert_device(&x).unwrap()
            })),
            ("touch_token", (false, false), w(|t| t.touch_token("t2", 5, 9_999_999_999_999).unwrap())),
            ("touch_device", (false, false), w(|t| t.touch_device("d", 5).unwrap())),
            ("conversation_mark_read", (false, false), w(|t| t.conversation_mark_read("c", &Address::user("u").unwrap(), 1).unwrap())),
            // The caches keep who reads a conversation, not what it is called.
            ("conversation_rename", (false, false), w(|t| t.conversation_rename("c", "Launch").unwrap())),
            ("message_insert", (false, false), w(|t| {
                let mut x = t.message_by_id("m").unwrap().unwrap();
                (x.id, x.seq) = ("m2".into(), 2);
                t.message_insert(&x).unwrap()
            })),
            // An add that changes nothing (already a member) flushes nothing.
            ("conversation_add_member", (false, false), w(|t| assert!(!t.conversation_add_member("c", &Address::user("u").unwrap(), 2, 0).unwrap()))),
        ];
        let mut conn = c;
        for (name, want, f) in &cases {
            let tx = conn.transaction().unwrap();
            let mut stx = SqliteTx::new(&tx);
            f(&mut stx);
            assert_eq!(stx.dirty_flags(), *want, "{name}");
            drop(stx);
            tx.rollback().unwrap();
        }
        // Every `Tx` method that writes a table the caches read from is covered above, so a new one cannot slip by.
        let src = include_str!("sqlite.rs");
        let body = &src[src.find("// --- Tx methods ---").unwrap()..];
        let body = &body[..body.find("\n}\n").unwrap()];
        let tables = [
            "tokens", "devices", "users", "orgs", "org_members", "workspaces", "workspace_members", "projects", "project_members",
            "{table}", "policies", "conversations", "conversation_members",
        ];
        let mut writers = Vec::new();
        for method in body.split("\n    pub fn ").skip(1) {
            let name = &method[..method.find(['(', '<']).unwrap()];
            let flat = method.split_whitespace().collect::<Vec<_>>().join(" ");
            let writes = ["INSERT INTO ", "INSERT OR IGNORE INTO ", "INSERT OR REPLACE INTO ", "UPDATE ", "DELETE FROM "].iter().any(|verb| {
                flat.match_indices(verb).any(|(i, _)| {
                    let rest = &flat[i + verb.len()..];
                    let table = rest.split(|ch: char| !(ch.is_alphanumeric() || ch == '_' || ch == '{' || ch == '}')).next().unwrap_or("");
                    tables.contains(&table)
                })
            });
            if writes {
                writers.push(name.to_string());
            }
        }
        for name in &writers {
            assert!(cases.iter().any(|(n, _, _)| n == name), "{name} writes a cache-relevant table but is not covered here");
        }
        assert!(writers.len() >= 30, "found only {writers:?}");
    }
}
