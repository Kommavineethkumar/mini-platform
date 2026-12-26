// Bring themes in from a file or from pasted text. What is found is drawn before anything is kept, and a file that is no theme says why.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Disclosure, FilePicker, TextArea } from "@mini/kit";
import { ACCEPT, FILE_MAX, filledWords, readThemes, type Found } from "./files";
import { issues, mendAll } from "./model";
import { LINES, type SampleId } from "./sample";
import { ThemePreview } from "./ThemePreview";
import type { ThemesApp } from "./useThemes";

interface Row { key: number; from: string; found: Found; on: boolean }
let keys = 0;

export function ThemeImport({ app, sample, onDone }: { app: ThemesApp; sample: SampleId; onDone: (added?: { id: string; said: string }) => void }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [bad, setBad] = useState<{ file: string; why: string }[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const add = (from: string, body: string) => {
    const r = readThemes(body, from);
    if (r.ok) setRows((l) => [...l, ...r.themes.map((found) => ({ key: ++keys, from, found, on: true }))]);
    else setBad((l) => [...l, { file: from || "The pasted text", why: r.error }]);
    return r.ok;
  };
  const files = async (list: File[]) => {
    const mine = ++turn.current;
    setBad([]);
    for (const f of list.slice(0, 20)) {
      if (f.size > FILE_MAX) { setBad((l) => [...l, { file: f.name, why: "This file is too large to be a theme." }]); continue; }
      const body = await f.text().catch(() => null);
      if (mine !== turn.current) return;
      if (body === null) setBad((l) => [...l, { file: f.name, why: "This file could not be opened." }]); else add(f.name, body);
    }
  };
  const chosen = rows.filter((r) => r.on);
  const patch = (key: number, p: Partial<Row>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const save = async () => {
    if (busy || !chosen.length) return;
    setBusy(true);
    const ids = await app.addAll(chosen.map((r) => r.found));
    setBusy(false);
    if (ids?.[0]) onDone({ id: ids[0], said: ids.length === 1 ? `Added “${chosen[0]!.found.name}”. Press it to use it.` : `Added ${ids.length} themes.` });
  };
  return (
    <Dialog class="timp" title="Import a theme" sub="From iTerm2, Windows Terminal, Alacritty, kitty, Ghostty, Xresources, a code editor, or Mini." width={720} typed={[rows.length, text]} onClose={() => onDone()}
      footer={<><span class="tg-gap" /><Button disabled={busy} onClick={() => onDone()}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !chosen.length} onClick={() => void save()}>{chosen.length > 1 ? `Add ${chosen.length} themes` : "Add theme"}</Button></>}>
      <FilePicker label="Theme files" multiple accept={ACCEPT} buttonLabel="Choose files" emptyText="Or drop them here" onFiles={(f) => void files(f)} />
      <Disclosure title="Paste it instead">
        <div class="timp-paste">
          <TextArea ariaLabel="A theme file’s text" mono rows={5} value={text} onInput={setText} placeholder={"background = #101418\nforeground = #e4e8ec\npalette = 1=#f28b82"} />
          <Button size="sm" disabled={!text.trim()} onClick={() => { setBad([]); if (add("", text)) setText(""); }}>Read it</Button>
        </div>
      </Disclosure>
      {!!bad.length && <ul class="timp-bad" role="alert">{bad.map((b) => <li key={b.file + b.why}><b>{b.file}</b> {b.why}</li>)}</ul>}
      {!!rows.length && (
        <ul class="timp-found" aria-label="Themes found">
          {rows.map((r) => {
            const hard = issues(r.found.colors).length, filled = filledWords(r.found);
            return (
              <li key={r.key} data-off={r.on ? undefined : ""}>
                <ThemePreview colors={r.found.colors} lines={LINES[sample === "yours" ? "tests" : sample]} />
                <div class="timp-words">
                  <Checkbox checked={r.on} onChange={(on) => patch(r.key, { on })} label={r.found.name} sub={r.from || undefined} />
                  {filled && <p>{filled}</p>}
                  {hard > 0 && <p>{hard === 1 ? "1 colour is" : `${hard} colours are`} hard to read. <Button size="sm" label={`Make ${r.found.name} easier to read`} onClick={() => patch(r.key, { found: { ...r.found, colors: mendAll(r.found.colors) } })}>Fix</Button></p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
