// Shared snapshots and team skills (PORTAL_API.md § Shared snapshots, § Team skills): what teammates shared with the
// organisation, and the instructions the organisation gives its members' agents.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, IconButton, KV, PageHead, Pill, Section, Segmented, Select, Sheet, Tabs, TextArea, Tile, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, ErrorState, LoadingRows, Note, Page, SearchBox, confirmDialog, run, toast, useBusy, useResource } from "../kitx";
import { useLive, useSession } from "../session";
import { SKILL_MAX_BYTES, SKILL_MAX_PER_ORG, canDeleteSnapshot, canPublishSkill, canRetractSkill, canSeeSkillVersions, fmtBytes, skillErrors, skillSlug, skillUnchanged, snapshotIcon, snapshotLabel, snapshotWhere, utf8Bytes, viewOfSnapshot, SNAPSHOT_KINDS, type SnapshotView } from "../collab";
import { bare, fmtTime, plural } from "../util";
import type { Skill, SnapshotMeta } from "../types";

type Tab = "snapshots" | "skills";

export function Shared() {
  const s = useSession();
  const [tab, setTab] = useState<Tab>(s.nav.params.tab === "skills" ? "skills" : "snapshots");
  useEffect(() => { if (s.nav.params.tab === "skills" || s.nav.params.tab === "snapshots") setTab(s.nav.params.tab); }, [s.nav.params.tab]);
  return (
    <Page>
      <PageHead title="Shared and skills" sub="Snapshots your teammates shared, and the instructions your organisation gives its agents." />
      <Tabs<Tab> label="Shared and skills" value={tab} onChange={setTab} items={[{ value: "snapshots", label: "Shared snapshots" }, { value: "skills", label: "Team skills" }]} />
      {tab === "snapshots" ? <Snapshots /> : <Skills />}
    </Page>
  );
}

// ---------------------------------------------------------------- snapshots

const PAGE = 50;
type KindFilter = "" | (typeof SNAPSHOT_KINDS)[number];

function Snapshots() {
  const s = useSession();
  const org = bare(s.org.id);
  const [kind, setKind] = useState<KindFilter>("");
  const [where, setWhere] = useState("");
  const [mine, setMine] = useState(false);
  const [older, setOlder] = useState<SnapshotMeta[]>([]);
  const [end, setEnd] = useState(false);
  const [openId, setOpenId] = useState<string | null>(s.nav.params.snapshot ?? null);
  const [busy, wrap] = useBusy();

  const filter = useMemo(() => ({
    kind: kind || undefined,
    workspace: where.startsWith("ws:") ? where.slice(3) : undefined,
    project: where.startsWith("p:") ? where.slice(2) : undefined,
    mine,
  }), [kind, where, mine]);
  const res = useResource(() => api.snapshots(org, { ...filter, limit: PAGE }), [org, filter]);
  useEffect(() => { setOlder([]); setEnd(false); }, [org, filter]);
  useLive(["snapshots"], async () => { setOlder([]); setEnd(false); await res.reload(); });

  const items = [...(res.data ?? []), ...older];
  const whereOptions = [{ value: "", label: "Anywhere" }, ...s.org.workspaces.flatMap((w) => [
    { value: `ws:${bare(w.id)}`, label: w.name },
    ...w.projects.map((p) => ({ value: `p:${bare(p.id)}`, label: `${w.name} › ${p.name}` })),
  ])];

  const loadOlder = () => wrap(async () => {
    const last = items[items.length - 1];
    if (!last) return;
    try {
      const more = await api.snapshots(org, { ...filter, limit: PAGE, before: last.createdAt });
      setOlder((x) => [...x, ...more.filter((m) => !items.some((i) => i.id === m.id))]);
      if (more.length < PAGE) setEnd(true);
    } catch (e) { toast((e as Error).message, "error"); }
  });

  const remove = async (m: SnapshotMeta) => {
    if (!(await confirmDialog({ title: `Delete “${m.title}”?`, body: "Everyone it was shared with loses access to it. The board, run or note it came from is not changed. This cannot be undone.", confirmLabel: "Delete snapshot" }))) return false;
    return run({ done: `Deleted “${m.title}”` }, () => api.deleteSnapshot(m.id), async () => { setOlder((x) => x.filter((i) => i.id !== m.id)); if (openId === m.id) setOpenId(null); await res.reload(); });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div class="portal-toolbar">
        <Segmented<KindFilter> label="Kind" value={kind} onChange={setKind} items={[{ value: "", label: "All" }, ...SNAPSHOT_KINDS.map((k) => ({ value: k, label: snapshotLabel(k) }))]} />
        {whereOptions.length > 1 && <Select label="" width={200} value={where} options={whereOptions} onChange={setWhere} />}
        <Checkbox checked={mine} onChange={setMine} label="Only mine" />
      </div>
      <Async res={res} rows={4} isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon="link" title={mine || kind || where ? "Nothing matches" : "Nothing shared yet"} sub={mine || kind || where ? "Clear the filters to see everything shared with you." : "When a teammate shares a board, an agent run, a note or a dashboard, it shows up here, read-only."} />}>
        {() => (
          <>
            <ul class="portal-list" aria-label="Shared snapshots">
              {items.map((m) => (
                <li key={m.id} class="portal-row">
                  <button type="button" class="portal-rowbtn" onClick={() => setOpenId(m.id)} aria-label={`${m.title}, ${snapshotLabel(m.kind)} shared by ${m.authorName ?? s.nameOf(m.authorId)}`}>
                    <Tile icon={snapshotIcon(m.kind)} size={28} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span class="ell" style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{m.title}</span>
                      <span class="muted ell" style={{ display: "block", fontSize: 11.5 }}>{snapshotLabel(m.kind)} · {m.authorName ?? s.nameOf(m.authorId)} · {snapshotWhere(m, s.org)} · {ago(m.createdAt)}</span>
                    </span>
                    {m.size ? <span class="num muted portal-hide-narrow" style={{ fontSize: 11.5 }}>{fmtBytes(m.size)}</span> : null}
                  </button>
                  {canDeleteSnapshot(m, s.me.user.id, s.org) && <IconButton icon="trash" label={`Delete ${m.title}`} onClick={() => void remove(m)} />}
                </li>
              ))}
            </ul>
            {(res.data?.length ?? 0) >= PAGE && !end && <div><Button disabled={busy} onClick={loadOlder}>Show older snapshots</Button></div>}
          </>
        )}
      </Async>
      {openId && <SnapshotSheet id={openId} onClose={() => setOpenId(null)} onDelete={remove} />}
    </div>
  );
}

