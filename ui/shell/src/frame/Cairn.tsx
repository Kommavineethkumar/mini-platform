// Cairn (Labs, `labs.cairn`; state/cairn.ts and state/cairnStore.ts): the stones list, opened from the palette ("Stones") or
// the sidebar's stones chip, and the chip itself. A draft is dashed and stays on this Mac; Keep is one press; a stone can be
// edited, given a time, taken down ("Not what I was doing") or reopened, which dissolves it. With the lab off none of this draws.
// The dialog wears the Share layout dialog's look (frame/shareLayout.css).
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, useFocusScope, useOverlayHold } from "@mini/kit";
import "./shareLayout.css";
import "./layoutPicker.css";
import "./cairn.css";
import { labCairn } from "../state/labs";
import { TIME_CHOICES, fadesAt, triggerText, whereLine, type Stone, type TimeChoice } from "../state/cairn";
import {
  cairnNow, editStone, keep, notWhatIWasDoing, putStoneBack, reopenStone, setStoneTime, stoneClock, stones, stonesOpen, takeDown, undoStone,
} from "../state/cairnStore";
import { openCore } from "../state/store";

/** The line the list and the Hand-off page carry while nothing is sent. */
export const STAY_LINE = "Stones stay on this computer for now. Mini never sends a stone you did not keep.";

/** Mounted with the other overlays (frame/FrameOverlays.tsx). */
export function CairnMount() {
  if (!labCairn.value || !stonesOpen.value) return null;
  return <StonesPanel />;
}

/** The sidebar's chip: how many stones wait. Nothing while the lab is off or there are none. */
export function CairnChip({ rail }: { rail?: boolean }) {
  if (!labCairn.value) return null;
  const list = stones.value;
  if (!list.length) return null;
  const draftCount = list.filter((s) => s.state === "draft").length;
  const label = `${list.length} ${list.length === 1 ? "stone" : "stones"}${draftCount ? `, ${draftCount} ${draftCount === 1 ? "draft" : "drafts"}` : ""}`;
  return (
    <button type="button" class="sb-scope cn-chip" aria-haspopup="dialog" aria-expanded={stonesOpen.value} aria-label={`Stones: ${label}`} title="Stones"
      onClick={() => { stonesOpen.value = true; }}>
      <Icon name="bookmark" size={12} />{!rail && <span class="t">{label}</span>}
    </button>
  );
}

/** A press on the dim backdrop (not the dialog) closes it. */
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

function when(t: number, now: number): string {
  const a = new Date(t), b = new Date(now);
  return a.toDateString() === b.toDateString() ? stoneClock(t) : `${a.toLocaleDateString([], { day: "numeric", month: "short" })}, ${stoneClock(t)}`;
}

/** Where a stone stands, in a few words. */
export function stoneMeta(s: Stone, now: number): string {
  if (s.state === "draft") return "Draft · stays on this computer until you keep it · goes at midnight";
  if (s.trigger) return `Kept · comes back ${triggerText(s.trigger, now, stoneClock)}`;
  return `Kept on this computer · goes at ${when(fadesAt(s), now)}`;
}

function StonesPanel() {
  const box = useRef<HTMLDivElement>(null);
  const close = () => { stonesOpen.value = false; };
  const backdrop = useBackdrop(close);
  useOverlayHold("cairn-stones");
  // A modal dialog: focus comes in on the first stone's first action (else Done), Tab stays inside, Escape closes, and focus goes
  // back to what had it before. Escape in a stone's edit field only ends the edit (StoneRow), so the list stays.
  useFocusScope(box, { trap: true, onEscape: close, canEscape: () => !document.activeElement?.closest(".cn-edit"), first: ".cn-stone button, .sl-ft .primary" });
  useEffect(() => {
    cairnNow.value = Date.now();
    const t = setInterval(() => { cairnNow.value = Date.now(); }, 30_000);
    return () => clearInterval(t);
  }, []);
  const list = stones.value;
  const now = cairnNow.value;
  const undo = undoStone.value;
  return (
    <div ref={backdrop} class="sl-modal" data-mle-ui="">
      <div ref={box} class="sl-dialog cn-dialog" role="dialog" aria-modal="true" aria-labelledby="cn-t" aria-describedby="cn-sub">
        <h2 id="cn-t">Stones</h2>
        <div id="cn-sub" class="sl-sub">When you leave a pane, Mini drafts a stone: where you were and what you were about to do. Private windows never draft a stone. {STAY_LINE}</div>
        {list.length ? (
          <ol class="cn-list" aria-label="Stones">
            {list.map((s) => <StoneRow key={s.id} s={s} now={now} />)}
          </ol>
        ) : (
          <div class="lp-empty">No stones yet. Leave a pane you were working in and Mini drafts one here.</div>
        )}
        <div class="sl-ft">
          {undo && <button type="button" class="sl-btn" onClick={() => { const b = putStoneBack(); if (b) cairnNow.value = Date.now(); }}>Put the stone back</button>}
          <button type="button" class="sl-btn" onClick={() => { close(); openCore("settings", "handoff"); }}>Hand-off settings</button>
          <span class="grow" />
          <button type="button" class="sl-btn primary" onClick={close}>Done</button>
        </div>
      </div>
    </div>
  );
}

function StoneRow({ s, now }: { s: Stone; now: number }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(s.about);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [editing]);
  const save = () => { editStone(s.id, text); setEditing(false); };
  const where = whereLine(s);
  return (
    <li class="cn-stone" data-state={s.state} aria-label={`${s.state === "draft" ? "Draft stone" : "Kept stone"}: ${where}`}>
      <div class="cn-where" title={where}>{where}</div>
      {editing ? (
        <input ref={input} class="lp-input cn-edit" aria-label="What you were about to do" value={text} maxLength={200}
          onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); save(); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(s.about); setEditing(false); }
          }} onBlur={save} />
      ) : (
        <div class="cn-about">{s.about}</div>
      )}
      <div class="cn-meta">{stoneMeta(s, now)}</div>
      <div class="cn-acts">
        {s.state === "draft" && <button type="button" class="sl-btn primary" onClick={() => keep(s.id)}>Keep</button>}
        <button type="button" class="sl-btn" onClick={() => { if (!reopenStone(s.id)) cairnNow.value = Date.now(); }}>Reopen</button>
        <button type="button" class="sl-btn" aria-pressed={editing} onClick={() => { setText(s.about); setEditing(!editing); }}>Edit</button>
        <select class="sl-btn cn-time" aria-label="Bring it back" value={s.trigger ? "set" : ""}
          onChange={(e) => {
            const v = (e.currentTarget as HTMLSelectElement).value;
            if (v === "set") return;
            setStoneTime(s.id, v ? (v as TimeChoice) : null);
          }}>
          {s.trigger ? <option value="set">{`Back ${triggerText(s.trigger, now, stoneClock)}`}</option> : <option value="">Bring it back…</option>}
          {TIME_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          {s.trigger && <option value="">No time</option>}
        </select>
        {s.state === "draft"
          ? <button type="button" class="sl-btn" onClick={() => notWhatIWasDoing(s.id)}>Not what I was doing</button>
          : <button type="button" class="sl-btn" onClick={() => takeDown(s.id)}>Take this stone down</button>}
      </div>
    </li>
  );
}
