// "Ask often", under the talk card: the requests the person kept (core/often.ts), each a button that asks it again. Shown only when
// there is one. Kept only in a personal workspace: in a team's, somebody else may be signed in on this computer when Voice opens again.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { Button, LinkButton, useListMotion } from "@mini/kit";
import { askProblem, type AskResult } from "../core/ownCalls";
import { changeOften, OFTEN_KEY, oftenProblem, readOften, withOften, withoutOften } from "../core/often";
import "./often.css";

const FAILED = "That could not be saved. Try again.";
const own = (): boolean => isPersonalWorkspaceId(mini.context?.workspace);

export interface Often {
  list: readonly string[];
  /** What is kept has been looked up: until then an empty list says nothing. */
  read: boolean;
  /** Keeps a request; answers why it could not, or "" when it is kept. */
  add(text: string, at?: number): Promise<string>;
  /** False when it could not be taken out. */
  remove(text: string): Promise<boolean>;
}

/** Undefined where they cannot be kept. */
export function useOften(): Often | undefined {
  const [list, setList] = useState<readonly string[]>([]);
  const [here, setHere] = useState(own);
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => {
      setHere(own());
      if (!own()) { setList([]); return; }
      void mini.kv.get(OFTEN_KEY).then((raw) => { if (live) setList(own() ? readOften(raw) : []); }, () => { /* keep what is shown */ }).then(() => { if (live) setLooked(true); });
    };
    read();
    const offs = [mini.on("storage.changed", (e) => { if (e.key === OFTEN_KEY) read(); }), mini.on("context", () => { setList([]); read(); })];
    return () => { live = false; for (const off of offs) off(); };
  }, []);
  const change = async (fn: (now: string[]) => string[] | null): Promise<boolean> => {
    if (!own()) return false;
    let next: string[] | null = null;
    const done = await changeOften(mini.kv, (now) => { next = fn(now); return next; });
    if (done && next) setList(next);
    return done;
  };
  return here ? {
    list, read: looked,
    async add(text, at) {
      let why = FAILED;
      const done = await change((now) => { why = oftenProblem(now, text); return withOften(now, text, at); }).catch((e: unknown) => { why = (e as Error | null)?.message.includes("could not be read") ? (e as Error).message : FAILED; return false; });
      return done ? "" : why;
    },
    remove: (text) => change((now) => withoutOften(now, text)).catch(() => false),
  } : undefined;
}

export function OftenAsks({ often, ask }: { often: Often; ask: (text: string) => Promise<AskResult | undefined> }) {
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState("");
  const [gone, setGone] = useState<{ text: string; at: number } | null>(null);
  const box = useRef<HTMLElement>(null);
  const sending = useRef(false);
  // Removing takes the pressed button away with the keyboard on it: Undo is what comes next, and after Undo the request is back.
  const was = useRef(gone);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (was.current !== gone && (!at || at === document.body)) box.current?.querySelector<HTMLElement>(gone ? ".often-gone button" : ".often-list button")?.focus();
    was.current = gone;
  }, [gone]);
  // The one removed leaves, the others close up, and the line with Undo comes in under them.
  useListMotion(box, [...often.list, ...(gone ? ["gone"] : []), ...(msg ? ["said"] : [])], { layout: String(editing) });
  if (often.list.length === 0 && !gone) return null;
  const send = async (text: string) => {
    if (sending.current) return;
    sending.current = true;
    setMsg("");
    try { setMsg(askProblem(await ask(text).catch(() => undefined))); } finally { sending.current = false; }
  };
  const remove = async (text: string, at: number) => {
    setMsg("");
    if (!(await often.remove(text))) { setMsg(FAILED); return; }
    setGone({ text, at });
  };
  const undo = async (it: { text: string; at: number }) => {
    const why = await often.add(it.text, it.at);
    if (why) { setMsg(why); return; }
    setGone(null);
  };
  const done = editing && often.list.length > 0;
  return (
    <section ref={box} class="often" aria-label="Ask often" data-mini-region="often" data-mini-region-label="Ask often">
      <div class="hist-head"><h2 class="cap">Ask often</h2>{often.list.length > 0 && <LinkButton label={done ? "Done editing Ask often" : "Edit Ask often"} onClick={() => { setEditing(!editing); setGone(null); setMsg(""); }}>{done ? "Done" : "Edit"}</LinkButton>}</div>
      {often.list.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul role="list" class="often-list">
          {often.list.map((text, i) => (
            <li key={text} data-flip-key={text}>{done
              ? <Button size="sm" icon="x" label={`Remove “${text}”`} title={text} onClick={() => void remove(text, i)}><span class="ell">{text}</span></Button>
              : <Button size="sm" class="often-ask" label={`Ask “${text}”`} title={text} onClick={() => void send(text)}><span class="ell">{text}</span></Button>}</li>
          ))}
        </ul>
      )}
      {gone && <p class="often-gone" data-flip-key="gone"><span role="status">Removed from Ask often.</span> <LinkButton size="inline" onClick={() => void undo(gone)}>Undo</LinkButton></p>}
      {msg && <p class="often-said" data-flip-key="said" role="status">{msg}</p>}
    </section>
  );
}
