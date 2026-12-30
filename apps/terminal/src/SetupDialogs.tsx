// Labs: Project set-ups. Save the open tabs under a name, and the list to open one from. Both work on the list setupsLab.tsx
// read; every change goes through `onChange`, which starts from what is stored at that moment.
import { Button, Checkbox, Dialog, EmptyPanel, Field, Icon, IconButton, ListRow } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { SETUPS_MAX, SETUP_NAME_MAX, commandKey, folderName, onlyTicked, sameName, setupDetail, setupLine, setupName, tabName, withSetup, type Setup, type SetupTab } from "./setups";
import "./setups.css";

type List = Setup[] | "loading" | "failed";
type Change = (next: (list: Setup[]) => Setup[] | null) => Promise<boolean>;

const UNREAD = "Mini couldn't read your saved set-ups. Nothing was changed.";
const UNSAVED = "Couldn't save that. Nothing was changed. Try again.";
const FULL = `You have ${SETUPS_MAX} set-ups, the most Terminal keeps. Delete one first, or use the name of one to replace it.`;

function firstName(tabs: readonly SetupTab[]): string {
  const t = tabs[0], cwd = t?.panes[Number(t.focus)]?.cwd;
  return setupName(cwd ? folderName(cwd) : "") || "My set-up";
}

export function SaveSetup(p: { tabs: SetupTab[]; left: number; list: List; onRetry(): void; onChange: Change; onClose(): void; onSaved(name: string): void }) {
  const [name, setName] = useState(() => firstName(p.tabs));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const list = Array.isArray(p.list) ? p.list : null;
  const clean = setupName(name);
  const replaces = list?.find((s) => sameName(s.name, clean));
  const full = !!list && !replaces && list.length >= SETUPS_MAX;
  const ready = !!list && !!clean && !full && !busy && p.tabs.length > 0;
  const anyCommand = p.tabs.some((t) => t.panes.some((x) => x.command));
  const save = async () => {
    if (!ready || saving.current) return;
    saving.current = true;
    setBusy(true); setError(null);
    try {
      const s: Setup = { id: `u${Date.now().toString(36)}`, name: clean, tabs: onlyTicked(p.tabs, ticked) };
      // One with this name saved elsewhere since is not replaced unseen: the button has to say so first.
      let clash = false;
      const done = await p.onChange((now) => {
        clash = !replaces && now.some((x) => sameName(x.name, clean));
        return clash ? null : withSetup(now, s);
      });
      if (done) p.onSaved(clean);
      else setError(clash ? "Another set-up has this name now. Save again to replace it." : FULL);
    } catch { setError(UNSAVED); }
    finally { saving.current = false; setBusy(false); }
  };
  // The name is only a suggestion: what is typed first takes its place.
  const form = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { form.current?.querySelector("input")?.select(); }, []);
  const toggle = (key: string, on: boolean) => { const next = new Set(ticked); if (on) next.add(key); else next.delete(key); setTicked(next); };

  return (
    <Dialog title="Save these tabs as a set-up" sub="Opening it later adds these tabs again beside the ones you have." width={480} onClose={p.onClose}
      footer={<><span class="setup-gap" /><Button onClick={p.onClose}>Cancel</Button>
        {p.list === "failed" ? <Button kind="primary" onClick={p.onRetry}>Try again</Button>
          : <Button kind="primary" disabled={!ready} onClick={() => void save()}>{replaces ? "Replace set-up" : "Save set-up"}</Button>}</>}>
      <div class="setup-form" ref={form}>
        <Field label="Name" value={name} autoFocus onInput={(v) => { setName(v.slice(0, SETUP_NAME_MAX)); setError(null); }} onEnter={() => void save()}
          hint={replaces ? `This replaces the set-up “${replaces.name}”.` : undefined} error={error ?? (full ? FULL : p.list === "failed" ? UNREAD : undefined)} />
        <ul class="setup-tabs" aria-label="What is saved">
          {p.tabs.map((t, i) => (
            <li key={i}>
              <div class="setup-tab"><Icon name="term" size={14} /><b>{tabName(t)}</b>{t.panes.length > 1 && <span class="muted">{t.panes.length} panes</span>}</div>
              {t.panes.map((x, k) => (
                <div class="setup-pane" key={k}>
                  <span class="setup-path" title={x.cwd}>{x.cwd ? <bdi>{x.cwd}</bdi> : "Default folder"}</span>
                  {x.command && <Checkbox checked={ticked.has(commandKey(i, k))} onChange={(on) => toggle(commandKey(i, k), on)} label={<>Also put <code class="setup-cmd">{x.command}</code> at the prompt</>} />}
                </div>
              ))}
            </li>
          ))}
        </ul>
        {p.left > 0 && <p class="setup-note">{p.left === 1 ? "1 more tab does" : `${p.left} more tabs do`} not fit in one set-up.</p>}
        <p class="setup-note">{anyCommand
          ? "A command waits at the prompt and never runs until you press Enter. Commands that look like they hold a password or a key are not offered."
          : "Folders, splits and names are saved. What is on the screen is not."}</p>
      </div>
    </Dialog>
  );
}

