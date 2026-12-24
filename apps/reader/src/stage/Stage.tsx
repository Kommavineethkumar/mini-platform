// Present from your phone (Labs, `labsPhonePresent`), mounted inside a presentation while the switch is on: it puts the pad (pad.ts)
// on the person's paired phone, does what a press there asks, and blacks the screen from the phone or with B. The pad goes when this
// does, and while the view is hidden. With no phone paired the shell keeps the pad to itself and nothing is said.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { BLACK_SCREEN } from "../keys";
import type { DocState } from "../session";
import type { StudyApi } from "../study/useStudy";
import { padOf } from "./pad";
import "./stage.css";

export interface StageProps {
  s: DocState;
  study: Pick<StudyApi, "lab" | "study">;
  go(page: number): void;
  end(): void;
}

const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "Fn"]);
// An older SDK has no `mini.phone`, and a test without a host may have no `mini.visible`.
const phoneApi = () => { try { return (mini as Partial<typeof mini>).phone; } catch { return undefined; } };
const hiddenNow = () => { try { return mini.visible === false; } catch { return false; } };

function useHidden(): boolean {
  const [hidden, setHidden] = useState(hiddenNow);
  useEffect(() => {
    const look = () => setHidden(hiddenNow());
    const offs = [mini.on("visibility", look), mini.on("lifecycle", look)];
    document.addEventListener("visibilitychange", look);
    look();
    return () => { for (const off of offs) off(); document.removeEventListener("visibilitychange", look); };
  }, []);
  return hidden;
}

export function Stage({ s, study, go, end }: StageProps) {
  const [black, setBlack] = useState(false);
  const hidden = useHidden();
  // The clock is read when a page comes up and not again until the next one, so nothing ticks.
  const [began] = useState(() => Date.now());
  const clock = useRef({ page: 0, minutes: 0 });
  if (clock.current.page !== s.page) clock.current = { page: s.page, minutes: Math.max(0, Math.floor((Date.now() - began) / 60_000)) };

  const pad = hidden ? null : padOf({
    title: s.title || s.name, page: s.page, pages: s.pages, outline: s.outline, model: s.model,
    excerpts: study.lab ? study.study.excerpts : null, minutes: clock.current.minutes, black,
  });
  const live = useRef({ pad, page: s.page, black, go, end });
  live.current = { pad, page: s.page, black, go, end };
  const wire = JSON.stringify(pad);
  // In the same task as the key that turned the page, so the phone and the keyboard stay in step.
  useLayoutEffect(() => { phoneApi()?.show(JSON.parse(wire)); }, [wire]);
  useLayoutEffect(() => {
    const phone = phoneApi();
    if (!phone) return undefined;
    const stop = phone.onPress((id) => {
      const now = live.current;
      // A press can arrive after the page it was for: only what the pad offers for the page on screen is done.
      if (!now.pad) return;
      if (id === "next" && now.pad.next) now.go(now.page + 1);
      else if (id === "back" && now.pad.back) now.go(now.page - 1);
      else if (id === "first" && now.page > 1) now.go(1);
      else if (id === "black") setBlack((b) => !b);
      else if (id === "end") now.end();
    });
    return () => { stop(); phone.show(null); };
  }, []);

  useEffect(() => {
    // Heard before the presentation's own keys, so the key that brings the page back does not turn it as well.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey || MODIFIERS.has(e.key)) return;
      // Escape ends the presentation, black or not, as the browser's own fullscreen does.
      if (e.key === "Escape") return;
      if (!live.current.black && !BLACK_SCREEN.keys.includes(e.key.toLowerCase())) return;
      e.preventDefault();
      e.stopPropagation();
      // A held key is one press.
      if (!e.repeat) setBlack((b) => !b);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <>
      {black && <div class="stage-black" aria-hidden="true" onClick={(e) => { e.stopPropagation(); setBlack(false); }} />}
      <span class="sr-only" role="status">{black ? "The screen is black. Press any key to show the page." : ""}</span>
    </>
  );
}
