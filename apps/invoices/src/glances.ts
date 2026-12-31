// What other parts of Mini show: the widget with what waits to be paid, and the launcher's list. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem, WidgetData, WidgetItem } from "@mini/types";
import { creditedOf, type Row, byUrgency, isOpen, leftOf, stateOf, waitingOf } from "./invoice";
import { longDay } from "./days";
import { joined, plainWriterFor, STATE_NAME, standsText, type Writer } from "./words";

const APP = "dev.mini.invoices";
const WIDGET_ROWS = 8;
const SCREEN_ROWS = 60;

const nameOf = (r: Row): string => r.client || "No client yet";

/** Names and amounts are for the person alone: the whole widget is marked private and so is every row. The glance only counts. */
export function waitingWidget(rows: readonly Row[], today: string, home = ""): WidgetData {
  const w = plainWriterFor(home), open = rows.filter((r) => isOpen(stateOf(r, today))).sort(byUrgency(today)), late = open.filter((r) => stateOf(r, today) === "overdue").length;
  const title = "Invoices", glance = { text: late ? `${late} overdue` : open.length ? `${open.length} to be paid` : "None to be paid", icon: "doc" };
  if (!open.length) return { kind: "empty", title, glance, empty: rows.length ? { text: "Nothing is waiting to be paid.", icon: "check" } : { text: "No invoices yet. Open Invoices to write the first one.", icon: "doc" } };
  const items: WidgetItem[] = open.slice(0, WIDGET_ROWS).map((r) => {
    const late = stateOf(r, today) === "overdue";
    return {
      id: r.id, title: nameOf(r), subtitle: `${standsText({ ...r, payments: [] }, today, w)} · ${w.say(leftOf(r), r.currency)}`, icon: late ? "bell" : "doc", private: true,
      open: { app: APP, view: "main", params: { invoice: r.id } },
      action: { id: "invoices.paid.v1", label: "Mark as paid", icon: "check", input: { id: r.id }, done: "Marked as paid" },
    };
  });
  return {
    kind: "list", title, glance, private: true, subtitle: late ? `to pay, ${late} late` : "to be paid", items, ...(open.length > items.length ? { value: open.length } : {}),
    footer: { text: `${joined(waitingOf(open, today).map((x) => w.say(x.total, x.currency)))} in all`, open: { app: APP, view: "main" } },
  };
}

function item(r: Row, today: string, w: Writer): LauncherItem {
  const open: LauncherAction = { do: "open", title: "Open invoice", icon: "right", view: "main", params: { invoice: r.id } }, s = stateOf(r, today);
  return {
    id: r.id, title: `${r.number} · ${nameOf(r)}`, subtitle: standsText(r, today, w), icon: s === "overdue" ? "bell" : "doc", tags: [{ text: w.say(r.total, r.currency) }],
    detail: { facts: [
      { label: "Client", value: nameOf(r) }, { label: "Total", value: w.full(r.total, r.currency) }, ...(r.credited?.length ? [{ label: "Credited", value: w.full(creditedOf(r), r.currency) }] : []), ...(isOpen(s) && (r.payments.length || r.credited?.length) ? [{ label: "Still to pay", value: w.full(leftOf(r), r.currency) }] : []),
      { label: "Date", value: longDay(r.date) }, { label: "Due", value: longDay(r.due) }, { label: "Where it stands", value: STATE_NAME[s] },
    ] },
    actions: [open, ...(isOpen(s) ? [{ do: "run" as const, title: "Mark as paid", icon: "check", action: "invoices.paid.v1", input: { id: r.id }, after: "refresh" as const }] : [])],
  };
}

export function findScreen(found: readonly Row[], any: boolean, today: string, home = ""): LauncherAnswer {
  const w = plainWriterFor(home);
  return {
    screen: "list", search: "app", placeholder: "A client or a number", items: found.slice(0, SCREEN_ROWS).map((r) => item(r, today, w)),
    empty: any ? { title: "No invoice has those words", text: "Try the client's name or the number." } : { title: "No invoices yet", text: "Use “New invoice” to write the first one.", icon: "doc" },
  };
}
