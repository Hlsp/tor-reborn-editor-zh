import { drawWorldMapArt } from '../game/world-map-art.js';
import { CHAPTERS } from '../game/cutscene.js';
import { battleData } from '../game/battledata.js';
import { deployment, deploymentTables, directions } from '../game/deployment.js';
import { uiText } from '../ui/interface-language.js';

const headers = { 'X-TOR-Editor': '1', 'Content-Type': 'application/json' };
const bounds = { left: -8, right: 8, top: -4.5, bottom: 4.5 };
const projectEndpoint = '/api/world-map';
const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function readStartingArea(dat, arena) {
  const src = deployment(deploymentTables(dat), { stage: arena.stage, mapNumber: arena.id });
  if (!src || !directions[src.facing]) throw new Error('The battlefield template has no mapped starting direction.');
  const at = 2 * src.facing;
  return { facing: src.facing, x: src.corners[at] === 255 ? null : src.corners[at], y: src.corners[at + 1] === 255 ? null : src.corners[at + 1] };
}

async function request(body) {
  const response = await fetch(projectEndpoint, {
    headers, cache: 'no-store',
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not read the world map.');
  return result;
}

function titleArt(title) {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 256;
  const ink = canvas.getContext('2d');
  ink.font = 'bold 145px Georgia, serif';
  ink.textAlign = 'center';
  ink.textBaseline = 'middle';
  ink.lineJoin = 'round';
  ink.lineWidth = 8;
  ink.strokeStyle = '#302014';
  ink.fillStyle = '#f9e8c4';
  ink.strokeText(title, 1024, 128, 1860);
  ink.fillText(title, 1024, 128, 1860);
  return canvas.toDataURL('image/png').split(',')[1];
}

export function installWorldMap(openers, refreshBattles) {
  const $ = id => document.getElementById('world-map' + id);
  const dialog = $('');
  const status = $('-status');
  const map = $('-plane');
  const newOneTime = $('-new-one-time');
  const detailsBox = $('-details');
  const listBox = $('-locations');
  const search = $('-search');
  let data, draft, picked, artReady, drag, placing = false, busy = false;
  let enableExpansion = false;
  let chapter = CHAPTERS[0].prefix;
  let rowsCache = null;
  let listFilter = 'all';
  let dragFrame = 0;
  const markers = new Map();

  const updated = () => data && (enableExpansion || JSON.stringify(draft) !== JSON.stringify(data.saved));
  const editable = () => !!data?.project && !data.readOnly && !busy;
  const expanded = () => enableExpansion || !!data?.eventExpansionEnabled;
  const capacity = () => (expanded() ? data.eventCapacity : data.baseEventCapacity);
  const nextLinkedSlot = () => Object.keys(draft.events).length < data.eventCapacity &&
    data.slots.find(slot => !slot.builtIn && !slot.legacy && !draft.events[slot.key]);
  const invalidateRows = () => { rowsCache = null; };

  function rowByKey(key) { return locationRows().find(row => row.key === key); }
  function rowKind(row) { return row.event ? (row.builtIn ? 'builtin' : 'custom') : 'location'; }
  function kindLabel(row) { return row.event ? (row.builtIn ? '内置战斗' : '自定义战斗') : '地点'; }
  function arenaName(id) { return data.arenas.find(arena => arena.id === id)?.name ?? '战场'; }
  function rowSubtitle(row) {
    if (!row.event) return `地点 · #${row.id}`;
    if (row.builtIn) return '内置战斗';
    const event = draft.events[row.key];
    return `自定义战斗 · ${arenaName(event?.arena)} · ${event?.players ?? 8} 人`;
  }

  function locationRows() {
    if (rowsCache) return rowsCache;
    const rows = data.locations.map(location => {
      const edit = draft.locations[location.id];
      return {
        ...location, key: String(location.id),
        name: edit?.title || location.name,
        position: edit?.position || location.position,
      };
    });
    for (const slot of data.slots) {
      const event = draft.events[slot.key];
      if (event || slot.builtIn) rows.push({
        ...slot, id: slot.node, event: true,
        name: event?.title || slot.builtIn,
        position: event?.position || draft.locations[slot.node]?.position || slot.position,
        link: event?.link ?? slot.link,
      });
    }
    rowsCache = rows;
    return rows;
  }

  function routeFrom(row, rows) {
    if (row.link) {
      if (row.link.kind === 'location') return rows.find(candidate => !candidate.event && candidate.id === row.link.id);
      if (row.link.kind === 'event') return rows.find(candidate => candidate.event && candidate.key === row.link.id)
        ?? rows.find(candidate => candidate.event && candidate.id === Number(row.link.id));
    }
    if (row.roadSource !== undefined) return rows.find(candidate => candidate.id === row.roadSource);
    if (row.parentSlot) return rows.find(candidate => candidate.key === row.parentSlot) ?? rows.find(candidate => candidate.id === row.anchor);
    return rows.find(candidate => candidate.id === row.anchor);
  }

  const mapWidth = bounds.right - bounds.left;
  const mapHeight = bounds.bottom - bounds.top;
  const project = ([x, y]) => [(x - bounds.left) / mapWidth, (y - bounds.top) / mapHeight];

  function roundedPosition(x, y) {
    return [
      Number(Math.max(bounds.left, Math.min(bounds.right, x)).toFixed(3)),
      Number(Math.max(bounds.top, Math.min(bounds.bottom, y)).toFixed(3)),
    ];
  }

  function field(row, key, value) {
    const target = row.event && !row.builtIn ? draft.events : draft.locations;
    const id = row.builtIn ? row.id : row.key;
    target[id] = { ...target[id], [key]: value };
    if (key === 'title') delete target[id].art;
    invalidateRows();
  }

  // ---- road drawing ------------------------------------------------------
  function drawRoads(rows) {
    const canvas = $('-roads');
    const canvasContext = canvas.getContext('2d');
    const { width, height } = canvas;
    canvasContext.clearRect(0, 0, width, height);
    const lookup = new Map(rows.map(row => [row.id, row]));
    const originals = new Map(data.locations.map(row => [row.id, row]));
    const point = coords => project(coords).map((n, index) => n * (index ? height : width));
    const draw = (points, custom) => {
      canvasContext.beginPath();
      canvasContext.moveTo(...point(points[0]));
      for (const coords of points.slice(1)) canvasContext.lineTo(...point(coords));
      canvasContext.lineCap = 'round';
      canvasContext.lineJoin = 'round';
      canvasContext.setLineDash([]);
      canvasContext.strokeStyle = '#102129';
      canvasContext.lineWidth = 7;
      canvasContext.stroke();
      canvasContext.setLineDash(custom ? [8, 8] : []);
      canvasContext.strokeStyle = custom ? '#f3c36f' : '#c4dfd2';
      canvasContext.lineWidth = 2.3;
      canvasContext.stroke();
    };
    for (const road of data.roads) {
      const from = lookup.get(road.from), to = lookup.get(road.to);
      if (!from || !to) continue;
      const oldFrom = originals.get(road.from), oldTo = originals.get(road.to);
      if (!oldFrom || !oldTo) continue;
      const moved = road.points.map((coords, index) => {
        const t = index / (road.points.length - 1);
        return coords.map((n, axis) => n + (from.position[axis] - oldFrom.position[axis]) * (1 - t)
          + (to.position[axis] - oldTo.position[axis]) * t);
      });
      draw(moved, false);
    }
    const branch = data.roads.find(road => road.id === 39);
    const tynemouth = originals.get(19);
    const phorampa = originals.get(37);
    for (const row of rows.filter(row => row.event)) {
      const start = routeFrom(row, rows)?.position;
      if (!start) continue;
      if (!row.legacy || !branch || !tynemouth || !phorampa) {
        draw([start, row.position], true);
        continue;
      }
      const points = branch.points.map((coords, index) => {
        const t = index / (branch.points.length - 1);
        return coords.map((n, axis) => n + (start[axis] - tynemouth.position[axis]) * (1 - t)
          + (row.position[axis] - phorampa.position[axis]) * t);
      });
      draw(points, true);
    }
  }

  // ---- markers -----------------------------------------------------------
  function moveMarker(marker, coords) {
    const [x, y] = project(coords);
    marker.style.left = `${100 * x}%`;
    marker.style.top = `${100 * y}%`;
  }

  function markerTitle(row) { return `${uiText(row.name)} · ${kindLabel(row)}`; }

  function syncMarker(marker, row) {
    const kind = rowKind(row);
    marker.className = `world-map-marker${row.event ? ' event' : ''}${kind === 'custom' ? ' custom' : kind === 'builtin' ? ' builtin' : ''}${editable() ? ' movable' : ''}`;
    marker.dataset.key = row.key;
    marker.dataset.label = uiText(row.name);
    marker.title = markerTitle(row);
    marker.setAttribute('aria-label', markerTitle(row));
    marker.setAttribute('aria-pressed', String(row.key === picked));
    moveMarker(marker, row.position);
  }

  function syncMarkerLabel(row) {
    const marker = markers.get(row.key);
    if (!marker) return;
    marker.dataset.label = uiText(row.name);
    marker.title = markerTitle(row);
    marker.setAttribute('aria-label', markerTitle(row));
  }

  function renderMap(rows = locationRows()) {
    drawRoads(rows);
    const host = $('-markers');
    const seen = new Set();
    for (const row of rows) {
      seen.add(row.key);
      let marker = markers.get(row.key);
      if (!marker) {
        marker = document.createElement('button');
        marker.type = 'button';
        marker.addEventListener('click', () => select(marker.dataset.key));
        marker.addEventListener('pointerdown', event => {
          const current = rowByKey(marker.dataset.key);
          if (current) startDrag(event, current, marker);
        });
        markers.set(row.key, marker);
        host.append(marker);
      }
      syncMarker(marker, row);
    }
    for (const [key, marker] of markers) {
      if (seen.has(key)) continue;
      marker.remove();
      markers.delete(key);
    }
    map.classList.toggle('placing', placing);
  }

  // ---- dragging ----------------------------------------------------------
  function startDrag(event, row, marker) {
    if (!editable() || placing || drag || !event.isPrimary || event.button !== 0) return;
    drag = { row, marker, pointer: event.pointerId, startX: event.clientX, startY: event.clientY };
    marker.setPointerCapture(event.pointerId);
  }

  function previewDrag(event) {
    if (drag?.pointer !== event.pointerId) return;
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (!drag.position && Math.hypot(dx, dy) < 4) return;
    const [x, y] = drag.row.position;
    drag.position = roundedPosition(x + dx * mapWidth / map.clientWidth, y + dy * mapHeight / map.clientHeight);
    map.classList.add('dragging');
    drag.marker.classList.add('dragged');
    moveMarker(drag.marker, drag.position);
    if (!dragFrame) dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      if (!drag) return;
      const rows = locationRows().map(row => row.key === drag.row.key ? { ...row, position: drag.position } : row);
      drawRoads(rows);
    });
  }

  function finishDrag(commit) {
    if (!drag) return;
    const { row, marker, pointer, position } = drag;
    drag = null;
    if (marker.hasPointerCapture(pointer)) marker.releasePointerCapture(pointer);
    map.classList.remove('dragging');
    marker.classList.remove('dragged');
    if (!position) { renderMap(locationRows()); return; }
    if (commit && editable()) {
      if (position.some((value, index) => value !== row.position[index])) {
        field(row, 'position', position);
        picked = row.key;
      }
      renderMap(locationRows());
      updateSelectionUi({ rebuildDetails: true, scrollList: true });
    } else {
      renderMap(locationRows());
    }
  }

  // ---- list --------------------------------------------------------------
  function sortedListRows(rows) {
    const query = search.value.trim().toLowerCase();
    const filtered = rows.filter(row => {
      if (listFilter === 'location' && row.event) return false;
      if (listFilter === 'event' && !row.event) return false;
      return !query || `${row.name} ${rowSubtitle(row)}`.toLowerCase().includes(query);
    });
    const order = row => row.event ? (row.builtIn ? 1 : 0) : 2;
    return filtered.sort((a, b) => order(a) - order(b)
      || (order(a) === 0 ? a.name.localeCompare(b.name, 'zh') : 0)
      || a.id - b.id);
  }

  function renderList(rows = locationRows()) {
    const items = sortedListRows(rows);
    listBox.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'wm-list-empty';
      empty.textContent = '没有匹配的地点或战斗。';
      listBox.append(empty);
    } else {
      for (const row of items) {
        const kind = rowKind(row);
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `wm-list-item${row.key === picked ? ' active' : ''}`;
        item.dataset.key = row.key;
        item.setAttribute('aria-pressed', String(row.key === picked));
        item.innerHTML = `<span class="wm-list-icon ${kind}" aria-hidden="true"></span><span class="wm-list-text"><strong>${esc(row.name)}</strong><small>${esc(rowSubtitle(row))}</small></span>${kind === 'custom' ? '<span class="wm-list-tag">自定义</span>' : kind === 'builtin' ? '<span class="wm-list-tag builtin">内置</span>' : ''}`;
        item.addEventListener('click', () => select(row.key));
        listBox.append(item);
      }
    }
    const counter = $('-list-count');
    if (counter) counter.textContent = `显示 ${items.length} / ${rows.length} 项 · 自定义战斗 ${Object.keys(draft.events).length} 个`;
  }

  function highlightListSelection(scroll = false) {
    for (const item of listBox.querySelectorAll('.wm-list-item')) {
      const active = item.dataset.key === picked;
      item.classList.toggle('active', active);
      item.setAttribute('aria-pressed', String(active));
      if (active && scroll) item.scrollIntoView({ block: 'nearest' });
    }
  }

  function syncListRow(row) {
    const item = [...listBox.querySelectorAll('.wm-list-item')].find(entry => entry.dataset.key === row.key);
    if (!item) return;
    const strong = item.querySelector('strong'), small = item.querySelector('small');
    if (strong) strong.textContent = row.name;
    if (small) small.textContent = rowSubtitle(row);
  }

  // ---- quick action / selection -----------------------------------------
  function linkTargetFor(row, rows) {
    if (!row || row.builtIn) return null;
    if (row.event) {
      const children = Object.entries(draft.events).filter(([key, event]) => {
        if (key === row.key) return false;
        if (event.link?.kind === 'event' && event.link.id === row.key) return true;
        const slot = data.slots.find(entry => entry.key === key);
        return !event.link && slot?.parentSlot === row.key;
      }).length;
      if (children < 3) return { link: { kind: 'event', id: row.key }, anchor: row, direct: true };
    } else {
      const used = usedRoadSlots('location', row.id);
      if ((row.freeRoads ?? 0) > used) return { link: { kind: 'location', id: row.id }, anchor: row, direct: true };
    }
    const candidates = rows.filter(candidate => !candidate.event && (candidate.freeRoads ?? 0) > usedRoadSlots('location', candidate.id))
      .sort((a, b) => Math.hypot(a.position[0] - row.position[0], a.position[1] - row.position[1])
        - Math.hypot(b.position[0] - row.position[0], b.position[1] - row.position[1]));
    return candidates[0] ? { link: { kind: 'location', id: candidates[0].id }, anchor: candidates[0], direct: false } : null;
  }

  function usedRoadSlots(kind, id) {
    let used = 0;
    for (const [key, event] of Object.entries(draft.events)) {
      const slot = data.slots.find(entry => entry.key === key);
      if (!slot || slot.legacy) continue;
      if (event.link) {
        if (event.link.kind === kind && event.link.id === id) used++;
      } else if (kind === 'location') {
        const parentActive = slot.parentSlot && draft.events[slot.parentSlot];
        if (!parentActive && slot.anchor === id) used++;
      }
    }
    return used;
  }

  function updateQuick(row = rowByKey(picked)) {
    const name = $('-selected-name'), kind = $('-selected-kind'), add = $('-add');
    if (name) name.textContent = row?.name ?? '未选择节点';
    if (kind) {
      kind.textContent = row ? kindLabel(row) : '';
      kind.className = `wm-kind${row ? ` ${rowKind(row)}` : ''}`;
    }
    const slot = nextLinkedSlot();
    const target = row && !row.builtIn ? linkTargetFor(row, locationRows()) : null;
    const canCreate = editable() && !!row && !row.builtIn && !!slot && !!target && (expanded() || data.eventExpansionSupported);
    if (add) {
      add.disabled = !canCreate;
      if (!row) { add.textContent = '＋ 请先选择节点'; add.title = '先点击地图或列表中的地点或战斗节点。'; }
      else if (row.builtIn) { add.textContent = '内置战斗不能作为起点'; add.title = '内置战斗为原版内容，请选择一个地点或自定义战斗节点。'; }
      else if (!target) { add.textContent = '＋ 暂时无法接入新战斗'; add.title = '附近没有空闲的世界地图道路节点，无法接入新战斗。'; }
      else if (row.event) { add.textContent = target.direct ? '＋ 从此战斗创建后续战斗' : '＋ 在此节点旁创建新战斗'; add.title = target.direct ? '在选中战斗旁创建新战斗，新道路从该战斗节点出发。' : `该战斗节点的四个道路方向已满，新战斗会放在此处并从最近的可用节点“${uiText(target.anchor.name)}”接入。`; }
      else { add.textContent = target.direct ? '＋ 从此节点创建新战斗' : '＋ 在此节点旁创建新战斗'; add.title = target.direct ? '在选中地点旁创建新战斗，新道路从该地点出发。' : `该节点道路槽已满，新战斗会放在此处并从最近的可用节点“${uiText(target.anchor.name)}”接入。`; }
      if (canCreate && !expanded()) add.title += ' 首次使用会将项目升级为世界地图事件扩展。';
      if (row && !slot) add.title = '扩展后的自定义事件栏位已全部占用。';
      if (row && !row.builtIn && !expanded() && !data.eventExpansionSupported) add.title = '从节点创建关联战斗需要 Steam 1.0.8.0 的世界地图事件扩展。';
    }
    if (newOneTime) {
      newOneTime.disabled = !(canCreate && data.oneTimeSupported);
      newOneTime.title = data.oneTimeSupported ? '新战斗胜利一次后关闭并改变地图标记。' : '一次性战斗需要 Steam 1.0.8.0。';
    }
    updateJump(row);
    const count = $('-event-count');
    if (count) {
      count.textContent = `自定义事件 ${Object.keys(draft.events).length} / ${capacity()}`;
      count.title = expanded() ? '已启用世界地图事件扩展' : '基础容量；创建更多事件时会询问是否启用世界地图事件扩展';
    }
  }

  function updateJump(row = rowByKey(picked)) {
    const box = $('-jump');
    if (!box) return;
    const show = !!row?.event;
    box.hidden = !show;
    if (!show) return;
    const ready = !busy && !updated();
    const hint = $('-jump-hint');
    if (hint) hint.textContent = ready
      ? '世界地图已保存：可直接进入该战斗的战斗编辑或地图编辑。'
      : '先点击右上角“保存地图修改”，保存后即可跳转到战斗编辑或地图编辑。';
    for (const button of box.querySelectorAll('[data-wm-jump]')) {
      button.disabled = !ready;
      button.title = ready ? '打开关联编辑器' : '请先保存世界地图修改';
      button.onclick = () => jump(button.dataset.wmJump, button.dataset.wmJump === 'battle' ? row.roster : row.map);
    }
  }

  function updateSaveState() {
    const save = $('-save');
    if (save) save.disabled = !editable() || !updated();
    updateLinks();
    updateJump();
  }

  function updateSelectionUi({ scrollList = true, rebuildDetails = true } = {}) {
    const rows = locationRows();
    const row = rows.find(item => item.key === picked);
    for (const [key, marker] of markers) marker.setAttribute('aria-pressed', String(key === picked));
    highlightListSelection(scrollList);
    updateQuick(row);
    if (rebuildDetails) renderDetails(row, rows);
    updateSaveState();
  }

  function select(key) {
    picked = key;
    placing = false;
    map.classList.toggle('placing', false);
    updateSelectionUi({ scrollList: true, rebuildDetails: true });
  }

  function syncTitleUi(row) {
    const heading = detailsBox.querySelector('[data-wm-heading]');
    if (heading) heading.textContent = row.name;
    syncListRow(row);
    syncMarkerLabel(row);
    const quickName = $('-selected-name');
    if (quickName && picked === row.key) quickName.textContent = row.name;
    for (const span of detailsBox.querySelectorAll('.world-map-asset span')) span.textContent = row.name;
  }

  // ---- details panel -----------------------------------------------------
  function button(label, action, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    if (className) element.className = className;
    element.onclick = action;
    return element;
  }

  function section(title) {
    const box = document.createElement('section');
    box.className = 'wm-section';
    const heading = document.createElement('h4');
    heading.className = 'wm-section-title';
    heading.textContent = title;
    box.append(heading);
    detailsBox.append(box);
    return box;
  }

  function fieldRow(labelText, control) {
    const wrapper = document.createElement('label');
    wrapper.className = 'wm-field';
    wrapper.append(labelText);
    wrapper.append(control);
    return wrapper;
  }

  function nameField(row) {
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 42;
    input.value = row.name;
    input.dataset.wmName = '';
    input.disabled = !editable() || (!row.event && !row.rename);
    input.addEventListener('input', () => {
      const value = input.value.trim();
      if (!value) return;
      const fresh = rowByKey(row.key);
      if (!fresh) return;
      field(fresh, 'title', value);
      const updatedRow = rowByKey(row.key);
      syncTitleUi(updatedRow);
      updateSaveState();
    });
    return fieldRow('名称', input);
  }

  function positionFields(box, row) {
    const coords = document.createElement('div');
    coords.className = 'wm-coords';
    ['X', 'Y'].forEach((axis, index) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.001';
      input.min = index ? bounds.top : bounds.left;
      input.max = index ? bounds.bottom : bounds.right;
      input.value = Number(row.position[index].toFixed(3));
      input.disabled = !editable();
      input.addEventListener('input', () => {
        if (!input.checkValidity() || !Number.isFinite(input.valueAsNumber)) return;
        const fresh = rowByKey(row.key);
        if (!fresh) return;
        const position = [...fresh.position];
        position[index] = input.valueAsNumber;
        if (position[0] === fresh.position[0] && position[1] === fresh.position[1]) return;
        field(fresh, 'position', roundedPosition(position[0], position[1]));
        const changed = rowByKey(row.key);
        const marker = markers.get(row.key);
        if (marker) syncMarker(marker, changed);
        drawRoads(locationRows());
        updateSaveState();
      });
      coords.append(fieldRow(axis, input));
    });
    box.append(coords);
    const place = button(placing ? '取消放置' : '放到地图上', () => {
      if (!editable()) return;
      placing = !placing;
      map.classList.toggle('placing', placing);
      place.textContent = placing ? '取消放置' : '放到地图上';
    }, 'ghost wm-place-btn');
    place.disabled = !editable();
    box.append(place);
  }

  function refreshDetails() {
    renderDetails(rowByKey(picked), locationRows());
    updateSaveState();
  }

  function eventSettings(box, row) {
    const event = draft.events[row.key];
    if (!event) return;
    const settings = section('战斗设置');
    const arenaLabel = document.createElement('label');
    arenaLabel.className = 'wm-field';
    arenaLabel.append('Battlefield template');
    const arenas = document.createElement('select');
    arenas.setAttribute('aria-label', 'Battlefield template');
    arenas.disabled = !editable();
    for (const arena of data.arenas) arenas.add(new Option(arena.name, arena.id));
    arenas.value = event.arena;
    arenas.onchange = () => {
      if (data.saved.events[row.key] && !confirm('Replace this event’s terrain and battle roster with copies from the new template?')) {
        arenas.value = event.arena;
        return;
      }
      const fresh = rowByKey(row.key);
      delete draft.events[row.key].startingArea;
      field(fresh, 'arena', Number(arenas.value));
      renderAll();
    };
    arenaLabel.append(arenas);
    settings.append(arenaLabel);

    const deploymentLabel = document.createElement('label');
    deploymentLabel.className = 'wm-field';
    deploymentLabel.append('Player deployment');
    const count = document.createElement('select');
    count.setAttribute('aria-label', 'Player deployment');
    count.disabled = !editable();
    for (let i = 1; i <= 12; i++) count.add(new Option(i, i));
    count.value = event.players;
    count.onchange = () => {
      field(rowByKey(row.key), 'players', Number(count.value));
      const updatedRow = rowByKey(row.key);
      syncListRow(updatedRow);
      updateSaveState();
    };
    deploymentLabel.append(count);
    settings.append(deploymentLabel);

    const markerLabel = document.createElement('label');
    markerLabel.className = 'wm-field';
    markerLabel.append('Marker art');
    const markerSelect = document.createElement('select');
    markerSelect.setAttribute('aria-label', 'Marker art');
    markerSelect.disabled = !editable();
    markerSelect.add(new Option('Default battle marker', ''));
    for (const location of data.locations) markerSelect.add(new Option(location.name, location.id));
    markerSelect.value = event.markerSource ?? '';
    markerSelect.onchange = () => {
      const fresh = rowByKey(row.key);
      if (markerSelect.value) field(fresh, 'markerSource', Number(markerSelect.value));
      else { delete draft.events[row.key].markerSource; invalidateRows(); }
      updateSaveState();
    };
    markerLabel.append(markerSelect);
    settings.append(markerLabel);

    const toggle = document.createElement('label');
    toggle.className = 'world-map-toggle wm-inline-check';
    const oneTime = document.createElement('input');
    oneTime.type = 'checkbox';
    oneTime.checked = !!event.oneTime;
    oneTime.disabled = !editable() || !data.oneTimeSupported;
    oneTime.onchange = () => {
      const fresh = rowByKey(row.key);
      if (oneTime.checked) field(fresh, 'oneTime', true);
      else { delete draft.events[row.key].oneTime; invalidateRows(); }
      updateSaveState();
    };
    toggle.append(oneTime, 'One-time battle');
    toggle.title = data.oneTimeSupported
      ? 'A victory clears this battle and changes its map marker. The location and roads stay open.'
      : 'One-time battles require Steam 1.0.8.0.';
    settings.append(toggle);

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Copies enemies from the selected battlefield. Win by defeating all enemies.';
    settings.append(hint);

    const areaBox = document.createElement('fieldset');
    areaBox.className = 'wm-starting-area';
    areaBox.disabled = !editable();
    areaBox.innerHTML = '<legend>Player starting area</legend><label><input type="checkbox"> Set a starting area for this event</label>';
    const areaToggle = areaBox.querySelector('input');
    areaToggle.checked = !!event.startingArea;
    areaToggle.onchange = async () => {
      if (!areaToggle.checked) {
        delete draft.events[row.key].startingArea;
        invalidateRows();
        refreshDetails();
        return;
      }
      areaToggle.disabled = true;
      try {
        const arena = data.arenas.find(entry => entry.id === event.arena);
        const source = readStartingArea((await battleData()).dat, arena);
        if (!areaBox.isConnected || !editable()) return;
        field(rowByKey(row.key), 'startingArea', source);
        refreshDetails();
      } catch (error) {
        areaToggle.checked = false;
        areaToggle.disabled = false;
        status.textContent = error.message;
      }
    };
    if (event.startingArea) {
      const facing = document.createElement('select');
      const facingLabel = document.createElement('label');
      facingLabel.append('Army faces ', facing);
      areaBox.append(facingLabel);
      directions.forEach((name, index) => facing.add(new Option(name, index)));
      facing.value = event.startingArea.facing;
      facing.onchange = () => {
        draft.events[row.key].startingArea.facing = Number(facing.value);
        invalidateRows();
        updateSaveState();
      };
      for (const key of ['x', 'y']) {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = 0;
        input.max = 254;
        input.step = 1;
        input.value = event.startingArea[key] ?? '';
        const coord = document.createElement('label');
        coord.append(`Corner ${key.toUpperCase()} `, input);
        areaBox.append(coord);
        input.oninput = () => {
          if (!Number.isInteger(input.valueAsNumber)) return;
          draft.events[row.key].startingArea[key] = input.valueAsNumber;
          invalidateRows();
          updateSaveState();
        };
      }
    }
    settings.append(areaBox);
  }

  function routeSection(row, rows) {
    const route = routeFrom(row, rows);
    const box = section('道路与解锁');
    const info = document.createElement('dl');
    info.className = 'wm-info-list';
    const add = (label, value) => {
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd'); dd.textContent = value;
      info.append(dt, dd);
    };
    add('道路起点', route ? `${uiText(route.name)}${row.link ? '' : '（默认路线）'}` : '未知地点');
    const milestones = data.unlockMilestones ?? [];
    const unlockLocation = rows.find(location => location.id === (row.unlockLocation === undefined ? row.anchor : row.unlockLocation));
    const defaultMilestone = milestones.find(milestone => milestone.flag === row.unlockFlag);
    const defaultLabel = unlockLocation ? `当“${uiText(unlockLocation.name)}”可用时`
      : defaultMilestone ? uiText(defaultMilestone.label) : row.unlockFlag ? `当战役标记 ${row.unlockFlag} 设置时` : '当道路可达时';
    if (!row.event || row.builtIn || !data.unlockLocations) {
      add('解锁条件', defaultLabel);
      box.append(info);
      return box;
    }
    const event = draft.events[row.key];
    box.append(info);

    const label = document.createElement('label');
    label.className = 'wm-field';
    label.textContent = '解锁条件';
    const picker = document.createElement('select');
    picker.setAttribute('aria-label', 'Unlock condition');
    picker.disabled = !editable();
    picker.add(new Option(`使用事件默认值 · ${defaultLabel}`, ''));
    const story = document.createElement('optgroup');
    story.label = '战役里程碑';
    const report = document.createElement('optgroup');
    report.label = '沃伦报告';
    for (const milestone of milestones) {
      if (!milestone.report) story.append(new Option(uiText(milestone.label), `milestone:${milestone.id}`));
    }
    for (const milestone of milestones.filter(entry => entry.report).sort((a, b) => a.label.localeCompare(b.label))) {
      report.append(new Option(uiText(milestone.label), `milestone:${milestone.id}`));
    }
    const locationsGroup = document.createElement('optgroup');
    locationsGroup.label = '预设地点';
    const allowed = new Set(data.unlockLocations);
    for (const location of rows.filter(entry => !entry.event && allowed.has(entry.id)).sort((a, b) => uiText(a.name).localeCompare(uiText(b.name), 'zh'))) {
      locationsGroup.append(new Option(`当“${uiText(location.name)}”可用时`, `location:${location.id}`));
    }
    picker.append(story);
    if (report.children.length) picker.append(report);
    picker.append(locationsGroup);
    picker.value = event.unlock ? `${event.unlock.kind}:${event.unlock.id}` : '';
    picker.onchange = () => {
      const [kind, id] = picker.value.split(':');
      const fresh = rowByKey(row.key);
      if (kind) field(fresh, 'unlock', { kind, id: kind === 'location' ? Number(id) : id });
      else { delete draft.events[row.key].unlock; invalidateRows(); }
      refreshDetails();
    };
    picker.title = '选择战役里程碑、沃伦报告阅读触发条件或预设地点。连接道路还需要两端都可用。';
    label.append(picker);
    box.append(label);
    return box;
  }

  function assetsSection(row) {
    const linked = document.createElement('div');
    linked.className = 'world-map-assets wm-link-list';
    const version = document.createElement('label');
    version.className = 'wm-field';
    version.textContent = 'Cutscene chapter';
    const chapters = document.createElement('select');
    for (const entry of CHAPTERS) chapters.add(new Option(entry.label, entry.prefix));
    chapters.value = chapter;
    chapters.onchange = () => { chapter = chapters.value; };
    version.append(chapters);
    for (const [kind, label, target] of [
      ['battle', 'Battle roster', () => row.roster],
      ['map', 'Battlefield map', () => row.map],
      ['cutscene', 'Pre-battle cutscene', () => row.scenes?.[chapter]],
    ]) {
      const link = button('', () => jump(kind, target()), 'world-map-asset');
      link.dataset.kind = kind;
      link.setAttribute('aria-label', `Open ${row.name} ${kind}`);
      const name = document.createElement('span');
      name.textContent = row.name;
      const type = document.createElement('small');
      type.textContent = label;
      link.append(name, type);
      linked.append(link);
    }
    const wrapper = section('关联资源');
    wrapper.append(version, linked);
    return wrapper;
  }

  function updateLinks() {
    for (const link of detailsBox.querySelectorAll('.world-map-asset')) {
      const ready = !busy && !updated();
      link.disabled = !ready;
      link.title = ready ? '' : 'Save the world map to open this editor.';
    }
  }

  async function jump(kind, id) {
    try {
      if (!id) throw new Error('This event has no linked resource yet.');
      await openers[kind](id);
      dialog.close();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function renderDetails(row = rowByKey(picked), rows = locationRows()) {
    detailsBox.replaceChildren();
    if (!row) {
      const empty = document.createElement('div');
      empty.className = 'wm-empty-detail';
      empty.textContent = '点击地图上的地点或战斗节点，或在左侧列表中选择一项。';
      detailsBox.append(empty);
      return;
    }
    const head = document.createElement('div');
    head.className = 'wm-detail-head';
    const heading = document.createElement('h3');
    heading.textContent = row.name;
    heading.dataset.wmHeading = '';
    const badge = document.createElement('span');
    badge.className = `wm-badge ${rowKind(row)}`;
    badge.textContent = kindLabel(row);
    head.append(heading, badge);
    detailsBox.append(head);

    if (row.builtIn) {
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent = '这是启用世界地图事件扩展后加入的原版战斗节点。';
      detailsBox.append(note);
      const box = section('关联资源');
      box.append(button('Open battle roster', () => jump('battle', row.roster).catch(error => { status.textContent = error.message; }), 'world-map-asset wm-single-link'));
      return;
    }

    const basic = section('基本设置');
    basic.append(nameField(row));
    positionFields(basic, row);
    if (!row.event) {
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = '修改名称、坐标或拖动地图标记即可移动地点。点击右上方“从此节点创建新战斗”可在该地点旁新增战斗。';
      basic.append(hint);
      if (editable() && draft.locations[row.key]) {
        basic.append(button('Restore original location', () => {
          delete draft.locations[row.key];
          invalidateRows();
          renderAll();
        }, 'ghost wm-danger-btn'));
      }
      return;
    }

    const event = draft.events[row.key];
    if (!event) return;
    const route = routeSection(row, rows);
    detailsBox.append(route);
    eventSettings(basic, row);
    assetsSection(row);
    if (editable()) {
      const remove = button('Remove event', () => {
        if (data.saved.events[row.key] && !confirm('Remove this event and its linked battle, map and cutscenes from the project?')) return;
        const parent = routeFrom(row, rows);
        for (const child of Object.values(draft.events)) {
          if (child.link?.kind === 'event' && child.link.id === row.key) delete child.link;
        }
        delete draft.events[row.key];
        invalidateRows();
        picked = parent && rowByKey(parent.key) ? parent.key : '19';
        renderAll();
      }, 'ghost wm-danger-btn');
      detailsBox.append(remove);
    }
  }

  // ---- rendering ---------------------------------------------------------
  function renderAll() {
    if (!data) return;
    invalidateRows();
    const rows = locationRows();
    if (!rows.some(row => row.key === picked)) picked = rows.find(row => row.id === 19)?.key ?? rows[0]?.key ?? '';
    renderList(rows);
    renderMap(rows);
    updateSelectionUi({ scrollList: true, rebuildDetails: true });
    const save = $('-save');
    if (save) save.disabled = !editable() || !updated();
  }

  function nearbyPosition(base, rows) {
    const candidates = [[0.38, 0], [0, 0.34], [-0.38, 0], [0, -0.34], [0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3], [0.52, 0], [0, 0.48], [-0.52, 0], [0, -0.48]];
    let best = null, bestScore = -1;
    for (const [dx, dy] of candidates) {
      const position = roundedPosition(base[0] + dx, base[1] + dy);
      const parentDistance = Math.hypot(position[0] - base[0], position[1] - base[1]);
      if (parentDistance < 0.2) continue;
      let nearest = Infinity;
      for (const row of rows) nearest = Math.min(nearest, Math.hypot(position[0] - row.position[0], position[1] - row.position[1]));
      if (nearest > 0.22) return position;
      const score = Math.min(parentDistance, nearest);
      if (score > bestScore) { bestScore = score; best = position; }
    }
    return best ?? roundedPosition(base[0] + 0.3, base[1]);
  }

  function defaultUnlockFrom(row) {
    if (row.event) {
      const parentEvent = draft.events[row.key];
      if (parentEvent?.unlock) return { ...parentEvent.unlock };
      if (row.unlockLocation && data.unlockLocations?.includes(row.unlockLocation)) return { kind: 'location', id: row.unlockLocation };
      return null;
    }
    if (data.unlockLocations?.includes(row.id)) return { kind: 'location', id: row.id };
    return null;
  }

  function createFromSelected() {
    if (!editable()) return;
    const rows = locationRows();
    let row = rows.find(item => item.key === picked);
    if (row?.builtIn) return;
    if (!row) {
      row = rows.find(item => item.id === 19) ?? rows.find(item => !item.event);
      if (!row) return;
      picked = row.key;
    }
    let slot = nextLinkedSlot();
    if (!slot) {
      status.textContent = '没有可用的自定义战斗栏位：请先移除不再使用的自定义战斗。';
      return;
    }
    const target = linkTargetFor(row, rows);
    if (!target) {
      status.textContent = '附近没有空闲的世界地图道路节点，无法创建并接入新战斗。';
      return;
    }
    if (!expanded()) {
      if (!data.eventExpansionSupported) {
        status.textContent = '从节点创建关联战斗需要 Steam 1.0.8.0 的世界地图事件扩展。';
        return;
      }
      if (!confirm(`Enable World Map Event Expansion to add this event? It raises the project limit to ${data.eventCapacity} custom events.`)) return;
      enableExpansion = true;
    }
    const event = {
      title: '新战斗',
      position: nearbyPosition(row.position, rows),
      arena: data.arenas[0].id,
      players: 8,
      link: target.link,
    };
    const unlock = defaultUnlockFrom(row) ?? (data.unlockLocations?.includes(target.anchor.id) ? { kind: 'location', id: target.anchor.id } : null);
    if (unlock) event.unlock = unlock;
    if (data.oneTimeSupported && newOneTime.checked) event.oneTime = true;
    newOneTime.checked = false;
    draft.events[slot.key] = event;
    invalidateRows();
    listFilter = 'all';
    search.value = '';
    for (const chip of dialog.querySelectorAll('[data-wm-filter]')) chip.classList.toggle('on', chip.dataset.wmFilter === 'all');
    picked = slot.key;
    placing = false;
    map.classList.remove('placing');
    renderAll();
    const input = detailsBox.querySelector('[data-wm-name]');
    if (input) { input.focus(); input.select(); }
    status.textContent = target.direct
      ? (row.event ? `已从战斗“${uiText(row.name)}”创建后续战斗，正在编辑新战斗。` : `已从地点“${uiText(row.name)}”创建新战斗，正在编辑新战斗。`)
      : `已在“${uiText(row.name)}”旁创建新战斗；该节点道路槽已满，已自动从最近的可用节点“${uiText(target.anchor.name)}”接入。`;
  }

  // ---- events / actions --------------------------------------------------
  map.addEventListener('pointermove', previewDrag);
  map.addEventListener('pointerup', event => {
    if (drag?.pointer !== event.pointerId) return;
    previewDrag(event);
    finishDrag(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    map.addEventListener(type, event => {
      if (drag?.pointer === event.pointerId) finishDrag(false);
    });
  }
  map.addEventListener('click', event => {
    if (!placing || !editable() || event.target.closest('button')) return;
    const rect = map.getBoundingClientRect();
    const x = bounds.left + (event.clientX - rect.left - map.clientLeft) / map.clientWidth * mapWidth;
    const y = bounds.top + (event.clientY - rect.top - map.clientTop) / map.clientHeight * mapHeight;
    const row = rowByKey(picked);
    if (!row || row.builtIn) return;
    field(row, 'position', roundedPosition(x, y));
    placing = false;
    map.classList.remove('placing');
    const changed = rowByKey(picked);
    renderMap(locationRows());
    renderDetails(changed);
    updateSaveState();
  });

  search.oninput = () => renderList();
  for (const chip of dialog.querySelectorAll('[data-wm-filter]')) {
    chip.addEventListener('click', () => {
      listFilter = chip.dataset.wmFilter;
      for (const other of dialog.querySelectorAll('[data-wm-filter]')) other.classList.toggle('on', other === chip);
      renderList();
    });
  }
  $('-add').onclick = createFromSelected;
  $('-close').onclick = () => {
    if (!busy && (!updated() || confirm('Discard unsaved world map changes?'))) {
      finishDrag(false);
      dialog.close();
    }
  };
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (drag) { finishDrag(false); return; }
    $('-close').click();
  });
  $('-save').onclick = async () => {
    if (!editable() || !updated()) return;
    busy = true;
    status.textContent = 'Building location titles and checking the routes…';
    renderAll();
    try {
      for (const row of [...Object.values(draft.locations), ...Object.values(draft.events)]) {
        if (row.title && !row.art) row.art = titleArt(row.title);
      }
      const result = await request({ project: data.project, revision: data.revision, changes: draft, enableExpansion });
      data.revision = result.revision;
      data.eventExpansionEnabled = result.eventExpansionEnabled;
      enableExpansion = false;
      data.saved = structuredClone(draft);
      await refreshBattles(result);
      status.textContent = `已保存到项目 ${data.project}。之后可在“文件 → 应用项目到游戏”中生效。`;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      renderAll();
    }
  };

  return async () => {
    dialog.showModal();
    newOneTime.checked = false;
    $('-content').hidden = true;
    $('-save').disabled = true;
    status.textContent = 'Loading locations and roads…';
    try {
      data = await request();
      draft = structuredClone(data.saved);
      enableExpansion = false;
      picked = data.locations.find(location => location.id === 19)?.id?.toString() ?? String(data.locations[0]?.id ?? '');
      placing = false;
      listFilter = 'all';
      chapter = CHAPTERS[0].prefix;
      search.value = '';
      for (const chip of dialog.querySelectorAll('[data-wm-filter]')) chip.classList.toggle('on', chip.dataset.wmFilter === 'all');
      for (const marker of markers.values()) marker.remove();
      markers.clear();
      rowsCache = null;
      $('-content').hidden = false;
      status.textContent = data.readOnly ? 'The editor is in read-only mode.'
        : data.project ? data.project + ' • ' + data.limit + '-unit battle limit'
          : 'Open or create a project to edit the world map.';
      renderAll();
      const art = $('-art');
      artReady ??= drawWorldMapArt(art).then(() => { art.hidden = false; }).catch(() => { artReady = null; });
    } catch (error) {
      status.textContent = error.message;
    }
  };
}
