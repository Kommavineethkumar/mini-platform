import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";
const t = await setup();
try {
 const {page,frame} = await t.open("dev.mini.focus",{w:280});
 // 324c9f61 redesigned the setup card: "Add a custom preset"/"Preset name"/"Save preset" became "Custom preset" (now "Add or remove a length")/"Name"/"Save";
 // a preset button ("35m · Writing") that started a block at once became a duration toggle ("35m", the preset's name in its
 // title) plus a "Start 35m focus" button (apps/focus/test/ui.test.tsx in that commit asserts the new "Start 50m focus"
 // button). Later, merge ab015410 (2026-11-16) changed the completion line from 324c9f61's "Block complete." to the digest
 // summary ('Focused N min on "<title>"', from the worker since d2d025f8) followed by "Take a breath.".
 // In the shell, 324c9f61 also mirrors the session title into an sr-only <h1>, so a running block's heading is read
 // from the timer itself (the "Focus timer" region), where the old script's single heading was.
 const duration = (minutes, title) => frame.getByRole("button",{name:`${minutes}m, ${title}`,exact:true});
 const timerHeading = (name) => frame.getByRole("region",{name:"Focus timer"}).getByRole("heading",{name});
 await check("saves and selects a custom preset",async()=>{
  await frame.getByText("Add or remove a length",{exact:true}).click();
  await frame.getByLabel("Name (optional)",{exact:true}).fill("Writing");
  await frame.getByLabel("Minutes",{exact:true}).fill("35");
  await frame.getByRole("button",{name:"Save",exact:true}).click();
  await duration(35,"Writing").click();
  assert.equal(await duration(35,"Writing").getAttribute("aria-pressed"),"true");
  await frame.getByRole("button",{name:"Start 35m focus"}).click();
  await timerHeading("Writing").waitFor();
  await frame.getByRole("button",{name:"Cancel"}).click();
 });
 await check("starts, pauses, resumes and finishes a block",async()=>{
  await frame.getByLabel("What will you work on? (optional)").fill("Quiet work");
  await duration(25,"Deep block").click();
  await frame.getByRole("button",{name:"Start 25m focus"}).click();
  await timerHeading("Quiet work").waitFor();
  await frame.getByRole("button",{name:"Pause"}).click();
  await frame.getByRole("button",{name:"Resume"}).click();
  await frame.getByRole("button",{name:"Finish early"}).click();
  await frame.locator(".done").filter({hasText:/^Focused (\d+ min|under a minute) on "Quiet work"\. Take a breath\.$/}).waitFor();
 });
 await check("a second start is refused with readable text, not a 500",async()=>{
  // Another view starts a block a moment before this one's Start reaches the host: the worker's designed refusal
  // ("already active", code conflict) must come back as 409 and read as plain text in the view.
  const shellToken = (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
  const token = (await (await fetch(`${t.host.url}/api/v1/apps/dev.mini.focus/token`,{method:"POST",headers:{Authorization:`Bearer ${shellToken}`}})).json()).token;
  const first = () => fetch(`${t.host.url}/api/v1/actions/invoke`,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({action:"focus.session.start.v1",input:{minutes:15,title:"Elsewhere"}})});
  let refused;
  await page.route("**/api/v1/actions/invoke",async(route)=>{
   if (refused || route.request().postDataJSON()?.action !== "focus.session.start.v1") return route.continue();
   assert.equal((await first()).status,200);
   const response = await route.fetch();
   refused = {status:response.status(),body:await response.json()};
   await route.fulfill({response});
  });
  try {
   await frame.getByRole("button",{name:/^Start (another \d+m|\d+m focus)$/}).click();
   const alert = frame.getByRole("alert");
   await alert.filter({hasText:"A focus block is already active"}).waitFor();
   assert.equal(refused?.status,409,JSON.stringify(refused));
   assert.equal(refused.body.error.code,"conflict");
   const text = (await alert.textContent()).trim();
   assert.equal(text,"A focus block is already active");
   assert.doesNotMatch(text,/500|MiniApiError|internal/i);
   // The browser logs the 409 it was sent; that one line is expected, any other console problem still fails the run.
   const expected = "[dev.mini.focus] error: Failed to load resource: the server responded with a status of 409 (Conflict)";
   const at = t.errors.indexOf(expected);
   assert.ok(at >= 0,`expected the refused start in the console log: ${JSON.stringify(t.errors)}`);
   t.errors.splice(at,1);
  } finally { await page.unroute("**/api/v1/actions/invoke"); }
  // The other view's block shows up here; cancel it so the next check starts idle.
  await timerHeading("Elsewhere").waitFor();
  await frame.getByRole("button",{name:"Cancel"}).click();
  await frame.getByRole("button",{name:/^Start \d+m focus$/}).waitFor();
 });
 await check("expires a linked timer and hands off to Capital",async()=>{
  const shellToken = (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
  const token = (await (await fetch(`${t.host.url}/api/v1/apps/dev.mini.focus/token`,{method:"POST",headers:{Authorization:`Bearer ${shellToken}`}})).json()).token;
  const headers = {Authorization:`Bearer ${token}`,"Content-Type":"application/json"};
  const invoke = (action,input) => fetch(`${t.host.url}/api/v1/actions/invoke`,{method:"POST",headers,body:JSON.stringify({action,input})});
  // Capital opens the hour it is given only when it has it, so one is planned there first. The person's own shell does that, as Mini does.
  await t.host.install?.("dev.mini.capital");
  const planned = await fetch(`${t.host.url}/api/v1/actions/invoke`,{method:"POST",headers:{...headers,Authorization:`Bearer ${shellToken}`},body:JSON.stringify({action:"capital.hour.plan.v1",input:{intention:"Linked",category:"Learning",workMode:"human",date:new Date().toLocaleDateString("en-CA"),startTime:"09:00"}})});
  assert.equal(planned.status,200,await planned.clone().text());
  const hourId = JSON.stringify(await planned.json()).match(/"id":"([^"]+)"/)[1];
  assert.equal((await invoke("focus.session.start.v1",{minutes:15,title:"Linked",linkedHourId:hourId})).status,200);
  const get = await fetch(`${t.host.url}/api/v1/cap/storage.kv/get`,{method:"POST",headers,body:JSON.stringify({key:"focus.session"})});
  const session=(await get.json()).value;
  session.endsAt=new Date(Date.now()-1000).toISOString();
  assert.equal((await fetch(`${t.host.url}/api/v1/cap/storage.kv/set`,{method:"POST",headers,body:JSON.stringify({key:"focus.session",value:session})})).status,200);
  await frame.getByRole("button",{name:"Close out hour in Capital"}).click();
  await page.waitForFunction((id)=>window.__shell.messages.some(m=>m.type === "openView" && m.params?.closeHourId === id),hourId);
  const message=await page.evaluate((id)=>window.__shell.messages.find(m=>m.type === "openView" && m.params?.closeHourId === id),hourId);
  assert.equal(message.app,"dev.mini.capital");
  const target=await t.open(message.app,{params:message.params,w:320});
  await target.frame.getByLabel("What happened").waitFor();
  await target.page.close();
 });
} finally {await t.close();}
done(t.errors);
