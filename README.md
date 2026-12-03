# Starlit 投影管理器

本地优先的 Minecraft **Litematica `.litematic`** 投影归档工具：按游戏内模型与贴图的多角度 3D 预览、
多级标签归档、标签筛选 / 搜索、游戏版本嗅探与一键导入、以及投影的版本管理。

![投影库](docs/screenshot-library.png)

真实存档渲染效果（导入用户自己的客户端 jar 后）：

![真实投影渲染](docs/screenshot-real-build.png)

> **不含任何 Minecraft 素材。** 预览所需的方块模型与贴图来自**你自己的客户端 jar**
> （例如 `versions/26.3/26.3.jar`），由你在首次使用时手动导入；导入后程序会把解析结果
> 缓存为本地资源包，仅在你的机器上使用。

---

## 功能

| 需求 | 实现 |
| --- | --- |
| 多角度预览 | 导入 jar 后按 **真实方块模型 + 贴图** 渲染：台阶 / 楼梯 / 栅栏 / 门 / 火把 / 灯笼等都用原版几何与 UV；支持正交 / 透视、8 个预设机位、自动旋转、拖拽缩放；任意角度可截图进「画廊」，并自动烘焙卡片缩略图 |
| 多标签分类存档 | 主分类（建筑 / 红石 / 其他 / 自定义）+ 分组标签（尺寸 / 场景 / 规格 / 类型 / 配色方案 / 颜色），标签规则可在界面里增删改 |
| 标签筛选 / 搜索 | 侧边栏按分类 + 分组标签过滤（组内 OR、组间 AND）与颜色筛选；标题栏全局搜索覆盖名称、作者、备注、**标签名**、方块名（中英文均可）与**颜色词**（红 / 深色 / 浅色 / 颜色），空格分隔多个关键词（AND），支持排序与收藏 |
| 打包 exe + 关联 `.litematic` | `electron-builder` 产出 NSIS 安装包，注册 `.litematic` 文件关联；双击投影文件即弹出导入窗口 |
| 游戏版本嗅探 / 双向搬运 | 添加 `.minecraft` 目录后识别每个版本的加载器、mod 数量、是否装有 Litematica；**可从游戏目录批量导入投影入库**，也可把库中投影写入游戏（自动重命名 + 内容去重） |
| 版本管理 | 每次重新导入同一投影会追加为新版本（`oldVersions/{versionId}.litematic`），支持回滚、删除历史版本、导出指定版本 |
| 批量管理 | 「批量管理」进入多选模式：勾选任意多个投影后**批量打标签**（追加 / 替换）、**AI 整理**、批量改主分类、批量删除 |
| Agent 接口 | 可选接入任意 OpenAI 兼容的 chat 接口（Base URL + 模型 + API Key），让模型按名称 / 备注 / 方块构成自动给出分类与标签；API Key 由系统凭据加密保存在本机 |
| 元数据编辑 | 详情页铅笔按钮可改名称、作者、适用游戏版本与备注，只写 `info.json`，不动 `.litematic` 文件 |

---

## 渲染流程

按图层顺序绘制，每层一个独立网格：

| 顺序 | 层 | 内容 | 说明 |
| --- | --- | --- | --- |
| 1 | 完整方块 | 石头、木板、砖块… | 只有这一层做内表面剔除（相邻满方块互相遮挡） |
| 2 | 不完整方块 | 台阶、楼梯、栅栏、植物… | 不遮挡邻居、不参与剔除、降采样时不会被顶掉 |
| 3 | 方块实体 | 箱子、潜影盒、告示牌、床、头颅 | 几何由 codemodels 生成，独立网格 |
| 4 | 水 | 普通水 / 岩浆 + 含水方块里的水 | 关闭深度写入，永远最后绘制 |

水面按相邻液面求高度并倾斜；含水方块的水面并入第 4 层。

---

## 预览操作

- 左键拖拽旋转、滚轮缩放、右键拖拽平移；工具栏的 **+ / −** 按钮可无级放大缩小，**全屏**按钮把预览铺满整个屏幕（Esc 退出）
- 地面网格贴住模型的**底部**，不会从建筑中间穿过去
- 缩略图与详情视图使用同一套相机取景（按方块位置分位数计算包围盒），零星离群方块不会把建筑缩得很小

