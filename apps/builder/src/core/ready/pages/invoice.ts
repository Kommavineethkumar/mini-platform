import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./invoice.html?raw";

const plan = `APP: Invoice maker - Writes an invoice you can print or save as a PDF, and shows which ones are paid, waiting or late.
FOR: People who work for themselves and small businesses that send a few invoices a month.
VIEWS:
- Invoice: the form with the finished invoice beside it as a white sheet, ready to print.
- All invoices: what is still to be paid, late and paid this year, and every invoice with its state.
STYLE: ${STYLES.invoice}
FEATURES:
- The invoice is drawn as you type, with your details, the customer, lines, a discount, tax and how to pay
- Print or save PDF prints the sheet only
- The next number comes by itself, and a customer from before brings the address along
- Use again makes a new invoice with the same lines from today
- Paid, waiting and late, with a friendly reminder to copy for a late one
- A deposit or a payment in parts: how much came in on which day, and what is still to pay, also on the sheet
- 29 currencies, and sums by currency when there are several
RULES:
- A line is how many x price each, rounded to the currency. The discount comes off the sum, then tax goes on what is left.
- An invoice is late from the day after its pay by date until it is marked as paid. The part that completes the sum marks it.
- The next number is the last own number with its last figures one up.
STATES:
- Invoice: opens with one example invoice, marked as one. Without lines the sheet says to add what it is for.
- All invoices: None here, when nothing fits the search or what is shown.
MINI: invoices are in localStorage "app:invoices", your details in "app:me". The widget (what is still to be paid) is saved in keep(), only from the person's own invoices. All figures come from sumOf(). mini.print prints #sheet.
DONE WHEN:
1. Start your own: one line, 3 x 20, a discount of 10% and tax of 20%. To pay is 64.80.
2. Set pay by to yesterday: All invoices says 1 day late, and Remind gives a message with the number and the amount.
3. Mark it as paid: a stamp is on the sheet, and it counts under Paid this year. Close and open the app: it is still there.`;

export default {
  id: "invoice", name: "Invoice maker", icon: "receipt", html, plan,
  description: "Writes an invoice you can print or save as a PDF, and shows which ones are paid or late.",
} satisfies ReadyPage;
