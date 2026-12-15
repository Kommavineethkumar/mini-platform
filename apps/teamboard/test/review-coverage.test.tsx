// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ReviewCoverage } from "../src/ReviewCoverage";
import { coveragePending, type CoverageReceiptStore } from "../src/coveragePending";
import { MiniApiError, type Kv } from "@mini/sdk";
import { coverageHostFixture } from "./coverage-host-fixture";
import { boardApi, type CoverageOffer, type PortalClient, type TaskReview } from "../src/portal";

const root = document.createElement("div");
document.body.append(root);
const revision = "a".repeat(64);
const task = { id:"task", projectId:"proj", column:"review", title:"Stale title", notes:"Stale notes" } as TaskReview["task"];
const saved: TaskReview = { task: { ...task, title:"Exact saved title", notes:"Exact saved notes" }, reviewedRevision: revision };
const offer: CoverageOffer = { id:"offer", taskId:task.id, offeredBy:"lead", offeredTo:"backup", workflowRevision:"rule",
  expiresAt:Date.now()+10_000, status:"offered" };

function mount(client: PortalClient, meId = "backup", reviewed = task, workflow = "rule", sender?: {
  reviewer: string; people: Array<{id:string; name:string; email:string; role:string}>;
}, storage?: CoverageReceiptStore, enabled = true, writable = true, target = root) {
  const api = boardApi(client, { account:meId, workspace:"work", project:"proj" });
  return act(async () => render(<ReviewCoverage key={meId} task={reviewed} meId={meId} workflow={workflow} reviewColumn="review"
    people={sender?.people ?? []} defaultReviewer={sender?.reviewer} controls={api.reviewCoverage} readTask={api.readTaskReview}
    receiptStore={storage} enabled={enabled} writable={writable}/>, target));
}

const find = (word: string, target = root) =>
  [...target.querySelectorAll("button")].find(b => b.textContent?.trim() === word);
async function click(word: string, target = root) {
  await vi.waitFor(() => expect(find(word, target)?.disabled).toBe(false));
  await act(async () => { find(word, target)?.click(); });
}
afterEach(() => render(null, root));

