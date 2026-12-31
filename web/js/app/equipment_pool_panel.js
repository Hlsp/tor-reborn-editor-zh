import {autoTables, applyAutoEquipment} from '../game/autoloadouts.js';
import {enemyPoolRow, enemyPoolOptions} from '../game/enemy_equipment_pool.js';
import {touchBattleData} from '../game/battledata.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));

export function renderEquipmentPool(detail, ed, onChange, poolView, onViewChange) {
  const {equipment} = autoTables(ed.dat);
  const mods = ed.menuMods;
  const settings = mods?.value ?? {};
  const overrides = settings.enemyEquipmentOverrides ?? {};
  const supportsEnemy = !!mods?.info.project && mods.info.hardModeVersion >= 8 && !mods.saved?.error;
  const enabledPreset = enemyPoolOptions.some(key => settings[key]);
  const enemyDefault = supportsEnemy && (poolView ? poolView === 'enemy' : enabledPreset || Object.keys(overrides).length);
  const base = new Map();
  const names = new Map();
  for (let id = 1; id < equipment.count && id < 889; ++id) {
    const row = equipment.row(id);
    const name = ed.name('armament', id);
    if (name) base.set(id, {allowed: row[14] === 0, level: row[96]});
    if (row[2] > 0 && row[2] <= 29 && name) names.set(id, name);
  }
  const draft = structuredClone(overrides);
  const writable = !ed.ctx.readOnly?.();
  detail.innerHTML = `<div class="data-head"><div><h1>自动装备池</h1><p class="muted">管理自动装备可用的装备及最低等级</p></div></div>
    <div class="auto-panel">
      ${supportsEnemy ? `<div class="data-actions"><label class="field"><span class="field-label">装备池范围</span><select data-pool-view aria-label="装备池范围">
      <option value="enemy" ${enemyDefault?'selected':''}>敌方装备池</option>
      <option value="base" ${enemyDefault?'':'selected'}>基础游戏装备池</option>
    </select></label><button data-permissions class="ghost" type="button">打开装备权限</button></div>` : `<div class="data-actions"><button data-permissions class="ghost" type="button">打开装备权限</button></div>`}
      <p class="hint" data-pool-help></p>
      <fieldset class="others-settings panel-card" ${writable?'':'disabled'}>
        <div class="pool-toolbar">
          <label class="field"><span class="field-label">查找装备</span><input data-search type="search" aria-label="查找自动装备" placeholder="搜索装备名称…"></label>
          <label class="field" data-filter-label><span class="field-label">显示范围</span><select data-pool-filter><option value="all">全部装备</option>
            <option value="eligible">仅可用装备</option><option value="changed">已被预设或覆盖修改</option></select></label>
        </div>
        <div class="auto-equipment-head"><span>装备</span><span>允许自动装备</span><span>最低等级</span></div>
        <div data-equipment class="auto-equipment-list"></div>
        <p data-error class="error" role="alert"></p>
        <div class="data-actions"><button data-apply type="button" class="primary">应用装备池</button><button data-reset class="ghost" type="button">重置未应用的更改</button></div>
      </fieldset>
    </div>`;
  const query = selector => detail.querySelector(selector);
  const enemyView = () => query('[data-pool-view]')?.value === 'enemy';
  const setOverride = (id, field, value) => {
    const row = draft[id] ??= {};
    row[field] = value;
  };
  function draw() {
    const enemy = enemyView();
    const search = query('[data-search]').value.trim().toLowerCase();
    const filter = query('[data-pool-filter]').value;
    const host = query('[data-equipment]');
    query('[data-filter-label]').hidden = !enemy;
    query('[data-pool-help]').textContent = enemy
      ? '显示当前困难模式预设与项目覆盖值。职业与栏位限制仍然生效。若基础表中被等级 255 排除的装备需要开放，请先在“基础游戏装备池”中修改其最低等级。'
      : '设置共享游戏表中的可用性与最低等级。等级 255 表示排除该装备。';
    host.replaceChildren();
    const rows = enemy ? names : new Map([...base].map(([id]) => [id, ed.name('armament', id)]));
    for (const [id, name] of rows) {
      if (search && !`${name} #${id}`.toLowerCase().includes(search)) continue;
      const override = draft[id];
      const row = enemy ? enemyPoolRow(equipment.row(id), id, settings, override) : base.get(id);
      if (!row || enemy && (filter === 'eligible' && !row.allowed || filter === 'changed' && !row.preset && !override)) continue;
      const label = row.locked ? row.note ?? row.preset : override ? '项目覆盖' : row.preset;
      const element = document.createElement('div');
      element.className = 'auto-equipment-row';
      const disabled = row.locked || (enemy && id >= 761 && !settings.modPreparation);
      element.innerHTML = `<span>${esc(name)} <small class="muted">#${id}${enemy && label ? ' · '+esc(label) : ''}</small>
        ${enemy && !disabled ? `<button type="button" class="ghost" data-clear ${override?'':'hidden'}>使用预设</button>` : ''}</span>
        <input data-allowed type="checkbox" aria-label="允许自动装备 ${esc(name)}" ${row.allowed?'checked':''} ${disabled?'disabled':''}>
        <input data-level type="number" min="0" max="255" aria-label="${esc(name)} 最低等级" value="${row.level}" ${disabled?'disabled':''}>`;
      const allowed = element.querySelector('[data-allowed]');
      const level = element.querySelector('[data-level]');
      const clear = element.querySelector('[data-clear]');
      const markOverride = () => {
        element.querySelector('small').textContent = `#${id} · 项目覆盖`;
        clear.hidden = false;
      };
      allowed.onchange = () => {
        if (!enemy) { row.allowed = allowed.checked; return; }
        setOverride(id, 'allowed', allowed.checked);
        if (allowed.checked && Number(level.value) === 255) {
          setOverride(id, 'level', 1);
          level.value = '1';
        }
        markOverride();
      };
      level.onchange = () => {
        const next = level.valueAsNumber;
        if (!Number.isInteger(next) || next < 0 || next > 255) {
          level.value = String(row.level);
          query('[data-error]').textContent = '请输入 0 到 255 之间的整数等级。';
          return;
        }
        query('[data-error]').textContent = '';
        if (enemy) {
          setOverride(id, 'level', next);
          if (next === 255) allowed.checked = false;
          else allowed.checked = enemyPoolRow(equipment.row(id), id, settings, draft[id]).allowed;
          markOverride();
        } else {
          row.level = next;
        }
      };
      if (clear) clear.onclick = () => { delete draft[id]; draw(); };
      host.append(element);
    }
    if (!host.childElementCount) host.textContent = '没有匹配的装备。';
  }
  query('[data-permissions]').onclick = () => ed.openOtherCategory(3001);
  query('[data-search]').oninput = draw;
  query('[data-pool-filter]').onchange = draw;
  const view = query('[data-pool-view]');
  if (view) view.onchange = () => { onViewChange(view.value); draw(); };
  query('[data-reset]').onclick = () => renderEquipmentPool(detail, ed, onChange, view?.value, onViewChange);
  query('[data-apply]').onclick = () => {
    if (!writable) return;
    try {
      if (enemyView()) {
        mods.value.enemyEquipmentOverrides = draft;
        onViewChange('enemy');
        onChange();
        ed.ctx.toast('敌方装备池已更新，请保存项目以保留覆盖设置。');
      } else if (applyAutoEquipment(ed.dat, base)) {
        touchBattleData();
        onChange();
        ed.ctx.toast('自动装备池已更新，请点击保存写入项目。');
      }
    } catch (error) {
      query('[data-error]').textContent = error.message;
    }
  };
  draw();
}
