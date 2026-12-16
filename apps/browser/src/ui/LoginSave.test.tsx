// @vitest-environment happy-dom
// Offer to save a login: the chip beside the address after a sign-in form is sent, and its question. Nothing reaches Vault until
// the person presses Save; Not now and Never for this site forget the login.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SaveOffer } from "../core/loginSave";

const acceptSave = vi.fn();
const declineSave = vi.fn();
const neverSave = vi.fn();
const offerSaveAgain = vi.fn();
const toast = vi.fn();
vi.mock("../mini", () => ({ mini: { ui: { toast } } }));
const neverSites = signal<string[]>([]);
vi.mock("../loginSave", () => ({ acceptSave, declineSave, neverSave, offerSaveAgain, neverSites }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));

const { LoginSaveChip, LoginSaveNeverRow, LoginSavePanel } = await import("./LoginSave");
const offer: SaveOffer = { tabId: "t1", host: "northwind.example", username: "ava", kind: "save" };

let root: HTMLDivElement;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const find = (name: string) => [...document.body.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === name);
const button = (name: string): HTMLElement => { const b = find(name); if (!b) throw new Error(`no "${name}" button`); return b; };
const panel = (o = offer, onClose = vi.fn()) => act(async () => { render(h(LoginSavePanel, { offer: o, x: 10, y: 10, onClose }), root); });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); for (const f of [acceptSave, declineSave, neverSave, offerSaveAgain, toast]) f.mockReset(); });
afterEach(() => { render(null, root); root.remove(); });

describe("offer to save a login", () => {
  it("the chip says Save login, names the site, and opens the question without touching Vault", async () => {
    const onOpen = vi.fn();
    await act(async () => { render(h(LoginSaveChip, { offer, active: false, onOpen }), root); });
    const chip = root.querySelector<HTMLElement>(".login-save-chip");
    expect(chip?.textContent).toContain("Save login");
    expect(chip?.getAttribute("aria-label") ?? chip?.title).toContain("northwind.example");
    chip?.click();
    expect(onOpen).toHaveBeenCalled();
    expect(acceptSave).not.toHaveBeenCalled();
  });

  it("the chip says Update saved login for a login Vault already holds", async () => {
    await act(async () => { render(h(LoginSaveChip, { offer: { ...offer, kind: "update" }, active: false, onOpen: vi.fn() }), root); });
    expect(root.querySelector(".login-save-chip")?.textContent).toContain("Update saved login");
  });

  it("asks in plain words, with one main button, and never shows a password", async () => {
    await panel();
    expect(document.body.textContent).toContain("Save the login ava for northwind.example to Vault?");
    expect(document.body.querySelector("input")).toBeNull();
    expect(["Save login", "Not now", "Never for this site"].map((n) => !!find(n))).toEqual([true, true, true]);
    expect(document.body.querySelectorAll(".btn.primary, .btn-primary, [data-kind=primary]").length).toBeLessThanOrEqual(1);
  });

  it("Save hands the login to Vault, says what Vault did, and closes", async () => {
    acceptSave.mockResolvedValue("created");
    const onClose = vi.fn();
    await panel(offer, onClose);
    button("Save login").click();
    await settle();
    expect(acceptSave).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Login saved to Vault");
    expect(onClose).toHaveBeenCalled();
  });

  it("says so when Vault changed the password, and when it already had it", async () => {
    for (const [status, words] of [["updated", "Password updated in Vault"], ["unchanged", "Vault already has this login. Nothing changed."]] as const) {
      acceptSave.mockResolvedValue(status);
      await panel({ ...offer, kind: "update" });
      button("Update saved login").click();
      await settle();
      expect(toast).toHaveBeenLastCalledWith(words);
      render(null, root);
    }
  });

  it("says it is waiting for the person's approval while Vault is asked, and takes one press only", async () => {
    let done!: (v: string) => void;
    acceptSave.mockReturnValue(new Promise((r) => { done = r; }));
    await panel();
    button("Save login").click();
    await settle();
    expect(document.body.textContent).toContain("Waiting for your approval…");
    find("Save login")?.click();
    expect(acceptSave).toHaveBeenCalledTimes(1);
    done("created");
    await settle();
  });

  it("shows Vault's refusal in its own words and stays open for another try", async () => {
    acceptSave.mockRejectedValue(new Error("the vault is locked"));
    const onClose = vi.fn();
    await panel(offer, onClose);
    button("Save login").click();
    await settle();
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("the vault is locked");
    expect(onClose).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("Not now forgets the login and closes", async () => {
    const onClose = vi.fn();
    await panel(offer, onClose);
    button("Not now").click();
    expect(declineSave).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    expect(acceptSave).not.toHaveBeenCalled();
  });

  it("Never for this site stops the offers for the site and says where to take that back", async () => {
    neverSave.mockResolvedValue("northwind.example");
    const onClose = vi.fn();
    await panel(offer, onClose);
    button("Never for this site").click();
    await settle();
    expect(neverSave).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Mini will not offer to save logins for northwind.example. Change this in Site information.");
  });

  it("Site information shows the way back only for a site marked never, and Offer again takes it off the list", async () => {
    neverSites.value = [];
    await act(async () => { render(h(LoginSaveNeverRow, { host: "northwind.example" }), root); });
    expect(root.textContent).toBe("");
    await act(async () => { neverSites.value = ["northwind.example"]; });
    expect(root.textContent).toContain("Mini does not offer to save logins for this site.");
    button("Offer again").click();
    expect(offerSaveAgain).toHaveBeenCalledWith("northwind.example");
  });
});
