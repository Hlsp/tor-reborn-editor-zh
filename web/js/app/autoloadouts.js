import { renderEquipmentPool } from './equipment_pool_panel.js';
import { autoTables, readAutoPreset, autoPresetRow, applyAutoPreset, applyAutoFamily } from '../game/autoloadouts.js';
import { view } from '../lib/pakd.js';
import { createPicker } from '../ui/picker.js';
import { touchBattleData } from '../game/battledata.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ELEMENTS = ['无', '风', '地', '雷', '水', '火', '冰', '光', '暗'];

export class AutoLoadoutsEditor {
  constructor(ed) { this.ed = ed; }

  get spellPresetLimit() {
    const plan = this.ed.menuMods?.saved?.capacityPlan;
    return plan?.nativeSpellPresetCount ? plan.nativeSpellPresetCount + plan.headroomAfterActiveAllocations['Automatic spell loadouts'] : 0;
  }

  get freeSpellPresets() {
    const { presets } = autoTables(this.ed.dat);
    let free = Math.max(0, this.spellPresetLimit - presets.count);
    for (let n = 1; n < presets.count; n++) if (!presets.row(n).some(Boolean)) free++;
    return free;
  }

  canAppend(presets) {
    return !!this.ed.menuMods?.value.modPreparation && presets.count < this.spellPresetLimit;
  }

  nextSpellPreset(presets) {
    for (let n = 1; n < presets.count; n++) {
      if (!presets.row(n).some(Boolean)) return n;
    }
    return this.canAppend(presets) ? presets.count : null;
  }

  familyName(id) {
    const { families } = autoTables(this.ed.dat), r = families.row(id), effect = view(r).getUint16(4, true);
    return `元素家族 ${view(r).getUint16(0, true)} — ${this.ed.ctx.tables().effectName(effect) || '法术家族'}`;
  }

  first() { return 0; }

  renderList(list, selected, filter, onSelect) {
    const ed = this.ed, { presets, families } = autoTables(ed.dat);
    const query = filter.trim().toLowerCase();
    list.replaceChildren();
    const entry = (id, name, subtitle, classId) => {
      if (query && !`${name} ${subtitle} ${id}`.toLowerCase().includes(query)) return;
      const button = document.createElement('button');
      button.className = `data-item others-entry${selected === id ? ' active' : ''}`;
      button.dataset.index = String(id);
      button.innerHTML = `<span class="thumb"></span><span class="data-name">${esc(name)}<br><small class="muted">${esc(subtitle)}</small></span>`;
      button.onclick = () => onSelect(id);
      list.append(button);
      if (classId) ed.picture('class', classId, false).then((art) => {
        if (art && button.isConnected) button.querySelector('.thumb').append(art);
      }).catch(() => {});
    };
    entry(0, '自动配置', '自动生成规则与说明');
    entry(1, '装备池', '可用装备与最低等级');
    for (let n = 1; n < presets.count; n++) {
      const row = presets.row(n), unused = !row.some(Boolean);
      entry(100 + n, unused ? `空闲法术预设 #${n}` : `${ed.name('class', row[0]) || `职业 ${row[0]}`} #${row[1]}`,
        unused ? '可用于新职业与新配置' : `法术配置 ${row[1]} · 预设 #${n}`, row[0]);
    }
    for (let n = 0; n < families.count; n++) entry(1000 + n, this.familyName(n), '按单位属性选择法术');
  }

  spellOptions(includeFamilies = true) {
    const ed = this.ed, { families } = autoTables(ed.dat);
    const symbols = Array.from({ length: families.count }, (_, n) => ({ id: view(families.row(n)).getUint16(0, true), name: this.familyName(n), group: '元素家族' }));
    const reserved = new Set(includeFamilies ? symbols.map((o) => o.id) : []);
    const spells = ed.ctx.tables().lists.autoSpell.filter((o) => o.id && !reserved.has(o.id))
      .map((o) => ({ ...o, group: '法术书', art: () => ed.picture('effect', o.id, false) }));
    return [{ id: 0, name: '无' }, ...spells, ...(includeFamilies ? symbols : [])];
  }