流体渲染：左侧水渠逐级下降形成**倾斜流面**，右侧是垂直落水柱，水池为平面（水源 8/9 高）：

![水](docs/screenshot-water.png)

![倾斜流面](docs/screenshot-water-slope.png)

红石粉与扁平模型的遮挡（被方块完全盖住的粉尘不绘制，信号强度决定颜色）：

![红石](docs/screenshot-redstone.png)

方块实体（箱子 / 潜影盒 / 告示牌 / 床 / 头颅）：

![方块实体](docs/screenshot-blockentity.png)

![批量管理](docs/screenshot-batch.png)

批量打标签（可追加或替换，支持切换分类）：

![批量打标签](docs/screenshot-batch-tags.png)

---

## 投影在游戏里的位置

Litematica 使用 **`schematics/`**（复数）：

```
.minecraft/
  schematics/                        # 所有版本共享
  versions/<版本>/schematics/         # 版本独有（优先）
```

程序同时兼容旧的 `schematic/` 目录。

### 从游戏目录导入到投影库

投影库顶部「从游戏目录导入」、空库引导页、以及「游戏版本」里每个版本的「导入到库」按钮都会打开导入面板：

![从游戏目录导入](docs/screenshot-game-import.png)

- 递归扫描每个版本的 `schematics/` 与共享 `schematics/`（最多 3 层子目录）
- 逐个解析元数据（尺寸 / 方块数 / 作者），并与投影库比对 **MD5**：已存在的文件标记「已在库中」且默认不勾选
- 默认勾选全部可导入文件，可单独取消；导入后记录来源 `origin: { kind: "game", gameVersion, gameDir, loader, relativePath }`
- 导入仍走统一标签规则（自动匹配尺寸 / 规格等），完成后直接打开最后一个导入的投影

### 写入游戏时自动重命名

把库中投影写入游戏时，文件名会自动变为 **`<名称>_<内容hash前8位>.litematic`**：

- 同名但内容不同的版本不会互相覆盖；
- 相同内容重复写入会直接复用已有文件，不产生重复文件。

---

## 资源包（重要）

预览的合法性边界：

- 程序**不打包、不下载、不分发**任何 Mojang 纹理、模型或数据文件；
- 首次进入投影库会出现提示条，点「导入 jar」选择你本机的客户端 jar（或带贴图的整合包客户端）；
- 解析过程：`blockstates/*.json → models/block/*.json（含 parent 链）→ textures/block/*.png`，
  生成一张本地纹理图集 + 方块模型索引，存放在
  `%APPDATA%/Starlit投影管理器/texturepacks/<id>/`；
- 只保留**一个**激活资源包，导入新的会自动删除旧的；随时可在「设置 → 游戏资源包」移除；
- 换资源包后卡片缩略图会自动重烘焙（`thumbPack` 记录生成时的资源包 id）。

支持的 jar：Minecraft **1.13+** 客户端 jar（26.3 已实测）。服务端 jar、整合包内的 `mods/*.jar` 不可用。

---

## 技术栈

- **Electron 45**（主进程 / preload 均为 ESM）
- **React 19 + TypeScript 5.9 + Vite 7**
- **three.js 0.187**：自写纹理着色器（图集采样 + Minecraft 面光照 + sRGB 直出）
- **Zustand 5**（状态）
- **自研 NBT 解析器 / Litematica 解码器**（零依赖，gzip、bit-packed long、跨字解包）
- **自研 jar 解析与模型烘焙**：zip 中央目录、PNG 缩放与图集打包（`pngjs`）、blockstate 变体 / multipart 条件求值
- **electron-builder 26**（NSIS + 文件关联）

---

## 目录结构

