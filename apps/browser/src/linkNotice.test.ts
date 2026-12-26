// A link from outside Mini that cannot be followed is answered on the shell's own toast (icon, place, timing), with at most one button.
import { expect, it, vi } from "vitest";
import { createLinkNotice } from "./linkNotice";

type Cmd = { name: string; args?: unknown };
function setup() {
  let listener: ((cmd: Cmd) => void) | undefined;
  const toast = vi.fn();
  const notice = createLinkNotice({ toast, on: (fn) => { listener = fn; return () => { listener = undefined; }; } });
  return { notice, toast, press: (label: string) => listener?.({ name: "toast.action", args: { action: label } }) };
}

it("says_the_note_on_the_shell_toast_with_the_one_button", () => {
  const t = setup();
  t.notice.say("That tab is closed.", { label: "Go to my last tab", run: vi.fn() });
  expect(t.toast).toHaveBeenCalledWith("That tab is closed.", "Go to my last tab");
});

it("says_a_note_with_no_next_step_as_a_plain_toast", () => {
  const t = setup();
  t.notice.say("That tab is snoozed.");
  expect(t.toast).toHaveBeenCalledWith("That tab is snoozed.", undefined);
});

it("the_button_runs_its_step_once", () => {
  const t = setup();
  const run = vi.fn();
  t.notice.say("That tab is closed.", { label: "Go to my last tab", run });
  t.press("Go to my last tab");
  t.press("Go to my last tab");
  expect(run).toHaveBeenCalledTimes(1);
});

it("another_button_or_command_does_nothing", () => {
  const t = setup();
  const run = vi.fn();
  t.notice.say("That tab is closed.", { label: "Go to my last tab", run });
  t.press("Undo");
  expect(run).not.toHaveBeenCalled();
});

it("a_newer_note_replaces_the_older_step", () => {
  const t = setup();
  const old = vi.fn();
  t.notice.say("That tab is closed.", { label: "Go to my last tab", run: old });
  t.notice.say("That tab is snoozed.");
  t.press("Go to my last tab");
  expect(old).not.toHaveBeenCalled();
});

it("stop_ends_the_listening", () => {
  const t = setup();
  const run = vi.fn();
  t.notice.say("That tab is closed.", { label: "Go to my last tab", run });
  t.notice.stop();
  t.press("Go to my last tab");
  expect(run).not.toHaveBeenCalled();
});
