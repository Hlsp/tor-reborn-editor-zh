// Spell sets and skill sets (Classes & items). Each class names one spell set
// (class +0x51) and one skill set (+0x53): column numbers in two usability
// tables of battle_data_release.dat, a byte per set:
//   spells: entry 51, a row per spell group (a spell's +0x90 names its row),
//           64 bytes: 0 or 0xFF = unavailable, n = auto-loadout level threshold;
//   skills: entry 25 (the skill table itself), bytes 0x10-0x4F: 0xFF = can't
//           use, 0 = may use if known, n = learns at level n.
// 31 spell sets and 59 skill sets are named (tactics-ogre-tool); the rest are
// unused columns, so a new set is a copy of one into a free column.

import { isXlce, parseXlce, view } from '../lib/pakd.js';
import { attachHelp } from './fieldhelp.js';
import { isSpell } from '../game/tables.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cloneCanvas = (source) => {
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext('2d').drawImage(source, 0, 0);
  copy.style.cssText = source.style.cssText;
  return copy;
};
const NONE = 0xFF;
const SETS = 64;
const SPEC = {
  effect: { entry: 51, rowSize: 64, column: 0, classField: 0x51, title: '法术组', what: '法术', level: '自动配置等级' },
  skill: { entry: 25, rowSize: 102, column: 0x10, classField: 0x53, title: '技能组', what: '技能', level: '学习等级' },
};

export class SetEditor {
  constructor(ed, which) {
    this.ed = ed; // DataEditor
    this.which = which;
    this.spec = SPEC[which];
    const e = ed.dat.pakd.entries[this.spec.entry];
    if (!e || !isXlce(e.data)) throw new Error(`${which} sets: table not found where expected`);
    this.table = parseXlce(e.data);
    if (![this.spec.rowSize, this.spec.rowSize + SETS].includes(this.table.rowSize)) {
      throw new Error(`${which} sets: unsupported table width`);
    }
    this.labels = ed.setNames?.[which] ?? [];
    this.filterText = '';
    this.usableOnly = false;
    this.rowNames = this.readRowNames();
    this.installedExpanded = this.table.rowSize !== this.spec.rowSize ? this.readInstalledSets() : null;
  }

  get expanded() {
    return this.installedExpanded ?? this.ed.menuMods?.[this.expandedKey] ?? [];
  }

  get expandedKey() { return this.which === 'effect' ? 'spellSets' : 'skillSets'; }

  get expandedSlots() {
    return this.ed.menuMods?.saved?.[this.which === 'effect' ? 'spellSetSlots' : 'skillSetSlots'];
  }

  get expandedEnabled() {
    const mods = this.ed.menuMods;
    return !this.installedExpanded && !!(mods?.info.project && mods.value.modPreparation && this.expandedSlots);
  }

  readInstalledSets() {
    const result = [];
    const classes = this.ed.tables.class;
    for (let i = 0; i < SETS; i++) {
      const id = SETS + i, column = this.spec.rowSize + i;
      const assigned = [];
      for (let c = 1; c < classes.count; c++) {
        if (classes.row(c)[this.spec.classField] === column - this.spec.column) assigned.push(c);
      }
      const levels = Array.from({length: this.table.count}, (_, r) => this.table.row(r)[column]);
      if (assigned.length || levels.some(v => v !== NONE)) {
        result.push({id, name: `${this.spec.title} ${id}`, classes: assigned, levels});
      }
    }
    return result;
  }

  expandedSet(id) { return this.expanded.find(row => row.id === id); }

  hasSet(id) { return Number.isInteger(id) && id >= 0 && (id < SETS || !!this.expandedSet(id)); }

  groupFor(c) {
    const custom = (this.installedExpanded || this.expandedEnabled) && this.expanded.find(row => row.classes.includes(c));
    return custom ? custom.id : this.ed.tables.class.row(c)[this.spec.classField];
  }

  assign(c, s) {
    const custom = this.expandedSet(s);
    if (this.installedExpanded || this.ed.ctx.readOnly?.() || !this.hasSet(s) || !Number.isInteger(c) || c < 0 ||
        c >= this.ed.tables.class.count || (custom && (!this.expandedEnabled || c === 0))) return false;
    if (this.expandedEnabled) {
      for (const row of this.expanded) row.classes = row.classes.filter(id => id !== c);
    }
    if (custom) {
      custom.classes.push(c);
      custom.classes.sort((a, b) => a - b);
    } else {
      this.ed.tables.class.row(c)[this.spec.classField] = s;
    }
    return true;
  }