```
electron/
  main.mjs              # 主进程：窗口、IPC、自定义协议、文件关联、菜单
  preload.mjs           # contextBridge 暴露 window.starlit
  lib/
    config.mjs          # 用户配置（库位置、标签、游戏目录、激活资源包、UI 偏好）
    library.mjs         # 投影库：导入、版本、缩略图、画廊、导出（每投影写入锁）
    scanner.mjs         # .minecraft 嗅探、mod 元数据解析、导入到游戏
    zip.mjs             # jar/zip 读取
    texturepack.mjs     # blockstate / model / element → 面片 + UV；PNG 图集打包
    packbuilder.mjs     # 客户端 jar → 资源包（图集 + 方块模型索引 + 平均色）
    packservice.mjs     # 资源包落盘、激活、删除、读取
src/
  shared/               # 主进程与渲染进程共用
    nbt.js              # NBT 读取器
    litematic.js        # litematic 解码 / 编码 / 统计
    blocks.js           # 方块形状与遮挡判定
    colors.js           # 资源包颜色 + 占位色
    tags.js             # 标签体系、默认规则、自动匹配
  renderer/
    src/
      components/       # 标题栏、侧栏、卡片、详情、导入、游戏、标签、设置、资源包面板
      viewer/           # three.js 场景 + 带贴图的体素几何构建
      lib/              # 缩略图烘焙、格式化、SVG 占位图
      store.ts          # Zustand store 与筛选 / 排序选择器
scripts/
  dev.mjs               # 开发模式（Vite dev server + Electron）
  build.mjs             # 生产构建（esbuild + Vite）
  make-samples.mjs      # 生成测试用 .litematic
  verify.mjs            # 端到端冒烟测试（CDP 驱动真实窗口 + 纹理/像素探针）
  make-icon.mjs         # 生成 build/icon.ico
tests/
  litematic.test.mjs    # NBT / litematic 单元测试
  tags.test.mjs         # 标签体系与规则单元测试
```

---

## 数据布局

```
<投影库>/
  saves/
    <md5(文件内容) 或 md5-2>/
      info.json
      main.litematic          # 当前版本
      oldVersions/
        v2026-12-01T05-12-33-000Z_旧版本.litematic
      gallery/
        shot_2026-12-01T05-20-11-123Z_俯瞰.png
<用户数据>/                     # %APPDATA%/Starlit投影管理器
  config.json
  thumbs/<id>.png            # 卡片缩略图缓存（记录 thumbPack）
  texturepacks/<id>/
    pack.json                # 方块 → 变体 → 面片（顶点 / UV / 图集 tile）
    atlas.png                # 32px tile + 2px 透明边距
    meta.json
```

`info.json` 关键字段：

```jsonc
{
  "id": "d9ec9928...",          // 导入时间取 md5
  "name": "森林小屋 · 双层木屋",
  "tags": { "building:size": ["size_medium"], "building:placement": ["exterior"] },
  "mainCategory": "building",
  "addtime": "2026-12-01T05:07:36.636Z",
  "dataVersion": 3953,
  "size": { "x": 19, "y": 15, "z": 15 },
  "totalBlocks": 1810,
  "totalVolume": 4275,
  "topBlocks": [{ "short": "oak_planks", "count": 412, "ratio": 0.22 }],
  "hash": "md5...",
  "versions": [
    { "id": "v_...", "path": "main.litematic", "addtime": "...", "size": 807, "hash": "...", "note": "导入", "current": true }
  ],
  "gallery": [],
  "favorite": false,
  "thumbPack": "mc-26.3-xxxx"   // 缩略图由哪个资源包生成
}
```

---

## 标签体系

主分类是页签（建筑 / 红石 / 其他 + 自定义），每个分类下是若干**分组**，分组内是标签。
投影保存为 `{ [groupId]: [tagId, ...] }`，分组 id 带分类前缀（`building:size`），
因此增删标签或新增分类都不会破坏已有数据。

**建筑** 默认分组：

- **尺寸**（按包围盒体积，可在「标签规则 → 尺寸标准」修改阈值）
  - 小 `< 200`、中 `200 - 4000`、大 `4000 - 25000`、超大 `≥ 25000`
- **场景**：室内 / 室外
- **规格**（最长边）：小件 `≤ 3`、中件 `4 - 5`、大件 `≥ 10`
- **类型**：灯饰 / 座椅 / 家具 / 装饰 / 雕塑 / 载具 / 地形 / 房间 / 立面（可自定义）
- **配色方案**：墙面-木色、墙面-石材、墙面-白色、地面-木色、地面-石材、地面-地毯（可自定义）
- **颜色**：红 / 橙 / 黄 / 绿 / 青 / 蓝 / 紫 / 粉 / 棕 / 白 / 灰 / 黑（12 色，可多选）

