// Command palette (S4). One field, scopes, results from actions / apps / views / core pages, schema-driven forms.
// On top: the calculator and unit converter (P3) and quicklinks (P5, `palette.quicklinks`); below: open tabs,
// bookmarks, history and agent chats from installed apps (P6). WAI-ARIA combobox + listbox (Z1).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Kbd, Pill, Segmented, Tile, formatShortcut, useFocusScope, textPx } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import { recordAction } from "../state/usage";
import { api, explain } from "../api/client";
import { framesOf, post } from "./bridge";
import { KIND_TITLE, groupByKind, rankItems, type PaletteItem, type Scope } from "../state/rank";
import { coerceInput, initialValues, isReady, schemaToFields, type Field, type FormValues } from "../state/schema";
import { getPages } from "../state/pages";
import { agentApp, appById, catalogVersion, launchable, navigate, openView, paletteOpen, paletteSeed, refreshRequests, reviewRequestId, toast, apps } from "../state/store";
import { isPinned, launcherApps, togglePin } from "../state/launcher";
import { occlude } from "../state/occlusion";
import { PALETTE_COMMANDS, runCommand } from "./commands";
import { calculate, type CalcResult } from "../state/calc";
import { matchQuicklinks, parseQuicklinks, QUICKLINKS_KEY, type Quicklink, type QuicklinkMatch } from "../state/quicklinks";
import { CROSS_MIN_CHARS, crossSearch, matches, type CrossHit, type CrossKind } from "../state/crossSearch";
import { openUrl } from "../state/openUrl";
import { readSetting } from "../state/store";
import { entries as sidebarEntries } from "../state/sidebar";
import { sidebarCommand } from "./sidebar/commands";

const SCOPES: { value: Scope; label: string }[] = [{ value: "all", label: "All" }, { value: "actions", label: "Actions" }, { value: "apps", label: "Apps" }, { value: "views", label: "Views" }, { value: "settings", label: "Settings" }];
const SETTINGS_SECTIONS: [string, string, string[]][] = [
  ["general", "General", ["theme", "appearance", "dark", "light", "sidebar", "start page"]],
  ["workspaces", "Workspaces", ["folders", "local"]],
  ["agent", "Agent and access", ["rules", "approvals", "permissions", "ask mode"]],
  ["models", "Models", ["providers", "api key", "ollama", "anthropic", "openai"]],
  ["agents", "Connected agents", ["mcp", "external", "cli"]],
  ["vault", "Vault", ["passwords", "secrets", "keys"]],
  ["accounts", "Accounts and organisations", ["portal", "join", "organisation", "sign in", "org"]],
  ["developer", "Developer", ["dev", "link", "publish", "logs"]],
];
const CROSS_ICON: Record<CrossKind, string> = { tab: "globe", bookmark: "bookmark", history: "history", chat: "agent" };
/** A DOM id for a result (ids may hold URLs). */
export const optionId = (id: string) => `pal-${id.replace(/[^\w:.-]/g, "_")}`;

/** Rows that lead the list: the calculation, then matching quicklinks. */
export function topItems(calc: CalcResult | null, links: readonly QuicklinkMatch[]): PaletteItem[] {
  const out: PaletteItem[] = [];
  if (calc) out.push({ id: "calc", kind: "calc", title: calc.display, sub: calc.kind === "unit" ? calc.detail : `${calc.detail} =`, icon: calc.kind === "unit" ? "move" : "plus", data: calc });
  links.forEach((m, i) => out.push({
    id: `quicklink:${i}`, kind: "quicklink",
    title: m.needsQuery && m.query ? `${m.link.title}: ${m.query}` : m.link.title,
    sub: m.needsQuery && !m.query ? `Type what to search for after "${m.link.title}"` : m.url,
    icon: m.link.icon ?? "link", data: m,
  }));
  return out;
}

export const crossItems = (hits: readonly CrossHit[]): PaletteItem[] => hits.map((h) => ({ id: h.id, kind: h.kind, title: h.title, sub: h.sub, icon: CROSS_ICON[h.kind], data: h }));

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); toast(`Copied ${text}`, { icon: "copy" }); }
  catch { toast("Mini could not copy that. Select the result and copy it.", { icon: "warn" }); }
}

const SIDE_LABEL: Record<string, string> = { none: "Read only", local: "Local change", external: "Sends data out", destructive: "Destructive" };
const SIDE_KIND: Record<string, "ok" | "neutral" | "warn" | "danger"> = { none: "ok", local: "neutral", external: "warn", destructive: "danger" };

