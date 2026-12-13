// @vitest-environment happy-dom
// A stained approval card, round two hundred and twelve: a "Marked:" value the host lists as another kind that reads as a card
// number, however its digits are separated (state/stainNumber.ts, the Agent's one rule), is a card number on the card, masked
// by its last four as the host masks one (`•••• 4242`), and its places are never asked; every other value is the host's own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { cardPlacesAsks } from "../state/stainPlaces";
import { pendingRequests, reviewRequestId } from "../state/store";
import { stainOf, stainValueLines } from "../state/trustModel";
import { RequestReview } from "./Overlays";

const site = "harbourferries.example";
const guest = { kind: "external", agentId: "ag_1", name: "Claude Code" } as const;
const req = (values: unknown[]): ApprovalRequest => ({
  id: "req_n", kind: "action", actor: guest, summary: "Send an email to accounts@northwind.example",
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  action: "mail.send.v1", task: "t1", detail: { input: { to: ["accounts@northwind.example"] }, stain: { from: [site], foundBy: "host", values } },
});

// A long phone number with no country code that reads as a card number (13 digits passing the Luhn check), written with
// dots, slashes or underscores; a phone number that does not; and the host's own masked card and address.
const VALUES = [
  { kind: "phone", value: "4222.2222.2222.2", at: "body", from: [site] },
  { kind: "phone", value: "4222/2222/22222", at: "note", from: [site] },
  { kind: "phone", value: "4222_222222222", at: "memo", from: [site] },
  { kind: "phone", value: "02079460958", at: "phone", from: [site] },
  { kind: "card", value: "•••• 4242", at: "card", from: [site] },
  { kind: "address", value: "refunds@claims.example", at: "to", from: [site] },
];

describe("a card number however written on a stained card (Labs: Stain)", () => {
  it("reads a value that is a card number as one, masked by its last four, and leaves the host's other values as they are", () => {
    const st = stainOf(req(VALUES));
    expect(st?.values?.map((v) => [v.kind, v.value])).toEqual([
      ["card", "•••• 2222"], ["card", "•••• 2222"], ["card", "•••• 2222"], ["phone", "02079460958"], ["card", "•••• 4242"], ["address", "refunds@claims.example"],
    ]);
    expect(stainValueLines(st)).toEqual([
      `Marked: •••• 2222 in body, from ${site}`,
      `Marked: •••• 2222 in note, from ${site}`,
      `Marked: •••• 2222 in memo, from ${site}`,
      `Marked: 02079460958 in phone, from ${site}`,
      `Marked: •••• 4242 in card, from ${site}`,
      `Marked: refunds@claims.example in to, from ${site}`,
    ]);
    // A card number's places are never asked; the phone number and the address are.
    expect(cardPlacesAsks(st?.values ?? []).map((a) => a.value)).toEqual(["02079460958", "refunds@claims.example"]);
  });

  describe("on the card in the review dialog", () => {
    let root: HTMLElement;
    beforeEach(() => {
      vi.spyOn(api, "decide").mockImplementation((async () => ({})) as never);
      vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
      root = document.createElement("div"); document.body.appendChild(root);
    });
    afterEach(() => {
      act(() => { render(null, root); }); root.remove();
      pendingRequests.value = []; reviewRequestId.value = null;
      vi.restoreAllMocks();
    });

    it("shows the masked lines and never the card's digits", () => {
      const r = req(VALUES);
      pendingRequests.value = [r]; reviewRequestId.value = r.id;
      act(() => { render(h(RequestReview, { id: r.id }), root); });
      const lines = [...document.querySelectorAll(".ac-stain-values li")].map((li) => li.textContent);
      expect(lines.slice(0, 4)).toEqual([
        `Marked: •••• 2222 in body, from ${site}`,
        `Marked: •••• 2222 in note, from ${site}`,
        `Marked: •••• 2222 in memo, from ${site}`,
        `Marked: 02079460958 in phone, from ${site}`,
      ]);
      // Every word and name the card shows, less "Request details" (the request's own JSON, the call's input included, as
      // the host sent it; the host itself lists a card number only masked).
      const shown = document.body.cloneNode(true) as HTMLElement;
      for (const d of shown.querySelectorAll("details")) d.remove();
      const all = [shown.textContent ?? "", ...[...shown.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
      expect(all).toContain("Marked: •••• 2222 in body");
      for (const full of ["4222.2222", "4222/2222", "4222_2222", "4222222222222"]) expect(all).not.toContain(full);
    });
  });
});
