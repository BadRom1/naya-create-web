/**
 * Aides de test pour la traduction : `fr(/motif/)` vérifie, dans
 * `assert.throws` / `assert.rejects`, le texte français d'une erreur
 * traduisible (son `code`), son `message` restant en anglais.
 */
import assert from 'node:assert/strict';
import { errorMessage } from '../../src/i18n/index.js';

export const fr = (pattern) => (e) => {
  assert.match(errorMessage(e, 'fr'), pattern);
  return true;
};
