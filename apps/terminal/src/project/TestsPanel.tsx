// Labs: Your project's commands. The tests that failed in the last run, by name, each with what it said and its line. A press opens
// it in the Editor; its own button runs only that one. Nothing runs without that press, and the button shows the whole command.
import { Button, Icon, ListRow } from "@mini/kit";
import type { OnlyThese } from "../afterFailBar";
import { useState } from "preact/hooks";
import { shownPath } from "../problems";
import { SidePanel } from "../SidePanel";
import { type FailedTest, type TestRun, testName, TESTS_MAX, testWords } from "./tests";

export interface TestsPanelProps {
  run: TestRun;
  /** The folder it ran in. */
  cwd: string;
  over: boolean;
  focus: boolean;
  /** Labs, Cover secrets on screen: how a message is shown. */
  cover?: ((text: string) => string) | undefined;
  /** The command that runs only this one, or null when there is none to be sure of. */
  lineFor(t: FailedTest): string | null;
  onOpen(t: FailedTest): void;
  /** `i`: its place in the list. */
  onOnly(line: string, i: number): void;
  /** How those that ran alone since went. */
  since: ReadonlyMap<number, boolean>;
  /** All of them once more and no other, in one command; null when there is none to be sure of. */
  again: OnlyThese | null;
  onClose(): void;
}

export function TestsPanel(p: TestsPanelProps) {
  const [at, setAt] = useState(0);
  return (
    <SidePanel title="Failed tests" over={p.over} focus={p.focus} note={String(p.run.failed)} onClose={p.onClose}>
      <ul class="spanel-rows">
        {p.run.tests.map((t, i) => {
          const name = testName(t), says = p.cover ? p.cover(t.message) : t.message, only = p.lineFor(t), ok = p.since.get(i) === true, can = !!t.file || !!t.maybe?.length;
          const place = t.shown ? `${t.file ? shownPath(t.file, p.cwd) : t.shown.replace(/^\.\//, "")}${t.line ? `, line ${t.line}` : ""}` : "";
          return (
            <li key={`${i}/${name}`}>
              <ListRow data-prow="" tabIndex={i === at ? 0 : -1} onFocus={() => setAt(i)} disabled={!can && !only} onClick={() => { setAt(i); p.onOpen(t); }} tip={`${name}${says ? `\n${says}` : ""}${place ? `\n${place}` : ""}`}
                lead={<span data-kind={ok ? "ok" : "danger"} role="img" aria-label={ok ? "Passed when it ran alone" : "Failed"} title={ok ? "Passed when it ran alone" : undefined}><Icon name={ok ? "check" : "danger"} size={14} /></span>}
                title={<span class="says tname">{name}</span>} sub={<span class="tsays">{says && <span class="says">{says}</span>}{place && <span class="tplace">{place}</span>}</span>}
                actions={only && (
                  <button type="button" class="ib mini-ib" data-prow-more="" tabIndex={i === at ? 0 : -1} aria-label={`Run only ${name}`} title={`Run only this one:\n${only}`} onFocus={() => setAt(i)} onClick={() => p.onOnly(only, i)}><Icon name="play" size={14} /></button>
                )} />
            </li>
          );
        })}
      </ul>
      {!p.run.tests.length && <div class="spanel-none">{`${testWords(p.run)}. The names are no longer in the terminal.`}</div>}
      {p.run.failed > p.run.tests.length && p.run.tests.length > 0 && <div class="spanel-none">{p.run.tests.length >= TESTS_MAX ? `Only the first ${TESTS_MAX} are listed.` : `${p.run.failed - p.run.tests.length} more could not be read.`}</div>}
      {p.again && <div class="tests-foot"><Button size="sm" icon="refresh" title={p.again.command} onClick={() => p.again?.run()}>Run only these again</Button></div>}
    </SidePanel>
  );
}
