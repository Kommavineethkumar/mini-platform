// Test (docs/design/builder-test.md): the app live at different sizes, in light and in dark, with what is wrong beside it in plain
// words. A press on a problem shows where it is in the copy that has it; Fix puts it right and tests again. The copies keep nothing
// and send nothing. They are there only while this view is.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Icon, IconButton, motionLevel, Segmented, Select, Spinner, textScaleNow } from "@mini/kit";
import { isPreviewNote } from "../core/app/uses";
import { FRESH_SEED } from "../core/app/smoke";
import { tablesOf } from "../core/app/records";
import { FILLS, type FillId, fillKv } from "../core/testData";
import { buildAppDoc } from "../core/preview";
import { type AppError, type Finding, fitScale, headline, OWN_MAX, OWN_MIN, readAppError, SEVERITY_WORD, type SizeId, SIZES, stillThere, type Theme, toFix } from "../core/testRun";
import { drawFrame } from "./repaint";
import { TestJobs } from "./TestJobs";
import { channelOf, COPY_SANDBOX } from "./testCopies";
import type { Fix, Tester } from "./useTestFix";
import "./TestFix.css";

/** The button under the app. The number is there only when something is wrong. */
export function TestButton({ count, on, onToggle }: { count: number; on: boolean; onToggle: () => void }) {
  return (
    <Button size="sm" icon="check" class="bd-tf-btn" pressed={on} onClick={onToggle}
      title={on ? "Back to your app (Esc)" : count ? `See what to fix: ${count} found` : "See your app at every size, and what to fix"}>
      Test{count > 0 && <span class="bd-tf-n num"><span aria-hidden="true">{count}</span><span class="sr-only">, {count} to fix</span></span>}
    </Button>
  );
}

type Pick = SizeId | "all";
type Look = Theme | "both";
/** Room round the copies, between them, and under each for its name. */
const EDGE = 28, GAP = 28, UNDER = 58;
/** The narrowest a name under a copy gets; under a copy narrower than SMALL it stands on two lines. */
const LEAST = 104, SMALL = 170;
/** A test view narrower than this shows its findings in a sheet over the copies, and one size at a time. */
const NARROW = 760;
const KIND_OF_LIGHT: ReadonlySet<Finding["kind"]> = new Set(["faint", "vanish"]);

