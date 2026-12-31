// Final localization fixes found while checking the redesigned workspace
// against real game data. Keys are exact English source strings; patterns are
// anchored to whole text nodes.
export const dict = {
  // Project naming
  "project names use Chinese, letters, digits, spaces and - _ ( ) ' (up to 60)": "项目名称只能包含中文、字母、数字、空格以及 - _ ( ) '（最多 60 个字符）",
  // Roster and deployment
  'Blue': '蓝方',
  'Red': '红方',
  'Green': '绿方',
  'Player starting area': '玩家起始区域',
  'Golyat (opening battle)': '戈利亚特（开场战斗）',

  // Map editor
  "Terrain (code: kind, from this map's material table)": '地形（代码：类型，来自本地图材质表）',
  'Height edits change both the tile data the game plays on (movement, jumping, height bonuses, line of sight) and the 3D model: tile tops and anything standing on them move, and walls are rebuilt with this map\'s own wall textures. Terrain edits change the tile data, and the look too while "A new terrain brings its look" is ticked. The Blocks and Objects tabs hold looks and objects to drag onto tiles.':
    '高度修改会同时更改游戏实际使用的地块数据（移动、跳跃、高度加成、视线）与 3D 模型：地块顶部及站在上面的物体随之移动，墙壁会用本地图自带的墙壁纹理重建。地形修改会更改地块数据；勾选“新地形自动带入外观”时也会一并更改外观。“方块”与“物件”标签页中提供可拖到地块上的外观与物件。',

  // Stats & Values: classes
  'Always available in Change Class': '转职时始终可选',
  "The game only lists classes the player has unlocked, and it never unlocks a class made in the editor. With this ticked, the editor's game loader lists the class anyway (race permissions and the class mark still apply). Takes effect after you apply the project and restart the game.":
    '游戏只会列出玩家已解锁的职业，而且永远不会解锁在编辑器中新建的职业。勾选此项后，编辑器的游戏加载器会直接列出该职业（种族限制与职业标记仍然有效）。应用项目并重启游戏后生效。',
  "The item the class-change screen asks for. A class with no mark can't be chosen with one.":
    '转职界面要求的道具。没有标记的职业无法用该道具选择。',
  'Class mark from Special Class Change': '特殊转职的职业标记',
  'Item': '道具',
  'Classes': '职业',
  '(no text yet)': '（暂无文本）',

  // Map editor generated labels
  'cutscene': '过场',

  // Integrated mods screen
  'Use Save to install these settings for the next launch. Close the game before saving changes here.':
    '点击“保存”以在下次启动时启用这些设置。保存前请先关闭游戏。',
  'Use Save to store these choices in the project. Apply Project installs them for the next game launch.':
    '点击“保存”把这些选项存入项目；应用项目后会在下次启动游戏时生效。',
  'Switch unit sprites and world-map Denam between PSP and Reborn.':
    '在 PSP 与 Reborn 之间切换单位精灵图和世界地图的丹尼姆。',
  'Switch battlefield terrain and objects between PSP and Reborn.':
    '在 PSP 与 Reborn 之间切换战场地形与物件。',
  'Save these choices with the game closed, then restart it.':
    '请在关闭游戏后保存这些选项，然后重启游戏。',
  'Save these choices with the project, then apply it for the next game launch.':
    '请将这些选项随项目保存，然后应用项目以供下次启动游戏使用。',
  'Random enemy skills and spells can fill the extra slots when their Hard Mode options are enabled. The Save Editor can edit the extra slots after you apply the project.':
    '当对应困难模式选项启用时，随机敌方技能与法术可填入额外栏位。应用项目后可用存档编辑器编辑这些额外栏位。',
  'Enables the preparation layer for this project.': '为此项目启用模组准备层。',
  'Create or load a project to configure this mod.': '创建或加载项目后才能配置此模组。',
  'Expanded Battle Limit requires Steam 1.0.8.0.': '扩展战斗人数上限需要 Steam 1.0.8.0。',
  'Choices are saved.': '选择已保存。',
  'Choices are saved. Save these choices with the game closed, then restart it.': '选择已保存。请在关闭游戏后保存这些选项，然后重启游戏。',
  'Choices are saved. Save these choices with the project, then apply it for the next game launch.': '选择已保存。请将这些选项随项目保存，然后应用项目以供下次启动游戏使用。',
  'Apply updates the open editor.': '应用会更新当前编辑器。',
};