it("lets the sender check whether a teammate accepted an outstanding offer", async () => {
  const request = vi.fn(async (method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected write");
    if (path.endsWith("/review-coverage")) return { reviewCoverage:2, offer };
    if (path.endsWith("/offer")) return { offer:{ ...offer, status:"accepted" } };
    throw new Error("Unexpected path");
  });
  await mount({ request:request as PortalClient["request"] }, "lead", task, "rule", {
    reviewer:"lead", people:[{ id:"backup", name:"Backup teammate", email:"backup@fixture.test", role:"member" }],
  });
  await vi.waitFor(() => expect(root.textContent).toContain("Waiting for Backup teammate to accept this review."));
  const check = find("Check review offer");
  expect(check?.disabled).toBe(false);
  await act(async () => { check?.click(); check?.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Backup teammate accepted coverage for this review."));
  expect(request.mock.calls).toEqual([
    ["GET", "/tasks/task/review-coverage"],
    ["GET", "/tasks/task/review-coverage/offer"],
  ]);
});

it("shows the exact completed coverage to the offer author without re-offering", async () => {
  const route = "/tasks/task/review-coverage";
  const accepted = "Backup teammate accepted coverage for this review.";
  const completed = "This review has been completed.";
  const lead = { reviewer: "lead", people: [{ id: "backup", name: "Backup teammate", email: "backup@fixture.test", role: "member" }] };
  let stored: CoverageOffer = { ...offer, status: "accepted" };
  let firstCheck = true, freshReview = false;
  let answer!: (reply: { offer: CoverageOffer }) => void;
  const held = new Promise<{ offer: CoverageOffer }>(resolve => { answer = resolve; });
  const request = vi.fn(async (method: string, path: string) => {
    if (method === "GET" && path === route) return { reviewCoverage: 2, offer: freshReview ? null : stored };
    if (method !== "GET" || path !== `${route}/offer`) throw new Error("Unexpected request; status checks and fixture mounts are read-only");
    if (firstCheck) { firstCheck = false; return held; }
    return { offer: stored };
  });
  const storage: CoverageReceiptStore = { read: vi.fn().mockResolvedValue(undefined), save: vi.fn(), clear: vi.fn() };
  const client = { request: request as PortalClient["request"] };
  try {
    await mount(client, "lead", task, "rule", lead, storage);
    await vi.waitFor(() => expect(root.textContent).toContain(accepted));
    stored = { ...stored, status: "completed" }; // The backup closes the exact held coverage on Portal; the lead's task still paints Review.
    const check = find("Check review offer");
    await act(() => { check?.click(); check?.click(); });
    expect(request.mock.calls).toEqual([["GET", route], ["GET", `${route}/offer`]]);
    expect(root.textContent).toContain(accepted);
    await act(async () => { answer({ offer: { ...stored, id: "neighbor-offer" } }); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check this offer."));
    expect(root.textContent).toContain(accepted);
    expect(root.textContent).not.toContain(completed);

    await click("Check review offer");
    await vi.waitFor(() => expect(find("Check review offer")).toBeUndefined());
    expect.soft(root.textContent?.includes(completed), "the sender must see the exact completion instead of a fresh offer picker").toBe(true);
    expect.soft(root.querySelector("select") === null, "a completed review must not show a replacement offer picker in the stale visit").toBe(true);
    expect(root.textContent).not.toContain(accepted);
    expect(find("Withdraw offer")).toBeUndefined();
    expect(find("Preview review offer")).toBeUndefined();
    expect(find("Send review offer")).toBeUndefined();

    await act(() => render(null, root));
    freshReview = true;
    await mount(client, "lead", task, "rule", lead, storage);
    await vi.waitFor(() => expect(root.querySelector("select")?.disabled).toBe(false));
    expect(root.textContent).not.toContain(completed);
    expect(request.mock.calls).toEqual([["GET", route], ["GET", `${route}/offer`], ["GET", `${route}/offer`], ["GET", route]]);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.clear).not.toHaveBeenCalled();
  } finally { answer({ offer: stored }); }
});

it.each([
  ["withdrawn", "The review offer was withdrawn."],
  ["expired", "This review offer expired."],
  ["invalidated", "This review offer is no longer valid. Reopen the current task before offering coverage again."],
] as const)("lets the accepted offer's author check if it is now %s", async (terminal, label) => {
  const route = "/tasks/task/review-coverage";
  const accepted = "Backup teammate accepted coverage for this review.";
  let refuse!: (error: Error) => void;
  const held = new Promise<never>((_, reject) => { refuse = reject; });
  let status: CoverageOffer["status"] | "held" = "held";
  let replyOfferId = offer.id;
  const request = vi.fn(async (method: string, path: string) => {
    if (method !== "GET") throw new Error("The check must not send or change an offer");
    if (path === route) return { reviewCoverage: 2, offer: { ...offer, status: "accepted" } };
    if (path !== `${route}/offer`) throw new Error("Unexpected route");
    return status === "held" ? held : { offer: { ...offer, id: replyOfferId, status } };
  });
  const storage: CoverageReceiptStore = { read: vi.fn().mockResolvedValue(undefined), save: vi.fn(), clear: vi.fn() };
  await mount({ request: request as PortalClient["request"] }, "lead", task, "rule", {
    reviewer: "lead", people: [{ id: "backup", name: "Backup teammate", email: "backup@fixture.test", role: "member" }],
  }, storage);
  await vi.waitFor(() => expect(root.textContent).toContain(accepted));
  expect(request.mock.calls).toEqual([["GET", route]]);
  const check = find("Check review offer");
  expect(check?.disabled, "the author can check the accepted offer without reopening").toBe(false);
  await act(() => { check?.click(); check?.click(); });
  expect(request.mock.calls).toEqual([["GET", route], ["GET", `${route}/offer`]]);
  expect(find("Check review offer")?.disabled).toBe(true);
  expect(root.textContent).toContain(accepted);

  await act(() => refuse(new Error("Temporary read refusal")));
  await vi.waitFor(() => expect(root.textContent).toContain("Could not check this offer."));
  expect(root.textContent).toContain(accepted);

  for (const earlier of ["offered", "declined"] as const) {
    status = earlier;
    await click("Check review offer");
    await vi.waitFor(() => expect(find("Check review offer")?.disabled).toBe(false));
    expect(root.textContent).toContain(accepted);
    expect(root.textContent).not.toContain(earlier === "offered" ? "Waiting for Backup teammate" : "Backup teammate declined");
  }

  status = terminal;
  if (terminal === "invalidated") {
    replyOfferId = "different-offer";
    await click("Check review offer");
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check this offer."));
    expect(root.textContent).toContain(accepted);
    expect(root.textContent).not.toContain(label);
    replyOfferId = offer.id;
  }
  await click("Check review offer");
  await vi.waitFor(() => expect(find("Check review offer")).toBeUndefined());
  expect.soft(root.textContent).toContain(label);
  if (terminal === "invalidated") {
    expect.soft(root.querySelector("select")).toBeNull();
    expect(root.textContent).not.toContain("Backup teammate");
    expect(root.textContent).not.toContain("accepted coverage");
    expect(find("Preview review offer")).toBeUndefined();
    expect(find("Send review offer")).toBeUndefined();
  } else {
    expect(root.querySelector("select")).not.toBeNull();
  }
  expect(root.textContent).not.toContain(accepted);
  expect(root.textContent).not.toContain("Could not check this offer.");
  expect(find("Withdraw offer")).toBeUndefined();
  expect(find("Check review offer")).toBeUndefined();
  expect(request.mock.calls).toEqual([["GET", route], ...Array.from({ length: terminal === "invalidated" ? 5 : 4 }, () => ["GET", `${route}/offer`])]);
  expect(storage.save).not.toHaveBeenCalled();
  expect(storage.clear).not.toHaveBeenCalled();

  if (terminal === "invalidated") {
    await act(() => render(null, root));
    const fresh = vi.fn().mockResolvedValue({ reviewCoverage: 2, offer: null });
    await mount({ request: fresh }, "lead", task, "new-rule", {
      reviewer: "lead", people: [{ id: "backup", name: "Backup teammate", email: "backup@fixture.test", role: "member" }],
    }, storage);
    await vi.waitFor(() => expect(root.querySelector("select")?.disabled).toBe(false));
    expect(root.textContent).not.toContain(label);
    expect(fresh.mock.calls).toEqual([["GET", route]]);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.clear).not.toHaveBeenCalled();
  }
});

it.each([true, false])("shows an exact decline to the sender with writable=%s", async writable => {
  const request = vi.fn(async (method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected write");
    if (path.endsWith("/review-coverage")) return { reviewCoverage:2, offer };
    if (path.endsWith("/offer")) return { offer:{ ...offer, status:"declined" } };
    throw new Error("Unexpected path");
  });
  const storage: CoverageReceiptStore = { read: vi.fn().mockResolvedValue(undefined), save: vi.fn(), clear: vi.fn() };
  await mount({ request:request as PortalClient["request"] }, "lead", task, "rule", {
    reviewer:"lead", people:[{ id:"backup", name:"Backup teammate", email:"backup@fixture.test", role:"member" }],
  }, storage, true, writable);
  await vi.waitFor(() => expect(root.textContent).toContain("Waiting for Backup teammate to accept this review."));
  await click("Check review offer");
  await vi.waitFor(() => expect(root.textContent).toContain("Backup teammate declined this review offer."));
  expect(root.textContent).not.toMatch(/Waiting for|accepted coverage/);
  expect(root.querySelector("select")?.disabled).toBe(!writable);
  expect(storage.save).not.toHaveBeenCalled();
  expect(storage.clear).not.toHaveBeenCalled();
  expect(request.mock.calls).toEqual([
    ["GET", "/tasks/task/review-coverage"],
    ["GET", "/tasks/task/review-coverage/offer"],
  ]);
});

it("does not show another teammate's declined offer to a viewer outside the exact offer audience", async () => {
  const request = vi.fn().mockResolvedValue({ reviewCoverage:2, offer:{ ...offer, status:"declined" } });
  await mount({ request }, "unrelated", task, "rule");
  expect(root.textContent).not.toContain("declined");
  expect(find("Check review offer")).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(1);
});

it("opens a fresh exact task, sends one acceptance, and recovers a lost response by reading its exact offer", async () => {
  let accepted = false;
  const request = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (path.endsWith("/review-coverage")) return { reviewCoverage:2, offer };
    if (method === "GET" && path.endsWith("/offer")) return { offer:{...offer, status:accepted ? "accepted" : "offered"} };
    if (path.endsWith("/accept")) {
      expect(body).toEqual({ reviewedTaskRevision:revision });
      accepted = true;
      throw new Error("Confirmation lost");
    }
    return saved;
  });
  await mount({request:request as PortalClient["request"]});
  expect(find("Accept review")).toBeUndefined();
  await click("Open review offer");
  await vi.waitFor(() => expect(root.textContent).toContain(saved.task.notes));
  expect(root.textContent).not.toContain(task.notes);
  await click("Accept review");
  await vi.waitFor(() => expect(root.textContent).toContain("Could not confirm the decision"));
  expect(find("Accept review")).toBeUndefined();
  await click("Check review offer");
  await vi.waitFor(() => expect(root.textContent).toContain("You accepted this review"));
  expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
});

