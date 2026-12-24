// The Agent's side of a notice in someone's inbox: it goes out behind what was just saved, and one that was dealt with here is
// read there too. docs/design/agent-shared-chats.md
import type { CollabScope } from "@mini/sdk";
import { useEffect } from "preact/hooks";
import type { Person } from "../../core/team/shared";
import { clearTold, type News, tellPerson, YOUNG_MS } from "../../core/team/tell";
import type { Controller } from "../controller";

/** Nobody waits for it: what it is about is saved, and the person finds it in the Agent either way. */
export function tellLater(c: Controller, scope: CollabScope, to: Person, news: News, key: string): void {
  void tellPerson(c.mini.messages, scope, to, news, key).then((told) => {
    if (!told) try { c.mini.ui.toast(`${to.name} wasn't told in their inbox. They see it when they open Agent.`); } catch { /* outside the shell */ }
  });
}

/** Notices about anything but `waiting` are read. A press that uses two things in a row looks once. */
export function useClearTold(c: Controller, scope: CollabScope | undefined, about: "chats" | "questions", names: readonly string[], waiting: readonly string[], ready: boolean): void {
  const held = [...waiting].sort().join(" "), called = [...new Set(names)].sort().join("\n");
  useEffect(() => {
    if (!ready || !scope || !c.mini.messages) return;
    const keys = new Set(held.split(" "));
    let live = true, timer = 0;
    const look = () => void clearTold(c.mini.messages, scope, about, called ? called.split("\n") : [], (key) => keys.has(key)).then((again) => {
      if (live && again) timer = window.setTimeout(look, YOUNG_MS + 2000);
    }).catch(() => {}); // They stay in the inbox, where they can be read by hand.
    timer = window.setTimeout(look, 800);
    return () => { live = false; clearTimeout(timer); };
  }, [c, scope?.key, ready, held, called]);
}

/** Runs once the person is at the screen: a window left open shows things to nobody. */
export function whenHere(then: () => void): () => void {
  const signs = ["focus", "pointermove", "pointerdown", "keydown"] as const;
  const stop = () => { for (const s of signs) window.removeEventListener(s, here); };
  const here = () => { if (document.visibilityState === "hidden") return; stop(); then(); };
  if (document.visibilityState !== "hidden" && document.hasFocus()) then();
  else for (const s of signs) window.addEventListener(s, here);
  return stop;
}
