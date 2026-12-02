import PDFDocument from 'pdfkit';
import { normalizeWording } from './display-wording.js';

export function materialsToReview(materials) {
  return materials.filter(m => !m.competencyReviewed || !m.surveyReviewed)
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

export async function createMaterialReviewPdf(catalog, now = new Date()) {
  const materials = materialsToReview(catalog.materials);
  if (!materials.length) return null;
  const doc = new PDFDocument({ size: 'LETTER', margins: { top: 62, bottom: 60, left: 48, right: 48 }, bufferPages: true,
    info: { Title: 'SEMCME Materials to Review', Author: 'SEMCME' } });
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const width = 516;
  const bottom = 724;
  function pageHeader() {
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#155b83')
      .text('SEMCME  /  VIRTUAL MEMBERSHIP', 48, 30, { lineBreak: false });
    doc.moveTo(48, 46).lineTo(564, 46).strokeColor('#d8e3eb').stroke();
    doc.x = 48;
    doc.y = 62;
  }
  pageHeader();
  const optionsFor = link => ({ width, lineGap: 3, ...(link ? { link, underline: true } : {}) });
  function lineHeight(text, { bold = false, size = 10, link } = {}) {
    if (!link) text = normalizeWording(text);
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    return doc.heightOfString(text, optionsFor(link)) + doc.currentLineHeight(true) * 0.35;
  }
  function line(text, { bold = false, size = 10, color = '#263545', link } = {}) {
    if (!link) text = normalizeWording(text);
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
    const options = optionsFor(link);
    const height = doc.heightOfString(text, options);
    if (height < 180 && doc.y + height > bottom) doc.addPage();
    doc.text(text, options);
    doc.moveDown(0.35);
  }
  line('Materials to Review', { bold: true, size: 23 });
  line(`Generated ${now.toLocaleString('en-US', { timeZone: 'America/New_York' })} (Eastern Time)`);
  line(`${materials.length} materials | ACGME Competencies pending: ${materials.filter(m => !m.competencyReviewed).length} | Survey Areas pending: ${materials.filter(m => !m.surveyReviewed).length}`, { bold: true });
  line('Open each video or resource below to review its content. Amber labels mark unfinished reviews; green labels mark confirmed reviews.', { color: '#607080' });
  line('All saved materials with either review unfinished are included, even hidden materials. A confirmed review may correctly have no assigned categories.', { size: 9, color: '#607080' });
  for (const [index, m] of materials.entries()) {
    const blocks = [
      [`${index + 1}. ${m.title}`, { bold: true, size: 13 }],
      [[m.presenter, m.itemDate, m.type, m.enabled ? 'Visible' : 'Hidden'].filter(Boolean).join(' | '), { size: 9, color: '#607080' }],
    ];
    if (m.url) {
      blocks.push(['Open video / resource', { bold: true, size: 11, color: '#155b83', link: m.url }]);
      blocks.push([m.url, { size: 9, color: '#155b83', link: m.url }]);
    } else blocks.push(['No resource link saved', { bold: true, color: '#965600' }]);
    for (const [taxonomy, label, reviewed] of [['competency', 'ACGME Competencies', m.competencyReviewed], ['survey', 'Survey Areas', m.surveyReviewed]]) {
      blocks.push([`${label}: ${reviewed ? 'Confirmed' : 'NEEDS REVIEW'}`, { bold: true, color: reviewed ? '#256747' : '#965600' }]);
      blocks.push([`Assigned: ${(m.tags || []).filter(t => t.taxonomy === taxonomy).map(t => t.name).join('; ') || 'None'}`, {}]);
    }
    if (m.reviewNotes) blocks.push([`Review notes: ${m.reviewNotes}`, { size: 9, color: '#607080' }]);
    const height = blocks.reduce((sum, [text, style]) => sum + lineHeight(text, style), 24);
    // Keep ordinary entries together; unusually long notes may flow across pages.
    if (doc.y + Math.min(height, 240) > bottom || (height <= bottom - 62 && doc.y + height > bottom)) doc.addPage();
    doc.y += 10;
    doc.moveTo(48, doc.y).lineTo(564, doc.y).strokeColor('#d8e3eb').stroke();
    doc.y += 12;
    for (const [text, style] of blocks) line(text, style);
  }
  const { count } = doc.bufferedPageRange();
  for (let page = 0; page < count; page++) {
    doc.switchToPage(page);
    doc.font('Helvetica').fontSize(8).fillColor('#607080')
      .text(`Page ${page + 1} of ${count}`, 260, 752, { lineBreak: false });
  }
  doc.end();
  return output;
}
