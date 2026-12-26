// Two folders side by side: the way in and out. The view itself (TwoView.tsx) loads when it is first opened, and takes the place of
// the list and the preview while it is on. What it showed last is kept for each workspace on this device.
import { Button, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import type { Jobs } from "../pick/useJobs";
import { readKept, toKeep, TWO_KEY, type Kept } from "./keep";

const TwoView = lazyPanel(() => import("./TwoView").then((m) => m.TwoView));

export interface TwoNeeds {
  /** The folder on screen. */
  folder: string;
  workspace: string | undefined;
  narrow: boolean;
  /** The one job over many items that Files runs at a time, with its progress and its Undo. */
  jobs: Jobs;
  /** No other change is running. */
  available: () => boolean;
  /** Edits that are not saved are asked about first. */
  guard: (go: () => void) => void;
  /** Shows a file, or a folder, in Files as usual. */
  show: (path: string, kind: string) => void;
  /** Two files beside each other (Labs: compare/). */
  compareTwo?: (a: string, b: string) => void;
  keys: () => void;
}
export interface TwoFolders { rows: MoreRow[]; /** Takes the place of the header, the list and the preview. */ view: ComponentChildren; /** The way back to it from a file it opened. */ back: ComponentChildren; leave(): void }

const FRESH: Kept = { on: false, left: { path: "", order: { by: "name", back: false } }, right: { path: "", order: { by: "name", back: false } }, part: 0.5, side: "left" };
const asked = () => { const params = mini.view.params as Record<string, unknown> | undefined; return !!params && Object.keys(params).length > 0; };

export function useTwoFolders(needs: TwoNeeds): TwoFolders {
  const { workspace, folder } = needs;
  const [kept, setKept] = useState<{ workspace: string | undefined; value: Kept }>();
  /** A file opened from here is on screen; the two folders wait behind it. */
  const [away, setAway] = useState(false);
  /** Whether it showed the two folders or what differs, for the way back from a file. */
  const mode = useRef<"browse" | "compare">("browse");
  const started = useRef(false), touched = useRef(false);
  useEffect(() => {
    let live = true;
    setKept(undefined); setAway(false); touched.current = false;
    void Promise.resolve(mini.kv?.get(TWO_KEY, workspace)).catch(() => null).then((saved) => {
      if (!live || touched.current) return;
      const value = readKept(saved) ?? FRESH, first = !started.current;
      started.current = true;
      // Asked for one file or folder, Files shows that.
      setKept({ workspace, value: { ...value, on: value.on && !(first && asked()) } });
    });
    return () => { live = false; };
  }, [workspace]);
  const value = kept && kept.workspace === workspace ? kept.value : undefined, now = useRef(value);
  now.current = value;
  const keep = (next: Kept) => {
    touched.current = true;
    now.current = next;
    setKept({ workspace, value: next });
    void Promise.resolve(mini.kv?.set(TWO_KEY, toKeep(next), workspace)).catch(() => undefined);
  };
  const leave = () => { setAway(false); if (now.current?.on) keep({ ...now.current, on: false }); };
  // A link, another app or the person's sidebar asked for a place: that is shown.
  const leaving = useRef(leave);
  leaving.current = leave;
  useEffect(() => {
    const offParams = mini.on("command", ({ name }) => { if (name === "view.params") leaving.current(); }), offIntent = mini.on("intent", () => leaving.current());
    return () => { offParams(); offIntent(); };
  }, []);

  const on = !!value?.on;
  const open = () => needs.guard(() => {
    const was = now.current ?? FRESH;
    // The folder on screen is on the left. The other side is where it was, or starts in the same folder.
    mode.current = "browse"; setAway(false); keep({ ...was, on: true, left: { ...was.left, path: folder }, right: was.right.path || was !== FRESH ? was.right : { ...was.right, path: folder }, side: "left" });
  });
  const comeBack = () => needs.guard(() => setAway(false));
  return {
    rows: [{ key: "two-folders", label: on ? "Back to two folders" : "Two folders side by side", icon: "columns", onSelect: on ? comeBack : open }],
    view: on && !away && value ? <TwoView key={workspace ?? ""} {...needs} mode={mode} kept={value} keep={(next) => { if (now.current?.on) keep(next); }} leave={leave}
      open={(path) => { setAway(true); needs.show(path, "file"); }} showIn={(path) => { leave(); needs.show(path, "dir"); }} /> : null,
    back: on && away ? needs.narrow ? <IconButton icon="columns" label="Back to two folders" onClick={comeBack} /> : <Button size="sm" icon="columns" onClick={comeBack}>Two folders</Button> : null,
    leave,
  };
}
