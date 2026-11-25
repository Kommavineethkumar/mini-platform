-- A portal store as `main` left it at 9ab55ace, before this branch's `bot_identity` was merged in: made by that commit's
-- own SqliteBackend::open (60 named migrations, the last of them `knowledge_index`, none of them `bot_identity`), then
-- given one org, one owner, two team bots and one knowledge entry (with its folder, repo row and a skipped path), and
-- dumped with sqlite3 .dump. Generated; do not edit. Used by tests/migrate_from_main.rs.
/* WARNING: Script requires that SQLITE_DBCONFIG_DEFENSIVE be disabled */
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE schema_migrations(name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);
INSERT INTO schema_migrations VALUES('base',1795475571504);
INSERT INTO schema_migrations VALUES('package_version_block',1795475571505);
INSERT INTO schema_migrations VALUES('team_board',1795475571505);
INSERT INTO schema_migrations VALUES('app_config',1795475571505);
INSERT INTO schema_migrations VALUES('team_skills',1795475571505);
INSERT INTO schema_migrations VALUES('device_policy_approval',1795475571505);
INSERT INTO schema_migrations VALUES('setup_code',1795475571505);
INSERT INTO schema_migrations VALUES('snapshots',1795475571505);
INSERT INTO schema_migrations VALUES('org_gateway',1795475571506);
INSERT INTO schema_migrations VALUES('project_management',1795475571506);
INSERT INTO schema_migrations VALUES('governance',1795475571508);
INSERT INTO schema_migrations VALUES('collab_rooms',1795475571508);
INSERT INTO schema_migrations VALUES('comment_threads',1795475571508);
INSERT INTO schema_migrations VALUES('conversations',1795475571509);
INSERT INTO schema_migrations VALUES('messages_from',1795475571509);
INSERT INTO schema_migrations VALUES('open_channels',1795475571510);
INSERT INTO schema_migrations VALUES('task_assignee_address',1795475571512);
INSERT INTO schema_migrations VALUES('notification_kinds',1795475571513);
INSERT INTO schema_migrations VALUES('company_structure',1795475571514);
INSERT INTO schema_migrations VALUES('bot_work',1795475571517);
INSERT INTO schema_migrations VALUES('task_writers',1795475571517);
INSERT INTO schema_migrations VALUES('work_error_codes',1795475571517);
INSERT INTO schema_migrations VALUES('work_held_report',1795475571519);
INSERT INTO schema_migrations VALUES('work_deferral',1795475571519);
INSERT INTO schema_migrations VALUES('task_assigned_via',1795475571519);
INSERT INTO schema_migrations VALUES('federation',1795475571520);
INSERT INTO schema_migrations VALUES('conversation_member_from_seq',1795475571520);
INSERT INTO schema_migrations VALUES('fed_policy_local_ids',1795475571521);
INSERT INTO schema_migrations VALUES('fed_outbox_sender',1795475571521);
INSERT INTO schema_migrations VALUES('bot_sharing',1795475571521);
INSERT INTO schema_migrations VALUES('bot_work_rules',1795475571522);
INSERT INTO schema_migrations VALUES('held_report_text',1795475571522);
INSERT INTO schema_migrations VALUES('held_report_expiry',1795475571522);
INSERT INTO schema_migrations VALUES('decision_records',1795475571522);
INSERT INTO schema_migrations VALUES('work_orders',1795475571522);
INSERT INTO schema_migrations VALUES('snapshot_pins',1795475571523);
INSERT INTO schema_migrations VALUES('workspace_kits',1795475571523);
INSERT INTO schema_migrations VALUES('p53_compute_pool',1795475571523);
INSERT INTO schema_migrations VALUES('p57_policy_previews',1795475571523);
INSERT INTO schema_migrations VALUES('p58_joint_runs',1795475571523);
INSERT INTO schema_migrations VALUES('p59_blocked_escalation',1795475571523);
INSERT INTO schema_migrations VALUES('p60_release_decision_records',1795475571524);
INSERT INTO schema_migrations VALUES('p56_dispatch_pauses',1795475571524);
INSERT INTO schema_migrations VALUES('staged_rollouts',1795475571524);
INSERT INTO schema_migrations VALUES('rollouts_subject',1795475571524);
INSERT INTO schema_migrations VALUES('review_request_notifications',1795475571524);
INSERT INTO schema_migrations VALUES('access_notices',1795475571524);
INSERT INTO schema_migrations VALUES('access_notices_orphans',1795475571524);
INSERT INTO schema_migrations VALUES('gateway_requests',1795475571524);
INSERT INTO schema_migrations VALUES('boundary_releases',1795475571524);
INSERT INTO schema_migrations VALUES('evidence_grants',1795475571524);
INSERT INTO schema_migrations VALUES('deliverables',1795475571524);
INSERT INTO schema_migrations VALUES('portfolios',1795475571525);
INSERT INTO schema_migrations VALUES('portfolio_reviews',1795475571525);
INSERT INTO schema_migrations VALUES('fed_partner_shares',1795475571525);
INSERT INTO schema_migrations VALUES('run_handoffs',1795475571525);
INSERT INTO schema_migrations VALUES('p39_external_review',1795475571525);
INSERT INTO schema_migrations VALUES('p34_project_check_digest',1795475571526);
INSERT INTO schema_migrations VALUES('p32_document_reviews',1795475571526);
INSERT INTO schema_migrations VALUES('knowledge_index',1795475571526);
CREATE TABLE users(
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  is_operator INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
INSERT INTO users VALUES('usr_ann','ann@acme.test','Ann','x',0,1);
CREATE TABLE devices(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  os TEXT NOT NULL, mini_version TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL);
CREATE TABLE tokens(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, device_id TEXT NULL REFERENCES devices(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL);
CREATE TABLE orgs(
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, logo_svg TEXT NULL, color TEXT NULL,
  created_at INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), shared_bots INTEGER NULL);
INSERT INTO orgs VALUES('org_acme','acme','Acme',NULL,NULL,1,'usr_ann',NULL);
CREATE TABLE org_members(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL, status TEXT NOT NULL, joined_at INTEGER NOT NULL, offboard_at INTEGER NULL, transfer_to TEXT NULL, title TEXT NULL, manager_user_id TEXT NULL,
  PRIMARY KEY(org_id, user_id));
INSERT INTO org_members VALUES('org_acme','usr_ann','owner','active',1,NULL,NULL,NULL,NULL);
CREATE TABLE workspaces(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, slug TEXT NOT NULL,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', lead_user_id TEXT NULL, UNIQUE(org_id, slug));
CREATE TABLE workspace_members(
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL,
  PRIMARY KEY(workspace_id, user_id));
CREATE TABLE projects(
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, slug TEXT NOT NULL,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('planned','active','at_risk','paused','completed','archived')), target_date TEXT NULL, lead_user_id TEXT NULL, health TEXT NULL CHECK(health IS NULL OR health IN ('on_track','at_risk','off_track')), UNIQUE(workspace_id, slug));
CREATE TABLE project_members(
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL,
  PRIMARY KEY(project_id, user_id));
CREATE TABLE invites(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, email TEXT NOT NULL,
  role TEXT NOT NULL, workspace_ids_json TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, message TEXT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  accepted_at INTEGER NULL, accepted_by TEXT NULL, revoked_at INTEGER NULL, project_ids_json TEXT NOT NULL DEFAULT '[]');
CREATE TABLE packages(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, icon_svg TEXT NULL,
  publisher_user_id TEXT NOT NULL REFERENCES users(id), publisher_org_id TEXT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE package_versions(
  package_id TEXT NOT NULL REFERENCES packages(id) ON DELETE CASCADE, version TEXT NOT NULL,
  manifest_json TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL, blob_key TEXT NOT NULL,
  scan_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, blocked_at INTEGER NULL, blocked_by TEXT NULL,
  PRIMARY KEY(package_id, version));
CREATE TABLE listings(
  id TEXT PRIMARY KEY, package_id TEXT NOT NULL, version TEXT NOT NULL, scope_kind TEXT NOT NULL,
  scope_id TEXT NULL, org_id TEXT NULL, availability TEXT NOT NULL, status TEXT NOT NULL,
  requested_by TEXT NOT NULL, requested_at INTEGER NOT NULL, decided_by TEXT NULL, decided_at INTEGER NULL,
  note TEXT NULL,
  FOREIGN KEY(package_id, version) REFERENCES package_versions(package_id, version) ON DELETE CASCADE);
CREATE TABLE templates(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL, name TEXT NOT NULL, items_json TEXT NOT NULL, updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL);
CREATE TABLE policies(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, area TEXT NOT NULL,
  version INTEGER NOT NULL, json TEXT NOT NULL, published_by TEXT NOT NULL, published_at INTEGER NOT NULL,
  is_draft INTEGER NOT NULL);
CREATE TABLE agent_requests(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
  summary TEXT NOT NULL, detail_json TEXT NOT NULL, risk TEXT NOT NULL, status TEXT NOT NULL,
  routed_to_role TEXT NOT NULL, decided_by TEXT NULL, decided_at INTEGER NULL, note TEXT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE audit(
  id TEXT PRIMARY KEY, org_id TEXT NULL, actor_user_id TEXT NULL, actor_kind TEXT NOT NULL, action TEXT NOT NULL,
  target_kind TEXT NOT NULL, target_id TEXT NOT NULL, detail_json TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE task_boards(
  id TEXT PRIMARY KEY, scope_key TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  columns_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE tasks(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL, workspace_id TEXT NOT NULL, project_id TEXT NULL,
  title TEXT NOT NULL, notes TEXT NOT NULL, column_id TEXT NOT NULL, position INTEGER NOT NULL,
  due TEXT NULL, labels_json TEXT NOT NULL,
  created_by TEXT NOT NULL, via TEXT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL, fields_json TEXT NOT NULL DEFAULT '{}', milestone_id TEXT NULL REFERENCES milestones(id) ON DELETE SET NULL, risk TEXT NOT NULL DEFAULT 'low' CHECK(risk IN ('low','medium','high')), approval_status TEXT NOT NULL DEFAULT 'none' CHECK(approval_status IN ('none','pending','approved','rejected')), approved_by TEXT NULL, approved_at INTEGER NULL, assignee TEXT NULL, assignee_label TEXT NULL, work_state TEXT NULL CHECK(work_state IS NULL OR work_state IN ('queued','claimed','running','waiting_owner','done','failed')), work_wait TEXT NULL CHECK(work_wait IS NULL OR work_wait IN ('start','approval','result')), claimed_by_host TEXT NULL, claimed_at INTEGER NULL, work_error TEXT NULL, assigned_by TEXT NULL, parent_task_id TEXT NULL REFERENCES tasks(id) ON DELETE SET NULL, content_by_json TEXT NOT NULL DEFAULT '[]', held_run TEXT NULL, held_hash TEXT NULL, deferred_until INTEGER NULL, assigned_via INTEGER NOT NULL DEFAULT 0, assigned_app TEXT NULL);
CREATE TABLE task_comments(
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL, via TEXT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, from_address TEXT NULL);
CREATE TABLE app_config(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, app_id TEXT NOT NULL,
  level TEXT NOT NULL, scope_id TEXT NOT NULL, values_json TEXT NOT NULL,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(org_id, app_id, level, scope_id));
CREATE TABLE board_templates(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
  description TEXT NOT NULL, config_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE skills(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL, version INTEGER NOT NULL,
  description TEXT NOT NULL, body TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  retracted_at INTEGER,
  PRIMARY KEY(org_id, name, version));
CREATE TABLE setup_code(
  id INTEGER PRIMARY KEY CHECK(id = 1), code_hash TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE snapshots(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL, visibility TEXT NOT NULL,
  workspace_id TEXT NULL, project_id TEXT NULL, created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER NULL, revoked_by TEXT NULL, pinned_at INTEGER NULL, pinned_by TEXT NULL);
CREATE TABLE org_gateway_config(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, config_json TEXT NOT NULL,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE org_gateway_usage(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
  month_ym TEXT NOT NULL, day_ymd TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micros INTEGER NOT NULL DEFAULT 0, requests_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(org_id, workspace_id, user_id, day_ymd));
CREATE TABLE org_bots(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, role TEXT NOT NULL, instructions TEXT NOT NULL, default_mode TEXT NOT NULL,
  recommended_model TEXT NULL, schedule_hint TEXT NULL, allowed_actions_json TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
INSERT INTO org_bots VALUES('bot_triage','org_acme',NULL,'Triage bot','Sorts new requests','Read each new request and label it.','ask','claude-sonnet-5-5','Every weekday at 9:00','["notes.*"]','usr_ann',1000,1000);
INSERT INTO org_bots VALUES('bot_digest','org_acme',NULL,'Digest bot','Writes the weekly digest','Summarise the week on Friday.','read',NULL,NULL,'[]','usr_ann',2000,2000);
CREATE TABLE org_access(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, join_mode TEXT NOT NULL,
  config_json TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE milestones(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT NOT NULL, due_date TEXT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','closed')), created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE task_dependencies(
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL,
  PRIMARY KEY(task_id, depends_on_task_id));
CREATE TABLE project_updates(
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id), health TEXT NOT NULL CHECK(health IN ('on_track','at_risk','off_track')),
  title TEXT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE scoped_skills(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL, description TEXT NOT NULL,
  body TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, retracted_at INTEGER NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, name, version));
CREATE TABLE org_webhooks(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL, events_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE webhook_deliveries(
  id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL REFERENCES org_webhooks(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, event_action TEXT NOT NULL,
  payload_json TEXT NOT NULL, signature TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NULL, created_at INTEGER NOT NULL, delivered_at INTEGER NULL);
CREATE TABLE org_sso(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE, issuer_url TEXT NOT NULL,
  authorization_endpoint TEXT NOT NULL, token_endpoint TEXT NOT NULL, client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL, scopes TEXT NOT NULL, default_role TEXT NOT NULL, allow_jit INTEGER NOT NULL,
  enabled INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE oidc_states(
  state TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  code_verifier TEXT NOT NULL, nonce TEXT NOT NULL, redirect_uri TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE user_identities(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, provider_issuer TEXT NOT NULL,
  subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(org_id, subject));
CREATE TABLE access_reviews(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
  due_at INTEGER NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER NULL);
CREATE TABLE access_review_items(
  review_id TEXT NOT NULL REFERENCES access_reviews(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role_snapshot TEXT NOT NULL,
  decision TEXT NOT NULL DEFAULT 'pending', reviewer_id TEXT NULL, note TEXT NULL, decided_at INTEGER NULL,
  PRIMARY KEY(review_id, user_id));
CREATE TABLE collab_rooms(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('workspace','project')), scope_id TEXT NOT NULL,
  app_id TEXT NOT NULL, room TEXT NOT NULL, head INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room));
CREATE TABLE collab_entries(
  org_id TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL, app_id TEXT NOT NULL, room TEXT NOT NULL,
  ns TEXT NOT NULL CHECK(ns IN ('e','a')), key TEXT NOT NULL, value_json TEXT NOT NULL, seq INTEGER NOT NULL,
  by_user TEXT NOT NULL, at INTEGER NOT NULL, tomb INTEGER NOT NULL DEFAULT 0, field_versions_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY(org_id, scope_kind, scope_id, app_id, room, ns, key),
  FOREIGN KEY(org_id, scope_kind, scope_id, app_id, room)
    REFERENCES collab_rooms(org_id, scope_kind, scope_id, app_id, room) ON DELETE CASCADE);
CREATE TABLE task_comment_threads(comment_id TEXT PRIMARY KEY REFERENCES task_comments(id) ON DELETE CASCADE,parent_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE);
CREATE TABLE task_reactions(comment_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,emoji TEXT NOT NULL,PRIMARY KEY(comment_id,user_id,emoji));
CREATE TABLE conversations(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('channel','dm','mail')), title TEXT NULL,
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('org','workspace','project')), scope_id TEXT NOT NULL, workspace_id TEXT NULL,
  dm_key TEXT NULL, client_id TEXT NULL, created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, head INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL, open INTEGER NOT NULL DEFAULT 0,
  UNIQUE(org_id, dm_key), UNIQUE(org_id, created_by, client_id));
CREATE TABLE conversation_members(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  address TEXT NOT NULL, owner_id TEXT NOT NULL, read_seq INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL, from_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(conversation_id, address));
CREATE TABLE messages(
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, from_address TEXT NOT NULL, sender_id TEXT NOT NULL, via TEXT NULL, client_id TEXT NULL,
  subject TEXT NULL, body TEXT NOT NULL, mentions_json TEXT NOT NULL DEFAULT '[]', reply_to TEXT NULL,
  hops INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
  UNIQUE(conversation_id, seq), UNIQUE(conversation_id, sender_id, client_id));
CREATE TABLE IF NOT EXISTS "org_notifications"(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'mention' CHECK(kind IN ('mention','task_assigned','task_work','review_requested')),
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
    ELSE (task_id IS NOT NULL AND comment_id IS NOT NULL) <> (conversation_id IS NOT NULL AND message_id IS NOT NULL) END));
CREATE TABLE org_bot_members(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '',
  accepts_from TEXT NOT NULL DEFAULT 'owner' CHECK(accepts_from IN ('owner','team','org')),
  workspace_id TEXT NULL REFERENCES workspaces(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, colleagues TEXT NOT NULL DEFAULT 'ask',
  PRIMARY KEY(org_id, address));
CREATE TABLE fed_org_policy(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0, allow_json TEXT NOT NULL DEFAULT '[]', deny_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE fed_user_settings(
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  receive_org_id TEXT NULL REFERENCES orgs(id) ON DELETE SET NULL, updated_at INTEGER NOT NULL);
CREATE TABLE fed_conversations(
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, origin TEXT NOT NULL,
  UNIQUE(org_id, origin));
CREATE TABLE fed_messages(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  key TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY(conversation_id, key));
CREATE TABLE fed_notices(
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, detail_json TEXT NOT NULL);
CREATE TABLE fed_outbox(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, message_id TEXT NOT NULL, dest TEXT NOT NULL, payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, next_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','refused','failed')), last_error TEXT NULL, sender_id TEXT NOT NULL DEFAULT '',
  UNIQUE(message_id, dest));
CREATE TABLE fed_outside(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, address TEXT NOT NULL,
  PRIMARY KEY(conversation_id, address));
CREATE TABLE fed_nonces(host TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(host, nonce));
CREATE TABLE portal_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE task_held_reports(
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  run TEXT NOT NULL, hash TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE decision_versions(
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
CREATE TABLE decision_refs(
  decision_task_id TEXT NOT NULL,
  ref_kind TEXT NOT NULL CHECK(ref_kind IN ('task','snapshot')),
  ref_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(decision_task_id, ref_kind, ref_id, version),
  FOREIGN KEY(decision_task_id, version) REFERENCES decision_versions(task_id, version) ON DELETE CASCADE);
CREATE TABLE work_orders(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  from_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  to_workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL, dedupe_key TEXT NOT NULL,
  objective TEXT NOT NULL, acceptance TEXT NOT NULL, links_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL, decided_by TEXT NULL, decided_at INTEGER NULL,
  owner_user_id TEXT NULL, bot_id TEXT NULL, result_json TEXT NULL, history_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(from_workspace_id, dedupe_key));
CREATE TABLE kits(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL, version INTEGER NOT NULL,
  description TEXT NOT NULL, body TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  retracted_at INTEGER,
  PRIMARY KEY(org_id, name, version));
CREATE TABLE compute_pools(
  id TEXT PRIMARY KEY, owner_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
  status TEXT NOT NULL, max_queue INTEGER NOT NULL, lease_ms INTEGER NOT NULL,
  tick INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE compute_grants(
  pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE,
  team_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  max_concurrent INTEGER NOT NULL, max_queued INTEGER NOT NULL, terms_ref TEXT,
  last_served_tick INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY(pool_id, team_org_id));
CREATE TABLE compute_runners(
  id TEXT PRIMARY KEY, pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE, name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL, kinds TEXT NOT NULL, dirty_job_id TEXT,
  last_seen INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE compute_jobs(
  id TEXT PRIMARY KEY, pool_id TEXT NOT NULL REFERENCES compute_pools(id) ON DELETE CASCADE,
  team_org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, submitted_by TEXT NOT NULL,
  kind TEXT NOT NULL, input TEXT NOT NULL, input_hash TEXT NOT NULL, state TEXT NOT NULL, seq INTEGER NOT NULL,
  runner_id TEXT, lease_hash TEXT, lease_expires_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL, result TEXT, error TEXT, cleaned_at INTEGER,
  created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER);
CREATE TABLE policy_previews(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, area TEXT NOT NULL,
  draft_hash TEXT NOT NULL, draft_version INTEGER NOT NULL, base_version INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, report TEXT NOT NULL);
CREATE TABLE joint_runs(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, id TEXT NOT NULL, work_order_id TEXT NOT NULL,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, id));
CREATE TABLE p59_work_orders(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL,
  requester_ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  decider_ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  primary_user TEXT NULL, fallback_user TEXT NULL,
  primary_away INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, work_order_id));
CREATE TABLE p59_decisions(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL, work_order_id TEXT NOT NULL, decision_ref TEXT NOT NULL,
  kind TEXT NOT NULL, deadline_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','resolved')),
  created_at INTEGER NOT NULL,
  escalated_at INTEGER NULL, route_user TEXT NULL, route_role TEXT NULL, route_reason TEXT NULL,
  route_count INTEGER NOT NULL DEFAULT 0,
  ack_by TEXT NULL, ack_at INTEGER NULL,
  resolved_by TEXT NULL, resolved_at INTEGER NULL, outcome TEXT NULL,
  UNIQUE(org_id, work_order_id, decision_ref),
  FOREIGN KEY(org_id, work_order_id) REFERENCES p59_work_orders(org_id, work_order_id) ON DELETE CASCADE);
CREATE TABLE release_records(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, title TEXT NOT NULL,
  workspace_a TEXT NOT NULL, workspace_b TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  frozen_version INTEGER, frozen_at INTEGER, outcome TEXT);
CREATE TABLE release_versions(
  record_id TEXT NOT NULL REFERENCES release_records(id) ON DELETE CASCADE, version INTEGER NOT NULL,
  content_hash TEXT NOT NULL, items_json TEXT NOT NULL, reason TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(record_id, version));
CREATE TABLE release_actions(
  id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES release_records(id) ON DELETE CASCADE, version INTEGER NOT NULL,
  workspace_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('signoff','decision')),
  choice TEXT CHECK(choice IS NULL OR choice IN ('proceed','hold')), user_id TEXT NOT NULL,
  seen_hash TEXT NOT NULL, seen_items_json TEXT NOT NULL, note TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(record_id, version, workspace_id, kind));
CREATE TABLE p56_dispatch_pauses(
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL, paused INTEGER NOT NULL, revision INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '',
  paused_by TEXT, paused_at INTEGER, resumed_by TEXT, resumed_at INTEGER);
CREATE TABLE rollouts(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL, stage TEXT NOT NULL,
  body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE access_notices(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL,
  scope_name TEXT NOT NULL, removed_by TEXT NULL, via TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE org_gateway_requests(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL,
  client_request_id TEXT, run_id TEXT, model TEXT NOT NULL, provider_kind TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting','allowed','declined','failed')), reason TEXT, scope TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cost_micros INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL);
CREATE TABLE boundary_releases(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE evidence_grants(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE deliverables(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL UNIQUE REFERENCES work_orders(id) ON DELETE CASCADE,
  state TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE portfolios(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
  lead_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
CREATE TABLE portfolio_projects(
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, PRIMARY KEY(portfolio_id, project_id));
CREATE TABLE portfolio_viewers(
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(portfolio_id, user_id));
CREATE TABLE portfolio_shares(
  id TEXT PRIMARY KEY, portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL, item_id TEXT NOT NULL,
  shared_by TEXT NOT NULL, shared_at INTEGER NOT NULL, withdrawn_at INTEGER NULL,
  UNIQUE(portfolio_id, kind, item_id));
CREATE TABLE portfolio_dependencies(
  id TEXT PRIMARY KEY, portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  share_id TEXT NOT NULL REFERENCES portfolio_shares(id) ON DELETE CASCADE,
  dependent_kind TEXT NOT NULL, dependent_id TEXT NOT NULL,
  dependent_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(share_id, dependent_kind, dependent_id));
CREATE TABLE portfolio_reviews(
  id TEXT PRIMARY KEY, portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  reviewed_by TEXT NOT NULL, reviewed_at INTEGER NOT NULL, snapshot TEXT NOT NULL);
CREATE TABLE fed_share_pilot(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE fed_shares(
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
CREATE TABLE run_handoffs(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, run_id TEXT NOT NULL,
  from_user_id TEXT NOT NULL, to_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('offered','accepted','declined','withdrawn','expired')),
  version INTEGER NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL,
  completed_steps TEXT NOT NULL, evidence TEXT NOT NULL, decision TEXT NOT NULL, next_steps TEXT NOT NULL,
  choice TEXT NULL, continue_step TEXT NULL, reason TEXT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER NULL, decided_by TEXT NULL);
CREATE TABLE review_sources(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, scope TEXT NOT NULL, secret TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','no_access','disconnected')),
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(project_id, provider, scope));
CREATE TABLE review_links(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES review_sources(id) ON DELETE CASCADE,
  item_ref TEXT NOT NULL,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, number INTEGER NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, state TEXT NOT NULL,
  author TEXT NOT NULL, version INTEGER NOT NULL,
  synced_at INTEGER NOT NULL, checked_at INTEGER NULL, check_error TEXT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(source_id, item_ref));
CREATE TABLE review_deliveries(
  source_id TEXT NOT NULL REFERENCES review_sources(id) ON DELETE CASCADE,
  delivery_id TEXT NOT NULL, outcome TEXT NOT NULL, received_at INTEGER NOT NULL,
  PRIMARY KEY(source_id, delivery_id));
CREATE TABLE p34_check_publications(
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  check_key TEXT NOT NULL, period TEXT NOT NULL,
  update_id TEXT NOT NULL, author_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(project_id, check_key, period));
CREATE TABLE p34_update_views(
  update_id TEXT NOT NULL REFERENCES project_updates(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY(update_id, user_id));
CREATE TABLE doc_reviews(
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE doc_review_revisions(
  review_id TEXT NOT NULL REFERENCES doc_reviews(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, snapshot_id TEXT NOT NULL, file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, page_count INTEGER NOT NULL, page_hashes_json TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(review_id, revision));
CREATE TABLE doc_review_comments(
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES doc_reviews(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, content_hash TEXT NOT NULL, page INTEGER NOT NULL,
  quote TEXT NULL, prefix TEXT NULL, suffix TEXT NULL, page_text_hash TEXT NOT NULL,
  body TEXT NOT NULL, parent_id TEXT NULL, author_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  FOREIGN KEY(review_id, revision) REFERENCES doc_review_revisions(review_id, revision) ON DELETE CASCADE);
CREATE TABLE knowledge_repo(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  config_json TEXT NOT NULL, indexed_commit TEXT NULL, folders_digest TEXT NULL,
  last_sync_at INTEGER NULL, last_error TEXT NULL, last_error_at INTEGER NULL, unreachable_since INTEGER NULL,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
INSERT INTO knowledge_repo VALUES('org_acme','{}','c0ffee1',NULL,3000,NULL,NULL,NULL,'usr_ann',3000);
CREATE TABLE knowledge_folders(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  path TEXT NOT NULL, scope_kind TEXT NOT NULL, scope_id TEXT NULL, ws_id TEXT NULL,
  rules_json TEXT NOT NULL, rules_from TEXT NOT NULL, fault TEXT NULL, commit_id TEXT NOT NULL,
  PRIMARY KEY(org_id, path));
INSERT INTO knowledge_folders VALUES('org_acme','handbook','org',NULL,NULL,'{}','default',NULL,'c0ffee1');
CREATE TABLE knowledge_entries(
  id INTEGER PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  path TEXT NOT NULL, folder TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL,
  share TEXT NULL, pin TEXT NULL, url TEXT NULL, commit_id TEXT NOT NULL, author TEXT NOT NULL,
  updated_at INTEGER NOT NULL, body TEXT NOT NULL,
  UNIQUE(org_id, path));
INSERT INTO knowledge_entries VALUES(1,'org_acme','handbook/leave.md','handbook','Leave policy','note',NULL,NULL,NULL,'c0ffee1','Ann',3000,'Ask your lead two weeks ahead of planned leave.');
CREATE TABLE knowledge_skipped(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  path TEXT NOT NULL, reason TEXT NOT NULL,
  PRIMARY KEY(org_id, path));
INSERT INTO knowledge_skipped VALUES('org_acme','handbook/big.bin','too large');
PRAGMA writable_schema=ON;
INSERT INTO sqlite_schema(type,name,tbl_name,rootpage,sql)VALUES('table','knowledge_fts','knowledge_fts',0,'CREATE VIRTUAL TABLE knowledge_fts USING fts5(
  title, body, content=''knowledge_entries'', content_rowid=''id'', tokenize=''unicode61 remove_diacritics 2'')');
CREATE TABLE IF NOT EXISTS 'knowledge_fts_data'(id INTEGER PRIMARY KEY, block BLOB);
INSERT INTO knowledge_fts_data VALUES(1,x'010209');
INSERT INTO knowledge_fts_data VALUES(10,x'000000000101010001010101');
INSERT INTO knowledge_fts_data VALUES(137438953473,x'000000700630616865616401060101070202736b010601010201046c65616401060101040402766501080201010a01026f6601060101080107706c616e6e6564010601010902056f6c696379010203010374776f010601010501057765656b7301060101060104796f75720106010103040c090b0a090e0a0a0c');
CREATE TABLE IF NOT EXISTS 'knowledge_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;
INSERT INTO knowledge_fts_idx VALUES(1,x'',2);
CREATE TABLE IF NOT EXISTS 'knowledge_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB);
INSERT INTO knowledge_fts_docsize VALUES(1,x'0209');
CREATE TABLE IF NOT EXISTS 'knowledge_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID;
INSERT INTO knowledge_fts_config VALUES('version',4);
CREATE TRIGGER release_versions_frozen BEFORE INSERT ON release_versions
  WHEN (SELECT frozen_version FROM release_records WHERE id = NEW.record_id) IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'record_frozen'); END;
CREATE TRIGGER release_actions_frozen BEFORE INSERT ON release_actions
  WHEN (SELECT frozen_version FROM release_records WHERE id = NEW.record_id) IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'record_frozen'); END;
CREATE TRIGGER release_versions_immutable BEFORE UPDATE ON release_versions
  BEGIN SELECT RAISE(ABORT, 'release versions are immutable'); END;
CREATE TRIGGER release_actions_immutable BEFORE UPDATE ON release_actions
  BEGIN SELECT RAISE(ABORT, 'sign-offs and decisions are immutable'); END;
CREATE TRIGGER release_records_frozen_stays BEFORE UPDATE ON release_records
  WHEN OLD.frozen_version IS NOT NULL
  BEGIN SELECT RAISE(ABORT, 'record_frozen'); END;
CREATE TRIGGER doc_review_revisions_append_only BEFORE UPDATE ON doc_review_revisions
  BEGIN SELECT RAISE(ABORT, 'revision_immutable'); END;
CREATE TRIGGER doc_review_comments_append_only BEFORE UPDATE ON doc_review_comments
  BEGIN SELECT RAISE(ABORT, 'comment_immutable'); END;
CREATE TRIGGER knowledge_entries_ai AFTER INSERT ON knowledge_entries BEGIN
  INSERT INTO knowledge_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE TRIGGER knowledge_entries_ad AFTER DELETE ON knowledge_entries BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;
CREATE TRIGGER knowledge_entries_au AFTER UPDATE ON knowledge_entries BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
  INSERT INTO knowledge_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE INDEX devices_user ON devices(user_id);
CREATE INDEX tokens_user ON tokens(user_id);
CREATE INDEX tokens_device ON tokens(device_id);
CREATE INDEX org_members_user ON org_members(user_id);
CREATE INDEX org_members_status ON org_members(status, offboard_at);
CREATE INDEX workspace_members_user ON workspace_members(user_id);
CREATE INDEX project_members_user ON project_members(user_id);
CREATE INDEX invites_org ON invites(org_id);
CREATE INDEX listings_status ON listings(status);
CREATE INDEX listings_scope ON listings(scope_kind, scope_id);
CREATE INDEX listings_package ON listings(package_id);
CREATE INDEX listings_org ON listings(org_id, status);
CREATE INDEX templates_org ON templates(org_id);
CREATE INDEX policies_org_area ON policies(org_id, area, is_draft, version);
CREATE INDEX agent_requests_org ON agent_requests(org_id, status);
CREATE INDEX audit_org_at ON audit(org_id, at);
CREATE INDEX audit_actor ON audit(actor_user_id);
CREATE INDEX task_boards_org ON task_boards(org_id);
CREATE INDEX tasks_board ON tasks(board_id, column_id, position);
CREATE INDEX task_comments_task ON task_comments(task_id, created_at);
CREATE INDEX app_config_scope ON app_config(level, scope_id);
CREATE INDEX board_templates_org ON board_templates(org_id);
CREATE INDEX snapshots_org ON snapshots(org_id, created_at);
CREATE INDEX snapshots_expiry ON snapshots(expires_at);
CREATE INDEX org_gateway_usage_month ON org_gateway_usage(org_id, month_ym);
CREATE INDEX org_bots_org ON org_bots(org_id, created_at);
CREATE INDEX org_access_mode ON org_access(join_mode);
CREATE INDEX milestones_workspace_project ON milestones(workspace_id, project_id);
CREATE INDEX milestones_org ON milestones(org_id);
CREATE INDEX task_dependencies_depends_on ON task_dependencies(depends_on_task_id);
CREATE INDEX project_updates_project_created ON project_updates(project_id, created_at DESC);
CREATE INDEX tasks_milestone ON tasks(milestone_id);
CREATE INDEX scoped_skills_lookup ON scoped_skills(org_id, scope_kind, scope_id, name, retracted_at);
CREATE INDEX org_webhooks_org ON org_webhooks(org_id);
CREATE INDEX webhook_deliveries_hook ON webhook_deliveries(webhook_id, created_at DESC);
CREATE INDEX access_reviews_org ON access_reviews(org_id, status, created_at DESC);
CREATE INDEX collab_rooms_scope ON collab_rooms(scope_kind, scope_id);
CREATE INDEX collab_entries_seq ON collab_entries(org_id, scope_kind, scope_id, app_id, room, seq);
CREATE INDEX conversations_scope ON conversations(scope_kind, scope_id);
CREATE INDEX conversation_members_owner ON conversation_members(owner_id, conversation_id);
CREATE INDEX messages_from ON messages(from_address, at);
CREATE INDEX conversations_open ON conversations(org_id, scope_kind, scope_id, title) WHERE open = 1;
CREATE INDEX tasks_assignee ON tasks(org_id, assignee);
CREATE INDEX org_notifications_inbox ON org_notifications(org_id,recipient_id,created_at DESC);
CREATE UNIQUE INDEX org_notifications_per_task ON org_notifications(kind, task_id, recipient_id) WHERE kind IN ('task_assigned','task_work','review_requested');
CREATE INDEX org_members_manager ON org_members(org_id, manager_user_id);
CREATE INDEX org_bot_members_owner ON org_bot_members(org_id, owner_user_id);
CREATE INDEX tasks_work ON tasks(org_id, work_state) WHERE work_state IS NOT NULL;
CREATE INDEX tasks_parent ON tasks(parent_task_id) WHERE parent_task_id IS NOT NULL;
CREATE INDEX fed_conversations_origin ON fed_conversations(origin);
CREATE INDEX fed_outbox_due ON fed_outbox(state, next_at);
CREATE INDEX fed_outbox_org ON fed_outbox(org_id, state);
CREATE INDEX fed_outbox_sender ON fed_outbox(sender_id, state);
CREATE INDEX task_held_reports_created ON task_held_reports(created_at);
CREATE INDEX decision_refs_work ON decision_refs(ref_kind, ref_id);
CREATE INDEX work_orders_to ON work_orders(to_workspace_id, created_at);
CREATE INDEX compute_pools_owner ON compute_pools(owner_org_id);
CREATE INDEX compute_grants_team ON compute_grants(team_org_id);
CREATE INDEX compute_runners_pool ON compute_runners(pool_id);
CREATE INDEX compute_jobs_pool_state ON compute_jobs(pool_id, state, seq);
CREATE INDEX compute_jobs_team ON compute_jobs(team_org_id, created_at);
CREATE INDEX compute_jobs_lease ON compute_jobs(lease_expires_at) WHERE state = 'leased';
CREATE INDEX policy_previews_org ON policy_previews(org_id, area, created_at DESC);
CREATE INDEX joint_runs_work_order ON joint_runs(org_id, work_order_id);
CREATE INDEX p59_decisions_due ON p59_decisions(status, deadline_at);
CREATE INDEX p59_decisions_org ON p59_decisions(org_id, created_at);
CREATE INDEX release_records_org ON release_records(org_id, created_at);
CREATE INDEX p56_dispatch_pauses_org ON p56_dispatch_pauses(org_id);
CREATE INDEX rollouts_org ON rollouts(org_id, created_at);
CREATE INDEX rollouts_subject ON rollouts(subject_id, created_at);
CREATE INDEX access_notices_user ON access_notices(user_id, at DESC);
CREATE INDEX org_gateway_requests_at ON org_gateway_requests(org_id, at);
CREATE INDEX org_gateway_requests_run ON org_gateway_requests(org_id, run_id) WHERE run_id IS NOT NULL;
CREATE INDEX org_gateway_requests_client ON org_gateway_requests(org_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX boundary_releases_work_order ON boundary_releases(work_order_id, created_at);
CREATE INDEX evidence_grants_work_order ON evidence_grants(work_order_id, created_at);
CREATE INDEX portfolio_reviews_latest ON portfolio_reviews(portfolio_id, reviewed_at DESC);
CREATE INDEX fed_shares_org ON fed_shares(org_id, created_at);
CREATE UNIQUE INDEX fed_shares_live ON fed_shares(snapshot_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX run_handoffs_one_live ON run_handoffs(from_user_id, run_id) WHERE status IN ('offered','accepted');
CREATE INDEX run_handoffs_from ON run_handoffs(org_id, from_user_id, created_at);
CREATE INDEX run_handoffs_to ON run_handoffs(org_id, to_user_id, created_at);
CREATE INDEX run_handoffs_expiry ON run_handoffs(expires_at) WHERE status = 'offered';
CREATE INDEX review_links_project ON review_links(project_id, created_at);
CREATE INDEX p34_check_publications_update ON p34_check_publications(update_id);
CREATE INDEX doc_reviews_project ON doc_reviews(project_id, created_at);
CREATE INDEX doc_review_comments_review ON doc_review_comments(review_id, created_at);
CREATE INDEX knowledge_entries_folder ON knowledge_entries(org_id, folder);
PRAGMA writable_schema=OFF;
COMMIT;
