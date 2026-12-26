// Bring highlights in from a file. They are shown before any is added, none of them tells the person anything until they say so, and one
// that cannot be used says why.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, FilePicker } from "@mini/kit";
import { FILE_BYTES, addRules, readRules, saysOf, type FileRead } from "./model";
import { Swatch } from "./Preview";
import type { HighlightsApp } from "./useHighlights";

export function HighlightsImport({ app, onDone }: { app: HighlightsApp; onDone: (said?: string) => void }) {
  const [name, setName] = useState("");
  const [read, setRead] = useState<FileRead | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const take = async (f: File | undefined) => {
    if (!f) return;
    const mine = ++turn.current;
    const text = f.size > FILE_BYTES ? null : await f.text().catch(() => undefined);
    if (mine !== turn.current) return;
    const r: FileRead = text === null ? { ok: false, why: "This file is too large to hold highlights." } : text === undefined ? { ok: false, why: "This file could not be opened." } : readRules(text, app.rules);
    setName(f.name); setRead(r);
    setOff(new Set(r.ok ? r.found.filter((x) => x.known).map((x) => x.rule.id) : []));
  };
  const found = read?.ok ? read.found : [], chosen = useMemo(() => found.filter((f) => !f.why && !off.has(f.rule.id)), [found, off]);
  const save = async () => {
    if (busy || !chosen.length) return;
    setBusy(true);
    const ok = await app.change((l) => addRules(l, chosen.map((f) => f.rule)));
    setBusy(false);
    if (ok) onDone(chosen.length === 1 ? `Added “${chosen[0]!.rule.name}”` : `Added ${chosen.length} highlights`);
  };
  const more = read?.ok ? [read.unread ? `${read.unread} ${read.unread === 1 ? "entry" : "entries"} in it could not be read.` : "", read.over ? `Only the first ${found.length + read.unread} are shown.` : ""].filter(Boolean).join(" ") : "";
  return (
    <Dialog class="hl" title="Import highlights" sub="From a file that Terminal exported." width={560} typed={[found.length]} onClose={() => onDone()}
      footer={<><span class="hl-gap" /><Button disabled={busy} onClick={() => onDone()}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !chosen.length} onClick={() => void save()}>{chosen.length > 1 ? `Add ${chosen.length} highlights` : "Add highlight"}</Button></>}>
      <div class="hl-body">
        <FilePicker label="Highlights file" accept=".json" buttonLabel="Choose a file" emptyText="Or drop it here" fileNames={name ? [name] : []} onFiles={(f) => void take(f[0])} />
        {read && !read.ok && <p class="hl-problem" role="alert">{read.why}</p>}
        {!!found.length && (
          <>
            <ul class="hl-found" aria-label="Highlights in the file">{found.map(({ rule, why, known }) => (
              <li key={rule.id}>
                <Checkbox checked={!why && !off.has(rule.id)} disabled={!!why} label={rule.name} sub={why ? `${saysOf(rule)} · ${why}` : known ? `${saysOf(rule)} · You have this one` : saysOf(rule)}
                  onChange={(on) => setOff((was) => { const next = new Set(was); if (on) next.delete(rule.id); else next.add(rule.id); return next; })} />
                <Swatch rule={rule} theme={app.theme} />
              </li>
            ))}</ul>
            <p class="hl-note">{more && `${more} `}“Tell me” is off for all of them. Turn it on where you want it.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
