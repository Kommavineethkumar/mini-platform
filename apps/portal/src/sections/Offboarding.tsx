import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Card, DateTimeField, Icon, KV, Pill, Select, Sheet, Table, Who } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, confirmDialog, run, useBusy, useResource, PageHead } from "../kitx";
import { ROLE_LABEL, can, type OrgRole } from "../perms";
import { useSession } from "../session";
import { bare, fmtTime, whenOptions } from "../util";
import type { Member } from "../types";
import { offboardDoneNote, offboardPreview } from "../offboardPreview";

export function Offboarding() {
  const s = useSession();
  const org = bare(s.org.id);
  const manage = can(s.role, "members.manage");
  const res = useResource(() => api.members(org), [org]);
  const [target, setTarget] = useState<Member | null>(null);
  const [doneNote, setDoneNote] = useState("");
  const refresh = async (note?: string) => { if (note) setDoneNote(note); await Promise.all([res.reload(), s.reloadPeople()]); };
  const scheduled = (res.data ?? []).filter((m) => m.status === "offboarding");
  const eligible = (res.data ?? []).filter((m) => m.status === "active" && m.userId !== s.me.user.id);

  return (
    <Page>
      <PageHead title="Offboarding" sub="Move someone's work to a teammate and end their access on a schedule." />
      {!manage && <Note icon="lock">Only owners and admins can offboard members.</Note>}
      {doneNote && <div role="status"><Note icon="check">{doneNote}</Note></div>}
      <Async res={res}>
        {() => (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
              <div class="cap">Scheduled</div>
              {scheduled.length === 0 ? <div class="muted" style={{ fontSize: 12.5 }}>Nobody is being offboarded.</div> : (
                <Table rows={scheduled} columns={[
                  { key: "who", title: "Person", render: (m) => <Who name={m.name} sub={m.email} /> },
                  { key: "at", title: "Access ends", width: 160, render: (m) => m.offboardAt ? fmtTime(m.offboardAt) : <span class="muted">Not set</span> },
                  { key: "to", title: "Work moves to", render: (m) => m.transferTo ? s.nameOf(m.transferTo) : <span class="muted">Not set</span> },
                  { key: "st", title: "", width: 110, render: () => <Pill kind="warn" dot>Scheduled</Pill> },
                ]} />
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
              <div class="cap">Members</div>
              {eligible.length === 0 ? <EmptyState icon="users" title="No one else to offboard" sub="You are the only active member." /> : (
                <Table rows={eligible} columns={[
                  { key: "who", title: "Person", render: (m) => <Who name={m.name || m.email} sub={m.email} /> },
                  { key: "role", title: "Role", width: 130, render: (m) => ROLE_LABEL[m.role as OrgRole] ?? m.role },
                  { key: "act", title: "", width: 120, align: "right", render: (m) => manage ? <Button size="sm" onClick={() => setTarget(m)}>Offboard…</Button> : null },
                ]} />
              )}
            </div>
          </>
        )}
      </Async>
      {target && <OffboardSheet member={target} onClose={() => setTarget(null)} onDone={refresh} />}
    </Page>
  );
}

/** PA3: transfer ownership, choose when, confirm. */
export function OffboardSheet({ member, onClose, onDone }: { member: Member; onClose: () => void; onDone: (note?: string) => unknown }) {
  const s = useSession();
  const org = bare(s.org.id);
  const options = useMemo(() => whenOptions(), []);
  const roster = useResource(() => api.members(org), [org], s.people.length > 0, ["members", "tree"]);
  const candidates = (s.people.length ? s.people : roster.data ?? []).filter((p) => p.status === "active" && p.userId !== member.userId);
  const [chosen, setTo] = useState<string>();
  const to = chosen !== undefined ? (candidates.some((p) => p.userId === chosen) ? chosen : "") : candidates.find((p) => p.userId === s.me.user.id)?.userId ?? candidates[0]?.userId ?? "";
  const [when, setWhen] = useState(options[2]?.value ?? "now");
  const [custom, setCustom] = useState("");
  const [busy, wrap] = useBusy();
  const review = useMemo(() => new AbortController(), [s.account, s.me.user.id, s.role, org, member.userId]);
  const confirming = useRef(false);
  useLayoutEffect(() => () => review.abort(), [review]);
  const close = () => { review.abort(); onClose(); };
  const current = () => !review.signal.aborted && api.getAccount() === s.account && can(s.role, "members.manage");
  // "What moves" (PTL-27): counted from reads the portal already answers; a source that fails says so on its card.
  const sources = useResource(async () => {
    const [people, devices, listings] = await Promise.all([
      api.people(org).then((p) => p ?? undefined, () => undefined),
      api.devices(org).catch(() => undefined),
      api.orgListings(org).catch(() => undefined),
    ]);
    return { people, devices, listings };
  }, [org, member.userId]);

  const at = when === "custom" ? (custom ? new Date(custom).getTime() : NaN) : options.find((o) => o.value === when)?.at ?? Date.now();
  const bad = !to || Number.isNaN(at) || (when === "custom" && at < Date.now() - 60_000);
  const sooner = at - Date.now() < 90_000;
  const toName = candidates.find((p) => p.userId === to)?.name ?? "";

  const cards = sources.data ? offboardPreview(member, sources.data, { toName, when: sooner ? "as soon as you confirm" : `at ${fmtTime(at)}`, nameOf: s.nameOf }) : [];

  const submit = async () => {
    if (bad || !current() || confirming.current) return;
    confirming.current = true;
    try {
      if (!(await confirmDialog({ signal: review.signal, title: `Offboard ${member.name}?`, body: sooner ? `${member.name} loses access now, and their work moves to ${toName}.` : `${member.name} keeps access until ${fmtTime(at)}. Then their access ends and their work moves to ${toName}.`, confirmLabel: sooner ? "Offboard now" : "Schedule offboarding" })) || !current()) return;
      const note = offboardDoneNote(member.name || member.email, sooner, fmtTime(at));
      const ok = await wrap(() => run({ signal: review.signal, done: sooner ? `${member.name} offboarded` : `Offboarding scheduled for ${fmtTime(at)}` }, () => api.offboardMember(org, member.userId, { transferTo: to, at: sooner ? undefined : at }), () => onDone(note)));
      if (ok && current()) close();
    } finally { confirming.current = false; }
  };

  return (
    <Sheet title={`Offboard ${member.name}`} sub={`Members › ${member.name}`} width={460} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="danger" disabled={bad || busy} onClick={submit}>{sooner ? "Offboard now" : "Schedule offboarding"}</Button></>}>
      <div style={{ display: "flex", gap: "var(--sp-3)", alignItems: "center" }}>
        <Who name={member.name} sub={member.email} size={36} />
      </div>
      <KV rows={[["Role", ROLE_LABEL[member.role as OrgRole] ?? member.role], ["Joined", member.joinedAt ? new Date(member.joinedAt).toLocaleDateString() : "—"]]} keyWidth={80} />
      {roster.error && !s.people.length && <Note icon="info">{roster.error.message} <Button size="sm" onClick={roster.reload}>Try again</Button></Note>}
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div class="cap">What happens</div>
        {[
          `Ownership moves first, to the person you choose, so nothing is orphaned.`,
          `Their access to ${s.org.name} ends at the time you choose.`,
          `Personal data on their devices is never touched.`,
          `The action is written to the activity log.`,
        ].map((t) => <div key={t} style={{ display: "flex", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}><span style={{ color: "var(--ok)", display: "flex", paddingTop: "var(--sp-05)" }}><Icon name="check" size={13} /></span>{t}</div>)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-3)" }}>
        <Select label="When" value={when} options={options.map((o) => ({ value: o.value, label: o.label }))} onChange={setWhen} />
        <Select label="Transfer to" value={to} disabled={!candidates.length} options={candidates.length ? candidates.map((p) => ({ value: p.userId, label: p.name || p.email })) : [{ value: "", label: "No one available" }]} onChange={setTo} />
      </div>
      <section aria-label="What moves" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div class="cap">What moves</div>
        {sources.loading && !sources.data ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Counting what moves…</div> : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-2)" }}>
            {cards.map((c) => <Card key={c.key} style={{ padding: "var(--sp-3)" }}><div style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{c.title}</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{c.line}</div></Card>)}
          </div>
        )}
      </section>
      {when === "custom" && (
        <div>
          <DateTimeField label="Date and time" value={custom} onInput={setCustom} />
          {custom && at < Date.now() - 60_000 && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>Pick a time in the future.</div>}
        </div>
      )}
      {!bad && <Note icon="warn">{sooner ? `${member.name} loses access as soon as you confirm.` : `${member.name} keeps access until ${fmtTime(at)}.`}</Note>}
    </Sheet>
  );
}
