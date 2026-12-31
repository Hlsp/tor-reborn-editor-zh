import { AI_WEIGHTS, POSITION_WEIGHTS, POSITION_LABELS, aiEditorTables, readAIProfile, applyAIWeights, applyStatusAIValue, duplicateAIProfile } from '../game/aieditor.js';
import { uiText } from '../ui/interface-language.js';
import { aiLabels } from '../game/aiprofiles.js';
import { parsePakd, parseXlce, view } from '../lib/pakd.js';
import { touchBattleData } from '../game/battledata.js';
import { STATUS_NAMES } from '../game/aistatusnames.js';
import { aiCategories, mappedList, mappedDetail } from './rule-tables.js';
import { GAME_RULE_CATEGORY, GameRulesEditor } from './gamerules.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (n) => '0x' + n.toString(16).toUpperCase().padStart(2, '0');

export class AIEditor {
  constructor(ed) { this.ed = ed; this.rules = new GameRulesEditor(ed); }
  first() { return 0; }
  tables() { return aiEditorTables(this.ed.dat); }
  original(entry) { return parseXlce(parsePakd(this.ed.original).entries[entry].data); }
  changed(entry, id) { const a = this.original(entry), b = parseXlce(this.ed.dat.pakd.entries[entry].data); return id >= a.count || b.row(id).some((n, i) => n !== a.row(id)[i]); }
  sync() { this.ed.ctx.tables?.()?.updateProjectOptions(this.ed.menuMods); }
  notify() {
    touchBattleData(); this.sync(); this.ed.ctx.onChange();
    const list = this.ed.root.querySelector('#data-list'), top = list?.scrollTop;
    this.ed.renderList();
    if (list && top !== undefined) list.scrollTop = top;
  }
  navigate(id) { return this.ed.openPanel('ai', id); }

  renderList(list, selected, filter, onSelect) {
    list.replaceChildren();
    const nav = document.createElement('div');
    nav.className = 'ai-subnav';
    for (const [name, id] of [['总览', 0], ['AI 配置', 1], ['状态评分值', 1001], ['AI 治疗阈值', GAME_RULE_CATEGORY], ...aiCategories]) {
      const b = document.createElement('button'); b.className = 'ghost'; b.textContent = name; b.onclick = () => this.navigate(id); nav.append(b);
    }
    list.append(nav);
    if (mappedList(this.ed, list, selected, filter, onSelect)) return;
    if (selected >= GAME_RULE_CATEGORY) {
      this.rules.renderList(list, selected - GAME_RULE_CATEGORY, filter, (id) => onSelect(GAME_RULE_CATEGORY + id), true);
      return;
    }
    const q = filter.trim().toLowerCase(), status = selected >= 1000, { profiles, statuses } = this.tables(), labels = aiLabels(profiles, this.ed.menuMods?.value.trapAiProfile);
    for (let id = status ? 1 : 0; id < (status ? statuses.count : Math.min(profiles.count, 256)); id++) {
      const name = status ? STATUS_NAMES[id] || `状态 ${id}` : labels[id]?.name || `AI ${id}`;
      if (q && !`${name} #${id}`.toLowerCase().includes(q)) continue;
      const local = (status ? 1000 : 1) + id, b = document.createElement('button');
      b.className = `data-item others-entry ai-profile-entry${selected === local ? ' active' : ''}`;
      b.innerHTML = `<span class="data-name">${esc(name)}${this.changed(status ? 26 : 27, id) ? ' <span class="dirty">●</span>' : ''}</span><span class="picker-id">#${id}</span>`;
      b.dataset.index = String(local); b.onclick = () => onSelect(local); list.append(b);
    }
  }

