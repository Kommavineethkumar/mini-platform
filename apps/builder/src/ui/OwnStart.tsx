// Start › Start with your own list (docs/design/builder-fields.md): what it is a list of, and what to keep of each. It opens in place
// and makes the app at once, with no model. The fields are the same rows as in the Fields panel (FieldRows.tsx).
import { Button, Field, Icon, IconButton, settle, SETTLE_SM } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MAX_NAME } from "../core/draftCreate";
import { type FieldRow, rowProblem, usedRows } from "../core/fieldRows";
import { firstRows, ownList } from "../core/ownList";
import type { OwnApp } from "../core/ready/own";
import { listWords, readListWords } from "../core/typedWords";
import { FieldRows } from "./FieldRows";

export interface OwnStartProps {
  /** Makes the app. It rejects with a sentence when that did not work. */
  onMake: (app: OwnApp) => Promise<void>;
  /** No model: this way in is as clear as the others. */
  prominent: boolean;
  /** Where a form that is not finished is kept (core/typedWords.ts). Absent: it goes with Start. */
  words?: { get: () => string | undefined; set: (text: string) => void };
}

export function useOwnStart(p: OwnStartProps | undefined): { entry: ComponentChildren; step: ComponentChildren } {
  const [open, setOpen] = useState(false);
  const entry = useRef<HTMLSpanElement>(null);
  if (!p) return { entry: null, step: null };
  const button = <span ref={entry}><Button {...(p.prominent ? {} : { kind: "ghost" as const, size: "sm" as const })} icon="list" onClick={() => setOpen(true)}>{p.prominent ? "Start a list" : "Or start with your own list"}</Button></span>;
  return {
    entry: p.prominent ? (
      <div class="bd-sheet-in" data-prominent="">
        <Icon name="list" size={20} />
        <p><b>Start with your own list</b><span class="muted small">Say what it is a list of and what to keep of each, and it is an app.</span></p>
        {button}
      </div>
    ) : <div class="bd-sheet-in">{button}</div>,
    step: open && <OwnStart onMake={p.onMake} words={p.words} onClose={() => { setOpen(false); setTimeout(() => entry.current?.querySelector("button")?.focus({ preventScroll: true }), 0); }} />,
  };
}

function OwnStart({ onMake, onClose, words }: Pick<OwnStartProps, "onMake" | "words"> & { onClose: () => void }) {
  const [was] = useState(() => readListWords(words?.get()));
  const [said, setSaid] = useState(was?.said ?? "");
  const [rows, setRows] = useState<readonly FieldRow[]>(() => was?.rows ?? firstRows());
  const made = useRef(false);
  useEffect(() => { if (!made.current) words?.set(listWords(said, rows, firstRows())); }, [said, rows]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!root.current) return;
    settle(root.current, SETTLE_SM);
    root.current.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
    root.current.scrollIntoView?.({ block: "nearest" });
  }, []);
  const used = usedRows(rows);
  const make = async () => {
    setTried(true);
    if (!said.trim()) { root.current?.querySelector<HTMLElement>("input")?.focus(); return; }
    if (used.length === 0 || rows.some((r) => rowProblem(r, rows))) {
      // The line that needs something takes the keyboard.
      const wrong = rows.findIndex((r) => rowProblem(r, rows));
      root.current?.querySelectorAll<HTMLElement>('input[aria-label^="Name of field"]')[Math.max(0, wrong)]?.focus();
      return;
    }
    setBusy(true);
    try { await onMake(ownList(said, rows)); made.current = true; words?.set(""); } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <section ref={root} class="bd-ready bd-own" aria-labelledby="bd-own-h"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !said.trim()) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div class="bd-ready-head">
        <Icon name="list" size={16} />
        <h3 id="bd-own-h">Your own list</h3>
        <span class="muted small" />
        <IconButton icon="x" size={14} label="Close" onClick={onClose} />
      </div>
      <Field label="What is it a list of?" placeholder="Plants, members, recipes" value={said} onInput={(v) => setSaid(v.replace(/[<>]/g, "").slice(0, MAX_NAME))}
        onEnter={() => root.current?.querySelector<HTMLElement>(".bd-row input")?.focus()} {...(tried && !said.trim() ? { error: "Say what it is a list of." } : {})} />
      <div>
        <span class="lbl" id="bd-own-rows">What do you want to keep of each?</span>
        <FieldRows rows={rows} onChange={setRows} label="What to keep of each" records />
        {tried && used.length === 0 && <p class="bd-row-wrong" role="alert">Name at least one thing to keep.</p>}
      </div>
      {problem && <p class="bd-row-wrong" role="alert">{problem}</p>}
      <div class="bd-ready-acts">
        <Button kind="primary" disabled={busy} onClick={() => { void make(); }}>{busy ? "Making it" : "Make the app"}</Button>
        <span class="muted small">Opens at once. You can change all of it afterwards.</span>
      </div>
    </section>
  );
}
