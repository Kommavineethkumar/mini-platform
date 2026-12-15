import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

/** The rarer fields of a form, folded under "More options". It opens by itself when one of them holds a value other than
 *  its default (a prefill from the Backlog, a value set on another tab), so nothing set is ever hidden, and it never closes
 *  by itself. */
export function MoreOptions({ hasValue, children }: { hasValue: boolean; children: ComponentChildren }) {
  const [opened, setOpened] = useState(hasValue);
  useEffect(() => { if (hasValue) setOpened(true); }, [hasValue]);
  return <details class="set-disc" open={opened} onToggle={e => setOpened(e.currentTarget.open)}><summary>More options</summary><div class="set-disc-body">{children}</div></details>;
}
