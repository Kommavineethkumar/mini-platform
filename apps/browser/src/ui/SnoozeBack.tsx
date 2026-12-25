// The line over a page that was away until it changed: why it is back, and what is new. "Show" marks the first change in the page and
// goes there; "Next" steps on. The marks are Look again's (core/lookAgainMarks.ts), drawn from what the worker read, so this works with
// that lab off. What went is said here, since there is nothing on the page to mark. It stays until the person puts it away.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, useKeepFocus } from "@mini/kit";
import { clearMarksScript, marksScript, readMarksResult } from "../core/lookAgainMarks";
import { backLine, changeLine, markText } from "../core/snoozeChange";
import type { Tab } from "../core/types";
import { snoozeAsked } from "../snoozeRuns";
import { dispatch } from "../state";

export function SnoozeBackBar({ tab, run }: { tab: Tab; /** Runs a script in the tab's page. */ run: (script: string) => Promise<unknown> }) {
  const back = tab.snoozeBack, changes = back?.changes ?? [];
  const [at, setAt] = useState(-1);
  const [missing, setMissing] = useState(false);
  const alive = useRef(true), marked = useRef(false);
  const clear = () => { if (marked.current) { marked.current = false; void run(clearMarksScript).catch(() => {}); } };
  useEffect(() => () => { alive.current = false; clear(); }, []);
  // The person went on to another page in this tab: what is said here is about the one before.
  const url = useRef(tab.url);
  const seen = () => { clear(); void dispatch({ type: "snoozeSeen", id: tab.id, what: "snoozeBack" }); };
  useEffect(() => { if (url.current !== tab.url) seen(); }, [tab.url]);
  // With one change there is nothing after Show, and the button goes: the keyboard stays on the line.
  const bar = useRef<HTMLDivElement>(null);
  useKeepFocus(bar);
  if (!back) return null;

  const show = async (i: number) => {
    const change = changes[i];
    if (!change) return;
    setAt(i);
    setMissing(false);
    const texts = changes.map(markText), mine = markText(change);
    const send = texts.filter((t): t is string => t !== null);
    if (!send.length) return;
    marked.current = true;
    // The script counts only the passages it finds, so the first answer says which of them this one is.
    const index = send.indexOf(mine ?? ""), all = readMarksResult(await run(marksScript(send, 0, true)).catch(() => null), send.length);
    if (!alive.current) return clear();
    if (mine === null) return;
    if (!all?.found[index]) { setMissing(true); return; }
    await run(marksScript(send, all.found.slice(0, index).filter(Boolean).length)).catch(() => {});
  };
  const now = changes[at], more = changes.length > 1;
  const action = back.why === "restless" || back.why === "signin" || back.why === "unreadable"
    ? <Button size="sm" onClick={() => { snoozeAsked.value = { tabId: tab.id }; }}>Snooze to a time</Button>
    : changes.length > 0 && (at < 0
      ? (more || markText(changes[0] ?? { kind: "gone", text: "" }) !== null) && <Button size="sm" onClick={() => void show(0)}>Show</Button>
      : more && <Button size="sm" onClick={() => void show((at + 1) % changes.length)}>Next</Button>);
  return (
    <Banner bannerRef={bar} class="br-note" layout="bleed" role="status" icon="eye" onDismiss={seen} {...(action ? { action } : {})}>
      {now ? <>{more && <span class="muted">{at + 1} of {changes.length}{back.more ? "+" : ""} </span>}{changeLine(now)}{missing && <span class="muted"> Not found on the page as it is now.</span>}</> : backLine(back)}
    </Banner>
  );
}
