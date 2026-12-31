// Built-in editor Agent: OpenAI-compatible chat loop + browser-side tool registry.
// Model requests go through the local Python proxy (/api/agent/*), which keeps the
// API key on disk; tool calls execute in this page through the real editor modules.

import { source } from '../game/source.js';
import { FIELD, battleFieldPatch, readField } from '../game/entryunit.js';
import { FACING, TEAMS, ELEMENTS } from '../game/tables.js';
import { loadMapGrid } from '../game/bgmap.js';
import { buildSystemPrompt, EDITOR_SKILLS } from './agent-knowledge.js';
import { renderMarkdown } from '../ui/agent-markdown.js';

const HEADERS = { 'X-TOR-Editor': '1' };
const MESSAGES_KEY = 'tor-agent:messages:v1';
const ACTIVE_CHAT_KEY = 'tor-agent:active-chat';
const DEFAULT_CONTEXT_SIZE = 1_000_000;
const DEFAULT_MAX_TOKENS = 131_072;
const MAX_HISTORY_MESSAGES = 200;
const MAX_TOOL_STEPS = 20;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function requireEditable(ctx) {
  if (ctx.state.info?.readOnly) throw new Error('Editor is read-only.');
}
function guardProjectSwitch() {
  if (document.querySelector('#world-map')?.open) {
    throw new Error('世界地图编辑器仍处于打开状态；请先保存或放弃其中的更改并关闭世界地图，再切换项目。');
  }
}
const short = (value, max = 12000) => {
  let text;
  if (typeof value === 'string') text = value;
  else {
    try { text = JSON.stringify(value); } catch { text = String(value); }
    if (text === undefined) text = String(value);
  }
  return text.length > max ? text.slice(0, max) + '…' : text;
};

const BATTLE_UNIT_FIELDS = new Set([
  'x', 'z', 'facing', 'team', 'appears', 'appearValue', 'guest', 'leader', 'target',
  'summoned', 'useArmyUnit', 'class', 'template', 'name', 'levelBase', 'levelMod',
  'ai', 'element', 'alignment', 'loyalty', 'clan', 'union', 'autoEquipment',
  'autoSpellProfile', 'autoFinishers', 'missingHp', 'plainIdle', 'zombie',
  'noPersuade', 'storyHidden', 'ignoredForMovement', 'endBattleLoot',
]);

function battleByKey(ctx, key) {
  if (key === undefined || key === null || key === '') return ctx.state.doc;
  const text = String(key).trim().replace(/\.dat$/i, '').toLowerCase();
  if (!text) return ctx.state.doc;
  return ctx.state.battles.find((doc) => doc.key === text || doc.fileName.toLowerCase() === text + '.dat')
    || (Number.isFinite(Number(text)) ? ctx.state.battles.find((doc) => doc.number === Number(text)) : null)
    || null;
}

function describeBattle(ctx, doc) {
  return {
    key: doc.key,
    file: doc.fileName,
    number: doc.number,
    title: ctx.catalog.label(doc) || `Battle ${doc.number ?? doc.fileName}`,
    units: doc.unitSlots().length,
    dirty: !!doc.dirty,
    map: ctx.catalog.chosenMap(doc) || null,
  };
}

function describeUnit(ctx, doc, slot) {
  const row = doc.row(slot);
  const get = (key) => readField(row, FIELD[key]);
  const tables = ctx.state.tables;
  const template = tables?.template?.(get('template'));
  const name = tables?.unitName?.(get('name')) || tables?.customCharacter?.(get('template'))?.name || '';
  const className = tables?.className?.(get('class'), template?.female) || '';
  const team = get('team');
  const facing = get('facing');
  const element = get('element');
  return {
    slot,
    name,
    classId: get('class'),
    className,
    templateId: get('template'),
    templateName: tables?.templateName?.(get('template')) || '',
    team,
    teamName: TEAMS[team] || `Team ${team}`,
    guest: !!get('guest'),
    leader: !!get('leader'),
    target: !!get('target'),
    x: get('x'),
    z: get('z'),
    facing,
    facingName: FACING[facing] || String(facing),
    appears: get('appears'),
    summoned: !!get('summoned'),
    levelBase: get('levelBase'),
    levelMod: get('levelMod'),
    ai: get('ai'),
    element: get('element'),
    elementName: ELEMENTS[element] || String(element),
  };
}

function mapInfo(ctx, m) {
  return {
    id: m.id,
    label: ctx.catalog.mapLabel(m),
    width: m.width,
    depth: m.depth,
    place: ctx.catalog.placeLabel?.(m.id) || '',
  };
}

function allSchemaFields(schema) {
  const fields = [];
  const visit = (groups) => {
    for (const group of groups || []) {
      for (const field of group.fields || []) fields.push(field);
      if (group.groups) visit(group.groups);
    }
  };
  visit(schema?.groups);
  return fields;
}

function fieldSummary(field) {
  const out = { key: field.key, label: field.label, offset: field.offset, size: field.size, type: field.type };
  if (field.max != null) out.max = field.max;
  if (field.ref) out.ref = field.ref;
  if (field.notes) out.notes = String(field.notes).slice(0, 220);
  return out;
}

function toolResultList(value, limit = 60) {
  const list = Array.isArray(value) ? value : [];
  return { count: list.length, items: list.slice(0, limit), truncated: list.length > limit };
}

async function ensureBattleOpen(ctx, key) {
  const doc = battleByKey(ctx, key);
  if (!doc) throw new Error(key ? `Battle not found: ${key}` : 'No battle is open.');
  if (ctx.state.doc !== doc) {
    await ctx.switchMode('battles');
    await ctx.openBattle(doc);
  }
  return ctx.state.doc || doc;
}

async function ensureMapOpen(ctx, mapId) {
  const ed = await ctx.switchMode('maps');
  if (!ed?.map) throw new Error('Map editor did not open.');
  if (mapId && ed.map.id !== mapId) {
    await ed.openMap(String(mapId));
    if (ed.map?.id !== mapId) throw new Error(`Map not found or failed to open: ${mapId}`);
  }
  return ed;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uiRefs = new Map();
let uiRefCounter = 0;

const collapse = (value, max = 140) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function uiVisible(el) {
  if (!el || !el.isConnected || el.closest('#agent-page, #agent-panel, #agent-settings-dialog, #toast')) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  const rects = el.getClientRects();
  return rects.length > 0 && [...rects].some((r) => r.width > 0 && r.height > 0);
}

function uiLabelText(label) {
  const clone = label.cloneNode(true);
  for (const control of clone.querySelectorAll('input, select, textarea, button, [contenteditable="true"]')) control.remove();
  return collapse(clone.textContent || '', 150);
}

function uiLabel(el) {
  let text = el.getAttribute?.('aria-label') || '';
  if (!text && el.labels?.length) text = [...el.labels].map(uiLabelText).join(' ');
  if (!text && el.id) {
    try {
      const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lab) text = uiLabelText(lab);
    } catch { /* ignore selector */ }
  }
  if (!text) {
    const lab = el.closest('label');
    if (lab) text = uiLabelText(lab);
  }
  if (!text) text = el.getAttribute?.('placeholder') || el.getAttribute?.('title') || '';
  if (!text && ['BUTTON', 'SUMMARY'].includes(el.tagName)) text = el.innerText || '';
  if (!text && ['button', 'tab', 'link', 'checkbox', 'radio', 'option'].includes(el.getAttribute?.('role'))) text = el.innerText || '';
  if (!text) text = el.name || el.id || '';
  return collapse(text, 150);
}

function uiContext(el) {
  const line = el.closest('#cs-lines .line');
  if (line) return collapse(line.querySelector('.line-head')?.innerText || '', 120);
  const container = el.closest('details, section, tr, .field, .setting, .st-item, .mp-pane, .data-detail, .world-map-details');
  if (!container || container === el) return '';
  const head = container.querySelector(':scope > b, :scope > strong, :scope > h2, :scope > h3, :scope > summary, :scope > .field-label, :scope > .muted');
  return head ? collapse(head.innerText || '', 120) : '';
}

function uiReadValue(el) {
  if (el.tagName === 'SELECT') {
    return { value: el.value, text: collapse(el.selectedOptions?.[0]?.textContent || '', 120) };
  }
  if (el.type === 'checkbox' || el.type === 'radio') return { checked: !!el.checked, value: el.value };
  if (el.type === 'password' || el.type === 'file') return { value: '' };
  if (el.isContentEditable) return { value: collapse(el.innerText || '', 300) };
  return { value: el.value ?? '' };
}

function uiDescribe(el, ref) {
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute('type') || '').toLowerCase();
  const info = { ref, tag };
  if (type) info.type = type;
  if (el.id) info.id = el.id;
  if (el.name) info.name = el.name;
  const label = uiLabel(el);
  if (label) info.label = label;
  const context = uiContext(el);
  if (context && context !== label) info.context = context;
  if (el.disabled) info.disabled = true;
  if (tag === 'select') {
    info.value = el.value;
    info.selected = collapse(el.selectedOptions?.[0]?.textContent || '', 120);
    info.options = [...el.options].slice(0, 30).map((o) => ({
      value: o.value, label: collapse(o.textContent || '', 80), selected: o.selected, disabled: o.disabled,
    }));
    if (el.options.length > 30) info.moreOptions = el.options.length - 30;
  } else if (type === 'checkbox' || type === 'radio') {
    info.checked = !!el.checked;
    info.value = el.value;
  } else if (type === 'file') {
    info.fileInput = true;
  } else if (tag === 'input' || tag === 'textarea') {
    const value = el.value ?? '';
    info.value = value.length > 400 ? value.slice(0, 400) + '…' : value;
    if (el.placeholder) info.placeholder = collapse(el.placeholder, 80);
    if (el.min !== '') info.min = el.min;
    if (el.max !== '') info.max = el.max;
    if (el.step !== '') info.step = el.step;
  } else if (el.isContentEditable) {
    info.value = collapse(el.innerText || '', 300);
  }
  return info;
}

function uiBlockedReason(el) {
  if (el.closest('#agent-page, #agent-panel, #agent-settings-dialog, #agent-history-dialog, #agent-skills-dialog, #toast')) return 'Agent 自身界面';
  if (el.closest('#project-dialog, #project-apply-progress, #scene-check')) return '项目选择/Apply/场景确认对话框请使用专用项目工具或人工操作';
  if (el.closest('#files-menu') || ['files-btn', 'save', 'world-map-nav', 'save-editor-open', 'versus-btn', 'settings-btn', 'agent-btn'].includes(el.id)) {
    return '该入口会触发保存/项目切换/外部页面，请使用专用工具或人工操作';
  }
  if (el.closest('#versus')) return 'Versus 设置不在 Agent 编辑范围内';
  if (el.type === 'file') return '文件上传控件需人工处理';
  if (el.tagName === 'A' || el.closest('a[href]')) return '不能点击链接/页面跳转';
  return '';
}

function uiRefOrThrow(ref) {
  const el = uiRefs.get(String(ref ?? ''));
  if (!el || !el.isConnected || !uiVisible(el)) {
    throw new Error('界面引用已失效；请重新调用 ui_snapshot 获取最新 ref。');
  }
  const openDialogs = [...document.querySelectorAll('dialog[open]')].filter((d) => d.getClientRects().length > 0);
  if (openDialogs.length) {
    const topDialog = openDialogs[openDialogs.length - 1];
    if (!topDialog.contains(el)) throw new Error('当前有对话框打开；旧 ref 已不可操作，请在对话框内重新 ui_snapshot。');
  }
  return el;
}

async function uiWithDialogs(options, action) {
  const original = { confirm: window.confirm, prompt: window.prompt, alert: window.alert };
  const dialogs = [];
  let cancelled = false;
  try {
    window.confirm = (message) => {
      dialogs.push({ type: 'confirm', message: collapse(message ?? '', 600) });
      if (options.confirm === true) return true;
      cancelled = true;
      return false;
    };
    window.prompt = (message, defaultValue) => {
      dialogs.push({ type: 'prompt', message: collapse(message ?? '', 600), defaultValue: defaultValue == null ? '' : String(defaultValue) });
      if (typeof options.promptValue === 'string') return options.promptValue;
      cancelled = true;
      return null;
    };
    window.alert = (message) => {
      dialogs.push({ type: 'alert', message: collapse(message ?? '', 600) });
    };
    await action();
    await sleep(140);
    return { dialogs, cancelled };
  } finally {
    window.confirm = original.confirm;
    window.prompt = original.prompt;
    window.alert = original.alert;
  }
}

