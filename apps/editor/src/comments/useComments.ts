// Comments on a line (Labs, `labsComments`), the Editor's half: nothing but the switch and the keys until it is on, then the
// desk (desk.ts), told which file is in front. In a personal workspace nobody could read a comment, so nothing of it shows.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import type { Looks } from "../looks/desk";
import type { Desk } from "./desk";

export interface Comments {
  /** Set while the switch is on and the person is in a team workspace or project. */
  desk: Desk | null;
  open: boolean;
  /** Changes teammates should look at (../looks), under the same conditions. */
  looks: Looks | null;
  /** One of them is open over the text. */
  looking: boolean;
  /** The changes are here, and this person is not one who may only look. */
  mayShare: boolean;
  /** How many comments and changes name the person here and wait for them. */
  forMe: number;
  /** Open the file a teammate's link names (`mini.shared`), with its comments when they are on. */
  openShared(key: string): void;
}
export const COMMENT_KEY = "Shift+Alt+N", NEXT_KEY = "F7", PREVIOUS_KEY = "Shift+F7", NEXT_NEW_KEY = "Shift+Alt+F7";

const NOTHING = { team: false, open: false, looking: false, mayShare: false, forMe: 0 };
/** A link to a change, and not to a file or a comment (../looks/model.ts, which is not loaded with the switch off). */
const CHANGE = /^change:([a-z0-9]{8,24})$/;

/** `front`: the file in front whose lines may have comments (no draft, no picture); `showing`: its text is on screen. */
export function useComments(view: RefObject<EditorView>, front: string | null, showing: RefObject<boolean>, workspace: RefObject<string>, openFile: (path: string, at?: { line: number }) => Promise<unknown>): Comments {
  const on = useLabSwitch("labsComments");
  const desk = useRef<Desk | null>(null), looks = useRef<Looks | null>(null);
  const [shown, setShown] = useState(NOTHING);
  const now = useRef({ front, openFile });
  now.current = { front, openFile };

  // A teammate's link to a file: the desk opens it, once it is there. With the switch off it is a file like any other.
  const link = useRef<string | null>(null);
  const plainly = useCallback(() => {
    const key = link.current, ws = workspace.current;
    link.current = null;
    if (key !== null) void import("./sharedFile").then((f) => f.openPlainly(key, (path) => now.current.openFile(path), () => workspace.current === ws)).catch(() => {});
  }, [workspace]);
  /** On to what the link names, now that the desks are here. */
  const follow = useCallback(() => {
    const key = link.current, change = key && CHANGE.exec(key)?.[1];
    link.current = null;
    if (change) looks.current?.openShared(change);
    else if (key !== null) void desk.current?.openShared(key);
  }, []);
  const openShared = useCallback((key: string) => {
    link.current = key;
    if (!labSwitchOn("labsComments")) plainly();
    else if (desk.current) follow();
  }, [plainly, follow]);

  useEffect(() => {
    if (!on) return;
    let live = true, off = () => {};
    void Promise.all([import("./desk"), import("../looks/desk")]).then(([{ Desk }, { Looks }]) => {
      if (!live) return;
      const d = new Desk({
        view: () => view.current, front: () => now.current.front, showing: () => !!showing.current, workspace: () => workspace.current ?? "",
        open: (path, line) => now.current.openFile(path, line ? { line } : undefined),
      });
      const l = new Looks({ workspace: () => workspace.current ?? "" });
      desk.current = d;
      looks.current = l;
      const show = () => setShown((s) => { const team = d.snap.team !== null, open = team && d.snap.open, looking = team && !!(l.snap.open || l.snap.lost), mayShare = team && !l.snap.onlyLooks && (l.snap.state === "live" || l.snap.state === "away"), forMe = team ? d.snap.forMe + l.snap.forMe : 0; return s.team === team && s.open === open && s.looking === looking && s.mayShare === mayShare && s.forMe === forMe ? s : { team, open, looking, mayShare, forMe }; });
      const offs = [d.subscribe(show), l.subscribe(show)];
      off = () => { for (const o of offs) o(); };
      show();
      d.frontChanged();
      follow();
    }, () => { if (live) plainly(); /* the next flip of the switch tries again */ });
    const seen = () => desk.current?.poke();
    document.addEventListener("visibilitychange", seen);
    return () => {
      live = false; off();
      document.removeEventListener("visibilitychange", seen);
      desk.current?.stop(); desk.current = null;
      looks.current?.stop(); looks.current = null;
      setShown(NOTHING);
    };
  }, [on, view, showing, workspace, plainly, follow]);

  // Before the paint, so a file comes to the front with its marks in place. A buffer put aside while the switch was on loses
  // its marks as it comes back.
  useLayoutEffect(() => {
    if (desk.current) { desk.current.frontChanged(); return; }
    const v = view.current;
    if (v?.dom.querySelector(".cm-comments")) void import("./commentsField").then((f) => { if (!desk.current && view.current === v) f.showComments(v, null, null, null); });
  }, [front, view]);

  const act = useCallback((e: KeyboardEvent) => {
    const d = desk.current;
    if (!d || d.snap.team === null || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || document.querySelector(".mini-dialog")) return;
    const comment = e.code === "KeyN" && e.shiftKey && e.altKey, step = e.key === "F7" && !e.altKey, next = e.key === "F7" && e.altKey && e.shiftKey;
    // The next new one may be in another file, so it needs none open here.
    if (!next && ((!comment && !step) || !showing.current)) return;
    e.preventDefault();
    e.stopPropagation();
    if (next) { if (!e.repeat) d.nextNew(); } else if (comment) d.compose(); else d.step(e.shiftKey ? -1 : 1);
  }, [showing]);
  useEffect(() => {
    if (!shown.team) return;
    // Ahead of the code's own keys: on a Mac, Option and C would type a letter.
    window.addEventListener("keydown", act, true);
    return () => window.removeEventListener("keydown", act, true);
  }, [shown.team, act]);

  return { desk: shown.team ? desk.current : null, looks: shown.team ? looks.current : null, looking: shown.looking, mayShare: shown.mayShare, open: shown.open, forMe: shown.forMe, openShared };
}
