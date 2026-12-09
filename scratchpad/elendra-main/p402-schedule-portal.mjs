import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { readFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve,join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
const [bin,bun] = process.argv.slice(2);
assert.equal(createHash('sha256').update(await readFile(bin)).digest('hex'),'1011be63f6f5fbe2a0b604ce05b14a6b41749751f9ae9c16d614525a6dad3272');
const home=await mkdtemp(join(tmpdir(),'mini-schedule-grid-'));
const env={HOME:home,MINI_HOME:home,MINI_KEYSTORE:'keyfile',MINI_SHELL_ENV:'0',PATH:'/opt/homebrew/bin:/usr/bin:/bin'};
let portal,stage='start fixture';
try {
  const socket=createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const listen='127.0.0.1:'+socket.address().port, base='http://'+listen;
  await new Promise(close=>socket.close(close));
  portal=spawn(resolve(bin), ['portal','--data',join(home,'portal'),'--closed','--listen',listen,'--public-url',base],{cwd:home,env,stdio:['ignore','pipe','pipe']});
  let output='',error=false;
  portal.on('error',()=>{error=true;});
  for(const stream of [portal.stdout,portal.stderr]) stream.on('data',b=>{output+=b;});
  let setup;
  for(let i=0;i<100&&!setup&&!error;i++){
    setup=output.includes('Mini portal running at '+base) && /Setup code:\s*([\w-]+)/.exec(output)?.[1];
    if(!setup) await pause(50);
  }
  assert(setup);
  async function post(path,body,token){
    const r=await fetch(base+'/portal/v1'+path,{method:'POST',headers:{'Content-Type':'application/json',...(token ? {Authorization:'Bearer '+token} : {})},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});
    assert(r.ok);
    return r.json();
  }
  stage='enroll fixture teammates';
  const peer=await post('/auth/register',{name:'Teammate',email:'peer@fixture.test',password:randomUUID(),setupCode:setup});
  const org=(await post('/orgs',{name:'Fixture schedule',slug:'fixture-schedule'},peer.token)).org;
  for(const action of ['private','grid','save','delete']){
    stage=action+' setup';
    const room=(await post('/orgs/'+org.id+'/workspaces',{name:action},peer.token)).workspace;
    const email=action+'@fixture.test';
    const invite=await post('/orgs/'+org.id+'/invites',{email,role:'member',workspaceIds:[room.id]},peer.token);
    const author=await post('/auth/register',{email,name:'Author',password:randomUUID(),inviteToken:invite.token});
    stage=action+' regression';
    const test=spawn(resolve(bun),['run','test','test/reviewed-event-portal.test.tsx'],{cwd:resolve('apps/schedule'),stdio:'inherit',env:{
      ...env,MINI_SCHED_PORTAL:base+"/portal/v1",MINI_SCHED_ORG:org.id,MINI_SCHED_WORKSPACE:room.id,MINI_SCHED_AUTHOR:author.token,
      MINI_SCHED_PEER:peer.token,MINI_SCHED_AUTHOR_ID:author.user.id,MINI_SCHED_PEER_ID:peer.user.id,MINI_SCHED_ACTION:action,
    }});
    const [status]=await once(test,'exit');
    assert.equal(status,0);
    console.log('PASS '+action+' real Portal scenario');
  }
} catch { throw new Error('Disposable Schedule rehearsal stopped at '+stage); }
finally {
  if(portal?.pid && portal.exitCode===null && portal.signalCode===null){
    const done=once(portal,'exit');portal.kill('SIGTERM');
    if(!(await Promise.race([done.then(()=>true),pause(6000,false,{ref:false})]))){portal.kill('SIGKILL');await done;}
  }
  await rm(home,{force:true,recursive:true});
}