it.each([
  ["withdrawn", "This review offer was withdrawn."],
  ["expired", "This review offer expired."],
] as const)("lets an accepted backup verify that the exact offer is now %s without reopening or acting again", async (status, label) => {
  const route = "/tasks/task/review-coverage";
  const accepted = "You accepted this review. The task is still in Review.";
  let loseReply: ((error: Error) => void) | undefined;
  let outcome: "held" | "earlier" | "confirmed" = "held";
  const request = vi.fn(async (method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected mutation");
    if (path === route) return { reviewCoverage: 2, offer: {...offer, status: "accepted"} };
    if (path !== `${route}/offer`) throw new Error("Unexpected route");
    if (outcome === "held") return new Promise((_, reject) => { loseReply = reject; });
    return { offer: {...offer, status: outcome === "earlier" ? "offered" : status} };
  });
  const storage: CoverageReceiptStore = {read: vi.fn().mockResolvedValue(undefined), save: vi.fn(), clear: vi.fn()};
  await mount({request: request as PortalClient["request"]}, "backup", task, "rule", undefined, storage);
  await vi.waitFor(() => expect(root.textContent).toContain(accepted));
  expect(request.mock.calls).toEqual([["GET", route]]);

  const check = find("Check review offer");
  expect(check?.disabled, "an accepted backup can recheck without reopening").toBe(false);
  await act(() => { check?.click(); check?.click(); });
  await vi.waitFor(() => expect(loseReply).toBeTypeOf("function"));
  expect(find("Check review offer")?.disabled).toBe(true);
  expect(root.textContent).toContain(accepted);
  expect(request.mock.calls).toEqual([["GET", route], ["GET", `${route}/offer`]]);
  await act(() => loseReply?.(new Error("Temporary disconnect")));
  await vi.waitFor(() => expect(root.textContent).toContain("Could not check this offer."));
  expect(root.textContent).toContain(accepted);

  outcome = "earlier";
  await click("Check review offer");
  await vi.waitFor(() => expect(find("Check review offer")?.disabled).toBe(false));
  expect(root.textContent).toContain(accepted);
  expect(root.textContent).toContain("Could not check this offer.");
  for (const name of ["Open review offer", "Accept review", "Decline review", "Withdraw offer"]) expect(find(name)).toBeUndefined();

  outcome = "confirmed";
  await click("Check review offer");
  await vi.waitFor(() => expect(root.textContent).toContain(label));
  expect(root.textContent).not.toContain(accepted);
  expect(root.textContent).not.toContain("Could not check this offer.");
  expect(find("Check review offer")).toBeUndefined();
  for (const name of ["Open review offer", "Accept review", "Decline review", "Withdraw offer"]) expect(find(name)).toBeUndefined();
  expect(request.mock.calls).toEqual([["GET", route], ...Array.from({length: 3}, () => ["GET", `${route}/offer`])]);
  expect(storage.save).not.toHaveBeenCalled();
  expect(storage.clear).not.toHaveBeenCalled();
});

it("recovers a committed backup acceptance after only the recipient reopens, without accepting again", async () => {
  const decoy: TaskReview = { task:{ ...saved.task, id:"same-title-task", notes:"Other task notes" }, reviewedRevision:"b".repeat(64) };
  const tasks = new Map([saved, decoy].map(row => [row.task.id, row]));
  const decoyOffer: CoverageOffer = { ...offer, id:"other-offer", taskId:decoy.task.id };
  const offers = new Map([[decoy.task.id, decoyOffer]]);
  const coveragePath = `/tasks/${saved.task.id}/review-coverage`;
  const writes: Array<{ actor:string; method:string; path:string; body:unknown }> = [];
  const clientFor = (actor: "lead" | "backup") => {
    const request = vi.fn(async (method: string, path: string, body?: unknown) => {
      if (method !== "GET") writes.push({ actor, method, path, body });
      const [, section, taskId, resource, offerId] = path.split("/");
      const row = tasks.get(taskId);
      if (section !== "tasks" || !row) throw new Error("Unexpected task in fixture");
      const current = offers.get(taskId);
      if (method === "GET" && path === `/tasks/${taskId}`) return row;
      if (method === "GET" && resource === "review-coverage") {
        if (!offerId) return { reviewCoverage:2, offer:current ?? null };
        if (offerId === current?.id) return { offer:current };
      }
      if (actor === "lead" && method === "POST" && path === coveragePath && !current) {
        offers.set(taskId, offer);
        return { offer };
      }
      if (actor === "backup" && method === "POST" && current?.status === "offered"
        && path === `${coveragePath}/${current.id}/accept`) {
        offers.set(taskId, { ...current, status:"accepted" });
        throw new Error("The acceptance was committed, but its reply was lost");
      }
      throw new Error(`Unexpected fixture request: ${method} ${path}`);
    });
    return { request, client:{ request:request as PortalClient["request"] } };
  };
  const lead = clientFor("lead"), backup = clientFor("backup");
  const firstVisit = document.createElement("div");
  const reopened = document.createElement("div");
  document.body.append(firstVisit, reopened);
  try {
    await mount(lead.client, "lead", saved.task, "rule", { reviewer:"lead", people:[
      { id:"backup", name:"Backup teammate", email:"backup@fixture.test", role:"member" },
    ] }, receiptDevice().scope("lead"));
    await choose("backup");
    await click("Preview review offer");
    expect(root.querySelector('[aria-label="Saved task preview"]')?.textContent).toContain(saved.task.notes);
    await click("Send review offer");
    await vi.waitFor(() => expect(root.textContent).toContain("Waiting for Backup teammate to accept this review."));

    await mount(backup.client, "backup", saved.task, "rule", undefined, undefined, true, true, firstVisit);
    await click("Open review offer", firstVisit);
    await vi.waitFor(() => expect(firstVisit.querySelector('[aria-label="Saved task preview"]')?.textContent).toContain(saved.task.notes));
    expect(firstVisit.textContent).not.toContain(decoy.task.notes);
    await click("Accept review", firstVisit);
    await vi.waitFor(() => expect(firstVisit.textContent).toContain("Could not confirm the decision"));
    expect(firstVisit.textContent).not.toContain("You accepted");
    expect(find("Accept review", firstVisit)).toBeUndefined();
    await act(async () => render(null, firstVisit));
    firstVisit.remove();

    // A new renderer and client share only the fake Portal state, not recipient device state.
    const freshBackup = clientFor("backup");
    await mount(freshBackup.client, "backup", saved.task, "rule", undefined, undefined, true, true, reopened);
    await vi.waitFor(() => expect(reopened.textContent).toContain("You accepted this review. The task is still in Review."));
    expect([...reopened.querySelectorAll("button")].map(button => button.textContent?.trim())).toEqual(["Check review offer"]);
    expect(freshBackup.request.mock.calls).toEqual([["GET", coveragePath]]);

    expect(root.textContent).toContain("Waiting for Backup teammate");
    await click("Check review offer");
    await vi.waitFor(() => expect(root.textContent).toContain("Backup teammate accepted coverage for this review."));

    // Opening a different saved task with the identical title still shows its own pending offer.
    await mount(freshBackup.client, "backup", decoy.task, "rule", undefined, undefined, true, true, reopened);
    await vi.waitFor(() => expect(find("Open review offer", reopened)?.disabled).toBe(false));
    expect(reopened.textContent).not.toContain("You accepted");
    expect(freshBackup.request.mock.calls.at(-1)).toEqual(["GET", `/tasks/${decoy.task.id}/review-coverage`]);
    expect(offers.get(decoy.task.id)).toEqual(decoyOffer);
    expect(tasks.get(task.id)?.task.column).toBe("review");
    expect(writes).toEqual([
      { actor:"lead", method:"POST", path:coveragePath, body:{
        toUserId:"backup", workflowRevision:"rule", reviewedTaskRevision:revision, requestId:expect.any(String),
      } },
      { actor:"backup", method:"POST", path:`${coveragePath}/${offer.id}/accept`, body:{ reviewedTaskRevision:revision } },
    ]);
  } finally {
    await act(async () => {
      render(null, firstVisit);
      render(null, reopened);
    });
    firstVisit.remove();
    reopened.remove();
  }
});

