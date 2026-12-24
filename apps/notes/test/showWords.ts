// A note someone may only read opens laid out (App.tsx, `toRead`). Its own words, in the box, are one press away: tests that look
// at the box itself press it first.
import { act } from "preact/test-utils";

export async function showWords(host: ParentNode): Promise<void> {
  const write = [...host.querySelectorAll<HTMLElement>('[aria-label="Editor mode"] button')].find((b) => b.textContent === "Write");
  if (!write) throw new Error("no way to the note's own words");
  await act(async () => { write.click(); });
}