/** Everything the palette can search, derived from the store (pure given its inputs). */
export function buildItems(actions: ActionInfo[]): PaletteItem[] {
  const out: PaletteItem[] = [];
  for (const a of actions) out.push({ id: `action:${a.id}`, kind: "action", title: a.title, sub: a.id, keywords: [a.description ?? "", a.appName ?? ""].filter(Boolean), icon: "zap", data: a });
  for (const a of launcherApps.value) {
    out.push({ id: `app:${a.id}`, kind: "app", title: a.manifest.name, sub: a.manifest.description ?? a.id, keywords: [a.id, a.manifest.category ?? ""], data: { appId: a.id } });
    for (const v of a.manifest.views) {
      if (v.title === a.manifest.name && a.manifest.views.length === 1) continue;
      out.push({ id: `view:${a.id}/${v.id}`, kind: "view", title: `${a.manifest.name} · ${v.title}`, sub: `${a.id}/${v.id}`, data: { appId: a.id, viewId: v.id } });
    }
  }
  for (const c of PALETTE_COMMANDS) if (c.available()) out.push({ id: `command:${c.name}`, kind: "view", title: c.title, sub: c.sub, keywords: c.keywords, icon: c.icon, data: { command: c.name } });
  const pages = getPages().filter((p) => p.palette);
  const have = new Set(pages.map((p) => p.id));
  for (const p of pages) {
    const isSetting = p.group === "settings" || p.id === "settings";
    out.push({ id: `page:${p.id}`, kind: isSetting ? "setting" : "view", title: p.id.startsWith("settings/") ? `Settings · ${p.title}` : p.title, sub: isSetting ? `settings › ${p.id.split("/")[1] ?? ""}`.replace(/ › $/, "") : "Mini", keywords: p.keywords, icon: p.icon, data: { route: p.id } });
  }
  // Sections of the Settings page (route "settings/<section>").
  if (pages.some((p) => p.id === "settings") || !have.has("settings")) {
    for (const [sec, title, kw] of SETTINGS_SECTIONS) out.push({ id: `page:settings/${sec}`, kind: "setting", title: `Settings · ${title}`, sub: `settings › ${sec}`, keywords: kw, icon: "gear", data: { route: `settings/${sec}` } });
  }
  if (!have.has("settings")) out.push({ id: "page:settings", kind: "setting", title: "Settings", sub: "settings", keywords: ["preferences", "appearance", "theme"], icon: "gear", data: { route: "settings" } });
  if (!have.has("library")) out.push({ id: "page:library", kind: "view", title: "Library", sub: "Mini", keywords: ["apps", "install", "catalog"], icon: "grid", data: { route: "library" } });
  return out;
}

export function askAgent(text: string) {
  const ag = agentApp.value;
  if (!ag) { toast("Install an agent app to ask it things.", { icon: "agent" }); return false; }
  const params = { prompt: text, source: "palette" };
  openView({ appId: ag.id, params, placement: "beside" });
  // A running agent view only reads params at start, so also hand the text to it live.
  for (const f of framesOf(ag.id)) if (f.ready) post(f, { type: "command", name: "palette.ask", args: { text } });
  return true;
}

async function runAction(a: ActionInfo, input: Record<string, unknown>) {
  try {
    const r = await api.invoke({ action: a.id, input });
    recordAction(a.appId, a.id); // AK10: a count on this device, nothing else
    if (r.status === "ok") {
      const msg = r.output && typeof r.output === "object" && typeof (r.output as any).message === "string" ? (r.output as any).message : `${a.title} done.`;
      toast(msg, { icon: "check" });
    } else if (r.status === "pending") {
      void refreshRequests().catch(() => {});
      toast(`${a.title} is waiting for approval.`, { icon: "shield", action: "Review", onAction: () => { reviewRequestId.value = r.request; } });
    } else {
      toast(r.error?.message ?? "That action was denied.", { icon: "warn" });
    }
  } catch (e) { toast(explain(e), { icon: "warn" }); }
}

