# DSH 适配与验证

最早的桌面验证使用 DeepSeek Harness 0.2.1-rc.2，历史搜索适配核对 0.4.0-rc.1。生产入口为 `src/plugin/client.js`，构建产物为 `lib/client.js`。

## 公共服务边界

| 用途 | 来源 |
| --- | --- |
| 会话标题、最近活动、空白判断 | `sessions.list` |
| 空闲状态行的最近更新时间 | `sessions.list.byId[id].updatedAt`，接受 ISO 字符串、毫秒或秒；0.1.10 起使用，客户端快照里的实际格式未在宿主核对 |
| 当前会话 | `sidebarRight.mounted` |
| 项目名称与归属 | `workspaces.list.items[].title / sessionIds`；未分组回退 `sessions.list.byId[id].cwd` 目录名 |
| 主会话范围 | 根据会话的 `origin` 隐藏侧边对话（`side`）与子代理（`subagent`），保留带父会话的普通分支与回退分支（`rewind`）。侧边对话以主会话定位，不计入子代理状态汇总。 |
| 归档排除 | `workspaces.list.archivedSessionIds` |
| 运行、等待用户、未读结果 | `uiSession.sessionStatus`。DSH 0.2.3 的 `readingReady` 首次就绪后，普通会话跟随宿主的 `completionUnread` 与 `completionFailed`。旧宿主及子代理汇总提醒保留本地驻留消读。 |
| 最新用户输入 | 保留的 Session `eventSource` 中最后一条人类 `user/message` |
| 草稿 | 输入框的 `draft` 与 `attachmentIds`，以及列表中尚未预览会话的 `retainedBy.draft` |
| 项目快切 | `dsh-projects` 的 `projectSwitcher.targets()` 提供项目名、运行状态和可选的「新结果」或「待处理」提醒。先按项目过滤，再应用最近访问和数量限制。项目卡片共用会话状态动画，省略会话预览。 |
| 切换动作 | 项目使用 `projectSwitcher.open(id)`，普通会话使用 `uiWorkspace.openSession(id)` |
| 桌面快捷键 | 主文档捕获 `keydown` / `keyup`，同一事件链处理完整手势 |
| 浮层 | `slots` 的 `shell.overlay` |
| 插件详情页配置面板 | `slots` 的 `plugins.bundle.config`（`key: 'dsh-switcher'`），偏好存本机 `localStorage`（`dsh-switcher.prefs.v1`） |
| 明暗主题 | `theme.getTheme()` 与 `theme/change` |

当前会话借用宿主引用。浮层显示后，四款状态优先版式以 `connection: false` 读取其他候选的草稿，B2 和分签连接历史以显示最后输入。关闭或卸载时释放预览引用。一次切换期间候选顺序冻结，标题和状态实时更新。删除或归档候选会取消当前切换。

## 0.1.14-dev.18 项目分栏搜索

- 搜索独立使用 `workspaces.list` 的 `workspaceId` 和 `sessionIds`、`sessions.list`、`uiSession.sessionStatus`。工作区全量主会话决定状态计数。搜索和项目限定只改变可见结果。访问历史在 `sessionStorage`，排序偏好在 `localStorage` 的 `dsh-session-search.order.v1`。
- 输入防抖 170ms。优先消费 `sessions.searchStream` 的 `matches` 和 `done`，请求宿主允许的扩展结果窗口。只有索引仍在构建时至多继续两次。更换查询或卸载立即取消。旧宿主使用 `sessions.search`。正文片段仅用于预览，确认后由 `uiWorkspace.openSession` 打开会话。
- 用 macOS 桌面包内的 DSH 0.4.0-rc.1 CLI，在隔离的 Web 配置中安装插件并加载三组自建会话。按 Web 的会话搜索绑定 `⌥⌘K` 打开分栏，验证纯正文跨项目命中、项目名与正文组合、限定范围、键盘选中和实际打开对应会话。另用打包客户端和合成状态核对浅色、深色、窄窗、图标计数、消读重排、逐条定位及排序记忆。两类验证均未模拟 macOS 桌面系统级快捷键转发。
- 原有横卡和推荐列表的历史搜索基线可在 `398cbd0` 查看。Ctrl+Tab 与历史搜索分开构建，测试锁定此次改动前的快切客户端。

