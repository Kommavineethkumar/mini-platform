// The first screen: the groups in use, each with its state in words, and the archived ones folded away.
import { Button, Disclosure, EmptyPanel, Icon, IconButton, KindTile, LinkButton, ListRow, listStep, MenuItem, pictureOf, Popover, RollingFigures, toneOf, useListMotion } from "@mini/kit";
import { walletGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useRef, useState } from "preact/hooks";
import { FirstCost } from "./FirstCost";
import type { FirstCostValues } from "./readFirst";
import { budgetIn, minorOf, type GroupRow, type Lists, sharedBy } from "./shared";
import { moneyIn } from "./viewMoney";
import { capital, checkWords, confirmWords, countWord, mineWords, settleWords, stateWords } from "./words";

/** "3 payments to settle. You owe ₹250. 1 payment to confirm. Shared by Asha". */
function rowWords(g: GroupRow, today: string): string {
  const mine = minorOf(g.myBalance, g.currency);
  return [g.state, mine ? capital(`you ${stateWords(mine, true, g.currency, moneyIn(g.currency))}`) : "", g.archived ? "" : settleWords(g.settleBy, today), !g.archived && g.budget && g.budget.left < 0 ? budgetIn(g, moneyIn(g.currency), today) : "", confirmWords(g.toConfirm), checkWords(g.toCheck), g.shared ? `Shared by ${sharedBy(g.shared)}` : ""].filter(Boolean).join(". ");
}

function Rows({ groups, today, onOpen }: { groups: GroupRow[]; today: string; onOpen: (id: string) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, groups.map((g) => g.id));
  // One stop for Tab: the group the keyboard was on last, else the first. The arrow keys go from group to group.
  const [at, setAt] = useState<string | null>(null), stop = groups.some((g) => g.id === at) ? at : groups[0]?.id;
  function onKeyDown(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("li button") ?? [])], to = listStep(e.key, rows.indexOf(e.target as HTMLElement), rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to]?.focus();
  }
  return (
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  <ul ref={list} class="card-list mini-home-list" role="list" onKeyDown={onKeyDown}>
    {groups.map((g) => <li key={g.id} data-group={g.id} data-flip-key={g.id}><ListRow wrap tabIndex={g.id === stop ? 0 : -1} onFocus={() => setAt(g.id)} lead={<KindTile {...pictureOf(g.name, { glyph: walletGlyph, tone: toneOf(g.name) })} />} title={g.name} sub={rowWords(g, today)} trail={<Icon name="right" size={14} />} onClick={() => onOpen(g.id)} /></li>)}
  </ul>
  );
}

export function GroupsPage({ lists, today, first, onOpen, onAdd, onImport }: { lists: Lists; today: string; /** For the screen before there is any group. */ first: { usual: () => string; asked: number; onKeep: (v: FirstCostValues) => Promise<void> }; onOpen: (id: string) => void; onAdd: () => void; onImport: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const used = lists.groups.filter((g) => !g.archived), archived = lists.groups.filter((g) => g.archived);
  const open = used.reduce((n, g) => n + g.payments, 0);
  // Of one group its own row says it.
  const mine = used.length > 1 ? mineWords(used.map((g) => ({ balance: minorOf(g.myBalance, g.currency), currency: g.currency })), moneyIn(used[0]?.currency ?? "")) : "";
  const old = archived.length > 0 && <Disclosure class="old" title={`Archived groups (${archived.length})`}><Rows groups={archived} today={today} onOpen={onOpen} /></Disclosure>;
  if (!lists.groups.length) return <FirstCost today={today} usual={first.usual()} asked={first.asked} onKeep={first.onKeep} onGroup={onAdd} onImport={onImport} />;
  if (!used.length) {
    return (
      <>
        <EmptyPanel level={2} icon="users" title="No groups in use" body="Write down what each of you paid. Shared costs works out who pays whom, with the fewest payments."
          action={{ label: "Add group", onClick: () => onAdd(), haspopup: "dialog" }}>
          <p class="muted">{"Do you have a group in Splitwise? "}<LinkButton size="inline" onClick={onImport}>Import it</LinkButton></p>
        </EmptyPanel>
        {old}
      </>
    );
  }
  return (
    <>
      <header class="head">
        <div class="head-text"><p class="state mini-home-figure">{open ? `${countWord(open, "payment")} to settle` : used.some((g) => g.costs) ? "Everyone is even" : "No costs yet"}</p>{mine && <p class="muted"><RollingFigures text={mine} /></p>}</div>
        <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => onAdd()}>Add group</Button>
        <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 210, y: r.bottom + 4 }); }} />
      </header>
      {menu && <Popover label="More" x={menu.x} y={menu.y} width={210} onClose={() => setMenu(null)}><MenuItem icon="upload" onClick={() => { setMenu(null); onImport(); }}>Import costs</MenuItem></Popover>}
      <Rows groups={used} today={today} onOpen={onOpen} />
      {old}
    </>
  );
}
