// Text-button icons (button-icons.js) and the layer LED effect radio group (effect-picker.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FakeNode, installFakeDom } from './helpers/fake-dom.js';
import { hasKey, setLocale, translate } from '../src/i18n/index.js';
import { fromBackup, layerListEntry, replaceLayerListEntry } from '../src/model/profile.js';
import { LAYER_EFFECTS } from '../src/model/layer-effects.js';
import { LED_BARS } from '../src/model/led-colors.js';
import { BUTTON_ICON_IDS, BUTTON_ICON_SHAPES, EFFECT_ICONS, buttonIcon, buttonIconSpec, decorateButtonIcons, setIconLabel, withIcon } from '../src/ui/button-icons.js';
import { effectPickerView, nextEffectValue } from '../src/ui/effect-picker.js';
import { ledScreenView } from '../src/ui/led-view.js';
import { applyLayerEffect, layerEffectModel, resetLayerEffect } from '../src/ui/led-editor-model.js';
import { ACTION_ICON_SHAPES } from '../src/ui/action-icons.js';
import { THEME_ICON_SHAPES } from '../src/ui/theme-picker.js';
import { applyStaticTranslations } from '../src/ui/i18n-dom.js';
import { hasCommandModifier } from '../src/ui/dom.js';

installFakeDom();
setLocale('en');

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const html = read('index.html');
const reference = fromBackup(read('demo/demo-profile.json'));
const LAYER = reference.ledMaps[0].index;

/** Descendant of a node (or of a list of nodes) by id. */
function byId(nodes, id) {
  for (const n of [nodes].flat(Infinity)) {
    if (!n) continue;
    if (n.getAttribute?.('id') === id) return n;
    for (const c of n.walk?.() ?? []) if (c.getAttribute?.('id') === id) return c;
  }
  return null;
}
const firstIcon = (el) => el.children.find((c) => c.tagName === 'svg') ?? null;

// ---------------------------------------------------------------------------
// Icon set
// ---------------------------------------------------------------------------

const NEW_BUTTON_ICONS = ['connect', 'disconnect', 'demo', 'reread', 'undo', 'redo', 'changes', 'write', 'simulate', 'close', 'export', 'import', 'find-key', 'apply-layer', 'apply-all-layers', 'revert-layer', 'led-off', 'edit', 'erase', 'apply', 'solid', 'breathe', 'spectrum', 'swirl'];

test('button icons: each exists, decorative (aria-hidden), 24×24, currentColor', () => {
  assert.deepEqual([...BUTTON_ICON_IDS].sort(), [...NEW_BUTTON_ICONS].sort());
  // Icons reused from the action set.
  for (const id of [...BUTTON_ICON_IDS, 'revert', 'layers', 'copy', 'clear']) {
    const el = buttonIcon(id);
    assert.ok(el, id);
    assert.equal(el.tagName, 'svg');
    assert.equal(el.getAttribute('aria-hidden'), 'true', id);
    assert.equal(el.getAttribute('focusable'), 'false', id);
    assert.equal(el.getAttribute('viewBox'), '0 0 24 24', id);
    assert.equal(el.getAttribute('stroke'), 'currentColor', id);
    assert.equal(el.getAttribute('stroke-width'), '1.75', id);
    assert.equal(el.getAttribute('data-icon'), id);
    assert.ok(el.children.length > 0, id);
  }
  assert.equal(buttonIconSpec('nope'), null);
  assert.equal(buttonIconSpec('constructor'), null);
});

test('effect icons: Solid, Breathe, Spectrum, Swirl, from the same builder (class of choice)', () => {
  assert.deepEqual(
    LAYER_EFFECTS.map((e) => EFFECT_ICONS[e.value]),
    ['solid', 'breathe', 'spectrum', 'swirl'],
  );
  for (const id of Object.values(EFFECT_ICONS)) {
    const el = buttonIcon(id, { className: 'icon effect-icon' });
    assert.equal(el.getAttribute('class'), 'icon effect-icon', id);
    assert.equal(el.getAttribute('aria-hidden'), 'true', id);
    assert.equal(el.getAttribute('viewBox'), '0 0 24 24', id);
    assert.equal(el.getAttribute('stroke'), 'currentColor', id);
  }
});

