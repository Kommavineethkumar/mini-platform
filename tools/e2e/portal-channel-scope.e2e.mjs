// Run from the checkout root with a pinned local Portal CLI and the Bun executable.
// node tools/e2e/portal-channel-scope.e2e.mjs target/debug/mini "$(command -v bun)"
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve,join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
// Append snapshot-delete or agent-answer-read to exercise a snapshot scenario with the same fixture.
const [bin,bun,scenario='channel'] = process.argv.slice(2);
const cases={
  channel: ['src/messages-ui.test.ts','real disposable Portal','MINI_CHANNEL_PORTAL_FIXTURE'],
  'snapshot-delete': ['src/packet-history-ui.test.ts','revoke one exact snapshot on a disposable Portal','MINI_SNAPSHOT_DELETE_FIXTURE'],
  'agent-answer-read': ['src/packet-history-ui.test.ts','reads only the exact project Agent answer fixture','MINI_AGENT_ANSWER_READ_FIXTURE'],
  'teamboard-snapshot': ['test/snapshot-portal.test.tsx','shares one reviewed board snapshot','MINI_TEAMBOARD_SNAPSHOT_FIXTURE','apps/teamboard'],
};
assert(Object.hasOwn(cases,scenario));
assert.equal(createHash('sha256').update(await readFile(bin)).digest('hex'),'1011be63f6f5fbe2a0b604ce05b14a6b41749751f9ae9c16d614525a6dad3272');
const home=await mkdtemp(join(tmpdir(),'mini-portal-channel-'));
const env={HOME:home,MINI_HOME:home,MINI_KEYSTORE:'keyfile',MINI_SHELL_ENV:'0',PATH:'/opt/homebrew/bin:/usr/bin:/bin'};
let portal,stage='start fixture';
try {
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const listen=`127.0.0.1:${socket.address().port}`, base=`http://${listen}`;
  await new Promise(close=>socket.close(close));
  portal=spawn(resolve(bin), ['portal','--data',join(home,'portal'),'--closed','--listen',listen,'--public-url',base],{cwd:home,env,stdio:['ignore','pipe','pipe']});
  let output='',error=false;
  portal.on('error',()=>{error=true;});
  for(const stream of [portal.stdout,portal.stderr]) stream.on('data',b=>{output+=b;});
  let setup;
  for(let i=0;i<100&&!setup&&!error;i++){
    setup=output.includes(`Mini portal running at ${base}`) && /Setup code:\s*([\w-]+)/.exec(output)?.[1];
    if(!setup) await pause(50);
  }
  assert(setup);
  async function post(path,body,token){
    const r=await fetch(`${base}/portal/v1${path}`,{method:'POST',headers:{'Content-Type':'application/json',...(token ? {Authorization:`Bearer ${token}`} : {})},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});
    assert(r.ok);
    return r.json();
  }
  stage='enroll fixture members';
  const owner=await post('/auth/register',{name:'Operator',email:'owner@fixture.test',password:randomUUID(),setupCode:setup});
  const org=(await post('/orgs',{name:'Fixture messages',slug:'fixture-messages'},owner.token)).org.id;
  const workspace=(await post(`/orgs/${org}/workspaces`,{name:'Shared area'},owner.token)).workspace.id;
  const elsewhere=(await post(`/orgs/${org}/workspaces`,{name:'Control area'},owner.token)).workspace.id;
  const project=(await post(`/workspaces/${workspace}/projects`,{name:'Project area',slug:'fixture-area'},owner.token)).project.id;
  const member=async (name,ws)=>{
    const email=`${name.toLowerCase()}@fixture.test`;
    const invite=await post(`/orgs/${org}/invites`,{email,role:'member',workspaceIds:[ws]},owner.token);
    const result=await post('/auth/register',{email,name,password:randomUUID(),inviteToken:invite.token});
    return {id:result.user.id,token:result.token};
  };
  const author=await member('Author',workspace);
  const peer=await member('Teammate',workspace);
  const control=await member('Control',elsewhere);
  stage=`rendered ${scenario} checks`;
  const [file,pattern,key,workdir="apps/portal"]=cases[scenario];
  const test=spawn(resolve(bun),['run','test',file,'-t',pattern],{cwd:resolve(workdir),stdio:'inherit',env:{
    ...env,[key]:JSON.stringify({base:`${base}/portal/v1`,org,workspace,project,author,peer,control}),
    ...(scenario === 'teamboard-snapshot' ? { MINI_TEAMBOARD_READER_BUN: resolve(bun) } : {}),
  }});
  const [status]=await once(test,'exit');
  assert.equal(status,0);
  console.log(`PASS: ${scenario} rehearsal`);
} catch { throw new Error(`Disposable Portal rehearsal stopped at ${stage}`); }
finally {
  if(portal?.pid && portal.exitCode===null && portal.signalCode===null){
    const done=once(portal,'exit');portal.kill('SIGTERM');
    if(!(await Promise.race([done.then(()=>true),pause(6000,false,{ref:false})]))){portal.kill('SIGKILL');await done;}
  }
  await rm(home,{force:true,recursive:true});
}