带 `AUTO` 的标签在导入时按规则自动建议；规则支持 `volume`、`longestSide`、`blockCount` 三个维度。

**颜色标签**在导入时按方块组成自动识别（取占比 ≥ 12% 的前 3 个色系，例如「棕 + 灰」），
可在「标签规则」里手动补色、改色或给同一投影挂多个颜色。侧栏「颜色」区提供色板与自定义取色，
选中的颜色会映射到最接近的调色板标签参与筛选；勾选「全部投影」时颜色筛选跨分类生效。

### AI 整理（可选）

在「设置 → Agent 接口」填入任意 OpenAI 兼容接口的 **Base URL**（例如 `https://api.openai.com/v1`）、
**模型**（例如 `gpt-4o-mini`）与 **API Key**，点「测试连接」确认可用后保存。

- Key 由 Electron `safeStorage`（Windows 上是 DPAPI）加密后写入 `userData/agent.key`；
  渲染进程只能看到「已保存」的布尔状态，配置里不会出现明文，也不会随日志导出。
- 进入「批量管理」勾选投影 → **AI 整理**：逐个请求模型，返回结果按当前标签体系校验
  （编造的 id 直接丢弃），弹窗里可以逐条勾选、切换「追加 / 覆盖对应分组」后应用。
- 请求直接由主进程发往你配置的地址，本程序不转发、不上传任何投影文件。


老投影在启动时会自动补齐颜色标签（依据已存的方块构成，不重新解析文件）；
调色板或判定规则调整后，可在「设置 → 关于 → 重新识别颜色标签」对全库重新识别。

标签行尾的「投影」按钮可以批量分配：搜索 / 全选后一次性把该标签加到多个投影上（追加模式，
不会覆盖已有标签）。

方块搜索同时支持中文名（如 `橡木木板`、`石英楼梯`、`淡蓝混凝土`）和英文 id（`oak_planks`）。

搜索框支持空格分隔多个关键词（**AND** 关系，全角空格同样有效），例如 `深色 木板`。
关键词还可以是颜色词：

| 关键词 | 含义 |
| --- | --- |
| `红` `橙` `黄` `绿` `青` `蓝` `紫` `粉` `棕` `白` `灰` `黑`（或 `red`…`black`） | 带该颜色标签的投影 |
| `深色` / `暗色` / `dark` | 带深色调标签（蓝 / 紫 / 棕 / 灰 / 黑）的投影 |
| `浅色` / `亮色` / `light` | 带浅色调标签（黄 / 青 / 粉 / 白）的投影 |
| `颜色` / `color` | 任意带颜色标签的投影 |

颜色词与文字词可以混用：`深色 石头`、`红 钟楼`。

---

## 开发

```bash
npm install
npm run dev          # Vite + Electron 热更新
npm test             # 单元测试
npm run typecheck    # 类型检查（主进程 + 渲染进程）
node scripts/make-samples.mjs   # 生成 5 个测试投影到 samples/
npm run build        # 产出 out/
node scripts/verify.mjs --jar "<你的>/26.3.jar"   # 端到端冒烟 + 截图到 verify-out/
npm run dist         # 产出 release/*.exe（NSIS 安装包）
```

`verify.mjs` 会用 CDP 驱动真实窗口，依次验证：资源包构建、卡片、详情 3D 画布、标签、版本增删回滚、
分类筛选、导入弹窗、文件关联启动，并做 **图集 UV 探针**与 **WebGL 像素探针**，任何纹理/光照回归都会
以数值形式暴露。报告写入 `verify-out/report.json`。

---

## 许可

本项目以 **GNU Lesser General Public License v3.0 or later（LGPL-3.0-or-later）** 分发：

- [LICENSE](LICENSE) — LGPL v3 全文
- [LICENSE.GPL](LICENSE.GPL) — GPL v3 全文（LGPL v3 以引用方式并入 GPL v3 条款）
- [NOTICE](NOTICE) — 项目版权声明与第三方组件说明

第三方组件保留各自许可证，均为 MIT、与 LGPL 兼容：`@mattzh72/lodestone`、three.js。
此前基于 `schematic-renderer`（AGPL-3.0-only）的 v0.1.0 安装包仍按 AGPL-3.0 授权，自本版起已移除该依赖。

