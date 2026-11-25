/**
 * Point d'entrée du noyau protocole : réexporte l'API publique de chaque module.
 * Voir l'en-tête de chaque module pour le détail.
 */
export * from './protocol/bytes.js';
export * from './protocol/frame.js';
export * from './protocol/whitelist.js';
export * from './protocol/hid.js';
export * from './protocol/records.js';
export * from './model/profile.js';
export * from './device/session.js';
export * from './device/fake-keyboard.js';
