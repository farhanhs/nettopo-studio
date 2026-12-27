import Dexie from "dexie";
import type { Stored } from "./contract.ts";
import { check, digest, WorkspaceError } from "./validation.ts";

export type Clock = { keyRef: string; lastSeenAt: number; generation: number; lockedAt?: number };
type Envelope = { id: string; iv: Uint8Array<ArrayBuffer>; bytes: ArrayBuffer; stamp: string; topology?: string };
type Operation = { localId: string; fingerprint: string };
const encoder = new TextEncoder();

// A partition is one database. Each encrypted outbox contains at most the frozen
// request and one unsent replacement. The stamp binds all four envelopes together.
export function vault(name: string) {
  const db = new Dexie(name);
  db.version(1).stores({
    workspace: "id", copies: "id,&topology", grants: "id", outbox: "id", conflicts: "id", operations: "id",
  });

  function access(key: CryptoKey) {
    function params(table: string, row: Omit<Envelope, "bytes">) {
      return {
        name: "AES-GCM", iv: row.iv,
        additionalData: encoder.encode(JSON.stringify([name, table, row.id, row.stamp, row.topology ?? null, 2]))
      };
    }
    async function put(table: string, id: string, data: unknown, stamp = crypto.randomUUID(), topology?: string) {
      const row = { id, stamp, topology, iv: crypto.getRandomValues(new Uint8Array(12)) };
      const bytes = await Dexie.waitFor(crypto.subtle.encrypt(params(table, row), key, encoder.encode(JSON.stringify(data))));
      await db.table(table).put({ ...row, bytes });
    }
    async function decode<T>(table: string, row: Envelope): Promise<T> {
      try {
        const bytes = await Dexie.waitFor(crypto.subtle.decrypt(params(table, row), key, row.bytes));
        return JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new WorkspaceError("LOCKED");
      }
    }
    async function get<T>(table: string, id: string, stamp?: string) {
      const row: Envelope | undefined = await db.table(table).get(id);
      if (stamp) check(row && row.stamp === stamp, "LOCKED");
      return row && decode<T>(table, row);
    }
    async function load(localId: string): Promise<Stored> {
      const row: Envelope | undefined = await db.table("copies").get(localId);
      check(row, "NOT_FOUND");
      const copy = await decode<Stored>("copies", row);
      const grant = await get<Stored["grant"]>("grants", localId, row.stamp);
      const queue = await get<Pick<Stored, "queued" | "frozen">>("outbox", localId, row.stamp);
      const conflicts = await get<Stored["conflicts"]>("conflicts", localId, row.stamp);
      check(copy.localId === localId && grant && queue && conflicts, "LOCKED");
      return { ...copy, grant, ...queue, conflicts };
    }
    const token = (topology: string) => Dexie.waitFor(digest([name, topology]));
    return {
      load,
      ids: () => db.table<Envelope, string>("copies").toCollection().primaryKeys(),
      async find(topology: string) {
        const row = await db.table<Envelope>("copies").where("topology").equals(await token(topology)).first();
        if (!row) return;
        const item = await load(row.id);
        check(item.topologyId === topology, "LOCKED");
        return item;
      },
      async store(item: Stored) {
        const { grant, queued, frozen, conflicts, ...copy } = item;
        const stamp = crypto.randomUUID(), id = item.localId;
        await put("copies", id, copy, stamp, item.topologyId ? await token(item.topologyId) : undefined);
        await put("grants", id, grant, stamp);
        await put("outbox", id, { queued, frozen }, stamp);
        await put("conflicts", id, conflicts, stamp);
      },
      operation: (id: string) => get<Operation>("operations", id),
      remember: (id: string, value: Operation) => put("operations", id, value),
      clock: () => get<Clock>("workspace", "clock"),
      tick: (clock: Clock) => put("workspace", "clock", clock),
      fenced: async () => Boolean(await db.table("workspace").get("blocked")),
      clearFence: () => db.table("workspace").delete("blocked"),
    };
  }

  return {
    // Lost unlock means no usable key. Only leave an opaque fail-closed marker;
    // the next verified key holder rolls the encrypted generation forward.
    fence: () => db.table("workspace").put({ id: "blocked" }),
    transaction<T>(key: CryptoKey, task: (store: ReturnType<typeof access>) => Promise<T>) {
      // Dexie tracks native await through an async transaction scope.
      return db.transaction("rw", db.tables, async () => await task(access(key)));
    },
    close: () => db.close(),
  };
}
export type Store = Parameters<Parameters<ReturnType<typeof vault>["transaction"]>[1]>[0];
