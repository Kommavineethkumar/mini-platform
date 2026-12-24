// WentTo: the quiet line under a note, a task or a check-in that says where it went with "Send to…", with the way there. It shows
// what `mini.links.of(back)` answers (CONTRACT § 3.8 "Went to", Labs "Remember where you sent things"), so it is nothing at all
// while that lab is off, for what never went anywhere, and in an older Mini. Asked when the item opens, when the person comes
// back to the view, and when the app says it just sent it (`look`); never on a timer.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem, Popover, ago } from "../components";
import "./wentTo.css";

/** One place it went, as `mini.links.of` answers it. */
export interface WentPlace { app: string; /** "task", "event", "note" or "focus block", when that is known. */ kind?: string; at: number; open: () => void }

/** Mini answers a pane at most five times a second and says nothing to the rest, so questions of one pane wait for each other. */
const APART_MS = 220;
let line: Promise<unknown> = Promise.resolve();
function inTurn<T>(ask: () => Promise<T>): Promise<T> {
  const mine = line.then(ask);
  line = mine.catch(() => null).then(() => new Promise((r) => setTimeout(r, APART_MS)));
  return mine;
}

/**
 * Where the item went, the latest first. `item` is what tells it from another (its id), null while it has none; `ask` is
 * `() => mini.links.of(back)`, with the same `back` the app sends. `look` asks again: call it once a send has resolved.
 */
export function useWentTo(item: string | null, ask: () => Promise<readonly WentPlace[]>): { went: readonly WentPlace[]; look: () => void } {
  const [said, setSaid] = useState<{ item: string; went: readonly WentPlace[] } | null>(null);
  const now = useRef({ item, ask });
  now.current = { item, ask };
  const look = useCallback(() => {
    const mine = now.current.item;
    if (mine === null) return;
    // An item that was left while this waited its turn is not asked about. An SDK without `mini.links` throws, and says nothing.
    void inTurn(async () => (now.current.item === mine ? now.current.ask() : null))
      .then((went) => { if (went && now.current.item === mine) setSaid({ item: mine, went }); }, () => {});
  }, []);
  useEffect(() => {
    if (item === null) return;
    look();
    window.addEventListener("focus", look);
    return () => { now.current = { ...now.current, item: null }; window.removeEventListener("focus", look); };
  }, [item, look]);
  return { went: said?.item === item ? said.went : [], look };
}

const an = (kind: string): string => (/^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`);
/** "Schedule, as an event", or the app alone. */
export const wentPlaceWords = (p: Pick<WentPlace, "app" | "kind">): string => (p.kind ? `${p.app}, as ${an(p.kind)}` : p.app);

const WIDTH = 280;
export function WentTo({ went, class: cls }: { went: readonly WentPlace[]; class?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [list, setList] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const [one] = went;
  if (!one) return null;
  const c = `mini-went${cls ? ` ${cls}` : ""}`;
  if (went.length === 1) {
    const words = `Went to ${wentPlaceWords(one)}`;
    return <span class={c} title={`${words}. ${ago(one.at)}`}><Icon name="send" size={12} /><span class="mini-went-words">{words}</span><Button kind="ghost" size="sm" label={`Open: ${words}`} onClick={one.open}>Open</Button></span>;
  }
  const toggle = () => {
    const r = box.current?.getBoundingClientRect();
    if (list || !r) { setList(null); return; }
    const up = r.bottom > window.innerHeight / 2;
    setList({ x: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), y: up ? r.top - 4 : r.bottom + 4, up });
  };
  return <span ref={box} class={c}><Icon name="send" size={12} /><span class="mini-went-words">Went to {went.length} places</span>
    <Button kind="ghost" size="sm" haspopup="menu" expanded={!!list} label={`Show: went to ${went.length} places`} onClick={toggle}>Show</Button>
    {list && <Popover up={list.up} x={list.x} y={list.y} width={WIDTH} label="Where this went" onClose={() => setList(null)}>
      {went.map((p) => <MenuItem key={`${p.app} ${p.at}`} icon="send" sub={ago(p.at)} onClick={() => { setList(null); p.open(); }}>{wentPlaceWords(p)}</MenuItem>)}
    </Popover>}
  </span>;
}
