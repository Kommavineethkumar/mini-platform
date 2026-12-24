// The dev host's page: one app's screen, its widgets at every size, its launcher commands, and what the person and other apps
// answer. A stand-in for looking at your app all day, not a copy of Mini: the widget cards are the kit's own, the rest is plain.
import "@mini/kit";
import "./page.css";
import { render } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Disclosure, Empty, ErrorNote, Field, Segmented, Select, SettingRow, Section, TextArea, Toast, Toggle, WG_SIZE_LABEL, WidgetCard, type WgData, type WgSize } from "@mini/kit";
import { checkWidgetData } from "@mini/sdk";
import { readLauncherScreen, type LauncherAction, type LauncherCommand, type LauncherItem, type LauncherScreen } from "@mini/types/launcher";

interface Manifest {
  id: string; name: string; version: string;
  views?: { id: string; title?: string }[];
  actions: { id: string; title?: string; sideEffect?: string }[];
  widgets?: { id: string; title: string; action?: string; sizes?: WgSize[]; preview?: WgData }[];
  launcher?: { commands?: LauncherCommand[] };
  capabilities: { id: string; reason?: string; actions?: string[] }[];
}
interface Scene { refused: string[]; answers: Record<string, unknown>; kv: Record<string, unknown>; always: string[]; live: boolean }
type Tab = "screen" | "widgets" | "launcher" | "data";
interface Line { at: number; text: string; tone?: string }

let token = "";
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message ?? r.statusText);
  return j;
}
/** Runs an action as the person at the page. */
const run = async <T = unknown,>(action: string, input: unknown = {}) => (await api<{ output: T }>("POST", "/actions/invoke", { action, input })).output;

/** What is remembered for this browser: which tab, the theme and the width. */
function useKept<T extends string>(key: string, first: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => { try { return (localStorage.getItem(`dev:${key}`) as T) ?? first; } catch { return first; } });
  return [v, (n) => { set(n); try { localStorage.setItem(`dev:${key}`, n); } catch { /* private window */ } }];
}

// ---------------------------------------------------------------- the screen

function Screen({ app, theme, params, beat, onParams }: { app: Manifest; theme: "light" | "dark"; params?: { view: string; params?: unknown }; beat: number; onParams: () => void }) {
  const [width, setWidth] = useKept<"wide" | "narrow" | "side">("width", "wide");
  const [view, setView] = useState(params?.view ?? app.views?.[0]?.id ?? "main");
  const [toast, setToast] = useState<{ text: string; action?: string } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => { if (params) setView(params.view); }, [params]);
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      const m = e.origin === location.origin && e.source === frame.current?.contentWindow ? e.data?.devShell : undefined;
      if (m?.type === "toast") setToast({ text: String(m.text), action: m.action });
    };
    addEventListener("message", heard);
    return () => removeEventListener("message", heard);
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 8000); return () => clearTimeout(t); }, [toast]);
  // The frame starts again after a build; a new theme reaches the open one, as in Mini.
  const first = useRef(theme);
  const src = useMemo(() => `/shell?${new URLSearchParams({ bare: "1", app: app.id, view, theme: first.current, beat: String(beat), ...(params?.params ? { params: JSON.stringify(params.params) } : {}) })}`, [app.id, view, beat, params]);
  const inside = () => (frame.current?.contentWindow as (Window & { __shell?: { setTheme?(t: string): void; send(m: object): void } }) | null | undefined)?.__shell;
  useEffect(() => { first.current = theme; inside()?.setTheme?.(theme); }, [theme]);
  return (
    <>
      <div class="bar">
        <Segmented label="Width" kind="choice" value={width} onChange={setWidth} items={[{ value: "wide", label: "Wide" }, { value: "narrow", label: "Narrow" }, { value: "side", label: "Side panel" }]} />
        {(app.views?.length ?? 0) > 1 && <Select ariaLabel="View" value={view} onChange={(v) => { onParams(); setView(v); }} options={app.views?.map((v) => ({ value: v.id, label: v.title ?? v.id })) ?? []} />}
      </div>
      <div class="stage" data-width={width}><iframe ref={frame} src={src} title={app.name} /></div>
      {toast && <div class="said"><Toast text={toast.text} action={toast.action} onAction={() => { inside()?.send({ type: "command", name: "toast.action", args: { action: toast.action }, id: "toast" }); setToast(null); }} onDismiss={() => setToast(null)} /></div>}
    </>
  );
}

// ---------------------------------------------------------------- widgets

/** The Dashboard's grid: a small widget is one cell of 160 by 150. */
const CELLS: Record<WgSize, [number, number]> = { s: [160, 150], m: [334, 150], l: [334, 314], xl: [682, 314] };

