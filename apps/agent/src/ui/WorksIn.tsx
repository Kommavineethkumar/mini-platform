// Where the open chat works, in view when it is not where the window is (core/worksIn.ts): the project's name in the chat's head, with
// the mark the project picker gives it.
import { Pill } from "@mini/kit";
import { worksElsewhere, type PlacedChat } from "../core/worksIn";
import type { Controller } from "./controller";
import "./works-in.css";

/** The project the chat is tied to. Nothing when the window shows that project too. */
export function WorksIn({ c, chat }: { c: Pick<Controller, "mini">; chat: PlacedChat | undefined }) {
  if (!worksElsewhere(chat, c.mini?.context)) return null;
  const name = chat?.project || "another project";
  return (
    <span class="ag-works-in" title={`This chat works in ${name}, not in the ${c.mini.context.project ? "project" : "workspace"} you have open`}>
      <Pill kind="neutral" icon="folder"><span class="visually-hidden">Works in </span><span class="t">{name}</span></Pill>
    </span>
  );
}
