import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

export const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/qa-doc-001/doc-link-r1.json", import.meta.url)));
export function expectedPreview(project) {
  const names = new Map(project.devices.map(d => [d.id,d.name]));
  return project.links.map(link => ({
    from: { id:link.from, name:names.get(link.from) ?? null, port:link.fromPort ?? null },
    to: { id:link.to, name:names.get(link.to) ?? null, port:link.toPort ?? null },
    kind:link.kind, vlan:link.vlan ?? null, speed:link.speed ?? null,
  }));
}
test("L01 oracle distinguishes same names by ID and does not guess an unresolved endpoint", () => {
  const [both] = expectedPreview(fixture.project);
  assert.equal(both.from.name,both.to.name);
  assert.notEqual(both.from.id,both.to.id);
  assert.notEqual(both.from.name,fixture.canvasDecoy.name);
  const p=structuredClone(fixture.project);
  p.links[0].to=fixture.missingTargetId;
  assert.equal(expectedPreview(p)[0].to.name,null);
});
test("L02 oracle preserves four directed port combinations and leading zeros", () => {
  const rows=expectedPreview(fixture.project);
  assert.deepEqual(rows.map(r=>[r.from.port!==null,r.to.port!==null]),[[true,true],[true,false],[false,true],[false,false]]);
  assert.equal(rows[0].from.port,"01");
  assert.equal(rows[0].vlan,"0042");
  assert.equal(rows[1].speed,"10 Gbps");
});