  nextExpanded() {
    if (!this.expandedEnabled) return null;
    const {first, limit} = this.expandedSlots;
    for (let id = first; id < limit; id++) if (!this.expandedSet(id)) return id;
    return null;
  }

  copyExpanded(source) {
    const id = this.nextExpanded();
    if (id === null || this.ed.ctx.readOnly?.()) return null;
    this.expanded.push({id, name: `${this.spec.title} ${id}`, classes: [],
      levels: Array.from({length: this.table.count}, (_, r) => this.value(r, source))});
    this.expanded.sort((a, b) => a.id - b.id);
    return id;
  }

  /** Names for the table's rows: the spells that use the row, or the skill's name. */
  readRowNames() {
    const names = Array.from({ length: this.table.count }, () => []);
    if (this.which === 'effect') {
      const fx = this.ed.tables.effect;
      for (let i = 0; i < fx.count; i++) {
        const row = fx.row(i);
        if (!isSpell(row)) continue;
        const r = view(row).getUint16(0x90, true);
        const name = this.ed.name('effect', i);
        if (r && r < names.length && name && !names[r].some(entry => entry.name === name)) {
          names[r].push({ id: i, name });
        }
      }
    } else {
      for (let r = 0; r < this.table.count; r++) {
        const name = this.ed.name('skill', r);
        if (name) names[r].push({ id: r, name });
      }
    }
    return names;
  }

  value(r, s) {
    if (s >= SETS) return this.expandedSet(s)?.levels[r] ?? NONE;
    return this.table.row(r)[this.spec.column + s];
  }

  originalValue(r, s) {
    if (this.installedExpanded) return this.value(r, s);
    if (s >= SETS) {
      const saved = this.which === 'effect' ? this.ed.menuMods.savedSpellSets : this.ed.menuMods.savedSkillSets;
      return saved.find(row => row.id === s)?.levels[r] ?? NONE;
    }
    const o = this.ed.originalEntries[this.spec.entry].offset;
    return this.ed.original[o + 16 + r * this.spec.rowSize + this.spec.column + s];
  }

  setValue(r, s, v) {
    if (this.installedExpanded) return false;
    if (this.ed.ctx.readOnly?.()) { this.ed.ctx.toast('Read-only mode: start the server without --readonly to edit.', true); return false; }
    if (s >= SETS) {
      const row = this.expandedSet(s);
      if (!row || !this.expandedEnabled) return false;
      while (row.levels.length <= r) row.levels.push(NONE);
      row.levels[r] = v;
      return true;
    }
    this.table.row(r)[this.spec.column + s] = v;
    return true;
  }

  /** A class's name, with its number when other classes share it (the Knight Commanders). */
  className(c) {
    const name = this.ed.name('class', c);
    const t = this.ed.tables.class;
    let same = 0;
    for (let i = 0; i < t.count && same < 2; i++) if (this.ed.name('class', i) === name) same++;
    return same > 1 ? `${name} #${c}` : name;
  }

  label(s) {
    if (s >= SETS) return this.expandedSet(s)?.name ?? `${this.spec.title} ${s}`;
    const l = this.labels[s];
    return l && l !== '<not used>' ? l : `未使用组合 ${s}`;
  }

  /** Named classes whose set is s. */
  classesUsing(s) {
    if (s >= SETS) return this.expandedSet(s)?.classes ?? [];
    const c = this.ed.tables.class;
    const out = [];
    for (let i = 0; i < c.count; i++) if (this.groupFor(i) === s && this.ed.name('class', i)) out.push(i);
    return out;
  }

  allows(value) {
    return value !== NONE && (this.which === 'skill' || value !== 0);
  }

  usable(s) {
    let n = 0;
    for (let r = 1; r < this.table.count; r++) if (this.rowNames[r]?.length && this.allows(this.value(r, s))) n++;
    return n;
  }

  columnChanged(s) {
    for (let r = 0; r < this.table.count; r++) if (this.value(r, s) !== this.originalValue(r, s)) return true;
    return false;
  }

  /** A column no class uses and nothing is usable in (as loaded and now): free for a new set. */
  freeSet() {
    const classes = this.ed.tables.class;
    const used = new Set();
    for (let c = 0; c < classes.count; c++) if (this.ed.name('class', c)) used.add(classes.row(c)[this.spec.classField]);
    for (let s = 1; s < SETS - 1; s++) {
      if (this.labels[s] && this.labels[s] !== '<not used>') continue;
      if (used.has(s)) continue;
      let empty = true;
      for (let r = 0; r < this.table.count && empty; r++) empty = this.value(r, s) === NONE && this.originalValue(r, s) === NONE;
      if (empty) return s;
    }
    return null;
  }

