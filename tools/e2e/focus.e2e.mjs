import { check, done, setup } from "./lib.mjs";
const t = await setup();
try {
 const {frame} = await t.open("dev.mini.focus",{w:280});
 await check("starts, pauses, resumes and finishes a block",async()=>{
  await frame.getByLabel("Intention (optional)").fill("Quiet work");
  await frame.getByRole("button",{name:"25m"}).click();
  await frame.getByRole("heading",{name:"Quiet work"}).waitFor();
  await frame.getByRole("button",{name:"Pause"}).click();
  await frame.getByRole("button",{name:"Resume"}).click();
  await frame.getByRole("button",{name:"Finish early"}).click();
  await frame.getByText("Block complete. Take a breath.").waitFor();
 });
} finally {await t.close();}
done(t.errors);
