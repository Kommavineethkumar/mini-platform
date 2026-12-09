// Passing paper (Labs, `labs.paper`; state/passingPaper.ts): "Pass this pane…" and "What crossed" in a pane's View options menu,
// the dialog that lends, gives or copies a pane to someone, and the panel that lists what crossed with "End lend". A preview:
// nothing is sent, the record stays on this device, and both surfaces say so. With the lab off none of this draws. The dialog
// wears the Share layout dialog's look (frame/shareLayout.css) and finds people the same way (state/sharedLayouts.ts `findPeople`).
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, MenuItem, MenuSep, Segmented, Toggle, useFocusScope, useOverlayHold } from "@mini/kit";
import "./layoutPicker.css";
import "./shareLayout.css";
import "./passingPaper.css";
import { labPaper } from "../state/labs";
import type { ViewItem } from "../state/layout";
import { itemTitle, toast } from "../state/store";
import type { Person } from "../state/sharedLayouts";
import {
  MODE_WORDS, crossedOpen, endLend, entryText, giverKeeps, isActiveLend, lendEnd, paneStanding, paperNow, paperView, passDialogFor, recordPass,
  type CrossedEntry, type Holder, type PanePass, type PassMode,
} from "../state/passingPaper";

/** The Share layout dialog's people source, loaded when the dialog opens so the pane menu does not pull layout sharing in. */
const findPeople = (q: string): Promise<Person[]> => import("../state/sharedLayouts").then((m) => m.findPeople(q));

/** The line both surfaces carry while there is no network. */
export const PREVIEW_LINE = "Nothing is sent yet. This is a preview: Mini keeps a record on this device only.";

/** A pane's name as the log shows it: the view's own title, else the app's name. */
export function paneName(item: ViewItem): string {
  const t = itemTitle(item);
  return t.title ? `${t.app}: ${t.title}` : t.app;
}

/** The two menu items, for the pane's View options menu (frame/ViewActions.tsx). Nothing while the lab is off. */
export function PaperMenuItems({ item, onClose }: { item: ViewItem; onClose: () => void }) {
  if (!labPaper.value) return null;
  return (
    <>
      <MenuSep />
      <MenuItem icon="users" onClick={() => { onClose(); passDialogFor.value = { pane: { key: item.id, appId: item.appId, viewId: item.viewId, title: paneName(item) }, params: item.params }; }}>Pass this pane…</MenuItem>
      <MenuItem icon="history" onClick={() => { onClose(); crossedOpen.value = true; }}>What crossed</MenuItem>
    </>
  );
}

/** Mounted with the other overlays (frame/FrameOverlays.tsx). */
export function PassingPaperMount() {
  if (!labPaper.value) return null;
  const d = passDialogFor.value;
  return (
    <>
      {d && <PassDialog key={d.pane.key} />}
      {crossedOpen.value && <CrossedPanel />}
    </>
  );
}

/** A press on the dim backdrop (not the dialog) closes it, as the Share layout dialog does. */
function useBackdrop(close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const down = (e: PointerEvent) => { if (e.target === el) latest.current(); };
    el.addEventListener("pointerdown", down);
    return () => el.removeEventListener("pointerdown", down);
  }, []);
  return ref;
}

type Ends = "never" | "hour" | "today";
const LOCAL_PREFIX = "local:";

/** When a lend ends: never, in an hour, or at midnight tonight. */
export function endTime(ends: Ends, now: number): number | undefined {
  if (ends === "hour") return now + 60 * 60 * 1000;
  if (ends === "today") { const d = new Date(now); d.setHours(24, 0, 0, 0); return d.getTime(); }
  return undefined;
}

