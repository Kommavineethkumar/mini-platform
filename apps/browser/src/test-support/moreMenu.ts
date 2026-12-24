// The Browser's own More menu in tests: "More…" shows the rest, and most of what it shows waits in a named group (the kit's
// menuGroup.tsx). The group opened last is open again next time, so a group is pressed only when it is closed.
import { act } from "preact/test-utils";

const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

/** Open the group that is called `label` in the menu on screen. Says so when it is not there. */
export async function openMenuGroup(label: string): Promise<void> {
  const head = rows().find((r) => r.hasAttribute("aria-expanded") && r.textContent?.trim() === label);
  if (!head) throw new Error(`No group called "${label}" in the menu`);
  if (head.getAttribute("aria-expanded") !== "true") await act(async () => { head.click(); });
}
/** The groups of the menu on screen, by name. */
export const menuGroupNames = (): string[] => rows().filter((r) => r.hasAttribute("aria-expanded")).map((r) => r.textContent?.trim() ?? "");
