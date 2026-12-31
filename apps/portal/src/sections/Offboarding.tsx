import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Card, DateTimeField, Icon, KV, Select, Sheet, Table } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, Who, confirmDialog, run, useBusy, useResource, PageHead } from "../kitx";
import { ROLE_LABEL, can, mayChangeMember, type OrgRole } from "../perms";
import { useNarrow } from "../fitTable";
import { useSession } from "../session";
import { bare, fmtDate, fmtTime, keepRefusal, whenOptions } from "../util";
import type { Member } from "../types";
import { offboardDoneNote, offboardPreview } from "../offboardPreview";
import { TableRows } from "../moves";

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

  const [busy, wrap] = useBusy();
  /** Until the day comes nothing of theirs is gone, so they are back where they were. The list may be older than what refused it. */
  const keep = (m: Member) => wrap(async () => {
    setDoneNote("");
    if (!(await run({ done: keptWords(m, s.org.name), fail: keepRefusal }, () => api.keepMember(org, m.userId), () => refresh()))) await refresh();
  });
  const keepButton = (m: Member) => !manage ? null : mayChangeMember(s.role, s.isOperator, m.role)
    ? <Button size="sm" label={`Keep ${m.name || m.email}`} disabled={busy} onClick={() => void keep(m)}>Keep them</Button> : <span class="muted">Only an owner can</span>;

  // Under 600 px the person and the button keep the row; the rest goes under the name.
  const [box, narrow] = useNarrow();
  const role = (m: Member) => ROLE_LABEL[m.role as OrgRole] ?? m.role;

  return (
    <Page>
      <PageHead title="Offboarding" sub="End someone's access and pass their apps on to a teammate, now or on a day you choose." />
      {!manage && <Note icon="lock">Only owners and admins can offboard members.</Note>}
      {doneNote && <div role="status"><Note icon="check">{doneNote}</Note></div>}
      <Async res={res}>
        {() => (
          <>
            <div ref={box} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
              <div class="cap">Scheduled</div>
              {scheduled.length > 0 && <p class="muted" style={{ margin: 0, fontSize: "var(--pt-fs-sm)" }}>They have no access now. Until they are removed you can keep them, and everything of theirs is as it was.</p>}
              {scheduled.length === 0 ? <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>Nobody is being offboarded.</div> : (
                <TableRows lead keys={scheduled.map((m) => m.userId)}><Table label="Scheduled offboarding" rows={scheduled} columns={narrow ? [
                  { key: "who", title: "Person", render: (m: Member) => <div class="portal-cell"><b>{m.name || m.email}</b><span class="muted">{m.offboardAt ? `Removed ${fmtTime(m.offboardAt)}` : "No end date set"}</span>
                    <span class="muted">{m.transferTo ? `Apps move to ${s.nameOf(m.transferTo)}` : "Nobody takes over their apps yet"}</span></div> },
                  { key: "keep", title: <span class="sr-only">Actions</span>, width: 110, align: "right", render: keepButton },
                ] : [
                  { key: "who", title: "Person", render: (m) => <Who name={m.name} sub={m.email} /> },
                  { key: "at", title: "Removed", width: 160, render: (m) => m.offboardAt ? fmtTime(m.offboardAt) : <span class="muted">Not set</span> },
                  { key: "to", title: "Apps move to", render: (m) => m.transferTo ? s.nameOf(m.transferTo) : <span class="muted">Not set</span> },
                  { key: "keep", title: <span class="sr-only">Actions</span>, width: 130, align: "right", render: keepButton },
                ]} /></TableRows>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
              <div class="cap">Members</div>
              {eligible.length === 0 ? <EmptyState icon="users" title="No one else to offboard" sub="You are the only active member." /> : (
                <TableRows lead keys={eligible.map((m) => m.userId)}><Table label="Members who can be offboarded" rows={eligible} columns={[
                  { key: "who", title: "Person", render: (m) => narrow ? <div class="portal-cell"><b>{m.name || m.email}</b><span class="muted">{[m.name ? m.email : "", role(m)].filter(Boolean).join(" · ")}</span></div> : <Who name={m.name || m.email} sub={m.email} /> },
                  ...(narrow ? [] : [{ key: "role", title: "Role", width: 130, render: role }]),
                  { key: "act", title: <span class="sr-only">Actions</span>, width: 120, align: "right", render: (m) => !manage ? null : mayChangeMember(s.role, s.isOperator, m.role) ? <Button size="sm" onClick={() => setTarget(m)}>Offboard…</Button> : <span class="muted">Only an owner can</span> },
                ]} /></TableRows>
              )}
            </div>
          </>
        )}
      </Async>
      {target && <OffboardSheet member={target} onClose={() => setTarget(null)} onDone={refresh} />}
    </Page>
  );
}

/** Said once a scheduled removal is called off. */
export const keptWords = (m: Pick<Member, "name" | "email">, org: string): string => `${m.name || m.email} stays, and can open ${org} again`;

/** PA3: transfer ownership, choose when, confirm. */
export function OffboardSheet({ member, onClose, onDone }: { member: Member; onClose: () => void; onDone: (note?: string) => unknown }) {
  const s = useSession();
  const org = bare(s.org.id);
  const options = useMemo(() => whenOptions(), []);
  const roster = useResource(() => api.members(org), [org], s.people.length > 0, ["members", "tree"]);
  const candidates = (s.people.length ? s.people : roster.data ?? []).filter((p) => p.status === "active" && p.userId !== member.userId);
  const [draft, paintDraft] = useState({ chosen: undefined as string | undefined, when: options[2]?.value ?? "now", custom: "" });
  const currentDraft = useRef(draft);
  const [busy, wrap] = useBusy();
  const review = useMemo(() => new AbortController(), [s.account, s.me.user.id, s.role, org, member.userId]);
  const confirming = useRef(false);
  useLayoutEffect(() => () => review.abort(), [review]);
  const close = () => { review.abort(); onClose(); };
  const current = () => !review.signal.aborted && api.getAccount() === s.account && can(s.role, "members.manage");
  // "What moves" (PTL-27): counted from reads the portal already answers; a source that fails says so on its card.
  const sources = useResource(async () => {
    const [people, devices, listings, tasks] = await Promise.all([
      api.people(org).then((p) => p ?? undefined, () => undefined),
      api.devices(org).catch(() => undefined),
      api.orgListings(org).catch(() => undefined),
      api.orgTasks(org, { assignee: `user:${member.userId}` }).catch(() => undefined),
    ]);
    return { people, devices, listings, tasks };
  }, [org, member.userId]);

  const edit = (patch: Partial<typeof draft>) => {
    if (!current() || confirming.current) return;
    currentDraft.current = { ...currentDraft.current, ...patch };
    paintDraft(currentDraft.current);
  };
  const defaultRecipient = candidates.find(p => p.userId === s.me.user.id) ?? candidates[0];
  const selection = ({ chosen, when, custom }: typeof draft) => {
    const person = chosen === undefined ? defaultRecipient : candidates.find(p => p.userId === chosen);
    const now = Date.now();
    const at = when === "custom" ? (custom ? new Date(custom).getTime() : NaN) : options.find(o => o.value === when)?.at ?? now;
    return { to: person?.userId ?? "", toName: person?.name || person?.email || "", at,
      bad: !person || Number.isNaN(at) || (when === "custom" && at < now - 60_000), sooner: at - now < 90_000 };
  };
  const { when, custom } = draft;
  const { to, toName, at, bad, sooner } = selection(draft);

  const previewIncomplete = sources.data && [sources.data.people, sources.data.devices, sources.data.listings, sources.data.tasks].includes(undefined);
  const checkingPreview = useRef(false);
  const retryPreview = async () => {
    if (!current() || confirming.current || checkingPreview.current || sources.loading) return;
    checkingPreview.current = true;
    try { await sources.reload(); } finally { checkingPreview.current = false; }
  };

  const cards = sources.data ? offboardPreview(member, sources.data, { toName, nameOf: s.nameOf }) : [];

  const submit = async () => {
    if (!current() || confirming.current) return;
    const { to, toName, at, bad, sooner } = selection(currentDraft.current);
    if (bad) return;
    confirming.current = true;
    try {
      if (!(await confirmDialog({ signal: review.signal, title: `Offboard ${member.name}?`, body: sooner ? `${member.name} loses access now, and their apps move to ${toName}.` : `${member.name} loses access now. On ${fmtTime(at)} they are removed and their apps move to ${toName}. Until then you can keep them.`, confirmLabel: sooner ? "Offboard now" : "Schedule offboarding" })) || !current()) return;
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
      <KV rows={[["Role", ROLE_LABEL[member.role as OrgRole] ?? member.role], ["Joined", fmtDate(member.joinedAt) || "—"]]} keyWidth={80} />
      {roster.error && !s.people.length && <Note icon="info" action={<Button size="sm" onClick={roster.reload}>Try again</Button>}>{roster.error.message}</Note>}
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div class="cap">What happens</div>
        {[
          "The apps they look after go to the person you choose, so none is left without somebody.",
          `Their access to ${s.org.name} ends as soon as you confirm.`,
          ...(sooner ? [] : ["They are removed at the time you choose. Until then you can change your mind."]),
          `Personal data on their devices is never touched.`,
          `The action is written to the activity log.`,
        ].map((t) => <div key={t} style={{ display: "flex", gap: "var(--sp-2)", fontSize: "var(--fs-body)" }}><span style={{ color: "var(--ok)", display: "flex", paddingTop: "var(--sp-05)" }}><Icon name="check" size={14} /></span>{t}</div>)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-3)" }}>
        <Select label="When" value={when} options={options.map((o) => ({ value: o.value, label: o.label }))} onChange={when => edit({ when })} />
        <Select label="Transfer to" value={to} disabled={!candidates.length} options={candidates.length ? candidates.map((p) => ({ value: p.userId, label: p.name || p.email })) : [{ value: "", label: "No one available" }]} onChange={chosen => edit({ chosen })} />
      </div>
      <section aria-label="What moves" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div class="cap">What moves</div>
        {previewIncomplete && <Button size="sm" disabled={sources.loading || busy} onClick={() => void retryPreview()}>
          {sources.loading ? "Checking preview…" : "Retry preview"}
        </Button>}
        {sources.loading && !sources.data ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Counting what moves…</div> : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-2)" }}>
            {cards.map((c) => <Card key={c.key} style={{ padding: "var(--sp-3)" }}><div style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{c.title}</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{c.line}</div></Card>)}
          </div>
        )}
      </section>
      {when === "custom" && (
        <div>
          <DateTimeField label="Date and time" value={custom} onInput={custom => edit({ custom })} error={custom && at < Date.now() - 60_000 ? "Pick a time in the future." : undefined} />
        </div>
      )}
      {!bad && <Note icon="warn">{sooner ? `${member.name} loses access as soon as you confirm.` : `${member.name} loses access as soon as you confirm, and is removed on ${fmtTime(at)}.`}</Note>}
    </Sheet>
  );
}
