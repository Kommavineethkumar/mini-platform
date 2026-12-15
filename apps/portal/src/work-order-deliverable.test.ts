// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { WorkOrderHistory } from "./sections/WorkOrderHistory";
import { DeliverySubmission } from "./sections/DeliverySubmission";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const env = (name: string) => need(process.env[name], name);

const fx = vi.hoisted(() => {
  const receipts = new Map<string,unknown>();
  return {request:vi.fn(), fresh:vi.fn(), host:{account:"fixture-host-account",org:"fixture-host-org",workspace:"fixture-host",project:undefined as string | undefined},receipts,kv:{
    get:vi.fn(async (key:string)=>receipts.get(key)),
    compareExchange:vi.fn(async (key:string,expected:unknown,next:unknown)=>{
      if (JSON.stringify(receipts.get(key))!==JSON.stringify(expected)) return false;
      if (next===undefined) receipts.delete(key); else receipts.set(key,structuredClone(next));
      return true;
    }),
  }};
});
vi.mock("@mini/sdk", async orig => ({...(await orig<object>()),mini:{context:fx.host,request:fx.fresh,kv:fx.kv,portal:{request:async (...args: unknown[]) => fx.request(...args)}}}));
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null,root); clearPortalGetCache(); setAccount(""); fx.request.mockReset(); fx.fresh.mockReset(); fx.host.workspace="fixture-host"; fx.receipts.clear(); });
const show = async (account:string, workspace:string, person?:string) => {
  setAccount(account);
  await act(async () => { render(h(WorkOrderHistory,{key:[account,workspace,person].join("/"),account,workspace,person,workspaceName:"Team",onClose:vi.fn()}),root); });
};
const click = async (label:string) => {
  const node = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  await vi.waitFor(() => expect(node()?.disabled,root.textContent ?? "").toBe(false));
  await act(async () => { node()?.click(); });
};
const choose = async (rev:number) => {
  const node = () => root.querySelector<HTMLSelectElement>('section[aria-label="Shared delivery reports"] select');
  await vi.waitFor(() => expect([...node()?.options ?? []].some(o => o.value === String(rev))).toBe(true));
  await act(async () => { const select = need(node(), "report select"); select.value=String(rev); select.dispatchEvent(new Event("change",{bubbles:true})); });
  await click("Open exact report");
};
const report = () => root.querySelector('section[aria-label="Opened delivery report"]');
const text = () => report()?.textContent ?? "";
const fakeOrder = {id:"order", objective:"Fixture work", status:"accepted", from:{id:"eng",name:"Engineering"},to:{id:"support",name:"Support"}};
const fakeRevision = (n:number,title:string) => ({
  workOrderId:fakeOrder.id,deliverableId:"dlv_fixture",currentRevision:2,revision:{
    number:n,hash:"a".repeat(64),binding:"b".repeat(64),contractVersion:1,submittedBy:{name:"fixture member"},submittedAt:1,
    artifact:{title,sections:[],checklist:[],evidence:[]},run:null,verdict:null,checks:{passed:true,superseded:n===1,results:[]},
  },
});
const fakeTimeline = {workOrderId:fakeOrder.id,earlierEventsOmitted:0,coverage:{},events:[1,2].map(n => ({
  id:`event${n}`,at:1,source:"deliverable",recordId:"dlv_fixture",step:"delivery_submitted",revision:n,certainty:"recorded",
}))};

it("retires a cancelled delivery decision and submits only the current revision reason", async () => {
  const copy = { ...fakeRevision(2, "Chosen report"), canReview: true };
  let verdict: { decision: string; reasons: string[]; by: { name: string }; at: number } | null = null;
  fx.request.mockImplementation((_account, method, path, body) => {
    if (path.endsWith("/work-orders")) return { sent: [fakeOrder], received: [] };
    if (path.endsWith("/timeline")) return fakeTimeline;
    if (method === "POST" && path.endsWith("/revisions/2/decision")) {
      verdict = { decision: body.decision, reasons: body.reasons, by: { name: "Reviewer" }, at: 1 };
    }
    if (path.includes("/revisions/2")) return { ...copy, revision: { ...copy.revision, verdict } };
    throw new Error("Unexpected work-order route");
  });
  await show("author", "eng");
  await click("View timeline for Fixture work (order)");
  await choose(2);
  await click("Accept delivery");
  const button = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  const oldConfirm = button("Confirm delivery decision");
  await act(async () => { button("Cancel delivery decision").click(); oldConfirm.click(); });
  const writes = () => fx.request.mock.calls.filter(c => c[1] === "POST");
  expect(writes()).toHaveLength(0);

  await click("Request delivery revision");
  const reason = need(report()?.querySelector("textarea"), "reason field");
  const input = (value: string) => { reason.value = value; reason.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => input("Earlier reason"));
  await act(async () => { input("Include the latest checked ledger."); button("Confirm delivery decision").click(); });
  await vi.waitFor(() => expect(text()).toContain("Revision requested by Reviewer"));
  expect(writes()).toHaveLength(1);
  expect(writes()[0]?.[3]).toEqual({ binding: copy.revision.binding, decision: "revision_requested", reasons: ["Include the latest checked ledger."] });
});

