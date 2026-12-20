# DSH Switcher

DeepSeek Harness 的会话切换和历史搜索面板。可以独立使用，也可配合 Shortcutter 的快捷模式。

## 使用

### 最近会话快切

- 轻按 `Ctrl + Tab` 回到上一个会话。按住 Ctrl 超过 140 毫秒显示原来的单排横卡，继续按 `Tab` 或 `Shift + Tab` 循环选择，松开 Ctrl 打开选中项。按 `Esc` 取消，按 `Enter` 或点击卡片确认。
- 保留当前会话。默认按热工作集显示 3～5 张卡片，会话不足时按实际数量展示。候选范围和卡片版式沿用插件设置。

### 历史搜索

- 用 DSH 的会话搜索快捷键（Mac 桌面端默认 `⌘ K`），或在 Shortcutter 0.1.47 起的快捷模式按 `f`，可以直接打开面板。
- 空搜索框里按 `Tab` 循环选择横卡。`↓` 进入推荐，继续向下浏览历史。从首条推荐按 `↑` 回到刚才的卡片。`Enter` 或点击打开，`Esc` 先清空搜索再关闭。中文输入法选词时，按键由输入法处理。
- 顶部默认最多 5 个可切换目标。下方保留 4 个近期候选，第 5 个优先展示同一工作区中标题相关的旧会话。没有相关项时按最近顺序补齐。其余历史可以滚动浏览。当前会话只在搜索结果中出现。
- 支持跨项目、标题和正文查找。先给出标题和项目匹配，再补充仅正文命中的会话，保留会话标题并高亮命中片段。归档、侧边对话及子代理不会出现在结果里。

正文结果由 DSH 的 `sessions.search` 接口提供，受宿主返回数量限制。DSH 0.3.0-rc.4 默认关闭正文索引，Switcher 不改宿主配置。若需启用，在当前桌面配置的 `cordis.patch.yml` 中将 `session-query-sqlite` 的 `config.openAt` 设为 `first-search`，默认的 `:memory:` 索引会在首次搜索时建立。宿主未开启索引或检索失败时，面板会提示仅搜索标题和项目。

搜索使用独立的紧凑横卡，依次展示状态、最多两行标题和项目名。打开期间顺序不变，状态继续更新。启用 Claude 主题时面板自动使用暖色外观。搜索独立记录最近访问，首次使用时按 DSH 的会话更新时间补齐。

### 快切的外观版式与动效配置

安装后在 DSH **左侧栏「插件 (Plugins)」→ 已安装 → 点开 `dsh-switcher`**，即可在详情页直接切换并实时预览所有版式与动效组合（无需重启，立即生效）：

- **卡片版式与信息组织（6 选 1）**
  - **02 器物（默认）** 快切与设置预览使用 182 × 136 像素的原尺寸横卡。历史搜索单独使用 136 × 110 像素的紧凑横卡。
  - **01 素笺**：`158px` 舒展留白，`状态 → 标题 → 项目胶囊`，省去最后输入。
  - **03 界尺**：`138px` 无框竖线分界，唯选中列浮现底面，`状态 → 标题 → 项目胶囊`。
  - **04 墨韵**：`138px` 活跃状态淡底胶囊 + 底部无框项目微标（不同卡双胶囊）。
  - **B2 轻胶囊**：`158px` 统一中性项目胶囊，保留四行 `项目 → 标题 → 状态 → 最后输入`。
  - **01 分签**：`158px` 经典顶栏题签，含「当前」标记与最后输入。
- **文字浓淡与字重（3 选 1）**
  - **清晰实色（默认）**：对齐 DSH 原生主文字黑度与字干渲染（亮色恢复 macOS 原生笔画浓度），状态与项目胶囊提亮；未选中 `400`、选中 `500`。
  - **凝实中黑**：全部卡片标题均采用 `500` 中黑配高对比辅字，快速扫视最扎实省力。
  - **清隽细体**：保留 0.1.11 清淡灰阶细体（未选中弱化），适合偏爱轻柔观感的屏幕。
- **状态图标与切换动效（5 选 1）**
  - **动静异律（默认）**：选中底框 `160ms` 滑动；「运行中」五拍错相流光波，「待确认/待回应」静止外括弧 `[||]` 配 `2.6s` 慢呼吸光标，其余全静。
  - **仅运行动**：选中底框滑动；仅「运行中」波动，「待确认/待回应」保持纯静态高对比。
  - **转弧双动**：选中底框滑动；「运行中」旋转追尾圆弧 +「待确认/待回应」`1.45s` 括弧与微点脉冲。
  - **原版五拍**：保留原版五拍波形与卡片淡入过渡，不启用滑动选中底框。
  - **全静**：关闭所有状态图标循环与切换滑动过渡。

## 构建与安装

快切和历史搜索各自负责入口、按键、候选、样式和状态，都直接使用 DSH 服务。它们只在打包时组合为一个 DSH 安装包。

