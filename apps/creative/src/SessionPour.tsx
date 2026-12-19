// Pour (Labs): the hovering Add menu at the top of a session's board. Its tiles are the board's own lanes; choosing one
// pours the lane's "Add" box out of the pill and puts the cursor in it (what "/" does for the first lane). Dragging a card
// onto the pill keeps a copy in the pocket (the card stays where it was); from the pocket it pours back out as a new card
// in its lane. The pocket lives while the session is open; nothing of it is stored or sent.
import type { JSX, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { PourMenu, pourLab, usePourPocket, type CollabPeerLike, type PourTile } from "@mini/kit";
import { oneLine, type CardView, type LaneView } from "./model";

/** What the pocket keeps of a card: its words and the lane it came from. */
export interface KeptCard { text: string; lane: string }

/** Creative's own switch. Each enabled lifetime owns the pocket and its deferred actions. */
export function usePourSwitch(): { on: boolean; generation: number; isCurrent(): boolean } {
  const [setting, setSetting] = useState(() => {
    let on = false;
    try { on = pourLab(mini.settings); } catch { /* not hosted yet */ }
    return { on, generation: 0 };
  });
  const latest = useRef(setting);
  useEffect(() => {
    try {
      return mini.on("settings", (s) => {
        const on = pourLab(s);
        if (on === latest.current.on) return;
        // Fence an action immediately, even when off and back on are rendered together.
        const next = { on, generation: latest.current.generation + 1 };
        latest.current = next;
        setSetting(next);
      });
    } catch { return undefined; }
  }, []);
  return { ...setting, isCurrent: () => setting.on && latest.current === setting };
}

export interface SessionPourProps {
  lanes: readonly LaneView[];
  peers: readonly CollabPeerLike[];
  lanesRef: RefObject<HTMLElement>;
  /** Fence callbacks queued by the menu to the room and Lab lifetimes that opened it. */
  isCurrent(): boolean;
  /** On a narrow window, bring lane `i` into view. */
  showLane(i: number): void;
  add(lane: string, text: string): void;
  /** The card being dragged now, if any. */
  dragged(): CardView | null;
}

const laneSection = (root: HTMLElement | null, i: number) => root?.querySelectorAll<HTMLElement>("section.lane")[i] ?? null;

export function SessionPour({ lanes, peers, lanesRef, isCurrent, showLane, add, dragged }: SessionPourProps): JSX.Element {
  const pocket = usePourPocket<KeptCard>();
  const latest = useRef({ lanes, showLane, add, dragged });
  latest.current = { lanes, showLane, add, dragged };
  // A live session can show another lane set. Keep pocket pieces in memory, but offer them only in their original lane.
  const items = pocket.items.filter((item) => lanes.some((l) => l.lane.id === item.data.lane));

  const tiles: PourTile[] = lanes.map((l, i) => ({
    id: l.lane.id,
    label: l.lane.title,
    icon: "note",
    hint: l.lane.add,
    run: () => {
      if (!isCurrent()) return null;
      latest.current.showLane(i);
      // The lane's own Add box, once a narrow window has brought the lane in.
      return () => {
        if (!isCurrent()) return null;
        const box = laneSection(lanesRef.current, i)?.querySelector<HTMLElement>(".lane-add");
        box?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
        return box;
      };
    },
  }));

  return (
    <PourMenu<KeptCard>
      tiles={tiles}
      label="Add to this board"
      peers={peers}
      pocket={{
        items,
        // The board reports saving and refusal. A selected pocket piece is not a confirmed card.
        announceSuccess: false,
        empty: pocket.empty,
        pour: (item) => {
          if (!isCurrent()) return null;
          // The menu runs on the next frame, so the lane may have vanished since the person pressed its piece.
          const i = latest.current.lanes.findIndex((l) => l.lane.id === item.data.lane);
          const lane = latest.current.lanes[i];
          if (!lane) return null;
          const before = new Set([...(lanesRef.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].map((c) => c.dataset.card));
          latest.current.showLane(i);
          latest.current.add(lane.lane.id, item.data.text);
          // The new card, once the board has drawn it; else the lane's Add box it came in by.
          return () => {
            if (!isCurrent()) return null;
            const section = laneSection(lanesRef.current, i);
            const made = [...(section?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((c) => !before.has(c.dataset.card));
            return made ?? section?.querySelector<HTMLElement>(".lane-add") ?? null;
          };
        },
      }}
      drink={{
        keep: pocket.keep,
        accepts: () => isCurrent() && latest.current.dragged() !== null,
        dropped: () => {
          if (!isCurrent()) return null;
          const c = latest.current.dragged();
          if (!c) return null;
          const from = [...(lanesRef.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((x) => x.dataset.card === c.id) ?? null;
          return { item: { id: `card:${c.id}:${Date.now().toString(36)}`, label: oneLine(c.card.text, 36), icon: "note", data: { text: c.card.text, lane: c.card.lane } }, from };
        },
      }}
    />
  );
}
