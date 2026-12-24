// The Dashboard's own widgets. They draw from the same state as any other widget (`WState`), but their data is not WidgetData.
import { agentTried } from "../core/setup";
import { runsNeedingYou } from "../core/needs";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, EmptyPanel, Icon, LinkButton, Pill, Stat, ago } from "@mini/kit";
import type { RequestsResult, ActivityRow, AppSummary } from "../client";
import { activityBy, activityTitle, asDashError } from "../client";
import type { QuickLink } from "../core/builtins";
import { canSaveNote, NOTES_APP, saveNote } from "../core/noteFromBox";
import { clock } from "../core/format";
import type { Instance } from "../core/types";
import type { Store, WState } from "../store";
import { modal, useStore } from "./ctx";
import { TeamLinksView } from "./TeamLinks";
import { buildBriefing, type AppSource, type BriefingInput, type SectionState } from "../core/briefing";
import { audience, redact } from "./Redacted";
import { NEEDS_YOU_LABEL, dashboardMayAllow, needsYouOffers } from "../core/needsYouOffers";

export function BuiltinView({ inst, state, id, preview }: { inst: Instance; state: WState; id: string; preview?: boolean }) {
  switch (id) {
    case "today": return <Today state={state} />;
    case "greeting": return <Greeting inst={inst} preview={preview} />;
    case "needs-you": return <NeedsYou inst={inst} state={state} preview={preview} />;
    case "activity": return <Activity state={state} />;
    case "links": return <Links inst={inst} />;
    case "team-links": return <TeamLinksView state={state} preview={preview} />;
    case "clock": return <ClockView />;
    case "summary": return <Summary state={state} />;
    default: return <EmptyPanel size="compact" fill icon={null} title="This built-in widget is not available in this version." />;
  }
}

const BRIEF_PILL: Record<SectionState, "warn" | "ok" | "neutral" | "danger"> = { attention: "warn", ok: "ok", idle: "neutral", missing: "neutral", hidden: "neutral", error: "danger" };

/**
 * The Today briefing. It only ever opens things: a request is opened in Requests (never approved or denied from here), a run in
 * the Agent. Other apps' widgets pass the same audience check as their own cards, so nothing private shows while presenting.
 */
