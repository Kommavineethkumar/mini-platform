import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { copyText } from "../clipboard";
import type { Trouble } from "./trouble";

/** What git refused, under its sentence: what to run, and what git said for who asks. What a check printed is StoppedBox.tsx's. */
export function Told({ trouble }: { trouble: Trouble }) {
  const [copied, setCopied] = useState(false);
  const commands = trouble.commands?.join("\n");
  return (
    <>
      {commands && <div class="gc-run"><pre>{commands}</pre><Button size="sm" onClick={() => { void copyText(commands).then(setCopied); }}>{copied ? "Copied" : "Copy"}</Button></div>}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box of text that scrolls has to be reached with the keyboard */}
      {trouble.details && <details class="gc-more"><summary>What git said</summary><section class="gc-out" tabIndex={0} aria-label="What git said"><pre>{trouble.details}</pre></section></details>}
    </>
  );
}
