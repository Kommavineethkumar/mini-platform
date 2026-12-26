// @vitest-environment happy-dom
// Edit and resend: closing the box does not lose what was changed in it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Conversation } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { answered, button, chat, chatView, labelled, press, run, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const PENCIL = "Edit and resend this message";
const box = () => labelled<HTMLTextAreaElement>("Edit your message", labelled("Edit your message", root));
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "first"), answered("i1", "r1")], { lastRunId: "r1" }), [run("r1")]);
  await v.seed(chat([said("m2", "elsewhere")], { id: "conv_2", title: "Other" }));
  await v.open("conv_1");
  await act(() => render(<Chat c={v.c} />, root));
  return v;
};
const edit = () => act(() => labelled(PENCIL, root).click());

it("has the changed words again after Escape, after Cancel, and after another chat was looked at", async () => {
  const v = await start();
  await edit();
  expect(box().value).toBe("first");
  expect(root.textContent).not.toContain("Your unsent edit is back.");
  await type(box(), "first, with a long change");
  await press(box(), "Escape");
  expect(root.querySelector(".msg-user-edit")).toBeNull();

  await edit();
  expect(box().value).toBe("first, with a long change");
  expect(root.textContent).toContain("Your unsent edit is back.");
  await act(() => button("Cancel", root).click());

  await v.open("conv_2");
  await edit();
  expect(box().value).toBe("elsewhere");
  await v.open("conv_1");
  await edit();
  expect(box().value).toBe("first, with a long change");
});

it("goes back to the sent words when asked, and keeps nothing once the edit was sent", async () => {
  const v = await start();
  await edit();
  await type(box(), "second try");
  await press(box(), "Escape");
  await edit();
  await act(() => button("Undo my edit", root).click());
  expect(box().value).toBe("first");
  expect(document.activeElement).toBe(box());
  expect(root.textContent).not.toContain("Undo my edit");
  await press(box(), "Escape");
  await edit();
  expect(box().value).toBe("first");

  await type(box(), "second try");
  await act(async () => { button("Save & resend", root).click(); });
  await v.idle();
  expect((v.data.get("conv:conv_1") as Conversation).items.flatMap((i) => (i.kind === "user" ? [i.text] : []))).toEqual(["second try"]);
  await edit();
  expect(box().value).toBe("second try");
  expect(root.textContent).not.toContain("Your unsent edit is back.");
});
