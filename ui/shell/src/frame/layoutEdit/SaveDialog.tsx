// Save: one personal layout ("My layout") and the workspaces it applies to. Discard throws the session away; Revert to original
// switches My layout off (Original, the edits kept for switching back). Also the editor's "Discard your changes?" question, drawn by the
// editor itself so it sits above the toolbar.
import { useEffect, useRef, useState } from "preact/hooks";
import { formatShortcut, useLeaving } from "@mini/kit";
import { activeWorkspaceId, contexts } from "../../state/store";
import { orderedWorkspaces } from "../../state/workspaceStepModel";
import { askingDiscard, discard, draft, revertToOriginal, saveLayout, saveOpen, saved, summarize, unsaved } from "../../state/layoutEdit";
import { captureCurrent, openShare, portalTarget } from "../../state/sharedLayouts";
import { EdIcon } from "./icons";

/** Keep Tab inside a dialog. */
function trap(e: KeyboardEvent) {
  if (e.key !== "Tab") return;
  const root = e.currentTarget as HTMLElement;
  const items = [...root.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
  if (!items.length) return;
  const first = items[0]!, last = items[items.length - 1]!;
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

function Check({ state, label, onToggle }: { state: boolean | "mixed"; label: string; onToggle: () => void }) {
  return (
    <button type="button" class="cb" role="checkbox" aria-checked={state === "mixed" ? "mixed" : state} aria-label={label} onClick={onToggle}>
      {state === true && <EdIcon name="check" size={11} />}
    </button>
  );
}

export function SaveDialog() {
  const list = orderedWorkspaces(contexts.value);
  const ids = list.map((w) => w.context.workspace);
  const here = activeWorkspaceId.value;
  const [picked, setPicked] = useState<Set<string>>(() => {
    const s = saved.peek();
    if (s.workspaces === "all") return new Set(ids.length ? ids : [here]);
    return new Set([...s.workspaces.filter((w) => ids.includes(w)), ...(here ? [here] : [])]);
  });
  const box = useRef<HTMLDivElement>(null);
  const modal = useLeaving<HTMLDivElement>();
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    box.current?.querySelector<HTMLElement>(".cb")?.focus();
    return () => { (opener.current as HTMLElement | null)?.focus?.(); };
  }, []);
  const changes = unsaved.value;
  const names = summarize(changes);
  const n = changes.length;
  const allState: boolean | "mixed" = ids.length > 0 && ids.every((i) => picked.has(i)) ? true : picked.size ? "mixed" : false;
  const toggle = (id: string) => { const s = new Set(picked); if (s.has(id)) s.delete(id); else s.add(id); setPicked(s); };
  const k = ids.filter((i) => picked.has(i)).length || (ids.length ? 0 : picked.size);
  const save = () => { void saveLayout(allState === true || !ids.length ? "all" : ids.filter((i) => picked.has(i))); };
  return (
    <div ref={modal} class="ed-ui ed-modal" data-mle-ui="" onPointerDown={(e) => { if (e.target === e.currentTarget) saveOpen.value = false; }}>
      <div ref={box} class="ed-dialog" role="dialog" aria-modal="true" aria-labelledby="mle-save-t" aria-describedby="mle-save-s" onKeyDown={trap as never}>
        <h2 id="mle-save-t">Save your layout</h2>
        <div class="sub" id="mle-save-s">Choose the workspaces that use your layout; the rest keep theirs.</div>
        <div class="edited"><EdIcon name="pen" size={14} /><span>Edited {n} region{n === 1 ? "" : "s"}{names.length ? <>: <b>{names.join(", ")}</b></> : null}</span></div>
        <ul class="ws-list" aria-label="Workspaces">
          <li class="ws all">
            <Check state={allState} label="All workspaces" onToggle={() => setPicked(allState === true ? new Set() : new Set(ids))} />
            <span class="nm">All workspaces</span><span class="n">{k} of {ids.length}</span>
          </li>
          {list.map((w) => {
            const id = w.context.workspace;
            const on = picked.has(id);
            return (
              <li key={id} class="ws">
                <Check state={on} label={w.label} onToggle={() => toggle(id)} />
                <span class="nm">{w.label}<small>{on ? "Will use your layout" : "Uses Original"}</small></span>
                {id === here && <span class="cur">Editing</span>}
              </li>
            );
          })}
        </ul>
        <div class="info"><EdIcon name="info" size={14} /><span>You have one personal layout. Any workspace can go back to <b>Original</b> from {formatShortcut("Mod+K")} → “Revert layout to original”.</span></div>
        <div class="ft">
          <button type="button" class="ed-btn ghost danger" onClick={() => void revertToOriginal()}>Revert to original</button>
          {portalTarget.value && (
            <button type="button" class="ed-btn ghost" title="Send this layout to someone, or make it a team layout" onClick={() => {
              const d = draft.peek();
              void captureCurrent("My layout", d ? { shell: d.store.shell, apps: d.store.apps } : undefined).then((b) => { saveOpen.value = false; openShare(b); });
            }}>Share…</button>
          )}
          <span class="grow" />
          <button type="button" class="ed-btn" onClick={discard}>Discard</button>
          <button type="button" class="ed-btn primary" disabled={!k && !!ids.length} onClick={save}>{allState === true || !ids.length ? "Save to all" : `Save to ${k} workspace${k === 1 ? "" : "s"}`}</button>
        </div>
      </div>
    </div>
  );
}

export function DiscardDialog() {
  const n = unsaved.value.length;
  const box = useRef<HTMLDivElement>(null);
  const modal = useLeaving<HTMLDivElement>();
  // "Keep editing" gives the keyboard back to where the question came up.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("button.primary")?.focus();
    return () => { if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true }); };
  }, []);
  return (
    <div ref={modal} class="ed-ui ed-modal" data-mle-ui="">
      <div ref={box} class="ed-dialog" role="alertdialog" aria-modal="true" aria-labelledby="mle-dis-t" aria-describedby="mle-dis-s" onKeyDown={trap as never}>
        <h2 id="mle-dis-t">Discard your layout changes?</h2>
        <div class="sub" id="mle-dis-s">You changed {n} region{n === 1 ? "" : "s"} and have not saved. Discarding puts back the layout you had.</div>
        <div class="ft">
          <span class="grow" />
          <button type="button" class="ed-btn" onClick={() => { askingDiscard.value = false; }}>Keep editing</button>
          <button type="button" class="ed-btn primary" onClick={discard}>Discard</button>
          <button type="button" class="ed-btn" onClick={() => { askingDiscard.value = false; saveOpen.value = true; }}>Save…</button>
        </div>
      </div>
    </div>
  );
}
