// The words of a message in its bubble: code as code, with a button that copies it, and a very long message by its start.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { Words } from "@mini/briefs";
import type { Names } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";
import { copyText, toast } from "../kitx";
import { partsOf, startOfLong } from "../messageText";

function Code({ code }: { code: string }) {
  const copy = async () => {
    const ok = await copyText(code);
    toast(ok ? "Copied" : "Could not copy. Select the text and copy it by hand.", ok ? "ok" : "error");
  };
  return <div class="msg-code">
    {/* A long line is read by scrolling, with the arrow keys too. */}
    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a line wider than the bubble is scrolled with the keyboard */}
    <section tabIndex={0} aria-label="Code"><pre><code>{code}</code></pre></section>
    <IconButton icon="copy" label="Copy code" onClick={() => void copy()} />
  </div>;
}

/** `whole`: someone came to this very message (a search, a link, a pin), so all of it is there to read. */
export function MessageText({ text, whole, names, me, onDm }: { text: string; whole: boolean; names: Names; me: Address; onDm?: (a: Address) => void }) {
  const start = useMemo(() => startOfLong(text), [text]);
  const [open, setOpen] = useState(whole);
  useEffect(() => { if (whole) setOpen(true); }, [whole]);
  const button = useRef<HTMLButtonElement>(null);
  /** Where the button stood when "Show less" was pressed: it stays there, with the start of the message over it. */
  const stood = useRef<number>();
  useLayoutEffect(() => {
    const was = stood.current, el = button.current, log = el?.closest<HTMLElement>(".msg-log");
    stood.current = undefined;
    if (was !== undefined && el && log) log.scrollTop += el.getBoundingClientRect().top - was;
  }, [open]);
  const shown = start === undefined || open ? text : start;
  const parts = useMemo(() => partsOf(shown), [shown]);
  const said = parts.map((p, i) => "text" in p ? <Words key={i} text={p.text} names={names} me={me} onDm={onDm} mention="msg-mention" />
    : p.block ? <Code key={i} code={p.code} /> : <code key={i} class="msg-tick">{p.code}</code>);
  return <>
    {parts.some((p) => "code" in p && p.block) ? <div class="msg-body" data-code="">{said}</div> : <p class="msg-body">{said}</p>}
    {start !== undefined && <button ref={button} type="button" class="msg-more-words" aria-expanded={open}
      onClick={(e) => { if (open) stood.current = e.currentTarget.getBoundingClientRect().top; setOpen(!open); }}>{open ? "Show less" : "Show more"}</button>}
  </>;
}
