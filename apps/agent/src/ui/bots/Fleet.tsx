// Fleet Home: every bot's state at a glance, ready-made bots in one click, and packs in and out as `.bot.json`.
// AGT-48: the chips Needs you / Idle / Scheduled filter the list, and a "Next run" column says when each bot runs next;
// each row keeps its detailed state (Circuit open, Needs attention, Recovering, Paused, On demand, Healthy).
import { Button, Checkbox, Chip, ChipGroup, EmptyPanel, Icon, Spinner, useListMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { BOT_ARCHETYPES } from "../../core/bot-pack";
import type { BotPackV2 } from "../../core/types";
import { type BotTone, TILE_WORDS, botHealth, failedRunsWait, failuresInARow, runtimeStanding, scopeLabel, whenText } from "../bot";
import { BotLookFace } from "../BotFace";
import type { Controller, UiState } from "../controller";
import { copyText } from "../copy";
import { BotImportError, MAX_PACK_BYTES, applyBotImport, downloadPack, errText, exportBots, loadFleet, packFileName, previewBotImport, type BotImportResult, type BotRuntimeState, type FleetBot } from "./actions";
import { archetypeTemplate } from "./draft";
import { LoadFailed } from "./LoadFailed";
import { nextRunAt } from "./roster";

/** A bot's one-word state in the fleet, and the colour it is said in. */
export interface FleetTone { tone: BotTone; label: string }

/**
 * The words and colour come from the shared vocabulary in `ui/bot.ts`, so a bot reads the same here as in its chat.
 * Only On demand is Fleet's own: it says how a bot starts, and never hides trouble.
 */
export function fleetTone(b: BotRuntimeState): FleetTone {
  const st = runtimeStanding(b);
  if (st.why === "ready" && b.triggerCount === 0) return { tone: "", label: TILE_WORDS.onDemand };
  return botHealth(st);
}

/** The small line under a bot's name in the fleet: its role, how many triggers are on, and what is wrong, in the words the chip uses. */
export function fleetSubline(b: Pick<BotRuntimeState, "role" | "triggerCount" | "consecutiveFailures" | "deadLetterCount">): string {
  return [
    b.role,
    `${b.triggerCount} trigger${b.triggerCount === 1 ? "" : "s"} on`,
    b.consecutiveFailures ? failuresInARow(b.consecutiveFailures) : "",
    b.deadLetterCount ? failedRunsWait(b.deadLetterCount) : "",
  ].filter(Boolean).join(" · ");
}

/** The fleet's counts, each with the colour it is shown in when it is not zero. A bot is in one of the first three. */
export function fleetStats(list: readonly BotRuntimeState[]): [label: string, count: number, tone?: string][] {
  const count = (f: (b: BotRuntimeState) => boolean) => list.filter(f).length;
  const paused = count((b) => b.paused);
  const open = count((b) => b.circuitState === "open");
  const dead = list.reduce((n, b) => n + b.deadLetterCount, 0);
  return [
    ["Bots", list.length],
    ["Running by themselves", count((b) => !b.paused && b.triggerCount > 0)],
    [TILE_WORDS.onDemand, count((b) => !b.paused && b.triggerCount === 0)],
    [TILE_WORDS["triggers-off"], paused, paused ? "warn" : undefined],
    [TILE_WORDS.circuit, open, open ? "danger" : undefined],
    [TILE_WORDS.retry, dead, dead ? "danger" : undefined],
  ];
}

/** The three simple groups the fleet's chips filter by. A bot is in exactly one. */
export type FleetGroup = "needs-you" | "idle" | "scheduled";

export const FLEET_GROUPS: { value: FleetGroup; label: string }[] = [
  { value: "needs-you", label: "Needs you" },
  { value: "idle", label: "Idle" },
  { value: "scheduled", label: "Scheduled" },
];

/**
 * Which chip a bot is under. Needs you: something waits on the person (an open circuit, dead letters, a run that waits
 * for an answer or that failed). Otherwise Scheduled when a schedule that is switched on says when it runs next, else
 * Idle (on demand, paused, or only woken by events). The detailed state stays on the row (`fleetTone`).
 */
export function fleetGroup(b: BotRuntimeState, next: number | undefined, waiting = false): FleetGroup {
  if (waiting || b.circuitState === "open" || b.deadLetterCount > 0 || b.lastStatus === "waiting" || b.lastStatus === "error") return "needs-you";
  return next !== undefined && !b.paused ? "scheduled" : "idle";
}

/** The fleet's "Next run" cell: when its soonest switched-on schedule fires, or a dash when nothing is scheduled. */
export function fleetNextRun(next: number | undefined, now = Date.now()): string {
  return next === undefined ? "—" : whenText(next, now);
}

/** Bots out as a pack: copy it, or save it as a file. */
export function PackExport({ c, ids, label = "Export pack" }: { c: Controller; ids: readonly string[]; label?: string }) {
  const [pack, setPack] = useState<BotPackV2 | undefined>();
  const [{ includeTests, includeState }, setOptions] = useState({ includeTests: true, includeState: false });
  const exportOptions = useRef({ includeTests, includeState });
  const generation = useRef(0);
  const exporting = useRef(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | undefined>();
  const [busy, setBusy] = useState(false);
  const idKey = JSON.stringify(ids);
  useLayoutEffect(() => {
    setPack(undefined);
    setNote(undefined);
    return () => { generation.current++; };
  }, [c, idKey]);
  const change = (key: keyof typeof exportOptions.current, value: boolean) => {
    generation.current++;
    exportOptions.current = { ...exportOptions.current, [key]: value };
    setOptions(exportOptions.current);
    setPack(undefined);
    setNote(undefined);
  };
  const make = async () => {
    if (exporting.current || !ids.length) return;
    exporting.current = true;
    const started = generation.current;
    setBusy(true);
    setNote(undefined);
    try {
      const next = await exportBots(c, ids, exportOptions.current);
      if (generation.current === started) setPack(next);
    } catch (e) {
      if (generation.current === started) {
        setPack(undefined);
        setNote({ ok: false, text: errText(e) });
      }
    } finally {
      exporting.current = false;
      setBusy(false);
    }
  };
  const text = pack ? JSON.stringify(pack, null, 2) : "";
  return (
    <div class="bsx-pack-export">
      <div class="bs-row">
        <Checkbox checked={includeTests} onChange={(v) => change("includeTests", v)} label="Include test cases" />
        <Checkbox checked={includeState} onChange={(v) => change("includeState", v)} label="Include working memory as starter state" />
      </div>
      <div class="bs-row">
        <Button size="sm" icon="download" disabled={busy || !ids.length} onClick={() => void make()}>{label}</Button>
        {pack && <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyText(text).then((ok) => setNote({ ok, text: ok ? "Copied the pack." : "Could not copy. Select the text below instead." }))}>Copy pack</Button>}
        {pack && <Button size="sm" kind="ghost" icon="download" onClick={() => setNote(downloadPack(pack) ? { ok: true, text: `Saved ${packFileName(pack)}.` } : { ok: false, text: "This frame cannot save files. Copy the pack instead." })}>Download {packFileName(pack)}</Button>}
      </div>
      {pack && <textarea class="inp bs-payload bsx-pack-json" rows={8} readOnly spellcheck={false} aria-label="Exported pack" value={text} />}
      {note && <div class={note.ok ? "bs-ok" : "bs-error"} role={note.ok ? "status" : "alert"}>{note.text}</div>}
    </div>
  );
}

/** A pack in: shown as a plan first (what it makes, what it changes, what each bot would be allowed), then applied. */
export function PackImport({ c, onImported }: { c: Controller; onImported?: (ids: string[]) => void }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<BotImportResult | undefined>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | undefined>();
  const file = useRef<HTMLInputElement>(null);
  const source = useRef({ text: "" });
  const reviewed = useRef<BotImportResult>();
  const pending = useRef(false);
  const showReview = (next?: BotImportResult) => { reviewed.current = next; setResult(next); };
  const edit = (raw: string) => {
    source.current = { text: raw };
    setText(raw);
    showReview();
    setNote(undefined);
  };
  useLayoutEffect(() => {
    showReview();
    setNote(undefined);
    return () => { source.current = { ...source.current }; reviewed.current = undefined; };
  }, [c]);
  const preview = async (pick?: File) => {
    if (pending.current) return;
    pending.current = true;
    let opened = source.current;
    setBusy(true);
    showReview();
    setNote(undefined);
    try {
      if (pick) {
        if (pick.size > MAX_PACK_BYTES) { showReview({ ok: false, errors: [`The pack must be at most ${MAX_PACK_BYTES / 1024} KB.`] }); return; }
        const raw = await pick.text();
        if (source.current !== opened) return;
        edit(raw);
        opened = source.current;
      }
      const next = await previewBotImport(c, opened.text);
      if (source.current === opened) showReview(next);
    } catch (e) {
      if (source.current === opened) showReview({ ok: false, errors: [errText(e)] });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const apply = async () => {
    if (pending.current || !result?.ok || reviewed.current !== result) return;
    pending.current = true;
    const opened = source.current;
    setBusy(true);
    try {
      const done = await applyBotImport(c, result);
      if (source.current === opened) {
        edit("");
        setNote({ ok: true, text: `Imported ${done.imported} bot${done.imported === 1 ? "" : "s"}: ${done.created.length} new, ${done.updated.length} updated.` });
      }
      onImported?.([...done.created, ...done.updated]);
    } catch (e) {
      if (source.current !== opened) return;
      const m = errText(e);
      // a busy bot, and everything before it put back: say which bot, in fewer words than the storage error
      if (e instanceof BotImportError && !e.left.length && /active or interrupted run/i.test(m)) setNote({ ok: false, text: `${e.failed} is busy right now, so nothing was imported. Import again when it is idle.` });
      else setNote({ ok: false, text: m });
      // a plan is good for one try: a bot the undo removed keeps its id retired, and the bots here may have changed
      const next = await previewBotImport(c, opened.text).catch(() => undefined);
      if (source.current === opened) showReview(next);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <div class="bsx-pack-import">
      <textarea class="inp bs-payload" rows={4} spellcheck={false} aria-label="Pack to import" value={text} placeholder={'Paste a .bot.json pack: { "schema": "mini.bot-pack/v2", "bots": [ … ] }'} onInput={(e) => edit(e.currentTarget.value)} />
      <div class="bs-row">
        <Button size="sm" icon="eye" disabled={busy || !text.trim()} onClick={() => void preview()}>Preview import</Button>
        <Button size="sm" kind="ghost" icon="file" disabled={busy} onClick={() => file.current?.click()}>Choose a .bot.json file</Button>
        <input ref={file} class="visually-hidden" type="file" accept=".json,application/json" aria-label="Pack file" tabIndex={-1} onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void preview(f); }} />
        {busy && <Spinner size={12} />}
      </div>
      {result && !result.ok && <div class="bs-error" role="alert">{result.errors.slice(0, 6).map((x, i) => <div key={i}>{x}</div>)}</div>}
      {result?.ok && (
        <div class="bsx-plan" role="group" aria-label="Import plan">
          <div class="bs-card-title">Import plan<span class="muted">Nothing is changed until you apply it</span></div>
          <ul class="bsx-list">
            {result.plan.map((p) => (
              <li class="bsx-plan-row" key={p.botId} data-action={p.action} data-slug={p.slug}>
                <Chip tone={p.action === "create" ? "ok" : "warn"}>{p.action === "create" ? "New bot" : "Updates"}</Chip>
                <b>{p.title}</b>
                <span class="muted">{p.addedScopes.length ? `gains ${p.addedScopes.map((x) => `${scopeLabel(x)} (${x})`).join(", ")}` : p.action === "create" ? "may use any app the Agent may use" : "gains no new actions"}</span>
              </li>
            ))}
          </ul>
          {result.warnings.length > 0 && <div class="bs-badge warn" role="status"><Icon name="warn" size={12} /><span>{result.warnings.slice(0, 6).join(" ")}</span></div>}
          <div class="bs-row"><Button size="sm" kind="primary" icon="upload" disabled={busy} onClick={() => void apply()}>{busy ? "Importing…" : `Apply import (${result.plan.length})`}</Button></div>
        </div>
      )}
      {note && <div class={note.ok ? "bs-ok" : "bs-error"} role={note.ok ? "status" : "alert"}>{note.text}</div>}
    </div>
  );
}

/**
 * A bot's face in its fleet row: its own look (its id when it was given none), its picture when this view has read it,
 * in the state its record says it is in. Beside the bot's name and its state chip it is decoration: the chip says the
 * state in words, and the tone dot keeps saying it in colour.
 */
export function FleetFace({ s, b }: { s: Pick<UiState, "botPictures">; b: BotRuntimeState }) {
  const src = b.look?.picture ? s.botPictures?.[b.id]?.src : undefined;
  // The shared face (BotFace.tsx): the same orb the chat list draws for this bot.
  return <BotLookFace look={{ seed: b.look?.seed || b.id, ...(b.look?.hue !== undefined ? { hue: b.look.hue } : {}), ...(b.look?.glyph ? { glyph: b.look.glyph } : {}), ...(b.look?.icon ? { icon: b.look.icon } : {}), ...(src ? { src, drawn: b.look?.drawn } : {}) }} state={runtimeStanding(b).state} size="sm" />;
}

/** The fleet at a glance. `onStart` opens the create flow on a template: a ready-made bot is made there, not on a click here. */
export function FleetHome({ c, s, onSelect, onStart }: { c: Controller; s: UiState; onSelect: (id: string) => void; onStart: (template: string) => void }) {
  const [fleet, setFleet] = useState<FleetBot[] | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [rev, setRev] = useState(0);
  const [only, setOnly] = useState<FleetGroup | undefined>();
  const stampOf = s.convs.filter((x) => x.bot).map((x) => `${x.id}:${x.updatedAt}`).join(",");
  useEffect(() => {
    let on = true;
    void loadFleet(c).then((f) => { if (on) { setFailed(undefined); setFleet(f); } }, (e) => { if (on) setFailed(errText(e)); });
    return () => { on = false; };
  }, [stampOf, rev, s.deadLetters.length]);
  const list = fleet ?? [];
  const stats = fleetStats(list);
  const now = Date.now();
  const rows = list.map((b) => {
    const next = nextRunAt({ botTriggers: b.triggers }, now);
    return { b, next, group: fleetGroup(b, next, !!s.sessions[b.id]?.waiting) };
  });
  const shown = only ? rows.filter((r) => r.group === only) : rows;
  const bots = useRef<HTMLUListElement>(null);
  useListMotion(bots, shown.map((r) => r.b.id), { view: only ?? "" });
  return (
    <div class="bsx-fleet">
      <section class="bs-card" aria-label="All bots">
        <div class="bs-card-title">All bots<Button size="sm" kind="ghost" icon="refresh" label="Look again at every bot" onClick={() => setRev((n) => n + 1)}>Refresh</Button></div>
        {failed === undefined && (
          <dl class="bsx-fleet-strip">
            {stats.map(([k, v, t]) => <div class={`bs-stat${t ? ` ${t}` : ""}`} key={k} data-stat={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
        )}
        {failed === undefined && fleet && list.length > 0 && (
          <ChipGroup label="Show bots" class="bsx-fleet-chips">
            {FLEET_GROUPS.map((g) => (
              <Chip key={g.value} pressed={only === g.value} tone={g.value === "needs-you" && rows.some((r) => r.group === "needs-you") ? "warn" : "neutral"} count={rows.filter((r) => r.group === g.value).length} onClick={() => setOnly((o) => (o === g.value ? undefined : g.value))}>{g.label}</Chip>
            ))}
          </ChipGroup>
        )}
        {failed !== undefined ? <LoadFailed what="your bots" reason={failed} onRetry={() => setRev((n) => n + 1)} /> : !fleet ? <div class="muted" role="status"><Spinner size={10} /> Loading your bots…</div> : list.length ? shown.length ? (
          <>
            <div class="bsx-fleet-head" aria-hidden="true"><span>Bot and state</span><span>Next run</span></div>
            <ul ref={bots} class="bsx-list bsx-fleet-list">
              {shown.map(({ b, next, group }) => {
                const t = fleetTone(b);
                return (
                  <li key={b.id} data-flip-key={b.id}>
                    <button type="button" class="bsx-fleet-row" data-bot={b.id} data-circuit={b.circuitState} data-group={group} onClick={() => onSelect(b.id)}>
                      <span class={`bs-dot ${t.tone}`} aria-hidden="true" />
                      <FleetFace s={s} b={b} />
                      <span class="bd-text"><span class="bd-t">{b.title}</span><span class="bd-s">{fleetSubline(b)}</span></span>
                      <Chip tone={t.tone || "neutral"}>{t.label}</Chip>
                      <span class="bsx-fleet-next" data-next={next ?? ""}><span class="visually-hidden">Next run: </span>{fleetNextRun(next, now)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : <EmptyPanel size="compact" icon={null} title={`No bots are ${FLEET_GROUPS.find((g) => g.value === only)?.label.toLowerCase() ?? "here"}.`} announce secondary={{ label: "Show every bot", onClick: () => setOnly(undefined) }} />
          : <EmptyPanel size="compact" icon={null} title="No bots yet" body="Start with a ready-made one below." />}
      </section>
      <section class="bs-card" aria-label="Ready-made bots">
        <div class="bs-card-title">Ready-made bots<span class="muted">Ready to run: each works on its own and remembers between runs</span></div>
        <ul class="bsx-archetypes">
          {BOT_ARCHETYPES.map((a) => (
            <li class="bsx-archetype" key={a.slug} data-archetype={a.slug}>
              <div class="bd-text">
                <span class="bd-t">{a.title}</span>
                <span class="bd-s">{[a.role, `${a.triggers?.length ?? 0} trigger${a.triggers?.length === 1 ? "" : "s"}`, `${a.testCases?.length ?? 0} test${a.testCases?.length === 1 ? "" : "s"}`, a.mode === "full" ? "full access" : a.mode === "ask" ? "asks before acting" : "read only"].filter(Boolean).join(" · ")}</span>
              </div>
              <Button size="sm" icon="plus" label={`Add ${a.title}`} onClick={() => onStart(archetypeTemplate(a.slug))}>Add</Button>
            </li>
          ))}
        </ul>
      </section>
      <section class="bs-card" aria-label="Bot packs">
        <div class="bs-card-title">Bot packs<span class="muted">Portable .bot.json</span></div>
        <div class="lbl">Import</div>
        <PackImport c={c} onImported={() => setRev((n) => n + 1)} />
        <div class="lbl">Export every bot</div>
        <PackExport c={c} ids={list.map((b) => b.id)} label="Export all bots" />
      </section>
    </div>
  );
}
