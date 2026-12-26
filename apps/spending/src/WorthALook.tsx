// What stands out in the period, each with its reason, its entries one press away, and a way to say that it is fine.
import { Button, KindTile, LinkButton, ListRow } from "@mini/kit";
import { lookOf } from "./categoryLook";
import { entriesOf, type Open } from "./insightsAsk";
import type { FindingOut } from "./insightsWorker";
import { type Desk, minorOf, spending } from "./shared";
import { findingWords } from "./unusual";

export function WorthALook({ desk, found, settled, showSettled, setShowSettled, open }: { desk: Desk; found: readonly FindingOut[]; /** How many were marked as not unusual. */ settled: number; showSettled: boolean; setShowSettled: (on: boolean) => void; open: Open }) {
  const { money, today } = desk;
  if (!found.length && !settled) return null;
  const mark = (f: FindingOut): void => { spending.call("spending.insights.settle.v1", { key: f.key, settled: !f.settled }).then((r) => { desk.tell(r.message, r.undo); return desk.refresh(); }, desk.fail); };
  return (
    <section class="ins-part" aria-labelledby="ins-odd">
      <h2 id="ins-odd" class="mini-home-label">Worth a look</h2>
      {found.length > 0 ? (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul role="list" class="mini-home-list" aria-label="Worth a look">
          {found.map((f) => {
            const say = findingWords({ ...f, from: f.find.from, amount: minorOf(f.amount, money), usual: f.usual === null ? null : minorOf(f.usual, money) }, today, money.cash, money.say);
            return (
              <li key={f.key} class="ins-odd" data-settled={f.settled || undefined}>
                <ListRow wrap class="ins-row" lead={<KindTile {...lookOf(f.category, f.kind === "month" ? "" : f.name)} />} title={say.title} sub={say.why} onClick={() => open(entriesOf(say.title, f.find))} />
                <Button size="sm" kind="ghost" label={`${f.settled ? "Unusual after all" : "Not unusual"}: ${say.title}`} onClick={() => mark(f)}>{f.settled ? "Unusual after all" : "Not unusual"}</Button>
              </li>
            );
          })}
        </ul>
      ) : <p class="ins-note muted">Nothing else stands out.</p>}
      {settled > 0 && <LinkButton class="ins-more" tone="muted" expanded={showSettled} onClick={() => setShowSettled(!showSettled)}>{showSettled ? "Hide what is not unusual" : `Show ${settled} marked as not unusual`}</LinkButton>}
    </section>
  );
}
