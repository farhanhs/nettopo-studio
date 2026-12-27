// Synthetic inputs only; never derive data from the current workspace.
export const marker='QA_SYN_ONLY_D7E1C99';
export function graph() {
  return {
    devices:[{id:'qa-a',name:marker,type:'switch',x:12,y:20},
      {id:'qa-b',name:'QA node',type:'server',x:440,y:90}],
    links:[{id:'qa-wire',from:'qa-a',to:'qa-b',kind:'wired',fromPort:'Gi1/0/01',toPort:'LAN-01',vlan:'0042'}],
    groups:[],
    governance:{governanceVersion:1,
      records:[{deviceId:'qa-a',recordKind:'individual',lifecycleStatus:'inUse',assetNumber:'0007'}],
      events:[{eventId:'dabcf001-ccaa-4a01-8d51-000000000001',deviceId:'qa-a',
        at:'2026-12-27T00:00:00.000Z',reason:'QA inventory',actorLabel:'QA actor',
        changes:[{field:'recordKind',before:null,after:'individual'},
          {field:'lifecycleStatus',before:null,after:'inUse'},
          {field:'assetNumber',before:null,after:'0007'}]}]},
  };
}

export function changes() {
  const p=graph();
  p.devices[0].x=123;
  p.governance.records[0].assetNumber='0008';
  p.governance.events.push({eventId:'dabcf001-ccaa-4a01-8d51-000000000002',deviceId:'qa-a',
    at:'2026-12-27T00:05:00.000Z',reason:'QA change',
    changes:[{field:'assetNumber',before:'0007',after:'0008'}]});
  return p;
}

export function negatives() {
  const cases = {
    nestedUnknown:p=>{p.links[0].unlisted=true;},
    unsupported:p=>{p.governance.governanceVersion=2;},
    dangling:p=>{p.links[0].to='qa-absent';},
    secretKey:p=>{p.devices[0].password=marker;},
    secretURL:p=>{p.devices[0].url='https://qa.invalid/?token='+marker;},
    masked:p=>{p.devices[0].name='********';},
    oldValue:p=>{p.governance.events[1].changes[0].before='password='+marker;},
    actor:p=>{p.governance.events[1].actorLabel='password='+marker;},
    reason:p=>{p.governance.events[1].reason='password='+marker;},
    prefixRewrite:p=>{p.governance.events[0].reason='QA altered';},
    prefixDrop:p=>{p.governance.events.shift();},
    missingEvent:p=>{p.governance.events.pop();},
    badBefore:p=>{p.governance.events[1].changes[0].before='0006';},
    badAfter:p=>{p.governance.events[1].changes[0].after='0009';},
    duplicateEvent:p=>{p.governance.events[1].eventId=p.governance.events[0].eventId;},
    noRemovalConfirmation:p=>{p.devices.pop();p.links=[];},
  };
  return Object.entries(cases).map(([id,mutate])=>{
    const project=changes();
    mutate(project);
    return {id,project};
  });
}
