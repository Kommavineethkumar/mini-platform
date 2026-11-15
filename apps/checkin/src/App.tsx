import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, ErrorNote, Field, inShell, Pill, Segmented, Select, TextArea } from "@mini/kit";
import { bare, explain, healthLabel, markdown, personal, readiness, type Context, type Draft, type Health, type Milestone, type Signoff, type Task, type Update } from "./core";
import { board, key, makeDraft, milestones, post, signs, snapshot, updates, type Client } from "./service";

function clientFor(account?: string): Client {
  return {
    get: async <T,>(key: string) => (await mini.cap<{ value?: T }>("storage.kv", "get", { key })).value ?? null,
    set: async (key, value) => { await mini.cap("storage.kv", "set", { key, value }); },
    request: (method, path, body) => mini.portal.request(account ?? "", method, path, body) as Promise<any>,
    invoke: (action, input) => mini.call(action, input) as Promise<any>,
  };
}
const empty: Draft = { done: "", next: "", blockers: "", suggestedHealth: "on_track" };
export const APP_NAME = "Check-ins";
const MODES = [{ value: "checkins", label: "Check-ins" }, { value: "gates", label: "Release gates" }] as const;
/** Name the active view for the shell's title band; the app name rides along unless it would just repeat the title. */
function setTitle(title: string): void {
  try { mini.ui?.setTitle?.(title, title === APP_NAME ? undefined : APP_NAME); } catch { /* not hosted */ }
}
export function App() {
  const [ctx, setCtx] = useState<Context>(mini.context as Context);
  const [mode, setMode] = useState<"checkins" | "gates">("checkins");
  const [form, setForm] = useState<Draft>(empty), [health, setHealth] = useState<Health>("on_track"), [share, setShare] = useState(false);
  const [feed, setFeed] = useState<Update[]>([]), [list, setList] = useState<Milestone[]>([]), [selected, setSelected] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]), [doneColumn, setDoneColumn] = useState("done"), [checklist, setChecklist] = useState<Signoff[]>([]);
  const [loadingSigns, setLoadingSigns] = useState(false);
  const [newItem, setNewItem] = useState(""), [newMilestone, setNewMilestone] = useState("");
  const [error, setError] = useState<string | null>(null), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const generation = useRef(0), visible = useRef(true), meCache = useRef<{ account?: string; name: string } | null>(null);
  const client = useMemo(() => clientFor(ctx.account), [ctx.account]);
  const reload = useCallback(async () => {
    const seq = ++generation.current;
    try {
      const [u, m, b] = await Promise.all([updates(client, ctx), milestones(client, ctx), board(client, ctx)]);
      if (generation.current !== seq) return;
      setFeed(u); setList(m); setTasks(b.tasks); setDoneColumn(b.doneColumn); setSelected(s => m.some(x => x.id === s) ? s : m[0]?.id ?? ""); setError(null);
    } catch (e) { if (generation.current === seq) setError(explain(e)); }
  }, [client, ctx.org, ctx.workspace, ctx.project]);
  useEffect(() => { void reload(); return () => { generation.current++; }; }, [reload]);
  useEffect(() => {
    const a = mini.on("context", c => { setForm(empty); setHealth("on_track"); setSelected(""); setChecklist([]); setCtx(c as Context); });
    const b = mini.on("visibility", v => { visible.current = v; if (v) void reload(); });
    const d = mini.on("portal.invalidate", () => { if (visible.current) void reload(); });
    return () => { a(); b(); d(); };
  }, [reload]);
  useEffect(() => { let active = true; setChecklist([]); setLoadingSigns(!!selected); if (selected) void signs(client, ctx, selected).then(s => { if (active) { setChecklist(s); setLoadingSigns(false); } }).catch(e => { if (active) setError(explain(e)); }); return () => { active = false; }; }, [client, selected, ctx.workspace, ctx.project]);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); setNotice(""); try { await fn(); } catch (e) { setError(explain(e)); } finally { setBusy(false); } };
  const saveSigns = async (next: Signoff[]) => { await client.set(key(ctx, `signoffs:${selected}`), next); setChecklist(next); };
  const viewerName = async () => {
    if (personal(ctx)) return "You";
    if (meCache.current && meCache.current.account === ctx.account) return meCache.current.name;
    const name = (await client.request<{ user: { name: string } }>("GET", "me")).user.name;
    meCache.current = { account: ctx.account, name };
    return name;
  };
  const chosen = list.find(m => m.id === selected);
  const milestoneTasks = personal(ctx) ? tasks : tasks.filter(t => t.milestoneId === selected);
  const ready = readiness(milestoneTasks, checklist, doneColumn);
  const patch = (field: "done" | "next" | "blockers", value: string) => setForm(f => ({ ...f, [field]: value }));
  const shell = inShell();
  const viewTitle = mode === "gates" ? (chosen ? `Release gates · ${chosen.title}` : "Release gates") : APP_NAME;
  useEffect(() => { setTitle(viewTitle); }, [viewTitle]);
  return <main class={`mini-root page${shell ? " in-shell" : ""}`}>
    {shell ? <h1 class="sr-only">{viewTitle}</h1> : <h1>{APP_NAME}</h1>}
    <div class="viewbar"><Segmented label="Collaboration mode" value={mode} onChange={setMode} items={[...MODES]} /></div>
    <ErrorNote error={error} /><p aria-live="polite" class="muted">{notice}</p>
    {mode === "checkins" ? <section class="stack">
      <div class="composer stack">
      <div class="actions"><Button disabled={busy} onClick={() => void run(async () => { const d = await makeDraft(client, ctx); setForm(d); setHealth(d.suggestedHealth); })}>Draft from my tasks</Button>
      <Button onClick={() => mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: `Refine this check-in while preserving its meaning:\n\n${markdown(form)}`, send: false, source: "checkin" } })}>Ask Agent to refine</Button></div>
      <TextArea label="Completed" value={form.done} onInput={v => patch("done", v)} rows={3} />
      <TextArea label="Up next" value={form.next} onInput={v => patch("next", v)} rows={3} />
      <TextArea label="Blockers" value={form.blockers} onInput={v => patch("blockers", v)} rows={3} />
      <Select<Health> label="Health" value={health} onChange={setHealth} options={(["on_track", "at_risk", "off_track"] as Health[]).map(value => ({ value, label: healthLabel(value) }))} />
      {!personal(ctx) && ctx.org && <Checkbox checked={share} onChange={setShare} label="Also share as snapshot" />}
      <Button kind="primary" disabled={busy} onClick={() => void run(async () => { const u = await post(client, ctx, { ...form, health }); setFeed(f => [u, ...f]); setForm(empty); if (share) { try { await snapshot(client, ctx, "note", "Project check-in", { health, body: u.body }); } catch (e) { throw new Error(`Check-in posted, but the snapshot was not shared. ${explain(e)}`); } } setNotice("Check-in posted."); })}>Post check-in</Button>
      </div>
      <h2>Recent check-ins</h2>{!feed.length && <p class="muted">No check-ins yet.</p>}
      {feed.map(u => <article class="entry" key={u.id}><div class="entry-head"><strong>{u.author?.name ?? u.title ?? "Check-in"}</strong><Pill kind={u.health === "on_track" ? "ok" : u.health === "at_risk" ? "warn" : "danger"}>{healthLabel(u.health)}</Pill></div><time class="muted num">{new Date(u.createdAt).toLocaleString()}</time><p class="body">{u.body}</p></article>)}
    </section> : <section class="stack">
      {personal(ctx) && <div class="actions"><Field label="Local milestone" value={newMilestone} onInput={setNewMilestone} /><Button disabled={busy || !newMilestone.trim()} onClick={() => void run(async () => { const m = { id: crypto.randomUUID(), title: newMilestone.trim() }; const next = [...list, m]; await client.set(key(ctx, "milestones"), next); setList(next); setSelected(m.id); setNewMilestone(""); })}>Add milestone</Button></div>}
      {list.length ? <Select label="Milestone" value={selected} onChange={setSelected} options={list.map(m => ({ value: m.id, label: m.title }))} /> : <p class="muted">No active milestones. {personal(ctx) ? "Add one above." : "Add one to this project or workspace first."}</p>}
      {chosen && <><h2>Release readiness</h2><Pill kind={!loadingSigns && ready.ready ? "ok" : "warn"}>{loadingSigns ? "Checking sign-offs" : ready.ready ? "Ready for release" : "Not ready"}</Pill>
        {personal(ctx) && <p class="muted">Local milestones use all tasks on your personal board.</p>}
        <ul class="checks"><li><span class="num">{ready.done} / {ready.total}</span> tasks complete</li><li><span class="num">{ready.blocked}</span> blocked tasks</li><li><span class="num">{ready.overdue}</span> overdue tasks</li><li><span class="num">{ready.unapproved}</span> unapproved high-risk tasks</li></ul>
        <p class="muted">High-risk tasks require human approval on the Team board before release.</p>
        <h2>Sign-offs</h2>{checklist.map(s => <div class="signoff" key={s.id}><Checkbox checked={!!s.reviewedAt} label={s.title} sub={s.reviewedAt ? `Reviewed by ${s.reviewer} · ${new Date(s.reviewedAt).toLocaleString()}` : undefined} onChange={v => void run(async () => { const reviewer = v ? await viewerName() : undefined; await saveSigns(checklist.map(x => x.id === s.id ? { ...x, reviewedAt: v ? Date.now() : null, reviewer } : x)); })} /><Button size="sm" disabled={busy} onClick={() => void run(() => saveSigns(checklist.filter(x => x.id !== s.id)))}>Remove {s.title}</Button></div>)}
        <div class="actions"><Field label="Sign-off item" value={newItem} onInput={setNewItem} placeholder="QA smoke pass" /><Button disabled={busy || !newItem.trim()} onClick={() => void run(async () => { await saveSigns([...checklist, { id: crypto.randomUUID(), title: newItem.trim(), reviewedAt: null }]); setNewItem(""); })}>Add sign-off</Button></div>
        {!personal(ctx) && ctx.org && <Button kind="primary" disabled={busy || loadingSigns} onClick={() => void run(async () => { const title = `Release · ${chosen.title}`; await snapshot(client, ctx, "board", title, { milestone: chosen, readiness: ready, tasks: milestoneTasks, signoffs: checklist }); if (ctx.project) { try { await client.request("POST", `projects/${encodeURIComponent(bare(ctx.project))}/updates`, { health: ready.ready ? "on_track" : "at_risk", title, syncProjectHealth: false, body: `Release snapshot captured. ${ready.done} of ${ready.total} tasks complete; ${ready.blocked} blocked, ${ready.overdue} overdue, ${ready.unapproved} unapproved high-risk, ${ready.unsigned} unsigned.` }); } catch (e) { throw new Error(`Release snapshot captured, but the project update was not posted. ${explain(e)}`); } } setNotice("Release snapshot captured."); })}>Capture release snapshot</Button>}
      </>}
    </section>}
  </main>;
}
