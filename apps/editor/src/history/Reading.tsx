// See how a file got here (Labs, `labsHistory`), the reading side: one commit and one file. What it did to the file, the file as it
// was, or that against the file as it is now; and the way back for a version, or for the lines of one part of a change.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty, IconButton, Segmented } from "@mini/kit";
import { copyText } from "../clipboard";
import { DiffView } from "../DiffView";
import { type DiffRow, diffStats } from "../diff";
import { basename } from "../paths";
import type { FileChange, OldFile } from "./asks";
import { compareRows, dateWords, type Part, partsOf, rowsAbout, type Span } from "./model";
import { OldText } from "./OldText";
import { Again, Busy, CommitId, FileCounts, Initial, Middle, useAnswer, When, wrongWords } from "./parts";
import type { History } from "./useHistory";

export type Look = "did" | "was" | "now";
/** What there is to read. Without `sha`: the edits since the last commit, `head`. */
export interface Item { sha: string | null; author?: string; at?: number; subject: string; /** The file's name in the commit, and before it. */ path: string; oldPath?: string; parent?: string; /** Only these parts of the change, and the lines they are about. */ lines?: Span[] }

const NONE_WORDS: Record<NonNullable<FileChange["none"]>, [title: string, sub?: string]> = {
  binary: ["Its lines can't be shown", "It is a picture or another kind of file that has no lines."],
  same: ["Nothing in this file changed here", "The commit joined two lines of work that agreed on it."],
  renamed: ["Only its name changed"], mode: ["Only its permissions changed"], empty: ["The file was empty"],
};
const KIND_WORDS: Partial<Record<OldFile["kind"], [title: string, sub?: string]>> = {
  missing: ["The file was not there", "This commit deleted it. The one before has it as it was."],
  binary: ["Its text can't be shown", "It was a picture or another kind of file that has no lines."],
  too_large: ["It was too large to show here"], submodule: ["This is another repository, kept inside this one"], folder: ["This was a folder"],
};

