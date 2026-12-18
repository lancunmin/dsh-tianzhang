/* 天章 · 领域模型
 * 政治制度模板（三省六部 / 三公九卿 / 二府三司）、可启用的制度模块、
 * 权力与能力清单、历代官制总表、自定义制度版本与结构校验。
 * 纯数据 + 纯函数，不依赖 DSH，可在 node:test 中直接跑。 */

export const POWERS = {
  DECOMPOSE_TASK: '拆分任务 · 起草框架',
  DRAFT: '起草诏令 · 提交草案',
  REVIEW: '复核 · 提出意见',
  VETO: '封驳 / 驳议 · 退回重拟',
  DISPATCH: '调度 · 分派执行',
  EXECUTE: '承办 · 提交产出',
  SUPERVISE: '监察 · 过程复核',
  IMPEACH: '弹劾 · 指出问题',
  EVALUATE: '考课 · 评定等第',
  SIGN_OFF: '御批 · 最终裁决',
  APPOINT: '任免 · 更换主官',
  IMPERIAL_COMMAND: '下诏 · 御令'
};

export const RUNTIME = {
  id: 'dsh-native',
  label: 'DeepSeek Harness',
  subtitle: '当前会话 · 原生插件运行时',
  capabilities: {
    parallelAgents: true,
    pauseResume: true,
    hardToolInterception: false,
    mutablePermissions: true,
    structuredEvents: true,
    persistentSessions: true
  }
};

export const CAP_LABEL = {
  parallelAgents: '并行 Agent',
  pauseResume: '暂停恢复',
  hardToolInterception: '工具硬拦截',
  mutablePermissions: '运行中改权',
  structuredEvents: '结构化事件',
  persistentSessions: '持久会话'
};

/* 八项制度：每项都对应引擎中的真实分支，而不是纯文案。 */
export const INSTITUTIONS = [
  {
    id: 'council',
    name: '朝议制',
    impact: '复核 · 封驳',
    trigger: '复核驳议 / 意见分歧',
    effect: '复核可封驳（汉制为御史大夫驳议）退回起草并附意见清单；关闭时复核只记录意见、不阻断',
    desc: '集体议决重要议题；复核有异议即退回起草，下一稿必须逐条回应。',
    requires: ['structuredEvents'],
    default: true
  },
  {
    id: 'appointment',
    name: '选官与任命',
    impact: '职位绑定',
    trigger: '御令任命',
    effect: '允许以御令更换职位主官；职位保留，只换底层 Agent 身份',
    desc: '皇帝可任命 Agent 主持任一职位，底层的性情与工作方式随人而变，职位权力不变。',
    requires: ['mutablePermissions'],
    default: true
  },
  {
    id: 'merit',
    name: '罢免与考察',
    impact: '考课黜陟',
    trigger: '监察考核',
    effect: '监察阶段同时考课：须给出等第与评语，下等记入罢免建议',
    desc: '依据任务质量与可靠性考核主官，不称职者留下罢免记录。',
    requires: [],
    default: true
  },
  {
    id: 'exam',
    name: '科举制',
    impact: 'Agent 准入',
    trigger: '新官上任',
    effect: '被任命的新主官先标为「试任」，成案后转正并记入卷宗',
    desc: '新 Agent 上任先试任，经一案考核后才算正式。',
    requires: [],
    default: false
  },
  {
    id: 'supervise',
    name: '监察与复核',
    impact: '产出 · 监察',
    trigger: '产出提交',
    effect: '结案前增设监察阶段；可弹劾退回整改一次，仍不通过则提交御批',
    desc: '独立检查证据、过程与最终产出，可弹劾并保留意见。',
    requires: ['hardToolInterception'],
    default: true
  },
  {
    id: 'auto',
    name: '自动化运行',
    impact: '检查点',
    trigger: '低风险成案',
    effect: '监察通过且无未决弹劾时自动御准结案；关闭后每案须御批',
    desc: '不用逐案批示；只有高风险或有未决弹劾时，才提交御批。',
    requires: [],
    default: true
  },
  {
    id: 'reward',
    name: '奖励与晋升',
    impact: '权限 · 记功',
    trigger: '贡献记录',
    effect: '成案后为参与主官记功一次，累计资历进入卷宗',
    desc: '依据贡献与稳定性为职位主官记功，形成可追溯的晋升资历。',
    requires: [],
    default: true
  },
  {
    id: 'grading',
    name: '信息分级',
    impact: '可见范围',
    trigger: '奏折流转',
    effect: '执行阶段产出必须标注密级；机密内容在总览与导出中默认打码',
    desc: '限制不同层级看到的奏折与证据，机密件仅留摘要。',
    requires: [],
    default: false
  }
];

export const INSTITUTION_MAP = Object.fromEntries(INSTITUTIONS.map(i => [i.id, i]));

export function defaultInstitutions() {
  return Object.fromEntries(INSTITUTIONS.map(i => [i.id, i.default]));
}

export const LEDGER_COLS = ['中央官制', '地方行政', '选官', '军事', '监察', '财政'];

/* 历代官制总表：每格只写该朝确有、且学界通行的说法；史料不足处用「—」。
 * 夏、商、西周官制多据后世文献与金文、卜辞，慎用「九卿」「三省」等后世概念。 */
