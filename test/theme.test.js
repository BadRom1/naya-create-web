// Thème clair / sombre : réglage à trois états (Système / Clair / Sombre),
// attribut `data-theme` de <html>, script en ligne anti-flash d'index.html,
// et aucune couleur écrite en dur hors des variables du thème (sauf données LED).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

import { THEME_CHOICES, THEME_SETTING_KEY, loadThemeSetting, saveThemeSetting, themeAttribute } from '../src/ui/format.js';
import { DEFAULT_LED_COLOR, LED_INK_DARK, LED_INK_LIGHT, ledInkFor } from '../src/ui/led-view.js';
import { THEME_OPTIONS, nextThemeChoice, syncThemePicker, themeIconSpec, themePickerView } from '../src/ui/theme-picker.js';
import { FakeNode, installFakeDom } from './helpers/fake-dom.js';
import { setLocale } from '../src/i18n/index.js';

// Textes attendus en français (langue d'origine de l'interface).
setLocale('fr');

installFakeDom();

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

const memoryStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const brokenStore = {
  getItem: () => {
    throw new Error('refusé');
  },
  setItem: () => {
    throw new Error('plein');
  },
  removeItem: () => {
    throw new Error('refusé');
  },
};

test('thème : « system » par défaut, stockage absent ou en erreur', () => {
  assert.deepEqual([...THEME_CHOICES], ['system', 'light', 'dark']);
  assert.equal(loadThemeSetting(memoryStore()), 'system');
  assert.equal(loadThemeSetting(null), 'system');
  assert.equal(loadThemeSetting(undefined), 'system');
  assert.equal(loadThemeSetting(brokenStore), 'system');
  assert.equal(saveThemeSetting(null, 'light'), false);
  assert.equal(saveThemeSetting(brokenStore, 'dark'), false);
  assert.equal(saveThemeSetting(brokenStore, 'system'), false);
});

test('thème : choix mémorisé ; « system » retire la clé', () => {
  const s = memoryStore();
  assert.equal(saveThemeSetting(s, 'light'), true);
  assert.equal(s.m.get(THEME_SETTING_KEY), 'light');
  assert.equal(loadThemeSetting(s), 'light');
  assert.equal(saveThemeSetting(s, 'dark'), true);
  assert.equal(loadThemeSetting(s), 'dark');
  assert.equal(saveThemeSetting(s, 'system'), true);
  assert.equal(s.m.has(THEME_SETTING_KEY), false);
  assert.equal(loadThemeSetting(s), 'system');
});

test('thème : valeur invalide lue → « system » ; refusée à l’écriture, sans rien écrire', () => {
  for (const bad of ['blue', 'Light', 'DARK', '', '1', 'system ']) {
    assert.equal(loadThemeSetting(memoryStore({ [THEME_SETTING_KEY]: bad })), 'system', bad);
  }
  const s = memoryStore({ [THEME_SETTING_KEY]: 'dark' });
  for (const bad of ['blue', '', null, undefined, 1, true]) assert.equal(saveThemeSetting(s, bad), false);
  assert.equal(s.m.get(THEME_SETTING_KEY), 'dark');
});

test('thème : attribut data-theme de <html> (absent pour « system »)', () => {
  assert.equal(themeAttribute('light'), 'light');
  assert.equal(themeAttribute('dark'), 'dark');
  assert.equal(themeAttribute('system'), null);
  assert.equal(themeAttribute('blue'), null);
  assert.equal(themeAttribute(undefined), null);
});

// ---------------------------------------------------------------------------
// Script en ligne du <head> : même résultat que loadThemeSetting + themeAttribute
// ---------------------------------------------------------------------------

const html = read('index.html');
const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];

/** Exécute le script en ligne avec un faux document et un faux stockage ; renvoie l'attribut posé (ou null). */
function runInlineScript(storage) {
  const attrs = new Map();
  const documentElement = { setAttribute: (k, v) => attrs.set(k, String(v)) };
  const context = { document: { documentElement } };
  Object.defineProperty(context, 'localStorage', {
    get() {
      if (storage === 'throw-access') throw new Error('accès refusé');
      return storage;
    },
  });
  vm.runInNewContext(inlineScripts[0][1], context);
  return attrs.get('data-theme') ?? null;
}

