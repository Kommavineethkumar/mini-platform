import { it } from "vitest";
import { WholeMini } from "../tasks/whole";
const AGENT = "dev.mini.agent";
type S = [string, any] | ((last: any[]) => [string, any]);
const T = "2026-03-13";
const SEQ: Record<string, { did?: any[]; steps: S[]; see: [string, any][] }> = {
  keep: { did: [["keepintouch.person.add.v1", { name: "Leela" }]], steps: [["keepintouch.gift.add.v1", { name: "Leela", idea: "Kite" }], ["keepintouch.note.add.v1", { name: "Leela", text: "Likes tea" }], ["keepintouch.talked.v1", { name: "Leela" }], ["keepintouch.promise.add.v1", { name: "Leela", text: "Send photos" }], ["keepintouch.person.update.v1", { name: "Leela", birthday: "1990-03-17" }]], see: [["keepintouch.person.get.v1", { name: "Leela" }]] },
  bills: { did: [["bills.currency.set.v1", { currency: "INR" }], ["bills.add.v1", { name: "Rent", amount: 100, howOften: "1 month", next: T, payMyself: true }]], steps: [["bills.paid.v1", { name: "Rent" }], ["bills.update.v1", { name: "Rent", amount: 120 }], ["bills.paid.v1", { name: "Rent" }], ["bills.cancel.v1", { name: "Rent" }], ["bills.add.v1", { name: "Phone", amount: 5, howOften: "1 month", next: T }]], see: [["bills.list.v1", {}]] },
  cook: { did: [["cookbook.dish.add.v1", { name: "Lemon rice", ingredients: ["1 lemon", "200 g rice"], steps: ["Cook"] }], ["cookbook.dish.add.v1", { name: "Dal", ingredients: ["200 g dal"], steps: ["Cook"] }]], steps: [["cookbook.week.plan.v1", { date: T, dish: "Lemon rice" }], ["cookbook.week.plan.v1", { date: "2026-03-14", dish: "Dal" }], ["cookbook.shopping.add.v1", { dish: "Dal" }], ["cookbook.shopping.add.v1", { text: "milk" }], ["cookbook.shopping.tick.v1", { name: "milk" }], ["cookbook.week.remove.v1", { date: T }]], see: [["cookbook.week.get.v1", {}], ["cookbook.shopping.list.v1", {}]] },
  schedule: { steps: [["schedule.event.create.v1", { title: "A", date: T, time: "10:00" }], (l) => ["schedule.event.change.v1", { id: l[0].id, time: "11:00" }], (l) => ["schedule.event.change.v1", { id: l[0].id, time: "12:00", title: "B" }], (l) => ["schedule.event.remove.v1", { id: l[0].id }], ["schedule.event.create.v1", { title: "C", date: T, time: "15:00" }]], see: [["schedule.events.list.v1", { from: T, to: T }]] },
  trips: { steps: [["trips.add.v1", { name: "Goa", from: "2026-04-10", to: "2026-04-13" }], ["trips.booking.add.v1", { trip: "Goa", title: "Train", type: "train", from: "2026-04-10" }], (l) => ["trips.booking.update.v1", { trip: "Goa", item: "Train", fromTime: "09:00" }], ["trips.packing.add.v1", { trip: "Goa", items: ["Hat"] }], ["trips.packing.tick.v1", { trip: "Goa", items: ["Hat"] }], ["trips.plan.add.v1", { trip: "Goa", text: "Beach", day: "2026-04-11" }], ["trips.todo.add.v1", { trip: "Goa", text: "Pay" }], ["trips.todo.update.v1", { trip: "Goa", item: "Pay", done: true }], ["trips.update.v1", { trip: "Goa", from: "2026-04-17", to: "2026-04-20", movePlan: true }], ["trips.delete.v1", { trip: "Goa" }]], see: [["trips.list.v1", {}], ["trips.get.v1", { trip: "Goa" }]] },
  shared: { steps: [["sharedcosts.group.add.v1", { name: "Flat", people: ["Arun"], currency: "INR" }], ["sharedcosts.cost.add.v1", { group: "Flat", what: "Lamp", amount: 100 }], ["sharedcosts.payment.add.v1", { group: "Flat", from: "Arun", to: "me", amount: 20 }]], see: [["sharedcosts.balances.v1", { group: "Flat" }]] },
  chores: { steps: [["chores.add.v1", { name: "Plants", rhythm: "every 3 days", lastDone: "2026-03-09" }], ["chores.done.v1", { name: "Plants" }], ["chores.update.v1", { name: "Plants", rhythm: "every 4 days" }], ["chores.putoff.v1", { name: "Plants", by: "week" }]], see: [["chores.list.v1", {}]] },
  habits: { steps: [["habits.add.v1", { name: "Walk" }], ["habits.tick.v1", { name: "Walk" }], ["habits.skip.v1", { name: "Walk", from: "2026-03-13", to: "2026-03-14" }]], see: [["habits.today.v1", {}]] },
  belongings: { steps: [["belongings.add.v1", { name: "Drill" }], ["belongings.update.v1", { name: "Drill", place: "Shed" }], ["belongings.lend.v1", { name: "Drill", to: "Arun" }], ["belongings.returned.v1", { name: "Drill" }]], see: [["belongings.search.v1", {}]] },
  notes: { steps: [["notes.create.v1", { text: "List\n\n- [ ] a" }], (l) => ["notes.append.v1", { id: l[0].id, text: "b" }], (l) => ["notes.todo.add.v1", { id: l[0].id, text: "c" }], (l) => ["notes.append.v1", { id: l[0].id, text: "d" }], (l) => ["notes.delete.v1", { id: l[0].id }]], see: [["notes.list.v1", {}]] },
  spending: { did: [["spending.currency.set.v1", { currency: "INR" }]], steps: [["spending.add.v1", { amount: 10, what: "Tea" }], (l) => ["spending.update.v1", { id: l[0].entry.id, amount: 12 }], (l) => ["spending.update.v1", { id: l[0].entry.id, category: "Food" }], (l) => ["spending.delete.v1", { id: l[0].entry.id }], ["spending.limit.set.v1", { amount: 5000 }]], see: [["spending.month.v1", {}]] },
  capital: { steps: [["capital.backlog.add.v1", { title: "Read" }], ["capital.hour.plan.v1", { intention: "Read", category: "Learning", workMode: "human", date: T, startTime: "10:00" }]], see: [["capital.backlog.list.v1", {}]] },
  focus: { steps: [["focus.session.start.v1", { title: "Write", minutes: 25 }], ["focus.session.extend.v1", { minutes: 5 }]], see: [["focus.session.status.v1", {}]] },
  platform: { steps: [["platform.reminder.set.v1", { text: "Call", at: `${T}T10:00Z`, tzOffsetMinutes: 0 }]], see: [["platform.reminder.list.v1", {}]] },
  files: { steps: [["files.write.v1", { path: "a.txt", content: "1" }], ["files.write.v1", { path: "a.txt", content: "2" }], ["files.folder.create.v1", { path: "F" }], ["files.move.v1", { path: "a.txt", to: "F" }], ["files.trash.v1", { path: "F/a.txt" }]], see: [["files.list.v1", {}], ["files.list.v1", { path: "F" }]] },
  flash: { steps: [["flashcards.cards.add.v1", { deck: "Bio", cards: [{ front: "a", back: "b" }] }], ["flashcards.cards.add.v1", { deck: "Bio", cards: [{ front: "c", back: "d" }] }]], see: [["flashcards.cards.search.v1", { query: "" }]] },
};
const clean = (v: unknown) => JSON.stringify(v, (k, x) => (/^(updatedAt|createdAt|now|version|seq|rev|mark|expected.*|endsAt|remaining.*|revision|mtime|lastModified)$/.test(k) ? undefined : x));
it("sweep", async () => {
  const lines: string[] = [];
  for (const [name, s] of Object.entries(SEQ)) {
    if (process.env.ONLY && !process.env.ONLY.split(",").includes(name)) continue;
    const w: any = new WholeMini({ did: s.did ?? [], settings: { schedule: { chatReadsPrivate: true } } });
    const close = await w.open();
    try {
      const look = async () => { const o = []; for (const [a, i] of s.see) o.push(clean(await w.see(a, i).catch((e: Error) => `ERR ${e.message}`))); return o.join("|"); };
      const states = [await look()], outs: any[] = [], undos: any[] = [];
      for (const st of s.steps) {
        const [a, i] = typeof st === "function" ? st(outs) : st; w.clock += 1000;
        try { const o = await w.run({ kind: "agent", appId: AGENT, runId: "run" }, a, i); outs.push(o); undos.push({ a, undo: o?.undo }); if (!o?.undo) lines.push(`${name}: ${a} NAMES NO UNDO ${JSON.stringify(o).slice(0, 200)}`); }
        catch (e) { lines.push(`${name}: ${a} FAILED ${(e as Error).message}`); outs.push({}); undos.push({ a }); }
        states.push(await look());
      }
      const redo: any[] = [];
      for (let k = undos.length - 1; k >= 0; k--) {
        const u = undos[k]; if (!u.undo) continue; w.clock += 1000;
        try { const o = await w.run({ kind: "app", appId: AGENT }, u.undo.action, u.undo.input ?? {}); redo.push({ a: u.a, k, again: o?.undo }); if (o?.removed === false || o?.changed === false || o?.restored === false) lines.push(`${name}: undo of ${u.a} SAID NO ${JSON.stringify(o)}`); if (!o?.undo) lines.push(`${name}: undo of ${u.a} (${u.undo.action}) has NO REDO`);
          const now = await look(); if (now !== states[k]) lines.push(`${name}: undo of ${u.a} NOT AS BEFORE\n   was ${states[k].slice(0, 700)}\n   now ${now.slice(0, 700)}`); }
        catch (e) { lines.push(`${name}: undo of ${u.a} REFUSED ${(e as Error).message}`); }
      }
      for (const r of [...redo].reverse()) {
        if (!r.again) break; w.clock += 1000;
        try { const o = await w.run({ kind: "app", appId: AGENT }, r.again.action, r.again.input ?? {}); if (o?.removed === false) lines.push(`${name}: redo of ${r.a} SAID NO ${JSON.stringify(o)}`); const now = await look(); if (now !== states[r.k + 1]) lines.push(`${name}: redo of ${r.a} NOT AS AFTER\n   was ${states[r.k + 1].slice(0, 700)}\n   now ${now.slice(0, 700)}`); }
        catch (e) { lines.push(`${name}: redo of ${r.a} REFUSED ${(e as Error).message}`); break; }
      }
    } finally { close(); }
  }
  console.log(lines.join("\n"));
}, 100000);