export const LEDGER = [
  { era: '夏', cells: ['王以下设官', '—', '—', '—', '—', '—'] },
  { era: '商', cells: ['尹 · 卿士', '内服 · 外服', '—', '师（右 · 中 · 左）', '—', '—'] },
  { era: '西周', cells: ['卿事寮 · 太史寮', '分封制（国 · 野）', '世卿世禄', '西六师 · 成周八师', '—', '—'] },
  { era: '秦', key: 'san-gong-jiu-qing', cells: ['三公九卿', '郡县制', '军功爵', '郡县征兵', '御史大夫', '上计制'] },
  { era: '汉', key: 'san-gong-jiu-qing', cells: ['中外朝制', '郡国并行', '察举 · 征辟', '南北军 · 郡国兵', '刺史（后为州牧）', '盐铁官营'] },
  { era: '隋唐', key: 'san-sheng-liu-bu', cells: ['三省六部', '州县制', '科举制', '府兵 · 募兵', '御史台', '租庸调 · 两税'] },
  { era: '宋', key: 'er-fu-san-si', cells: ['二府三司', '路州县', '科举制', '禁军 · 厢军', '台谏 · 给事中封驳', '三司'] },
  { era: '元', key: 'yuan-yi-sheng', cells: ['中书省（一省制）', '行省制', '科举（时行时辍）', '枢密院', '御史台', '交钞 · 盐引'] },
  { era: '明', key: 'ming-neige', cells: ['废相 · 内阁', '省（三司）· 府 · 县', '八股取士', '五军都督府', '都察院 · 六科 · 厂卫', '一条鞭法'] },
  { era: '清', key: 'qing-junji', cells: ['军机处', '省 · 府 · 县', '科举制', '八旗 · 绿营', '都察院', '地丁银'] }
];

const pos = (id, name, title, duty, powerIds, holderName, persona, x, y, extra = {}) => ({
  id, name, title, duty, powerIds, holder: { name: holderName, persona }, x, y, ...extra
});

