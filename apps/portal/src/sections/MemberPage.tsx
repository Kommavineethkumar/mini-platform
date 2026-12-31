// One person opened from the Members table: the same sheet People shows, over the table it was opened from, with what an admin
// decides about them: their role, when they were last active, their devices and Offboard. The directory it needs (who reports to
// whom, teams) is read when somebody is opened, not with the page.
import { Button, KV, LinkButton, Section, Select, Sheet, ago, agoInline } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import * as api from "../portal";
import { osName } from "../adminWords";
import { ShowMore } from "../fold";
import { Async, StatusPill, confirmDialog, run, toast, useBusy, useResource } from "../kitx";
import { devicesOf, lastActive } from "../lastActive";
import { waitingWords } from "../sla";
import { ORG_ROLES, ROLE_LABEL, mayChangeMember, type OrgRole } from "../perms";
import type { Device, Member, Person } from "../types";
import { approvedAllWords, sameNameInUse } from "../waitingDevices";
import { useSession } from "../session";
import { PersonSheet } from "./PersonSheet";
import "./admin.css";

/** What somebody who manages members can do from the sheet. Members asks the question before a role is saved, as its own rows do. */
export interface MemberManage {
  /** The person's row as the table holds it now; without one (a manager opened from the sheet) their role is only said, and Offboard is left to their own row. */
  rowOf: (userId: string) => Member | undefined;
  selfId: string;
  busy: boolean;
  onRole: (m: Member, next: string) => Promise<void>;
  onOffboard: (m: Member) => void;
  onDevices: () => void;
  /** Opens Activity with only what this person did; without it (no access to Activity) nothing is offered. */
  onActivity?: (userId: string) => void;
  /** A waiting device was approved or denied: the counts beside the sections are read again. */
  onDecided: () => Promise<unknown>;
}

export function MemberPage({ org, member, onClose, onSaved, manage }: { org: string; member: Member; onClose: () => void; onSaved: () => Promise<unknown>; manage?: MemberManage }) {
  const s = useSession();
  const [id, setId] = useState(member.userId);
  const dir = useResource(() => api.people(org), [org]);
  const people = dir.data ?? [];
  const alone: Person = { userId: member.userId, name: member.name || member.email, email: member.email, role: String(member.role), title: member.title, managerUserId: member.managerUserId, teams: [] };
  const person = people.find((p) => p.userId === id) ?? alone;
  if (dir.data === undefined) return (
    <Sheet title={alone.name} width={460} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <Async res={dir} rows={4}>{() => null}</Async>
    </Sheet>
  );
  const row = manage?.rowOf(person.userId);
  // What was just saved is in the row, or in the person the page was opened with, before the directory has it.
  const role = String(row?.role ?? (person.userId === member.userId ? member.role : person.role) ?? "");
  const mayChange = !!manage && row?.status === "active" && row.userId !== manage.selfId && mayChangeMember(s.role, s.isOperator, role);
  return <PersonSheet key={person.userId} person={{ ...person, role }} people={people} onOpen={(p) => setId(p.userId)} onClose={onClose}
    onSaved={async () => { await Promise.all([dir.reload(), onSaved()]); }}
    access={manage && <Access org={org} person={person} row={mayChange ? row : undefined} role={role} manage={manage} />}
    leaving={mayChange && row ? <Button onClick={() => manage.onOffboard(row)}>Offboard</Button> : undefined} />;
}

/** The list of roles they can be given: Owner only by an owner. A change is asked about first; after a "no" it goes back to the role the person has. */
export function RoleSelect({ label, value, width, disabled, onChange }: { label: string; value: string; width: number; disabled: boolean; onChange: (next: string) => Promise<unknown> }) {
  const s = useSession(), [, redraw] = useState(0);
  return <Select ariaLabel={label} width={width} value={value} disabled={disabled} options={ORG_ROLES.filter((r) => mayChangeMember(s.role, s.isOperator, r)).map((r) => ({ value: r as string, label: ROLE_LABEL[r] }))}
    onChange={(next) => void onChange(next).finally(() => redraw((n) => n + 1))} />;
}

