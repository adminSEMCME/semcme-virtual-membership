export const normalizeWording = value => typeof value === 'string' ? value.replace(/\bob\s*\/\s*gyn\b|\bobgyn\b/gi, 'OBGYN') : value;
const displayFields = new Set(['title', 'name', 'short', 'description', 'meta', 'presenter', 'reviewNotes', 'section', 'ctaLabel', 'label', 'group', 'heading', 'subtitle', 'eyebrow']);
// Normalize existing database and externally imported display text without changing URLs or identifiers.
export function displayWordingReplacer(key, value) {
  return displayFields.has(key) ? normalizeWording(value) : value;
}
