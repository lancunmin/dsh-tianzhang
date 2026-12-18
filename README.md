# 天章 · dsh-tianzhang

> 制度化 Agent 编排器 —— DeepSeek Harness（DSH）插件。
> 三省六部 / 三公九卿 / 二府三司 / 元代一省制 / 明代内阁制 / 清代军机处，御前制度终端：真实运行引擎 + 模型工具 + 真实子智能体遣使 + 同源仪表盘。

天章把一条复杂任务放进「朝堂」：中书起草 → 门下封驳 → 六部分办 → 御史监察 → 御前裁决（或自动御准）。
每一步都是引擎里的确定性状态转移，不是提示词表演：驳回真的退回重拟、弹劾真的进整改轮次、检查点真的可以回滚、御令真的幂等。
执行阶段可调用 `tianzhang_dispatch`，经 DeepSeek Harness 的 `ctx.subagents` 服务把各分项**并行交给真实的子智能体**（每项一个独立子会话、各自上下文），回收产出后自动记账并进入监察。

---

## 一、装进 DeepSeek Harness

### 已在 `web` profile 安装并验证

插件源码目录：`plugins/dsh-tianzhang/`
运行实例安装位置：`~/.dsh/profiles/web/node_modules/dsh-tianzhang`（复制件），并在
`~/.dsh/profiles/web/package.json` 的 `dependencies` 与 `dsh.profile.bundles` 中登记。

启动 DSH Web：

```bash
dsh web --no-open --port 3080
# 终端会打印形如 http://127.0.0.1:3080/?token=... 的地址，用浏览器打开
```

（本机 `dsh` 也可以用 `~/.dsh` 对应的桌面版 CLI；实测命令：
`ELECTRON_RUN_AS_NODE=1 "DeepSeek Harness.exe" --expose-internals ".../dsh-desktop-host/lib/cli.js" web --no-open --port 3080`）

### 手动安装到任意 profile

1. 把本目录复制到 `~/.dsh/profiles/<profile>/node_modules/dsh-tianzhang`；
2. 在该 profile 的 `package.json` 中：
   - `dependencies` 增加 `"dsh-tianzhang": "file:<本目录绝对路径>"`；
   - `dsh.profile.bundles` 末尾加入 `"dsh-tianzhang"`；
3. 重启 `dsh web`（或对应桌面端）。

> 插件入口与 `cordis.patch.yml` 会自动把 `tianzhang` 挂进层栈；不需要改 DSH 自身代码。
> 桌面端 profile（`profiles/desktop`）**未自动安装**，避免未经实测影响你日常使用的桌面客户端。
>
> **真实多智能体实测（2026-12-18）**：在 DSH Web 对话中让模型调用 `tianzhang_dispatch { runId, autoAdvance: true }`，宿主为「户部 / 礼部 / 工部」三项各派生了一个真实子会话（`origin: subagent`、`delegationDepth: 1`，父会话同一，三路分别耗时约 18.6s / 9.7s / 5.0s），产出回收后自动记账并推进到「监察 · 考课」；DSH 会话日志里可见 `subagent/catalog` 三条子会话登记与 `tool/result`，仪表盘「遣使分办 · 真实子智能体」面板列出子会话 id 与交付全文。

### 卸载

从 `dsh.profile.bundles` 与 `dependencies` 中移除 `dsh-tianzhang`，删除
`node_modules/dsh-tianzhang`，重启即可。数据在 `~/.dsh/storages/tianzhang/state.json`，删除即清空。

---

## 二、在 DSH 里怎么用

### 1. 对话中（模型工具）

模型会看到 7 个工具，全部走真实引擎并写盘：

| 工具 | 作用 |
| --- | --- |
| `tianzhang_catalog` | 制度库：六套模板、八项制度开关、自定义制度、全局默认模板与当前对话指定模板 |
| `tianzhang_run` | 开朝：按模板或自定义制度创建运行（省略 templateId 时优先当前对话指定，否则全局默认），返回 `runId` 与当前阶段的明确指令 |
| `tianzhang_advance` | 呈报当前阶段结果并推进（`draft / approve / reject / execute / pass / fail`） |
| `tianzhang_dispatch` | **执行阶段 · 真实多智能体遣使**：把草诏分项并行派给 DSH 子智能体（`ctx.subagents`，默认 `spawn`），回收产出、记入卷宗，全部办竣自动呈报并推进到监察 |
| `tianzhang_status` | 查全部运行，或单个卷宗（指令、检查点、事件、御令、成案结果） |
| `tianzhang_command` | 下御令：`approve / reject / pause / resume / cancel / reopen / appoint / rollback` |
| `tianzhang_system` | 设置默认模板（`set_default`，可选全局 `global` 或仅当前对话 `session`；`clear_session` 恢复跟随全局）、开关制度、另存/更新/删除自定义制度版本 |

