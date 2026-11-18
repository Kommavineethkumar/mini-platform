-- A portal store as branch federation (5c7725b) left it: made by that branch's own migrations (SqliteBackend::open),
-- then the sample rows of tests/migrate_from_branches.rs added, and dumped with sqlite3 .dump. Generated; do not edit.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE users(
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  is_operator INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
INSERT INTO users VALUES('usr_op','op@acme.test','Operator','x',1,1);
INSERT INTO users VALUES('usr_ann','ann@acme.test','Ann','x',0,1);
INSERT INTO users VALUES('usr_ben','ben@acme.test','Ben','x',0,1);
INSERT INTO users VALUES('usr_cat','cat@beta.test','Cat','x',0,1);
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
  created_at INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES users(id));
INSERT INTO orgs VALUES('org_acme','acme','Acme',NULL,NULL,1,'usr_op');
INSERT INTO orgs VALUES('org_beta','beta','Beta',NULL,NULL,1,'usr_cat');
CREATE TABLE org_members(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL, status TEXT NOT NULL, joined_at INTEGER NOT NULL, offboard_at INTEGER NULL, transfer_to TEXT NULL,
  PRIMARY KEY(org_id, user_id));
INSERT INTO org_members VALUES('org_acme','usr_op','owner','active',1,NULL,NULL);
INSERT INTO org_members VALUES('org_acme','usr_ann','member','active',2,NULL,NULL);
INSERT INTO org_members VALUES('org_acme','usr_ben','member','active',3,NULL,NULL);
INSERT INTO org_members VALUES('org_beta','usr_cat','owner','active',4,NULL,NULL);
CREATE TABLE workspaces(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, slug TEXT NOT NULL,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, UNIQUE(org_id, slug));
INSERT INTO workspaces VALUES('ws_eng','org_acme','eng','Engineering',1,'usr_op');
CREATE TABLE workspace_members(
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL,
  PRIMARY KEY(workspace_id, user_id));
INSERT INTO workspace_members VALUES('ws_eng','usr_ann','member');
INSERT INTO workspace_members VALUES('ws_eng','usr_ben','member');
CREATE TABLE projects(
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, slug TEXT NOT NULL,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('planned','active','at_risk','paused','completed','archived')), target_date TEXT NULL, lead_user_id TEXT NULL, health TEXT NULL CHECK(health IS NULL OR health IN ('on_track','at_risk','off_track')), UNIQUE(workspace_id, slug));
INSERT INTO projects VALUES('prj_launch','ws_eng','launch','Launch',1,'usr_op','Ship it','active',NULL,NULL,NULL);
CREATE TABLE project_members(
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL,
  PRIMARY KEY(project_id, user_id));
INSERT INTO project_members VALUES('prj_launch','usr_ben','member');
CREATE TABLE invites(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, email TEXT NOT NULL,
  role TEXT NOT NULL, workspace_ids_json TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, message TEXT NULL,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  accepted_at INTEGER NULL, accepted_by TEXT NULL, revoked_at INTEGER NULL);