it("stays quiet on legacy Portal and ignores a result for an account that left", async () => {
  await mount({ request:vi.fn().mockResolvedValue({ reviewCoverage:1, offer }) });
  expect(root.textContent).toBe("");
  let finish: ((value: unknown) => void) | undefined;
  const old = new Promise(resolve => { finish = resolve; });
  const input = { request:vi.fn().mockReturnValue(old) };
  await mount(input);
  await mount({ request:vi.fn().mockResolvedValue({ reviewCoverage:2, offer }) }, "different");
  await act(async () => { finish?.({ reviewCoverage:2, offer }); });
  expect(find("Open review offer")).toBeUndefined();
  expect(root.textContent).toBe("");
});

it("declines only the displayed offer and never accepts an incorrectly scoped task read", async () => {
  const request = vi.fn(async (_method: string, path: string, body?: unknown) => {
    if (path.endsWith("/review-coverage")) return { reviewCoverage:2, offer };
    if (path.endsWith("/decision")) {
      expect(body).toEqual({ decision:"decline" });
      return { offer:{...offer, status:"declined"} };
    }
    if (path.endsWith("/offer")) return { offer };
    return { ...saved, task:{ ...saved.task, id:"other-task" } };
  });
  await mount({request:request as PortalClient["request"]});
  await click("Open review offer");
  expect(find("Accept review")).toBeUndefined();
  await vi.waitFor(() => expect(root.textContent).toContain("could not confirm the saved task"));
  await click("Decline review");
  await vi.waitFor(() => expect(root.textContent).toContain("You declined this review"));
  expect(request.mock.calls.filter(([method]) => method === "POST").map(([, path]) => path)).toEqual(["/tasks/task/review-coverage/offer/decision"]);
});

async function choose(id: string) {
  await vi.waitFor(() => expect(root.querySelector("select")?.disabled).toBe(false));
  await act(async () => {
    const select = root.querySelector("select");
    if (!select) throw new Error("No teammate picker");
    select.value = id;
    select.dispatchEvent(new Event("change", { bubbles:true }));
  });
}

it("pins the chosen teammate and checks an uncertain send without offering another", async () => {
  let current: CoverageOffer | null = null;
  let sentId = "";
  const request = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (method === "GET" && path.endsWith("/review-coverage")) return { reviewCoverage:2, offer:current };
    if (method === "POST" && path.endsWith("/review-coverage")) {
      expect(body).toEqual({ toUserId:"backup", requestId:expect.any(String), workflowRevision:"rule", reviewedTaskRevision:revision });
      sentId = (body as {requestId:string}).requestId;
      current = offer;
      throw new Error("Saved, but confirmation was lost");
    }
    if (method === "GET" && path.endsWith(`/requests/${sentId}`)) {
      return { requestId:sentId, reviewedTaskRevision:revision, offer:current };
    }
    if (method === "POST" && path.endsWith("/decision")) {
      expect(body).toEqual({ decision:"withdraw" });
      return { offer:{ ...offer, status:"withdrawn" } };
    }
    return saved;
  });
  await mount({request:request as PortalClient["request"]}, "lead", task, "rule", { reviewer:"lead", people:[
    {id:"neighbor",name:"Same name",email:"other@fixture.test",role:"member"},
    {id:"backup",name:"Same name",email:"selected@fixture.test",role:"member"},
    {id:"guest",name:"Read only",email:"guest@fixture.test",role:"guest"},
  ]});
  await choose("backup");
  expect(root.querySelector('option[value="guest"]')).toBeNull();
  expect(find("Send review offer")).toBeUndefined();
  await click("Preview review offer");
  await vi.waitFor(() => expect(find("Send review offer")).toBeDefined());
  expect(root.querySelector('[aria-label="Saved task preview"]')?.textContent).toContain(saved.task.notes);
  expect(root.textContent).toContain("Send this saved task for review to Same name (selected@fixture.test)");
  await click("Send review offer");
  await click("Check sent offer");
  await vi.waitFor(() => expect(root.textContent).toContain("Waiting for Same name"));
  expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
  await click("Withdraw offer");
  await vi.waitFor(() => expect(root.textContent).toContain("The review offer was withdrawn"));
  expect(request.mock.calls.filter(([method]) => method === "POST").map(([, path]) => path)).toEqual([
    "/tasks/task/review-coverage", "/tasks/task/review-coverage/offer/decision"
  ]);
});

it("blocks an old Decline control after an acceptance reply is lost", async () => {
  const request = vi.fn(async (method: string, path: string) => {
    if (method === "GET" && path.endsWith("/review-coverage")) return { reviewCoverage:2, offer };
    if (method === "GET" && path.endsWith("/offer")) return { offer };
    if (method === "POST") throw new Error("Confirmation lost");
    return saved;
  });
  await mount({ request:request as PortalClient["request"] });
  await click("Open review offer");
  await vi.waitFor(() => expect(find("Accept review")).toBeDefined());
  const accept = find("Accept review"), decline = find("Decline review");
  if (!accept || !decline) throw new Error("Missing coverage decision controls");
  await act(async () => {
    accept.click();
    for (let n = 0; n < 12; n++) await Promise.resolve();
    decline.click();
  });
  expect(request.mock.calls.filter(([method]) => method === "POST").map(([, path]) => path)).toEqual([
    "/tasks/task/review-coverage/offer/accept",
  ]);
  expect(root.textContent).toContain("Could not confirm the decision");
  await click("Check review offer");
  expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
  await vi.waitFor(() => expect(find("Open review offer")).toBeDefined());
});

