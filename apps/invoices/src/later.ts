/// <reference types="vite/client" />
// What Invoices reads after its first screen: the list opens without the editor, the quotes and an invoice's own page, which
// are read soon after.
import { laterPart } from "@mini/kit";

export const Editor = laterPart(() => import("./Editor").then((m) => m.Editor), { soon: true });
export const ClientPage = laterPart(() => import("./ClientPage").then((m) => m.ClientPage), { soon: true });
export const InvoicePage = laterPart(() => import("./InvoicePage").then((m) => m.InvoicePage), { soon: true });
export const QuotesView = laterPart(() => import("./QuotesView").then((m) => m.QuotesView), { soon: true });

export const CreditPage = laterPart(() => import("./CreditPage").then((m) => m.CreditPage));
export const CreditDialog = laterPart(() => import("./creditDialogs").then((m) => m.CreditDialog));
export const RefundDialog = laterPart(() => import("./creditDialogs").then((m) => m.RefundDialog));

export const DetailsDialog = laterPart(() => import("./dialogs").then((m) => m.DetailsDialog));
export const YearDialog = laterPart(() => import("./dialogs").then((m) => m.YearDialog));
export const StatementView = laterPart(() => import("./StatementView").then((m) => m.StatementView));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [DetailsDialog, YearDialog, Editor, ClientPage, InvoicePage, QuotesView, StatementView, CreditPage, CreditDialog, RefundDialog]) await part.ready().catch(() => {});
