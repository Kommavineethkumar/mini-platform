// Whether the payments of the invoice that is open can be added to the money that came in, in Spending, and which of them are there.
// Without Spending nothing about it is shown, and an invoice that nothing is paid on asks nothing.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { InvoiceOut } from "./answers";
import type { MoneyInState } from "./moneyIn";
import { api } from "./shared";

const SPENDING = "dev.mini.spending";

/** `o`: a new one after every read, so what changed is asked again. */
export function useMoneyIn(o: InvoiceOut | null): MoneyInState | null {
  const [state, setState] = useState<{ of: string; is: MoneyInState | null }>({ of: "", is: null });
  useEffect(() => {
    if (!o?.payments.length) return;
    let live = true;
    const look = async (): Promise<void> => {
      let is: MoneyInState | null = null;
      try {
        const apps = await mini.request<{ id?: string; enabled?: boolean }[]>("GET", "/api/v1/apps?context=current");
        if (apps.some((a) => a?.id === SPENDING && a.enabled !== false)) is = await api.call("invoices.spending.state.v1", { id: o.id });
      } catch { /* the list could not be read: nothing is offered */ }
      if (live) setState({ of: o.id, is });
    };
    void look();
    return () => { live = false; };
  }, [o]);
  return o && state.of === o.id ? state.is : null;
}