| 模块 | 入口 | 单独构建 | 输出 |
| --- | --- | --- | --- |
| 快切 | `src/plugin/client.js` | `npm run build:quick` | `dist/quick.js` |
| 历史搜索 | `src/plugin/search/client.js` | `npm run build:search` | `dist/search.js` |

`npm run build` 生成安装包使用的统一入口。运行 `npm test` 可检查两个模块的边界，并比对快切客户端与 `0.1.14-dev.11` 的文件指纹。

### 从 Git 地址安装

Git 安装会通过 `prepare` 自动构建 `lib/`，构建只使用 Node.js 标准库。仓库仍只提交源码，安装后的包携带完整的客户端和宿主入口。

在 DSH 添加插件界面填写 `git+https://github.com/bywangdong/dsh-switcher.git#main`，或使用 macOS 官方桌面应用自带的 CLI：

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
  plugin --profile desktop add 'git+https://github.com/bywangdong/dsh-switcher.git#main'
```

首次安装若出现 `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`，按 DSH 提示打开该 profile 的 `pnpm-workspace.yaml`，把 pnpm 输出的完整包键及 `true` 值加入 `allowBuilds`，保留已有条目，再运行同一命令。授权允许本插件在安装时执行构建脚本；pnpm 11 的 Git 授权键含仓库地址和提交，不能只写 `dsh-switcher`。推荐把 `#main` 换成确认过的完整 commit SHA；使用精确提交授权时，升级到新提交需重新授权。Git 安装不要加 `--ignore-scripts`。