  first() {
    const s = this.labels.findIndex((l, k) => k > 0 && l && l !== '<not used>');
    return s < 0 ? 0 : s;
  }

  valueLabel(v) {
    if (v === NONE) return '不可使用';
    if (v === 0) return this.which === 'skill' ? '已知则可用' : '不可使用（0）';
    return `${this.spec.level} ${v}`;
  }

  /** Up to four representative spell/skill IDs for the list thumbnail. */
  previewIds(s) {
    const usable = [], any = [];
    for (let r = 1; r < this.table.count; r++) {
      const entries = this.rowNames[r];
      if (!entries?.length) continue;
      if (any.length < 4) any.push(entries[0].id);
      if (this.allows(this.value(r, s)) && usable.length < 4) usable.push(entries[0].id);
    }
    return usable.length ? usable : any;
  }

  fillSetThumb(button, s) {
    const holder = button.querySelector('.thumb');
    if (!holder) return;
    const ids = this.previewIds(s);
    if (!ids.length) { holder.classList.add('empty'); holder.textContent = '·'; return; }
    const lang = this.ed.ctx.lang?.() ?? 'en-us';
    for (const id of ids) {
      const key = `${lang}:${this.which}:${id}`;
      const pending = this.ed.thumbs?.get(key) ?? this.ed.picture(this.which, id, false);
      this.ed.thumbs?.set(key, pending);
      pending.then(canvas => {
        if (!canvas || !holder.isConnected) return;
        holder.append(cloneCanvas(canvas));
      }).catch(() => {});
    }
  }

