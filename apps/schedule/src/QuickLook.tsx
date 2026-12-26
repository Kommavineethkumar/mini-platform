// A quick look at an event: the pointer rests on it, or the keyboard stays there, and a card says what the block in the grid has no room
// for. It only shows; a press opens the event as before. The kit's hover card decides when it comes and goes (Escape, a scroll, a drag
// or a press puts it away), and it never takes the focus.
import { Avatar, HoverCard, Icon, useHoverCard } from "@mini/kit";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Occurrence, Person } from "./model";
import { FACES, lookOf, type Look } from "./quickLookWords";
import type { Turnout } from "./replies";

interface Over { id: string; el: HTMLElement; how: "pointer" | "focus"; /** False once the pointer or the focus went: the card stays a moment, and as long as the pointer is on the card itself. */ here: boolean }
const eventAt = (t: EventTarget | null): HTMLElement | null => (t instanceof Element ? t.closest<HTMLElement>("button[data-occ]") : null);

export function QuickLook({ page, on, find, now, hour12, turnout, clash, me }: {
  page: RefObject<HTMLElement>;
  /** Nothing else is open over the schedule. */
  on: boolean;
  find: (id: string) => Occurrence | undefined;
  now: number; hour12: boolean;
  me: Person;
  turnout?: ((o: Occurrence) => Turnout | undefined) | undefined;
  clash?: ReadonlyMap<string, string> | undefined;
}) {
  const [over, setOver] = useState<Over | null>(null);
  useEffect(() => {
    const root = page.current;
    if (!on || !root) { setOver(null); return; }
    const go = (el: HTMLElement | null, how: Over["how"]): void => setOver((was) => (el?.dataset.occ ? (was?.here && was.el === el && was.id === el.dataset.occ ? was : { id: el.dataset.occ, el, how, here: true }) : was?.here ? { ...was, here: false } : was));
    const pointer = (e: PointerEvent): void => {
      if (e.pointerType === "touch") return;
      // While something is dragged the blocks under the pointer are not being read.
      go(e.buttons ? null : eventAt(e.target), "pointer");
    };
    const left = (): void => go(null, "pointer");
    const focus = (e: FocusEvent): void => { const el = eventAt(e.target); if (el?.matches(":focus-visible")) go(el, "focus"); };
    root.addEventListener("pointerover", pointer);
    root.addEventListener("pointerdown", left);
    root.addEventListener("pointerleave", left);
    root.addEventListener("focusin", focus);
    root.addEventListener("focusout", left);
    return () => {
      root.removeEventListener("pointerover", pointer);
      root.removeEventListener("pointerdown", left);
      root.removeEventListener("pointerleave", left);
      root.removeEventListener("focusin", focus);
      root.removeEventListener("focusout", left);
    };
  }, [page, on]);
  const occ = over && find(over.id);
  if (!over || !occ) return null;
  return <LookAt key={`${over.id}/${over.how}`} over={over} look={lookOf(occ, { now, hour12, who: turnout?.(occ), me })} kind={occ.value.kind} clash={clash?.get(occ.id)} />;
}

function LookAt({ over, look, kind, clash }: { over: Over; look: Look; kind: string; clash: string | undefined }) {
  const card = useHoverCard({ id: `event-${over.id}`, disabled: false });
  const props = useRef(card.props);
  props.current = card.props;
  useEffect(() => {
    const { el, how } = over;
    if (!over.here) { props.current.onPointerLeave(); return; }
    // The block's own tip says a part of what the card says, and would lie over it.
    const tip = el.getAttribute("title");
    if (tip !== null) el.removeAttribute("title");
    if (how === "pointer") props.current.onPointerEnter({ pointerType: "mouse", currentTarget: el } as unknown as PointerEvent);
    else props.current.onFocus({ currentTarget: el } as unknown as FocusEvent);
    return () => {
      if (tip !== null && !el.hasAttribute("title")) el.setAttribute("title", tip);
    };
  }, [over]);
  if (!card.open || !card.anchor || !card.describedBy) return null;
  return (
    <HoverCard anchor={card.anchor} id={card.describedBy} wide beside fits={`${look.title}/${look.notes}/${look.people.length}`}>
      <div class={`look ${kind}`}>
        <div class="look-top"><span class="look-kind">{look.kind}</span>{look.stands && <span class={look.stands.now ? "look-now" : undefined}>{look.stands.said}</span>}</div>
        <span class="mini-hovercard-title look-title">{look.title}</span>
        <Line icon="clock">{look.when}</Line>
        {look.repeat && <Line icon="sync">{look.repeat}</Line>}
        {look.people.length > 0 && <div class="look-line">
          <span class="look-faces" aria-hidden="true">{look.people.slice(0, FACES).map((p) => <Avatar key={p.id} name={p.name} size={20} />)}</span>
          <span>{look.who}{look.coming ? ` · ${look.coming}` : ""}</span>
        </div>}
        {look.site && <Line icon="link">{look.site}</Line>}
        {look.onlyMe && <Line icon="lock">Only you see this</Line>}
        {clash && <Line icon="warn">{clash}</Line>}
        {look.notes && <p class="look-notes">{look.notes}</p>}
      </div>
    </HoverCard>
  );
}

const Line = ({ icon, children }: { icon: "clock" | "sync" | "link" | "lock" | "warn"; children: ComponentChildren }) => <div class="look-line"><Icon name={icon} size={14} /><span>{children}</span></div>;
