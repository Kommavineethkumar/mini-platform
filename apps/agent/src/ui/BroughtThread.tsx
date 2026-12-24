// What was said in a chat before it was brought into Mini, over the chat's own thread. Only text: nothing here can be sent again,
// edited, run or opened as a step, and pictures are never loaded.
import { Button } from "@mini/kit";
import { useState } from "preact/hooks";
import { speaker, type BroughtChat } from "../core/brought";
import { Markdown } from "./markdown";
import "./importChats.css";

const SHOWN = 30;

export function BroughtThread({ b }: { b: BroughtChat }) {
  const [more, setMore] = useState(0);
  const start = Math.max(0, b.turns.length - SHOWN - more);
  const missing = [b.earlier ? `${b.earlier.toLocaleString()} older ${b.earlier === 1 ? "message" : "messages"}` : "", b.left ? `${b.left.toLocaleString()} ${b.left === 1 ? "file or step" : "files or steps"}` : ""].filter(Boolean).join(" and ");
  return (
    <div class="ag-brought" data-brought="">
      {start > 0 ? <div class="ag-earlier"><Button size="sm" kind="ghost" onClick={() => setMore((n) => n + 100)}>{`Show earlier messages (${start.toLocaleString()})`}</Button></div>
        : missing && <div class="ag-brought-left">{`${missing} did not come along.`}</div>}
      {b.turns.slice(start).map((t, i) => (t.who === "you"
        ? <div class="msg-user" key={start + i}><h2 class="visually-hidden">You said</h2>{t.text}</div>
        : <div key={start + i}><h2 class="ag-brought-who">{speaker(b, "them") === "Mini" ? "Answer" : speaker(b, "them")}</h2><div class="msg-agent"><Markdown text={t.text} /></div></div>))}
    </div>
  );
}
