/**
 * @module protocol/messages
 *
 * Petits outils de traduction communs aux couches basses (protocole, modèle,
 * session) : messages différés, jamais traduits au chargement.
 *
 * API publique :
 * - `joinMsgs(list) → msg | string` : liste de messages jointe par « ; »,
 *   traduite au moment de l'affichage (liste non vide).
 * - `errText(e) → msg | string` : texte différé d'une erreur (son `code` s'il
 *   est connu, sinon son `message`).
 * - `codedError(Classe, key, params)` : erreur d'une classe du projet dont le
 *   constructeur prend un message, avec `message` en anglais, `code` et `params`.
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
