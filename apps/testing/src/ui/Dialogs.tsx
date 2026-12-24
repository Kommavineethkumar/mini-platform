// The values sheet, and the two dialogs for a collection as a file.
import { Banner, Button, Checkbox, Dialog, ErrorNote, Field, FilePicker, Icon, IconButton, LinkButton, Select, Sheet } from "@mini/kit";
import { useState } from "preact/hooks";
import { labelOf } from "../core/address";
import { MAX_FILE, type Opened, fileName, holdsSecrets, readFile, writeFile } from "../core/file";
import { sayPage } from "../core/pages";
import { secretValue } from "../core/secrets";
import { type NamedValue, newId } from "../core/types";
import { explain } from "../host";
import type { Tests } from "../model";

export function ValuesSheet({ m, onClose }: { m: Tests; onClose: () => void }) {
  const { values, kept } = m.state, set = m.activeSet(), [next, setNext] = useState(() => newId("n"));
  const put = (list: NamedValue[]) => m.changeValues((v) => { if (!set) { const id = newId("s"); return { sets: [{ id, name: "Test server", values: list }], active: id }; } return { ...v, sets: v.sets.map((s) => (s.id === set.id ? { ...s, values: list } : s)) }; });
  const rows = [...(set?.values ?? []), { id: next, name: "", value: "" } as NamedValue];
  const edit = (row: NamedValue, patch: Partial<NamedValue>) => {
    const { lost: _lost, ...rest } = row, now = { ...rest, ...(patch.value === undefined && row.lost ? { lost: true } : {}), ...patch };
    if (row.id === next) { setNext(newId("n")); put([...(set?.values ?? []), now]); } else put((set?.values ?? []).map((x) => (x.id === row.id ? now : x)));
  };
  const addSet = () => m.changeValues((v) => { const id = newId("s"), from = set?.values ?? [], first = v.sets.length ? v.sets : [{ id: newId("s"), name: "Test server", values: [] }]; return { sets: [...first, { id, name: first.some((s) => s.name === "Live server") ? "New set" : "Live server", values: from.map((x) => ({ ...x, id: newId("n") })) }], active: id }; });
  const dropSet = () => m.changeValues((v) => { const sets = v.sets.filter((s) => s.id !== set?.id); return { sets, active: sets[0]?.id ?? "" }; });
  const carried = Object.entries(kept);
  return (
    <Sheet title="Values" sub={<>Write a name in double braces, like <code>{"{{base}}"}</code>, in an address, a header or a body.</>} width={460} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div class="ts-values">
        {values.sets.length > 1 && set && (
          <div class="ts-values-set">
            <Select label="Set in use" value={set.id} options={values.sets.map((s) => ({ value: s.id, label: s.name || "Set without a name" }))} onChange={(active) => m.changeValues((v) => ({ ...v, active }))} />
            <Field label="Its name" value={set.name} onInput={(name) => m.changeValues((v) => ({ ...v, sets: v.sets.map((s) => (s.id === set.id ? { ...s, name } : s)) }))} />
            <IconButton icon="trash" label={`Delete the set ${set.name}`} onClick={() => { const before = m.state.values; dropSet(); m.say(`Deleted “${set.name}”`, () => m.changeValues(() => before)); }} />
          </div>
        )}
        <fieldset class="ts-pairs" aria-label="Values">
          {rows.map((v, i) => {
            const real = v.id !== next, secret = real && secretValue(v.name, v.value);
            return (
              <div key={v.id} class="ts-pair ts-pair-plain" data-secret={secret ? "" : undefined}>
                <input class="inp ts-pair-name" value={v.name} placeholder={real ? "" : "base"} aria-label="Name" spellcheck={false} autocapitalize="off" autocorrect="off" onInput={(e) => edit(v, { name: e.currentTarget.value.replace(/[{}]/g, "") })} />
                <input class="inp ts-pair-value" value={v.value} placeholder={v.lost ? "Type it again" : real ? "" : "https://api.example.com"} aria-label={real ? `Value of ${v.name || `row ${i + 1}`}` : "Value"} spellcheck={false} autocapitalize="off" autocorrect="off" onInput={(e) => edit(v, { value: e.currentTarget.value })} />
                {real ? <IconButton icon="x" size={14} label={`Remove ${v.name || `row ${i + 1}`}`} onClick={() => put((set?.values ?? []).filter((x) => x.id !== v.id))} /> : <span class="ts-pair-x" />}
                {(secret || (v.lost && !v.value)) && <p class="ts-pair-note"><Icon name="lock" size={12} />{secret ? "Looks like a password or key, so it is kept only until Tests closes." : "Passwords and keys are not saved, so this one is empty."}</p>}
              </div>
            );
          })}
        </fieldset>
        {values.sets.length < 2 && <p class="muted">Testing more than one server? <LinkButton size="inline" onClick={addSet}>Add a second set</LinkButton> with the same names, and switch between them in one press.</p>}
        {values.sets.length > 1 && <Button size="sm" icon="plus" onClick={addSet}>Add a set</Button>}
        {carried.length > 0 && <section class="ts-carried"><h3>Kept from answers</h3><p class="muted">These win over a value of the same name, and are gone when Tests closes.</p><ul>{carried.map(([name, k]) => <li key={name}><code>{name}</code><span class="ell" title={secretValue(name, k.value) ? undefined : k.value}>{secretValue(name, k.value) ? "hidden" : k.value}</span></li>)}</ul></section>}
      </div>
    </Sheet>
  );
}