export function OpenSetup(p: { list: List; busy: boolean; onRetry(): void; onChange: Change; onClose(): void; onOpen(s: Setup): void; onSaveNew?: () => void }) {
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  /** The dialog asks this at every Escape, and keeps the first function it was given. */
  const field = useRef(false);
  field.current = renaming !== null;
  /** Deleted here, newest last, with the place each had. They can come back until the dialog closes. */
  const [deleted, setDeleted] = useState<{ s: Setup; at: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes once the row it was on has changed. */
  const land = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!land.current) return;
    const el = body.current?.querySelector<HTMLElement>(land.current);
    if (el) { land.current = null; el.focus(); }
  });
  const list = Array.isArray(p.list) ? p.list : null;
  const change = async (next: (l: Setup[]) => Setup[] | null, refused: string): Promise<boolean> => {
    setError(null);
    try { if (await p.onChange(next)) return true; setError(refused); } catch { setError(UNSAVED); }
    return false;
  };
  const remove = async (s: Setup) => {
    const at = list?.indexOf(s) ?? 0;
    land.current = "[data-setup-undo] button";
    if (await change((l) => l.filter((x) => x.id !== s.id), UNSAVED)) setDeleted((d) => [...d, { s, at }]);
    else land.current = null;
  };
  const undo = async () => {
    const last = deleted[deleted.length - 1];
    if (!last) return;
    if (!(await change((l) => (l.length >= SETUPS_MAX || l.some((x) => x.id === last.s.id) ? null : [...l.slice(0, last.at), last.s, ...l.slice(last.at)]), FULL))) return;
    land.current = `[data-setup="${last.s.id}"]`;
    setDeleted((d) => d.filter((x) => x !== last));
  };
  const taken = renaming && list?.some((s) => s.id !== renaming.id && sameName(s.name, renaming.name));
  const stop = () => { if (renaming) land.current = `[data-setup="${renaming.id}"]`; setRenaming(null); };
  const rename = async () => {
    const name = setupName(renaming?.name);
    if (!renaming || !name || taken) return;
    if (await change((l) => (l.some((s) => s.id === renaming.id) && !l.some((s) => s.id !== renaming.id && sameName(s.name, name)) ? l.map((s) => (s.id === renaming.id ? { ...s, name } : s)) : null), "That set-up changed in another window. Try again.")) stop();
  };
  const gone = deleted[deleted.length - 1]?.s;

  return (
    <Dialog title="Open a set-up" sub="Its tabs are added beside the ones you have. Nothing is closed." width={480} onClose={p.onClose} canEscape={() => !field.current}
      footer={<>
        <span class="setup-gap" />
        {p.list === "failed" && <Button kind="primary" onClick={p.onRetry}>Try again</Button>}
        <Button onClick={p.onClose}>Close</Button>
      </>}>
      <div ref={body} class="setup-form">
        {p.list === "loading" && <p class="setup-note" role="status">Loading your set-ups…</p>}
        {p.list === "failed" && <p role="alert">{UNREAD}</p>}
        {error && <p class="setup-error" role="alert">{error}</p>}
        {list && !list.length && (
          <EmptyPanel icon="layers" size="compact" title="No set-ups yet" body="Arrange your tabs the way you like for a project, then save them together."
            actions={p.onSaveNew && <Button kind="primary" onClick={p.onSaveNew}>Save these tabs…</Button>} />
        )}
        {!!list?.length && (
          <ul class="setup-list" aria-label="Set-ups">
            {list.map((s) => (
              <li key={s.id}>
                {renaming?.id === s.id ? (
                  <form class="setup-rename" onSubmit={(e) => { e.preventDefault(); void rename(); }}
                    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); stop(); } }}>
                    <div class="setup-rename-field"><Field ariaLabel={`New name for ${s.name}`} autoFocus value={renaming.name} onInput={(name) => setRenaming({ id: s.id, name: name.slice(0, SETUP_NAME_MAX) })}
                      error={taken ? "Another set-up has this name." : undefined} /></div>
                    <Button size="sm" onClick={stop}>Cancel</Button>
                    <Button size="sm" kind="primary" type="submit" disabled={!setupName(renaming.name) || !!taken}>Rename</Button>
                  </form>
                ) : (
                  <ListRow data-setup={s.id} icon="layers" title={s.name} sub={setupLine(s)} tip={setupDetail(s)} disabled={p.busy} onClick={() => p.onOpen(s)}
                    actions={<>
                      <IconButton icon="edit" label={`Rename ${s.name}`} onClick={() => { setError(null); setRenaming({ id: s.id, name: s.name }); }} />
                      <IconButton icon="trash" label={`Delete ${s.name}`} onClick={() => void remove(s)} />
                    </>} />
                )}
              </li>
            ))}
          </ul>
        )}
        {gone && <div class="setup-gone" data-setup-undo=""><span role="status">Deleted “{gone.name}”</span><Button size="sm" onClick={() => void undo()} label={`Undo deleting ${gone.name}`}>Undo</Button></div>}
      </div>
    </Dialog>
  );
}
