# TO:R Editor

**v1.1.0 · 测试版 / Test Build · 2026-12-31**

A free, unofficial Windows editor for Tactics Ogre: Reborn. Edit battles, maps, cutscenes, game data, AI and art, and use Integrated Mods to configure gameplay changes per project.

> **Fork / 二开说明**：本仓库基于上游开源项目 [ztousignant88/tor-reborn-editor](https://github.com/ztousignant88/tor-reborn-editor) 二次开发，由 **Hlsp** 进行中文汉化与前端界面重构。原作者版权与 `LICENSE` 保持不变，本二开版本同样以 **GPL-3.0** 协议发布。上游及第三方组件署名见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

> 本仓库改动：AI 辅助中文汉化、前端界面重构，并接入内置 AI 助手（Agent，API 密钥仅存本机、不回传浏览器）。游戏本体素材版权归 Square Enix 所有，本仓库不包含任何游戏本体数据。

## 版本与运行环境

| 项目 | 要求 |
| --- | --- |
| 游戏 | Steam 版《皇家骑士团：重生》(Tactics Ogre: Reborn)，**仅适配 1.0.8.0**；Switch、其他平台或游戏更新后的版本不保证兼容 |
| 操作系统 | Windows（64 位）；编辑器在本机本地运行，需能访问本机游戏安装目录 |
| 运行环境 | Python 3.10 或更新版本，安装时勾选 *Add python.exe to PATH*；仅使用 Python 标准库，无需额外 pip 安装 |
| 浏览器 | 较新的桌面浏览器，需支持 WebGL 2 与 BC7 贴图（用于 3D 地图和贴图预览） |
| 硬件 | 能正常运行游戏的电脑即可；编辑器为本地 Web 界面，3D 预览对显卡要求不高 |

> 运行时模组（Rush Mode、技能/槽位扩展等）与可执行版本绑定；游戏若更新，可能需要对应更新的加载器（loader）。Apply 预览会标出当前可执行文件不支持的选项。

## 安装与运行教程

### 1. 解压到游戏目录

1. Steam 库中右键《皇家骑士团：重生》→ **管理 → 浏览本地文件**，打开游戏安装目录（能看到 `Tactics Ogre Reborn.exe` 和 `Data` 文件夹）。
2. 把压缩包解压出的整个 `editor` 文件夹放到该目录，与 `Tactics Ogre Reborn.exe`、`Data` 同级：

```
...\Tactics Ogre Reborn\
├─ Tactics Ogre Reborn.exe
├─ Data\
└─ editor\
   ├─ serve.py
   ├─ Start Editor.bat
   ├─ web\
   ├─ backend\
   └─ tools\
```

### 2. 启动编辑器

1. 进入 `editor` 文件夹，双击 **Start Editor.bat**。
2. 黑色控制台窗口保持不要关闭；浏览器会自动打开 `http://127.0.0.1:8642/`（端口被占用时顺延，以控制台打印的地址为准）。
3. 首次打开先核对页面上的 **Game Data** 路径是否指向本机游戏的 `Data` 目录。

若编辑器不在游戏目录，可在 `editor` 文件夹内用命令行指定游戏数据路径：

```powershell
python serve.py --data "D:\SteamLibrary\steamapps\common\Tactics Ogre Reborn\Data"
```

只想只读预览、不改动游戏：

```powershell
python serve.py --readonly
```

### 3. 基本使用流程

1. **Files → New project…**（或 Load project…）新建/载入项目，改动都保存在项目里。
2. 在战斗、地图、剧情、职业装备、法术技能、美术等页面编辑，改完点 **Save**。
3. 关闭游戏 → **Files → Apply project to the game…**，核对目标路径和改动清单后确认，等待 Apply 完成。
4. 重新启动游戏，改动在下次启动后生效。
5. 还原原始文件：**Files → Restore originals…**（首次修改前编辑器会自动备份）。

### 4. 注意事项

- 改动先落在项目里，不要直接改游戏目录下的原始文件；
- 加了新物品/职业/技能后，存档请另存手动档位；移除 MOD 后旧存档可能无法正常读取；
- 更详细的中文说明见压缩包内的 `使用说明.txt`。

## 新手图文教程（PDF）

- [TO-R 编辑器新手图文教程](docs/TO-R编辑器新手图文教程.pdf)：25 张实机截图，从打开项目到应用游戏的完整中文指南。
- [新手图文教程 · 原版对照](docs/TO-R编辑器新手图文教程-原版对照.pdf)：配套原版界面对照版本。

## 界面预览

**战斗与单位编辑**：查看出场单位、部署位置、职业与属性，可在 3D 地图上直接拖动调整。

![战斗与单位编辑](docs/screenshots/battle-editor.png)

**图像导入/导出**：查看、导出角色精灵与肖像，导入改图，新建角色、职业、技能、道具与图标。

![图像导入导出](docs/screenshots/art-importer.png)

**过场动画编辑**：编排剧情片段、对话台词、出场角色与战后事件。

![过场动画编辑](docs/screenshots/cutscene-editor.png)

**地图编辑**：编辑地块高度、地形、外观与物件，调整战场布局。

![地图编辑](docs/screenshots/map-editor.png)

## Install and start

1. Install Python 3.10 or newer and enable **Add python.exe to PATH** in the installer. Use a current desktop browser with WebGL 2 and BC7 texture support for 3D and texture previews. The editor uses Python's standard library, including when it builds Special Class Change artwork and the AI Plus buttons.
2. In Steam, right-click **Tactics Ogre: Reborn → Manage → Browse local files**. Extract this ZIP so the `editor` folder sits next to `Tactics Ogre Reborn.exe` and `Data`.
3. Open the top-level `editor` folder and double-click **Start Editor.bat**. The `backend` subfolder holds the Python support files. Keep the console window open. The editor opens in your browser at `http://127.0.0.1:8642/` or the next available port. Check the **Game Data** path before editing. If the editor is outside the game folder, point it at your copy from a terminal in the editor folder:

   ```powershell
   python serve.py --data "D:\SteamLibrary\steamapps\common\Tactics Ogre Reborn\Data"
   ```

The editor runs locally and needs your own Windows game installation. Runtime mods are matched to supported executable versions, including Steam **1.0.8.0**. The Apply preview reports unsupported options for the selected executable. A game update may require an updated loader.

**Upgrading an existing editor:** Close the old editor and keep a copy of its entire folder. Extract the new editor and carry over `projects`, `backups`, and `maps` for the same game installation. Preserve the hidden state files in `projects` so the editor can recognize the files and loader it previously installed.

## Save, apply, and restore

### Custom spell animations

Open a project and choose **Stats & Values → Spells & abilities**. Select a spell, then **Customize visual**. The source list includes project animations, existing abilities and stock sequences with no known ability binding. Select a source to preview it. The editor shows which abilities in your project use it.

To make a new animation, give it a name. On a track with visual cues you can select a different component, change its tick, add another cue or remove one. **Compare with original** switches back to the selected spell’s current animation. **Create from same and assign** adds an independent sequence to the donor’s bank and equips the selected spell with it. **Assign source animation** reuses an existing visual. Choose **All versions, including XL** when you want to replace a distinct alternate or XL caster visual too.

Use **Save** to keep the animation and its name in the project. It then appears under **Project animations** for other abilities. Use **Files → Apply project to the game** to test it in battle. The preview approximates some screen effects and lighting. Damage, targeting, status and MP cost belong to the ability record and can be edited separately.

### Project files

1. Choose **Files → New project…** or **Load project…** before editing. Save your changes into that project. With no project open, saving writes directly to the selected game folder.
2. Close the game. Choose **Files → Apply project to the game…**, review the destination and proposed changes, then confirm. Wait until Apply finishes before launching the game. Runtime features take effect on the next launch.
3. To switch projects, use the Apply option to take out the previous project's other files. To return to the backed-up files, use **Files → Restore originals…**.

**New project** starts with the game data from before project changes, including edits saved directly to the game before the project was applied. Use **Save project as…** to copy the open project's edits. Opening either project leaves the installed game as it is until you apply a project.

Special Characters Can Change Class is a project setting. Use **Create project…** in its panel if you have no project open. **Enable Special Class Change** also enables Mod Preparation and unlocks the beast-family and recruitment options.

Keep a separate copy of important saves. The editor backs up game files it changes, and a save made while a mod is active can still depend on that mod's items, skills, or classes. For a read-only preview, start with `python serve.py --readonly`.

If a file changes while you’re editing it, Save lists the affected files and asks whether to replace them with your open edits. Cancel keeps your edits open. If the project or its generated mod layout changes, reload the project before editing those files.

Recruits added under **Cutscenes → After events** join your side at level 1 by default. Set a different joining level in the form. Existing recruitment entries with the wrong unit template, an enemy team or a zero level offer **Repair recruit…**. Save and apply the project after repairing. For item rewards, check that the item appears in **Events on the ending path** before saving.

When you add a unit in **Battles**, Save checks that the stage will load enough units for it to appear. An older project that shows a **Load N** warning can use that button to correct the stage count. Save and apply the project afterward.

## What to open

| Where | What you can edit |
| --- | --- |
| **战役关卡 / Battles** | Formations, units, loadouts, loot, AI, finishers, objectives, and battle rules |
| **过场动画 / Cutscenes** | Cast, dialogue, movement, commands, linked battle scenes, and after-events |
| **地图 / Maps** | Terrain, elevation, block sides, objects, paint/brush tools, library and backdrops |
| **世界地图 / World Map** | Locations, roads, unlock conditions and custom battle events; jump from a custom event to its battle or map editor after saving |
| **数值与数据 / Stats & Values** | Classes, items, equipment, spells and abilities, character sheets, AI editing, spell/skill sets, crafting, auto loadouts, and Others tables |
| **美术资源 / Art Resources** | Browse game art, import/export packages, create characters/classes/skills/items/icons, import PNGs, and view image previews |
| **集成模组 / Integrated Mods** | Rush Mode, Menu Controls, AI Plus, Multiplayer, Versus Mode, Rivals, Mod Preparation, PSP restoration, and Hard Mode/Cheat options |
| **文件 / Files** | Projects, project merges, share packages (`导出分享包` / `导入分享包`), Save Editor, and restore originals |
| **设置 / Settings** | Theme, language, preview options, save folder, and standalone tool pages (map scene viewer, DAT texture viewer, Versus queue) |

**Formulas:** Open **Stats & Values → Others → Formulas** to edit HP Damage, Accuracy, HP Healing, and MP Damage weights. Each profile lists its stock values and the equipment and effect records that currently reference it. Select a record from **Used by** to open it. Save and apply the project to use your changes in game.

**Create a class.** Open **左侧导航 → 美术资源 → 创建新职业…**. Choose the class whose rules you want to copy, enter the in-game name and description, then choose its artwork. You can keep the base class art, reuse a saved project character, or import body sheets and a portrait. The preview shows the new class number and whether it can share the base class mark. Save the preview to your project, then use **文件 → 应用项目到游戏** to test it. You can edit the class later in **数值与数据 → 职业**.

**Create skills, spells, items and equipment.** In **左侧导航 → 美术资源**, choose **创建技能或法术…** or **创建道具或装备…**. Choose an existing entry to copy, enter the in-game name and description, and reuse its icon or import a 64 × 64 PNG. Spell creation can also create a linked spellbook. Equipment copied from a relic inherits the donor's upgrade rules and appears in the Save Editor's relic picker after Apply Project.

**Preview a custom weapon.** Export the base weapon sheet, keep its layout and frame positions, then import your edited PNG. The preview plays the base and new weapon on the same character. Switch directions, pause and step through the attack to check the hand placement. The new weapon uses the donor's timing and projectile settings. Check projectile flight and impact in battle.

**Import character helpers:** In **左侧导航 → 美术资源**, choose **导入角色…** or **创建新角色…**. Beneath the body sheets, enable **Use my own aura and mask sheets** to supply PNGs at the displayed native sizes. Supplied sheets use their full RGBA channels and appear in the rebuild preview. Export with helper artwork enabled to obtain matching templates.

**Add an icon:** Use **左侧导航 → 美术资源 → 添加新图标…**. Choose the icon type and a 64 × 64 PNG, preview it, and add it to the project. Select its name in the record's **Custom icon** picker. For an active ability, use its linked effect. Save, then apply the project. Imported icons can be exported as PNGs from the art viewer.

**New classes in Change Class:** Make a class with **New class from this one** on a real class such as Cleric or Knight, never an "(unnamed)" row: those have no race permissions. The game only lists classes the player has unlocked and never unlocks a new one, so new classes get **Always available in Change Class** ticked; the editor's game loader then lists them. Apply the project and restart the game.

**Share a project:** In the open project choose **Files → Export share package…** to create a `.torpack` file containing the project's changed files, metadata (including integrated mod settings, custom art/class entries and world-map data) and its starting file hashes. Fill in an optional title, author and description. The recipient opens **Files → Import share package…**, selects the `.torpack`, and reviews the import report: the new project is created under their `editor/projects`, conflicts with their current game files are listed, and nothing in the game is changed yet. From the report they can **Open project** or **Install to game…** (the normal Apply dry-run/confirmation and backup flow); existing projects are never overwritten and a name conflict is resolved with a numbered suffix. Share packages reject path traversal, unknown files and checksum mismatches. You can still zip a project folder manually and use **Files → Merge Projects…** to review conflicts before combining edits; review exported art packages and project files for third-party game assets before sharing them.

**Use the built-in Agent:** Click **AI 助手** in the top bar to open a dedicated full-screen Agent page (also reachable at `#agent`), with conversation history, quick prompts, copy buttons and Markdown/table/code-block rendering. Open **API 设置** to enter an OpenAI-compatible Chat Completions endpoint (Base URL, chat path, model, optional API key, optional extra headers JSON, temperature) and use **测试连接** to test unsaved settings. You can also set reasoning effort (`reasoning_effort`), context size used to trim history (default 1,000,000 tokens; reserves the full configured max output plus System Prompt and all tool schemas, and reports infeasible settings before sending), max output tokens (default 131,072 = 128K; `0` omits the parameter; choose `max_tokens` or `max_completion_tokens`), extra request-body JSON for provider-specific fields, and an optional custom system prompt. Replies default to Simplified Chinese and support Markdown. Agent requests use upstream streaming (SSE) and are assembled in the editor, so long reasoning responses keep the connection active instead of sitting silent behind a gateway; the waiting status shows elapsed seconds. Connection failures before a response (for example upstream `Remote end closed connection without response` or `WinError 10054`) are retried automatically (up to three times for connection errors and transient HTTP 429/5xx, with backoff). If a max output above 32,768 is still disconnected, the editor retries with max output capped to 32,768 and tells you when that fallback was used; persistent failures usually mean upstream gateway timeouts/rate limits, so lower max output/context size or switch models. The API key is stored only in `editor/agent-config.json` on this machine and is never sent back to the browser. Conversation history is stored locally in `editor/agent-chats.json`, listed in the Agent page sidebar, and survives editor restarts; new chats keep older conversations until deleted. Built-in editor guidance topics are supplied as Agent skills (`list_editor_skills` / `read_editor_skill` in `web/js/app/agent-knowledge.js`). The Agent has tools to list/open battles, read and update battle units, check unit placements on the selected battle map, list/open maps, read and update map tiles in batches, inspect Stats & Values tables/records, update numeric or localized text fields, list/open cutscenes, open the World Map editor, switch editor modes, undo/redo, and list/create/open/save-as projects (project switches require no unsaved changes and reload the page). Generic UI tools (`ui_snapshot`, `ui_click`, `ui_set_value`) cover panels without dedicated tools such as cutscene dialogue/cast, world-map events and data-panel controls; file uploads/art imports, Apply project, Restore originals and the Save Editor stay manual. **Save project** writes only into the currently open project; Agent never writes directly into the game and does not Apply projects—review with the Apply dry-run preview and use **Files → Apply project to the game** yourself. In `--readonly` mode write tools are rejected. Tool definitions live in `web/js/app/agent.js`.

**Edit a game save:** Open **Files → Save Editor…** and choose a profile and slot. The save editor reads names and art from the installed game. It can edit your army, inventory, campaign records, faction reputation, shop level, and the Auto-battle and Chariot Tarot unlocks. See the [Save Editor guide](docs/Save%20Editor.md) for supported save layouts and backups.

## Shop Hiring

Open a project and choose **Integrated Mods → Menu controls → Shop hiring** or **Stats & Values → Others → Shop hiring → Hiring roster**. Both views edit the same project settings. Choose **Fixed roster** to fill the shop's ten Hire slots, **Random pool** to draw ten offers, or **Game default** to turn off custom hiring. The random pool can include custom choices, recruitable large monsters, or both. You can reroll after a battle, when reopening Hire, or at both points.

The **Character or pool** picker accepts generic and special character sheets. A special character's sheet supplies its identity and appearance. Save and apply the project, then restart the game to see the new offers.

## Rivals of Valeria

On Steam 1.0.8.0, open **Integrated Mods → Rivals of Valeria → Encounter chances** to enable recurring enemies. A soldier you defeat may survive, remember your party and return with new abilities or companions. The first clue is a familiar name and a **RIVAL** badge. Select the badge with Help to learn more.

Tracking starts after the three opening tutorials, when you receive your first troops. Tynemouth Hill is the first eligible story battle. On an existing campaign past the tutorial, tracking starts with your next eligible battle.

Open **Warren Report → Rivals** using the crossed blades below People to read about your encounters. Entries are in English. Existing Rivals players should finish suspended battles and reapply their projects after updating. The report loads portraits and walking sprites directly from your game as you open entries.

Back up your saves and keep a separate manual slot. Rival history travels with your save. Saving with Rivals disabled or an older loader can erase that history. See the [Rivals guide](RIVALS.md) for setup, compatible mods and a separate section with spoilers.

## Tactics Ogre Class Experience Mod

On Steam 1.0.8.0, open **Integrated Mods → Tactics Ogre Class Experience Mod**. The default battle rate is 15% of the character EXP share. At Union Level, the linked rate lets deployed units train a lower class. A class can reach the lower of the character level, Union Level and 50. The five Class EXP Charms grant fixed amounts independent of the battle rate.

**Use character level for active-class skill access** starts enabled. Turn it off to require earned class levels even in the current class. Each unit’s learned skills are rebuilt from its class levels when a save loads and when it changes class. Skills from the current class above its class level, and skills learned before this mod, do not carry over to other classes. Weapon skills always carry over. Lord can still use any skill learned in a class the unit has levelled. Spell access always follows the current class. Back up your saves before enabling this mod.

Filling empty enemy skill slots using class levels starts enabled. Scaled battles default to rating 6 in Chapters 1–4 and 8 in the epilogue. Choose ratings from 0 to 10. A unit override takes precedence over the battle rating, followed by chapter defaults. Rating 0 uses the current class alone. Higher ratings draw on additional classes allowed by the unit’s class selection and the class pool settings. Recruits retain eligible progression within player level caps.

In the Versus tournament setup, each generated team can use its own rating or keep its original loadout. The default rating is 7. Imported save teams keep their selected skills. Apply your project before creating a bracket.

## PSP Random Battles

**Give enemies elements** fills empty elemental affinities in restored random battles. The odds follow the enemy's class. Existing affinities are preserved. This setting starts enabled when you use PSP Random Battles.

On Steam 1.0.8.0, open **Integrated Mods → PSP Random Battles**. Choose which locations can trigger encounters and use either the original encounter chances or a fixed percentage. **Smart Encounters** rolls only at your chosen destination. The page also controls retreat, party-level scaling, restored encounters and default bonus objectives. Save and apply the project before launching the game.

## PSP ranked support skills

On Steam 1.0.8.0, open **Integrated Mods → PSP Restoration** to enable **Loremaster skills** or **Elemental Augment skills**. Each family has its own toggle and settings. The nine Loremaster skills match the opponent’s creature family. The eight Augments match the action’s element. Matching skills can earn XP from the same action.

Expand the settings beneath either toggle to adjust attack, defense, healing, MP damage, the trained rank cap and extra ranks from equipment. Both trained caps default to 40 and can be set from 1 to 40. Loremaster also lets you set how much each matching rank reduces effective loyalty for recruitment. Save and apply the project, then restart the game.

Under **PSP equipment**, select **Equipment spells**, **Elemental Augment equipment bonuses**, or **Loremaster equipment bonuses**. Selecting a toggle offers to enable its prerequisite. Turning off a prerequisite also turns off its equipment effects.

On Steam 1.0.8.0, 71 items regain their original spells and charges, 143 items can grant Elemental Augment ranks, and 37 can grant Loremaster ranks. Ten relics keep their Reborn +30 weapon proficiency alongside their PSP bonus. Equipment with a conflicting custom rank or spell keeps that value.

## Expand Skill & Spell Slots

On Steam **1.0.8.0**, open a project and enable **Integrated Mods → Expand Skill & Spell Slots**. It adds a second row of four slots to Spells and Skills in Unit Details. The Battles editor exposes the extra slots for roster assignments. The Save Editor uses the expanded slots after you apply the project.

Hard Mode's random enemy skills and spells can fill vacant slots in both rows. Save and apply the project, then restart the game. Proficiency II uses the same equipment hooks and cannot be enabled alongside this version.

## Large battles and overworld encounters

Open a project and go to **Integrated Mods → Menu controls → Large battles**. **Expanded Battle Limit** raises the total from 30 to 62. The Battles editor uses that limit for roster edits and counts player deployment slots, allies including guests, and enemies together. Save and apply the project to use those slots in game. The mod works with Steam 1.0.8.0. Battles using the extra slots support Chariot and disable Battle Suspend.

Under **Integrated Mods → Hard Mode → Overworld encounters**, enable **The Final Showdown**, **The Walking Dead**, or both. Each fight enables the larger limit and allows 12 players against 50 enemies. The two roads branch from Tynemouth Hill. Both fights are replayable by default. Save the project, apply it, and restart the game. To remove either encounter, clear its toggle, save, and apply again.

On Steam 1.0.8.0, enable **One-time battle** for either encounter in Hard Mode or for a custom event in World Map. A victory marks the event complete in that save and switches it to the cleared map marker. The location and roads stay open, and you can still retry after retreating. Completion is tied to the event slot, so replacing a cleared one-time event in the same slot keeps that save’s completion.

## World Map

Open a project and click **世界地图** in the left navigation. Click any map node or list item to select it, then use the right-hand button **＋ 从此节点创建新战斗** (or **＋ 从此战斗创建后续战斗** on a custom battle node). The first linked event asks to enable **World Map Event Expansion** (39 custom events). New events are placed next to the selected node; if the selected node has no free road slot, the editor automatically connects the road from the nearest available node and explains this in the status line. Enter a name, choose a battlefield template, set 1–12 player deployment slots, and optionally tick **新战斗为一次性战斗**. The node details show its road start, unlock condition, starting area and linked resources. Click **保存地图修改**; after saving, use **→ 跳转到战斗编辑** or **→ 跳转到地图编辑** in the right-hand card to edit the new battle roster or map directly. You can also open **Battle roster / Battlefield map / Pre-battle cutscene** under the event's linked resources after saving. On the cutscene link, choose the chapter and use **Add cutscene** to author that chapter's opening scene. Save your cutscene and terrain edits from the main editor. The east and west locations share slots with the two Hard Mode encounters. The southern location is independent.

**保存地图修改** stores the layout in the project; **应用项目到游戏** writes it to your game. Remove an event or restore an original location in 世界地图, save, and apply again to take the change out of your game.

**Integrated Mods → Mod Preparation → World Map Event Expansion** raises the limit to 39 custom events on Steam 1.0.8.0. World Map offers to enable it when you run out of standard event sites. Each event’s details show its campaign unlock trigger and connecting road separately. The three standard sites unlock with Tynemouth Hill. Each expanded site inherits the unlock flag of its assigned stock location.

Select a custom event’s **Unlock condition** to choose a stock location opening, a campaign milestone, or one of 25 Warren Report Talk topics. A Warren Report trigger activates when you read the selected topic. Roads require both endpoints to be open. Select **Use event default** to restore the slot’s original trigger.

In **Maps → Backdrop**, choose and preview the scenery that appears behind the battlefield. New events inherit their template’s backdrop. Save the backdrop change with the map, then apply the project to use it in game.

## Lift and Throw

On Steam 1.0.8.0, enable **Integrated Mods → Miscellaneous → Lift and Throw**. Save and apply your project with Reborn closed. This option is off by default.

- Lift an adjacent ally or enemy before or after moving. Lifting costs no action. Large units, Steadfast and Leaden prevent pickup.
- While carrying someone, **Throw** replaces Wait. Use **Back** to undo movement made after lifting, then **Put Down** to return the unit to its original tile. Throwing spends your action.
- A blue arc means the unit can land there. A red arc means the throw is blocked. Downhill throws can reach beyond the gold area. A steep drop can deal fall damage based on movement type. Pits can be fatal.

Finish the throw or put the unit down before suspending or using the Chariot Tarot.

## Retro Sprite Mod

Filters Reborn’s sprites and scenery to look like the PSP version. On Steam 1.0.8.0, open a project and go to **Integrated Mods → Menu controls → Retro Sprite Mod**. Enable it, save and apply the project with the game closed.

- **F5** switches unit sprites, cutscene animations and world-map Denam between PSP and Reborn.
- **F6** switches battlefield terrain and objects between PSP and Reborn.

Each launch starts with PSP-style sprites and Reborn scenery. Both switches work independently. In co-op, use **Shift+F6** for the original co-op shortcut. Scenery can show **(pending)** until a battlefield is drawn.

## Rush Mode

Open **Integrated Mods → Rush Mode**, enable it, save, and use **Apply Project**. Then restart Reborn. Without an open project, close the game first: saving installs it directly. Rush Mode is optional and requires Steam 1.0.8.0.

A run starts with one random unit. Choose each battle from three, win a unit, equipment, spells, items or gold after every victory, and see how far you get. Up to twelve of your units fight in a battle, and Auto Battle is there from the first one.

- **Rush** on the title menu is the casual run. Save and load as you like.
- **Iron Mode** keeps one save that you cannot go back on. It has no Retreat in battle, and a lost battle ends the run.
- In both modes you can leave the party formation again. That does not count as a retreat.
- **Between battles** you can visit the shops, Deneb's Emporium, the Palace of the Dead (a challenge for the next battle, with a prize) and the Chaos Gate (traits).
- **Withdraw** saves the run and returns to the title menu. **Continue Run** picks it up again. A quick save made during a battle appears there as **Continue Battle**.
- **Rush Options**, on the title menu's Rush and Iron Mode pages, hold the settings for runs: rivals, throwing units, enemy AI, downhill archers, upgraded generics, a Legendary start and unlimited battle rolls.

Runs have their own save files, whose names begin with `RUSH` or `IRON`. Story saves are not touched, and the Save Editor lists only story saves. Rush Mode's own screens are in English.

Other mods in the applied project that change battles, classes or equipment also apply during a run. Rush Mode cannot be combined with the AI tournament **Versus Mode**.

Rush Mode adds `rush-mode.dat` beside the game executable. It holds the mode's own numbers, such as starting places and prizes. Names, pictures, music and voices are read from your game installation while you play. The game keeps `rush-options.ini` and `rush-maps.ini` for your settings and the last maps. Disabling Rush Mode and applying again removes the mode; your runs stay in the save folder.

## Local multiplayer

Open **Integrated Mods → Multiplayer**, enable it, save the project and use **Apply Project**. Restart Reborn. Multiplayer is optional and requires Steam 1.0.8.0. It runs on one PC with a shared screen. Player 1 can use the keyboard and mouse. Players 2–4 use XInput controllers. Use **Options → Controls → Assign Controllers** to set their order. Missing controllers get temporary AI cover.

Use a separate save and finish each battle in one sitting. Multiplayer enables the expanded battle capacity and its suspend restriction. Leave the editor’s AI tournament **Versus Mode** off for this project. Fast Forward is optional.

- **Co-op.** During formation, open **Multiplayer** below AI or press **F10**. Choose **Settings** for player count. **Assign by Tile** previews the split. Confirm to replace individual assignments and AI orders. Highlight a unit and press **1–4** to give that player control. During battle, use the AI menu to change a unit’s controller or AI orders.
- **Versus.** Open **Settings** on the world map to choose sides. At your current location, choose **Versus** beside Training. Draft armies from one roster. Confirmed choices leave the pool. Leave at least one fighter for each remaining army. Try Tynemouth Hill first.
- **Free-for-All.** Enable this in Settings for separate armies and a last-army-standing match. Three or four full armies need 36 or 48 available fighters. Most maps support up to 12 per army. Two-player Rhea Boum Aqueduct allows six per side. Bring flyers or ranged units when Objectives warns about divided terrain.
- **Command Swap.** In regular battles, split the controllers between Party and Enemies. For solo play, turn off Free-for-All, turn on Command Swap and choose one player to fight your deployed party. The game still checks victory from the original party’s perspective. Try this in Training first.

Apply Project builds `multiplayer-ui.bin` beside the game executable from the selected installation and the custom multiplayer icons. Keep this file local. Disabling Multiplayer and reapplying removes the cache. Controller order is saved separately in `training-controllers.ini`. Team settings last for the session.

## Versus Mode

Enable **Integrated Mods → Versus Mode** and save the project to unlock the top-bar **Versus** button. When you first open Versus, the editor offers to enable Expanded Battle Limit for 24 vs 24 and 30 vs 30 tournaments. You can decline and play 3 vs 3, 6 vs 6, or 12 vs 12. Apply the project and restart the game before queuing a fight.

Build teams from saves or generate themed squads, then queue a fight at **Almorica Castle → Versus**. Open **Match queue** to run a four-team or eight-team tournament, follow results, and enable automatic progression. See the [Versus Mode guide](docs/versus-runtime.md).

## Troubleshooting

- **The browser says Connecting:** Keep the console window open and check the address printed there. The first load of a project may take longer while its Integrated Mods are prepared.
- **Changes are missing in game:** Check **Game Data** against Steam's local files, confirm that the intended project was saved and applied, then restart the game. Runtime options install `dinput8.dll` and `menu-mods.ini` beside the game executable. If the runtime initialized, look for `menu-mods.log` there.
- **Another loader is already installed:** The Apply message identifies the file it could not take over. Keep that message when reporting a problem.
- **Reporting an issue:** Include this ZIP's release date, your game version, the editor tab or mod, and the steps that reproduce it. Include the relevant error or log excerpt.

The [editor reference](docs/Editor%20reference.md) includes detailed workflows and development notes. Some entries describe older builds.

## Use, sharing, and credits

Copyright © 2026 TO:R Editor contributors.

TO:R Editor is free and its code is licensed under [GNU GPL version 3](LICENSE). You can use, modify, and redistribute it under that license. Keep the applicable notices, identify your changes when distributing modified versions, and make the corresponding source available when distributing a compiled build. See [Third-party notices](THIRD-PARTY-NOTICES.md) for the upstream credits and terms.

TO:R Editor is an unofficial community project independent of Square Enix. Tactics Ogre: Reborn and its game assets belong to their respective rights holders. The GPL grant applies to the editor code. Integrated Mods can build textures using artwork from your local game installation.

**Warranty and liability.** The editor is provided as is, without warranty. See sections 15 and 16 of the [license](LICENSE).