INSERT INTO invites VALUES('inv_1','org_acme','dee@acme.test','member','["ws_eng"]','h1',NULL,'usr_op',5,999999,NULL,NULL,NULL);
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
INSERT INTO audit VALUES('aud_1','org_acme','usr_op','user','task.assign','task','tsk_person','{}',11);
CREATE TABLE task_boards(
  id TEXT PRIMARY KEY, scope_key TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NULL REFERENCES projects(id) ON DELETE CASCADE,
  columns_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
INSERT INTO task_boards VALUES('brd_eng','ws_eng','org_acme','ws_eng',NULL,'[]',1,1);
CREATE TABLE tasks(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL, workspace_id TEXT NOT NULL, project_id TEXT NULL,
  title TEXT NOT NULL, notes TEXT NOT NULL, column_id TEXT NOT NULL, position INTEGER NOT NULL,
  due TEXT NULL, labels_json TEXT NOT NULL,
  created_by TEXT NOT NULL, via TEXT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL, fields_json TEXT NOT NULL DEFAULT '{}', milestone_id TEXT NULL REFERENCES milestones(id) ON DELETE SET NULL, risk TEXT NOT NULL DEFAULT 'low' CHECK(risk IN ('low','medium','high')), approval_status TEXT NOT NULL DEFAULT 'none' CHECK(approval_status IN ('none','pending','approved','rejected')), approved_by TEXT NULL, approved_at INTEGER NULL, assignee TEXT NULL, assignee_label TEXT NULL);
INSERT INTO tasks VALUES('tsk_person','brd_eng','org_acme','ws_eng',NULL,'Write the launch note','Draft first','todo',0,NULL,'["docs"]','usr_op',NULL,10,11,'usr_op','{}',NULL,'low','none',NULL,NULL,'user:usr_ben',NULL);
INSERT INTO tasks VALUES('tsk_agent','brd_eng','org_acme','ws_eng',NULL,'Release','','todo',1,NULL,'[]','usr_op',NULL,10,10,'usr_op','{}',NULL,'low','none',NULL,NULL,NULL,'Release agent');
INSERT INTO tasks VALUES('tsk_bot','brd_eng','org_acme','ws_eng',NULL,'Sort the inbox','Three items','todo',2,NULL,'[]','usr_ann',NULL,10,10,'usr_ann','{}',NULL,'low','none',NULL,NULL,'bot:usr_ann/b1','Scout');
CREATE TABLE task_comments(
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL, via TEXT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
INSERT INTO task_comments VALUES('tc_1','tsk_person','usr_op',NULL,'@{usr_ben} please',12);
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
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER NULL, revoked_by TEXT NULL);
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
INSERT INTO conversations VALUES('cnv_mail','org_acme','mail','Plan','org','org_acme',NULL,NULL,NULL,'usr_ann',20,1,21,0);
INSERT INTO conversations VALUES('cnv_copy','org_beta','mail','Plan','org','org_beta',NULL,NULL,NULL,'usr_ann',21,1,21,0);
CREATE TABLE conversation_members(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  address TEXT NOT NULL, owner_id TEXT NOT NULL, read_seq INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL, from_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(conversation_id, address));
INSERT INTO conversation_members VALUES('cnv_mail','user:usr_ann','usr_ann',1,20,0);
INSERT INTO conversation_members VALUES('cnv_mail','bot:usr_ann/b1','usr_ann',0,20,0);
INSERT INTO conversation_members VALUES('cnv_mail','user:usr_ben','usr_ben',0,22,2);
INSERT INTO conversation_members VALUES('cnv_copy','user:usr_cat','usr_cat',0,21,0);
INSERT INTO conversation_members VALUES('cnv_copy','user:usr_ann','usr_ann',1,21,0);
CREATE TABLE messages(
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, from_address TEXT NOT NULL, sender_id TEXT NOT NULL, via TEXT NULL, client_id TEXT NULL,
  subject TEXT NULL, body TEXT NOT NULL, mentions_json TEXT NOT NULL DEFAULT '[]', reply_to TEXT NULL,
  hops INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
  UNIQUE(conversation_id, seq), UNIQUE(conversation_id, sender_id, client_id));
INSERT INTO messages VALUES('msg_1','cnv_mail',1,'user:usr_ann','usr_ann',NULL,NULL,'Plan','What is next?','[]',NULL,0,21);
INSERT INTO messages VALUES('msg_copy','cnv_copy',1,'user:usr_ann','usr_ann',NULL,NULL,'Plan','What is next?','[]',NULL,0,21);
INSERT INTO messages VALUES('msg_notice','cnv_mail',2,'system:federation','usr_ann',NULL,NULL,NULL,'Not delivered','[]',NULL,0,50);
CREATE TABLE IF NOT EXISTS "org_notifications"(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'mention' CHECK(kind IN ('mention','task_assigned')),
  task_id TEXT NULL REFERENCES tasks(id) ON DELETE CASCADE, comment_id TEXT NULL REFERENCES task_comments(id) ON DELETE CASCADE,
  conversation_id TEXT NULL REFERENCES conversations(id) ON DELETE CASCADE, message_id TEXT NULL REFERENCES messages(id) ON DELETE CASCADE,
  address TEXT NULL,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER,
  UNIQUE(comment_id, recipient_id), UNIQUE(message_id, recipient_id),
  CHECK(CASE kind
    WHEN 'task_assigned' THEN task_id IS NOT NULL AND comment_id IS NULL AND conversation_id IS NULL AND message_id IS NULL AND address IS NOT NULL
    ELSE (task_id IS NOT NULL AND comment_id IS NOT NULL) <> (conversation_id IS NOT NULL AND message_id IS NOT NULL) END));
INSERT INTO org_notifications VALUES('ntf_mention','org_acme','mention','tsk_person','tc_1',NULL,NULL,NULL,'usr_ben','usr_op','please',12,NULL);
INSERT INTO org_notifications VALUES('ntf_assign_new','org_acme','task_assigned','tsk_person',NULL,NULL,NULL,'user:usr_ben','usr_ben','usr_op','Write the launch note',14,NULL);
INSERT INTO org_notifications VALUES('ntf_msg','org_acme','mention',NULL,NULL,'cnv_mail','msg_1',NULL,'usr_ben','usr_ann','What is next?',21,NULL);
INSERT INTO org_notifications VALUES('ntf_assign_old','org_acme','task_assigned','tsk_person',NULL,NULL,NULL,'user:usr_ben','usr_ben','usr_op','Write the launch note',11,13);
CREATE TABLE fed_org_policy(
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0, allow_json TEXT NOT NULL DEFAULT '[]', deny_json TEXT NOT NULL DEFAULT '[]',
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL);
INSERT INTO fed_org_policy VALUES('org_acme',1,'["local/org_beta","other.test"]','[]','usr_op',40);
INSERT INTO fed_org_policy VALUES('org_beta',1,'["local/org_acme"]','["spam.test"]','usr_cat',40);
CREATE TABLE fed_user_settings(
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  receive_org_id TEXT NULL REFERENCES orgs(id) ON DELETE SET NULL, updated_at INTEGER NOT NULL);
INSERT INTO fed_user_settings VALUES('usr_ann','org_acme',40);
INSERT INTO fed_user_settings VALUES('usr_cat','org_beta',40);
CREATE TABLE fed_conversations(
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, origin TEXT NOT NULL,
  UNIQUE(org_id, origin));
INSERT INTO fed_conversations VALUES('cnv_copy','org_beta','local/cnv_mail');
CREATE TABLE fed_messages(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  key TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY(conversation_id, key));
INSERT INTO fed_messages VALUES('cnv_copy','local/msg_1','msg_copy');
CREATE TABLE fed_notices(
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, detail_json TEXT NOT NULL);
INSERT INTO fed_notices VALUES('msg_notice','{"code":"not_delivered","message":"msg_1","to":["user:x@other.test"],"reasons":[{"to":"user:x@other.test","code":"gave_up"}]}');
CREATE TABLE fed_outbox(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL, message_id TEXT NOT NULL, dest TEXT NOT NULL, payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, next_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','refused','failed')), last_error TEXT NULL, sender_id TEXT NOT NULL DEFAULT '',
  UNIQUE(message_id, dest));
INSERT INTO fed_outbox VALUES('fob_1','org_acme','cnv_mail','msg_1','other.test','{"kind":"mail"}',3,21,99,'pending','timeout','usr_ann');
INSERT INTO fed_outbox VALUES('fob_2','org_acme','cnv_mail','msg_1','local','{"kind":"mail"}',1,21,21,'delivered',NULL,'usr_ann');
CREATE TABLE fed_outside(
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, address TEXT NOT NULL,
  PRIMARY KEY(conversation_id, address));
INSERT INTO fed_outside VALUES('cnv_copy','user:usr_ann');
CREATE TABLE fed_nonces(host TEXT NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(host, nonce));
INSERT INTO fed_nonces VALUES('other.test','nonce_1',41);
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
CREATE INDEX fed_conversations_origin ON fed_conversations(origin);
CREATE INDEX fed_outbox_due ON fed_outbox(state, next_at);
CREATE INDEX fed_outbox_org ON fed_outbox(org_id, state);
CREATE INDEX fed_outbox_sender ON fed_outbox(sender_id, state);
COMMIT;
PRAGMA user_version = 22;
