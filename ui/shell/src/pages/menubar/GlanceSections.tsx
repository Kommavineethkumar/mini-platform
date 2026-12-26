// The live sections of the menu bar popover, drawn from the glance model (state/glanceModel.ts). Each section draws
// nothing when it has nothing. A press is sent to the main shell and the row waits for its answer.
import * as MINI from "@mini/types/appIds";
import { useEffect, useRef, useState } from "preact/hooks";
import { ago, Chip, Icon, ListRow, useCountdown } from "@mini/kit";
import type { GlanceAct, GlanceActivity, GlanceLine, GlanceModel, GlanceRecent, GlanceRequest, GlanceWidget } from "../../state/glanceModel";
import type { GlanceBot } from "../../state/glanceChat";
import { menubarActivities, widgetKey } from "../../state/glanceModel";
import { sendGlanceAct } from "../../state/glancePresenter";
import { CLICK_GUARD_MS, UNDO_GLYPH } from "../../state/trustModel";
import { StainHint } from "../common/StainHint";
import { rowWhen } from "../../state/rowTime";
import { visibleInterval } from "../../state/visibleInterval";
import { UnfoldMark, Unfolded, unfoldedId } from "./WidgetUnfold";

/**
 * The click-through guard (TRUST-SPEC 5.10, safety rule 11): a button that grants stays disabled for 500 ms after its row
 * appears or what it shows changes (a request replaced under the pointer). Not an animation, so reduced motion keeps it.
 */
export function useGrantGuard(key: string): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    setArmed(false);
    const t = setTimeout(() => setArmed(true), CLICK_GUARD_MS);
    return () => clearTimeout(t);
  }, [key]);
  return armed;
}

/** What identifies a request row's content for the guard. */
export const requestKey = (r: GlanceRequest): string =>
  [r.id, r.summary, r.risk, r.inPlace ? 1 : 0, r.line ? [r.line.what, r.line.where, r.line.cost, r.line.undo, r.line.undoState,
    r.line.agent ? [r.line.agent.short, r.line.agent.text, r.line.agent.outside ? 1 : 0].join("/") : ""].join("|") : "", r.stain ?? ""].join("\u0000");

/** What a request row's buttons are named for a screen reader: the app and the summary, then its Stain hint (Labs) if any. */
export const requestLabel = (r: GlanceRequest): string =>
  (r.hidden ? "a request" : `${r.appName}, ${r.summary}${r.stain ? `. ${r.stain}` : ""}`);

/**
 * The Line form's two lines (TRUST-SPEC 5.11): "What → Where", then "Cost · Undo glyph and word". The glyph is never alone:
 * its words follow it. With Agent IDs (Labs), line 2 ends with who the MCP call signs in as, quietly, and the host's whole
 * sentence on hover; it is information only and changes no button.
 */
export function LineText({ line, cls }: { line: GlanceLine; cls: string }) {
  return (
    <>
      <span class={`${cls}-l1`} title={`${line.what} → ${line.where}`}>
        <span class="sr-only">What: </span>{line.what} <span aria-hidden="true">→</span><span class="sr-only">. Where: </span> {line.where}
      </span>
      <span class={`${cls}-l2`}>
        <span class="sr-only">Cost: </span>{line.cost} <span aria-hidden="true">·</span><span class="sr-only">. Undo: </span> {line.undoState !== "readonly" && <><span class={`${cls}-glyph`} data-undo={line.undoState} aria-hidden="true">{UNDO_GLYPH[line.undoState]}</span>{" "}</>}{line.undo}
        {line.agent && (
          <>
            {" "}<span aria-hidden="true">·</span>{" "}
            <span class={`${cls}-agent`} data-outside={line.agent.outside ? "" : undefined} title={line.agent.text}>
              <span class="sr-only">. Agent ID: </span>{line.agent.short}
            </span>
          </>
        )}
      </span>
    </>
  );
}

const FAILED = "That did not work";

/** Presses in flight and the last failure, per row key. A row ignores a second press while its first is unanswered. */
export function useActs() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Readonly<Record<string, string>>>({});
  const run = async (key: string, act: GlanceAct) => {
    if (busy.has(key)) return;
    setBusy((b) => new Set(b).add(key));
    setFailed((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== key)));
    const r = await sendGlanceAct(act);
    setBusy((b) => new Set([...b].filter((k) => k !== key)));
    if (!r.ok) setFailed((f) => ({ ...f, [key]: r.message || FAILED }));
  };
  return { busy, failed, run };
}

const open = (target: Extract<GlanceAct, { kind: "open" }>["target"]) => { void sendGlanceAct({ kind: "open", target }); };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * An activity's progress bar, shared with the notch island (`cls` picks the look): a fill for a known fraction, a sweep
 * while the amount is unknown (`null`), nothing when the activity has no progress. It is named after the activity.
 */
