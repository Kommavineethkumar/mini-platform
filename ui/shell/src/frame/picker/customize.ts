// The forms that customize the launcher from inside it: an alias for a row, and a command of the person's own.
import { LAUNCHER_ALIAS_MAX, type LauncherChange, type LauncherOwnCommand } from "@mini/types/launcherSettings";
import type { ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import type { Field } from "../../state/schema";
import type { Place } from "./Place";
import { ownSentence } from "./rows";

type Change = (...c: LauncherChange[]) => Promise<string | null>;

export function aliasPlace(it: PaletteItem, alias: string, change: Change, pop: () => void): Place {
  return {
    kind: "form", title: `Alias for ${it.title}`, icon: "tag", submit: "Save",
    note: `A short word, at most ${LAUNCHER_ALIAS_MAX} letters. Typing it puts this row first. Leave it empty to take the alias off.`,
    fields: [{ key: "alias", label: "Alias", type: "string", required: false }], values: { alias },
    done: async ({ alias: a }) => { const no = await change({ do: "alias", row: it.id, alias: typeof a === "string" && a.trim() ? a : null }); if (!no) pop(); return no; },
  };
}

const KINDS = [
  { value: "ask", label: "Ask the agent" },
  { value: "link", label: "Open a link" },
];
const FIELDS: Field[] = [
  { key: "title", label: "Name", type: "string", required: true },
  { key: "do", label: "What it does", type: "enum", required: true, options: KINDS },
  { key: "text", label: "What to ask, or the link to open", type: "string", required: true, multiline: true, description: "Put {input} where what you type next to the command should go." },
  { key: "alias", label: "Alias", type: "string", required: false, description: "A short word that puts it first. You can add one later." },
];

/** An id from the name, free among `taken`. */
export function ownId(title: string, taken: ReadonlySet<string>): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "command";
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  return id;
}

/** Edit a command of several steps: its name, its line, and which steps stay. The steps left keep their order and what they do. */
function stepsPlace(own: Extract<LauncherOwnCommand, { do: "steps" }>, actions: readonly ActionInfo[], change: Change, pop: () => void): Place {
  const key = (i: number) => `step${i + 1}`;
  return {
    kind: "form", title: `Edit ${own.title}`, icon: "edit", submit: "Save",
    note: "Untick a step to take it out. The others stay as they are, in this order.",
    fields: [
      { key: "title", label: "Name", type: "string", required: true },
      { key: "subtitle", label: "Description", type: "string", required: false },
      ...own.steps.map((s, i): Field => ({ key: key(i), label: `Step ${i + 1}`, type: "boolean", required: false, description: ownSentence(s, actions) })),
    ],
    values: { title: own.title, subtitle: own.subtitle ?? "", ...Object.fromEntries(own.steps.map((_, i) => [key(i), true])) },
    done: async (v) => {
      const { do: _, steps, subtitle: _was, ...rest } = own;
      const left = steps.filter((_s, i) => v[key(i)] === true), only = left[0];
      if (!only) return "Keep at least one step, or delete the command from its Actions menu.";
      const subtitle = typeof v.subtitle === "string" ? v.subtitle.trim() : "";
      // One step left is that one thing: a command of several has at least two.
      const no = await change({ do: "command", command: { ...rest, title: String(v.title).trim(), ...(subtitle ? { subtitle } : {}), ...(left.length > 1 ? { do: "steps", steps: left } : only) } });
      if (!no) pop();
      return no;
    },
  };
}

/** Make a command, or edit one. One that runs an action or opens an app keeps what it does: only its name changes here. */
export function commandPlace(own: LauncherOwnCommand | null, all: readonly LauncherOwnCommand[], change: Change, pop: () => void, actions: readonly ActionInfo[] = []): Place {
  if (own?.do === "steps") return stepsPlace(own, actions, change, pop);
  const fixed = own && own.do !== "ask" && own.do !== "link" ? own : null;
  const fields = fixed ? FIELDS.slice(0, 1) : own ? FIELDS.slice(0, 3) : FIELDS;
  return {
    kind: "form", title: own ? `Edit ${own.title}` : "New command", icon: "plus", submit: "Save", fields,
    note: own ? undefined : "It shows in the launcher like any other command. Mini's agent can make commands for you too: just ask it.",
    values: { title: own?.title ?? "", do: own?.do === "link" ? "link" : "ask", text: own?.do === "ask" ? own.prompt : own?.do === "link" ? own.url : "", alias: "" },
    done: async (v) => {
      const title = String(v.title).trim(), text = String(v.text ?? "").trim();
      const keep = own ? { ...(own.subtitle ? { subtitle: own.subtitle } : {}), ...(own.icon ? { icon: own.icon } : {}), ...(own.keywords ? { keywords: own.keywords } : {}) } : {};
      const id = own?.id ?? ownId(title, new Set(all.map((c) => c.id)));
      const url = /^(https?:\/\/|mailto:)/i.test(text) ? text : `https://${text}`;
      const command: LauncherOwnCommand = fixed ? { ...fixed, title } : v.do === "link" ? { ...keep, id, title, do: "link", url } : { ...keep, id, title, do: "ask", prompt: text };
      const alias = typeof v.alias === "string" && v.alias.trim() ? [{ do: "alias" as const, row: `own:${id}`, alias: v.alias }] : [];
      const no = await change({ do: "command", command }, ...alias);
      if (!no) pop();
      return no;
    },
  };
}