/** The page checks recorded in the Browser, to add one to a collection. */
export function PagePicker({ m, to, onDone, onClose }: { m: Tests; to?: string; onDone: () => void; onClose: () => void }) {
  const pages = m.state.pages ?? [];
  return (
    <Dialog title="Add a page check" sub="Recorded in the Browser. It runs there, in its turn, when you run this collection." width={460} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      {pages.length ? <ul class="ts-keys">{pages.map((p) => <li key={p.id}><button type="button" onClick={() => { m.addPage(p, to); onDone(); }}><Icon name="globe" size={16} /><span><strong>{p.name}</strong><span>{sayPage({ check: p.id, host: p.host, steps: p.steps, blanks: [] })}{p.last ? `, ${p.last.ok ? "passed" : "failed"} last time` : ""}</span></span></button></li>)}</ul>
        : <p class="ts-hint">The Browser has no page checks to add any more.</p>}
    </Dialog>
  );
}

export function SaveDialog({ m, id, onClose }: { m: Tests; id: string; onClose: () => void }) {
  const c = m.setOf(id);
  if (!c) return null;
  const f = writeFile(c, m.activeSet());
  return (
    <Dialog title={`Save “${c.name}” as a file`} sub="Someone else can open it in Tests. It holds the requests, the checks and the values they use, and no past results." width={460} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" icon="download" onClick={() => { if (m.exportSet(id)) { onClose(); m.say(`Saved as “${fileName(c.name)}”`); } }}>Save file</Button></>}>
      {f.left.length ? <div class="ts-left"><h3>Left out, because a file can go anywhere</h3><ul>{f.left.map((s) => <li key={s}><Icon name="lock" size={12} />{s}</li>)}</ul></div> : <p class="ts-hint">Everything in this collection goes into the file. It holds no passwords or keys.</p>}
    </Dialog>
  );
}

export function OpenDialog({ m, onClose }: { m: Tests; onClose: () => void }) {
  const [file, setFile] = useState(""), [error, setError] = useState<string | null>(null), [o, setO] = useState<Opened | null>(null), [withValues, setWith] = useState(true);
  const read = async (f?: File) => {
    if (!f) return;
    setFile(f.name); setO(null); setError(null);
    if (f.size > MAX_FILE) { setError("That file is too large to open here."); return; }
    try { const r = readFile(await f.text()); if (r.ok) setO(r.opened); else setError(r.error); } catch (e) { setError(explain(e)); }
  };
  const reqs = o?.collection.requests ?? [], checks = reqs.reduce((n, r) => n + r.checks.length, 0);
  return (
    <Dialog title="Open a collection file" sub="From Tests, or a Postman collection (version 2.1). You see what is in it before anything is added, and nothing is sent." width={560} typed={reqs.length ? [file, withValues] : []} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!o || !reqs.length} onClick={() => { if (!o) return; m.addOpened(withValues ? o : { ...o, values: [] }); onClose(); }}>Add collection</Button></>}>
      <div class="ts-open">
        <FilePicker label="File" accept=".json,application/json" fileNames={file ? [file] : []} onFiles={(f) => void read(f[0])} />
        <ErrorNote error={error} />
        {o && <>
          <p class="ts-open-sum"><strong>{o.collection.name}</strong><span class="muted">{reqs.length} {reqs.length === 1 ? "request" : "requests"}, {checks} {checks === 1 ? "check" : "checks"}{o.from === "postman" ? ", from Postman" : ""}</span></p>
          {holdsSecrets(o) && <Banner tone="warn" title="This file holds a password or key." role="note">It works until Tests closes and is not saved. Ask whoever sent it to change it if the file went to others.</Banner>}
          {o.notes.length > 0 && <ul class="ts-notes">{o.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <ol class="ts-look" aria-label="Requests in the file">{reqs.map((r) => <li key={r.id}><span class="ts-verb">{r.method}</span><span><strong class="ell">{labelOf(r)}</strong><span class="ell mono" title={r.url}>{r.url}</span></span></li>)}</ol>
          {o.values.length > 0 && <Checkbox checked={withValues} onChange={setWith} label={`Add its ${o.values.length === 1 ? "value" : `${o.values.length} values`} too`} sub={`${o.values.slice(0, 6).map((v) => v.name).join(", ")}${o.values.length > 6 ? " and more" : ""}. A value you already have stays as it is.`} />}
        </>}
      </div>
    </Dialog>
  );
}
