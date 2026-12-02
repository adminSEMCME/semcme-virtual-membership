import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createMaterialReviewPdf, materialsToReview } from '../data/material-review-pdf.js';

const base = { title: 'Review material', enabled: true, tags: [], url: 'https://www.youtube.com/watch?v=abcdefghijk&t=45' };
const materials = [
  { ...base, id: 'both', competencyReviewed: false, surveyReviewed: false },
  { ...base, id: 'competency', competencyReviewed: false, surveyReviewed: true },
  { ...base, id: 'survey', competencyReviewed: true, surveyReviewed: false, tags: [{ taxonomy: 'survey', name: 'Evaluation' }] },
  { ...base, id: 'hidden', enabled: false, competencyReviewed: false, surveyReviewed: false },
  { ...base, id: 'complete', competencyReviewed: true, surveyReviewed: true },
];
assert.deepEqual(materialsToReview(materials).map(m => m.id), ['both', 'competency', 'hidden', 'survey']);
const pdf = await createMaterialReviewPdf({ materials });
assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
assert.ok(pdf.includes(Buffer.from('/Subtype /Link')), 'resource links should be clickable');
assert.equal((pdf.toString('latin1').match(/\/URI \(https:\/\/www.youtube.com\/watch\?v=abcdefghijk&t=45\)/g) || []).length, 8,
  'every included video must have both a labeled link and a printed URL preserving the saved video address and timestamp');
const empty = await createMaterialReviewPdf({ materials: [materials[4]] });
assert.equal(empty, null, 'completed reviews must not generate a PDF');
assert.equal(await createMaterialReviewPdf({ materials: [] }), null, 'an empty catalog must not generate a PDF');
const adminSource = await readFile(new URL('../public/admin-catalog.js', import.meta.url), 'utf8');
const handlerSource = adminSource.slice(adminSource.indexOf("  $('#catalogExportReview').addEventListener"), adminSource.indexOf("  $('#catalogFilter').addEventListener"));
let handler;
const alerts = [];
const messages = [];
vm.runInNewContext(handlerSource, {
  $: () => ({ addEventListener: (_, callback) => { handler = callback; } }),
  busy: false, generation: 0,
  withLoading: async (_, __, task) => task(),
  fetch: async () => ({ status: 204, ok: true, blob() { assert.fail('Empty exports must not download a blob'); } }),
  window: { alert: text => alerts.push(text) },
  message: text => messages.push(text),
});
await handler({ currentTarget: {} });
assert.deepEqual(alerts, ['No material needs to be reviewed.']);
assert.deepEqual(messages, ['No material needs to be reviewed.']);
if (process.argv.includes('--preview')) {
  await mkdir('tmp/pdfs', { recursive: true });
  await writeFile('tmp/pdfs/review-preview.pdf', await createMaterialReviewPdf({ materials: [
    ...materials,
    { ...base, id: 'long', title: 'A long educational material title about faculty development, clinical supervision, feedback, and assessment across multiple learning environments', presenter: 'Example Presenter', reviewNotes: 'Review the learning objectives and confirm all applicable connections. '.repeat(80) },
  ] }));
}
console.log('PASS: either unfinished review included, hidden and tagged materials included, completed reviews excluded, downloadable PDFs and links.');
