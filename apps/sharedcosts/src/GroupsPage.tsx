// The first screen: the groups in use, each with its state in words, and the archived ones folded away.
import { Button, Chip, ChipGroup, Disclosure, EmptyPanel, Icon, ListRow, useListMotion } from "@mini/kit";
import { useRef } from "preact/hooks";
import { minorOf, type GroupRow, type Lists, sharedBy } from "./shared";
import { moneyIn } from "./viewMoney";
import { capital, checkWords, confirmWords, countWord, stateWords } from "./words";

const STARTERS = ["Weekend away", "Shared flat", "Group gift"];

/** "3 payments to settle. You owe ₹250. 1 payment to confirm. Shared by Asha". */
function rowWords(g: GroupRow): string {
  const mine = minorOf(g.myBalance, g.currency);
  return [g.state, mine ? capital(`you ${stateWords(mine, true, g.currency, moneyIn(g.currency))}`) : "", confirmWords(g.toConfirm), checkWords(g.toCheck), g.shared ? `Shared by ${sharedBy(g.shared)}` : ""].filter(Boolean).join(". ");
}

function Rows({ groups, onOpen }: { groups: GroupRow[]; onOpen: (id: string) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, groups.map((g) => g.id));
  return (
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  <ul ref={list} class="card-list" role="list">
    {groups.map((g) => <li key={g.id} data-group={g.id} data-flip-key={g.id}><ListRow wrap title={g.name} sub={rowWords(g)} trail={<Icon name="right" size={14} />} onClick={() => onOpen(g.id)} /></li>)}
  </ul>
  );
}

export function GroupsPage({ lists, onOpen, onAdd }: { lists: Lists; onOpen: (id: string) => void; onAdd: (name?: string) => void }) {
  const used = lists.groups.filter((g) => !g.archived), archived = lists.groups.filter((g) => g.archived);
  const open = used.reduce((n, g) => n + g.payments, 0);
  const old = archived.length > 0 && <Disclosure class="old" title={`Archived groups (${archived.length})`}><Rows groups={archived} onOpen={onOpen} /></Disclosure>;
  if (!used.length) {
    return (
      <>
        <EmptyPanel fill={!old} level={2} icon="users" title={archived.length ? "No groups in use" : "Who paid, and who owes whom?"} body="Write down what each of you paid. Shared costs works out who pays whom, with the fewest payments."
          action={{ label: "Add group", onClick: () => onAdd(), haspopup: "dialog" }}>
          <ChipGroup label="Start with one of these" class="starters">{STARTERS.map((s) => <Chip key={s} icon="plus" haspopup="dialog" onClick={() => onAdd(s)}>{s}</Chip>)}</ChipGroup>
        </EmptyPanel>
        {old}
      </>
    );
  }
  return (
    <>
      <header class="head">
        <div class="head-text"><p class="state">{open ? `${countWord(open, "payment")} to settle` : used.some((g) => g.costs) ? "Everyone is even" : "No costs yet"}</p></div>
        <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => onAdd()}>Add group</Button>
      </header>
      <Rows groups={used} onOpen={onOpen} />
      {old}
    </>
  );
}
