// What the trip costs, as Shared costs has it: the total, how the person stands, and the latest. Everything is added and changed there.
import { Button, EmptyPanel, Icon, KindTile, ListRow, pictureOf, Skeleton } from "@mini/kit";
import { receiptGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { plural } from "./core";
import { budgetText, type CostGroup, money, type TripCosts } from "./costs";
import { dateText } from "./days";
import { dots } from "./parts";
import type { TripOut } from "./worker";

/** Who sees these costs. On a shared trip whose costs are the person's own, it also says how the others get them. */
export const seenBy = ({ shared: s }: CostGroup, tripIsShared: boolean): string => s ? `Shared with ${s.with} by ${s.mine ? "you" : s.by}`
  : tripIsShared ? "Only you see these costs. Share the group in Shared costs, and everyone can add to it." : "Only you see these costs";

export function CostsTab({ data, costs }: { data: TripOut; costs: TripCosts }) {
  const { group: g, latest, error } = costs, shared = !!data.trip.shared;
  if (error) return <EmptyPanel level={2} kind="error" title="The costs could not be read" body={error} action={{ label: "Try again", onClick: costs.reload }} />;
  if (g === undefined) return <div class="tr-parts" aria-busy="true"><Skeleton height={96} /><Skeleton height={120} /></div>;
  if (!g) return (
    <EmptyPanel level={2} icon="users" title="Split what this trip costs" body={`Write down who paid for what, and Shared costs says who owes whom.${shared ? " Share the group there, and everyone adds to one list." : ""}`}
      action={{ label: "Start the costs", onClick: costs.start }} />
  );
  return (
    <div class="tr-parts">
      <div class="tr-bar">
        <p class="muted tr-grow tr-shared"><Icon name={g.shared ? "users" : "lock"} size={13} /><span>{seenBy(g, shared)}</span></p>
        <Button onClick={costs.open}>Open in Shared costs</Button>
        <Button kind="primary" icon="plus" onClick={() => costs.add()}>Add a cost</Button>
      </div>
      {g.shared?.notRead ? <p class="tr-tip">These costs have not been read on this computer yet. Open them in Shared costs once.</p> : <>
        <section class="tr-card mini-home-list tr-cost-sum" aria-label="All costs together">
          <p class="tr-when num">{money(g.total, g.currency)}</p>
          <p class="muted">{g.costs ? plural(g.costs, "cost") : "No costs yet"}</p>
          {g.budget && <div class="tr-budget">
            {g.costs > 0 && <span class="tr-track" aria-hidden="true"><span style={{ width: `${Math.min(1, g.total / g.budget.amount) * 100}%` }} data-over={g.budget.left < 0 ? "" : undefined} /></span>}
            <p class="num">{budgetText({ ...g, budget: g.budget })}</p>
          </div>}
          {g.costs > 0 && <p class="tr-cost-mine">{g.mine}</p>}
        </section>
        {latest.length > 0 && <section class="tr-part" aria-label="Latest">
          <header class="tr-part-head"><h2>Latest</h2></header>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="tr-card mini-home-list">{latest.map((e) => <li key={e.id}><ListRow lead={<KindTile {...pictureOf(e.what, { glyph: receiptGlyph, tone: "amber" })} />} title={e.what} sub={dots(dateText(e.date, data.today), e.about)} trail={<span class="num">{money(e.amount, e.currency)}</span>} /></li>)}</ul>
        </section>}
      </>}
    </div>
  );
}