function SnapshotSheet({ id, onClose, onDelete }: { id: string; onClose: () => void; onDelete: (m: SnapshotMeta) => Promise<boolean> }) {
  const s = useSession();
  const res = useResource(() => api.snapshot(id), [id]);
  const snap = res.data;
  return (
    <Sheet title={snap?.title ?? "Shared snapshot"} sub={snap ? `${snapshotLabel(snap.kind)} · shared by ${snap.authorName ?? s.nameOf(snap.authorId)} · ${fmtTime(snap.createdAt)}` : undefined} width={520} onClose={onClose}
      footer={snap ? <>
        {canDeleteSnapshot(snap, s.me.user.id, s.org) && <Button kind="danger" icon="trash" onClick={() => void onDelete(snap)}>Delete</Button>}
        <span style={{ flex: 1 }} />
        <CopyButton text={JSON.stringify(snap.body, null, 2)} label="Copy contents" />
      </> : undefined}>
      {res.error && !snap ? <ErrorState error={res.error.code === "not_found" ? "This snapshot is gone, has expired, or is not shared with you." : res.error} onRetry={res.error.code === "not_found" ? undefined : res.reload} />
        : !snap ? <LoadingRows rows={5} /> : (
          <>
            <KV keyWidth={110} rows={[
              ["Kind", snapshotLabel(snap.kind)],
              ["Shared with", snapshotWhere(snap, s.org)],
              ["Shared by", snap.authorName ?? s.nameOf(snap.authorId)],
              ...(snap.expiresAt ? [["Expires", fmtTime(snap.expiresAt)] as [string, string]] : []),
              ...(snap.size ? [["Size", <span class="num">{fmtBytes(snap.size)}</span>] as [string, any]] : []),
            ]} />
            <Note icon="eye">A read-only copy of what was shared. Changes to the original do not show here.</Note>
            <SnapshotBody view={viewOfSnapshot(snap.body)} />
          </>
        )}
    </Sheet>
  );
}

function SnapshotBody({ view }: { view: SnapshotView }) {
  switch (view.kind) {
    case "text": return <p class="portal-prose">{view.text}</p>;
    case "columns": return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {view.columns.map((c) => (
          <Section key={c.name} title={c.name} sub={`${c.items.length}`} gap={4}>
            {c.items.length ? <ul class="portal-list">{c.items.map((t, i) => <li key={i} class="portal-row" style={{ fontSize: 13, padding: "6px 0" }}>{t}</li>)}</ul> : <div class="muted" style={{ fontSize: 12 }}>Empty</div>}
          </Section>
        ))}
      </div>
    );
    case "list": return <ul class="portal-list">{view.items.map((t, i) => <li key={i} class="portal-row" style={{ fontSize: 13, padding: "6px 0" }}>{t}</li>)}</ul>;
    case "pairs": return <KV keyWidth={140} rows={view.rows.map(([k, v]) => [<span class="mono">{k}</span>, v])} />;
    case "json": return <pre class="mono portal-pre">{view.text}</pre>;
  }
}

