// The talk in Where this app is (Trail, Labs: Builder `labsTrail`, no switch of its own; core/whereItIs.ts `askTalk`,
// docs/design/trail.md "The talk in Where this app is"). When the frame an app was made from was talked over in Creative ("Talk
// it over" on the board), the app's "Where this app is" panel shows that talk as a row. This hook asks for it: Canvas for the talk's
// key (`talk-key`), then Creative how the talk is going and its way back (`talk` with `back`), over `work.feedback` 1.8.
//
// - When: once when the app's working screen opens (so the row is there before the panel is), and once each time the panel opens
//   (so what it says is current). Never on a timer, never on a render. Only for an app made from a sketch that Canvas was told
//   about (The sketch knows its app), since only such a frame can have a talk Canvas would name.
// - Quietly: nothing shows while it asks. An answer for another app, or to an earlier ask, is dropped. Say only what was confirmed:
//   no answer (Canvas or Creative not there, older, late) keeps a talk named before as a row with its Open, saying "Creative review
//   not confirmed" rather than the counts it had (`talkAfter`); with none named before, nothing shows, so the panel is as before.
//   The link rests after each ask.
// - Nothing is kept: each answer is drawn and dropped with the visit.
// - Live across apps (docs/design/trail.md "Live across apps"): the talk's key Canvas gave is held with the talk, and `live` asks
//   Creative how many are in that talk now (`talk-live`, 1.10), only for a talk Creative confirmed at the latest ask. The sheet
//   asks it while it is open (ui/WhereItIs.tsx); each ask opens the link and rests it after, as the other asks do.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SketchRecord } from "../core/arrivedSketch";
import { askTalk, askTalkLive, talkAfter, type TalkAsker, type WhereTalk } from "../core/whereItIs";

/** The feedback link as this hook uses it: the 1.8 asks, the 1.10 live count, and resting it after. */
export interface TalkSource extends TalkAsker { rest(): void }

/** Live across apps: the talk's key, and how to ask Creative how many are in it now. */
export interface TalkLiveAsk { key: string; ask: (key: string) => Promise<number | null> }

export function useTalkHere(
  on: boolean, project: string | null | undefined, sketch: SketchRecord | null, source: (() => TalkSource | null) | undefined,
): { talk: WhereTalk | null; ask: () => void; live?: TalkLiveAsk } {
  const [talk, setTalk] = useState<{ project: string; talk: WhereTalk | null; key?: string } | null>(null);
  const live = on && !!project && !!source && sketch?.project === project && sketch.told === true;
  const seq = useRef(0);
  const now = useRef({ live, project, source });
  now.current = { live, project, source };
  const ask = useCallback(() => {
    const { live: ok, project: p, source: src } = now.current;
    if (!ok || !p || !src) return;
    const mine = ++seq.current;
    let s: TalkSource | null = null;
    try { s = src(); } catch { s = null; }
    if (!s) return;
    const link = s;
    let key: string | undefined;
    const heard = (out: WhereTalk | null | undefined) => {
      // An answer to an earlier ask, or for another app, is dropped; no answer leaves a talk named before, not confirmed now.
      if (mine !== seq.current || now.current.project !== p) return;
      setTalk((t) => {
        const was = t?.project === p ? t : null;
        const next = talkAfter(was?.talk ?? null, out);
        // The key goes with the talk: a new one when Canvas named it, the one before for a talk kept from before, none with no talk.
        const k = next ? key ?? was?.key : undefined;
        return { project: p, talk: next, ...(k ? { key: k } : {}) };
      });
    };
    void askTalk(link, p, (k) => { key = k; }).then(heard, () => heard(undefined)).finally(() => { try { link.rest(); } catch { /* the bridge is gone */ } });
  }, []);
  useEffect(() => { if (live) ask(); else seq.current++; }, [live, project]);
  // How many are in the talk now: each ask opens the link and rests it after; no link, no answer.
  const askLive = useCallback(async (key: string): Promise<number | null> => {
    const src = now.current.source;
    let s: TalkSource | null = null;
    try { s = src?.() ?? null; } catch { s = null; }
    if (!s) return null;
    const link = s;
    try { return await askTalkLive(link, key); } finally { try { link.rest(); } catch { /* the bridge is gone */ } }
  }, []);
  const shown = live && talk?.project === project ? talk : null;
  // Only a talk Creative confirmed at the latest ask has a live count to ask for.
  const liveKey = shown?.talk && !shown.talk.unconfirmed ? shown.key : undefined;
  const liveAsk = useMemo(() => (liveKey ? { key: liveKey, ask: askLive } : undefined), [liveKey, askLive]);
  return { talk: shown?.talk ?? null, ask, ...(liveAsk ? { live: liveAsk } : {}) };
}
