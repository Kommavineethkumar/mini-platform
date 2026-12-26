// Replay tour (flow ONB-15; steps and state in state/welcomeTour.ts): one card at a time over the shell as it is, each a
// step of first run said as what it set and where it lives now, with a ring round the part of the shell it is about when
// that part is on screen. Nothing is asked and nothing is changed: the card only has Close, Back and Next (Done on the
// last card). Escape closes it at any step. The person stays where they were; focus goes back to what had it.
//
// The card is a non-modal <dialog open> that takes focus on its primary button at each step, so Return walks the tour. Native
// pages step aside for it while it shows (useOverlayHold), since it may sit over a pane. The ring is decoration
// (aria-hidden): the card says in words what it points at. Focus stays on the primary button from step to step, so a hidden
// status line says each new step (its count, title and line) once the person moves; the first card is named by the dialog
// itself. Reduced motion: no slide (welcomeTour.css).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, useOverlayHold, useLeaving } from "@mini/kit";
import { TOUR_STEPS, stepTour, tourAt, tourCount } from "../state/welcomeTour";
import "./welcomeTour.css";

interface Ring { left: number; top: number; width: number; height: number }

/** The first anchor that is on screen, as a box in the window, or null. */
export function anchorBox(selectors: readonly string[], doc: Document = document): Ring | null {
  for (const sel of selectors) {
    for (const el of doc.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return { left: r.left, top: r.top, width: r.width, height: r.height };
    }
  }
  return null;
}

export function WelcomeTourMount() {
  const at = tourAt.value;
  if (at === null || !TOUR_STEPS[at]) return null;
  return <WelcomeTourCard at={at} />;
}

function WelcomeTourCard({ at }: { at: number }) {
  useOverlayHold("welcome-tour");
  const step = TOUR_STEPS[at];
  const last = at === TOUR_STEPS.length - 1;
  const primary = useRef<HTMLDivElement>(null);
  const leaving = useLeaving<HTMLDialogElement>();
  const [ring, setRing] = useState<Ring | null>(null);
  // The step the card opened on: the status line stays empty until the person has moved off it.
  const opened = useRef(at);
  const moved = useRef(false);
  if (at !== opened.current) moved.current = true;
  useLayoutEffect(() => {
    const place = () => setRing(anchorBox(step.anchors));
    place();
    // The command bar the tour was started from has the first card's name too, and is still closing: look again once it has gone.
    const again = setTimeout(place, 400);
    window.addEventListener("resize", place);
    return () => { clearTimeout(again); window.removeEventListener("resize", place); };
  }, [step]);
  // Each step puts focus on its own primary button, so Return walks on.
  useEffect(() => { primary.current?.querySelector<HTMLElement>(".btn.primary")?.focus({ preventScroll: true }); }, [at]);
  // Escape closes the tour at any step, before anything under it sees the key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault(); e.stopPropagation();
      stepTour("close");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <>
      {ring && <div class="welcome-tour-ring" aria-hidden="true" data-testid="welcome-tour-ring"
        style={{ left: `${ring.left}px`, top: `${ring.top}px`, width: `${ring.width}px`, height: `${ring.height}px` }} />}
      <dialog ref={leaving} open class="welcome-tour" aria-labelledby="welcome-tour-title" aria-describedby="welcome-tour-line" data-step={step.id}
        onKeyDown={(e) => {
          // Next receives focus on every card. A held Enter must not activate the next card too.
          if (e.key === "Enter" && e.repeat && e.target === primary.current?.querySelector(".btn.primary")) e.preventDefault();
        }}>
        <div class="welcome-tour-head">
          <span class="welcome-tour-eye">{tourCount(at)}</span>
          <IconButton icon="x" label="Close tour" size={12} onClick={() => stepTour("close")} />
        </div>
        <h2 id="welcome-tour-title" class="welcome-tour-title">{step.title}</h2>
        <p id="welcome-tour-line" class="welcome-tour-line">{step.line}</p>
        {at === 0 && <p class="welcome-tour-fine">Nothing is changed or reinstalled by this tour.</p>}
        <div class="welcome-tour-foot" ref={primary}>
          <Button kind="ghost" size="sm" onClick={() => stepTour("close")}>Close</Button>
          <span class="welcome-tour-sp" />
          {at > 0 && <Button size="sm" onClick={() => stepTour("back")}>Back</Button>}
          <Button kind="primary" size="sm" onClick={() => stepTour("next")}>{last ? "Done" : "Next"}</Button>
        </div>
        <span class="sr-only" role="status">{moved.current ? `${tourCount(at)}. ${step.title}. ${step.line}` : ""}</span>
      </dialog>
    </>
  );
}
