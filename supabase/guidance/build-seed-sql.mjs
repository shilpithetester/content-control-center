// Prints INSERT statements for supabase/guidance/documents.json (append them to a migration).
// Run verify-excerpts.mjs first: only excerpts proven to match their official source may be added.
import fs from 'node:fs';
const docs = JSON.parse(fs.readFileSync(new URL('./documents.json', import.meta.url), 'utf8'));
const lit = s => { const t = '$g$'; if (String(s).includes(t)) throw Error('text contains ' + t); return t + s + t; };
for (const d of docs) {
  const cols = ['doc_key', 'source_code', 'title', 'issuing_body', 'document_title', 'section', 'publication_date', 'url', 'region', 'audience', 'keywords', 'content_text', 'verification_note'];
  const vals = cols.map(c => c === 'keywords' ? 'array[' + d.keywords.map(lit).join(', ') + ']' : lit(d[c] ?? ''));
  console.log('insert into public.guidance_documents (' + cols.join(', ') + ')\nvalues (' + vals.join(',\n  ') + ')\non conflict (doc_key) do nothing;\n');
}
