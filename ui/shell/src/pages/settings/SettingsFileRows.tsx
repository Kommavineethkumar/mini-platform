// Settings › General › Your settings as a file: save them, bring them back from one on this or another computer after a look at what would
// change, and undo that. What a file holds and how it is read is in settingsFile.ts; the settings themselves in settingsMove.ts.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, FilePicker, Icon } from "@mini/kit";
import { status } from "../../state/store";
import { agoSaid } from "../../frame/palette/undoTyped";
import type { PageProps } from "../common/shell";
import { Loading } from "../common/ui";
import { compareSettings, FILE_MOST_BYTES, fileName, looksSecret, readSettings, writeSettings, type Compared, type HereSetting, type PartChanges, type SettingsFile } from "./settingsFile";
import { bringBack, gatherSettings, lastBrought, undoBrought, whyNotHere, type Done } from "./settingsMove";
import { Setting, SettingGroup } from "./SettingsUi";
import { downloadText } from "./slowMomentLive";
import "./settingsMove.css";

const settings = (n: number) => (n === 1 ? "1 setting" : `${n} settings`);
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "");
const NEVER = "Sign-ins and the vault stay here too, and so does what the agent and apps are allowed to do.";

export function SettingsFileRows({ toast, onChanged }: { toast: PageProps["toast"]; /** Settings were set, so what is shown should be read again. */ onChanged: () => void }) {
  const [open, setOpen] = useState<"save" | "bring">();
  const [last, setLast] = useState(lastBrought);
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    const r = await undoBrought().catch(() => undefined);
    setBusy(false); setLast(lastBrought()); onChanged();
    toast(!r ? "Mini could not read your settings. Nothing was undone." : undoneWords(r));
  };
  return (
    <SettingGroup id="settings-file" title="Take your settings with you" sub="One file with how you set up Mini, for another computer or for safe keeping.">
      <Setting id="settings-save" title="Save my settings" sub="How Mini, its apps and Labs are set up, and your quicklinks. No passwords or keys."
        control={<Button onClick={() => setOpen("save")}>Save to a file</Button>} />
      <Setting id="settings-bring" title="Bring settings back" sub="See what a file would change here, and choose what comes back."
        control={<Button onClick={() => setOpen("bring")}>Choose a file</Button>} />
      {last && <Setting id="settings-undo" title="Brought back from a file" sub={`${settings(last.changes.length)}, ${agoSaid(last.at, Date.now()).toLowerCase()}. What you changed since then stays.`}
        control={<Button busy={busy} disabled={busy} onClick={() => void undo()}>Undo</Button>} />}
      {open === "save" && <SaveDialog onClose={() => setOpen(undefined)} toast={toast} />}
      {open === "bring" && <BringDialog onClose={(touched) => { setOpen(undefined); setLast(lastBrought()); if (touched) onChanged(); }} />}
    </SettingGroup>
  );
}

const undoneWords = (r: Done & { stayed: number }): string => [
  r.done ? `${settings(r.done)} ${r.done === 1 ? "is" : "are"} as before.` : "Nothing had to be put back.",
  r.stayed ? `${settings(r.stayed)} you changed since then stayed.` : "",
  r.failed.length ? `${settings(r.failed.length)} could not be put back.` : "",
].filter(Boolean).join(" ");

function useGathered(on = true) {
  const [here, setHere] = useState<Awaited<ReturnType<typeof gatherSettings>>>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!on) return;
    let live = true;
    gatherSettings().then((g) => { if (live) setHere(g); }, () => { if (live) setError("Mini could not read your settings. Try again in a moment."); });
    return () => { live = false; };
  }, [on]);
  return { here, error };
}

/** One part of the list with its tick; `children`: what is under it, once it is opened. */
function Part({ name, note, checked, onChange, open, onOpen, children }: { name: string; note: string; checked: boolean; onChange: (on: boolean) => void; open?: boolean; onOpen?: () => void; children?: ComponentChildren }) {
  return (
    <li class="sfile-part" data-open={open ? "" : undefined}>
      <div class="sfile-part-h">
        <Checkbox checked={checked} onChange={onChange} label={name} />
        {onOpen ? <button type="button" class="sfile-more" aria-expanded={!!open} aria-label={`${name}, ${note}`} onClick={onOpen}><span class="num">{note}</span><Icon name={open ? "up" : "down"} size={14} /></button> : <span class="sfile-n num">{note}</span>}
      </div>
      {open && children}
    </li>
  );
}