## 0.1.14-dev.11 验证（2026-12-20）

- macOS DSH 0.3.0-rc.4 使用隔离数据目录和合成会话，与 Shortcutter 0.1.46 同时加载。验证 Ctrl+Tab 预览、Esc 取消和松键切换，候选不包含侧边对话，普通回退分支可选。
- DSH Web 宿主验证中英文、明暗主题和 480px 窄窗。单元测试另覆盖索引、历史记录、候选数量、确认时校验及未读提醒。
- 未在日常数据上创建侧边对话，也未调用模型。

## 0.1.14-dev.10 验证（2026-11-26）

- 适配层回归覆盖宿主手动标记、失败状态单独变化、子代理提醒和未预览的纯附件草稿。四个各含一万条历史消息的模拟候选在状态优先版式中产生零次历史连接或扫描，显示最后输入时各连接和扫描一次。
- 浏览器样例验证了六款版式在亮暗主题、1280px 和 480px 窗口下的中英文失败标签、图标颜色及可访问名称。
- macOS 日常 DSH 运行期间通过桌面自带的 CLI 更新插件，安装目录七个文件与安装包逐字节一致。在原窗口的 Switcher 详情页切换示例状态，实际读到 `Last turn failed`。当时详情页版本栏仍显示 `dev.9`，退回原会话后其后台任务继续运行。

## 松键问题与当前边界

2026-10-19 在真实键盘上做了对照。通过 `shortcuts.register` 注册 Ctrl + Tab 时，原生转发能打开浮层，但主文档未收到后续 Control keyup；直接监听主文档 Ctrl + Tab 后，同一键盘正常送达 `keyup ControlRight ctrl=false`，随后提交切换。用户确认松开后正常切换，诊断同时记录了按住 Ctrl 再按 Esc 取消成功。

因此当前版本将整个手势保留在主文档，不在宿主原生通道注册 Ctrl + Tab。系统映射后传入的逻辑 Control 状态直接使用，没有 Caps Lock 特判，没有修改系统映射，也没有原生轮询或额外辅助程序。这个对照锁定了原生转发路径的差异，未进一步断言 Electron/宿主内部的具体丢失位置。

收到 Ctrl + Tab 后立即聚焦浮层，140ms 只控制视觉显示；快速松键可以在显示前提交。以 `ctrlKey` 为准，释放 Shift 或仅释放两个 Control 中的一个不会误提交。失焦、隐藏和输入法组合取消。

**当前限制：**焦点位于独立内嵌网页或 iframe 内部时，事件不会冒泡到主文档，因此不支持从这些区域唤起。不能重新注册原生 Ctrl + Tab 来假装覆盖该场景，否则会恢复已复现的松键故障。终端入口与 Windows 仍需分别原生验证。

## 历史 0.1.2 验证

- `npm test`：12 项通过，包含 MRU/归档/空白过滤、正反循环与冻结、原文提取、状态优先级、真实接口形状及引用释放；并覆盖完整按下/松开、双 Control、Esc 取消、组合输入和卸载监听。
- `npm run check`：语法与本地资源引用。
- 浏览器 fixture：942 × 190 / 182 × 158 / 158 × 106 尺寸；亮暗主题；480px 窄窗口；末项滚动完整可见；Esc 取消；快切与草稿保留。
- 原生 DSH：通过官方 CLI 安装并热加载，Ctrl + Tab 打开真实会话浮层，真实标题和最后输入可见；Enter 提交、真实键盘松开 Ctrl 提交、按住 Ctrl 再按 Esc 取消已观察到。

真实松键证据来自用户操作与临时输入诊断，最终包已移除该诊断。浏览器 fixture 的明暗/窄窗口验证与真实 DSH 的键盘验证分别记录，不相互替代。

## 0.1.3 · B「轻透」材质 · 2026-10-19