  renderDetail(detail, id, onChange) {
    const ed = this.ed, guard = () => !ed.ctx.readOnly?.();
    const finish = (changed) => {
      if (changed) { touchBattleData(); onChange(); ed.ctx.toast('自动配置已更新，请点击保存写入项目。'); }
      else ed.ctx.toast('自动配置未发生变化。');
    };
    if (id === 0) {
      detail.innerHTML = `
        <div class="data-head"><div><h1>自动配置</h1><p class="muted">查看自动装备、自动法术与自动生成的规则说明</p></div><div class="data-actions"><button type="button" data-create-spell-profile class="primary">创建法术配置</button></div></div>
        <div class="auto-panel">
          <p class="hint">从左侧选择“装备池”、某个职业的法术配置或元素家族进行编辑。以下为共享游戏规则，修改会影响使用这些规则的所有单位。</p>
          <section class="panel-card"><h2>装备</h2><p>战斗记录通过装备标记启用自动装备。游戏会按单位等级，从符合条件的装备中填充空栏位。显式指定的装备不受影响；装备编号 999 会阻止填充该栏位。职业权限、性别、武器熟练度等装备规则仍然生效。</p></section>
          <section class="panel-card"><h2>法术</h2><p>战斗记录中的“魔法”字节为职业选择法术配置。值为 0 时关闭这条自动生成路径。每个配置包含 4 个优先法术/元素家族、3 个后备法术和 4 个填充类别。游戏会先检查元素家族、等级可用性与职业权限，再最多填充 4 个法术栏位。</p></section>
          <section class="panel-card"><h2>技能</h2><p>当前解析到的战斗加载逻辑直接读取 4 个显式技能栏位与等级，随后分别执行自动装备与自动法术逻辑，未发现对应的自动技能预设表。请在“战役关卡”中编辑单位技能，在“技能组”中编辑学习权限。</p></section>
          <p class="hint">这些规则属于共享游戏数据；固定战斗配置与已保存角色可能有额外限制。游戏原生选择算法未被替换，此处不是最终队伍配置的精确模拟器。</p>
        </div>`;
      const create = detail.querySelector('[data-create-spell-profile]');
      const { presets } = autoTables(ed.dat);
      create.disabled = !guard() || this.nextSpellPreset(presets) === null;
      create.onclick = () => {
        const next = this.nextSpellPreset(autoTables(ed.dat).presets);
        if (guard() && next !== null) ed.openAutoLoadout(100 + next);
      };
      return;
    }
    if (id === 1) { renderEquipmentPool(detail, ed, onChange, this.poolView, (viewMode) => this.poolView = viewMode); return; }
    if (id >= 1000) {
      const n = id - 1000, { families } = autoTables(ed.dat);
      if (n >= families.count) { detail.textContent = '请选择元素家族。'; return; }
      const r = families.row(n), draft = Array.from({ length: 9 }, (_, i) => view(r).getUint16(2 + i * 2, true));
      detail.innerHTML = `
        <div class="data-head"><div><h1>${esc(this.familyName(n))}</h1><p class="muted">元素家族法术映射 · 按单位属性选择可用法术</p></div></div>
        <div class="auto-panel">
          <p class="hint">法术配置可以请求此元素家族，而不指定固定法术。系统先根据单位属性选择下方对应条目，再按原版规则从该法术家族中选择可用等级。修改会影响所有引用此元素的配置。</p>
          <fieldset class="others-settings panel-card" ${guard() ? '' : 'disabled'}>
            <div data-elements></div><p data-error class="error" role="alert"></p>
            <div class="data-actions"><button data-apply type="button" class="primary">应用元素家族</button></div>
          </fieldset>
        </div>`;
      const options = this.spellOptions(false);
      ELEMENTS.forEach((name, i) => {
        const label = document.createElement('div');
        label.className = 'auto-spell-row';
        label.innerHTML = `<span>${name}</span>`;
        const picker = createPicker({ options, value: draft[i], allowRaw: false, onChange: (v) => draft[i] = Number(v) });
        picker.setAttribute('aria-label', `${name}属性法术`);
        label.append(picker);
        detail.querySelector('[data-elements]').append(label);
      });
      detail.querySelector('[data-apply]').onclick = () => {
        if (!guard()) return;
        try { finish(applyAutoFamily(ed.dat, n, draft)); }
        catch (e) { detail.querySelector('[data-error]').textContent = e.message; }
      };
      return;
    }
    const n = id - 100, { presets } = autoTables(ed.dat);
    const append = n === presets.count && this.canAppend(presets);
    if (n < 1 || (!append && n >= presets.count)) { detail.textContent = '请选择法术预设。'; return; }
    const draft = append ? { classId: 1, profile: 1, spells: Array(7).fill(0), categories: Array(4).fill(0) } : readAutoPreset(ed.dat, n);
    const unused = append || !presets.row(n).some(Boolean), options = this.spellOptions(), classes = [];
    if (unused) { draft.classId = 1; draft.profile = 1; }
    for (let c = 1; c < ed.tables.class.count; c++) {
      const name = ed.name('class', c);
      if (name) classes.push({ id: c, name: `${name} #${c}`, art: () => ed.picture('class', c, false) });
    }
    const categories = new Map([[0, '无']]);
    for (const { id: f, name } of ed.ctx.tables().lists.autoSpell) {
      if (!f) continue;
      const cat = view(ed.tables.effect.row(f)).getUint16(164, true);
      if (cat) categories.set(cat, (categories.get(cat) ? categories.get(cat) + '、' : '') + name);
    }
    for (const cat of draft.categories) if (!categories.has(cat)) categories.set(cat, '已存储类别');
    const title = unused ? `新法术预设 #${n}` : `${esc(ed.name('class', draft.classId) || `职业 ${draft.classId}`)} — 法术配置 ${draft.profile}`;
    detail.innerHTML = `
      <div class="data-head">
        <div>
          <h1>${title}</h1>
          <p class="meta">法术预设 #${n} · 战斗单位的“魔法”字节按当前职业选择此配置，写入的是配置编号而非等级</p>
          ${unused ? '<p class="hint">这是一个空闲预设行，可用于创建新职业或新配置。选择职业、配置编号和法术后点击“应用法术配置”创建。</p>' : ''}
        </div>
        <div class="data-actions"><button data-spell-set type="button" class="ghost">打开职业法术权限与等级</button></div>
      </div>
      <div class="auto-panel">
        <p class="hint">系统会先尝试“优先法术”，再尝试“后备法术”；“填充类别”用于补齐剩余栏位。法术是否可用仍受职业权限、等级、属性与资源限制，不会强行放入无法使用的法术。</p>
        <fieldset class="others-settings panel-card" ${guard() ? '' : 'disabled'}>
          <section class="auto-form-section"><h2>职业与配置编号</h2><div class="auto-form-grid"><div data-class></div><label class="field"><span class="field-label">配置编号（1–255）</span><input type="number" min="1" max="255" data-profile aria-label="自动法术配置编号" value="${draft.profile}"></label></div></section>
          <section class="auto-form-section"><h2>优先法术</h2><div data-preferred></div></section>
          <section class="auto-form-section"><h2>后备法术</h2><div data-fallback></div></section>
          <section class="auto-form-section"><h2>填充类别</h2><div data-categories></div></section>
          <p data-error class="error" role="alert"></p>
          <div class="data-actions"><button data-apply type="button" class="primary">应用法术配置</button><button data-reset class="ghost" type="button">重置未应用的更改</button></div>
        </fieldset>
      </div>`;
    const cls = createPicker({ options: classes, value: draft.classId, allowRaw: false, onChange: (v) => draft.classId = Number(v) });
    cls.setAttribute('aria-label', '自动法术职业');
    detail.querySelector('[data-class]').append(cls);
    draft.spells.forEach((value, i) => {
      const row = document.createElement('div');
      row.className = 'auto-spell-row';
      row.innerHTML = `<span>${i < 4 ? `优先 ${i + 1}` : `后备 ${i - 3}`}</span>`;
      const picker = createPicker({ options, value, allowRaw: false, onChange: (v) => draft.spells[i] = Number(v) });
      picker.setAttribute('aria-label', i < 4 ? `自动优先法术 ${i + 1}` : `自动后备法术 ${i - 3}`);
      row.append(picker);
      detail.querySelector(i < 4 ? '[data-preferred]' : '[data-fallback]').append(row);
    });
    draft.categories.forEach((value, i) => {
      const row = document.createElement('label');
      row.className = 'auto-spell-row';
      row.innerHTML = `<span>填充类别 ${i + 1}</span><select aria-label="自动填充类别 ${i + 1}">${[...categories].map(([cat, names]) => `<option value="${cat}" ${cat === value ? 'selected' : ''}>${cat ? `#${cat} — ` : ''}${esc(names.length > 140 ? names.slice(0, 137) + '…' : names)}</option>`).join('')}</select>`;
      row.querySelector('select').onchange = (e) => draft.categories[i] = Number(e.target.value);
      detail.querySelector('[data-categories]').append(row);
    });
    detail.querySelector('[data-spell-set]').onclick = () => ed.openSpellSet(ed.panels.spellset.groupFor(draft.classId));
    detail.querySelector('[data-profile]').oninput = (e) => draft.profile = Number(e.target.value);
    detail.querySelector('[data-reset]').onclick = () => this.renderDetail(detail, id, onChange);
    detail.querySelector('[data-apply]').onclick = () => {
      if (!guard()) return;
      try {
        if (append) {
          const current = autoTables(ed.dat).presets;
          if (n !== current.count || !this.canAppend(current)) throw new Error('法术配置已发生变化，请重新打开此表单后再试。');
          const row = autoPresetRow(ed.dat, n, draft);
          ed.appendEntryRow(72, row);
          finish(true);
        } else finish(applyAutoPreset(ed.dat, n, draft));
      } catch (e) { detail.querySelector('[data-error]').textContent = e.message; }
    };
  }
}
