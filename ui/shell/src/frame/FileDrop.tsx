// Take a file along (Labs: `labs.filedrag`): while a file is dragged out of Files, one drop area over each pane that takes it
// (state/fileCarry.ts), with what will happen in a few words. The pane stays readable underneath. A pane that does not take it
// has none, so the pointer says no by itself. The sheets of paper in the hint are the ones being carried, three at most: they lie
// on each other, and open like a hand of cards over the pane that would get them.
import { Icon, useExit } from "@mini/kit";
import type { JSX } from "preact";
import { useRef, useState } from "preact/hooks";
import { endFileCarry, fileCarry, FILE_ICON, FILE_WORDS, giveFiles, takersOf, type FileTaker } from "../state/fileCarry";
import { pointInView } from "../state/pageTakers";
import "./fileDrop.css";

function FileDropArea({ to, count, style }: { to: FileTaker; count: number; style: JSX.CSSProperties }) {
  const [hot, setHot] = useState(false), area = useRef<HTMLDivElement>(null);
  useExit(area);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it is there only while something is dragged; without a mouse the same is a row in Files' More menu
    <div ref={area} role="presentation" class={`file-drop${hot ? " hot" : ""}`} data-file-drop={to.into} data-for={to.item.id} style={style}
      onDragOver={(e) => { if (!fileCarry.value) return; e.preventDefault(); e.stopPropagation(); setHot(true); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; }}
      onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setHot(false); }}
      onDrop={(e) => {
        e.preventDefault(); e.stopPropagation();
        const carry = fileCarry.value;
        endFileCarry(); setHot(false);
        if (carry) void giveFiles(carry, to, to.opens ? undefined : pointInView(to.item.id, e.clientX, e.clientY));
      }}>
      <span class="file-drop-says">
        <span class="file-drop-sheets" data-count={Math.min(count, 3)} aria-hidden="true">{Array.from({ length: Math.min(count, 3) }, (_, i) => <i key={i} />)}</span>
        <Icon name={FILE_ICON[to.into]} size={14} />{FILE_WORDS[to.into]}
      </span>
    </div>
  );
}

/** `styleOf`: where a pane stands now, or nothing for one that is not drawn (a window that shows one pane at a time). */
export function FileDropAreas({ styleOf }: { styleOf: (itemId: string) => JSX.CSSProperties | undefined }) {
  const carry = fileCarry.value;
  if (!carry) return null;
  return <>{takersOf(carry).map((t) => { const style = styleOf(t.item.id); return style && <FileDropArea key={t.item.id} to={t} count={carry.files.length} style={style} />; })}</>;
}
