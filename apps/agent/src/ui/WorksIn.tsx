// Where the open chat works, in view when it is not where the window is (core/worksIn.ts): the project's name in the chat's head, with
// the mark the project picker gives it, and one line in "Send to…", whose apps are the window's own.
import { Pill } from "@mini/kit";
import { useEffect } from "preact/hooks";
import { goesToLine, worksElsewhere, type PlacedChat } from "../core/worksIn";
import { useCtl } from "./common";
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

interface GoesToProps { c: Controller; chatId: string; /** The line came, or changed its height. */ onResize: () => void }

/** Where what is sent from this chat goes, when the chat works somewhere else. */
export function GoesTo(p: GoesToProps) {
  const chat = p.c.state.conv?.id === p.chatId ? p.c.state.conv : undefined;
  return worksElsewhere(chat, p.c.mini.context) ? <GoesToLine {...p} chat={chat} /> : null;
}

/** The names of the projects are asked for here, once, unless the project picker did. */
function GoesToLine({ c, chat, onResize }: GoesToProps & { chat: PlacedChat | undefined }) {
  const { contexts } = useCtl(c), line = goesToLine(chat, c.mini.context, contexts);
  useEffect(() => { if (!contexts) void c.loadContexts(); }, []);
  useEffect(onResize, [line]);
  return <p class="ag-goes-to muted">{line}</p>;
}
