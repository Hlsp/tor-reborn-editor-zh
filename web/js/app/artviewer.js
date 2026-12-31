import {PORTRAIT_SIZE_HELP}from '../ui/portraithelp.js';
import {artExportReadme}from '../game/artexportreadme.js';
import {characterExtraArchives,characterPortraitArchives,isCharacterHelperTexture}from '../game/artcharacterexport.js';
import {canImportTexture}from '../game/artcolour.js';
import {isPortraitAsset}from '../game/artportraitfit.js';
import {ART_CATEGORIES,artFiles,readArtArchive,artAnimationBank,safeArtName} from '../game/artassets.js';
import {artPNG,artZIP,sha256} from '../lib/artfiles.js';
import {artPixels} from '../ui/artpixels.js';
import {rgbaCanvas} from '../ui/texcanvas.js';
import {actionImages,sampleAction} from '../game/sceneanimations.js';
import {BODY_ACTION_NAMES} from '../game/battleactions.js';
import {source} from '../game/source.js';
import {iconName,iconArchivePath} from '../game/customicons.js';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const textFile=(name,value)=>({name,data:new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value,null,2))});
const family=path=>path.split('/').pop().replace(/\.dat$/i,'').replace(/\d\d$/,'');
const categoryForPath=path=>{if(!path)return null;if(path.startsWith('object/'))return 'characters';const name=path.split('/').pop().toLowerCase();if(path.startsWith('menu/texture_x4/'))return name==='skill_icon.dat'?'skills':name==='spell_icon.dat'?'spells':name==='finishblow_icon.dat'?'finishers':name==='itemicon.dat'?'items':'menus';if(path==='menu/menu_classface.dat')return 'portraits';if(path.startsWith('bg/'))return 'maps';if(path.startsWith('event/scene/'))return 'scenes';if(path==='battle/battle_data_release.dat')return 'shared';if(path.startsWith('effect/global/'))return 'effects';return null;};
const describe=a=>`${a.width} × ${a.height} · ${a.kind==='indexed'?`${a.bpp} 位索引色`:({0:'RGBA 全彩',7:'BC1',8:'BC2',9:'BC3',13:'BC7'}[a.format]??'纹理')}`;
const locator=a=>a.locator.map(p=>p.type==='pakd'?`条目 ${p.index} [0x${p.id.toString(16)}]`:p.type==='arc'?p.name:p.type==='btx'?`BTX +0x${p.offset.toString(16)}`:p.type==='efx'?p.key:p.type).join(' → ');
function download(name,data,type){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
const ART_LAYOUT=`<header class="art-top">
  <div class="art-hero">
    <div class="art-hero-text">
      <span class="art-kicker">美术资源工作台</span>
      <h1 id="art-title">美术资源</h1>
      <p>浏览游戏原始美术，或导入、新建自己的美术资源。所有改动先保存在项目里，<b>不会直接修改游戏</b>；确认效果后，再到顶部“文件 → 应用到游戏”。</p>
    </div>
  </div>
  <div class="art-flow-row">
    <div class="art-flow" aria-label="美术资源操作步骤">
      <span><b>1</b> 选择/导入</span><i aria-hidden="true">→</i>
      <span><b>2</b> 预览确认</span><i aria-hidden="true">→</i>
      <span><b>3</b> 保存到项目</span><i aria-hidden="true">→</i>
      <span><b>4</b> 文件 → 应用到游戏</span>
    </div>
    <div class="art-destination" data-destination>正在读取当前项目…</div>
  </div>
  <div class="art-toolbars">
    <div class="art-tool-group art-tool-primary">
      <span class="art-group-title">导入资源（从这里开始）</span>
      <div class="art-btn-row">
        <button data-import-zip class="primary" title="导入由“导出资源包”或“导出角色包”生成的 ZIP，适合新手">导入资源包…</button>
        <button data-import-png title="把 PNG 替换到左侧当前选中的图像">导入 PNG…</button>
        <button data-import-character>导入角色…</button>
        <button data-import-look>导入外观…</button>
      </div>
    </div>
    <div class="art-tool-group">
      <span class="art-group-title">新建内容</span>
      <div class="art-btn-row">
        <button data-new-character title="创建新角色…">新角色…</button>
        <button data-new-class title="创建新职业…">新职业…</button>
        <button data-new-ability title="创建技能或法术…">新技能/法术…</button>
        <button data-new-equipment title="创建道具或装备…">新道具/装备…</button>
        <button data-new-icon title="添加新图标…">新图标…</button>
      </div>
    </div>
    <details class="art-more-tools">
      <summary>导出 / 辅助工具</summary>
      <div class="art-more-body">
        <div class="art-tool-group">
          <span class="art-group-title">导出当前资源</span>
          <div class="art-btn-row">
            <button data-png disabled>导出 PNG</button>
            <button data-package disabled>导出资源包</button>
            <button data-character disabled>导出角色包</button>
          </div>
        </div>
        <div class="art-tool-group">
          <span class="art-group-title">辅助与批量工具</span>
          <div class="art-btn-row">
            <button data-batch-helper>批量生成角色辅助图像…</button>
            <button data-helper>精灵图辅助工具…</button>
          </div>
        </div>
        <details class="art-package-options">
          <summary>角色包导出选项</summary>
          <div class="art-option-grid">
            <label><input type="checkbox" data-export-faces> 头像图标</label>
            <label><input type="checkbox" data-export-masks> 光环 / 透明遮罩</label>
            <label><input type="checkbox" data-export-class> 职业变更立绘</label>
          </div>
          <small>仅在“导出角色包”时附加的可选 PNG，默认关闭。导入修改后的身体图像后，可用“批量生成角色辅助图像”重新生成；原生源文件会保留。</small>
        </details>
      </div>
    </details>
    <button data-close class="art-dialog-close" aria-label="关闭">关闭</button>
  </div>
</header>
<div class="art-workspace">
  <aside class="art-browser">
    <div class="art-pane-head"><h2>资源浏览</h2><p>按分类查找游戏原始文件</p></div>
    <label class="art-field"><span>资源分类</span><select data-category aria-label="资源分类">${ART_CATEGORIES.map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select></label>
    <label class="art-field"><span>搜索文件</span><input data-file-search type="search" placeholder="搜索角色或文件…" aria-label="搜索美术文件"></label>
    <p data-file-count class="art-count"></p>
    <div data-files class="art-scroll" aria-label="美术文件"></div>
  </aside>
  <section class="art-main">
    <header class="art-main-head"><div><h2 data-title>选择资源包</h2><p data-scope class="art-scope"></p></div></header>
    <div class="art-controls art-view-controls">
      <label class="art-field"><span>调色板</span><select data-palette aria-label="美术调色板"></select></label>
      <label class="art-field"><span>缩放</span><select data-zoom aria-label="美术缩放"><option value="fit">适应窗口</option><option value="1">100%</option><option value="2">200%</option><option value="4">400%</option><option value="8">800%</option></select></label>
      <label class="art-check"><input data-guides type="checkbox"> 显示脚底锚点（动画）</label>
    </div>
    <div data-animation class="art-controls art-anim-controls" hidden>
      <label class="art-field"><span>动画</span><select data-action aria-label="美术动画"></select></label>
      <label class="art-field"><span>朝向</span><select data-facing aria-label="美术朝向"><option value="0">方向 1</option><option value="1">方向 2</option><option value="2">方向 3</option><option value="3">方向 4</option></select></label>
      <label class="art-check"><input data-playing type="checkbox" checked> 播放</label>
      <div class="art-btn-row"><button data-preview>预览动画</button><button data-sheet>显示图像表</button></div>
    </div>
    <div data-stage class="art-stage"><p>从左侧选择一个资源包，查看其中的原生图像。</p></div>
    <p data-caption class="art-caption"></p>
    <p data-progress class="art-progress" role="status"></p>
    <details class="art-details"><summary>资源详情与关联文件</summary><div data-details></div></details>
    <p class="hint">读取当前保存的项目文件覆盖在游戏数据之上；如需包含最新改动，请先保存编辑器。导出保留原生尺寸，预览缩放不会改变图像。</p>
  </section>
  <aside class="art-resources">
    <div class="art-pane-head"><h2>资源包内图像</h2><p>选择具体图像进行预览</p></div>
    <label class="art-field"><span>搜索图像</span><input data-image-search type="search" placeholder="纹理名、遮罩、肖像…" aria-label="搜索美术图像"></label>
    <p data-image-count class="art-count"></p>
    <div data-images class="art-scroll" aria-label="美术图像"></div>
  </aside>
</div>`;

export class ArtViewer{
 constructor(ctx,mount=null){this.ctx=ctx;this.embedded=!!mount;this.generation=0;this.files=[];this.archive=null;this.selected=null;this.anim=null;this.busy=false;this.tick=0;this.fileThumbPromises=new Map();this.fileThumbUrls=new Map();this.fileThumbObserver=null;
  this.root=document.createElement('dialog');this.root.id='art-dialog';this.root.className='art-dialog';this.root.setAttribute('aria-labelledby','art-title');
  this.root.innerHTML=`<header class="art-heading"><div><h1 id="art-title">Art importer/exporter</h1><p>View, export and rebuild art into a separate project.</p></div><div class="art-heading-actions"><button data-png disabled>Export PNG</button><button data-package disabled>Export archive package</button><button data-character disabled>Export character package</button><button data-new-character>Create new character…</button><button data-new-class>Create new class…</button><button data-new-ability>Create skill or spell…</button><button data-new-equipment>Create item or equipment…</button><button data-new-icon>Add new icon…</button><button data-import-character>Import character…</button><button data-batch-helper>Batch character helpers…</button><button data-import-zip>Import package…</button><button data-import-look>Import appearance…</button><button data-import-png>Import PNG…</button><button data-helper>Sprite art helper…</button><button data-close aria-label="Close art viewer">Close</button></div></header><div class="art-package-options"><span>Character package extras</span><label><input type="checkbox" data-export-faces> Face icons</label><label><input type="checkbox" data-export-masks> Aura / alpha masks</label><label><input type="checkbox" data-export-class> Class-change pictures</label><small>Optional PNGs for Export character package. Off by default: regenerate them with Batch character helpers after importing changed body art. Native sources are retained.</small></div><div class="art-workspace"><aside class="art-browser"><label>Art category<select data-category aria-label="Art category">${ART_CATEGORIES.map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select></label><label>Search files<input data-file-search type="search" placeholder="Character or file name…" aria-label="Search art files"></label><p data-file-count class="muted"></p><div data-files class="art-scroll" aria-label="Art files"></div></aside><section class="art-main"><header><h2 data-title>Choose an archive</h2><p data-scope class="muted"></p></header><div class="art-controls"><label>Palette<select data-palette aria-label="Art palette"></select></label><label>Zoom<select data-zoom aria-label="Art zoom"><option value="fit">Fit</option><option value="1">100%</option><option value="2">200%</option><option value="4">400%</option><option value="8">800%</option></select></label><label><input data-guides type="checkbox"> Foot anchor (animation)</label></div><div data-animation class="art-controls" hidden><label>Animation<select data-action aria-label="Art animation"></select></label><label>Facing<select data-facing aria-label="Art facing"><option value="0">Direction 1</option><option value="1">Direction 2</option><option value="2">Direction 3</option><option value="3">Direction 4</option></select></label><label><input data-playing type="checkbox" checked> Play</label><button data-preview>Preview animation</button><button data-sheet>Show sheet</button></div><div data-stage class="art-stage"><p>Choose an archive to browse its native images.</p></div><p data-caption class="muted"></p><p data-progress role="status"></p><details><summary>Resource details and linked files</summary><div data-details></div></details><p class="hint">Reads saved project files over the game. Save other editor changes first to include them. Exports keep native dimensions; preview zoom does not change the image.</p></section><aside class="art-resources"><label>Search images<input data-image-search type="search" placeholder="Texture name, mask, portrait…" aria-label="Search art images"></label><p data-image-count class="muted"></p><div data-images class="art-scroll" aria-label="Art images"></div></aside></div>`;
  if(this.embedded){this.root.classList.add('art-embedded');this.root.innerHTML=ART_LAYOUT;mount.replaceChildren(this.root);}else document.body.append(this.root);
  this.$('[data-close]').onclick=()=>this.root.close();this.root.addEventListener('close',()=>{if(!this.embedded){this.generation++;cancelAnimationFrame(this.raf);this.anim=null;}});
  // Keep the underlying battle/cutscene keyboard handlers out of the modal.
  this.root.addEventListener('keydown',e=>{if(e.key!=='Escape')e.stopPropagation();});
  this.$('[data-category]').onchange=()=>this.loadCategory();this.$('[data-file-search]').oninput=()=>this.renderFiles();this.$('[data-image-search]').oninput=()=>this.renderImages();
  this.$('[data-palette]').onchange=()=>this.renderAsset();this.$('[data-zoom]').onchange=()=>this.resize();this.$('[data-guides]').onchange=()=>this.drawAnimation();
  this.$('[data-preview]').onclick=()=>this.startAction();this.$('[data-action]').onchange=()=>this.startAction();this.$('[data-facing]').onchange=()=>{this.tick=0;this.drawAnimation();};this.$('[data-sheet]').onclick=()=>{this.anim=null;cancelAnimationFrame(this.raf);this.renderAsset();};
  for(const [selector,fn]of [['[data-png]',()=>this.exportPNG()],['[data-package]',()=>this.exportPackage(false)],['[data-character]',()=>this.exportPackage(true)]])this.$(selector).onclick=()=>this.runExport(fn);
  for(const [selector,mode]of [['[data-new-character]','new-character'],['[data-new-class]','new-class'],['[data-new-ability]','new-ability'],['[data-new-equipment]','new-equipment'],['[data-new-icon]','new-icon'],['[data-import-character]','character'],['[data-batch-helper]','batch'],['[data-import-zip]','package'],['[data-import-look]','appearance'],['[data-import-png]','png'],['[data-helper]','helper']])this.$(selector).onclick=async()=>{const {ArtImporter}=await import('./artimporter.js');this.importer??=new ArtImporter(this);await this.importer.open(mode);};
  this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(this.$('[data-stage]'));
 }
 $(s){return this.root.querySelector(s);}
 async open(){if(!this.root.open){if(this.embedded)this.root.show();else this.root.showModal();}if(!this.embedded)this.$('[data-close]').focus();void source.info().then(info=>this.renderDestination(info)).catch(()=>{});if(!this.files.length)await this.loadCategory();else if(!this.archive)await this.openFile(this.files[0]);else{this.renderFiles();this.renderImages();this.buttons();this.renderAsset();this.resize();}}
 status(s,error=false){this.$('[data-progress]').textContent=s;this.$('[data-progress]').classList.toggle('error',error);}
 renderDestination(info){const el=this.$('[data-destination]');if(!el)return;if(info?.project){const root=(info.projectRoot??'editor/projects').replace(/\\/g,'/').replace(/\/$/,'');const path=`${root}/${info.project}`;el.classList.add('open-project');el.innerHTML=`<span class="art-destination-dot" aria-hidden="true"></span><span>当前项目 <b>${esc(info.project)}</b> · 保存位置 <code title="${esc(path)}">${esc(path)}</code></span>`;}else{el.classList.remove('open-project');el.innerHTML='<span class="art-destination-dot" aria-hidden="true"></span><span><b>当前未打开项目</b> · 导入或新建时会创建一个新项目并自动打开</span>';}}
 async loadCategory(){
  if(this.busy)return;const pendingFile=sessionStorage.getItem('tor-editor:return-art-file');if(pendingFile){sessionStorage.removeItem('tor-editor:return-art-file');const pendingCategory=categoryForPath(pendingFile);if(pendingCategory)this.$('[data-category]').value=pendingCategory;}
  const gen=++this.generation;this.anim=null;cancelAnimationFrame(this.raf);this.archive=null;this.selected=null;this.previewDefinition=null;this.$('[data-animation]').hidden=true;this.$('[data-caption]').textContent='';this.status('');this.buttons();this.$('[data-images]').replaceChildren();this.$('[data-image-count]').textContent='';this.$('[data-stage]').textContent='Loading art files…';this.$('[data-file-search]').value='';
  try{const [files,info]=await Promise.all([artFiles(this.$('[data-category]').value,this.ctx.lang()),source.info()]);if(gen!==this.generation)return;this.customIcons=info.customIcons??[];this.renderDestination(info);this.files=files.sort((a,b)=>a.path.split('/').length-b.path.split('/').length||a.path.localeCompare(b.path,undefined,{numeric:true}));this.renderFiles();const pending=pendingFile?this.files.find(f=>f.path===pendingFile):null;if(pending)await this.openFile(pending);else if(files.length)await this.openFile(this.files[0]);else this.$('[data-stage]').textContent='此分类中没有文件。';}catch(e){if(gen===this.generation)this.status(e.message,true);}
 }
 renderFiles(){const q=this.$('[data-file-search]').value.toLowerCase(),list=this.$('[data-files]');this.fileThumbObserver?.disconnect();this.fileThumbObserver=null;list.replaceChildren();const filtered=this.files.filter(f=>f.path.toLowerCase().includes(q));this.$('[data-file-count]').textContent=`${filtered.length} 个文件`;
  const scopeLabel=f=>{const parts=f.path.split('/');const parent=parts.at(-2)??'';if(/^[a-z]{2}-[a-z]{2}$/i.test(parent)){const names={'zh-cn':'简体中文','zh-tw':'繁体中文','en-us':'英语','ja-jp':'日语','ko-kr':'韩语','de-de':'德语','fr-fr':'法语','es-es':'西班牙语'};return `${names[parent.toLowerCase()]??parent} 本地化版本`;}if(f.path.startsWith('menu/texture_x4/'))return '通用版本 · 全部语言共用';return parts.slice(0,-1).join('/');};
  if(!filtered.length){const empty=document.createElement('p');empty.className='art-empty';empty.textContent='没有匹配的文件，请尝试清空搜索或切换分类。';list.append(empty);return;}
  const targets=new WeakMap();this.fileThumbTargets=targets;
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;observer.unobserve(entry.target);this.fillFileThumb(entry.target);}},{root:list,rootMargin:'140px 0px'}):null;this.fileThumbObserver=observer;
  for(const f of filtered){const b=document.createElement('button');b.type='button';b.className='art-entry art-file-entry'+(f.path===this.archive?.path?' active':'');b.innerHTML=`<span class="art-file-thumb" aria-hidden="true"></span><span class="art-file-text"><strong>${esc(f.name)}</strong><small>${esc(scopeLabel(f))}</small><small class="art-file-path">${esc(f.path.replace(/\/[^/]+$/,''))}</small></span>`;b.onclick=()=>this.openFile(f);b.disabled=this.busy;list.append(b);const holder=b.querySelector('.art-file-thumb');const cached=this.fileThumbUrls.get(f.path);if(cached){this.setFileThumb(holder,cached);}else if(holder){targets.set(holder,f.path);if(observer)observer.observe(holder);else this.fillFileThumb(holder);}}}
 fillFileThumb(holder){const path=this.fileThumbTargets?.get(holder);if(!path||!holder.isConnected)return;let pending=this.fileThumbPromises.get(path);if(!pending){pending=this.loadFileThumb(path).then(url=>{if(url)this.fileThumbUrls.set(path,url);return url;}).catch(()=>null);this.fileThumbPromises.set(path,pending);}pending.then(url=>{if(!holder.isConnected)return;if(url)this.setFileThumb(holder,url);else{holder.classList.add('missing');holder.textContent='—';}});}
 setFileThumb(holder,url){holder.classList.remove('missing');holder.innerHTML=`<img src="${url}" alt="" loading="lazy" decoding="async">`;}
 async loadFileThumb(path){const archive=await readArtArchive(path);const asset=archive.assets.find(item=>item.width>0&&item.height>0);if(!asset)return null;const palette=asset.kind==='indexed'?(asset.palettes[0]??this.ctx.tables()?.palette(0)):null;const image=rgbaCanvas(asset.width,asset.height,artPixels(asset,palette));const scale=Math.min(1,64/Math.max(image.width,image.height));const thumb=document.createElement('canvas');thumb.width=Math.max(1,Math.round(image.width*scale));thumb.height=Math.max(1,Math.round(image.height*scale));const context=thumb.getContext('2d');context.imageSmoothingEnabled=false;context.drawImage(image,0,0,thumb.width,thumb.height);return thumb.toDataURL('image/png');}
 async openFile(file){
  if(this.busy)return;const gen=++this.generation;this.anim=null;cancelAnimationFrame(this.raf);this.archive=null;this.selected=null;this.previewDefinition=null;this.$('[data-animation]').hidden=true;this.$('[data-caption]').textContent='';this.status('');this.buttons();this.$('[data-images]').replaceChildren();this.$('[data-stage]').textContent='Reading native art…';this.status('');this.$('[data-title]').textContent=file.name;
  try{const archive=await readArtArchive(file.path);if(gen!==this.generation||!this.root.open)return;let animationBank=null;
   if(file.path.startsWith('object/'))try{animationBank=await artAnimationBank(family(file.path));}catch(e){archive.warnings.push('Body animation preview unavailable: '+e.message);}
   if(gen!==this.generation||!this.root.open)return;this.archive=archive;this.animationBank=animationBank;this.$('[data-scope]').textContent=file.path;this.$('[data-image-search]').value='';this.renderFiles();this.renderImages();this.buttons();if(archive.assets.length)this.selectAsset(archive.assets[0]);else this.$('[data-stage]').textContent='No supported images in this archive. Other resources are preserved in package exports.';
   if(archive.warnings.length)this.status(`${archive.warnings.length} resource notes; see details.`);
  }catch(e){if(gen===this.generation){this.$('[data-stage]').textContent='Could not read this archive.';this.status(e.message,true);}}
 }
 renderImages(){const list=this.$('[data-images]');this.thumbObserver?.disconnect();this.thumbObserver=null;list.replaceChildren();this.imageElements=new Map();if(!this.archive){this.$('[data-image-count]').textContent='';return;}const labels = new Map((this.customIcons ?? []).filter(icon => iconArchivePath(icon.bank) === this.archive.path)
   .map(icon => [iconName(icon.bank, icon.id), icon.label]));
  const q=this.$('[data-image-search]').value.toLowerCase(),assets=this.archive.assets.filter(a=>`${labels.get(a.name)??''} ${a.name} ${locator(a)}`.toLowerCase().includes(q));this.$('[data-image-count]').textContent=`${assets.length} 张图像 · ${this.archive.sequences.length} 个动画序列`;
  if(!assets.length){const empty=document.createElement('p');empty.className='art-empty';empty.textContent='没有匹配的图像，请尝试清空搜索或换一个资源文件。';list.append(empty);return;}
  const targets=new WeakMap();this.thumbTargets=targets;
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.isIntersecting)continue;observer.unobserve(entry.target);this.fillThumb(entry.target);}},{root:list,rootMargin:'180px 0px'}):null;this.thumbObserver=observer;
  for(const a of assets){const b=document.createElement('button');b.type='button';b.className='art-entry art-asset-entry'+(a===this.selected?' active':'');b.dataset.assetId=String(a.id);const title=labels.get(a.name)??(a.name.startsWith('Indexed sheet')?a.name.replace('Indexed sheet','索引图像表'):a.name);b.title=`${title} · ${describe(a)}`;b.innerHTML=`<span class="art-thumb" aria-hidden="true"></span><span class="art-asset-text"><strong>${esc(title)}</strong><small>${describe(a)} · 图像 ${a.id+1}</small></span>`;b.onclick=()=>this.selectAsset(a);b.disabled=this.busy;list.append(b);this.imageElements.set(a.id,b);const holder=b.querySelector('.art-thumb');if(holder){targets.set(holder,a);if(observer)observer.observe(holder);else this.fillThumb(holder);}}}
 fillThumb(holder){const asset=this.thumbTargets?.get(holder);if(!asset||!holder.isConnected)return;try{const palette=asset.kind==='indexed'?(asset.palettes[0]??this.ctx.tables()?.palette(0)):null;holder.replaceChildren(rgbaCanvas(asset.width,asset.height,artPixels(asset,palette)));}catch{holder.classList.add('missing');holder.textContent='?';}}
 highlightImageSelection(){for(const [id,button]of this.imageElements??[])button.classList.toggle('active',id===this.selected?.id);}
 palette(){if(!this.selected||this.selected.kind!=='indexed')return null;const n=Number(this.$('[data-palette]').value);return this.selected.palettes.length?this.selected.palettes[n]:this.ctx.tables()?.palette(n);}
 selectAsset(a){this.selected=a;this.anim=null;cancelAnimationFrame(this.raf);const select=this.$('[data-palette]');select.replaceChildren();
  const count=a.kind==='indexed'?(a.palettes.length||this.ctx.tables()?.palettes?.length||0):0;
  for(let i=0;i<count;i++){const o=document.createElement('option');o.value=i;o.textContent=a.palettes.length?`本地调色板 ${i}`:`${i} · ${['玩家','巴克拉姆','加尔加斯坦','不死族','解放军','盗贼','其他'][i]??'调色板'}`;select.append(o);}if(!count){const o=document.createElement('option');o.textContent='全彩';select.append(o);}select.disabled=!count;if(count&&!a.palettes.length){const match=/([0-9]{2})\.dat$/i.exec(this.archive.path);if(match&&Number(match[1])<count)select.value=Number(match[1]);}
  this.highlightImageSelection();this.setupActions();this.renderAsset();this.buttons();this.details();}
 setupActions(){const a=this.selected,s=this.$('[data-action]');s.replaceChildren();this.previewDefinition=null;this.previewImages=null;
  if(a?.kind==='indexed'&&this.animationBank){this.previewDefinition=this.animationBank.definition;this.previewImages=this.archive.assets.filter(a=>a.kind==='indexed').map(a=>a.raw);for(let i=0;i<this.previewDefinition.slots.length/4;i++)if(this.previewDefinition.slots.slice(i*4,i*4+4).some(Boolean)){const o=document.createElement('option');o.value=i;o.textContent=BODY_ACTION_NAMES[i]??`Body action ${i}`;s.append(o);}}
  else if(a?.kind==='indexed'){
   const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y);let best=null,score=-1;
   for(const seq of this.archive.sequences){let n=0;while(n<Math.min(a.locator.length,seq.locator.length)&&same(a.locator[n],seq.locator[n]))n++;if(n>score){score=n;best=seq;}}
   if(best&&score>=1){this.previewDefinition=best.definition;this.previewImages=this.archive.assets.filter(x=>x.kind==='indexed'&&a.locator.slice(0,score).every((v,i)=>same(v,x.locator[i]))).map(x=>x.raw);for(let i=0;i<best.definition.slots.length;i++)if(best.definition.slots[i]){const o=document.createElement('option');o.value=i;o.textContent=`Sequence ${i}`;s.append(o);}this.sceneSequence=true;}
  }
  this.sceneSequence=!this.animationBank;this.$('[data-animation]').hidden=!s.options.length;
 }
 renderAsset(){if(!this.selected)return;if(this.anim){this.startAction();return;}try{const a=this.selected,c=rgbaCanvas(a.width,a.height,artPixels(a,this.palette()));this.$('[data-stage]').replaceChildren(c);this.$('[data-caption]').textContent=`图像 ${a.id+1} · ${describe(a)} · 原生图像表 / 纹理`;this.resize();}catch(e){this.$('[data-stage]').textContent=e.message;this.status('无法预览；原始资源仍保留在资源包导出中。',true);}}
 resize(){const canvas=this.$('[data-stage] canvas');if(!canvas)return;const box=this.$('[data-stage]'),zoom=this.$('[data-zoom]').value,scale=zoom==='fit'?Math.min((box.clientWidth-32)/canvas.width,(box.clientHeight-32)/canvas.height,4):Number(zoom);canvas.style.width=`${Math.max(1,canvas.width*scale)}px`;canvas.style.height=`${Math.max(1,canvas.height*scale)}px`;}
 startAction(){cancelAnimationFrame(this.raf);try{const action=Number(this.$('[data-action]').value),slots=this.sceneSequence?[this.previewDefinition.slots[action]]:this.previewDefinition.slots.slice(action*4,action*4+4),definition={...this.previewDefinition,slots},frames=actionImages({definition,images:this.previewImages}, {x:0,y:8},this.palette());this.anim={definition,frames};this.tick=0;this.lastFrame=performance.now();this.drawAnimation();const loop=now=>{if(!this.root.open||!this.anim)return;if(this.$('[data-playing]').checked)this.tick+=(now-this.lastFrame)*.06;this.lastFrame=now;this.drawAnimation();this.raf=requestAnimationFrame(loop);};this.raf=requestAnimationFrame(loop);}catch(e){this.anim=null;this.status('当前预览不支持此动画：'+e.message,true);this.renderAsset();}}
 drawAnimation(){if(!this.anim)return;const {definition,frames}=this.anim,duration=Math.max(1,...definition.slots.map(s=>s?.length??0)),state=sampleAction(definition,Number(this.$('[data-facing]').value),this.tick%duration),frame=state&&!state.hidden?frames[state.frame]:null;
  const first=frames.find(Boolean);if(!first)return;let c=this.$('[data-stage] canvas');if(!c||c.width!==first.width+64||c.height!==first.height+64){c=document.createElement('canvas');c.width=first.width+64;c.height=first.height+64;this.$('[data-stage]').replaceChildren(c);this.resize();}
  const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);if(frame){const image=frame.canvas??=rgbaCanvas(frame.width,frame.height,frame.rgba);ctx.save();ctx.translate(c.width/2,c.height/2);ctx.scale(state.flip?-1:1,state.flipY?-1:1);ctx.drawImage(image,-image.width/2,-image.height/2);ctx.restore();if(this.$('[data-guides]').checked){const x=c.width/2+(state.flip?-1:1)*((frame.pivotX??.5)-.5)*frame.width,y=c.height/2+(state.flipY?-1:1)*((1-(frame.pivot??0))-.5)*frame.height;ctx.strokeStyle='#36dbea';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x-5,y);ctx.lineTo(x+5,y);ctx.moveTo(x,y-5);ctx.lineTo(x,y+5);ctx.stroke();}}
  this.$('[data-caption]').textContent=`${this.$('[data-action]').selectedOptions[0]?.textContent} · 原生帧动画（原地预览） · 导出保留完整图像表`;
 }
 details(){const a=this.selected;if(!a||!this.archive)return;const related=this.archive.path.startsWith('object/')?this.files.filter(f=>family(f.path)===family(this.archive.path)):[];
  this.$('[data-details]').innerHTML=`<p><b>${esc(describe(a))}</b></p><p class="art-path">${esc(locator(a))}</p><p>${a.kind==='indexed'?(a.palettes.length?'此资源自带独立调色板。':'使用共享战斗调色板；重复颜色仍保留各自的原生索引。'):'全彩纹理；战斗精灵调色板不会改变此图像颜色。'}</p>${isPortraitAsset(this.archive.path,a)?PORTRAIT_SIZE_HELP:''}${related.length?`<p>关联角色文件（${related.length}）：</p><ul>${related.map(f=>`<li>${esc(f.name)}</li>`).join('')}</ul><p>角色导出会包含这些已保存的对象文件。过场副本不会自动扫描或包含；请在“过场美术”中导出场景自己的资源。</p>`:''}<p>资源包包含所有检测到的图像、原生动画元数据及未改动的源资源包。索引图像表可通过“导入 PNG”重新导入；肖像与图标可通过“导入 PNG”重建。使用“导入资源包”可一起重建受支持的编辑图像。</p>${this.archive.warnings.length?`<ul>${this.archive.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul>`:''}`;
 }
 buttons(){this.$('[data-import-character]').disabled=this.busy;this.$('[data-batch-helper]').disabled=this.busy;this.$('[data-import-zip]').disabled=this.busy;this.$('[data-png]').disabled=this.busy||!this.selected;this.$('[data-package]').disabled=this.busy||!this.archive;this.$('[data-character]').disabled=this.busy||!this.archive?.path.startsWith('object/');this.$('[data-category]').disabled=this.busy;this.$('[data-palette]').disabled=this.busy||!this.selected||this.selected.kind!=='indexed';this.$('[data-preview]').disabled=this.busy||!this.previewDefinition;this.$('[data-import-look]').disabled=this.busy;this.$('[data-import-png]').disabled=this.busy||!(this.selected?.kind==='indexed'||canImportTexture(this.selected));this.$('[data-helper]').disabled=this.busy||!canImportTexture(this.selected);}
 async runExport(fn){if(this.busy)return;this.busy=true;this.buttons();this.renderFiles();this.renderImages();try{await fn();}catch(e){this.status(e.message,true);}finally{this.busy=false;this.buttons();this.renderFiles();this.renderImages();}}
 async png(a,palette){return a.kind==='indexed'?artPNG(a.width,a.height,a.sheet.indices,palette??a.palettes[0]??this.ctx.tables()?.palette(0)):artPNG(a.width,a.height,artPixels(a));}
 async exportPNG(){const a=this.selected;download(`${safeArtName(this.archive.path.split('/').pop().replace(/\.[^.]+$/,''))}-${a.id+1}-${safeArtName(a.name)}.png`,await this.png(a,this.palette()),'image/png');this.status(a.kind==='indexed'?'Exported indexed PNG at native size. Use a package to keep metadata and original resources.':'Exported RGBA PNG at native size.');}
 async exportPackage(character){
  const current=this.archive,paths=character?this.files.filter(f=>family(f.path)===family(current.path)).map(f=>f.path):[current.path],files=[],choices={faces:!!this.$('[data-export-faces]').checked,masks:!!this.$('[data-export-masks]').checked,pictures:!!this.$('[data-export-class]').checked},targets=paths.map(path=>({path})),manifest={format:'tor-art-export',version:1,scope:character?'related-object-files':'single-archive',created:new Date().toISOString(),archives:[],characterOptions:character?choices:undefined,notes:['Use Import package to rebuild edited PNGs together. Native source archives and animation/palette metadata are retained for verification, not installed.','Cutscene copies outside the selected archives are not included.','Native animation metadata and unchanged source archives are retained.']};
  if(character){this.status('Finding linked menu artwork…');for(const extra of [...await characterExtraArchives(family(current.path),{...choices,classes:this.ctx.tables()?.tables.class}),...await characterPortraitArchives(family(current.path))])targets.push({path:extra.archive.path,archive:extra.archive,imageIDs:extra.imageIDs});if(!choices.faces||!choices.masks||!choices.pictures)manifest.notes.push('Helper-generated extras omitted from PNG export remain in the unchanged native sources. Rebuild affected menu art and silhouettes with Sprite art helper after changing body art.');}
  for(let pi=0;pi<targets.length;pi++){
   const target=targets[pi],path=target.path,archive=target.archive??(path===current.path?current:await readArtArchive(path)),prefix=`archive-${String(pi+1).padStart(3,'0')}`,entry={path,sha256:await sha256(archive.original),source:`${prefix}/source/${path.split('/').pop()}`,images:[],sequences:archive.sequences,warnings:[...archive.warnings]},assets=target.imageIDs?archive.assets.filter(a=>target.imageIDs.has(a.id)):archive.assets;files.push({name:entry.source,data:archive.original});
   for(const a of assets){if(!this.root.open)throw new Error('Export cancelled.');this.status(`Exporting file ${pi+1}/${targets.length}, image ${a.id+1}…`);const name=`${prefix}/images/${String(a.id+1).padStart(4,'0')}-${safeArtName(a.name)}.png`,palette=a.kind==='indexed'?(archive===current&&a===this.selected?this.palette():a.palettes[0]??this.ctx.tables()?.palette(0)):null,record={id:a.id,name:a.name,kind:a.kind,width:a.width,height:a.height,bpp:a.bpp,format:a.format,locator:a.locator,sourcePayloadSHA256:await sha256(a.raw)};
    if(character&&path.startsWith('object/')&&!choices.masks&&isCharacterHelperTexture(a)){record.omitted='helper-art-disabled';entry.images.push(record);continue;}
    try{files.push({name,data:await this.png(a,palette)});record.png=name;if(palette){record.paletteIndex=archive===current&&a===this.selected?Number(this.$('[data-palette]').value):0;record.paletteRGBA=[...palette];record.paletteSource=a.palettes.length?'embedded':'battle/battle_data_release.dat';const bin=`${prefix}/indices/${String(a.id+1).padStart(4,'0')}.bin`;files.push({name:bin,data:a.sheet.indices});record.indices=bin;record.indexSHA256=await sha256(a.sheet.indices);}}catch(e){record.exportError=e.message;entry.warnings.push(`${a.name}: ${e.message}`);}entry.images.push(record);if(a.id%8===0)await new Promise(r=>setTimeout(r,0));
   }manifest.archives.push(entry);
  }
  if(!this.root.open)throw new Error('Export cancelled.');const shared=this.ctx.tables()?.palettes;if(shared){files.push(textFile('palettes/battle-palettes.json',{source:'battle/battle_data_release.dat',pakdEntry:2,palettes:shared.map(p=>[...p])}));manifest.sharedPaletteFile='palettes/battle-palettes.json';}if(this.animationBank){files.push({name:'animation/body.sas3',data:this.animationBank.raw});manifest.bodyAnimation={family:this.animationBank.group,file:'animation/body.sas3',definition:this.animationBank.definition};}
  files.push(textFile('manifest.json',manifest));files.push(textFile('README.txt',artExportReadme(manifest,files)));
  download(`${safeArtName(family(current.path))}-${character?'character':'art'}-export.zip`,artZIP(files),'application/zip');const skipped=manifest.archives.reduce((n,a)=>n+a.images.filter(i=>i.exportError).length,0);const omitted=manifest.archives.reduce((n,a)=>n+a.images.filter(i=>i.omitted).length,0);this.status(`Exported ${targets.length} archive${targets.length===1?'':'s'} with metadata and unchanged sources.${omitted?` ${omitted} helper PNGs omitted.`:''}${skipped?` ${skipped} images could not be decoded; source data is preserved.`:''}`,!!skipped);
 }
}
