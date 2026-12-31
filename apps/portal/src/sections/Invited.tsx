// The Invited tab: the invitations still open, each with its link and a way to take it back, and the ones that ended under a fold.
import type { ComponentChildren } from "preact";
import { Table, agoInline } from "@mini/kit";
import { StatusPill } from "../kitx";
import { ROLE_LABEL, type OrgRole } from "../perms";
import { TableRows } from "../moves";
import { bare, inviteWhen, plural } from "../util";
import type { Invite } from "../types";
import "./admin.css";

/** An invitation's dates: when it was sent, then when it expires or what became of it. */
export const inviteDates = (i: Invite, now = Date.now()): string[] =>
  [i.createdAt ? `Sent ${agoInline(i.createdAt, now)}` : "", inviteWhen(i)].filter(Boolean);

/** The open invitations and the ended ones, newest first in both. */
export function splitInvites(rows: readonly Invite[]): { open: Invite[]; ended: Invite[] } {
  const sorted = [...rows].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return { open: sorted.filter((i) => i.state === "pending"), ended: sorted.filter((i) => i.state !== "pending") };
}

type Place = { id: string; name: string; projects: { id: string }[] };
/** Where an open invitation leads: up to two workspaces by name, how many projects, and what of it was deleted since. */
export function inviteLeads(i: Invite, places: readonly Place[]): string {
  const names = i.workspaceIds.flatMap((id) => places.find((w) => bare(w.id) === bare(id))?.name ?? []);
  const known = new Set(places.flatMap((w) => w.projects.map((p) => bare(p.id)))), projects = (i.projectIds ?? []).filter((id) => known.has(bare(id))).length;
  const lost = i.workspaceIds.length - names.length;
  const all = [...names.slice(0, 2), ...(names.length > 2 ? [plural(names.length - 2, "more workspace")] : []), ...(projects ? [plural(projects, "project")] : [])];
  const last = all.pop(), to = last ? `Joins ${all.length ? `${all.join(", ")} and ${last}` : last}` : "";
  const gone = lost ? `${lost === 1 ? "A workspace" : plural(lost, "workspace")} it was for ${lost === 1 ? "was" : "were"} deleted` : "";
  return [to, gone].filter(Boolean).join(". ");
}

/** They came in with another invitation after this one was sent. Taking somebody out closes what is open for them, so they are still here. */
export const alreadyIn = (i: Invite, rows: readonly Invite[]): boolean =>
  rows.some((x) => x.id !== i.id && x.state === "accepted" && x.email.toLowerCase() === i.email.toLowerCase() && (x.acceptedAt ?? 0) > (i.createdAt ?? 0));

/** `actions` draws an open invitation's buttons, `by` names who sent it when that was someone else, `places` are the organisation's workspaces. */
export function InvitedList({ rows, narrow, places, by, actions }: { rows: Invite[]; narrow: boolean; places: readonly Place[]; by: (i: Invite) => string; actions: (i: Invite) => ComponentChildren }) {
  const { open, ended } = splitInvites(rows);
  const role = (i: Invite) => ROLE_LABEL[i.role as OrgRole] ?? i.role;
  const more = (i: Invite) => i.state !== "pending" ? [by(i) && `Invited by ${by(i)}`]
    : [by(i) && `Invited by ${by(i)}`, inviteLeads(i, places), alreadyIn(i, rows) && "Already joined with another invitation. You can take this one back."];
  const who = (i: Invite) => <span style={{ display: "block", whiteSpace: "normal", overflowWrap: "anywhere" }}><b style={{ fontWeight: "var(--fw-semibold)" }}>{i.email}</b>
    {more(i).filter(Boolean).map((line) => <span key={line} class="muted" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{line}</span>)}</span>;
  const dates = (i: Invite) => <span class="muted" style={{ display: "block", whiteSpace: "normal", minWidth: 130 }}>{inviteDates(i).map((d) => <span key={d} style={{ display: "block" }}>{d}</span>)}</span>;
  // One word for one thing: the button says Take back, so the state does too.
  const state = (i: Invite) => <StatusPill status={i.state === "revoked" ? "taken back" : i.state ?? "pending"} />;
  const stacked = (last: (i: Invite) => ComponentChildren) => [{ key: "email", title: "Email", render: (i: Invite) => (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", minWidth: 0, padding: "var(--sp-05) 0" }}>
      {who(i)}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}><span>{role(i)}</span>{inviteDates(i).length > 0 && <span class="muted">{inviteDates(i).join(" · ")}</span>}</div>
      <div>{last(i)}</div>
    </div>) }];
  const wide = (key: string, title: ComponentChildren, width: number, align: "left" | "right", last: (i: Invite) => ComponentChildren) => [
    { key: "email", title: "Email", render: who }, { key: "role", title: "Role", width: 90, render: role },
    { key: "dates", title: "Dates", width: 170, render: dates }, { key, title, width, align, render: last },
  ];
  return <>
    {open.length > 0 ? <TableRows key="open" lead={!narrow} keys={open.map((i) => i.id)}>
      <Table rows={open} label="Invitations" columns={narrow ? stacked(actions) : wide("act", <span class="sr-only">Actions</span>, 250, "right", actions)} />
    </TableRows> : <p class="muted" style={{ margin: 0 }}>Nobody has an open invitation.</p>}
    {ended.length > 0 && <details class="adm-tech" open={open.length === 0} style={{ marginTop: "var(--sp-4)" }}>
      <summary>Joined or ended <span class="num">{ended.length}</span></summary>
      <Table rows={ended} label="Invitations that were used or ended" columns={narrow ? stacked(state) : wide("state", "Status", 120, "left", state)} />
    </details>}
  </>;
}