function uiSnapshot(args) {
  uiRefs.clear();
  uiRefCounter = 0;
  const openDialogs = [...document.querySelectorAll('dialog[open]')].filter((d) => d.getClientRects().length > 0);
  const topDialog = openDialogs.length ? openDialogs[openDialogs.length - 1] : null;
  let root = topDialog || document.body;
  let scope = null;
  if (args.scope !== undefined && args.scope !== null && String(args.scope).trim()) {
    scope = String(args.scope).trim();
    let scoped;
    try { scoped = document.querySelector(scope); }
    catch { throw new Error(`无效的 scope 选择器：${scope}`); }
    if (!scoped) throw new Error(`找不到 scope 区域：${scope}`);
    if (topDialog && !topDialog.contains(scoped)) throw new Error('当前有对话框打开；请先处理/关闭对话框，或在对话框内选择 scope。');
    root = scoped;
  }
  const query = collapse(args.query ?? '', 200).toLowerCase();
  const limit = Math.max(1, Math.min(200, Number(args.limit) || 80));
  const candidates = [...root.querySelectorAll('button, input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="tab"]')].filter((el) => uiVisible(el));
  const describeSearch = (el) => `${uiLabel(el)} ${uiContext(el)} ${el.id || ''} ${el.name || ''} ${el.tagName === 'BUTTON' ? el.innerText : ''}`.toLowerCase();
  const matched = query ? candidates.filter((el) => describeSearch(el).includes(query)) : candidates;
  const chosen = matched.slice(0, limit);
  const controls = chosen.map((el) => {
    const ref = `u${++uiRefCounter}`;
    uiRefs.set(ref, el);
    return uiDescribe(el, ref);
  });
  return {
    dialog: topDialog ? (topDialog.id || 'dialog') : null,
    scope,
    totalVisible: candidates.length,
    matched: matched.length,
    shown: controls.length,
    truncated: matched.length > limit,
    controls,
    note: controls.length ? 'ref 只在下一次 ui_snapshot 或界面重绘前有效。' : '没有找到可见控件；可尝试不带 query 或换一个 scope。',
  };
}

async function uiClick(args) {
  const el = uiRefOrThrow(args.ref);
  const blocked = uiBlockedReason(el);
  if (blocked) throw new Error(`不能点击该控件：${blocked}`);
  if (el.disabled) throw new Error('控件已禁用。');
  const label = uiLabel(el);
  const { dialogs, cancelled } = await uiWithDialogs(args, () => { el.click(); });
  return {
    clicked: true, ref: args.ref, label, dialogs, cancelled,
    note: '界面可能已重新渲染；继续操作前请重新调用 ui_snapshot。修改完成后用 save_project 保存。',
  };
}

