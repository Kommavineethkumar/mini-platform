// History (core/versionHistory.ts, docs/design/builder-versions.md): the open app's versions on a timeline, with the picked one
// running beside it. Two can be compared, one can be named, and one can be put on screen again. Everything here is a look until
// Restore is pressed: the app itself, what it has saved and what people have are not touched.
import { Button, Dialog, Icon, IconButton, Segmented, Select, textScaleNow } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { MAX_CALLED } from "../core/app/history";
import { pictureDoc } from "../core/pictures";
import { buildAppDoc } from "../core/preview";
import type { Draft } from "../core/types";
import { byDay, canRestore, comparedFirst, differs, hiddenBy, madeFrom, stateWord, timelineOf, type TimelineVersion, versionName, versionSaid, versionTitle } from "../core/versionHistory";
import { rowKey } from "../core/versions";
import { motionNow } from "./motion";
import { CompareLayer } from "./PreviewPane";
import { firstScreen, keptPicture, pictureTaker } from "./readyPictures";
import { drawFrame } from "./repaint";
import { ScreenPictureFrame } from "./ScreenPictures";
import "./VersionHistory.css";

export interface VersionHistoryProps {
  draft: Draft;
  theme: "light" | "dark";
  /** What the app starts with here: the examples or rows its preview has. */
  sample?: Record<string, string>;
  /** A change is being made, so nothing can be restored. */
  busy: boolean;
  onRestore: (v: TimelineVersion) => Promise<void>;
  /** An empty name takes the name away. */
  onName: (v: TimelineVersion, name: string) => void;
  onClose: () => void;
}

/** Less than the live app may do: no dialogs over Builder and no downloads from a version that is only looked at. */
const LOOK_SANDBOX = "allow-scripts allow-forms";
/** An app is shown as a window this wide shows it, however small the place; a phone's in a window as narrow as one. */
const PAGE_WIDTH = 900, PHONE_WIDTH = 390;
const NARROW = "(max-width: 760px)";
/** Walking the timeline with the keys loads the version it stops on, not each one passed. */
const REST_MS = 140;
const ROW_PICTURE = 104;

type Taker = ReturnType<typeof pictureTaker>;

const timeOf = (at: number) => (at > 0 ? new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "");
const whenOf = (at: number) => (at > 0 ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Time not known");

function useNarrow(): boolean {
  const query = () => (typeof matchMedia === "function" ? matchMedia(NARROW) : null);
  const [narrow, setNarrow] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const q = query();
    if (!q) return;
    const read = () => setNarrow(q.matches);
    q.addEventListener?.("change", read);
    return () => q.removeEventListener?.("change", read);
  }, []);
  return narrow;
}

function useBox(ref: RefObject<HTMLElement>): { w: number; h: number } {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setBox((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return box;
}

/** `value`, once it has stood still for a moment. The first is there at once. */
function useRested<T>(value: T): T {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    if (Object.is(rested, value)) return;
    const t = setTimeout(() => setRested(() => value), REST_MS);
    return () => clearTimeout(t);
  }, [value]);
  return rested;
}

/** A version running in a frame of its own. `page`: how wide a window it is shown as; absent, as wide as its place. */
function Running({ v, theme, sample, page, name }: { v: TimelineVersion; theme: "light" | "dark"; sample?: Record<string, string>; page?: number; name: string }) {
  const place = useRef<HTMLDivElement>(null);
  const { w, h } = useBox(place);
  const doc = useMemo(() => (v.html === undefined ? "" : buildAppDoc(v.html, { theme, textScale: textScaleNow(), motion: motionNow(), ...(sample ? { kv: sample } : {}) })), [v.html, theme, sample]);
  const scale = page && w > 0 && w < page ? w / page : 1;
  return (
    <div class="bd-vh-run" ref={place}>
      {v.html === undefined ? <NotKept /> : (
        <iframe key={v.sha} title={name} sandbox={LOOK_SANDBOX} srcDoc={doc} referrerpolicy="no-referrer"
          onLoad={(e) => { drawFrame(e.currentTarget); e.currentTarget.dataset.shown = ""; }}
          style={scale < 1 ? { width: `${page}px`, height: `${Math.round(h / scale)}px`, transform: `scale(${scale})` } : undefined} />
      )}
    </div>
  );
}

function NotKept() {
  return (
    <div class="bd-vh-none">
      <Icon name="history" size={24} />
      <b>This version is no longer kept</b>
      <p class="muted">Builder keeps as many versions as fit, and the oldest go first. Name a version to keep it longest.</p>
    </div>
  );
}

