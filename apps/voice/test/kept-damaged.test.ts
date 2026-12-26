// What a person keeps in Voice (corrected names, requests asked often, messages left for a bot): what cannot be read of it stays.
import { expect, it } from "vitest";
import { MESSAGES_KEY, updateMessages, type VoiceMessage } from "../src/core/messages";
import { changeOften, OFTEN_KEY, withOften, withoutOften } from "../src/core/often";
import { changeFixes, FIXES_KEY, withFix, withoutFix } from "../src/core/wordFixes";

const NOT_READ = "could not be read. Nothing was changed";
const box = (key: string, value: unknown) => { const data = new Map<string, unknown>([[key, value]]); return { data, get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => { data.set(k, v); }, delete: async (k: string) => { data.delete(k); } }; };

it("a corrected name that cannot be read stays with the others, and a list that cannot be read is left alone", async () => {
  const odd = { heard: ["Pria"], write: "Priya" }, newer = { v: 2, fixes: [odd] }, store = box(FIXES_KEY, [odd]);
  await changeFixes(store as never, FIXES_KEY, (l) => withFix(l, { from: "Oma", to: "Omar" }));
  expect(store.data.get(FIXES_KEY)).toEqual([{ from: "Oma", to: "Omar" }, odd]);
  await changeFixes(store as never, FIXES_KEY, (l) => withoutFix(l, "Oma"));
  expect(store.data.get(FIXES_KEY)).toEqual([odd]);
  store.data.set(FIXES_KEY, newer);
  await expect(changeFixes(store as never, FIXES_KEY, (l) => withFix(l, { from: "Oma", to: "Omar" }))).rejects.toThrow(NOT_READ);
  expect(store.data.get(FIXES_KEY)).toEqual(newer);
});

it("a request asked often stays in the same way", async () => {
  const odd = { say: "What is next today?", bot: "b1" }, newer = { v: 2, list: ["What is next today?"] }, store = box(OFTEN_KEY, [odd]);
  await changeOften(store as never, (l) => withOften(l, "Read my mail"));
  await changeOften(store as never, (l) => withoutOften(l, "Read my mail"));
  expect(store.data.get(OFTEN_KEY)).toEqual([odd]);
  store.data.set(OFTEN_KEY, newer);
  await expect(changeOften(store as never, (l) => withOften(l, "Read my mail"))).rejects.toThrow(NOT_READ);
  expect(store.data.get(OFTEN_KEY)).toEqual(newer);
});

it("a message that cannot be read stays when another is kept", async () => {
  const odd = { id: "m9", parts: ["Check the build"], at: 5 }, msg = { id: "m1", botId: "b1", who: "Scout", text: "Hello", at: 10, state: "waiting" } as VoiceMessage, store = box(MESSAGES_KEY, [odd]);
  expect(await updateMessages(store, (l) => [...l, msg])).toEqual([msg]);
  expect(store.data.get(MESSAGES_KEY)).toEqual([msg, odd]);
});