  renderDetail(detail, local) {
    if (mappedDetail(this.ed, detail, local)) return;
    if (local === GAME_RULE_CATEGORY) {
      detail.innerHTML = '<div class="data-head"><div><h1>AI 治疗阈值</h1><p class="muted">AI 计算治疗行为时使用的生命值阈值规则</p></div></div><div class="ai-editor"><p class="hint">从左侧选择一条规则，修改 AI 对治疗价值的判定阈值。</p></div>';
      return;
    }
    if (local > GAME_RULE_CATEGORY) { this.rules.renderDetail(detail, local - GAME_RULE_CATEGORY); return; }
    const ed = this.ed, readOnly = () => !!ed.ctx.readOnly?.(), { profiles, statuses } = this.tables();
    if (local === 0) {
      detail.innerHTML = `
        <div class="data-head"><div><h1>AI 编辑器</h1><p class="muted">AI 配置权重、状态评分与编辑边界</p></div></div>
        <div class="ai-editor">
          <p class="hint">AI 配置会评估游戏已经考虑到的行动结果，只调整优先级，不会为 AI 增加新的行动搜索范围。</p>
          <section class="panel-card">
            <h2>可在游戏数据中编辑</h2>
            <ul>
              <li><b>${profiles.count} 个 AI 配置：</b>伤害、治疗、误伤、增益状态与敌方异常状态。复制一个可用配置可保留其他权重，用于单独调整定位。</li>
              <li><b>状态评分值：</b>每个状态有共享的基础 AI 评分，与配置中的状态权重、目标生命值、命中率和原生状态规则共同生效。</li>
              <li><b>位置与未映射字段：</b>展开“高级选项”查看；尚未完全确认用途的字段会明确标注。</li>
              <li><b>战斗分配：</b>在“战役关卡 → AI 行为”中选择配置；新建的配置会立即出现在列表中。</li>
            </ul>
            <div class="data-actions"><button data-profiles class="primary">查看 AI 配置</button><button data-statuses>查看状态评分值</button></div>
          </section>
          <section class="panel-card">
            <h2>AI Plus 支持评分</h2>
            <p>权重为 0 时，该结果不贡献分数；同一个行动的其他效果仍由游戏分别评分。</p>
            <p>Reborn 的原生状态评分器会把同一个值同时计为收益与损失，导致分数互相抵消；AI Plus 会修正此评分。开启“默认增益权重”后，该修正也会作用于 AI 己方符合条件的增益状态。</p>
            <p>增益与 HP 治疗默认值会在原生 AI 脚本运行之后，把仍为 0 的权重设为 25；当前配置中已设置的非零权重保持不变。</p>
          </section>
          <section class="panel-card">
            <h2>如何调整状态使用</h2>
            <p>复制一个施法者配置，提高“对敌人施加异常状态”的权重，再与两项伤害权重对比。辅助型 AI 可提高“对友方施加增益状态”的权重。单独的状态评分值请在上方“状态评分值”中修改。过大的权重也不会让不可用或被限制的行动变为可选。</p>
          </section>
          <section class="panel-card">
            <h2>需要可执行文件或运行时模组</h2>
            <ul>
              <li>新增可选的自动战斗模式，或改变自动战斗选择配置的方式。</li>
              <li>新增行动搜索规则、目标选择算法、寻路规则，或为某个新技能添加特殊规则。</li>
              <li>修改可执行文件中按状态计算的倍率与硬编码特例。</li>
            </ul>
            <p class="hint">敌军与 AI 控制的友军使用战斗数据中分配的配置；玩家自动战斗也沿用原生配置选择规则，在此新增配置不会增加自动战斗菜单选项。运行时选项请在“集成模组 → AI 增强”中配置。</p>
          </section>
          <section class="panel-card">
            <h2>相关设置</h2>
            <p>法术与技能权限、自动配置、可用装备和技能使用条件也会影响 AI 的选择。原版法术/道具的“AI 使用消耗”字段尚未完全确认，因此不在此处作为已验证的优先度控制项展示。</p>
          </section>
        </div>`;
      detail.querySelector('[data-profiles]').onclick = () => this.navigate(8);
      detail.querySelector('[data-statuses]').onclick = () => this.navigate(1004);
      return;
    }
    const status = local >= 1000, id = status ? local - 1000 : local - 1;
    if (id < 0 || id >= (status ? statuses.count : profiles.count)) { detail.textContent = '请选择 AI 配置或状态。'; return; }
    const guard = () => !readOnly() && id !== 0;
    if (status) {
      const row = statuses.row(id), name = STATUS_NAMES[id] || `状态 ${id}`;
      detail.innerHTML = `
        <div class="data-head"><div><h1>${esc(name)}</h1><p class="muted">状态 #${id} · 共享 AI 评分值</p></div></div>
        <div class="ai-editor">
          <p class="hint">此值是状态的基础 AI 评分，会与当前 AI 配置中的状态权重共同使用；它并不代表状态施加概率、持续时间或强度。修改会影响所有评估该状态的 AI 配置。</p>
          <fieldset class="others-settings panel-card" ${guard() ? '' : 'disabled'}>
            <label class="field"><span class="field-label">状态 AI 评分值</span><input data-value type="number" min="0" max="255" step="1" value="${row[112]}" aria-label="状态 AI 评分值"></label>
            <p class="hint">分类：<b>${row[11] === 1 ? '有害状态' : row[11] === 0 ? '未标记为有害' : `未映射标记 ${row[11]}`}</b>（仅供参考）。</p>
            <div class="data-actions"><button data-revert class="ghost" ${this.changed(26, id) ? '' : 'disabled'}>还原状态评分值</button></div>
            <p data-error class="error" role="alert"></p>
            <p class="hint">有效修改会立即更新当前打开的项目；请点击保存写入项目文件。</p>
          </fieldset>
        </div>`;
      const input = detail.querySelector('[data-value]');
      input.oninput = () => {
        if (!guard()) return;
        try {
          const n = input.value.trim() === '' ? NaN : Number(input.value);
          if (applyStatusAIValue(ed.dat, id, n)) this.notify();
          input.removeAttribute('aria-invalid');
          detail.querySelector('[data-error]').textContent = '';
          detail.querySelector('[data-revert]').disabled = !this.changed(26, id);
        } catch (e) {
          input.setAttribute('aria-invalid', 'true');
          detail.querySelector('[data-error]').textContent = e.message;
        }
      };
      detail.querySelector('[data-revert]').onclick = () => {
        if (!guard()) return;
        applyStatusAIValue(ed.dat, id, this.original(26).row(id)[112]);
        this.notify(); this.renderDetail(detail, local);
      };
      return;
    }
    const values = readAIProfile(ed.dat, id), label = aiLabels(profiles, ed.menuMods?.value.trapAiProfile)[id]?.name || `AI ${id}`, known = new Set(AI_WEIGHTS.map((f) => f.offset)), original = this.original(27);
    detail.innerHTML = `
      <div class="data-head"><div><h1>${esc(label)}</h1><p class="muted">AI 配置 #${id} · ${id < 113 ? '原版配置' : '新增配置'}</p></div></div>
      <div class="ai-editor">
        <p class="hint">修改会影响所有使用此配置的单位。这些数值是相对评分权重，不是百分比，也不保证行动一定会被选择。如果要为不同定位单独调参，请先复制一个配置。</p>
        ${id === 0 ? '<p class="hint">AI 编号 0 表示由玩家控制。检查到的思考流程在需要默认配置时会回退到配置 7；这一未使用的行以只读方式展示。</p>' : ''}
        <fieldset class="others-settings" ${guard() ? '' : 'disabled'}>
          <div class="ai-editor-grid" data-weights></div>
          <details><summary>高级选项：位置评分与未映射字段</summary>
            <p class="muted">位置字段会被评分器使用，但各字段的具体作用尚未完全确认；其他数值保留原始偏移标签。脚本编号与巡逻路径编号独立于行动权重读取。</p>
            <div class="ai-editor-grid" data-advanced></div>
          </details>
          <p data-error class="error" role="alert"></p>
          <div class="data-actions"><button data-copy ${profiles.count > 255 ? 'disabled' : ''}>复制配置</button><button data-revert class="ghost" ${id >= original.count || !this.changed(27, id) ? 'disabled' : ''}>还原配置</button></div>
          <p class="hint">有效修改会立即更新当前打开的项目；请点击保存写入项目文件。请在“战役关卡 → AI 行为”中分配此配置，战斗中的现有分配不会自动改变。</p>
        </fieldset>
      </div>`;
    const add = (offset, label, help, host, defaultToggle) => {
      const f = document.createElement('label');
      f.className = 'field';
      f.innerHTML = `<span class="field-label">${esc(label)}</span><input type="number" min="-32768" max="32767" step="1" value="${values[offset / 2]}" aria-label="${esc(label)}"><small class="muted">${esc(help)}</small><small class="muted" data-weight-default hidden>启用 AI Plus 后，此权重为 0 时战斗中使用默认值 25。</small>`;
      const input = f.querySelector('input'), fallback = f.querySelector('[data-weight-default]');
      const showDefault = () => { fallback.hidden = !(id > 0 && defaultToggle && ed.menuMods?.value[defaultToggle] && input.valueAsNumber === 0); };
      showDefault();
      input.oninput = () => {
        if (!guard()) return;
        try {
          const n = input.value.trim() === '' ? NaN : Number(input.value);
          if (applyAIWeights(ed.dat, id, [[offset, n]])) this.notify();
          showDefault(); input.removeAttribute('aria-invalid');
          detail.querySelector('[data-error]').textContent = '';
          detail.querySelector('[data-revert]').disabled = id >= original.count || !this.changed(27, id);
        } catch (e) {
          input.setAttribute('aria-invalid', 'true');
          detail.querySelector('[data-error]').textContent = e.message;
        }
      };
      detail.querySelector(host).append(f);
    };
    for (const f of AI_WEIGHTS) add(f.offset, f.label, f.help, '[data-weights]', f.defaultToggle);
    for (const [offset, f] of Object.entries(POSITION_LABELS)) add(+offset, `${uiText(f.label)} ${hex(+offset)}`, uiText(f.help), '[data-advanced]');
    for (let offset = 0; offset < 98; offset += 2) if (!known.has(offset) && !POSITION_LABELS[offset]) {
      add(offset, `${POSITION_WEIGHTS.includes(offset) ? '位置权重' : '未映射数值'} ${hex(offset)}`,
        offset >= 88 ? '检查到的思考流程不会复制此值；运行时用途尚未验证。' : POSITION_WEIGHTS.includes(offset) ? '与位置评分相关；具体单项作用尚未完全映射。' : '原始有符号 16 位数值；用途尚未确认。', '[data-advanced]');
    }
    detail.querySelector('[data-copy]').onclick = () => {
      if (!guard()) return;
      try {
        const copy = duplicateAIProfile(ed, id);
        this.sync(); touchBattleData(); ed.ctx.onChange(); this.navigate(copy + 1);
        ed.ctx.toast(`已创建 AI 配置 #${copy}。请在“战役关卡 → AI 行为”中分配。`);
      } catch (e) { detail.querySelector('[data-error]').textContent = e.message; }
    };
    detail.querySelector('[data-revert]').onclick = () => {
      if (!guard() || id >= original.count) return;
      const r = this.tables().profiles.row(id); r.set(original.row(id));
      this.notify(); this.renderDetail(detail, local);
    };
  }
}
