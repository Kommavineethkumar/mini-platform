// AGT-23 · Compare branches: the open thread and another one side by side from where they split, read-only, with the way
// back to the chat. It only reads (ui/run/compare.ts): nothing here runs the agent, sends, switches or changes a branch.
import { Button, Icon, Select } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Conversation, ConvItem, Run } from "../core/types";
import type { Controller } from "./controller";
import { replyText } from "./copy";
import type { BranchCompare as Compare, CompareChoice } from "./run/compare";

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const RUN_STATUS: Record<string, string> = { error: "The run failed.", stopped: "Stopped.", interrupted: "Interrupted.", waiting: "Waiting for you.", running: "Still running." };

/** One item of a side, as text only: your message, the agent's answer, or a note. */
function CompareItem({ it, runs, unavailable }: { it: ConvItem; runs: Record<string, Run>; unavailable?: ReadonlySet<string> }) {
  if (it.kind === "user") return <li class="ag-cmp-item you"><span class="who">You</span><p class="ag-cmp-text ag-cmp-said">{it.text}</p></li>;
  if (it.kind === "note") return <li class="ag-cmp-item note"><p class="ag-cmp-text muted">{it.text}</p></li>;
  const run = runs[it.runId];
  const reply = run ? replyText(run) : "";
  const status = run ? RUN_STATUS[run.status] : unavailable?.has(it.runId) ? "This saved answer could not be read." : "This answer is no longer kept.";
  return (
    <li class="ag-cmp-item bot">
      <span class="who"><Icon name="agent" size={12} />Agent</span>
      {reply && <p class="ag-cmp-text">{clip(reply, 1200)}</p>}
      {status && <p class="ag-cmp-text muted">{status}</p>}
      {!reply && !status && <p class="ag-cmp-text muted">No text in this answer.</p>}
    </li>
  );
}

function Side({ title, tag, items, runs, unavailable, accent, sameTitle }: { title: string; tag: string; items: ConvItem[]; runs: Record<string, Run>; unavailable?: ReadonlySet<string>; accent?: boolean; sameTitle?: boolean }) {
  return (
    <section class={`ag-cmp-col${accent ? " accent" : ""}`} aria-label={sameTitle && tag ? `${title} · ${tag}` : title}>
      <header><b>{title}</b><span class="muted">{tag}</span></header>
      {items.length ? <ol>{items.map((it) => <CompareItem key={it.id} it={it} runs={runs} unavailable={unavailable} />)}</ol> : <p class="muted">Nothing after the split yet.</p>}
    </section>
  );
}

/** The line above the two sides: where they split. */
export function splitLine(d: Pick<Compare, "split">): string {
  const f = d.split.forkItem;
  if (!f) return "These threads share nothing: each is shown from its start.";
  const where = f.kind === "user" ? `your message “${clip(f.text.replace(/\s+/g, " "), 60)}”` : f.kind === "run" ? "an answer" : "a note";
  return `Both share the first ${d.split.shared === 1 ? "item" : `${d.split.shared} items`}, up to ${where}. Each side shows what came after.`;
}

export function BranchCompare({ c, conv, choices, initial, onBack }: { c: Controller; conv: Conversation; choices: CompareChoice[]; initial?: string; onBack: () => void }) {
  const [key, setKey] = useState(initial ?? "");
  const [attempt, setAttempt] = useState(0);
  // Use the first choice only before a comparison is selected, never when that exact thread goes away.
  const choice = key ? choices.find((x) => x.key === key) : choices[0];
  const selected = choice?.key ?? "";
  const missing = !!key && !choice;
  const options = choices.map((x) => ({ value: x.key, label: x.label }));
  // Selecting the same fork does not make a read of an earlier current transcript valid.
  const scope = useMemo(() => ({}), [c, conv.id, conv.activeBranchId, conv.title, conv.items, conv.branches, selected]);
  const [read, setRead] = useState<{ scope: typeof scope; result: Compare | { error: string } }>();
  const data = read?.scope === scope ? read.result : undefined;
  const sameTitle = data && "left" in data && data.left.label === data.right.label;
  const retried = useRef<typeof read>();
  const title = useRef<HTMLHeadingElement>(null);
  const retry = (event: MouseEvent) => {
    if (!read || read.scope !== scope || retried.current === read) return;
    retried.current = read;
    const heading = title.current;
    // The focused retry is about to unmount. Move only its own focus before the read, never on settlement.
    if (heading && event.currentTarget === heading.ownerDocument.activeElement) heading.focus();
    setAttempt((n) => n + 1);
  };
  useLayoutEffect(() => { if (!key && selected) setKey(selected); }, [key, selected]);
  useLayoutEffect(() => {
    if (!selected) return;
    let live = true;
    setRead(undefined);
    const finish = (result: Compare | { error: string }) => { if (live) setRead({ scope, result }); };
    void c.loadBranchCompare(selected).then(finish, () => finish({ error: "Mini couldn’t read the comparison." }));
    return () => { live = false; };
  }, [c, scope, selected, attempt]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onBack(); } };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [onBack]);
  return (
    <section class="ag-compare" aria-label="Compare directions" data-mini-region="branch-compare" data-mini-region-label="Compare directions">
      <div class="ag-compare-head">
        <Button size="sm" kind="ghost" icon="left" onClick={onBack}>Back to chat</Button>
        <h2 ref={title} tabIndex={-1}>Compare directions</h2>
        <span style={{ flex: 1 }} />
        {choices.length > 0 && <Select ariaLabel="Compare with" value={missing ? key : selected}
          options={missing ? [{ value: key, label: "Selected thread unavailable" }, ...options] : options} onChange={setKey} />}
      </div>
      {missing ? <p role="alert">The selected direction or fork is no longer available to compare.</p>
        : !choices.length ? <p class="muted">This chat has no other direction or fork to compare with.</p>
        : !data ? <p class="muted" role="status">Reading both threads…</p>
        : "error" in data ? <><p role="alert">{data.error}</p><Button size="sm" onClick={retry}>Try again</Button></>
        : (
          <>
            <p class="muted ag-compare-split">{splitLine(data)}</p>
            {data.unavailableRuns?.size ? <div>
              <p role="alert">Some saved answers could not be read. The comparison is incomplete.</p>
              <Button size="sm" onClick={retry}>Retry comparison</Button>
            </div> : null}
            <div class="ag-compare-cols">
              <Side title={data.left.label} tag="The thread you are on" sameTitle={sameTitle} items={data.split.left} runs={data.runs} unavailable={data.unavailableRuns} />
              <Side title={data.right.label} tag={choice?.detail ?? ""} sameTitle={sameTitle} items={data.split.right} runs={data.runs} unavailable={data.unavailableRuns} accent />
            </div>
            <p class="muted ag-compare-note">Read-only: nothing here runs the agent or sends anything.</p>
          </>
        )}
    </section>
  );
}