一句典型触发：「用天章三省六部办这件事：……」模型会开朝，然后按阶段指令逐步推进；到执行阶段，指令会推荐调用 `tianzhang_dispatch { runId, autoAdvance: true }` 让真实子智能体并行分办（也可由模型自行逐项承办后用 `tianzhang_advance` 呈报）。需要圣裁时停下请你定夺（你可以在对话里说「准奏」，也可以到仪表盘点）。

**全局应用 / 仅当前对话应用**：
- 在仪表盘「政治制度图鉴」顶部选择「应用范围」——「全局默认」影响所有未单独设置的对话；「仅当前对话」只对打开面板时的当前 DSH 对话生效（面板会把当前 `sessionId` 传给仪表盘），其他对话仍用全局默认；
- 也可以在对话里直接对 Agent 说：「把全局默认制度设为明代内阁」或「只在这个对话里用清代军机处」；模型调用 `tianzhang_system { action: "set_default", templateId, scope: "global" | "session" }`；
- 解析优先级：`tianzhang_run` 显式传的 `templateId / systemId` > 当前对话指定 > 全局默认；「恢复跟随全局」会清除当前对话的单独设定。

#### 真实多智能体：`tianzhang_dispatch` 怎么工作

1. 仅当运行处于执行阶段、且由对话中的 Agent 调用（工具执行上下文带父会话 `exec.agent`）时可用；
2. 对草诏的每个分项调用 `ctx.subagents.start(provider, { label, prompt, parent, signal })`，宿主为每项派生一个**真实子智能体会话**（`origin: subagent`、`delegationDepth: 1`，独立上下文，可在 DSH 的「子智能体」面板看到）；
3. 并行等待全部回收，逐个 `dispose()`，把子会话 id、耗时、交付全文记入 `run.delegations`，并追加 `delegate.completed / delegate.failed` 事件；
4. 全部办竣时自动以 `execute` 呈报（产物名取「部门·分项」，摘要取各子会话交付），推进到监察阶段；部分未竟则只记账不推进，可对未竟项再次 `tianzhang_dispatch`（`items` 只传未竟项）；
5. 若宿主没有 `subagents` 服务、或调用方不是 Agent（例如 HTTP 接口），工具会明确报错并退回「模型自行承办 + `tianzhang_advance`」路径；
6. 仪表盘「遣使分办 · 真实子智能体」面板与「制度模块 → 适配器能力清单」会如实显示当前可用的子智能体提供方（`spawn` / `fork`）与每路遣使记录。

> 区分两层：引擎的状态转移、检查点、御令幂等始终是确定性的；「多智能体」是否发生，取决于是否真的调用了 `tianzhang_dispatch` 去派生 DSH 子会话，以及宿主的 `subagents` 服务是否可用。

### 2. 仪表盘（DSH Web）

- DeepSeek Harness **原生右侧边栏「天章」页签** → 直接显示当前对话适用的制度架构、主理 Agent、职位 Agent 状态、五阶段进度与真实子智能体任务；每 5 秒同步，可从栏内打开完整终端；
- 对话里天章**开朝后会自动展开右侧栏并打开「天章」页签**（每个运行只自动展开一次，手动收起后不会反复弹开）；也可随时在右侧栏引导页（「＋」/「开始」）点「天章」手动打开；
- 若宿主 DSH 版本没有原生右侧栏服务（`sidebarRight`），插件会自动跳过右侧栏功能，悬浮「章」与设置页仍正常可用；
- 右下角悬浮的朱砂「章」印 → 打开**右下角浮动终端**（`/tianzhang/`，不占满全屏）；「章」可拖动并记住位置；面板顶部与底部都有醒目的朱砂「✕ 关闭 · Esc」按钮，点击面板外或按 Esc 也可关闭；
- 设置对话框左侧导航「天章」→ 内嵌同一仪表盘；
- 也可直接访问 `http://127.0.0.1:<port>/tianzhang/`。