it.each([
  ["Request delivery revision", "revision_requested", "Revision requested by Reviewer"],
  ["Reject delivery", "rejected", "Rejected by Reviewer"],
] as const)("P3779 sends only a completed reason for %s", async (action, decision, label) => {
  const copy = { ...fakeRevision(2, "Chosen report"), canReview: true };
  let verdict: { decision: string; reasons: string[]; by: { name: string }; at: number } | null = null;
  fx.request.mockImplementation((_account, method, path, body) => {
    if (method === "GET" && path.endsWith("/work-orders")) return { sent: [fakeOrder], received: [] };
    if (method === "GET" && path.endsWith("/timeline")) return fakeTimeline;
    if (method === "POST" && path.endsWith("/revisions/2/decision")) {
      verdict = { decision: body.decision, reasons: body.reasons, by: { name: "Reviewer" }, at: 1 };
    }
    if (path.includes("/revisions/2")) return { ...copy, revision: { ...copy.revision, verdict } };
    throw new Error("Unexpected work-order route");
  });
  const confirm = () => [...(report()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Confirm delivery decision");
  const writes = () => fx.request.mock.calls.filter(([, method]) => method === "POST");
  const finish = "検証済みの明細を追加してください。";
  await show("author", "eng");
  await click("View timeline for Fixture work (order)");
  await choose(2);

  await click(action);
  const oldReason = need(report()?.querySelector("textarea"), "first reason");
  await act(() => {
    oldReason.value = "An earlier draft";
    oldReason.dispatchEvent(new Event("input", { bubbles: true }));
    oldReason.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  });
  await click("Cancel delivery decision");
  expect(writes()).toHaveLength(0);

  await click(action);
  const reason = need(report()?.querySelector("textarea"), "replacement reason");
  expect(reason).not.toBe(oldReason);
  expect(reason.value).toBe("");
  await act(() => {
    reason.value = "A finished draft";
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const beforePaintConfirm = need(confirm(), "initial confirm");
  expect(beforePaintConfirm.disabled).toBe(false);
  await act(async () => {
    reason.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    reason.value = "kenshouzu";
    reason.dispatchEvent(new Event("input", { bubbles: true }));
    oldReason.value = "obsolete composition";
    oldReason.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    beforePaintConfirm.click();
  });
  expect(writes(), "An unfinished delivery decision reason must not be sent").toHaveLength(0);
  expect(confirm()?.disabled).toBe(true);
  await act(() => {
    reason.value = finish;
    reason.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(writes()).toHaveLength(0);
  await click("Confirm delivery decision");
  await vi.waitFor(() => expect(text()).toContain(label));
  expect(writes()).toHaveLength(1);
  expect(writes()[0]?.[3]).toEqual({ binding: copy.revision.binding, decision, reasons: [finish] });
});

it("does not substitute the other revision or fall back to the full report on a missing route", async () => {
  let late!: (body:unknown) => void;
  let second: "current" | "wrong" | "old" = "current";
  fx.request.mockImplementation((_account,method,path) => {
    expect(method).toBe("GET");
    if (path.endsWith("/work-orders")) return {sent:[fakeOrder],received:[]};
    if (path.endsWith("/timeline")) return fakeTimeline;
    if (path.endsWith("/revisions/1")) return new Promise(resolve => { late=resolve; });
    if (path.endsWith("/revisions/2")) {
      if (second === "old") throw {status:404,code:"not_found",message:"No such endpoint."};
      return second === "wrong" ? fakeRevision(1,"Wrong report") : fakeRevision(2,"Chosen report");
    }
    throw new Error("Unexpected work-order route");
  });
  await show("author","eng");
  await click("View timeline for Fixture work (order)");
  await choose(1);
  await vi.waitFor(() => expect(late).toBeTypeOf("function"));
  await choose(2);
  await vi.waitFor(() => expect(text()).toContain("Chosen report"));
  await act(async () => { late(fakeRevision(1,"Old report")); });
  expect(text()).not.toContain("Old report");
  second="wrong";
  await click("Refresh this revision");
  await vi.waitFor(() => expect(text()).toContain("did not return the selected delivery revision"));
  expect(text()).not.toContain("Wrong report");
  second="old";
  await click("Retry report");
  await vi.waitFor(() => expect(text()).toContain("This Portal version does not open individual delivery revisions"));
  expect(fx.request.mock.calls.some(c => String(c[2]).endsWith("/deliverable"))).toBe(false);
});

const base = process.env.MINI_P55_EXACT_PORTAL;
function local<T = unknown>(portal:URL,token:string,path:string,method = "GET",input?:unknown,observe?: (status:number,cache:string | undefined) => void): Promise<T> {
  if (portal.protocol !== "http:" || portal.hostname !== "127.0.0.1" || !path.startsWith("/") || path.startsWith("//")) throw new Error("Expected isolated loopback Portal");
  return new Promise<T>((resolve,reject) => {
    const payload = input === undefined ? undefined : JSON.stringify(input);
    const req = httpRequest(portal.origin+portal.pathname.replace(/\/$/,"")+path,{
      method,headers:{Authorization:`Bearer ${token}`,...(payload ? {"Content-Type":"application/json","Content-Length":Buffer.byteLength(payload)} : {})},
    },res => {
      const chunks:Buffer[]=[];
      res.on("data",(chunk:Buffer) => chunks.push(chunk));
      res.on("end",() => {
        try {
          const body=JSON.parse(Buffer.concat(chunks).toString());
          observe?.(res.statusCode ?? 500, res.headers["cache-control"]);
          if ((res.statusCode ?? 500) >= 400) reject({...body.error,status:res.statusCode}); else resolve(body);
        } catch(e) { reject(e); }
      });
    });
    req.setTimeout(2000,() => req.destroy(new Error("Fixture timed out")));
    req.on("error",reject); req.end(payload);
  });
}
if (base && !process.env.MINI_P55_REVIEW_MODE && !process.env.MINI_P55_COMPOSE_MODE) it("opens exactly the historical and accepted reports for two separate teams", async () => {
  const portal = new URL(base);
  const order = env("MINI_P55_EXACT_ORDER");
  const requester = env("MINI_P55_EXACT_REQUESTER"), provider = env("MINI_P55_EXACT_PROVIDER");
  const from = env("MINI_P55_EXACT_FROM"), to = env("MINI_P55_EXACT_TO");
  fx.request.mockImplementation((account,method,path) => {
    expect(method).toBe("GET");
    return local(portal,account === "requester" ? requester : provider,path);
  });
  const selectWork = async (account:string,workspace:string) => {
    await show(account,workspace);
    await click(`View timeline for Summarise refund tickets for 1.4 (${order})`);
  };
  await selectWork("requester",from);
  await choose(1);
  await vi.waitFor(() => expect(text()).toContain("Historical report. Latest submitted revision: 2."));
  expect(text()).toContain("Success reported by the providing team; not verified by Portal");
  expect(text()).toContain("Checks failed when submitted; superseded for current review");
  expect(text()).toContain("Cites the refund ledger: Failed");
  expect(text()).toContain("Revision requested by priya");
  expect(text()).toContain("Please include the ledger");
  expect(text()).not.toContain("Accepted fixture report");
  const firstHash = report()?.querySelector("code[title]")?.getAttribute("title");
  await choose(2);
  await vi.waitFor(() => expect(text()).toContain("Accepted fixture report · revision 2"));
  expect(text()).toContain("Accepted by priya");
  expect(text()).toContain("Cites the refund ledger: Passed");
  expect(text()).not.toContain("Please include the ledger");
  expect(report()?.querySelector("a")).toBeNull();
  const secondHash = report()?.querySelector("code[title]")?.getAttribute("title");
  expect(secondHash).not.toBe(firstHash);
  const reference = () => report()?.querySelector('[aria-label="Declared evidence references"]');
  expect(reference()?.textContent).toContain(process.env.MINI_P55_DECLARED_GRANT);
  expect(reference()?.textContent).toContain("Source shared");
  expect(reference()?.textContent).toContain("1 recorded read");
  await local(portal,env("MINI_P55_WITHDRAW_ACTOR"),env("MINI_P55_WITHDRAW_PATH"),"DELETE");
  await selectWork("provider",to);
  await choose(2);
  await vi.waitFor(() => expect(report()?.querySelector("code[title]")?.getAttribute("title")).toBe(secondHash));
  expect(text()).toContain("Accepted by priya");
  expect(reference()?.textContent).toContain("Source revoked");
  expect(reference()?.textContent).toContain("Excerpt unavailable through this grant");
  expect(reference()?.textContent).toContain("1 recorded read");
  expect(reference()?.querySelector("a")).toBeNull();
  expect(text()).not.toContain("Synthetic source fragment not quoted in report");
  expect(fx.request.mock.calls.some(c => String(c[2]).includes("/evidence-grants"))).toBe(false);
  expect(fx.request.mock.calls.filter(c => String(c[2]).includes("/deliverable/revisions/")).map(c => c[2])).toEqual([
    `/work-orders/${order}/deliverable/revisions/1`,
    `/work-orders/${order}/deliverable/revisions/2`,
    `/work-orders/${order}/deliverable/revisions/2`,
  ]);
});

if (base && process.env.MINI_P55_REVIEW_MODE) it("guards a stale review and recovers the recorded acceptance without resending", async () => {
  const portal = new URL(base);
  const id = env("MINI_P55_EXACT_ORDER");
  const reviewer = env("MINI_P55_EXACT_REQUESTER"), provider = env("MINI_P55_EXACT_PROVIDER");
  const from = env("MINI_P55_EXACT_FROM"), to = env("MINI_P55_EXACT_TO");
  const path = (n:number) => `/work-orders/${id}/deliverable/revisions/${n}`;
  let loseSuccess = false;
  fx.request.mockImplementation(async (account,method,url,body) => {
    const response = await local(portal,account === "reviewer" ? reviewer : provider,url,method,body);
    if (method === "POST" && loseSuccess) {
      loseSuccess = false;
      throw {status:0,code:"network_error",message:"The successful response was lost."};
    }
    return response;
  });
  const showOrder = async (account:string,workspace:string) => {
    await show(account,workspace);
    await click(`View timeline for Summarise refund tickets for 1.4 (${id})`);
  };
  const reportInput = (title:string) => ({
    title,sections:[{heading:"Findings",body:"Fixture report with a checked source."}],
    evidence:[{source:"Refund ledger",quote:"Fixture ledger"}],
    checklist:[{item:"Wording checked with Legal",done:true}],
  });
  const submit = (title:string) => local(portal,provider,`/work-orders/${id}/deliverable/submit`,"POST",reportInput(title));
  await showOrder("reviewer",from);
  await choose(1);
  await vi.waitFor(() => expect(text()).toContain("A failed contract check prevents acceptance"));
  const accept = () => [...(report()?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Accept delivery");
  expect(accept()?.disabled).toBe(true);
  await click("Request delivery revision");
  const reason = need(report()?.querySelector("textarea"), "reason field");
  await act(async () => { reason.value = "Please include the checked ledger."; reason.dispatchEvent(new Event("input",{bubbles:true})); });
  expect(fx.request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
  await click("Confirm delivery decision");
  await vi.waitFor(() => expect(text()).toContain("Revision requested by priya"));
  expect(text()).toContain("Please include the checked ledger.");

  await submit("Review fixture revision two");
  await click("Refresh timeline");
  await choose(2);
  await click("Accept delivery");
  await submit("Latest fixture revision three");
  await click("Confirm delivery decision");
  await vi.waitFor(() => expect(text()).toContain("A different revision is current now"));
  expect((await local<{revision:{verdict:unknown}}>(portal,reviewer,path(3))).revision.verdict).toBeNull();
  await click("Check this exact decision");
  await vi.waitFor(() => expect(text()).toContain("Historical report. Latest submitted revision: 3."));
  expect(text()).not.toContain("Latest fixture revision three");

  await click("Refresh timeline");
  await choose(3);
  await click("Accept delivery");
  loseSuccess = true;
  await click("Confirm delivery decision");
  await vi.waitFor(() => expect(text()).toContain("Portal did not confirm the decision"));
  await click("Check this exact decision");
  await vi.waitFor(() => expect(text()).toContain("Accepted by priya"));
  expect(text()).toContain("Portal shows the recorded decision for this exact revision.");
  await showOrder("provider",to);
  await choose(3);
  await vi.waitFor(() => expect(text()).toContain("Accepted by priya"));
  expect(report()?.querySelector('[aria-label="Delivery review controls"]')).toBeNull();
  expect(fx.request.mock.calls.filter(c => c[1] === "POST").map(c => c[2])).toEqual([
    `${path(1)}/decision`, `${path(2)}/decision`, `${path(3)}/decision`,
  ]);
});

if (base && process.env.MINI_P55_COMPOSE_MODE) it("previews the provider draft, refuses a stale send, and recovers one exact submission", async () => {
  const portal=new URL(base);
  const id=env("MINI_P55_EXACT_ORDER");
  const provider=env("MINI_P55_EXACT_PROVIDER"), requester=env("MINI_P55_EXACT_REQUESTER");
  const person=env("MINI_P55_COMPOSE_PERSON"), from=env("MINI_P55_EXACT_FROM"), to=env("MINI_P55_EXACT_TO");
  const basePath=`/work-orders/${id}/deliverable`;
  const composer=()=>root.querySelector('[aria-label="Prepare delivery report"]');
  let dropReply=true;
  fx.request.mockImplementation(async (account,method,path,body)=>{
    if (method==="POST" && path.endsWith("/submit-reviewed")) expect(fx.receipts.size).toBe(1);
    const result=await local<{options:Record<string,unknown>[]}>(portal,account==="provider"?provider:requester,path,method,body);
    if (path.includes("/evidence-options?")) {
      for (const item of result.options) expect(Object.keys(item).sort()).toEqual(["expiresAt","id","sourceTitle"]);
    }
    if (dropReply && method==="POST" && path.endsWith("/submit-reviewed")) {
      dropReply=false;
      throw {code:"network_error",status:0,message:"Successful response lost"};
    }
    return result;
  });
  const showOrder=async (account:string,ws:string)=>{
    await show(account,ws,account==="provider"?person:undefined);
    await click(`View timeline for Summarise refund tickets for 1.4 (${id})`);
  };
  const fill=async (label:string,value:string)=>{
    const field=()=>[...(composer()?.querySelectorAll("label") ?? [])].find(l=>l.textContent?.trim()===label)?.querySelector("input,textarea") as HTMLInputElement | HTMLTextAreaElement | undefined;
    await vi.waitFor(()=>expect(field()).toBeTruthy());
    await act(async()=>{const input=need(field(),label); input.value=value; input.dispatchEvent(new Event("input",{bubbles:true}));});
  };
  const preview=async()=>{
    await click("Preview delivery report");
    await vi.waitFor(()=>expect(composer()?.querySelector('[aria-label="Exact submission preview"]')).toBeTruthy());
  };
  await showOrder("provider",to);
  await click("Prepare delivery report");
  await fill("Report title","Provider reviewed report");
  await fill("Section 1 heading","Findings");
  await fill("Section 1 text","Synthetic finding from the provider.");
  expect(fx.request.mock.calls.filter(c=>c[1]==="POST")).toHaveLength(0);
  await preview();
  expect(composer()?.textContent).toContain("Contract checks failed");
  expect((await local<{deliverable:{revisions:unknown[]}}>(portal,requester,basePath)).deliverable.revisions).toHaveLength(0);
  await click("Add citation");
  expect(composer()?.querySelector('[aria-label="Exact submission preview"]')).toBeNull();
  await fill("Citation 1 source","Refund ledger");
  await fill("Citation 1 quote","Fixture ledger citation");
  await click("Add checklist item");
  await fill("Checklist item 1","Wording checked with Legal");
  await act(async()=>{need(composer()?.querySelector<HTMLInputElement>('input[type="checkbox"]'),"composer checkbox").click();});
  const grantId=env("MINI_P68_COMPOSE_GRANT");
  const runId=env("MINI_P68_COMPOSE_RUN");
  const evidenceOptions=()=>composer()?.querySelector('[aria-label="Evidence reference options"]');
  await fill("Reported Agent run (optional)",runId);
  await click("Find eligible evidence");
  await vi.waitFor(()=>expect(evidenceOptions()?.textContent).toContain("Allowed fixture reference"));
  expect(evidenceOptions()?.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  expect(evidenceOptions()?.textContent).not.toContain("Not a selectable fixture");
  const declare=async()=>{ await act(async()=>{ need(evidenceOptions()?.querySelector<HTMLInputElement>('input[type="checkbox"]'),"evidence checkbox").click(); }); };
  await declare();
  await fill("Reported Agent run (optional)","another-named-run");
  expect(composer()?.textContent).toContain("Changing the run cleared its declared references");
  await click("Find eligible evidence");
  await vi.waitFor(()=>expect(evidenceOptions()?.textContent).toContain("No grants for this run"));
  await fill("Reported Agent run (optional)",runId);
  await click("Find eligible evidence");
  await vi.waitFor(()=>expect(evidenceOptions()?.textContent).toContain("Allowed fixture reference"));
  const remaining=need(evidenceOptions()?.querySelector<HTMLInputElement>('input[type="checkbox"]'),"evidence checkbox");
  expect(remaining.checked).toBe(false);
  await declare();
  await preview();
  expect(composer()?.querySelector('[aria-label="Preview evidence references"]')?.textContent).toContain("Allowed fixture reference");
  expect(composer()?.textContent).toContain("Contract checks passed");
  expect(composer()?.querySelector('[aria-label="Exact report content"]')?.textContent).toContain("Fixture ledger citation");
  await click("Submit reviewed report");
  const competing={title:"Separate earlier report",sections:[{heading:"Findings",body:"A separate fixture"}]};
  await local(portal,provider,`${basePath}/submit`,"POST",competing);
  await click("Confirm report submission");
  await vi.waitFor(()=>expect(composer()?.textContent).toContain("Preview the exact report again"));
  expect(fx.receipts.size).toBe(0);
  expect(composer()?.querySelector<HTMLInputElement>('input[maxlength="200"]')?.value).toBe("Provider reviewed report");
  await click("Refresh submission context");
  await click("Find eligible evidence");
  await vi.waitFor(()=>expect(evidenceOptions()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true));
  await preview();
  await click("Submit reviewed report");
  await click("Confirm report submission");
  await vi.waitFor(()=>expect(composer()?.textContent).toContain("Portal did not confirm the submission"));
  expect(fx.receipts.size).toBe(1);
  expect(JSON.stringify([...fx.receipts.values()])).not.toContain("Synthetic finding");
  await act(async()=>{render(null,root);});
  await showOrder("provider",to);
  await click("Prepare delivery report");
  fx.kv.compareExchange.mockRejectedValueOnce(new Error("Fixture could not clear this device's check"));
  await click("Check exact submission");
  await vi.waitFor(()=>expect(composer()?.textContent).toContain("Report submitted as revision 2"));
  await vi.waitFor(()=>expect(composer()?.textContent).toContain("Retry local cleanup"));
  expect(fx.receipts.size).toBe(1);
  const portalCalls = fx.request.mock.calls.length;
  await click("Retry local cleanup");
  await vi.waitFor(()=>expect(fx.receipts.size).toBe(0));
  expect(fx.request.mock.calls).toHaveLength(portalCalls);
  expect(composer()?.textContent).toContain("Report submitted as revision 2");
  await showOrder("requester",from);
  await choose(2);
  await vi.waitFor(()=>expect(text()).toContain("Provider reviewed report · revision 2"));
  expect(text()).toContain("Fixture ledger citation");
  expect(text()).toContain("No decision on this revision");
  expect(report()?.querySelector('[aria-label="Declared evidence references"]')?.textContent).toContain(grantId);
  expect(text()).not.toContain("Private synthetic excerpt never included in a report.");
  await click("Accept delivery");
  await click("Confirm delivery decision");
  await vi.waitFor(()=>expect(text()).toContain("Accepted by priya"));
  const lifecycle=await local<{grants:{retainedReport?:unknown}[]}>(portal,requester,`/work-orders/${id}/evidence-lifecycle`);
  expect(lifecycle.grants.filter(item=>item.retainedReport)).toMatchObject([
    {id:grantId,recordedReads:1,retainedReport:{revision:2,relationship:"declared_and_accepted"}},
  ]);
  expect(fx.request.mock.calls.some(c=>String(c[2]).includes("/evidence-grants"))).toBe(false);
  expect(fx.request.mock.calls.filter(c=>c[1]==="POST" && String(c[2]).endsWith("/submit-reviewed"))).toHaveLength(2);
  expect(fx.request.mock.calls.filter(c=>c[1]==="GET" && String(c[2]).includes("/submissions/"))).toHaveLength(2);
});

it.each([
  { add: "Add section", remove: "Remove section 2", field: /^Section [0-9]+ heading$/, initial: 1, keep: ["First", "Third"] },
  { add: "Add citation", remove: "Remove citation 1", field: /^Citation [0-9]+ source$/, initial: 0, keep: ["Second", "Third"] },
  { add: "Add checklist item", remove: "Remove checklist item 1", field: /^Checklist item [0-9]+$/, initial: 0, keep: ["Second", "Third"] },
])("keeps adjacent delivery draft rows after a repeated $remove", async ({ add, remove, field, initial, keep }) => {
  fx.request.mockImplementation((_account, method, path) => {
    if (method !== "GET" || !path.endsWith("/submission-context")) throw new Error("Unexpected write");
    return { workOrderId: "order", deliverableId: "dlv_fixture", contractVersion: 1, latestRevision: null, checks: [] };
  });
  setAccount("provider");
  await act(async () => render(h(DeliverySubmission, {
    account: "provider", person: "fixture", workspace: "support", order: "order", onClose: vi.fn(),
  }), root));
  for (let i = initial; i < 3; i++) await click(add);
  const fields = () => [...root.querySelectorAll("label")].filter(label => field.test(label.textContent?.trim() ?? ""))
    .map(label => need(label.querySelector("input"), "draft field"));
  for (const [i, value] of ["First", "Second", "Third"].entries()) await act(() => {
    const input = need(fields()[i], "draft field");
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const button = need([...root.querySelectorAll("button")].find(el => el.textContent === remove), remove);
  await act(() => { button.click(); button.click(); });
  expect(fields().map(input => input.value)).toEqual(keep);
  expect(fx.request.mock.calls.map(call => call[1])).toEqual(["GET"]);
});

it("keeps unfinished delivery text off Portal until a user previews and confirms the complete draft", async () => {
  const reviewBinding = "a".repeat(64), artifactDigest = "b".repeat(64);
  const previews: unknown[] = [], submissions: unknown[] = [];
  fx.request.mockImplementation((_account, method, path, body) => {
    const shared = { workOrderId:"order", deliverableId:"dlv_fixture", contractVersion:1 };
    if (method === "GET" && path.endsWith("/submission-context")) return { ...shared, latestRevision:null, checks:[] };
    if (method === "POST" && path.endsWith("/submit-preview")) {
      const { run, ...artifact } = body;
      previews.push(artifact);
      return { ...shared, submitted:false, baseRevision:null, candidateRevision:1, reviewBinding, artifactDigest, artifact, run:run ?? null, checks:{passed:true,results:[]} };
    }
    if (method === "POST" && path.endsWith("/submit-reviewed")) {
      submissions.push(body);
      return { ...shared, reviewBinding, artifactDigest, revision:1 };
    }
    throw new Error("Unexpected delivery route");
  });
  setAccount("provider");
  await act(() => render(h(DeliverySubmission, { account:"provider", person:"fixture", workspace:"support", order:"order", onClose:vi.fn() }),root));
  await vi.waitFor(() => expect(root.textContent).toContain("Report draft"));
  const field = (label:string) => need([...root.querySelectorAll("label")].find(l=>l.textContent?.trim()===label)?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea"), label);
  const fill = (el: HTMLInputElement | HTMLTextAreaElement, value:string) => {
    el.value = value; el.dispatchEvent(new Event("input",{bubbles:true}));
  };
  const press = (label:string) => need([...root.querySelectorAll("button")].find(b=>b.textContent?.trim()===label),label).click();
  const details = field("Section 1 text");
  await act(() => {
    fill(field("Report title"),"Report");
    fill(field("Section 1 heading"),"Results");
    details.dispatchEvent(new Event("compositionstart",{bubbles:true}));
    fill(details,"途中");
  });
  await act(() => { press("Preview delivery report"); });
  expect(previews).toEqual([]);
  await act(() => {
    details.value = "確認済み";
    details.dispatchEvent(new Event("compositionend",{bubbles:true}));
  });
  await click("Preview delivery report");
  expect(previews).toMatchObject([{ sections:[{ heading:"Results",body:"確認済み" }] }]);
  await click("Submit reviewed report");
  await act(() => {
    details.dispatchEvent(new Event("compositionstart",{bubbles:true}));
    press("Confirm report submission");
  });
  expect(submissions).toEqual([]);
  await act(() => { details.dispatchEvent(new Event("compositionend",{bubbles:true})); });
  await click("Preview delivery report");
  await click("Submit reviewed report");
  await click("Confirm report submission");
  await vi.waitFor(() => expect(root.textContent).toContain("Report submitted as revision 1"));
  expect(submissions).toMatchObject([{ draft:{ sections:[{ heading:"Results",body:"確認済み" }] } }]);
});

it.each([false,true])("keeps a confirmed delivery receipt visible after local cleanup fails (other view: %s)", async (otherView) => {
  const reviewBinding = "a".repeat(64), artifactDigest = "b".repeat(64);
  const shared = { workOrderId:"order", deliverableId:"dlv_fixture", contractVersion:1 };
  fx.request.mockImplementation((_account, method, path, body) => {
    if (method === "GET" && path.endsWith("/submission-context")) return { ...shared, latestRevision:null, checks:[] };
    if (method === "POST" && path.endsWith("/submit-preview")) {
      const { run, ...artifact } = body;
      return { ...shared, submitted:false, baseRevision:null, candidateRevision:1, reviewBinding, artifactDigest, artifact, run:run ?? null, checks:{passed:true,results:[]} };
    }
    if (method === "POST" && path.endsWith("/submit-reviewed")) {
      fx.kv.compareExchange.mockRejectedValueOnce(new Error("Fixture local storage failed after confirmation"));
      return { ...shared, reviewBinding, artifactDigest, revision:1 };
    }
    throw new Error("Unexpected delivery route");
  });
  setAccount("provider");
  await act(() => render(h(DeliverySubmission, { account:"provider", person:"fixture", workspace:"support", order:"order", onClose:vi.fn() }),root));
  await vi.waitFor(() => expect(root.textContent).toContain("Report draft"));
  const fill = (label:string, value:string) => {
    const field = need([...root.querySelectorAll("label")].find(l=>l.textContent?.trim()===label)?.querySelector("input"),label);
    field.value = value; field.dispatchEvent(new Event("input",{bubbles:true}));
  };
  await act(() => { fill("Report title","Report"); fill("Section 1 heading","Results"); });
  await click("Preview delivery report");
  await click("Submit reviewed report");
  await click("Confirm report submission");
  await vi.waitFor(() => expect(root.textContent).toContain("Retry local cleanup"));
  expect(root.textContent).toContain("Report submitted as revision 1");
  expect(root.textContent).not.toContain("Portal did not confirm");
  expect(fx.receipts.size).toBe(1);
  const calls = fx.request.mock.calls.length;
  const marker = need(fx.receipts.entries().next().value, "confirmation marker");
  const newer = { ...(marker[1] as Record<string,unknown>), reviewBinding:"c".repeat(64) };
  if (otherView) fx.receipts.set(marker[0],newer);
  await click("Retry local cleanup");
  await vi.waitFor(() => expect(root.textContent).not.toContain("Retry local cleanup"));
  if (otherView) expect(fx.receipts.get(marker[0])).toEqual(newer);
  else expect(fx.receipts.size).toBe(0);
  expect(fx.request.mock.calls).toHaveLength(calls);
  expect(root.textContent).toContain("Report submitted as revision 1");
  expect(root.textContent).not.toContain("Retry local cleanup");
});

it.each(["cancel", "edit", "back"] as const)("keeps the delivery private when %s retires its old confirmation", async action => {
  const reviewBinding = "a".repeat(64), artifactDigest = "b".repeat(64);
  const deliverableId = "dlv_fixture", workOrderId = "order";
  const submissions: unknown[] = [];
  fx.kv.compareExchange.mockClear();
  fx.request.mockImplementation((_account, method, path, body) => {
    if (method === "GET" && path.endsWith("/submission-context"))
      return { workOrderId, deliverableId, contractVersion: 1, latestRevision: null, checks: [] };
    if (method === "POST" && path.endsWith("/submit-preview")) {
      const { run, ...artifact } = body;
      return { submitted:false, workOrderId,deliverableId,contractVersion:1,baseRevision:null,candidateRevision:1,
        reviewBinding,artifactDigest,artifact,run:run ?? null,checks:{passed:true,results:[]} };
    }
    if (method === "POST" && path.endsWith("/submit-reviewed")) {
      submissions.push(body);
      return { workOrderId,deliverableId,reviewBinding,artifactDigest,revision:1 };
    }
    throw new Error("Unexpected delivery route");
  });
  setAccount("provider");
  const onClose = vi.fn();
  const reopen = async () => {
    await act(async () => render(h(DeliverySubmission, {
      account: "provider", person: "fixture", workspace: "support", order: workOrderId, onClose,
    }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Report draft"));
  };
  await reopen();
  const fill = (label: string, value: string) => {
    const field = need([...root.querySelectorAll("label")].find(l => l.textContent?.trim() === label)?.querySelector("input"), label);
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const find = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  await act(() => { fill("Report title", "Earlier report"); fill("Section 1 heading", "Findings"); });
  await click("Preview delivery report");
  await click("Submit reviewed report");
  const stale = find("Confirm report submission");
  const clickReady = () => vi.waitFor(() => expect(find("Preview delivery report").disabled).toBe(false));
  await act(async () => {
    if (action === "cancel") find("Cancel report submission").click();
    else if (action === "back") find("Back to timeline").click();
    else fill("Report title", "Edited report");
    stale.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(submissions).toEqual([]);
  expect(fx.kv.compareExchange).not.toHaveBeenCalled();
  expect(fx.receipts.size).toBe(0);

  if (action === "back") {
    expect(onClose).toHaveBeenCalledOnce();
    await act(() => render(null, root));
    await reopen();
  } else await clickReady();
  await act(() => { fill("Report title", "Freshly reviewed report"); fill("Section 1 heading", "Findings"); });
  await click("Preview delivery report");
  expect(root.querySelector('[aria-label="Exact submission preview"]')?.textContent).toContain("Freshly reviewed report");
  await click("Submit reviewed report");
  await click("Confirm report submission");
  await vi.waitFor(() => expect(root.textContent).toContain("Report submitted as revision 1"));
  expect(submissions).toEqual([{ reviewBinding,draft:expect.objectContaining({ title:"Freshly reviewed report" }) }]);
  expect(fx.receipts.size).toBe(0);
});

it("distinguishes an exact undecided receipt from a failed approval and checks again read-only", async () => {
  const copy = { ...fakeRevision(2, "Chosen report"), canReview: true };
  let recorded = false;
  let exactReads = 0;
  const verdict = { decision: "accepted", reasons: [], by: { name: "Reviewer" }, at: 2 };
  fx.request.mockImplementation(async (_account, method, path) => {
    if (path.endsWith("/work-orders")) return { sent: [fakeOrder], received: [] };
    if (path.endsWith("/timeline")) return fakeTimeline;
    if (method === "POST" && path.endsWith("/revisions/2/decision")) throw { code: "network_error", status: 0, message: "Fixture lost reply" };
    if (method === "GET" && path.endsWith("/revisions/2")) {
      exactReads++;
      return { ...copy, revision: { ...copy.revision, verdict: recorded ? verdict : null } };
    }
    throw new Error("Unexpected fixture route");
  });
  await show("author", "eng");
  await click("View timeline for Fixture work (order)");
  await choose(2);
  await click("Accept delivery");
  await click("Confirm delivery decision");
  await vi.waitFor(() => expect(text()).toContain("Portal did not confirm the decision"));
  await click("Check this exact decision");
  await vi.waitFor(() => expect(text()).toContain("Portal has not recorded a decision for this exact revision. Nothing was sent again."));
  expect(report()?.querySelector('[aria-label="Delivery review controls"]')).toBeNull();
  expect(exactReads).toBe(2);
  recorded = true;
  await click("Check this exact decision");
  await vi.waitFor(() => expect(text()).toContain("Portal shows the recorded decision for this exact revision."));
  expect(text()).toContain("Accepted by Reviewer");
  expect(exactReads).toBe(3);
  expect(fx.request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

it.each([false, true])("reconciles a delivery decision after a failed exact check (recorded: %s)", async recorded => {
  const copy = { ...fakeRevision(2, "Chosen report"), canReview: true };
  const verdict = { decision: "accepted", reasons: [], by: { name: "Reviewer" }, at: 2 };
  const path = "/work-orders/order/deliverable/revisions/2";
  let exactReads = 0;
  fx.request.mockImplementation(async (_account, method, route) => {
    if (route.endsWith("/work-orders")) return { sent: [fakeOrder], received: [] };
    if (route.endsWith("/timeline")) return fakeTimeline;
    if (method === "POST" && route === path + "/decision") throw { code: "network_error", status: 0, message: "Fixture lost reply" };
    if (method === "GET" && route === path) {
      if (++exactReads === 2) throw { code: "network_error", status: 0, message: "Fixture failed the first decision read" };
      return { ...copy, revision: { ...copy.revision, verdict: exactReads === 3 && recorded ? verdict : null } };
    }
    throw new Error("Unexpected fixture route");
  });
  await show("decision-retry-fixture", "eng");
  await click("View timeline for Fixture work (order)");
  await choose(2);
  await click("Accept delivery");
  await click("Confirm delivery decision");
  await vi.waitFor(() => expect(text()).toContain("Portal did not confirm the decision"));
  await click("Check this exact decision");
  await vi.waitFor(() => expect(text()).toContain("Fixture failed the first decision read"));
  await click("Retry report");
  await vi.waitFor(() => expect(text()).toContain("Chosen report"));
  const message = recorded ? "Portal shows the recorded decision for this exact revision."
    : "Portal has not recorded a decision for this exact revision. Nothing was sent again.";
  expect(text(), "Retry must reconcile the exact delivery decision").toContain(message);
  expect(text()).not.toContain("Portal did not confirm the decision");
  expect(text().includes("Accepted by Reviewer")).toBe(recorded);
  expect(report()?.querySelector('[aria-label="Delivery review controls"]')).toBeNull();
  expect(fx.request.mock.calls.filter(([, method, route]) => method === "GET" && route === path)).toHaveLength(3);
  expect(fx.request.mock.calls.filter(([, method]) => method === "POST").map(c => c[2])).toEqual([path + "/decision"]);
});

it.each([false, true])("can retry an unreadable delivery check before exposing a draft (pending: %s)", async pending => {
  const prior = { v: 1, deliverableId: "dlv_fixture", reviewBinding: "a".repeat(64),
    artifactDigest: "b".repeat(64), expectedRevision: 1 };
  fx.kv.get.mockRejectedValueOnce(new Error("Delivery check temporarily unavailable"));
  fx.request.mockImplementation((_account, method, path) => {
    if (method !== "GET" || !path.endsWith("/submission-context")) throw new Error("Unexpected Portal operation");
    return { workOrderId: "order", deliverableId: "dlv_fixture", contractVersion: 1, latestRevision: null, checks: [] };
  });
  setAccount("provider");
  await act(() => render(h(DeliverySubmission, {
    account: "provider", person: "fixture", workspace: "support", order: "order", onClose: vi.fn(),
  }), root));
  await vi.waitFor(() => expect(root.querySelector("[role=alert]")).not.toBeNull());
  expect(root.textContent).not.toContain("Report draft");
  expect(fx.request).not.toHaveBeenCalled();
  expect([...root.querySelectorAll("button")].some(b => b.textContent === "Retry delivery check"), "missing Retry delivery check").toBe(true);
  fx.kv.get.mockImplementationOnce(async () => pending ? prior : undefined);
  await click("Retry delivery check");
  await vi.waitFor(() => expect(root.textContent).toContain(pending ? "Check exact submission" : "Report draft"));
  if (pending) {
    expect(root.textContent).not.toContain("Report draft");
    expect(fx.request).not.toHaveBeenCalled();
  } else {
    expect(fx.request.mock.calls.map(call => call[1])).toEqual(["GET"]);
  }
});

it("keeps active report composition mounted until a deliberate context refresh", async () => {
  let reads = 0;
  fx.request.mockImplementation((_account, method, path) => {
    if (method === "GET" && path.endsWith("/submission-context")) {
      return { workOrderId:"order", deliverableId:"dlv_fixture", contractVersion:++reads, latestRevision:null, checks:[] };
    }
    throw new Error("Unexpected delivery route");
  });
  setAccount("provider");
  await act(() => render(h(DeliverySubmission, { account:"provider", person:"fixture", workspace:"support", order:"order", onClose:vi.fn() }),root));
  const reportText = () => root.querySelector<HTMLTextAreaElement>("textarea");
  await vi.waitFor(() => expect(root.textContent).toContain("Agreed contract revision 1."));
  const before = need(reportText(), "report section text");
  const refresh = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Refresh submission context"), "refresh submission context");
  clearPortalGetCache();
  await act(() => {
    before.dispatchEvent(new Event("compositionstart", { bubbles:true }));
    before.value = "途中";
    refresh.click();
  });
  expect(reads, "Context refresh must wait for composed report text").toBe(1);
  expect(reportText()).toBe(before);
  await act(() => {
    before.value = "確認済み";
    before.dispatchEvent(new Event("compositionend", { bubbles:true }));
  });
  await click("Refresh submission context");
  await vi.waitFor(() => expect(root.textContent).toContain("Agreed contract revision 2."));
  expect(reportText()?.value).toBe("確認済み");
  expect(fx.request.mock.calls.map(([, method]) => method)).toEqual(["GET","GET"]);
  expect(fx.receipts.size).toBe(0);
});

it.each(["unavailable", "forbidden-503", "network-403", "mismatch", "initial", "left"] as const)(
  "shows only the current authored report text after a temporary submission context failure (%s)", async kind => {
    let reads = 0;
    let release!: (value: unknown) => void;
    const held = new Promise(resolve => { release = resolve; });
    const context = { workOrderId: "order", deliverableId: "dlv_fixture", contractVersion: 1,
      latestRevision: null, checks: [{ name: "Server contract text" }] };
    const fail = { status: 503, code: "unavailable", message: "Fixture submission context unavailable" };
    const writes = fx.kv.compareExchange.mock.calls.length;
    fx.request.mockImplementation(async (_account, method, path) => {
      if (method !== "GET" || !path.endsWith("/submission-context")) throw new Error("Unexpected fixture route");
      if (++reads === 1) {
        if (kind === "initial") throw fail;
        return context;
      }
      if (reads > 2) return context;
      if (kind === "mismatch") return { ...context, workOrderId: "different-order" };
      if (kind === "left") return held;
      if (kind === "forbidden-503") throw { ...fail, code: "forbidden" };
      if (kind === "network-403") throw { ...fail, status: 403, code: "network_error" };
      throw fail;
    });
    const fallback = () => root.querySelector('[aria-label="Unsent report text"]');
    const field = (label: string) => need([...root.querySelectorAll("label")].find(node => node.textContent?.startsWith(label))
      ?.querySelector("input,textarea") as HTMLInputElement | HTMLTextAreaElement | undefined, label);
    const type = async (label: string, value: string) => {
      const input = field(label);
      await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    setAccount("provider");
    await act(() => render(h(DeliverySubmission, { account: "provider", person: "fixture", workspace: "support", order: "order", onClose: vi.fn() }), root));
    if (kind === "initial") {
      await vi.waitFor(() => expect(root.textContent).toContain("Fixture submission context unavailable"));
      expect(fallback()).toBeNull();
      expect(fx.request.mock.calls).toHaveLength(1);
      return;
    }
    await vi.waitFor(() => expect(root.textContent).toContain("Server contract text"));
    await type("Report title", "Authored only");
    await type("Section 1 heading", "Restore notes");
    await type("Section 1 text", "  Keep this text.  ");
    await click("Add citation");
    await type("Citation 1 source", "Excluded citation");
    await type("Reported Agent run", "EXCLUDED-RUN");
    clearPortalGetCache();
    await click("Refresh submission context");
    if (kind === "left") {
      await act(async () => { setAccount("other-provider"); release(context); });
      expect(fallback()).toBeNull();
      expect(root.textContent).not.toContain("Authored only");
    } else {
      await vi.waitFor(() => expect(root.querySelector('[role="alert"]')).not.toBeNull());
      if (kind === "unavailable") {
        expect(fallback(), "Temporary context failure must leave authored report text readable").not.toBeNull();
        expect([...fallback()!.querySelectorAll("pre")].map(e => e.textContent)).toEqual(["Authored only", "Restore notes", "  Keep this text.  "]);
        expect(fallback()?.textContent).not.toMatch(/Excluded citation|EXCLUDED-RUN|Server contract text/);
        expect(root.textContent).not.toContain("Preview delivery report");
        await click("Reload submission context");
        await vi.waitFor(() => expect(field("Report title").value).toBe("Authored only"));
        expect(field("Section 1 text").value).toBe("  Keep this text.  ");
        expect(fallback()).toBeNull();
        expect(fx.request.mock.calls).toHaveLength(3);
      } else {
        expect(fallback()).toBeNull();
        expect(root.textContent).not.toContain("Authored only");
        expect(root.textContent).not.toContain("Preview delivery report");
        expect(fx.request.mock.calls).toHaveLength(2);
      }
    }
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect(fx.kv.compareExchange.mock.calls).toHaveLength(writes);
  });

const followUpAt = Date.UTC(2026, 11, 15, 10);
const followUpScope = { org: "org-fixture", actor: "manager", workspace: "eng", origin: "https://portal.test" };
const taskA = "tsk_" + "a".repeat(32);
const taskB = "tsk_" + "b".repeat(32);
const followUpResponse = (id = taskA, title = "Follow-up notes review") => ({
  v: 1, orgId: followUpScope.org, requesterWorkspaceId: "eng", workOrderId: "order", revision: 2,
  acceptedAt: followUpAt, task: { id, title }, project: { id: "prj_fixture", name: "Roadmap project" },
});
const followUpUri = (id = taskA) => `/api/v1/portal/requester/orgs/org-fixture/work-orders/order/deliverable/revisions/2/follow-up-task-preview?taskId=${id}&expectedBinding=${"b".repeat(64)}`;
const followUpSection = () => report()?.querySelector('section[aria-label="Follow-up task preview"]');
const followUpText = () => followUpSection()?.textContent ?? "";
const taskField = () => followUpSection()?.querySelector("input");
const editTask = async (v: string) => {
  await vi.waitFor(() => expect(taskField(), "Missing exact Mini task ID field").toBeDefined(), { timeout: 400 });
  await act(async () => {
    const input = need(taskField(), "exact task ID");
    input.value = v;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const holdFollowUp = () => {
  let release!: (data: unknown) => void;
  const read = new Promise<unknown>(resolve => { release = resolve; });
  return { read, release };
};
const paintFollowUp = async (account = "requester", actor = "manager", scope: typeof followUpScope | null = followUpScope, workspace = "eng") => {
  setAccount(account);
  await act(async () => { render(h(WorkOrderHistory, { key: [account,workspace,actor].join("/"),
    account, workspace, person: actor, workspaceName: "Fixture", followUp: scope ?? undefined, onClose: vi.fn() }), root); });
};
const followUpFixture = (opt: { workspace?: string; orderStatus?: string; accepted?: boolean; superseded?: boolean } = {}) => {
  const selected = { ...fakeOrder, status: opt.orderStatus ?? "delivered" };
  const receiving = opt.workspace === "support";
  fx.request.mockImplementation(async (_account, method, path) => {
    if (method !== "GET") throw new Error("A follow-up preview must never write.");
    if (path === "/workspaces/eng/work-orders" || path === "/workspaces/support/work-orders") return {
      sent: receiving ? [] : [selected], received: receiving ? [selected] : [],
    };
    if (path === "/work-orders/order/timeline") return fakeTimeline;
    if (path === "/work-orders/order/deliverable/revisions/2" || path === "/work-orders/order/deliverable/revisions/1") {
      const number = Number(path.at(-1));
      const fake = fakeRevision(number, "Already opened accepted report");
      return { ...fake, revision: { ...fake.revision,
        checks: { ...fake.revision.checks, superseded: opt.superseded ?? number === 1 },
        verdict: opt.accepted === false ? null : { decision: "accepted", by: {name: "Reviewer"}, reasons: [], at: followUpAt },
      }};
    }
    throw new Error("Unexpected ordinary fixture read " + path);
  });
};
const openFollowUpFixture = async (opt: Parameters<typeof followUpFixture>[0] = {}, scope: typeof followUpScope | null = followUpScope, rev = 2) => {
  followUpFixture(opt);
  await paintFollowUp("requester", "manager", scope, opt.workspace);
  await click("View timeline for Fixture work (order)");
  await choose(rev);
  await vi.waitFor(() => expect(text()).toContain("Already opened accepted report"));
};

it("#3425 previews one deliberately entered task ID after the exact accepted report, without linking it", async () => {
  fx.fresh.mockResolvedValueOnce(followUpResponse());
  await openFollowUpFixture();
  expect(fx.fresh).not.toHaveBeenCalled();
  await editTask("https://portal.test/tasks/" + taskA);
  const button = () => [...(followUpSection()?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Check follow-up task");
  expect(button()?.disabled).toBe(true);
  await editTask("Follow-up notes review");
  expect(button()?.disabled).toBe(true);
  expect(fx.fresh).not.toHaveBeenCalled();
  await editTask(taskA);
  const before = fx.request.mock.calls.length;
  await act(async () => { button()?.click(); button()?.click(); });
  expect(fx.fresh.mock.calls).toEqual([["GET", followUpUri(), undefined, { cache: "no-store", signal: expect.any(AbortSignal) }]]);
  await vi.waitFor(() => expect(followUpText()).toContain("Follow-up notes review · Roadmap project"));
  expect(followUpText()).toContain("Accepted report revision 2");
  expect(followUpSection()?.querySelector("time")?.dateTime).toBe(new Date(followUpAt).toISOString());
  expect(followUpText()).toContain("No link was created.");
  expect(followUpText()).not.toContain("b".repeat(64));
  expect(followUpText()).not.toContain("a".repeat(64));
  expect(followUpSection()?.querySelector("a")).toBeNull();
  expect(fx.request.mock.calls).toHaveLength(before);
  expect(fx.receipts.size).toBe(0);
});

it("#3425 drops a delayed old task result after a deliberate edit and permits the newly entered exact task", async () => {
  const old = holdFollowUp();
  fx.fresh.mockReturnValueOnce(old.read).mockResolvedValueOnce(followUpResponse(taskB, "Current follow-up task"));
  await openFollowUpFixture();
  await editTask(taskA);
  await click("Check follow-up task");
  const oldSignal = fx.fresh.mock.calls[0]?.[3].signal;
  await editTask(taskB);
  expect(oldSignal.aborted).toBe(true);
  await click("Check follow-up task");
  await vi.waitFor(() => expect(followUpText()).toContain("Current follow-up task"));
  await act(async () => { old.release(followUpResponse(taskA, "Old private label")); });
  expect(followUpText()).toContain("Current follow-up task");
  expect(followUpText()).not.toContain("Old private label");
  expect(fx.fresh.mock.calls.map(([, path]) => path)).toEqual([followUpUri(), followUpUri(taskB)]);
});

it("#3425 removes prior success when further replies are malformed, unavailable, or denied", async () => {
  fx.fresh.mockResolvedValueOnce(followUpResponse())
    .mockResolvedValueOnce(followUpResponse(taskB, "Wrong task"))
    .mockResolvedValueOnce({ ...followUpResponse(), acceptedAt: followUpAt - 1, task: { id: taskA, title: "Wrong time" } })
    .mockResolvedValueOnce({ ...followUpResponse(), body: "Private fixture text" })
    .mockRejectedValueOnce({ status: 404, code: "not_found", message: "No such endpoint." })
    .mockRejectedValueOnce({ status: 403, code: "forbidden", message: "Fixture internal detail" });
  await openFollowUpFixture();
  await editTask(taskA);
  await click("Check follow-up task");
  await vi.waitFor(() => expect(followUpText()).toContain("Roadmap project"));
  for (const message of [
    "Portal could not verify this preview.", "Portal could not verify this preview.", "Portal could not verify this preview.",
    "The exact accepted report or task preview is unavailable.", "Portal did not allow this preview.",
  ]) {
    await click("Check follow-up task");
    await vi.waitFor(() => expect(followUpText()).toContain(message));
    expect(followUpText()).not.toMatch(/Roadmap project|Wrong task|Wrong time|Private fixture text|Fixture internal detail/);
  }
  expect(fx.fresh.mock.calls).toHaveLength(6);
  expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
});

it.each(["account", "actor", "membership", "org", "host workspace", "report revision"] as const)("#3425 retires a held preview across a %s change", async change => {
  const old = holdFollowUp();
  fx.fresh.mockReturnValueOnce(old.read);
  await openFollowUpFixture();
  await editTask(taskA);
  await click("Check follow-up task");
  if (change === "account") await paintFollowUp("other");
  if (change === "actor") await paintFollowUp("requester","other");
  if (change === "membership") await paintFollowUp("requester","manager",null);
  if (change === "org") await paintFollowUp("requester","manager",{ ...followUpScope, org: "other-org" });
  if (change === "host workspace") { fx.host.workspace = "other-space"; await paintFollowUp(); }
  if (change === "report revision") await choose(1);
  await act(async () => { old.release(followUpResponse(taskA, "Old held label")); });
  expect(followUpText()).not.toContain("Old held label");
  expect(taskField()?.value ?? "").toBe("");
  expect(fx.fresh.mock.calls).toHaveLength(1);
  if (change !== "org") expect(followUpSection() ?? null).toBeNull();
});

it.each([
  ["no requesting manager", {}, null, 2],
  ["provider workspace", { workspace:"support" }, { ...followUpScope, workspace:"support" }, 2],
  ["not delivered", { orderStatus:"accepted" }, followUpScope, 2],
  ["not accepted", { accepted:false }, followUpScope, 2],
  ["historical report", {}, followUpScope, 1],
  ["superseded checks", { superseded:true }, followUpScope, 2],
] as const)("#3425 has no preview action for %s", async (_name, opt, scope, rev) => {
  await openFollowUpFixture(opt, scope, rev);
  expect(followUpSection()).toBeNull();
  expect(fx.fresh).not.toHaveBeenCalled();
});

const followUpPortal = process.env.MINI_P3425_PORTAL;
if (followUpPortal) it("checks the real accepted follow-up preview across two teams without writing", async () => {
  const portal = new URL(followUpPortal);
  const org = env("MINI_P3425_ORG"), from = env("MINI_P3425_FROM"), to = env("MINI_P3425_TO");
  const order = env("MINI_P3425_ORDER"), task = env("MINI_P3425_TASK");
  const requester = env("MINI_P3425_REQUESTER"), provider = env("MINI_P3425_PROVIDER"), outsider = env("MINI_P3425_NONMEMBER");
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(portal.origin) || followUpPortal !== portal.origin + "/portal/v1" ||
      ![org, from, to, order].every(value => /^[A-Za-z0-9_-]{1,128}$/.test(value)) || from === to ||
      !/^tsk_[a-f0-9]{32}$/.test(task) || new Set([requester, provider, outsider]).size !== 3) {
    throw new Error("Expected an isolated loopback Portal and distinct synthetic sessions.");
  }
  const exact = `/work-orders/${order}/deliverable/revisions/2`;
  type Who = { user: { id: string }; orgs: { id: string; role: string; workspaces: {id: string; role: string | null}[] }[] };
  type Accepted = { revision: { binding: string; hash: string; verdict: { decision: string; at: number } } };
  const observed: [number, string | undefined][] = [];
  const look = (status: number, cache: string | undefined) => observed.push([status, cache]);
  const localGet = <T,>(token: string, path: string) => local<T>(portal, token, path);
  const who = async (token: string) => {
    const me = await localGet<Who>(token,"/me");
    return { actor: me.user.id, org: need(me.orgs.find(x => x.id === org),"fixture organisation") };
  };
  const lead = await who(requester), supplier = await who(provider), inherited = await who(outsider);
  expect(new Set([lead.actor, supplier.actor, inherited.actor]).size).toBe(3);
  expect(lead.org.role).toBe("member");
  expect(lead.org.workspaces.find(w => w.id === from)?.role).toBe("admin");
  expect(supplier.org.workspaces.find(w => w.id === to)?.role).toBe("member");
  expect(inherited.org.role).toBe("admin");
  expect(inherited.org.workspaces.some(w => w.id === from && w.role)).toBe(false);
  let source: Accepted | undefined;
  const expected = () => `/orgs/${org}/work-orders/${order}/deliverable/revisions/2/follow-up-task-preview?` +
    new URLSearchParams({taskId: task, expectedBinding: need(source,"accepted report").revision.binding});
  const openAs = async (account: string, token: string, workspace: string, actor: string, allowPreview: boolean) => {
    const allowed = [`/workspaces/${workspace}/work-orders`, `/work-orders/${order}/timeline`, exact];
    fx.request.mockImplementation(async (a, method, path, body) => {
      expect([a, method, body]).toEqual([account,"GET",undefined]);
      expect(allowed).toContain(path);
      const record = await localGet<Accepted>(token,path);
      if (path === exact && allowPreview) source = record;
      return record;
    });
    await paintFollowUp(account, actor, allowPreview ? { org, actor, workspace, origin: portal.origin } : null, workspace);
    await click(`View timeline for Summarise refund tickets for 1.4 (${order})`);
    await choose(2);
    await vi.waitFor(() => expect(text()).toContain("Accepted fixture report · revision 2"));
  };

  const initialWrites = fx.kv.compareExchange.mock.calls.length;
  fx.fresh.mockImplementation(async (method,path,body,opts) => {
    const endpoint = expected();
    expect([method,path,body,opts]).toEqual(["GET","/api/v1/portal/requester"+endpoint,undefined,{cache:"no-store",signal:expect.any(AbortSignal)}]);
    return local(portal,requester,endpoint,"GET",undefined,look);
  });
  await openAs("requester",requester,from,lead.actor,true);
  const accepted = need(source,"accepted report").revision;
  expect(accepted.verdict.decision).toBe("accepted");
  expect(fx.fresh).not.toHaveBeenCalled();
  await editTask(task);
  await click("Check follow-up task");
  await vi.waitFor(() => expect(followUpText()).toContain("Follow-up wire fixture · Mini 1.4"));
  expect(followUpText()).toContain("Accepted report revision 2");
  expect(followUpSection()?.querySelector("time")?.dateTime).toBe(new Date(accepted.verdict.at).toISOString());
  expect(followUpText()).toContain("No link was created.");
  expect(followUpSection()?.querySelector("a")).toBeNull();
  expect(followUpText()).not.toContain(accepted.hash);
  expect(followUpText()).not.toContain(accepted.binding);
  expect(followUpText()).not.toMatch(/Private (requesting|providing)-task fixture notes|Forty tickets in three themes/);
  expect(observed).toEqual([[200,"no-store"]]);

  await openAs("provider",provider,to,supplier.actor,false);
  expect(followUpSection()).toBeNull();
  expect(text()).not.toContain("Follow-up wire fixture");
  await openAs("inherited-admin",outsider,from,inherited.actor,false);
  expect(followUpSection()).toBeNull();
  expect(text()).not.toContain("Follow-up wire fixture");
  await expect(local(portal,outsider,expected(),"GET",undefined,look)).rejects.toEqual({
    status:404, code:"not_found", message:"The accepted result or destination task is unavailable.",
  });
  expect(observed).toEqual([[200,"no-store"],[404,"no-store"]]);
  expect(fx.fresh).toHaveBeenCalledTimes(1);
  expect(fx.kv.compareExchange.mock.calls).toHaveLength(initialWrites);
}, 15_000);