it("P104 checks the declined original offer instead of attaching to a later one", async () => {
  let sent: { requestId: string } | undefined;
  let hideReviewProof = true;
  const request = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (method === "GET" && path.endsWith("/review-coverage")) return { reviewCoverage:2,
      offer:sent ? { ...offer, id:"later-offer", offeredTo:"neighbor" } : null };
    if (method === "POST" && path.endsWith("/review-coverage")) {
      sent = body as typeof sent;
      throw new Error("Saved, but confirmation was lost");
    }
    if (method === "GET" && path.endsWith(`/requests/${sent?.requestId}`)) {
      return { requestId:sent?.requestId, reviewedTaskRevision:hideReviewProof ? "b".repeat(64) : revision, offer:{ ...offer, status:"declined" } };
    }
    return saved;
  });
  await mount({request:request as PortalClient["request"]}, "lead", task, "rule", { reviewer:"lead", people:[
    {id:"neighbor",name:"Same name",email:"other@fixture.test",role:"member"},
    {id:"backup",name:"Same name",email:"selected@fixture.test",role:"member"},
  ]});
  await choose("backup");
  await click("Preview review offer");
  await click("Send review offer");
  // On the old UI this read would pick the later active offer from the same sender.
  if (find("Check active offer")) await click("Check active offer"); else await click("Check sent offer");
  await vi.waitFor(() => expect(root.textContent).toContain("Could not confirm this exact sent offer"));
  expect(find("Withdraw offer")).toBeUndefined();
  hideReviewProof = false;
  await click("Check sent offer");
  await vi.waitFor(() => expect(root.textContent).toContain("This sent offer was declined."));
  expect(root.textContent).not.toContain("Waiting for Same name");
  expect(find("Withdraw offer")).toBeUndefined();
  expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
  expect(request.mock.calls.filter(([method,path]) => method === "GET" && path.endsWith("/review-coverage"))).toHaveLength(1);
});

function receiptDevice() {
  const rows = new Map<string, unknown>();
  let fail = false;
  const kv: Pick<Kv, "get" | "compareExchange"> = {
    get: async <T,>(key: string, workspace?: string) => rows.get(`${workspace}/${key}`) as T | undefined,
    compareExchange: async (key, prior, next, workspace) => {
      const k = `${workspace}/${key}`;
      if (fail || JSON.stringify(rows.get(k)) !== JSON.stringify(prior)) return false;
      if (next === undefined) rows.delete(k); else rows.set(k, structuredClone(next));
      return true;
    },
  };
  return { rows, fail: (value: boolean) => { fail = value; },
    scope: (sender: string, account = sender, taskId = "task") => coveragePending(kv, { account, workspace:"work", project:"proj", sender, task:taskId }) };
}

it("P104 only restores a pending offer in the sender's task after closing, even outside Review", async () => {
  const device = receiptDevice();
  const lead = { reviewer:"lead", people:[{id:"backup",name:"Backup",email:"backup@fixture.test",role:"member"}] };
  let sent!: { requestId:string; reviewedTaskRevision:string };
  const requests = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (method === "GET" && path.endsWith("/review-coverage")) return { reviewCoverage:2, offer:null };
    if (method === "POST" && path.endsWith("/review-coverage")) {
      sent = body as typeof sent;
      throw new Error("Fixture lost the confirmation.");
    }
    if (path.endsWith(`/requests/${sent?.requestId}`)) return {
      requestId:sent.requestId, reviewedTaskRevision:sent.reviewedTaskRevision, offer:{ ...offer, status:"completed" },
    };
    return saved;
  });
  const client = {request:requests as PortalClient["request"]};
  await mount(client, "lead", task, "rule", lead, device.scope("lead"));
  await choose("backup");
  await click("Preview review offer");
  await click("Send review offer");
  await act(async () => render(null, root));
  await mount(client, "backup", { ...task, column:"done" }, "rule", undefined, device.scope("backup"), false);
  expect(find("Check sent offer")).toBeUndefined();
  await mount(client, "lead", { ...task, column:"done" }, "new-rule", lead, device.scope("lead"), false);
  await click("Check sent offer");
  await vi.waitFor(() => expect(root.textContent).toContain("This sent offer was completed."));
  expect(find("Send review offer")).toBeUndefined();
  expect(requests.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
  expect(device.rows.size).toBe(0);
});

const absent = () => new MiniApiError("not_found", "Review coverage request not found.", 404);

it("P104 dismisses only a verified missing local check and never repeats the send", async () => {
  const store = receiptDevice().scope("lead");
  const receipt = { requestId:crypto.randomUUID(), reviewedTaskRevision:revision, workflowRevision:"rule", toUserId:"backup" };
  expect(await store.save(receipt)).toBe(true);
  let error: unknown;
  const request = vi.fn(async (method: string, path: string) => {
    expect(method).toBe("GET");
    expect(path).toBe(`/tasks/task/review-coverage/requests/${receipt.requestId}`);
    throw error;
  });
  await mount({request:request as PortalClient["request"]}, "lead", task, "rule", undefined, store, false);
  for (const refusal of [
    new MiniApiError("not_found", "Task review not found.", 404),
    new MiniApiError("not_found", "Not found", 404),
    new MiniApiError("forbidden", "Review coverage request not found.", 403),
  ]) {
    error = refusal;
    const before = request.mock.calls.length;
    await click("Check sent offer");
    await vi.waitFor(() => {
      expect(request).toHaveBeenCalledTimes(before + 1);
      expect(find("Check sent offer")?.disabled).toBe(false);
    });
    expect(find("Dismiss local check")).toBeUndefined();
    expect(await store.read()).toEqual(receipt);
  }
  error = absent();
  await click("Check sent offer");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal has no record of this request yet"));
  error = new MiniApiError("network_error", "Offline.");
  await click("Dismiss local check");
  await vi.waitFor(() => expect(find("Check sent offer")?.disabled).toBe(false));
  expect(await store.read()).toEqual(receipt);
  expect(find("Dismiss local check")).toBeUndefined();
  error = absent();
  await click("Check sent offer");
  await click("Dismiss local check");
  await vi.waitFor(async () => expect(await store.read()).toBeUndefined());
  await vi.waitFor(() => expect(root.textContent).toContain("No offer was sent or cancelled"));
  expect(request).toHaveBeenCalledTimes(7);
});

it("P104 keeps a competing local receipt and reconciles a late Portal confirmation instead of dismissing it", async () => {
  const store = receiptDevice().scope("lead");
  const receipt = { requestId:crypto.randomUUID(), reviewedTaskRevision:revision, workflowRevision:"rule", toUserId:"backup" };
  const newer = { ...receipt, requestId:crypto.randomUUID() };
  expect(await store.save(receipt)).toBe(true);
  let reply: unknown;
  const request = vi.fn(async (method: string, path: string) => {
    expect(method).toBe("GET");
    if (path.endsWith(newer.requestId)) return reply;
    throw absent();
  });
  await mount({request:request as PortalClient["request"]}, "lead", task, "rule", undefined, store, false);
  await click("Check sent offer");
  expect(await store.clear(receipt)).toBe(true);
  expect(await store.save(newer)).toBe(true);
  await click("Dismiss local check");
  expect(await store.read()).toEqual(newer);
  await vi.waitFor(() => expect(root.textContent).toContain("The saved check changed"));
  expect(find("Dismiss local check")).toBeUndefined();
  await act(async () => render(null, root));
  request.mockImplementationOnce(async () => { throw absent(); });
  await mount({request:request as PortalClient["request"]}, "lead", task, "rule", undefined, store, false);
  await click("Check sent offer");
  reply = { requestId:newer.requestId, reviewedTaskRevision:revision, offer:{ ...offer, status:"declined" } };
  await click("Dismiss local check");
  await vi.waitFor(() => expect(root.textContent).toContain("This sent offer was declined."));
  expect(await store.read()).toBeUndefined();
});

