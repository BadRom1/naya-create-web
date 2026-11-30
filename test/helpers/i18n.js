/**
 * Translation test helper: inside `assert.throws` / `assert.rejects`,
 * `fr(/pattern/)` checks the French text of a translatable error (from its
 * `code`); its `message` stays in English.
 */
import assert from 'node:assert/strict';
import { errorMessage } from '../../src/i18n/index.js';

export const fr = (pattern) => (e) => {
  assert.match(errorMessage(e, 'fr'), pattern);
  return true;
};