test('index.html : un seul script en ligne, classique, avant la feuille de style ; pas de CSP qui l’interdirait', () => {
  assert.equal(inlineScripts.length, 1);
  assert.doesNotMatch(inlineScripts[0][0], /type=["']module/);
  assert.ok(html.indexOf(inlineScripts[0][0]) < html.indexOf('rel="stylesheet"'));
  assert.doesNotMatch(html, /Content-Security-Policy/i);
  assert.match(html, /<meta name="color-scheme" content="light dark" \/>/);
  assert.ok(inlineScripts[0][1].includes(`'${THEME_SETTING_KEY}'`), 'même clé que THEME_SETTING_KEY');
});

test('index.html : le script en ligne pose le même attribut que l’application', () => {
  for (const stored of ['light', 'dark', 'system', 'blue', '', null]) {
    const s = memoryStore(stored === null ? {} : { [THEME_SETTING_KEY]: stored });
    assert.equal(runInlineScript(s), themeAttribute(loadThemeSetting(s)), String(stored));
  }
  assert.equal(runInlineScript(brokenStore), null);
  assert.equal(runInlineScript('throw-access'), null);
});

test('index.html : groupe radio « Thème » sur la même ligne que Lisez-moi et le mode debug', () => {
  const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  const bar = footer.slice(footer.indexOf('<div class="footer-bar">'));
  assert.match(bar, /href="README.md"/);
  assert.match(bar, /id="debug-toggle"/);
  assert.match(bar, /<div id="theme-picker" class="theme-picker" role="radiogroup" aria-label="Theme" data-i18n-attr="aria-label:theme.picker.label"><\/div>/);
  assert.match(bar, /<div id="locale-picker" class="locale-picker" role="radiogroup" aria-label="Language" data-i18n-attr="aria-label:locale.picker.label"><\/div>/);
  assert.equal([...bar.matchAll(/class="footer-sep" aria-hidden="true">·</g)].length, 3);
  assert.doesNotMatch(html, /theme-select|<select[^>]*theme/);
});

test('sélecteur de thème : trois radios nommés, avec infobulle, état et tabulation itinérante', () => {
  const buttons = themePickerView('light', () => {});
  assert.deepEqual(
    buttons.map((b) => [b.getAttribute('role'), b.dataset.theme, b.getAttribute('aria-label'), b.getAttribute('aria-checked'), b.getAttribute('tabindex')]),
    [
      ['radio', 'system', 'Thème du système', 'false', '-1'],
      ['radio', 'light', 'Clair', 'true', '0'],
      ['radio', 'dark', 'Sombre', 'false', '-1'],
    ],
  );
  for (const b of buttons) {
    assert.equal(b.getAttribute('type'), 'button');
    assert.ok(b.getAttribute('title'));
    const icon = b.children[0];
    assert.equal(icon.tagName, 'svg');
    assert.equal(icon.getAttribute('aria-hidden'), 'true');
    assert.equal(icon.getAttribute('stroke'), 'currentColor');
    assert.equal(icon.getAttribute('viewBox'), '0 0 24 24');
  }
  // Choix inconnu : « system » actif.
  assert.deepEqual(themePickerView('blue', () => {}).map((b) => b.getAttribute('aria-checked')), ['true', 'false', 'false']);
  // Clic : rappelle le choix.
  const chosen = [];
  const [, , dark] = themePickerView('system', (v) => chosen.push(v));
  dark.listeners.find(([t]) => t === 'click')[1]();
  assert.deepEqual(chosen, ['dark']);
  // Mise à jour sans reconstruire.
  const group = new FakeNode('div');
  group.append(...themePickerView('system', () => {}));
  syncThemePicker(group, 'dark');
  assert.deepEqual(group.children.map((b) => [b.getAttribute('aria-checked'), b.getAttribute('tabindex')]), [['false', '-1'], ['false', '-1'], ['true', '0']]);
});

test('sélecteur de thème : flèches en boucle, Début et Fin ; autres touches ignorées', () => {
  assert.equal(nextThemeChoice('system', 'ArrowRight'), 'light');
  assert.equal(nextThemeChoice('light', 'ArrowDown'), 'dark');
  assert.equal(nextThemeChoice('dark', 'ArrowRight'), 'system');
  assert.equal(nextThemeChoice('system', 'ArrowLeft'), 'dark');
  assert.equal(nextThemeChoice('light', 'ArrowUp'), 'system');
  assert.equal(nextThemeChoice('dark', 'Home'), 'system');
  assert.equal(nextThemeChoice('system', 'End'), 'dark');
  assert.equal(nextThemeChoice('light', 'Enter'), null);
  assert.equal(nextThemeChoice('light', 'Tab'), null);
  assert.deepEqual(THEME_OPTIONS.map((o) => o.value), [...THEME_CHOICES]);
  for (const o of THEME_OPTIONS) assert.ok(themeIconSpec(o.icon), o.icon);
  assert.equal(themeIconSpec('inconnu'), null);
});

// ---------------------------------------------------------------------------
// Feuille de style : chaque couleur suit le thème
// ---------------------------------------------------------------------------

const css = read('styles.css');
const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const COLOR_LITERAL = /(?<![\w-])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;

test('styles.css : color-scheme suit le thème (système par défaut, forcé par data-theme)', () => {
  const code = stripCssComments(css);
  assert.match(code, /:root\s*\{\s*color-scheme:\s*light dark;/);
  assert.match(code, /:root\[data-theme='light'\]\s*\{\s*color-scheme:\s*light;\s*\}/);
  assert.match(code, /:root\[data-theme='dark'\]\s*\{\s*color-scheme:\s*dark;\s*\}/);
});

test('styles.css : couleurs seulement dans les variables de :root, en light-dark(clair, sombre)', () => {
  const code = stripCssComments(css);
  const rootBlock = code.match(/:root\s*\{[\s\S]*?\n\}/)[0];
  // Hors de :root : aucune couleur littérale, ni nommée (« transparent » reste permis : ce n'est pas une teinte).
  const rest = code.replace(rootBlock, '');
  assert.deepEqual(rest.match(COLOR_LITERAL) ?? [], []);
  const named = [...rest.matchAll(/:\s*([^;{}]+);/g)].flatMap(([, v]) => v.match(CSS_NAMED_WORD) ?? []).filter((w) => !['transparent', 'currentcolor'].includes(w.toLowerCase()));
  assert.deepEqual(named, []);
  // Dans :root : toute variable de couleur a ses deux valeurs, sauf les couleurs fixes voulues.
  const SAME_IN_BOTH = new Set(['--nf-on-action', '--nf-alert-strong', '--nf-brand']);
  for (const [, name, value] of rootBlock.matchAll(/^\s*(--[\w-]+):\s*(.+);$/gm)) {
    if (!COLOR_LITERAL.test(value)) continue;
    COLOR_LITERAL.lastIndex = 0;
    if (SAME_IN_BOTH.has(name)) continue;
    assert.match(value, /^light-dark\(/, name);
  }
});

// ---------------------------------------------------------------------------
// JS de l'interface : aucune couleur en dur, hors données LED
// ---------------------------------------------------------------------------

const CSS_NAMED_COLORS = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey
darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey
darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite
gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue
lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid
mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin
navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff
peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver
skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow
yellowgreen`.split(/\s+/);
/** Mot isolé qui est un nom de couleur CSS (pour les valeurs de styles.css, hors noms de classes et de variables). */
const CSS_NAMED_WORD = new RegExp(`(?<![\\w-])(?:${CSS_NAMED_COLORS.join('|')})(?![\\w-])`, 'gi');

const stripJsComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
/** Sélecteurs d'identifiant (« $('#add') », « querySelector('#face') ») : pas des couleurs. */
const stripIdSelectors = (s) => s.replace(/(?:\$|querySelector(?:All)?)\((['"`])#[\w-]+\1\)/g, '$($1$1)');
/**
 * Couleur nommée affectée à une propriété de couleur (clé d'objet ou CSS en
 * texte : color, *Color, *-color, background, fill, stroke) : les 148 noms CSS
 * plus « transparent ». « currentColor » reste permis : il suit le texte, donc
 * le thème (les icônes en dépendent). Limite : un nom de couleur hors de ces
 * propriétés (variable, argument) n'est pas vu.
 */
const NAMED_COLOR = new RegExp(`\\b(?:[\\w-]*color|background|fill|stroke)['"]?\\s*[:=]\\s*['"\`]?\\s*(?:${CSS_NAMED_COLORS.join('|')}|transparent)\\b`, 'gi');
/** Seules couleurs admises : les données LED de led-view.js (constantes nommées). */
const ALLOWED = { 'led-view.js': ['#ff0000', '#000000', '#111111', '#ffffff'] };

test('src/ui/*.js : aucune couleur codée en dur, hors données LED', () => {
  const dir = new URL('src/ui/', root);
  const found = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const code = stripIdSelectors(stripJsComments(readFileSync(new URL(file, dir), 'utf8')));
    const hits = [...(code.match(COLOR_LITERAL) ?? []), ...(code.match(NAMED_COLOR) ?? [])].map((h) => h.toLowerCase());
    if (hits.length) found[file] = hits;
  }
  assert.deepEqual(found, ALLOWED);
});

test('le test des couleurs en dur reconnaît bien les formes interdites', () => {
  const samples = ["style: { color: '#fff' }", 'fill: "#1a1a1d"', "`background: rgb(0 0 0 / .5)`", "stroke: 'oklch(70% 0.1 150)'", "{ fill: 'red' }", "'background-color: white'", "style: { backgroundColor: 'rebeccapurple' }", "{ borderColor: 'transparent' }", "'stop-color: papayawhip'"];
  for (const s of samples) assert.ok((stripJsComments(s).match(COLOR_LITERAL) ?? stripJsComments(s).match(NAMED_COLOR) ?? []).length, s);
  for (const raw of ["$('#add')", "document.querySelector('#face')", "$('#btn-find')", "fill: 'currentColor'", "'#led-key-3'", "class: 'cat-red'", "transparent: [rect(1)]", "label: 'Transparente'"]) {
    const s = stripIdSelectors(raw);
    assert.equal((s.match(COLOR_LITERAL) ?? []).length + (s.match(NAMED_COLOR) ?? []).length, 0, raw);
  }
});

// ---------------------------------------------------------------------------
// LED : le libellé garde le meilleur contraste sur la couleur de la touche
// ---------------------------------------------------------------------------

test('LED : encre du libellé = la plus contrastée (WCAG), indépendante du thème', () => {
  assert.equal(DEFAULT_LED_COLOR, '#ff0000');
  assert.equal(ledInkFor('#ffffff'), LED_INK_DARK);
  assert.equal(ledInkFor('#000000'), LED_INK_LIGHT);
  assert.equal(ledInkFor('#0000ff'), LED_INK_LIGHT);
  assert.equal(ledInkFor('#5647ff'), LED_INK_LIGHT);
  // Ancien seuil de luma (BT.601 > 150) : blanc sur vert pur (1,4:1), sur rouge (4,0:1) et sur magenta (3,1:1).
  assert.equal(ledInkFor('#00ff00'), LED_INK_DARK);
  assert.equal(ledInkFor('#ff0000'), LED_INK_DARK);
  assert.equal(ledInkFor('#ff00ff'), LED_INK_DARK);
  assert.equal(ledInkFor('#ffa200'), LED_INK_DARK);
});
