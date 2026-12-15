import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { numberedPorts, occupiedPorts, validateLink, sameConnection } from "../app/lib/link-endpoints.ts";
import { canonicalProjectForTransfer, projectToCsvFiles, projectExportToJson, buildImportPlan, materializeImport } from "../app/lib/topology-transfer.ts";
import { projectSnapshot } from "../app/lib/equipment-governance.ts";

const sample = JSON.parse(fs.readFileSync(new URL("../docs/開發計畫/2026-12-15-doc-link-sample.json",import.meta.url))).project;
const [core] = sample.devices;
const [first] = sample.links;

test("P01 explicit numbering, padded with numeric order, isolated and bounded", async () => {
  const before = structuredClone(sample);
  assert.deepEqual(await numberedPorts(core,"Gi1/0/","9","3",2),["Gi1/0/09","Gi1/0/10","Gi1/0/11"]);
  assert.deepEqual(await numberedPorts(core,"","0","2",1),["0","1"]);
  assert.deepEqual(await numberedPorts(core,"Port ","1","1",3),["Port 001"]);
  for (const [start,count] of [["1","0"],["1","513"],["999999","2"],["-1","3"],["1.2","4"],["","1"]]) {
    await assert.rejects(numberedPorts(core,"",start,count,2));
  }
  assert.deepEqual(before,sample);
});

test("P02/P03 both directions, no stale overwrites or collisions from delimiter characters", () => {
  assert.equal(validateLink(sample,first,first.id),"");
  assert.ok(sameConnection(first,structuredClone(first)));
  assert.ok(!sameConnection(first,{...first,toPort:"07"}));
  const reverse = {...first, from:first.to,to:first.from,fromPort:" uplink-a ",toPort:"01"};
  assert.match(validateLink(sample,reverse),/雙向/);
  assert.equal(validateLink(sample,reverse,first.id),"");
  assert.ok(occupiedPorts(sample.links,"sw-a").has("uplink-a"));
  assert.ok(!occupiedPorts(sample.links,"sw-a",first.id).has("uplink-a"));
  assert.match(validateLink(sample,{...reverse,toPort:"1"}),/來源/);
  assert.match(validateLink(sample,{...first,fromPort:"02"},first.id),/來源/);
  assert.match(validateLink(sample,{...first,to:"missing"},first.id),/不存在/);
  assert.ok(validateLink(sample,{...first,to:first.from},first.id));
  assert.ok(validateLink(sample,{...first,toPort:" "},first.id));
  assert.equal(validateLink(sample,{...first,kind:"wireless",fromPort:"",toPort:""}),"");
  const other={...core,id:"core:x"};
  const project={...sample,devices:[...sample.devices,other],links:[{...first,fromPort:"x:01"}]};
  assert.equal(validateLink(project,{...first,id:"new",from:other.id,toPort:"B"}),"");
});

test("P04 JSON v2, safe, five-file CSV and ID collisions preserve selected endpoints", () => {
  const source=structuredClone(sample);
  source.links[0]={...first,fromPort:"Gi1/0/01",toPort:"02",vlan:"0042",speed:"800 Mbps"};
  const csv=projectToCsvFiles(source,{safe:false,governanceOmissionSnapshot:projectSnapshot(source)});
  assert.equal(Object.keys(csv).length,5);
  const csvPlan=buildImportPlan(Object.entries(csv).map(([name,text])=>({name,text})));
  assert.equal(csvPlan.project.governance,undefined);
  for(const plan of [csvPlan,...[false,true].map(safe=>buildImportPlan([{name:"test.json",text:projectExportToJson(source,{safe})}]))]){
    assert.equal(plan.canApply,true);
    assert.deepEqual(plan.project.links,canonicalProjectForTransfer(source).links);
    const merged=materializeImport(source,plan,"merge");
    assert.equal(merged.links.length,8);
    for(const link of source.links){
      const added=merged.links.find(l=>l.id===link.id+"-import-2");
      assert.deepEqual([added.from,added.to,added.fromPort,added.toPort],[link.from+"-import-2",link.to+"-import-2",link.fromPort,link.toPort]);
    }
  }
});
