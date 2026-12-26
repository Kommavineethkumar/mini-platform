// "Discuss and decide" under a day of the calendar. What a team decides is kept by Mini itself, for every app: a comment marked as
// decided stays with its item under Discussions, and a later decision takes its place there with both kept (CONTRACT § 5, "Shared
// items"). So a check-in is one more item to decide something about, and its decision leads back to its day here.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, LinkButton } from "@mini/kit";
import type { SharedInfo } from "@mini/sdk";
import type { Update } from "./core";
import { sharedApi } from "./sharedRelease";

const PREFIX = "checkin:", WAIT_MS = 5_000;
/** The day is in it: an older check-in is found by going to its day. */
export const checkinKey = (u: Pick<Update, "id" | "createdAt">): string => `${PREFIX}${u.createdAt}:${u.id}`;
/** The check-in a teammate's key names, or null when it names none. */
export function checkinOf(key: string): { id: string; at: number } | null {
  const m = /^checkin:(\d{12,13}):(\S{1,100})$/.exec(key), at = Number(m?.[1]);
  return m?.[2] && at < 4_102_444_800_000 ? { id: m[2], at } : null;
}

/** The check-in is named to the team only once somebody presses this: until then nobody is told that it is being read. */
export function DecideButton({ u, title, onNotice }: { u: Update; /** Whose, and of which day. */ title: string; onNotice(text: string): void }) {
  const [asked, setAsked] = useState(false), [info, setInfo] = useState<SharedInfo | null>(null), wants = useRef(false), key = checkinKey(u);
  useEffect(() => {
    const api = asked ? sharedApi() : undefined;
    if (!api) return;
    api.show({ key, title });
    const stop = api.onInfo(now => { setInfo(now); if (now.available && wants.current) { wants.current = false; api.discuss(); } });
    const late = setTimeout(() => { if (!wants.current) return; wants.current = false; onNotice("The discussion could not be opened. Check that you are online, and try again."); }, WAIT_MS);
    return () => { clearTimeout(late); stop(); api.show(null); };
  }, [asked, key, title]);
  if (!sharedApi()) return null;
  const open = () => { onNotice(""); if (info?.available) { sharedApi()?.discuss(); return; } wants.current = true; if (asked) { setAsked(false); requestAnimationFrame(() => setAsked(true)); } else setAsked(true); };
  return <p class="cal-decide"><LinkButton tone="muted" title="Mark a comment there as decided, and it stays under Discussions with this check-in" onClick={open}><Icon name="chat" size={14} /> Discuss and decide{info?.comments ? ` (${info.comments})` : ""}</LinkButton></p>;
}