export const TEMPLATES = [
  {
    id: 'san-sheng-liu-bu',
    name: '三省六部',
    seal: '省',
    era: '唐 · 中央官制',
    desc: '中书省起草诏令，门下省复核并可封驳，尚书省率六部执行；三省长官在政事堂共议国政，御史台独立监察。适合需要多轮推敲、分工协作与复核的复杂任务。',
    recommended: ['council', 'appointment', 'merit', 'supervise', 'auto', 'reward'],
    ledgerEra: '隋唐',
    positions: [
      pos('emperor', '皇帝', '御前', '最高裁决 · 御批诏令', ['SIGN_OFF', 'APPOINT', 'IMPERIAL_COMMAND'], '御前', '总揽全局，只对检查点负责', 40, 36, { central: true }),
      // 唐代中书令、侍中均为宰相；尚书令自太宗后不轻授，尚书省实际由左右仆射主政（此处取左仆射）；
      // 御史台独立于三省，御史大夫为台长（中唐后常以御史中丞主持台务）。人物皆确曾任此职。
      pos('zhongshu', '中书省', '中书令', '制敕起草 · 任务拆分', ['DECOMPOSE_TASK', 'DRAFT'], '张九龄', '刚正敢谏的开元名相，重实录与鉴识', 200, 84),
      pos('menxia', '门下省', '侍中', '复核 · 封驳', ['REVIEW', 'VETO'], '魏征', '犯颜直谏，凡有阙失常必力争', 368, 132),
      pos('shangshu', '尚书省', '尚书左仆射', '执行 · 统筹六部', ['DISPATCH', 'EXECUTE'], '房玄龄', '明达吏事，审定律令，慎密持重', 532, 84),
      pos('yushi', '御史台', '御史大夫', '监察 · 考课', ['SUPERVISE', 'IMPEACH', 'EVALUATE'], '颜真卿', '刚正忠烈，绳治如平日', 532, 224)
    ],
    relations: [
      ['emperor', 'zhongshu'], ['zhongshu', 'menxia'], ['menxia', 'shangshu'],
      ['yushi', 'emperor']
    ],
    depts: [
      { id: 'libu', name: '吏部', duty: '组织 · 人力 · 职责划分' },
      { id: 'hubu', name: '户部', duty: '数据 · 资源 · 成本预算' },
      { id: 'libu2', name: '礼部', duty: '文案 · 内容 · 展示表达' },
      { id: 'bingbu', name: '兵部', duty: '攻坚 · 风险 · 部署实施' },
      { id: 'xingbu', name: '刑部', duty: '合规 · 测试 · 风控校验' },
      { id: 'gongbu', name: '工部', duty: '工程 · 工具 · 制作交付' }
    ],
    stages: [
      { kind: 'draft', positionId: 'zhongshu', title: '草诏 · 拆解任务', focus: '中书省把任务拆成可交付的分项计划，并给出总体主张' },
      { kind: 'review', positionId: 'menxia', title: '封驳 · 复核草诏', focus: '门下省（侍中、给事中）检查拆分是否完整、有无漏洞与证据缺口，决定通过或驳回' },
      { kind: 'execute', positionId: 'shangshu', title: '分办 · 六部承办', focus: '尚书省按计划让六部逐项承办；每项都要有可检验的产出' },
      { kind: 'supervise', positionId: 'yushi', title: '监察 · 考课', focus: '御史台核对产出是否符合诏令、证据是否充分，评定等第，必要时弹劾' },
      { kind: 'confirm', positionId: 'emperor', title: '御批 · 圣裁', focus: '陛下御览产出后，决定准奏或驳回' }
    ]
  },
  {
    id: 'san-gong-jiu-qing',
    name: '三公九卿',
    seal: '公',
    era: '西汉 · 中央官制',
    desc: '丞相总领政务，太尉掌军事（不常置），御史大夫为副丞相、掌监察；九卿分管礼乐、刑狱、财计与皇室器用（本模板取太尉、廷尉、大司农、少府为代表）。权力集中，适合单线推进与强监督任务。',
    recommended: ['appointment', 'merit', 'supervise', 'grading'],
    ledgerEra: '汉',
    positions: [
      pos('emperor', '皇帝', '御前', '最高裁决 · 御批诏令', ['SIGN_OFF', 'APPOINT', 'IMPERIAL_COMMAND'], '御前', '总揽全局，只对检查点负责', 36, 40, { central: true }),
      // 西汉三公：丞相、太尉、御史大夫（御史大夫为副丞相）；九卿取廷尉、大司农、少府为例。
      // 用西汉实名：萧何（丞相）、周勃（太尉）、晁错（御史大夫）、张释之（廷尉）、桑弘羊（大司农）、阳城延（少府）。
      pos('chancellor', '丞相', '丞相', '统筹政务 · 任务拆分', ['DECOMPOSE_TASK', 'DRAFT', 'DISPATCH', 'EXECUTE'], '萧何', '镇抚关中，转运粮饷，谨守章程', 210, 84, { central: true }),
      pos('taiwei', '太尉', '太尉', '军务 · 攻坚 · 风险', ['EXECUTE'], '周勃', '木强敦厚，临事果决', 420, 30),
      pos('yushi', '御史大夫', '御史大夫', '按劾 · 监察 · 复核', ['REVIEW', 'VETO', 'SUPERVISE', 'IMPEACH', 'EVALUATE'], '晁错', '峭直深刻，重法度与边备', 392, 222),
      pos('tingwei', '廷尉', '廷尉', '法度 · 合规 · 刑狱', ['EXECUTE'], '张释之', '守法不阿，慎断刑狱', 562, 118),
      pos('zhili', '大司农', '大司农', '财计 · 盐铁 · 资源与数据', ['EXECUTE'], '桑弘羊', '精于心算，善理盐铁、均输与平准', 562, 300),
      pos('shaofu', '少府', '少府', '器物 · 工具 · 营建交付', ['EXECUTE'], '阳城延', '军匠出身，主持长乐宫、未央宫与长安城营建', 220, 310)
    ],
    relations: [
      ['emperor', 'chancellor'], ['emperor', 'taiwei'], ['chancellor', 'yushi'],
      ['chancellor', 'tingwei'], ['chancellor', 'zhili'], ['chancellor', 'shaofu']
    ],
    depts: [
      { id: 'taiwei', name: '太尉', duty: '攻坚 · 风险 · 部署实施' },
      { id: 'tingwei', name: '廷尉', duty: '法度 · 合规 · 质量复核' },
      { id: 'zhili', name: '大司农', duty: '财计 · 资源 · 数据' },
      { id: 'shaofu', name: '少府', duty: '器物 · 工具 · 制作交付' }
    ],
    stages: [
      { kind: 'draft', positionId: 'chancellor', title: '定策 · 拆解任务', focus: '丞相总揽方案：定主张、列条目，分派太尉与诸卿' },
      { kind: 'review', positionId: 'yushi', title: '按劾 · 复核方案', focus: '御史大夫复核方案是否合法度、证据是否充分' },
      { kind: 'execute', positionId: 'chancellor', title: '奉行 · 公卿承办', focus: '由太尉、廷尉、大司农、少府分工承办，逐项交付' },
      { kind: 'supervise', positionId: 'yushi', title: '监察 · 考课', focus: '核对产出与方案是否一致，评定考课等第' },
      { kind: 'confirm', positionId: 'emperor', title: '御批 · 圣裁', focus: '陛下御览产出后，决定准奏或驳回' }
    ]
  },
  {
    id: 'er-fu-san-si',
    name: '二府三司',
    seal: '府',
    era: '北宋 · 中央官制',
    desc: '北宋前期：中书门下（政事堂）总政务，枢密院掌军政，三司（盐铁、度支、户部）管财计，合称二府三司；台谏掌监察言事，门下省给事中掌封驳。适合需要资源制衡的长链路工作。',
    recommended: ['council', 'supervise', 'grading', 'reward', 'auto'],
    ledgerEra: '宋',
    positions: [
      pos('emperor', '皇帝', '御前', '最高裁决 · 御批诏令', ['SIGN_OFF', 'APPOINT', 'IMPERIAL_COMMAND'], '御前', '总揽全局，只对检查点负责', 36, 42, { central: true }),
      // 二府：中书门下（东府，宰相）、枢密院（西府，军政）；三司掌财计。
      // 封驳之权在门下省给事中（如元祐间王岩叟权给事中，封还敕黄），不在谏院；谏院与御史台合称台谏，掌言事监察。
      pos('zhongshu', '中书门下', '同平章事', '政务 · 制敕起草 · 统筹', ['DECOMPOSE_TASK', 'DRAFT', 'DISPATCH', 'EXECUTE'], '王安石', '熙宁变法的主持者，敢重构流程', 206, 110, { central: true }),
      pos('jishizhong', '门下省', '给事中', '封驳 · 审议 · 退回重拟', ['REVIEW', 'VETO'], '王岩叟', '刚直敢封还，封驳不避权贵', 400, 120),
      pos('shumi', '枢密院', '枢密使', '军政 · 技术攻坚 · 并行调度', ['EXECUTE'], '韩琦', '临事沉稳的统帅型主官', 572, 40),
      pos('sansi', '三司', '三司使', '财计 · 资源 · 数据制衡', ['EXECUTE'], '沈括', '博学精算，凡事要见数据', 572, 220),
      pos('jianyuan', '谏院', '知谏院', '谏诤 · 规谏 · 拾遗补阙', ['REVIEW'], '欧阳修', '刚直敢言，倡古文，奖掖后进', 200, 300),
      pos('yushitai', '御史台', '御史中丞', '过程监察 · 考课', ['SUPERVISE', 'IMPEACH', 'EVALUATE'], '包拯', '刚直铁面，只认证据与结果', 470, 300)
    ],
    relations: [
      ['emperor', 'zhongshu'], ['zhongshu', 'jishizhong'], ['zhongshu', 'shumi'],
      ['zhongshu', 'sansi'], ['jianyuan', 'yushitai'], ['yushitai', 'emperor']
    ],
    depts: [
      { id: 'shumi', name: '枢密院', duty: '军政 · 技术攻坚 · 部署实施' },
      { id: 'sansi', name: '三司', duty: '财计 · 数据 · 资源与成本' },
      { id: 'zhongshu', name: '中书门下', duty: '政务 · 文案 · 统筹协调' }
    ],
    stages: [
      { kind: 'draft', positionId: 'zhongshu', title: '中书 · 草拟札子', focus: '中书门下主持拆解：定主张、列条目、分派枢密院与三司' },
      { kind: 'review', positionId: 'jishizhong', title: '给事中 · 封驳', focus: '门下省给事中复核制敕与方案：是否违制、扰民、缺证据，资源是否算清' },
      { kind: 'execute', positionId: 'zhongshu', title: '分办 · 二府三司承办', focus: '枢密院主攻坚，三司主数据与资源，中书门下统稿交付' },
      { kind: 'supervise', positionId: 'yushitai', title: '御史台 · 监察', focus: '御史台核对产出并考课，必要时弹劾；谏院可随时提出意见' },
      { kind: 'confirm', positionId: 'emperor', title: '御批 · 圣裁', focus: '陛下御览产出后，决定准奏或驳回' }
    ]
  },
  {
    id: 'yuan-yi-sheng',
    name: '元代一省制',
    seal: '元',
    era: '元 · 中央官制',
    desc: '元废三省，只设中书省总领政务，六部隶中书省；枢密院掌军事，御史台掌监察，宣政院掌吐蕃与佛教事务；地方设行省。适合需要强统筹与统一执行的任务。',
    recommended: ['appointment', 'merit', 'supervise', 'auto', 'reward'],
    ledgerEra: '元',
    positions: [
      pos('emperor', '皇帝', '御前', '最高裁决 · 御批诏令', ['SIGN_OFF', 'APPOINT', 'IMPERIAL_COMMAND'], '御前', '总揽全局，只对检查点负责', 36, 40, { central: true }),
      // 元代不设门下省，封驳之权不显；御史台兼掌监察与谏诤，复核由御史台按制驳议。
      // 脱脱（中书右丞相）、伯颜（知枢密院事）、玉昔帖木儿（御史大夫）、八思巴（帝师领宣政院）皆确任其职。
      pos('zhongshu', '中书省', '右丞相', '统筹政务 · 任务拆分 · 调度六部', ['DECOMPOSE_TASK', 'DRAFT', 'DISPATCH', 'EXECUTE'], '脱脱', '至正新政主持者，修辽金宋三史', 210, 100, { central: true }),
      pos('shumi', '枢密院', '知枢密院事', '军务 · 攻坚 · 风险', ['EXECUTE'], '伯颜', '灭宋统帅，后掌枢密院', 450, 30),
      pos('yushi', '御史台', '御史大夫', '按劾 · 监察 · 复核', ['REVIEW', 'VETO', 'SUPERVISE', 'IMPEACH', 'EVALUATE'], '玉昔帖木儿', '世祖朝御史大夫，持法不阿', 450, 230),
      pos('xuanzheng', '宣政院', '帝师', '吐蕃事务 · 佛教与礼制', ['EXECUTE'], '八思巴', '萨迦派领袖，领宣政院事', 210, 300)
    ],
    relations: [
      ['emperor', 'zhongshu'], ['zhongshu', 'shumi'], ['zhongshu', 'xuanzheng'],
      ['zhongshu', 'yushi'], ['yushi', 'emperor']
    ],
    depts: [
      { id: 'libu', name: '吏部', duty: '组织 · 人力 · 职责划分' },
      { id: 'hubu', name: '户部', duty: '数据 · 资源 · 成本预算' },
      { id: 'libu2', name: '礼部', duty: '文案 · 内容 · 展示表达' },
      { id: 'bingbu', name: '兵部', duty: '攻坚 · 风险 · 部署实施' },
      { id: 'xingbu', name: '刑部', duty: '合规 · 测试 · 风控校验' },
      { id: 'gongbu', name: '工部', duty: '工程 · 工具 · 制作交付' }
    ],
    stages: [
      { kind: 'draft', positionId: 'zhongshu', title: '中书 · 拆解任务', focus: '中书省拆解任务：定主张、列条目，分派六部与枢密院、宣政院' },
      { kind: 'review', positionId: 'yushi', title: '台察 · 复核方案', focus: '御史台按制复核方案：是否合法度、证据是否充分、有无扰民' },
      { kind: 'execute', positionId: 'zhongshu', title: '分办 · 六部承办', focus: '中书省统筹六部承办；军政归枢密院，吐蕃佛教事务归宣政院' },
      { kind: 'supervise', positionId: 'yushi', title: '御史台 · 监察', focus: '御史台核对产出并考课，必要时弹劾' },
      { kind: 'confirm', positionId: 'emperor', title: '御批 · 圣裁', focus: '陛下御览产出后，决定准奏或驳回' }
    ]
  },
  {
    id: 'ming-neige',
    name: '明代内阁制',
    seal: '明',
    era: '明 · 中央官制',
    desc: '洪武十三年废中书省与丞相，六部直隶皇帝；永乐后设内阁，首辅票拟，司礼监批红；六科给事中掌封驳，都察院掌监察，兵部等六部分工执行。适合需要起草与复核分离的复杂任务。',
    recommended: ['appointment', 'merit', 'supervise', 'auto', 'reward'],
    ledgerEra: '明',
    positions: [
      pos('emperor', '皇帝', '御前', '最高裁决 · 御批诏令', ['SIGN_OFF', 'APPOINT', 'IMPERIAL_COMMAND'], '御前', '总揽全局，只对检查点负责', 36, 40, { central: true }),
      // 明代不设丞相；内阁首辅仅有票拟之权，六科给事中掌封驳，都察院掌监察。
      // 张居正（内阁首辅）、杨涟（兵科给事中）、王国光（吏部尚书）、于谦（兵部尚书）、海瑞（南京右都御史）、冯保（司礼监秉笔太监）皆确任其职。
      pos('neige', '内阁', '首辅', '票拟 · 任务拆分 · 统筹六部', ['DECOMPOSE_TASK', 'DRAFT', 'DISPATCH'], '张居正', '万历初首辅，行考成法、一条鞭法', 210, 100, { central: true }),
      pos('liuke', '六科', '兵科给事中', '封驳 · 复核票拟 · 退回重拟', ['REVIEW', 'VETO'], '杨涟', '刚直敢言，官兵科给事中', 400, 120),
      pos('sili', '司礼监', '秉笔太监', '批红 · 文书复核', ['REVIEW'], '冯保', '万历初司礼监秉笔太监，掌批红', 210, 280),
      pos('libu', '吏部', '吏部尚书', '组织 · 人力 · 考成', ['EXECUTE'], '王国光', '万历初吏部尚书，助行考成法', 572, 40),
      pos('bingbu', '兵部', '兵部尚书', '攻坚 · 风险 · 部署实施', ['EXECUTE'], '于谦', '土木之变后主持北京保卫战', 572, 180),
      pos('ducha', '都察院', '右都御史', '监察 · 考课 · 弹劾', ['SUPERVISE', 'IMPEACH', 'EVALUATE'], '海瑞', '刚直不阿，万历间任南京右都御史', 450, 310)
    ],
    relations: [
      ['emperor', 'neige'], ['neige', 'liuke'], ['neige', 'sili'],
      ['neige', 'libu'], ['neige', 'bingbu'], ['ducha', 'emperor']
    ],
    depts: [
      { id: 'libu', name: '吏部', duty: '组织 · 人力 · 职责划分' },
      { id: 'hubu', name: '户部', duty: '数据 · 资源 · 成本预算' },
      { id: 'libu2', name: '礼部', duty: '文案 · 内容 · 展示表达' },
      { id: 'bingbu', name: '兵部', duty: '攻坚 · 风险 · 部署实施' },
      { id: 'xingbu', name: '刑部', duty: '合规 · 测试 · 风控校验' },
      { id: 'gongbu', name: '工部', duty: '工程 · 工具 · 制作交付' }
    ],
    stages: [
      { kind: 'draft', positionId: 'neige', title: '票拟 · 拆解任务', focus: '内阁票拟方案：定主张、列条目，分派六部承办' },
      { kind: 'review', positionId: 'liuke', title: '封驳 · 复核票拟', focus: '六科给事中复核票拟：是否违制、扰民、缺证据，可封还执奏' },
      { kind: 'execute', positionId: 'neige', title: '分办 · 六部承办', focus: '内阁统筹六部承办；兵部主攻坚，吏部主组织，其余各司其职' },
      { kind: 'supervise', positionId: 'ducha', title: '都察院 · 监察', focus: '都察院核对产出并考课，必要时弹劾' },
      { kind: 'confirm', positionId: 'emperor', title: '御批 · 圣裁', focus: '陛下御览产出后，决定准奏或驳回' }
    ]
  },
  {
    id: 'qing-junji',
    name: '清代军机处',
    seal: '清',
    era: '清 · 中央官制',
    desc: '清沿明制设内阁与六部；雍正设军机处，军机大臣承旨拟旨、督促执行；内阁处理日常文书，都察院掌监察（六科并入都察院），理藩院掌蒙藏回部事务。适合目标明确、要求快速落地的任务。',
    recommended: ['appointment', 'merit', 'supervise', 'grading', 'reward'],
    ledgerEra: '清',
    positions: [
      pos('emperor', '皇帝', '御前', '最高裁决 · 御批诏令', ['SIGN_OFF', 'APPOINT', 'IMPERIAL_COMMAND'], '御前', '总揽全局，只对检查点负责', 36, 40, { central: true }),
      // 清代军机处承旨拟旨，内阁处理日常题本；六科给事中雍正初并入都察院，封驳权渐弱，复核以都察院台谏名义进行。
      // 张廷玉（军机大臣）、刘统勋（东阁大学士）、刘墉（左都御史）、松筠（理藩院尚书）皆确任其职。
      pos('junjichu', '军机处', '军机大臣', '承旨 · 任务拆分 · 督促执行', ['DECOMPOSE_TASK', 'DRAFT', 'DISPATCH'], '张廷玉', '雍正朝军机大臣，拟定军机处规制', 210, 100, { central: true }),
      pos('neige', '内阁', '东阁大学士', '票拟 · 日常文书', ['REVIEW'], '刘统勋', '乾隆朝东阁大学士，以清直称', 210, 290),
      pos('ducha', '都察院', '左都御史', '监察 · 复核 · 弹劾', ['REVIEW', 'VETO', 'SUPERVISE', 'IMPEACH', 'EVALUATE'], '刘墉', '乾隆朝左都御史，刚正廉明', 450, 220),
      pos('lifanyuan', '理藩院', '尚书', '蒙藏回部事务 · 民族与边务', ['EXECUTE'], '松筠', '嘉庆朝理藩院尚书，熟悉蒙藏事务', 572, 60)
    ],
    relations: [
      ['emperor', 'junjichu'], ['junjichu', 'neige'], ['junjichu', 'ducha'],
      ['junjichu', 'lifanyuan'], ['ducha', 'emperor']
    ],
    depts: [
      { id: 'libu', name: '吏部', duty: '组织 · 人力 · 职责划分' },
      { id: 'hubu', name: '户部', duty: '数据 · 资源 · 成本预算' },
      { id: 'libu2', name: '礼部', duty: '文案 · 内容 · 展示表达' },
      { id: 'bingbu', name: '兵部', duty: '攻坚 · 风险 · 部署实施' },
      { id: 'xingbu', name: '刑部', duty: '合规 · 测试 · 风控校验' },
      { id: 'gongbu', name: '工部', duty: '工程 · 工具 · 制作交付' }
    ],
    stages: [
      { kind: 'draft', positionId: 'junjichu', title: '承旨 · 拆解任务', focus: '军机处承旨拆解：定主张、列条目，分派六部与理藩院' },
      { kind: 'review', positionId: 'ducha', title: '台谏 · 复核方案', focus: '都察院（含六科）复核方案：是否违制、扰民、缺证据' },
      { kind: 'execute', positionId: 'junjichu', title: '分办 · 六部承办', focus: '军机处督促六部承办；蒙藏回部事务归理藩院' },
      { kind: 'supervise', positionId: 'ducha', title: '都察院 · 监察', focus: '都察院核对产出并考课，必要时弹劾' },
      { kind: 'confirm', positionId: 'emperor', title: '御批 · 圣裁', focus: '陛下御览产出后，决定准奏或驳回' }
    ]
  }
];