function Access({ org, person, row, role, manage }: { org: string; person: Person; row: Member | undefined; role: string; manage: MemberManage }) {
  const s = useSession();
  const devices = useResource(() => api.devices(org), [org], false, ["members"]);
  const logged = useResource(async () => (await api.audit(org, { actor: person.userId, limit: 1 }))[0]?.at ?? null, [org, person.userId]);
  const mine = devices.data && devicesOf(devices.data, person.userId);
  const seen = lastActive(devices.data, person.userId, logged.data);
  const reading = (devices.loading && !devices.data) || (logged.loading && logged.data === undefined);
  const roleName = ROLE_LABEL[role as OrgRole] ?? role;
  const [deciding, wrap] = useBusy();
  const [account] = useState(() => api.getAccount());
  const scope = useMemo(() => new AbortController(), [org, person.userId]);
  useLayoutEffect(() => () => scope.abort(), [scope]);
  /** The same two answers as on Devices: Approve at once, Deny after a question. */
  const decide = (d: Device, yes: boolean) => wrap(async () => {
    if (!yes && !(await confirmDialog({ title: `Deny ${d.name}?`, body: `${person.name} cannot sign in on this device. Their other devices are not affected.`, confirmLabel: "Deny device", signal: scope.signal }))) return;
    if (scope.signal.aborted || api.getAccount() !== account) return;
    await run({ done: `${d.name} ${yes ? "approved" : "denied"}`, signal: scope.signal }, () => (yes ? api.approveDevice : api.revokeDevice)(org, d.id), async () => { await Promise.all([devices.reload(), manage.onDecided()]); });
  });
  /** Every waiting device in one answer, after a question that names them. Each is its own request, so one that fails keeps waiting. */
  const approveAll = (waiting: Device[]) => wrap(async () => {
    if (!(await confirmDialog({ title: `Approve all ${waiting.length} devices for ${person.name}?`, body: `${waiting.map((d) => d.name).join(", ")}. ${person.name} can then use ${s.org.name} on each of them.`, confirmLabel: "Approve all", danger: false, signal: scope.signal }))) return;
    // Someone else may have answered while the question stood.
    if (!waiting.every((d) => latest.current?.some((row) => row.id === d.id && row.status === "pending" && row.name === d.name))) { toast("These devices changed. Review them before trying again.", "error"); return; }
    let done = 0;
    for (const d of waiting) {
      if (scope.signal.aborted || api.getAccount() !== account) return;
      try { await api.approveDevice(org, d.id); done++; } catch { /* it keeps waiting, and the line below counts it */ }
    }
    if (scope.signal.aborted) return;
    toast(approvedAllWords(done, waiting.length), done === waiting.length ? "ok" : "error");
    await Promise.all([devices.reload(), manage.onDecided()]).catch(() => {});
  });
  const latest = useRef(devices.data);
  latest.current = devices.data;
  const waiting = (mine ?? []).filter((d) => d.status === "pending");
  return <>
    <Section title="Access" right={manage.onActivity && <LinkButton tone="muted" onClick={() => manage.onActivity?.(person.userId)}>See their activity</LinkButton>}>
      <KV keyWidth={110} rows={[
        ["Role", row ? <RoleSelect label={`Role for ${person.name}`} width={150} value={role} disabled={manage.busy} onChange={(next) => manage.onRole(row, next)} /> : roleName],
        ["Last active", reading ? <span class="muted">Checking…</span> : seen ? ago(seen) : <span class="muted">{seen === null ? "Not yet" : "Could not be checked"}</span>],
      ]} />
    </Section>
    <Section title="Devices" right={mine && mine.length > 0 ? <>
      {waiting.length > 1 && <Button size="sm" label={`Approve all devices for ${person.name}`} disabled={deciding || devices.loading} onClick={() => void approveAll(waiting)}>Approve all</Button>}
      <LinkButton tone="muted" onClick={manage.onDevices}>Open Devices</LinkButton></> : undefined}>
      <Async res={{ ...devices, data: mine }} rows={1} isEmpty={(d) => d.length === 0} empty={<div class="muted" style={{ fontSize: "var(--fs-sm)" }}>No device has signed in.</div>}>
        {(list) => <div class="portal-list">
          <ShowMore limit={3} items={list.map((d) => d.status === "pending" ? (
            <div key={d.id} class="adm-wait adm-wait-flush">
              <div class="adm-wait-words"><b>{d.name}</b><span class="muted">{[osName(d.os), d.createdAt ? waitingWords(d.createdAt) : "Waiting for approval"].filter(Boolean).join(" · ")}</span>
                {sameNameInUse(d, devices.data ?? []) && <span class="adm-wait-same">{person.name} already uses a device with this name.</span>}</div>
              <span class="adm-wait-acts">
                <Button size="sm" label={`Deny ${d.name}`} disabled={deciding || devices.loading} onClick={() => void decide(d, false)}>Deny</Button>
                <Button size="sm" label={`Approve ${d.name}`} disabled={deciding || devices.loading} onClick={() => void decide(d, true)}>Approve</Button>
              </span>
            </div>) : (
            <div key={d.id} class="portal-row">
              <span class="ell" style={{ flex: 1 }}>{d.name}</span>
              {d.status !== "approved" && <StatusPill status={d.status} />}
              <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>{osName(d.os)}{d.lastSeenAt ? ` · seen ${agoInline(d.lastSeenAt)}` : ""}</span>
            </div>))} />
        </div>}
      </Async>
    </Section>
  </>;
}
