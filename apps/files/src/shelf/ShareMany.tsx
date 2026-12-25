// "Share with <workspace>…" for several picked files: every file that will go, every one that can't and why, and one button.
import { Banner, Button, Dialog, Field, Icon, ProgressLine, Waiting } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { fileIcon, fileTone, formatBytes } from "../core";
import { useFocusBack } from "../focus";
import { OFFLINE, ShelfProblem } from "./copy";
import { lookAt, readOwn } from "./disk";
import { type Bytes, FULL, shelfWords } from "./jobs";
import { GroupPick, NO_GROUP, placeOf, unnamed } from "./GroupPick";
import { type Item, MANY_MAX, manyWords, shareEach, type State, TOO_MANY } from "./many";
import { type Placing, placingOf } from "./placing";
import { cleanWhy, plural, type SharedFile, WHY_MAX } from "./shelf";
import { useGroups } from "./useGroups";

export interface ShareManyProps {
  paths: readonly string[];
  workspace: string | undefined;
  team: string;
  scopeKey: string;
  /** All that is shared, for the groups there are. */
  files: SharedFile[];
  /** Why the button waits, in words: opening, offline. */
  wait?: string;
  draft: (path: string) => boolean;
  /** This person already shares this very file. */
  shared: (path: string) => boolean;
  /** `astray`: the group it could not be put in. */
  share: (file: Bytes, why: string, onPart: (done: number, of: number) => void, signal: AbortSignal, placing?: Placing) => Promise<{ astray?: string }>;
  /** Said outside the dialog: everything went, or it was closed on the way. */
  say: (words: string) => void;
  /** Every file went. */
  onDone: () => void;
  onClose: () => void;
}
interface LeftOut { path: string; name: string; why: string }
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const Tile = ({ name }: { name: string }) => { const entry = { kind: "file", name }; return <span class={`shelf-icon tone-${fileTone(entry)}`} aria-hidden="true"><Icon name={fileIcon(entry)} size={16} /></span>; };

