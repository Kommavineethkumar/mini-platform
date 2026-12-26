//! SQLite side of [`EscalationTx`] (tables `p59_work_orders`, `p59_decisions`; migration `p59_blocked_escalation`).

use super::SqliteTx;
use crate::store::escalation::{EscDecision, EscWorkOrder};
use mini_contract::MiniResult;
use rusqlite::{params, Row};

pub(super) const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS p59_work_orders(
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  work_order_id TEXT NOT NULL,
  requester_ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  decider_ws TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  primary_user TEXT NULL, fallback_user TEXT NULL,
  primary_away INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(org_id, work_order_id));
CREATE TABLE IF NOT EXISTS p59_decisions(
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
CREATE INDEX IF NOT EXISTS p59_decisions_due ON p59_decisions(status, deadline_at);
CREATE INDEX IF NOT EXISTS p59_decisions_org ON p59_decisions(org_id, created_at);
"#;

const WO_COLS: &str = "org_id, work_order_id, requester_ws, decider_ws, primary_user, fallback_user, primary_away, updated_by, updated_at";
const DEC_COLS: &str = "id, org_id, work_order_id, decision_ref, kind, deadline_at, status, created_at, escalated_at, route_user, route_role, \
route_reason, route_count, ack_by, ack_at, resolved_by, resolved_at, outcome";

fn wo_row(r: &Row) -> rusqlite::Result<EscWorkOrder> {
    Ok(EscWorkOrder {
        org_id: r.get(0)?,
        work_order_id: r.get(1)?,
        requester_ws: r.get(2)?,
        decider_ws: r.get(3)?,
        primary_user: r.get(4)?,
        fallback_user: r.get(5)?,
        primary_away: r.get::<_, i64>(6)? != 0,
        updated_by: r.get(7)?,
        updated_at: r.get(8)?,
    })
}

fn dec_row(r: &Row) -> rusqlite::Result<EscDecision> {
    Ok(EscDecision {
        id: r.get(0)?,
        org_id: r.get(1)?,
        work_order_id: r.get(2)?,
        decision_ref: r.get(3)?,
        kind: r.get(4)?,
        deadline_at: r.get(5)?,
        status: r.get(6)?,
        created_at: r.get(7)?,
        escalated_at: r.get(8)?,
        route_user: r.get(9)?,
        route_role: r.get(10)?,
        route_reason: r.get(11)?,
        route_count: r.get(12)?,
        ack_by: r.get(13)?,
        ack_at: r.get(14)?,
        resolved_by: r.get(15)?,
        resolved_at: r.get(16)?,
        outcome: r.get(17)?,
    })
}

impl SqliteTx<'_> {
    pub fn esc_work_order(&mut self, org: &str, work_order: &str) -> MiniResult<Option<EscWorkOrder>> {
        self.one(&format!("SELECT {WO_COLS} FROM p59_work_orders WHERE org_id = ?1 AND work_order_id = ?2"), params![org, work_order], wo_row)
    }
    pub fn esc_work_order_put(&mut self, w: &EscWorkOrder) -> MiniResult<()> {
        self.exec(
            "INSERT INTO p59_work_orders(org_id, work_order_id, requester_ws, decider_ws, primary_user, fallback_user, primary_away, updated_by, updated_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) \
             ON CONFLICT(org_id, work_order_id) DO UPDATE SET requester_ws = ?3, decider_ws = ?4, primary_user = ?5, fallback_user = ?6, \
             primary_away = ?7, updated_by = ?8, updated_at = ?9",
            params![w.org_id, w.work_order_id, w.requester_ws, w.decider_ws, w.primary_user, w.fallback_user, w.primary_away as i64, w.updated_by, w.updated_at],
        )?;
        Ok(())
    }
    pub fn esc_decision(&mut self, id: &str) -> MiniResult<Option<EscDecision>> {
        self.one(&format!("SELECT {DEC_COLS} FROM p59_decisions WHERE id = ?1"), [id], dec_row)
    }
    pub fn esc_decision_by_ref(&mut self, org: &str, work_order: &str, decision_ref: &str) -> MiniResult<Option<EscDecision>> {
        self.one(
            &format!("SELECT {DEC_COLS} FROM p59_decisions WHERE org_id = ?1 AND work_order_id = ?2 AND decision_ref = ?3"),
            params![org, work_order, decision_ref],
            dec_row,
        )
    }
    pub fn esc_decision_insert(&mut self, d: &EscDecision) -> MiniResult<()> {
        self.exec(
            "INSERT INTO p59_decisions(id, org_id, work_order_id, decision_ref, kind, deadline_at, status, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![d.id, d.org_id, d.work_order_id, d.decision_ref, d.kind, d.deadline_at, d.status, d.created_at],
        )?;
        Ok(())
    }
    pub fn esc_decisions(&mut self, org: &str) -> MiniResult<Vec<EscDecision>> {
        self.many(&format!("SELECT {DEC_COLS} FROM p59_decisions WHERE org_id = ?1 ORDER BY created_at DESC, id"), [org], dec_row)
    }
    pub fn esc_due(&mut self, org: &str, now: i64) -> MiniResult<Vec<EscDecision>> {
        self.many(
            &format!("SELECT {DEC_COLS} FROM p59_decisions WHERE org_id = ?1 AND status = 'pending' AND deadline_at <= ?2 ORDER BY deadline_at, id"),
            params![org, now],
            dec_row,
        )
    }
    pub fn esc_orgs_due(&mut self, now: i64) -> MiniResult<Vec<String>> {
        self.many("SELECT DISTINCT org_id FROM p59_decisions WHERE status = 'pending' AND deadline_at <= ?1 ORDER BY org_id", [now], |r| r.get(0))
    }
    pub fn esc_escalate(&mut self, id: &str, user: Option<&str>, role: Option<&str>, reason: &str, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE p59_decisions SET escalated_at = ?2, route_user = ?3, route_role = ?4, route_reason = ?5, route_count = 1 \
             WHERE id = ?1 AND status = 'pending' AND escalated_at IS NULL",
            params![id, at, user, role, reason],
        )?;
        Ok(n == 1)
    }
    pub fn esc_reroute(&mut self, id: &str, user: Option<&str>, role: Option<&str>, reason: &str) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE p59_decisions SET route_user = ?2, route_role = ?3, route_reason = ?4, route_count = route_count + 1 \
             WHERE id = ?1 AND status = 'pending' AND escalated_at IS NOT NULL AND ack_at IS NULL",
            params![id, user, role, reason],
        )?;
        Ok(n == 1)
    }
    pub fn esc_ack(&mut self, id: &str, by: &str, at: i64) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE p59_decisions SET ack_by = ?2, ack_at = ?3 WHERE id = ?1 AND status = 'pending' AND escalated_at IS NOT NULL AND ack_at IS NULL",
            params![id, by, at],
        )?;
        Ok(n == 1)
    }
    pub fn esc_resolve(&mut self, id: &str, by: &str, at: i64, outcome: &str) -> MiniResult<bool> {
        let n = self.exec(
            "UPDATE p59_decisions SET status = 'resolved', resolved_by = ?2, resolved_at = ?3, outcome = ?4 WHERE id = ?1 AND status = 'pending'",
            params![id, by, at, outcome],
        )?;
        Ok(n == 1)
    }
}
