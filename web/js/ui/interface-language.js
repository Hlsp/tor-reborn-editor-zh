import { localeNames, messages } from './interface-messages.js';
import { zhCN, zhPatterns, zhPhrases } from './zh-cn-messages.js';

const english = 'en-us';
let current = english;
let viewer = null;
let titleSource = null;
const translationCache = new Map();
const CACHE_LIMIT = 8000;

function updateTitle() {
  if (titleSource === null) return;
  const next = translateString(titleSource);
  if (document.title !== next) document.title = next;
}

export function interfaceLanguage() {
  return current;
}

function zhLookup(source) {
  let hit = zhCN[source];
  if (hit !== undefined) return hit;
  // Dictionary entries use typographic apostrophes while some panels write ASCII ones.
  if (source.includes('’') || source.includes('‘')) {
    hit = zhCN[source.replace(/[’‘]/g, "'")]; if (hit !== undefined) return hit;
  }
  if (source.includes("'")) {
    hit = zhCN[source.replace(/'/g, '’')]; if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Exact lookup for one language, before placeholder substitution. */
function exactLookup(source) {
  const entry = messages.get(source)?.[current];
  if (entry !== undefined) return entry;
  if (current === 'zh-cn') return zhLookup(source);
  return undefined;
}

/** Pattern translation for sentences that carry numbers or game names. */
function anchoredLookup(source) {
  if (current !== 'zh-cn' || !/[A-Za-z]/.test(source)) return undefined;
  for (const [pattern, replacement] of zhPatterns) {
    if (pattern.test(source)) return source.replace(pattern, replacement);
  }
  return undefined;
}

/**
 * Fixed phrases inside longer messages. Applied only as a last resort so a
 * broad phrase cannot stop a whole-sentence pattern or " · " composite from
 * translating the rest of the text.
 */
function phraseLookup(source) {
  if (current !== 'zh-cn' || !/[A-Za-z]/.test(source)) return undefined;
  let text = source;
  for (const [pattern, replacement] of zhPhrases) {
    text = text.replace(pattern, replacement);
  }
  return text !== source ? text : undefined;
}

function patternLookup(source) {
  return anchoredLookup(source) ?? phraseLookup(source);
}

/**
 * Whole-string lookup that respects " · " composites. A multi-part line is
 * only translated by an anchored pattern that describes the bullet layout
 * (patterns containing "·"); otherwise each bullet is translated separately so
 * a generic tail pattern like "(... ) tiles" cannot strand the other parts in
 * English.
 */
function fullLookup(source) {
  if (!source.includes(' · ')) {
    const hit = anchoredLookup(source);
    return hit === undefined ? undefined : (phraseLookup(hit) ?? hit);
  }
  for (const [pattern, replacement] of zhPatterns) {
    if ((pattern.source.includes('·') || /\\u00b7/i.test(pattern.source)) && pattern.test(source)) {
      const hit = source.replace(pattern, replacement);
      return phraseLookup(hit) ?? hit;
    }
  }
  return compositeLookup(source);
}

/**
 * Text assembled from dictionary pieces ("map ✓ · 3 units · stage 2").
 * Only segments separated by the editor's " · " bullet are translated.
 */
function compositeLookup(source) {
  if (!source.includes(' · ')) return undefined;
  const parts = source.split(' · ');
  let changed = false;
  const mapped = parts.map((part) => {
    const hit = exactLookup(part) ?? patternLookup(part);
    if (hit === undefined || hit === part) return part;
    changed = true;
    return hit;
  });
  return changed ? mapped.join(' · ') : undefined;
}

/** Translate one complete display string. Unknown text is returned as is. */
export function translateString(text) {
  if (typeof text !== 'string' || !text) return text;
  const cacheable = current === 'zh-cn' && text.length <= 600;
  if (cacheable) {
    const cached = translationCache.get(text);
    if (cached !== undefined) return cached;
  }
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  const [, lead, core, trail] = match;
  if (!core) return text;
  const flat = core.replace(/\s+/g, ' ');
  let translated = exactLookup(core) ?? exactLookup(flat);
  // Every pattern/phrase rule starts from English text, so skip them entirely
  // for already-Chinese/numbers/names: this runs on every DOM mutation.
  if (translated === undefined && /[A-Za-z]/.test(flat)) translated = fullLookup(flat) ?? phraseLookup(flat);
  const result = translated === undefined ? text : lead + translated + trail;
  if (cacheable) {
    if (translationCache.size >= CACHE_LIMIT) translationCache.clear();
    translationCache.set(text, result);
  }
  return result;
}

export function uiText(message, values = {}) {
  if (typeof message !== 'string') return message;
  const entry = exactLookup(message);
  if (entry !== undefined) {
    return entry.replace(/\{(\w+)\}/g, (token, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : token);
  }
  let text = message.replace(/\{(\w+)\}/g, (token, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : token);
  if (current === 'zh-cn' && /[A-Za-z]/.test(text)) {
    const patterned = fullLookup(text) ?? phraseLookup(text);
    if (patterned !== undefined) text = patterned;
  }
  return text;
}

// ---- rendered DOM --------------------------------------------------------
// Static markup and live panels are translated as they appear, so panels that
// build their own DOM still follow the interface language. Each node keeps the
// text the editor wrote, which lets the language switch back and forth without
// accumulating translations.

const SKIP = 'script, style, textarea, code, pre, [contenteditable]:not([contenteditable="false"]), [data-i18n-dynamic], .no-translate, [translate="no"]';
const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
const sourceTextNodes = new WeakMap();
const writtenTextNodes = new WeakMap();
const sourceAttrs = new WeakMap();
const writtenAttrs = new WeakMap();

function skipped(node) {
  const el = node.nodeType === 1 ? node : node.parentElement;
  return !!(el && el.closest?.(SKIP));
}

function updateTextNode(node) {
  if (node.nodeType !== 3 || skipped(node)) return;
  const value = node.data;
  const previous = sourceTextNodes.get(node);
  let source = previous;
  if (previous === undefined) {
    source = value;
    sourceTextNodes.set(node, source);
  } else if (value !== writtenTextNodes.get(node) && value !== previous) {
    // the panel replaced the text itself: this is the new source string
    source = value;
    sourceTextNodes.set(node, source);
  }
  if (!source.trim()) return;
  const target = translateString(source);
  if (target !== value) {
    writtenTextNodes.set(node, target);
    node.data = target;
  } else {
    writtenTextNodes.set(node, value);
  }
}

function updateAttr(el, attr) {
  if (!el.hasAttribute?.(attr) || skipped(el)) return;
  const value = el.getAttribute(attr);
  let sources = sourceAttrs.get(el);
  if (!sources) sourceAttrs.set(el, sources = {});
  let written = writtenAttrs.get(el);
  if (!written) writtenAttrs.set(el, written = {});
  let source = sources[attr];
  if (source === undefined) {
    source = value;
    sources[attr] = source;
  } else if (value !== written[attr] && value !== source) {
    source = value;
    sources[attr] = source;
  }
  if (!source.trim()) return;
  const target = translateString(source);
  if (target !== value) {
    written[attr] = target;
    el.setAttribute(attr, target);
  } else {
    written[attr] = value;
  }
}

function translateElement(el) {
  if (el.nodeType !== 1 || skipped(el)) return;
  for (const attr of ATTRS) if (el.hasAttribute(attr)) updateAttr(el, attr);
}

function translateTree(root) {
  if (!root) return;
  if (root.nodeType === 3) { updateTextNode(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 11) return;
  if (root.nodeType === 1) translateElement(root);
  if (skipped(root)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) updateTextNode(node);
  if (root.querySelectorAll) {
    translateElement(root);
    for (const el of root.querySelectorAll('[title], [placeholder], [aria-label], [alt]')) translateElement(el);
  }
}

function retranslate(root = document.body) {
  translateTree(root);
  updateTitle();
}

function handleMutations(records) {
  for (const record of records) {
    if (record.type === 'characterData') {
      updateTextNode(record.target);
    } else if (record.type === 'attributes') {
      updateAttr(record.target, record.attributeName);
    } else {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1) translateTree(node);
        else if (node.nodeType === 3) updateTextNode(node);
      }
    }
  }
}

/** Wrap native confirm/prompt/alert so their texts follow the interface language. */
function wrapDialogs() {
  if (window.__torDialogsWrapped) return;
  window.__torDialogsWrapped = true;
  for (const name of ['alert', 'confirm', 'prompt']) {
    const native = window[name].bind(window);
    window[name] = (message, ...rest) => {
      const text = typeof message === 'string'
        ? translateString(message.replace(/\r/g, '').split('\n').map(translateString).join('\n'))
        : message;
      return native(text, ...rest);
    };
  }
}

/** Start translating rendered markup. Safe to call more than once. */
export function installDomTranslation() {
  wrapDialogs();
  if (titleSource === null) titleSource = document.title;
  if (viewer) { retranslate(); return; }
  retranslate();
  viewer = new MutationObserver(handleMutations);
  viewer.observe(document.body, {
    subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ATTRS,
  });
}

/**
 * The English text an element was built with, for code that looks up its own
 * help entries by the visible label (the Save Editor's tooltips).
 */
export function sourceText(root) {
  if (!root) return '';
  if (root.nodeType === 3) return sourceTextNodes.get(root) ?? root.data;
  let text = '';
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    text += sourceTextNodes.get(node) ?? node.data;
  }
  return text;
}

// Capture only the original page markup. Live game data and project names
// are rendered separately and must never be looked up as interface strings.
export function bindInterfaceMarkup(root) {
  const bindings = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement.closest('script, style, [data-i18n-dynamic]')) continue;
    const original = node.data;
    const key = original.trim();
    if (messages.has(key) || zhCN[key] !== undefined) {
      let last = original;
      bindings.push(() => {
        if (node.isConnected && (node.data === last || node.data === translateString(original))) {
          last = original.replace(key, () => uiText(key));
          node.data = last;
        }
      });
    }
  }
  for (const node of root.querySelectorAll('[title], [placeholder], [aria-label]')) {
    if (node.closest('[data-i18n-dynamic]')) continue;
    for (const attr of ['title', 'placeholder', 'aria-label']) {
      const key = node.getAttribute(attr);
      if (messages.has(key) || zhCN[key] !== undefined) {
        let last = key;
        bindings.push(() => {
          if (node.isConnected && (node.getAttribute(attr) === last || node.getAttribute(attr) === translateString(key))) {
            last = uiText(key);
            node.setAttribute(attr, last);
          }
        });
      }
    }
  }
  const update = () => bindings.forEach(apply => apply());
  update();
  return update;
}

export function setInterfaceLanguage(lang) {
  const next = Object.hasOwn(localeNames, lang) ? lang : english;
  if (next !== current) translationCache.clear();
  current = next;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = current;
    if (viewer) retranslate();
  }
}