async function uiSetValue(args) {
  const el = uiRefOrThrow(args.ref);
  const blocked = uiBlockedReason(el);
  if (blocked) throw new Error(`不能修改该控件：${blocked}`);
  if (el.disabled) throw new Error('控件已禁用。');
  if (el.type === 'file') throw new Error('文件上传控件无法用文本工具设置；请让用户手动选择文件。');
  const before = uiReadValue(el);
  const value = args.value;
  if (el.tagName === 'SELECT') {
    const text = String(value ?? '');
    const options = [...el.options];
    let option = options.find((o) => o.value === text);
    if (!option) option = options.find((o) => collapse(o.textContent || '', 200).toLowerCase() === collapse(text, 200).toLowerCase());
    if (!option) throw new Error(`下拉框没有匹配项；可用值：${options.slice(0, 20).map((o) => `${o.value}=${collapse(o.textContent || '', 40)}`).join(' | ')}`);
    const { dialogs, cancelled } = await uiWithDialogs(args, () => {
      el.value = option.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    return { ref: args.ref, label: uiLabel(el), before, after: uiReadValue(el), dialogs, cancelled };
  }
  if (el.type === 'checkbox' || el.type === 'radio') {
    const desired = typeof value === 'boolean' ? value : ['true', '1', 'yes', 'on', '是', '勾选'].includes(String(value ?? '').toLowerCase());
    if (el.checked === desired) return { ref: args.ref, label: uiLabel(el), before, after: before, changed: false, note: '值已经是目标状态。' };
    if (el.type === 'radio' && !desired) throw new Error('单选框不能直接取消勾选；请选择同组的另一个选项（value 传目标单选框对应的值或 true）。');
    const { dialogs, cancelled } = await uiWithDialogs(args, () => { el.click(); });
    return { ref: args.ref, label: uiLabel(el), before, after: uiReadValue(el), dialogs, cancelled };
  }
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
    const stringValue = value == null ? '' : String(value);
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'number' || type === 'range') {
      if (stringValue === '' || !Number.isFinite(Number(stringValue))) throw new Error('数值控件需要数字字符串。');
    }
    const { dialogs, cancelled } = await uiWithDialogs(args, () => {
      el.focus?.();
      el.value = stringValue;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    return { ref: args.ref, label: uiLabel(el), before, after: uiReadValue(el), dialogs, cancelled };
  }
  if (el.isContentEditable) {
    const stringValue = value == null ? '' : String(value);
    const { dialogs, cancelled } = await uiWithDialogs(args, () => {
      el.textContent = stringValue;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return { ref: args.ref, label: uiLabel(el), before, after: uiReadValue(el), dialogs, cancelled };
  }
  throw new Error('该控件不支持 ui_set_value。');
}

function createTools(ctx) {
  return [
  {
    name: 'list_editor_skills',
    description: 'List built-in editor guidance topics (skills) explaining project, battle, map, data-table and workflow conventions.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      return { skills: Object.entries(EDITOR_SKILLS).map(([topic, skill]) => ({ topic, title: skill.title })) };
    },
  },
  {
    name: 'read_editor_skill',
    description: 'Read the full built-in guidance for one editor skill topic: overview, projects, battles, maps, data or workflow. Use it when unsure how the editor or a tool family behaves.',
    parameters: {
      type: 'object',
      properties: { topic: { type: 'string', enum: Object.keys(EDITOR_SKILLS) } },
      required: ['topic'],
      additionalProperties: false,
    },
    async run(args) {
      const skill = EDITOR_SKILLS[args.topic];
      if (!skill) throw new Error(`Unknown editor skill: ${args.topic}`);
      return { topic: args.topic, title: skill.title, content: skill.content };
    },
  },
  {
    name: 'get_editor_state',
    description: 'Read the current editor state: open project, applied project, read-only flag, active mode, open battle, pending changes and open map/data editor.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const info = ctx.state.info || {};
      const mapEditor = ctx.getMapEditor();
      const dataEditor = ctx.getDataEditor();
      const doc = ctx.state.doc;
      return {
        project: info.project || null,
        applied: info.applied || null,
        readOnly: !!info.readOnly,
        mode: ctx.state.mode || null,
        pending: ctx.pendingChanges(),
        battle: doc ? describeBattle(ctx, doc) : null,
        map: mapEditor?.map ? {
          id: mapEditor.map.id, width: mapEditor.map.width, depth: mapEditor.map.depth,
          editedTiles: mapEditor.map.changedTiles.length,
        } : null,
        dataEditorOpen: !!dataEditor?.dat,
        battleCount: ctx.state.battles?.length ?? 0,
        mapCount: ctx.catalog.maps?.length ?? 0,
      };
    },
  },
  {
    name: 'list_projects',
    description: 'List saved editor projects and which project is open/applied. Read-only.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const result = await source.projects();
      return {
        open: result.open,
        applied: result.applied?.name || null,
        projects: (result.projects || []).map((p) => ({
          name: p.name, files: p.files?.length ?? 0, size: p.size, saved: p.saved, menuMods: !!p.menuMods,
        })),
      };
    },
  },
  {
    name: 'save_project',
    description: 'Save all pending editor changes into the currently open project. Refuses when no project is open. Never writes directly into the game.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      if (ctx.state.info?.readOnly) throw new Error('Editor is read-only.');
      if (!ctx.state.info?.project) throw new Error('No project is open. Open or create a project before saving; the Agent does not save directly into the game.');
      const before = ctx.pendingChanges();
      const ok = await ctx.save({ quiet: true });
      if (!ok) throw new Error('Save failed or was cancelled.');
      const after = ctx.pendingChanges();
      return { saved: true, project: ctx.state.info.project, before, after };
    },
  },
  {
    name: 'preview_apply_project',
    description: 'Run the project Apply dry-run and report files that would be written or restored. Does not modify the game. The user still applies the project manually in Files.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Project name; defaults to the open project' }, revertOthers: { type: 'boolean' } },
      additionalProperties: false,
    },
    async run(args) {
      const name = String(args.name || ctx.state.info?.project || '').trim();
      if (!name) throw new Error('No project is open and no project name was given.');
      const plan = await source.project('apply', { name, dryRun: true, revertOthers: !!args.revertOthers });
      const files = Array.isArray(plan.files) ? plan.files : [];
      const counts = { same: 0, write: 0, changed: 0 };
      for (const file of files) if (file.status in counts) counts[file.status]++;
      return {
        project: name,
        dryRun: true,
        statusCounts: counts,
        filesToWrite: files.filter((f) => f.status === 'write').map((f) => f.path).slice(0, 80),
        changed: toolResultList(plan.changed),
        others: toolResultList(plan.others),
        saveNotes: toolResultList(plan.saveNotes),
        unrecorded: plan.unrecorded ? {
          loader: plan.unrecorded.loader,
          restorable: toolResultList(plan.unrecorded.restorable),
        } : null,
        runtime: plan.runtime || null,
        appliedBefore: plan.appliedBefore || null,
        note: 'This is only a preview. Ask the user to use Files → Apply project to the game to write it.',
      };
    },
  },
  {
    name: 'list_battles',
    description: 'List battle files. Each entry includes key, filename, title, unit count, dirty flag and preview map id.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 } },
      additionalProperties: false,
    },
    async run(args) {
      const q = String(args.query || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(100, Number(args.limit) || 40));
      const matches = ctx.state.battles.filter((doc) => {
        if (!q) return true;
        const title = ctx.catalog.label(doc) || '';
        return doc.key.includes(q) || doc.fileName.toLowerCase().includes(q) || title.toLowerCase().includes(q);
      });
      return {
        total: ctx.state.battles.length,
        shown: Math.min(limit, matches.length),
        openBattle: ctx.state.doc?.key || null,
        battles: matches.slice(0, limit).map((doc) => describeBattle(ctx, doc)),
      };
    },
  },
  {
    name: 'open_battle',
    description: 'Switch to Battles mode and open a battle by key/filename/number for viewing or editing.',
    parameters: {
      type: 'object',
      properties: { battle: { type: 'string' } },
      required: ['battle'],
      additionalProperties: false,
    },
    async run(args) {
      const doc = battleByKey(ctx, args.battle);
      if (!doc) throw new Error(`Battle not found: ${args.battle}`);
      await ctx.switchMode('battles');
      await ctx.openBattle(doc);
      return { opened: describeBattle(ctx, doc), units: doc.unitSlots().length, map: ctx.state.grid ? [ctx.state.grid.width, ctx.state.grid.depth] : null };
    },
  },
  {
    name: 'get_battle_units',
    description: 'List units in a battle with common fields (slot, name, class, team, x, z, facing, level, leader/guest). Defaults to the open battle.',
    parameters: {
      type: 'object',
      properties: { battle: { type: 'string' } },
      additionalProperties: false,
    },
    async run(args) {
      const doc = battleByKey(ctx, args.battle);
      if (!doc) throw new Error(args.battle ? `Battle not found: ${args.battle}` : 'No battle is open.');
      const slots = doc.unitSlots();
      return {
        battle: describeBattle(ctx, doc),
        unitCount: slots.length,
        units: slots.map((slot) => describeUnit(ctx, doc, slot)),
      };
    },
  },
  {
    name: 'update_battle_unit',
    description: 'Update scalar fields of an existing battle unit. Allowed keys: x, z, facing (0 East/1 South/2 West/3 North), team (1 friendly/2 enemy/3 neutral), class, template, name, levelBase, levelMod, ai, element, alignment, loyalty, clan, union, guest, leader, target, appears, summoned, useArmyUnit, autoEquipment, autoSpellProfile, autoFinishers, missingHp, plainIdle, zombie, noPersuade, storyHidden, ignoredForMovement, endBattleLoot. Moves are validated against map bounds, objects and occupied tiles.',
    parameters: {
      type: 'object',
      properties: {
        battle: { type: 'string', description: 'Battle key/filename; defaults to the open battle' },
        slot: { type: 'integer', description: 'Unit slot index from get_battle_units' },
        changes: { type: 'object', description: 'Map of field name to new value', additionalProperties: true },
      },
      required: ['slot', 'changes'],
      additionalProperties: false,
    },
    async run(args) {
      requireEditable(ctx);
      const slot = Number(args.slot);
      if (!Number.isInteger(slot)) throw new Error('slot must be an integer');
      if (!isObject(args.changes) || !Object.keys(args.changes).length) throw new Error('changes must be a non-empty object');
      const doc = await ensureBattleOpen(ctx, args.battle);
      if (!doc.unitSlots().includes(slot)) throw new Error(`Unit slot ${slot} is not present in ${doc.key}.`);
      const unavailable = Object.keys(args.changes).filter((key) => !BATTLE_UNIT_FIELDS.has(key));
      if (unavailable.length) throw new Error(`Unsupported or read-only unit field(s): ${unavailable.join(', ')}`);
      // Validate position before applying either coordinate.
      const row = doc.row(slot);
      let nx = readField(row, FIELD.x), nz = readField(row, FIELD.z);
      if ('x' in args.changes) nx = Number(args.changes.x);
      if ('z' in args.changes) nz = Number(args.changes.z);
      if (!Number.isInteger(nx) || !Number.isInteger(nz)) throw new Error('x and z must be integers');
      if ('x' in args.changes || 'z' in args.changes) {
        const grid = ctx.state.grid;
        const tile = grid?.tileAt(nx, nz);
        if (!tile) throw new Error(`Target tile ${nx},${nz} is not on the open battle map.`);
        if (tile.object !== null) throw new Error(`Target tile ${nx},${nz} holds object #${tile.object}; units cannot stand there.`);
        const other = doc.unitSlots().find((s) => s !== slot && readField(doc.row(s), FIELD.x) === nx && readField(doc.row(s), FIELD.z) === nz);
        if (other !== undefined) throw new Error(`Another unit (slot ${other}) already stands on ${nx},${nz}.`);
      }
      const results = {};
      for (const [key, value] of Object.entries(args.changes)) {
        const fd = FIELD[key];
        if (key === 'facing' && (!Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 3)) {
          throw new Error('facing must be 0..3 (0 East, 1 South, 2 West, 3 North).');
        }
        if (key === 'team' && (!Number.isInteger(Number(value)) || ![1, 2, 3].includes(Number(value)))) {
          throw new Error('team must be 1, 2 or 3.');
        }
        battleFieldPatch(doc.row(slot), fd, value);
        const before = readField(doc.row(slot), fd);
        ctx.applyField(slot, fd, value);
        const after = readField(doc.row(slot), fd);
        results[key] = { before, after };
      }
      return {
        battle: doc.key,
        slot,
        changes: results,
        unit: describeUnit(ctx, doc, slot),
        saved: false,
        note: 'Edit is in memory. Call save_project to persist it.',
      };
    },
  },
  {
    name: 'list_maps',
    description: 'List indexed maps with id, label, width and depth.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 } },
      additionalProperties: false,
    },
    async run(args) {
      const q = String(args.query || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(100, Number(args.limit) || 40));
      const all = ctx.catalog.maps || [];
      const matches = all.filter((m) => !q || m.id.toLowerCase().includes(q) || mapInfo(ctx, m).label.toLowerCase().includes(q));
      return { total: all.length, shown: Math.min(limit, matches.length), maps: matches.slice(0, limit).map((m) => mapInfo(ctx, m)) };
    },
  },
  {
    name: 'open_map',
    description: 'Switch to Maps mode and open a map by id (e.g. bg000_01_c1_t00).',
    parameters: {
      type: 'object',
      properties: { map: { type: 'string' } },
      required: ['map'],
      additionalProperties: false,
    },
    async run(args) {
      const id = String(args.map || '').trim();
      if (!id) throw new Error('map id is required');
      const ed = await ensureMapOpen(ctx, id);
      const map = ed.map;
      return {
        opened: { id: map.id, width: map.width, depth: map.depth, tiles: map.tiles.length, changed: map.changedTiles.length },
      };
    },
  },
  {
    name: 'get_map_state',
    description: 'Read the currently open map editor state: map id, dimensions, edited tile count, dirty flag and selected coordinates.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const ed = ctx.getMapEditor();
      if (!ed?.map) throw new Error('No map is open in Maps mode. Call open_map first.');
      const map = ed.map;
      return {
        id: map.id,
        width: map.width,
        depth: map.depth,
        tiles: map.tiles.length,
        editedTiles: map.changedTiles.length,
        dirtyFiles: ed.dirtyFiles().map((f) => f.id),
        selected: [...ed.selected].slice(0, 60).map((i) => [i % map.width, Math.floor(i / map.width)]),
        materials: map.materials.map((m) => ({ code: m.code, kind: m.kind, kindName: ed.kindName(m.kind), object: m.object, used: m.used })).filter((m) => m.used),
      };
    },
  },
  {
    name: 'get_map_tiles',
    description: 'Read a rectangle of tiles from the open map. Returns rows [x, y, height, surface, object, kind] where object is null or a number and kind is the material terrain kind. Max area 400 tiles.',
    parameters: {
      type: 'object',
      properties: {
        x0: { type: 'integer' }, y0: { type: 'integer' }, x1: { type: 'integer' }, y1: { type: 'integer' },
      },
      required: ['x0', 'y0', 'x1', 'y1'],
      additionalProperties: false,
    },
    async run(args) {
      const ed = ctx.getMapEditor();
      if (!ed?.map) throw new Error('No map is open in Maps mode. Call open_map first.');
      const map = ed.map;
      const vals = [args.x0, args.y0, args.x1, args.y1].map(Number);
      if (vals.some((v) => !Number.isInteger(v))) throw new Error('x0, y0, x1, y1 must be integers.');
      const x0 = Math.max(0, Math.min(vals[0], vals[2])), x1 = Math.min(map.width - 1, Math.max(vals[0], vals[2]));
      const y0 = Math.max(0, Math.min(vals[1], vals[3])), y1 = Math.min(map.depth - 1, Math.max(vals[1], vals[3]));
      if (x0 > x1 || y0 > y1) throw new Error('Rectangle is outside this map.');
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      if (area > 400) throw new Error(`Requested ${area} tiles; split the area into 400 tiles or fewer.`);
      const kinds = new Map();
      const tiles = [];
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const t = map.tileAt(x, y);
        const kind = map.materials[t.surface]?.kind;
        if (kind !== undefined) kinds.set(kind, ed.kindName(kind));
        tiles.push([x, y, t.height, t.surface, t.object, kind]);
      }
      return {
        map: map.id, width: map.width, depth: map.depth, x0, y0, x1, y1,
        columns: ['x', 'y', 'height', 'surface', 'object', 'kind'],
        kindNames: Object.fromEntries(kinds),
        tiles,
      };
    },
  },
  {
    name: 'update_map_tiles',
    description: 'Apply per-tile changes to the open map. Each change is {x, y, height?, surface?, object?}; object null removes the destructible object. Height 0-60, surface 0-255. Use get_map_tiles first to read current values.',
    parameters: {
      type: 'object',
      properties: {
        map: { type: 'string', description: 'Optional map id to open first' },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              x: { type: 'integer' }, y: { type: 'integer' }, height: { type: 'integer', minimum: 0, maximum: 60 },
              surface: { type: 'integer', minimum: 0, maximum: 255 }, object: { type: ['integer', 'null'], minimum: 0, maximum: 254 },
            },
            required: ['x', 'y'],
          },
        },
      },
      required: ['changes'],
      additionalProperties: false,
    },
    async run(args) {
      requireEditable(ctx);
      if (!Array.isArray(args.changes) || !args.changes.length) throw new Error('changes must be a non-empty array.');
      if (args.changes.length > 400) throw new Error('Apply at most 400 tile changes per call.');
      const ed = args.map ? await ensureMapOpen(ctx, String(args.map)) : ctx.getMapEditor();
      if (!ed?.map) throw new Error('No map is open. Call open_map first.');
      const result = ed.applyTileChanges(args.changes);
      const map = ed.map;
      return {
        map: map.id, changed: result.changed, looks: result.looks, noLook: result.noLook,
        editedTiles: map.changedTiles.length,
        note: result.changed ? 'Map edits are in memory. Call save_project to persist them.' : 'No tile values changed.',
      };
    },
  },
  {
    name: 'list_data_tables',
    description: 'Load the Stats & Values editor if needed and list editable data tables (class, armament, commodity, effect, skill, template, shop) with row counts.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const ed = await ctx.switchMode('data');
      if (!ed?.tables) throw new Error('Stats & Values editor did not load.');
      return {
        tables: Object.keys(ed.tables).map((kind) => ({
          kind,
          title: ed.schemas[kind]?.title || kind,
          count: ed.tables[kind].count,
          rowSize: ed.tables[kind].rowSize,
        })),
      };
    },
  },
  {
    name: 'data_schema',
    description: 'List editable fields (key, label, offset, size, type, max) of a data table. Optional query filters by key or label. Use this before updating a record.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['class', 'armament', 'commodity', 'effect', 'skill', 'template', 'shop'] },
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    async run(args) {
      const ed = await ctx.switchMode('data');
      const kind = String(args.kind || '');
      const schema = ed?.schemas?.[kind];
      if (!schema) throw new Error(`Unknown data table: ${kind}`);
      const q = String(args.query || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(200, Number(args.limit) || 120));
      const fields = allSchemaFields(schema).filter((f) => !q || f.key.toLowerCase().includes(q) || String(f.label || '').toLowerCase().includes(q));
      return {
        kind, title: schema.title, rowSize: schema.rowSize,
        totalFields: allSchemaFields(schema).length, shown: Math.min(limit, fields.length),
        fields: fields.slice(0, limit).map(fieldSummary),
      };
    },
  },
  {
    name: 'data_search',
    description: 'Search named records in a data table by display name or index. Returns matching indices.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['class', 'armament', 'commodity', 'effect', 'skill', 'template', 'shop'] },
        query: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    async run(args) {
      const ed = await ctx.switchMode('data');
      const kind = String(args.kind || '');
      if (!ed?.tables?.[kind]) throw new Error(`Unknown data table: ${kind}`);
      const table = ed.tables[kind];
      const q = String(args.query || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
      const matches = [];
      for (let i = 0; i < table.count; i++) {
        const name = ed.name(kind, i) || '';
        if (q ? name.toLowerCase().includes(q) || String(i) === q : true) matches.push({ index: i, name: name || `#${i}` });
        if (matches.length >= limit) break;
      }
      return { kind, count: table.count, matched: matches.length, records: matches };
    },
  },
  {
    name: 'get_data_record',
    description: 'Read one record from a data table. Returns field keys/values and record name. Use fields array to limit output or read bytes fields explicitly (bytes are shown as hex text).',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['class', 'armament', 'commodity', 'effect', 'skill', 'template', 'shop'] },
        index: { type: 'integer', minimum: 0 },
        fields: { type: 'array', items: { type: 'string' } },
      },
      required: ['kind', 'index'],
      additionalProperties: false,
    },
    async run(args) {
      const ed = await ctx.switchMode('data');
      const kind = String(args.kind || '');
      const schema = ed?.schemas?.[kind];
      if (!schema) throw new Error(`Unknown data table: ${kind}`);
      const index = Number(args.index);
      if (!Number.isInteger(index) || index < 0 || index >= ed.tables[kind].count) throw new Error(`Record index out of range for ${kind}.`);
      const fields = allSchemaFields(schema);
      const wanted = Array.isArray(args.fields) && args.fields.length ? new Set(args.fields.map(String)) : null;
      const row = ed.tables[kind].row(index);
      const values = {};
      let count = 0, skipped = 0;
      for (const field of fields) {
        if (wanted) { if (!wanted.has(field.key)) continue; }
        else if (field.type === 'bytes') { skipped++; continue; }
        values[field.key] = ed.read(row, field);
        count++;
        if (count >= 220) { skipped += fields.length - count; break; }
      }
      return {
        kind, index, name: ed.name(kind, index), rowSize: ed.tables[kind].rowSize,
        fieldCount: fields.length, shown: count, skippedBytesOrFields: skipped, fields: values,
      };
    },
  },
  {
    name: 'update_data_field',
    description: 'Write one field of a data-table record. Numeric fields take numbers; bytes fields take a space-separated hex string of exact field size. The edit stays in memory until save_project.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['class', 'armament', 'commodity', 'effect', 'skill', 'template', 'shop'] },
        index: { type: 'integer', minimum: 0 },
        field: { type: 'string' },
        value: { type: ['number', 'string'] },
      },
      required: ['kind', 'index', 'field', 'value'],
      additionalProperties: false,
    },
    async run(args) {
      requireEditable(ctx);
      const ed = await ctx.switchMode('data');
      const kind = String(args.kind || '');
      const schema = ed?.schemas?.[kind];
      if (!schema) throw new Error(`Unknown data table: ${kind}`);
      const index = Number(args.index);
      if (!Number.isInteger(index) || index < 0 || index >= ed.tables[kind].count) throw new Error(`Record index out of range for ${kind}.`);
      const field = allSchemaFields(schema).find((f) => f.key === args.field);
      if (!field) throw new Error(`Field not found in ${kind}: ${args.field}`);
      const row = ed.tables[kind].row(index);
      const beforeBytes = row.slice(field.offset, field.offset + field.size);
      const oldValue = ed.read(row, field);
      const ok = ed.write(row, field, args.value);
      if (!ok) throw new Error(`Field ${kind}.${field.key} rejected value ${JSON.stringify(args.value)}.`);
      const afterBytes = row.slice(field.offset, field.offset + field.size);
      const slice = () => ed.tables[kind].row(index).subarray(field.offset, field.offset + field.size);
      ed.rememberDataBytes([{ resolve: slice, before: beforeBytes, after: afterBytes }]);
      ed.ctx.onChange?.();
      if (ed.kind?.key === kind) {
        ed.renderList?.();
        if (ed.selected === index) ed.renderDetail?.();
      }
      return {
        kind, index, field: field.key,
        before: oldValue, after: ed.read(row, field),
        saved: false,
        note: 'Edit is in memory. Call save_project to persist it.',
      };
    },
  },
  {
    name: 'update_data_text',
    description: 'Update a record name/description text (class, equipment, item, spell/ability or skill) in the current editor language. Use data_record/data_schema for numeric fields; use this for localized text.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['class', 'armament', 'commodity', 'effect', 'skill'] },
        index: { type: 'integer', minimum: 0 },
        part: { type: 'string', enum: ['name', 'female', 'help'] },
        text: { type: 'string' },
      },
      required: ['kind', 'index', 'part', 'text'],
      additionalProperties: false,
    },
    async run(args) {
      requireEditable(ctx);
      const ed = await ctx.switchMode('data');
      const kind = String(args.kind || '');
      if (!ed?.tables?.[kind]) throw new Error(`Unknown data table: ${kind}`);
      const index = Number(args.index);
      if (!Number.isInteger(index) || index < 0 || index >= ed.tables[kind].count) throw new Error(`Record index out of range for ${kind}.`);
      const keys = ed.textKeys(kind, index);
      if (!keys) throw new Error(`${kind} records do not use localized text keys in this tool.`);
      const part = String(args.part || '');
      const key = keys[part];
      if (!key) throw new Error(`${kind} record ${index} has no ${part} text key.`);
      if (typeof args.text !== 'string') throw new Error('text must be a string.');
      const before = ed.editText(key);
      ed.rename(key, args.text);
      return { kind, index, part, key, before, after: args.text, saved: false, note: 'Text edit is in memory. Call save_project to persist it.' };
    },
  },
  {
    name: 'check_battle_placements',
    description: 'Check the selected battle map for every unit: off-map, object-occupied tiles, and duplicate positions. Reads the map file directly, so it reflects the saved battle map selection.',
    parameters: {
      type: 'object',
      properties: { battle: { type: 'string', description: 'Battle key/filename/number; defaults to the open battle' } },
      additionalProperties: false,
    },
    async run(args) {
      const doc = battleByKey(ctx, args.battle);
      if (!doc) throw new Error(args.battle ? `Battle not found: ${args.battle}` : 'No battle is open.');
      const battle = describeBattle(ctx, doc);
      const mapId = ctx.catalog.chosenMap(doc);
      if (!mapId) return { battle, map: null, ok: false, issues: [{ type: 'no_map', message: 'This battle has no map chosen.' }], units: [] };
      const rel = `bg/${String(mapId).replace(/\.dat$/i, '')}.dat`;
      const grid = await loadMapGrid(rel);
      const units = [];
      for (const slot of doc.unitSlots()) {
        const unit = describeUnit(ctx, doc, slot);
        const tile = grid.tileAt(unit.x, unit.z);
        units.push({
          slot, name: unit.name, className: unit.className, team: unit.team, teamName: unit.teamName,
          guest: unit.guest, leader: unit.leader, x: unit.x, y: unit.z,
          onMap: !!tile, object: tile ? tile.object : null, terrainKind: tile ? tile.kind : null,
        });
      }
      const byPos = new Map();
      for (const unit of units) {
        const key = `${unit.x},${unit.y}`;
        if (!byPos.has(key)) byPos.set(key, []);
        byPos.get(key).push(unit.slot);
      }
      const issues = [];
      for (const unit of units) {
        if (!unit.onMap) issues.push({ type: 'off_map', slot: unit.slot, x: unit.x, y: unit.y });
        else if (unit.object !== null) issues.push({ type: 'object', slot: unit.slot, x: unit.x, y: unit.y, object: unit.object });
        const slots = byPos.get(`${unit.x},${unit.y}`);
        if (slots.length > 1 && slots[0] === unit.slot) issues.push({ type: 'duplicate', x: unit.x, y: unit.y, slots });
      }
      return {
        battle, map: { id: mapId, width: grid.width, depth: grid.depth },
        ok: issues.length === 0, issueCount: issues.length, issues, units,
        note: 'Positions are checked against the battle map file; unsaved map edits in the Maps editor are not included until saved.',
      };
    },
  },
  {
    name: 'list_cutscenes',
    description: 'List editable cutscene files with id, file name, chapter and dirty state. Opens the Cutscenes editor if needed.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200 } },
      additionalProperties: false,
    },
    async run(args) {
      const ed = await ctx.switchMode('cutscenes');
      if (!ed) throw new Error('Cutscene editor did not open.');
      const q = String(args.query || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(200, Number(args.limit) || 60));
      const matches = ed.files.filter((f) => !q
        || f.id.toLowerCase().includes(q)
        || String(f.name || '').toLowerCase().includes(q)
        || String(f.chapter?.label || '').toLowerCase().includes(q));
      return {
        total: ed.files.length,
        shown: Math.min(limit, matches.length),
        openCutscene: ed.file?.id || null,
        cutscenes: matches.slice(0, limit).map((f) => ({
          id: f.id, name: f.name, size: f.size,
          chapter: f.chapter?.label || '', dirty: ed.edited?.has(f.name) || false,
        })),
      };
    },
  },
  {
    name: 'open_cutscene',
    description: 'Switch to Cutscenes mode and open a cutscene by id, then optionally select a script part. Use ui_snapshot with scopes #cs-tabs, #cs-lines, #cs-cast, #cs-after to edit.',
    parameters: {
      type: 'object',
      properties: {
        cutscene: { type: 'string', description: 'Cutscene id or file name from list_cutscenes' },
        part: { type: 'integer', description: 'Optional script part index' },
      },
      required: ['cutscene'],
      additionalProperties: false,
    },
    async run(args) {
      const ed = await ctx.switchMode('cutscenes');
      if (!ed) throw new Error('Cutscene editor did not open.');
      if (ed.localize?.dirty && ed.localize?.lang !== ed.ctx.lang()) {
        throw new Error('过场编辑器里有另一语言的未保存对白修改，请先人工处理后再打开/切换过场。');
      }
      const id = String(args.cutscene || '').trim().toLowerCase();
      if (!id) throw new Error('cutscene id is required.');
      const file = ed.files.find((f) => String(f.id).toLowerCase() === id || String(f.name).toLowerCase() === id)
        || ed.files.find((f) => String(f.id).toLowerCase() === id.replace(/\.dat$/i, ''));
      if (!file) throw new Error(`Cutscene not found: ${args.cutscene}`);
      const dialogResult = await uiWithDialogs({}, () => ed.openScene(file));
      if (dialogResult.cancelled) {
        throw new Error('打开过场时出现需要确认的对话框，已按取消处理；请先处理未保存内容。');
      }
      const statusEl = document.querySelector('#status');
      if (statusEl?.classList.contains('error')) {
        throw new Error(`Failed to open cutscene ${file.id}: ${statusEl.textContent || 'unknown error'}`);
      }
      if (ed.file?.id !== file.id || !ed.scene) {
        throw new Error(`Failed to open cutscene ${file.id}: ${statusEl?.textContent || 'unknown error'}`);
      }
      let part = ed.scriptIndex;
      if (args.part !== undefined) {
        const index = Number(args.part);
        const count = ed.scene.parts?.length || 0;
        if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error(`part must be 0..${Math.max(0, count - 1)} (${count} parts).`);
        await ed.selectScript(index);
        part = ed.scriptIndex;
      }
      return {
        opened: {
          id: file.id, name: file.name, chapter: file.chapter?.label || '',
          parts: ed.scene.parts?.length || 0, currentPart: part, cast: ed.scene.cast?.length || 0,
          hasBattleStage: !!ed.scene.battleStage,
        },
        note: 'Edit through ui_snapshot/ui_click/ui_set_value; use save_project to persist.',
      };
    },
  },
  {
    name: 'open_world_map',
    description: 'Open the World Map editor dialog for world-map locations, roads, custom battle events and routes. Inspect/edit the dialog with ui_snapshot/ui_click/ui_set_value, then save the map with its Save button and call save_project.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      if (typeof ctx.openWorldMap !== 'function') throw new Error('World map editor is not available in this build.');
      const existing = document.querySelector('#world-map');
      if (!existing?.open) await ctx.openWorldMap();
      const dialog = document.querySelector('#world-map');
      if (!dialog?.open) throw new Error('World map dialog did not open.');
      const content = document.querySelector('#world-map-content');
      const status = document.querySelector('#world-map-status')?.textContent || '';
      if (content?.hidden) throw new Error(`World map failed to load: ${status || 'unknown error'}`);
      return {
        open: true, status,
        note: 'World map dialog is modal. Use ui_snapshot with scope "#world-map" to inspect it; click its Save control to write changes into the project state, then close it and call save_project.',
      };
    },
  },
  {
    name: 'switch_editor_mode',
    description: 'Switch the editor UI to battles, cutscenes, maps, data, art, or mods mode. World Map has a dedicated open_world_map tool. Use before generic UI snapshot/click/set tools on that panel.',
    parameters: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['battles', 'cutscenes', 'maps', 'data', 'art', 'mods'] } },
      required: ['mode'],
      additionalProperties: false,
    },
    async run(args) {
      const mode = String(args.mode || '');
      if (!['battles', 'cutscenes', 'maps', 'data', 'art', 'mods'].includes(mode)) throw new Error('mode must be battles, cutscenes, maps, data, art or mods.');
      await ctx.switchMode(mode);
      return {
        mode: ctx.state.mode,
        note: 'Use ui_snapshot (optionally with scope) to inspect the visible controls of this mode.',
      };
    },
  },
  {
    name: 'editor_undo',
    description: 'Undo the most recent undoable edit in the current editor mode (Battles, Cutscenes or Stats & Values). Not all panels support undo.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const button = document.querySelector('#undo');
      if (!button || button.disabled) throw new Error('当前模式没有可撤销的编辑。');
      button.click();
      await sleep(140);
      return { undone: true, mode: ctx.state.mode, note: 'Read the affected data again to confirm the result.' };
    },
  },
  {
    name: 'editor_redo',
    description: 'Redo the most recent undone edit in the current editor mode (Battles, Cutscenes or Stats & Values).',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const button = document.querySelector('#redo');
      if (!button || button.disabled) throw new Error('当前模式没有可重做的编辑。');
      button.click();
      await sleep(140);
      return { redone: true, mode: ctx.state.mode, note: 'Read the affected data again to confirm the result.' };
    },
  },
  {
    name: 'create_project',
    description: 'Create a new empty project from the current game baseline and open it. Requires no unsaved changes. The page reloads after switching.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Project name (up to 60 chars; Chinese, letters, digits, spaces and - _ ( ) \')' } },
      required: ['name'],
      additionalProperties: false,
    },
    async run(args) {
      requireEditable(ctx);
      guardProjectSwitch();
      const name = String(args.name || '').trim();
      if (!name) throw new Error('name is required.');
      const pending = ctx.pendingChanges().total;
      if (pending) throw new Error(`有 ${pending} 项未保存改动；请先 save_project 或人工处理后再切换项目。`);
      const result = await source.project('new', { name });
      return { created: result.project, reloadRequired: true, note: 'New project opened on the server; the editor page will reload automatically.' };
    },
  },
  {
    name: 'open_project',
    description: 'Open an existing project from the projects list. Requires no unsaved changes. The page reloads after switching.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
      additionalProperties: false,
    },
    async run(args) {
      guardProjectSwitch();
      const name = String(args.name || '').trim();
      if (!name) throw new Error('name is required.');
      const pending = ctx.pendingChanges().total;
      if (pending) throw new Error(`有 ${pending} 项未保存改动；请先 save_project 或人工处理后再切换项目。`);
      const result = await source.project('open', { name });
      return { opened: result.project, reloadRequired: true, note: 'Project switched on the server; the editor page will reload automatically.' };
    },
  },
  {
    name: 'save_project_as',
    description: 'Save the current project (or current baseline when no project is open) as a new project and switch to it. Requires no unsaved changes. The page reloads after switching.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
      additionalProperties: false,
    },
    async run(args) {
      requireEditable(ctx);
      guardProjectSwitch();
      const name = String(args.name || '').trim();
      if (!name) throw new Error('name is required.');
      const pending = ctx.pendingChanges().total;
      if (pending) throw new Error(`有 ${pending} 项未保存改动；请先 save_project 后再另存为新项目。`);
      const result = await source.project('saveas', { name, includeGame: false });
      return {
        savedAs: result.project, files: (result.files || []).length, reloadRequired: true,
        note: 'Saved as a new project on the server; the editor page will reload automatically.',
      };
    },
  },
  {
    name: 'ui_snapshot',
    description: 'Snapshot visible interactive controls of the current editor UI or the top-most open dialog as a compact list with short-lived refs. Use scope (CSS selector) and query to filter large panels. Refs are invalid after the UI re-renders; snapshot again before the next UI action.',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', description: 'Optional CSS selector for a section, e.g. #cs-lines, #cs-tabs, #world-map' },
        query: { type: 'string', description: 'Optional case-insensitive text filter over label/context/id/name' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Max controls to return (default 80)' },
      },
      additionalProperties: false,
    },
    async run(args) {
      return uiSnapshot(args);
    },
  },
  {
    name: 'ui_click',
    description: 'Click a visible control ref returned by ui_snapshot (button/tab/checkbox/etc). Native confirm is denied unless confirm:true; prompt returns promptValue only when supplied. Blocked: Agent UI, project/apply dialogs, Files/Art/Save Editor/external page links, Versus, file-upload controls.',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        confirm: { type: 'boolean', description: 'Approve native confirm() dialogs triggered by this click (default false)' },
        promptValue: { type: 'string', description: 'Text to return for native prompt() dialogs (omit to cancel)' },
      },
      required: ['ref'],
      additionalProperties: false,
    },
    async run(args) {
      return uiClick(args);
    },
  },
  {
    name: 'ui_set_value',
    description: 'Set the value of a visible input/textarea/select/checkbox/radio/contenteditable ref from ui_snapshot and dispatch input/change events (select matches option value or text). File inputs are not supported; use manual upload. Native confirm/prompt follow confirm/promptValue rules.',
    parameters: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        value: { type: ['string', 'number', 'boolean'] },
        confirm: { type: 'boolean' },
        promptValue: { type: 'string' },
      },
      required: ['ref', 'value'],
      additionalProperties: false,
    },
    async run(args) {
      return uiSetValue(args);
    },
  },
  ];
}