六个视图：制度图鉴（总览与统计）、议政运行（案卷、时间轴、御前裁决、检查点回滚、任命、预旨）、
制度设计（图形化自定义制度）、制度模块（八项制度开关与运行时能力协商）、历代总表（夏商西周至明清官制）、史官卷宗（卷宗目录与导出 JSONL）。

### 制度设计：图形交互与导入导出

- 从六套内置模板或「我的制度」载入底本，在画布上**拖动职位**、从节点右侧圆点**拖线建立关系**，也可用「连接关系」依次点选起点与终点；
- 点击职位可修改名称、称谓、职责、主官、性情与权力；可增设/删除职位、删除关系、撤销改动，并在顶部为五个阶段重新指定主持职位；
- 右侧可编辑承办部门与八项制度开关；草稿实时预览解析结果与阻塞/提醒，未保存改动不会影响内置模板或正在运行的案卷；
- 内置模板底本点「保存为新制度」；自定义制度可「保存修改」或「另存为新制度」。保存后在总览的「我的制度」中选择**全局默认**或**仅当前对话**；
- 每套制度可单独导出，也可在「我的制度」右上角整套导出；支持选择 JSON 文件或粘贴 JSON 导入。默认生成新 id，重名自动追加「（导入）」；勾选「同 id 已在则覆盖」会覆盖同 id 制度并将版本 +1；
- 导出格式为 `tianzhang.system`，整套导出为 `tianzhang.systems`。导入保留职位覆盖、关系、坐标、部门、阶段主持、制度覆写等设计内容；删除正在作为默认使用的自定义制度时，相关引用自动回落。
仪表盘每 5 秒轮询 `/tianzhang/api/state`，对话里模型推进后页面会自动刷新。

### 3. HTTP API（同源）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/tianzhang/api/health` | 存活探针 |
| GET | `/tianzhang/api/state?session=<id>` | 仪表盘全量快照（带 `session` 时返回该对话的指定模板或自定义制度） |
| GET | `/tianzhang/api/sidebar?session=<id>` | 原生右侧栏轻量快照（制度架构、职位状态、阶段与真实任务进度） |
| GET | `/tianzhang/api/catalog` | 制度库 |
| GET | `/tianzhang/api/runs` ・ `/runs/:id` | 运行列表 ・ 卷宗详情 |
| GET | `/tianzhang/api/runs/:id/export` | 导出 NDJSON（机密案打码） |
| POST | `/tianzhang/api/runs/:id/commands` | `{ type, payload, idempotencyKey }` 下御令 |
| POST | `/tianzhang/api/institutions/:id` | `{ enabled }` 开关制度 |
| POST | `/tianzhang/api/settings` | `{ defaultTemplate?, systemId?, scope?: "global"\|"session", sessionId?, clearSession?, motion? }` |
| POST | `/tianzhang/api/systems/preview` | `{ system: 草稿 }` 实时解析与校验，不落盘 |
| POST | `/tianzhang/api/systems` | `{ action: create/update/list/remove, ... }` 自定义制度 |
| POST | `/tianzhang/api/systems/import` | `{ payload, overwrite? }` 导入单套或整套制度 |
| GET | `/tianzhang/api/systems/export` | 导出全部自定义制度（`tianzhang.systems`） |
| GET | `/tianzhang/api/systems/:id/export` | 导出单套制度（`tianzhang.system`） |

POST 带 `Origin` 时必须与 `Host` 同源，否则 403；请求体上限 64KB。

---

## 三、引擎语义（不是演示数据）

- 状态：`running / awaiting_imperial / paused / completed / cancelled / blocked`；
  阶段：`draft → review → execute → supervise → confirm`，逐案按模板阶段展开。
- 八项制度（可拆装，影响真实分支）：`council` 朝议封驳、`appointment` 选官任命、`merit` 罢免考察、
  `exam` 科举试任转正、`supervise` 监察与弹劾整改、`auto` 自动御准、`reward` 记功、`grading` 信息分级打码。
- 复核被否的措辞随制度而定：唐三省六部、北宋二府三司、明代内阁制为「封驳」；
  西汉三公九卿、元代一省制、清代军机处为「驳议」；退回起草后的下一稿须逐条回应意见。
- 监察 `pass` 时校验考课：缺等第或 `score <= 2` 记为低等并强制上御批；`fail` 首次退回整改一轮，
  再次 `fail` 上升为弹劾未决、交御前裁决。
