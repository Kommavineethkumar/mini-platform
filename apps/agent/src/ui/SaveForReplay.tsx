// "Save for replay…" on a run's page: what goes into the file, looked at before it is saved. Passwords, card numbers and
// people's contact details are out already (core/redact-run.ts); the person can take out more words, and can add what Mini
// remembered. Nothing is written before they press Save, and the file goes only where their computer puts downloads.
import { Button, Checkbox, Dialog, Field } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { recordingOf, type RunRecording } from "../core/run-recording";
import type { Run } from "../core/types";
import { type Controller, plural } from "./controller";
import { downloadText } from "./export";

/** The words a person gave to take out: with commas between them. */
export const wordsToHide = (text: string): string[] => text.split(/[,\n]/).map((w) => w.trim()).filter((w) => w.length >= 2);

/** The file's own words, as they would be read: who said what, and what each step gave back. */
export function readable(rec: RunRecording): string {
  const told = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v) ?? "");
  const lines = [`You asked: ${rec.prompt}`];
  rec.turns.forEach((t, i) => {
    for (const s of rec.steers ?? []) if (s.after === i) lines.push(`You added: ${s.text}`);
    if (t.text.trim()) lines.push(`The agent: ${t.text}`);
    for (const u of t.uses) lines.push(`${rec.actions.find((a) => a.id === u.action)?.title ?? u.name}: ${told(u.input)}`, ...(u.result ? [`  ${told(u.result.output ?? u.result.error ?? u.result.status)}`] : []));
  });
  for (const a of rec.answers) if (a.status === "answered") lines.push(`You answered: ${a.text}`);
  for (const n of rec.notes ?? []) lines.push(`Mini remembered: ${n.text}`);
  return lines.map((l) => (l.length > 1_200 ? `${l.slice(0, 1_200)}…` : l)).join("\n");
}

export function SaveForReplay({ c, run, onClose }: { c: Controller; run: Run; onClose: (said?: string) => void }) {
  const [made, setMade] = useState<{ for: string; rec: RunRecording }>();
  const [failed, setFailed] = useState("");
  const [hide, setHide] = useState("");
  const [notes, setNotes] = useState(false);
  const words = wordsToHide(hide), asked = `${notes}\n${words.join("\n")}`, rec = made?.rec, remembered = run.ranWith?.notes?.length ?? 0;
  useEffect(() => {
    let live = true;
    // While they type, the file is made again once they stop.
    const t = setTimeout(async () => {
      try {
        const conv = await c.store.getConversation(run.rootConversationId ?? run.conversationId).catch(() => undefined);
        const next = await recordingOf({
          run, history: conv?.history, contextWindow: conv?.context?.window, actions: c.state.actions, agent: (c.init as { app?: { version?: string } } | undefined)?.app?.version,
          output: async (ref) => { const doc = await c.store.kv.get<{ text?: unknown }>(ref); return typeof doc?.text === "string" ? doc.text : undefined; },
          helper: (id) => c.store.getRun(id, { readOnly: true }),
          ...(notes ? { notes: async (ids) => (await c.memory.items(c.memoryContext(conv), { all: true })).filter((m) => ids.includes(m.id)).map((m) => ({ text: m.text, type: m.type })) } : {}),
          hide: words,
        });
        if (live) { setMade({ for: asked, rec: next }); setFailed(""); }
      } catch {
        if (live) setFailed("Could not read this run to save it.");
      }
    }, rec ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [run.id, asked]);
  const text = useMemo(() => (rec ? readable(rec) : ""), [rec]);
  const save = () => {
    if (!rec || !ready) return;
    const day = new Date(run.startedAt).toISOString().slice(0, 10);
    const ok = downloadText(`mini-run-${day}-${run.id.replace(/[^A-Za-z0-9]/g, "").slice(-6)}.json`, JSON.stringify(rec, null, 1), "application/json");
    if (ok) onClose("Saved as a file on this computer.");
    else setFailed("Could not save the file here.");
  };
  const places = rec ? (rec.hidden ?? 0) + (rec.swapped ?? 0) : 0;
  // The file on show may be a moment behind what was typed: it is saved only once it has caught up.
  const ready = made?.for === asked && !failed;
  return (
    <Dialog title="Save this run for a developer" width={560} onClose={() => onClose()}
      footer={<><Button onClick={() => onClose()}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={save}>Save file</Button></>}>
      <div class="rh-save">
        <p class="rh-note">Passwords, card numbers and contact details are taken out{places ? `, in ${plural(places, "place")} here` : ""}. Names and private matters stay in, so look through it first.</p>
        <Field label="Words to take out as well" value={hide} onInput={setHide} placeholder="Priya, Maple Street" hint="Put commas between them." />
        {remembered > 0 && <Checkbox checked={notes} onChange={setNotes} label={`Add what Mini remembered (${plural(remembered, "note")})`} sub="Only needed when the answer was odd because of something it remembered." />}
        <div class="lbl" id="rh-save-l">What is in the file</div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to be reached with the keyboard */}
        <pre class="rh-save-text" role="region" tabIndex={0} aria-labelledby="rh-save-l">{failed ? "" : rec ? text : "Reading the run…"}</pre>
        {failed && <p class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{failed}</p>}
      </div>
    </Dialog>
  );
}
