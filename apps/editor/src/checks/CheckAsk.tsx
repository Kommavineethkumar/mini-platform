// The question before a project's own programs run for the first time: every command, once, for checking and for laying files out.
import { useEffect, useReducer } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { TOOL_NAME, whyWords } from "../projectformat/tools";
import type { Format } from "../projectformat/useFormat";
import type { Stand } from "./desk";
import { CHECK_NAME, checkWhy, RUNS_CODE } from "./tools";
import type { Checks } from "./useChecks";

/** The rows for the checkers, as they stand in both questions (../projectformat/FormatAsk.tsx). */
export function CheckRows({ list }: { list: readonly Stand[] }) {
  return <>{list.map((s) => <li key={s.checker.tool}>
    <p><b>{CHECK_NAME[s.checker.tool]}</b>, {checkWhy(s.checker)}, {s.checker.live ? "when you pause while you write" : "when you save"}{s.checker.root ? <>, in <b>{s.checker.root}</b></> : ""}</p>
    <p class="ed-checks-line"><code>{s.command}</code></p>
  </li>)}</>;
}

export function CheckAsk({ checks, format }: { checks: Checks; format: Format }) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => checks.subscribe(() => draw(undefined)), [checks]);
  const list = checks.pending(), tidy = format.on && format.found?.kind === "ready" && !format.found.yes ? format.found : null;
  const done = () => checks.setAsked(false);
  // Answered in another window, or the program is gone: there is nothing to ask any more.
  useEffect(() => { if (!list.length) done(); }, [list.length]);
  if (!list.length) return null;
  const code = list.some((s) => s.whose === "project" || RUNS_CODE.has(s.checker.tool)) || tidy?.whose === "project";
  const one = list.length + (tidy ? 1 : 0) === 1;
  const yes = async () => { done(); if (tidy) await format.allow(); await checks.allow(list, true); };
  return (
    <Dialog title="Check this project as you write?" sub="With the checkers its own files name" width={500} onClose={done}
      footer={<><Button onClick={done}>Not now</Button><Button kind="primary" onClick={() => void yes()}>Allow and check</Button></>}>
      <div class="ed-checks-ask">
        <p>Mini will run {one ? "this" : "these"} on your computer, in this project, and mark what {list.length === 1 ? "it finds" : "they find"} in the text:</p>
        <ul><CheckRows list={list} />
          {tidy && <li><p><b>{TOOL_NAME[tidy.chosen.tool]}</b>, {whyWords(tidy.chosen)}, when you format a file</p><p class="ed-checks-line"><code>{tidy.command}</code></p></li>}
        </ul>
        <p>{code ? one ? "It runs code that came with the project. Say yes only if you trust the people who made it." : "Some of these run code that came with the project. Say yes only if you trust the people who made it." : one ? "This is the copy on this computer. It reads the project's settings for it." : "These are the copies on this computer. They read the project's settings for them."}</p>
        <p class="muted">A check never changes your code. You can switch {one ? "it" : "each one"} off any time in the status bar.</p>
      </div>
    </Dialog>
  );
}