function Widget({ w, beat }: { w: NonNullable<Manifest["widgets"]>[number]; beat: number }) {
  const [data, setData] = useState<WgData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!w.action) return setError("This widget has a source instead of an action. The dev host does not read it.");
    run<WgData>(w.action).then((d) => { const bad = checkWidgetData(d); setData(bad ? null : d); setError(bad ? `Mini cannot draw this: ${bad}.` : null); }, (e) => { setData(null); setError(e.message); });
  }, [w.action, beat, round]);
  const act = { run: (a: { id: string; input?: unknown }) => run(a.id, a.input).then(() => setRound((n) => n + 1), (e) => setError(e.message)), open: () => {} };
  const card = (size: WgSize, d: WgData, says: string) => (
    <figure key={says}><div class="slab" style={{ width: CELLS[size][0], height: CELLS[size][1] }}><WidgetCard size={size} title={d.title ?? w.title} data={d} act={act} /></div><figcaption>{says}</figcaption></figure>
  );
  return (
    <Section title={w.title}>
      <ErrorNote error={error} />
      <div class="sizes">
        {data && (w.sizes?.length ? w.sizes : (["s", "m", "l", "xl"] as WgSize[])).map((size) => card(size, data, WG_SIZE_LABEL[size]))}
        {w.preview && card("m", w.preview, "The sample in the Widget Gallery")}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------- the launcher

type OpenView = (view: string, params?: unknown) => void;

function Actions({ actions, onDo }: { actions?: LauncherAction[]; onDo: (a: LauncherAction) => void }) {
  return <span class="acts">{actions?.map((a) => <Button key={a.title} size="sm" kind={a.tone === "danger" ? "danger" : "ghost"} onClick={() => onDo(a)}>{a.title}</Button>)}</span>;
}

function Command({ c, openView }: { c: LauncherCommand; openView: OpenView }) {
  const [args, setArgs] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [screen, setScreen] = useState<LauncherScreen | null>(null);
  const [asked, setAsked] = useState<{ action: string; input: object } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const missing = c.arguments?.some((a) => a.required && !args[a.name]?.trim());
  const ask = async (action = "", input: object = {}, q = "") => {
    const read = readLauncherScreen(await run(action, { ...input, ...(q ? { query: q } : {}) }));
    setAsked({ action, input }); setScreen(read.screen); setError(read.problems.length ? read.problems.join(". ") : null); setSaid(null);
  };
  const attempt = (work: () => Promise<unknown>) => void work().catch((e) => { setSaid(null); setError((e as Error).message); });
  const start = () => attempt(async () => {
    const input = { ...c.input, ...Object.fromEntries(Object.entries(args).filter(([, v]) => v)) };
    setError(null);
    if (c.mode === "open") return openView(c.view ?? "main", input);
    if (c.mode === "screen") return ask(c.action, input);
    setSaid(JSON.stringify(await run(c.action ?? "", input), null, 2));
  });
  const act = (a: LauncherAction) => attempt(async () => {
    if (a.do === "open") return openView(a.view, a.params);
    if (a.do === "screen") return ask(a.action, a.input);
    if (a.do === "run" || a.do === "form") {
      const out = await run(a.action, a.input);
      if (a.after === "refresh" && asked) return ask(asked.action, asked.input, query);
      return setSaid(JSON.stringify(out, null, 2));
    }
    setSaid(a.do === "link" ? `Opens ${a.url}` : `${a.do === "copy" ? "Copies" : "Types"}: ${a.text}`);
  });
  const appSearches = screen?.screen === "list" && screen.search === "app";
  const holds = (it: LauncherItem) => appSearches || query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => [it.title, it.subtitle, ...(it.keywords ?? [])].join(" ").toLowerCase().includes(w));
  const sections = screen?.screen === "list" ? screen.sections.map((s) => ({ ...s, items: s.items.filter(holds) })).filter((s) => s.items.length) : [];
  return (
    <Section title={c.title} sub={c.subtitle}>
      <div class="args">
        {c.arguments?.map((a) => a.options
          ? <Select key={a.name} label={a.title} value={args[a.name] ?? ""} onChange={(v) => setArgs({ ...args, [a.name]: v })} options={[{ value: "", label: "Choose" }, ...a.options.map((o) => ({ value: o.value, label: o.title }))]} />
          : <Field key={a.name} label={a.title} value={args[a.name] ?? ""} onInput={(v) => setArgs({ ...args, [a.name]: v })} onEnter={() => { if (!missing) start(); }} />)}
        <Button onClick={start} disabled={missing}>{c.mode === "run" ? "Run" : "Open"}</Button>
      </div>
      <ErrorNote error={error} />
      {said !== null && <pre class="out">{said}</pre>}
      {screen?.screen === "list" && (
        <div>
          <div class="args"><Field ariaLabel="Search" icon="search" width={320} placeholder={screen.placeholder ?? "Search"} value={query} onInput={(q) => { setQuery(q); if (appSearches && asked) attempt(() => ask(asked.action, asked.input, q)); }} /></div>
          {!sections.length && <Empty icon="search" title={screen.empty?.title ?? "Nothing found"} sub={screen.empty?.text} />}
          {sections.map((s, i) => (
            <div key={i}>{s.title && <div class="cap">{s.title}</div>}
              <ul class="rows">{s.items.map((it) => (
                <li key={it.id} class="row"><span class="grow">{it.mark ? `${it.mark} ` : ""}{it.title}{it.subtitle && <div class="muted">{it.subtitle}</div>}</span><Actions actions={it.actions} onDo={act} /></li>
              ))}</ul>
            </div>
          ))}
        </div>
      )}
      {screen?.screen === "detail" && <div><h3>{screen.heading}</h3><p style={{ whiteSpace: "pre-wrap" }}>{screen.text}</p>{screen.facts?.map((f) => <div key={f.label}><span class="muted">{f.label}</span> {f.value}</div>)}<Actions actions={screen.actions} onDo={act} /></div>}
    </Section>
  );
}

