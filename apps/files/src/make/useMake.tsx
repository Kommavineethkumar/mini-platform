// Make something from a file (Labs, `labsMakeFrom`): App hands this what is open; it answers with the row for the menus, the sheet it
// opens, and the quiet line that says where the open file went. With the switch off there is none of them and nothing is asked.
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, explain } from "../api";
import { handleBack, MAKE_KEY } from "../handle/ref";
import { useLabSwitch } from "../labSwitch";
import { roomFor, type MoreRow } from "../MoreMenu";
import { MakeSheet } from "./MakeSheet";
import { canMakeFrom, type MakeKind, sendOf } from "./plan";
import "./make.css";

export interface MakeNeeds {
  workspace: string | undefined;
  /** The file in the preview. */
  file: string | null;
  /** The first lines of a file as they are on screen, when it is the open one. */
  words: (path: string) => string | undefined;
}
type Asked = { path: string; kind: string; workspace: string | undefined };

export function useMake({ workspace, file, words }: MakeNeeds) {
  const on = useLabSwitch(MAKE_KEY);
  const [open, setOpen] = useState<Asked>(), [sent, setSent] = useState(0);
  const mine = on && open && open.workspace === workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  const line = useWent(on && file && canMakeFrom(file) ? file : null, workspace, sent);

  const pick = async (kind: MakeKind): Promise<void> => {
    if (!mine) return;
    const { ref } = await api.handle(mine.path);
    if (mini.context?.workspace !== mine.workspace) throw new Error("The workspace changed, so nothing was made.");
    // Mini says itself why it did not go: the sheet stays for another try.
    if ((await mini.intents.send(sendOf(kind, mine.path, mine.kind, ref))).ok) { setOpen(undefined); setSent((n) => n + 1); }
  };
  const row = (path: string, kind: string): MoreRow[] => canMakeFrom(path) ? [{ key: "make-from", label: "Make from this…", icon: "plus", onSelect: () => setOpen({ path, kind, workspace }) }] : [];
  return {
    /** The menu row. It takes the place of "Add to a task…" (`task`), which is one of the three ways on in the sheet. */
    rows: (path: string, kind: string, task: MoreRow[]): MoreRow[] => on ? row(path, kind) : task,
    /** The menu of a row in the list, which never had that one: only while it stays short. */
    into: (groups: MoreRow[][], path: string, kind: string): MoreRow[][] => on && roomFor(1, groups, false) ? groups.map((g, i) => i ? g : [...g, ...row(path, kind)]) : groups,
    line,
    layer: (mine && <MakeSheet path={mine.path} kind={mine.kind} words={words(mine.path)} pick={pick} explain={explain} onClose={() => setOpen(undefined)} />) as ComponentChildren,
  };
}

/** Where the open file went, as Mini remembers it (Labs, "Remember where things went"; `mini.links`): nothing while that is off. */
function useWent(file: string | null, workspace: string | undefined, sent: number): ComponentChildren {
  const [known, setKnown] = useState<{ key: string; went: Awaited<ReturnType<NonNullable<typeof mini.links>["of"]>> }>(), [back, setBack] = useState(0);
  const key = `${workspace ?? ""}\n${file ?? ""}`;
  useEffect(() => {
    if (!file) return;
    // Something may have been made or taken back in between.
    const again = () => setBack((n) => n + 1), off = mini.on("visibility", (shown) => { if (shown) again(); });
    window.addEventListener("focus", again);
    return () => { off(); window.removeEventListener("focus", again); };
  }, [file]);
  // `sent` and `back` are when to ask again.
  useEffect(() => {
    if (!file) return;
    let live = true;
    void (async () => {
      const { ref } = await api.handleOf(file), went = ref ? await mini.links?.of(handleBack(ref)) ?? [] : []; // a file that went nowhere has no handle
      if (live) setKnown({ key, went });
    })().catch(() => { /* the file is still there to read; the line is extra */ });
    return () => { live = false; };
  }, [key, sent, back]);
  if (!file || known?.key !== key || !known.went.length) return null;
  return <p class="made-from"><span>Went to</span>{known.went.map((w, i) => <span key={`${w.app} ${w.at} ${i}`} class="made-one">
    <button type="button" title={w.kind ? `Open the ${w.kind} in ${w.app}` : `Open ${w.app}`} onClick={w.open}>{w.app}{w.kind ? ` (${w.kind})` : ""}</button>{i < known.went.length - 1 ? "," : ""}
  </span>)}</p>;
}
