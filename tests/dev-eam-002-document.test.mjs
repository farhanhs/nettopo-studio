import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ExcelJS from 'exceljs-hardened/dist/exceljs.min.js';
import { readTextDocument } from '../app/lib/document-text-reader.ts';
import { readXlsxDocument } from '../app/lib/document-xlsx-reader.ts';
import { createMappingProfile, exportMappingProfile, importMappingProfile, suggestBindings, validateMappingShape } from '../app/lib/document-mapping.ts';
import { convertDocument, prepareConvertedDocument } from '../app/lib/document-converter.ts';
import { redactDocumentText } from '../app/lib/document-redaction.ts';
const bytes = text => new TextEncoder().encode(text);
const fields = ['name', 'type', 'recordKind', 'lifecycleStatus', 'assetNumber', 'serialNumber', 'custodianName', 'custodianUnit', 'purpose'];
const select = (input, targets = fields) => [{ sheetOrTableId: input.tables[0].id, entityKind: 'device', headerRow: 1, firstDataRow: 2, bindings: targets.map((target, i) => ({ target, sourceColumn: i + 1, transform: 'preserve' })) }];
const source = () => readTextDocument(bytes(`${fields.join(',')}\nSynthetic,switch,individual,inUse,001,0002,Legal Person,Test unit,Lab use`), 'synthetic.csv');

test('DOC seven explicitly mapped fields create records not events; no guessing', async () => {
  const input = await source(), profile = await createMappingProfile(input, select(input));
  const draft = await convertDocument(input, profile), plan = prepareConvertedDocument(draft);
  assert.equal(profile.version, 2); assert.equal(plan.canApply, true);
  assert.equal(plan.project.governance.records[0].assetNumber, '001');
  assert.equal(plan.project.governance.records[0].serialNumber, '0002');
  assert.equal(plan.project.governance.events.length, 0);
  assert.equal(Object.hasOwn(draft.devices[0].value, 'assetNumber'), false);
  assert.deepEqual(suggestBindings(fields, 'device').map(b => b.target), ['name', 'type']);
  const legacy = await createMappingProfile(input, select(input, ['name', 'type']));
  assert.equal(legacy.version, 1);
  assert.equal(prepareConvertedDocument(await convertDocument(input, legacy)).project.governance, undefined);
});

test('profile v2 contains only mapping, v1 remains valid and mismatched versions/targets reject', async () => {
  const input = await source(), profile = await createMappingProfile(input, select(input)), artifact = exportMappingProfile(profile);
  assert.equal(JSON.stringify(JSON.parse(artifact)).includes('Legal Person'), false);
  assert.deepEqual(await importMappingProfile(artifact, input), profile);
  assert.throws(() => validateMappingShape({ ...profile, version: 1 }));
  await assert.rejects(importMappingProfile(JSON.stringify({ ...JSON.parse(artifact), version: 1 }), input));
  for (const target of ['deviceId', 'eventId', 'actorLabel', 'at', 'reason', 'governanceVersion']) {
    const bad = structuredClone(profile); bad.selections[0].bindings[2].target = target; assert.throws(() => validateMappingShape(bad));
  }
});

test('archived reader rejects mapping profile v2', { skip: !process.env.NETTOPO_HISTORICAL_READER_ROOT && 'Historical reader is not part of a fresh checkout; supply NETTOPO_HISTORICAL_READER_ROOT explicitly' }, async () => {
  const input = await source(), artifact = exportMappingProfile(await createMappingProfile(input, select(input)));
  const old = await import(pathToFileURL(path.resolve(process.env.NETTOPO_HISTORICAL_READER_ROOT, 'app/lib/document-mapping.ts')).href);
  await assert.rejects(old.importMappingProfile(artifact, input));
});

test('DOC invalid classification/quantity stays blocking, correction and exclusion revalidate', async () => {
  const input = await source(); input.tables[0].rows[1].cells[2].text = 'aggregate';
  const profile = await createMappingProfile(input, select(input));
  let draft = await convertDocument(input, profile); assert.equal(prepareConvertedDocument(draft).canApply, false);
  const id = draft.devices[0].draftId;
  draft = await convertDocument(input, profile, { corrections: { [id]: { recordKind: 'individual' } } });
  assert.equal(prepareConvertedDocument(draft).canApply, true);
  draft = await convertDocument(input, profile, { excludedIds: [id] });
  assert.equal(draft.devices.length, 0); assert.equal(prepareConvertedDocument(draft).project.governance, undefined);
});

test('XLSX numeric identity is not silently coerced; explicit text/correction preserves zeros', async () => {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Synthetic'); sheet.addRow(fields);
  sheet.addRow(['Synthetic', 'switch', 'individual', 'unknown', 1, '0002', '', '', '']); sheet.getCell('E2').numFmt = '000';
  const input = await readXlsxDocument(new Uint8Array(await book.xlsx.writeBuffer()), 'synthetic.xlsx');
  const profile = await createMappingProfile(input, select(input));
  const draft = await convertDocument(input, profile); assert.equal(prepareConvertedDocument(draft).canApply, false);
  assert.ok(draft.issues.some(issue => issue.code === 'DOC_NUMBER_FORMAT_UNSUPPORTED'));
  const corrected = prepareConvertedDocument(await convertDocument(input, profile, { corrections: { [draft.devices[0].draftId]: { assetNumber: '001' } } }));
  assert.equal(corrected.canApply, true); assert.equal(corrected.project.governance.records[0].assetNumber, '001');
});

test('S01 detects credential URLs, multiline key markers and NFKC, preserves negative inputs byte-for-byte', () => {
  const secrets = ['postgres://fake:S01_SENTINEL@example.invalid/db', '-----BEGIN PRIVATE KEY-----\nS01_SENTINEL\n-----END PRIVATE KEY-----', 'ｐａｓｓｗｏｒｄ＝S01_SENTINEL', 'ｈｔｔｐｓ：／／fake：S01_SENTINEL＠example.invalid', 'bearer S01_SENTINEL'];
  for (const value of secrets) assert.equal(redactDocumentText(value), '********');
  for (const value of ['https://example.invalid/device', 'equipment@lab', 'ＳＷ－０１', 'Legal Person', 'Maintenance unit']) assert.equal(redactDocumentText(value), value);
});

test('source preview and conversion never retain recognized secrets or save masked identities', async () => {
  for (const secret of ['postgres://fake:S01_SENTINEL@example.invalid/db', '-----BEGIN PRIVATE KEY-----\nS01_SENTINEL', 'ｔｏｋｅｎ＝S01_SENTINEL']) {
    const csv = `${fields.join(',')}\nSynthetic,switch,individual,unknown,"${secret}",0002,Legal Person,Lab,Test`;
    const input = await readTextDocument(bytes(csv), 'synthetic.csv');
    assert.doesNotMatch(JSON.stringify(input), /S01_SENTINEL/);
    const profile = await createMappingProfile(input, select(input)), draft = await convertDocument(input, profile);
    const plan = prepareConvertedDocument(draft);
    assert.equal(plan.canApply, false); assert.doesNotMatch(JSON.stringify({ draft, plan }), /S01_SENTINEL/);
    assert.notEqual(plan.project.governance?.records[0]?.assetNumber, '********');
    const maskedCorrection = await convertDocument(input, profile, { corrections: { [draft.devices[0].draftId]: { assetNumber: '********' } } });
    assert.equal(prepareConvertedDocument(maskedCorrection).canApply, false);
  }
});
