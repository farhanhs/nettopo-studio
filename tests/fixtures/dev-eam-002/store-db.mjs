// Synthetic transaction double. Real IndexedDB behavior is separately checked in Browser.
let data = { customers: [], topologies: [], meta: [] }, active;
const copy = value => structuredClone(value);
export const fixture = {
  failure: false, afterRead: undefined, afterWrite: undefined, commits: 0,
  reset(value) { data = copy(value); this.failure = false; this.afterRead = undefined; this.afterWrite = undefined; this.commits = 0; },
  rows() { return copy(data); },
};
const table = name => ({
  async toArray() { return copy((active ?? data)[name]); },
  async get(id) { const value = copy((active ?? data)[name].find(row => (row.id ?? row.key) === id)); if (active && fixture.afterRead) await fixture.afterRead(); return value; },
  async add(value) { const rows = (active ?? data)[name]; if (rows.some(row => (row.id ?? row.key) === (value.id ?? value.key))) throw new Error('synthetic duplicate'); rows.push(copy(value)); if (active && fixture.afterWrite) await fixture.afterWrite(); },
  async bulkAdd(values) { for (const value of values) await this.add(value); },
  async bulkPut(values) { for (const value of values) { const rows = (active ?? data)[name]; const index = rows.findIndex(row => (row.id ?? row.key) === (value.id ?? value.key)); if (index < 0) rows.push(copy(value)); else rows[index] = copy(value); } },
  async update(id, changes) { const rows = (active ?? data)[name], index = rows.findIndex(row => row.id === id); if (index < 0) return 0; rows[index] = { ...rows[index], ...copy(changes) }; if (active && fixture.afterWrite) await fixture.afterWrite(); return 1; },
  async delete(id) { const target = active ?? data; target[name] = target[name].filter(row => row.id !== id); },
  where(field) { return { equals(value) { return { async delete() { const target = active ?? data; target[name] = target[name].filter(row => row[field] !== value); } }; } }; },
});
export const topologyDb = {
  customers: table('customers'), topologies: table('topologies'), meta: table('meta'),
  async transaction(...args) {
    if (active) throw new Error('Unexpected overlapping transaction');
    active = copy(data);
    try { const value = await args.at(-1)(); if (fixture.failure) throw new Error('synthetic abort; never expose this payload'); data = active; fixture.commits++; return value; }
    finally { active = undefined; }
  },
};