it("sends no coverage offer when local receipt storage refuses the write", async () => {
  const device = receiptDevice();
  device.fail(true);
  const request = vi.fn(async (method: string, path: string) =>
    method === "GET" && path.endsWith("/review-coverage") ? { reviewCoverage:2, offer:null } : saved);
  await mount({request:request as PortalClient["request"]}, "lead", task, "rule", { reviewer:"lead", people:[
    {id:"backup",name:"Backup",email:"backup@fixture.test",role:"member"},
  ]}, device.scope("lead"));
  await choose("backup");
  await click("Preview review offer");
  await click("Send review offer");
  await vi.waitFor(() => expect(root.textContent).toContain("Nothing was sent"));
  expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(0);
});

const opt = process.env.P93_FIXTURE;
it.skipIf(!opt)("sends and accepts one real Portal review under separate teammate accounts", async () => {
  const f = JSON.parse(opt ?? "{}") as {
    base:string; backup:string; token:string; leadId:string; leadToken:string; task:TaskReview["task"]; workflow:string;
  };
  const client = (token: string): PortalClient => ({
    request: async (method, path, body) => {
      const res = await fetch(`${f.base}/portal/v1${path}`, {method, headers:{
        Authorization:`Bearer ${token}`, "Content-Type":"application/json",
      }, ...(body === undefined ? {} : { body:JSON.stringify(body) })});
      if (!res.ok) throw new Error(`Portal returned ${res.status}`);
      return res.json();
    },
  });
  await mount(client(f.leadToken), f.leadId, f.task, f.workflow, { reviewer:f.leadId, people:[
    {id:f.backup,name:"Backup",email:"backup@fixture.test",role:"member"},
  ]});
  await choose(f.backup);
  await click("Preview review offer");
  await click("Send review offer");
  await vi.waitFor(() => expect(root.textContent).toContain("Waiting for Backup"));
  await mount(client(f.token), f.backup, f.task, f.workflow);
  await click("Open review offer");
  await vi.waitFor(() => expect(root.textContent).toContain(f.task.notes));
  await click("Accept review");
  await vi.waitFor(() => expect(root.textContent).toContain("You accepted this review"));
  const api = boardApi(client(f.token), { account:f.backup, workspace:f.task.workspaceId, project:f.task.projectId ?? "" });
  expect((await api.readTaskReview(f.task.id)).task.column).toBe("review");
  expect((await api.reviewCoverage.read(f.task.id))?.offer?.status).toBe("accepted");
});

