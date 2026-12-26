// A sentence about two tables whose words can be pressed, as the words of a question can: which column goes with which, and on
// which sheet. A word opens its own short list, and what is chosen counts at once.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Popover } from "@mini/kit";
import type { Pair } from "../match";
import type { Sheet } from "../types";
import { columnOption, type OptionGroup, Options, under, usePanelWidth } from "./Choices";
import "./tables.css";
import "./match.css";

export function PressWord({ title, groups, onPick, children }: { /** What is chosen here: "Column of Orders.csv". */ title: string; groups: OptionGroup[]; onPick: (value: string) => void; children: ComponentChildren }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), width = usePanelWidth(256);
  return (
    <>
      <button type="button" class="tb-word" aria-haspopup="listbox" aria-expanded={!!at} title={title} onClick={(e) => { const el = e.currentTarget; el.focus({ preventScroll: true }); setAt(at ? null : under(el)); }}>{children}</button>
      {at && <Popover role="listbox" x={at.x} y={at.y} width={width} label={title} onClose={() => setAt(null)}><Options groups={groups} onPick={(v) => { setAt(null); onPick(v); }} /></Popover>}
    </>
  );
}
const every = (sheet: Sheet, chosen: number): OptionGroup[] => [{ options: sheet.columns.map((_, c) => columnOption(sheet, c, c === chosen)) }];

/** The other table, and its sheets when there are several to choose from. */
export interface OtherTable { name: string; sheets?: readonly { index: number; name: string }[]; sheet?: number; onSheet?: (index: number) => void }
function InSheet({ other }: { other: OtherTable }) {
  const { sheets = [], sheet = 0, onSheet } = other;
  if (sheets.length < 2 || !onSheet) return null;
  return <>, sheet <PressWord title={`Sheet of ${other.name}`} groups={[{ options: sheets.map((s) => ({ value: String(s.index), label: s.name, chosen: s.index === sheet })) }]} onPick={(v) => onSheet(Number(v))}>{sheets.find((s) => s.index === sheet)?.name}</PressWord></>;
}

/** "Match Customer no with Number in Customers.xlsx." */
export function MatchSentence({ mine, theirs, name, other, pair, onPair }: { mine: Sheet; theirs: Sheet; name: string; other: OtherTable; pair: Pair; onPair: (pair: Pair, pressed: "mine" | "theirs") => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a sentence whose words are buttons, not a set of form fields
    <div class="tb-say" role="group" aria-label="How the rows are matched">
      Match <PressWord title={`Column of ${name}`} groups={every(mine, pair.mine)} onPick={(v) => onPair({ ...pair, mine: Number(v) }, "mine")}>{mine.columns[pair.mine]?.name}</PressWord>{" "}
      with <PressWord title={`Column of ${other.name}`} groups={every(theirs, pair.theirs)} onPick={(v) => onPair({ ...pair, theirs: Number(v) }, "theirs")}>{theirs.columns[pair.theirs]?.name}</PressWord>{" "}
      in <span class="tb-file">{other.name}</span><InSheet other={other} />
    </div>
  );
}

/** "From June.csv to July.csv, matching rows by Number." `pair` null: whole rows. */
export function CompareSentence({ mine, theirs, shared, from, to, other, pair, onPair, onSwap }: {
  mine: Sheet; theirs: Sheet; /** Columns that are in both. */ shared: readonly Pair[]; from: string; to: string; other: OtherTable; pair: Pair | null; onPair: (pair: Pair | null) => void; onSwap: () => void;
}) {
  const at = pair ? shared.findIndex((p) => p.mine === pair.mine && p.theirs === pair.theirs) : -1, odd = pair && at < 0 ? pair : null, name = (p: Pair): string => mine.columns[p.mine]?.name ?? "";
  const groups: OptionGroup[] = [
    { title: "Match rows by", options: [...shared.map((p, i) => ({ ...columnOption(mine, p.mine, i === at), value: String(i) })), ...(odd ? [{ value: "odd", label: `${name(odd)} and ${theirs.columns[odd.theirs]?.name}`, chosen: true }] : [])] },
    { title: "Or", options: [{ value: "whole", label: "Whole rows", sub: "Every column has to be the same", chosen: !pair }] },
  ];
  return (
    // biome-ignore lint/a11y/useSemanticElements: a sentence whose words are buttons, not a set of form fields
    <div class="tb-say" role="group" aria-label="What is compared">
      From <span class="tb-file">{from}</span> to <span class="tb-file">{to}</span><InSheet other={other} />, matching{pair ? " rows by " : " "}
      <PressWord title="How rows are matched" groups={groups} onPick={(v) => { if (v !== "odd") onPair(v === "whole" ? null : shared[Number(v)] ?? null); }}>{pair ? (odd ? `${name(odd)} and ${theirs.columns[odd.theirs]?.name}` : name(pair)) : "whole rows"}</PressWord>{" "}
      <span class="tb-adds tb-swap"><button type="button" class="tb-word" title="Take the other one as the earlier table" onClick={onSwap}>Swap the two</button></span>
    </div>
  );
}