function SaveDialog({ onClose, toast }: { onClose: () => void; toast: PageProps["toast"] }) {
  const { here, error } = useGathered();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const all = here ? [...here.here.values()] : [], left = all.filter((s) => looksSecret(s.value)), can = all.filter((s) => !looksSecret(s.value));
  const parts = [...new Set(can.map((s) => s.part))].map((name) => ({ name, n: can.filter((s) => s.part === name).length }));
  const chosen = can.filter((s) => !off.has(s.part));
  const save = () => {
    const name = fileName(new Date());
    try { downloadText(name, writeSettings(chosen, status.peek()?.version ? `Mini ${status.peek()?.version}` : "Mini", new Date())); } catch { toast("Mini could not save the file."); return; }
    onClose();
    toast(`Your settings are in ${name}.`);
  };
  return (
    <Dialog title="Save my settings" sub={here ? `${settings(chosen.length)} as they are now.` : undefined} width={520} onClose={onClose}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!chosen.length} onClick={save}>Save the file</Button></>}>
      <div class="sfile">
        <div class="sfile-safe"><span class="sfile-safe-i" aria-hidden="true"><Icon name="shield" size={18} /></span><p><b>No passwords or keys.</b> {NEVER} The file is not locked, so anyone who has it can read it.</p></div>
        <ErrorNote error={error} />
        {!here && !error && <Loading rows={4} />}
        {parts.length > 0 && <ul class="sfile-parts" aria-label="What goes in the file">
          {parts.map((p) => <Part key={p.name} name={p.name} note={settings(p.n)} checked={!off.has(p.name)} onChange={(on) => { const next = new Set(off); if (on) next.delete(p.name); else next.add(p.name); setOff(next); }} />)}
        </ul>}
        {left.length > 0 && <p class="sfile-note">Left out, because {left.length === 1 ? "it looks like it holds" : "they look like they hold"} a password or a key: {left.map((s) => `${s.title} (${s.part})`).join(", ")}.</p>}
      </div>
    </Dialog>
  );
}

interface Seen { file: SettingsFile; here: ReadonlyMap<string, HereSetting>; compared: Compared }

