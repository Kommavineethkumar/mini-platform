// The tests that failed, over the line after a failure: each opens where it failed, and "Run only these again" runs just them. A place
// the runner did not print is not made up: such a row opens the file, or says that it can't.
import { Button, IconButton, ListRow } from "@mini/kit";
import { type Again, type FailedTest, testName, type TestRunFound } from "@mini/kit/src/testResults";
import { shownPath } from "./problems";
import type { FileLink } from "./shellint";

export interface TestListProps {
  run: TestRunFound;
  cwd: string;
  /** The one opened last. */
  at: number;
  again: Again;
  /** Labs, Cover secrets on screen: how words are shown. */
  cover: ((text: string) => string) | null;
  onOpen(i: number, link: FileLink): void;
  onAgain(): void;
  onClose(): void;
}

/** Where it failed, as far as the output says. */
export function whereWords(t: FailedTest, cwd: string): string {
  const file = t.path === null ? t.file : shownPath(t.path, cwd);
  if (file === null) return "The output does not name its file";
  if (t.path === null) return `${file}${t.line ? `, line ${t.line}` : ""}, in a folder the output does not name`;
  return t.line ? `${file}, line ${t.line}` : `${file}, no line named`;
}

export function TestList({ run, cwd, at, again, cover, onOpen, onAgain, onClose }: TestListProps) {
  const show = cover ?? ((s: string) => s), total = run.failed + run.files;
  return (
    <section class="after-tests" aria-label="Tests that failed" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <ul class="after-rows">
        {run.tests.map((t, i) => {
          const name = show(testName(t)), why = t.why && show(t.why), path = t.path;
          return (
            <li key={i}>
              <ListRow selected={i === at} disabled={path === null} tip={[name, why].filter(Boolean).join("\n")} title={t.kind === "file" ? `${name} did not run` : name}
                sub={[whereWords(t, cwd), why].filter(Boolean).join(" · ")}
                onClick={() => { if (path !== null) onOpen(i, { start: 0, end: 0, path, ...(t.line ? { line: t.line, ...(t.col ? { col: t.col } : {}) } : {}) }); }} />
            </li>
          );
        })}
      </ul>
      <div class="after-foot">
        {"command" in again
          ? <Button size="sm" kind="primary" icon="refresh" title={again.command} onClick={onAgain}>{run.tests.length === 1 ? "Run only this again" : "Run only these again"}</Button>
          : <span class="after-note">{again.say}</span>}
        {run.missing && <span class="after-note">{run.tests.length} of {total} are listed</span>}
        <IconButton icon="x" label="Close the list" size={12} onClick={onClose} />
      </div>
    </section>
  );
}
