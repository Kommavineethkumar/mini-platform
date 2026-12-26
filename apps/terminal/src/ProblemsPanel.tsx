// Labs: Errors you can open. What the last failed command complained about, grouped by file; pressing one opens that file at the
// line. Previous and Next open the one before or after the last one opened.
import { Icon, IconButton, ListRow } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { flat, shownPath, type FileProblems, type Found, type Problem } from "./problems";
import { PathHead, SidePanel } from "./SidePanel";

export function ProblemsPanel(p: { found: Found; cwd: string; over: boolean; focus: boolean; /** Labs, Cover secrets on screen: how a message is shown. */ cover?: ((text: string) => string) | undefined; onOpen(file: FileProblems, problem: Problem): void; onClose(): void }) {
  const all = flat(p.found);
  const [at, setAt] = useState(-1);
  const rows = useRef<HTMLDivElement>(null);
  const open = (i: number) => { const x = all[i]; if (!x) return; setAt(i); p.onOpen(x.file, x.problem); };
  useEffect(() => { if (at >= 0) rows.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at]);
  const place = at >= 0 ? `${at + 1} of ${all.length}` : `${all.length}${p.found.more ? "+" : ""}`;

  return (
    <SidePanel title={!p.found.errors ? "Warnings to open" : p.found.warnings ? "Problems to open" : "Errors to open"} over={p.over} focus={p.focus} note={place} onClose={p.onClose}
      actions={all.length > 1 && <>
        <IconButton icon="up" label="Open the previous one" disabled={at <= 0} onClick={() => open(at - 1)} />
        <IconButton icon="down" label="Open the next one" disabled={at >= all.length - 1} onClick={() => open(at + 1)} />
      </>}>
      <div ref={rows}>
        {p.found.files.map((f) => (
          <section key={f.path} aria-label={shownPath(f.path, p.cwd)}>
            <PathHead path={shownPath(f.path, p.cwd)} tip={f.path} />
            <ul class="spanel-rows">
              {f.problems.map((x) => {
                const i = all.findIndex((y) => y.problem === x), bad = x.kind === "error", says = p.cover ? p.cover(x.message) : x.message;
                return (
                  <li key={i}>
                    <ListRow data-prow="" tabIndex={i === Math.max(0, at) ? 0 : -1} selected={i === at} onClick={() => open(i)} tip={says}
                      lead={<span data-kind={bad ? "danger" : "warn"} role="img" aria-label={bad ? "Error" : "Warning"}><Icon name={bad ? "danger" : "warn"} size={14} /></span>}
                      title={<span class="says">{says}</span>} sub={`Line ${x.line}${x.col ? `, column ${x.col}` : ""}`} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {p.found.more && <div class="spanel-none">Only the first {all.length} are listed.</div>}
      </div>
    </SidePanel>
  );
}