export function GlanceProgress({ value, label, cls }: { value: number | null | undefined; label: string; cls: "mb-bar" | "isl-bar" }) {
  if (value === undefined) return null;
  const pct = typeof value === "number" ? Math.round(Math.min(1, Math.max(0, value)) * 100) : null;
  return (
    <div class={`${cls}${pct === null ? " busy" : ""}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
      <span style={pct === null ? undefined : { transform: `translateX(${pct - 100}%)` }} />
    </div>
  );
}

/**
 * One waiting request (TRUST-SPEC 5.11, Line form): the app, the card's line, and Allow once with Don't allow only when the
 * line shows What, Where and Undo; otherwise Review, which opens the full card in Mini. Allow once waits out the guard.
 */
function RequestRow({ r, busy, failed, run }: { r: GlanceRequest; busy: boolean; failed?: string; run: (key: string, act: GlanceAct) => void }) {
  const armed = useGrantGuard(requestKey(r));
  const label = requestLabel(r);
  return (
    <div class="mb-req" data-risk={r.risk} data-line={r.line ? "" : undefined} data-busy={busy ? "" : undefined}>
      <div class="mb-req-text">
        {!r.hidden && <span class="app">{r.appName}</span>}
        {r.line && !r.hidden ? <LineText line={r.line} cls="mb-req" /> : <span class="sum">{r.summary}</span>}
        {r.stain && !r.hidden && <StainHint text={r.stain} class="mb-req-stain" />}
      </div>
      <div class="mb-req-acts">
        {r.inPlace ? (
          <>
            <button type="button" class="btn sm" data-needs disabled={busy} aria-label={`Don't allow: ${label}`} onClick={() => run(r.id, { kind: "decide", id: r.id, decision: "deny" })}>Don't allow</button>
            <button type="button" class="btn primary sm" disabled={busy || !armed} aria-label={`Allow once: ${label}`} onClick={() => run(r.id, { kind: "decide", id: r.id, decision: "allow" })}>Allow once</button>
          </>
        ) : (
          <button type="button" class="btn sm" data-needs aria-label={`Review in Mini: ${label}`} onClick={() => open({ request: r.id })}>Review</button>
        )}
      </div>
      {failed && <div class="mb-err" role="alert">{failed}</div>}
    </div>
  );
}

export function NeedsYou({ model }: { model: GlanceModel }) {
  const { busy, failed, run } = useActs();
  const total = model.counts.requests;
  if (!total) return null;
  return (
    <section class="mb-sec" aria-label="Needs you">
      <h2 class="mb-h">Needs you <span class="mb-count num" key={total} aria-hidden="true">{total}</span></h2>
      {model.requests.length === 0 && <div class="mb-note">{plural(total, "request")} waiting. Open Mini to review.</div>}
      {model.requests.map((r) => <RequestRow key={r.id} r={r} busy={busy.has(r.id)} failed={failed[r.id]} run={(k, a) => { void run(k, a); }} />)}
      {model.requestsMore > 0 && model.requests.length > 0 && (
        <ListRow title={`${model.requestsMore} more…`} onClick={() => open("requests")} />
      )}
    </section>
  );
}

/**
 * A running focus session's own entry (`@island` from an older Focus, whose line does not move). Where the Focus widget's row says
 * how long is left and has the same button, that row says it alone.
 */
const FOCUS_ENTRIES: readonly string[] = [`${MINI.focus}/block`, `${MINI.focus}/@island`];
const activitiesOf = (m: GlanceModel, withRows?: boolean) => {
  const row = withRows && m.widgets.some((w) => w.appId === MINI.focus && w.widget === "active" && w.text);
  return menubarActivities(m).shown.filter((a) => !row || a.ended || !FOCUS_ENTRIES.includes(a.key));
};

/** The time left of one that counts down ("12 min left"), else its own second line, else whose it is. */
const lineOf = (a: GlanceActivity, now: number): string =>
  a.endsAt === undefined || a.ended ? a.subtitle ?? a.appName : a.endsAt - now <= 60_000 ? "Under a minute left" : `${Math.ceil((a.endsAt - now) / 60_000)} min left`;

/** The time, for words that count minutes: looking twice a minute is enough, and nothing ticks when nothing `counts`. */
function useMinutes(counts: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!counts) return; setNow(Date.now()); return visibleInterval(() => setNow(Date.now()), 30_000); }, [counts]);
  return now;
}

