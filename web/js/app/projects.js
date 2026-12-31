// The Files menu: projects. A project keeps edited game files apart from the
// game (serve.py: editor/projects/<name>/). While one is open, the editor reads
// its files over the game's and Save writes into it, so several projects can be
// worked on side by side. Apply project copies one into the game (originals
// backed up, FileTable.bin patched); applying another can first take the
// previous one's other files out (back to their originals). With no project
// open, Save writes straight to the game as before.

import { source } from '../game/source.js';
import { mergeProjects } from './projectmerge.js';
import { runProjectApply } from './projectapply.js';
import { exportSharePackage, importSharePackage } from './projectshare.js';
import { uiText } from '../ui/interface-language.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const list = (paths, max = 12) => paths.slice(0, max).map((p) => `  ${p}`).join('\n') + (paths.length > max ? `\n  … and ${paths.length - max} more` : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export class Projects {
  constructor(ctx) {
    // { info(), refreshInfo(), pending() -> {total}, save({quiet}) -> bool, restore(), leave(), toast, setStatus }
    this.ctx = ctx;
    this.dialog = document.querySelector('#project-dialog');
    for (const b of document.querySelectorAll('#files-menu [data-act]')) {
      b.onclick = () => {
        this.ctx.closeMenu();
        this.run(b.dataset.act).catch((err) => { console.error(err); this.ctx.toast(err.message, true); });
      };
    }
  }

  get open() { return this.ctx.info()?.project ?? null; }

  /** The project name in the top bar and at the top of the Files menu. */
  render() {
    const info = this.ctx.info();
    const name = document.querySelector('#project-name');
    name.textContent = info?.project ?? uiText('none');
    name.classList.toggle('none', !info?.project);
    name.title = info?.project ? `Saves go into the project "${info.project}" (${info.projectRoot}). Apply project puts it in the game.` : 'No project open: saves go straight to the game.';
    document.querySelector('#files-project').innerHTML = `${info?.project
      ? `${esc(uiText('Project'))}: <b>${esc(info.project)}</b><br><span class="muted">${esc(uiText('Save writes into the project.'))}</span>`
      : `<b>${esc(uiText('No project open'))}</b><br><span class="muted">${esc(uiText('Save writes straight to the game.'))}</span>`}
      ${info?.applied ? `<br><span class="muted">${esc(uiText('In the game: {name}', { name: info.applied }))}</span>` : ''}`;
    document.querySelector('#files-menu [data-act="save"]').textContent = uiText(info?.project ? 'Save project' : 'Save project…');
    const merge = document.querySelector('#files-menu [data-act="merge"]');
    merge.disabled = !info?.projectMergeVersion || !info.project || info.readOnly;
    merge.title = !info?.projectMergeVersion ? 'Restart the editor to merge projects' : !info.project ? 'Open the starting project' : '';
    const exportShare = document.querySelector('#files-menu [data-act="export-share"]');
    if (exportShare) {
      exportShare.disabled = !info?.projectShareVersion || !info.project;
      exportShare.title = !info?.projectShareVersion ? '重启编辑器后可导出分享包'
        : !info.project ? '请先打开一个项目' : '将当前项目导出为 .torpack 分享包';
    }
    const importShare = document.querySelector('#files-menu [data-act="import-share"]');
    if (importShare) {
      importShare.disabled = !info?.projectShareVersion || !!info.readOnly;
      importShare.title = !info?.projectShareVersion ? '重启编辑器后可导入分享包'
        : info.readOnly ? '只读模式不能导入分享包' : '导入 .torpack 分享包为新项目';
    }
  }

  async run(act) {
    if (act !== 'load' && act !== 'export-share' && act !== 'preview-apply' && this.ctx.info()?.readOnly) { this.ctx.toast('Read-only mode: start the server without --readonly to change files.', true); return; }
    if (act === 'new') return this.newProject();
    if (act === 'save') return this.saveProject();
    if (act === 'saveas') return this.saveAs();
    if (act === 'load') return this.load();
    if (act === 'merge') return this.merge();
    if (act === 'export-share') return this.exportShare();
    if (act === 'import-share') return this.importShare();
    if (act === 'preview-apply') return this.previewApply();
    if (act === 'apply') return this.apply();
    if (act === 'restore') return this.ctx.restore();
  }

  /** Read-only dry-run of Apply, opened from Files; never writes game files. */
  async previewApply(preselect = null) {
    let pick = typeof preselect === 'string' && preselect.trim() ? preselect.trim() : null;
    if (!pick) {
      pick = await this.pick({
        title: '预览应用变更（不会修改游戏）', ok: '生成预览',
        hint: '只读预览：列出正式应用项目时会写入、恢复或更新的文件。不会修改游戏文件。',
      });
      if (!pick) return;
    }
    this.ctx.setStatus(`正在生成 "${pick}" 的应用预览…`);
    const request = this.ctx.info().applyProgressVersion ? runProjectApply : body => source.project('apply', body);
    const plan = await request({ name: pick, dryRun: true, revertOthers: false });
    if (!plan) { this.ctx.setStatus(`无法生成 "${pick}" 的应用预览。`, true); return; }
    this.ctx.setStatus(`应用预览已生成（未修改游戏）：${pick}`);
    this.showApplyPreview(pick, plan);
  }

  showApplyPreview(pick, plan) {
    const files = Array.isArray(plan.files) ? plan.files : [];
    const writes = files.filter((f) => f.status !== 'same');
    const same = files.length - writes.length;
    const others = [...new Set([...(plan.others ?? []), ...(plan.classRestore ?? []), ...(plan.weaponRestore ?? []), ...(plan.spellRestore ?? []), ...(plan.levelCapRestore ?? []), ...(plan.aiChoiceRestore ?? []), ...(plan.dorgaluaXLRestore ?? []), ...(plan.genericClassBodiesRestore ?? []), ...(plan.pspSpriteRestore ?? []), ...(plan.encounterRestore ?? []), ...(plan.guestRetreatRestore ?? []), ...(plan.expandedLoadoutRestore ?? []), ...(plan.addonRestore ?? [])])];
    const runtimeFiles = plan.runtime?.changed ?? [];
    const section = (title, items, render = (p) => esc(p)) => items.length
      ? `<section class="apply-preview-section"><h3>${esc(title)}（${items.length}）</h3><ul>${items.slice(0, 120).map((p) => `<li>${render(p)}</li>`).join('')}${items.length > 120 ? `<li>… 另有 ${items.length - 120} 项</li>` : ''}</ul></section>`
      : '';
    const notes = [
      plan.runtime?.adopted?.length ? `将接管旧版菜单加载器：${plan.runtime.adopted.join(', ')}` : '',
      plan.runtime?.enabled?.length ? `启用运行时功能：${plan.runtime.enabled.join(', ')}` : '',
      plan.pspSpriteCount ? '将写入复古精灵资源（应用后用 F5 / F6 切换）。' : '',
      plan.unrecorded ? `检测到未记录的旧加载器：${(plan.unrecorded.loader || []).join(', ') || '存在'}。正式应用前可能需要先还原原始文件。` : '',
    ].filter(Boolean);
    const dialog = document.createElement('dialog');
    dialog.className = 'project-dialog apply-preview-dialog';
    dialog.innerHTML = `
      <header class="apply-preview-head">
        <h2>应用预览：${esc(pick)}</h2>
        <p class="hint">仅预览，不会修改游戏文件。正式应用请使用“文件 → 应用项目到游戏”。</p>
      </header>
      <div class="apply-preview-body">
        <p class="hint">目标：${esc(this.ctx.info().dataRoot)}</p>
        <div class="apply-preview-summary">
          <span class="pd-badge">将写入/更新 ${writes.length} 个文件</span>
          <span class="pd-badge">已在游戏中 ${same} 个</span>
          ${others.length ? `<span class="pd-badge">将还原 ${others.length} 个文件</span>` : ''}
          ${runtimeFiles.length ? `<span class="pd-badge">运行时文件 ${runtimeFiles.length} 个</span>` : ''}
          ${plan.changed?.length ? `<span class="pd-badge">游戏内已有改动 ${plan.changed.length} 个</span>` : ''}
        </div>
        ${notes.length ? `<section class="apply-preview-section"><h3>提示</h3>${notes.map((n) => `<p>${esc(n)}</p>`).join('')}</section>` : ''}
        ${section('将写入/更新的项目文件', writes.map((f) => f.path))}
        ${section('将还原为原始版本的文件', others)}
        ${section('游戏内自上次保存后已变化的文件（正式应用会覆盖）', plan.changed ?? [])}
        ${section('运行时文件更新', runtimeFiles)}
        ${section('存档兼容性提示', plan.saveNotes ?? [])}
        ${section('无法完整检查的存档', plan.skippedSaves ?? [])}
        ${!writes.length && !others.length && !runtimeFiles.length ? '<section class="apply-preview-section"><p>项目内容已全部在游戏中，没有需要写入或还原的文件。</p></section>' : ''}
      </div>
      <footer class="apply-preview-foot">
        <button type="button" id="apply-preview-close" class="ghost">关闭</button>
        <button type="button" id="apply-preview-go" class="primary">前往正式应用…</button>
      </footer>`;
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.querySelector('#apply-preview-close').onclick = () => dialog.close();
    dialog.querySelector('#apply-preview-go').onclick = () => {
      dialog.close();
      void this.apply(pick);
    };
    document.body.append(dialog);
    dialog.showModal();
  }

  async exportShare() {
    if (!this.open) { this.ctx.toast('请先打开一个项目，再导出分享包。', true); return; }
    await exportSharePackage(this);
  }

  async importShare() {
    if (this.ctx.info()?.readOnly) { this.ctx.toast('只读模式下不能导入分享包。', true); return; }
    await importSharePackage(this);
  }

  askName(question, suggestion = '') {
    const name = prompt(`${uiText(question)}\n${uiText("(letters, digits, spaces and - _ ( ) ', up to 60)")}`, suggestion);
    return name === null ? null : name.trim() || null;
  }

  reload(message) {
    this.ctx.toast(`${message} Reloading…`);
    this.ctx.leave();
    setTimeout(() => location.reload(), 600);
  }

  async newProject() {
    const name = this.askName('Name the new project:');
    if (!name) return;
    if (this.ctx.pending().total && !confirm(`Unsaved changes will be dropped. (To keep them in a new project, use Save project as.)\n\nStart the empty project "${name}"?`)) return;
    await source.project('new', { name });
    this.reload(`New project "${name}" opened with the game data from before project changes.`);
  }

  async saveProject() {
    if (!this.open) return this.saveAs();
    if (!this.ctx.pending().total) { this.ctx.toast(`Nothing to save: "${this.open}" has every change.`); return; }
    await this.ctx.save();
  }

  async saveAs() {
    const name = this.askName('Save the project as:', this.open ? `${this.open} copy` : '');
    if (!name) return;
    let includeGame = false;
    if (!this.open) {
      const changed = (await source.backups()).filter((f) => f !== 'FileTable.bin');
      if (changed.length) {
        includeGame = confirm(`The editor has already saved changes to ${plural(changed.length, 'file')} in the game:\n${list(changed)}\n\nPut those in "${name}" too?\nOK: include them. Cancel: leave them out (they stay in the game).`);
      }
    }
    const r = await source.project('saveas', { name, includeGame });
    await this.ctx.refreshInfo();
    const saved = this.ctx.pending().total ? await this.ctx.save({ quiet: true }) : true;
    this.ctx.toast(`Saved as "${name}"${r.files.length ? ` (${plural(r.files.length, 'file')} carried over)` : ''}${saved ? '' : ', but the unsaved changes were not saved'}. Saves now go into it.`, !saved);
  }

  async merge() {
    const current = this.open;
    if (!current) return;
    if (this.ctx.pending().total) {
      if (!confirm('Save changes to the open project before merging?')) return;
      if (!(await this.ctx.save({ quiet: true }))) return;
    }
    const incoming = await this.pick({ title: 'Choose a project to merge', ok: 'Compare', exclude: current,
      hint: `Review changes from another saved project and save the result as a new project based on “${current}”.` });
    if (!incoming) return;
    const result = await mergeProjects(current, incoming);
    if (!result) return;
    await source.project('open', { name: result });
    this.reload(`Merged project “${result}” is open.`);
  }

  async load() {
    const pick = await this.pick({ title: 'Load a project', ok: 'Load', none: 'No project: edit the game directly',
      hint: 'A project shows its own edits over the game data from before project changes. The installed game changes when you apply a project.' });
    if (pick === undefined || pick === this.open) return;
    if (this.ctx.pending().total && !confirm(`Unsaved changes will be dropped. Load ${pick ? `"${pick}"` : 'the game without a project'}?`)) return;
    await source.project('open', { name: pick });
    this.reload(pick ? `Project "${pick}" loaded.` : 'No project open: saves go straight to the game.');
  }

  async apply(preselect = null) {
    const { applied } = await source.projects();
    let pick = typeof preselect === 'string' && preselect.trim() ? preselect.trim() : null;
    let revertOthers = !!pick && !!applied?.name;
    if (!pick) {
      pick = await this.pick({
        title: 'Apply a project to the game', ok: 'Next…',
        hint: 'Copies the project\'s files into the game. Originals are backed up the first time a file is changed, so Restore originals can always undo it.',
        option: applied?.name ? `Take "${applied.name}" out first: restore the files the chosen project leaves out to their pre-project versions` : null,
      });
      if (!pick) return;
      revertOthers = !!this.dialog.querySelector('#pd-revert')?.checked;
    }
    // Never stop without a word: say why Apply did not go on.
    const stopped = why => { this.ctx.setStatus(`Apply stopped: ${why}`, true); this.ctx.toast(`Apply stopped: ${why}`, true); };
    const saving = this.ctx.finishSave();
    if (saving) {
      this.ctx.setStatus('Apply is waiting for the save in progress to finish…');
      if (!(await saving)) return stopped('the save before it was cancelled or failed. Nothing was applied.');
    }
    if (pick === this.open && this.ctx.pending().total) {
      if (confirm(`"${pick}" has unsaved changes. Save them into the project first?\n\nOK: save, then apply. Cancel: apply what was saved last.`)) {
        if (!(await this.ctx.save({ quiet: true }))) return stopped('saving the unsaved changes was cancelled or failed. Nothing was applied.');
      }
    }
    if (pick === this.open && !(await this.ctx.checkScenes(pick))) {
      this.ctx.setStatus('Apply stopped to look at the cutscenes. Nothing was applied.');
      return;
    }
    this.ctx.setStatus(`Preparing to apply "${pick}"…`);
    const request = this.ctx.info().applyProgressVersion ? runProjectApply : body => source.project('apply', body);
    let plan = await request({ name: pick, dryRun: true, revertOthers });
    if (!plan) return stopped('the Apply preview could not be prepared (see the message it showed).');
    let restoredFirst = false;
    if (plan.unrecorded) {
      const choice = this.unrecordedInstall(plan.unrecorded, pick);
      if (choice === 'stop') { this.ctx.setStatus('Apply cancelled. Nothing was changed.'); return; }
      if (choice === 'restore') {
        this.ctx.setStatus('Restoring the original game files before Apply…');
        try { await source.restore(); } catch (err) { return stopped(`Restore originals failed: ${err.message} Nothing was applied.`); }
        restoredFirst = true;
        plan = await request({ name: pick, dryRun: true, revertOthers });
        if (!plan) return this.reload('Original game files restored, but the Apply preview could not be prepared. Nothing was applied.');
      }
    }
    const write = plan.files.filter((f) => f.status !== 'same').map((f) => f.path);
    const same = plan.files.filter((f) => f.status === 'same').length;
    const others = revertOthers ? plan.others : [...new Set([...(plan.classRestore ?? []), ...(plan.weaponRestore ?? []), ...(plan.spellRestore ?? []), ...(plan.levelCapRestore ?? []), ...(plan.aiChoiceRestore ?? []), ...(plan.dorgaluaXLRestore ?? []), ...(plan.pspSpriteRestore ?? []), ...(plan.encounterRestore ?? []), ...(plan.guestRetreatRestore ?? []), ...(plan.expandedLoadoutRestore ?? []), ...(plan.addonRestore ?? [])])];
    const runtimeFiles=plan.runtime?.changed??[];
    // A loader taken over from an earlier install still needs this Apply to record it.
    if (!write.length && !others.length && !runtimeFiles.length && !plan.runtime?.adopted?.length) {
      const same = `Everything in "${pick}" is already in the game.`;
      if (restoredFirst) return this.reload(`Original game files restored. ${same}`);
      this.ctx.setStatus(same); this.ctx.toast(same); return;
    }
    const text = [
      `Apply "${pick}" to the game in:\n${this.ctx.info().dataRoot}`,
      plan.pspSpriteCount ? 'Retro Sprite Mod · F5 switches unit sprites and world-map Denam. F6 switches battlefield terrain and objects.' : '',
      plan.pspSpriteRestore?.length ? 'Restores '+plan.pspSpriteRestore.length+' archives written by the previous filter beta.' : '',
      write.length ? `Writes ${plural(write.length, 'file')}:\n${list(write)}` : 'Writes no files.',
      same ? `Already in the game: ${plural(same, 'file')}.` : '',
      plan.changed.length ? `Changed in the game since "${pick}" was saved (by another mod or a direct save). Applying replaces them:\n${list(plan.changed)}` : '',
      others.length ? `Restore ${plural(others.length, 'file')} to the pre-project game data:\n${list(others)}` : '',
      plan.runtime?.adopted?.length ? `Takes over the menu loader an earlier editor install left beside the game (this editor folder had no record of it), so this Apply can update or remove it: ${plan.runtime.adopted.join(', ')}.` : '',
      runtimeFiles.length ? `Updates menu runtime files beside the game executable: ${runtimeFiles.join(', ')}.\nEnabled: ${(plan.runtime.enabled??[]).join(', ')||'normal game behaviour'}. Close the game before applying; these changes take effect on the next launch.` : '',
      plan.skippedSaves?.length ? `Mod compatibility could only be checked in part or could not be checked for these saves. Keep any mods those saves rely on before loading them.\n${list(plan.skippedSaves)}` : '',
      plan.saveNotes?.length ? `Saves still holding content this Apply removes:\n${list(plan.saveNotes)}\nRemoved content may appear as placeholders when you load an affected save.` : '',
      'Originals are backed up the first time a file is changed.',
    ].filter(Boolean).join('\n\n');
    if (!confirm(text)) {
      if (restoredFirst) return this.reload('Original game files restored. Apply cancelled.');
      this.ctx.setStatus('Apply cancelled. Nothing was changed.'); return;
    }
    const r = await request({ name: pick, revertOthers });
    if (!r) return;
    await this.ctx.refreshInfo();
    const message = `Applied "${pick}": ${plural(r.written.length, 'file')} written${r.reverted.length ? `, ${r.reverted.length} put back to the original` : ''}${r.runtimeFiles?.length ? `, ${r.runtimeFiles.length} menu runtime files updated` : ''}.`;
    this.ctx.setStatus(message);
    if (this.ctx.pending().total) this.ctx.toast(`${message} Reload the editor before editing those files.`);
    else this.reload(message);
  }

  /**
   * The game has the editor's menu loader, but this editor folder has no record of the
   * project that installed it (a new editor folder, or projects copied without the
   * hidden state file). Its changes may still be in the game files, and a new Apply
   * would build on them. Returns 'restore', 'apply' or 'stop'.
   */
  unrecordedInstall({ loader, restorable }, pick) {
    const why = `This game has the menu loader from an earlier editor install (${loader.join(', ')}), but this editor folder has no record of the project it applied. That happens with a new editor folder, or when the projects folder was copied without its hidden files.\n\nThe game files may still hold that project's changes (for example the Class EXP menus). Applying now builds "${pick}" on top of them, and taking mods out later would put those leftovers back instead of the originals.`;
    if (restorable.length) {
      if (confirm(`${why}\n\nRestore originals first? This puts ${plural(restorable.length, 'file')} back from this editor's backups and removes the old loader, then Apply continues:\n${list(restorable)}\n\nOK: restore originals, then apply (recommended). Cancel: other choices.`)) return 'restore';
      return confirm(`Apply "${pick}" on top of the current game files without restoring originals?\n\nOK: apply anyway. Cancel: stop, nothing is changed.`) ? 'apply' : 'stop';
    }
    return confirm(`${why}\n\nThis editor folder has no backups of those files, so it can't put them back itself. To start clean, do one of these first:\n• Close the editor and copy the old editor folder's projects folder (with its hidden files) and backups folder into this one, then open the editor again.\n• In Steam, right-click Tactics Ogre: Reborn → Properties → Installed Files → Verify integrity of game files, then Apply again. Apply takes over the old loader.\n\nOK: apply anyway, on top of the current game files. Cancel: stop, nothing is changed.`) ? 'apply' : 'stop';
  }

  /**
   * The project picker. Resolves to a project name, null for the "none" choice,
   * or undefined when cancelled. `option` adds a checkbox (ticked) under the list.
   */
  async pick({ title, ok, hint, none = null, option = null, exclude = null }) {
    const { projects, open, applied } = await source.projects();
    const d = this.dialog;
    d.querySelector('#pd-title').textContent = uiText(title);
    d.querySelector('#pd-hint').textContent = uiText(hint ?? '');
    d.querySelector('#pd-ok').textContent = uiText(ok);
    const rows = projects.filter(p => p.name !== exclude).map((p) => {
      const badges = [p.name === open && 'open', p.name === applied?.name && 'in the game', p.menuMods && 'menu controls'].filter(Boolean);
      return `<label class="pd-item"><input type="radio" name="pd-pick" value="${esc(p.name)}">
        <span class="pd-name">${esc(p.name)}${badges.map((b) => ` <span class="pd-badge">${b}</span>`).join('')}</span>
        <span class="pd-meta">${plural(p.files.length, 'file')}${p.saved ? ` · saved ${esc(p.saved)}` : ''}</span></label>`;
    });
    if (none) rows.push(`<label class="pd-item"><input type="radio" name="pd-pick" value=""><span class="pd-name">${esc(uiText(none))}${open ? '' : ' <span class="pd-badge">open</span>'}</span></label>`);
    const listBox = d.querySelector('#pd-list');
    listBox.innerHTML = rows.length ? rows.join('') : '<p class="muted">No projects yet. Make one with New project or Save project as.</p>';
    const radios = [...listBox.querySelectorAll('input[name="pd-pick"]')];
    const preferred = radios.find((r) => r.value === (open ?? '')) ?? radios[0];
    if (preferred) preferred.checked = true;
    d.querySelector('#pd-ok').disabled = !radios.length;
    d.querySelector('#pd-options').innerHTML = option ? `<label class="check"><input type="checkbox" id="pd-revert" checked> ${esc(option)}</label>` : '';
    d.returnValue = '';
    d.showModal();
    (preferred ?? d.querySelector('#pd-ok')).focus();
    await new Promise((resolve) => d.addEventListener('close', resolve, { once: true }));
    if (d.returnValue !== 'ok') return undefined;
    const chosen = radios.find((r) => r.checked);
    if (!chosen) return undefined;
    return chosen.value || null;
  }
}