test('all line icons (actions, buttons, effects, theme): no hard-coded colour', () => {
  const tables = { action: ACTION_ICON_SHAPES, button: BUTTON_ICON_SHAPES, theme: THEME_ICON_SHAPES };
  for (const [table, shapesById] of Object.entries(tables)) {
    for (const [id, shapes] of Object.entries(shapesById)) {
      for (const [tag, attrs] of shapes) {
        assert.ok(['path', 'rect', 'circle'].includes(tag), `${table}.${id}: tag ${tag}`);
        for (const [k, v] of Object.entries(attrs)) {
          assert.doesNotMatch(String(v), /#|rgb|hsl|oklch/i, `${table}.${id}: ${k}=${v}`);
          if (k === 'fill' || k === 'stroke') assert.ok(['none', 'currentColor'].includes(v), `${table}.${id}: ${k}=${v}`);
        }
      }
    }
  }
});

test('shared shape helpers: no local copy of STROKE, p, rect, circle left', () => {
  for (const file of ['action-icons.js', 'theme-picker.js', 'button-icons.js', 'effect-picker.js']) {
    const code = read(`src/ui/${file}`);
    assert.doesNotMatch(code, /const STROKE = |const (?:p|rect|circle) = \(/, file);
  }
});

test('withIcon: icon first, then the label, which stays visible', () => {
  const [icon, label] = withIcon('revert', 'Restore');
  assert.equal(icon.getAttribute('data-icon'), 'revert');
  assert.equal(icon.getAttribute('aria-hidden'), 'true');
  assert.equal(label.tagName, 'span');
  assert.equal(label.textContent, 'Restore');
});

// ---------------------------------------------------------------------------
// Static HTML
// ---------------------------------------------------------------------------

const STATIC_ICONS = {
  'btn-connect': 'connect',
  'btn-demo': 'demo',
  'btn-reread': 'reread',
  'btn-disconnect': 'disconnect',
  'btn-changes': 'changes',
  'btn-changes-close': 'close',
  'btn-flash': 'write',
  'btn-flash-cancel': 'close',
  'btn-flash-confirm': 'write',
  'btn-find': 'find-key',
  'btn-export': 'export',
  'btn-export-target': 'export',
  'btn-revert': 'revert',
  'btn-copy-log': 'copy',
  'btn-clear-log': 'erase',
};

test('index.html: every listed button declares its icon, the label is in a <span>', () => {
  for (const [id, icon] of Object.entries(STATIC_ICONS)) {
    const tag = html.match(new RegExp(`<button[^>]*\\sid="${id}"[^>]*>`))?.[0];
    assert.ok(tag, id);
    assert.match(tag, new RegExp(`data-button-icon="${icon}"`), id);
    // data-i18n on the button itself would wipe the icon on language change.
    assert.doesNotMatch(tag, /\sdata-i18n=/, id);
    if (id !== 'btn-changes-close') assert.match(tag, /class="[^"]*\bwith-icon\b/, id);
  }
  // "Import a backup…" is a <label> around the file input.
  assert.match(html, /<label class="file-button with-icon" data-button-icon="import">\s*<span data-i18n="page.backup.import">/);
  for (const [, icon] of html.matchAll(/data-button-icon="([^"]+)"/g)) assert.ok(buttonIconSpec(icon), icon);
  // No hand-written icon left in the buttons' HTML: everything goes through the common builder.
  assert.doesNotMatch(html.match(/<dialog id="changes-dialog"[\s\S]*?<\/dialog>/)[0], /<svg/);
});

test('decorateButtonIcons: icon prepended, only once', () => {
  const btn = new FakeNode('button');
  btn.dataset.buttonIcon = 'connect';
  const label = new FakeNode('span');
  label.textContent = 'Connect';
  btn.append(label);
  const unknown = new FakeNode('button');
  unknown.dataset.buttonIcon = 'nope';
  const page = new FakeNode('div');
  page.append(btn, unknown);
  decorateButtonIcons(page);
  decorateButtonIcons(page);
  assert.equal(btn.children.length, 2);
  assert.equal(btn.children[0].getAttribute('data-icon'), 'connect');
  assert.equal(btn.children[0].getAttribute('aria-hidden'), 'true');
  assert.equal(btn.children[1], label);
  assert.equal(unknown.children.length, 0);
});

test('app.js: icons set at startup, on layer tabs, the write button and "Revert"', () => {
  const app = read('src/ui/app.js');
  assert.match(app, /decorateButtonIcons\(document\)/);
  assert.match(app, /withIcon\('layers', /);
  assert.match(app, /setIconLabel\(btn, simulate \? 'simulate' : 'write', label\)/);
  // Footer radio groups: Alt/Ctrl/Meta + arrow left to the browser.
  for (const fn of ['onThemeKeydown', 'onLocaleKeydown']) {
    assert.match(app, new RegExp(`function ${fn}\\(e\\) \\{[^}]*?if \\(hasCommandModifier\\(e\\)\\) return;`), fn);
  }
  assert.match(app, /id: 'ed-revert-key', class: 'with-icon'[^\n]*withIcon\('revert'/);
  // Gesture panel (Modules tab): « No action » and « Restore the read value » with the Keymap panel icons.
  const gesturePanel = read('src/ui/gesture-picker-view.js');
  for (const icon of ['none', 'revert']) assert.match(gesturePanel, new RegExp(`iconLabelView\\(SPECIAL_ICONS\\.${icon}, `), icon);
  assert.match(read('src/ui/action-editor.js'), /withIcon\('apply', submitLabel\)/);
});

/** Static HTML buttons: `{ id, icon, key }`, read from index.html. */
const staticButtons = [...html.matchAll(/<(?:button|label)\b[^>]*?data-button-icon="([^"]+)"[^>]*>\s*<span data-i18n="([^"]+)">/g)].map((m) => ({
  id: m[0].match(/\sid="([^"]+)"/)?.[1] ?? 'import',
  icon: m[1],
  key: m[2],
}));

/** Fake DOM: one button per entry, English label in a `<span data-i18n>`, like index.html. */
function staticPage() {
  const page = new FakeNode('body');
  for (const { id, icon, key } of staticButtons) {
    const btn = new FakeNode('button');
    btn.setAttribute('id', id);
    btn.dataset.buttonIcon = icon;
    const span = new FakeNode('span');
    span.dataset.i18n = key;
    span.textContent = translate('en', key);
    btn.append(span);
    page.append(btn);
  }
  return page;
}

test('functional: decoration, translation, then language change → every button keeps its icon and translated label', () => {
  assert.ok(staticButtons.length >= 13, `buttons found: ${staticButtons.length}`);
  const page = staticPage();
  try {
    setLocale('en');
    decorateButtonIcons(page);
    applyStaticTranslations(page);
    for (const locale of ['fr', 'en', 'fr']) {
      setLocale(locale);
      applyStaticTranslations(page);
      decorateButtonIcons(page); // idempotent
      for (const btn of page.children) {
        const { icon, key } = staticButtons.find((b) => b.id === btn.getAttribute('id'));
        const svgs = btn.children.filter((c) => c.tagName === 'svg');
        assert.equal(svgs.length, 1, `${locale} ${btn.getAttribute('id')}`);
        assert.equal(btn.children[0].getAttribute('data-icon'), icon);
        assert.equal(btn.children[1].textContent, translate(locale, key), `${locale} ${key}`);
      }
    }
  } finally {
    setLocale('en');
  }
});

test('functional: write button redrawn after language and mode change (icon + label)', () => {
  const btn = new FakeNode('button');
  try {
    for (const [locale, simulate] of [['en', false], ['fr', false], ['fr', true], ['en', true]]) {
      setLocale(locale);
      const label = translate(locale, simulate ? 'app.flash.simulateButton' : 'app.flash.writeButton');
      const id = simulate ? 'simulate' : 'write';
      assert.equal(setIconLabel(btn, id, label), true, `${locale} ${simulate}`);
      assert.equal(btn.children.length, 2);
      assert.equal(btn.children[0].getAttribute('data-icon'), id);
      assert.equal(btn.children[0].getAttribute('aria-hidden'), 'true');
      assert.equal(btn.children[1].textContent, label);
      // Same state: nothing is replaced.
      const before = btn.children[0];
      assert.equal(setIconLabel(btn, id, label), false);
      assert.equal(btn.children[0], before);
    }
  } finally {
    setLocale('en');
  }
});

// ---------------------------------------------------------------------------
// LED tab
// ---------------------------------------------------------------------------

const keyLabel = (i) => ({ main: `K${i}`, description: `desc ${i}`, full: `full ${i}` });
const ledScreen = ({ target = reference, debug = false, editable = true, handlers = new Proxy({}, { get: () => () => {} }) } = {}) =>
  ledScreenView({ reference, target, mapIndex: LAYER, selected: 0x01, editable, keyLabel, layerName: (i) => `Layer ${i}`, handlers, debug });

test('LED tab: layers, Revert, Apply to layer / to all layers, Revert all, Switch off have their icon', () => {
  const view = ledScreen();
  const expected = {
    [`led-map-${LAYER}`]: 'layers',
    'led-effect-reset': 'revert',
    'led-reset-sel': 'revert',
    'led-all-apply': 'apply-layer',
    'led-all-apply-maps': 'apply-all-layers',
    'led-all-reset': 'revert-layer',
    'led-off-sel': 'led-off',
    'led-all-off': 'led-off',
    'led-all-off-maps': 'led-off',
  };
  for (const b of LED_BARS) expected[`led-bar-${b.key}-reset`] = 'revert';
  for (const b of LED_BARS) expected[`led-bar-${b.key}-off`] = 'led-off';
  for (const [id, icon] of Object.entries(expected)) {
    const el = byId(view, id);
    assert.ok(el, id);
    assert.equal(firstIcon(el)?.getAttribute('data-icon'), icon, id);
    assert.equal(firstIcon(el).getAttribute('aria-hidden'), 'true', id);
    assert.ok(el.textContent.trim().length > 0, id);
  }
  // Layer tabs: the icon precedes "Layer N".
  for (const m of reference.ledMaps) {
    const el = byId(view, `led-map-${m.index}`);
    assert.equal(el.children[0].getAttribute('data-icon'), 'layers');
    assert.equal(el.textContent, `Layer ${m.index}`);
  }
});

test('layer effect: radiogroup of 4 radios, checked state, roving tabindex, no <select> left', () => {
  const view = ledScreen();
  const group = byId(view, 'led-effect');
  assert.equal(group.tagName, 'div');
  assert.equal(group.getAttribute('role'), 'radiogroup');
  assert.equal(group.getAttribute('aria-labelledby'), 'led-effect-title');
  const radios = group.querySelectorAll('button');
  assert.equal(radios.length, 4);
  const current = layerListEntry(reference, LAYER).effect;
  for (const r of radios) {
    const v = Number(r.dataset.effect);
    assert.equal(r.getAttribute('role'), 'radio');
    assert.equal(r.getAttribute('aria-checked'), String(v === current));
    assert.equal(r.getAttribute('tabindex'), v === current ? '0' : '-1');
    // Large (decorative) icon then the name; description as tooltip and accessible description.
    assert.equal(r.children[0].getAttribute('data-icon'), EFFECT_ICONS[v]);
    assert.equal(r.children[0].getAttribute('aria-hidden'), 'true');
    assert.equal(r.children[1].textContent, LAYER_EFFECTS[v].name);
    assert.equal(r.getAttribute('title'), LAYER_EFFECTS[v].help);
    assert.equal(byId(view, r.getAttribute('aria-describedby')).textContent, LAYER_EFFECTS[v].help);
  }
  assert.equal([...view.walk()].filter((n) => n.tagName === 'select' && n.getAttribute('id') === 'led-effect').length, 0);
  assert.equal(byId(view, 'led-effect-unknown'), null);
});

test('layer effect, debug mode: numeric value in the tooltip', () => {
  const radios = byId(ledScreen({ debug: true }), 'led-effect').querySelectorAll('button');
  assert.equal(radios[2].getAttribute('title'), `Spectrum (value 2): ${LAYER_EFFECTS[2].help}`);
  setLocale('fr');
  try {
    const fr = byId(ledScreen({ debug: true }), 'led-effect').querySelectorAll('button');
    assert.equal(fr[3].getAttribute('title'), `Swirl (valeur 3) : ${LAYER_EFFECTS[3].help}`);
  } finally {
    setLocale('en');
  }
});

/** Simulated keyboard event, targeting the radio of value `from`. */
const keyEvent = (key, { from = null, mods = {}, onPrevent = () => {} } = {}) => ({
  key,
  ...mods,
  target: { closest: () => (from === null ? null : { dataset: { effect: String(from) } }) },
  preventDefault: onPrevent,
});
const keydownOf = (group) => group.listeners.find(([type]) => type === 'keydown')[1];
const clickOf = (el) => el.listeners.find(([type]) => type === 'click')[1];
/** LED handlers: `onEffect` applies the effect with the real model and returns true. */
function effectHandlers(state, ref = reference) {
  return new Proxy(
    {
      onEffect: (v) => {
        state.target = applyLayerEffect(ref, state.target, LAYER, v);
        state.chosen.push(v);
        return true;
      },
    },
    { get: (o, k) => o[k] ?? (() => {}) },
  );
}
/** Replaces `document.getElementById` during `fn`; returns the ids that received focus. */
function withFocusSpy(fn) {
  const focused = [];
  const saved = document.getElementById;
  document.getElementById = (id) => ({ focus: () => focused.push(id) });
  try {
    fn();
  } finally {
    document.getElementById = saved;
  }
  return focused;
}

test('layer effect: read-only → aria-disabled, still keyboard-reachable; click and arrows do nothing', () => {
  const state = { target: reference, chosen: [] };
  const group = byId(ledScreen({ editable: false, handlers: effectHandlers(state) }), 'led-effect');
  const radios = group.querySelectorAll('button');
  for (const r of radios) {
    assert.equal(r.getAttribute('aria-disabled'), 'true');
    assert.ok(!r.disabled, 'not disabled: focus must not be lost');
  }
  assert.equal(radios.filter((r) => r.getAttribute('tabindex') === '0').length, 1);
  const focused = withFocusSpy(() => {
    keydownOf(group)(keyEvent('ArrowRight', { from: 0 }));
    for (const r of radios) clickOf(r)();
  });
  assert.deepEqual(state.chosen, []);
  assert.deepEqual(focused, []);
  // Editable: no aria-disabled.
  for (const r of byId(ledScreen(), 'led-effect').querySelectorAll('button')) assert.equal(r.getAttribute('aria-disabled'), null);
});

test('layer effect: Alt, Ctrl or Meta + arrow → left to the browser (Alt+← = previous page)', () => {
  const state = { target: reference, chosen: [] };
  const group = byId(ledScreen({ handlers: effectHandlers(state) }), 'led-effect');
  for (const mods of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      keydownOf(group)(keyEvent(key, { from: 0, mods, onPrevent: () => assert.fail(`preventDefault ${key} ${JSON.stringify(mods)}`) }));
    }
  }
  assert.deepEqual(state.chosen, []);
  assert.equal(hasCommandModifier({ altKey: true }), true);
  assert.equal(hasCommandModifier({ ctrlKey: true }), true);
  assert.equal(hasCommandModifier({ metaKey: true }), true);
  assert.equal(hasCommandModifier({ shiftKey: true }), false);
  assert.equal(hasCommandModifier({}), false);
});

test('layer effect: effect rejected → focus does not move', () => {
  const group = byId(ledScreen({ handlers: new Proxy({ onEffect: () => false }, { get: (o, k) => o[k] ?? (() => {}) }) }), 'led-effect');
  let prevented = false;
  const focused = withFocusSpy(() => keydownOf(group)(keyEvent('ArrowRight', { from: 0, onPrevent: () => (prevented = true) })));
  assert.equal(prevented, true);
  assert.deepEqual(focused, []);
});

test('layer effect: arrows (wrapping), Home, End; unknown value → first or last', () => {
  assert.equal(nextEffectValue(0, 'ArrowRight'), 1);
  assert.equal(nextEffectValue(3, 'ArrowRight'), 0);
  assert.equal(nextEffectValue(3, 'ArrowDown'), 0);
  assert.equal(nextEffectValue(0, 'ArrowLeft'), 3);
  assert.equal(nextEffectValue(2, 'ArrowUp'), 1);
  assert.equal(nextEffectValue(2, 'Home'), 0);
  assert.equal(nextEffectValue(1, 'End'), 3);
  assert.equal(nextEffectValue(null, 'ArrowRight'), 0);
  assert.equal(nextEffectValue(7, 'ArrowLeft'), 3);
  assert.equal(nextEffectValue(1, 'Enter'), null);
  assert.equal(nextEffectValue(1, 'a'), null);
});

test('layer effect: arrow → effect applied by applyLayerEffect, then focus on the new radio', () => {
  const state = { target: reference, chosen: [] };
  const handlers = effectHandlers(state);
  const start = layerListEntry(reference, LAYER).effect;
  const next = (start + 1) % 4;
  const group = byId(ledScreen({ handlers }), 'led-effect');
  let prevented = false;
  let effectWhenFocused = null;
  const focused = [];
  const saved = document.getElementById;
  // Focus is requested after the effect is applied.
  document.getElementById = (id) => ({ focus: () => { focused.push(id); effectWhenFocused = layerListEntry(state.target, LAYER).effect; } });
  try {
    keydownOf(group)(keyEvent('ArrowRight', { from: start, onPrevent: () => (prevented = true) }));
  } finally {
    document.getElementById = saved;
  }
  assert.equal(prevented, true);
  assert.deepEqual(focused, [`led-effect-${next}`]);
  assert.equal(effectWhenFocused, next);
  assert.equal(layerListEntry(state.target, LAYER).effect, next);
  // Click on a radio: same model, no focus move; next render checked and modified.
  const clickFocus = withFocusSpy(() => clickOf(byId(ledScreen({ target: state.target, handlers }), 'led-effect-3'))());
  assert.deepEqual(clickFocus, []);
  assert.equal(layerListEntry(state.target, LAYER).effect, 3);
  const model = layerEffectModel({ reference, target: state.target, layer: LAYER });
  const after = ledScreen({ target: state.target, handlers });
  assert.equal(byId(after, 'led-effect-3').getAttribute('aria-checked'), 'true');
  assert.equal(Boolean(byId(after, 'led-effect-reset').disabled), !model.modified);
});

test('layer effect: unknown value read → no radio checked, "unknown (n)" message, arrows from the focused radio, Revert', () => {
  const raw = layerListEntry(reference, LAYER).raw.slice();
  raw[2] = 7;
  const odd = replaceLayerListEntry(reference, LAYER, raw);
  const state = { target: odd, chosen: [] };
  const handlers = effectHandlers(state, odd);
  const view = ledScreenView({ reference: odd, target: odd, mapIndex: LAYER, selected: null, editable: true, keyLabel, layerName: (i) => `Layer ${i}`, handlers, debug: false });
  const group = byId(view, 'led-effect');
  const radios = group.querySelectorAll('button');
  assert.deepEqual(radios.map((r) => r.getAttribute('aria-checked')), ['false', 'false', 'false', 'false']);
  assert.deepEqual(radios.map((r) => r.getAttribute('tabindex')), ['0', '-1', '-1', '-1']);
  assert.match(byId(view, 'led-effect-unknown').textContent, /unknown \(7\)/);
  assert.equal(group.getAttribute('aria-describedby'), 'led-effect-unknown');
  // The Revert button stays (disabled: nothing is modified).
  assert.equal(byId(view, 'led-effect-reset').disabled, true);
  // Arrow from the focused radio (Breathe): → Spectrum.
  const focused = withFocusSpy(() => keydownOf(group)(keyEvent('ArrowRight', { from: 1 })));
  assert.deepEqual(focused, ['led-effect-2']);
  assert.equal(layerListEntry(state.target, LAYER).effect, 2);
  const changed = layerEffectModel({ reference: odd, target: state.target, layer: LAYER });
  assert.equal(changed.modified, true);
  assert.match(changed.readLabel, /unknown \(7\)/);
  // Revert: back to the read value, unknown included.
  const restored = resetLayerEffect(odd, state.target, LAYER);
  assert.equal(layerListEntry(restored, LAYER).effect, 7);
  const back = layerEffectModel({ reference: odd, target: restored, layer: LAYER });
  assert.equal(back.known, false);
  assert.equal(back.modified, false);
  // Pure: effectPickerView alone, in French.
  setLocale('fr');
  try {
    const parts = effectPickerView({ effect: layerEffectModel({ reference: odd, target: restored, layer: LAYER }), editable: true, onChoose: () => true });
    assert.match(byId(parts, 'led-effect-unknown').textContent, /inconnu \(7\)/);
  } finally {
    setLocale('en');
  }
});

test('dictionaries: new effect texts in English and French', () => {
  for (const key of ['led.effect.optionTitleDebug', 'led.effect.unknown', 'led.restore', 'led.all.applyLayer', 'led.all.applyAll', 'led.all.reset']) {
    assert.ok(hasKey(key, 'en'), key);
    assert.ok(hasKey(key, 'fr'), key);
  }
  for (const key of ['led.effect.label', 'led.effect.helpItem']) assert.equal(hasKey(key, 'en') || hasKey(key, 'fr'), false, key);
});