export const TEMPLATE_MAP = Object.fromEntries(TEMPLATES.map(t => [t.id, t]));

export function getTemplate(id) {
  return TEMPLATE_MAP[id] || null;
}

/* 默认目标解析：当前对话指定 > 全局默认；模板与自定义制度皆可被指定。
 * 返回 { templateId, systemId, scope }，scope 为 'session' 或 'global'。 */
export function defaultTargetFor(state, sessionId = null) {
  const override = sessionId ? state?.settings?.sessionTemplates?.[sessionId] : null;
  if (override?.systemId && state?.systems?.[override.systemId]) {
    return { systemId: override.systemId, templateId: null, scope: 'session' };
  }
  if (override?.templateId && TEMPLATE_MAP[override.templateId]) {
    return { systemId: null, templateId: override.templateId, scope: 'session' };
  }
  const globalSys = state?.settings?.defaultSystemId;
  if (globalSys && state?.systems?.[globalSys]) {
    return { systemId: globalSys, templateId: null, scope: 'global' };
  }
  const globalId = state?.settings?.defaultTemplate;
  return { systemId: null, templateId: TEMPLATE_MAP[globalId] ? globalId : TEMPLATES[0].id, scope: 'global' };
}

export function defaultTemplateFor(state, sessionId = null) {
  const target = defaultTargetFor(state, sessionId);
  if (target.systemId) {
    const sys = state.systems[target.systemId];
    return { templateId: sys.baseTemplate, scope: target.scope, systemId: sys.id };
  }
  return { templateId: target.templateId, scope: target.scope, systemId: null };
}