/** What is running besides the Agent's runs (a copy, a timer), as rows of Working now. */
function Activities({ list }: { list: ReturnType<typeof activitiesOf> }) {
  const { busy, failed, run } = useActs();
  const now = useMinutes(list.some((a) => a.endsAt !== undefined && !a.ended));
  return (
    <>
      {list.map((a) => (
        <div class={`mb-act${a.ended ? " ended" : ""}`} key={a.key} data-acts={a.actions.length > 1 ? "many" : undefined}>
          <button type="button" class="mb-act-main" aria-label={`${a.appName}: ${a.title}`} onClick={() => open({ appId: a.appId })}>
            <span class="mb-act-ico" style={a.tint ? { color: `var(--${a.tint})` } : undefined}><Icon name={a.icon ?? "zap"} size={15} /></span>
            <span class="mb-act-text">
              <span class="ttl">{a.title}</span>
              <span class="sub">{lineOf(a, now)}</span>
            </span>
          </button>
          {a.actions.length > 0 && (
            <div class="mb-req-acts">
              {a.actions.map((x) => {
                const key = `${a.key}/${x.id}`;
                return <button type="button" class="btn sm" key={x.id} disabled={busy.has(key)} onClick={() => run(key, { kind: "activity", key: a.key, action: x.id })}>{x.label}</button>;
              })}
            </div>
          )}
          <GlanceProgress value={a.progress} label={`Progress: ${a.title}`} cls="mb-bar" />
          {a.actions.map((x) => failed[`${a.key}/${x.id}`]).filter(Boolean).slice(0, 1).map((m) => <div class="mb-err" role="alert" key={m}>{m}</div>)}
        </div>
      ))}
    </>
  );
}

/** What a row's app is drawn as here: the apps these lists mostly come from have their own kit icon. */
const ROW_ICON: Record<string, string> = { [MINI.agent]: "agent", [MINI.terminal]: "term", [MINI.builder]: "puzzle", [MINI.notes]: "note",
  [MINI.schedule]: "cal", [MINI.focus]: "clock", [MINI.teamboard]: "kanban", [MINI.vault]: "lock", [MINI.sysmon]: "cpu" };
export const rowIcon = (appId: string): string => ROW_ICON[appId] ?? "zap";

/** Runs at work and running activities, together: one list of what Mini is doing now. `withRows`: the widget rows are on this view too. */
export function WorkingNow({ model, withRows }: { model: GlanceModel; withRows?: boolean }) {
  const { busy, failed, run } = useActs();
  const work = model.work ?? [];
  const activities = activitiesOf(model, withRows);
  if (!work.length && !activities.length) return null;
  return (
    <section class="mb-sec" aria-label="Working now">
      <h2 class="mb-h">Working now</h2>
      {work.map((w) => (
        <div class="mb-act" key={w.key} data-waiting={w.waiting ? "" : undefined}>
          <button type="button" class="mb-act-main" aria-label={`${w.title}, ${w.line}. Open in ${w.appName}`} onClick={() => open({ work: w.key })}>
            <span class={`mb-act-ico${w.waiting ? "" : " is-live"}`} data-agent=""><Icon name={rowIcon(w.appId)} size={15} /></span>
            <span class="mb-act-text">
              <span class="ttl">{w.title}</span>
              <span class="sub">{w.line}</span>
            </span>
          </button>
          {w.canStop && (
            <button type="button" class="btn sm" aria-label={`Stop: ${w.title}`} disabled={busy.has(w.key)} onClick={() => { void run(w.key, { kind: "stop", key: w.key }); }}>Stop</button>
          )}
          {failed[w.key] && <div class="mb-err" role="alert">{failed[w.key]}</div>}
        </div>
      ))}
      <Activities list={activities} />
      <ListRow title="See everything in progress" onClick={() => open("progress")} />
    </section>
  );
}

/** "On now · 12 min left" while a session is on, else how long ago the row was left off. */
function recentWhen(r: GlanceRecent, now: number): string {
  const w = rowWhen(r, now), at = r.time?.end ?? r.at;
  return w && w.phase !== "over" ? [w.words, w.left].filter(Boolean).join(" · ") : at === undefined ? "" : ago(at);
}

/**
 * Chats and sessions to go back to. One of the Agent's chats goes on right here (`onHere`); one that has to stay in the Agent (a bot's,
 * a private one) opens there instead, as does everything else.
 */
