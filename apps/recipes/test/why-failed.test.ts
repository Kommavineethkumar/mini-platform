// Why a routine's last run did not finish, in plain words, and the one step that puts it right.
import { describe, expect, it } from "vitest";
import { fixStep, plainWhy } from "../src/whyFailed";

const inputs = (type: string) => ({ inputs: [{ name: "x", label: "X", type, required: true }] }) as never;

describe("why a run did not finish", () => {
  it("names the app, never the action, and says a closed app was closed", () => {
    expect(plainWhy("Failed: No installed app provides notes.append.v1.")).toBe("Failed: Notes is turned off or not installed.");
    expect(plainWhy("No installed app provides teamboard.task.create.v1 here.")).toBe("Board is turned off or not installed.");
    expect(plainWhy("Failed: Browser did not answer within 30 s. Is its view open?")).toBe("Failed: Browser was not open, so it could not do this.");
    expect(plainWhy("The folder Gone does not exist.")).toBe("The folder Gone does not exist.");
  });

  it("offers the step that fits, and nothing when there is only trying again", () => {
    expect(fixStep({ reason: "No installed app provides notes.append.v1.", action: "notes.append.v1" })).toEqual({ kind: "library", app: "dev.mini.notes", label: "Find Notes in Library" });
    expect(fixStep({ reason: "Browser did not answer within 30 s. Is its view open?", action: "browser.navigate.v1" })).toEqual({ kind: "open", app: "dev.mini.browser", label: "Open Browser" });
    expect(fixStep({ reason: "The folder Gone does not exist.", action: "files.tidy.plan.v1" }, inputs("folder"))).toEqual({ kind: "edit", label: "Choose the folder again" });
    expect(fixStep({ reason: "Note not found.", action: "notes.get.v1" }, inputs("note"))).toEqual({ kind: "edit", label: "Choose the note again" });
    expect(fixStep({ reason: "The folder Gone does not exist.", action: "files.list.v1" }, inputs("text"))).toBeNull();
    expect(fixStep({ reason: "Page not found", action: "browser.read.v1" }, inputs("folder"))).toBeNull();
    expect(fixStep({ reason: "The disk is full" })).toBeNull();
  });

  it("asks the same of the text twice without losing its place", () => {
    for (let i = 0; i < 3; i++) expect(fixStep({ reason: "Browser did not answer within 30 s. Is its view open?", action: "browser.read.v1" })?.kind).toBe("open");
  });
});

describe("a field an app names", () => {
  it("is said without the app's own name for it", () => {
    expect(plainWhy('"id" must be a note id like "n_abc123"')).toBe("Mini can’t find the note this step was given. Choose it again.");
    expect(plainWhy('"id" must be an event\'s id from schedule.events.list.v1.')).toBe("Mini can’t find the event this step was given. Choose it again.");
    expect(plainWhy('"dueDate" must be a date like 2026-12-01.')).toBe("The due date must be a date like 2026-12-01.");
    expect(plainWhy("The note is in Trash.")).toBe("The note is in Trash.");
  });
});