export function templateSummary(t) {
  return {
    id: t.id, name: t.name, seal: t.seal, era: t.era, desc: t.desc,
    recommended: t.recommended, ledgerEra: t.ledgerEra,
    positions: t.positions.map(p => ({ id: p.id, name: p.name, title: p.title, duty: p.duty, powerIds: p.powerIds, holder: p.holder, x: p.x, y: p.y, central: !!p.central })),
    relations: t.relations, depts: t.depts, stages: t.stages.map(s => ({ kind: s.kind, title: s.title, positionId: s.positionId }))
  };
}

export function institutionCatalog() {
  return INSTITUTIONS.map(i => ({ id: i.id, name: i.name, impact: i.impact, trigger: i.trigger, effect: i.effect, desc: i.desc, requires: i.requires }));
}

/* 根据已启用制度推导必需能力，并与当前运行时能力协商。 */
export function negotiate(enabled) {
  const required = new Set();
  const byInstitution = {};
  for (const inst of INSTITUTIONS) {
    if (!enabled?.[inst.id]) continue;
    for (const cap of inst.requires) {
      required.add(cap);
      (byInstitution[cap] ||= []).push(inst.id);
    }
  }
  const missing = [...required].filter(cap => !RUNTIME.capabilities[cap]);
  const affectedInstitutionIds = [...new Set(missing.flatMap(cap => byInstitution[cap] || []))];
  const mode = missing.length === 0 ? 'full' : 'degraded';
  const explanation = mode === 'full'
    ? '当前运行时声明了全部必需能力，制度按硬约束执行。'
    : `当前运行在 DSH 会话内，缺少：${missing.map(c => CAP_LABEL[c] || c).join('、')}。` +
      `受影响制度：${affectedInstitutionIds.map(id => INSTITUTION_MAP[id]?.name || id).join('、') || '无'}（转为事后复核，不影响运行）。`;
  return { mode, required: [...required], missing, affectedInstitutionIds, explanation };
}

