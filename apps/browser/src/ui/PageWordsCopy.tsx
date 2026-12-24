// Find pages by what they said (Labs, `labsPageWords`; docs/design/find-by-words.md): Mini's own copy of a page, for when the
// sentence is not on it any more or the page is gone. It says at the top that it is a copy, and from which day. Text only.
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { linesOf, marksIn, passageFor, readQuery } from "../core/pageWords";
import { hostOf } from "../core/url";
import { keptCopy, pageWordsOn, type KeptCopy } from "../pageWordsLab";
import { openTab, useOcclusion } from "../tabActions";
import { Marked } from "./PageWords";
import "./PageWords.css";

const WHY: Record<KeptCopy["why"], string> = {
  missing: "Those words are not on the page now.",
  unread: "The page didn’t open, or Mini can’t look inside it.",
  asked: "",
};

export function PageWordsCopy() {
  const c = keptCopy.value;
  return c && pageWordsOn.value ? <Inside key={`${c.url}\n${c.query}`} copy={c} /> : null;
}

function Inside({ copy }: { copy: KeptCopy }) {
  useOcclusion(true, "page-copy");
  const at = useRef<HTMLParagraphElement>(null);
  const { lines, here, q } = useMemo(() => {
    const query = readQuery(copy.query);
    return { lines: linesOf(copy.text), q: query, here: query ? passageFor(copy.text, query, copy.title)?.at : undefined };
  }, [copy]);
  useLayoutEffect(() => { at.current?.scrollIntoView?.({ block: "center" }); }, []);
  const day = new Date(copy.seen).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const close = () => { keptCopy.value = null; };
  return (
    <Dialog title={copy.title || hostOf(copy.url)} width={640} onClose={close} class="pw-copy" sub={`${WHY[copy.why]} This is Mini’s copy of what ${hostOf(copy.url)} said on ${day}.`.trim()}
      footer={copy.why === "asked" ? <><Button onClick={() => { close(); void openTab(copy.url).catch(() => {}); }}>Open the page</Button><Button kind="primary" onClick={close}>Done</Button></> : <Button kind="primary" onClick={close}>Done</Button>}>
      <div class="pw-text" dir="auto">
        {lines.map((l, i) => l.trim() && <p key={i} ref={i === here ? at : undefined} class={i === here ? "here" : undefined} dir="auto">{q ? <Marked text={l} marks={marksIn(l, q)} /> : l}</p>)}
      </div>
    </Dialog>
  );
}
