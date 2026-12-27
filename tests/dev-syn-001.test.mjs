import test from "node:test";
import assert from "node:assert/strict";
import { projectHash } from "../app/lib/company-sync/index.ts";

const p = { devices: [{ id: "a", name: "Switch", type: "switch", x: 0, y: 0 }], links: [], groups: [] };
test("L5: project hash is stable by key, distinct by content; reject rather than silently strip", async () => {
  const hash = await projectHash(p);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, await projectHash({ groups: [], links: [], devices: p.devices }));
  assert.notEqual(hash, await projectHash({ ...p, devices: [] }));
  for (const bad of [
    { ...p, sharing: "safe" }, { ...p, governance: { governanceVersion: 2 } },
    ...[{ username: "fixture" }, { token: undefined }, { url: "https://user:fixture@invalid.test" },
    { name: "u***@example.test" }, { location: "user=fixture" }, { model: "p***t" },
    { location: "ＴＯＫＥＮ＝synthetic" }, { name: "********" }, { x: Infinity }, { quantity: "1" },
    { model: "Bearer synthetic" }, { id: "z".repeat(129) }, { url: "postgres://localhost/db" },
    ].map(fields => ({ ...p, devices: [{ ...p.devices[0], ...fields }] })),
  ]) await assert.rejects(projectHash(bad), { code: "INVALID", message: "INVALID" });
});

test("L5: reject credential material in history even when the current record is harmless", async () => {
  const event = {
    eventId: crypto.randomUUID(), at: "2026-12-27T00:00:00.000Z", deviceId: "a",
    changes: [{ field: "purpose", before: "Previous", after: "Current" }]
  };
  const source = {
    ...p, governance: {
      governanceVersion: 1, records: [
        { deviceId: "a", recordKind: "individual", lifecycleStatus: "unknown", purpose: "Current" },
      ], events: [event]
    }
  };
  assert.match(await projectHash(source), /^[0-9a-f]{64}$/);
  for (const value of ["ＰＡＳＳＷＯＲＤ：synthetic", "u***t", "Bearer synthetic", "https://user:fake@invalid.test"]) {
    for (const key of ["reason", "actorLabel", "before"]) {
      const bad = structuredClone(source);
      const history = bad.governance.events[0];
      if (key === "before") history.changes[0].before = value;
      else history[key] = value;
      await assert.rejects(projectHash(bad), { code: "INVALID", message: "INVALID" });
    }
  }
});