export function ShareMany({ paths, workspace, team, scopeKey, files, wait, draft, shared, share, say, onDone, onClose }: ShareManyProps) {
  const [found, setFound] = useState<{ go: Item[]; out: LeftOut[] }>();
  const [why, setWhy] = useState("");
  const groups = useGroups(scopeKey, files), [group, setGroup] = useState(NO_GROUP);
  // How many are shared but not in the group they were meant for.
  const astray = useRef(0);
  const [states, setStates] = useState<Record<string, State>>({});
  const [run, setRun] = useState<{ at: number; of: number; name: string; part: number; stopping: boolean }>();
  const [end, setEnd] = useState("");
  useFocusBack(!!run);
  const job = useRef<AbortController>();
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; job.current?.abort(); }, []);
  useEffect(() => {
    let live = true;
    void (async () => {
      const go: Item[] = [], out: LeftOut[] = [];
      for (let i = 0; i < paths.length && live; i += 8) {
        const part = paths.slice(i, i + 8), facts = await Promise.all(part.map((path) => lookAt(path, workspace)));
        part.forEach((path, n) => {
          const fact = facts[n], name = leaf(path);
          if (typeof fact === "object" && go.length < MANY_MAX) go.push({ path, name, size: fact.size });
          else out.push({ path, name, why: typeof fact === "string" ? fact : TOO_MANY });
        });
      }
      if (live) setFound({ go, out });
    })();
    return () => { live = false; };
  }, [paths, workspace]);

  const left = useMemo(() => (found?.go ?? []).filter((item) => states[item.path]?.kind !== "shared"), [found, states]);
  const tried = !!end;
  const go = async () => {
    if (run || wait || !left.length || unnamed(group)) return;
    const mine = new AbortController(), items = left, line = cleanWhy(why), placing = placingOf(groups, placeOf(group, groups.groups));
    job.current = mine;
    setEnd("");
    let at = 0;
    const show = (name: string, part: number) => { if (alive.current) setRun((now) => ({ at, of: items.length, name, part, stopping: now?.stopping ?? false })); };
    show(items[0]?.name ?? "", 0);
    const result = await shareEach(items, async (item) => {
      const file = await readOwn(item.path, workspace);
      if (mine.signal.aborted) throw new ShelfProblem(OFFLINE);
      if (file.bytes.length !== item.size) {
        // What was on screen is what the person agreed to.
        if (alive.current) setFound((now) => now && { ...now, go: now.go.map((g) => g.path === item.path ? { ...g, size: file.bytes.length } : g) });
        throw new ShelfProblem("This file changed while the dialog was open. Its size is up to date now.");
      }
      if ((await share(file, line, (done, of) => show(item.name, done / of), mine.signal, placing)).astray !== undefined) astray.current++;
    }, {
      go: () => !mine.signal.aborted,
      state: (item, state) => {
        if (state.kind === "going") show(item.name, 0); else at++;
        if (alive.current) setStates((now) => ({ ...now, [item.path]: state }));
      },
      words: shelfWords, final: (words) => words === OFFLINE || words === FULL,
    });
    const already = (found?.go.length ?? 0) - items.length, missed = astray.current, told = manyWords(already + result.shared.length, result.failed.map((f) => f.name), team),
      words = `${told}${missed ? `${told.endsWith(".") ? "" : "."} ${missed === 1 ? "One is" : `${missed} are`} not in the group yet. Move ${missed === 1 ? "it" : "them"} there in Shared files.` : ""}`;
    if (!alive.current) { if (result.shared.length || already) say(words); return; }
    setRun(undefined);
    if (result.failed.length) { setEnd(words); return; }
    say(words);
    onDone();
  };
  const stop = () => { job.current?.abort(); setRun((now) => now && { ...now, stopping: true }); };

  const none = !!found && !found.go.length, count = found?.go.length ?? 0;
  const drafts = (found?.go ?? []).filter((item) => states[item.path]?.kind !== "shared" && draft(item.path)).map((item) => item.name);
  return <Dialog title={found && count ? `Share ${plural(count, "file")} with ${team}` : `Share with ${team}`} tells="shelf-says" width={480} onClose={onClose}
    footer={<><Button disabled={run?.stopping} onClick={run ? stop : onClose}>{run ? run.stopping ? "Stopping…" : "Cancel" : tried || none ? "Close" : "Cancel"}</Button>
      {!none && <Button kind="primary" disabled={!found || !!run || !!wait || unnamed(group)} onClick={() => void go()}>{run ? "Sharing…" : tried ? `Share the other ${left.length === 1 ? "file" : left.length}` : `Share ${count ? plural(count, "file") : "files"}`}</Button>}</>}>
    <div class="shelf-share">
      {!found && <Waiting class="shelf-says" role="status">Looking at the files…</Waiting>}
      {none && <Banner tone="warn" role="alert">None of these files can be shared.</Banner>}
      {end && !run && <Banner tone="warn" role="alert">{end}</Banner>}
      {found && count > 0 && <ul class="shelf-many" aria-label="Files to share">{found.go.map((item) => {
        const state = states[item.path];
        return <li key={item.path}><Tile name={item.name} /><span class="shelf-row-text"><strong title={item.name}>{item.name}</strong>
          <small>{formatBytes(item.size)}{!state && shared(item.path) ? " · You already share this. A second copy is added." : ""}</small>
          {state?.kind === "failed" && !run && <span class="shelf-out">Not shared. {state.why}</span>}</span>
          {state?.kind === "shared" && <span class="shelf-went"><Icon name="check" size={13} />Shared</span>}</li>;
      })}</ul>}
      {found && found.out.length > 0 && <section class="shelf-left" aria-label="Left out">
        <h4>Left out ({found.out.length})</h4>
        <ul class="shelf-many">{found.out.map((item) => <li key={item.path}><span class="shelf-row-text"><strong title={item.name}>{item.name}</strong><span class="shelf-out">{item.why}</span></span></li>)}</ul>
      </section>}
      {!none && <>
        <Field label="Why (optional)" value={why} onInput={(text) => setWhy(text.slice(0, WHY_MAX))} placeholder="Everything for Monday's meeting" disabled={!!run} onEnter={() => void go()} hint={count > 1 ? "The same line goes with every file." : undefined} />
        {groups.state === "ready" && <GroupPick label="Group (optional)" groups={groups.groups} value={group} disabled={!!run} onChange={setGroup} onEnter={() => void go()} />}
        {groups.state === "failed" && <p class="shelf-quiet">Groups can't be opened right now. The files are shared without one, and can be moved to one later.</p>}
        <p id="shelf-says" class="shelf-says">Everyone who can open {team} will see these copies, the files' names, your name and what you write here. They can comment on them and save them. Your own files stay where they are, and their folders aren't shown.</p>
        {drafts.length > 0 && <p class="shelf-note"><Icon name="info" size={13} /><span>Your unsaved edits are not in the copy of {drafts.join(", ")}. Save the file first to include them.</span></p>}
        {wait && !run && <p class="shelf-note" role="status"><Icon name="cloudoff" size={13} />{wait}</p>}
        {run && <div class="shelf-going"><p role="status">Sharing {Math.min(run.at + 1, run.of)} of {run.of}: {run.name}</p><ProgressLine value={(run.at + run.part) / run.of} label="Sharing the files" /></div>}
      </>}
    </div>
  </Dialog>;
}
