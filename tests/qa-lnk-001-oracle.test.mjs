import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const fixture=JSON.parse(fs.readFileSync(new URL("./fixtures/qa-lnk-001/project.json",import.meta.url)));
export const directed = link => [link.from,link.fromPort??null,link.to,link.toPort??null,link.kind,link.vlan??null,link.speed??null];
test("QA fixture separates equal names, direction, missing ports, and non-default rates",()=>{
  assert.equal(fixture.devices[0].name,fixture.devices[1].name);
  assert.notEqual(fixture.devices[0].id,fixture.devices[1].id);
  assert.deepEqual(fixture.links.map(directed),[
    ["qa-a","01","qa-b","Gi1/0/01","wired","0042","7 Gbps"],
    ["qa-c","xe-0/0/9","qa-a",null,"wired",null,null],
    ["qa-b",null,"qa-w",null,"wireless",null,null]
  ]);
});
