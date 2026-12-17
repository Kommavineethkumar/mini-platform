// Pour (Labs): the hovering Add menu at the top of the visual studio. Its tiles are the studio's own blocks (what the
// Blocks list adds), the kinds for what is being made first; a new block pours out of the pill onto the artboard. Dragging
// a block onto the pill keeps a copy in the pocket (the block stays); from the pocket it pours back out as a new block.
// The pocket lives while Builder is open; nothing of it is stored or sent.
import type { JSX, RefObject } from "preact";
import { useRef } from "preact/hooks";
import { PourMenu, usePourPocket, type PourTile } from "@mini/kit";
import { BLOCKS, type BlockKind, type VisualBlock, type VisualProject } from "../core/visual";

/** The blocks an app screen is made of, and the ones a bot's flow is made of. */
const APP_BLOCKS: readonly BlockKind[] = ["Hero", "Card", "Metric", "Button", "Form", "List", "Chart"];
const ICON: Record<BlockKind, string> = {
  Hero: "image", Card: "box", Metric: "sliders", Button: "cursor", Form: "edit", List: "list", Chart: "chart",
  Trigger: "play", Condition: "branch", "AI Step": "agent", Handoff: "users",
};

/** The tiles' order: the blocks for what is being made, then the rest (behind More). */
export function studioKinds(intent: VisualProject["intent"]): BlockKind[] {
  const app = BLOCKS.filter((k) => APP_BLOCKS.includes(k)), flow = BLOCKS.filter((k) => !APP_BLOCKS.includes(k));
  return intent === "bot" ? [...flow, ...app] : [...app, ...flow];
}

export interface StudioPourProps {
  intent: VisualProject["intent"];
  blocks: readonly VisualBlock[];
  selected: string | null;
  /** Where the artboard's blocks are drawn. */
  root: RefObject<HTMLElement>;
  add(kind: BlockKind): void;
  /** Put a copy of a kept block at the end. */
  pourBack(b: VisualBlock): void;
  /** The block being dragged, taken (the drag ends on the pill), or null. */
  takeDrag(): VisualBlock | null;
  dragging(): boolean;
}

const blockLabel = (b: VisualBlock) => (b.text.trim() && b.text.trim() !== b.kind ? `${b.kind}: ${b.text.trim()}` : b.kind);

export function StudioPour({ intent, blocks, selected, root, add, pourBack, takeDrag, dragging }: StudioPourProps): JSX.Element {
  const pocket = usePourPocket<VisualBlock>();
  const latest = useRef({ blocks, selected, add, pourBack, takeDrag, dragging });
  latest.current = { blocks, selected, add, pourBack, takeDrag, dragging };
  const drawn = () => [...(root.current?.querySelectorAll<HTMLElement>(".canvas-block") ?? [])];
  const last = () => { const all = drawn(); return all[all.length - 1] ?? null; };
  const keep = (b: VisualBlock | null | undefined) => {
    if (!b) return null;
    const at = latest.current.blocks.findIndex((x) => x.id === b.id);
    return { item: { id: `block:${b.id}:${Date.now().toString(36)}`, label: blockLabel(b), icon: ICON[b.kind], data: b }, from: drawn()[at] ?? null };
  };

  const tiles: PourTile[] = studioKinds(intent).map((kind) => ({
    id: kind,
    label: kind,
    icon: ICON[kind],
    run: () => { latest.current.add(kind); return last; },
  }));

  return (
    <PourMenu<VisualBlock>
      tiles={tiles}
      label="Add to this screen"
      pocket={{
        items: pocket.items,
        empty: pocket.empty,
        pour: (item) => { latest.current.pourBack(item.data); return last; },
      }}
      drink={{
        keep: pocket.keep,
        accepts: () => latest.current.dragging(),
        dropped: () => keep(latest.current.takeDrag()),
        selection: () => (latest.current.blocks.some((b) => b.id === latest.current.selected) ? "Keep the selected block in the pocket" : null),
        takeSelection: () => keep(latest.current.blocks.find((b) => b.id === latest.current.selected)),
      }}
    />
  );
}
