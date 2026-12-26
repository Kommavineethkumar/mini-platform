// An add-on's code runs in the host's QuickJS worker when the person picks one of its rows in __HOST__ (the "handlers" in manifest.json).
// It has no screen of its own, and it can only use what its own manifest declares: __HOST__'s permissions never pass to it.
//
// This one removes the spaces at the ends of lines. Replace `change` with your own idea. __HOST__ puts the text you send back where
// the text it handed you was, as one step the person can undo, and shows `message` if you send one. To change nothing, leave `text` out.
import { defineWorker } from "@mini/sdk/worker";

export type Input = { text?: string; scope?: "selection" | "file"; name?: string; language?: string };
export type Actions = {
  "__NS__.handle.v1": { input: Input; output: { text?: string; message?: string } };
__SURFACE_TYPES__};

const change = (text: string): string => text.replace(/[ \t]+$/gm, "");

export default defineWorker<Actions>({
  async "__NS__.handle.v1"(input, ctx) {
    const before = String(input?.text ?? "");
    const text = change(before);
    if (text === before) return { message: "Nothing to change." };
    const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "calls" });
    await ctx.cap("storage.kv", "set", { key: "calls", value: (cur?.value ?? 0) + 1 });
    ctx.log("changed", before.length - text.length, "characters");
    return { text };
  },
__SURFACE_ACTIONS__});