export const patterns = [
  // Battle stage metadata
  [/^stage (\d+)$/, '阶段 $1'],
  [/^map number (\d+)$/, '地图编号 $1'],
  [/^map (\d+)$/, '地图 $1'],
  [/^map (.+)$/, '地图 $1'],

  // Battle map notes
  [/^Cyan outlines mark (\d+) recorded friendly starting tiles \(including guests\)\. Green outlines mark the player deployment area when the selected stage has one\.$/,
    '青色轮廓：$1 个已记录友方起始格（含客座）；绿色轮廓：玩家部署区域。'],
  [/^Cyan outlines mark (\d+) recorded friendly starting tiles\. Green outlines mark (\d+) player deployment tiles\.$/,
    '青色轮廓：$1 个已记录友方起始格；绿色轮廓：$2 个玩家部署格。'],
  [/^Shared unit file: (\d+) recorded uses on (\d+) maps\. Unit edits affect every use\.$/,
    '共享单位文件：在 $2 张地图上有 $1 处记录使用。单位修改会影响所有使用处。'],
  [/^Shared unit file: (\d+) recorded uses\. Unit edits affect every use\.$/,
    '共享单位文件：有 $1 处记录使用。单位修改会影响所有使用处。'],

  // Roster inspector
  [/^Graphics · sprite set #(\d+)$/, '图形 · 精灵集 #$1'],

  // Stats & Values
  [/^Classes #(\d+) · (\d+) 字节记录$/, '职业 #$1 · $2 字节记录'],
  [/^Classes #(\d+)$/, '职业 #$1'],

  // Map list counts and editor hints
  [/^(\d+) battles?, (\d+) cutscenes?$/, '$1 场战斗，$2 段过场'],
  [/^(\d+) battles?$/, '$1 场战斗'],
  [/^(\d+) cutscenes?$/, '$1 段过场'],
  [/^Height \(0–(\d+); the game shows height \+ 1\)$/, '高度（0–$1；游戏内显示高度 + 1）'],
  [/^(\d+) edited tiles?$/, '已编辑 $1 个格子'],
  [/^(\d+) edited tiles? · (.+)$/, '已编辑 $1 个格子 · $2'],

  // Cutscene chapter header and battle map notes
  [/^Chapter (\d+) \((\d+)\)$/, '第 $1 章（$2）'],
  [/^Facing is stored on stage (\d+)\. The corner is shared by map (\d+) for that facing\.$/,
    '朝向保存在阶段 $1，该角点与地图 $2 的对应朝向共用。'],
];

export const phrases = [
  [/Edits the game text/g, '编辑游戏文本'],
  [/same text in every language/g, '所有语言使用相同文本'],
  [/ · shared by (\d+) entries \(they all change\)/g, ' · 由 $1 个条目共享（会一起改动）'],
  [/Open a project to enable this feature\./g, '打开项目后才能启用此功能。'],
  [/Open a project to enable this fix\./g, '打开项目后才能启用此修复。'],
  [/Open a project to enable the expanded battle limit\./g, '打开项目后才能启用扩展战斗人数上限。'],
  [/Switch unit sprites and world-map Denam between PSP and Reborn\./g, '在 PSP 与 Reborn 之间切换单位精灵图和世界地图的丹尼姆。'],
  [/Switch battlefield terrain and objects between PSP and Reborn\./g, '在 PSP 与 Reborn 之间切换战场地形与物件。'],
  [/Save these choices with the game closed, then restart it\./g, '请在关闭游戏后保存这些选项，然后重启游戏。'],
  [/Save these choices with the project, then apply it for the next game launch\./g, '请将这些选项随项目保存，然后应用项目以供下次启动游戏使用。'],
  [/Use Save to install these settings for the next launch\. Close the game before saving changes here\./g, '点击“保存”以在下次启动时启用这些设置。保存前请先关闭游戏。'],
];