用户选定 B 后，将对照页的明暗材质值原样应用于正式 `src/plugin/switcher.css`。只改变配色、透明度、边线、阴影和背景模糊；视图、键盘、数据适配及完整 11 五拍动效代码没有变化。0.1.2 样式完整保存于 `archive/session-material-05/`，对照页的“原版”固定引用该快照。

- `npm run check` 通过：116 个脚本、247 个本地引用；`npm test` 12 项通过。构建及本地打包通过，安装包仍只有 5 个文件。
- 正式样式的浏览器 fixture：亮暗主题均为浮层 942×190、单项 182×158、卡面 158×106；48px 模糊、108% 饱和度与 B 一致，5 个图标均为 family 11。480px 窄窗口下浮层 448×190，末项可滚动到完整可见。控制台无 error。截图在 `reviews/2026-10-19-material-b-production/`。
- 官方 CLI 已将日常 `desktop` profile 的 Switcher 从 0.1.2 更新为 0.1.3。安装目录的客户端、宿主入口和插件补丁与本地构建逐字节一致；客户端 SHA-256：`4b58acdfbf894d1c5b71076b1e2911cb9a632804383cce4e6e67a3f5363fb7b6`。
- 安装后在真实 DSH 用 Ctrl+Tab 打开浮层，读取到真实会话标题与最后输入，并用 Esc 关闭。未重新测试真实键盘的独立 Control 松键；此前用户验证仍为该行为的证据。
- 本轮桌面捕获只返回台前调度缩略图，因此没有把它作为原生材质的精细视觉证明，也未声称完成原生明暗截图验证。浏览器验证和用户在 DSH 的最终视觉体验分开记录。

更新前已备份 Switcher 及配置。其他插件在本轮期间有独立版本更新，因此回退应仅重装 Switcher 的旧包，不整体覆盖 profile 备份。此次 Switcher 更新前后的 `cordis.yml`、`cordis.patch.yml`、`pnpm-workspace.yaml` 一致。


## 0.1.4 · 01「分签」· 2026-10-19

用户最终选择 01 后，将独立项目题签、两行标题、固定状态行与单行次要原话接入正式视图。项目归属按安装宿主的公共 `workspaces.list.items[].sessionIds` 查找，显示 `title`；回退到工作区路径或会话 `cwd` 的目录名，没有信息时显示「未分组」。核对依据为宿主 `dsh-api-workspace-controller` 的 `workspaceView` / `buildSnapshot` 以及 `dsh-client-ui-workspace` 的 `labelOf`。没有根据路径猜测已归属会话的项目名称。

- 工作区订阅实时更新改名与归属。状态短标签保留「待确认」和「待回应」的区别，并可并列「有草稿」；辅助名称保留完整状态语义。
- `npm test` 14 项通过；新增工作区命名回退、状态短标签和改名/归属更新检查。原有键盘、MRU、引用释放及草稿处理保持。
- 浏览器使用正式 `view.js`、`core.js`、`motion.js`、`switcher.css`：1280×720 明暗均为 942×190 / 182×158；480×720 下外框 448×190，末项滚动位置 494px 且完整可见。长名称、两行标题、单行摘录、状态并存、动态改名、取消、确认、草稿保留与卸载通过。
- 所有图标仍为 family 11；减少动态效果后两次图形采样一致，减少透明度/增强对比度时关闭背景模糊并强化选中边界。控制台无 error。
- 完整设计比较见项目根目录 `design-qa.md`；公开样例截图在 `reviews/2026-10-19-split-production/`，真实聊天比较图只在忽略目录。

本轮构建、打包与 push，不更新已安装 DSH。因此上述新增 UI 和工作区数据映射尚未在宿主实机联调；0.1.2 的真实松键证据与 0.1.3 的安装记录不当作 0.1.4 的安装验证。

### 后续安装验证 · 2026-10-19 22:06（Asia/Shanghai）

