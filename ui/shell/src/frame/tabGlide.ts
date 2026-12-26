// The switcher above a narrow stage (Panes.tsx `PaneSwitch`): the fill of the chosen tab goes from the tab that had it to the one
// that has it now, as the kit's Segmented and Tabs do (motion.md § 5, "Selected segment, current tab"). The strip is drawn by
// whichever frame is on, so the fill is not a part of it: for the length of the slide an empty copy of the chosen tab's own ground
// lies under the words, and the tab lends it. Transform only; full motion only.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { motionLevel, personActed } from "@mini/kit";

const ON = '[role="tab"][aria-selected="true"]';
const FALLBACK_MS = 140;

function slideMark(strip: HTMLElement, was: { x: number; w: number }): () => void {
  const on = strip.querySelector<HTMLElement>(ON);
  if (!on || typeof on.animate !== "function" || !on.offsetWidth || !was.w) return () => {};
  // A tab eases its press colour: its ground is read as it will be, not as it is in the first frame of that.
  const eases = on.style.transition;
  on.style.transition = "none";
  const cs = getComputedStyle(on), ground = { background: cs.background, borderRadius: cs.borderRadius, boxShadow: cs.boxShadow };
  on.style.transition = eases;
  const mark = document.createElement("span");
  mark.setAttribute("aria-hidden", "true");
  mark.className = "ps-mark";
  Object.assign(mark.style, { left: `${on.offsetLeft}px`, top: `${on.offsetTop}px`, width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, ...ground });
  const raw = /^([\d.]+)(ms|s)$/.exec(cs.getPropertyValue("--dur-layout").trim());
  const duration = raw ? Number(raw[1]) * (raw[2] === "s" ? 1000 : 1) : FALLBACK_MS;
  strip.append(mark);
  strip.setAttribute("data-gliding", "");
  let timer = 0;
  const done = () => { clearTimeout(timer); mark.remove(); if (!strip.querySelector(".ps-mark")) strip.removeAttribute("data-gliding"); };
  const anim = mark.animate([{ transform: `translateX(${was.x - on.offsetLeft}px) scaleX(${was.w / on.offsetWidth})` }, { transform: "none" }], { duration, easing: cs.getPropertyValue("--ease").trim() || "ease-out" });
  anim.onfinish = done;
  timer = window.setTimeout(done, duration + 120);
  return done;
}

/** `shown`: the chosen tab. Its fill slides when a press or a key chose another one. */
export function useTabGlide(ref: RefObject<HTMLElement | null>, shown: string | null): void {
  const at = useRef<{ shown: string | null; x: number; w: number } | null>(null);
  const end = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const strip = ref.current, was = at.current;
    const on = strip?.querySelector<HTMLElement>(ON);
    at.current = on ? { shown, x: on.offsetLeft, w: on.offsetWidth } : null;
    if (!strip || !was || was.shown === shown) return;
    end.current();
    if (motionLevel() === "full" && document.visibilityState !== "hidden" && personActed()) end.current = slideMark(strip, was);
  });
  useLayoutEffect(() => () => end.current(), []);
}
