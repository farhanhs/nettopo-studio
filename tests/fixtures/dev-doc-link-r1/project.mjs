export function linkPreviewProject() {
  const first = 'synthetic-device-' + 'source-'.repeat(12) + 'A';
  const second = 'synthetic-device-' + 'target-'.repeat(12) + 'B';
  const name = '合成同名交換器' + 'LongUnbrokenDeviceName'.repeat(8);
  return {
    devices: [
      { id: first, name, type: 'switch', x: 100, y: 100 },
      { id: second, name, type: 'switch', x: 440, y: 100 },
    ],
    links: [
      { id: 'both-ports', from: first, to: second, kind: 'wired', fromPort: '01', toPort: '02', vlan: '10,20', speed: '10 Gbps' },
      { id: 'source-only', from: first, to: second, kind: 'wired', fromPort: '01-' + 'LongSourcePort'.repeat(8), vlan: '30', speed: '1 Gbps' },
      { id: 'target-only', from: second, to: first, kind: 'wired', toPort: '09-' + 'LongTargetPort'.repeat(8), vlan: '40', speed: '100 Mbps' },
      { id: 'no-ports', from: first, to: second, kind: 'wireless' },
    ], groups: [],
  };
}
