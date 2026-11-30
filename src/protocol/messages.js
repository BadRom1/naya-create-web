/**
 * @module protocol/messages
 *
 * Small translation helpers shared by the low layers (protocol, model,
 * session): deferred messages, never translated at load time.
 *
 * Public API:
 * - `joinMsgs(list) → msg | string`: messages joined with "; ", translated at
 *   display time (list must be non-empty).
 * - `errText(e) → msg | string`: deferred text of an error (its `code` if it
 *   is a known dictionary key, otherwise its `message`).
 * - `codedError(ErrorClass, key, params)`: error of a project class whose
 *   constructor takes a message, with an English `message`, `code` and `params`.
 */

import { hasKey, localize, msg, translate } from '../i18n/index.js';

export function joinMsgs(list) {
  return list.reduce((a, b) => msg('errors.list', { a, b }));
}

export function errText(e) {
  if (e && typeof e.code === 'string' && hasKey(e.code, 'en')) return msg(e.code, e.params);
  return e?.message ?? String(e);
}

export function codedError(ErrorClass, key, params = {}) {
  return localize(new ErrorClass(translate('en', key, params)), key, params);
}
