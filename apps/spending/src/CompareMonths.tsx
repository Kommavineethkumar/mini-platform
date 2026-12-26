// Any two months side by side, by category, the largest difference first.
import { Disclosure, KindTile, ListRow, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { lookOf } from "./categoryLook";
import { monthName, monthOf, monthTitle } from "./days";
import { lessOrMore, twoWords } from "./insights";
import { monthRange, type Open, useAnswer } from "./insightsAsk";
import type { ComparedOut } from "./insightsWorker";
import { type Desk, minorOf, spending } from "./shared";

export function CompareMonths({ desk, version, open }: { desk: Desk; version: number; open: Open }) {
  const [shown, setShown] = useState(false);
  return <Disclosure class="ins-compare" title="Compare two months" open={shown} onToggle={setShown}>{shown && <Two desk={desk} version={version} open={open} />}</Disclosure>;
}

function Two({ desk, version, open }: { desk: Desk; version: number; open: Open }) {
  const { money, today, setup } = desk, months = setup.months, options = months.map((m) => ({ value: m, label: monthTitle(m) }));
  // Something written down for a month to come is there to choose, but the first two are months one has spent in.
  const begun = months.filter((m) => m <= monthOf(today)), [b0, a0] = begun.length > 1 ? begun : months;
  const [a, setA] = useState(a0 ?? ""), [b, setB] = useState(b0 ?? ""), same = a === b;
  const { data, error } = useAnswer(() => (same ? Promise.resolve(null) : spending.call("spending.insights.v1", { compare: [a, b] })), [version, a, b]);
  const t: ComparedOut | null = (!same && data?.compared) || null, minor = (n: number): number => minorOf(n, money);
  const range = (m: string): { from: string; to: string } => { const r = monthRange(m); return t?.until == null ? r : { ...r, to: r.to < `${m}-${String(t.until).padStart(2, "0")}` ? r.to : `${m}-${String(t.until).padStart(2, "0")}` }; };
  const names = t && [monthName(t.a.month, today), monthName(t.b.month, today)];
  return (
    <div class="ins-two">
      <div class="pair"><Select label="One month" value={a} options={options} onChange={setA} /><Select label="The other month" value={b} options={options} onChange={setB} /></div>
      <p class="ins-lead" role="status">{same ? "Choose two different months." : error ?? (t ? `${twoWords({ ...t, a: { ...t.a, total: minor(t.a.total) }, b: { ...t.b, total: minor(t.b.total) } }, today, money.say)}.` : "")}</p>
      {t && names && !error && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul role="list" class="mini-home-list" aria-label="Differences by category">
          {t.byCategory.map((c) => (
            <li key={c.name}><ListRow wrap class="ins-row" lead={<KindTile {...lookOf(c.name)} />} title={c.name} sub={`${money.say(minor(c.a))} in ${names[0]}, ${money.say(minor(c.b))} in ${names[1]}`} trail={<span class="num row-amount">{lessOrMore(minor(c.a), minor(c.b), money.say)}</span>}
              onClick={() => open({ kind: "entries", title: c.name, parts: [t.b, t.a].map((m) => ({ label: monthName(m.month, today), find: { ...range(m.month), category: c.name } })) })} /></li>
          ))}
        </ul>
      )}
    </div>
  );
}
