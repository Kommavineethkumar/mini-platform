// The question before a formatter runs for the first time in a project: the exact command, and what a yes means.
import { Button, Dialog } from "@mini/kit";
import { CheckRows } from "../checks/CheckAsk";
import type { Checks } from "../checks/useChecks";
import { RUNS_SETTINGS, TOOL_NAME, whyWords } from "./tools";
import type { Asked } from "./useFormat";

export function FormatAsk({ asked, checks, onAnswer: answer }: { asked: Asked; checks?: Checks; onAnswer: (yes: boolean) => void }) {
  const { found, before } = asked, name = TOOL_NAME[found.chosen.tool], root = found.chosen.root;
  // The project's checkers that were not asked about yet go into the same question.
  const also = checks?.pending() ?? [];
  const onAnswer = (yes: boolean) => { if (yes && also.length) void checks?.allow(also, true); answer(yes); };
  return (
    <Dialog title={`Let ${name} format files in this project?`} sub={`${name}, ${whyWords(found.chosen)}`} width={460} onClose={() => onAnswer(false)}
      footer={<><Button onClick={() => onAnswer(false)}>Not now</Button><Button kind="primary" onClick={() => onAnswer(true)}>{before === "format" ? "Allow and format" : "Allow when I save"}</Button></>}>
      <div class="ed-format-ask">
        <p>Mini will run this on your computer, in {root ? <b>{root}</b> : "the workspace folder"}, {before === "format" ? "each time you format a file" : "each time you save or format a file"}:</p>
        <p class="ed-format-cmd"><code>{found.command}</code></p>
        {also.length > 0 && <div class="ed-checks-ask"><p>And to check it as you write:</p><ul><CheckRows list={also} /></ul></div>}
        <p>{found.whose === "project" ? "This program came with the project, and its settings can hold code of their own. Say yes only if you trust the people who made this project."
          : RUNS_SETTINGS.has(found.chosen.tool) ? "This is the copy on this computer. The project's settings for it can hold code of their own, so say yes only if you trust the people who made this project."
          : "This is the copy on this computer. It reads the project's settings for it."}
          {found.whose === "computer" && found.chosen.listed && " The project names a copy of its own that is not installed here, so this one may be another version."}</p>
        <p class="muted">You can take this back any time: press {name} in the status bar.</p>
      </div>
    </Dialog>
  );
}
