// Set changes aside: the three dialogs. What goes aside and a few words for it; what was set aside, file by file, to read before
// it comes back; and the question before a set-aside copy is deleted, which can't be undone.
import { useEffect, useId, useState } from "preact/hooks";
import { Button, Dialog, Empty, formatShortcut, Icon, Spinner } from "@mini/kit";
import type { FileDiff } from "../commit/model";
import { DiffView } from "../DiffView";
import { FileName } from "../fileName";
import { basename, dirname } from "../paths";
import { type Aside, type AsideFile, asideWords, filesWord, saveFirst } from "./model";
import type { Ask, SetAside } from "./useSetAside";
import "./setaside.css";

export function SetAsideDialogs({ aside }: { aside: SetAside }) {
  const { ask, list } = aside, a = ask && ask.what !== "save" ? list?.find((x) => x.sha === ask.sha) : undefined;
  // It was brought back or deleted somewhere else meanwhile.
  useEffect(() => { if (ask && ask.what !== "save" && !a) aside.open(null); }, [ask, a]);
  if (!ask) return null;
  if (ask.what === "save") return <Save aside={aside} ask={ask} />;
  if (!a) return null;
  return ask.what === "look" ? <Look aside={aside} a={a} /> : <Delete aside={aside} a={a} back={ask.back} />;
}

function Save({ aside, ask: { files, all, total, idea } }: { aside: SetAside; ask: Extract<Ask, { what: "save" }> }) {
  const [words, setWords] = useState(""), [why, setWhy] = useState("");
  const id = useId(), close = () => aside.open(null);
  const some = files.length < all.length, n = some ? files.length : total;
  // Only some: the other files stay as they are, and so do edits in them that are not saved.
  const late = some ? aside.unsaved().filter((p) => files.some((c) => c.path === p)) : aside.unsaved();
  const everything = () => { close(); void aside.all(words); };
  const go = () => { if (late.length) return; if (!some) everything(); else { const no = aside.some(files, all, words); if (no) setWhy(no); else close(); } };
  return (
    <Dialog title={`Set ${filesWord(n)} aside?`} width={480} first="input" onClose={close} footer={<>
      <Button onClick={close}>Cancel</Button>
      {some && <Button disabled={aside.unsaved().length > 0} onClick={everything}>Set all {total.toLocaleString("en-US")} aside</Button>}
      <Button kind="primary" disabled={late.length > 0 || !!why} title={some ? "Nothing runs until you press Enter there" : formatShortcut("Mod+Enter")} onClick={go}>{some ? "Put the command in Terminal" : "Set aside"}</Button>
    </>}>
      <div class="sa-form" onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); go(); } }}>
        <p>{some ? `These go out of the folder and are kept for later: ${names(files.map((f) => f.path))}. The Editor can only set aside all changes at once, so for these alone it puts the command in Terminal, for you to start.`
          : "Your changes go out of the folder and are kept for later, new files too. The folder then reads as it did at the last commit, until you bring them back."}</p>
        <label for={id}>A few words to know it by <span class="opt">(optional)</span></label>
        <input id={id} class="inp" value={words} maxLength={200} placeholder={idea ? `For example: ${idea}` : ""} autocomplete="off" onInput={(e) => { setWords(e.currentTarget.value); setWhy(""); }} />
        {late.length > 0 && <div class="sa-note" role="status"><p>{saveFirst(late, "or they would not be set aside.")}</p><Button size="sm" onClick={() => { for (const p of late) aside.save(p); }}>{late.length === 1 ? "Save it" : "Save them"}</Button></div>}
        {why && <div class="sa-note" role="status"><p>{why}</p></div>}
      </div>
    </Dialog>
  );
}
const names = (paths: readonly string[]): string => (paths.length > 4 ? `${paths.slice(0, 3).map(basename).join(", ")} and ${paths.length - 3} more` : paths.length > 1 ? `${paths.slice(0, -1).map(basename).join(", ")} and ${basename(paths.at(-1) ?? "")}` : basename(paths[0] ?? ""));

function Look({ aside, a }: { aside: SetAside; a: Aside }) {
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => { aside.read(a.sha); }, [a.sha]);
  const { files } = a, here = at ?? files?.[0]?.path, close = () => aside.open(null);
  return (
    <Dialog title={a.message || "Changes set aside"} sub={asideWords({ ...a, message: null }, a.message ? aside.branch : null, Date.now())} width={760} onClose={close} footer={<>
      <Button kind="ghost" onClick={() => aside.open({ what: "delete", sha: a.sha, back: true })}>Delete…</Button>
      <span class="sa-grow" />
      <Button onClick={close}>Close</Button>
      <Button kind="primary" onClick={() => { close(); void aside.bringBack(a.sha); }}>Bring back</Button>
    </>}>
      {!files ? files === null ? <Empty icon="warn" title="Can't read what is in it" sub="It is still kept, and can be brought back." /> : <Spinner color="var(--muted)" />
        : files.length === 0 ? <Empty icon="file" title="No files in it" /> : (
        <ul class="sa-files" aria-label="Files set aside">
          {files.map((f) => { const on = f.path === here, dir = dirname(f.path); return (
            <li key={f.path}>
              <button type="button" class="sa-file" aria-expanded={on} title={f.from ? `${f.from} → ${f.path}` : f.path} onClick={() => setAt(on ? "" : f.path)}>
                <Icon name={on ? "down" : "right"} size={12} /><span class="n"><FileName name={basename(f.path)} /></span><span class="d">{f.from ? `was ${f.from}` : dir}</span>
                <span class="c">{f.binary ? "not text" : <>{f.added > 0 && <span class="add">+{f.added}</span>}{f.removed > 0 && <span class="del">−{f.removed}</span>}</>}</span><span class="k">{f.kind}</span>
              </button>
              {on && <Change aside={aside} f={f} />}
            </li>
          ); })}
        </ul>
      )}
    </Dialog>
  );
}

function Change({ aside, f }: { aside: SetAside; f: AsideFile }) {
  const [got, setGot] = useState<FileDiff | null>(null);
  useEffect(() => {
    let here = true;
    aside.diff(f).then((d) => { if (here) setGot(d); }, () => { if (here) setGot({ rows: [], note: "This change can't be shown. It is still kept." }); });
    return () => { here = false; };
  }, [f.path, f.rev]);
  if (f.binary) return <p class="sa-quiet">This file is a picture or another kind that has no lines.</p>;
  if (!got) return <p class="sa-quiet"><Spinner color="var(--muted)" /></p>;
  return got.rows.length ? <div class="sa-diff"><DiffView rows={got.rows} note={got.note} label={`Changes set aside in ${basename(f.path)}`} /></div> : <p class="sa-quiet">{got.note ?? "Nothing in its text changed."}</p>;
}

function Delete({ aside, a, back }: { aside: SetAside; a: Aside; back: boolean }) {
  const close = () => aside.open(back ? { what: "look", sha: a.sha } : null);
  return (
    <Dialog title="Delete these changes for good?" sub={asideWords(a, aside.branch, Date.now())} width={440} alert onClose={close}
      footer={<><Button onClick={close}>Keep them</Button><Button kind="danger" onClick={() => { aside.open(null); void aside.drop(a.sha); }}>Delete for good</Button></>}>
      <p>{a.files?.length ? `The changes to ${filesWord(a.files.length)} are` : "They are"} only in this set-aside copy. This can't be undone.</p>
    </Dialog>
  );
}
