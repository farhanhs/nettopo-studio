import { chromium } from "playwright";
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";

const run = path.resolve(".local/dev-syn-001", randomUUID());
fs.mkdirSync(run, { recursive: true });
const bundle = await build({
  entryPoints: ["app/lib/company-sync/index.ts"], bundle: true, write: false,
  format: "iife", globalName: "Company", platform: "browser", metafile: true
});
const bytes = Buffer.from(bundle.outputFiles[0].contents);
const sha = data => createHash("sha256").update(data).digest("hex");
fs.writeFileSync(path.join(run, "inputs.json"), JSON.stringify(Object.fromEntries(Object.keys(bundle.metafile.inputs)
  .map(file => [file, sha(fs.readFileSync(file))])), null, 2));
fs.writeFileSync(path.join(run, "module.js"), bytes);
const origin = "http://127.0.0.1:57413";
const report = { run, start: new Date().toISOString(), bundle: sha(bytes), external: 0, cases: [], cleanup: false };
const browser = await chromium.launch({ headless: true });
try {
  report.chromium = browser.version();
  const cdp = await browser.newBrowserCDPSession();
  report.browserPid = (await cdp.send("SystemInfo.getProcessInfo")).processInfo.find(p => p.type === "browser").id;
  await cdp.detach();
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  await ctx.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    globalThis.personalOpens = 0;
    IDBFactory.prototype.open = function(name, ...args) {
      if (!name.startsWith("nettopo-company-")) {
        globalThis.personalOpens++;
        throw new Error("unexpected DB");
      }
      return open.call(this, name, ...args);
    };
  });
  // Synthetic secure context; fulfill everything in memory, never bind a listener.
  await ctx.route("**/*", route => {
    const url = route.request().url();
    if (url === origin + "/") return route.fulfill({ contentType: "text/html", body: '<script src="/module.js"></script>' });
    if (url === origin + "/module.js") return route.fulfill({ contentType: "text/javascript", body: bytes });
    report.external++;
    return route.abort();
  });
  const first = await ctx.newPage(), second = await ctx.newPage();
  const args = {
    companyId: randomUUID(), workspaceId: randomUUID(), subjectId: "synthetic-operator", epoch: randomUUID(),
    scopeVersion: randomUUID(), raw: Array.from(crypto.getRandomValues(new Uint8Array(32)))
  };
  async function setup(page, now) {
    await page.goto(origin);
    await page.evaluate(async ({ raw, scopeVersion, now, ...binding }) => {
      const w = globalThis;
      w.uid = () => crypto.randomUUID();
      w.iso = t => new Date(t).toISOString();
      w.start = Date.parse("2026-12-27T01:00:00.000Z");
      w.hour = 3600000;
      w.binding = binding;
      w.session = {
        ...binding, keyRef: "test-key", unlocked: true, trusted: true, online: true, now: now ?? start,
        key: await crypto.subtle.importKey("raw", new Uint8Array(raw), "AES-GCM", false, ["encrypt", "decrypt"])
      };
      w.rights = { read: true, write: true, governanceRead: true, governanceWrite: true, remove: true };
      w.caps = {
        current: () => session, authorize: () => rights, verifyGrant: g => g.signedProof === "synthetic-signature",
        verifyReceipt: () => true, verifyTarget: t => t.siteId === "site-A"
      };
      w.grant = (resource = "draft", resourceId, at = start) => ({
        ...binding, grantId: uid(), resource, ...(resourceId ? { resourceId } : {}),
        ...(resource === "draft" ? { permitId: uid() } : { scopeVersion }),
        access: resource === "draft" ? "create" : "write", issuedAt: iso(at), offlineUntil: iso(at + 24 * hour), signedProof: "synthetic-signature",
      });
      w.p = {
        devices: [{ id: "a", name: "SYNTHETIC_PRIVATE_NAME", type: "switch", x: 1, y: 0, groupId: "g" },
        { id: "b", name: "Camera", type: "camera", x: 2, y: 1 }], groups: [{ id: "g", name: "Site", kind: "site", color: "#123456" }],
        links: [{ id: "l", from: "a", to: "b", fromPort: "01", toPort: "2", kind: "wired" }],
        governance: {
          governanceVersion: 1, records: [{
            deviceId: "a", recordKind: "individual", lifecycleStatus: "inUse",
            assetNumber: "001", custodianName: "PRIVATE_CUSTODIAN"
          }], events: []
        }
      };
      w.copy = x => structuredClone(x);
      w.edit = (d, x) => { const project = copy(d.draft); project.devices[0].x = x; return { localId: d.localId, editSeq: d.editSeq, opId: uid(), project } };
      w.create = () => ({ name: "Synthetic draft", permit: grant(), project: copy(p), opId: uid() });
      w.checkoutInput = async topologyId => ({
        syncSchema: 2, topologyId, customerId: "customer-A", siteId: "site-A", name: "Map", scopeVersion,
        V: { epoch: binding.epoch, rev: "10" }, project: copy(p), projectHash: await Company.projectHash(p), grant: grant("topology", topologyId)
      });
      w.expect = (ok, label) => { if (!ok) throw Error(label) };
      w.deny = async (fn, code) => { try { await fn() } catch (e) { expect(e.code === code && e.message === code, "wrong error: " + e.code + " expected " + code); return } throw Error("expected " + code) };
      w.openTest = async () => { w.ws = await Company.openWorkspace(caps) };
      await openTest();
    }, { ...args, now });
  }
  await setup(first);
  await setup(second);
  async function scenario(name, test) {
    try { await test(); report.cases.push({ name, pass: true }); }
    catch (err) { report.cases.push({ name, pass: false }); throw err }
  }
  await scenario("L1 identity, wrong key, grant, no personal scan", () => first.evaluate(async () => {
    await deny(() => Company.openWorkspace({}), "LOCKED");
    const bad = create(); bad.permit.signedProof = "invalid";
    await deny(() => ws.createDraft(bad), "LOCKED");
    globalThis.input = create();
    globalThis.d = await ws.createDraft(input);
    expect(d.clientDraftId === d.localId && !d.topologyId && !d.baseV && d.state === "newDraft", "new draft identity");
    expect((await ws.createDraft(input)).localId === d.localId, "idempotent draft");
    for (const field of ["subjectId", "companyId", "workspaceId"]) {
      const uidValue = uid(); const other = await Company.openWorkspace({ ...caps, current: () => ({ ...session, [field]: uidValue }) });
      expect((await other.list()).length === 0, "other partition");
      await deny(() => other.read(d.localId), "NOT_FOUND");
      other.close();
    }
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await deny(() => Company.openWorkspace({ ...caps, current: () => ({ ...session, key }) }), "LOCKED");
    const dbs = await indexedDB.databases();
    expect(dbs.every(db => db.name.startsWith("nettopo-company-")), "company dedicated");
    for (const { name } of dbs) {
      const db = await new Promise(resolve => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result) });
      for (const store of db.objectStoreNames) {
        const all = await new Promise(resolve => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => resolve(r.result) });
        expect(!/PRIVATE_|Synthetic draft|synthetic-operator|synthetic-signature/.test(JSON.stringify(all)), "cleartext at rest");
      }
      db.close();
    }
  }));
  await scenario("L2 abort after copy write, retry, close and reopen", () => first.evaluate(async () => {
    const cmd = edit(d, 8);
    const put = IDBObjectStore.prototype.put; let fired = false;
    IDBObjectStore.prototype.put = function(...args) {
      const r = put.apply(this, args);
      if (this.name === "outbox") { fired = true; this.transaction.abort() }
      return r;
    };
    try { await deny(() => ws.save(cmd), "IO") } finally { IDBObjectStore.prototype.put = put }
    expect(fired, "aborted at outbox");
    const before = await ws.read(d.localId);
    expect(before.editSeq === d.editSeq && before.queued.opId === d.queued.opId && before.draft.devices[0].x === 1, "rollback");
    const saved = await ws.save(cmd);
    ws.close(); await openTest();
    const after = await ws.read(d.localId);
    expect(after.editSeq === d.editSeq + 1 && after.queued.opId === cmd.opId && after.queued.payload.devices[0].x === 8, "committed");
    expect(saved.localId === after.localId && after.draft.links[0].fromPort === "01" && after.draft.governance.records[0].assetNumber === "001", "round trip");
    expect((await ws.save(cmd)).editSeq === after.editSeq, "retry");
    await deny(() => ws.save({ ...cmd, project: p }), "OP_REUSE");
    globalThis.d = after;
  }));
  await scenario("L2 checkout and L3 competing pages, no-op, dirty refresh", async () => {
    const base = await first.evaluate(async () => {
      const request = await checkoutInput("topology-A");
      await deny(() => ws.checkout({ ...request, projectHash: "0".repeat(64) }), "INVALID");
      const a = await ws.checkout(request);
      expect(a.state === "clean" && !a.queued && a.baseV.rev === "10", "download");
      expect((await ws.save(edit(a, 1))).editSeq === 0, "noop");
      return a;
    });
    const outcomes = await Promise.all([first, second].map((page, i) => page.evaluate(async ({ base, i }) => {
      const seen = await ws.save(edit(base, i + 5));
      return seen.state;
    }, { base, i })));
    assert.deepEqual(outcomes.sort(), ["conflict", "queued"]);
    await second.evaluate(async base => {
      const current = await ws.read(base.localId);
      const loser = current.conflicts[0].candidate;
      expect(current.editSeq === 1 && current.queued.seq === 1 && loser.devices[0].x !== current.draft.devices[0].x, "no overwrite");
      const refresh = await checkoutInput("topology-A"); refresh.V.rev = "11";
      refresh.project.devices[0].x = 111; refresh.projectHash = await Company.projectHash(refresh.project);
      const next = await ws.checkout({ ...refresh, expected: { baseV: base.baseV, editSeq: 0 } });
      expect(next.queued.opId === current.queued.opId && next.conflicts.at(-1).remote.devices[0].x === 111 && next.baseV.rev === "10", "dirty preserved");
      await deny(() => ws.save(edit(current, 9)), "STALE");
    }, base);
  });
  await scenario("L3 freeze, edit, crash recovery, exact original retry, receipt ordering", async () => {
    const { localId, opId } = await first.evaluate(async () => {
      const localId = d.localId, opId = d.queued.opId;
      const request = { localId, opId, editSeq: d.editSeq };
      await deny(() => ws.freeze(request), "DENIED");
      globalThis.target = { customerId: "customer-A", siteId: "site-A", name: "Reserved", targetVersion: uid(), firstGrantId: uid() };
      await deny(() => ws.freeze({ ...request, target: { ...target, siteId: "elsewhere" } }), "DENIED");
      const sent = await ws.freeze({ ...request, target });
      expect(sent.state === "sent" && !sent.queued && !sent.topologyId, "not official");
      const next = await ws.save(edit(sent, 9));
      const latest = await ws.save(edit(next, 10));
      expect(latest.frozen.opId === opId && latest.frozen.payload.devices[0].x === 8 && latest.queued.payload.devices[0].x === 10, "separate");
      globalThis.original = sent.frozen;
      return { localId, opId };
    });
    await second.evaluate(async id => {
      const other = await ws.read(id);
      expect(other.state === "sent", "active owner");
      await deny(() => ws.freeze({ localId: id, opId: other.frozen.opId, editSeq: other.frozen.seq }), "BUSY");
    }, localId);
    await first.evaluate(async ({ localId, opId }) => {
      ws.close(); await openTest();
      const reopened = await ws.read(localId);
      expect(reopened.state === "uncertain", "lost result");
      const request = { localId, opId, editSeq: original.seq };
      await deny(() => ws.freeze({ ...request, target: { ...target, name: "Changed" } }), "OP_REUSE");
      session.now += 2000;
      const retry = await ws.freeze({ ...request, target });
      expect(retry.frozen.digest === original.digest && retry.frozen.attempts === 2, "retry exact");
      const grantT = grant("topology", "official");
      const receipt = {
        opId, clientDraftId: localId, topologyId: "official", epoch: binding.epoch, resultRev: "1",
        scopeVersion: grantT.scopeVersion, requestHash: original.digest, projectHash: await Company.projectHash(original.payload), committedAt: iso(session.now)
      };
      await deny(() => ws.acknowledge(localId, { ...receipt, requestHash: "0".repeat(64) }, grantT), "STALE");
      await deny(() => ws.acknowledge(localId, receipt), "LOCKED");
      const saved = await ws.acknowledge(localId, receipt, grantT);
      expect(saved.base.devices[0].x === 8 && saved.draft.devices[0].x === 10 && saved.state === "queued" && saved.queued.kind === "save" && saved.queued.baseV.rev === "1", "rebase");
      await deny(() => ws.acknowledge(localId, receipt, grantT), "STALE");
      const next = await ws.freeze({ localId, editSeq: saved.editSeq, opId: saved.queued.opId });
      await ws.markUncertain(localId, next.frozen.opId);
      const newer = await ws.save(edit(next, 11));
      const ack = {
        opId: next.frozen.opId, baseRev: "1", topologyId: "official", epoch: binding.epoch, resultRev: "2",
        scopeVersion: grantT.scopeVersion, requestHash: next.frozen.digest, projectHash: await Company.projectHash(next.frozen.payload), committedAt: iso(session.now)
      };
      const result = await ws.acknowledge(localId, ack);
      expect(result.localId === localId && result.editSeq === newer.editSeq && result.baseV.rev === "2" && result.draft.devices[0].x === 11 && result.queued.baseV.rev === "2", "old ack cannot clear later edit");
    }, { localId, opId });
  });
  await scenario("L5 ordered EAM, immutable prefix, secrets, typed removal, permission and atomicity", () => first.evaluate(async () => {
    const a = await ws.checkout(await checkoutInput("governed"));
    const cmd = edit(a, 10);
    cmd.project.governance.records[0].custodianName = "NEXT";
    await deny(() => ws.save(cmd), "INVALID");
    const event = { deviceId: "a", eventId: uid(), at: iso(start), reason: "Move", changes: [{ field: "custodianName", before: "PRIVATE_CUSTODIAN", after: "NEXT" }] };
    cmd.project.governance.events.push(event);
    const wrong = copy(cmd); wrong.project.governance.events[0].changes[0].before = "wrong";
    await deny(() => ws.save(wrong), "INVALID");
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(...args) { const result = put.apply(this, args); if (this.name === "outbox") rights.write = false; return result };
    try { await deny(() => ws.save(cmd), "DENIED") } finally { IDBObjectStore.prototype.put = put; rights.write = true }
    expect((await ws.read(a.localId)).draft.governance.events.length === 0, "revocation rolled back event");
    const b = await ws.save(cmd); expect(b.queued.payload.governance.events[0].changes[0].before === "PRIVATE_CUSTODIAN", "history intact");
    const changes = [
      project => delete project.governance, project => project.governance.events[0].reason = "overwrite",
      project => project.governance.events.pop(), project => project.governance.records.pop(),
      project => project.governance.events[0].actor_id = "impersonated", project => project.links[0].token = "forbidden",
      project => project.devices[0].url = "http://test:synthetic@invalid.test",
      project => project.governance.events[0].changes[0].before = "api_key=synthetic",
      project => project.governance.governanceVersion = 3,
    ];
    for (const change of changes) { const v = edit(b, 20); change(v.project); await deny(() => ws.save(v), "INVALID") }
    rights.governanceRead = false; await deny(() => ws.read(a.localId), "DENIED"); rights.governanceRead = true;
    rights.governanceWrite = false; await deny(() => ws.save(edit(b, 12)), "DENIED"); rights.governanceWrite = true;
    const remove = edit(b, 20); remove.project.devices.shift(); remove.project.links = []; delete remove.project.governance;
    await deny(() => ws.save(remove), "INVALID");
    remove.confirmedRemoval = { baseV: b.baseV, editSeq: b.editSeq, deviceIds: ["a"], links: 1, records: 1, events: 1 };
    rights.remove = false; await deny(() => ws.save(remove), "DENIED"); rights.remove = true;
    expect((await ws.read(b.localId)).editSeq === b.editSeq, "invalid writes rolled back");
    const removed = await ws.save(remove);
    expect(!removed.draft.governance && removed.draft.devices.length === 1 && removed.queued.confirmedRemoval.deviceIds[0] === "a", "confirmed");
    await deny(() => ws.save({ ...edit(removed, 2), project: p }), "INVALID");
  }));
  await scenario("L4 draft remaining lifetime, explicit graph renewal, exact expiry and untrusted clock", () => first.evaluate(async () => {
    const noPermit = create(); noPermit.permit.offlineUntil = iso(start + 25 * hour);
    await deny(() => ws.createDraft(noPermit), "LOCKED");
    const b = await ws.checkout(await checkoutInput("sibling"));
    session.now = start + 23 * hour; session.online = false;
    const draft = await ws.createDraft(create());
    expect(draft.offlineUntil === iso(start + 24 * hour), "draft did not reset permit");
    session.now = start + 24 * hour - 1;
    const saved = await ws.save(edit(draft, 88));
    session.now++;
    await deny(() => ws.read(draft.localId), "LOCKED");
    await deny(() => ws.save(edit(saved, 99)), "LOCKED");
    await deny(() => ws.createDraft(create()), "LOCKED");
    await deny(() => ws.revalidate(draft.localId, grant("draft", draft.localId, session.now)), "LOCKED");
    session.online = true;
    await deny(() => ws.revalidate(draft.localId, grant("draft", uid(), session.now)), "LOCKED");
    const recovered = await ws.revalidate(draft.localId, grant("draft", draft.localId, session.now));
    expect(recovered.queued.opId === saved.queued.opId && recovered.draft.devices[0].x === 88, "not deleted");
    await deny(() => ws.read(b.localId), "LOCKED");
    session.now -= 100;
    await deny(() => ws.read(draft.localId), "LOCKED");
    session.now += 200;
    await deny(() => ws.read(draft.localId), "LOCKED");
    await ws.revalidate(draft.localId, grant("draft", draft.localId, session.now));
    session.trusted = false; await deny(() => ws.read(draft.localId), "LOCKED");
    session.trusted = true; session.now += 500;
    await ws.revalidate(draft.localId, grant("draft", draft.localId, session.now));
    const original = session.subjectId; session.subjectId = "other";
    await deny(() => ws.read(draft.localId), "LOCKED"); session.subjectId = original;
    session.now += 500;
    await ws.revalidate(draft.localId, grant("draft", draft.localId, session.now));
    globalThis.toLock = draft.localId;
  }));
  await scenario("L4 lock across tabs and restart, no cross-graph renewal", async () => {
    const value = await first.evaluate(() => ({ id: toLock, now: session.now }));
    await second.evaluate(async ({ id, now }) => { session.now = now; await ws.read(id) }, value);
    await first.evaluate(() => ws.lock());
    await second.evaluate(async ({ id }) => {
      await deny(() => ws.read(id), "LOCKED");
      ws.close(); await openTest();
      await deny(() => ws.read(id), "LOCKED");
      session.now += 1000;
      const item = await ws.revalidate(id, grant("draft", id, session.now));
      expect(item.draft.devices[0].x === 88, "after lock, revalidation");
    }, value);
  });
  await scenario("L4 rejected expiry persists across cold reopen and untrusted switch", () => second.evaluate(async () => {
    const issued = session.now;
    const a = await ws.createDraft({ ...create(), permit: grant("draft", undefined, issued) });
    session.now += 24 * hour;
    await deny(() => ws.read(a.localId), "LOCKED");
    ws.close();
    session.now -= hour;
    await deny(() => openTest(), "LOCKED");
    session.now += hour + 1; await openTest();
    await deny(() => ws.read(a.localId), "LOCKED");
    await ws.revalidate(a.localId, grant("draft", a.localId, session.now));
    session.unlocked = false;
    await deny(() => ws.read(a.localId), "LOCKED");
    ws.close(); session.unlocked = true; session.now += 1000;
    await openTest(); await deny(() => ws.read(a.localId), "LOCKED");
    await ws.revalidate(a.localId, grant("draft", a.localId, session.now));
  }));
  await scenario("L3 two concurrent governance edits retain both valid histories", () => second.evaluate(async () => {
    session.now += 100;
    const a = await ws.createDraft({ ...create(), permit: grant("draft", undefined, session.now) });
    function change(name) {
      const cmd = edit(a, 1);
      cmd.project.governance.records[0].custodianName = name;
      cmd.project.governance.events.push({
        eventId: uid(), at: iso(session.now), deviceId: "a",
        changes: [{ field: "custodianName", before: "PRIVATE_CUSTODIAN", after: name }]
      });
      return cmd;
    }
    const winner = await ws.save(change("One"));
    const other = await ws.save(change("Two"));
    expect(other.state === "conflict" && other.conflicts[0].candidate.governance.records[0].custodianName === "Two" &&
      other.queued.opId === winner.queued.opId && other.draft.governance.records[0].custodianName === "One", "both EAM edits");
  }));
  await scenario("L1/L5 invalid metadata never leaks; read-only and rights are not write grants", () => second.evaluate(async () => {
    const t = await checkoutInput("read-only");
    t.grant = grant("topology", t.topologyId, session.now); t.grant.access = "read";
    await deny(() => ws.checkout({ ...t, V: { ...t.V, rev: "MALICIOUS_INPUT" } }), "INVALID");
    await deny(() => ws.checkout({ ...t, grant: { ...t.grant, offlineUntil: "bad" } }), "INVALID");
    await deny(() => ws.checkout({ ...t, syncSchema: 1 }), "INVALID");
    await deny(() => ws.checkout({ ...t, grant: { ...t.grant, subjectId: "foreign" } }), "LOCKED");
    const ro = await ws.checkout(t);
    const stripped = copy(t); stripped.V.rev = "11"; delete stripped.project.governance;
    stripped.projectHash = await Company.projectHash(stripped.project);
    stripped.expected = { baseV: ro.baseV, editSeq: ro.editSeq };
    await deny(() => ws.checkout(stripped), "INVALID");
    await deny(() => ws.save(edit(ro, 100)), "DENIED");
    rights.read = false;
    await deny(() => ws.read(ro.localId), "DENIED");
    expect((await ws.list()).length === 0, "revoked summary");
    rights.read = true;
    expect((await ws.read(ro.localId)).editSeq === 0, "readonly unchanged");
  }));
  await scenario("L2/L3 physical page reload, quota, target recheck and cold recovery", async () => {
    const state = await second.evaluate(async () => {
      const a = await ws.createDraft({ ...create(), permit: grant("draft", undefined, session.now) });
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(...args) { if (this.name === "outbox") throw new DOMException("quota", "QuotaExceededError"); return put.apply(this, args) };
      try { await deny(() => ws.save(edit(a, 51)), "IO") } finally { IDBObjectStore.prototype.put = put }
      expect((await ws.read(a.localId)).editSeq === 0, "quota rollback");
      const cmd = { localId: a.localId, editSeq: 0, opId: a.queued.opId, target: { customerId: "customer-A", siteId: "site-A", name: "First", targetVersion: uid() } };
      const verify = caps.verifyTarget;
      IDBObjectStore.prototype.put = function(...args) { const result = put.apply(this, args); if (this.name === "outbox") caps.verifyTarget = () => false; return result };
      try { await deny(() => ws.freeze(cmd), "DENIED") } finally { IDBObjectStore.prototype.put = put; caps.verifyTarget = verify }
      const sent = await ws.freeze(cmd);
      return { now: session.now, localId: a.localId, digest: sent.frozen.digest };
    });
    await setup(second, state.now);
    await second.evaluate(async ({ localId, digest }) => {
      const summary = (await ws.list()).find(s => s.localId === localId);
      expect(summary.state === "uncertain", "restart summary");
      const item = await ws.read(localId);
      expect(item.state === "uncertain" && item.frozen.digest === digest, "reload and recover");
    }, state);
  });
  await scenario("L1 isolated partition, no unapproved IDB opens or external requests", async () => {
    for (const page of [first, second]) assert.equal(await page.evaluate(() => personalOpens), 0);
    assert.equal(report.external, 0);
  });
  assert.equal(report.external, 0);
} catch (error) {
  report.failure = error.message.slice(0, 900);
  process.exitCode = 1;
} finally {
  await browser.close();
  report.cleanup = !browser.isConnected(); report.end = new Date().toISOString();
  assert.equal(report.cleanup, true);
  fs.writeFileSync(path.join(run, "result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