it.skipIf(!opt)("P104 real lost reply recovers the declined offer while a second offer remains active", async () => {
  const f = JSON.parse(opt ?? "{}") as {
    base:string; backup:string; token:string; leadId:string; leadToken:string; task:TaskReview["task"]; workflow:string;
    leadEmail?:string; leadPassword?:string; org?:string; workspace?:string;
  };
  const origin = new URL(f.base);
  expect(origin.protocol).toBe("http:");
  expect(origin.hostname).toBe("127.0.0.1");
  const ask = async (token: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${origin.origin}/portal/v1${path}`, {method, headers:{
      Authorization:`Bearer ${token}`, "Content-Type":"application/json",
    }, ...(body === undefined ? {} : { body:JSON.stringify(body) })});
    const data = await res.json();
    if (!res.ok) throw new MiniApiError(data.error?.code ?? "upstream_error", data.error?.message ?? "Fixture Portal refused the request.", res.status);
    return data;
  };
  const binary = process.env.MINI_P104_HOST;
  if (binary && !(f.leadEmail && f.leadPassword && f.org && f.workspace && f.task.projectId)) {
    throw new Error("Missing fixture-only sign-in or workspace information.");
  }
  const host = binary ? await coverageHostFixture(binary) : undefined;
  let running: Awaited<ReturnType<NonNullable<typeof host>["open"]>> | undefined;
  let context: { account: string; org: string; workspace: string } | undefined;
  try {
    if (host) {
      running = await host.open();
      const { id } = await running.shell("POST", "/accounts", {
        portalUrl: origin.origin, email: f.leadEmail, password: f.leadPassword,
      });
      if (!f.org) throw new Error("fixture has no org");
      context = { account:id, org:f.org, workspace:`${id}/${f.workspace}` };
      await running.shell("PUT", "/contexts/active", context);
      const install = await running.shell("POST", "/apps/install", {
        source: { kind:"catalog", from:"local", packageId:"dev.mini.teamboard" }, trustFirstParty:true,
      });
      if (install.status === "review") {
        await running.shell("POST", "/apps/install/confirm", { reviewId: install.review.id,
          grants: install.review.capabilities.filter((item: { id: string; autoGranted: boolean }) =>
            ["storage.kv", "portal.api"].includes(item.id) && !item.autoGranted).map((item: { id: string }) => item.id) });
      }
    }
    const route = `/tasks/${f.task.id}/review-coverage`;
    let original!: CoverageOffer;
    let sent!: { requestId:string; workflowRevision:string; reviewedTaskRevision:string; toUserId:string };
    const request = vi.fn(async (method: string, path: string, body?: unknown) => {
      const response = running && context
        ? await running.teamboard(method, `/portal/${context.account}${path}`, body)
        : await ask(f.leadToken, method, path, body);
      if (method === "POST" && path === route) {
        original = response.offer;
        sent = body as typeof sent;
        throw new Error("Fixture lost the successful response.");
      }
      return response;
    });
    const device = receiptDevice();
    const storage = async (sender: string) => {
      if (!(running && context)) return device.scope(sender, "fixture-account", f.task.id);
      if (!f.task.projectId) throw new Error("fixture task has no project");
      return coveragePending(await running.appKv(), {
        account: context.account, workspace: context.workspace, project: f.task.projectId, sender, task: f.task.id,
      });
    };
    const initialStore = await storage(f.leadId);
    await mount({request:request as PortalClient["request"]}, f.leadId, f.task, f.workflow, { reviewer:f.leadId, people:[
      {id:f.backup,name:"Backup",email:"backup@fixture.test",role:"member"},
    ]}, initialStore);
    await choose(f.backup);
    await click("Preview review offer");
    await click("Send review offer");
    await vi.waitFor(() => expect(find("Check sent offer")).toBeDefined());
    await ask(f.token, "POST", `${route}/${original.id}/decision`, { decision:"decline" });
    const next = (await ask(f.leadToken, "POST", route, { ...sent, requestId:crypto.randomUUID() })).offer as CoverageOffer;
    expect(next.id).not.toBe(original.id);
    expect(await initialStore.read()).toEqual(sent);
    expect(JSON.stringify(await initialStore.read())).not.toContain(f.task.notes);
    await act(async () => render(null, root));
    if (host && running && context) {
      const previousPid = running.pid;
      running = await host.restart();
      expect(running.pid).not.toBe(previousPid);
      expect((await running.shell("GET", "/contexts")).active).toMatchObject(context);
    }
    const reopenedStore = await storage(f.leadId);
    expect(await reopenedStore.read()).toEqual(sent);
    await mount({request:request as PortalClient["request"]}, f.backup, f.task, f.workflow, undefined,
      await storage(f.backup), false);
    expect(find("Check sent offer")).toBeUndefined();
    await mount({request:request as PortalClient["request"]}, f.leadId, f.task, f.workflow, undefined,
      reopenedStore, false);
    await click("Check sent offer");
    await vi.waitFor(() => expect(root.textContent).toContain("This sent offer was declined."));
    expect(find("Withdraw offer")).toBeUndefined();
    expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
    expect(request.mock.calls.some(([method,path]) => method === "GET" && path === `${route}/requests/${sent.requestId}`)).toBe(true);
    expect((await ask(f.token, "GET", route)).offer).toMatchObject({ id:next.id, status:"offered" });
    expect(await reopenedStore.read()).toBeUndefined();

    // Crash window before the first POST: the receipt was saved locally but never reached Portal.
    const unsent = { ...sent, requestId:crypto.randomUUID() };
    expect(await reopenedStore.save(unsent)).toBe(true);
    await act(async () => render(null, root));
    await mount({request:request as PortalClient["request"]}, f.leadId, f.task, f.workflow, undefined, reopenedStore, false);
    await click("Check sent offer");
    await click("Dismiss local check");
    await vi.waitFor(async () => expect(await reopenedStore.read()).toBeUndefined());
    expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
    expect(request.mock.calls.filter(([method,path]) => method === "GET" && path === `${route}/requests/${unsent.requestId}`)).toHaveLength(2);
    expect((await ask(f.token, "GET", route)).offer).toMatchObject({ id:next.id, status:"offered" });
  } finally { await host?.close(); }
}, 30_000);

it("retries an unavailable Team Board coverage read without accepting or resending an offer", async () => {
  let reads = 0;
  const request = vi.fn(async (method: string, path: string) => {
    if (method !== "GET" || !path.endsWith("/review-coverage")) throw new Error("Unexpected coverage action");
    if (++reads === 1) throw new Error("Synthetic coverage list temporarily unavailable");
    return { reviewCoverage:2, offer };
  });
  await mount({ request: request as PortalClient["request"] });
  await vi.waitFor(() => expect(root.textContent).toContain("Could not check review coverage"));
  expect(find("Open review offer")).toBeUndefined();
  const retry = find("Retry review coverage");
  if (!retry) throw new Error("Missing coverage retry");
  await act(async () => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(find("Open review offer")?.disabled).toBe(false));
  expect(root.textContent).not.toContain("Could not check review coverage");
  expect(request.mock.calls.map(([method, path]) => [method, path])).toEqual(Array.from({ length: 2 }, () => ["GET", "/tasks/task/review-coverage"]));
});

it.each(["keeps focus", "moves focus outside"] as const)(
  "recovers keyboard focus and status while a backup reviewer retries coverage: %s", async mode => {
    const outside = document.createElement("input");
    document.body.append(outside);
    let failRetry!: (error: Error) => void;
    let completeRetry!: (response: { reviewCoverage: number; offer: CoverageOffer }) => void;
    const failed = new Promise<never>((_, reject) => { failRetry = reject; });
    const complete = new Promise<{ reviewCoverage: number; offer: CoverageOffer }>(resolve => { completeRetry = resolve; });
    const request = vi.fn().mockRejectedValueOnce(new Error("Fixture coverage read unavailable"))
      .mockReturnValueOnce(failed).mockReturnValueOnce(complete);
    const lead = { reviewer: "lead", people: [{ id: "lead", name: "Sending teammate", email: "lead@fixture.test", role: "member" }] };
    try {
      outside.focus();
      await mount({ request }, "backup", task, "rule", lead);
      await vi.waitFor(() => expect(find("Retry review coverage")).toBeDefined());
      expect(document.activeElement).toBe(outside);
      const retry = find("Retry review coverage")!;
      retry.focus();
      await act(() => { retry.click(); retry.click(); });
      expect.soft(find("Retry review coverage"), "retry must keep its focused control mounted while checking")
        .toBe(retry);
      expect.soft(document.activeElement).toBe(retry);
      expect.soft(root.querySelector('[role="status"]')?.textContent).toContain("Checking review coverage…");
      expect(find("Open review offer")).toBeUndefined();
      expect(request).toHaveBeenCalledTimes(2);

      await act(() => { failRetry(new Error("Fixture retry still unavailable")); });
      await vi.waitFor(() => expect(root.textContent).toContain("Could not check review coverage."));
      expect.soft(find("Retry review coverage")).toBe(retry);
      expect.soft(document.activeElement).toBe(retry);
      const recheck = find("Retry review coverage")!;
      recheck.focus();
      await act(() => { recheck.click(); });
      if (mode === "moves focus outside") outside.focus();
      await act(() => { completeRetry({ reviewCoverage: 2, offer }); });
      await vi.waitFor(() => expect(find("Open review offer")?.disabled).toBe(false));
      expect(root.textContent).toContain("Sending teammate asked you to cover this review.");
      expect(root.textContent).not.toContain("Checking review coverage");
      expect(find("Retry review coverage")).toBeUndefined();
      expect.soft(document.activeElement).toBe(mode === "keeps focus" ? find("Open review offer") : outside);
      expect(request.mock.calls).toEqual(Array.from({ length: 3 }, () => ["GET", "/tasks/task/review-coverage"]));
    } finally {
      completeRetry({ reviewCoverage: 2, offer });
      outside.remove();
    }
  },
);

it("recovers an unreadable private coverage check without asking Portal or rewriting the receipt", async () => {
  const receipt = { toUserId: "backup", requestId: "review_request_fixture", reviewedTaskRevision: revision, workflowRevision: "rule" };
  const storage: CoverageReceiptStore = {
    read: vi.fn().mockRejectedValueOnce(new Error("Temporary private storage refusal")).mockResolvedValueOnce(receipt),
    save: vi.fn().mockResolvedValue(false),
    clear: vi.fn().mockResolvedValue(false),
  };
  const request = vi.fn();
  await mount({ request }, "lead", { ...task, column: "done" }, "new-rule", undefined, storage, false);
  await vi.waitFor(() => expect(root.textContent).toContain("could not read the saved review offer check"));
  expect(find("Check sent offer")).toBeUndefined();
  const retry = find("Retry saved offer check");
  if (!retry) throw new Error("Missing retry for private coverage check");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(find("Check sent offer")?.disabled).toBe(false));
  expect(root.textContent).not.toContain("could not read the saved review offer check");
  expect(storage.read).toHaveBeenCalledTimes(2);
  expect(storage.save).not.toHaveBeenCalled();
  expect(storage.clear).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it("requires a fresh Team Board coverage preview after the recipient changes", async () => {
  const lead = { reviewer: "lead", people: [
    { id: "backup", name: "Backup", email: "backup@fixture.test", role: "member" },
    { id: "other", name: "Other", email: "other@fixture.test", role: "member" },
  ] };
  const request = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (method === "GET" && path.endsWith("/review-coverage")) return { reviewCoverage: 2, offer: null };
    if (method === "POST" && path.endsWith("/review-coverage")) return { offer: { ...offer, offeredTo: (body as { toUserId: string }).toUserId } };
    return saved;
  });
  const device = receiptDevice();
  await mount({ request: request as PortalClient["request"] }, "lead", task, "rule", lead, device.scope("lead"));
  await choose("backup");
  await click("Preview review offer");
  await vi.waitFor(() => expect(find("Send review offer")?.disabled).toBe(false));
  const send = find("Send review offer");
  const select = root.querySelector("select");
  if (!send || !select) throw new Error("Missing review controls");
  await act(async () => {
    select.value = "other";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    send.click();
  });
  const writes = () => request.mock.calls.filter(([method]) => method === "POST");
  expect(writes()).toEqual([]);
  expect(find("Send review offer")).toBeUndefined();
  await click("Preview review offer");
  expect(root.textContent).toContain("other@fixture.test");
  await click("Send review offer");
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]?.[2]).toMatchObject({ toUserId: "other" });
}, 5000);

it("does not send a review offer if edit access changes while the receipt is saved", async () => {
  const lead = { reviewer: "lead", people: [
    { id: "backup", name: "Backup", email: "backup@fixture.test", role: "member" },
  ] };
  const request = vi.fn(async (method: string, path: string) => {
    if (method === "GET" && path.endsWith("/review-coverage")) return { reviewCoverage: 2, offer: null };
    if (method === "POST") return { offer };
    return saved;
  });
  const client = { request: request as PortalClient["request"] };
  const original = receiptDevice().scope("lead");
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const storage = { ...original, save: vi.fn(async (submission: Parameters<typeof original.save>[0]) => {
    await pending;
    return original.save(submission);
  }) };
  await mount(client, "lead", task, "rule", lead, storage);
  await choose("backup");
  await click("Preview review offer");
  await click("Send review offer");
  expect(storage.save).toHaveBeenCalledTimes(1);
  await mount(client, "lead", task, "rule", lead, storage, true, false);
  await act(async () => finish());
  const writes = () => request.mock.calls.filter(([method]) => method === "POST");
  await vi.waitFor(() => expect(writes().length + Number(root.textContent?.includes("Nothing was sent"))).toBe(1));
  expect(writes()).toEqual([]);
  expect(await original.read()).toBeUndefined();
  expect(root.textContent).toContain("Nothing was sent");
  expect(find("Check sent offer")).toBeUndefined();
});

it.each(["open", "loading"] as const)("requires a fresh exact coverage preview when editing becomes unavailable while it is %s", async stage => {
  let finish = () => {};
  const held = new Promise<TaskReview>(resolve => { finish = () => resolve(saved); });
  let reads = 0;
  const fresh = { ...saved, task: { ...saved.task, notes: "Fresh notes after editing was restored" }, reviewedRevision: "b".repeat(64) };
  const request = vi.fn(async (_method: string, path: string, body?: unknown) => {
    if (path.endsWith("/review-coverage")) return { reviewCoverage: 2, offer };
    if (path.endsWith("/offer")) return { offer };
    if (path.endsWith("/accept")) {
      expect(body).toEqual({ reviewedTaskRevision: fresh.reviewedRevision });
      return { offer: { ...offer, status: "accepted" } };
    }
    reads++;
    return reads === 1 ? stage === "loading" ? held : saved : fresh;
  });
  const api = boardApi({ request: request as PortalClient["request"] }, { account: "backup", workspace: "work", project: "proj" });
  const show = (writable: boolean) => act(() => render(<ReviewCoverage task={task} meId="backup" workflow="rule" reviewColumn="review"
    people={[]} controls={api.reviewCoverage} readTask={api.readTaskReview} writable={writable} />, root));
  try {
    await show(true);
    await click("Open review offer");
    await vi.waitFor(() => expect(reads).toBe(1));
    if (stage === "open") await vi.waitFor(() => expect(find("Accept review")?.disabled).toBe(false));
    await show(false);
    await show(true);
    await act(async () => { finish(); await held; });
    await vi.waitFor(() => expect(find("Decline review")?.disabled).toBe(false));
    expect(find("Accept review")).toBeUndefined();
    expect(root.textContent).not.toContain(saved.task.notes);
    expect(request.mock.calls.filter(([method]) => method === "POST")).toEqual([]);
    await click("Open review offer");
    await vi.waitFor(() => expect(root.textContent).toContain(fresh.task.notes));
    await click("Accept review");
    await vi.waitFor(() => expect(root.textContent).toContain("You accepted this review"));
    expect(request.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
  } finally { finish(); }
});

it("retires only the unused review-offer check when its task sheet closes before sending", async () => {
  const lead = { reviewer: "lead", people: [{ id: "backup", name: "Backup", email: "backup@fixture.test", role: "member" }] };
  const request = vi.fn(async (method: string, path: string) => {
    if (method === "GET" && path.endsWith("/review-coverage")) return { reviewCoverage: 2, offer: null };
    if (method === "POST") throw new Error("No offer should be sent from a closed sheet");
    return saved;
  });
  const client = { request: request as PortalClient["request"] };
  const original = receiptDevice().scope("lead");
  let allowWrite = () => {};
  const held = new Promise<void>(resolve => { allowWrite = resolve; });
  const storage = { ...original, save: vi.fn(async (submission: Parameters<typeof original.save>[0]) => {
    await held;
    return original.save(submission);
  }), clear: vi.fn(original.clear) };
  try {
    await mount(client, "lead", task, "rule", lead, storage);
    await choose("backup");
    await click("Preview review offer");
    await click("Send review offer");
    expect(storage.save).toHaveBeenCalledTimes(1);
    const submission = storage.save.mock.calls[0]?.[0];
    if (!submission) throw new Error("Missing local review-offer reservation");
    await act(() => render(null, root));
    await act(async () => { allowWrite(); await held; });
    await mount(client, "lead", task, "rule", lead, storage);
    expect(await original.read()).toBeUndefined();
    expect(find("Check sent offer")).toBeUndefined();
    expect(storage.clear).toHaveBeenCalledExactlyOnceWith(submission);
    expect(request.mock.calls.filter(([method]) => method === "POST")).toEqual([]);
  } finally { allowWrite(); }
});
