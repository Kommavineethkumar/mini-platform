// "Reword the words you choose" (labs, setting `labsReword`): the way in. With the format bar's switch on, its bar has a "Reword"
// button (`more`); without it, chosen words get a small bar of their own that looks the same. Off, it draws, reads and sends
// nothing. What happens after the press is in Reworder.tsx, whose code comes when it is first needed.
import type { ComponentChildren, ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Portal, formatShortcut, isApplePlatform } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { MoreButton } from "../format/FormatBar";
import { useChosen } from "../format/useChosen";
import { useLabSwitch } from "../labSwitch";
import type { Announce, Ref } from "../ui/types";
import type { ReworderProps } from "./Reworder";
import { useBeside, usePlaces } from "./usePlaces";
import "../format/format.css";

export const REWORD_LAB = "labsReword";
export const REWORD_KEY = "Mod+J";
/** `Mod+J`, read by the key's place where the keyboard writes another script. */
const isKey = (e: KeyboardEvent) => (isApplePlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey && (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "j" : e.code === "KeyJ");

let Reworder: ComponentType<ReworderProps> | undefined;

export function useReword({ taRef, text, writing, blocked, format, visit, announce }: {
  taRef: Ref<HTMLTextAreaElement | null>; text: string;
  /** The text box is there. */
  writing: boolean;
  /** The text is not the person's to change now. */
  blocked: boolean;
  /** The format bar is there, and has the button. */
  format: boolean;
  /** Which opening of a note this is: another note ends what was going on in the last one. */
  visit: number;
  announce: Announce;
}): { more?: MoreButton[]; view: ComponentChildren } {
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
  if (!on) return { view: null };
  const button: MoreButton = { label: "Reword", icon: "wand", key: REWORD_KEY, onPress: start };
  return {
    more: [button],
    view: (
      <>
        {!format && <OwnBar key={visit} taRef={taRef} text={text} blocked={blocked || !!job} button={button} />}
        {job && Reworder && <Reworder key={job.n} taRef={taRef} text={text} from={job.from} to={job.to} announce={announce} onEnd={() => setJob(null)} />}
      </>
    ),
  };
}

/** The bar at chosen words while the format bar's switch is off. */
function OwnBar({ taRef, text, blocked, button }: { taRef: Ref<HTMLTextAreaElement | null>; text: string; blocked: boolean; button: MoreButton }) {
  const bar = useRef<HTMLDivElement | null>(null);
  const { chosen, putAway } = useChosen(taRef, { blocked, keep: (to) => !!bar.current?.contains(to) });
  const places = usePlaces(taRef, !!chosen && !blocked, text, chosen?.from ?? 0, chosen?.to ?? 0);
  const { ref, style } = useBeside(places, 0);
  const shown = !!places;
  const live = useRef({ shown, putAway });
  live.current = { shown, putAway };
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const onKey = (e: KeyboardEvent) => {
      if (!live.current.shown || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (e.key === "Escape" && !e.altKey) live.current.putAway();
      else if (e.key === "F10" && e.altKey) bar.current?.querySelector("button")?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    ta.addEventListener("keydown", onKey, true);
    return () => ta.removeEventListener("keydown", onKey, true);
  }, [taRef]);
  if (!shown) return null;
  return (
    <Portal>
      <div ref={(el) => { ref.current = el; bar.current = el; }} class="format-bar" role="toolbar" aria-label="Chosen words" style={style} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
        onKeyDown={(e) => { if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); taRef.current?.focus({ preventScroll: true }); } }}>
        <Button size="sm" kind="ghost" class="format-more" title={`${button.label} (${formatShortcut(REWORD_KEY)})`} onClick={button.onPress}><Icon name={button.icon} size={14} />{button.label}</Button>
      </div>
    </Portal>
  );
}