  renderList(list, selected, filter, onSelect) {
    this.rowNames = this.readRowNames();
    const q = filter.trim().toLowerCase();
    list.innerHTML = '';
    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            this.fillSetThumb(entry.target, Number(entry.target.dataset.index));
          }
        }, { root: list, rootMargin: '160px 0px' })
      : null;
    for (const s of [...Array.from({length: SETS}, (_, i) => i), ...this.expanded.map(row => row.id)]) {
      const classes = this.classesUsing(s);
      const usable = this.usable(s);
      const label = this.label(s);
      const names = classes.map((c) => this.className(c));
      if (q && !label.toLowerCase().includes(q) && !names.some((n) => n.toLowerCase().includes(q)) && String(s) !== q) continue;
      const b = document.createElement('button');
      b.className = `data-item set-list-item${s === selected ? ' active' : ''}`;
      b.dataset.index = String(s);
      const free = !classes.length && !usable;
      b.innerHTML = `<span class="thumb set-mosaic" aria-hidden="true"></span><span class="data-name">${esc(label)}${free ? ' <span class="muted">（空闲）</span>' : ''}${this.columnChanged(s) ? ' <span class="dirty">●</span>' : ''}</span><span class="picker-id">${usable}</span>`;
      b.title = `${usable} 个${this.spec.what}可用${names.length ? ` · 使用职业：${names.join('、')}` : ''}`;
      b.onclick = () => onSelect(s);
      list.append(b);
      if (observer) observer.observe(b); else this.fillSetThumb(b, s);
    }
    if (this.listObserver) this.listObserver.disconnect();
    this.listObserver = observer;
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  renderDetail(detail, s, onChange) {
    if (!this.hasSet(s)) s = this.first();
    this.rowNames = this.readRowNames();
    const custom = this.expandedSet(s);
    const locked = !!this.installedExpanded || (!!custom && !this.expandedEnabled);
    const classes = this.classesUsing(s);
    const allClasses = [];
    for (let i = custom ? 1 : 0; i < this.ed.tables.class.count; i++) if (this.ed.name('class', i)) allClasses.push(i);
    const free = this.freeSet();
    const levelLimit = this.ed.menuMods?.value.levelCap99 ? 99 : 50;
    const levels = [NONE, ...(this.which === 'skill' ? [0] : []), ...Array.from({ length: levelLimit }, (_, k) => k + 1)];
    const options = (v) => levels.map((x) => `<option value="${x}" ${x === v ? 'selected' : ''}>${esc(this.valueLabel(x))}</option>`).join('')
      + (levels.includes(v) ? '' : `<option value="${v}" selected>${esc(this.valueLabel(v))}</option>`);
    detail.innerHTML = `
      <div class="data-head"><div>
        <h1>${esc(this.label(s))}</h1>
        <div class="meta">${this.spec.title} #${s} · ${this.usable(s)} 个${this.spec.what}可用 · 职业字段 +0x${this.spec.classField.toString(16)}</div>
        <p class="set-classes">使用职业：${classes.length ? classes.map((c) => `<b>${esc(this.className(c))}</b>`).join('、') : '<span class="muted">无</span>'}</p>
        <div class="data-actions">
          <label class="field"><span class="field-label">把此组合分配给职业</span>
            <select class="set-class" ${locked ? 'disabled' : ''}>${allClasses.map((c) => `<option value="${c}">${esc(this.className(c))}（当前：${esc(this.label(this.groupFor(c)))}）</option>`).join('')}</select></label>
          <button class="ghost set-assign" ${locked ? 'disabled' : ''}>应用此组合</button>
          <button class="ghost set-copy" ${this.installedExpanded || free === null ? 'disabled' : `title="将此组合复制到空闲组合 ${free}"`}>以此组合新建</button>
          ${this.expandedEnabled ? `<button class="ghost set-expand" ${this.nextExpanded() === null ? 'disabled' : ''}>以此组合新建扩展组合</button>` : ''}
          <button class="ghost set-revert" ${!locked && this.columnChanged(s) ? '' : 'disabled'}>还原此组合</button>
        </div>
        ${custom ? `<div class="data-actions"><label class="field">组合名称 <input class="set-name-edit" value="${esc(custom.name)}" maxlength="80" ${locked ? 'disabled' : ''}></label>
          <button class="ghost set-delete" ${locked ? 'disabled' : ''}>移除此扩展组合</button></div>
          ${this.installedExpanded ? '' : `<p class="hint">${locked ? '请启用“模组准备”后再编辑和使用此扩展组合。' : `移除此组合或关闭“模组准备”后，各职业会恢复原本的${this.spec.title}。`}</p>`}` : ''}
        ${this.installedExpanded ? '<p class="hint">请打开创建这些权限的项目进行编辑。</p>' : ''}
        <div class="data-actions">
          <input class="set-filter" type="search" placeholder="查找${this.which === 'effect' ? '法术' : '技能'}…" value="${esc(this.filterText)}">
          <label class="toggle"><input class="set-usable" type="checkbox" ${this.usableOnly ? 'checked' : ''}> 仅显示可用项</label>
        </div>
        <p class="hint">${this.which === 'effect'
    ? '这些等级决定法术何时可作为自动配置的候选（包括填充敌方空法术栏位）。每一行代表一个法术组，可同时影响多个法术。'
    : '决定拥有此技能组的职业可以使用或学习哪些技能，以及学习等级。'} 组合名称来自游戏内使用该组合的职业；新建组合在分配给职业前没有名称。</p>
      </div></div>
      <div class="set-rows"></div>`;
    const rows = detail.querySelector('.set-rows');
    attachHelp(detail.querySelector('.set-class'), '选择“应用此组合”要分配到的职业。分配只影响该职业的单位，不会复制组合或增加可装备栏位。');
    attachHelp(detail.querySelector('.set-assign'), '把所选职业分配到此共享权限组合；修改组合内容会影响所有使用它的职业。');
    attachHelp(detail.querySelector('.set-copy'), free === null ? '未找到空闲组合；包含数据的未分配组合不会自动视为空闲。' : '将此组合复制到空闲组合，以便独立编辑；之后可用“应用此组合”分配给职业。');
    attachHelp(detail.querySelector('.set-revert'), '把此组合的可用权限与等级还原为载入时的基准值；所有使用此组合的职业都会受到影响。');
    attachHelp(detail.querySelector('.set-usable'), '仅显示当前组合允许的条目；这是显示筛选，不会修改权限。');
    const draw = () => {
      const q = this.filterText.trim().toLowerCase();
      const html = [];
      for (let r = 1; r < this.table.count; r++) {
        const entries = this.rowNames[r];
        if (!entries?.length) continue;
        const v = this.value(r, s);
        if (this.usableOnly && !this.allows(v)) continue;
        const visible = q ? entries.filter(entry => entry.name.toLowerCase().includes(q)) : entries;
        if (!visible.length) continue;
        const changed = v !== this.originalValue(r, s) ? '<span class="changed">●</span>' : '';
        html.push(`<label class="set-row"><span class="set-name">${visible.map(entry =>
          `<span class="set-entry"><span class="thumb" data-art="${entry.id}"></span>${esc(entry.name)}</span>`).join('')}${changed}</span><select data-row="${r}" ${locked ? 'disabled' : ''}>${options(v)}</select></label>`);
      }
      rows.innerHTML = html.join('') || '<p class="muted">没有匹配项。</p>';
      const slots = [...rows.querySelectorAll('[data-art]')];
      const load = slot => {
        if (slot.dataset.loading) return;
        slot.dataset.loading = '1';
        const kind = this.which, id = Number(slot.dataset.art), lang = this.ed.ctx.lang?.() ?? 'en-us';
        const key = `${lang}:${kind}:${id}`;
        const pending = this.ed.thumbs?.get(key) ?? this.ed.picture(kind, id, false);
        this.ed.thumbs?.set(key, pending);
        pending.then(canvas => { if (canvas && slot.isConnected) slot.append(cloneCanvas(canvas)); }).catch(() => {});
      };
      this.detailObserver?.disconnect();
      if (typeof IntersectionObserver === 'function') {
        this.detailObserver = new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            this.detailObserver.unobserve(entry.target);
            load(entry.target);
          }
        }, { rootMargin: '240px 0px' });
        for (const slot of slots) this.detailObserver.observe(slot);
      } else for (const slot of slots) load(slot);
      for (const sel of rows.querySelectorAll('select')) {
        const help = this.which === 'skill'
          ? '设置使用此组合的职业是否可以学习/使用该技能以及学习等级。“不可使用”会禁止该技能；“已知则可用”不会通过等级解锁直接授予技能。技能限制组与已装备栏位上限仍然生效。'
          : '设置自动法术配置的最低等级；同一数值也控制该法术组的职业权限。“不可使用”会禁止整个法术组；共享同一组的法术使用相同设置。';
        attachHelp(sel, help);
        attachHelp(sel.closest('.set-row'), help);
        sel.onchange = () => {
          const r = Number(sel.dataset.row);
          if (!this.setValue(r, s, Number(sel.value))) { sel.value = String(this.value(r, s)); return; }
          onChange();
        };
      }
    };
    draw();
    detail.querySelector('.set-filter').oninput = (e) => { this.filterText = e.target.value; draw(); };
    detail.querySelector('.set-usable').onchange = (e) => { this.usableOnly = e.target.checked; draw(); };
    detail.querySelector('.set-assign').onclick = () => {
      if (this.ed.ctx.readOnly?.()) { this.ed.ctx.toast('Read-only mode: start the server without --readonly to edit.', true); return; }
      const c = Number(detail.querySelector('.set-class').value);
      if (!this.assign(c, s)) return;
      this.ed.ctx.setStatus(`${this.className(c)} now uses ${this.spec.title.toLowerCase()} ${this.label(s)} (#${s})`);
      onChange();
    };
    detail.querySelector('.set-copy').onclick = () => {
      if (this.installedExpanded || free === null || this.ed.ctx.readOnly?.()) return;
      for (let r = 0; r < this.table.count; r++) this.setValue(r, free, this.value(r, s));
      this.ed.ctx.setStatus(`${this.label(s)} copied into ${this.spec.title.toLowerCase()} #${free}: give it to a class with "Use this set"`);
      this.ed.selected = free;
      onChange();
    };
    detail.querySelector('.set-revert').onclick = () => {
      for (let r = 0; r < this.table.count; r++) this.setValue(r, s, this.originalValue(r, s));
      onChange();
    };
    const expand = detail.querySelector('.set-expand');
    if (expand) expand.onclick = () => {
      const id = this.copyExpanded(s);
      if (id === null) return;
      this.ed.selected = id;
      onChange();
    };
    if (custom) {
      detail.querySelector('.set-name-edit').onchange = e => {
        if (locked || this.ed.ctx.readOnly?.()) return;
        const name = e.target.value.trim();
        if (!name) { e.target.value = custom.name; return; }
        custom.name = name;
        onChange();
      };
      detail.querySelector('.set-delete').onclick = () => {
        if (locked || this.ed.ctx.readOnly?.() || !confirm(`Remove ${custom.name}? Assigned classes will return to their original sets.`)) return;
        this.ed.menuMods[this.expandedKey] = this.expanded.filter(row => row !== custom);
        this.ed.selected = this.first();
        onChange();
      };
    }
  }
}
