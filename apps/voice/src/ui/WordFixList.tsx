// "Words it gets wrong": the offer to remember a correction, above Recent, and the list with a line to add one, in Settings.
import { useId, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { FIX_TEXT_MAX, FIXES_MAX, type WordFix } from "../core/wordFixes";
import type { WordFixes } from "./useWordFixes";

const FAILED = "That could not be saved. Try again.";

/** After the person corrected one name: keep that for next time? Nothing is kept unless they say so. */
export function FixOffer({ fix, onKeep, onClose }: { fix: WordFix; onKeep: (fix: WordFix) => Promise<boolean>; onClose: (said: string) => void }) {
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const keep = async () => {
    if (busy) return;
    setBusy(true); setProblem("");
    const done = await onKeep(fix).catch(() => null);
    setBusy(false);
    if (done) onClose(`Voice will write “${fix.to}” from now on. Change this in Voice settings.`);
    else setProblem(done === false ? `Voice keeps ${FIXES_MAX} words. Remove one in Voice settings first.` : FAILED);
  };
  return (
    <section class="fix-offer" aria-label="Remember this correction">
      <p role="status">Always write “{fix.to}” when Voice hears “{fix.from}”?</p>
      <div class="btns"><Button size="sm" disabled={busy} onClick={() => void keep()}>Always do this</Button><Button size="sm" kind="ghost" onClick={() => onClose("")}>Not now</Button></div>
      {problem && <p class="fix-problem" role="alert">{problem}</p>}
    </section>
  );
}

export function WordFixSettings({ fixes }: { fixes: WordFixes }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const focus = () => form.current?.querySelector("input")?.focus();
  const add = async () => {
    if (!from.trim() || !to.trim()) return;
    setMsg("");
    const done = await fixes.add({ from, to }).catch(() => null);
    if (!done) { setMsg(done === null ? FAILED : from.trim() === to.trim() ? "Those are the same." : `Voice keeps ${FIXES_MAX} words. Remove one first.`); return; }
    setMsg(`Added “${to.trim()}”.`); setFrom(""); setTo("");
    focus();
  };
  const remove = async (f: WordFix) => {
    setMsg("");
    if (!(await fixes.remove(f.from).catch(() => false))) { setMsg(FAILED); return; }
    // What was removed waits in the boxes: Add puts it back, or it can be corrected first.
    setFrom(f.from); setTo(f.to);
    setMsg(`Removed “${f.from}”. Press Add to put it back.`);
    focus();
  };
  return (
    <section class="word-fixes" aria-labelledby={`${id}-h`}>
      <h4 id={`${id}-h`}>Words it gets wrong</h4>
      <p class="sub">When Voice hears one of these, it writes your word instead. They stay in Mini until you remove them.</p>
      {fixes.list.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul role="list">{fixes.list.map((f) => (
          <li key={f.from}><span class="ell">{f.from}</span><Icon name="right" size={12} /><span class="sr-only"> becomes </span><b class="ell">{f.to}</b><IconButton icon="x" label={`Remove “${f.from}”`} onClick={() => void remove(f)} /></li>
        ))}</ul>
      )}
      <form ref={form} onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input class="inp" aria-label="When Voice hears" placeholder="When it hears" value={from} maxLength={FIX_TEXT_MAX} onInput={(e) => { setFrom(e.currentTarget.value); setMsg(""); }} />
        <input class="inp" aria-label="Write this instead" placeholder="Write this" value={to} maxLength={FIX_TEXT_MAX} onInput={(e) => { setTo(e.currentTarget.value); setMsg(""); }} />
        <Button size="sm" type="submit" disabled={!from.trim() || !to.trim()}>Add</Button>
      </form>
      <p class="fix-said" role="status">{msg}</p>
    </section>
  );
}