// ---------------------------------------------------------------- data, permissions and other apps

const json = (v: unknown) => JSON.stringify(v, null, 2);

/** A box of JSON that is only saved when it can be read. */
function JsonBox({ label, value, hint, onSave }: { label: string; value: unknown; hint?: string; onSave: (v: unknown) => Promise<void> }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const save = () => {
    let v: unknown;
    try { v = JSON.parse(text ?? ""); } catch (e) { return setError(`This is not valid JSON: ${(e as Error).message}`); }
    onSave(v).then(() => { setText(null); setError(undefined); }, (e) => setError(e.message));
  };
  return (
    <div>
      <TextArea label={label} mono rows={Math.min(14, Math.max(3, (text ?? json(value)).split("\n").length))} value={text ?? json(value)} onInput={setText} hint={hint} error={error} />
      {text !== null && text !== json(value) && <div class="args"><Button size="sm" onClick={save}>Save</Button><Button size="sm" kind="ghost" onClick={() => { setText(null); setError(undefined); }}>Put back</Button></div>}
    </div>
  );
}

function Data({ app, scene, change }: { app: Manifest; scene: Scene; change: (method: "PUT" | "POST", path: string, body?: unknown) => Promise<void> }) {
  const asks = app.capabilities.filter((c) => !scene.always.includes(c.id));
  const others = app.capabilities.find((c) => c.id === "actions.invoke");
  const services = asks.some((c) => !["actions.invoke", "host.fs", "host.pty"].includes(c.id)); // the dev host has files and terminals of its own
  const known = [...new Set([...Object.keys(scene.answers), ...(others?.actions ?? []).filter((a) => !a.startsWith("*"))])];
  const [added, setAdded] = useState("");
  return (
    <div class="col">
      {!!asks.length && (
        <Section title="What the person allows" sub="Turn one off to see your app when the person said no">
          {asks.map((c, i) => <SettingRow key={c.id} first={!i} title={c.reason || c.id} sub={c.id} control={<Toggle label={c.id} on={!scene.refused.includes(c.id)} onChange={(on) => void change("PUT", "", { refused: on ? scene.refused.filter((x) => x !== c.id) : [...scene.refused, c.id] })} />} />)}
        </Section>
      )}
      {(others || services || !!known.length) && (
        <Section title="What other apps and services answer" sub="Put it in dev.json to keep it">
          <div class="stack">
            {known.map((id) => <JsonBox key={id} label={id} value={scene.answers[id] ?? null} onSave={(v) => change("PUT", "", { answers: { ...scene.answers, [id]: v } })} />)}
            <div class="args"><Field label="Another one" placeholder={others ? "notes.create.v1" : "net.fetch/request"} value={added} onInput={setAdded} /><Button disabled={!added.trim()} onClick={() => void change("PUT", "", { answers: { ...scene.answers, [added.trim()]: {} } }).then(() => setAdded(""))}>Add</Button></div>
          </div>
        </Section>
      )}
      <Section title="Stored data" sub="What storage.kv holds. It is gone when the dev host stops">
        <JsonBox label="Keys and values" value={scene.kv} onSave={(kv) => change("PUT", "", { kv })} />
        <div class="args"><Button onClick={() => void change("POST", "/reset")}>Reset data</Button><span class="muted">{scene.live ? "Back to \"data\" in dev.json, or to nothing without that file" : "Back to nothing"}</span></div>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- the page

function Bench() {
  const [apps, setApps] = useState<Manifest[] | null>(null);
  const [picked, setPicked] = useKept("app", "");
  const [tab, setTab] = useKept<Tab>("tab", "screen");
  const [theme, setTheme] = useKept<"light" | "dark">("theme", "light");
  const [scene, setScene] = useState<Scene | null>(null);
  const [beat, setBeat] = useState(0); // goes up when something the page shows may have changed
  const [builds, setBuilds] = useState(0);
  const [params, setParams] = useState<{ view: string; params?: unknown }>();
  const [log, setLog] = useState<Line[]>([]);
  const app = apps?.find((a) => a.id === picked) ?? apps?.[0];
  const id = app?.id;
  const loadApps = useCallback(async () => setApps((await api<{ manifest: Manifest }[]>("GET", "/apps")).map((a) => a.manifest).sort((a, b) => a.name.localeCompare(b.name))), []);
  useEffect(() => { document.documentElement.classList.toggle("dark", theme === "dark"); }, [theme]);
  useEffect(() => { if (id) void api<Scene>("GET", `/dev/apps/${id}`).then(setScene); }, [id, beat]);
  useEffect(() => { void loadApps(); }, [loadApps]);
  useEffect(() => {
    const ws = new WebSocket(`${location.origin.replace("http", "ws")}/api/v1/events?token=${token}`);
    ws.onmessage = (e) => {
      const ev = JSON.parse(e.data);
      if (ev.type === "dev.reloaded") { void loadApps(); setBuilds((n) => n + 1); }
      if (["dev.reloaded", "storage.changed", "dev.widgets"].includes(ev.type)) setBeat((n) => n + 1);
      if (ev.type === "dev.log" || ev.type === "dev.reloaded") setLog((l) => [{ at: ev.at, text: ev.text ?? "Loaded the new build", tone: ev.tone }, ...l].slice(0, 200));
    };
    ws.onclose = () => setLog((l) => [{ at: Date.now(), text: "The dev host stopped. Start it again and reload this page.", tone: "danger" }, ...l]);
    return () => { ws.onclose = null; ws.close(); };
  }, [loadApps]);
  const openView: OpenView = (view, p) => { setParams({ view, params: p }); setTab("screen"); };
  const change = async (method: "PUT" | "POST", path: string, body?: unknown) => { setScene(await api<Scene>(method, `/dev/apps/${id}${path}`, body)); setBuilds((n) => n + 1); };
  if (!apps) return null;
  if (!app) return <Empty icon="box" title="Nothing built yet" sub="Run your app's build. This page shows it as soon as it is there." />;
  const commands = app.launcher?.commands ?? [];
  return (
    <div class="bench mini-root">
      <header class="top">
        {apps.length > 1 ? <Select ariaLabel="App" value={app.id} onChange={(v) => { setPicked(v); setParams(undefined); }} options={apps.map((a) => ({ value: a.id, label: a.name }))} /> : <b>{app.name}</b>}
        <Segmented label="Part of the app" value={tab} onChange={setTab} items={[{ value: "screen", label: "Screen" }, { value: "widgets", label: "Widgets" }, { value: "launcher", label: "Launcher" }, { value: "data", label: "Data and access" }]} />
        <span class="end"><Segmented label="Theme" kind="choice" value={theme} onChange={setTheme} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></span>
      </header>
      <main class="main">
        {tab === "screen" && (app.views?.length ? <Screen key={app.id} app={app} theme={theme} params={params} beat={builds} onParams={() => setParams(undefined)} /> : <Empty icon="window" title="No screen" sub={`${app.name} has no view of its own.`} />)}
        {tab === "widgets" && (app.widgets?.length ? app.widgets.map((w) => <Widget key={`${app.id}/${w.id}`} w={w} beat={beat} />) : <Empty icon="grid" title="No widgets" sub="Add one under widgets in manifest.json." />)}
        {tab === "launcher" && (commands.length ? <div class="col">{commands.map((c) => <Command key={`${app.id}/${c.id}`} c={c} openView={openView} />)}</div> : <Empty icon="search" title="No launcher commands" sub="Add one under launcher.commands in manifest.json." />)}
        {tab === "data" && scene && <Data key={app.id} app={app} scene={scene} change={change} />}
      </main>
      <footer class="log">
        <Disclosure title="Log" sub={log[0]?.text ?? "Actions, errors and ctx.log lines show here"}>
          <ol>{log.map((l, i) => <li key={log.length - i} data-tone={l.tone}><time>{new Date(l.at).toLocaleTimeString()}</time>{l.text}</li>)}</ol>
        </Disclosure>
      </footer>
    </div>
  );
}

token = (await (await fetch("/api/v1/dev/shell-token")).json()).token;
render(<Bench />, document.getElementById("page") as HTMLElement);
