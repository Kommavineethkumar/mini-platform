// A chat with no model to think with. The empty screen offers the shortest ways to one, and a message can be written and
// sent before there is one: it waits in the box and goes by itself as soon as a model is connected.
//
// The Agent cannot see what Mini finds on this computer, or any key (those are the shell's alone), so each way opens the
// shell's own "Connect a model" sheet over this chat (`settings {section: "models", connect}`; an older shell opens
// Settings › Models). The host then says `models.changed`, the controller reads the models, and the screen changes itself.
import { Button, Icon } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { openView } from "./common";
import type { Controller } from "./controller";

export const OLLAMA_URL = "https://ollama.com/download";

/** Open the "Connect a model" sheet, leading with what is on this computer or with a key. */
export const connectModel = (c: Controller, first: "found" | "key" = "found") =>
  openView(c, { app: "core", view: "settings", params: { section: "models", row: "add-provider", connect: first } });

/** The empty screen of a chat with no model. */
export function NoModels({ c }: { c: Controller }) {
  const ways = [
    { id: "found", icon: "cpu", title: "Use what is on this computer", sub: "Mini looks for Claude Code, Codex, Ollama and others.", label: "Look now", onClick: () => connectModel(c, "found") },
    { id: "key", icon: "key", title: "Use an API key", sub: "A code you copy from an AI service you have an account with. It stays in Mini's vault.", label: "Add a key", onClick: () => connectModel(c, "key") },
    { id: "free", icon: "download", title: "Get a free one", sub: "Ollama is a free app that runs models on your own computer.", label: "Get Ollama", onClick: () => openView(c, { app: "dev.mini.browser", view: "main", params: { url: OLLAMA_URL } }) },
  ];
  return (
    <section class="ag-nomodel" aria-labelledby="ag-nomodel-h">
      <h2 id="ag-nomodel-h">Connect a model to start</h2>
      <p class="muted">A model is what the agent thinks with. Write your message below now if you like: it waits for one.</p>
      <ul>
        {ways.map((w, i) => (
          <li key={w.id} data-way={w.id}>
            <span class="ag-nomodel-icon" aria-hidden="true"><Icon name={w.icon} size={16} /></span>
            <span class="ag-nomodel-text"><b>{w.title}</b><span class="muted">{w.sub}</span></span>
            <Button kind={i === 0 ? "primary" : ""} onClick={w.onClick}>{w.label}</Button>
          </li>
        ))}
      </ul>
      <p class="muted ag-nomodel-rest">Notes, Files, the Browser and your other apps work without one.</p>
    </section>
  );
}

/**
 * The message the person sent while there was no model: held for this box until one is there, then sent as if they had pressed
 * Send then. It is for the words as they were: any change to them (`edit`) takes the hold away, and so does leaving the chat.
 */
export function useHeldMessage({ edit, ready, send }: { edit: number; ready: boolean; send: () => void }) {
  const [heldAt, setHeldAt] = useState<number>();
  const held = heldAt !== undefined && heldAt === edit;
  useEffect(() => {
    if (!held || !ready) return;
    setHeldAt(undefined);
    send();
  }, [held, ready]);
  return { held, hold: (at: number) => setHeldAt(at), drop: () => setHeldAt(undefined) };
}

export function HeldMessage({ c, onDrop }: { c: Controller; onDrop: () => void }) {
  return (
    <div class="ag-held" role="status">
      <Icon name="clock" size={14} />
      <span>Waiting for a model. This goes as soon as one is connected.</span>
      <div class="ag-held-acts">
        <Button size="sm" kind="ghost" onClick={() => connectModel(c)}>Connect a model</Button>
        <Button size="sm" kind="ghost" onClick={onDrop}>Don't send</Button>
      </div>
    </div>
  );
}