/** A version's picture. It is taken, and drawn, only while its row is in sight, so a long timeline stays light. */
function Look({ v, theme, taker, wide }: { v: TimelineVersion; theme: "light" | "dark"; taker: Taker; wide: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((all) => setSeen(all[all.length - 1]?.isIntersecting === true), { rootMargin: "80px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const kept = v.html !== undefined;
  useEffect(() => {
    if (!seen || !kept) return;
    taker.want(v.sha, theme);
    return () => taker.leave(v.sha);
  }, [seen, kept, v.sha, theme, taker]);
  const doc = seen && kept ? keptPicture(v.sha, theme) : undefined;
  return (
    <span ref={box} class="bd-vh-look" {...(kept && !doc ? { "data-wait": "" } : {})}>
      <ScreenPictureFrame {...(doc ? { doc } : {})} width={wide} />
      {!kept && <span class="bd-vh-gone" aria-hidden="true"><Icon name="history" size={16} /></span>}
    </span>
  );
}

/** What stands beside a version's number: where it is now, in words. */
function Marks({ v }: { v: TimelineVersion }) {
  const state = stateWord(v);
  return (
    <>
      {state && <span class={`bd-vh-mark${v.state === "current" ? " on" : ""}`} title={v.state === "aside" ? "You went back before this version and made another change" : undefined}>{state}</span>}
      {v.published && <span class="bd-vh-mark out" title="The version people have">Published</span>}
    </>
  );
}

function Naming({ v, onSave, onCancel }: { v: TimelineVersion; onSave: (name: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(v.called ?? "");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  return (
    <form class="bd-vh-naming" onSubmit={(e) => { e.preventDefault(); onSave(text); }}>
      <input ref={field} class="inp" aria-label={`Name of version ${v.number}`} placeholder="For example: Before the redesign" maxLength={MAX_CALLED} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <Button type="submit" size="sm" disabled={!text.trim() || text.trim() === v.called}>Save name</Button>
      {v.called && <Button size="sm" kind="ghost" onClick={() => onSave("")}>Remove name</Button>}
      <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>
    </form>
  );
}

export function VersionHistory({ draft, theme, sample, busy, onRestore, onName, onClose }: VersionHistoryProps) {
  const all = useMemo(() => timelineOf(draft), [draft.app, draft.sent]);
  const narrow = useNarrow();
  const [key, setKey] = useState(() => all.find((v) => v.state === "current")?.key ?? all[0]?.key);
  const [only, setOnly] = useState<"all" | "named">("all");
  const [other, setOther] = useState<string | null>(null);
  const [way, setWay] = useState<"beside" | "slide">("beside");
  const [naming, setNaming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** The last name given or taken away, to undo it. */
  const [renamed, setRenamed] = useState<{ v: TimelineVersion; was: string; now: string } | null>(null);
  const [, taken] = useState(0);
  const pages = useRef(all);
  pages.current = all;
  const kv = useRef(sample);
  kv.current = sample;
  const [taker] = useState(() => pictureTaker(() => taken((n) => n + 1), async (sha, look) => {
    const html = pages.current.find((v) => v.sha === sha)?.html;
    if (html === undefined) return null;
    // One that could not be drawn in time shows the page as it starts.
    return (await firstScreen(html, look, { settles: true, ...(kv.current ? { kv: kv.current } : {}) })) ?? pictureDoc(html);
  }));
  useEffect(() => () => taker.stop(), [taker]);

  const picked = all.find((v) => v.key === key) ?? all.find((v) => v.state === "current") ?? all[0];
  const anyNamed = all.some((v) => v.called);
  const listed = only === "named" && anyNamed ? all.filter((v) => v.called) : all;
  const days = useMemo(() => byDay(listed), [listed]);
  const second = other === null ? undefined : all.find((v) => v.key === other);
  const comparing = picked && second && second.key !== picked.key ? second : undefined;
  const [after, before] = comparing && picked ? (all.indexOf(picked) < all.indexOf(comparing) ? [picked, comparing] : [comparing, picked]) : [];
  const shown = useRested(picked);
  const from = shown && madeFrom(all, shown);
  const changed = useMemo(() => (before && after ? differs(before, after) : shown && from && shown.html !== undefined ? differs(from, shown) : []), [before, after, shown, from]);
  const hidden = useMemo(() => (draft.app && shown && !comparing && canRestore(shown) ? hiddenBy(draft.app, shown) : []), [draft.app, shown, comparing]);

  // The picked row is in sight and has the keyboard as the timeline is walked.
  const list = useRef<HTMLDivElement>(null);
  const rowOf = (k: string | undefined) => [...(list.current?.querySelectorAll<HTMLElement>("[data-version]") ?? [])].find((el) => el.dataset.version === k);
  useEffect(() => { rowOf(picked?.key)?.scrollIntoView?.({ block: "nearest" }); }, [picked?.key, only]);
  const pick = (v: TimelineVersion) => { setNaming(false); setProblem(undefined); setKey(v.key); };
  const walk = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.key === "ArrowLeft" || e.key === "ArrowRight") return;
    if (e.target instanceof Element && e.target.closest("input, select, textarea, [role=slider], [role=radio], [role=tab], [role=option]:not([data-version])")) return;
    if ((e.key === "Home" || e.key === "End") && !list.current?.contains(e.target as Node)) return;
    const next = rowKey(Math.max(0, listed.findIndex((v) => v.key === picked?.key)), e.key, listed.length);
    const v = next === null ? undefined : listed[next];
    if (!v) return;
    e.preventDefault();
    pick(v);
    rowOf(v.key)?.focus({ preventScroll: true });
  };

  // The dialog keeps the first function it is given, so what Escape looks at is read here.
  const open = useRef(naming);
  open.current = naming;
  const closeNaming = () => { setNaming(false); requestAnimationFrame(() => rowOf(picked?.key)?.focus({ preventScroll: true })); };
  const name = (v: TimelineVersion, to: string) => {
    setRenamed({ v, was: v.called ?? "", now: to.trim() });
    onName(v, to);
    closeNaming();
  };
  const restore = async () => {
    if (!picked || !canRestore(picked) || busy || restoring) return;
    setRestoring(true);
    try { await onRestore(picked); } catch (e) { setProblem(e instanceof Error && e.message ? e.message : "This version could not be restored. Nothing was changed."); setRestoring(false); }
  };

  if (!picked) return null;
  const label = (v: TimelineVersion) => `${versionName(v)}${v.state === "aside" ? " (replaced)" : ""}`;
  const picks = all.filter((v) => v.html !== undefined && v.key !== picked.key);
  const single = narrow ? undefined : PAGE_WIDTH;
  const made = comparing || !shown ? undefined : [
    whenOf(shown.at),
    shown.from !== undefined ? `made from version ${shown.from}` : undefined,
    shown.restored !== undefined && shown.called ? `restored from version ${shown.restored}` : undefined,
  ].filter(Boolean).join(", ");
  const said = problem ?? (busy ? "Builder is making a change. You can restore a version when it is done."
    : renamed ? (renamed.now ? `${versionName(renamed.v)} is called “${renamed.now}”.` : `${versionName(renamed.v)} has no name now.`)
      : picked.state === "current" ? "This version is on screen." : hidden.length > 0 ? undefined : canRestore(picked) ? "Nothing is lost when you restore. The other versions stay here." : undefined);
  return (
    <Dialog class="bd-vh" title="History" sub={`${draft.name || draft.app?.header.name || "Your app"}, ${all.length === 1 ? "1 version" : `${all.length} versions`}`} width={1240} onClose={onClose} still
      first="[data-version][aria-selected=true]" canEscape={() => { if (open.current) { closeNaming(); return false; } return true; }}
      footer={(
        <>
          <p class={`bd-vh-said${problem ? " bad" : ""}`} role="status">
            {said && <span>{said}</span>}
            {!problem && !busy && renamed && <Button size="sm" kind="ghost" onClick={() => { onName(renamed.v, renamed.was); setRenamed(null); }}>Undo</Button>}
          </p>
          {picks.length > 0 && picked.html !== undefined && (
            <Button icon="split" pressed={Boolean(comparing)} onClick={() => setOther(comparing ? null : comparedFirst(all, picked)?.key ?? null)}>Compare</Button>
          )}
          {canRestore(picked) && <Button kind="primary" onClick={() => void restore()} disabled={busy || restoring} busy={restoring}>Restore this version</Button>}
        </>
      )}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows walk the timeline from anywhere in the window that has no use for them */}
      <div class="bd-vh-page" onKeyDown={walk}>
        <div class="bd-vh-side">
          {anyNamed && (
            <Segmented kind="choice" label="Which versions" value={only} onChange={(to) => {
              setOnly(to);
              const first = to === "named" && !picked.called ? all.find((v) => v.called) : undefined;
              if (first) pick(first);
            }} items={[{ value: "all", label: "All" }, { value: "named", label: "Named" }]} />
          )}
          <div class="bd-vh-list" role="listbox" aria-label="Versions, newest first" ref={list}>
            {days.map((d) => (
              // biome-ignore lint/a11y/useSemanticElements: a group of options is ARIA's listbox pattern
              <div key={`${d.day}-${d.versions[0]?.key}`} role="group" aria-label={d.day} class="bd-vh-day">
                <div class="bd-vh-dayname" aria-hidden="true">{d.day}</div>
                {d.versions.map((v) => (
                  <button key={v.key} type="button" role="option" data-version={v.key} data-state={v.state} aria-selected={v.key === picked.key} tabIndex={v.key === picked.key ? 0 : -1}
                    {...(v.key === comparing?.key ? { "data-other": "" } : {})} class="bd-vh-row" aria-label={versionSaid(v, whenOf(v.at))} onClick={() => pick(v)}>
                    <Look v={v} theme={theme} taker={taker} wide={ROW_PICTURE} />
                    <span class="bd-vh-text">
                      <span class="bd-vh-title">{v.called && <Icon name="bookmark" size={12} />}<span>{versionTitle(v)}</span></span>
                      <span class="bd-vh-meta num"><span>{versionName(v)}</span>{timeOf(v.at) && <span>{timeOf(v.at)}</span>}</span>
                      {(stateWord(v) || v.published) && <span class="bd-vh-marks"><Marks v={v} /></span>}
                    </span>
                  </button>
                ))}
              </div>
            ))}
            {all.length === 1 && <p class="bd-vh-first muted">Each change you make adds a version here, so you can always come back to this one.</p>}
          </div>
        </div>
        <section class="bd-vh-main" aria-label={comparing ? "Two versions compared" : "The version you picked"}>
          <header class="bd-vh-head">
            {comparing && before && after ? (
              <>
                <div class="bd-vh-pair">
                  <b class="ell">{label(picked)}</b>
                  <span class="muted">and</span>
                  <Select ariaLabel={`Compare ${label(picked)} with`} value={comparing.key} onChange={setOther} options={picks.map((v) => ({ value: v.key, label: `${label(v)}: ${versionTitle(v)}`.slice(0, 80) }))} />
                </div>
                <Segmented kind="choice" label="How to compare" value={way} onChange={setWay} items={[{ value: "beside", label: "Side by side" }, { value: "slide", label: "Slider" }]} />
              </>
            ) : naming ? <Naming key={picked.key} v={picked} onSave={(to) => name(picked, to)} onCancel={closeNaming} /> : shown && (
              <>
                <div class="bd-vh-what">
                  <h3 title={versionTitle(shown)}>{versionTitle(shown)}</h3>
                  <p class="muted"><span class="num">{versionName(shown)}</span><Marks v={shown} /><span class="num">{made}</span></p>
                  {shown.called && shown.ask && shown.restored === undefined && <p class="bd-vh-ask muted">You asked: {shown.ask}</p>}
                </div>
                {picked.called || narrow ? <IconButton icon={picked.called ? "edit" : "bookmark"} label={picked.called ? "Change the name" : "Name this version"} onClick={() => setNaming(true)} /> : <Button size="sm" icon="bookmark" onClick={() => setNaming(true)}>Name this version</Button>}
              </>
            )}
          </header>
          <div class="bd-vh-stage">
            {comparing && before && after ? (way === "slide" ? (
              <div class="bd-vh-one">
                <Running v={after} theme={theme} {...(sample ? { sample } : {})} name={label(after)} />
                {before.html !== undefined && <CompareLayer key={before.sha} before={{ html: before.html, ask: before.ask }} theme={theme} {...(sample ? { kv: sample } : {})} sandbox={LOOK_SANDBOX} words={{ before: label(before), after: label(after) }} />}
              </div>
            ) : [before, after].map((v, i) => (
              <figure key={i} class="bd-vh-one">
                <figcaption><b>{label(v)}</b><span class="ell muted">{versionTitle(v)}</span></figcaption>
                <Running v={v} theme={theme} {...(sample ? { sample } : {})} page={narrow ? PHONE_WIDTH : PAGE_WIDTH} name={label(v)} />
              </figure>
            ))) : shown && (
              <div class="bd-vh-one"><Running v={shown} theme={theme} {...(sample ? { sample } : {})} {...(single ? { page: single } : {})} name={label(shown)} /></div>
            )}
          </div>
          {hidden.length > 0 && (
            <p class="bd-vh-hides" role="note"><Icon name="info" size={14} /><span>This version doesn't show everything you can keep now: {hidden.slice(0, 3).join("; ")}{hidden.length > 3 ? `; and ${hidden.length - 3} more` : ""}. It stays saved, and shows again in a version that has it.</span></p>
          )}
          {changed.length > 0 && (
            <div class="bd-vh-changes">
              <h4>{before && after ? `What changed from ${versionName(before).toLowerCase()} to ${versionName(after).toLowerCase()}` : "What this version changed"}</h4>
              <ul>{changed.map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}
