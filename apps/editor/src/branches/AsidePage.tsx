// What was put aside (Labs, `labsBranches`): each entry with its age and branch, the files in it and what changed in each, to
// bring back or to throw away.
import { useEffect, useRef, useState } from "preact/hooks";
import type { GitStash } from "@mini/types";
import { ago, Button, Icon, Spinner } from "@mini/kit";
import type { FileDiff } from "../commit/model";
import { DiffView } from "../DiffView";
import { basename, dirname } from "../paths";
import { Head } from "./BranchMenu";
import type { AsideFile, BranchHost } from "./job";
import { asideTitle, files } from "./model";

const MOST_FILES = 40;

export function AsidePage({ host, list, busy, dirty, onBack, onBringBack }: { host: BranchHost; list: readonly GitStash[]; busy: boolean; dirty: boolean; onBack(): void; onBringBack(s: GitStash): void }) {
  const [at, setAt] = useState(list[0]?.sha ?? ""), [drop, setDrop] = useState<string | null>(null);
  useEffect(() => { if (!list.length && !busy) onBack(); else if (!list.some((s) => s.sha === at)) setAt(list[0]?.sha ?? ""); }, [list, busy]);
  return (
    <div class="br-page">
      <Head title={list.length === 1 ? "Changes put aside" : `${list.length.toLocaleString("en-US")} times changes were put aside`} onBack={onBack} />
      <ul class="br-aside">
        {list.map((s) => {
          const on = s.sha === at;
          return (
            <li key={s.sha} class={on ? "on" : undefined}>
              <button type="button" class="br-act" data-first={on ? "" : undefined} aria-expanded={on} onClick={() => { setAt(on ? "" : s.sha); setDrop(null); }}>
                <Icon name={on ? "down" : "right"} size={12} /><span class="t">{asideTitle(s)}{s.message && s.branch && <span class="d">{s.branch}</span>}</span><span class="s">{ago(s.at)}</span>
              </button>
              {on && <Inside key={s.sha} host={host} entry={s} />}
              {on && (drop === s.sha ? (
                // biome-ignore lint/a11y/useSemanticElements: a question with its two answers, not fields of a form
                <div class="br-ways" role="group" aria-label={`Throw “${asideTitle(s)}” away?`}><p class="br-says small">These changes are nowhere else, and this can't be undone.</p><Button kind="danger" disabled={busy} onClick={() => { setDrop(null); void host.throwAway(s); }}>Throw “{short(asideTitle(s))}” away</Button><Button onClick={() => setDrop(null)}>Keep them</Button></div>
              ) : (
                <div class="br-ways"><Button kind="primary" disabled={busy} onClick={() => onBringBack(s)}>Bring them back</Button><Button kind="ghost" disabled={busy} onClick={() => setDrop(s.sha)}>Throw away…</Button>{dirty && <span class="br-says small">Your other changes stay.</span>}</div>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
const short = (t: string): string => (t.length > 28 ? `${t.slice(0, 27).trimEnd()}…` : t);

function Inside({ host, entry }: { host: BranchHost; entry: GitStash }) {
  const [got, setGot] = useState<AsideFile[] | "failed" | null>(null), [open, setOpen] = useState<string | null>(null), [diff, setDiff] = useState<{ path: string; d: FileDiff | null } | null>(null);
  const here = useRef(true);
  useEffect(() => { here.current = true; host.asideFiles(entry).then((f) => { if (here.current) setGot(f); }, () => { if (here.current) setGot("failed"); }); return () => { here.current = false; }; }, [entry.sha]);
  if (!got) return <p class="br-none"><Spinner color="var(--muted)" /></p>;
  if (got === "failed") return <p class="br-none" role="status">What is in it could not be read.</p>;
  const press = (f: AsideFile) => {
    if (open === f.path) { setOpen(null); return; }
    setOpen(f.path);
    setDiff((d) => (d?.path === f.path ? d : { path: f.path, d: null }));
    host.asideDiff(f).catch((): FileDiff => ({ rows: [], note: "This change could not be read." })).then((d) => { if (here.current) setDiff((old) => (old?.path === f.path ? { path: f.path, d } : old)); });
  };
  return (
    <ul class="br-inside" aria-label={files(got.length)}>
      {got.slice(0, MOST_FILES).map((f) => (
        <li key={f.path}>
          <button type="button" class="br-file" aria-expanded={open === f.path} title={f.path} onClick={() => press(f)}><span class="n">{basename(f.path)}</span><span class="d">{dirname(f.path)}</span>
            <span class="num">{f.binary ? "not text" : <>{f.untracked && "new "}{!!f.additions && <span class="add">+{f.additions.toLocaleString("en-US")}</span>} {!!f.deletions && <span class="del">−{f.deletions.toLocaleString("en-US")}</span>}</>}</span></button>
          {open === f.path && diff?.path === f.path && <div class="br-diff">{!diff.d ? <Spinner color="var(--muted)" /> : diff.d.rows.length ? <DiffView rows={diff.d.rows} note={diff.d.note} label={`What changed in ${basename(f.path)}`} /> : <p class="br-none">{diff.d.binary ? "It is not text, so its lines can't be shown." : diff.d.note ?? "The file is empty."}</p>}</div>}
        </li>
      ))}
      {got.length > MOST_FILES && <li class="br-none">and {(got.length - MOST_FILES).toLocaleString("en-US")} more files</li>}
    </ul>
  );
}
