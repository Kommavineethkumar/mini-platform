// @vitest-environment happy-dom
import type { ComponentChildren, JSX } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FeedbackPanel, type FeedbackProps } from "../src/FeedbackPanel";

const unused = vi.hoisted(() => () => { throw new Error("Unexpected operation in passive Comments focus fixture"); });
const hidden = vi.hoisted(() => ({ current: false }));
vi.mock("@mini/sdk", () => ({
  CollabConflictError: class extends Error {},
  MiniApiError: class extends Error {},
  isCollabPermissionError: unused,
  mini: new Proxy({}, { get: unused }),
}));
vi.mock("@mini/types", () => ({ COLLAB_LIMITS: { roomEntries: 2000 }, botAddress: unused }));
vi.mock("../src/panelHooks", () => ({ useFeedbackRoom: unused }));
vi.mock("../src/ReviewQueue", () => ({ ReviewQueue: unused }));
vi.mock("../src/frameDraft", () => ({
  feedbackDraftKey: unused, frameDraftPrefix: unused, readRemovedFrameDrafts: unused, useFeedbackDraft: unused,
}));
vi.mock("../src/ChangedMark", () => ({ ChangedMark: unused }));

type ButtonProps = { children?: ComponentChildren; onClick?: JSX.MouseEventHandler<HTMLButtonElement>; label?: string; disabled?: boolean };
vi.mock("@mini/kit", () => {
  const Button = ({ children, onClick, label, disabled }: ButtonProps) =>
    <button type="button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;
  return {
    Button, IconButton: Button, useFlip: () => {}, frameHidden: () => hidden.current,
    ErrorNote: ({ error }: { error?: string | null }) => error ? unused() : null,
    EmptyState: ({ title }: { title: string }) => <p>{title}</p>,
    Dialog: unused, Pill: unused, Spinner: unused,
  };
});

let root: HTMLDivElement;
let outside: HTMLButtonElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Outside Comments";
  hidden.current = false;
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  outside.remove();
  vi.restoreAllMocks();
});

const actor = { id: "fixture-author", name: "Fixture author" };
function room() {
  const subscribe = vi.fn(() => () => {});
  return {
    scope: { kind: "workspace", key: "fixture-room", self: actor },
    status: "live", readOnly: false, entries: () => [], get: () => undefined,
    subscribe, update: unused, batch: unused, remove: unused,
  } as unknown as NonNullable<FeedbackProps["room"]>;
}
const view: NonNullable<FeedbackProps["tagBots"]> = {
  on: true, bots: [], status: new Map(), mine: [], mineError: null,
  listMine: unused, add: unused, remove: unused,
};
const addButton = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".fb-bots button"))
  .find(button => button.textContent === "Add a bot");

it.each(["owned", "outside", "replaced room", "leaving", "hidden frame"] as const)(
  "handles Tag a bot switch-off with %s focus context",
  async context => {
    const currentRoom = room();
    const props: FeedbackProps = {
      room: currentRoom, state: { entries: [], arrangement: {}, peers: [], readOnly: false, status: "live" },
      error: null, views: [], focus: null, frameName: () => "", frameExists: () => false,
      framesReady: true, me: actor, composeRequest: 0, onShow: unused, onClose: unused,
    };
    await act(() => render(<FeedbackPanel {...props} tagBots={view} />, root));
    const heading = root.querySelector<HTMLHeadingElement>(".feedback .chat-title");
    const removed = addButton();
    if (!heading || !removed) throw new Error("Missing fixture Comments and Add a bot controls");
    expect(heading.textContent).toBe("Comments");
    removed.focus();
    expect(document.activeElement).toBe(removed);
    if (context === "outside") {
      outside.focus();
      expect(document.activeElement).toBe(outside);
    }
    hidden.current = context === "hidden frame";
    const next = { ...props, room: context === "replaced room" ? room() : currentRoom, leaving: context === "leaving" };
    await act(() => render(<FeedbackPanel {...next} />, root));
    expect(removed.isConnected).toBe(false);
    expect(root.querySelector(".feedback .chat-title")).toBe(heading);
    expect(document.activeElement).toBe(context === "owned" ? heading : context === "outside" ? outside : document.body);
    if (context === "owned" || context === "outside") {
      await act(() => render(<FeedbackPanel {...props} tagBots={view} />, root));
      expect(addButton()).toBeDefined();
      expect(root.querySelector(".fb-bots-add")).toBeNull();
      expect(document.activeElement).toBe(context === "owned" ? heading : outside);
    }
  },
);
