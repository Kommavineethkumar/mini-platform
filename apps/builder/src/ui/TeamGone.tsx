// What the person just took away from the team, and the way to put it back: the same line for a comment, an ask and a rule.
import { Button } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import "./TeamApps.css";

const MAX = 60;
/** Drawn with a `key` of its own for each thing that goes. */
export function TeamGone({ text, busy = false, more, onBack }: { text: string; busy?: boolean; more?: string; onBack: () => void }) {
  const said = text.replace(/[\s.]+$/, "") || text;
  const line = useRef<HTMLDivElement>(null);
  // The button that was pressed went with what it stood in: the keyboard goes to the way back.
  // A button that is off can't take it, so not before the work is done.
  useEffect(() => { if (!busy) line.current?.querySelector("button")?.focus(); }, [busy]);
  return (
    <div class="bd-rules-gone small" role="status" ref={line}>
      <span>Removed “{said.length > MAX ? `${said.slice(0, MAX - 1).trimEnd()}…` : said}”.{more ? ` ${more}` : ""}</span>
      <Button size="sm" kind="ghost" disabled={busy} onClick={onBack}>Put it back</Button>
    </div>
  );
}