- `confirm` 阶段：有未决弹劾或关闭了 `auto` → `awaiting_imperial`；否则自动御准成案。
  停在待御批时预先下的 `approve / reject` 会在进入 `confirm` 时生效。
- 御令幂等：相同 `idempotencyKey` 重放只返回 `duplicate:true`，不重复记账。
- 检查点：每次阶段切换存快照，`rollback` 可回到任意检查点并追加回滚事件；案卷完整重放自事件流。
- 自定义制度：可改职位名称/称谓/职责/主官与坐标、增删职位和关系、指定阶段主持、编辑承办部门、加/减权力、覆写制度开关；缺少 `DECOMPOSE_TASK`（拆分权）等结构冲突时
  **保存不报错**，但以它 `tianzhang_run` 会进入 `blocked` 并说明补权恢复路径。
- 运行时能力协商：DSH 0.2.0-rc.2 无「工具硬拦截」→ `supervise` 制度自动降级为事后复核并显式说明，
  影响哪些制度、缺什么能力，仪表盘顶栏与制度模块都能看到。

数据文件：`~/.dsh/storages/tianzhang/state.json`（读改写走临时文件 + rename，损坏自动备份为
`state.json.corrupt-<ts>` 并回落默认状态）。

---

## 三·五、历史蓝本（勘正后）

六套模板只取正史官制为蓝本，职位主官均为**确曾任该职**者；引擎中的权力代码（如 `VETO`）是协作机制的抽象名，不是对史实的复原。

| 模板 | 蓝本 | 权力架构 | 主官（史实任职） |
| --- | --- | --- | --- |
| 三省六部 | 唐 · 中央官制 | 中书省草拟制敕，门下省审议封驳（侍中、给事中），尚书省领六部奉行；三省长官共议国政于政事堂。御史台独立监察。唐尚书令自太宗后不轻授、长期虚置，尚书省实际长官为左右仆射，模板取左仆射 | 中书令·张九龄（开元二十二年迁中书令）；侍中·魏征（贞观七年为侍中）；尚书左仆射·房玄龄（贞观三年拜）；御史大夫·颜真卿（至德二载迁御史大夫） |
| 三公九卿 | 西汉 · 中央官制 | 丞相总领政务；太尉掌军事（不常置）；御史大夫为副丞相、掌监察按劾；九卿分掌礼乐、刑狱、财计与皇室器用，模板取太尉、廷尉、大司农、少府为代表。治粟内史为更名前称，太初元年以后称大司农，故用「大司农」 | 丞相·萧何；太尉·周勃；御史大夫·晁错；廷尉·张释之；大司农·桑弘羊；少府·阳城延（主持长乐宫、未央宫营建与长安城修筑） |
| 二府三司 | 北宋前期 · 中央官制 | 中书门下（政事堂，同平章事）总政务；枢密院（枢密使）掌军政；三司（盐铁、度支、户部，三司使）掌财计，合称二府三司。台谏掌监察言事；**封驳在门下省给事中，不在谏院** | 同平章事·王安石（熙宁三年拜）；枢密使·韩琦（嘉祐元年拜）；三司使·沈括（熙宁末权三司使）；给事中·王岩叟（元祐初兼权给事中，封还敕黄）；知谏院·欧阳修（庆历三年为谏官）；御史中丞·包拯（嘉祐中权御史中丞） |
| 元代一省制 | 元 · 中央官制 | 废三省，只设中书省总领政务，六部隶中书省；枢密院掌军事，御史台掌监察，宣政院掌吐蕃与佛教事务；地方设行省。元不设门下省，复核以御史台按制驳议进行 | 中书右丞相·脱脱（至正初拜，修辽金宋三史）；知枢密院事·伯颜（灭宋统帅，后掌枢密院）；御史大夫·玉昔帖木儿（至元末任）；帝师·八思巴（领宣政院事） |
| 明代内阁制 | 明 · 中央官制 | 洪武十三年废中书省与丞相，六部直隶皇帝；永乐后设内阁，首辅票拟，司礼监批红；六科给事中掌封驳，都察院掌监察。不设丞相 | 内阁首辅·张居正（万历初）；兵科给事中·杨涟；吏部尚书·王国光（万历初）；兵部尚书·于谦（正统末）；南京右都御史·海瑞（万历间）；司礼监秉笔太监·冯保 |
| 清代军机处 | 清 · 中央官制 | 清沿明制设内阁与六部；雍正设军机处，军机大臣承旨拟旨、督促执行；内阁处理日常文书；六科给事中雍正初并入都察院，封驳权渐弱，复核以都察院台谏名义进行；理藩院掌蒙藏回部事务 | 军机大臣·张廷玉（雍正朝）；东阁大学士·刘统勋（乾隆朝）；左都御史·刘墉（乾隆朝）；理藩院尚书·松筠（嘉庆朝） |

