// "Put back to before the Agent" in the review a chat opened (`show.changes` with its `run`): one file as it was before that run, with
// the person's own edits from before it, which the last commit does not have. The Agent keeps the copies and does it (`agent.changes`,
// docs/INTEGRATION.md) on the press here. A file that changed since is not touched before the person has seen what would go.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import {
  AGENT_CHANGES_LINK, AGENT_CHANGES_RANGE, type AgentRunRef, CHANGES_AGAIN, CHANGES_BACK, CHANGES_BEFORE, CHANGES_CHECK, type FileBack, parseBeforeText, parseChangesFailed, parseFileBack,
} from "@mini/sdk/agent-changes";
import type { LinkConsumer } from "@mini/sdk/link";
import { collapse, type DiffRow, diffLines } from "../diff";
import { fsx } from "../files";
import { basename } from "../paths";
import type { ChangedFile } from "./model";

/** The run the review is about. `names`: its files, by their name here, as the chat named them. */
export interface AskedRun extends AgentRunRef { names: ReadonlyMap<string, string> }
/** The line under the file's facts: what came of a press. `seeing`: with the comparison in place of the file's own. */
type Said = { path: string; is: "back" | "again" | "changed" | "waiting" | "no"; made?: true; say?: string } | { path: string; is: "seeing"; seen: string; rows: DiffRow[] };

/** What the buttons and the line under them say; for how a file was when a command passed they are others (../since/usePutToPassed.ts). */
export interface PutBackWords { put: string; putTip: string; remove: string; removeTip: string; back(name: string): string; changed(name: string): string }
const AGENT_WORDS: PutBackWords = {
  put: "Put back to before the Agent", putTip: "This file as it was before this run of the Agent, with the edits you had made by then",
  remove: "Remove this new file", removeTip: "The Agent made this file. It goes to the Trash",
  back: (name) => `${name} is as it was before the Agent.`, changed: (name) => `${name} was changed after the Agent finished, so it was left as it is.`,
};
const SILENT = "The Agent did not answer. Open the chat and try again.";

/** `stamp`: changes when the file on disk may have. `unsaved`: it is open with edits that are not saved. `changed`: something was written. */
export function usePutBack({ run, file, stamp, unsaved, changed }: { run?: AskedRun; file?: ChangedFile; stamp: unknown; unsaved: boolean; changed(): void }) {
  const link = useRef<LinkConsumer | null>(null), waiting = useRef<{ path: string; name: string } | null>(null);
  const [up, setUp] = useState(false), [n, setN] = useState(0), [busy, setBusy] = useState(false);
  const [now, setNow] = useState<{ path: string; is: FileBack } | null>(null), [said, setSaid] = useState<Said | null>(null);
  const chat = run?.chat, id = run?.run, path = file?.path, name = path === undefined ? undefined : run?.names.get(path);

  useEffect(() => {
    const mine = chat && id ? mini.link?.consume?.(AGENT_CHANGES_LINK, { range: AGENT_CHANGES_RANGE }) : undefined;
    if (!mine) return;
    link.current = mine;
    setUp(mine.status?.state === "up");
    const offs = [
      mine.on("status", (s) => setUp(s.state === "up")),
      mine.on("state", (v) => {
        setN((x) => x + 1);
        const was = waiting.current;
        if (!was) return;
        waiting.current = null;
        const failed = parseChangesFailed(v);
        setSaid(failed?.path === was.name ? { path: was.path, is: "no", say: failed.say } : null);
        changed();
      }),
    ];
    return () => { for (const off of offs) off(); mine.close(); link.current = null; setUp(false); };
  }, [chat, id]);

  const ask = useCallback(async (call: string, as: string, seen?: string): Promise<unknown> => link.current?.call(call, { chat, run: id, path: as, ...(seen ? { seen } : {}) }), [chat, id]);
  useEffect(() => {
    if (!up || path === undefined || !name) { setNow(null); return; }
    let here = true;
    ask(CHANGES_CHECK, name).then((v) => { if (here) setNow({ path, is: parseFileBack(v) }); }, () => { if (here) setNow(null); });
    return () => { here = false; };
  }, [up, path, name, stamp, n, ask]);
  // What was said of a file goes with it; that one was put back stays, since the file has left the list with it.
  useEffect(() => { setSaid((s) => (s && s.path !== path && s.is !== "back" && s.is !== "waiting" ? null : s)); }, [path]);

  const put = async (call: string, on: string, seen?: string) => {
    const as = run?.names.get(on);
    if (!as || busy) return;
    setBusy(true);
    try {
      const got = parseFileBack(await ask(call, as, seen));
      if (got.is === "waiting") waiting.current = { path: on, name: as };
      const { is, ...more } = got, again = call === CHANGES_AGAIN;
      // Undone, it may hold the person's own later version again, which is not what the Agent left.
      setSaid(is === "there" || (again && is === "changed") ? { path: on, is: "again" } : { path: on, is, ...more });
      if (is === "back" || again) changed();
    } catch { setSaid({ path: on, is: "no", say: SILENT }); } finally { setBusy(false); }
  };
  const mine = now && now.path === path ? now.is : undefined;

  return {
    said, busy, words: AGENT_WORDS,
    /** The press is offered: the run changed this file, and it is not as it was before it. */
    offer: mine && (mine.is === "there" || mine.is === "changed") && said?.is !== "seeing" && !(said?.path === path && said?.is === "changed") ? mine : undefined,
    /** The comparison with how it was, in place of the file's own. */
    rows: said?.is === "seeing" && said.path === path ? said.rows : undefined,
    back: () => {
      if (path === undefined || !mine) return;
      if (unsaved) setSaid({ path, is: "no", say: "It has edits that are not saved. Save them first, or undo them." });
      else if (mine.is === "changed") setSaid({ path, is: "changed" });
      else void put(CHANGES_BACK, path);
    },
    /** What putting it back would change: from the file as it is saved now, to how it was. */
    look: async () => {
      if (path === undefined || !name || busy) return;
      setBusy(true);
      try {
        const was = parseBeforeText(await ask(CHANGES_BEFORE, name));
        if (!was.ok) { setSaid({ path, is: "no", say: was.say }); return; }
        const text = was.seen === "missing" ? "" : await fsx.read(path);
        setSaid({ path, is: "seeing", seen: was.seen, rows: collapse(diffLines(text, was.text)) });
      } catch { setSaid({ path, is: "no", say: SILENT }); } finally { setBusy(false); }
    },
    anyway: () => { if (said?.is === "seeing") void put(CHANGES_BACK, said.path, said.seen); },
    undo: () => { if (said?.is === "back") void put(CHANGES_AGAIN, said.path); },
    /** Put the line away. */
    leave: () => setSaid(null),
  };
}
export type PutBack = ReturnType<typeof usePutBack>;