function BringDialog({ onClose }: { onClose: (touched: boolean) => void }) {
  const [name, setName] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [seen, setSeen] = useState<Seen>();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [step, setStep] = useState<number>();
  const [result, setResult] = useState<Done & { canUndo?: boolean; words: string }>();
  const touched = useRef(false), asked = useRef(0);

  const take = async (f: File | undefined) => {
    if (!f) return;
    const turn = ++asked.current;
    setName(f.name); setError(undefined); setSeen(undefined); setBusy(true);
    const fail = (why: string) => { if (turn === asked.current) { setError(why); setBusy(false); } };
    if (/\.minibackup$/i.test(f.name)) { fail("This is a full backup, not a settings file. Bring it back in Settings, Privacy and security, under Backup and restore."); return; }
    if (f.size > FILE_MOST_BYTES) { fail("This file is far too large to hold Mini's settings."); return; }
    const text = await f.text().catch(() => undefined);
    if (text === undefined) { fail("Mini could not open this file."); return; }
    const file = readSettings(text);
    if (typeof file === "string") { fail(file); return; }
    try {
      const { here, apps } = await gatherSettings(file.settings);
      if (turn !== asked.current) return;
      const compared = compareSettings(file, here, (s) => whyNotHere(s, apps));
      setSeen({ file, here, compared });
      // A file that is not as Mini wrote it is looked through by the person, so nothing in it is chosen for them.
      setTicked(new Set(file.changed ? [] : compared.parts.flatMap((p) => p.changes.filter((c) => !c.ask).map((c) => c.id))));
      setOpened(new Set(compared.total <= 8 ? compared.parts.map((p) => p.name) : []));
      setBusy(false);
    } catch { fail("Mini could not read the settings here, so nothing was compared. Try again in a moment."); }
  };
  const chosen = useMemo(() => seen?.compared.parts.flatMap((p) => p.changes.filter((c) => ticked.has(c.id))) ?? [], [seen, ticked]);
  const go = async () => {
    if (!seen || !chosen.length || step !== undefined) return;
    touched.current = true;
    setStep(0);
    const r = await bringBack(seen.here, chosen, Date.now(), setStep);
    setStep(undefined);
    setResult({ ...r, words: r.done ? `${settings(r.done)} ${r.done === 1 ? "is" : "are"} as in the file.` : "Nothing was changed." });
  };
  const undo = async () => {
    setStep(0);
    const r = await undoBrought(setStep).catch(() => undefined);
    setStep(undefined);
    setResult(r ? { ...r, canUndo: false, words: undoneWords(r) } : { done: 0, failed: [], canUndo: true, words: "Mini could not read your settings. Nothing was undone." });
  };
  // Closing half way would leave a person not knowing what was set.
  const close = () => { if (step === undefined) onClose(touched.current); };
  const tick = (ids: readonly string[], on: boolean) => { const next = new Set(ticked); for (const id of ids) if (on) next.add(id); else next.delete(id); setTicked(next); };

  if (result) return (
    <Dialog title="Bring settings back" width={520} onClose={close}
      footer={<>{result.canUndo && <Button busy={step !== undefined} disabled={step !== undefined} onClick={() => void undo()}>Undo</Button>}<Button kind="primary" disabled={step !== undefined} onClick={close}>Done</Button></>}>
      <div class="sfile">
        <div class="sfile-done" role="status"><span class="sfile-safe-i" aria-hidden="true"><Icon name={result.done ? "check" : "info"} size={18} /></span><p><b>{result.words}</b>{result.canUndo && " You can undo this here, or later in Settings, General."}</p></div>
        {result.failed.length > 0 && <div class="sfile-out"><h3>Could not be changed</h3><ul>{result.failed.map((f, i) => <li key={i}><b>{f.title}</b> {f.why}</li>)}</ul></div>}
      </div>
    </Dialog>
  );
  const c = seen?.compared;
  return (
    <Dialog title="Bring settings back" sub={seen ? undefined : "First look at what the file would change. Nothing changes until you say so."} width={560} onClose={close}
      footer={<><Button key="cancel" kind="ghost" disabled={step !== undefined} onClick={close}>Cancel</Button>
        <Button key="go" kind="primary" busy={step !== undefined} disabled={!chosen.length || step !== undefined} onClick={() => void go()}>{step !== undefined ? `Setting ${step + 1} of ${chosen.length}` : chosen.length ? `Bring back ${settings(chosen.length)}` : "Bring back"}</Button></>}>
      <div class="sfile">
        <FilePicker ariaLabel="Settings file" accept=".json,application/json" fileNames={name ? [name] : []} buttonLabel={name ? "Choose another" : undefined} onFiles={(fs) => void take(fs[0])} />
        <ErrorNote error={error} />
        {busy && <Loading rows={4} />}
        {seen && c && (
          <>
            <p class="sfile-from">{[seen.file.made && `Saved ${day(seen.file.made)}`, seen.file.by && `by ${seen.file.by}`].filter(Boolean).join(" ") || "Mini does not know when this file was saved"}. {c.total ? `${settings(c.total)} would change here${c.same ? `, and ${c.same} are the same already` : ""}.` : c.same ? "Everything in it that fits here is the same already." : ""}</p>
            {seen.file.changed && <p class="sfile-warn" role="alert"><Icon name="warn" size={15} /><span>This file was changed or damaged after Mini saved it. Nothing is ticked, so look at each line before you bring it back.</span></p>}
            {seen.file.newer && <p class="sfile-warn"><Icon name="info" size={15} /><span>A newer Mini made this file. What this one does not know is left out.</span></p>}
            {c.total > 0 && <ul class="sfile-parts" aria-label="What would change">{c.parts.map((p) => <Changes key={p.name} part={p} ticked={ticked} tick={tick} open={opened.has(p.name)} onOpen={() => { const next = new Set(opened); if (!next.delete(p.name)) next.add(p.name); setOpened(next); }} />)}</ul>}
            {c.out.length > 0 && (
              <details class="sfile-out"><summary>{settings(c.out.length)} cannot come back here</summary>
                <ul>{c.out.map((o, i) => <li key={i}><b>{o.title}</b> <span class="muted">{o.part}</span><span class="why">{o.why}</span></li>)}</ul>
              </details>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Changes({ part, ticked, tick, open, onOpen }: { part: PartChanges; ticked: ReadonlySet<string>; tick: (ids: readonly string[], on: boolean) => void; open: boolean; onOpen: () => void }) {
  const n = part.changes.filter((c) => ticked.has(c.id)).length, all = part.changes.length;
  return (
    <Part name={part.name} note={n === all || !n ? `${all} ${all === 1 ? "change" : "changes"}` : `${n} of ${all} changes`} checked={n === all} onChange={(on) => tick(part.changes.map((c) => c.id), on)} open={open} onOpen={onOpen}>
      <ul class="sfile-rows">
        {part.changes.map((c) => (
          <li key={c.id} data-off={ticked.has(c.id) ? undefined : ""}>
            <Checkbox checked={ticked.has(c.id)} onChange={(on) => tick([c.id], on)} label={c.title} sub={<span class="sfile-to"><span class="sr-only">Now </span><span>{c.now}</span><Icon name="right" size={12} /><span class="sr-only"> would be </span><b>{c.next}</b>{c.loses && <span class="sfile-loses">{c.loses}</span>}</span>} />
          </li>
        ))}
      </ul>
    </Part>
  );
}
