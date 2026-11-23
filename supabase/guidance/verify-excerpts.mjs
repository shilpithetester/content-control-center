// Proves every sentence of every curated excerpt appears in its downloaded official source.
// Usage: node supabase/guidance/verify-excerpts.mjs <downloads-folder>
// Each document's `source_file` is a path inside that folder: the official PDF converted with `pdftotext` (no -layout),
// or the page HTML converted to text. Comparison uses letters and digits only, so PDF spacing and column artefacts
// cannot hide a difference, and no reworded sentence can pass.
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
if (!dir) { console.error('usage: node verify-excerpts.mjs <downloads-folder>'); process.exit(2); }
const docs = JSON.parse(fs.readFileSync(new URL('./documents.json', import.meta.url), 'utf8'));
const key = s => s.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '');
let failures = 0;
for (const d of docs) {
  const source = key(fs.readFileSync(path.join(dir, d.source_file), 'utf8'));
  const parts = d.content_text.split(/(?<=[.:])\s+/).filter(p => key(p).length >= 4);
  const missing = parts.filter(p => !source.includes(key(p)));
  console.log((missing.length ? 'FAIL ' : 'ok   ') + d.doc_key + ' (' + parts.length + ' sentences)');
  for (const m of missing) { failures++; console.log('     not in source: ' + JSON.stringify(m)); }
}
console.log(failures ? failures + ' sentence(s) not found' : 'ALL SENTENCES VERIFIED');
process.exit(failures ? 1 : 0);
