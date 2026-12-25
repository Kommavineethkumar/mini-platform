// Take a file along (Labs, core switch `labs.filedrag`): a row dragged out of Files may be dropped on another open app, and the
// open file's More menu does the same without a mouse. Files only says what was picked up: Mini draws where it can go, and hands
// the paths to the one app it is dropped on (ui/shell/src/state/fileCarry.ts). The drag itself still carries only a mark, so no
// app or page it passes over can read what is dragged. Moving a row onto a folder here works as before (useDragMove.tsx).
import { mini } from "@mini/sdk";
import { FILES_MAX, isPictureName, watchFileDrag, type CarriedFile, type MiniFiles } from "@mini/sdk/fileDrop";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { MoreRow } from "../MoreMenu";
import { pathSafety } from "../policy";
import { carryImage } from "./sheet";

const MARK = "application/x-mini-files-carry";
const lab = watchFileDrag(mini);
const api = (): MiniFiles | undefined => (mini as { files?: MiniFiles }).files;
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

interface Row { path: string; kind: string; blocked?: boolean; gone?: unknown }
export const carriedFile = ({ path, kind }: Pick<Row, "path" | "kind">): CarriedFile => ({ path, name: leaf(path), kind: kind === "dir" ? "folder" : isPictureName(leaf(path)) ? "picture" : "file" });

/** What goes along with the row that was picked up: every picked row when it is one of them, else that row alone. */
export function carriedWith(path: string, shown: readonly Row[], picked?: (path: string) => boolean): CarriedFile[] {
  return shown.filter((r) => !r.blocked && !("gone" in r) && (picked?.(path) ? picked(r.path) : r.path === path)).map(carriedFile);
}

export interface CarryHost {
  shown: readonly Row[];
  /** Which rows are picked, while any is (Labs: pick/). */
  picked?: (path: string) => boolean;
  /** The open file, or null when there is none to hand on. */
  open: string | null;
  workspace: string | undefined;
}

type RowProps = JSX.HTMLAttributes<HTMLButtonElement>;
export interface Carrying {
  /** What a row that may be dragged needs; `base` is what it has for moving within Files. */
  row(path: string, base: RowProps | undefined): RowProps | undefined;
  /** The open file's row in More, while an open app takes it. */
  rows(file: string): MoreRow[];
}

export function useCarry(host: CarryHost): Carrying {
  const [on, setOn] = useState(lab.on);
  // Mini says it again when another pane begins or stops taking files.
  const [round, setRound] = useState(0);
  useEffect(() => { setOn(lab.on()); return lab.follow((now) => { setOn(now); setRound((n) => n + 1); }); }, []);

  const [takes, setTakes] = useState<string | null>(null);
  const { workspace } = host, open = host.open && !pathSafety(host.open).blocked ? host.open : null;
  useEffect(() => {
    if (!on || !open) { setTakes(null); return; }
    let live = true;
    void api()?.offer([carriedFile({ path: open, kind: "file" })]).then((any) => { if (live) setTakes(any ? open : null); });
    return () => { live = false; };
  }, [on, open, workspace, round]);

  const over = useRef<() => void>();
  useEffect(() => () => over.current?.(), []);
  const start = (path: string, e: DragEvent) => {
    if (!e.dataTransfer) return;
    const files = carriedWith(path, host.shown, host.picked);
    if (!files.length) return;
    if (files.length > FILES_MAX) { mini.ui.toast(`Up to ${FILES_MAX} files can go to another app at once.`); return; }
    e.dataTransfer.setData(MARK, "1");
    e.dataTransfer.effectAllowed = "copyMove";
    carryImage(e.dataTransfer, files, document);
    over.current?.();
    api()?.carry(files);
    // The row can leave the list while it is dragged, and then says nothing at the end: the first move of the pointer with no button held does.
    const moved = (e: PointerEvent) => { if (!e.buttons) end(); };
    const end = () => {
      document.removeEventListener("dragend", end, true); document.removeEventListener("pointermove", moved, true);
      over.current = undefined;
      api()?.carry(null);
    };
    document.addEventListener("dragend", end, true); document.addEventListener("pointermove", moved, true);
    over.current = end;
  };

  return {
    row: (path, base) => (!on ? base : {
      ...base, draggable: true,
      onDragStart: (e) => { base?.onDragStart?.call(e.currentTarget, e); start(path, e); },
    }),
    rows: (file) => (!on || takes !== file ? [] : [{
      key: "add-to-app", label: "Add to an open app…", icon: "popout",
      onSelect: () => {
        // The menu has closed and given the keyboard back to its button: Mini's own opens there.
        const at = document.activeElement?.getBoundingClientRect();
        void api()?.offer([carriedFile({ path: file, kind: "file" })], { x: at?.left ?? 24, y: (at?.bottom ?? 24) + 4 })
          .then((any) => { if (!any) mini.ui.toast("No open app can take this file now."); });
      },
    }]),
  };
}
