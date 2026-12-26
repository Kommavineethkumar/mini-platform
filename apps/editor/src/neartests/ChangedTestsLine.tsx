// In Changes, with Run and fix on (Labs, `labsRun`): how many tests are for what changed, one press to run them, and the changed files
// that have none, with a way to have the Agent write some. Nothing shows while there is no test to run. Looking runs nothing.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { Change } from "../commit/changes";
import type { Runnable } from "../run/model";
import type { ChangedTests } from "./changedTests";
import type { NearTests } from "./useNearTests";
import "./neartests.css";

/** What Changes needs for the line. */
export interface ChangedTestsProps { near: NearTests; run(what: Runnable): void }
/** Rows for a folder with several projects; more than these are in Run…. */
const MOST = 3;
/** The list follows every save; the tests are looked up once it has settled. */
const SETTLE_MS = 400;
interface Shown { rows: Runnable[]; without: string; files: string[] }

export function ChangedTestsLine({ near, run, changes, busy }: ChangedTestsProps & { changes: readonly Change[]; busy: boolean }) {
  const [got, setGot] = useState<Shown | null>(null), key = changes.map((c) => `${c.kind}:${c.path}`).join("\n"), now = useRef(changes);
  now.current = changes;
  useEffect(() => {
    if (!key) { setGot(null); return; }
    let live = true;
    const t = setTimeout(() => {
      void (async () => {
        const [d, m] = await Promise.all([near.desk(), import("./near")]), c: ChangedTests | null = await d.changed(now.current);
        if (live) setGot(c?.sets.length ? { rows: m.runsOf(c).slice(0, MOST), without: m.withoutLine(c), files: c.without } : null);
      })().catch(() => { if (live) setGot(null); }); // the list of changes is what this view is for
    }, SETTLE_MS);
    return () => { live = false; clearTimeout(t); };
  }, [key, near.desk]);
  if (!got) return null;
  return (
    <div class="gc-line near-line">
      {got.rows.map((r) => (
        <p key={`${r.folder}\n${r.command}`}><Icon name="play" size={12} /><span>{r.count}{got.rows.length > 1 && r.folder ? ` in ${r.folder}` : ""}</span>
          <Button size="sm" title={r.command} label={`Run them: ${r.count}${r.folder ? ` in ${r.folder}` : ""}`} disabled={busy} onClick={() => run(r)}>{"Run them"}</Button></p>
      ))}
      {got.without && <p><span>{got.without}</span><Button size="sm" kind="ghost" icon="agent" title="Puts it in the Agent's box, for you to read and send" onClick={() => void near.desk().then((d) => d.write(got.files))}>Ask for tests</Button></p>}
    </div>
  );
}