Git 仓库仍需可访问，私有仓库需要当前机器已有相应 Git 凭据。需要免构建授权时，使用下方预构建 `.tgz` 安装方式。参见 [DSH 官方打包与安装说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md#从-github-安装构建脚本这道坎)。

### 从预构建安装包安装

使用 Node.js 20 或更新版本，不需要第三方构建依赖：

```sh
npm run build
npm test
npm run check
npm run pack:local
dsh plugin --profile desktop add /absolute/path/to/dsh-switcher/dist/dsh-switcher-0.1.14-dev.16.tgz --offline --ignore-scripts
```

安装包只有客户端代码、空的宿主入口、插件补丁、包信息和说明。使用官方插件安装路径，不修改 DSH 应用包。针对 DSH **0.2.1-rc.2** 的公开客户端服务开发，目前本机验证平台为 macOS。

Ctrl + Tab 由主文档直接处理完整的按下/松开事件，不通过宿主原生快捷键转发。当前支持会话主界面；焦点位于独立的内嵌网页或 iframe 内部时不接管。终端入口和 Windows 尚未做原生验证。普通浏览器的 Ctrl + Tab 由浏览器占用。

卸载可在 DSH Plugins 中停用或移除 `dsh-switcher`。插件卸载时释放按键监听、会话预览引用、样式和动画。

## 已选视觉

当前采用 **01「分签」/ Dia 尺寸 / 完整 11「五拍」图标**。用户于 2026-10-19 从题签精修的 12 版中最终选择 01，正式实现独立题签和卡片细边。采用该方案的中性半透明明暗材质；此前 B「轻透」、05 亮色 / 05 raised 暗色继续归档保留。

整体 942 × 190，单项 182 × 158，题签高 33px，图标 20px。项目 12px、标题 15px，状态和最后输入 11px；长项目名及原话单行省略，标题最多两行。不足五项时容器随数量缩短，窄窗口横向滚动。选中卡片通过柔和的明度差区分：亮色为浅灰压深，暗色为轻微提亮，无缩放和额外操作提示。浮层使用网页 `backdrop-filter`，尊重减少动态效果、减少透明度及增强对比度设置。

2026-11-12 针对真实使用里"同一项目、全部空闲"的日常场景做了一轮精修，结构、尺寸、字号和图标不变：空闲状态行改显示最近更新时间，非空闲状态文字加重，当前会话加"当前"标记，标题按词折行并均衡，状态图标与文字左缘对齐。取舍与验证见 [本轮记录](design/reviews/2026-11-12-everyday-refinement/README.md)；该版本（0.1.10）只做了浏览器样例验证，尚未安装到 DSH。

![01 分签亮色正式界面样例](design/reviews/2026-10-19-light-selection/light.png)

## 开发与历史方案

2026-10-19 的 [28 案设计研究台](http://127.0.0.1:4382/demo/design-lab/?v=25&theme=dark) 支持明暗、B 基准对照、精选并排、长短文案、英文/代码、窄窗口及模拟主题色。研究代码在 `src/study/`，演示入口在 `demo/design-lab/`，不进入正式插件构建。逐案说明与验证边界见 [设计记录](design/reviews/2026-10-19-design-lab/review.html)。

研究台可读取 `demo/design-lab/private/codex-conversations.json` 中的本机真实聊天快照（5 个标题、最后一条用户输入与 `workspaceName`），有快照时默认选中“Codex 真实对话”；原示例场景继续保留。该目录及包含真实文案的截图目录已忽略，不进入 Git 或插件包。状态图标仍为演示，并非 Codex 实时状态；引用聊天仅显示名称，原话不摘要、不润色。没有本机快照时自动使用原示例。Workspace 使用 Codex 工作目录匹配到的项目名称，列在会话标题下方；“项目 / Workspace”开关（`workspace=0`）可恢复上一版单行页脚。托盘与卡片整体尺寸不变，按住 B 仍显示原始基准。

同日追加 [8 版信息层级研究](http://127.0.0.1:4382/demo/recognition/?layout=shared&theme=dark&scene=real)：根据真实文案过长、难以快速识别的反馈，让项目、状态、标题优先，最后输入成为辅助线索。01 项目索引、02 标题主导、03 状态领读、04 项目题签、05 选中再读、06 共用旁注、07 状态侧栏、08 横向清单。05 只展示选中会话的原话；06 在整条浮层下沿展示所选原话。支持 8 版对照、明暗、材质、长名称和空白压力场景，以及按住看上一版。8 版维持 942×190 外框与完整五拍图标；06 调整内部卡片高度为 124，08 为五行列表。原先 28 案及正文优先的布局均保留。本轮仍只验证浏览器原型，没有改动正式插件。

用户选中 04「项目题签」后，继续做了 [12 版题签精修](http://127.0.0.1:4382/demo/project-tabs/?layout=split&theme=dark&scene=real)，最终选择 01「分签」并接入正式插件。页面保留全部 12 版及当时的取舍、原案对照、真实聊天、明暗、材质和可读性设置。三轮研究固定引用 B 的归档样式，独立于生产实现。[历史研究 QA](design/reviews/2026-10-19-design-lab/project-tabs-qa.md) 与 [01 正式实现 QA](design-qa.md) 分别记录，真实聊天截图仅存在于本机忽略目录。

追加 [无文字状态对照](http://127.0.0.1:4382/demo/status-signals/?placement=corner&theme=dark)：在同一套五拍图标下比较右下角、标题前与原案。推荐先看 A 右下角，支持三版同屏、明暗、长文案与静态形态检查。此研究固定 B「轻透」材质，只用仓库示例数据；未将无文字状态方案应用到正式插件。验证见 [本轮 QA](design/reviews/2026-10-19-status-signals/design-qa.md)。

```sh
npm run dev
```

- 历史 05 设计基线：`http://127.0.0.1:4382/`
- 保留的材质对照：`http://127.0.0.1:4382/demo/materials/?material=glass&theme=dark`
- 正式界面代码的样例验证：`http://127.0.0.1:4382/demo/plugin.html`

样例页使用正式的视图和动画模块，但数据是 fixtures；它不能代替原生 DSH 验证。原生接入与验证记录见 [design/integration.md](design/integration.md)。

```text
src/plugin/          正式插件、真实数据适配、独立视图与动效
src/                 保留的设计基线源码
demo/                示例背景、fixture 与比较控件（不打包）
design/archive/      全部历史设计（不打包）
test/                MRU、状态、数据适配与生命周期测试
scripts/             独立构建、预览服务及语法/资源检查
lib/                 生成的插件文件（忽略 Git）
dist/                可安装 tgz（忽略 Git）
```

历史方案和原项目均保留。主入口不依赖同级项目或仓库外资源。MRU 仅在当前窗口 sessionStorage 保存会话 ID；版式与动效偏好仅在 localStorage 保存枚举键名（`dsh-switcher.prefs.v1`）；提示词与草稿不持久化、不发送到外部服务。预览期间最多额外保留五个会话，关闭立即释放；不轮询所有会话历史，不调用模型。

### Git 安装回归验证

使用 Node.js 22.19 或更新版本及 pnpm 11，在仓库中运行 `npm run test:install`。该检查验证 **HEAD 已提交内容**：从 Git 地址取源码，在临时目录和空缓存下确认未授权构建被拒绝，按 pnpm 返回的精确提交键授权后重试；核对两个入口、补丁和干净构建逐字节一致，并验证 `.tgz` 可在 `--ignore-scripts` 下安装。它不修改日常 DSH profile，也不代替真实宿主交互验证。

可用 `--ref <commit>` 选择已提交版本，用 `--spec 'git+https://github.com/owner/repo.git#<完整commit>'` 验证远端同一提交。`DSH_INSTALL_PNPM` 或 `--pnpm` 可指定 pnpm 可执行文件或其 `.cjs` / `.mjs` 入口；默认使用 PATH 中的 pnpm。检查失败会保留临时目录和安装日志。CI 使用 pnpm 11.28.5 执行相同的 Git 安装检查与现有回归测试。