function PassDialog() {
  const d = passDialogFor.value as NonNullable<typeof passDialogFor.value>;
  const [mode, setMode] = useState<PassMode>("lend");
  const [canEdit, setCanEdit] = useState(false);
  const [ends, setEnds] = useState<Ends>("never");
  const [keepCopy, setKeepCopy] = useState(false);
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [who, setWho] = useState<Holder | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = () => { passDialogFor.value = null; };
  const backdrop = useBackdrop(close);
  useOverlayHold("passing-paper");

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { findPeople(q).then((p) => { if (live) setPeople(p); }, () => { if (live) setPeople([]); }); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  useFocusScope(box, { trap: true, autofocus: false });
  useEffect(() => { box.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(); }, []);

  const typed = q.trim();
  const offerName = typed.length > 0 && !people.some((p) => p.name.toLowerCase() === typed.toLowerCase());
  const standing = paneStanding(paperView.value, d.pane.key, Date.now());
  const blocked = standing.given ? `You gave this pane to ${standing.given.holder.name}. It is theirs now.`
    : standing.lend && mode !== "copy" ? `Lent to ${standing.lend.holder.name} now. End the lend in What crossed first, or send a copy.` : null;

  const go = () => {
    if (!who) return;
    const now = Date.now();
    const r = recordPass({ pane: d.pane, mode, holder: who, canEdit, until: mode === "lend" ? endTime(ends, now) : undefined, keepCopy: mode === "give" && keepCopy, params: d.params }, now);
    if (!r.ok) { setMsg(r.message); return; }
    close();
    toast(`${MODE_WORDS[mode].verb} ${r.pass.pane.title} to ${who.name}. Nothing was sent: this is a preview.`, { icon: "users", action: "What crossed", onAction: () => { crossedOpen.value = true; } });
  };

  return (
    <div ref={backdrop} class="sl-modal" data-mle-ui="">
      <div ref={box} class="sl-dialog" role="dialog" aria-modal="true" onKeyDown={(e) => { if (e.key === "Escape") close(); }} aria-labelledby="pp-t" aria-describedby="pp-preview">
        <h2 id="pp-t">Pass “{d.pane.title}”</h2>
        <div id="pp-preview" class="pp-preview">{PREVIEW_LINE}</div>

        <div class="sl-h">How</div>
        <Segmented<PassMode> label="How to pass it" value={mode} onChange={(m) => { setMode(m); setMsg(null); }}
          items={(["lend", "give", "copy"] as const).map((m) => ({ value: m, label: MODE_WORDS[m].label }))} />
        <div class="sl-sub" aria-live="polite" data-pp-means="">{MODE_WORDS[mode].means}</div>

        {mode === "lend" && (
          <>
            <div class="pp-row"><span id="pp-edit-l" class="grow">Can edit</span><Toggle on={canEdit} onChange={setCanEdit} label="Can edit" /></div>
            <div class="sl-h">Ends</div>
            <div class="sl-people" role="radiogroup" aria-label="When the lend ends">
              {([["never", "When I end it"], ["hour", "In one hour"], ["today", "At the end of today"]] as const).map(([v, l]) => (
                <label key={v} class="sl-opt"><input type="radio" name="pp-ends" checked={ends === v} onChange={() => setEnds(v)} />{l}</label>
              ))}
            </div>
          </>
        )}
        {mode === "give" && (
          <label class="sl-opt"><input type="checkbox" checked={keepCopy} onChange={() => setKeepCopy(!keepCopy)} />Keep a copy for me</label>
        )}

        <div class="sl-h">Pass to</div>
        <input class="lp-input" type="search" aria-label="Find a person" placeholder="Name or email" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
        <div class="sl-people" role="radiogroup" aria-label="People">
          {people.map((p) => (
            <label key={p.userId} class="sl-opt"><input type="radio" name="pp-who" checked={who?.userId === p.userId} onChange={() => setWho(p)} />{p.name}</label>
          ))}
          {offerName && (
            <label class="sl-opt"><input type="radio" name="pp-who" checked={who?.userId === LOCAL_PREFIX + typed} onChange={() => setWho({ userId: LOCAL_PREFIX + typed, name: typed })} />{typed}<small>just a name, for this preview</small></label>
          )}
          {!people.length && !offerName && <div class="lp-empty">No one found. Type a name to try it out.</div>}
        </div>

        {blocked && <Banner tone="warn">{blocked}</Banner>}
        {msg && <Banner tone="danger" role="status">{msg}</Banner>}
        <div class="sl-ft">
          <span class="grow" />
          <button type="button" class="sl-btn" onClick={close}>Cancel</button>
          <button type="button" class="sl-btn primary" disabled={!who || !!blocked} onClick={go}>Hand across</button>
        </div>
      </div>
    </div>
  );
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function when(t: number, now: number): string {
  const a = new Date(t), b = new Date(now);
  return a.toDateString() === b.toDateString() ? clock(t) : `${a.toLocaleDateString([], { day: "numeric", month: "short" })}, ${clock(t)}`;
}

/** Where a log line stands now, in a few words. */
export function standingText(e: CrossedEntry, p: PanePass | undefined, now: number): string {
  if (e.mode === "copy") return "Their own copy";
  if (e.mode === "give") return p && giverKeeps(p) === "copy" ? "Theirs now · you kept a copy" : "Theirs now";
  const end = p ? lendEnd(p, now) : e.endedAt !== undefined ? { at: e.endedAt, why: e.ended ?? "ended" } : undefined;
  if (end) return end.why === "expired" ? `Ended at its end time, ${when(end.at, now)}` : `You ended it, ${when(end.at, now)}`;
  return p?.until !== undefined ? `Lent now · until ${when(p.until, now)}` : "Lent now · until you end it";
}

function CrossedPanel() {
  const box = useRef<HTMLDivElement>(null);
  const close = () => { crossedOpen.value = false; };
  const backdrop = useBackdrop(close);
  useOverlayHold("what-crossed");
  useFocusScope(box, { trap: true, autofocus: false });
  useEffect(() => {
    paperNow.value = Date.now();
    const t = setInterval(() => { paperNow.value = Date.now(); }, 30_000);
    box.current?.querySelector<HTMLElement>(".sl-ft .primary")?.focus();
    return () => clearInterval(t);
  }, []);
  const view = paperView.value;
  const now = paperNow.value;
  const byId = new Map(view.passes.map((p) => [p.id, p]));
  const end = (p: PanePass) => {
    const r = endLend(p.id);
    paperNow.value = Date.now();
    toast(r.changed ? `Ended the lend of ${p.pane.title} to ${p.holder.name}.` : r.message, { icon: r.changed ? "check" : "info" });
  };

  return (
    <div ref={backdrop} class="sl-modal" data-mle-ui="">
      <div ref={box} class="sl-dialog" role="dialog" aria-modal="true" onKeyDown={(e) => { if (e.key === "Escape") close(); }} aria-labelledby="pp-x-t" aria-describedby="pp-x-preview">
        <h2 id="pp-x-t">What crossed</h2>
        <div id="pp-x-preview" class="pp-preview">{PREVIEW_LINE}</div>
        {view.log.length ? (
          <ol class="pp-log" aria-label="What crossed">
            {view.log.map((e) => {
              const p = byId.get(e.passId);
              const lend = p && isActiveLend(p, now) ? p : undefined;
              return (
                <li key={e.id} class={`pp-entry${lend ? " live" : ""}`}>
                  <div class="grow">
                    <div class="pp-what">{entryText(e)}</div>
                    <div class="pp-meta">{when(e.at, now)} · {standingText(e, p, now)}</div>
                  </div>
                  {lend && <button type="button" class="sl-btn" aria-label={`End lend of ${e.what} to ${e.to}`} onClick={() => end(lend)}>End lend</button>}
                </li>
              );
            })}
          </ol>
        ) : (
          <div class="lp-empty">Nothing yet. Pass a pane from its View options menu.</div>
        )}
        <div class="sl-ft">
          <span class="grow" />
          <button type="button" class="sl-btn primary" onClick={close}>Done</button>
        </div>
      </div>
    </div>
  );
}
