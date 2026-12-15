// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true});
  const page = await browser.newPage({viewport:{width:260,height:700}});
  if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**/*', ws => ws.close());
  const errors = []; page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.route(/\/sdk\/js\/src\/index\.ts(?:\?.*)?$/, r => r.fulfill({contentType:'text/javascript',body:`
    import { createMini } from '/@fs${require('node:path').resolve('../../sdk/js/src/mini.ts')}';
    const stateListeners = {}; let receive; let stored = {};
    const response = value => new Response(JSON.stringify(value));
    const bridge = {isTop:false, parent:{postMessage(m){if(m.type==='hello') queueMicrotask(()=>receive({mini:1,type:'init',hostUrl:'http://host',token:'token1234',app:{id:'dev.voice',version:'1'},view:{id:'main',instance:'i',slot:'pane'},context:{workspace:'local:dev'},theme:'light',settings:{}},true))}}, listen(fn){receive=fn;return()=>{}}};
    window.mock = {calls:[], fail:false, delay:0, controlled:false, writes:[], emit:(name,value)=>stateListeners[name]?.(value), settings:value=>{stored=value;receive({mini:1,type:'settings',settings:value},true)}, store:value=>{stored=value}};
    const sdk = createMini({bridge, fetch:async (_url,init)=>{
      if (init.method==='GET') return response(stored);
      const patch=JSON.parse(init.body);
      if(window.mock.controlled) return await new Promise((resolve,reject)=>window.mock.writes.push({patch,resolve:value=>resolve(response(value)),reject}));
      await new Promise(r=>setTimeout(r,window.mock.delay));
      if(window.mock.fail) throw Error('save failed');
      stored={...stored,...patch}; window.mock.saved=stored; return response(stored);
    }});
    export const mini = {get settings(){return sdk.settings},view:{id:'main'},ready:()=>sdk.ready(),on:(name,fn)=>sdk.on(name,fn),
      activities:{onOpen:()=>()=>{}},actions:{list:async()=>[{id:'agent.ask.v1'}]}, model:{models:async()=>[]},
      ui:{setTitle(){},openView(x){window.mock.calls.push(x)},toast(){}},
      updateSettings:patch=>sdk.updateSettings(patch),
      link:{consume:()=>({status:{state:'up'},on:(name,fn)=>(stateListeners[name]=fn,()=>{}),call:async(name,args)=>{window.mock.calls.push({name,args});return {ok:true}},close(){}})}
    };
  `}));
  await page.goto(`${process.env.TEST_BASE_URL}/`);
  await page.getByRole('button',{name:'Start talking'}).click();
  assert.equal(await page.evaluate(()=>window.mock.calls[0].name),'start');
  await page.getByRole('button',{name:'Voice settings'}).click();
  const bounds = await page.locator('.settings').evaluate(e => ({scroll:e.scrollWidth,client:e.clientWidth}));
  console.log('settings bounds',bounds);
  assert.equal(bounds.scroll,bounds.client,'settings must fit the sidebar');
  // Four rows at rest; the rest sit under "More voice options".
  const more = page.getByRole('button',{name:/^More voice options/});
  assert.equal(await more.getAttribute('aria-expanded'),'false');
  await more.click();
  assert.equal(await more.getAttribute('aria-expanded'),'true');
  const wake = page.getByRole('combobox',{name:'When a session starts'});
  for (const name of ['After Mini answers','Speech recognition','Language','Voice','Speaking rate']) assert.equal(await page.getByRole('combobox',{name,exact:true}).count(),1);
  // A single microphone is not a choice: the device row shows only when there is more than one (or one was saved).
  assert.ok(await page.getByRole('combobox',{name:'Input device',exact:true}).count() <= 1);
  const overflow = await page.locator('.settings').evaluate(root => [...root.querySelectorAll('select,button')].filter(el => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 1).map(el => el.outerHTML));
  console.log('clipped settings controls', overflow.length);
  assert.deepEqual(overflow,[]);
  await page.evaluate(()=>window.mock.fail=true);
  await wake.selectOption('tap');
  // The kit Banner announces through an assertive live region on its text, not through role="alert".
  const saveError = page.locator('.settings .mini-banner-text[aria-live="assertive"]');
  await saveError.filter({hasText:/save failed/}).waitFor();
  assert.equal(await wake.inputValue(),'listen','failed save must restore the saved choice');
  await page.evaluate(()=>window.mock.fail=false);
  await wake.selectOption('tap');
  assert.equal(await wake.inputValue(),'tap');
  await page.waitForFunction(()=>window.mock.saved?.wake==='tap');
  await page.evaluate(()=>window.mock.delay=100);
  await wake.selectOption('listen');
  await page.getByRole('combobox',{name:'After Mini answers'}).selectOption('listen');
  await page.waitForFunction(()=>window.mock.saved?.wake==='listen' && window.mock.saved?.afterReply==='listen');
  await page.evaluate(()=>{window.mock.controlled=true;window.mock.delay=0});
  await wake.selectOption('tap');
  await page.waitForFunction(()=>window.mock.writes.length===1);
  await page.evaluate(()=>window.mock.settings({wake:'listen',afterReply:'close'}));
  await page.evaluate(()=>window.mock.writes[0].resolve({wake:'tap',afterReply:'listen'}));
  await page.waitForTimeout(50);
  assert.equal(await wake.inputValue(),'listen','newer event must survive stale response');
  assert.equal(await page.getByRole('combobox',{name:'After Mini answers'}).inputValue(),'close','newer event must survive stale response');
  await wake.selectOption('tap');
  await page.waitForFunction(()=>window.mock.writes.length===2);
  await page.evaluate(()=>{window.mock.settings({wake:'listen',afterReply:'close'});window.mock.store({wake:'tap',afterReply:'close'});window.mock.writes[1].resolve({wake:'tap',afterReply:'close'})});
  await page.waitForFunction(()=>window.mock.writes.length===2);
  await page.waitForTimeout(50);
  assert.equal(await wake.inputValue(),'tap','successful commit after event must remain visible');
  await wake.selectOption('listen');
  await page.waitForFunction(()=>window.mock.writes.length===3);
  await page.getByRole('combobox',{name:'After Mini answers'}).selectOption('listen');
  await page.evaluate(()=>window.mock.writes[2].reject(Error('first save failed')));
  await saveError.filter({hasText:/first save failed/}).waitFor();
  await page.waitForFunction(()=>window.mock.writes.length===4);
  await page.evaluate(()=>{window.mock.store({wake:'listen',afterReply:'listen'});window.mock.writes[3].resolve({wake:'listen',afterReply:'listen'})});
  await page.waitForTimeout(50);
  assert.match(await saveError.textContent(), /first save failed/, 'a later unrelated success must not hide a failed save');
  await page.getByRole('button',{name:'Done'}).click();
  await page.evaluate(()=>window.mock.emit('state',{phase:'listening',status:'Listening',text:'Speak',shortcut:{supported:true}}));
  await page.getByRole('button',{name:'Mute',exact:true}).click();
  const liveOverflow = await page.locator('.vcard.live').evaluate(root => [...root.querySelectorAll('button')].filter(el => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 1).length);
  console.log('clipped live controls',liveOverflow);
  assert.equal(liveOverflow,0);
  assert.equal(await page.evaluate(()=>window.mock.calls.at(-1).name),'mute');
  await page.evaluate(()=>window.mock.emit('status',{state:'down',reason:'disabled'}));
  await page.getByRole('button',{name:'Voice settings'}).click();
  await page.getByRole('button',{name:'Done'}).click();
  for (const dark of [false,true]) {
    await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark);
    console.log('theme',dark,await page.locator('.voice').evaluate(e=>getComputedStyle(e).backgroundColor));
  }
  assert.deepEqual(errors,[]); console.log('voice mocked UI checks passed');
  await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