export function Reading({ history, repo, item, look, onLook, file, now, head, narrow, onList }: {
  history: History; repo: string; item: Item; look: Look; onLook(l: Look): void;
  /** The file today, by its name in the workspace. */
  file: string;
  /** Its lines now, edits that are not saved included; null when it is not in the folder any more. */
  now: readonly string[] | null | undefined;
  /** The commit the edits since are counted from. */
  head: string | null;
  narrow: boolean; onList(): void;
}) {
  const { asks } = history, sha = item.sha, name = basename(file), body = useRef<HTMLElement>(null);
  const was = sha ?? head ?? "";
  /** What it is looked at against: the version itself, or what it was before. */
  const wantsOld = !sha || look !== "did";
  const did = useAnswer(sha && look === "did" ? `${repo}\0${sha}\0${item.path}` : null, () => asks.change(repo, was, [item.path, ...(item.oldPath ? [item.oldPath] : [])]), 50);
  const old = useAnswer(wantsOld && was ? `${repo}\0${was}\0${item.path}` : null, () => asks.old(repo, was, item.path), 50);
  const key = `${repo}\0${was}\0${item.path}`;
  const against = useMemo<DiffRow[] | null>(() => (old.got && old.got.kind === "text" && now && (!sha || look === "now") ? compareRows(old.got.lines, now) : null), [old.got, now, sha, look]);
  const failed = look === "did" && sha ? did.error : old.error, loading = look === "did" && sha ? did.of !== key : old.of !== key;
  const all = loading ? null : look === "did" && sha ? did.got?.rows ?? null : against;
  const fresh = useMemo(() => {
    if (!all || !item.lines || look !== "did" || !sha) return all;
    const about = partsOf(all).filter((p) => item.lines?.some((l) => p.b <= l.to + 1 && p.b + p.bn >= l.from));
    return about.length ? rowsAbout(all, about) : all;
  }, [all, item.lines, look, sha]);
  // What is on its way takes the place of what is read only once it is here, so the arrow keys pass without a flicker.
  const last = useRef<DiffRow[] | null>(null);
  if (fresh) last.current = fresh;
  const rows = fresh ?? (loading ? last.current : null);
  const parts = useMemo(() => new Map((rows ? partsOf(rows) : []).filter((p) => p.an > 0).map((p) => [p.row, p])), [rows]);
  const stats = fresh ? diffStats(fresh) : null;
  const oldText = useMemo(() => old.got?.lines.join("\n") ?? "", [old.got]);
  useEffect(() => { body.current?.scrollTo?.({ top: 0, left: 0 }); }, [fresh]);
  const back = async (p: Part) => {
    try {
      const then = sha && look === "did" ? await asks.old(repo, item.parent ?? `${sha}^`, item.oldPath ?? item.path) : old.got;
      if (then?.kind === "text") await history.bringPart(file, then.lines, p);
    } catch { /* the folder was left meanwhile, or the version can't be read: nothing was changed */ }
  };
  const copy = async () => {
    try {
      const v = await asks.old(repo, was, item.path);
      if (v.kind !== "text") { mini.ui.toast(v.kind === "missing" ? "This commit deleted the file, so there is nothing to copy." : `${name} was not text then, so it can't be copied here.`); return; }
      if (await copyText(v.text)) mini.ui.toast(`Copied ${name} as it was`); else mini.ui.toastError("Could not copy this version. Your browser did not allow it.");
    } catch { /* the folder was left meanwhile, or the version can't be read */ }
  };
  const [wanted, setWanted] = useState(false);
  const whole = async () => {
    setWanted(true);
    try {
      const v = await asks.old(repo, was, item.path);
      if (v.kind !== "text") { mini.ui.toast(v.kind === "missing" ? "This commit deleted the file. The commit before it has the text." : `${name} was not text then, so it can't be brought back here.`); return; }
      if (now === null) history.openDraft({ text: v.lines.join("\n"), title: name }); else await history.bringBack(file, v.lines, sha && item.at ? `on ${dateWords(item.at, Date.now())}` : "at the last commit");
    } catch { /* as above */ } finally { setWanted(false); }
  };
  const gone = look !== "did" && old.got && old.of === key ? KIND_WORDS[old.got.kind] : undefined, none = look === "did" && sha && did.of === key && did.got?.none ? NONE_WORDS[did.got.none] : undefined;
  const first = look === "was" && item.lines?.[0]?.from;

  return (
    <div class="hi-read">
      <div class="hi-about">
        {narrow && <IconButton icon="left" label="Back to the list" onClick={onList} />}
        <div class="hi-about-text">
          <b class="hi-subject">{item.subject}</b>
          {sha ? <span class="hi-meta"><Initial name={item.author ?? ""} /><span class="hi-by">{item.author || "Unknown"}</span>{item.at !== undefined && <When at={item.at} />}<CommitId sha={sha} /></span>
            : <span class="hi-meta">What the file has now that the last commit does not, saved or not.</span>}
        </div>
        {sha && <Button size="sm" onClick={() => history.showCommit(sha, { repo, file: item.path, over: true })}>Open this commit</Button>}
      </div>
      <div class="hi-bar">
        {sha ? <Segmented label="What to show" items={[{ value: "did", label: "What changed" }, { value: "was", label: "As it was" }, ...(now ? [{ value: "now" as const, label: "Then and now" }] : [])]} value={look} onChange={onLook} /> : null}
        <span class="grow" />
        {stats && (stats.added > 0 || stats.removed > 0) && look !== "was" && <FileCounts f={{ additions: stats.added, deletions: stats.removed, binary: false }} />}
        {!gone && <IconButton icon="copy" size={14} label="Copy the file as it was" onClick={() => void copy()} />}
        {!gone && now !== undefined && <Button size="sm" disabled={wanted} title={now === null ? "Opens it as a new tab. It is not in the folder until you save it." : `Puts this text into ${name}. One Undo takes it back, and nothing is saved until you save.`} onClick={() => void whole()}>{now === null ? "Open this version as a draft" : "Bring this version back"}</Button>}
      </div>
      <section ref={body} class={`hi-body-pane${look === "was" && sha ? " text" : ""}`} tabIndex={-1} aria-busy={loading} aria-label={look === "was" ? `${name} as it was` : `What changed in ${name}`}>
        {failed && !loading ? <Middle><Empty icon="warn" title="Can't show this version" sub={wrongWords(failed)} action={<Again of={failed} onClick={look === "did" && sha ? did.again : old.again} />} /></Middle>
          : none ? <Middle><Empty icon="file" title={none[0]} sub={item.oldPath && look === "did" ? `It was ${item.oldPath}.` : none[1]} /></Middle>
          : gone ? <Middle><Empty icon="file" title={gone[0]} sub={gone[1]} /></Middle>
          : look === "was" && sha ? old.got?.kind === "text" ? <OldText key={old.of} path={item.path} text={oldText} line={first || 1} /> : <Busy label="Reading the file as it was" />
          : !rows ? <Busy label="Reading what changed" />
          : rows.length ? <DiffView rows={rows} label={look === "now" ? `${name} then and now` : `What changed in ${name}`} note={look === "did" && did.got?.cut ? "This change is very long, so only its first part is shown." : undefined}
              act={now && !loading ? (i) => { const p = parts.get(i); return p && <Button size="sm" class="hi-back" title={`Puts ${p.an === 1 ? "this line" : `these ${p.an.toLocaleString("en-US")} lines`} back into ${name}, where ${p.an === 1 ? "it was" : "they were"}. One Undo takes it back.`} onClick={() => void back(p)}>{p.an === 1 ? "Bring back this line" : "Bring back these lines"}</Button>; } : undefined} />
          : <Middle><Empty icon="check" title={look === "now" ? "It reads the same now" : "No changes"} /></Middle>}
      </section>
    </div>
  );
}
