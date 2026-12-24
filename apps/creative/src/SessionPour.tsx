// Pour (Labs): the hovering Add menu at the top of a session's board. Its tiles are the board's own lanes; choosing one
// pours the lane's "Add" box out of the pill and puts the cursor in it (what "/" does for the first lane). Dragging a card
// onto the pill keeps a copy in the pocket (the card stays where it was); from the pocket it pours back out as a new card
// in its lane. The pocket lives while the session is open; nothing of it is stored or sent.
import type { JSX, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { PourMenu, pourLab, usePourPocket, type CollabPeerLike, type PourTile } from "@mini/kit";
import type { CardSource } from "./cardSource";
import { useSources } from "./SourceChip";
import { oneLine, type CardView, type LaneView } from "./model";

/** What the pocket keeps of a card: its words, the lane it was in and where it came from. */
export interface KeptCard { text: string; lane: string; source?: CardSource }

/** Creative's own `labsPour` switch, followed live. */
export function usePourSwitch(): boolean {
  const [on, setOn] = useState(() => { try { return pourLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(pourLab(s))); } catch { return undefined; } }, []);
  return on;
}

export interface SessionPourProps {
  lanes: readonly LaneView[];
  peers: readonly CollabPeerLike[];
  lanesRef: RefObject<HTMLElement>;
  /** On a narrow window, bring lane `i` into view. */
  showLane(i: number): void;
  add(lane: string, text: string, source?: CardSource): void;
  /** The card being dragged now, if any. */
  dragged(): CardView | null;
}

const laneSection = (root: HTMLElement | null, i: number) => root?.querySelectorAll<HTMLElement>("section.lane")[i] ?? null;

export function SessionPour({ lanes, peers, lanesRef, showLane, add, dragged }: SessionPourProps): JSX.Element {
  const pocket = usePourPocket<KeptCard>();
  const sources = useSources();
  const latest = useRef({ lanes, showLane, add, dragged, sources });
  latest.current = { lanes, showLane, add, dragged, sources };
  const laneAt = (id: string) => Math.max(0, latest.current.lanes.findIndex((l) => l.lane.id === id));

  const tiles: PourTile[] = lanes.map((l, i) => ({
    id: l.lane.id,
    label: l.lane.title,
    icon: "note",
    hint: l.lane.add,
    run: () => {
      latest.current.showLane(i);
      // The lane's own Add box, once a narrow window has brought the lane in.
      return () => {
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
        items: pocket.items,
        empty: pocket.empty,
        pour: (item) => {
          const i = laneAt(item.data.lane), lane = latest.current.lanes[i];
          if (!lane) return null;
          const before = new Set([...(lanesRef.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].map((c) => c.dataset.card));
          latest.current.showLane(i);
          latest.current.add(lane.lane.id, item.data.text, item.data.source);
          // The new card, once the board has drawn it; else the lane's Add box it came in by.
          return () => {
            const section = laneSection(lanesRef.current, i);
            const made = [...(section?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((c) => !before.has(c.dataset.card));
            return made ?? section?.querySelector<HTMLElement>(".lane-add") ?? null;
          };
        },
      }}
      drink={{
        keep: pocket.keep,
        accepts: () => latest.current.dragged() !== null,
        dropped: () => {
          const c = latest.current.dragged();
          if (!c) return null;
          const source = latest.current.sources.of(c.id, c.card);
          const from = [...(lanesRef.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((x) => x.dataset.card === c.id) ?? null;
          return { item: { id: `card:${c.id}:${Date.now().toString(36)}`, label: oneLine(c.card.text, 36), icon: "note", data: { text: c.card.text, lane: c.card.lane, ...(source ? { source } : {}) } }, from };
        },
      }}
    />
  );
}
