//! SQLite implementation of [`Tx`]: WAL, foreign keys on, migrations by name (`schema_migrations`), a small
//! connection pool. SQL is kept portable: TEXT ids, INTEGER unix-ms timestamps and booleans, TEXT JSON.

mod knowledge;
mod p32_doc_review;
mod p34_check_digest;
mod p39_external_review;
mod p59_escalation;

use super::{Backend, CountTable, PortfolioDependency, PortfolioReview, PortfolioRow, PortfolioShare, Tx};
use crate::model::*;
use crate::tasks::{Board, Column, TaskComment, TaskRow};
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
];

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
const NOTIFICATION_KINDS: &[&str] = &["mention", "task_assigned", "task_work", "review_requested"];
/// The kinds kept once per (task, recipient): a newer one refreshes the row, so reassigning (or asking again) in a loop
/// cannot flood an inbox.
const ONE_PER_TASK: &str = "kind IN ('task_assigned','task_work','review_requested')";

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

impl SqliteBackend {
    /// Opens (and migrates) `path`, keeping 1 dedicated writer + `size` concurrent WAL readers.
    pub fn open(path: &Path, size: usize) -> MiniResult<Self> {
        let writer = open_conn(path)?;
        migrate(&writer)?;
        ensure_perf_indexes(&writer)?;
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

fn ensure_perf_indexes(c: &Connection) -> MiniResult<()> {
    // Additive idempotent indexes for hot query paths (never alters schema_migrations or tables).
    c.execute_batch(
        "CREATE INDEX IF NOT EXISTS tasks_workspace ON tasks(workspace_id);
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
         CREATE INDEX IF NOT EXISTS snapshots_org_project ON snapshots(org_id, project_id);",
    )
    .map_err(db_err)
}

fn open_reader_conn(path: &Path) -> MiniResult<Connection> {
    let c = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(db_err)?;
    c.busy_timeout(Duration::from_secs(10)).map_err(db_err)?;
    let _ = c.pragma_update(None, "query_only", "ON");
    let _ = c.pragma_update(None, "cache_size", -16_000i64);
    let _ = c.pragma_update(None, "temp_store", "MEMORY");
    let _ = c.pragma_update(None, "mmap_size", 268_435_456i64);
    c.set_prepared_statement_cache_capacity(256);
    Ok(c)
}

fn open_conn(path: &Path) -> MiniResult<Connection> {
    let c = Connection::open(path).map_err(db_err)?;
    c.busy_timeout(Duration::from_secs(10)).map_err(db_err)?;
    c.pragma_update(None, "journal_mode", "WAL")
        .map_err(db_err)?;
    c.pragma_update(None, "foreign_keys", "ON")
        .map_err(db_err)?;
    c.pragma_update(None, "synchronous", "NORMAL")
        .map_err(db_err)?;
    let _ = c.pragma_update(None, "cache_size", -64_000i64);
    let _ = c.pragma_update(None, "temp_store", "MEMORY");
    let _ = c.pragma_update(None, "mmap_size", 268_435_456i64);
    let _ = c.pragma_update(None, "journal_size_limit", 67_108_864i64);
    c.set_prepared_statement_cache_capacity(256);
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

impl Backend for SqliteBackend {
    fn run(&self, write: bool, f: &mut dyn FnMut(&mut dyn Tx) -> MiniResult<()>) -> MiniResult<()> {
        if write {
            let mut conn = self
                .writer
                .lock()
                .map_err(|_| MiniError::internal("writer poisoned"))?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(db_err)?;
            let mut stx = SqliteTx {
                tx: &tx,
                audit_log: Vec::new(),
                auth_dirty: std::cell::Cell::new(false),
                perm_dirty: std::cell::Cell::new(false),
            };
            f(&mut stx)?;
            return tx.commit().map_err(db_err);
        }
        let mut conn = self.checkout_reader()?;
        let result = (|| {
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Deferred)
                .map_err(db_err)?;
            let mut stx = SqliteTx {
                tx: &tx,
                audit_log: Vec::new(),
                auth_dirty: std::cell::Cell::new(false),
                perm_dirty: std::cell::Cell::new(false),
            };
            f(&mut stx)?;
            tx.commit().map_err(db_err)
        })();
        self.checkin_reader(conn);
        result
    }
}

pub fn db_err(e: rusqlite::Error) -> MiniError {
    if let rusqlite::Error::SqliteFailure(ref f, _) = e {
        if f.code == rusqlite::ErrorCode::ConstraintViolation {
            return MiniError::new(ErrorCode::Conflict, "already exists or still referenced");
        }
    }
    MiniError::internal(format!("database error: {e}"))
}

pub(crate) struct SqliteTx<'a> {
    tx: &'a Transaction<'a>,
    /// Audit rows inserted in this transaction (see [`Tx::take_audit_log`]).
    audit_log: Vec<AuditRow>,
    auth_dirty: std::cell::Cell<bool>,
    perm_dirty: std::cell::Cell<bool>,
}

// ---------------------------------------------------------------- row mapping

fn parse_col<T>(r: &Row, idx: usize, f: fn(&str) -> MiniResult<T>) -> rusqlite::Result<T> {
    let s: String = r.get(idx)?;
    f(&s).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(idx, rusqlite::types::Type::Text, Box::new(e))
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
    requested_by, requested_at, decided_by, decided_at, note";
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
    decided_at, note, created_at, expires_at";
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
const SNAP_COLS: &str = "id, org_id, token_hash, title, kind, content, visibility, workspace_id, project_id, created_by, created_at, expires_at, revoked_at, revoked_by, pinned_at, pinned_by";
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
        "task.create" => "task.created", "task.update" => "task.updated", "task.move" => "task.moved", "task.assign" => "task.assigned",
        "task.delete" => "task.deleted", "task.comment" => "task.commented", "task.approval.request" => "task.approval.requested",
        "task.approval.decide" => "task.approval.decided", "task.dependency.add" => "task.dependency.added",
        "task.dependency.remove" => "task.dependency.removed", "project.update" => "project.updated",
        "milestone.create" => "milestone.created", "milestone.update" => "milestone.updated", "milestone.delete" => "milestone.deleted",
        "project_update.create" => "project_update.created", "project_update.delete" => "project_update.deleted",
        "policy.publish" => "policy.published", "skill.publish" => "skill.published", "skill.retract" => "skill.retracted",
        "snapshot.create" => "snapshot.created", "snapshot.revoke" => "snapshot.revoked",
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
const MESSAGE_COLS: &str =
    "id, conversation_id, seq, from_address, sender_id, via, client_id, subject, body, mentions_json, reply_to, hops, at";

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
    let mentions: Vec<Address> = serde_json::from_str(&r.get::<_, String>(9)?)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(9, rusqlite::types::Type::Text, Box::new(e)))?;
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

impl SqliteTx<'_> {
    pub(crate) fn one<T>(
        &self,
        sql: &str,
        p: impl rusqlite::Params,
        f: impl FnOnce(&Row) -> rusqlite::Result<T>,
    ) -> MiniResult<Option<T>> {
        let mut st = self.tx.prepare_cached(sql).map_err(db_err)?;
        st.query_row(p, f).optional().map_err(db_err)
    }
    pub(crate) fn many<T>(
        &self,
        sql: &str,
        p: impl rusqlite::Params,
        f: impl FnMut(&Row) -> rusqlite::Result<T>,
    ) -> MiniResult<Vec<T>> {
        let mut st = self.tx.prepare_cached(sql).map_err(db_err)?;
        let rows = st.query_map(p, f).map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }
    pub(crate) fn exec(&self, sql: &str, p: impl rusqlite::Params) -> MiniResult<u64> {
        let mut st = self.tx.prepare_cached(sql).map_err(db_err)?;
        let n = st.execute(p).map(|n| n as u64).map_err(db_err)?;
        if n > 0 {
            // Sliding timestamp touches never alter auth or authorization validity.
            if !sql.starts_with("UPDATE tokens SET last_used_at")
                && !sql.starts_with("UPDATE devices SET last_seen_at")
            {
                if sql.contains("tokens") || sql.contains("devices") || sql.contains("users") {
                    self.auth_dirty.set(true);
                    self.perm_dirty.set(true);
                } else if sql.contains("org_members")
                    || sql.contains("workspace_members")
                    || sql.contains("project_members")
                    || sql.contains("conversation_members")
                    || sql.contains("policies")
                    || sql.contains("orgs")
                    || sql.contains("workspaces")
                    || sql.contains("projects")
                    || sql.contains("conversations")
                {
                    self.perm_dirty.set(true);
                }
            }
        }
        Ok(n)
    }
    fn count(&self, sql: &str) -> MiniResult<i64> {
        self.tx.query_row(sql, [], |r| r.get(0)).map_err(db_err)
    }
}