const STAGE_KINDS = ['draft', 'review', 'execute', 'supervise', 'confirm'];
const clampX = v => Math.min(1040, Math.max(4, Number.isFinite(Number(v)) ? Number(v) : 200));
const clampY = v => Math.min(780, Math.max(24, Number.isFinite(Number(v)) ? Number(v) : 200));

function normStageOverrides(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const kind of STAGE_KINDS) {
    const ov = input[kind];
    if (!ov || typeof ov !== 'object') continue;
    const item = {};
    if (ov.positionId) item.positionId = String(ov.positionId);
    if (ov.title !== undefined && String(ov.title).trim()) item.title = String(ov.title).trim().slice(0, 60);
    if (ov.focus !== undefined && String(ov.focus).trim()) item.focus = String(ov.focus).trim().slice(0, 400);
    if (Object.keys(item).length) out[kind] = item;
  }
  return out;
}

/* 自定义制度：在底本模板上自由改职位（名称/职责/坐标/主官/权力）、增删职位、重连关系、
 * 换承办部门、改阶段主持与阶段文案、覆写制度开关。全部字段可缺省（缺省即沿用底本）。 */
export function createCustomSystem(input, settings) {
  const base = getTemplate(input.baseTemplate);
  if (!base) throw new Error(`未知的模板：${input.baseTemplate}`);
  const name = String(input.name || '').trim();
  if (!name) throw new Error('自定义制度需要名称');
  const now = new Date().toISOString();
  const baseIds = new Set(base.positions.map(p => p.id));
  return {
    id: input.id || `sys-${now.replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.slice(0, 40),
    baseTemplate: base.id,
    version: 1,
    createdAt: now,
    updatedAt: now,
    holderOverrides: Array.isArray(input.holderOverrides) ? input.holderOverrides.filter(h => h && h.positionId && h.name).map(h => ({ positionId: String(h.positionId), name: String(h.name).slice(0, 30), persona: h.persona ? String(h.persona).slice(0, 160) : '' })) : [],
    powerOverrides: Array.isArray(input.powerOverrides) ? input.powerOverrides.filter(p => p && p.positionId).map(p => ({
      positionId: String(p.positionId),
      add: Array.isArray(p.add) ? p.add.filter(x => POWERS[x]) : [],
      remove: Array.isArray(p.remove) ? p.remove.filter(x => POWERS[x]) : []
    })) : [],
    removePositionIds: Array.isArray(input.removePositionIds) ? input.removePositionIds.map(String).filter(id => baseIds.has(id)) : [],
    positionOverrides: Array.isArray(input.positionOverrides) ? input.positionOverrides.filter(p => p && baseIds.has(String(p.positionId))).map(p => {
      const o = { positionId: String(p.positionId) };
      if (p.name !== undefined && String(p.name).trim()) o.name = String(p.name).trim().slice(0, 30);
      if (p.title !== undefined && String(p.title).trim()) o.title = String(p.title).trim().slice(0, 30);
      if (p.duty !== undefined && String(p.duty).trim()) o.duty = String(p.duty).trim().slice(0, 120);
      if (p.x !== undefined && Number.isFinite(Number(p.x))) o.x = clampX(p.x);
      if (p.y !== undefined && Number.isFinite(Number(p.y))) o.y = clampY(p.y);
      return o;
    }) : [],
    extraPositions: Array.isArray(input.extraPositions) ? input.extraPositions.filter(p => p && String(p.name || '').trim()).map((p, i) => ({
      id: String(p.id || `extra-${i + 1}`).trim() || `extra-${i + 1}`,
      name: String(p.name).trim().slice(0, 30),
      title: p.title ? String(p.title).trim().slice(0, 30) : '主事',
      duty: p.duty ? String(p.duty).trim().slice(0, 120) : '待定义职责',
      powerIds: Array.isArray(p.powerIds) ? p.powerIds.filter(x => POWERS[x]) : ['EXECUTE'],
      holder: { name: String(p.holderName || p.holder?.name || '苏轼').trim().slice(0, 30) || '苏轼', persona: String(p.persona || p.holder?.persona || '综合型主事').trim().slice(0, 160) },
      x: clampX(p.x ?? 200 + (i % 3) * 160),
      y: clampY(p.y ?? 300 + Math.floor(i / 3) * 100),
      central: !!p.central,
      extra: true
    })) : [],
    relations: Array.isArray(input.relations)
      ? input.relations.filter(r => Array.isArray(r) && r.length === 2 && r[0] && r[1]).map(r => [String(r[0]), String(r[1])]).filter(([a, b]) => a !== b)
      : undefined,
    depts: Array.isArray(input.depts)
      ? input.depts.filter(d => d && String(d.name || '').trim()).map((d, i) => ({ id: String(d.id || `dept-${i + 1}`), name: String(d.name).trim().slice(0, 30), duty: d.duty ? String(d.duty).trim().slice(0, 80) : '' }))
      : undefined,
    stageOverrides: normStageOverrides(input.stageOverrides),
    institutionOverrides: input.institutionOverrides && typeof input.institutionOverrides === 'object' ? Object.fromEntries(Object.entries(input.institutionOverrides).filter(([k, v]) => INSTITUTION_MAP[k] && typeof v === 'boolean')) : {},
    note: input.note ? String(input.note).slice(0, 300) : ''
  };
}

/* 将模板 + 自定义覆盖解析成一次运行可用的完整制度。 */
export function resolveSystem(state, input = {}) {
  const sessionId = input.sessionId ? String(input.sessionId) : null;
  let custom = null;
  let templateId = input.templateId;
  let defaultScope = 'explicit';
  if (input.systemId) {
    custom = state.systems?.[input.systemId];
    if (!custom) throw new Error(`未找到制度版本：${input.systemId}`);
  } else if (!templateId) {
    const def = defaultTargetFor(state, sessionId);
    templateId = def.templateId;
    defaultScope = def.scope;
    if (def.systemId) custom = state.systems?.[def.systemId] || null;
  }
  const template = getTemplate(custom ? custom.baseTemplate : (templateId || state.settings?.defaultTemplate || TEMPLATES[0].id));
  if (!template) throw new Error(`未找到制度模板：${input.templateId}`);
  const positions = template.positions.map(p => ({ ...p, holder: { ...p.holder }, powerIds: [...p.powerIds] }));
  const byId = Object.fromEntries(positions.map(p => [p.id, p]));
  const issues = [];
  const institutions = { ...defaultInstitutions(), ...(state.settings?.institutions || {}) };

  if (custom) {
    for (const [k, v] of Object.entries(custom.institutionOverrides || {})) institutions[k] = v;
    for (const pid of custom.removePositionIds || []) {
      if (!byId[pid]) { issues.push({ severity: 'warn', code: 'remove-missing', message: `要移除的职位 ${pid} 不存在于模板中` }); continue; }
      byId[pid].removed = true;
    }
    for (const ov of custom.positionOverrides || []) {
      const p = byId[ov.positionId];
      if (!p) { issues.push({ severity: 'warn', code: 'position-missing', message: `职位修改指向不存在的职位：${ov.positionId}` }); continue; }
      for (const k of ['name', 'title', 'duty']) if (ov[k] !== undefined && String(ov[k]).trim()) p[k] = String(ov[k]).trim();
      if (ov.x !== undefined && Number.isFinite(Number(ov.x))) p.x = clampX(ov.x);
      if (ov.y !== undefined && Number.isFinite(Number(ov.y))) p.y = clampY(ov.y);
    }
    for (const ov of custom.holderOverrides || []) {
      if (byId[ov.positionId]) { byId[ov.positionId].holder = { name: ov.name, persona: ov.persona || byId[ov.positionId].holder.persona }; byId[ov.positionId].appointed = true; }
      else issues.push({ severity: 'warn', code: 'holder-missing', message: `任命覆盖指向不存在的职位：${ov.positionId}` });
    }
    for (const pw of custom.powerOverrides || []) {
      const p = byId[pw.positionId];
      if (!p) { issues.push({ severity: 'warn', code: 'power-missing', message: `权力调整指向不存在的职位：${pw.positionId}` }); continue; }
      for (const r of pw.remove || []) p.powerIds = p.powerIds.filter(x => x !== r);
      for (const a of pw.add || []) if (!p.powerIds.includes(a)) p.powerIds.push(a);
    }
    for (const extra of custom.extraPositions || []) {
      if (byId[extra.id]) { issues.push({ severity: 'warn', code: 'extra-duplicate', message: `新增职位 id 与现有职位冲突：${extra.id}` }); continue; }
      positions.push({ ...extra, holder: { ...extra.holder }, powerIds: [...extra.powerIds] });
      byId[extra.id] = positions[positions.length - 1];
    }
  }

  const activePositions = positions.filter(p => !p.removed);
  const stages = [];
  for (const baseSt of template.stages) {
    const ov = custom?.stageOverrides?.[baseSt.kind] || {};
    const st = {
      ...baseSt,
      ...(ov.positionId ? { positionId: ov.positionId } : {}),
      ...(ov.title ? { title: ov.title } : {}),
      ...(ov.focus ? { focus: ov.focus } : {})
    };
    const p = byId[st.positionId];
    if (!p || p.removed) {
      if (st.kind === 'confirm' && !ov.positionId) continue; // 皇帝被移除则无御批阶段，由自动化/收尾处理
      issues.push({ severity: 'error', code: 'stage-position-missing', message: `阶段「${st.title}」所需职位 ${st.positionId} 已被移除或不存在` });
      continue;
    }
    stages.push(st);
  }
  if (!institutions.supervise) {
    const i = stages.findIndex(s => s.kind === 'supervise');
    if (i !== -1) stages.splice(i, 1);
  }
  const draftStage = stages.find(s => s.kind === 'draft');
  const draftPos = draftStage ? byId[draftStage.positionId] : null;
  if (!draftStage || !draftPos || !draftPos.powerIds.includes('DECOMPOSE_TASK')) {
    issues.push({
      severity: 'error', code: 'no-decomposer',
      message: '当前制度没有拥有「拆分任务（DECOMPOSE_TASK）」权力的起草职位，运行将无法启动。'
    });
  }
  if (!stages.some(s => s.kind === 'execute')) issues.push({ severity: 'warn', code: 'no-executor', message: '没有执行阶段，任务无法落地承办。' });
  if (institutions.council && !activePositions.some(p => p.powerIds.includes('VETO'))) {
    issues.push({ severity: 'warn', code: 'no-veto', message: '朝议制已启用但没有拥有封驳权的职位，复核只会记录意见。' });
  }
  const reviewStage = stages.find(s => s.kind === 'review');
  if (reviewStage) {
    const rp = byId[reviewStage.positionId];
    if (rp && !rp.powerIds.includes('REVIEW') && !rp.powerIds.includes('VETO')) {
      issues.push({ severity: 'warn', code: 'review-no-power', message: `主持复核阶段的职位「${rp.name}」没有复核或封驳权力，复核只能走形式。` });
    }
  }
  const confirmStage = stages.find(s => s.kind === 'confirm');
  if (confirmStage) {
    const cp = byId[confirmStage.positionId];
    if (cp && !cp.powerIds.includes('SIGN_OFF')) {
      issues.push({ severity: 'warn', code: 'confirm-no-signoff', message: `主持御批阶段的职位「${cp.name}」没有最终裁决（SIGN_OFF）权力。` });
    }
  }

  /* 关系：自定义制度给了 relations 就按它来（过滤失效端点），否则沿用底本。 */
  let relations = template.relations.map(r => [...r]).filter(([a, b]) => byId[a] && byId[b] && !byId[a].removed && !byId[b].removed);
  if (custom && Array.isArray(custom.relations)) {
    relations = [];
    for (const r of custom.relations) {
      if (!Array.isArray(r) || r.length !== 2) continue;
      const [a, b] = r;
      if (a === b) continue;
      if (!byId[a] || !byId[b]) { issues.push({ severity: 'warn', code: 'relation-missing', message: `关系 ${a} → ${b} 指向不存在的职位，已忽略` }); continue; }
      if (byId[a].removed || byId[b].removed) continue;
      if (!relations.some(x => x[0] === a && x[1] === b)) relations.push([String(a), String(b)]);
    }
  }
  const depts = custom && Array.isArray(custom.depts) ? custom.depts.map(d => ({ ...d })) : (template.depts || []).map(d => ({ ...d }));

  return {
    source: custom ? 'custom' : 'template',
    systemId: custom?.id || null,
    systemName: custom?.name || template.name,
    systemVersion: custom?.version || 1,
    defaultScope,
    sessionId,
    template,
    positions: activePositions,
    allPositions: positions,
    positionMap: Object.fromEntries(activePositions.map(p => [p.id, p])),
    stages,
    relations,
    depts,
    institutions,
    issues,
    blocked: issues.some(i => i.severity === 'error' && i.code === 'no-decomposer') || !stages.some(s => s.kind === 'draft'),
    blockReason: issues.filter(i => i.severity === 'error').map(i => i.message).join('；')
  };
}