---

## Lodestone（默认引擎）

[@mattzh72/lodestone](https://github.com/mattzh72/lodestone)（MIT）是详情页的**默认渲染引擎**，
也是**缩略图渲染器**（卡片封面与预览图一致）：「概览 → 3D 预览」右上角可在 `Lodestone / 内置`
之间切换，选择会写入 `config.json`，下次启动保持；Lodestone 直接读 `.litematic` 字节、
自带默认资源包，因此**不需要客户端 jar**。
它只认 2 的幂正方形图集，适配层会把 `2048×1248` 的图集补成 `2048×2048` 再交给渲染器
（`src/renderer/src/viewer/lodestoneViewer.ts`）。资源包是 Mojang 素材、不入库，
`npm run dev` / `npm run build` 会由 `scripts/sync-lodestone-pack.mjs` 从 `node_modules` 同步到
`src/renderer/public/lodestone/`（已 gitignore）。

两个引擎都只用透视相机：正交视角已移除，视角预设只剩方位/俯仰角。大模型渲染超过 12 秒时
只提示「渲染时间较长」，不再自动切回内置引擎。

导入时会**自动识别配色方案**并写入元数据：解码器按"地面层 / 墙体层（高度 20%–80%）"统计方块，
把主导材料归类为木色 / 石材 / 白色 / 地毯，写入 `配色方案` 标签组（`wall_*`、`floor_*`）。
识别不到明确多数时不打标签，可用「标签」页手工修正。

对照与回归：

```bash
# lodestone 自带 loader 的独立渲染（不经应用）
cd assess/lodestone-test && npm i @mattzh72/lodestone three@0.164.1 && cd ../..
npx electron scripts/lodestone-test.mjs "samples/红石钟楼___可堆叠时钟.litematic"

# 图集「原样 / 补方」× three 0.164 / 0.187 的四种组合（补方是正确路径）
npx electron assess/lodestone-test/adapter-check.mjs "samples/红石钟楼___可堆叠时钟.litematic"

# 真机端到端：在应用里依次点 Lodestone / 内置，校验画布像素、错误浮层、
# 配色标签与引擎持久化（可加 --jar 验证贴图）
node assess/lodestone-test/app-engine-check.mjs
```

输出在 `verify-out/lodestone*.png` 与 `verify-out/lodestone-app/`。已知限制：方块实体（箱子等）
不支持，控制台会报 `builtin/entity` 缺失。

---

## WebSchematics（可行性对照）

`scripts/schem-export.mjs` 把解码后的 litematic 转成 Sponge `.schem`（v3 嵌套布局，
或 WebSchematics 需要的 v2 扁平布局）；`scripts/webschematics-test.mjs` 用它 + 用户 jar
自建资源服务，在 Electron 里调用 WebSchematics 渲染：

```bash
git clone --depth 1 https://github.com/WiIIiam278/WebSchematics.git assess/webschematics
npx electron scripts/webschematics-test.mjs "samples/街灯___小品.litematic"
```

结论：WebSchematics（Apache-2.0，已归档）**可以调用**，但它只读 `.schem`，
且资源请求路径需要按它的约定对齐（目前只出线框）。

---

## 对照测试（参考实现）

`scripts/ref-viewer.mjs` 会用 [EndingCredits/litematic-viewer](https://github.com/EndingCredits/litematic-viewer)（基于 Deepslate）
把同一个 `.litematic` 渲染成 PNG，用来和我们自己的渲染结果做对照：

```bash
git clone --depth 1 https://github.com/EndingCredits/litematic-viewer.git assess/litematic-viewer
npx electron scripts/ref-viewer.mjs "samples/红石钟楼___可堆叠时钟.litematic"
```

输出在 `verify-out/ref-*.png`。该仓库没有声明许可证，因此只用于本地对照，不引入其代码。

---

## 兼容性说明

缩略图记录了生成它的渲染版本（	humbRev），升级后旧图会自动重烘，不会继续显示修复前的错误预览。


解析器严格按 Minecraft 的**大端 NBT** 读写；`assess/test` 下 17 个由 Litematica 真实导出的投影已作为回归用例
（`tests/nbt-endianness.test.mjs`，文件不存在时自动跳过）。

Litematica 在用户未重命名时会写入字面量 `Unnamed`，这类投影导入时自动改用文件名作为标题。

渲染侧的贴图定位完全遵循原版模型规范，逐条都有回归测试：

| 规则 | 说明 |
| --- | --- |
| 缺省 UV | 面没有 `uv` 时按 FaceBakery 规则从元素边界推导，而不是一律用整张 0..16 |
| 面旋转 | `rotation` 是**角点置换**，不移动采样矩形（活塞臂这类局部 UV 才不会被挪位） |
| 变体旋转 | `x/y` 采用 Minecraft 的符号约定：`y:90` 把东转到南，`x:90` 把顶转到北 |
| 剔除方向 | cullface 随变体一起旋转，旋转过的楼梯 / 栅栏不会漏面 |
| 面明暗 | 原版系数：down .55 / up 1.0 / north .82 / south .72 / west .88 / east .68 |
| 染色 | 只有 `tintindex >= 0` 的面才染色，颜色按方块名解析（草 / 树叶 / 水 / 红石线按信号强度） |
| 绕序 | 模型角点从外侧看是顺时针，渲染时反序组三角形，避免整栋建筑被背面剔除 |
| 红石 / 扁平模型 | 红石粉的 `redstone_dust_overlay` 是原版的**加色发光层**，普通混合下会变成一块深色板并和线条 z-fighting，已单独剔除；红石亮度按信号强度逐格通电计算（0→暗红，15→亮红） |
| 遮挡判定 | 只有**模型确实是满立方体**的方块才遮挡邻居（由资源包几何推导，而不是按方块名猜），否则红石粉、火把、压力板会被当成实心，把脚下的地板面剔掉 |
| 方块实体 | 箱子、潜影盒、告示牌、床、头颅在 jar 里只有空壳模型，改为**代码建模**（盒子尺寸/UV 展开按原版 CubeListBuilder），贴图取用户 jar 里的 entity/**；其余未知空壳方块画成内缩小方块，不再是一个整格错误方块 |
| 变体匹配 | 方块状态里缺少某个属性（老存档常见，例如没有 shape 的楼梯）时，按「已有属性全部匹配、取最具体的一条」回退，而不是直接掉到兜底方块 |
| 含水方块 | waterlogged=true 的方块在模型之上再画一层 14/16 高的水（先判断上方是否已有水或实体，模型本身填满上半格时不再画，避免水从台阶/顶板中间穿过） |
| 玻璃 | 相邻的**同种玻璃**只保留外表面（原版 skipRendering）；树叶等 cutout 方块不做此剔除，避免树冠变空心 |
| 流体衔接 | 侧面只画到相邻液面高度为止：落水柱进入水池时不会在水面以下再画一堵墙；相邻液面齐平时直接不画该面 |
| 流体 | 水 / 岩浆由独立通道绘制：**按相邻液面高度求四角高度**，流面像原版一样倾斜（水源 8/9 高、每级递减 1/9、上方有同种流体则填满），并乘群系水色、剔除相邻流体内部面 |

资源包带 `formatVersion`，旧版本构建的包会被判为不兼容并要求重新导入。

---

## 已知边界

- 大箱子按原版拼接：两半各 15 格宽、接缝面互相剔除，拼成一只 30 格宽的整箱（接缝处一条线，和游戏一致）；顺序由 facing 决定，错位摆放时会出现缝隙
- 预览是**面片级近似**：使用原版模型几何与 UV，但不做方块实体、动画帧、生物群系渐变、光照传播；
  半透明方块（玻璃 / 水 / 冰）走独立透明通道，但没有折射。
- 原版硬编码染色（草方块、树叶、水）使用内置规则色（与游戏一致的默认群系色），不随群系变化。
- 超过 15 万方块时自动降精度渲染（1/2、1/3、1/4）：降采样格的几何会按精度倍率放大，保证表面不出现缝隙；HUD 会标注当前精度
- 单文件解码上限 1200 万方块；超过 40 万可见方块时按 1/2、1/3、1/4 采样渲染。
- 只识别 Java 版 `.minecraft` 结构与主流加载器；Litematica 检测依据 mods 元数据与文件名。
- 文件关联仅由安装包注册；便携版需手动指定默认程序。