用户随后要求安装试用。通过应用内置官方 CLI，将日常 `desktop` profile 的 Switcher 从 0.1.3 更新到 0.1.4，已热加载。安装目录的客户端、宿主入口、包信息和插件补丁与 0.1.4 安装包逐字节一致；客户端 SHA-256 为 `ace5e464c653ac258156deea5b1a831c58fb722e3322549c6fa87f97aedd2c84`。

真实 DSH 主界面中，Ctrl+Tab 唤起浮层，可访问树显示项目「Agent」、真实会话标题、「有草稿」和「已就绪」状态。Esc 关闭后原会话与未发送草稿保持。此次没有重新验证真实键盘的独立 Control 松键，也未把系统返回的低分辨率台前调度缩略图当作精细材质验证。

更新前已备份原插件和配置；安装后 `cordis.yml`、`cordis.patch.yml`、`pnpm-workspace.yaml`、其他依赖及应用包均保持一致。回退时仅重装此前的 Switcher 包，不整体恢复 profile，以免覆盖其他插件后续变更。


## 0.1.5 · 亮色浅灰选中态 · 2026-10-19 22:25（Asia/Shanghai）

根据用户对实际亮色截图的反馈，参考暗色的柔和明度差，将亮色选中卡由高不透明度白色改为低不透明度浅灰，并加深选中卡的中性状态和摘录。增强对比度下摘录仍使用主文字色。暗色、视图结构、键盘和数据适配没有改动；0.1.4 样式完整归档。

- `npm run check`：128 个脚本、294 个本地引用通过；既有 14 项测试通过，构建和打包通过。安装包仍只有 5 个文件。
- 浏览器明暗和 480px 窄窗已验证，选中末项完整可见。暗色浮层区域前后像素一致；增强对比度下选中轮廓、摘录和无模糊背景正确。详见本轮 `reviews/2026-10-19-light-selection/design-qa.md`。
- 官方 CLI 已将日常 `desktop` profile 从 0.1.4 更新为 0.1.5，安装的 5 个文件与安装包逐字节一致。客户端 SHA-256：`074438154a9c4f12d3db18632caced12431483aa7323c9c60941f832e1005b3b`。
- 真实 DSH 的 Ctrl+Tab 正常唤起浮层，可访问树可见「Agent」项目、真实标题、「有草稿」和「已就绪」；Esc 关闭后仍在原「AI助手升级询问」会话。本轮不把这些功能检查当作原生细节材质截图，也未重新验证独立 Control 松键。
- 更新前已备份旧插件和配置。`cordis.yml`、`cordis.patch.yml`、`pnpm-workspace.yaml`、其他依赖及应用 `app.asar` 均未变化。回退应只重装旧 Switcher 包。


## 0.1.7 · 性能与鼠标确认 · 2026-10-19

保留 0.1.5 的全部 CSS。选中变化与内容刷新分离；宿主更新逐帧合并并按字段比较；列表宽度由 ResizeObserver 缓存。最后输入使用当前宿主公开事件窗口的 revision / change 增量，替换或缺失版本回退完整窗口；草稿布尔状态未变时不发布通知。当前会话借用宿主绑定，避免额外 retain 和重复订阅。

完整五拍的直线形状使用等价端点绘制，静止图标收敛后停止更新，动态形状按屏幕 RAF 节奏更新；波形与阻尼保留。macOS Ctrl 点击产生 contextmenu 时，在卡片内直接提交，普通右键不提交，Control 松键不重入。

- 19 项测试、语法/资源检查（133 个脚本、298 个引用）、构建和 5 文件打包通过。浏览器实际 Ctrl 修饰点击、取消/草稿保留、动态项目与状态、明暗及 480px 窄窗通过。原始数据与复现方法见 `reviews/2026-10-19-performance/README.md`。
- 同卡片 200 次移动：展示数据读取 1,000→0，文字替换 4,000→0；100 次循环：文字替换 2,000→0，选中相关属性写入保留 300 次。合成事件负载的完整历史读取 2,001→1。这些是插件工作量，不是实机 DSH 整体 FPS。
- 官方 CLI 已将日常 desktop profile 更新至 0.1.7，5 个安装文件与包逐字节一致；客户端 SHA-256：`e9f90bf8a34afefc7c398d58f46c9f8fe9a2e5d2a13762288ceb6f0112880f04`。
- 真实 DSH 主界面中 Ctrl+Tab 打开浮层后，以 Ctrl 修饰点击另一张卡片，目标会话标题与侧栏选中状态更新且浮层关闭；随后普通点击成功返回验证前会话。真实 Control 独立松键未另行采样，仍与历史证据分开。
- 更新前备份原插件及配置；其他依赖、三份宿主配置及应用 app.asar 未变化。回退只重装 Switcher 旧包，不能覆盖整个 profile。

