import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";
const t = await setup();
try {
 const {page,frame} = await t.open("dev.mini.focus",{w:280});
 // 324c9f61 redesigned the setup card: "Add a custom preset"/"Preset name"/"Save preset" became "Custom preset"/"Name"/"Save";
 // a preset button ("35m · Writing") that started a block at once became a duration toggle ("35m", the preset's name in its
 // title) plus a "Start 35m focus" button (apps/focus/test/ui.test.tsx in that commit asserts the new "Start 50m focus"
 // button). Later, merge ab015410 (2026-11-16) changed the completion line from 324c9f61's "Block complete." to the digest
 // summary ('Focused N min on "<title>"', from the worker since d2d025f8) followed by "Take a breath.".
 // In the shell, 324c9f61 also mirrors the session title into an sr-only <h1>, so a running block's heading is read
 // from the timer itself (the "Focus timer" region), where the old script's single heading was.
 const duration = (minutes, title) => frame.getByRole("button",{name:`${minutes}m`,exact:true}).and(frame.locator(`[title="${title}"]`));
 const timerHeading = (name) => frame.getByRole("region",{name:"Focus timer"}).getByRole("heading",{name});
 await check("saves and selects a custom preset",async()=>{
  await frame.getByText("Custom preset",{exact:true}).click();
  await frame.getByLabel("Name",{exact:true}).fill("Writing");
  await frame.getByLabel("Minutes",{exact:true}).fill("35");
  await frame.getByRole("button",{name:"Save",exact:true}).click();
  await duration(35,"Writing").click();
  assert.equal(await duration(35,"Writing").getAttribute("aria-pressed"),"true");
  await frame.getByRole("button",{name:"Start 35m focus"}).click();
  await timerHeading("Writing").waitFor();
  await frame.getByRole("button",{name:"Cancel"}).click();
 });
 await check("starts, pauses, resumes and finishes a block",async()=>{
  await frame.getByLabel("Intention (optional)").fill("Quiet work");
  await duration(25,"Deep block").click();
  await frame.getByRole("button",{name:"Start 25m focus"}).click();
  await timerHeading("Quiet work").waitFor();
  await frame.getByRole("button",{name:"Pause"}).click();
  await frame.getByRole("button",{name:"Resume"}).click();
  await frame.getByRole("button",{name:"Finish early"}).click();
  await frame.getByRole("status").filter({hasText:/^Focused \d+ min on "Quiet work" Take a breath\.$/}).waitFor();
 });
 await check("expires a linked timer and hands off to Capital",async()=>{
  const shellToken = (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
  const token = (await (await fetch(`${t.host.url}/api/v1/apps/dev.mini.focus/token`,{method:"POST",headers:{Authorization:`Bearer ${shellToken}`}})).json()).token;
  const headers = {Authorization:`Bearer ${token}`,"Content-Type":"application/json"};
  const invoke = (action,input) => fetch(`${t.host.url}/api/v1/actions/invoke`,{method:"POST",headers,body:JSON.stringify({action,input})});
  assert.equal((await invoke("focus.session.start.v1",{minutes:15,title:"Linked",linkedHourId:"hour-123"})).status,200);
  const get = await fetch(`${t.host.url}/api/v1/cap/storage.kv/get`,{method:"POST",headers,body:JSON.stringify({key:"focus.session"})});
  const session=(await get.json()).value;
  session.endsAt=new Date(Date.now()-1000).toISOString();
  assert.equal((await fetch(`${t.host.url}/api/v1/cap/storage.kv/set`,{method:"POST",headers,body:JSON.stringify({key:"focus.session",value:session})})).status,200);
  await frame.getByRole("button",{name:"Close out hour in Capital"}).click();
  await page.waitForFunction(()=>window.__shell.messages.some(m=>m.type === "openView" && m.params?.closeHourId === "hour-123"));
  const message=await page.evaluate(()=>window.__shell.messages.find(m=>m.type === "openView" && m.params?.closeHourId === "hour-123"));
  assert.equal(message.app,"dev.mini.capital");
  const target=await t.open(message.app,{params:message.params,w:320});
  await target.frame.getByLabel("Actual activity").waitFor();
  await target.page.close();
 });
} finally {await t.close();}
done(t.errors);