function Today({ state }: { state: WState }) {
  const store = useStore();
  void audience.value; // subscribe: the redaction below reads the current audience
  const input = state.data as BriefingInput | undefined;
  if (!input) return null;
  const veil = (s: AppSource): AppSource => (s?.installed && s.data && redact(s.data, s.privacy).level !== "full" ? { ...s, hidden: true } : s);
  const guarded = redact({ kind: "list", items: [] }, "private").level !== "full";
  const dueIsCurrent = () => input.boardScope === store.boardScope();
  const due = dueIsCurrent() ? veil(input.due) : { installed: true };
  const b = buildBriefing({ ...input, bots: veil(input.bots), focus: veil(input.focus), due, recipes: veil(input.recipes), meetings: veil(input.meetings) });
  return (
    <div class="wv td" aria-label="Today briefing">
      <p class={`td-head${b.attention ? " is-attn" : ""}`} role="status">{b.headline}</p>
      <ul class="list" role="list">
        {b.sections.map((s) => {
          const items = guarded && (s.id === "requests" || s.id === "runs") ? [] : s.items;
          return (
            <li class="li td-i" key={s.id} data-state={s.state}>
              <div class="td-row">
                <button type="button" class="li-main" aria-label={`${s.label}: ${s.headline}`} onClick={() => { if (s.open) store.open(s.open); }}>
                  <span class="li-ic"><Icon name={s.icon as never} size={15} /></span>
                  <span class="li-tx"><span class="li-t">{s.label}</span><span class="li-s">{s.headline}</span></span>
                </button>
                {s.state !== "idle" && s.badge !== "Clear" && <Pill kind={BRIEF_PILL[s.state]}>{s.badge}</Pill>}
              </div>
              {items.length > 0 && (
                <ul class="td-sub" role="list" aria-label={`${s.label} items`}>
                  {items.map((it) => (
                    <li key={it.id}>
                      <button type="button" class="td-item" disabled={!it.open} onClick={() => { if (it.open && (s.id !== "due" || dueIsCurrent())) store.open(it.open); }}>
                        <span class="td-item-t">{it.title}</span>
                        {it.badge && <span class="td-item-b" data-tint={it.tint}>{it.badge}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SUGGESTIONS = ["What needs my attention today?", "Summarise what changed since yesterday", "Plan my day from my notes and tasks"];
/** For a new Mini with nothing in it yet: each works from an empty start, with the question itself as all there is to go on. */
const FIRST_SUGGESTIONS = ["What can you do for me?", "Help me plan my week", "Help me write a first draft"];

function Greeting({ inst, preview }: { inst: Instance; preview?: boolean }) {
  const store = useStore();
  const c = clock(store.minute.value);
  const name = typeof inst.input?.name === "string" ? inst.input.name.trim() : "";
  const [text, setText] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const timer = useRef<number>();
  const edit = useRef(0);
  const sending = useRef(false);
  const active = useRef(true);
  const [busy, setBusy] = useState(false);
  const flags = store.setup.value;
  const fresh = !!flags && !flags.dismissed && !agentTried({ flags, runs: store.pulse.value?.runs ?? null, activity: store.pulse.value?.activity ?? null });
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; window.clearTimeout(timer.current); };
  }, []);
  // Save as note: asked for once something stands in the box, so an untouched Dashboard asks nothing.
  const [noteOk, setNoteOk] = useState(false), [saved, setSaved] = useState<string>();
  const box = useRef<HTMLInputElement>(null);
  const written = !!text.trim();
  useEffect(() => {
    if (!written || preview) return;
    let on = true;
    void canSaveNote(store.host).then((ok) => { if (on) setNoteOk(ok); });
    return () => { on = false; };
  }, [written, preview, store]);
  const keepNote = async () => {
    const words = box.current?.value ?? "";
    if (!words.trim() || preview || sending.current) return;
    sending.current = true;
    setBusy(true);
    window.clearTimeout(timer.current);
    setSaved(undefined);
    setStatus("Saving to Notes…");
    try {
      // The words stay in the box until Notes has them, so a refusal loses nothing.
      const id = await saveNote(store.host, words.trim(), store.workspace());
      if (!active.current) return;
      if (box.current?.value === words) setText("");
      setSaved(id);
      setStatus("Saved to Notes.");
      box.current?.focus();
    } catch (e) {
      if (active.current) setStatus(asDashError(e).message);
    } finally {
      sending.current = false;
      if (active.current) { setBusy(false); timer.current = window.setTimeout(() => { setStatus(null); setSaved(undefined); }, 8000); }
    }
  };
  const send = async (prompt: string, typed = false) => {
    const p = prompt.trim();
    if (!p || preview || sending.current) return;
    sending.current = true;
    setBusy(true);
    window.clearTimeout(timer.current);
    const sentEdit = edit.current;
    const restore = () => { if (typed && edit.current === sentEdit) setText(prompt); };
    if (typed) setText("");
    setSaved(undefined);
    setStatus("Asking the Agent…");
    try {
      const how = await store.host.askAgent(p);
      if (!active.current) return;
      // With no model the question waits in the Agent's box, where a model can be connected: say so, and it is not asked yet.
      const waits = (how === "intent" || how === "view") && store.agentModel.peek() !== true && (await store.loadAgentModel()) === false;
      if (!active.current) return;
      if (how === "cancelled") restore();
      else if (!waits) store.noteSetup("asked");
      setStatus(waits ? "Your question is kept in the Agent. Connect a model there to send it." : how === "intent" ? "Sent to the Agent." : how === "cancelled" ? null : how === "pending" ? "Waiting for your approval in Requests." : "Opened the Agent with your question.");
    } catch (e) {
      if (!active.current) return;
      const error = asDashError(e);
      setStatus(error.code === "not_found" ? "The Agent isn't installed. Install it from the Library to ask."
        : error.code === "handoff_unconfirmed" ? error.message
        : error.code === "request_denied" ? "The Agent request wasn’t approved." : "Couldn't reach the Agent. Try again.");
      restore();
    } finally {
      sending.current = false;
      if (active.current) { setBusy(false); timer.current = window.setTimeout(() => setStatus(null), 5000); }
    }
  };
  return (
    <div class="greet">
      <div class="g-top">
        <h2 class="g-hello">Good {c.part}{name ? `, ${name}` : ""}</h2>
        <span class="g-date num">{c.date} · {c.time}</span>
      </div>
      <form class="composer" onSubmit={(e) => {
        e.preventDefault();
        const field = e.currentTarget.elements.namedItem("question");
        if (field instanceof HTMLInputElement) void send(field.value, true);
      }}>
        <input ref={box} name="question" class="c-in" value={text} placeholder="Ask the agent anything…" aria-label="Ask the agent anything" onInput={(e) => { edit.current++; setText(e.currentTarget.value); }}
          onKeyDown={(e) => {
            // A restored draft still needs a fresh Enter, not the repeat of the first press.
            if (e.key === "Enter" && e.repeat && !e.isComposing && e.keyCode !== 229) e.preventDefault();
          }} maxLength={4000} />
        <div class="c-bar">
          <div class="chips" role="group" aria-label="Suggestions">
            {(fresh ? FIRST_SUGGESTIONS : SUGGESTIONS).map((s) => <Chip key={s} disabled={preview || busy} onClick={() => void send(s)}>{s}</Chip>)}
          </div>
          <span class="g-status" role="status" aria-live="polite">{status}</span>
          {saved && <LinkButton size="inline" label="Open the note" onClick={() => store.open({ app: NOTES_APP, view: "main", params: { noteId: saved } })}>Open</LinkButton>}
          <span class="c-spacer" />
          {written && noteOk && <Button size="sm" kind="ghost" class="c-note" icon="note" title="Keep this in Notes, without asking the Agent" disabled={busy} onClick={() => void keepNote()}>Save as note</Button>}
          <button type="submit" class="c-send" aria-label="Send to the agent" disabled={preview || busy || !text.trim()}><Icon name="send" size={14} /></button>
        </div>
      </form>
    </div>
  );
}

interface InboxRun { id: string; conversationId: string; title: string; status: string; startedAt: number }
interface InboxData { runs?: InboxRun[]; conversations?: { id: string; title: string; bot?: boolean }[] }
// A run that failed or stopped needs a look, so its dot must not read as done.
const runDot = (status: string | undefined) => status === "running" ? "var(--agent)" : status === "error" || status === "interrupted" ? "var(--danger)" : status === "waiting" ? "var(--warn)" : "var(--ok)";
const validRuns = (data: InboxData | undefined) => (data?.runs ?? []).filter((r) => r && typeof r.id === "string" && typeof r.conversationId === "string");

/** How many things a built-in widget has waiting (shown as the count pill in its header), or undefined when it has no count. */
export function waitingCount(id: string, data: unknown): number | undefined {
  if (id !== "needs-you" || !data || typeof data !== "object") return undefined;
  const d = data as RequestsResult & InboxData;
  // The inbox also lists recent runs and bot reports to read, but "waiting" counts only what needs you: requests plus
  // runs waiting, failed or interrupted. The pulse chip counts the same (core/needs.ts), so the two never disagree.
  return (d.ok && Array.isArray(d.requests) ? d.requests.length : 0) + runsNeedingYou(d.runs).length;
}

function NeedsYou({ inst, state, preview }: { inst: Instance; state: WState; preview?: boolean }) {
  const store = useStore();
  const data = state.data as (RequestsResult & InboxData) | undefined;
  const inline = store.inline.value;
  const [selected, setSelected] = useState(0);
  const [keysHint, setKeysHint] = useState(false);
  const requests = data?.ok ? data.requests : [];
  const runs = validRuns(data);
  const count = requests.length + runs.length;
  // Approve or Deny (NTF-05): Mini raises its own approval card over the Dashboard, the person answers there, and the row
  // clears in place once the answer lands (Store.watchAnswer). Review, Enter and the foot link open the Requests page.
  const openRequests = (id?: string, decision?: string) => {
    store.open({ app: "core", view: "requests", params: id ? { request: id, decision } : undefined });
    if (id && decision && !preview) { store.watchAnswer(inst.id, id); store.say("Confirm it on Mini's own card. The row clears once you answer."); }
    else if (id) store.say("Opening Requests so you can confirm.");
  };
  const openRun = (r: InboxRun) => store.open({ app: "dev.mini.agent", view: "run", params: { runId: r.id } });
  useEffect(() => {
    if (preview || !count) return;
    const key = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? "") || e.altKey || e.ctrlKey || e.metaKey) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      if (e.key === "Enter" && target?.closest('button, a, summary, [role="button"], [role="tab"], [role="menuitem"]')) return;
      const index = Math.min(selected, count - 1);
      if (e.key === "j" || e.key === "ArrowDown") { e.preventDefault(); setSelected(Math.min(index + 1, count - 1)); }
      else if (e.key === "k" || e.key === "ArrowUp") { e.preventDefault(); setSelected(Math.max(index - 1, 0)); }
      else if (e.key === "Enter" || e.key === "o") { e.preventDefault(); if (index < requests.length) openRequests(requests[index]?.id); else { const run = runs[index - requests.length]; if (run) openRun(run); } }
      else if ((e.key === "a" || e.key === "d") && index < requests.length) {
        e.preventDefault();
        // No yes at medium or high risk from here: "a" only opens the request (TRUST-SPEC.md 5.11).
        const r = requests[index];
        const yes = e.key === "a" && !!r && dashboardMayAllow(r.risk);
        openRequests(r?.id, inline.on && (yes || e.key === "d") ? (e.key === "a" ? "approve" : "deny") : undefined);
      }
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  }, [preview, selected, count, requests, runs, inline.on]);
  const inboxScroller = useScrollCue<HTMLDivElement>([count]);
  if (!data) return null;
  return <div class="wv" aria-label="Needs you">
    {/* Not allowed to list: Requests itself is the way. Any other failure reads like every other tile's (Grid's Failed): what went wrong, and Retry. */}
    {!data.ok && (data.reason === "forbidden"
      ? <EmptyPanel size="compact" fill icon={null} title="Dashboard can't list your waiting requests yet. Open Requests to see them." action={{ label: "Open Requests", onClick: () => openRequests() }} />
      : <div class="failed" role="alert"><span class="e-ic bad"><Icon name="warn" size={16} /></span><div class="e-tx">{data.message}</div><button type="button" class="btn sm" onClick={() => store.refresh(inst.id)}>Retry</button></div>)}
    {!count && data.ok && <EmptyPanel size="compact" fill icon="check" title="All clear. Nothing is waiting for you." />}
    {count > 0 && <div class="wv-main dash-scroll" ref={inboxScroller} onFocusIn={() => setKeysHint(true)}
      onFocusOut={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setKeysHint(false); }}><ul class="list ny" role="list">
      {requests.map((r, i) => <li class={`li ny-i${selected === i ? " inbox-selected" : ""}`} key={r.id} onClick={() => setSelected(i)}>
        <span class="li-dot" style={{ background: r.risk === "high" ? "var(--danger)" : "var(--agent)" }} aria-hidden="true" />
        <span class="li-tx"><span class="li-t wrap">{r.summary}</span><span class="li-s">{[r.actorName, r.kind.replace("_", " "), ago(r.createdAt)].filter(Boolean).join(" · ")}{r.agentId && <>
          <span aria-hidden="true"> · </span><span class="ny-agent" data-outside={r.agentId.outside ? "" : undefined} title={r.agentId.text}><span class="sr-only">. Agent ID: </span>{r.agentId.short}</span>
        </>}</span></span>
        {r.risk !== "low" && <Pill kind={r.risk === "high" ? "danger" : "warn"}>{r.risk} risk</Pill>}
        <span class="ny-btns">{needsYouOffers(r.risk, inline.on).map((o) => (
          <Button key={o} size="sm" kind={o === "deny" ? "danger" : o === "once" ? "primary" : undefined} label={`${NEEDS_YOU_LABEL[o]}: ${r.summary}`}
            onClick={() => openRequests(r.id, o === "deny" ? "deny" : o === "once" ? "approve" : undefined)}>{NEEDS_YOU_LABEL[o]}</Button>
        ))}</span>
      </li>)}
      {runs.map((r, i) => { const conversation = data.conversations?.find((c) => c.id === r.conversationId); return <li class={`li ny-i${selected === requests.length + i ? " inbox-selected" : ""}`} key={r.id} onClick={() => setSelected(requests.length + i)}><button type="button" class="li-main" aria-label={`Open run: ${r.title}`} onClick={() => openRun(r)}><span class="li-dot" style={{ background: runDot(r.status) }} aria-hidden="true" /><span class="li-tx"><span class="li-t">{r.title || "Agent run"}</span><span class="li-s">{conversation?.bot ? "Bot" : "Agent"}{conversation?.title ? ` · ${conversation.title}` : ""} · {r.status}{r.startedAt ? ` · ${ago(r.startedAt)}` : ""}</span></span></button></li>; })}
    </ul></div>}
    {count > 0 && keysHint && <p class="muted org-note">j/k or ↑/↓ select · a allow once at low risk · d don't allow · Enter/o open</p>}
    {!inline.on && requests.length > 0 && <p class="muted org-note ny-note" role="note">{inline.lockedByOrg ? "Your organization asks you to decide requests in Requests, where you see the whole request." : "You chose to decide requests in Requests."}</p>}
    {(data.ok || data.reason !== "forbidden") && <div class="wv-foot"><LinkButton tone="muted" trailingIcon="right" onClick={() => openRequests()}>Open Requests</LinkButton></div>}
  </div>;
}

/** Marks a scrolling list whose rows continue below (or above), so the widget can fade that edge. */
export function useScrollCue<T extends HTMLElement>(deps: unknown[]) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const cue = () => {
      el.toggleAttribute("data-more-start", el.scrollTop > 1);
      el.toggleAttribute("data-more-end", el.scrollTop + el.clientHeight < el.scrollHeight - 1);
    };
    cue(); el.addEventListener("scroll", cue, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(cue) : null; ro?.observe(el);
    return () => { el.removeEventListener("scroll", cue); ro?.disconnect(); };
  }, deps);
  return ref;
}

const ACTOR_ICON: Record<string, string> = { agent: "agent", user: "user", external: "link", app: "box", system: "gear" };

function Activity({ state }: { state: WState }) {
  const store = useStore();
  const rows = (state.data as ActivityRow[] | undefined) ?? [];
  const scroller = useScrollCue<HTMLDivElement>([rows.length]);
  if (!state.data) return null;
  if (!rows.length) return <EmptyPanel size="compact" fill icon="history" title="Nothing has happened yet." body="Activity appears here as you and your agents use Mini." />;
  return (
    <div class="wv">
      <div class="wv-main dash-scroll" ref={scroller}>
      <ul class="list" role="list">
        {rows.map((r) => (
          <li class="li" key={r.id}>
            <button type="button" class="li-main" onClick={() => store.open({ app: "core", view: "activity" })} title="Open Activity">
              <span class="li-ic" style={{ color: r.result === "denied" || r.result === "error" ? "var(--danger)" : undefined }}><Icon name={ACTOR_ICON[r.actorKind] ?? "box"} size={14} /></span>
              <span class="li-tx"><span class="li-t">{activityTitle(r)}</span><span class="li-s">{activityBy(r)}</span></span>
              <span class="li-time num">{ago(r.at)}</span>
            </button>
          </li>
        ))}
      </ul>
      </div>
      <div class="wv-foot"><LinkButton tone="muted" trailingIcon="right" onClick={() => store.open({ app: "core", view: "activity" })}>All activity</LinkButton></div>
    </div>
  );
}

export async function openLink(store: Store, l: Partial<QuickLink>) {
  if (l.url) {
    let url: URL;
    try { url = new URL(l.url); } catch { store.say("That link is not a valid web address."); return; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    try {
      const result = await mini.intents.send({ intent: "open.url", data: { url: url.href } });
      if (result.ok || result.status === "cancelled" || result.status === "pending" || result.status === "denied") return;
    } catch { /* Standalone preview or a shell without intents: use the browser. */ }
    window.open(url.href, "_blank", "noopener,noreferrer");
    return;
  }
  if (l.app) store.open({ app: l.app, view: l.view });
}

function Links({ inst }: { inst: Instance }) {
  const store = useStore();
  const links = (Array.isArray(inst.input?.links) ? inst.input.links : []) as QuickLink[];
  const scroller = useScrollCue<HTMLDivElement>([links.length]);
  const own = !store.fixed.value && !!store.doc.value?.items.some((i) => i.id === inst.id);
  if (!links.length) {
    return <EmptyPanel size="compact" fill icon="link" title="No links yet." body="Add links to the apps and sites you use most."
      actions={own ? <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => { modal.value = { t: "settings", instance: inst }; }}>Add links</Button> : undefined} />;
  }
  return (
    <div class="links dash-scroll" ref={scroller}>
      <div class="lk-all" role="list">
      {links.map((l) => (
        <button type="button" role="listitem" class="lk" onClick={() => openLink(store, l)} title={l.url ?? `${l.app}${l.view ? ` · ${l.view}` : ""}`}>
          <span class="lk-ic"><Icon name={l.icon && l.icon.length < 20 ? l.icon : l.url ? "globe" : "box"} size={15} /></span>
          <span class="lk-t">{l.title}</span>
        </button>
      ))}
      </div>
      {own && <button type="button" class="lk lk-add" aria-label="Add a link" title="Add a link" aria-haspopup="dialog" onClick={() => { modal.value = { t: "settings", instance: inst, add: true }; }}><Icon name="plus" size={14} /></button>}
    </div>
  );
}

function ClockView() {
  const store = useStore();
  const c = clock(store.minute.value);
  return <div class="clockw"><div class="ck-time num">{c.time}</div><div class="ck-date">{c.date}</div></div>;
}

function Summary({ state }: { state: WState }) {
  const store = useStore();
  const d = state.data as { summary: AppSummary; widgets: number; today: number | null; capped: boolean; org?: boolean; tasks?: { open: number; due: number } | null } | undefined;
  if (!d) return null;
  return (
    <div class="sum">
      <div><Stat n={d.summary.count ?? "–"} label={d.summary.source === "apps" ? "apps installed" : "apps with actions"} size={28} /></div>
      <div title={d.summary.sessions === null ? "Dashboard is not allowed to list open sessions yet" : undefined}><Stat n={d.summary.sessions ?? "–"} label="open sessions" size={28} /></div>
      <div><Stat n={d.widgets} label="widgets available" size={28} /></div>
      <div><Stat n={d.today === null ? "–" : d.capped ? `${d.today}+` : d.today} label="actions today" size={28} /></div>
      {d.org && <>
        <div><Stat n={d.tasks?.open ?? "–"} label="open tasks assigned to me" size={28} /></div>
        <div><Stat n={d.tasks?.due ?? "–"} label="overdue or due within 7 days" size={28} /></div>
        <div class="sum-actions">
          <Button size="sm" onClick={() => store.open({ app: "dev.mini.teamboard" })}>Open Board</Button>
          <Button size="sm" onClick={() => store.open({ app: "dev.mini.portal" })}>Open Portal</Button>
        </div>
      </>}
    </div>
  );
}