## 0.1.8 · 打开时隐藏光标 · 2026-10-19

每次打开先隐藏面板内的光标，有位移的 pointermove 才恢复；面板外、关闭后均保持正常光标。沿用静止鼠标不抢选中项、移动选中及 Ctrl 点击提交的既有行为。仅增加浮层局部状态与 CSS，不增加全局监听或轮询。

- 19 项测试、语法/资源检查和构建通过；正式 HTTP fixture 的明暗、480px 窄窗、键盘循环、移动恢复、重开、Ctrl 点击及卸载共 10 项操作检查通过，详见 [验证记录](reviews/2026-10-19-pointer/README.md)。
- 官方 CLI 已安装 0.1.8，5 个包内文件一致；客户端 SHA-256：`086797bf3452f285f4f57672db141a12e930a36f68d13504e92d25aa3f90e1f2`。真实 DSH Ctrl+Tab 唤起、Esc 取消与原会话保留通过。
- 光标可见性不能从原生可访问树确认，本轮未把浏览器的光标验证称为原生验证。其他依赖、宿主配置和应用包保持一致，回退仅重装 0.1.7。

## 0.1.9 · 材质与焦点精修安装 · 2026-10-24

- 保留 01「分签」、942×190 / 182×158 和完整 11 图标，只更新表面、边线、阴影与选中过渡。浏览器证据和量值见 [精修记录](reviews/2026-10-24-edge-refinement/README.md)。
- `npm run check`（134 个脚本、298 个引用）、19 项测试、构建和 `npm run pack:local` 通过；安装包 5 个文件，17.6 kB。
- 通过应用内置 CLI（0.2.1-rc.2）执行 `plugin --profile desktop add .../dsh-switcher-0.1.9.tgz --offline --ignore-scripts`，日常 `desktop` profile 从 0.1.8 更新到 0.1.9。安装目录 5 个文件与 tgz 解包内容逐字节一致；客户端 SHA-256：`0b34f2f1b467c69bbbace00f2ae3fe261dace79c41e658d3acb6bf6ebfe5399d`。profile 的 `package.json` 与 `pnpm-lock.yaml` 指向 0.1.9 包，属于预期变化。
- 更新前完整备份到 `.switcher-backups/20261024-084640-before-0.1.9-refinement`。`cordis.yml`、`cordis.patch.yml`、`pnpm-workspace.yaml` 与备份哈希一致；其他依赖和应用包未重装。回退时只重装备份中的 0.1.8 Switcher 包，或重新添加 0.1.8 tgz。
- 安装成功只证明文件与版本更新；真实 DSH 中的最终材质和 Ctrl+Tab 体验待用户实际查看确认，不能由浏览器 fixture 代替。

## 0.1.11 · 多版式与动效配置开关 · 2026-11-13

