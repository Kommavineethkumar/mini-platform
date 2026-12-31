// "Make a stack…" (flow TAB-05): name the stack and pick its tabs, then the Browser groups them (state/makeStack.ts). The
// dialog opens from a tab row's menu, with the rows the person Cmd- or Ctrl-clicked already ticked; the name is prefilled and
// selected, so typing replaces it. A toast offers Undo for ten seconds, which takes the stack apart only while it still holds
// exactly the tabs this press put in it (the Browser checks), so it never steps back a later change.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field } from "@mini/kit";
import { announce } from "../../state/announce";
import { entries, sidebarLayoutEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { twinPlaces } from "../../state/twinTabs";
import { toast } from "../../state/store";
import {
  MAKE_STACK_ACTION, MAKE_STACK_MAX, STACK_NAME_MAX, MAKE_STACK_UNDO_MS, UNSTACK_ACTION, clearPicked, cleanStackName, defaultStackName, madeStack, madeWords, makeStackAsk, stackChoices,
  type MakeStackAsk,
} from "../../state/makeStack";
import { sidebarCommand } from "./commands";

let busy = false;

/**
 * Ask the Browser to put `tabs` (the first one leads) in one new stack named `name`. Resolves true when it was made; a refusal
 * is toasted by `sidebarCommand` in the Browser's own words.
 */
export async function makeStack(tabs: readonly SbEntry[], name: string): Promise<boolean> {
  const lead = tabs[0];
  const clean = cleanStackName(name);
  if (!lead || !clean || busy) return false;
  busy = true;
  let made: { groupId: string; ids: string[] } | null = null;
  try {
    made = madeStack(await sidebarCommand(lead, "action", { action: MAKE_STACK_ACTION, with: tabs.slice(1).map((t) => t.id), name: clean }));
  } finally { busy = false; }
  if (!made) { announce("No group was made."); return false; }
  clearPicked();
  const words = madeWords(clean, made.ids.length);
  announce(words);
  const { groupId, ids } = made;
  toast(words, {
    action: "Undo", ttl: MAKE_STACK_UNDO_MS, icon: "layers", undo: true,
    onAction: () => {
      // Asked through a tab of the stack that is still open (the Browser checks the group itself).
      const via = entries.peek().find((e) => e.appId === lead.appId && ids.includes(e.id)) ?? lead;
      void sidebarCommand(via, "action", { action: `${UNSTACK_ACTION}${groupId}`, expect: ids }).then((res) => {
        if (res) announce("The tabs are ungrouped and back where they were.");
      });
    },
  });
  return true;
}

function MakeStackDialog({ ask }: { ask: MakeStackAsk }) {
  const list = sidebarLayoutEntries.value;
  const choices = useMemo(() => stackChoices(list, ask), [list, ask]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(ask.picked));
  const places = useMemo(() => twinPlaces(choices), [choices]);
  const chosen = choices.filter((e) => picked.has(keyOf(e)));
  const suggested = defaultStackName(chosen, list);
  // The name follows the picks until the person types one.
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? suggested;
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Prefilled and selected, so typing replaces the suggestion.
  useEffect(() => { box.current?.querySelector<HTMLInputElement>("input")?.select(); }, []);
  const close = () => { makeStackAsk.value = null; };
  const go = async () => {
    if (!chosen.length) { setErr("Pick at least one tab."); return; }
    if (!cleanStackName(name)) { setErr("Give the group a name."); return; }
    setErr(""); setSending(true);
    const ok = await makeStack(chosen, name);
    setSending(false);
    if (ok) close();
  };
  const flip = (e: SbEntry, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(keyOf(e)); else next.delete(keyOf(e));
    setPicked(next);
  };
  const full = chosen.length >= MAKE_STACK_MAX;
  return (
    <Dialog title="Make a group" sub="Name it and pick its tabs. Pinned, private and grouped tabs stay where they are." width={440} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={sending || !chosen.length} onClick={() => void go()}>{chosen.length > 1 ? `Group ${chosen.length} tabs` : "Make group"}</Button></>}>
      <div ref={box}><Field label="Name" value={name} maxLength={STACK_NAME_MAX} onInput={(v) => { setTyped(v); setErr(""); }} autoFocus onEnter={() => void go()} /></div>
      <fieldset class="mk-stack-tabs" aria-label="Tabs in the group">
        {choices.map((e) => {
          const on = picked.has(keyOf(e));
          return <Checkbox key={keyOf(e)} checked={on} disabled={!on && full} label={e.title} sub={places.get(keyOf(e))} onChange={(v) => flip(e, v)} />;
        })}
      </fieldset>
      {/* There before it has words, so it is said when the last tick turns the other boxes off. */}
      <div role="status" style={{ display: "contents" }}>{full && <div class="mk-stack-note">A group holds {MAKE_STACK_MAX} tabs at most.</div>}</div>
      <ErrorNote error={err} />
    </Dialog>
  );
}

/** Mounted with the window's overlays: the dialog while it is asked for. */
export function MakeStackMount() {
  const ask = makeStackAsk.value;
  return ask ? <MakeStackDialog key={keyOf(ask.anchor)} ask={ask} /> : null;
}