function toolSchemas(tools) {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}

function repairHistory(messages) {
  const answered = new Set();
  for (const message of messages) if (message.role === 'tool') answered.add(message.tool_call_id);
  const additions = [];
  for (const message of messages) {
    if (message.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue;
    for (const call of message.tool_calls) {
      if (!answered.has(call.id)) {
        additions.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: '已取消：编辑器刷新或上一条请求在工具返回前停止。' }) });
        answered.add(call.id);
      }
    }
  }
  messages.push(...additions);
  return additions.length > 0;
}

export function installAgent(ctx) {
  const page = document.querySelector('#agent-page');
  const toggle = document.querySelector('#agent-btn');
  if (!page || !toggle) return null;
  const $id = (id) => document.getElementById(id);
  const messagesEl = $id('agent-messages');
  const form = $id('agent-form');
  const input = $id('agent-input');
  const sendBtn = $id('agent-send');
  const stopBtn = $id('agent-stop');
  const clearBtn = $id('agent-clear');
  const closeBtn = $id('agent-close');
  const newChatBtn = $id('agent-new-chat');
  const historyList = $id('agent-history-list');
  const mobileHistoryList = $id('agent-history-list-mobile');
  const mobileHistoryBtn = $id('agent-mobile-history');
  const mobileSettingsBtn = $id('agent-mobile-settings');
  const historyDialog = $id('agent-history-dialog');
  const skillsDialog = $id('agent-skills-dialog');
  const skillsList = $id('agent-skills-list');
  const toolsList = $id('agent-tools-list');
  const skillsBtn = $id('agent-skills-open');
  const settingsBtn = $id('agent-settings-open');
  const configModelEl = $id('agent-config-model');
  const summaryEl = $id('agent-config-summary');
  const contextMetaEl = $id('agent-context-meta');
  const projectLabelEl = $id('agent-project-label');
  const dot = $id('agent-dot');
  const statusEl = $id('agent-status');
  const dialog = $id('agent-settings-dialog');
  const settingsForm = $id('agent-settings-form');
  const baseInput = $id('agent-base-url');
  const pathInput = $id('agent-api-path');
  const modelInput = $id('agent-model');
  const keyInput = $id('agent-api-key');
  const keyHint = $id('agent-key-hint');
  const headersInput = $id('agent-headers');
  const temperatureInput = $id('agent-temperature');
  const reasoningInput = $id('agent-reasoning');
  const contextSizeInput = $id('agent-context-size');
  const maxTokensInput = $id('agent-max-tokens');
  const maxTokensFieldInput = $id('agent-max-tokens-field');
  const extraBodyInput = $id('agent-extra-body');
  const customPromptInput = $id('agent-custom-prompt');
  const clearKeyInput = $id('agent-clear-key');
  const settingsCancel = $id('agent-settings-cancel');
  const settingsSave = $id('agent-settings-save');
  const testBtn = $id('agent-settings-test');
  const testResultEl = $id('agent-test-result');

  const toolDefs = createTools(ctx);
  const toolSchemaList = toolSchemas(toolDefs);
  const messageTokenCache = new WeakMap();
  let config = null;
  let messages = [];
  let chats = [];
  let currentChatId = null;
  let currentChatTitle = '新对话';
  let chatCreatedAt = '';
  let legacyMessages = [];
  let historyLoaded = false;
  let savePending = null;
  let saveRunning = false;
  const deletedChats = new Set();
  let busy = false;
  let stopping = false;
  let abortController = null;
  let pageOpen = false;
  let renderedCount = 0;
  let liveEl = null;
  let liveStatus = '';
  let statusTimer = 0;
  const toolNames = new Map();

  function defaultConfig() {
    return {
      configured: false, baseUrl: '', apiPath: '/chat/completions', model: '', temperature: 0.2,
      headers: {}, reasoningEffort: '', contextSize: DEFAULT_CONTEXT_SIZE, maxTokens: DEFAULT_MAX_TOKENS,
      maxTokensField: 'max_tokens', extraBody: {}, customPrompt: '', hasKey: false,
    };
  }

  const formatNumber = (value) => Number(value).toLocaleString('zh-CN');

  try {
    const saved = JSON.parse(sessionStorage.getItem(MESSAGES_KEY) || '[]');
    if (Array.isArray(saved)) {
      legacyMessages = saved.filter((m) => m && typeof m.role === 'string' && ['user', 'assistant', 'tool', 'note'].includes(m.role) && typeof m.content === 'string');
    }
  } catch { legacyMessages = []; }

  function newChatId() {
    try { if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().replace(/-/g, ''); } catch { /* ignore */ }
    return `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function deriveChatTitle(list = messages) {
    const first = list.find((m) => m.role === 'user' && typeof m.content === 'string' && m.content.trim());
    if (!first) return '新对话';
    const text = first.content.replace(/\s+/g, ' ').trim();
    return text.length <= 36 ? text : text.slice(0, 36).trimEnd() + '…';
  }

  function ensureChatIdentity() {
    if (!currentChatId) {
      currentChatId = newChatId();
      currentChatTitle = deriveChatTitle();
    } else if ((!currentChatTitle || currentChatTitle === '新对话') && messages.some((m) => m.role === 'user')) {
      currentChatTitle = deriveChatTitle();
    }
    try { if (currentChatId) localStorage.setItem(ACTIVE_CHAT_KEY, currentChatId); } catch { /* ignore */ }
  }

  function serializeMessages() {
    let source = messages.filter((m) => m.role !== 'note');
    if (source.length > MAX_HISTORY_MESSAGES) {
      // Cap stored history at whole user turns so a reload cannot keep an orphan tool reply.
      const groups = [];
      for (const message of source) {
        if (message.role === 'user' || !groups.length) groups.push([message]);
        else groups[groups.length - 1].push(message);
      }
      const kept = [];
      let count = 0;
      for (let i = groups.length - 1; i >= 0; i--) {
        if (kept.length && count + groups[i].length > MAX_HISTORY_MESSAGES) break;
        kept.unshift(groups[i]);
        count += groups[i].length;
      }
      source = kept.flat();
    }
    return source.map((m) => {
      if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > 50000) {
        return { ...m, content: m.content.slice(0, 50000) + '…' };
      }
      if (m.role === 'assistant' && typeof m.reasoning === 'string' && m.reasoning.length > 100000) {
        return { ...m, reasoning: m.reasoning.slice(0, 100000) + '…' };
      }
      return m;
    });
  }

  function persistMessages() {
    if (!messages.length) return;
    ensureChatIdentity();
    savePending = {
      id: currentChatId,
      title: currentChatTitle,
      createdAt: chatCreatedAt || undefined,
      messages: serializeMessages(),
    };
    void flushChatSave();
  }

  async function flushChatSave() {
    if (saveRunning) return;
    saveRunning = true;
    while (savePending) {
      const payload = savePending;
      savePending = null;
      if (deletedChats.has(payload.id)) continue;
      try {
        const res = await fetch('/api/agent/chats', {
          method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (deletedChats.has(payload.id)) continue;
        if (data.chat) {
          upsertChatSummary(data.chat);
          if (payload.id === currentChatId) {
            currentChatTitle = data.chat.title || currentChatTitle;
            chatCreatedAt = data.chat.createdAt || chatCreatedAt;
          }
        }
      } catch (error) {
        console.warn('Agent chat history save failed:', error);
        setStatus(`对话记录保存失败：${error.message}`);
      }
    }
    saveRunning = false;
  }

  async function apiListChats() {
    const res = await fetch('/api/agent/chats', { headers: HEADERS });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return Array.isArray(data.chats) ? data.chats : [];
  }

  async function apiGetChat(id) {
    const res = await fetch(`/api/agent/chats?id=${encodeURIComponent(id)}`, { headers: HEADERS });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data.chat || null;
  }

  async function apiDeleteChat(id) {
    const res = await fetch('/api/agent/chats/delete', {
      method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function upsertChatSummary(summary) {
    if (!summary || !summary.id) return;
    const index = chats.findIndex((chat) => chat.id === summary.id);
    if (index >= 0) chats[index] = { ...chats[index], ...summary };
    else chats.push({ ...summary });
    chats.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    renderHistoryList();
  }

  let lastContextPlan = null;

  function estimateTokens(value) {
    let text;
    if (typeof value === 'string') text = value;
    else {
      try { text = JSON.stringify(value); } catch { text = String(value); }
      if (text === undefined) text = String(value);
    }
    let ascii = 0, other = 0;
    for (const ch of text) {
      if (ch.charCodeAt(0) <= 0x7f) ascii++;
      else other++;
    }
    return Math.ceil(ascii / 4 + other * 1.2);
  }

  function messageTokens(message) {
    if (message && typeof message === 'object' && messageTokenCache.has(message)) return messageTokenCache.get(message);
    let total = 8; // role / per-message framing
    if (typeof message.content === 'string') total += estimateTokens(message.content);
    else if (message.content != null) total += estimateTokens(message.content);
    if (Array.isArray(message.tool_calls)) total += estimateTokens(JSON.stringify(message.tool_calls));
    if (message.tool_call_id) total += 4;
    if (message && typeof message === 'object') messageTokenCache.set(message, total);
    return total;
  }

  function toApiMessage(message) {
    const api = { role: message.role };
    if (message.role === 'assistant') {
      api.content = typeof message.content === 'string' ? message.content : '';
      if (Array.isArray(message.tool_calls) && message.tool_calls.length) api.tool_calls = message.tool_calls;
    } else if (message.role === 'tool') {
      api.tool_call_id = message.tool_call_id;
      api.content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '');
    } else {
      api.content = typeof message.content === 'string' ? message.content : (message.content ?? '');
    }
    return api;
  }

  function truncateTextToTokens(text, maxTokens) {
    if (maxTokens <= 0) return '';
    if (estimateTokens(text) <= maxTokens) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (estimateTokens(text.slice(0, mid) + '…') <= maxTokens) lo = mid;
      else hi = mid - 1;
    }
    return text.slice(0, lo) + '…';
  }

  function buildRequest() {
    const prompt = buildSystemPrompt(config?.customPrompt || '');
    const rawContext = Number(config?.contextSize);
    const contextTokens = Math.max(1024, Math.min(2_000_000, Number.isFinite(rawContext) && rawContext > 0 ? rawContext : DEFAULT_CONTEXT_SIZE));
    const rawOutput = Number(config?.maxTokens);
    const configuredOutput = Math.max(0, Math.min(200_000, Number.isFinite(rawOutput) ? rawOutput : DEFAULT_MAX_TOKENS));
    const outputEstimated = configuredOutput <= 0;
    const outputTokens = configuredOutput > 0
      ? configuredOutput
      : Math.min(4096, Math.max(256, Math.floor(contextTokens * 0.25)));
    const systemTokens = estimateTokens(prompt);
    const schemaTokens = estimateTokens(JSON.stringify(toolSchemaList));
    const overheadTokens = 32;
    const availableTokens = contextTokens - outputTokens - systemTokens - schemaTokens - overheadTokens;
    const base = { contextTokens, outputTokens, outputEstimated, systemTokens, schemaTokens, overheadTokens, availableTokens };
    const infeasible = (detail, extra = {}) => {
      const plan = {
        feasible: false,
        error: `上下文设置不可行：${detail}。上下文 ${contextTokens} tokens，最大输出预留 ${outputTokens}${outputEstimated ? '（未设置最大输出，按估算预留）' : ''}，System Prompt ≈${systemTokens}，工具 schema ≈${schemaTokens}，消息可用预算 ≈${availableTokens}。请提高“上下文大小”、降低“最大输出”，或精简自定义提示词。`,
        ...base, ...extra,
      };
      lastContextPlan = plan;
      return plan;
    };
    if (availableTokens < 128) return infeasible('工具定义和输出预留占满了上下文');

    const all = messages.filter((m) => m.role !== 'note');
    const groups = [];
    for (const message of all) {
      if (message.role === 'user' || !groups.length) groups.push([message]);
      else groups[groups.length - 1].push(message);
    }
    if (!groups.length) {
      const plan = {
        feasible: true,
        messages: [{ role: 'system', content: prompt }],
        stats: { ...base, keptTurns: 0, droppedTurns: 0, keptMessages: 0, droppedMessages: 0, usedMessageTokens: 0 },
      };
      lastContextPlan = plan;
      return plan;
    }

    const costOf = (group) => group.reduce((sum, message) => sum + messageTokens(message), 0);
    const newest = groups[groups.length - 1];
    let newestGroup = newest;
    let newestCost = costOf(newestGroup);
    let newestToolCap = null;
    if (newestCost > availableTokens) {
      const toolMessages = newestGroup.filter((m) => m.role === 'tool' && typeof m.content === 'string');
      if (!toolMessages.length) {
        return infeasible(`最新一轮对话本身约需 ${newestCost} tokens，超过消息可用预算`, { latestTurnTokens: newestCost });
      }
      // Shrink tool results evenly while keeping every tool message paired with its call.
      let lo = 0, hi = Math.max(...toolMessages.map((m) => estimateTokens(m.content))), best = -1;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const candidate = newestGroup.map((m) => m.role === 'tool' && typeof m.content === 'string'
          ? { ...m, content: truncateTextToTokens(m.content, mid) } : m);
        if (costOf(candidate) <= availableTokens) { best = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      if (best < 16) {
        return infeasible(`最新一轮对话含 ${toolMessages.length} 条工具结果，压缩到最小后仍约需 ${costOf(newestGroup)} tokens`, { latestTurnTokens: newestCost });
      }
      newestToolCap = best;
      newestGroup = newestGroup.map((m) => m.role === 'tool' && typeof m.content === 'string'
        ? { ...m, content: truncateTextToTokens(m.content, best) } : m);
      newestCost = costOf(newestGroup);
    }

    const kept = [newestGroup];
    let used = newestCost;
    let keptMessages = newestGroup.length;
    for (let i = groups.length - 2; i >= 0; i--) {
      const group = groups[i];
      const cost = costOf(group);
      // Drop whole user turns only; never split a tool call from its tool replies.
      // The message cap is applied here, after grouping, not by slicing the flat list.
      if (keptMessages + group.length > MAX_HISTORY_MESSAGES) break;
      if (used + cost > availableTokens) break;
      kept.unshift(group);
      used += cost;
      keptMessages += group.length;
    }
    const flat = kept.flat();
    const droppedMessages = all.length - flat.length;
    const plan = {
      feasible: true,
      messages: [{ role: 'system', content: prompt }, ...flat.map(toApiMessage)],
      stats: {
        ...base,
        keptTurns: kept.length,
        droppedTurns: groups.length - kept.length,
        keptMessages: flat.length,
        droppedMessages,
        usedMessageTokens: used,
        newestToolCap,
      },
    };
    lastContextPlan = plan;
    return plan;
  }

  function updateSummary() {
    if (!config) {
      configModelEl.textContent = '读取配置…';
      summaryEl.textContent = '正在读取 API 配置';
      dot.className = 'agent-dot';
      contextMetaEl.textContent = `上下文 ${formatNumber(DEFAULT_CONTEXT_SIZE)} · 最大输出 ${formatNumber(DEFAULT_MAX_TOKENS)}（128K）`;
      return;
    }
    const configured = !!config.configured;
    configModelEl.textContent = config.model || (configured ? '已配置模型' : '未配置模型');
    if (configured) summaryEl.textContent = config.baseUrl || '已配置 API';
    else summaryEl.textContent = config.baseUrl ? '已填写地址，请补全模型名称' : '尚未配置 API，请点击下方设置';
    dot.className = `agent-dot ${configured ? 'ok' : 'warn'}`;
    const ctx = Number.isFinite(Number(config.contextSize)) ? Number(config.contextSize) : DEFAULT_CONTEXT_SIZE;
    const out = Number.isFinite(Number(config.maxTokens)) ? Number(config.maxTokens) : DEFAULT_MAX_TOKENS;
    const outText = out > 0 ? `${formatNumber(out)}${out % 1024 === 0 ? `（${out / 1024}K）` : ''}` : '0（不发送）';
    contextMetaEl.textContent = `上下文 ${formatNumber(ctx)} · 最大输出 ${outText}`;
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/agent/config', { headers: HEADERS });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      config = data;
      updateSummary();
      return config;
    } catch (error) {
      config = { ...defaultConfig(), loadError: error.message };
      updateSummary();
      summaryEl.textContent = `读取配置失败：${error.message}`;
      dot.className = 'agent-dot warn';
      return config;
    }
  }

  function readSettingsForm() {
    let headers = {};
    if (headersInput.value.trim()) {
      try { headers = JSON.parse(headersInput.value); } catch (error) { throw new Error(`额外 Headers JSON 格式错误：${error.message}`); }
      if (!isObject(headers)) throw new Error('额外 Headers 必须是 JSON 对象，例如 {"X-Test":"1"}');
    }
    const tempRaw = String(temperatureInput.value ?? '').trim();
    const temperature = Number(tempRaw);
    if (tempRaw === '' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) throw new Error('Temperature 必须是 0–2 之间的数字。');
    let extraBody = {};
    if (extraBodyInput?.value.trim()) {
      try { extraBody = JSON.parse(extraBodyInput.value); } catch (error) { throw new Error(`额外请求体参数 JSON 格式错误：${error.message}`); }
      if (!isObject(extraBody)) throw new Error('额外请求体参数必须是 JSON 对象，例如 {"top_p":0.9}');
    }
    const contextRaw = String(contextSizeInput?.value ?? '').trim();
    const contextSize = Number(contextRaw);
    if (!/^\d+$/.test(contextRaw) || !Number.isSafeInteger(contextSize) || contextSize < 1024 || contextSize > 2_000_000) {
      throw new Error('上下文大小必须是 1024–2,000,000 的整数（默认 1,000,000）。');
    }
    const maxRaw = String(maxTokensInput?.value ?? '').trim();
    const maxTokens = Number(maxRaw);
    if (!/^\d+$/.test(maxRaw) || !Number.isSafeInteger(maxTokens) || maxTokens < 0 || maxTokens > 200_000) {
      throw new Error('最大输出必须是 0–200,000 的整数（默认 131,072 = 128K；0 表示不发送）。');
    }
    const reasoning = reasoningInput?.value || '';
    if (!['', 'minimal', 'low', 'medium', 'high'].includes(reasoning)) throw new Error('思考等级无效。');
    const maxTokensField = maxTokensFieldInput?.value || 'max_tokens';
    if (!['max_tokens', 'max_completion_tokens'].includes(maxTokensField)) throw new Error('最大输出参数名无效。');
    const body = {
      baseUrl: baseInput.value.trim(),
      apiPath: pathInput.value.trim(),
      model: modelInput.value.trim(),
      temperature,
      headers,
      reasoningEffort: reasoning,
      contextSize,
      maxTokens,
      maxTokensField,
      extraBody,
      customPrompt: customPromptInput?.value || '',
      clearKey: clearKeyInput.checked,
    };
    const key = keyInput.value.trim();
    if (key) body.apiKey = key;
    return body;
  }

  async function openSettings() {
    const c = await loadConfig();
    baseInput.value = c.baseUrl || '';
    pathInput.value = c.apiPath || '';
    modelInput.value = c.model || '';
    temperatureInput.value = c.temperature ?? 0.2;
    headersInput.value = c.headers && Object.keys(c.headers).length ? JSON.stringify(c.headers, null, 2) : '';
    if (reasoningInput) reasoningInput.value = c.reasoningEffort || '';
    if (contextSizeInput) contextSizeInput.value = c.contextSize ?? DEFAULT_CONTEXT_SIZE;
    if (maxTokensInput) maxTokensInput.value = c.maxTokens ?? DEFAULT_MAX_TOKENS;
    if (maxTokensFieldInput) maxTokensFieldInput.value = c.maxTokensField || 'max_tokens';
    if (extraBodyInput) extraBodyInput.value = c.extraBody && Object.keys(c.extraBody).length ? JSON.stringify(c.extraBody, null, 2) : '';
    if (customPromptInput) customPromptInput.value = c.customPrompt || '';
    keyInput.value = '';
    keyInput.placeholder = c.hasKey ? '已保存 API Key（留空保持不变）' : '输入 API Key（本地模型可留空）';
    keyHint.textContent = c.hasKey ? '已在本机保存 API Key；页面不会读取明文。' : '尚未保存 API Key。';
    keyHint.classList.remove('warn');
    clearKeyInput.checked = false;
    testResultEl.textContent = '';
    testResultEl.className = 'agent-test-result';
    if (!dialog.open) dialog.showModal();
    baseInput.focus();
  }

  async function saveSettings(event) {
    event.preventDefault();
    settingsSave.disabled = true;
    testBtn.disabled = true;
    try {
      const body = readSettingsForm();
      const res = await fetch('/api/agent/config', {
        method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      config = data;
      updateSummary();
      dialog.close();
      setStatus('API 配置已保存');
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => { if (statusEl.textContent === 'API 配置已保存') setStatus(''); }, 2500);
    } catch (error) {
      testResultEl.className = 'agent-test-result error';
      testResultEl.textContent = `保存失败：${error.message}`;
    } finally {
      settingsSave.disabled = false;
      testBtn.disabled = false;
    }
  }

  async function testConnection() {
    testBtn.disabled = true;
    settingsSave.disabled = true;
    testResultEl.className = 'agent-test-result';
    testResultEl.textContent = '正在测试连接…';
    const started = performance.now();
    try {
      const body = readSettingsForm();
      const res = await fetch('/api/agent/test', {
        method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const ms = Math.round(performance.now() - started);
      testResultEl.className = 'agent-test-result ok';
      testResultEl.textContent = `连接成功 · ${data.model || body.model} · ${ms} ms${data.reply ? ` · 回复：${short(data.reply, 60)}` : ''}`;
    } catch (error) {
      testResultEl.className = 'agent-test-result error';
      testResultEl.textContent = `连接失败：${error.message}`;
    } finally {
      testBtn.disabled = false;
      settingsSave.disabled = false;
    }
  }

  function updateProjectLabel() {
    let label = '未打开项目';
    try {
      const info = ctx.state?.info || {};
      if (info.project) label = String(info.project);
      else if (info.readOnly) label = '只读模式';
      else if (ctx.state?.doc) label = '直接编辑模式（未打开项目）';
    } catch { /* ignore */ }
    projectLabelEl.textContent = `当前项目：${label}`;
  }

  function setStatus(text) {
    liveStatus = text || '';
    statusEl.textContent = liveStatus;
    if (liveEl) {
      const label = liveEl.querySelector('.agent-live-text');
      if (label) label.textContent = liveStatus || '正在思考…';
    }
  }

  function setPage(open) {
    pageOpen = !!open;
    page.hidden = !pageOpen;
    if (!pageOpen && historyDialog?.open) historyDialog.close();
    if (!pageOpen && skillsDialog?.open) skillsDialog.close();
    document.body.classList.toggle('agent-page-open', pageOpen);
    toggle.setAttribute('aria-expanded', String(pageOpen));
    if (pageOpen) {
      updateProjectLabel();
      if (!config) void loadConfig(); else updateSummary();
      try {
        if (location.hash !== '#agent') history.replaceState(null, '', '#agent');
      } catch { /* ignore */ }
      requestAnimationFrame(() => {
        messagesEl.scrollTop = messagesEl.scrollHeight;
        input.focus();
      });
    } else {
      try {
        if (location.hash === '#agent') history.replaceState(null, '', location.pathname + location.search);
      } catch { /* ignore */ }
    }
  }

  function autoGrowInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(170, Math.max(42, input.scrollHeight)) + 'px';
  }

  function emptyState() {
    const div = document.createElement('div');
    div.className = 'agent-welcome';
    div.innerHTML = `<div class="agent-welcome-inner">
      <span class="agent-welcome-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.7 1.8L21.5 18l-1.8.7L19 20.5l-.7-1.8L16.5 18l1.8-1.2z"/></svg></span>
      <h2>有什么可以帮你在编辑器里完成？</h2>
      <p>我可以直接操作当前项目：读取并修改关卡单位、地图与方块、过场动画、数据表、AI 设置等。所有改动只作用于当前项目，确认保存前不会写入游戏。</p>
      <div class="agent-suggestion-grid">
        <button type="button" data-agent-example="查看当前关卡单位和站位，检查是否有人站在物件或重叠位置"><strong>检查当前关卡</strong><span>查看单位、站位与重叠情况</span></button>
        <button type="button" data-agent-example="读取当前地图 0,0 到 3,3 的地块并总结地形"><strong>读取当前地图</strong><span>汇总指定坐标范围的地形</span></button>
        <button type="button" data-agent-example="列出数据表，并说明 class 表有哪些可用字段"><strong>查看数据表字段</strong><span>列出当前项目的表与字段说明</span></button>
        <button type="button" data-agent-example="列出内置的编辑器 Skills，并说明哪些与地图编辑有关"><strong>了解编辑器 Skills</strong><span>查看内置能力与使用建议</span></button>
      </div>
      <p class="agent-welcome-tip">默认简体中文回复 · 支持 Markdown / 表格 / 代码块 · Enter 发送，Shift+Enter 换行</p>
    </div>`;
    return div;
  }

  function formatToolText(value, max = 12000) {
    let text;
    if (typeof value === 'string') {
      text = value;
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === 'object') text = JSON.stringify(parsed, null, 2);
      } catch { /* keep plain text */ }
    } else {
      try { text = JSON.stringify(value, null, 2); } catch { text = String(value); }
    }
    if (text === undefined) text = String(value);
    if (text.length > max) text = `${text.slice(0, max)}\n…（已截断显示，共 ${text.length} 字符；完整内容已发送给模型）`;
    return text;
  }

  function isToolErrorContent(content) {
    if (typeof content !== 'string') return false;
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (parsed.error) return true;
        if (parsed.ok === false) return true;
      }
    } catch { /* ignore */ }
    return /^\s*\{\s*"error"/.test(content);
  }

  async function copyToClipboard(text, button, idleLabel) {
    const value = String(text ?? '');
    const fallback = () => {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      area.remove();
      if (!ok) throw new Error('copy failed');
    };
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else fallback();
      if (button) {
        const old = idleLabel || button.textContent;
        button.textContent = '已复制';
        setTimeout(() => { button.textContent = old; }, 1300);
      }
      return true;
    } catch {
      try { fallback(); if (button) button.textContent = '已复制'; return true; } catch { setStatus('复制失败'); return false; }
    }
  }

  function messageNode(message) {
    const fragment = document.createDocumentFragment();
    if (message.role === 'user') {
      const turn = document.createElement('article');
      turn.className = 'agent-turn user';
      const bubble = document.createElement('div');
      bubble.className = 'agent-user-bubble';
      bubble.textContent = typeof message.content === 'string' ? message.content : short(message.content);
      turn.append(bubble);
      fragment.append(turn);
      return fragment;
    }
    if (message.role === 'note') {
      const note = document.createElement('div');
      note.className = `agent-note${message.kind === 'error' ? ' error' : ''}`;
      note.textContent = String(message.content ?? '');
      fragment.append(note);
      return fragment;
    }
    if (message.role === 'tool') {
      const turn = document.createElement('article');
      turn.className = 'agent-turn assistant';
      const details = document.createElement('details');
      details.className = 'agent-tool';
      const summary = document.createElement('summary');
      const badge = document.createElement('span');
      badge.className = 'agent-tool-badge';
      badge.textContent = '工具结果';
      const nameEl = document.createElement('span');
      nameEl.className = 'agent-tool-name';
      nameEl.textContent = toolNames.get(message.tool_call_id) || 'tool';
      const state = document.createElement('span');
      const failed = isToolErrorContent(message.content);
      state.className = `agent-tool-state${failed ? ' error' : ''}`;
      state.textContent = failed ? '执行失败' : '返回结果';
      summary.append(badge, nameEl, state);
      details.append(summary);
      const pre = document.createElement('pre');
      pre.textContent = formatToolText(message.content);
      details.append(pre);
      turn.append(details);
      fragment.append(turn);
      return fragment;
    }
    if (message.role === 'assistant') {
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      for (const call of calls) toolNames.set(call.id, call.function?.name || 'tool');
      if (message.content || message.reasoning) {
        const turn = document.createElement('article');
        turn.className = 'agent-turn assistant';
        const card = document.createElement('div');
        card.className = 'agent-assistant-card';
        const head = document.createElement('div');
        head.className = 'agent-msg-head';
        head.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.7 1.8L21.5 18l-1.8.7L19 20.5l-.7-1.8L16.5 18l1.8-1.2z"/></svg><span>AI 助手</span>';
        if (message.content) {
          const actions = document.createElement('div');
          actions.className = 'agent-msg-actions';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.textContent = '复制回答';
          copyBtn.title = '复制这条回答的 Markdown 原文';
          copyBtn.onclick = () => { void copyToClipboard(message.content, copyBtn, '复制回答'); };
          actions.append(copyBtn);
          head.append(actions);
        }
        card.append(head);
        if (message.reasoning) {
          const details = document.createElement('details');
          details.className = 'agent-reasoning';
          const summary = document.createElement('summary');
          summary.textContent = '思考过程';
          const body = document.createElement('div');
          body.className = 'agent-md';
          body.innerHTML = renderMarkdown(message.reasoning);
          details.append(summary, body);
          card.append(details);
        }
        if (message.content) {
          const body = document.createElement('div');
          body.className = 'agent-md';
          body.innerHTML = renderMarkdown(message.content);
          card.append(body);
        }
        const bits = [];
        if (message.usage && typeof message.usage === 'object') {
          const input = Number(message.usage.prompt_tokens ?? message.usage.input_tokens);
          const output = Number(message.usage.completion_tokens ?? message.usage.output_tokens);
          if (Number.isFinite(input) || Number.isFinite(output)) {
            const parts = [];
            if (Number.isFinite(input)) parts.push(`输入 ${formatNumber(input)} tokens`);
            if (Number.isFinite(output)) parts.push(`输出 ${formatNumber(output)} tokens`);
            bits.push(parts.join(' · '));
          }
        }
        if (message.finishReason === 'length') bits.push('达到最大输出长度');
        if (bits.length) {
          const meta = document.createElement('div');
          meta.className = 'agent-msg-meta';
          meta.textContent = bits.join(' · ');
          card.append(meta);
        }
        turn.append(card);
        fragment.append(turn);
      }
      for (const call of calls) {
        const turn = document.createElement('article');
        turn.className = 'agent-turn assistant';
        const details = document.createElement('details');
        details.className = 'agent-tool';
        const summary = document.createElement('summary');
        const badge = document.createElement('span');
        badge.className = 'agent-tool-badge';
        badge.textContent = '调用工具';
        const nameEl = document.createElement('span');
        nameEl.className = 'agent-tool-name';
        nameEl.textContent = call.function?.name || 'tool';
        const state = document.createElement('span');
        state.className = 'agent-tool-state';
        state.textContent = '查看参数';
        summary.append(badge, nameEl, state);
        details.append(summary);
        const pre = document.createElement('pre');
        pre.textContent = formatToolText(call.function?.arguments || '{}', 4000);
        details.append(pre);
        turn.append(details);
        fragment.append(turn);
      }
    }
    return fragment;
  }

  function syncLiveIndicator() {
    if (!busy) {
      if (liveEl) { liveEl.remove(); liveEl = null; }
      return;
    }
    if (!liveEl) {
      liveEl = document.createElement('div');
      liveEl.className = 'agent-live';
      liveEl.innerHTML = '<span class="agent-live-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="agent-live-text"></span>';
    }
    const label = liveEl.querySelector('.agent-live-text');
    if (label) label.textContent = liveStatus || '正在思考…';
    messagesEl.append(liveEl);
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function renderAll() {
    messagesEl.replaceChildren();
    toolNames.clear();
    renderedCount = 0;
    liveEl = null;
    if (!messages.length) messagesEl.append(emptyState());
    for (const message of messages) messagesEl.append(messageNode(message));
    renderedCount = messages.length;
    syncLiveIndicator();
    updateChatActions();
    scrollToBottom();
  }

  function appendPendingMessages() {
    const welcome = messagesEl.querySelector('.agent-welcome');
    if (welcome) welcome.remove();
    if (messages.length) {
      const fragment = document.createDocumentFragment();
      for (let i = renderedCount; i < messages.length; i++) fragment.append(messageNode(messages[i]));
      if (fragment.childNodes.length) messagesEl.append(fragment);
      renderedCount = messages.length;
    }
    syncLiveIndicator();
    updateChatActions();
    scrollToBottom();
  }

  function setBusy(value) {
    busy = value;
    sendBtn.disabled = value;
    input.disabled = value;
    stopBtn.hidden = !value;
    if (newChatBtn) newChatBtn.disabled = value;
    if (historyList) for (const button of historyList.querySelectorAll('button')) button.disabled = value;
    updateChatActions();
    if (value) {
      stopBtn.disabled = false;
      stopBtn.textContent = '停止';
    } else {
      stopping = false;
      abortController = null;
      setStatus('');
    }
  }

  async function executeTool(name, args) {
    const tool = toolDefs.find((item) => item.name === name);
    if (!tool) throw new Error(`Unknown tool: ${name}`);
    if (!isObject(args)) throw new Error('Tool arguments must be a JSON object.');
    try {
      const result = await tool.run(args);
      return result === undefined ? { ok: true } : result;
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  async function runAgent(text) {
    if (busy) return;
    const prompt = String(text ?? '').trim();
    if (!prompt) return;
    if (!config?.configured) {
      setStatus('请先配置 AI 助手 API');
      await openSettings();
      return;
    }
    messages.push({ role: 'user', content: prompt });
    persistMessages();
    input.value = '';
    input.style.height = '';
    setBusy(true);
    setStatus('正在等待模型响应…');
    appendPendingMessages();
    let steps = 0;
    let reloadAfterRun = false;
    try {
      while (steps < MAX_TOOL_STEPS) {
        if (stopping) break;
        steps++;
        const waitLabel = steps === 1 ? '正在等待模型响应' : '正在继续处理工具结果';
        setStatus(`${waitLabel}…`);
        const requestPlan = buildRequest();
        if (!requestPlan.feasible) throw new Error(requestPlan.error);
        abortController = new AbortController();
        const waitStarted = Date.now();
        const waitTimer = setInterval(() => {
          if (!busy || stopping) return;
          setStatus(`${waitLabel}… 已等待 ${Math.floor((Date.now() - waitStarted) / 1000)} 秒`);
        }, 1000);
        let response;
        try {
          response = await fetch('/api/agent/complete', {
            method: 'POST',
            headers: { ...HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify({ messages: requestPlan.messages, tools: toolSchemaList }),
            signal: abortController.signal,
          });
        } catch (error) {
          if (stopping || error.name === 'AbortError') break;
          throw new Error(`无法连接本地 Agent 服务：${error.message}`);
        } finally {
          clearInterval(waitTimer);
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Agent API HTTP ${response.status}`);
        const message = data.message;
        const hasContent = typeof message?.content === 'string' && message.content.length > 0;
        const hasReasoning = typeof message?.reasoning === 'string' && message.reasoning.trim().length > 0;
        const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
        if (!message || (!hasContent && !hasReasoning && !calls.length)) {
          throw new Error('模型返回了空响应。');
        }
        if (!hasContent && !calls.length && hasReasoning) {
          throw new Error('模型只返回了思考过程，没有给出最终回答或工具调用。请重试，或在“API 设置”中降低“思考等级”/更换模型。');
        }
        const assistant = { role: 'assistant', content: typeof message.content === 'string' ? message.content : '' };
        if (hasReasoning) assistant.reasoning = message.reasoning;
        if (calls.length) assistant.tool_calls = calls;
        if (data.usage && typeof data.usage === 'object') assistant.usage = data.usage;
        if (data.finish_reason) assistant.finishReason = String(data.finish_reason);
        messages.push(assistant);
        persistMessages();
        appendPendingMessages();
        if (data.fallback && Number.isFinite(Number(data.fallback.maxTokens))) {
          messages.push({
            role: 'note',
            content: `上游连接中断，已自动将本次请求的最大输出从 ${formatNumber(data.fallback.originalMaxTokens)} 降到 ${formatNumber(data.fallback.maxTokens)} tokens 后重试成功。`,
          });
          appendPendingMessages();
        }
        if (!assistant.tool_calls?.length) {
          if (assistant.finishReason === 'length') {
            messages.push({ role: 'note', content: '模型输出达到最大输出长度（finish_reason=length），回答可能尚未写完。可以发送“继续”让模型接着输出。' });
            appendPendingMessages();
          }
          break;
        }
        for (const call of assistant.tool_calls) {
          const toolName = call.function?.name || 'tool';
          if (reloadAfterRun) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: '项目已切换，页面即将重新加载，此工具未执行。' }) });
            persistMessages();
            appendPendingMessages();
            continue;
          }
          if (stopping) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: '已由用户停止，未执行此工具。' }) });
            persistMessages();
            appendPendingMessages();
            continue;
          }
          let args = {};
          let argsError = null;
          try {
            const raw = call.function?.arguments;
            args = raw ? JSON.parse(raw) : {};
            if (!isObject(args)) argsError = '工具参数必须是 JSON 对象';
          } catch (error) {
            argsError = `工具参数 JSON 解析失败：${error.message}`;
          }
          let result;
          if (argsError) result = { error: argsError };
          else {
            setStatus(`正在执行工具：${toolName}…`);
            try { result = await executeTool(toolName, args); }
            catch (error) { result = { error: error.message || String(error) }; }
          }
          if (result && !result.error && result.reloadRequired === true) reloadAfterRun = true;
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result ?? { ok: true }) });
          persistMessages();
          appendPendingMessages();
        }
        if (reloadAfterRun) break;
      }
      if (steps >= MAX_TOOL_STEPS && !stopping && !reloadAfterRun) {
        messages.push({ role: 'note', content: `已达到最多 ${MAX_TOOL_STEPS} 轮工具调用，本轮自动停止。` });
        appendPendingMessages();
      }
      if (stopping && !reloadAfterRun) {
        messages.push({ role: 'note', content: '（已由用户停止）' });
        appendPendingMessages();
      }
    } catch (error) {
      if (!stopping) {
        messages.push({ role: 'note', kind: 'error', content: `请求失败：${error.message || String(error)}` });
        appendPendingMessages();
      }
    } finally {
      setBusy(false);
      syncLiveIndicator();
      persistMessages();
      if (reloadAfterRun) {
        messages.push({ role: 'note', content: '项目已切换，编辑器页面即将重新加载；刷新后请继续发送下一条指令。' });
        appendPendingMessages();
        setStatus('项目已切换，正在重新加载…');
        setTimeout(() => location.reload(), 900);
      }
    }
  }

  function formatChatTime(value) {
    const text = String(value || '');
    const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(text);
    return match ? `${match[2]}-${match[3]} ${match[4]}:${match[5]}` : text.slice(0, 16);
  }

  function fillHistoryList(list) {
    list.replaceChildren();
    if (!chats.length) {
      const empty = document.createElement('div');
      empty.className = 'agent-history-empty';
      empty.textContent = '暂无历史对话';
      list.append(empty);
      return;
    }
    for (const chat of chats) {
      const item = document.createElement('div');
      item.className = `agent-history-item${chat.id === currentChatId ? ' active' : ''}`;
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'agent-history-open';
      open.disabled = busy;
      open.title = chat.title || '新对话';
      const title = document.createElement('strong');
      title.textContent = chat.title || '新对话';
      const meta = document.createElement('small');
      const count = Number(chat.messageCount) || 0;
      meta.textContent = `${formatChatTime(chat.updatedAt)}${count ? ` · ${count} 条` : ''}`;
      open.append(title, meta);
      open.onclick = () => {
        if (busy) return;
        if (historyDialog?.open) historyDialog.close();
        if (chat.id === currentChatId) { if (pageOpen) input.focus(); return; }
        void loadChat(chat.id);
      };
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'agent-history-delete';
      del.disabled = busy;
      del.title = '删除这条对话';
      del.setAttribute('aria-label', `删除对话：${chat.title || '新对话'}`);
      del.textContent = '×';
      del.onclick = (event) => { event.stopPropagation(); void deleteChat(chat.id, true); };
      item.append(open, del);
      list.append(item);
    }
  }

  function renderHistoryList() {
    if (historyList) fillHistoryList(historyList);
    if (mobileHistoryList) fillHistoryList(mobileHistoryList);
    updateChatActions();
  }

  function renderGuideDialog() {
    if (skillsList && !skillsList.childElementCount) {
      for (const skill of Object.values(EDITOR_SKILLS)) {
        const details = document.createElement('details');
        details.className = 'agent-skill-item';
        const summary = document.createElement('summary');
        summary.textContent = skill.title;
        const content = document.createElement('div');
        content.className = 'agent-skill-content';
        content.textContent = skill.content;
        details.append(summary, content);
        skillsList.append(details);
      }
    }
    if (toolsList && !toolsList.childElementCount) {
      for (const tool of toolDefs) {
        const details = document.createElement('details');
        details.className = 'agent-tool-item';
        const summary = document.createElement('summary');
        const name = document.createElement('code');
        name.textContent = tool.name;
        summary.append(name);
        const desc = document.createElement('div');
        desc.className = 'agent-tool-desc';
        const params = tool.parameters?.properties ? Object.keys(tool.parameters.properties) : [];
        desc.textContent = `${tool.description || ''}${params.length ? `\n参数：${params.join(', ')}` : ''}`;
        details.append(summary, desc);
        toolsList.append(details);
      }
    }
  }

  function updateChatActions() {
    if (clearBtn) clearBtn.disabled = busy || (!messages.length && !currentChatId);
  }

  function startBlankChat({ focus = true } = {}) {
    messages = [];
    currentChatId = null;
    currentChatTitle = '新对话';
    chatCreatedAt = '';
    renderedCount = 0;
    toolNames.clear();
    liveEl = null;
    setStatus('');
    try { localStorage.removeItem(ACTIVE_CHAT_KEY); } catch { /* ignore */ }
    renderAll();
    renderHistoryList();
    if (focus && pageOpen) input.focus();
  }

  function newConversation() {
    if (busy) { setStatus('请先停止当前请求，再新建对话。'); return; }
    if (!messages.length && !currentChatId) { if (pageOpen) input.focus(); return; }
    if (messages.length) persistMessages();
    startBlankChat({ focus: true });
  }

  async function loadChat(id, { quiet = false } = {}) {
    if (busy) return;
    try {
      const chat = await apiGetChat(id);
      if (!chat || !Array.isArray(chat.messages)) throw new Error('对话记录格式无效。');
      messages = chat.messages.filter((m) => m && typeof m.role === 'string' && ['user', 'assistant', 'tool', 'note'].includes(m.role) && typeof m.content === 'string');
      currentChatId = chat.id;
      currentChatTitle = chat.title || deriveChatTitle(messages);
      chatCreatedAt = chat.createdAt || '';
      if (repairHistory(messages)) persistMessages();
      try { localStorage.setItem(ACTIVE_CHAT_KEY, currentChatId); } catch { /* ignore */ }
      renderedCount = 0;
      toolNames.clear();
      liveEl = null;
      renderAll();
      renderHistoryList();
      if (!quiet && pageOpen) input.focus();
    } catch (error) {
      if (/不存在|not found/i.test(error.message || '')) {
        chats = chats.filter((chat) => chat.id !== id);
        if (currentChatId === id) startBlankChat({ focus: false });
        else renderHistoryList();
      }
      setStatus(`读取历史对话失败：${error.message}`);
      console.error(error);
    }
  }

  async function loadChatHistory() {
    if (historyLoaded) return;
    try {
      chats = await apiListChats();
      historyLoaded = true;
      if (legacyMessages.length) {
        const restored = legacyMessages;
        legacyMessages = [];
        try { sessionStorage.removeItem(MESSAGES_KEY); } catch { /* ignore */ }
        if (restored.length) {
          messages = restored;
          repairHistory(messages);
          currentChatId = null;
          currentChatTitle = '新对话';
          chatCreatedAt = '';
          ensureChatIdentity();
          renderAll();
          renderHistoryList();
          persistMessages();
          return;
        }
      }
      if (!chats.length) {
        renderAll();
        renderHistoryList();
        return;
      }
      let activeId = '';
      try { activeId = localStorage.getItem(ACTIVE_CHAT_KEY) || ''; } catch { /* ignore */ }
      const target = chats.find((chat) => chat.id === activeId) || chats[0];
      await loadChat(target.id, { quiet: true });
      renderHistoryList();
    } catch (error) {
      historyLoaded = false;
      console.warn('Agent chat history load failed:', error);
      if (legacyMessages.length) {
        messages = legacyMessages;
        legacyMessages = [];
        try { sessionStorage.removeItem(MESSAGES_KEY); } catch { /* ignore */ }
        repairHistory(messages);
        ensureChatIdentity();
        renderAll();
        renderHistoryList();
        persistMessages();
      } else {
        renderHistoryList();
      }
    }
  }

  async function deleteChat(id, ask = true) {
    if (busy) return;
    const chat = chats.find((row) => row.id === id);
    if (ask && !confirm(`删除历史对话“${chat?.title || '新对话'}”？此操作不能撤销。`)) return;
    deletedChats.add(id);
    if (savePending?.id === id) savePending = null;
    try {
      await apiDeleteChat(id);
      chats = chats.filter((row) => row.id !== id);
      if (currentChatId === id) startBlankChat({ focus: true });
      else { renderHistoryList(); updateChatActions(); }
    } catch (error) {
      deletedChats.delete(id);
      setStatus(`删除对话失败：${error.message}`);
      console.error(error);
    }
  }

  function deleteCurrentConversation() {
    if (busy) return;
    if (!messages.length && !currentChatId) { if (pageOpen) input.focus(); return; }
    if (currentChatId) {
      void deleteChat(currentChatId, true);
    } else if (confirm('删除当前对话及其历史记录？此操作不能撤销。')) {
      startBlankChat({ focus: true });
    }
  }

  toggle.onclick = () => setPage(true);
  closeBtn.onclick = () => setPage(false);
  newChatBtn.onclick = newConversation;
  if (mobileHistoryBtn && historyDialog) {
    mobileHistoryBtn.onclick = () => {
      renderHistoryList();
      if (!historyDialog.open) historyDialog.showModal();
    };
  }
  if (mobileSettingsBtn) mobileSettingsBtn.onclick = () => void openSettings();
  if (skillsBtn && skillsDialog) {
    skillsBtn.onclick = () => {
      renderGuideDialog();
      if (!skillsDialog.open) skillsDialog.showModal();
    };
  }
  settingsBtn.onclick = () => void openSettings();
  settingsCancel.onclick = () => dialog.close();
  settingsForm.onsubmit = saveSettings;
  testBtn.onclick = () => void testConnection();
  clearBtn.onclick = deleteCurrentConversation;
  stopBtn.onclick = () => {
    if (!busy) return;
    stopping = true;
    stopBtn.disabled = true;
    stopBtn.textContent = '停止中…';
    abortController?.abort();
    setStatus('正在停止…');
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    void runAgent(text);
  };
  input.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const text = input.value.trim();
      if (text && !busy) void runAgent(text);
    }
  };
  input.oninput = autoGrowInput;

  page.addEventListener('click', (event) => {
    const example = event.target.closest?.('[data-agent-example]');
    if (example && page.contains(example)) {
      input.value = example.dataset.agentExample || '';
      autoGrowInput();
      input.focus();
      return;
    }
    const copyCode = event.target.closest?.('[data-agent-copy-code]');
    if (copyCode) {
      const code = copyCode.closest('.agent-code')?.querySelector('pre code');
      if (code) void copyToClipboard(code.textContent, copyCode, '复制');
    }
  });

  window.addEventListener('hashchange', () => {
    const shouldOpen = location.hash === '#agent';
    if (shouldOpen !== pageOpen) setPage(shouldOpen);
  });

  renderAll();
  renderHistoryList();
  void loadConfig();
  void loadChatHistory();
  if (location.hash === '#agent') setPage(true);

  return {
    open: () => setPage(true),
    close: () => setPage(false),
    isOpen: () => pageOpen,
    openSettings,
    testConnection,
    tools: toolDefs.map((tool) => tool.name),
    executeTool: (name, args) => executeTool(name, args),
    getContextPlan: () => lastContextPlan,
    getMessages: () => messages,
    getChats: () => chats,
    getCurrentChatId: () => currentChatId,
    run: (text) => runAgent(String(text)),
    reloadConfig: loadConfig,
  };
}