impl Tx for SqliteTx<'_> {
    fn setup_code_put(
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
    fn setup_code_get(&mut self) -> MiniResult<Option<(String, i64)>> {
        self.one(
            "SELECT code_hash, expires_at FROM setup_code WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    fn setup_code_delete(&mut self) -> MiniResult<()> {
        self.exec("DELETE FROM setup_code", [])?;
        Ok(())
    }
    fn user_count(&mut self) -> MiniResult<i64> {
        self.count("SELECT COUNT(*) FROM users")
    }
    fn insert_user(&mut self, u: &User, password_hash: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO users(id, email, name, password_hash, is_operator, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
            params![u.id, u.email, u.name, password_hash, u.is_operator as i64, u.created_at],
        )?;
        Ok(())
    }
    fn user_by_id(&mut self, id: &str) -> MiniResult<Option<User>> {
        self.one(
            &format!("SELECT {USER_COLS} FROM users WHERE id = ?1"),
            [id],
            user_row,
        )
    }
    fn user_by_email(&mut self, email: &str) -> MiniResult<Option<(User, String)>> {
        self.one(
            &format!("SELECT {USER_COLS}, password_hash FROM users WHERE email = ?1"),
            [email],
            |r| Ok((user_row(r)?, r.get(5)?)),
        )
    }
    fn set_operator(&mut self, user_id: &str, value: bool) -> MiniResult<()> {
        self.exec(
            "UPDATE users SET is_operator = ?2 WHERE id = ?1",
            params![user_id, value as i64],
        )?;
        Ok(())
    }

    fn insert_token(&mut self, t: &TokenRow, token_hash: &str) -> MiniResult<()> {
        self.exec(
            "INSERT INTO tokens(id, user_id, token_hash, device_id, kind, created_at, expires_at, last_used_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![t.id, t.user_id, token_hash, t.device_id, t.kind.as_str(), t.created_at, t.expires_at, t.last_used_at],
        )?;
        Ok(())
    }
    fn token_by_hash(&mut self, token_hash: &str) -> MiniResult<Option<TokenRow>> {
        self.one(
            &format!("SELECT {TOKEN_COLS} FROM tokens WHERE token_hash = ?1"),
            [token_hash],
            token_row,
        )
    }
    fn touch_token(&mut self, id: &str, now: i64, expires_at: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE tokens SET last_used_at = ?2, expires_at = ?3 WHERE id = ?1",
            params![id, now, expires_at],
        )?;
        Ok(())
    }
    fn touch_device(&mut self, id: &str, now: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE devices SET last_seen_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
        Ok(())
    }
    fn delete_token(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM tokens WHERE id = ?1", [id])?;
        Ok(())
    }
    fn delete_user_tokens(&mut self, user_id: &str) -> MiniResult<u64> {
        self.exec("DELETE FROM tokens WHERE user_id = ?1", [user_id])
    }
    fn delete_device_tokens(&mut self, device_id: &str) -> MiniResult<u64> {
        self.exec("DELETE FROM tokens WHERE device_id = ?1", [device_id])
    }
    fn delete_expired_tokens(&mut self, now: i64) -> MiniResult<u64> {
        self.exec("DELETE FROM tokens WHERE expires_at <= ?1", [now])
    }

    fn insert_device(&mut self, d: &Device) -> MiniResult<()> {
        self.exec(
            "INSERT INTO devices(id, user_id, name, os, mini_version, status, created_at, last_seen_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![d.id, d.user_id, d.name, d.os, d.mini_version, d.status.as_str(), d.created_at, d.last_seen_at],
        )?;
        Ok(())
    }
    fn device_by_id(&mut self, id: &str) -> MiniResult<Option<Device>> {
        self.one(
            &format!("SELECT {DEVICE_COLS} FROM devices d WHERE d.id = ?1"),
            [id],
            device_row,
        )
    }
    fn update_device(&mut self, d: &Device) -> MiniResult<()> {
        self.exec(
            "UPDATE devices SET name = ?2, os = ?3, mini_version = ?4, status = ?5, last_seen_at = ?6 WHERE id = ?1",
            params![d.id, d.name, d.os, d.mini_version, d.status.as_str(), d.last_seen_at],
        )?;
        Ok(())
    }
    fn devices_for_user(&mut self, user_id: &str) -> MiniResult<Vec<Device>> {
        self.many(
            &format!(
                "SELECT {DEVICE_COLS} FROM devices d WHERE d.user_id = ?1 ORDER BY d.created_at"
            ),
            [user_id],
            device_row,
        )
    }
    fn devices_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Device>> {
        self.many(
            &format!(
                "SELECT {DEVICE_COLS} FROM devices d JOIN org_members m ON m.user_id = d.user_id \
                 WHERE m.org_id = ?1 ORDER BY d.created_at"
            ),
            [org_id],
            device_row,
        )
    }

    fn insert_org(&mut self, o: &Org) -> MiniResult<()> {
        self.exec(
            "INSERT INTO orgs(id, slug, name, logo_svg, color, created_at, created_by, shared_bots) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![o.id, o.slug, o.name, o.logo_svg, o.color, o.created_at, o.created_by, o.shared_bots],
        )?;
        Ok(())
    }
    fn org_by_id(&mut self, id: &str) -> MiniResult<Option<Org>> {
        self.one(
            &format!("SELECT {ORG_COLS} FROM orgs o WHERE o.id = ?1"),
            [id],
            org_row,
        )
    }
    fn org_by_slug(&mut self, slug: &str) -> MiniResult<Option<Org>> {
        self.one(
            &format!("SELECT {ORG_COLS} FROM orgs o WHERE o.slug = ?1"),
            [slug],
            org_row,
        )
    }
    fn update_org(&mut self, o: &Org) -> MiniResult<()> {
        self.exec(
            "UPDATE orgs SET slug = ?2, name = ?3, logo_svg = ?4, color = ?5, shared_bots = ?6 WHERE id = ?1",
            params![o.id, o.slug, o.name, o.logo_svg, o.color, o.shared_bots],
        )?;
        Ok(())
    }
    fn portal_setting(&mut self, key: &str) -> MiniResult<Option<String>> {
        self.one("SELECT value FROM portal_settings WHERE key = ?1", [key], |r| r.get(0))
    }
    fn put_portal_setting(&mut self, key: &str, value: &str) -> MiniResult<()> {
        self.exec("INSERT INTO portal_settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value])?;
        Ok(())
    }
    fn rollouts_in_org(&mut self, org_id: &str) -> MiniResult<Vec<Rollout>> {
        let rows: Vec<String> =
            self.many("SELECT body FROM rollouts WHERE org_id = ?1 ORDER BY created_at DESC, id DESC", [org_id], |r| r.get(0))?;
        rows.iter().map(|b| rollout_from(b)).collect()
    }
    fn rollouts_of_subject(&mut self, subject_id: &str) -> MiniResult<Vec<Rollout>> {
        let rows: Vec<String> = self.many(
            "SELECT body FROM rollouts WHERE subject_id = ?1 ORDER BY created_at DESC, id DESC",
            [subject_id],
            |r| r.get(0),
        )?;
        rows.iter().map(|b| rollout_from(b)).collect()
    }
    fn rollout_by_id(&mut self, id: &str) -> MiniResult<Option<Rollout>> {
        let row: Option<String> = self.one("SELECT body FROM rollouts WHERE id = ?1", [id], |r| r.get(0))?;
        row.as_deref().map(rollout_from).transpose()
    }
    fn put_rollout(&mut self, r: &Rollout) -> MiniResult<()> {
        let body = serde_json::to_string(r).map_err(|e| MiniError::internal(e.to_string()))?;
        self.exec(
            "INSERT INTO rollouts(id, org_id, subject_kind, subject_id, stage, body, created_at, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(id) DO UPDATE SET \
             stage = excluded.stage, body = excluded.body, updated_at = excluded.updated_at",
            params![r.id, r.org_id, r.subject.kind.as_str(), r.subject.id, r.stage.as_str(), body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    fn all_orgs(&mut self) -> MiniResult<Vec<Org>> {
        self.many(
            &format!("SELECT {ORG_COLS} FROM orgs o ORDER BY o.created_at"),
            [],
            org_row,
        )
    }
    fn orgs_for_user(&mut self, user_id: &str) -> MiniResult<Vec<(Org, OrgMember)>> {
        self.many(
            &format!(
                "SELECT {ORG_COLS}, {MEMBER_COLS} FROM orgs o JOIN org_members m ON m.org_id = o.id \
                 WHERE m.user_id = ?1 AND m.status <> 'removed' ORDER BY o.name"
            ),
            [user_id],
            |r| Ok((org_row(r)?, member_row_at(r, 8)?)),
        )
    }
    fn upsert_org_member(&mut self, m: &OrgMember) -> MiniResult<()> {
        self.exec(
            "INSERT INTO org_members(org_id, user_id, role, status, joined_at, offboard_at, transfer_to, title, manager_user_id) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role, \
             status = excluded.status, joined_at = excluded.joined_at, offboard_at = excluded.offboard_at, \
             transfer_to = excluded.transfer_to, title = excluded.title, manager_user_id = excluded.manager_user_id",
            params![m.org_id, m.user_id, m.role.as_str(), m.status.as_str(), m.joined_at, m.offboard_at, m.transfer_to, m.title, m.manager_user_id],
        )?;
        Ok(())
    }
    fn org_member(&mut self, org_id: &str, user_id: &str) -> MiniResult<Option<OrgMember>> {
        self.one(
            &format!(
                "SELECT {MEMBER_COLS} FROM org_members m WHERE m.org_id = ?1 AND m.user_id = ?2"
            ),
            [org_id, user_id],
            |r| member_row_at(r, 0),
        )
    }
    fn org_members(&mut self, org_id: &str) -> MiniResult<Vec<(OrgMember, User)>> {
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
    fn offboarding_due(&mut self, now: i64) -> MiniResult<Vec<OrgMember>> {
        self.many(
            &format!(
                "SELECT {MEMBER_COLS} FROM org_members m WHERE m.status = 'offboarding' AND m.offboard_at <= ?1 ORDER BY m.offboard_at, m.org_id, m.user_id"
            ),
            [now],
            |r| member_row_at(r, 0),
        )
    }

    fn insert_workspace(&mut self, w: &Workspace) -> MiniResult<()> {
        self.exec(
            "INSERT INTO workspaces(id, org_id, slug, name, created_at, created_by, description, lead_user_id) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![w.id, w.org_id, w.slug, w.name, w.created_at, w.created_by, w.description, w.lead_user_id],
        )?;
        Ok(())
    }
    fn workspace_by_id(&mut self, id: &str) -> MiniResult<Option<Workspace>> {
        self.one(
            &format!("SELECT {WS_COLS} FROM workspaces WHERE id = ?1"),
            [id],
            ws_row,
        )
    }
    fn workspaces_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Workspace>> {
        self.many(
            &format!("SELECT {WS_COLS} FROM workspaces WHERE org_id = ?1 ORDER BY name"),
            [org_id],
            ws_row,
        )
    }
    fn update_workspace(&mut self, w: &Workspace) -> MiniResult<()> {
        self.exec(
            "UPDATE workspaces SET slug = ?2, name = ?3, description = ?4, lead_user_id = ?5 WHERE id = ?1",
            params![w.id, w.slug, w.name, w.description, w.lead_user_id],
        )?;
        Ok(())
    }
    fn delete_workspace(&mut self, id: &str) -> MiniResult<()> {
        self.exec(
            "DELETE FROM access_notices WHERE (scope_kind = 'workspace' AND scope_id = ?1) \
             OR (scope_kind = 'project' AND scope_id IN (SELECT id FROM projects WHERE workspace_id = ?1))",
            [id],
        )?;
        self.exec("DELETE FROM workspaces WHERE id = ?1", [id])?;
        Ok(())
    }
    fn insert_project(&mut self, p: &Project) -> MiniResult<()> {
        self.exec(
            "INSERT INTO projects(id, workspace_id, slug, name, description, status, target_date, lead_user_id, health, created_at, created_by) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![p.id, p.workspace_id, p.slug, p.name, p.description, p.status.as_str(), p.target_date, p.lead_user_id, p.health.map(ProjectHealth::as_str), p.created_at, p.created_by],
        )?;
        Ok(())
    }
    fn project_by_id(&mut self, id: &str) -> MiniResult<Option<Project>> {
        self.one(
            &format!("{PROJECT_SELECT} WHERE p.id = ?1"),
            [id],
            project_row,
        )
    }
    fn projects_for_workspace(&mut self, ws_id: &str) -> MiniResult<Vec<Project>> {
        self.many(
            &format!("{PROJECT_SELECT} WHERE p.workspace_id = ?1 ORDER BY p.name"),
            [ws_id],
            project_row,
        )
    }
    fn project_member_counts_for_workspace(
        &mut self,
        workspace_id: &str,
    ) -> MiniResult<Vec<(String, i64)>> {
        self.many("SELECT p.id, COUNT(pm.user_id) FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id WHERE p.workspace_id = ?1 GROUP BY p.id", [workspace_id], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    fn project_updates_for_workspace(
        &mut self,
        workspace_id: &str,
    ) -> MiniResult<Vec<ProjectUpdate>> {
        self.many(&format!("SELECT {PROJECT_UPDATE_COLS} FROM project_updates WHERE workspace_id = ?1 ORDER BY created_at DESC, id DESC"), [workspace_id], project_update_row)
    }
    fn project_summary_dependency_edges(
        &mut self,
        workspace_id: &str,
        project_id: Option<&str>,
    ) -> MiniResult<Vec<(String, String)>> {
        let (scope_column, scope_id) = match project_id {
            Some(id) => ("project_id", id),
            None => ("workspace_id", workspace_id),
        };
        self.many(
            &format!(
                "SELECT d.task_id, d.depends_on_task_id
                 FROM tasks a
                 JOIN task_dependencies d ON d.task_id = a.id
                 JOIN tasks b ON b.id = d.depends_on_task_id AND b.org_id = a.org_id
                 WHERE a.{scope_column} = ?1 AND a.project_id IS NOT NULL"
            ),
            [scope_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    fn update_project(&mut self, p: &Project) -> MiniResult<()> {
        self.exec("UPDATE projects SET slug = ?2, name = ?3, description = ?4, status = ?5, target_date = ?6, lead_user_id = ?7, health = ?8 WHERE id = ?1", params![p.id, p.slug, p.name, p.description, p.status.as_str(), p.target_date, p.lead_user_id, p.health.map(ProjectHealth::as_str)])?;
        Ok(())
    }
    fn delete_project(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM access_notices WHERE scope_kind = 'project' AND scope_id = ?1", [id])?;
        self.exec("DELETE FROM projects WHERE id = ?1", [id])?;
        Ok(())
    }
    fn milestones_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<Milestone>> {
        self.many(&format!("SELECT {MILESTONE_COLS} FROM milestones WHERE workspace_id = ?1 ORDER BY due_date, created_at, id"), [workspace_id], milestone_row)
    }
    fn milestones_for_project(&mut self, project_id: &str) -> MiniResult<Vec<Milestone>> {
        self.many(&format!("SELECT {MILESTONE_COLS} FROM milestones WHERE project_id = ?1 ORDER BY due_date, created_at, id"), [project_id], milestone_row)
    }
    fn milestone_by_id(&mut self, id: &str) -> MiniResult<Option<Milestone>> {
        self.one(
            &format!("SELECT {MILESTONE_COLS} FROM milestones WHERE id = ?1"),
            [id],
            milestone_row,
        )
    }
    fn insert_milestone(&mut self, m: &Milestone) -> MiniResult<()> {
        self.exec("INSERT INTO milestones(id, org_id, workspace_id, project_id, title, description, due_date, status, created_by, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)", params![m.id, m.org_id, m.workspace_id, m.project_id, m.title, m.description, m.due_date, m.status.as_str(), m.created_by, m.created_at, m.updated_at])?;
        Ok(())
    }
    fn update_milestone(&mut self, m: &Milestone) -> MiniResult<()> {
        self.exec("UPDATE milestones SET title = ?2, description = ?3, due_date = ?4, status = ?5, updated_at = ?6 WHERE id = ?1", params![m.id, m.title, m.description, m.due_date, m.status.as_str(), m.updated_at])?;
        Ok(())
    }
    fn delete_milestone(&mut self, id: &str) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET milestone_id = NULL WHERE milestone_id = ?1",
            [id],
        )?;
        self.exec("DELETE FROM milestones WHERE id = ?1", [id])?;
        Ok(())
    }
    fn insert_task_dependency(
        &mut self,
        task_id: &str,
        depends_on_task_id: &str,
        created_by: &str,
        created_at: i64,
    ) -> MiniResult<()> {
        self.exec("INSERT INTO task_dependencies(task_id, depends_on_task_id, created_by, created_at) VALUES (?1,?2,?3,?4)", params![task_id, depends_on_task_id, created_by, created_at])?;
        Ok(())
    }
    fn delete_task_dependency(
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
    fn task_dependencies(&mut self, task_id: &str) -> MiniResult<Vec<(String, String)>> {
        self.many("SELECT task_id, depends_on_task_id FROM task_dependencies WHERE task_id = ?1 ORDER BY depends_on_task_id", [task_id], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    fn task_dependency_edges(&mut self, org_id: &str) -> MiniResult<Vec<(String, String)>> {
        self.many("SELECT d.task_id, d.depends_on_task_id FROM task_dependencies d JOIN tasks a ON a.id = d.task_id JOIN tasks b ON b.id = d.depends_on_task_id WHERE a.org_id = ?1 AND b.org_id = ?1 ORDER BY d.task_id, d.depends_on_task_id", [org_id], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    fn task_dependency_count(&mut self, task_id: &str) -> MiniResult<i64> {
        self.one(
            "SELECT COUNT(*) FROM task_dependencies WHERE task_id = ?1",
            [task_id],
            |r| r.get(0),
        )?
        .ok_or_else(|| MiniError::internal("dependency count query returned no row"))
    }
    fn insert_portfolio(&mut self, p: &PortfolioRow) -> MiniResult<()> {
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
    fn portfolio_ids_for_user(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<String>> {
        self.many(
            "SELECT id FROM portfolios WHERE org_id = ?1 AND (lead_user_id = ?2 OR id IN (SELECT portfolio_id FROM portfolio_viewers WHERE user_id = ?2)) ORDER BY name, id",
            [org_id, user_id],
            |r| r.get(0),
        )
    }
    fn portfolio_by_id(&mut self, id: &str) -> MiniResult<Option<PortfolioRow>> {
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
    fn insert_portfolio_share(&mut self, s: &PortfolioShare) -> MiniResult<()> {
        self.exec(
            "INSERT INTO portfolio_shares(id, portfolio_id, project_id, kind, item_id, shared_by, shared_at, withdrawn_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![s.id, s.portfolio_id, s.project_id, s.kind, s.item_id, s.shared_by, s.shared_at, s.withdrawn_at],
        )?;
        Ok(())
    }
    fn portfolio_share_by_id(&mut self, id: &str) -> MiniResult<Option<PortfolioShare>> {
        self.one(
            &format!("{SHARE_SELECT} WHERE id = ?1"),
            [id],
            share_row,
        )
    }
    fn portfolio_share_by_item(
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
    fn portfolio_shares(&mut self, portfolio_id: &str) -> MiniResult<Vec<PortfolioShare>> {
        self.many(
            &format!("{SHARE_SELECT} WHERE portfolio_id = ?1 ORDER BY shared_at, id"),
            [portfolio_id],
            share_row,
        )
    }
    fn set_portfolio_share_withdrawn(&mut self, id: &str, at: Option<i64>) -> MiniResult<()> {
        self.exec(
            "UPDATE portfolio_shares SET withdrawn_at = ?2 WHERE id = ?1",
            params![id, at],
        )?;
        Ok(())
    }
    fn insert_portfolio_dependency(&mut self, d: &PortfolioDependency) -> MiniResult<()> {
        self.exec(
            "INSERT INTO portfolio_dependencies(id, portfolio_id, share_id, dependent_kind, dependent_id, dependent_project_id, created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![d.id, d.portfolio_id, d.share_id, d.dependent_kind, d.dependent_id, d.dependent_project_id, d.created_by, d.created_at],
        )?;
        Ok(())
    }
    fn portfolio_dependencies(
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
    fn portfolio_dependency_edges(
        &mut self,
        org_id: &str,
    ) -> MiniResult<Vec<(String, String, String, String)>> {
        self.many(
            "SELECT d.dependent_kind, d.dependent_id, s.kind, s.item_id FROM portfolio_dependencies d JOIN portfolio_shares s ON s.id = d.share_id JOIN portfolios p ON p.id = d.portfolio_id WHERE p.org_id = ?1 ORDER BY d.id",
            [org_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
    }
    fn insert_portfolio_review(&mut self, r: &PortfolioReview) -> MiniResult<()> {
        self.exec(
            "INSERT INTO portfolio_reviews(id, portfolio_id, reviewed_by, reviewed_at, snapshot) VALUES (?1,?2,?3,?4,?5)",
            params![r.id, r.portfolio_id, r.reviewed_by, r.reviewed_at, r.snapshot],
        )?;
        Ok(())
    }
    fn latest_portfolio_review(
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
    fn insert_project_update(&mut self, u: &ProjectUpdate) -> MiniResult<()> {
        self.exec("INSERT INTO project_updates(id, project_id, org_id, workspace_id, author_id, health, title, body, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)", params![u.id, u.project_id, u.org_id, u.workspace_id, u.author_id, u.health.as_str(), u.title, u.body, u.created_at])?;
        Ok(())
    }
    fn project_update_by_id(&mut self, id: &str) -> MiniResult<Option<ProjectUpdate>> {
        self.one(
            &format!("SELECT {PROJECT_UPDATE_COLS} FROM project_updates WHERE id = ?1"),
            [id],
            project_update_row,
        )
    }
    fn project_updates(&mut self, project_id: &str, limit: i64) -> MiniResult<Vec<ProjectUpdate>> {
        self.many(&format!("SELECT {PROJECT_UPDATE_COLS} FROM project_updates WHERE project_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2"), params![project_id, limit], project_update_row)
    }
    fn delete_project_update(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM project_updates WHERE id = ?1", [id])?;
        Ok(())
    }
    fn insert_decision_version(&mut self, v: &DecisionVersion) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO decision_versions({DECISION_VERSION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)"),
            params![
                v.task_id, v.version, v.base_version, v.status.as_str(), v.owner_id, v.outcome, v.rationale,
                js(&v.evidence), v.review_date, v.created_by, v.created_at, v.decided_by, v.decided_at
            ],
        )?;
        Ok(())
    }
    fn decision_versions(&mut self, task_id: &str) -> MiniResult<Vec<DecisionVersion>> {
        self.many(
            &format!("SELECT {DECISION_VERSION_COLS} FROM decision_versions WHERE task_id = ?1 ORDER BY version"),
            [task_id],
            decision_version_row,
        )
    }
    fn decide_decision_version(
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
    fn insert_decision_ref(&mut self, r: &DecisionRef) -> MiniResult<bool> {
        Ok(self.exec(
            &format!("INSERT OR IGNORE INTO decision_refs({DECISION_REF_COLS}) VALUES (?1,?2,?3,?4,?5,?6)"),
            params![r.decision_task_id, r.ref_kind.as_str(), r.ref_id, r.version, r.created_by, r.created_at],
        )? == 1)
    }
    fn decision_refs_for_work(&mut self, kind: DecisionLinkKind, id: &str) -> MiniResult<Vec<DecisionRef>> {
        self.many(
            &format!("SELECT {DECISION_REF_COLS} FROM decision_refs WHERE ref_kind = ?1 AND ref_id = ?2 ORDER BY created_at, version"),
            params![kind.as_str(), id],
            decision_ref_row,
        )
    }
    fn decision_refs_for_decision(&mut self, task_id: &str) -> MiniResult<Vec<DecisionRef>> {
        self.many(
            &format!("SELECT {DECISION_REF_COLS} FROM decision_refs WHERE decision_task_id = ?1 ORDER BY created_at, version"),
            [task_id],
            decision_ref_row,
        )
    }
    fn scope_members(&mut self, scope: MemberScope, id: &str) -> MiniResult<Vec<ScopeMember>> {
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
    fn scope_member_role(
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
    fn scope_roles_for_user(&mut self, user_id: &str) -> MiniResult<Vec<(MemberScope, String, String)>> {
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
    fn set_scope_member(
        &mut self,
        scope: MemberScope,
        id: &str,
        user_id: &str,
        role: &str,
    ) -> MiniResult<()> {
        let (table, col) = member_table(scope);
        self.exec(
            &format!(
                "INSERT INTO {table}({col}, user_id, role) VALUES (?1,?2,?3) \
                 ON CONFLICT({col}, user_id) DO UPDATE SET role = excluded.role"
            ),
            [id, user_id, role],
        )?;
        Ok(())
    }
    fn clear_scope_members(&mut self, scope: MemberScope, id: &str) -> MiniResult<()> {
        let (table, col) = member_table(scope);
        self.exec(&format!("DELETE FROM {table} WHERE {col} = ?1"), [id])?;
        Ok(())
    }
    fn remove_scope_member(&mut self, scope: MemberScope, id: &str, user_id: &str) -> MiniResult<u64> {
        let (table,col)=member_table(scope);
        self.exec(&format!("DELETE FROM {table} WHERE {col}=?1 AND user_id=?2"),params![id,user_id])
    }
    fn remove_user_from_org_scopes(&mut self, org_id: &str, user_id: &str) -> MiniResult<()> {
        self.exec(
            "DELETE FROM project_members WHERE user_id = ?2 AND project_id IN \
             (SELECT p.id FROM projects p JOIN workspaces w ON w.id = p.workspace_id WHERE w.org_id = ?1)",
            [org_id, user_id],
        )?;
        self.exec(
            "DELETE FROM workspace_members WHERE user_id = ?2 AND workspace_id IN \
             (SELECT id FROM workspaces WHERE org_id = ?1)",
            [org_id, user_id],
        )?;
        Ok(())
    }

    fn insert_invite(&mut self, i: &Invite, token_hash: &str) -> MiniResult<()> {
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
    fn invite_by_id(&mut self, id: &str) -> MiniResult<Option<Invite>> {
        self.one(
            &format!("SELECT {INVITE_COLS} FROM invites WHERE id = ?1"),
            [id],
            invite_row,
        )
    }
    fn invite_by_token_hash(&mut self, token_hash: &str) -> MiniResult<Option<Invite>> {
        self.one(
            &format!("SELECT {INVITE_COLS} FROM invites WHERE token_hash = ?1"),
            [token_hash],
            invite_row,
        )
    }
    fn invites_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Invite>> {
        self.many(
            &format!(
                "SELECT {INVITE_COLS} FROM invites WHERE org_id = ?1 ORDER BY created_at DESC"
            ),
            [org_id],
            invite_row,
        )
    }
    fn update_invite(&mut self, i: &Invite) -> MiniResult<()> {
        self.exec(
            "UPDATE invites SET accepted_at = ?2, accepted_by = ?3, revoked_at = ?4 WHERE id = ?1",
            params![i.id, i.accepted_at, i.accepted_by, i.revoked_at],
        )?;
        Ok(())
    }

    fn package_by_id(&mut self, id: &str) -> MiniResult<Option<Package>> {
        self.one(
            &format!("SELECT {PACKAGE_COLS} FROM packages WHERE id = ?1"),
            [id],
            package_row,
        )
    }
    fn insert_package(&mut self, p: &Package) -> MiniResult<()> {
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
    fn update_package(&mut self, p: &Package) -> MiniResult<()> {
        self.exec(
            "UPDATE packages SET name = ?2, description = ?3, category = ?4, icon_svg = ?5, publisher_user_id = ?6, \
             publisher_org_id = ?7, updated_at = ?8 WHERE id = ?1",
            params![p.id, p.name, p.description, p.category, p.icon_svg, p.publisher_user_id, p.publisher_org_id, p.updated_at],
        )?;
        Ok(())
    }
    fn package_count(&mut self) -> MiniResult<i64> {
        self.count("SELECT COUNT(*) FROM packages")
    }
    fn insert_version(&mut self, v: &PackageVersion) -> MiniResult<()> {
        self.exec(
            "INSERT INTO package_versions(package_id, version, manifest_json, sha256, size, blob_key, scan_json, \
             created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![v.package_id, v.version, js(&v.manifest), v.sha256, v.size, v.blob_key, js(&v.scan), v.created_by, v.created_at],
        )?;
        Ok(())
    }
    fn version(&mut self, package_id: &str, version: &str) -> MiniResult<Option<PackageVersion>> {
        self.one(
            &format!("SELECT {VERSION_COLS} FROM package_versions WHERE package_id = ?1 AND version = ?2"),
            [package_id, version],
            version_row,
        )
    }
    fn versions(&mut self, package_id: &str) -> MiniResult<Vec<PackageVersion>> {
        self.many(
            &format!("SELECT {VERSION_COLS} FROM package_versions WHERE package_id = ?1 ORDER BY created_at"),
            [package_id],
            version_row,
        )
    }
    fn set_version_block(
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
    fn version_count(&mut self) -> MiniResult<(i64, i64)> {
        self.tx
            .query_row(
                "SELECT COUNT(*), COALESCE(SUM(size), 0) FROM package_versions",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(db_err)
    }
    fn insert_listing(&mut self, l: &Listing) -> MiniResult<()> {
        self.exec(
            "INSERT INTO listings(id, package_id, version, scope_kind, scope_id, org_id, availability, status, \
             requested_by, requested_at, decided_by, decided_at, note) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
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
                l.note
            ],
        )?;
        Ok(())
    }
    fn listing_by_id(&mut self, id: &str) -> MiniResult<Option<Listing>> {
        self.one(
            &format!("SELECT {LISTING_COLS} FROM listings WHERE id = ?1"),
            [id],
            listing_row,
        )
    }
    fn update_listing(&mut self, l: &Listing) -> MiniResult<()> {
        self.exec(
            "UPDATE listings SET availability = ?2, status = ?3, decided_by = ?4, decided_at = ?5, note = ?6 WHERE id = ?1",
            params![l.id, l.availability.as_str(), l.status.as_str(), l.decided_by, l.decided_at, l.note],
        )?;
        Ok(())
    }
    fn listings(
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
    fn listings_for_package(&mut self, package_id: &str) -> MiniResult<Vec<Listing>> {
        self.many(
            &format!(
                "SELECT {LISTING_COLS} FROM listings WHERE package_id = ?1 ORDER BY requested_at"
            ),
            [package_id],
            listing_row,
        )
    }
    fn approved_listings_in(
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
        let sql = format!(
            "SELECT {LISTING_COLS} FROM listings WHERE status = 'approved' AND ({}) ORDER BY requested_at",
            clauses.join(" OR ")
        );
        let mut st = self.tx.prepare(&sql).map_err(db_err)?;
        let rows = st
            .query_map(rusqlite::params_from_iter(args.iter()), listing_row)
            .map_err(db_err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_err)
    }
    fn listings_for_scope(&mut self, kind: ScopeKind, scope_id: &str) -> MiniResult<Vec<Listing>> {
        self.many(
            &format!("SELECT {LISTING_COLS} FROM listings WHERE scope_kind = ?1 AND scope_id = ?2"),
            [scope_str(kind), scope_id],
            listing_row,
        )
    }

    fn insert_template(&mut self, t: &Template) -> MiniResult<()> {
        self.exec(
            "INSERT INTO templates(id, org_id, scope_kind, scope_id, name, items_json, updated_by, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![t.id, t.org_id, scope_str(t.scope_kind), t.scope_id, t.name, js(&t.items), t.updated_by, t.updated_at],
        )?;
        Ok(())
    }
    fn template_by_id(&mut self, id: &str) -> MiniResult<Option<Template>> {
        self.one(
            &format!("SELECT {TEMPLATE_COLS} FROM templates WHERE id = ?1"),
            [id],
            template_row,
        )
    }
    fn update_template(&mut self, t: &Template) -> MiniResult<()> {
        self.exec(
            "UPDATE templates SET scope_kind = ?2, scope_id = ?3, name = ?4, items_json = ?5, updated_by = ?6, \
             updated_at = ?7 WHERE id = ?1",
            params![t.id, scope_str(t.scope_kind), t.scope_id, t.name, js(&t.items), t.updated_by, t.updated_at],
        )?;
        Ok(())
    }
    fn delete_template(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM templates WHERE id = ?1", [id])?;
        Ok(())
    }
    fn templates_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Template>> {
        self.many(
            &format!("SELECT {TEMPLATE_COLS} FROM templates WHERE org_id = ?1 ORDER BY updated_at"),
            [org_id],
            template_row,
        )
    }
    fn delete_templates_for_scope(&mut self, kind: ScopeKind, scope_id: &str) -> MiniResult<()> {
        self.exec(
            "DELETE FROM templates WHERE scope_kind = ?1 AND scope_id = ?2",
            [scope_str(kind), scope_id],
        )?;
        Ok(())
    }

    fn policies_for_org(&mut self, org_id: &str) -> MiniResult<Vec<Policy>> {
        self.many(
            &format!("SELECT {POLICY_COLS} FROM policies WHERE org_id = ?1 ORDER BY area, version"),
            [org_id],
            policy_row,
        )
    }
    fn policy_draft(&mut self, org_id: &str, area: PolicyArea) -> MiniResult<Option<Policy>> {
        self.one(
            &format!("SELECT {POLICY_COLS} FROM policies WHERE org_id = ?1 AND area = ?2 AND is_draft = 1"),
            [org_id, area.as_str()],
            policy_row,
        )
    }
    fn policy_published(&mut self, org_id: &str, area: PolicyArea) -> MiniResult<Option<Policy>> {
        self.one(
            &format!(
                "SELECT {POLICY_COLS} FROM policies WHERE org_id = ?1 AND area = ?2 AND is_draft = 0 \
                 ORDER BY version DESC LIMIT 1"
            ),
            [org_id, area.as_str()],
            policy_row,
        )
    }
    fn insert_policy(&mut self, p: &Policy) -> MiniResult<()> {
        self.exec(
            "INSERT INTO policies(id, org_id, area, version, json, published_by, published_at, is_draft) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![p.id, p.org_id, p.area.as_str(), p.version, js(&p.json), p.published_by, p.published_at, p.is_draft as i64],
        )?;
        Ok(())
    }
    fn update_policy(&mut self, p: &Policy) -> MiniResult<()> {
        self.exec(
            "UPDATE policies SET version = ?2, json = ?3, published_by = ?4, published_at = ?5, is_draft = ?6 WHERE id = ?1",
            params![p.id, p.version, js(&p.json), p.published_by, p.published_at, p.is_draft as i64],
        )?;
        Ok(())
    }
    fn insert_policy_preview(&mut self, p: &crate::policy_preview::PreviewRow) -> MiniResult<()> {
        let report = serde_json::to_string(&p.report).map_err(|e| MiniError::internal(e.to_string()))?;
        self.exec(
            "INSERT INTO policy_previews(id, org_id, area, draft_hash, draft_version, base_version, created_by, created_at, report) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![p.id, p.org_id, p.area, p.draft_hash, p.draft_version, p.base_version, p.created_by, p.created_at, report],
        )?;
        Ok(())
    }
    fn policy_preview(&mut self, org_id: &str, id: &str) -> MiniResult<Option<crate::policy_preview::PreviewRow>> {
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

    fn insert_agent_request(&mut self, r: &AgentRequest) -> MiniResult<()> {
        self.exec(
            "INSERT INTO agent_requests(id, org_id, user_id, summary, detail_json, risk, status, routed_to_role, \
             decided_by, decided_at, note, created_at, expires_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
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
                r.expires_at
            ],
        )?;
        Ok(())
    }
    fn agent_request_by_id(&mut self, id: &str) -> MiniResult<Option<AgentRequest>> {
        self.one(
            &format!("SELECT {AREQ_COLS} FROM agent_requests WHERE id = ?1"),
            [id],
            areq_row,
        )
    }
    fn update_agent_request(&mut self, r: &AgentRequest) -> MiniResult<()> {
        self.exec(
            "UPDATE agent_requests SET status = ?2, decided_by = ?3, decided_at = ?4, note = ?5 WHERE id = ?1",
            params![r.id, r.status.as_str(), r.decided_by, r.decided_at, r.note],
        )?;
        Ok(())
    }
    fn agent_requests_for_org(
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

    fn insert_audit(&mut self, a: &AuditRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO audit(id, org_id, actor_user_id, actor_kind, action, target_kind, target_id, detail_json, at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![a.id, a.org_id, a.actor_user_id, a.actor_kind, a.action, a.target_kind, a.target_id, js(&a.detail), a.at],
        )?;
        if let Some(org_id) = a.org_id.as_deref().filter(|_| a.action != "webhook.test") {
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
    fn audit_day_counts(&mut self, org_id: &str, since: i64) -> MiniResult<Vec<(i64, i64)>> {
        self.many(
            "SELECT (at / 86400000) AS day_bucket, COUNT(*) FROM audit WHERE org_id = ?1 AND at >= ?2 GROUP BY day_bucket ORDER BY day_bucket",
            params![org_id, since],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }
    fn pool(&mut self) -> &mut dyn crate::compute_pool::store::PoolTx {
        self
    }
    fn take_audit_log(&mut self) -> Vec<AuditRow> {
        std::mem::take(&mut self.audit_log)
    }
    fn dirty_flags(&mut self) -> (bool, bool) {
        (self.auth_dirty.get(), self.perm_dirty.get())
    }
    fn audit(&mut self, q: &AuditQuery) -> MiniResult<Vec<AuditRow>> {
        self.many(
            &format!(
                "SELECT {AUDIT_COLS} FROM audit WHERE (?1 IS NULL OR org_id = ?1) AND (?2 IS NULL OR actor_user_id = ?2) \
                 AND (?3 IS NULL OR action = ?3 OR action LIKE ?3 || '.%') AND (?4 IS NULL OR at >= ?4) \
                 AND (?5 IS NULL OR target_kind = ?5 OR target_id LIKE '%' || ?5 || '%') \
                 ORDER BY at DESC, id DESC LIMIT ?6"
            ),
            params![q.org_id, q.actor, q.action, q.since, q.target, q.limit],
            audit_row,
        )
    }

    fn board_by_key(&mut self, key: &str) -> MiniResult<Option<Board>> {
        self.one(
            &format!("SELECT {BOARD_COLS} FROM task_boards WHERE scope_key = ?1"),
            [key],
            board_row,
        )
    }
    fn insert_board(&mut self, b: &Board) -> MiniResult<()> {
        self.exec(
            "INSERT INTO task_boards(id, scope_key, org_id, workspace_id, project_id, columns_json, created_at, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![b.id, b.key, b.org_id, b.workspace_id, b.project_id, js(&b.columns), b.created_at, b.updated_at],
        )?;
        Ok(())
    }
    fn update_board(&mut self, b: &Board) -> MiniResult<()> {
        self.exec(
            "UPDATE task_boards SET columns_json = ?2, updated_at = ?3 WHERE id = ?1",
            params![b.id, js(&b.columns), b.updated_at],
        )?;
        Ok(())
    }
    fn tasks_for_board(&mut self, board_id: &str) -> MiniResult<Vec<TaskRow>> {
        self.many(&format!("SELECT {TASK_COLS} FROM tasks WHERE board_id = ?1 ORDER BY position, created_at, id"), [board_id], task_row)
    }
    fn tasks_for_org(&mut self, org_id: &str, assignee: Option<&Address>) -> MiniResult<Vec<TaskRow>> {
        self.many(
            &format!("SELECT {TASK_COLS} FROM tasks WHERE org_id = ?1 AND (?2 IS NULL OR assignee = ?2) ORDER BY created_at DESC, id"),
            params![org_id, assignee.map(Address::to_string)],
            task_row,
        )
    }
    fn task_by_id(&mut self, id: &str) -> MiniResult<Option<TaskRow>> {
        self.one(
            &format!("SELECT {TASK_COLS} FROM tasks WHERE id = ?1"),
            [id],
            task_row,
        )
    }
    fn tasks_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<TaskRow>> {
        self.many(&format!("SELECT {TASK_COLS} FROM tasks WHERE workspace_id = ?1 ORDER BY created_at DESC, id"), [workspace_id], task_row)
    }
    fn tasks_for_project(&mut self, project_id: &str) -> MiniResult<Vec<TaskRow>> {
        self.many(
            &format!(
                "SELECT {TASK_COLS} FROM tasks WHERE project_id = ?1 ORDER BY created_at DESC, id"
            ),
            [project_id],
            task_row,
        )
    }
    fn insert_task(&mut self, t: &TaskRow) -> MiniResult<()> {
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
    fn set_task_assignment(&mut self, id: &str, assigned_by: Option<&Address>, assigned_via: bool, assigned_app: Option<&str>, work: Option<&TaskWork>) -> MiniResult<()> {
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
    fn held_report_text(&mut self, task_id: &str, run: &str, hash: &str) -> MiniResult<Option<String>> {
        self.one("SELECT body FROM task_held_reports WHERE task_id = ?1 AND run = ?2 AND hash = ?3", params![task_id, run, hash], |r| r.get(0))
    }
    fn put_held_report(&mut self, task_id: &str, run: &str, hash: &str, body: &str, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO task_held_reports(task_id, run, hash, body, created_at) VALUES (?1,?2,?3,?4,?5) \
             ON CONFLICT(task_id) DO UPDATE SET run = excluded.run, hash = excluded.hash, body = excluded.body, created_at = excluded.created_at",
            params![task_id, run, hash, body, at],
        )?;
        Ok(())
    }
    fn delete_held_report(&mut self, task_id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM task_held_reports WHERE task_id = ?1", [task_id])?;
        Ok(())
    }
    fn held_reports_before(&mut self, before: i64, limit: usize) -> MiniResult<Vec<(String, String, String)>> {
        self.many(
            "SELECT task_id, run, hash FROM task_held_reports WHERE created_at < ?1 ORDER BY created_at LIMIT ?2",
            params![before, limit as i64],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    }
    fn task_work_swap(&mut self, id: &str, from: WorkState, fence: WorkFence<'_>, next: &TaskWork, at: i64) -> MiniResult<bool> {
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
    fn task_work_renew(&mut self, id: &str, host: &str, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE tasks SET claimed_at = ?3 WHERE id = ?1 AND work_state IN ('claimed','running') AND claimed_by_host = ?2",
            params![id, host, at],
        )?;
        Ok(n == 1)
    }
    fn work_for_owner(&mut self, org_id: &str, owner: &str) -> MiniResult<Vec<TaskRow>> {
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
    fn dispatch_pause(&mut self, task_id: &str) -> MiniResult<Option<DispatchPause>> {
        self.one(&format!("SELECT {PAUSE_COLS} FROM p56_dispatch_pauses WHERE task_id = ?1"), [task_id], pause_row)
    }
    fn dispatch_pauses_for_org(&mut self, org_id: &str) -> MiniResult<Vec<DispatchPause>> {
        self.many(&format!("SELECT {PAUSE_COLS} FROM p56_dispatch_pauses WHERE org_id = ?1 ORDER BY task_id"), [org_id], pause_row)
    }
    fn dispatch_pause_swap(&mut self, n: &DispatchPause, expect: i64) -> MiniResult<bool> {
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
    fn adopt_legacy_bot_tasks(&mut self, org_id: &str, creator: &str, label: &str, address: &Address) -> MiniResult<Vec<String>> {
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
    fn rename_bot_tasks(&mut self, org_id: &str, address: &Address, name: &str) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET assignee_label = ?3 WHERE org_id = ?1 AND assignee = ?2 AND COALESCE(assignee_label, '') <> ?3",
            params![org_id, address.to_string(), name],
        )?;
        Ok(())
    }
    fn bot_members(&mut self, org_id: &str) -> MiniResult<Vec<BotMember>> {
        self.many(&format!("SELECT {BOT_MEMBER_COLS} FROM org_bot_members WHERE org_id = ?1 ORDER BY name COLLATE NOCASE, address"), [org_id], bot_member_row)
    }
    fn bot_member(&mut self, org_id: &str, address: &Address) -> MiniResult<Option<BotMember>> {
        self.one(&format!("SELECT {BOT_MEMBER_COLS} FROM org_bot_members WHERE org_id = ?1 AND address = ?2"), params![org_id, address.to_string()], bot_member_row)
    }
    fn put_bot_member(&mut self, m: &BotMember) -> MiniResult<()> {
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
    fn delete_bot_member(&mut self, org_id: &str, address: &Address) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM org_bot_members WHERE org_id = ?1 AND address = ?2", params![org_id, address.to_string()])? == 1)
    }
    fn update_task(&mut self, t: &TaskRow) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET title = ?2, notes = ?3, column_id = ?4, position = ?5, assignee = ?6, assignee_label = ?7, \
             due = ?8, labels_json = ?9, updated_at = ?10, updated_by = ?11, fields_json = ?12, milestone_id = ?13,
             risk = ?14, approval_status = ?15, approved_by = ?16, approved_at = ?17, content_by_json = ?18 WHERE id = ?1",
            params![t.id, t.title, t.notes, t.column_id, t.position, t.assignee.as_ref().map(Address::to_string), t.assignee_label, t.due, js(&t.labels), t.updated_at, t.updated_by, js(&t.fields), t.milestone_id, t.risk.as_str(), t.approval_status, t.approved_by, t.approved_at, writers_json(&t.content_by)],
        )?;
        Ok(())
    }
    fn set_task_position(&mut self, id: &str, column: &str, position: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE tasks SET column_id = ?2, position = ?3 WHERE id = ?1",
            params![id, column, position],
        )?;
        Ok(())
    }
    fn delete_task(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM tasks WHERE id = ?1", [id])?;
        Ok(())
    }
    fn discussion_meta(&mut self, comment: &str) -> MiniResult<Value> {
        let parent: Option<String> = self.one("SELECT parent_id FROM task_comment_threads WHERE comment_id=?1", [comment], |r| r.get(0))?;
        let reactions = self.many("SELECT emoji,user_id FROM task_reactions WHERE comment_id=?1 ORDER BY emoji,user_id", [comment], |r| Ok(serde_json::json!({"emoji":r.get::<_,String>(0)?,"userId":r.get::<_,String>(1)?})))?;
        Ok(serde_json::json!({"parentId":parent,"reactions":reactions}))
    }
    fn discussion_thread(&mut self, comment: &str, parent: &str) -> MiniResult<()> {
        self.exec("INSERT INTO task_comment_threads(comment_id,parent_id) VALUES(?1,?2)", params![comment,parent])?; Ok(())
    }
    fn discussion_react(&mut self, comment: &str, user: &str, emoji: &str) -> MiniResult<()> {
        let exists: Option<i64> = self.one("SELECT 1 FROM task_reactions WHERE comment_id=?1 AND user_id=?2 AND emoji=?3", params![comment,user,emoji], |r| r.get(0))?;
        if exists.is_some() { self.exec("DELETE FROM task_reactions WHERE comment_id=?1 AND user_id=?2 AND emoji=?3",params![comment,user,emoji])?; }
        else { self.exec("INSERT INTO task_reactions(comment_id,user_id,emoji) VALUES(?1,?2,?3)",params![comment,user,emoji])?; }
        Ok(())
    }
    fn notification_put(&mut self, org: &str, about: NotificationAbout<'_>, recipient: &str, sender: &str, body: &str) -> MiniResult<()> {
        let (kind, task, comment, conversation, message, address, state) = match about {
            NotificationAbout::TaskComment { task, comment } => ("mention", Some(task), Some(comment), None, None, None, None),
            NotificationAbout::Message { conversation, message } => ("mention", None, None, Some(conversation), Some(message), None, None),
            NotificationAbout::TaskAssigned { task, assignee } => ("task_assigned", Some(task), None, None, None, Some(assignee.to_string()), None),
            NotificationAbout::TaskWork { task, assignee, state } => ("task_work", Some(task), None, None, None, Some(assignee.to_string()), Some(state.as_str())),
            NotificationAbout::ReviewRequested { task } => ("review_requested", Some(task), None, None, None, None, None),
        };
        // A mention is kept once; an assignment, a work change or a new review request refreshes the one row of its task
        // (unread again, newest first).
        let on_conflict = if kind != "mention" {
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
    fn notifications(&mut self, org: &str, recipient: &str) -> MiniResult<Vec<Value>> {
        self.many(
            "SELECT n.id,n.task_id,n.comment_id,n.body,n.created_at,n.read_at,u.name,t.workspace_id,t.project_id,t.title, \
             n.conversation_id,n.message_id,c.scope_kind,c.scope_id,c.workspace_id,c.title,n.kind,n.address,n.state \
             FROM org_notifications n JOIN users u ON u.id=n.sender_id LEFT JOIN tasks t ON t.id=n.task_id LEFT JOIN conversations c ON c.id=n.conversation_id \
             WHERE n.org_id=?1 AND n.recipient_id=?2 ORDER BY n.created_at DESC LIMIT 100",
            params![org, recipient],
            |r| {
                let mut v = serde_json::json!({"id":r.get::<_,String>(0)?,"body":r.get::<_,String>(3)?,"createdAt":r.get::<_,i64>(4)?,"readAt":r.get::<_,Option<i64>>(5)?,"sender":r.get::<_,String>(6)?});
                if let Some(task) = r.get::<_, Option<String>>(1)? {
                    let kind = r.get::<_, String>(16)?;
                    if kind == "task_assigned" || kind == "task_work" {
                        v["assignee"] = r.get::<_, Option<String>>(17)?.into();
                        if kind == "task_work" {
                            v["state"] = r.get::<_, Option<String>>(18)?.into();
                        }
                        v["kind"] = kind.into();
                    } else if kind == "review_requested" {
                        v["kind"] = kind.into();
                    } else {
                        v["kind"] = "task".into();
                        v["commentId"] = r.get::<_, Option<String>>(2)?.into();
                    }
                    v["taskId"] = task.into();
                    v["workspaceId"] = r.get::<_, Option<String>>(7)?.into();
                    v["projectId"] = r.get::<_, Option<String>>(8)?.into();
                    v["title"] = r.get::<_, Option<String>>(9)?.into();
                } else {
                    let scope_kind = r.get::<_, Option<String>>(12)?;
                    let scope_id = r.get::<_, Option<String>>(13)?;
                    v["kind"] = "message".into();
                    v["conversationId"] = r.get::<_, Option<String>>(10)?.into();
                    v["messageId"] = r.get::<_, Option<String>>(11)?.into();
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
    fn notification_read(&mut self, org: &str, recipient: &str, id: &str) -> MiniResult<()> {
        self.exec("UPDATE org_notifications SET read_at=?1 WHERE id=?2 AND org_id=?3 AND recipient_id=?4",params![mini_contract::now_ms(),id,org,recipient])?;Ok(())
    }
    fn task_comments(&mut self, task_id: &str) -> MiniResult<Vec<TaskComment>> {
        self.many(
            "SELECT id, task_id, author_id, via, body, created_at, from_address FROM task_comments WHERE task_id = ?1 ORDER BY created_at, id",
            [task_id],
            comment_row,
        )
    }
    fn insert_task_comment(&mut self, c: &TaskComment) -> MiniResult<()> {
        self.exec(
            "INSERT INTO task_comments(id, task_id, author_id, via, body, created_at, from_address) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![c.id, c.task_id, c.author_id, c.via, c.body, c.created_at, c.from.as_ref().map(Address::to_string)],
        )?;
        Ok(())
    }
    fn task_comment_counts(
        &mut self,
        board_id: Option<&str>,
        org_id: Option<&str>,
    ) -> MiniResult<Vec<(String, i64)>> {
        self.many(
            "SELECT c.task_id, COUNT(*) FROM task_comments c JOIN tasks t ON t.id = c.task_id \
             WHERE (?1 IS NULL OR t.board_id = ?1) AND (?2 IS NULL OR t.org_id = ?2) GROUP BY c.task_id",
            params![board_id, org_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    }

    fn boards_in_scope(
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

    fn app_config(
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
    fn put_app_config(&mut self, row: &AppConfigRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO app_config(id, org_id, app_id, level, scope_id, values_json, updated_by, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8) \
             ON CONFLICT(org_id, app_id, level, scope_id) DO UPDATE SET values_json = excluded.values_json, \
             updated_by = excluded.updated_by, updated_at = excluded.updated_at",
            params![row.id, row.org_id, row.app_id, row.level, row.scope_id, js(&row.values), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    fn delete_app_config(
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
    fn app_configs_for_app(&mut self, org_id: &str, app_id: &str) -> MiniResult<Vec<AppConfigRow>> {
        self.many(
            &format!("SELECT {APPCFG_COLS} FROM app_config WHERE org_id = ?1 AND app_id = ?2 ORDER BY level, scope_id"),
            params![org_id, app_id],
            appcfg_row,
        )
    }
    fn app_configs_for_org(&mut self, org_id: &str) -> MiniResult<Vec<AppConfigRow>> {
        self.many(&format!("SELECT {APPCFG_COLS} FROM app_config WHERE org_id = ?1 ORDER BY app_id, level, scope_id"), [org_id], appcfg_row)
    }
    fn delete_app_config_scope(&mut self, level: &str, scope_id: &str) -> MiniResult<()> {
        self.exec(
            "DELETE FROM app_config WHERE level = ?1 AND scope_id = ?2",
            params![level, scope_id],
        )?;
        Ok(())
    }

    fn skills_latest(&mut self, org_id: &str) -> MiniResult<Vec<SkillRow>> {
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
    fn skill_versions(&mut self, org_id: &str, name: &str) -> MiniResult<Vec<SkillRow>> {
        self.many(
            &format!("SELECT {SKILL_COLS} FROM skills WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL ORDER BY version DESC"),
            [org_id, name],
            skill_row,
        )
    }
    fn skill_max_version(&mut self, org_id: &str, name: &str) -> MiniResult<i64> {
        let rows = self.many(
            "SELECT MAX(version) FROM skills WHERE org_id = ?1 AND name = ?2",
            [org_id, name],
            |r| r.get::<_, Option<i64>>(0),
        )?;
        Ok(rows.into_iter().flatten().next().unwrap_or(0))
    }
    fn insert_skill(&mut self, s: &SkillRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO skills(org_id, name, version, description, body, created_by, created_at, retracted_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,NULL)",
            params![s.org_id, s.name, s.version, s.description, s.body, s.created_by, s.created_at],
        )?;
        Ok(())
    }
    fn retract_skill(&mut self, org_id: &str, name: &str, at: i64) -> MiniResult<u64> {
        self.exec(
            "UPDATE skills SET retracted_at = ?3 WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL",
            params![org_id, name, at],
        )
    }
    // org model gateway
    fn gateway_config(&mut self, org_id: &str) -> MiniResult<Option<GatewayConfigRow>> {
        self.one("SELECT org_id, config_json, updated_by, updated_at FROM org_gateway_config WHERE org_id = ?1", [org_id], |r| {
            Ok(GatewayConfigRow { org_id: r.get(0)?, config: json_col(r, 1)?, updated_by: r.get(2)?, updated_at: r.get(3)? })
        })
    }
    fn put_gateway_config(&mut self, row: &GatewayConfigRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO org_gateway_config(org_id, config_json, updated_by, updated_at) VALUES (?1,?2,?3,?4) \
             ON CONFLICT(org_id) DO UPDATE SET config_json = excluded.config_json, updated_by = excluded.updated_by, \
             updated_at = excluded.updated_at",
            params![row.org_id, js(&row.config), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    fn gateway_usage_record(&mut self, org_id: &str, workspace_id: &str, user_id: &str, month_ym: &str, day_ymd: &str, add: &UsageTotals) -> MiniResult<()> {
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
    fn gateway_usage_sum(&mut self, org_id: &str, filter: &UsageFilter) -> MiniResult<UsageTotals> {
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
    fn gateway_usage_by_workspace(&mut self, org_id: &str, month_ym: &str) -> MiniResult<Vec<(String, UsageTotals)>> {
        self.many(
            "SELECT workspace_id, SUM(input_tokens), SUM(output_tokens), SUM(cost_micros), SUM(requests_count) \
             FROM org_gateway_usage WHERE org_id = ?1 AND month_ym = ?2 GROUP BY workspace_id ORDER BY SUM(cost_micros) DESC, workspace_id",
            params![org_id, month_ym],
            |r| Ok((r.get(0)?, UsageTotals { input_tokens: r.get(1)?, output_tokens: r.get(2)?, cost_micros: r.get(3)?, requests: r.get(4)? })),
        )
    }
    fn gateway_usage_by_user(&mut self, org_id: &str, month_ym: &str) -> MiniResult<Vec<(String, UsageTotals)>> {
        self.many(
            "SELECT user_id, SUM(input_tokens), SUM(output_tokens), SUM(cost_micros), SUM(requests_count) \
             FROM org_gateway_usage WHERE org_id = ?1 AND month_ym = ?2 GROUP BY user_id ORDER BY SUM(cost_micros) DESC, user_id",
            params![org_id, month_ym],
            |r| Ok((r.get(0)?, UsageTotals { input_tokens: r.get(1)?, output_tokens: r.get(2)?, cost_micros: r.get(3)?, requests: r.get(4)? })),
        )
    }
    fn gateway_request_insert(&mut self, g: &GatewayRequestRow) -> MiniResult<()> {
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
    fn gateway_request_finish(&mut self, id: &str, state: &str, reason: Option<&str>, u: &UsageTotals, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE org_gateway_requests SET state = ?2, reason = COALESCE(?3, reason), input_tokens = ?4, output_tokens = ?5, cost_micros = ?6, updated_at = ?7 \
             WHERE id = ?1 AND state = 'waiting'",
            params![id, state, reason, u.input_tokens, u.output_tokens, u.cost_micros, at],
        )?;
        Ok(n > 0)
    }
    fn gateway_idempotency_candidates(&mut self, org_id: &str, user_id: &str, key: &str) -> MiniResult<Vec<(String, String, i64)>> {
        self.many(
            "SELECT id, state, at FROM org_gateway_requests \
             WHERE org_id = ?1 AND user_id = ?2 AND client_request_id = ?3 AND state IN ('waiting', 'allowed') \
             ORDER BY at DESC, rowid DESC",
            params![org_id, user_id, key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
    }
    fn gateway_inflight_micros(&mut self, org_id: &str, workspace_id: Option<&str>, user_id: Option<&str>, since: i64) -> MiniResult<i64> {
        let v: Option<i64> = self.one(
            "SELECT COALESCE(SUM(cost_micros), 0) FROM org_gateway_requests WHERE org_id = ?1 AND state = 'waiting' AND at >= ?2 \
             AND (?3 IS NULL OR workspace_id = ?3) AND (?4 IS NULL OR user_id = ?4)",
            params![org_id, since, workspace_id, user_id],
            |r| r.get(0),
        )?;
        Ok(v.unwrap_or(0))
    }
    fn gateway_requests(&mut self, org_id: &str, f: &GatewayRequestFilter) -> MiniResult<Vec<GatewayRequestRow>> {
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
    fn gateway_run_totals(&mut self, org_id: &str, run_id: &str, user_id: Option<&str>) -> MiniResult<Vec<GatewayRunMemberTotals>> {
        self.many(
            "SELECT user_id,
                COALESCE(SUM(input_tokens) FILTER (WHERE state = 'allowed'), 0),
                COALESCE(SUM(output_tokens) FILTER (WHERE state = 'allowed'), 0),
                COALESCE(SUM(cost_micros) FILTER (WHERE state = 'allowed'), 0),
                COUNT(*) FILTER (WHERE state = 'allowed'), COUNT(*) FILTER (WHERE state = 'waiting'),
                COUNT(*) FILTER (WHERE state = 'declined'), COUNT(*) FILTER (WHERE state NOT IN ('allowed', 'waiting', 'declined')),
                COUNT(*) FILTER (WHERE state = 'allowed' AND reason = 'usage_estimated')
             FROM org_gateway_requests WHERE org_id = ?1 AND run_id = ?2 AND at >= 0 AND (?3 IS NULL OR user_id = ?3)
             GROUP BY user_id ORDER BY user_id",
            params![org_id, run_id, user_id],
            |r| Ok(GatewayRunMemberTotals {
                user_id: r.get(0)?,
                usage: UsageTotals { input_tokens: r.get(1)?, output_tokens: r.get(2)?, cost_micros: r.get(3)?, requests: r.get(4)? },
                waiting: r.get(5)?, declined: r.get(6)?, failed: r.get(7)?, estimated: r.get(8)?,
            }),
        )
    }

    // shared team bots
    fn bots_for_org(&mut self, org_id: &str) -> MiniResult<Vec<BotRow>> {
        self.many(&format!("SELECT {BOT_COLS} FROM org_bots WHERE org_id = ?1 ORDER BY name COLLATE NOCASE, created_at"), [org_id], bot_row)
    }
    fn bot_by_id(&mut self, id: &str) -> MiniResult<Option<BotRow>> {
        self.one(&format!("SELECT {BOT_COLS} FROM org_bots WHERE id = ?1"), [id], bot_row)
    }
    fn insert_bot(&mut self, b: &BotRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO org_bots({BOT_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)"),
            params![b.id, b.org_id, b.workspace_id, b.name, b.role, b.instructions, b.default_mode, b.recommended_model, b.schedule_hint, js(&b.allowed_actions), b.created_by, b.created_at, b.updated_at, b.tagline, b.look_json],
        )?;
        Ok(())
    }
    fn update_bot(&mut self, b: &BotRow) -> MiniResult<()> {
        self.exec(
            "UPDATE org_bots SET workspace_id = ?2, name = ?3, role = ?4, instructions = ?5, default_mode = ?6, recommended_model = ?7, \
             schedule_hint = ?8, allowed_actions_json = ?9, updated_at = ?10, tagline = ?11, look_json = ?12 WHERE id = ?1",
            params![b.id, b.workspace_id, b.name, b.role, b.instructions, b.default_mode, b.recommended_model, b.schedule_hint, js(&b.allowed_actions), b.updated_at, b.tagline, b.look_json],
        )?;
        Ok(())
    }
    fn delete_bot(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM org_bots WHERE id = ?1", [id])?;
        Ok(())
    }

    // org access
    fn org_access(&mut self, org_id: &str) -> MiniResult<Option<OrgAccessRow>> {
        self.one("SELECT org_id, config_json, updated_by, updated_at FROM org_access WHERE org_id = ?1", [org_id], access_row)
    }
    fn put_org_access(&mut self, row: &OrgAccessRow) -> MiniResult<()> {
        let mode = row.config.get("joinMode").and_then(Value::as_str).unwrap_or("invite_only").to_string();
        self.exec(
            "INSERT INTO org_access(org_id, join_mode, config_json, updated_by, updated_at) VALUES (?1,?2,?3,?4,?5) \
             ON CONFLICT(org_id) DO UPDATE SET join_mode = excluded.join_mode, config_json = excluded.config_json, \
             updated_by = excluded.updated_by, updated_at = excluded.updated_at",
            params![row.org_id, mode, js(&row.config), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    fn auto_join_access(&mut self) -> MiniResult<Vec<OrgAccessRow>> {
        self.many("SELECT org_id, config_json, updated_by, updated_at FROM org_access WHERE join_mode = 'domain_auto_join'", [], access_row)
    }

    fn insert_snapshot(&mut self, s: &SnapshotRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO snapshots({SNAP_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)"),
            params![
                s.id, s.org_id, s.token_hash, s.title, s.kind, s.content, s.visibility, s.workspace_id, s.project_id,
                s.created_by, s.created_at, s.expires_at, s.revoked_at, s.revoked_by, s.pinned_at, s.pinned_by
            ],
        )?;
        Ok(())
    }
    fn snapshot_by_id(&mut self, id: &str) -> MiniResult<Option<SnapshotRow>> {
        self.one(
            &format!("SELECT {SNAP_COLS} FROM snapshots WHERE id = ?1"),
            [id],
            snap_row,
        )
    }
    fn snapshot_by_token_hash(&mut self, token_hash: &str) -> MiniResult<Option<SnapshotRow>> {
        self.one(
            &format!("SELECT {SNAP_COLS} FROM snapshots WHERE token_hash = ?1"),
            [token_hash],
            snap_row,
        )
    }
    fn snapshots_for_org(&mut self, org_id: &str) -> MiniResult<Vec<SnapshotRow>> {
        self.many(&format!("SELECT {SNAP_COLS} FROM snapshots WHERE org_id = ?1 ORDER BY created_at DESC, id DESC"), [org_id], snap_row)
    }
    fn snapshots_for_project_search(&mut self, org_id: &str, project_id: &str) -> MiniResult<Vec<SnapshotRow>> {
        self.many(
            &format!(
                "SELECT {SNAP_COLS} FROM snapshots WHERE org_id = ?1 AND project_id = ?2 AND visibility = 'org' \
                 AND kind IN ('note', 'report') AND revoked_at IS NULL ORDER BY created_at DESC, id DESC"
            ),
            [org_id, project_id],
            snap_row,
        )
    }
    fn revoke_snapshot(&mut self, id: &str, at: i64, by: &str) -> MiniResult<bool> {
        Ok(self.exec("UPDATE snapshots SET revoked_at = ?2, revoked_by = ?3 WHERE id = ?1 AND revoked_at IS NULL", params![id, at, by])? > 0)
    }
    fn set_snapshot_pin(&mut self, id: &str, pin: Option<(i64, &str)>) -> MiniResult<bool> {
        let (at, by) = pin.map_or((None, None), |(at, by)| (Some(at), Some(by)));
        Ok(self.exec("UPDATE snapshots SET pinned_at = ?2, pinned_by = ?3 WHERE id = ?1", params![id, at, by])? > 0)
    }
    fn delete_expired_snapshots(&mut self, before: i64) -> MiniResult<u64> {
        self.exec("DELETE FROM snapshots WHERE expires_at < ?1", [before])
    }

    fn insert_handoff(&mut self, h: &HandoffRow) -> MiniResult<()> {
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
    fn handoff_by_id(&mut self, id: &str) -> MiniResult<Option<HandoffRow>> {
        self.one(&format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE id = ?1"), [id], handoff_row)
    }
    fn open_handoff_for_run(&mut self, from_user_id: &str, run_id: &str) -> MiniResult<Option<HandoffRow>> {
        self.one(
            &format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE from_user_id = ?1 AND run_id = ?2 AND status = 'offered'"),
            [from_user_id, run_id],
            handoff_row,
        )
    }
    fn handoffs_sent(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<HandoffRow>> {
        self.many(
            &format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE org_id = ?1 AND from_user_id = ?2 ORDER BY created_at DESC, id DESC"),
            [org_id, user_id],
            handoff_row,
        )
    }
    fn handoffs_received(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<HandoffRow>> {
        self.many(
            &format!("SELECT {HANDOFF_COLS} FROM run_handoffs WHERE org_id = ?1 AND to_user_id = ?2 ORDER BY created_at DESC, id DESC"),
            [org_id, user_id],
            handoff_row,
        )
    }
    fn decide_handoff(&mut self, d: &HandoffDecision) -> MiniResult<bool> {
        let changed = self.exec(
            "UPDATE run_handoffs SET status = ?3, version = version + 1, decided_at = ?4, decided_by = ?5, choice = ?6, \
             continue_step = ?7, reason = ?8 WHERE id = ?1 AND version = ?2 AND status = 'offered'",
            params![d.id, d.expected_version, d.status.as_str(), d.decided_at, d.decided_by, d.choice, d.continue_step, d.reason],
        )?;
        Ok(changed > 0)
    }
    fn expire_handoffs(&mut self, now: i64) -> MiniResult<Vec<HandoffRow>> {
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

    fn insert_work_order(&mut self, w: &WorkOrderRow) -> MiniResult<()> {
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
    fn work_order_by_id(&mut self, id: &str) -> MiniResult<Option<WorkOrderRow>> {
        self.one(&format!("SELECT {WORK_ORDER_COLS} FROM work_orders WHERE id = ?1"), [id], work_order_row)
    }
    fn work_order_by_key(&mut self, from_workspace_id: &str, dedupe_key: &str) -> MiniResult<Option<WorkOrderRow>> {
        self.one(
            &format!("SELECT {WORK_ORDER_COLS} FROM work_orders WHERE from_workspace_id = ?1 AND dedupe_key = ?2"),
            [from_workspace_id, dedupe_key],
            work_order_row,
        )
    }
    fn work_orders_for_workspace(&mut self, workspace_id: &str) -> MiniResult<Vec<WorkOrderRow>> {
        self.many(
            &format!("SELECT {WORK_ORDER_COLS} FROM work_orders WHERE from_workspace_id = ?1 OR to_workspace_id = ?1 ORDER BY created_at DESC, id DESC"),
            [workspace_id],
            work_order_row,
        )
    }
    fn update_work_order(&mut self, w: &WorkOrderRow, was: WorkOrderStatus) -> MiniResult<bool> {
        Ok(self.exec(
            "UPDATE work_orders SET status = ?3, decided_by = ?4, decided_at = ?5, owner_user_id = ?6, bot_id = ?7, result_json = ?8, history_json = ?9, updated_at = ?10 WHERE id = ?1 AND status = ?2",
            params![
                w.id, was.as_str(), w.status.as_str(), w.decided_by, w.decided_at, w.owner_user_id, w.bot_id,
                w.result.as_ref().map(js), js(&w.history), w.updated_at
            ],
        )? > 0)
    }

    fn release_insert_record(&mut self, r: &crate::release_decision::RecordRow) -> MiniResult<()> {
        self.release_insert_record_sql(r)
    }
    fn release_record(&mut self, id: &str) -> MiniResult<Option<crate::release_decision::RecordRow>> {
        self.release_record_sql(id)
    }
    fn release_records_for_org(&mut self, org_id: &str) -> MiniResult<Vec<crate::release_decision::RecordRow>> {
        self.release_records_for_org_sql(org_id)
    }
    fn release_freeze(&mut self, id: &str, version: i64, outcome: &str, at: i64) -> MiniResult<bool> {
        self.release_freeze_sql(id, version, outcome, at)
    }
    fn release_insert_version(&mut self, v: &crate::release_decision::VersionRow) -> MiniResult<()> {
        self.release_insert_version_sql(v)
    }
    fn release_versions(&mut self, record_id: &str) -> MiniResult<Vec<crate::release_decision::VersionRow>> {
        self.release_versions_sql(record_id)
    }
    fn release_insert_action(&mut self, a: &crate::release_decision::ActionRow) -> MiniResult<()> {
        self.release_insert_action_sql(a)
    }
    fn release_actions(&mut self, record_id: &str) -> MiniResult<Vec<crate::release_decision::ActionRow>> {
        self.release_actions_sql(record_id)
    }

    fn kits_latest(&mut self, org_id: &str) -> MiniResult<Vec<KitRow>> {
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
    fn kit_versions(&mut self, org_id: &str, name: &str) -> MiniResult<Vec<KitRow>> {
        self.many(
            &format!("SELECT {KIT_COLS} FROM kits WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL ORDER BY version DESC"),
            [org_id, name],
            kit_row,
        )
    }
    fn kit_max_version(&mut self, org_id: &str, name: &str) -> MiniResult<i64> {
        let rows = self.many("SELECT MAX(version) FROM kits WHERE org_id = ?1 AND name = ?2", [org_id, name], |r| {
            r.get::<_, Option<i64>>(0)
        })?;
        Ok(rows.into_iter().flatten().next().unwrap_or(0))
    }
    fn insert_kit(&mut self, k: &KitRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO kits(org_id, name, version, description, body, created_by, created_at, retracted_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,NULL)",
            params![k.org_id, k.name, k.version, k.description, k.body, k.created_by, k.created_at],
        )?;
        Ok(())
    }
    fn retract_kit(&mut self, org_id: &str, name: &str, at: i64) -> MiniResult<u64> {
        self.exec(
            "UPDATE kits SET retracted_at = ?3 WHERE org_id = ?1 AND name = ?2 AND retracted_at IS NULL",
            params![org_id, name, at],
        )
    }
    fn joint_run(&mut self, org_id: &str, id: &str) -> MiniResult<Option<JointRunRow>> {
        Ok(self.many(&format!("SELECT {JOINT_RUN_COLS} FROM joint_runs WHERE org_id = ?1 AND id = ?2"), [org_id, id], joint_run_row)?.into_iter().next())
    }
    fn joint_runs_for_org(&mut self, org_id: &str) -> MiniResult<Vec<JointRunRow>> {
        self.many(&format!("SELECT {JOINT_RUN_COLS} FROM joint_runs WHERE org_id = ?1 ORDER BY created_at DESC, id"), [org_id], joint_run_row)
    }
    fn put_joint_run(&mut self, r: &JointRunRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO joint_runs(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(org_id, id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    fn boundary_release(&mut self, id: &str) -> MiniResult<Option<BoundaryReleaseRow>> {
        Ok(self.many(&format!("SELECT {BOUNDARY_RELEASE_COLS} FROM boundary_releases WHERE id = ?1"), [id], boundary_release_row)?.into_iter().next())
    }
    fn boundary_releases_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Vec<BoundaryReleaseRow>> {
        self.many(
            &format!("SELECT {BOUNDARY_RELEASE_COLS} FROM boundary_releases WHERE work_order_id = ?1 ORDER BY created_at DESC, id"),
            [work_order_id],
            boundary_release_row,
        )
    }
    fn put_boundary_release(&mut self, r: &BoundaryReleaseRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO boundary_releases(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    fn evidence_grant(&mut self, id: &str) -> MiniResult<Option<EvidenceGrantRow>> {
        Ok(self.many(&format!("SELECT {EVIDENCE_GRANT_COLS} FROM evidence_grants WHERE id = ?1"), [id], evidence_grant_row)?.into_iter().next())
    }
    fn evidence_grants_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Vec<EvidenceGrantRow>> {
        self.many(
            &format!("SELECT {EVIDENCE_GRANT_COLS} FROM evidence_grants WHERE work_order_id = ?1 ORDER BY created_at DESC, id DESC"),
            [work_order_id],
            evidence_grant_row,
        )
    }
    fn put_evidence_grant(&mut self, r: &EvidenceGrantRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO evidence_grants(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    fn deliverable_for_work_order(&mut self, work_order_id: &str) -> MiniResult<Option<DeliverableRow>> {
        Ok(self
            .many(&format!("SELECT {DELIVERABLE_COLS} FROM deliverables WHERE work_order_id = ?1"), [work_order_id], deliverable_row)?
            .into_iter()
            .next())
    }
    fn put_deliverable(&mut self, r: &DeliverableRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO deliverables(org_id, id, work_order_id, state, body, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) \
             ON CONFLICT(work_order_id) DO UPDATE SET state = excluded.state, body = excluded.body, updated_at = excluded.updated_at",
            params![r.org_id, r.id, r.work_order_id, r.state, r.body, r.created_at, r.updated_at],
        )?;
        Ok(())
    }
    fn kit_names(&mut self, org_id: &str) -> MiniResult<Vec<String>> {
        self.many("SELECT DISTINCT name FROM kits WHERE org_id = ?1 AND retracted_at IS NULL", [org_id], |r| r.get(0))
    }
    fn skill_names(&mut self, org_id: &str) -> MiniResult<Vec<String>> {
        self.many(
            "SELECT DISTINCT name FROM skills WHERE org_id = ?1 AND retracted_at IS NULL",
            [org_id],
            |r| r.get(0),
        )
    }
    fn webhooks_for_org(&mut self, org_id: &str) -> MiniResult<Vec<WebhookRow>> {
        self.many("SELECT id,org_id,url,description,secret,events_json,enabled,created_by,created_at FROM org_webhooks WHERE org_id=?1 ORDER BY created_at,id",[org_id],webhook_row)
    }
    fn webhook_by_id(&mut self, org_id: &str, id: &str) -> MiniResult<Option<WebhookRow>> {
        self.one("SELECT id,org_id,url,description,secret,events_json,enabled,created_by,created_at FROM org_webhooks WHERE org_id=?1 AND id=?2",params![org_id,id],webhook_row)
    }
    fn insert_webhook(&mut self, w: &WebhookRow) -> MiniResult<()> {
        self.exec("INSERT INTO org_webhooks(id,org_id,url,description,secret,events_json,enabled,created_by,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![w.id,w.org_id,w.url,w.description,w.secret,js(&w.events),w.enabled as i64,w.created_by,w.created_at])?; Ok(())
    }
    fn update_webhook(&mut self, w: &WebhookRow) -> MiniResult<()> {
        self.exec("UPDATE org_webhooks SET url=?3,description=?4,secret=?5,events_json=?6,enabled=?7 WHERE org_id=?1 AND id=?2",params![w.org_id,w.id,w.url,w.description,w.secret,js(&w.events),w.enabled as i64])?; Ok(())
    }
    fn delete_webhook(&mut self, org_id: &str, id: &str) -> MiniResult<u64> { self.exec("DELETE FROM org_webhooks WHERE org_id=?1 AND id=?2",params![org_id,id]) }
    fn insert_webhook_delivery(&mut self, d: &WebhookDeliveryRow) -> MiniResult<()> {
        self.exec("INSERT INTO webhook_deliveries(id,webhook_id,org_id,event_action,payload_json,signature,status,attempts,last_error,created_at,delivered_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",params![d.id,d.webhook_id,d.org_id,d.event_action,js(&d.payload),d.signature,d.status,d.attempts,d.last_error,d.created_at,d.delivered_at])?; Ok(())
    }
    fn webhook_deliveries(&mut self, org_id: &str, webhook_id: &str, limit: i64) -> MiniResult<Vec<WebhookDeliveryRow>> {
        self.many("SELECT id,webhook_id,org_id,event_action,payload_json,signature,status,attempts,last_error,created_at,delivered_at FROM webhook_deliveries WHERE org_id=?1 AND webhook_id=?2 ORDER BY created_at DESC,id DESC LIMIT ?3",params![org_id,webhook_id,limit],webhook_delivery_row)
    }
    fn pending_webhook_deliveries(&mut self, org_id: &str, limit: i64) -> MiniResult<Vec<WebhookDeliveryRow>> {
        self.many("SELECT id,webhook_id,org_id,event_action,payload_json,signature,status,attempts,last_error,created_at,delivered_at FROM webhook_deliveries WHERE org_id=?1 AND status='pending' ORDER BY created_at,id LIMIT ?2",params![org_id,limit],webhook_delivery_row)
    }
    fn update_webhook_delivery(&mut self, d: &WebhookDeliveryRow) -> MiniResult<u64> {
        self.exec("UPDATE webhook_deliveries SET status=?3,attempts=?4,last_error=?5,delivered_at=?6 WHERE org_id=?1 AND id=?2",params![d.org_id,d.id,d.status,d.attempts,d.last_error,d.delivered_at])
    }
    fn access_reviews_for_org(&mut self, org_id: &str) -> MiniResult<Vec<AccessReviewRow>> {
        self.many("SELECT id,org_id,scope_kind,scope_id,title,status,due_at,created_by,created_at,closed_at FROM access_reviews WHERE org_id=?1 ORDER BY created_at DESC,id DESC",[org_id],access_review_row)
    }
    fn access_review_by_id(&mut self, id: &str) -> MiniResult<Option<AccessReviewRow>> {
        self.one("SELECT id,org_id,scope_kind,scope_id,title,status,due_at,created_by,created_at,closed_at FROM access_reviews WHERE id=?1",[id],access_review_row)
    }
    fn insert_access_review(&mut self, r: &AccessReviewRow) -> MiniResult<()> {
        self.exec("INSERT INTO access_reviews(id,org_id,scope_kind,scope_id,title,status,due_at,created_by,created_at,closed_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",params![r.id,r.org_id,r.scope_kind,r.scope_id,r.title,r.status,r.due_at,r.created_by,r.created_at,r.closed_at])?; Ok(())
    }
    fn close_access_review(&mut self, id: &str, at: i64) -> MiniResult<()> { self.exec("UPDATE access_reviews SET status='closed',closed_at=?2 WHERE id=?1 AND status='open'",params![id,at])?; Ok(()) }
    fn access_review_items(&mut self, review_id: &str) -> MiniResult<Vec<AccessReviewItemRow>> {
        self.many("SELECT review_id,user_id,role_snapshot,decision,reviewer_id,note,decided_at FROM access_review_items WHERE review_id=?1 ORDER BY user_id",[review_id],access_review_item_row)
    }
    fn insert_access_review_item(&mut self, i: &AccessReviewItemRow) -> MiniResult<()> {
        self.exec("INSERT INTO access_review_items(review_id,user_id,role_snapshot,decision,reviewer_id,note,decided_at) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![i.review_id,i.user_id,i.role_snapshot,i.decision,i.reviewer_id,i.note,i.decided_at])?; Ok(())
    }
    fn decide_access_review_item(&mut self, review_id: &str, user_id: &str, decision: &str, reviewer_id: &str, note: &str, at: i64) -> MiniResult<u64> {
        self.exec("UPDATE access_review_items SET decision=?3,reviewer_id=?4,note=?5,decided_at=?6 WHERE review_id=?1 AND user_id=?2",params![review_id,user_id,decision,reviewer_id,note,at])
    }
    fn insert_access_notice(&mut self, n: &AccessNotice) -> MiniResult<()> {
        self.exec("INSERT INTO access_notices(id,user_id,org_id,scope_kind,scope_id,scope_name,removed_by,via,at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![n.id,n.user_id,n.org_id,n.scope_kind,n.scope_id,n.scope_name,n.removed_by,n.via,n.at])?; Ok(())
    }
    fn access_notices_for_user(&mut self, user_id: &str) -> MiniResult<Vec<AccessNotice>> {
        self.many("SELECT id,user_id,org_id,scope_kind,scope_id,scope_name,removed_by,via,at FROM access_notices WHERE user_id=?1 ORDER BY at DESC,id DESC LIMIT 100",[user_id],access_notice_row)
    }
    fn delete_access_notice(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM access_notices WHERE id=?1",[id])?; Ok(())
    }
    fn scoped_skills_latest(&mut self, org_id: &str, scope_kind: &str, scope_id: &str) -> MiniResult<Vec<ScopedSkillRow>> {
        self.many(
            "SELECT s.org_id,s.scope_kind,s.scope_id,s.name,s.version,s.description,s.body,s.created_by,s.created_at,s.retracted_at \
             FROM scoped_skills s WHERE s.org_id=?1 AND s.scope_kind=?2 AND s.scope_id=?3 AND s.retracted_at IS NULL \
             AND s.version=(SELECT MAX(version) FROM scoped_skills WHERE org_id=s.org_id AND scope_kind=s.scope_kind AND scope_id=s.scope_id AND name=s.name AND retracted_at IS NULL) ORDER BY s.name",
            params![org_id, scope_kind, scope_id], scoped_skill_row)
    }
    fn scoped_skill_versions(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<Vec<ScopedSkillRow>> {
        self.many(
            "SELECT org_id,scope_kind,scope_id,name,version,description,body,created_by,created_at,retracted_at \
             FROM scoped_skills WHERE org_id=?1 AND scope_kind=?2 AND scope_id=?3 AND name=?4 ORDER BY version DESC",
            params![org_id, scope_kind, scope_id, name], scoped_skill_row)
    }
    fn scoped_skill_max_version(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str) -> MiniResult<i64> {
        let rows = self.many("SELECT MAX(version) FROM scoped_skills WHERE org_id=?1 AND scope_kind=?2 AND scope_id=?3 AND name=?4", params![org_id, scope_kind, scope_id, name], |r| r.get::<_, Option<i64>>(0))?;
        Ok(rows.into_iter().flatten().next().unwrap_or(0))
    }
    fn insert_scoped_skill(&mut self, s: &ScopedSkillRow) -> MiniResult<()> {
        self.exec("INSERT INTO scoped_skills(org_id,scope_kind,scope_id,name,version,description,body,created_by,created_at,retracted_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,NULL)", params![s.org_id,s.scope_kind,s.scope_id,s.name,s.version,s.description,s.body,s.created_by,s.created_at])?;
        Ok(())
    }
    fn retract_scoped_skill(&mut self, org_id: &str, scope_kind: &str, scope_id: &str, name: &str, at: i64) -> MiniResult<u64> {
        self.exec("UPDATE scoped_skills SET retracted_at=?5 WHERE org_id=?1 AND scope_kind=?2 AND scope_id=?3 AND name=?4 AND retracted_at IS NULL", params![org_id,scope_kind,scope_id,name,at])
    }

    fn board_templates(&mut self, org_id: &str) -> MiniResult<Vec<BoardTemplateRow>> {
        self.many(
            &format!(
                "SELECT {BTPL_COLS} FROM board_templates WHERE org_id = ?1 ORDER BY created_at, id"
            ),
            [org_id],
            btpl_row,
        )
    }
    fn board_template(&mut self, id: &str) -> MiniResult<Option<BoardTemplateRow>> {
        self.one(
            &format!("SELECT {BTPL_COLS} FROM board_templates WHERE id = ?1"),
            [id],
            btpl_row,
        )
    }
    fn insert_board_template(&mut self, t: &BoardTemplateRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO board_templates(id, org_id, name, description, config_json, created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![t.id, t.org_id, t.name, t.description, js(&t.config), t.created_by, t.created_at],
        )?;
        Ok(())
    }
    fn delete_board_template(&mut self, id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM board_templates WHERE id = ?1", [id])?;
        Ok(())
    }

    fn org_sso(&mut self, org_id: &str) -> MiniResult<Option<SsoRow>> {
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

    fn upsert_org_sso(&mut self, row: &SsoRow) -> MiniResult<()> {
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

    fn insert_oidc_state(&mut self, row: &OidcStateRow) -> MiniResult<()> {
        self.exec("DELETE FROM oidc_states WHERE expires_at <= ?1", [row.expires_at - 10 * 60_000])?;
        self.exec(
            "INSERT INTO oidc_states(state, org_id, code_verifier, nonce, redirect_uri, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![row.state, row.org_id, row.code_verifier, row.nonce, row.redirect_uri, row.expires_at],
        )?;
        Ok(())
    }

    fn take_oidc_state(&mut self, state: &str, now: i64) -> MiniResult<Option<OidcStateRow>> {
        self.exec("DELETE FROM oidc_states WHERE expires_at <= ?1", [now])?;
        let found = self.one(
            "SELECT state, org_id, code_verifier, nonce, redirect_uri, expires_at FROM oidc_states WHERE state = ?1",
            [state],
            |r| {
                Ok(OidcStateRow {
                    state: r.get(0)?,
                    org_id: r.get(1)?,
                    code_verifier: r.get(2)?,
                    nonce: r.get(3)?,
                    redirect_uri: r.get(4)?,
                    expires_at: r.get(5)?,
                })
            },
        )?;
        if found.is_some() {
            self.exec("DELETE FROM oidc_states WHERE state = ?1", [state])?;
        }
        Ok(found)
    }

    fn user_identity(&mut self, org_id: &str, subject: &str) -> MiniResult<Option<UserIdentityRow>> {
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

    fn upsert_user_identity(&mut self, row: &UserIdentityRow) -> MiniResult<()> {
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

    fn collab_room_head(&mut self, k: &CollabRoomKey) -> MiniResult<Option<i64>> {
        self.one(
            &format!("SELECT head FROM collab_rooms WHERE {COLLAB_ROOM_WHERE}"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
            |r| r.get(0),
        )
    }
    fn collab_room_create(&mut self, k: &CollabRoomKey, created_at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT OR IGNORE INTO collab_rooms(org_id, scope_kind, scope_id, app_id, room, head, created_at) VALUES (?1,?2,?3,?4,?5,0,?6)",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, created_at],
        )?;
        Ok(())
    }
    fn collab_room_set_head(&mut self, k: &CollabRoomKey, head: i64) -> MiniResult<()> {
        self.exec(
            &format!("UPDATE collab_rooms SET head = ?6 WHERE {COLLAB_ROOM_WHERE}"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, head],
        )?;
        Ok(())
    }
    fn collab_entry(&mut self, k: &CollabRoomKey, ns: &str, key: &str) -> MiniResult<Option<CollabEntryRow>> {
        self.one(
            &format!("SELECT {COLLAB_ENTRY_COLS} FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND ns = ?6 AND key = ?7"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, ns, key],
            collab_entry_row,
        )
    }
    fn collab_entries_since(&mut self, k: &CollabRoomKey, since: i64) -> MiniResult<Vec<CollabEntryRow>> {
        self.many(
            &format!("SELECT {COLLAB_ENTRY_COLS} FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND seq > ?6 ORDER BY seq"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, since],
            collab_entry_row,
        )
    }
    fn collab_put_entry(&mut self, k: &CollabRoomKey, e: &CollabEntryRow) -> MiniResult<()> {
        self.exec(
            "INSERT INTO collab_entries(org_id, scope_kind, scope_id, app_id, room, ns, key, value_json, seq, by_user, at, tomb, field_versions_json) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) \
             ON CONFLICT(org_id, scope_kind, scope_id, app_id, room, ns, key) DO UPDATE SET \
             value_json = excluded.value_json, seq = excluded.seq, by_user = excluded.by_user, at = excluded.at, tomb = excluded.tomb, field_versions_json = excluded.field_versions_json",
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, e.ns, e.key, js(&e.value), e.seq, e.by_user, e.at, e.tomb as i64, js(&e.field_versions)],
        )?;
        Ok(())
    }
    fn collab_room_usage(&mut self, k: &CollabRoomKey) -> MiniResult<(i64, i64)> {
        Ok(self
            .one(
                &format!("SELECT COUNT(*), COALESCE(SUM(LENGTH(CAST(value_json AS BLOB)) + LENGTH(CAST(field_versions_json AS BLOB))), 0) FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND tomb = 0"),
                params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?
            .unwrap_or((0, 0)))
    }
    fn collab_purge_tombstones(&mut self, k: &CollabRoomKey, before: i64) -> MiniResult<u64> {
        self.exec(
            &format!("DELETE FROM collab_entries WHERE {COLLAB_ROOM_WHERE} AND tomb = 1 AND at < ?6"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room, before],
        )
    }
    fn collab_delete_room(&mut self, k: &CollabRoomKey) -> MiniResult<bool> {
        // entries go with the room (ON DELETE CASCADE)
        Ok(self.exec(
            &format!("DELETE FROM collab_rooms WHERE {COLLAB_ROOM_WHERE}"),
            params![k.org_id, k.scope_kind, k.scope_id, k.app_id, k.room],
        )? > 0)
    }
    fn collab_delete_scope(&mut self, scope_kind: &str, scope_id: &str) -> MiniResult<()> {
        self.exec("DELETE FROM collab_rooms WHERE scope_kind = ?1 AND scope_id = ?2", params![scope_kind, scope_id])?;
        Ok(())
    }

    fn conversation_insert(&mut self, c: &ConversationRow, members: &[Address]) -> MiniResult<()> {
        let (kind, id, ws) = scope_cols(&c.org_id, &c.scope);
        self.exec(
            &format!("INSERT INTO conversations({CONVERSATION_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)"),
            params![c.id, c.org_id, c.kind.as_str(), c.title, kind, id, ws, c.dm_key, c.client_id, c.created_by, c.created_at, c.head, c.last_at, c.open as i64],
        )?;
        for a in members {
            self.conversation_add_member(&c.id, a, c.created_at, 0)?;
        }
        Ok(())
    }
    fn conversation_add_member(&mut self, id: &str, address: &Address, at: i64, from_seq: i64) -> MiniResult<bool> {
        Ok(self.exec(
            "INSERT OR IGNORE INTO conversation_members(conversation_id, address, owner_id, read_seq, joined_at, from_seq) VALUES (?1,?2,?3,?5,?4,?5)",
            params![id, address.to_string(), address.owner().as_ref(), at, from_seq],
        )? > 0)
    }
    fn conversation_remove_member(&mut self, id: &str, address: &Address) -> MiniResult<bool> {
        Ok(self.exec("DELETE FROM conversation_members WHERE conversation_id = ?1 AND address = ?2", params![id, address.to_string()])? > 0)
    }
    fn conversation_open_channel(&mut self, org: &str, scope: &ConversationScope, title: &str) -> MiniResult<Option<ConversationRow>> {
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
    fn conversation_by_id(&mut self, id: &str) -> MiniResult<Option<ConversationRow>> {
        self.one(&format!("SELECT {CONVERSATION_COLS} FROM conversations WHERE id = ?1"), params![id], conversation_row)
    }
    fn conversation_by_client_id(&mut self, org: &str, created_by: &str, client_id: &str) -> MiniResult<Option<ConversationRow>> {
        self.one(
            &format!("SELECT {CONVERSATION_COLS} FROM conversations WHERE org_id = ?1 AND created_by = ?2 AND client_id = ?3"),
            params![org, created_by, client_id],
            conversation_row,
        )
    }
    fn conversation_by_dm_key(&mut self, org: &str, dm_key: &str) -> MiniResult<Option<ConversationRow>> {
        self.one(&format!("SELECT {CONVERSATION_COLS} FROM conversations WHERE org_id = ?1 AND dm_key = ?2"), params![org, dm_key], conversation_row)
    }
    fn conversation_members(&mut self, id: &str) -> MiniResult<Vec<ConversationMember>> {
        self.many(
            "SELECT address, read_seq, from_seq FROM conversation_members WHERE conversation_id = ?1 ORDER BY joined_at, address",
            params![id],
            |r| Ok(ConversationMember { address: parse_col(r, 0, address_of)?, read_seq: r.get(1)?, from_seq: r.get(2)? }),
        )
    }
    fn conversations_for_owner(&mut self, org: &str, owner: &str, kind: Option<ConversationKind>) -> MiniResult<Vec<ConversationRow>> {
        let cols = CONVERSATION_COLS.split(", ").map(|c| format!("c.{c}")).collect::<Vec<_>>().join(", ");
        self.many(
            &format!(
                "SELECT {cols} FROM conversations c WHERE c.org_id = ?1 AND (?3 IS NULL OR c.kind = ?3) \
                 AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND m.owner_id = ?2) \
                 ORDER BY c.last_at DESC, c.id DESC LIMIT 500"
            ),
            params![org, owner, kind.map(|k| k.as_str())],
            conversation_row,
        )
    }
    fn conversation_mark_read(&mut self, id: &str, address: &Address, seq: i64) -> MiniResult<()> {
        self.exec(
            "UPDATE conversation_members SET read_seq = MAX(read_seq, ?3) WHERE conversation_id = ?1 AND address = ?2",
            params![id, address.to_string(), seq],
        )?;
        Ok(())
    }
    fn conversations_delete_scope(&mut self, scope: &ConversationScope) -> MiniResult<()> {
        let (kind, id, _) = scope_cols("", scope);
        self.exec("DELETE FROM conversations WHERE scope_kind = ?1 AND scope_id = ?2", params![kind, id])?;
        Ok(())
    }
    fn message_insert(&mut self, m: &MessageRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT INTO messages({MESSAGE_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)"),
            params![
                m.id, m.conversation_id, m.seq, m.from.to_string(), m.sender_id, m.via, m.client_id, m.subject, m.body,
                js(&m.mentions), m.reply_to, m.hops, m.at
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
    fn message_by_id(&mut self, id: &str) -> MiniResult<Option<MessageRow>> {
        self.one(&format!("SELECT {MESSAGE_COLS} FROM messages WHERE id = ?1"), params![id], message_row)
    }
    fn message_by_client_id(&mut self, conversation: &str, sender: &str, client_id: &str) -> MiniResult<Option<MessageRow>> {
        self.one(
            &format!("SELECT {MESSAGE_COLS} FROM messages WHERE conversation_id = ?1 AND sender_id = ?2 AND client_id = ?3"),
            params![conversation, sender, client_id],
            message_row,
        )
    }
    fn messages_after(&mut self, conversation: &str, since: i64, limit: usize) -> MiniResult<Vec<MessageRow>> {
        self.many(
            &format!("SELECT {MESSAGE_COLS} FROM messages WHERE conversation_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3"),
            params![conversation, since, limit as i64],
            message_row,
        )
    }
    fn message_latest_bot_to(&mut self, org: &str, to: &Address, since: i64) -> MiniResult<Option<MessageRow>> {
        let cols = MESSAGE_COLS.split(", ").map(|c| format!("m.{c}")).collect::<Vec<_>>().join(", ");
        self.one(
            &format!(
                "SELECT {cols} FROM messages m JOIN conversations c ON c.id = m.conversation_id \
                 WHERE c.org_id = ?1 AND m.from_address LIKE 'bot:%' AND m.from_address <> ?2 AND m.at >= ?3 \
                 AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = m.conversation_id AND cm.address = ?2) \
                 ORDER BY m.at DESC, m.rowid DESC LIMIT 1"
            ),
            params![org, to.to_string(), since],
            message_row,
        )
    }
    fn messages_tail(&mut self, conversation: &str, limit: usize) -> MiniResult<Vec<MessageRow>> {
        let mut rows = self.many(
            &format!("SELECT {MESSAGE_COLS} FROM messages WHERE conversation_id = ?1 ORDER BY seq DESC LIMIT ?2"),
            params![conversation, limit as i64],
            message_row,
        )?;
        rows.reverse();
        Ok(rows)
    }

    // ---------------------------------------------------------------- federation (docs/design/company-and-federation.md § 3)

    fn fed_policy(&mut self, org_id: &str) -> MiniResult<Option<crate::federation::PolicyRow>> {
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
    fn fed_put_policy(&mut self, row: &crate::federation::PolicyRow) -> MiniResult<()> {
        let list = |l: &[crate::federation::policy::Entry]| js(&l.iter().map(|e| e.to_string()).collect::<Vec<_>>());
        self.exec(
            "INSERT INTO fed_org_policy(org_id, enabled, allow_json, deny_json, updated_by, updated_at) VALUES (?1,?2,?3,?4,?5,?6) \
             ON CONFLICT(org_id) DO UPDATE SET enabled = ?2, allow_json = ?3, deny_json = ?4, updated_by = ?5, updated_at = ?6",
            params![row.org_id, row.policy.enabled as i64, list(&row.policy.allow), list(&row.policy.deny), row.updated_by, row.updated_at],
        )?;
        Ok(())
    }
    fn fed_policies_enabled(&mut self) -> MiniResult<Vec<crate::federation::policy::OrgPolicy>> {
        self.many("SELECT allow_json, deny_json FROM fed_org_policy WHERE enabled = 1", params![], |r| {
            let list = |i: usize| -> rusqlite::Result<Vec<String>> { Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or_default()) };
            Ok(crate::federation::policy::OrgPolicy::from_stored(true, &list(0)?, &list(1)?))
        })
    }
    fn fed_receive_org(&mut self, user_id: &str) -> MiniResult<Option<String>> {
        Ok(self.one("SELECT receive_org_id FROM fed_user_settings WHERE user_id = ?1", params![user_id], |r| r.get::<_, Option<String>>(0))?.flatten())
    }
    fn fed_put_receive_org(&mut self, user_id: &str, org_id: Option<&str>, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO fed_user_settings(user_id, receive_org_id, updated_at) VALUES (?1,?2,?3) \
             ON CONFLICT(user_id) DO UPDATE SET receive_org_id = ?2, updated_at = ?3",
            params![user_id, org_id, at],
        )?;
        Ok(())
    }
    fn fed_copy_insert(&mut self, conversation_id: &str, org_id: &str, origin: &str) -> MiniResult<()> {
        self.exec("INSERT INTO fed_conversations(conversation_id, org_id, origin) VALUES (?1,?2,?3)", params![conversation_id, org_id, origin])?;
        Ok(())
    }
    fn fed_copy_by_origin(&mut self, org_id: &str, origin: &str) -> MiniResult<Option<String>> {
        self.one("SELECT conversation_id FROM fed_conversations WHERE org_id = ?1 AND origin = ?2", params![org_id, origin], |r| r.get(0))
    }
    fn fed_copies(&mut self, origin: &str) -> MiniResult<Vec<(String, String)>> {
        self.many("SELECT conversation_id, org_id FROM fed_conversations WHERE origin = ?1 ORDER BY conversation_id", params![origin], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    fn fed_copy_origin(&mut self, conversation_id: &str) -> MiniResult<Option<String>> {
        self.one("SELECT origin FROM fed_conversations WHERE conversation_id = ?1", params![conversation_id], |r| r.get(0))
    }
    fn fed_message_insert(&mut self, conversation_id: &str, key: &str, message_id: &str, pending_parent: Option<&str>) -> MiniResult<()> {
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
    fn fed_message_by_key(&mut self, conversation_id: &str, key: &str) -> MiniResult<Option<String>> {
        self.one("SELECT message_id FROM fed_messages WHERE conversation_id = ?1 AND key = ?2", params![conversation_id, key], |r| r.get(0))
    }
    fn fed_message_key(&mut self, message_id: &str) -> MiniResult<Option<String>> {
        self.one("SELECT key FROM fed_messages WHERE message_id = ?1", params![message_id], |r| r.get(0))
    }
    fn fed_notice_insert(&mut self, message_id: &str, detail: &Value) -> MiniResult<()> {
        self.exec("INSERT INTO fed_notices(message_id, detail_json) VALUES (?1,?2)", params![message_id, js(detail)])?;
        Ok(())
    }
    fn fed_notice(&mut self, message_id: &str) -> MiniResult<Option<Value>> {
        self.one("SELECT detail_json FROM fed_notices WHERE message_id = ?1", params![message_id], |r| json_col(r, 0))
    }
    fn fed_outbox_insert(&mut self, row: &crate::federation::OutboxRow) -> MiniResult<()> {
        self.exec(
            &format!("INSERT OR IGNORE INTO fed_outbox({OUTBOX_COLS}) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)"),
            params![
                row.id, row.org_id, row.conversation_id, row.message_id, row.dest.as_str(), row.payload, row.attempts,
                row.created_at, row.next_at, row.state.as_str(), row.last_error, row.sender_id
            ],
        )?;
        Ok(())
    }
    fn fed_outbox_due(&mut self, now: i64, limit: usize, per_dest: usize, local: bool) -> MiniResult<Vec<crate::federation::OutboxRow>> {
        self.many(
            &format!(
                "SELECT {OUTBOX_COLS} FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY dest ORDER BY next_at, rowid) AS n, rowid AS r FROM fed_outbox \
                 WHERE state = 'pending' AND next_at <= ?1 AND (dest = 'local') = ?4) WHERE n <= ?3 ORDER BY next_at, r LIMIT ?2"
            ),
            params![now, limit as i64, per_dest as i64, local],
            outbox_row,
        )
    }
    fn fed_outbox_pending(&mut self, org_id: &str, sender_id: &str) -> MiniResult<(i64, i64)> {
        let org = self.one("SELECT COUNT(*) FROM fed_outbox WHERE org_id = ?1 AND state = 'pending'", params![org_id], |r| r.get(0))?.unwrap_or(0);
        let sender = self.one("SELECT COUNT(*) FROM fed_outbox WHERE sender_id = ?1 AND state = 'pending'", params![sender_id], |r| r.get(0))?.unwrap_or(0);
        Ok((org, sender))
    }
    fn fed_outbox_for_message(&mut self, message_id: &str) -> MiniResult<Vec<crate::federation::OutboxRow>> {
        self.many(&format!("SELECT {OUTBOX_COLS} FROM fed_outbox WHERE message_id = ?1 ORDER BY dest"), params![message_id], outbox_row)
    }
    fn fed_outbox_update(&mut self, id: &str, state: crate::federation::OutboxState, attempts: i64, next_at: i64, last_error: Option<&str>) -> MiniResult<()> {
        self.exec(
            "UPDATE fed_outbox SET state = ?2, attempts = ?3, next_at = ?4, last_error = ?5 WHERE id = ?1",
            params![id, state.as_str(), attempts, next_at, last_error],
        )?;
        Ok(())
    }
    fn fed_outside_add(&mut self, conversation_id: &str, address: &Address) -> MiniResult<()> {
        self.exec("INSERT OR IGNORE INTO fed_outside(conversation_id, address) VALUES (?1,?2)", params![conversation_id, address.to_string()])?;
        Ok(())
    }
    fn fed_outside(&mut self, conversation_id: &str) -> MiniResult<Vec<Address>> {
        self.many("SELECT address FROM fed_outside WHERE conversation_id = ?1 ORDER BY address", params![conversation_id], |r| parse_col(r, 0, address_of))
    }
    fn fed_share_pilot(&mut self, org_id: &str) -> MiniResult<Option<(bool, String, i64)>> {
        self.one("SELECT enabled, updated_by, updated_at FROM fed_share_pilot WHERE org_id = ?1", params![org_id], |r| {
            Ok((r.get::<_, i64>(0)? != 0, r.get(1)?, r.get(2)?))
        })
    }
    fn fed_put_share_pilot(&mut self, org_id: &str, enabled: bool, by: &str, at: i64) -> MiniResult<()> {
        self.exec(
            "INSERT INTO fed_share_pilot(org_id, enabled, updated_by, updated_at) VALUES (?1,?2,?3,?4)
             ON CONFLICT(org_id) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
            params![org_id, enabled as i64, by, at],
        )?;
        Ok(())
    }
    fn fed_share_insert(&mut self, s: &crate::federation::share::ShareRow) -> MiniResult<()> {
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
    fn fed_share_by_id(&mut self, id: &str) -> MiniResult<Option<crate::federation::share::ShareRow>> {
        self.one(&format!("SELECT {FED_SHARE_COLS} FROM fed_shares WHERE id = ?1"), params![id], fed_share_row)
    }
    fn fed_shares_for_org(&mut self, org_id: &str) -> MiniResult<Vec<crate::federation::share::ShareRow>> {
        self.many(&format!("SELECT {FED_SHARE_COLS} FROM fed_shares WHERE org_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 500"), params![org_id], fed_share_row)
    }
    fn fed_share_revoke(&mut self, id: &str, at: i64, by: &str) -> MiniResult<bool> {
        Ok(self.exec("UPDATE fed_shares SET revoked_at = ?2, revoked_by = ?3 WHERE id = ?1 AND revoked_at IS NULL", params![id, at, by])? > 0)
    }
    fn fed_share_opened(&mut self, id: &str, at: i64) -> MiniResult<()> {
        self.exec("UPDATE fed_shares SET open_count = open_count + 1, last_opened_at = ?2 WHERE id = ?1", params![id, at])?;
        Ok(())
    }
    fn fed_nonce_seen(&mut self, host: &str, nonce: &str, at: i64) -> MiniResult<bool> {
        Ok(self.exec("INSERT OR IGNORE INTO fed_nonces(host, nonce, at) VALUES (?1,?2,?3)", params![host, nonce, at])? == 0)
    }
    fn fed_sweep(&mut self, nonces_before: i64, done_before: i64) -> MiniResult<()> {
        self.exec("DELETE FROM fed_nonces WHERE at < ?1", params![nonces_before])?;
        self.exec("DELETE FROM fed_outbox WHERE state <> 'pending' AND next_at < ?1", params![done_before])?;
        Ok(())
    }

    fn table_count(&mut self, table: CountTable) -> MiniResult<i64> {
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
    fn in_tx<T>(b: &SqliteBackend, f: impl Fn(&mut dyn Tx) -> MiniResult<T>) -> MiniResult<T> {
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
        let mut stx = SqliteTx { tx: &tx, audit_log: Vec::new(), auth_dirty: std::cell::Cell::new(false), perm_dirty: std::cell::Cell::new(false) };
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
}