export function PickUp({ model, onHere, onBot }: { model: GlanceModel; onHere: () => void; onBot: (b: GlanceBot) => void }) {
  const [going, setGoing] = useState("");
  const press = async (key: string, here?: true) => {
    if (going) return;
    const bot = here && model.bots?.find((b) => key.endsWith(`\u001f${b.id}`));
    if (bot) { onBot(bot); return; }
    if (!here) { open({ recent: key }); return; }
    setGoing(key);
    const r = await sendGlanceAct({ kind: "resume", key });
    setGoing("");
    if (r.ok) onHere(); else open({ recent: key });
  };
  const recent = model.recent ?? [];
  const now = useMinutes(recent.some((r) => r.time));
  if (!recent.length) return null;
  return (
    <section class="mb-sec" aria-label="Pick up where you left off">
      <h2 class="mb-h">Pick up where you left off</h2>
      <div class="mb-rows">
        {recent.map((r) => ({ r, when: recentWhen(r, now) })).map(({ r, when }) => (
          <button type="button" class="mb-row" key={r.key} aria-label={[r.title, r.appName, when].filter(Boolean).join(", ")} aria-busy={going === r.key ? "true" : undefined} onClick={() => { void press(r.key, r.here); }}>
            <Icon name={rowIcon(r.appId)} size={15} />
            <span class="t">{r.title}</span>
            {when && <span class="when num">{when}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * A widget's row: its glance, and its one button beside it ("Pause"), which works without opening Mini. A press just after the button
 * became another one (Pause, now Resume) was meant for the one before it, so it is let go. A row with more under it (`opens`) opens in
 * place, and folds when it is pressed again; any other opens its app.
 */
function WidgetRow({ w, model, opens, busy, failed, run }: { w: GlanceWidget; model: GlanceModel; opens: boolean; busy: boolean; failed?: string; run: (act: GlanceAct) => void }) {
  const under = opens && model.unfolded && widgetKey(model.unfolded) === widgetKey(w) ? model.unfolded : undefined;
  const more = opens ? { "aria-expanded": !!under, "aria-controls": under && unfoldedId(w), "data-unfolds": "", trail: <UnfoldMark open={!!under} /> } : {};
  const label = w.button?.label;
  const { subtitle: text } = useCountdown({ subtitle: w.text, endsAt: w.endsAt });
  const seen = useRef({ label, at: 0 });
  if (seen.current.label !== label) seen.current = { label, at: Date.now() };
  const press = () => { if (w.button && Date.now() - seen.current.at >= CLICK_GUARD_MS) run({ kind: "widget", appId: w.appId, widget: w.widget, id: w.button.id, label: w.button.label }); };
  const button = w.library
    ? <button type="button" class="btn sm" aria-label={`Open in Library: ${w.title}`} onClick={() => open(w.areas?.length ? { library: w.appId, areas: w.areas } : { library: w.appId })}>Open in Library</button>
    : label ? <button type="button" class="btn sm" aria-label={`${label}: ${w.title}`} disabled={busy} onClick={press}>{label}</button> : undefined;
  return (
    <>
      <ListRow class="mb-wg" icon={rowIcon(w.appId)} title={w.title} meta={text} actions={button} {...more}
        onClick={() => { if (opens) run({ kind: "unfold", appId: w.appId, widget: w.widget, on: !under }); else open({ appId: w.appId }); }} />
      {under && <Unfolded u={under} title={w.title} onRow={w.button} />}
      {failed && <div class="mb-err" role="alert">{failed}</div>}
    </>
  );
}

export function StatusRow({ model }: { model: GlanceModel }) {
  const { busy, failed, run } = useActs();
  if (!model.status.length && !model.widgets.length) return null;
  return (
    <section class="mb-sec" aria-label="Status">
      {model.status.length > 0 && (
        <div class="mb-chips">
          {model.status.map((s) => (
            <Chip key={s.appId} lead={<Icon name={s.icon} size={13} color={s.tint ? `var(--${s.tint})` : "var(--muted)"} />} onClick={() => open({ appId: s.appId })}>{s.text}</Chip>
          ))}
        </div>
      )}
      {model.widgets.map((w) => {
        const key = widgetKey(w);
        return <WidgetRow key={key} w={w} model={model} opens={!!model.unfolds?.includes(key)} busy={busy.has(key)} failed={failed[key]} run={(act) => { void run(key, act); }} />;
      })}
    </section>
  );
}

export function QuickActions({ model }: { model: GlanceModel }) {
  const { busy, failed, run } = useActs();
  if (!model.actions.length) return null;
  const error = model.actions.map((a) => failed[`${a.appId}/${a.id}`]).find(Boolean);
  return (
    <section class="mb-sec" aria-label="Quick actions">
      <div class="mb-quick">
        {model.actions.map((a) => {
          const key = `${a.appId}/${a.id}`;
          return (
            <Chip key={key} icon={a.icon ?? "zap"} disabled={busy.has(key)} onClick={() => run(key, { kind: "action", appId: a.appId, id: a.id })}>{a.label}</Chip>
          );
        })}
      </div>
      {error && <div class="mb-err" role="alert">{error}</div>}
    </section>
  );
}

/** Nothing waits for the person and nothing is at work. What they pinned or placed here says nothing about that. */
export const glanceIsQuiet = (m: GlanceModel): boolean => !m.counts.requests && !menubarActivities(m).shown.length && !m.work?.length;