/** Among the file's facts, only where it can be pressed. */
export function PutBackButton({ to }: { to: PutBack }) {
  if (!to.offer) return null;
  return to.offer.made
    ? <Button size="sm" kind="ghost" icon="undo" disabled={to.busy} title={to.words.removeTip} onClick={to.back}>{to.words.remove}</Button>
    : <Button size="sm" kind="ghost" icon="undo" disabled={to.busy} title={to.words.putTip} onClick={to.back}>{to.words.put}</Button>;
}

/** What came of it, and what can be done next. The keyboard follows to the button that is there now. */
export function PutBackLine({ to, secret }: { to: PutBack; /** It may hold passwords or keys: no text of it is asked for. */ secret: boolean }) {
  const { said } = to, box = useRef<HTMLDivElement>(null), is = said?.is, on = said?.path;
  useEffect(() => { if (is) box.current?.querySelector("button")?.focus({ preventScroll: true }); }, [is, on]);
  if (!said) return null;
  const name = basename(said.path);
  const words = said.is === "back" ? (said.made ? `${name} is in the Trash.` : to.words.back(name))
    : said.is === "again" ? `Undone. ${name} is as it was before you put it back.`
    : said.is === "waiting" ? `Mini asks you first. ${name} changes once you allow it.`
    : said.is === "seeing" ? `If you put ${name} back, these lines change. Undo brings them back.`
    : said.is === "changed" ? said.say ?? to.words.changed(name)
    : said.say ? `${name}: ${said.say}` : `${name} can't be put back from here.`;
  return (
    <div ref={box} class="rv-note rv-back">
      <span class="w" role="status">{words}</span>
      {said.is === "back" && <Button size="sm" icon="undo" disabled={to.busy} onClick={to.undo}>Undo</Button>}
      {said.is === "changed" && !secret && <Button size="sm" disabled={to.busy} onClick={() => void to.look()}>Look at the difference</Button>}
      {said.is === "seeing" && <><Button size="sm" onClick={to.leave}>Keep it as it is</Button><Button size="sm" kind="ghost" icon="undo" disabled={to.busy} onClick={to.anyway}>Put it back</Button></>}
    </div>
  );
}
