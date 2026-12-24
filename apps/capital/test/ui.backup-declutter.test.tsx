// @vitest-environment happy-dom
// History & backup keeps Save a backup and Import backup in the bar; the CSV export moves into its More menu.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" } } }));
import { BackupView } from "../src/BackupView";
import type { Row } from "../src/core";

const host = document.body.appendChild(document.createElement("div"));
const hour: Row = { id: "h1", date: "2026-12-15", startTime: "09:00", intention: "Draft", output: "", status: "completed" };
const onToday = vi.fn();
const view = (hours: Row[]) => <BackupView onToday={onToday} hours={hours} call={async () => { throw new Error("Unexpected read"); }} actAll={async () => 1} onTookBack={async () => {}} setError={vi.fn()} />;
const bar = () => [...(host.querySelector(".actions")?.querySelectorAll("button") ?? [])].map(b => b.textContent || b.getAttribute("aria-label"));

afterEach(() => { render(null, host); vi.restoreAllMocks(); });

describe("Capital History & backup, decluttered", () => {
  it("drops Export CSV from the bar", async () => {
    await act(() => render(view([hour]), host));
    expect(bar()).toEqual(["Save a backup", "Import backup", "More"]);
    expect(host.textContent).not.toContain("Export CSV");
  });

  it("exports the hours as CSV from the More menu", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:capital-fixture");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    await act(() => render(view([hour]), host));
    await act(() => { host.querySelector<HTMLButtonElement>('.actions [aria-label="More"]')?.click(); });
    const csv = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Save hours as a spreadsheet (CSV)");
    if (!csv) throw new Error("Expected the CSV export in the More menu");
    await act(() => { csv.click(); });
    expect(names).toEqual(["capital-hours.csv"]);
  });

  it("opens a window to choose the file in, and reads nothing before that", async () => {
    await act(() => render(view([hour]), host));
    expect(host.querySelector('input[type="file"]')).toBeNull();
    await act(() => { [...host.querySelectorAll("button")].find(b => b.textContent === "Import backup")?.click(); });
    expect(document.querySelector('[role="dialog"] input[type="file"]')).not.toBeNull();
  });

  it("says what to do when there are no hours, and draws no empty output line", async () => {
    await act(() => render(view([]), host));
    expect(host.textContent).toContain("No hours yet. Once you plan and finish hours");
    await act(() => { [...host.querySelectorAll("button")].find(b => b.textContent === "Go to Today")?.click(); });
    expect(onToday).toHaveBeenCalledOnce();
    await act(() => render(view([hour]), host));
    expect(host.textContent).not.toContain("No hours yet.");
    expect(host.querySelector("article p")).toBeNull();
    await act(() => render(view([{ ...hour, output: "A plan" }]), host));
    expect(host.querySelector("article p")?.textContent).toBe("A plan");
  });
});