- 新增 `src/plugin/settings.js`，通过 `ctx.slots.inject('plugins.bundle.config', ...)` 注册 `{ name: 'plugins.bundle.config', key: 'dsh-switcher' }` 配置卡片（含内置实时样例预览与唤起真实会话浮层按钮），不改动 `package.json` 的 `dsh.client.inject` 依赖列表，不阻塞无插件管理页的受限环境。
- `src/plugin/view.js`、`src/plugin/motion.js` 与 `src/plugin/switcher.css` 支持 6 套版式（默认 `kibutsu` 02 器物，及 `sujian` 01 素笺、`jiechi` 03 界尺、`moyun` 04 墨韵、`b2` 轻胶囊、`split` 01 分签）与 5 套动效模式（默认 `balanced` 动静异律，及 `running-only`、`orbital`、`classic`、`off`），偏好持久化于 `localStorage`（`dsh-switcher.prefs.v1`）并跨窗口同步。
- 0.1.10 的 `01 分签` 样式快照归档于 `design/archive/session-split-0.1.10/`；过渡稿 `B2` 归档于 `design/archive/session-unified-pill/`；字体、分组与状态优先研究页分别保留在 `demo/typography/`、`demo/grouping/`、`demo/wabi/`。
- 本轮完成构建、单元测试、语法与本地引用检查、`npm run test:install` Git/tarball 安装验证及浏览器 fixture 明暗/窄窗验证，并推送 `main` 供用户在真实 DSH 中安装体验；浏览器验证不代替真实 DSH 原生体验。

## 0.1.12 · 字体清晰度与对比度修正 · 2026-11-13

- 根据用户在真实 DSH 使用一天后的亮色实机截图反馈（"字体略清淡，看的有点费眼"），对比 DSH 官方 `ui-theme` 色阶定位四项叠加成因并修正：
  1. 亮色移除强制 `-webkit-font-smoothing: antialiased` 削细（对齐 DSH 原生 CoreText 字干浓度，仅暗色/`soft`/`split` 启用灰度抗锯齿），并优先继承宿主 `--dsw-font-family`。
  2. 未选中卡片标题由灰化 `#3a3d43` / `#c6c8cc` 提至接近原生主文字的实色 `#16191f`（亮）/ `#eceef2`（暗），选中卡 `#0f1115` / `#f9fafb` 配 `500` 字重；保留 `14px` 标题字号以确保 11 字中文单行不断行。
  3. 状态行与项目胶囊升至 `11.5px` 并显著提升明暗对比度（含选中浅灰底上的独立加深状态色与五拍静止竖条 `.74` 不透明度）。
  4. 在插件详情页新增 **「文字浓淡与字重」** 实时切换（默认 `crisp` 清晰实色、全卡 500 的 `medium` 凝实中黑、保留 0.1.11 灰阶的 `soft` 清隽细体）；已存 0.1.11 偏好的设备升级后自动获得默认 `crisp`。
- 完成 26 项单元测试、`npm run check`、`npm run test:install`（Git 与 `.tgz`）及浏览器 fixture 明暗三档同屏对照、配置页与 480px 窄窗验证；真实 DSH 观感由用户升级体验确认。

## 0.1.13 · 排除子代理会话 · 2026-11-14

- 修正用户点击查看 subagent 后切换器出现子代理卡片的问题：
  - 原因：旧版 `candidates()` 只在 `recent` 回退排序里过滤了子代理，而 `known = [...ids, current, ...history]` 允许已访问过的 subagent 留在候选集中；同时 `host.js` 在 `sidebarRight.mounted` 指向 subagent 时会将其写入 `sessionStorage['dsh-switcher.mru.v1']`。
  - 处理：在 `src/plugin/core.js` 新增 `isSubagentSession()` 与 `resolveSessionTarget()`，结合 DSH 官方 `origin === 'subagent'`、`delegationDepth > 0`、`subagentCatalog` 映射及非顶层 `ids` 成员（加宿主 `sessions.subagentAddress` 检查），彻底禁止子代理进入 `candidates`、`history` 与 `exists`；同时保留顶层 `ids` 中不带 `origin: 'subagent'` 的普通 fork。
  - 若用户在查看某个 subagent 时按 `Ctrl+Tab`，`SwitchCycle` 通过 `host.activeSession()` 锚定到其父/根普通会话（可直接切到其它会话或返回父会话，孤立 subagent 从首/末个普通会话开始循环），不再将 subagent 写入 MRU，并自动清理 `sessionStorage` 中已残留的旧 subagent 记录。
- 完成构建、`npm run check`、28 项单元测试及 `npm run test:install`（Git 与 `.tgz`）回归验证，并重装到日常 DSH `desktop` profile。