历代官制总表按正史《百官志》《职官志》与通行说法改写：夏「王以下设官」、商「尹·卿士／内服·外服／师（右中左）」、西周「卿事寮·太史寮／分封制（国·野）／西六师·成周八师」、秦汉至清各按其实（如宋「台谏·给事中封驳」、明地方「省（三司）·府·县」、明监察「都察院·六科·厂卫」、清「军机处／省·府·县」）。史料不足一格记「—」，不套用后世概念。

> 说明：早先安装时曾写入 5 件脚本生成的演示案卷（含 1 套自定义制度），**已于 2026-12-18 全部删除**，并备份为 `state.json.bak-<ts>`；当前 `state.json` 只保留真实运行记录，不再预置任何虚构案卷。

---

## 四、目录结构

```
dsh-tianzhang/
  package.json          DSH 插件清单（main / ./client / cordis.patch.yml / dsh.bundle / dsh.client）
  cordis.patch.yml      bundle 层：插入行 id=tianzhang
  dsh.plugin.json       插件声明（entry / client）
  lib/
    domain.js           六套模板、职位与权力、八项制度、历代总表、能力协商、默认模板作用域、自定义制度校验
    engine.js           阶段状态机、事件、检查点、御令、幂等、导出、指令生成
    store.js            持久化（resolveStore / Store.mutate）
    service.js          视图聚合（stateView / catalogView / saveSystemFromInput）
    delegate.js         真实子智能体遣使层：探测 ctx.subagents、构造分项指令、并发 start/回收/dispose
    tools.js            七个模型工具（直接注册原始 JSON Schema，不依赖 @deepseek-ai/dsh-tools）
    server.js           webServer 路由：静态页 + /tianzhang/api
    index.js            Cordis 入口：inject=['tools']，再注入 webServer 挂路由
  client/client.js      浏览器插件：原生右侧栏「天章」+ settings.section + shell.overlay 悬浮「章」印
  ui/                   同源仪表盘（index.html + assets/app.js 等，暗色版画风）
  test/                 node:test：引擎/史实守卫/存储 24 例 + 遣使分办 9 例 + HTTP 路由/右侧栏 5 例，共 38 例
```

## 五、测试

```bash
cd plugins/dsh-tianzhang
node --test test/engine.test.js test/delegate.test.js test/server.test.js   # 38/38 通过（含右侧栏引导入口与自动展开、史实守卫、默认模板作用域、真实遣使记账/并发/失败重试、自定义制度解析与导入导出、HTTP 设计接口用例）
```

## 六、已知事项

- `deepseek-harness-zh_pro@0.5.0` 的客户端改写 `locale.lookup` 与 DSH 0.2.0-rc.2 不兼容，
  启用时会让 Web 主界面白屏（`Failed to load plugins` / `chain is not iterable`），与天章无关。
  已把它从 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 暂时摘除（`dependencies` 保留）；
  需要恢复时把 `"deepseek-harness-zh_pro"` 加回 `bundles` 即可（但 Web 会再次白屏）。桌面 profile 不受影响。
- `dsh-plugins-finder@0.1.8` 被宿主以版本不兼容跳过；`dsh-at-file` 在 0.2.0-rc.2 下导入失败。
  这两项都是既有问题，与天章无关。
- 工具是从 profile 目录加载的，因此工具注册不 import `@deepseek-ai/dsh-tools`，避免 out-of-tree 解析失败；
  若将来宿主把它放进依赖图，可平滑换回 `defineTool`。
- 状态文件 `~/.dsh/storages/tianzhang/state.json` 不预置任何演示案卷，只记录真实调用产生的运行。安装时写入的 5 件脚本演示案卷（含 1 套自定义制度「度支改制·中书门下」）已删除并备份为同目录 `state.json.bak-<ts>`。
- 真实遣使需要宿主加载 `@deepseek-ai/dsh-subagent` 与至少一个提供方（DSH 0.2.0-rc.2 基础包默认加载 `spawn` / `fork`）；若 profile 精简掉这些包，工具会返回「无法遣使：宿主未加载 subagent 服务」并退回自行承办路径。