function FieldInput({ f, value, error, onChange, onEnter, inputRef }: { f: Field; value: string | boolean; error?: string; onChange: (v: string | boolean) => void; onEnter: () => void; inputRef?: (el: HTMLElement | null) => void }) {
  const id = `pf_${f.key}`;
  return (
    <div>
      <label class="lbl" for={id}>{f.label}{f.required && <span aria-hidden="true" style={{ color: "var(--danger-ink)" }}> *</span>}</label>
      {f.type === "boolean" ? (
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--fs-body)" }}>
          <input id={id} ref={inputRef as any} type="checkbox" checked={value === true} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
          <span class="muted">{f.description ?? "Yes"}</span>
        </label>
      ) : f.type === "enum" ? (
        <select id={id} ref={inputRef as any} class="inp" value={String(value)} onChange={(e) => onChange((e.target as HTMLSelectElement).value)} aria-invalid={!!error}>
          {!f.required && <option value="">—</option>}
          {f.options!.map((o) => <option value={o.value}>{o.label}</option>)}
        </select>
      ) : f.multiline || f.type === "json" ? (
        <textarea id={id} ref={inputRef as any} class="inp" rows={3} value={String(value)} aria-invalid={!!error} onInput={(e) => onChange((e.target as HTMLTextAreaElement).value)}
          style={{ height: "auto", padding: "8px 10px", resize: "vertical", fontFamily: f.type === "json" ? "ui-monospace,Menlo,monospace" : undefined, fontSize: f.type === "json" ? "var(--fs-sm)" : undefined }} />
      ) : (
        <input id={id} ref={inputRef as any} class="inp" type={f.type === "number" || f.type === "integer" ? "number" : "text"} step={f.type === "integer" ? 1 : "any"} min={f.min} max={f.max}
          value={String(value)} aria-invalid={!!error} onInput={(e) => onChange((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } }} />
      )}
      {error ? <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div> : f.type !== "boolean" && f.description && <div class="hint">{f.description}</div>}
    </div>
  );
}

