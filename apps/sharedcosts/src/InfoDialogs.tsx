// Dialogs to read and take away: how a balance came about, the summary to paste into a chat, and one entry for who may only look.
import { Button, Checkbox, Dialog, ErrorNote, Field, Skeleton, TextArea } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EntryOut, ExplainOut } from "./answers";
import { dayName, dayTitle } from "./days";
import { andWords, ME, NAME_MAX, oneLine } from "./group";
import { costs, type Desk, type GroupFull, messageOf, minorOf, paidAs, personCalled } from "./shared";
import { columnDecimals } from "./viewMoney";
import type { Asked } from "./InsightsPage";
import { madeWords } from "./insightsWords";
import { isKind, KIND_NAMES } from "./kinds";
import { called, capital, paymentWords, questionWords, stateWords } from "./words";

/** Lines drawn at first: the newest. The earlier ones stand as one line until they are asked for. */
const LINES = 60;

export function ExplainDialog({ desk, group: g, person, onEntry, onClose }: { desk: Desk; group: GroupFull; person: string; /** Opens the cost or payment of a line. */ onEntry: (e: EntryOut) => void; onClose: () => void }) {
  const [out, setOut] = useState<ExplainOut | null>(null), [error, setError] = useState<string | null>(null), [all, setAll] = useState(false);
  useEffect(() => { costs.call("sharedcosts.explain.v1", { group: g.id, person }).then(setOut, (e) => setError(messageOf(e))); }, [g, person]);
  const p = personCalled(g, person), minor = (n: number): number => minorOf(n, g.currency), say = (n: number): string => desk.say(n, g.currency);
  const entries = new Map(g.entries.map((e) => [e.id, e])), lines = out?.lines ?? [], early = all ? [] : lines.slice(0, Math.max(0, lines.length - LINES));
  const decimals = columnDecimals([...lines.map((l) => minor(l.change)), out ? minor(out.balance) : 0], g.currency), column = (n: number): string => desk.say(n, g.currency, decimals);
  const change = (n: number): string => (n > 0 ? `+${column(n)}` : n < 0 ? `−${column(-n)}` : column(0));
  return (
    <Dialog title={p?.me ? "How your balance adds up" : `How ${person}'s balance adds up`} width={460} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <ErrorNote error={error} />
      {!out ? !error && <><Skeleton /><Skeleton width="80%" /></> : !lines.length ? <p class="muted">{`${capital(called(p))} ${p?.me ? "are" : "is"} in no cost or payment yet.`}</p> : (<>
        <p class="muted explain-made">{`${madeWords(out.made, { currency: g.currency, say: desk.say, minor })}.`}</p>
        <table class="explain">
          <caption class="sr-only">Every cost and payment, oldest first, with what it did to the balance and what the balance was then</caption>
          <tbody>
            {early.length > 0 && <tr><td><Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${early.length} earlier`}</Button></td><td class="num"><span>{change(early.reduce((n, l) => n + minor(l.change), 0))}</span></td></tr>}
            {lines.slice(early.length).map((l) => {
              const e = entries.get(l.id), paid = minor(l.paid), part = minor(l.part);
              const words = l.kind === "payment" ? "Payment" : [paid ? `paid ${say(paid)}` : "", part ? `share ${say(part)}` : ""].filter(Boolean).join(", ");
              return (
                <tr key={l.id}>
                  <td><button type="button" class="explain-line" title="Open it" disabled={!e} onClick={() => e && onEntry(e)}><span class="explain-what">{e?.kind === "payment" ? paymentWords(personCalled(g, e.from), personCalled(g, e.to)) : l.what}</span><span class="muted">{`${dayName(l.date, desk.today)} · ${l.kind === "payment" ? words : capital(words)}`}</span></button></td>
                  <td class="num"><span>{change(minor(l.change))}</span><span class="muted">{`now ${change(minor(l.balance))}`}</span></td>
                </tr>
              );
            })}
          </tbody>
          <tfoot><tr><th scope="row">{`${capital(called(p))} ${stateWords(minor(out.balance), !!p?.me, g.currency, desk.say)}`}</th><td class="num">{change(minor(out.balance))}</td></tr></tfoot>
        </table></>
      )}
    </Dialog>
  );
}

export function SummaryDialog({ desk, group: g, myName, asked, onClose }: { desk: Desk; group: GroupFull; myName: string | null; /** Opened from the insights: with what was spent in the period they show. */ asked?: Asked; onClose: () => void }) {
  const [withCosts, setWithCosts] = useState(false), [totals, setTotals] = useState(!!asked), [name, setName] = useState(myName ?? ""), [text, setText] = useState(""), [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let on = true;
    costs.call("sharedcosts.summary.v1", { group: g.id, costs: withCosts, ...(totals ? { totals, ...asked } : {}), ...(g.shared ? {} : { myName: oneLine(name) || ME }) }).then((r) => { if (on) { setText(r.text); setError(null); } }, (e) => { if (on) setError(messageOf(e)); });
    return () => { on = false; };
  }, [g, withCosts, totals, name]);
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      box.current?.querySelector("textarea")?.select();
      if (!document.execCommand("copy")) { setError("This window may not copy by itself. The text is selected: copy it with Ctrl+C or ⌘C."); return; }
    }
    onClose();
    desk.tell("Copied. Paste it into a chat.");
    if (!g.shared && oneLine(name) !== (myName ?? "")) await costs.call("sharedcosts.myname.set.v1", { name }).then(desk.refresh, desk.fail);
  }
  return (
    <Dialog title="Copy summary" sub="Plain text to paste into a chat. Mini sends nothing." width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" icon="copy" disabled={!text} onClick={() => void copy()}>Copy</Button></>}>
      <div class="fields" ref={box}>
        <ErrorNote error={error} />
        {!g.shared && <Field label="Your name in the text" value={name} placeholder={ME} hint={name.trim() ? undefined : "Left empty, the text says “Me”."} onInput={(v) => setName(v.slice(0, NAME_MAX))} />}
        <Checkbox label="What was spent, and who paid what" checked={totals} onChange={setTotals} />
        <Checkbox label="List all costs too" checked={withCosts} onChange={setWithCosts} />
        <TextArea label="Text" value={text} rows={Math.min(12, Math.max(4, text.split("\n").length))} />
      </div>
    </Dialog>
  );
}

/** A cost or payment in words, for someone who may not change it. */
export function EntryDialog({ desk, group: g, entry: e, onClose }: { desk: Desk; group: GroupFull; entry: EntryOut; onClose: () => void }) {
  const home = (n: number): string => desk.say(minorOf(n, g.currency), g.currency), name = (n: string, you: string): string => (personCalled(g, n)?.me ? you : n);
  const facts: [string, string][] = [
    ["Amount", [home(e.value), paidAs(e, g.currency, desk.say)].filter(Boolean).join(", ")], ["Day", dayTitle(e.date, desk.today)],
    ...(e.paid ?? []).map((p): [string, string] => [`${name(p.person, "You")} paid`, desk.say(minorOf(p.amount, e.currency), e.currency)]),
    ...(e.shares ?? []).map((s): [string, string] => [`${name(s.person, "Your")}${personCalled(g, s.person)?.me ? "" : "’s"} share`, home(s.part)]),
    ...(e.items ?? []).map((i): [string, string] => [i.what, `${desk.say(minorOf(i.amount, e.currency), e.currency)}, ${i.for.length === g.people.length ? "everyone" : andWords(i.for.map((n) => name(n, "you")))}`]),
    ...(e.note ? [["Note", e.note] as [string, string]] : []), ...(isKind(e.category) ? [["Kind", KIND_NAMES[e.category]] as [string, string]] : []), ...(e.monthly ? [["Comes", "Every month"] as [string, string]] : []), ...(e.question ? [["Question", questionWords(e.question)] as [string, string]] : []), ...(e.addedBy ? [["Added by", e.addedBy] as [string, string]] : []),
  ];
  return (
    <Dialog title={e.kind === "payment" ? paymentWords(personCalled(g, e.from), personCalled(g, e.to)) : e.what} sub={g.name} width={400} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <dl class="facts">{facts.map(([what, value], i) => <div key={i}><dt class="muted">{what}</dt><dd>{value}</dd></div>)}</dl>
    </Dialog>
  );
}
