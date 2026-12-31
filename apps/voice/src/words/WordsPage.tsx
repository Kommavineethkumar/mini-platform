// "Words and snippets": everything Voice was taught, in one place. Names and terms, phrases that stand for a text, a writing style for
// each app, and a line to try them on. Opened from Settings, from "Fix a word" under something just said, and from the Agent.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, IconButton, MenuItem, Popover, SearchField, Segmented, Skeleton, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import { changeFixes, readFixes } from "../core/wordFixes";
import { ownFixesKey } from "../session/teamOf";
import type { Speech } from "../ui/useDictation";
import { useTeamWords, useWordFixes } from "../ui/useWordFixes";
import { WordFixSettings } from "../ui/WordFixList";
import { type AllWords, type Merge, fileOf } from "./file";
import { ImportWords } from "./Import";
import type { HeardWords } from "./made";
import type { Say } from "./say";
import { Snippets } from "./Snippets";
import { StylePicker } from "./Styles";
import { Teach } from "./Teach";
import { TryIt } from "./TryIt";
import { useWords } from "./useWords";
import "./words.css";

type Tab = "words" | "snippets" | "style";
/** With fewer than this everything is in sight, and a box to search it would only be in the way. */
const FIND_FROM = 7;

function saveFile(name: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })), a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch { return false; }
}

export function WordsPage({ lang, speech, deaf, service, said = "", onDone }: {
  lang: string; speech?: Speech; deaf?: boolean;
  /** Who gets a recording to write it down, or "" when it stays on this computer. */
  service: string;
  /** The last thing said to Voice. */
  said?: string;
  onDone: () => void;
}) {
  const fixes = useWordFixes(), team = useTeamWords(), taught = useWords();
  const [tab, setTab] = useState<Tab>("words"), [find, setFind] = useState("");
  const [msg, setMsg] = useState<{ text: string; undo?: () => Promise<unknown> } | null>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [bringing, setBringing] = useState(false);
  const [heard, setHeard] = useState<{ from: string; n: number }>({ from: "", n: 0 });
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { root.current?.querySelector<HTMLElement>(".caprow h2")?.focus(); }, []);
  const say: Say = (text, undo) => setMsg({ text, ...(undo ? { undo } : {}) });
  const words = useMemo<HeardWords | null>(() => (taught?.phase === "open" && fixes ? { fixes: fixes.list, team: team?.list.filter((w) => !team.isOff(w)) ?? [], ...taught.now } : null), [taught?.now, taught?.phase, fixes?.list, team?.list]);
  const all: AllWords = { fixes: fixes?.list ?? [], terms: taught?.now.terms ?? [], snippets: taught?.now.snippets ?? [] };
  const count = all.fixes.length + all.terms.length + all.snippets.length;
  /** The whole list at once, for a list that was brought in and for its undo. */
  const put = async (next: AllWords) => {
    const at = ownFixesKey(mini);
    if (!at || !taught) return false;
    const was = readFixes(await mini.kv.get(at));
    if (JSON.stringify(was) !== JSON.stringify(next.fixes)) await changeFixes(mini.kv, at, () => [...next.fixes]);
    await taught.change(() => ({ terms: [...next.terms], snippets: [...next.snippets] }));
    return true;
  };
  const add = async (m: Merge) => {
    const was = { fixes: [...all.fixes], terms: [...all.terms], snippets: [...all.snippets] };
    if (!await put(m)) return false;
    const n = m.added + m.changed;
    say(n === 1 ? "Added 1 from your list." : `Added ${n} from your list.`, () => put(was));
    return true;
  };
  const save = () => { setMenu(null); say(saveFile("words-and-snippets.csv", fileOf(all)) ? "Saved as words-and-snippets.csv." : "The file could not be saved from here."); };
  const undo = async () => { const back = msg?.undo; if (!back) return; try { await back(); setMsg({ text: "Put back." }); } catch { setMsg({ text: "That could not be put back. Try again.", undo: back }); } };
  const many = tab === "words" ? all.fixes.length + all.terms.length : tab === "snippets" ? all.snippets.length : 0;
  return (
    <div ref={root} class="vbody settings words-page">
      <div class="caprow"><h2 class="h2" tabIndex={-1}>Words and snippets</h2>
        <span class="wx-head-end">{words && <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 200, y: r.bottom + 4 }); }} />}<Button size="sm" kind="ghost" icon="left" onClick={onDone}>Done</Button></span></div>
      {menu && <Popover x={menu.x} y={menu.y} width={200} label="More" onClose={() => setMenu(null)}><MenuItem icon="upload" onClick={() => { setMenu(null); setBringing(true); }}>Bring in a list…</MenuItem><MenuItem icon="download" disabled={!count} onClick={save}>Save as a file</MenuItem></Popover>}
      {!fixes || !taught ? <Banner tone="warn" role="status">Sign in to this workspace first. Your words are kept for you alone, so Voice has to know who you are.</Banner>
        : taught.phase === "failed" ? <Banner tone="warn" role="alert" action={<Button size="sm" onClick={taught.retry}>Try again</Button>}>Your words could not be read. Nothing was changed.</Banner>
        : !words ? <Waiting class="fix-wait" aria-label="Loading your words" role="status"><Skeleton height={120} /><Skeleton width="60%" height={14} /><Skeleton width="40%" height={14} /></Waiting>
        : <>
          <TryIt words={words} lang={lang} {...(speech ? { speech } : {})} deaf={!!deaf} />
          <div class="wx-tabs"><Segmented<Tab> label="What to change" value={tab} onChange={(t) => { setTab(t); setFind(""); setMsg(null); }} items={[{ value: "words", label: "Words" }, { value: "snippets", label: "Snippets" }, { value: "style", label: "Writing style" }]} />
            {many >= FIND_FROM && <SearchField label={tab === "words" ? "Search your words" : "Search your snippets"} value={find} onInput={setFind} />}</div>
          <div class={`wx-msg${msg ? "" : " sr-only"}`}><span role="status">{msg?.text ?? ""}</span>{msg?.undo && <Button size="sm" kind="ghost" icon="undo" onClick={() => void undo()}>Undo</Button>}</div>
          {tab === "words" && <>
            {said && !find && <Teach said={said} onPick={(from) => setHeard((was) => ({ from, n: was.n + 1 }))} />}
            <WordFixSettings fixes={fixes} team={team} taught={taught} find={find} service={service} heard={heard} say={say} />
          </>}
          {tab === "snippets" && <Snippets words={taught} find={find} say={say} />}
          {tab === "style" && <StylePicker words={words} taught={taught} say={say} />}
        </>}
      {bringing && <ImportWords now={all} onAdd={add} onClose={() => setBringing(false)} />}
    </div>
  );
}
