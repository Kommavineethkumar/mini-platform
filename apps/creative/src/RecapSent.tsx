// What this person sent on from a session, in its recap (cameOf.ts): one quiet line for each, which opens the app it went to.
import { Button, Icon } from "@mini/kit";
import { TASK_ICON } from "./addToTask";
import { cameWords, type Came } from "./cameOf";

const ICON = { followUp: "cal", board: "note", tasks: TASK_ICON, sent: "send" } as const;

export function RecapSent({ came, onOpen }: { came: readonly Came[]; onOpen: (app: string) => void }) {
  if (came.length === 0) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
    <ul class="recap-sent" role="list" aria-label="What you sent on">
      {came.map((c) => { const words = cameWords(c); return <li key={`${c.what} ${c.app}`}><Icon name={ICON[c.what]} size={14} /><span>{words}</span><Button kind="ghost" size="sm" onClick={() => onOpen(c.app)}>Open<span class="sr-only">{`: ${words}`}</span></Button></li>; })}
    </ul>
  );
}
