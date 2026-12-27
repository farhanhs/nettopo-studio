import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {installProbe,storageProbe,abortSave} from './qa-syn-001-browser.mjs';
import * as fixture from './qa-syn-001-fixtures.mjs';
import {randomUUID as uid,randomBytes} from 'node:crypto';
const code=(await build({entryPoints:['app/lib/company-sync/index.ts'],bundle:true,write:false,platform:'browser',format:'iife',globalName:'api'})).outputFiles[0].text;
const browser=await chromium.launch();
const subject={companyId:uid(),workspaceId:uid(),subjectId:'qa-a',epoch:uid()};
const bytes=[...randomBytes(32)],results=[],external=[];
const origin='https://qa-syn.invalid/';
async function pageFor(ctx,who=subject,key=bytes){
  const p=await ctx.newPage();
  await p.goto(origin);
  await p.addScriptTag({content:code});
  await p.evaluate(async ({who,key,g,c,neg})=>{
    const id=()=>crypto.randomUUID(), iso=n=>new Date(n).toISOString();
    const start=Date.parse('2026-12-27T01:00:00.000Z'),day=86400000;
    const s={...who,now:start,online:true,trusted:true,unlocked:true,keyRef:'qa',key:await crypto.subtle.importKey('raw',new Uint8Array(key),'AES-GCM',false,['encrypt','decrypt'])};
    const rights={read:true,write:true,governanceRead:true,governanceWrite:true,remove:true};
    const caps={current:()=>s,authorize:()=>rights,verifyGrant:a=>a.signedProof==='qa-proof',verifyReceipt:()=>true,verifyTarget:t=>t.siteId==='qa-s'};
    const w=await api.openWorkspace(caps);
    const grant=(resourceId,scopeVersion=id())=>({ ...who,grantId:id(),signedProof:'qa-proof',issuedAt:iso(s.now),offlineUntil:iso(s.now+day),
      ...(resourceId?{resourceId,resource:'topology',access:'write',scopeVersion}:{resource:'draft',access:'create',permitId:id()})});
    const draft=()=>w.createDraft({name:'QA local',permit:grant(),project:g,opId:id()});
    async function existing(topologyId='qa-one',access='write'){
      const a=grant(topologyId);
      return w.checkout({syncSchema:2,topologyId,customerId:'qa-c',siteId:'qa-s',name:'QA graph',V:{epoch:s.epoch,rev:'6'},scopeVersion:a.scopeVersion,grant:{...a,access},project:g,projectHash:await api.projectHash(g)});
    }
    const edit=(a,project=c)=>({localId:a.localId,editSeq:a.editSeq,opId:id(),project});
    const check=(v,n)=>{if(!v)throw Error('oracle:'+n)};
    const equal=(a,b,n)=>check(JSON.stringify(a,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort()):v)===JSON.stringify(b,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort()):v),n);
    async function deny(fn,codes=['LOCKED','DENIED']){
      try{await fn()}catch(e){check(codes.includes(e.code)&&e.message===e.code,'error:'+e.code);return}
      throw Error('unexpected success');
    }
    Object.assign(globalThis,{w,g,c,neg,s,rights,caps,grant,draft,existing,edit,check,equal,deny,iso,start,day,id});
  },{who,key,g:fixture.graph(),c:fixture.changes(),neg:fixture.negatives()});
  return p;
}
async function test(name,body){
  const ctx=await browser.newContext({serviceWorkers:'block'});
  await ctx.addInitScript(installProbe);
  await ctx.route('**/*',r=>{if(r.request().url()===origin)return r.fulfill({contentType:'text/html',body:'<!doctype html><title>QA</title>'});external.push('blocked');return r.abort()});
  try{const p=await pageFor(ctx);await body(p,ctx);results.push([name,'PASS'])}
  catch(e){results.push([name,'FAIL',e.message.slice(0,120),e.stack.split('\n').slice(1,3)])}
  finally{await ctx.close()}
}
try{
await test('L5 invalid + positive',p=>p.evaluate(async()=>{
  const a=await existing();
  for(const {project,id} of neg){
    try{await deny(()=>w.save(edit(a,project)),['INVALID','DENIED'])}catch(e){throw Error(id+':'+e.message)}
    equal(await w.read(a.localId),a,id);
  }
  const b=await w.save(edit(a));equal(b.draft,c,'history');equal(b.queued.payload,c,'queue');
}));
await test('L2 abort/reopen',async(p,ctx)=>{
  const a=await p.evaluate(async()=>{const a=await existing();equal(a.draft,g,'baseline');globalThis.a=a;return a});
  const probe={dbName:await p.evaluate(()=>__qaSynProbe.opens.find(n=>n.startsWith('nettopo-company-'))),markers:[fixture.marker,'QA inventory','Gi1/0/01']};
  await abortSave(p,probe,()=>p.evaluate(()=>w.save(edit(a))));
  await p.evaluate(async()=>{equal(await w.read(a.localId),a,'abort');await w.save(edit(a));w.close()});
  await p.close();
  const q=await pageFor(ctx);
  await q.evaluate(async k=>{const r=await w.read(k);equal(r.draft,c,'saved');equal(r.base,g,'base');equal(r.queued.payload,c,'outbox')},a.localId);
});
await test('L1 isolation',async(p,ctx)=>{
  const key=await p.evaluate(async()=> (await draft()).localId);
  const dbName=await p.evaluate(()=>__qaSynProbe.opens.find(n=>n.startsWith('nettopo-company-')));
  const markers=[fixture.marker,'QA inventory','Gi1/0/01','qa-proof'];
  assert.equal((await p.evaluate(storageProbe,{dbName,markers})).hits,0);
  assert.equal((await p.evaluate(storageProbe,{dbName,markers:['qa-proof',dbName]})).hits,1);
  assert.deepEqual(await p.evaluate(()=>[...new Set(__qaSynProbe.opens)]),[dbName]);
  for(const patch of [{subjectId:'qa-other'},{companyId:uid()},{workspaceId:uid()}]){
    const q=await pageFor(ctx,{...subject,...patch});
    await q.evaluate(async k=>{equal(await w.list(),[],'empty');await deny(()=>w.read(k),['NOT_FOUND','LOCKED','DENIED'])},key);
  }
  await assert.rejects(async()=>{const q=await pageFor(ctx,subject,[...randomBytes(32)]);await q.evaluate(k=>w.read(k),key)});
});
await test('L1 decoy + offline coalescing',async(p,ctx)=>{
  await p.evaluate(async()=>{
    const db='qa-only-personal';
    await new Promise((ok,fail)=>{const r=indexedDB.open(db,1);r.onupgradeneeded=()=>r.result.createObjectStore('qa').put('untouched','qa');r.onsuccess=()=>{r.result.close();ok()};r.onerror=fail});
    w.close();
  });
  const q=await pageFor(ctx);
  await q.evaluate(async()=>{
    s.online=false;
    const input={name:'QA unbound',project:g,permit:grant(),opId:id()};
    const a=await w.createDraft(input);equal(await w.createDraft(input),a,'draft retry');
    const b=await w.save(edit(a)),next=structuredClone(c);next.devices[1].x=601;
    const d=await w.save(edit(b,next));
    check(!d.topologyId&&!d.baseV&&!d.frozen&&d.queued.opId!==b.queued.opId,'coalesce');
    equal(d.queued.payload,next,'coalesced payload');
    check(!__qaSynProbe.opens.includes('qa-only-personal'),'decoy');
    await deny(()=>w.freeze({opId:d.queued.opId,editSeq:d.editSeq,localId:d.localId}),['DENIED','LOCKED','INVALID']);
  });
});
await test('L2 quota injection + L5 limits',p=>p.evaluate(async()=>{
  const a=await existing(),raw=IDBObjectStore.prototype.put;
  let count=0;
  IDBObjectStore.prototype.put=function(...args){
    if(++count===2)throw new DOMException('QA synthetic quota','QuotaExceededError');
    return Reflect.apply(raw,this,args);
  };
  try{await deny(()=>w.save(edit(a)),['IO'])}finally{IDBObjectStore.prototype.put=raw}
  check(count>=2,'quota');equal(await w.read(a.localId),a,'quota rollback');
  for(const length of [161,160]){
    const input=structuredClone(c);input.governance.events[1].reason='驗'.repeat(length);
    if(length===161){await deny(()=>w.save(edit(a,input)),['INVALID']);equal(await w.read(a.localId),a,'reason')}
    else equal((await w.save(edit(a,input))).draft,input,'exact');
  }
}));
await test('L3 draft restore and competing freeze',async(p,ctx)=>{
  const a=await p.evaluate(async()=>{s.online=false;const a=await draft();w.close();return a});
  await p.close();
  const pages=await Promise.all([pageFor(ctx),pageFor(ctx)]);
  const target={customerId:'qa-c',siteId:'qa-s',targetVersion:uid(),name:'QA first'};
  const job={opId:a.queued.opId,editSeq:a.editSeq,localId:a.localId,target};
  await pages[0].evaluate(async({a,job})=>{
    equal(await w.read(a.localId),a,'offline reopen');
    await deny(()=>w.freeze({...job,target:{...job.target,siteId:'qa-forbidden'}}));
    equal(await w.read(a.localId),a,'denied target');
  },{a,job});
  const states=await Promise.all(pages.map(q=>q.evaluate(async j=>{
    try{return (await w.freeze(j)).frozen.phase}catch(e){return e.code}
  },job)));
  assert.deepEqual(states.sort(),['BUSY','sent']);
  await Promise.all(pages.map(q=>q.close()));
  const q=await pageFor(ctx);
  await q.evaluate(async job=>{
    const r=await w.read(job.localId);
    check(r.frozen.phase==='uncertain','lost draft reply');
    s.now+=20000;
    await deny(()=>w.freeze({...job,target:{...job.target,name:'QA changed'}}),['OP_REUSE']);
    const t=await w.freeze(job);
    equal(t.frozen.target,job.target,'same binding');check(t.frozen.digest===r.frozen.digest,'digest');
  },job);
});
await test('L4 offline grant boundaries',p=>p.evaluate(async()=>{
  const bad=grant();
  for(const patch of [{signedProof:'no'},{subjectId:'qa-stranger'},{offlineUntil:iso(start+day+1)}]){
    await deny(()=>w.createDraft({permit:{...bad,...patch},name:'QA bad',opId:id(),project:g}),['INVALID','LOCKED','DENIED']);
    equal(await w.list(),[],'no creation');
  }
  const a=await existing(),b=await existing('qa-two');
  s.now=start+3600000;
  await deny(()=>w.revalidate(a.localId,grant(b.topologyId,b.scopeVersion)));
  await w.revalidate(a.localId,grant(a.topologyId,a.scopeVersion));
  s.now=start+day;await w.read(a.localId);await deny(()=>w.read(b.localId));
}));
await test('L3 pending vs refresh',p=>p.evaluate(async()=>{
  const a=await existing(),b=await w.save(edit(a)),remote=structuredClone(g);
  remote.devices[1].x=830;
  const r=await w.checkout({syncSchema:2,topologyId:a.topologyId,customerId:a.customerId,siteId:a.siteId,name:a.name,
    V:{epoch:s.epoch,rev:'7'},scopeVersion:a.scopeVersion,grant:grant(a.topologyId,a.scopeVersion),project:remote,projectHash:await api.projectHash(remote)});
  check(r.state==='conflict','conflict');equal(r.draft,c,'local');equal(r.queued,b.queued,'pending');equal(r.conflicts[0].remote,remote,'remote');
}));
await test('L3 race',async(p,ctx)=>{
  const a=await p.evaluate(()=>existing()),q=await pageFor(ctx);
  const pages=[p,q];
  await Promise.all(pages.map((tab,i)=>tab.evaluate(({a,i})=>{
    const project=structuredClone(g);project.devices[0].x=700+i;
    globalThis.__qaSynSave=async()=>{globalThis.reply=await w.save(edit(a,project))};
  },{a,i})));
  await Promise.all(pages.map(tab=>tab.evaluate(()=>{globalThis.go=new Promise(ok=>{globalThis.startRace=ok})})));
  const tasks=pages.map(tab=>tab.evaluate(async()=>{await globalThis.go;await __qaSynSave();return reply.state}));
  await Promise.all(pages.map(tab=>tab.evaluate(()=>globalThis.startRace())));
  const states=await Promise.all(tasks);
  assert.deepEqual(states.sort(),['conflict','queued']);
  await Promise.all(pages.map(t=>t.close()));
  const r=await (await pageFor(ctx)).evaluate(k=>w.read(k),a.localId);
  assert.equal(r.state,'conflict');assert.equal(r.conflicts.length,1);
  assert.deepEqual([r.draft.devices[0].x,r.conflicts[0].candidate.devices[0].x].sort(),[700,701]);
  assert.equal(r.queued.payload.devices[0].x,r.draft.devices[0].x);
});
await test('L3 delayed',async(p,ctx)=>{
  const data=await p.evaluate(async()=>{
    const a=await existing(),input=edit(a);
    const b=await w.save(input);equal(await w.save(input),b,'retry');
    await deny(()=>w.save({...input,project:g}),['OP_REUSE']);
    const job={localId:b.localId,editSeq:b.editSeq,opId:input.opId};
    const sent=await w.freeze(job);
    const newer=structuredClone(c);newer.devices[0].y=321;
    await w.save(edit(sent,newer));
    const receipt={opId:job.opId,topologyId:b.topologyId,epoch:s.epoch,baseRev:'6',resultRev:'7',scopeVersion:b.scopeVersion,requestHash:sent.frozen.digest,projectHash:await api.projectHash(c),committedAt:iso(s.now)};
    w.close();return {job,receipt,newer};
  });
  await p.close();
  await (await pageFor(ctx)).evaluate(async({job,receipt,newer})=>{
    const k=job.localId,r=await w.read(k);check(r.frozen.phase==='uncertain','restart');
    for(const patch of [{epoch:id()},{opId:id()},{requestHash:'0'.repeat(64)},{projectHash:'0'.repeat(64)},{baseRev:'5'}]){
      await deny(()=>w.acknowledge(k,{...receipt,...patch}),['STALE']);
      equal(await w.read(k),r,'bad ack');
    }
    s.now+=7000;const retry=await w.freeze(job);check(retry.frozen.digest===receipt.requestHash,'retry digest');
    const saved=await w.acknowledge(k,receipt);
    equal(saved.base,c,'frozen');equal(saved.draft,newer,'new');equal(saved.queued.payload,newer,'next');
    check(!saved.frozen&&saved.baseV.rev==='7'&&saved.queued.baseV.rev==='7','rebase');
  },data);
});
await test('L4 revoke mid transaction',p=>p.evaluate(async()=>{
  const a=await existing(),raw=IDBObjectStore.prototype.put;
  let fired=false;
  IDBObjectStore.prototype.put=function(...args){
    const req=Reflect.apply(raw,this,args);
    fired=true;rights.write=false;return req;
  };
  try {await deny(()=>w.save(edit(a)))}finally{IDBObjectStore.prototype.put=raw;rights.write=true}
  check(fired,'mutation');equal(await w.read(a.localId),a,'revoke');
}));
await test('L4 cross-tab lock',async(p,ctx)=>{
  const k=await p.evaluate(async()=> (await draft()).localId);
  const q=await pageFor(ctx);await q.evaluate(k=>w.read(k),k);
  await p.evaluate(()=>w.lock());
  await q.evaluate(k=>deny(()=>w.read(k)),k);
});
await test('L4 expiry',p=>p.evaluate(async()=>{
  const permit=grant();s.now+=23*3600000;
  const a=await w.createDraft({permit,opId:id(),name:'QA expiry',project:g});
  check(!a.topologyId&&!a.baseV&&a.offlineUntil===permit.offlineUntil,'draft');
  const b=await draft();s.now=start+day-1;await w.save(edit(a));
  s.now++;await deny(()=>w.read(a.localId));await deny(()=>w.save(edit(a)));
  await w.read(b.localId);s.now+=10;
  await w.revalidate(a.localId,{...grant(),resourceId:a.localId});
  const r=await w.read(a.localId);equal(r.draft,c,'restored');check(!!r.queued,'unsent');
}));
for(const mode of ['rollback','untrusted','revoked','readonly','governance','switch','locked']){
  await test('L4 '+mode,p=>p.evaluate(async mode=>{
    const a=await existing('qa-one',mode==='readonly'?'read':'write');
    if(mode==='rollback'){s.now+=60000;await w.read(a.localId);s.now-=30000}
    if(mode==='untrusted')s.trusted=false;
    if(mode==='revoked')rights.read=false;
    if(mode==='governance')rights.governanceWrite=false;
    if(mode==='switch')s.subjectId='qa-other';
    if(mode==='locked')await w.lock();
    await deny(()=>w.save(edit(a)));
    if(['readonly','governance'].includes(mode))equal(await w.read(a.localId),a,'unchanged');
    else await deny(()=>w.read(a.localId));
  },mode));
}
}finally{await browser.close();console.log(JSON.stringify({results,external:external.length,closed:!browser.isConnected()}))}
assert(!external.length&&results.every(r=>r[1]==='PASS'));
