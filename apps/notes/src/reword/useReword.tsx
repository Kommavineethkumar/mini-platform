// "Reword the words you choose" (labs, setting `labsReword`): the way in. A button for the bar at chosen words
// (format/FormatBar.tsx, or format/WordsBar.tsx without it) and a key. Off, it draws, reads and sends nothing. What happens after
// the press is in Reworder.tsx, whose code comes when it is first needed.
import type { ComponentChildren, ComponentType } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { isApplePlatform } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { MoreButton } from "../format/WordsBar";
import { useLabSwitch } from "../labSwitch";
import type { Announce, Ref } from "../ui/types";
import type { ReworderProps } from "./Reworder";

export const REWORD_LAB = "labsReword";
export const REWORD_KEY = "Mod+J";
/** `Mod+J`, read by the key's place where the keyboard writes another script. */
const isKey = (e: KeyboardEvent) => (isApplePlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey && (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "j" : e.code === "KeyJ");

/** There is a letter in the words. The rest of what can be reworded is looked at after the press (plan.ts), which says why not. */
const can = (text: string, from: number, to: number) => /\p{L}/u.test(text.slice(from, to));

let Reworder: ComponentType<ReworderProps> | undefined;

export function useReword({ taRef, text, writing, blocked, visit, announce }: {
  taRef: Ref<HTMLTextAreaElement | null>; text: string;
  /** The text box is there. */
  writing: boolean;
  /** The text is not the person's to change now. */
  blocked: boolean;
  /** Which opening of a note this is: another note ends what was going on in the last one. */
  visit: number;
  announce: Announce;
}): { button?: MoreButton; /** What the press opened is there. */ busy: boolean; view: ComponentChildren } {
  const on = useLabSwitch(REWORD_LAB) && writing;
  const [job, setJob] = useState<{ from: number; to: number; n: number } | null>(null);
  const [, came] = useState(0);
  const jobs = useRef(0);
  const start = () => {
    const ta = taRef.current;
    if (!on || !ta || blocked || ta.readOnly || ta.disabled || ta.selectionStart === ta.selectionEnd) return;
    setJob({ from: ta.selectionStart, to: ta.selectionEnd, n: ++jobs.current });
    if (!Reworder) import("./Reworder").then((m) => { Reworder = m.Reworder; came((n) => n + 1); }, () => { setJob(null); void mini.ui.toast("Reword could not be opened. Try again."); });
  };
  useEffect(() => { setJob(null); }, [on, blocked, visit]);
  const live = useRef(start);
  live.current = start;
  useEffect(() => {
    const ta = taRef.current;
    if (!on || !ta) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !isKey(e) || ta.selectionStart === ta.selectionEnd) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) live.current();
    };
    ta.addEventListener("keydown", onKey);
    return () => ta.removeEventListener("keydown", onKey);
  }, [on, taRef, visit]);
  const button = useMemo((): MoreButton => ({ label: "Reword", icon: "wand", key: REWORD_KEY, can, onPress: () => live.current() }), []);
  if (!on) return { busy: false, view: null };
  return {
    button, busy: !!job,
    view: job && Reworder && <Reworder key={job.n} taRef={taRef} text={text} from={job.from} to={job.to} announce={announce} onEnd={() => setJob(null)} />,
  };
}
