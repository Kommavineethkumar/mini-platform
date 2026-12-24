// What wrote a task or a comment for its person. One of Mini's own apps is named the way people know it ("from Canvas"), never
// by its id, and does not look like an agent: the person pressed the button there. Anything else is an agent, and says so.
import { Pill } from "@mini/kit";

const APPS: Readonly<Record<string, string>> = {
  browser: "Browser", builder: "Builder", canvas: "Canvas", capital: "Capital", checkin: "Check-ins", creative: "Creative", dashboard: "Dashboard", editor: "Editor",
  files: "Files", focus: "Focus", notes: "Notes", portal: "Portal", reader: "Reader", recipes: "Recipes", schedule: "Schedule", terminal: "Terminal", voice: "Voice",
};
const OWN = /^dev\.mini\.([a-z-]+)$/;

/** `null`: Board itself wrote it, which goes without saying. */
export function viaWords(via: string): { text: string; agent: boolean } | null {
  const own = OWN.exec(via)?.[1];
  if (own === "teamboard") return null;
  if (own === "agent") return { text: "via Agent", agent: true };
  if (own && Object.hasOwn(APPS, own)) return { text: `from ${APPS[own]}`, agent: false };
  return { text: `via ${via}`, agent: true };
}
export function ViaPill({ via }: { via: string | null | undefined }) {
  const words = via ? viaWords(via) : null;
  if (!words) return null;
  return words.agent ? <Pill kind="agent" icon="agent">{words.text}</Pill> : <span class="muted">{words.text}</span>;
}