export function TestView({ tester: t, html, kv, theme, name, onClose }: { tester: Tester; html: string; kv?: Record<string, string>; theme: Theme; name: string; onClose: () => void }) {
  const root = useRef<HTMLElement>(null), ground = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0, all: 0 });
  useEffect(() => {
    const el = ground.current, box = root.current;
    if (!el || !box) return;
    const read = () => setRoom({ w: el.clientWidth, h: el.clientHeight, all: box.clientWidth });
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  const narrow = room.all > 0 && room.all < NARROW;
  const [picked, setPicked] = useState<Pick>("all");
  const pick: Pick = narrow && picked === "all" ? "phone" : picked;
  const [look, setLook] = useState<Look>(theme);
  const [screen, setScreen] = useState("");
  const tables = useMemo(() => tablesOf(html).length > 0, [html]);
  const [fill, setFill] = useState<FillId>("asis");
  const [open, setOpen] = useState<{ key: string; n: number } | null>(null);
  const [sheet, setSheet] = useState(false);
  const [px, setPx] = useState(t.own ?? 560);
  const [drag, setDrag] = useState<{ scale: number } | null>(null);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { if (sheet) setSheet(false); else onClose(); } };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [sheet, onClose]);

  const on = open ? t.findings.find((f) => f.key === open.key) : undefined;
  const themes: Theme[] = look === "both" ? ["light", "dark"] : [look];
  const sizes = pick === "all" ? SIZES.map((s) => ({ id: s.id as SizeId, label: s.label, px: s.px, tall: s.tall }))
    : pick === "own" ? [{ id: "own" as SizeId, label: "Your width", px, tall: 800 }] : SIZES.filter((s) => s.id === pick).map((s) => ({ ...s, id: s.id as SizeId }));
  const copies = themes.flatMap((th) => sizes.map((s) => ({ ...s, theme: th })));
  // One row, or a row for each of light and dark, whichever draws the app larger.
  const scaleFor = (rows: number) => fitScale({ w: room.w - EDGE, h: (room.h - EDGE) / rows }, rows === 1 ? copies : sizes, { gap: GAP, edge: 24, under: UNDER, least: LEAST });
  const rows = themes.length > 1 && scaleFor(2) > scaleFor(1) ? 2 : 1;
  const scale = drag?.scale ?? scaleFor(rows);
  // A screen that is blank until something is added is shown as it is then.
  const bare = on?.kind === "blank" && on.first?.empty === true;
  const inIt: FillId = bare ? "none" : tables ? fill : "asis";
  const start = useMemo(() => (inIt === "none" ? { ...FRESH_SEED } : inIt === "asis" ? kv : fillKv(html, inIt, kv) ?? kv), [inIt, kv, html]);

  const choose = (f: Finding) => {
    if (open?.key === f.key) { setOpen(null); return; }
    setOpen({ key: f.key, n: (open?.n ?? 0) + 1 });
    const first = f.first;
    if (!first) return;
    if (pick !== "all" && f.sizes.length && !f.sizes.includes(pick)) setPicked(f.sizes[0] ?? "phone");
    if (KIND_OF_LIGHT.has(f.kind) && look !== "both" && !f.themes.includes(look)) setLook(f.themes[0] ?? "light");
    // With the records it shows with, or back to the app's own.
    const needs = f.fills?.[0];
    if (needs ? !f.fills?.some((x) => x === fill) : fill !== "asis") setFill(needs ?? "asis");
    if (first.screen) setScreen(first.screen);
    if (narrow) setSheet(false);
  };
  const markFor = (size: SizeId, th: Theme): Finding | null => (on?.first && on.kind !== "blank" && on.sizes.includes(size) && (!KIND_OF_LIGHT.has(on.kind) || on.themes.includes(th)) ? on : null);
  const wrongAt = (size: SizeId, th: Theme) => t.findings.filter((f) => f.severity !== "minor" && f.sizes.includes(size) && (!KIND_OF_LIGHT.has(f.kind) || f.themes.includes(th))).length;
  const startDrag = (e: PointerEvent) => {
    const from = sizes[0]?.px ?? px, x = e.clientX, s = scale;
    if (!s) return;
    e.preventDefault();
    let at = from;
    setPx(from); setPicked("own"); setDrag({ scale: s });
    // The copies stand in the middle, so an edge moves half as far as the width grows.
    const move = (m: PointerEvent) => { at = Math.round(Math.min(OWN_MAX, Math.max(OWN_MIN, from + ((m.clientX - x) * 2) / s / copies.length))); setPx(at); };
    const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); setDrag(null); t.setOwn(at); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const later = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(later.current), []);
  const nudge = (by: number) => {
    const next = Math.min(OWN_MAX, Math.max(OWN_MIN, (sizes[0]?.px ?? px) + by));
    setPx(next); setPicked("own");
    clearTimeout(later.current);
    later.current = setTimeout(() => t.setOwn(next), 700);
  };
  const screens = t.result?.screens ?? [];
  const row = (list: typeof copies) => list.map((c, i) => (
    <Copy key={`${pick === "all" ? c.id : "one"}-${c.theme}`} {...c} scale={scale} small={list.some((x) => x.px * scale < SMALL)} html={html} {...(start ? { kv: start } : {})} name={name} screen={screen} mark={markFor(c.id, c.theme)} markKey={open?.n ?? 0} still={drag !== null}
      both={look === "both"} wrong={t.result && !(c.id === "own" && t.result.own !== c.px) ? wrongAt(c.id, c.theme) : null} onPick={pick === "all" ? () => setPicked(c.id) : undefined} onError={t.met}
      edge={pick !== "all" && i === list.length - 1 ? (
        // biome-ignore lint/a11y/useSemanticElements: a focusable, valued separator is the ARIA window-splitter pattern; <hr> cannot be one
        <div class="bd-tf-edge" role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Width of your app" aria-valuemin={OWN_MIN} aria-valuemax={OWN_MAX} aria-valuenow={c.px} aria-valuetext={`${c.px} pixels wide`}
          title="Drag to try another width" onPointerDown={startDrag} onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); nudge((e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 80 : 20)); } }} />
      ) : undefined} />
  ));

  return (
    <section ref={root} class={`bd-tf${narrow ? " narrow" : ""}`} aria-label="Test your app" tabIndex={-1}>
      <div class="bd-tf-main">
        <div class="bd-tf-bar">
          <Segmented<Pick> kind="choice" label="Size" value={pick} onChange={setPicked}
            items={[...(narrow ? [] : [{ value: "all" as const, label: "All sizes" }]), ...SIZES.map((s) => ({ value: s.id as Pick, label: s.label })), ...(pick === "own" ? [{ value: "own" as const, label: <span class="num">{px} px</span> }] : [])]} />
          <Segmented<Look> kind="choice" label="Light or dark" value={look} onChange={setLook} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "both", label: "Both" }]} />
          {screens.length > 1 && <Select ariaLabel="Screen" value={screens.includes(screen) ? screen : screens[0] ?? ""} options={screens.map((s) => ({ value: s, label: s }))} onChange={(s) => { setScreen(s); setOpen(null); }} width={150} />}
          {tables && <span class="bd-tf-in muted small" aria-hidden="true">Data</span>}
          {tables && <Select ariaLabel="What the app has in it" value={inIt} options={FILLS.map((f) => ({ value: f.id, label: f.label }))} onChange={(v) => { setFill(FILLS.find((f) => f.id === v)?.id ?? "asis"); setOpen(null); }} width={130} />}
          <span class="grow" />
          <IconButton icon="x" label="Close the test" onClick={onClose} shortcut="Esc" />
        </div>
        <div ref={ground} class={`bd-tf-ground${drag ? " dragging" : ""}`}>
          {scale > 0 && (rows === 2
            ? themes.map((th) => <div key={th} class="bd-tf-row">{row(copies.filter((c) => c.theme === th))}</div>)
            : <div class="bd-tf-row">{row(copies)}</div>)}
        </div>
      </div>
      <Findings t={t} html={html} open={on?.key ?? null} onOpen={choose} narrow={narrow} sheet={sheet} onSheet={setSheet} />
    </section>
  );
}

