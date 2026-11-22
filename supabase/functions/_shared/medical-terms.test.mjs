import test from 'node:test';
import assert from 'node:assert/strict';
import { stripNamedTerms } from './medical-terms.mjs';
const digits = s => s.match(/\d+/g) || [];
test('a condition name already in the approved claims is not treated as a number', () => {
  const approved = 'Fibre lowered HbA1c in adults with type 2 diabetes; omega-3 and vitamin B12 were studied.';
  assert.deepEqual(digits(stripNamedTerms('This applies to adults, not specifically to Type-2 diabetic patients; HbA1c, Omega 3 and vitamin B12 matter.', approved)), []);
});
test('a name not in the approved claims keeps its digits, so swaps are still caught', () => {
  assert.deepEqual(digits(stripNamedTerms('In type 1 diabetes, vitamin D3 helped.', 'Adults with type 2 diabetes.')), ['1', '3']);
});
test('real quantities are never removed', () => {
  assert.deepEqual(digits(stripNamedTerms('Trials lasted 12 months in type 2 diabetes; most were 1 year or less.', 'type 2 diabetes')), ['12', '1']);
});
