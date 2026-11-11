import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";
const t = await setup();
try {
 const {page,frame} = await t.open("dev.mini.focus",{w:280});
 await check("saves and selects a custom preset",async()=>{
  await frame.getByText("Add a custom preset").click();
  await frame.getByLabel("Preset name").fill("Writing");
  await frame.getByLabel("Minutes",{exact:true}).fill("35");
  await frame.getByRole("button",{name:"Save preset"}).click();
  await frame.getByRole("button",{name:"35m · Writing"}).click();
  await frame.getByRole("heading",{name:"Writing"}).waitFor();
  await frame.getByRole("button",{name:"Cancel"}).click();
 });
 await check("starts, pauses, resumes and finishes a block",async()=>{
  await frame.getByLabel("Intention (optional)").fill("Quiet work");
  await frame.getByRole("button",{name:"25m · Deep block"}).click();
  await frame.getByRole("heading",{name:"Quiet work"}).waitFor();
  await frame.getByRole("button",{name:"Pause"}).click();
  await frame.getByRole("button",{name:"Resume"}).click();
  await frame.getByRole("button",{name:"Finish early"}).click();
  await frame.getByText("Block complete. Take a breath.").waitFor();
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
