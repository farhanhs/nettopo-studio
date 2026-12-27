// D47 preparation only. No automatic launch, product import, or default identity.
import assert from 'node:assert/strict';

// Inject only into an empty QA origin before opening the fixed module.
export function installProbe() {
  const audit = { opens: [], aborted: 0, mutations: 0, armed: false };
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (...args) {
    audit.opens.push(args[0]);
    return Reflect.apply(open, this, args);
  };
  for (const method of ['put','add','delete','clear']) {
    const raw = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      const request = Reflect.apply(raw, this, args);
      audit.mutations++;
      if (audit.armed) {
        audit.armed = false;
        const tx = this.transaction;
        tx.addEventListener('abort', () => audit.aborted++, { once:true });
        tx.abort();
      }
      return request;
    };
  }
  Object.defineProperty(globalThis, '__qaSynProbe', {value:audit});
}

// Plaintext oracle for synthetic data only. Walk out-of-line keys and binary
// values as well as structured records; never emit values in the report.
export async function storageProbe({dbName, markers}) {
  if (!(await indexedDB.databases()).some(d => d.name === dbName)) throw Error('QA_NO_DB');
  const request = indexedDB.open(dbName);
  const db = await new Promise((ok,fail) => {
    request.onsuccess = () => ok(request.result);
    request.onerror = () => fail(Error('QA_OPEN'));
    request.onupgradeneeded = () => request.transaction.abort();
  });
  try {
    const stores = [...db.objectStoreNames];
    const tx = db.transaction(stores,'readonly');
    const rows = await Promise.all(stores.map(name => new Promise((ok,fail) => {
      const r = tx.objectStore(name).openCursor();
      const entries = [];
      r.onerror = () => fail(Error('QA_CURSOR'));
      r.onsuccess = () => {
        const c = r.result;
        if (!c) return ok(entries);
        entries.push([c.primaryKey,c.value]);
        c.continue();
      };
    })));
    const encode = async value => {
      if (value instanceof Blob) return encode(await value.arrayBuffer());
      if (ArrayBuffer.isView(value)) return encode(value.buffer.slice(value.byteOffset,value.byteOffset+value.byteLength));
      if (value instanceof ArrayBuffer) {
        const bytes = new Uint8Array(value);
        return [new TextDecoder().decode(bytes),new TextDecoder('utf-16le').decode(bytes),
          [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))]];
      }
      if (value instanceof Date) return value.toISOString();
      if (value && typeof value === 'object') return Promise.all(Object.entries(value).map(async ([k,v])=>[k,await encode(v)]));
      return value;
    };
    const text = JSON.stringify(await encode([dbName,stores,rows]));
    return {counts:rows.map(r=>r.length), hits:markers.filter(m=>text.includes(m)).length,
      digest:[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))]};
  } finally { db.close(); }
}

export async function abortSave(page,probe,save) {
  const before = await page.evaluate(storageProbe,probe);
  const count = await page.evaluate(() => {
    globalThis.__qaSynProbe.armed=true;
    return globalThis.__qaSynProbe.aborted;
  });
  try { await assert.rejects(save); }
  finally { await page.evaluate(() => { globalThis.__qaSynProbe.armed=false; }); }
  await page.waitForFunction(n=>globalThis.__qaSynProbe.aborted===n+1,count,{timeout:5000});
  assert.deepEqual(await page.evaluate(storageProbe,probe),before);
}

// Each page independently holds a save closure prepared at the same editSeq.
export async function race(pages) {
  assert.equal(pages.length,2);
  assert.equal(pages[0].context(),pages[1].context());
  assert.notEqual(pages[0],pages[1]);
  await Promise.all(pages.map(p=>p.evaluate(()=>{
    if(typeof globalThis.__qaSynSave!=='function') throw Error('QA_NO_SAVE');
    globalThis.__qaSynReady = new Promise(resolve=>{globalThis.__qaSynGo=resolve;});
  })));
  const pending=pages.map(p=>p.evaluate(async ()=>{
    await globalThis.__qaSynReady;
    try { await globalThis.__qaSynSave(); return true; }
    catch { return false; }
  }));
  await Promise.all(pages.map(p=>p.evaluate(()=>globalThis.__qaSynGo())));
  const outcome=await Promise.all(pending);
  assert.equal(outcome.filter(Boolean).length,1);
  return outcome.indexOf(true); // caller must additionally check loser code and durable winner
}
