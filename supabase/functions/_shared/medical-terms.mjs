// Condition and nutrient names that contain digits ("type 2 diabetes", "HbA1c", "omega-3", "vitamin B12") are names, not quantities.
// Number rules skip such a name only when the same name already appears in the approved research claims, so swapping
// "type 2" for "type 1", or introducing a nutrient no claim mentions, is still caught as an invented number.
const NAMED_TERM_RE = /\btype[\s-]*[12]\s+diabet\w*|\bHbA1c\b|\bomega[\s-]*[369]\b|\bvitamin\s+(?:B(?:12|[1-9])|D[23]|K[12])\b|\bCOVID[\s-]*19\b|\bSARS[\s-]*CoV[\s-]*2\b/gi;
const key = term => term.toLowerCase().replace(/[\s-]+/g, '').replace(/^(type[12])diabet\w*$/, '$1diabetes');
export function stripNamedTerms(text, approvedText) {
  const approved = new Set([...String(approvedText || '').matchAll(NAMED_TERM_RE)].map(m => key(m[0])));
  return String(text || '').replace(NAMED_TERM_RE, term => approved.has(key(term)) ? ' ' : term);
}
