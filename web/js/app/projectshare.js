// Share packages (.torpack): export the open project for another editor, and
// import a package into a new local project. Installing to the game still uses
// the normal Apply flow (preview, backups, restore).

import { source } from '../game/source.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const AUTHOR_KEY = 'tor-share:author';

function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function safeFilename(title) {
  const cleaned = String(title || 'project-share').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '');
  return (cleaned || 'project-share').slice(0, 90);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function dialogHeader(title, subtitle) {
  return `<header class="share-head"><h2>${esc(title)}</h2>${subtitle ? `<p class="hint">${esc(subtitle)}</p>` : ''}</header>`;
}

export async function exportSharePackage(projects) {
  const project = projects.open;
  if (!project) {
    projects.ctx.toast('请先打开一个项目，再导出分享包。', true);
    return false;
  }
  if (projects.ctx.pending().total) {
    if (!confirm('当前项目有未保存的修改。\n\n先保存这些修改，再导出分享包吗？\nOK：保存并继续；Cancel：停止导出。')) return false;
    const saved = await projects.ctx.save({ quiet: true });
    if (!saved) {
      projects.ctx.toast('保存失败，已取消导出。', true);
      return false;
    }
  }
  let record = null;
  try {
    const data = await source.projects();
    record = data.projects.find((row) => row.name === project) || null;
  } catch { /* the export request has the authoritative answer */ }
  const fileCount = record?.files?.length ?? 0;
  const totalSize = record?.size ?? 0;
  let author = '';
  try { author = localStorage.getItem(AUTHOR_KEY) || ''; } catch { /* ignore */ }

  const dialog = document.createElement('dialog');
  dialog.className = 'project-dialog share-dialog';
  dialog.setAttribute('translate', 'no');
  dialog.setAttribute('aria-labelledby', 'share-export-title');
  dialog.innerHTML = `<form method="dialog" novalidate>
    ${dialogHeader('导出分享包', '把当前项目的修改文件与项目设置打包成 .torpack，发给另一位玩家通过编辑器导入。')}
    <div class="share-body">
      <div class="share-project-summary">
        <span class="share-summary-dot" aria-hidden="true"></span>
        <div>
          <strong>${esc(project)}</strong>
          <small>${fileCount} 个修改文件 · ${formatBytes(totalSize)} · 不包含游戏本体文件</small>
        </div>
      </div>
      <label class="field"><span class="field-label">分享包名称</span><input name="share-title" maxlength="120" value="${esc(project)}" placeholder="例如：第一关平衡调整" autocomplete="off"></label>
      <label class="field"><span class="field-label">作者（可选）</span><input name="share-author" maxlength="80" value="${esc(author)}" placeholder="你的昵称" autocomplete="off"></label>
      <label class="field"><span class="field-label">说明（可选）</span><textarea name="share-description" rows="4" maxlength="2000" placeholder="说明修改内容、适用的游戏版本，或安装后的注意事项……"></textarea></label>
      <p class="share-note">接收者在“文件 → 导入分享包…”中导入，然后可在“文件 → 将项目应用到游戏…”中安装到游戏。原文件会自动备份。</p>
      <p class="share-status" role="status"></p>
    </div>
    <footer class="share-actions">
      <button type="button" class="ghost" data-share-cancel>取消</button>
      <button type="submit" class="primary" data-share-export>导出 .torpack</button>
    </footer>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const status = dialog.querySelector('.share-status');
  const cancel = dialog.querySelector('[data-share-cancel]');
  const submit = dialog.querySelector('[data-share-export]');
  let busy = false;
  let exported = false;
  const closed = new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
  cancel.onclick = () => dialog.close();
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const title = form.elements['share-title'].value.trim() || project;
    const authorValue = form.elements['share-author'].value.trim();
    const description = form.elements['share-description'].value.trim();
    busy = true;
    submit.disabled = true;
    cancel.disabled = true;
    status.className = 'share-status';
    status.textContent = '正在生成分享包…';
    projects.ctx.setStatus?.(`正在导出项目“${project}”的分享包…`);
    try {
      if (authorValue) { try { localStorage.setItem(AUTHOR_KEY, authorValue); } catch { /* ignore */ } }
      const blob = await source.exportShare({ project, title, author: authorValue, description });
      const filename = `${safeFilename(title)}.torpack`;
      downloadBlob(blob, filename);
      exported = true;
      status.className = 'share-status ok';
      status.textContent = `已导出 ${filename}（${formatBytes(blob.size)}）`;
      dialog.close();
      projects.ctx.toast(`已导出分享包 ${filename}`);
      projects.ctx.setStatus?.(`已导出分享包 ${filename}`);
    } catch (error) {
      status.className = 'share-status error';
      status.textContent = `导出失败：${error.message}`;
    } finally {
      busy = false;
      submit.disabled = false;
      cancel.disabled = false;
    }
  };
  dialog.showModal();
  form.elements['share-title'].focus();
  form.elements['share-title'].select?.();
  await closed;
  dialog.remove();
  return exported;
}

export async function importSharePackage(projects) {
  if (projects.ctx.info()?.readOnly) {
    projects.ctx.toast('只读模式下不能导入分享包。', true);
    return;
  }
  let selectedFile = null;
  let imported = null;
  let action = null;
  let busy = false;

  const dialog = document.createElement('dialog');
  dialog.className = 'project-dialog share-dialog share-import-dialog';
  dialog.setAttribute('translate', 'no');
  dialog.setAttribute('aria-labelledby', 'share-import-title');
  dialog.innerHTML = `<form method="dialog" novalidate>
    ${dialogHeader('导入分享包', '选择其他玩家通过 TO:R Editor 导出的 .torpack 分享包。导入只创建新项目，不会直接改动游戏文件。')}
    <div class="share-body">
      <label class="share-file-drop" data-share-drop>
        <input type="file" accept=".torpack,.zip,application/zip" data-share-file-input aria-label="选择分享包文件">
        <span class="share-file-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg></span>
        <strong>选择或拖入分享包文件</strong>
        <small>支持 .torpack（也兼容 ZIP 压缩包），最大 256 MB</small>
        <em data-share-file-name>尚未选择文件</em>
      </label>
      <p class="share-status" role="status"></p>
    </div>
    <footer class="share-actions">
      <button type="button" class="ghost" data-share-cancel>取消</button>
      <button type="submit" class="primary" data-share-import disabled>导入分享包</button>
    </footer>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const drop = dialog.querySelector('[data-share-drop]');
  const fileInput = dialog.querySelector('[data-share-file-input]');
  const fileName = dialog.querySelector('[data-share-file-name]');
  const status = dialog.querySelector('.share-status');
  const cancel = dialog.querySelector('[data-share-cancel]');
  const submit = dialog.querySelector('[data-share-import]');
  const closed = new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));

  const setStatus = (text, kind = '') => {
    status.className = `share-status${kind ? ` ${kind}` : ''}`;
    status.textContent = text || '';
  };
  const setFile = (file) => {
    if (busy) return;
    if (file && file.size > 256 * 1024 * 1024) {
      selectedFile = null;
      fileInput.value = '';
      drop.classList.remove('has-file', 'dragging');
      fileName.textContent = '尚未选择文件';
      submit.disabled = true;
      setStatus('分享包过大（上限 256 MB）。', 'error');
      return;
    }
    selectedFile = file || null;
    submit.disabled = !selectedFile;
    drop.classList.toggle('has-file', !!selectedFile);
    fileName.textContent = selectedFile
      ? `${selectedFile.name} · ${formatBytes(selectedFile.size)}`
      : '尚未选择文件';
    setStatus('');
  };
  fileInput.onchange = () => setFile(fileInput.files?.[0] || null);
  for (const type of ['dragenter', 'dragover']) {
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      if (!busy) drop.classList.add('dragging');
    });
  }
  drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('dragging');
    if (busy) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) setFile(file);
  });
  cancel.onclick = () => dialog.close();
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });

  const bindResult = (result) => {
    const compat = result.compatibility || {};
    const conflicts = Array.isArray(compat.conflicts) ? compat.conflicts : [];
    const missing = Array.isArray(compat.missingBase) ? compat.missingBase : [];
    const conflictCount = Number(compat.conflictCount) || 0;
    const missingCount = Number(compat.missingBaseCount) || 0;
    const hasIssue = conflictCount > 0 || missingCount > 0;
    form.innerHTML = `
      ${dialogHeader('分享包导入完成', '新项目已保存到 projects 文件夹，还没有修改游戏。')}
      <div class="share-body">
        <div class="share-project-summary ok">
          <span class="share-summary-dot" aria-hidden="true"></span>
          <div><strong>${esc(result.project)}</strong><small>新项目 · ${result.fileCount} 个修改文件 · ${formatBytes(result.totalSize)}</small></div>
        </div>
        <div class="share-meta-grid">
          <div><span>分享包</span><strong>${esc(result.title || '未命名分享包')}</strong></div>
          <div><span>作者</span><strong>${esc(result.author || '未填写')}</strong></div>
          <div><span>原项目</span><strong>${esc(result.sourceProject || '—')}</strong></div>
          <div><span>文件</span><strong>${result.fileCount} 个 · ${formatBytes(result.totalSize)}</strong></div>
        </div>
        ${result.description ? `<p class="share-description">${esc(result.description).replace(/\n/g, '<br>')}</p>` : ''}
        ${Array.isArray(result.files) && result.files.length ? `<details class="share-file-list"><summary>查看项目文件（${result.fileCount}）</summary><ul>${result.files.slice(0, 200).map((entry) => `<li><code>${esc(entry.path)}</code><span>${formatBytes(entry.size)}</span></li>`).join('')}${result.files.length > 200 ? `<li class="more">… 另有 ${result.files.length - 200} 个文件</li>` : ''}</ul></details>` : ''}
        <div class="share-compat ${hasIssue ? 'warn' : 'ok'}">
          <strong>${hasIssue ? '需要确认兼容性' : '与当前游戏数据兼容'}</strong>
          <p>${Number(compat.same) || 0} 个文件已与当前游戏一致，${Number(compat.compatible) || 0} 个文件可按分享包写入${conflictCount ? `，${conflictCount} 个文件与当前游戏中的版本不同` : ''}${missingCount ? `，${missingCount} 个原始游戏文件缺失或版本不同` : ''}。</p>
          ${conflicts.length ? `<details><summary>查看需要覆盖的文件（${conflictCount}）</summary><ul>${conflicts.map((path) => `<li><code>${esc(path)}</code></li>`).join('')}${conflictCount > conflicts.length ? `<li>… 另有 ${conflictCount - conflicts.length} 个文件</li>` : ''}</ul></details>` : ''}
          ${missing.length ? `<details><summary>查看缺失/版本不同的原始文件（${missingCount}）</summary><ul>${missing.map((path) => `<li><code>${esc(path)}</code></li>`).join('')}${missingCount > missing.length ? `<li>… 另有 ${missingCount - missing.length} 个文件</li>` : ''}</ul></details>` : ''}
        </div>
        ${projects.ctx.pending().total ? '<p class="share-note warn">当前编辑器有未保存的修改；“打开项目”会先请你确认是否丢弃它们。</p>' : ''}
        <p class="share-note">“安装到游戏…”会进入正常的应用预览与确认流程，自动备份原文件；也可以稍后在 文件 → 加载项目 中打开这个项目继续编辑。</p>
        <p class="share-status" role="status"></p>
      </div>
      <footer class="share-actions">
        <button type="button" class="ghost" data-share-close>关闭</button>
        <button type="button" class="ghost" data-share-open>打开项目</button>
        <button type="button" class="primary" data-share-apply>安装到游戏…</button>
      </footer>`;
    const statusEl = form.querySelector('.share-status');
    form.querySelector('[data-share-close]').onclick = () => {
      action = 'close';
      dialog.close();
    };
    form.querySelector('[data-share-open]').onclick = () => {
      if (busy) return;
      if (projects.ctx.pending().total && !confirm('当前有未保存的修改。打开导入的项目会丢弃这些修改。\n\n仍要打开吗？')) {
        statusEl.className = 'share-status';
        statusEl.textContent = `已导入项目“${result.project}”，尚未打开。`;
        return;
      }
      action = 'open';
      dialog.close();
    };
    form.querySelector('[data-share-apply]').onclick = () => {
      if (busy) return;
      action = 'apply';
      dialog.close();
    };
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy || !selectedFile) return;
    busy = true;
    submit.disabled = true;
    cancel.disabled = true;
    fileInput.disabled = true;
    setStatus('正在校验并导入分享包…');
    projects.ctx.setStatus?.(`正在导入分享包 ${selectedFile.name}…`);
    try {
      const result = await source.importShare(selectedFile);
      imported = result;
      busy = false;
      bindResult(result);
    } catch (error) {
      busy = false;
      submit.disabled = false;
      cancel.disabled = false;
      fileInput.disabled = false;
      setStatus(`导入失败：${error.message}`, 'error');
      projects.ctx.setStatus?.('分享包导入失败', true);
    }
  };

  dialog.showModal();
  await closed;
  dialog.remove();
  if (!imported) return;
  if (action === 'open') {
    try {
      await source.project('open', { name: imported.project });
      projects.reload(`已打开导入的项目“${imported.project}”`);
    } catch (error) {
      projects.ctx.toast(error.message, true);
    }
  } else if (action === 'apply') {
    try {
      await projects.apply(imported.project);
    } catch (error) {
      console.error(error);
      projects.ctx.toast(error.message || String(error), true);
    }
  } else {
    projects.ctx.toast(`已导入项目“${imported.project}”，可在 文件 → 加载项目 中找到。`);
  }
}