export function Palette() {
  const [q, setQ] = useState(paletteSeed.value);
  const [scope, setScope] = useState<Scope>("all");
  const [sel, setSel] = useState(0);
  const [actions, setActions] = useState<ActionInfo[]>([]);
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const firstField = useRef<HTMLElement | null>(null);
  const close = () => { paletteOpen.value = false; paletteSeed.value = ""; };
  useFocusScope(root, { onEscape: close, trap: true, autofocus: false });
  // Native pages are drawn above the shell: swap them for pictures while the palette is open.
  useEffect(() => occlude("palette"), []);

  // Quicklinks (P5) come from core settings each time the palette opens.
  const [links, setLinks] = useState<Quicklink[]>([]);
  useEffect(() => { api.coreSettings().then((cs) => setLinks(parseQuicklinks(readSetting<unknown>(cs as Record<string, unknown>, QUICKLINKS_KEY, [])))).catch(() => {}); }, []);
  // Other apps' things (P6), a moment after typing stops. Older answers stay until the new one lands, filtered to the query.
  const [cross, setCross] = useState<CrossHit[]>([]);
  useEffect(() => {
    const query = q.trim();
    if (scope !== "all" || query.length < CROSS_MIN_CHARS || !actions.length) { setCross([]); return; }
    let live = true;
    const t = setTimeout(() => { void crossSearch(query, actions, api.invoke).then((hits) => { if (live) setCross(hits); }); }, 180);
    return () => { live = false; clearTimeout(t); };
  }, [q, scope, actions]);

  // Focus before the first paint so keys typed right after ⌘K are not lost.
  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { api.actions().then(setActions).catch(() => {}); }, [catalogVersion.value, apps.value.length]);

  const all = useMemo(() => buildItems(actions), [actions, apps.value, catalogVersion.value]);
  const agent = agentApp.value;
  const calc = useMemo(() => (scope === "all" ? calculate(q) : null), [q, scope]);
  const linkHits = useMemo(() => (scope === "all" ? matchQuicklinks(links, q) : []), [links, q, scope]);
  const ranked = useMemo(() => {
    const query = q.trim();
    const shownCross = scope === "all" && query.length >= CROSS_MIN_CHARS ? cross.filter((h) => matches(query, h.title, h.url, h.sub)) : [];
    const r = [...topItems(calc, linkHits), ...rankItems(all, q, scope), ...crossItems(shownCross)];
    if (q.trim() && agent && scope === "all") r.push({ id: "agent:ask", kind: "agent", title: `Ask the agent: "${q.length > 40 ? q.slice(0, 40) + "…" : q}"`, sub: "agent.session.create.v1", icon: "agent", data: { text: q } });
    return r;
  }, [all, q, scope, agent, calc, linkHits, cross]);
  const groups = useMemo(() => groupByKind(ranked), [ranked]);
  const flat = groups.flatMap((g) => g.items);
  const cur = flat[Math.min(sel, flat.length - 1)];

  const fields = useMemo(() => (cur?.kind === "action" ? schemaToFields((cur.data as ActionInfo).input) : []), [cur?.id]);
  useEffect(() => { setValues(initialValues(fields)); setErrors({}); }, [cur?.id]);
  useEffect(() => { setSel(0); }, [q, scope]);
  useEffect(() => { if (cur) document.getElementById(optionId(cur.id))?.scrollIntoView?.({ block: "nearest" }); }, [cur?.id]);

  const run = (item: PaletteItem | undefined, opts: { fromList?: boolean } = {}) => {
    if (!item) return;
    switch (item.kind) {
      case "action": {
        const a = item.data as ActionInfo;
        const { input: payload, errors: errs } = coerceInput(fields, values);
        if (Object.keys(errs).length) { setErrors(errs); if (opts.fromList) firstField.current?.focus(); return; }
        close(); void runAction(a, payload); return;
      }
      case "app": close(); openView({ appId: (item.data as any).appId }); return;
      case "view": {
        const d = item.data as { appId?: string; viewId?: string; route?: string; command?: string };
        // "Open app…": stay in the palette, show every app (fuzzy search over all of them).
        if (d.command === "openApps") { setScope("apps"); setQ(""); input.current?.focus(); return; }
        close(); if (d.command) runCommand(d.command); else if (d.route) navigate(d.route); else openView({ appId: d.appId!, viewId: d.viewId }); return; }
      case "setting": close(); navigate((item.data as { route: string }).route); return;
      case "agent": close(); askAgent((item.data as { text: string }).text); return;
      case "calc": close(); void copyText((item.data as CalcResult).copy); return;
      case "quicklink": {
        const m = item.data as QuicklinkMatch;
        // A search quicklink with nothing to search for yet: put its name in the field and let the person type.
        if (m.needsQuery && !m.query) { setQ(`${m.link.title} `); input.current?.focus(); return; }
        close(); openUrl(m.url); return;
      }
      case "tab": {
        const h = item.data as CrossHit;
        const row = sidebarEntries.value.find((e) => e.appId === h.appId && e.id === h.ref && e.kind === "tab");
        close();
        if (row) void sidebarCommand(row, "activate"); else if (h.url) openUrl(h.url, h.appId);
        return;
      }
      case "bookmark": case "history": { const h = item.data as CrossHit; close(); if (h.url) openUrl(h.url, h.appId); return; }
      case "chat": { const h = item.data as CrossHit; close(); openView({ appId: h.appId, params: { conversationId: h.ref } }); return; }
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(flat.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (q.trim() && askAgent(q.trim())) close(); }
    else if (e.key === "Enter") { e.preventDefault(); run(cur, { fromList: true }); }
    else if (e.key === "Tab" && !e.shiftKey && fields.length) { e.preventDefault(); firstField.current?.focus(); }
  };

  const detail = cur && (
    <div class="pal-detail">
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <Tile icon={cur.icon ?? (cur.kind === "app" ? "box" : "doc")} size={34} radius={10} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: textPx(13.5) }}>{cur.title}</div>
          <div class="mono muted" style={{ fontSize: textPx(11.5), overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cur.sub}</div>
        </div>
      </div>
      {cur.kind === "action" && (() => {
        const a = cur.data as ActionInfo;
        return (
          <>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><Pill kind={SIDE_KIND[a.sideEffect] ?? "neutral"}>{SIDE_LABEL[a.sideEffect] ?? a.sideEffect}</Pill>{a.appName && <Pill>{a.appName}</Pill>}</div>
            {a.description && <div class="muted" style={{ fontSize: textPx(12.5) }}>{a.description}</div>}
            <form onSubmit={(e) => { e.preventDefault(); run(cur); }} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {fields.map((f, i) => (
                <FieldInput key={`${cur.id}:${f.key}`} f={f} value={values[f.key] ?? ""} error={errors[f.key]} inputRef={i === 0 ? (el) => { firstField.current = el; } : undefined}
                  onChange={(v) => { setValues((p) => ({ ...p, [f.key]: v })); if (errors[f.key]) setErrors((p) => { const { [f.key]: _x, ...r } = p; return r; }); }} onEnter={() => run(cur)} />
              ))}
              {!fields.length && <div class="muted" style={{ fontSize: textPx(12.5) }}>This action takes no input.</div>}
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Button type="submit" kind="primary" size="sm">Run</Button>
                <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{a.sideEffect === "none" ? "Runs as you." : "Runs as you; the agent sees this action with the same limits."}</span>
              </div>
            </form>
          </>
        );
      })()}
      {cur.kind === "app" && (() => {
        const app = appById.value.get((cur.data as { appId: string }).appId);
        const pinned = app ? isPinned(app.id) : false;
        return (
          <>
            <div class="muted" style={{ fontSize: textPx(12.5) }}>{cur.sub}</div>
            {app && <div><Button size="sm" icon="pin" onClick={() => togglePin(app)}>{pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}</Button></div>}
          </>
        );
      })()}
      {cur.kind === "agent" && <div class="muted" style={{ fontSize: textPx(12.5) }}>Opens the agent beside your current view and hands it this text.</div>}
      {cur.kind === "calc" && <div class="pal-calc"><div class="num" aria-hidden="true">{(cur.data as CalcResult).display}</div><div class="muted" style={{ fontSize: textPx(12.5) }}>Press Return to copy {(cur.data as CalcResult).copy}.</div></div>}
      {cur.kind === "quicklink" && <div class="muted" style={{ fontSize: textPx(12.5) }}>{(cur.data as QuicklinkMatch).needsQuery && !(cur.data as QuicklinkMatch).query ? "Type a search after the name, then press Return." : "Opens this link in the Browser. Edit quicklinks in Settings › General."}</div>}
      {(cur.kind === "tab" || cur.kind === "bookmark" || cur.kind === "history") && <div class="muted mono" style={{ fontSize: textPx(11.5), wordBreak: "break-all" }}>{(cur.data as CrossHit).url}</div>}
      {cur.kind === "chat" && <div class="muted" style={{ fontSize: textPx(12.5) }}>Opens this conversation in the agent.</div>}
    </div>
  );

  return (
    <>
      <div class="pal-scrim" aria-hidden="true" onClick={close} />
      <div ref={root} class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div class="pal-head">
          <Icon name="search" size={17} color="var(--muted)" />
          <input ref={input} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={onKey as any} placeholder="Search, open or ask" aria-label="Search, open or ask"
            role="combobox" aria-haspopup="listbox" aria-expanded={flat.length > 0} aria-controls="pal-list" aria-activedescendant={cur ? optionId(cur.id) : undefined} aria-autocomplete="list" aria-describedby="pal-hints" autocomplete="off" spellcheck={false} />
          <div class="scopes"><Segmented items={SCOPES} value={scope} onChange={setScope} label="Scope" /></div>
        </div>
        <div class="pal-body">
          <div class="pal-list" id="pal-list" role="listbox" aria-label="Results">
            {groups.map((g) => (
              <div key={g.kind} role="group" aria-label={g.title}>
                <div class="pal-sec" aria-hidden="true">{KIND_TITLE[g.kind]}</div>
                {g.items.map((it) => {
                  const selected = it.id === cur?.id;
                  return (
                    <button type="button" key={it.id} id={optionId(it.id)} class={`pal-item${it.kind === "calc" ? " calc" : ""}`} role="option" aria-selected={selected} aria-setsize={flat.length} aria-posinset={flat.indexOf(it) + 1} tabIndex={-1}
                      onMouseMove={() => { const i = flat.indexOf(it); if (i !== sel) setSel(i); }}
                      onClick={() => { const i = flat.indexOf(it); setSel(i); if (it.kind === "action") { const fs = schemaToFields((it.data as ActionInfo).input); if (fs.length) { setTimeout(() => firstField.current?.focus(), 0); return; } } run(it); }}>
                      <Tile icon={it.icon ?? (it.kind === "app" ? "box" : "doc")} size={28} />
                      <span class="tl"><span class="a">{it.title}</span>{it.sub && <span class="b">{it.sub}</span>}</span>
                      {selected && <Kbd>↵</Kbd>}
                    </button>
                  );
                })}
              </div>
            ))}
            {!flat.length && <div class="pal-empty" role="status">{q ? `Nothing matches "${q}".` : "Nothing to show yet."}{agent && q ? <div style={{ marginTop: 8 }}><Button size="sm" onClick={() => { if (askAgent(q)) close(); }}>Ask the agent instead</Button></div> : null}</div>}
          </div>
          {detail}
        </div>
        <div class="pal-foot" id="pal-hints">
          <span><Kbd>↑↓</Kbd> move</span><span><Kbd>↵</Kbd> {cur?.kind === "calc" ? "copy" : cur?.kind === "quicklink" || cur?.kind === "tab" || cur?.kind === "bookmark" || cur?.kind === "history" || cur?.kind === "chat" ? "open" : "run"}</span><span><Kbd>⇥</Kbd> edit fields</span>
          {agent && <span><Kbd>{formatShortcut("Mod+Enter")}</Kbd> ask the agent instead</span>}
          <span style={{ flex: 1 }} /><span><Kbd>esc</Kbd> close</span>
        </div>
      </div>
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{calc ? `${calc.display}. ` : ""}{flat.length} result{flat.length === 1 ? "" : "s"}</span>
    </>
  );
}
