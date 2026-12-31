import { NAME_CATEGORY, nameList, nameDetail } from './unitnames.js';
import { referenceCategories,referenceList,referenceDetail } from './reference-tables.js';
import { uiText } from '../ui/interface-language.js';
import { mappedCategories, mappedList, mappedDetail } from './rule-tables.js';
import { GameRulesEditor, GAME_RULE_CATEGORY } from './gamerules.js';
import { LootSetEditor, LOOT_SET_CATEGORY } from './lootsets.js';
import{WarrenReportEditor}from'./warrenreport.js';

import{SkillRestrictionsEditor}from'./skillrestrictions.js';
import{EquipmentPermissionsEditor}from'./equipmentpermissions.js';
import{ShopHiringEditor}from'./shophiring.js';
import{EquipmentSetsEditor}from'./equipmentsets.js';
import { FormulaEditor, FORMULA_CATEGORY } from './formulas.js';
import { BuffCardEditor, BUFF_CARD_CATEGORY } from './buffcards.js';
import { StatCardEditor, STAT_CARD_CATEGORY } from './statcards.js';
// Small shared settings collected under Others. Per-unit finishers remain in Battles.
import{ConditionsData}from'../game/battleconditions.js';
import{duplicateBonusReward,encodeBonusReward,readBonusReward,rewardRow}from'../game/bonusrewards.js';
import{parseXlce,view}from'../lib/pakd.js';
import{createPicker}from'../ui/picker.js';
import{touchBattleData}from'../game/battledata.js';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export class OthersEditor{
 constructor(ed){this.ed=ed;this.lootSets=new LootSetEditor(ed);this.equipmentSets=new EquipmentSetsEditor(ed);this.hiring=new ShopHiringEditor(ed);this.permissions=new EquipmentPermissionsEditor(ed);this.restrictions=new SkillRestrictionsEditor(ed);this.warren=new WarrenReportEditor(ed);this.formulas=new FormulaEditor(ed);this.buffCards=new BuffCardEditor(ed);this.statCards=new StatCardEditor(ed);this.gameRules=new GameRulesEditor(ed);}
 first(){return 0;}
 model(){return new ConditionsData(this.ed.dat);}
 renderList(list,selected,filter,onSelect){
  const data=this.model(),q=filter.trim().toLowerCase();list.replaceChildren();
  const navigate=id=>{this.ed.filter='';const search=this.ed.root.querySelector('#data-search');if(search)search.value='';this.ed.selected=id;this.ed.renderList();this.ed.select(id);};
  if(selected<=0){
    const heading=document.createElement('p');heading.className='muted';heading.textContent='其他分类';list.append(heading);
    const categories = [
      ['奖励预设', 1, data.tables[70].count - 1],
      ['掉落组合', LOOT_SET_CATEGORY],
      ['单位名称', NAME_CATEGORY],
      ['装备组合', 1001, this.equipmentSets.count],
      ['商店', () => this.ed.openPanel('shop')],
      ['商店雇佣', 2000, 10],
      ['装备权限', 3001],
      ['技能限制', 4001],
      ['沃伦报告', 8000],
      ['游戏规则', GAME_RULE_CATEGORY],
      ['伤害公式', FORMULA_CATEGORY],
      ['增益卡牌', BUFF_CARD_CATEGORY],
      ['能力卡牌', STAT_CARD_CATEGORY],
      ...mappedCategories,
    ];
    const categoryButton = ([name, id, count]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'data-item others-category';
      button.innerHTML = `<span class="data-name">${esc(uiText(name))}</span>${count === undefined ? '' : `<span class="picker-id">${count}</span>`}`;
      if (typeof id === 'function') {
        if (id === this.ed.ctx.openWorldMap) {
          button.setAttribute('aria-haspopup', 'dialog');
          button.setAttribute('aria-controls', 'world-map');
        }
        button.onclick = id;
      } else {
        button.onclick = () => navigate(id);
      }
      return button;
    };
    const referenceHeading = document.createElement('h3');
    referenceHeading.className='rule-topic';
    referenceHeading.textContent='仅供参考（只读）';
    list.append(...categories.map(categoryButton), referenceHeading, ...referenceCategories.map(categoryButton));
    return;
  }
  const back=document.createElement('button');back.className='others-back ghost';back.textContent='← 返回分类';back.onclick=()=>navigate(0);list.append(back);
  if(selected>=NAME_CATEGORY && selected<NAME_CATEGORY+7)return nameList(this.ed,list,selected-NAME_CATEGORY,onSelect);
  if(referenceList(list,selected,filter,onSelect))return;
  if(mappedList(this.ed,list,selected,filter,onSelect))return;
  if(selected>=LOOT_SET_CATEGORY && selected<LOOT_SET_CATEGORY+256){this.lootSets.renderList(list,selected-LOOT_SET_CATEGORY,filter,id=>onSelect(LOOT_SET_CATEGORY+id));return;}
  if(selected>=GAME_RULE_CATEGORY){this.gameRules.renderList(list,selected-GAME_RULE_CATEGORY,filter,id=>onSelect(GAME_RULE_CATEGORY+id));return;}
  if(selected>=STAT_CARD_CATEGORY){this.statCards.renderList(list,selected-STAT_CARD_CATEGORY,filter,id=>onSelect(STAT_CARD_CATEGORY+id));return;}
  if(selected>=BUFF_CARD_CATEGORY){this.buffCards.renderList(list,selected-BUFF_CARD_CATEGORY,filter,id=>onSelect(BUFF_CARD_CATEGORY+id));return;}
  if(selected>=FORMULA_CATEGORY){this.formulas.renderList(list,selected-FORMULA_CATEGORY,filter,id=>onSelect(FORMULA_CATEGORY+id));return;}
  const title=document.createElement('p');title.className='muted';title.textContent=selected>=8000?'沃伦报告':selected>=4000?'技能限制':selected>=3000?'装备权限':selected>=2000?'商店雇佣':selected>1000?'装备组合':'奖励预设';list.append(title);if(selected>=8000){this.warren.renderList(list,selected-8000,filter,id=>onSelect(8000+id));return;}if(selected>=4000){this.restrictions.renderList(list,selected-4000,filter,id=>onSelect(4000+id));return;}if(selected>=3000){this.permissions.renderList(list,selected-3000,filter,id=>onSelect(3000+id));return;}if(selected>=2000){this.hiring.renderList(list,selected-2000,filter,id=>onSelect(2000+id));return;}if(selected>1000){this.equipmentSets.renderList(list,selected-1000,filter,id=>onSelect(1000+id));return;}
  for(let id=1;id<data.tables[70].count;id++){const name=data.rewardText(id,this.ed.ctx.tables());if(q&&!name.toLowerCase().includes(q)&&q!==`#${id}`&&q!==String(id))continue;const b=document.createElement('button');b.className=`data-item others-entry${id===selected?' active':''}`;b.innerHTML=`<span class="thumb"></span><span class="data-name">${esc(name)}</span><span class="picker-id">#${id}</span>`;b.dataset.index=String(id);b.onclick=()=>onSelect(id);list.append(b);const r=data.tables[70].row(id);if(r[1]===1){const item=view(r).getUint16(2,true);this.ed.picture(item>=1000?'commodity':'armament',item>=1000?item-1000:item,false).then(c=>{if(c&&b.isConnected)b.querySelector('.thumb').append(c);}).catch(()=>{});}}
 }
 renderDetail(detail,id,onChange){
  if(id>=NAME_CATEGORY && id<NAME_CATEGORY+7)return nameDetail(this.ed,detail,id-NAME_CATEGORY,onChange);
  if(referenceDetail(detail,id))return;
  if(mappedDetail(this.ed,detail,id))return;
  if(id>=LOOT_SET_CATEGORY && id<LOOT_SET_CATEGORY+256){this.lootSets.renderDetail(detail,id-LOOT_SET_CATEGORY);return;}
  if(id>=GAME_RULE_CATEGORY){this.gameRules.renderDetail(detail,id-GAME_RULE_CATEGORY);return;}
  if(id>=STAT_CARD_CATEGORY){this.statCards.renderDetail(detail,id-STAT_CARD_CATEGORY);return;}
  if(id>=BUFF_CARD_CATEGORY){this.buffCards.renderDetail(detail,id-BUFF_CARD_CATEGORY);return;}
  if(id>=FORMULA_CATEGORY){this.formulas.renderDetail(detail,id-FORMULA_CATEGORY);return;}
  const ed=this.ed,data=this.model();if(id<=0){detail.innerHTML='<div class="data-head"><div><h1>其他设置</h1><p class="muted">请从左侧分类列表中选择要编辑的内容。</p></div></div>';return;}if(id>=8000){this.warren.renderDetail(detail,id-8000);return;}if(id>=4000){this.restrictions.renderDetail(detail,id-4000,onChange);return;}if(id>=3000){this.permissions.renderDetail(detail,id-3000,onChange);return;}if(id>=2000){this.hiring.renderDetail(detail,id-2000,onChange);return;}if(id>1000){this.equipmentSets.renderDetail(detail,id-1000,onChange);return;}if(id>=data.tables[70].count){detail.innerHTML='<p class="muted">Select a bonus reward preset.</p>';return;}
  const row=rewardRow(ed.dat,id),draft=readBonusReward(row);let refs=0;for(let n=1;n<data.tables[68].count;n++)if(data.tables[68].row(n)[1]===id)refs++;
  const modeOptions=['总是给予主要奖励','已拥有主要道具时给予备用奖励，否则给予主要奖励','首次完成奖励时给予主要奖励，否则给予备用奖励'];
  detail.innerHTML=`<div class="data-head"><div><h1>奖励预设 #${id}</h1><p>${esc(data.rewardText(id,ed.ctx.tables()))}</p><p class="muted">其他设置 · 被 ${refs} 个奖励任务定义引用</p></div></div><div class="auto-panel"><p class="hint">奖励预设为共享数据：编辑任意预设会影响所有使用它的任务。可复制预设创建独立奖励，再在战斗的“战前条件”面板中选择新编号。单位终结技在“战役关卡 → 技能与终结技”中分配。</p><fieldset class="others-settings panel-card" ${ed.ctx.readOnly?.()?'disabled':''}><label class="field"><span class="field-label">奖励规则</span><select data-rule aria-label="奖励预设规则">${modeOptions.map((name,n)=>`<option value="${n}" ${n===draft.mode?'selected':''}>${name}</option>`).join('')}</select></label><div data-primary></div><div data-alternate></div><p data-error class="error" role="alert"></p><div class="data-actions"><button data-apply type="button" class="primary">应用奖励预设</button><button data-duplicate type="button">复制预设</button></div><p class="muted">点击“应用奖励预设”更新当前编辑器；点击保存写入项目。</p></fieldset>`;
  const items=ed.itemOptions().filter(o=>o.id);
  const renderPart=(key,label)=>{const host=detail.querySelector(`[data-${key}]`),part=draft[key];host.innerHTML=`<section class="bonus-part"><h3>${label}</h3><label class="field"><span class="field-label">奖励类型</span><select data-type aria-label="${label}类型"><option value="0" ${part.type===0?'selected':''}>无</option><option value="1" ${part.type===1?'selected':''}>道具或装备</option><option value="2" ${part.type===2?'selected':''}>哥特币</option></select></label><div data-fields></div></section>`;
   const fields=host.querySelector('[data-fields]');
   if(part.type===1){
    const picker=createPicker({options:items,value:part.item,allowRaw:false,onChange:v=>part.item=Number(v)});
    picker.setAttribute('aria-label',`${label}道具`);
    const itemField=document.createElement('div');
    itemField.className='field';
    itemField.innerHTML='<span class="field-label">道具或装备</span>';
    itemField.append(picker);
    const quantityField=document.createElement('label');
    quantityField.className='field';
    quantityField.innerHTML=`<span class="field-label">数量</span><input type="number" min="1" max="65535" value="${part.quantity||1}" aria-label="${label}数量">`;
    part.quantity||=1;
    quantityField.querySelector('input').oninput=e=>part.quantity=Number(e.target.value);
    fields.append(itemField,quantityField);
   }else if(part.type===2){
    fields.innerHTML=`<label class="field"><span class="field-label">哥特币</span><input type="number" min="0" max="65535" value="${part.amount}" aria-label="${label}哥特币"></label>`;
    fields.querySelector('input').oninput=e=>part.amount=Number(e.target.value);
   }
   host.querySelector('[data-type]').onchange=e=>{part.type=Number(e.target.value);if(part.type===1&&!items.some(x=>x.id===part.item))part.item=items[0]?.id??1001;renderPart(key,label);};
  };
  renderPart('primary','主要奖励');renderPart('alternate','备用奖励');
  const guard=()=>!ed.ctx.readOnly?.(),error=msg=>detail.querySelector('[data-error]').textContent=msg;
  detail.querySelector('[data-rule]').onchange=e=>draft.mode=Number(e.target.value);
  detail.querySelector('[data-apply]').onclick=()=>{if(!guard())return;try{if(draft.mode===1&&draft.primary.type!==1)throw new Error('“已拥有主要道具时给予备用奖励”规则要求主要奖励必须是道具');const bytes=encodeBonusReward(rewardRow(ed.dat,id),draft);rewardRow(ed.dat,id).set(bytes);touchBattleData();onChange();ed.ctx.toast('奖励预设已更新，请点击保存写入项目。');}catch(e){error(e.message);}};
  detail.querySelector('[data-duplicate]').onclick=async()=>{
   if(!guard())return;
   try{
    const copy=duplicateBonusReward(ed.dat,id);
    ed.rebuildPack(70,copy.data);
    touchBattleData();
    ed.ctx.onChange();
    await ed.openOtherCategory(copy.id);
    ed.root.querySelector('#data-list .active')?.scrollIntoView({block:'nearest'});
    ed.ctx.toast(`Created reward preset #${copy.id}. It is available in battle bonus rewards.`);
   }catch(e){error(e.message);}
  };
 }
}
