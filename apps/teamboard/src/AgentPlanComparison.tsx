import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";

type Line = { number: number; text: string };
type Comparison = { added: Line[]; removed: Line[] } | "too_large";
const maxLines = 256;
const maxChars = 24_000;

/** Bounded, ordered line changes; common lines and feedback are not added to the comparison. */
export function compareAgentPlanText(before: string, after: string): Comparison {
  if (before === after) return { added: [], removed: [] };
  if (before.length > maxChars || after.length > maxChars) return "too_large";
  const old = before.split("\n"), next = after.split("\n");
  if (old.length > maxLines || next.length > maxLines) return "too_large";
  const width = next.length + 1;
  const lcs = new Uint16Array((old.length + 1) * width);
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      lcs[i * width + j] = old[i] === next[j]
        ? 1 + lcs[(i + 1) * width + j + 1]
        : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }
  const added: Line[] = [], removed: Line[] = [];
  for (let i = 0, j = 0; i < old.length || j < next.length;) {
    if (i < old.length && j < next.length && old[i] === next[j]) { i++; j++; }
    else if (i < old.length && (j === next.length || lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
      removed.push({ number: i + 1, text: old[i] }); i++;
    } else {
      added.push({ number: j + 1, text: next[j] }); j++;
    }
  }
  return { added, removed };
}

export function AgentPlanComparison(p: {
  from: number; to: number; current: () => boolean; load: () => Promise<readonly [string, string]>;
}) {
  const [result, setResult] = useState<Comparison | "loading" | "unavailable">();
  const busy = useRef(false);
  const guard = useRef(0);
  const mounted = useRef(true);
  const trigger = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLElement>(null);
  const focusNext = useRef<"trigger" | "panel">();
  const close = (restoreFocus = false) => {
    focusNext.current = restoreFocus ? "trigger" : undefined;
    guard.current++; busy.current = false; setResult(undefined);
  };
  useLayoutEffect(() => {
    const next = focusNext.current;
    focusNext.current = undefined;
    if (next === "panel") panel.current?.focus();
    if (next === "trigger") trigger.current?.querySelector("button")?.focus();
  }, [result]);
  useLayoutEffect(() => {
    mounted.current = true;
    const recheck = () => close();
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    const off = mini.onActive?.(() => close());
    return () => {
      mounted.current = false; guard.current++; off?.();
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, []);
  const shownComparison = guard.current;
  const open = async (retryOf?: number) => {
    if (!mounted.current || !p.current() || busy.current || (retryOf !== undefined && retryOf !== guard.current)) return;
    const ticket = ++guard.current;
    const active = () => mounted.current && p.current() && guard.current === ticket;
    focusNext.current = "panel";
    busy.current = true; setResult("loading");
    try {
      const [before, after] = await p.load();
      if (active()) setResult(compareAgentPlanText(before, after));
    } catch {
      if (active()) setResult("unavailable");
    } finally {
      if (guard.current === ticket) busy.current = false;
    }
  };
  if (!p.current()) return null;
  let status = "";
  if (result === "loading") status = "Checking both published plans…";
  else if (result === "too_large") status = "These plans are too long for a line comparison. Read both published plans above.";
  else if (typeof result === "object") {
    const added = result.added.length, removed = result.removed.length;
    status = added || removed
      ? `${added} ${added === 1 ? "line" : "lines"} added, ${removed} ${removed === 1 ? "line" : "lines"} removed.`
      : "The published plan text is unchanged.";
  }
  return <>
    {result === undefined && <span ref={trigger}><Button onClick={() => void open()}>Compare versions {p.from} and {p.to}</Button></span>}
    {result !== undefined && <section ref={panel} tabIndex={-1} aria-label={`Plan comparison: versions ${p.from} and ${p.to}`}>
      <p role="status" hidden={!status}>{status}</p>
      {result === "unavailable" && <>
        <p role="alert">Mini couldn’t verify both exact versions. No comparison was shown.</p>
        <Button onClick={() => void open(shownComparison)}>Retry comparison</Button>
      </>}
      {typeof result === "object" && <>
        <p>Text changes only. This does not sign off on either plan or move the task.</p>
        {([["Removed", p.from, result.removed], ["Added", p.to, result.added]] as const).map(([label, version, lines]) =>
          lines.length > 0 && <section key={label} aria-label={`${label} lines in version ${version}`}>
            <h5>{label} · version {version}</h5>
            <ol>{lines.map(line => <li key={line.number} value={line.number} style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>
              {line.text || <span>(blank line)</span>}
            </li>)}</ol>
          </section>)}
      </>}
      <Button onClick={() => close(true)}>Close plan comparison</Button>
    </section>}
  </>;
}