/** One live copy in the frame of a device. It runs in a sandbox of its own, and what comes out of it is an error or nothing. */
function Copy({ id, label, px, tall, theme, scale, small, html, kv, name, screen, mark, markKey, still, both, wrong, onPick, onError, edge }: {
  id: SizeId; label: string; px: number; tall: number; theme: Theme; scale: number; small: boolean; html: string; kv?: Record<string, unknown>; name: string; screen: string;
  mark: Finding | null; markKey: number; still: boolean; both: boolean; wrong: number | null; onPick?: () => void; onError: (e: AppError) => void; edge?: ComponentChildren;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const themeNow = useRef(theme);
  themeNow.current = theme;
  const page = useMemo(() => {
    const channel = channelOf();
    return { channel, doc: buildAppDoc(html, { theme: themeNow.current, textScale: textScaleNow(), ...(kv ? { kv } : {}), views: true, noted: true, test: { smooth: motionLevel() === "full" } }, channel) };
  }, [html, kv]);
  const say = (type: string, body: Record<string, unknown> = {}) => frame.current?.contentWindow?.postMessage({ mini_preview_cmd: 1, channel: page.channel, type, ...body }, "*");
  const up = useRef(false);
  useEffect(() => { up.current = false; }, [page]);
  useEffect(() => {
    const hear = (e: MessageEvent<unknown>) => {
      if (!e.source || e.source !== frame.current?.contentWindow || e.origin !== "null") return;
      const error = readAppError(e.data);
      if (error && !isPreviewNote(error.message)) onError(error);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [onError]);
  const ring = () => {
    const f = mark?.first;
    if (f) say("mark", { path: f.path, sel: f.sel, words: mark.kind === "tap" || mark.kind === "side" ? f.words : "", screen: f.screen, opener: f.opener ?? "" });
    else say("mark");
  };
  useEffect(() => { if (up.current) say("theme", { theme }); }, [theme]);
  useEffect(() => { if (up.current && screen) say("view", { name: screen }); }, [screen]);
  useEffect(() => { if (up.current) ring(); }, [mark?.key, markKey]);
  const loaded = () => {
    drawFrame(frame.current);
    up.current = true;
    say("theme", { theme: themeNow.current });
    if (screen) say("view", { name: screen });
    if (mark) setTimeout(ring, 200);
  };
  const window_ = id === "wide" || id === "own";
  return (
    <figure class={`bd-dev ${id}${small ? " small" : ""}`} data-theme-of={theme} style={{ "--s": String(scale) }}>
      {/* A window has the colours of what is in it. */}
      <div class={`bd-dev-body${window_ ? ` mini${theme === "dark" ? " dark" : ""}` : ""}`}>
        {window_ && <div class="bd-dev-top" aria-hidden="true"><i /><i /><i /><span class="ell">{name}</span></div>}
        <div class="bd-dev-glass" style={{ width: `${Math.round(px * scale)}px`, height: `${Math.round(tall * scale)}px` }}>
          <iframe ref={frame} title={`Your app, ${label.toLowerCase()}, ${theme}`} sandbox={COPY_SANDBOX} srcDoc={page.doc} onLoad={loaded} referrerpolicy="no-referrer"
            style={{ width: `${px}px`, height: `${tall}px`, transform: `scale(${scale})`, ...(still ? { pointerEvents: "none" } : {}) }} />
        </div>
        {edge}
      </div>
      <figcaption>
        {onPick ? <button type="button" class="bd-dev-name" onClick={onPick} title={`Show only the ${label.toLowerCase()} size`}>{label}</button> : <span class="bd-dev-name">{label}</span>}
        <span class="bd-dev-px num">{both ? `${theme === "dark" ? "Dark" : "Light"}, ` : ""}{px} px</span>
        {wrong !== null && (wrong === 0 ? <span class="bd-dev-ok" title="Nothing to fix here"><Icon name="check" size={12} /><span class="sr-only">Nothing to fix here</span></span> : <span class="bd-dev-bad num">{wrong} to fix</span>)}
      </figcaption>
    </figure>
  );
}

const SEV_ICON = { broken: "x", hard: "warn", minor: "info" } as const;

function Findings({ t, html, open, onOpen, narrow, sheet, onSheet }: { t: Tester; html: string; open: string | null; onOpen: (f: Finding) => void; narrow: boolean; sheet: boolean; onSheet: (on: boolean) => void }) {
  const fixed = [...t.fixes.values()].filter((x) => (x.state === "fixed" || x.state === "changed") && !stillThere(x.finding, t.findings));
  const main = t.findings.filter((f) => f.severity !== "minor"), small = t.findings.filter((f) => f.severity === "minor");
  const can = t.findings.filter(t.canFix).length, stuck = t.findings.length - can;
  const first = t.testing !== null && !t.result;
  const good = t.result !== null && toFix(t.findings) === 0 && !t.testing;
  const title = first ? "Testing your app" : t.result || t.findings.length ? headline(t.findings) : t.trouble ? "Not tested" : "Testing your app";
  const r = t.result;
  const looked = r && [t.own ? "4 sizes" : "3 sizes", "light and dark", r.screens.length > 1 ? `${r.screens.length} screens` : "", r.full ? "long names and a lot in it" : ""].filter(Boolean);
  const rowOf = (f: Finding) => <Row key={f.key} f={f} fix={t.fixes.get(f.key)} on={open === f.key} onOpen={() => onOpen(f)} t={t} html={html} />;
  const head = (
    <>
      <span class={`bd-tf-face ${first || (!r && !t.trouble) ? "wait" : good ? "good" : "bad"}`} aria-hidden="true">{first || (!r && !t.trouble) ? <Spinner size={18} label="" /> : <Icon name={good ? "check" : "warn"} size={18} />}</span>
      <span class="bd-tf-sum"><b>{title}</b><span class="muted small">{t.now ? (t.all ? `Fixing one at a time, ${main.length + small.length} left` : "One change at a time") : t.testing ? t.testing.said : looked ? `Looked at ${looked.join(", ")}` : ""}</span></span>
    </>
  );
  return (
    <aside class="bd-tf-panel" data-open={sheet ? "true" : undefined} aria-label="What the test found">
      <div class="bd-tf-head">
        {narrow ? <button type="button" class="bd-tf-pull" aria-expanded={sheet} onClick={() => onSheet(!sheet)}>{head}<Icon name={sheet ? "down" : "up"} size={16} /></button> : <div class="bd-tf-title" role="status">{head}</div>}
        {!t.testing && !t.now && (!narrow || sheet) && <IconButton icon="refresh" label="Test again" disabled={!t.free} onClick={t.again} />}
      </div>
      <div class="bd-tf-meter" data-on={t.testing ? "true" : undefined} aria-hidden="true"><i style={{ transform: `scaleX(${t.testing ? Math.max(0.04, t.testing.part) : 0})` }} /></div>
      <div class="bd-tf-list" hidden={narrow && !sheet}>
        {t.trouble && !t.testing && <p class="bd-tf-note bad" role="alert"><Icon name="warn" size={13} /> {t.trouble}</p>}
        {(can > 1 || t.all) && (
          <div class="bd-tf-all">
            {t.now ? <Button size="sm" icon="stop" onClick={t.stop}>Stop fixing</Button>
              : <Button size="sm" kind="primary" icon="wand" disabled={!t.free} onClick={t.fixAll} title="One at a time, each a version you can undo">Fix all</Button>}
            <span class="muted small">{t.now ? "What is done stays." : t.free ? "Each fix is a version you can undo." : "Waits for the change that is running."}</span>
          </div>
        )}
        {main.length > 0 && <ul class="bd-tf-items">{main.map(rowOf)}</ul>}
        {good && !small.length && <AllGood full={r?.full === true} tried={r?.tried === true} forms={(r?.forms ?? 0) > 0} />}
        {small.length > 0 && (<><h3 class="bd-tf-h">Small things</h3><ul class="bd-tf-items">{small.map(rowOf)}</ul></>)}
        {stuck > 0 && !t.model && <p class="bd-tf-note"><Icon name="info" size={13} /> {can ? `${stuck === 1 ? "One of these needs" : `${stuck} of these need`} a model.` : "These need a model."} Connect one, and Builder changes the app itself.</p>}
        <TestJobs t={t} html={html} />
        {fixed.length > 0 && (
          <><h3 class="bd-tf-h">Fixed</h3>
            <ul class="bd-tf-items done">{fixed.map((x) => (
              <li key={x.finding.key} class="bd-tf-item">
                <span class="bd-tf-sev ok"><Icon name="check" size={13} /></span>
                <span class="bd-tf-words"><b>{x.finding.title}</b><span class="muted small">{x.note}</span></span>
                {x.after === html && t.free && <Button size="sm" kind="ghost" onClick={() => t.undo(x.finding.key)}>Undo</Button>}
              </li>
            ))}</ul></>
        )}
      </div>
    </aside>
  );
}

function Row({ f, fix, on, onOpen, t, html }: { f: Finding; fix: Fix | undefined; on: boolean; onOpen: () => void; t: Tester; html: string }) {
  const doing = fix && (fix.state === "fixing" || fix.state === "testing") && t.now === f.key;
  const stays = fix && (fix.state === "still" || fix.state === "failed");
  const can = t.canFix(f);
  return (
    <li class={`bd-tf-item ${f.severity}`} data-on={on ? "true" : undefined} aria-busy={doing ? "true" : undefined}>
      <button type="button" class="bd-tf-pick" aria-expanded={on} onClick={onOpen} title={f.first && f.kind !== "blank" ? "Show where it is" : undefined}>
        <span class={`bd-tf-sev ${f.severity}`}><Icon name={SEV_ICON[f.severity]} size={13} /></span>
        <span class="bd-tf-words"><b>{f.title}</b><span class="muted small"><span class={`bd-tf-word ${f.severity}`}>{SEVERITY_WORD[f.severity]}</span>{f.where && <> · {f.where}</>}</span></span>
      </button>
      {!doing && fix?.state !== "waiting" && can && (
        <Button size="sm" icon="wand" disabled={!t.free} onClick={() => t.fix(f)} label={`${fix?.state === "still" ? "Try again" : "Fix"}: ${f.title}`} title={t.free ? "Put it right and test again" : "Wait for the change that is running."}>{fix?.state === "still" ? "Try again" : "Fix"}</Button>
      )}
      {fix?.state === "waiting" && <span class="bd-tf-wait muted small">Next</span>}
      {doing && <p class="bd-tf-doing small" role="status"><Spinner size={12} label="" /> {fix.state === "fixing" ? "Builder is putting it right" : fix.tried === "model" ? "Changed. Testing again" : "Trying a fix and testing again"}</p>}
      {stays && !doing && (
        <div class="bd-tf-still small" role="status"><span><b>{fix.state === "still" ? "Still there. " : ""}</b>{fix.note}</span>
          {fix.after === html && t.free && <Button size="sm" kind="ghost" onClick={() => t.undo(f.key)}>Undo</Button>}</div>
      )}
      {on && (
        <div class="bd-tf-more small">
          <p>{f.means}</p>
          <details><summary>Technical details</summary><pre>{f.exact}</pre></details>
        </div>
      )}
    </li>
  );
}

/** Nothing wrong: worth a moment, with what was looked at. */
function AllGood({ tried, forms, full }: { full: boolean; tried: boolean; forms: boolean }) {
  const lines = ["Fits a phone, a tablet and a wide screen", "Reads well in light and in dark", "Easy to tap, and every button has a name", ...(forms ? ["The forms for adding things fit as well"] : []), ...(full ? ["Holds up with long names and with a lot in it"] : []), ...(tried ? ["No error when its buttons were pressed"] : [])];
  return (
    <div class="bd-tf-good">
      <svg viewBox="0 0 96 96" width="96" height="96" aria-hidden="true"><circle class="halo" cx="48" cy="48" r="44" /><circle class="disc" cx="48" cy="48" r="32" /><path d="M35 49l9 9 18-19" /></svg>
      <ul>{lines.map((l) => <li key={l}><Icon name="check" size={13} /> {l}</li>)}</ul>
    </div>
  );
}