// ---------------------------------------------------------------- skills

function Skills() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.skills(org), [org]);
  useLive(["policy"], () => res.reload());
  const [q, setQ] = useState("");
  const [openName, setOpenName] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ skill?: Skill } | null>(null);
  const publisher = canPublishSkill(s.role);
  const list = res.data ?? [];
  const shown = list.filter((k) => !q.trim() || `${k.name} ${k.description}`.toLowerCase().includes(q.trim().toLowerCase()));
  const openSkill = list.find((k) => k.name === openName) ?? null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div class="portal-toolbar">
        {list.length > 6 && <SearchBox value={q} onInput={setQ} placeholder="Search skills" />}
        <span class="muted" style={{ fontSize: 12, flex: 1 }}>{list.length ? <span class="num">{list.length} of {SKILL_MAX_PER_ORG} skills</span> : null}</span>
        {publisher && <Button kind="primary" icon="plus" disabled={list.length >= SKILL_MAX_PER_ORG} onClick={() => setEditing({})}>New skill</Button>}
      </div>
      {!publisher && <Note icon="lock">Owners, admins and developers publish skills. Your agents follow the latest version of each.</Note>}
      <Async res={res} rows={4} isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon="book" title="No team skills yet" sub="A skill is a set of Markdown instructions every member's agent can use, such as how your team writes release notes." action={publisher ? <Button kind="primary" onClick={() => setEditing({})}>Write the first skill</Button> : undefined} />}>
        {() => shown.length === 0 ? <div class="muted" style={{ fontSize: 12.5 }}>No skills match “{q}”.</div> : (
          <ul class="portal-list" aria-label="Team skills">
            {shown.map((k) => (
              <li key={k.name} class="portal-row">
                <button type="button" class="portal-rowbtn" onClick={() => setOpenName(k.name)}>
                  <Tile icon="book" size={28} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}><span class="mono ell" style={{ fontSize: 12.5, fontWeight: 600 }}>{k.name}</span><Pill kind="neutral">v{k.version}</Pill></span>
                    <span class="muted ell" style={{ display: "block", fontSize: 11.5 }}>{k.description || "No description"} · {k.publishedBy?.name ?? "Someone"} · {ago(k.publishedAt)}</span>
                  </span>
                  <span class="num muted portal-hide-narrow" style={{ fontSize: 11.5 }}>{fmtBytes(k.bytes ?? utf8Bytes(k.body ?? ""))}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Async>
      {openSkill && <SkillSheet skill={openSkill} onClose={() => setOpenName(null)} onEdit={() => setEditing({ skill: openSkill })}
        onRetracted={async () => { setOpenName(null); await res.reload(); }} />}
      {editing && <SkillEditor existing={editing.skill} all={list} onClose={() => setEditing(null)} onPublished={async (k) => { setEditing(null); await res.reload(); setOpenName(k.name); }} />}
    </div>
  );
}

function SkillSheet({ skill, onClose, onEdit, onRetracted }: { skill: Skill; onClose: () => void; onEdit: () => void; onRetracted: () => Promise<void> }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [version, setVersion] = useState<number>(skill.version);
  useEffect(() => setVersion(skill.version), [skill.name, skill.version]);
  const seesVersions = canSeeSkillVersions(s.role);
  const versions = useResource(() => api.skillVersions(org, skill.name), [org, skill.name, skill.version], !seesVersions);
  const old = useResource(() => api.skill(org, skill.name, version), [org, skill.name, version], version === skill.version);
  const shown = version === skill.version ? skill : old.data;

  const retract = async () => {
    if (!(await confirmDialog({ title: `Retract ${skill.name}?`, body: `Every version is withdrawn and members' agents stop using it on their next sync. Publishing the name again starts at v${skill.version + 1}.`, confirmLabel: "Retract skill" }))) return;
    await run({ done: `Retracted ${skill.name}` }, () => api.retractSkill(org, skill.name), onRetracted);
  };

  return (
    <Sheet title={<span class="mono">{skill.name}</span>} label={`Skill ${skill.name}`} sub={skill.description || undefined} width={540} onClose={onClose}
      footer={<>
        {canRetractSkill(s.role) && <Button kind="danger" onClick={retract}>Retract</Button>}
        <span style={{ flex: 1 }} />
        {shown && <CopyButton text={shown.body} label="Copy" />}
        {canPublishSkill(s.role) && <Button kind="primary" icon="edit" onClick={onEdit}>Publish new version</Button>}
      </>}>
      <KV keyWidth={110} rows={[
        ["Version", <span class="num">v{version}{version === skill.version ? " (current)" : ""}</span>],
        ["Published", shown ? `${fmtTime(shown.publishedAt)} by ${shown.publishedBy?.name ?? "someone"}` : "…"],
        ["Size", <span class="num">{fmtBytes(shown?.bytes ?? 0)}</span>],
      ]} />
      {version !== skill.version && <Note icon="history">You are reading an older version. Members' agents use v{skill.version}.</Note>}
      {old.error && version !== skill.version ? <ErrorState error={old.error} onRetry={old.reload} /> : !shown ? <LoadingRows rows={4} /> : <pre class="mono portal-pre" aria-label={`Instructions, version ${version}`}>{shown.body}</pre>}
      {seesVersions && (
        <Section title="History" sub={versions.data ? plural(versions.data.length, "version") : undefined}>
          <Async res={versions} rows={2}>
            {(vs) => (
              <ul class="portal-list" aria-label="Versions">
                {vs.map((v) => (
                  <li key={v.version} class="portal-row">
                    <button type="button" class="portal-rowbtn" aria-pressed={v.version === version} onClick={() => setVersion(v.version)}>
                      <span class="num" style={{ fontWeight: 600, width: 34 }}>v{v.version}</span>
                      <span style={{ flex: 1, minWidth: 0 }} class="ell">{v.description || "No description"}</span>
                      <span class="muted portal-hide-narrow" style={{ fontSize: 11.5 }}>{v.publishedBy?.name ?? ""} · {ago(v.publishedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Async>
        </Section>
      )}
    </Sheet>
  );
}

function SkillEditor({ existing, all, onClose, onPublished }: { existing?: Skill; all: Skill[]; onClose: () => void; onPublished: (k: Skill) => Promise<void> }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [body, setBody] = useState(existing?.body ?? "");
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const draft = { name: name.trim(), description, body };
  const errors = skillErrors(draft);
  const current = all.find((k) => k.name === draft.name) ?? null;
  const next = (current?.version ?? 0) + 1;
  const unchanged = skillUnchanged(draft, current);
  const bytes = utf8Bytes(body);

  const publish = () => wrap(async () => {
    setShow(true);
    if (Object.keys(errors).length) return;
    try {
      const k = await api.publishSkill(org, { name: draft.name, description: description.trim() || undefined, body });
      toast(current && k.version === current.version ? `No changes. ${k.name} v${k.version} is still current.` : `Published ${k.name} v${k.version}`);
      await onPublished(k);
    } catch (e) { toast((e as Error).message, "error"); }
  });

  return (
    <Dialog title={existing ? `Publish ${existing.name} v${next}` : "New team skill"} sub="Members' agents use the latest version on their next sync. Every version stays in the history." width={620} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || unchanged} onClick={publish}>{unchanged ? `v${current?.version} is current` : `Publish v${next}`}</Button></>}>
      <Field label="Name" mono value={name} disabled={!!existing} autoFocus={!existing} placeholder="release-notes" error={show ? errors.name : undefined}
        hint={!existing && current ? `A skill with this name exists. Publishing adds v${next}.` : "Lowercase letters, numbers, dashes and underscores."}
        onInput={(v) => setName(v.toLowerCase().includes(" ") ? skillSlug(v) : v.toLowerCase())} />
      <Field label="Description" value={description} placeholder="One line on when an agent should use it" error={show ? errors.description : undefined} onInput={setDescription} />
      <div>
        <TextArea label="Instructions (Markdown)" mono rows={14} value={body} onInput={setBody} placeholder={"# Release notes\n\nWrite in the past tense. Group changes under Added, Changed and Fixed."} />
        <div class="hint" style={{ display: "flex", gap: 8 }}>
          {show && errors.body ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.body}</span> : <span>Never put passwords, tokens or keys in a skill.</span>}
          <span class="num" style={{ marginLeft: "auto", color: bytes > SKILL_MAX_BYTES ? "var(--danger-ink)" : undefined }}>{fmtBytes(bytes)} of 64 KB</span>
        </div>
      </div>
    </Dialog>
  );
}
