/* 天章 · 模型可调用的六个工具。
 * 工具只做参数搬运与渲染，真正规则全部在 engine.js / service.js。
 * 设计原则：每一步都告诉模型「现在在哪、要交什么、交完调哪个参数」。 */

/* 不依赖 @deepseek-ai/dsh-tools：profile 目录下的插件无法保证解析到该包，
 * 按 modsearch 的先例直接注册原始 JSON Schema 工具定义。 */
import { createRun, advanceRun, applyDelegations, issueCommand, runDetail, runSummary, buildDirective, exportRunJsonl, STATUS_LABELS } from './engine.js';
import { catalogView, stateView, saveSystemFromInput, statsOf, findRun, setDefaultTemplate, clearSessionTemplate } from './service.js';
import { setInstitution } from './store.js';
import { TEMPLATES } from './domain.js';
import { describeSubagents, dispatchSubtasks } from './delegate.js';

/* 本文件用简洁 DSL（属性上写 required:true）书写参数，注册前转成标准 JSON Schema。 */
function convertSchema(node) {
  if (!node || typeof node !== 'object') return node;
  const { required, properties, items, ...rest } = node;
  const out = { ...rest };
  if (properties) {
    out.properties = {};
    const req = [];
    for (const [k, v] of Object.entries(properties)) {
      out.properties[k] = convertSchema(v);
      if (v && v.required) req.push(k);
    }
    if (req.length) out.required = req;
  }
  if (items) out.items = convertSchema(items);
  return out;
}
function toSchema(props) {
  return convertSchema({ type: 'object', additionalProperties: false, properties: props || {} });
}
function tool(def) {
  return { ...def, parameters: toSchema(def.parameters) };
}

const text = (t) => [{ type: 'text', text: String(t) }];
const iso = () => new Date().toISOString();
const short = (s, n = 60) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
const sessionIdOf = (exec) => { const id = exec?.agent?.session?.id; return id ? String(id) : null; };

function briefRun(r) {
  return `[${r.id}] ${r.title} · ${r.statusLabel} · ${r.stageTitle}（${r.progress}%）`;
}

const STATUS_ICON = { running: '●', awaiting_imperial: '◆', paused: 'Ⅱ', completed: '✔', cancelled: '✕', blocked: '⛔' };

function renderRunLine(s) {
  return `${STATUS_ICON[s.status] || '·'} ${s.id} · ${s.title} — ${s.statusLabel} · ${s.stageTitle}（第 ${s.stageIndex + 1}/${s.stagesCount} 阶段 · 检查点 ${s.checkpoints}）`;
}

export function registerTools(ctx, store) {
  const dashboardPath = '/tianzhang/';
  const TPL_IDS = TEMPLATES.map(t => t.id).join(' / ');
  const getSubagents = () => (ctx && typeof ctx.get === 'function' ? ctx.get('subagents') : ctx?.subagents) || null;

  /* ---------------- 1. 目录 ---------------- */
  ctx.tools.register(tool({
    name: 'tianzhang_catalog',
    description: `查看天章·制度化 Agent 编排器的制度库：${TEMPLATES.length} 套政治制度模板（${TEMPLATES.map(t => t.name).join(' / ')}）及其职位、八项可启用制度（朝议、任命、考课、科举、监察、自动化、奖励、信息分级）、自定义制度版本、当前全局默认模板、当前对话指定模板（如有）与可用御令类型。在用户想了解或选择制度、或调用 tianzhang_run 前不确定参数时使用。`,
    parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => text(v.ok ? v.text : `天章目录读取失败：${v.error || '未知错误'}`)
    },
    async execute(_args, exec) {
      const sessionId = sessionIdOf(exec);
      const state = store.read();
      const c = catalogView(state, {}, sessionId);
      const globalName = c.defaultSystemId ? (c.systems.find(s => s.id === c.defaultSystemId)?.name || c.defaultSystemId) : (TEMPLATES.find(t => t.id === c.defaultTemplate)?.name || c.defaultTemplate);
      const sessionTarget = c.session?.systemId
        ? `自定义制度「${c.session.systemName || c.session.systemId}」（${c.session.systemId}）`
        : c.session?.templateId
          ? `模板「${c.templates.find(t => t.id === c.session.templateId)?.name || c.session.templateId}」（${c.session.templateId}）`
          : null;
      const lines = ['【天章 · 制度库】', `全局默认：${globalName}（${c.defaultSystemId || c.defaultTemplate}）${sessionTarget ? `；当前对话指定：${sessionTarget}` : ''}；运行时：${c.adapter.label}（${c.adapter.mode === 'degraded' ? '降级：缺 ' + c.adapter.missingLabels.join('、') : '完整'}）`, ''];
      lines.push('■ 制度模板（templateId）：');
      for (const t of c.templates) {
        const mark = !c.session?.systemId && t.id === c.session?.templateId ? '（当前对话指定）' : !c.defaultSystemId && t.id === c.defaultTemplate ? '（全局默认）' : '';
        lines.push(`· ${t.id}「${t.name}」${t.era}${mark} — ${t.desc}`);
        lines.push(`  职位：${t.positions.map(p => `${p.name}［${p.title}·${p.holder.name}］`).join('、')}`);
        lines.push(`  阶段：${t.stages.map((s, i) => `${i + 1}.${s.title}`).join(' → ')}`);
      }
      lines.push('', '■ 制度模块（tianzhang_system action=set_institution 可开关，或仪表盘点击）：');
      for (const i of c.institutions) lines.push(`· [${i.enabled ? '启用' : '停用'}] ${i.id}「${i.name}」— ${i.effect}`);
      if (c.systems.length) {
        lines.push('', '■ 自定义制度版本（systemId）：');
        for (const s of c.systems) {
          const mark = s.id === c.session?.systemId ? '（当前对话指定）' : s.id === c.defaultSystemId ? '（全局默认）' : '';
          lines.push(`· ${s.id}「${s.name}」基于 ${s.baseTemplate} v${s.version}${mark}${s.blocked ? ' · 校验受阻' : ''} — ${s.positions.map(p => p.name).join('、')}${s.stages.length ? '；阶段：' + s.stages.map(x => x.title).join(' → ') : ''}`);
        }
        lines.push('  设计、拖动连线、导出/导入 JSON：在仪表盘「制度设计」页操作（用户可自行设计并分享制度文件）。');
      } else {
        lines.push('', '■ 自定义制度：暂无（仪表盘「制度设计」页可图形化设计并导出/导入；tianzhang_system action=create 也可基于模板另存一套）。');
      }
      const sa = describeSubagents(ctx);
      lines.push('', '■ 真实多智能体遣使：执行阶段调用 tianzhang_dispatch { runId, autoAdvance:true }，会把草诏分项并行交给宿主真实子智能体（每项一个独立子会话），回收产出、自动记账并推进到监察。'
        + `当前宿主子智能体提供方：${sa.available ? sa.providers.map(p => `${p.name}${p.inheritsParentContext ? '（继承上下文）' : '（独立上下文）'}`).join('、') : '不可用（' + sa.reason + '）'}。`);
      lines.push('', `■ 仪表盘：在 DSH Web 打开 ${dashboardPath} ，或在设置页左侧选择「天章」。`);
      lines.push('■ 御令类型：' + c.commandTypes.join(' / '));
      lines.push('', '用法：先决定 templateId（或 systemId），再调用 tianzhang_run { task, templateId?, systemId?, constraints?, deliverable? }。');
      lines.push('设置默认制度：tianzhang_system { action: "set_default", templateId 或 systemId, scope: "global" | "session" }；session 仅当前对话生效，clear_session 恢复跟随全局。');
      return { ok: true, text: lines.join('\n'), catalog: c };
    }
  }));

  /* ---------------- 2. 开朝 ---------------- */
  ctx.tools.register(tool({
    name: 'tianzhang_run',
    description: '以天章制度开启一次「运行」（开朝）：给定任务，按选定模板/自定义制度拆解职责与阶段，返回 runId 和当前阶段的明确指令。适用于用户说「用三省六部/天章来办这件事」「以制度化方式组织这个任务」，或希望任务经过起草—复核—执行—监察—御批的流程。调用后必须按返回的指令立刻开始当前阶段的工作，然后用 tianzhang_advance 呈报，逐步推进直到成案或待御批。',
    parameters: {
      task: { type: 'string', required: true, description: '任务目标（完整的一句话，含对象与范围）' },
      templateId: { type: 'string', description: `模板 id：${TPL_IDS}；省略时先用当前对话指定模板，否则用全局默认模板` },
      systemId: { type: 'string', description: '自定义制度版本 id（来自 tianzhang_system / tianzhang_catalog）；提供了则忽略 templateId' },
      title: { type: 'string', description: '奏折标题，省略则取任务前 26 字' },
      constraints: { type: 'array', items: { type: 'string' }, description: '硬约束清单（时间、格式、禁止事项等）' },
      deliverable: { type: 'string', description: '最终交付物形态（文件、报告、代码、方案等）' }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => text(v.ok ? v.text : `天章开朝失败：${v.error || v.message || '未知错误'}`)
    },
    async execute(args, exec) {
      try {
        const sessionId = sessionIdOf(exec);
        return store.mutate(state => {
          const run = createRun(state, { ...args, sessionId });
          state.runs.push(run);
          if (state.runs.length > 80) state.runs.splice(0, state.runs.length - 80);
          const detail = runDetail(run);
          const sum = runSummary(run);
          const scopeNote = run.defaultScope === 'session' ? '（按本对话指定制度）' : '';
          const head = run.status === 'blocked'
            ? `⛔ 运行已创建但受阻：[${run.id}] ${run.title}`
            : `● 开朝：[${run.id}] ${run.title} · ${run.systemName}${scopeNote} · ${run.mode === 'degraded' ? '降级运行（' + run.degradation + '）' : '完整运行'}`;
          const textOut = `${head}\n天章仪表盘：${dashboardPath}（DSH Web 同源页面，实时显示本案时间轴与御令面板）\n\n${detail.directive.text}\n\n——行动要求：请现在完成上述当前阶段的工作，然后调用 tianzhang_advance（带 runId="${run.id}" 与对应 outcome）呈报。不要只把指令复述给用户。`;
          return { ok: true, runId: run.id, status: run.status, mode: run.mode, message: head, directive: detail.directive, text: textOut, run: sum };
        });
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  }));

  /* ---------------- 3. 呈报 / 推进 ---------------- */
  ctx.tools.register(tool({
    name: 'tianzhang_advance',
    description: '在天章运行中呈报当前阶段的结果并推进到下一阶段（由引擎按制度规则裁定：复核可封驳退回、监察可弹劾整改、检查点自动御准或等待御批）。调用前先看当前指令要求的 outcome：起草阶段 outcome="draft"（带 summary 与 plan）；复核 outcome="approve" 或 "reject"（带 feedback）；执行 outcome="execute"（带 summary 与 artifacts，分级时带 classification）；监察 outcome="pass" 或 "fail"（带 summary、score、issues）。返回内容会告诉你下一阶段要做什么。',
    parameters: {
      runId: { type: 'string', required: true, description: '运行 id（tianzhang_run 返回）' },
      outcome: { type: 'string', required: true, description: '当前阶段的结果：draft / approve / reject / execute / pass / fail' },
      summary: { type: 'string', description: '本阶段产出摘要或意见（起草与执行阶段必填）' },
      plan: {
        type: 'array', description: '起草阶段：分项计划',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            dept: { type: 'string', description: '承办部门（如 户部 / 工部 / 太尉 / 三司）' },
            task: { type: 'string', required: true, description: '分项任务' },
            deliverable: { type: 'string', description: '验收标准或交付物' }
          }
        }
      },
      artifacts: {
        type: 'array', description: '执行阶段：产出清单',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            name: { type: 'string', required: true, description: '产物名称' },
            path: { type: 'string', description: '文件路径（可选）' },
            note: { type: 'string', description: '要点说明（可选）' }
          }
        }
      },
      classification: { type: 'string', description: '执行阶段：密级 public / internal / confidential（信息分级制度启用时需标注）' },
      feedback: { type: 'string', description: '复核阶段 reject 时的具体封驳理由与补证要求' },
      issues: { type: 'array', items: { type: 'string' }, description: '监察阶段 fail（弹劾）时的可整改问题清单' },
      score: { type: 'number', description: '监察阶段：考课等第 1–5（5 为上上）' }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => {
        if (!v.ok) return text(`未能推进：${v.message}${v.directive ? '\n\n' + v.directive.text : ''}`);
        return text(`${v.message}\n\n${v.directive.text}\n\n——请按上述当前阶段指令继续工作，完成后再次调用 tianzhang_advance。若已「待御批」或「成案」，则停止推进并向用户复命。`);
      }
    },
    async execute(args) {
      const state = store.read();
      const result = advanceRun(state, args);
      if (result.ok) store.write(state);
      const run = result.run;
      const dir = result.directive || (run ? buildDirective(run) : null);
      return {
        ok: !!result.ok, code: result.code || null, message: result.message,
        runId: args.runId, status: run?.status || null, statusLabel: STATUS_LABELS[run?.status] || run?.status || null,
        run: run ? runSummary(run) : null, directive: dir || null,
        dashboard: dashboardPath
      };
    }
  }));

  /* ---------------- 3.5 遣使分办（真实子智能体） ---------------- */
  ctx.tools.register(tool({
    name: 'tianzhang_dispatch',
    description: '执行阶段（execute）调用：把草诏已通过的分项计划并行「遣使」给 DeepSeek Harness 的真实子智能体——每个分项启动一个独立的子会话（ctx.subagents，默认 spawn 提供方，拥有自己的上下文；互不干扰）；本工具等待全部回收产出，把每个子智能体的最终交付记入本案卷宗（delegations + 事件），默认全部办竣时自动以 execute 呈报并推进到监察阶段。相比模型自己逐项写，这是真正的多智能体并行承办。仅在运行处于执行阶段、且由对话中的 Agent 调用时可用；若没有 subagent 能力或调用失败，可改为自行承办后用 tianzhang_advance（outcome="execute"）呈报。部分分项失败时，已办竣的产出照常入卷；对未竟分项可再次调用本工具（items 只传未竟项）重试。',
    parameters: {
      runId: { type: 'string', required: true, description: '运行 id（当前必须处于执行阶段）' },
      provider: { type: 'string', description: '子智能体提供方（来自宿主，默认 spawn；可用 fork 等，见 tianzhang_catalog）' },
      autoAdvance: { type: 'boolean', description: '全部办竣后是否自动呈报产出并推进到监察（默认 true；false 则只记账不推进）' },
      classification: { type: 'string', description: '呈报时的密级 public / internal / confidential（信息分级启用时可用）' },
      items: {
        type: 'array', description: '可选：只遣使这些分项（省略则按草诏 plan 全部遣使；重试时只传未竟项）',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            dept: { type: 'string', description: '承办部门（如 户部 / 工部 / 三司）' },
            task: { type: 'string', required: true, description: '分项任务（自包含描述）' },
            deliverable: { type: 'string', description: '验收标准或交付物' }
          }
        }
      }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => text(v.text || (v.ok ? v.message || '遣使完成。' : `遣使未成：${v.error || '未知错误'}`))
    },
    async execute(args, exec) {
      const state0 = store.read();
      const run0 = findRun(state0, args.runId);
      if (!run0) return { ok: false, error: `未找到运行：${args.runId}`, text: `未找到运行：${args.runId}` };
      const stage = run0.stages[run0.stageIndex];
      if (run0.status !== 'running' || run0.stageKind !== 'execute' || !stage || stage.kind !== 'execute') {
        return { ok: false, error: '不在执行阶段', text: `当前状态（${STATUS_LABELS[run0.status] || run0.status} · ${stage?.title || '无阶段'}）不在执行阶段，不能遣使分办。\n\n${buildDirective(run0).text}` };
      }
      const subagents = getSubagents();
      const info = describeSubagents(ctx);
      if (!subagents || !info.available) {
        return { ok: false, error: info.reason || 'subagent 服务不可用', text: `无法遣使：${info.reason || '宿主未提供 subagent 服务'}。可改为自行承办后用 tianzhang_advance（outcome="execute"）呈报。\n\n${buildDirective(run0).text}` };
      }
      const parent = exec && exec.agent;
      if (!parent) {
        return { ok: false, error: '缺少父 Agent 会话', text: '遣使只能由对话中的 Agent 调用（缺少父 Agent 会话句柄）；请改在会话内调用，或自行承办后用 tianzhang_advance（outcome="execute"）呈报。' };
      }
      const provider = String(args.provider || 'spawn').trim() || 'spawn';
      const items = Array.isArray(args.items) && args.items.length
        ? args.items.map((it, i) => ({ id: it.id || `item-${i + 1}`, dept: it.dept, task: it.task, deliverable: it.deliverable }))
        : null;
      let results;
      try {
        results = await dispatchSubtasks({ subagents, provider, run: run0, items, parent, signal: exec && exec.signal });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { ok: false, error: msg, text: `遣使失败：${msg}\n可改为自行承办后用 tianzhang_advance（outcome="execute"）呈报。\n\n${buildDirective(run0).text}` };
      }
      const out = store.mutate(st => applyDelegations(st, args.runId, results, {
        autoAdvance: args.autoAdvance !== false,
        classification: args.classification
      }));
      const recs = out.delegations || [];
      const lines = [`【遣使分办 · ${provider}】${recs.length} 路子智能体：`];
      for (const r of recs) {
        const secs = (r.durationMs / 1000).toFixed(1);
        if (r.status === 'completed') lines.push(`· 办竣 [${r.dept}] ${r.label || r.task}（${secs}s · ${r.subagentRunId || '—'}）→ ${short(r.text, 120) || '（空产出）'}`);
        else lines.push(`· 未竟 [${r.dept}] ${r.label || r.task}（${secs}s · ${r.stopReason}）${r.error || r.diagnostic || ''}`);
      }
      lines.push('', out.message || out.error || '');
      const dir = out.directive || buildDirective(run0);
      const finalText = `${lines.join('\n')}\n\n${dir.text || ''}`.trim();
      if (!out.ok) return { ok: false, error: out.message || out.code || 'apply failed', message: out.message, run: out.run ? runSummary(out.run) : null, delegations: recs, text: finalText };
      return {
        ok: true, message: out.message, advanced: !!out.advanced, allOk: !!out.allOk, coverage: !!out.coverage,
        runId: args.runId, status: out.run?.status || null, run: out.run ? runSummary(out.run) : null,
        delegations: recs, directive: dir, text: finalText
      };
    }
  }));

  /* ---------------- 4. 查阅状态 ---------------- */
  ctx.tools.register(tool({
    name: 'tianzhang_status',
    description: '查看天章运行状态。不传 runId 时返回所有运行列表（按更新时间倒序）、统计与当前运行时适配信息；传 runId 时返回该运行的完整状态：当前阶段与指令、检查点、最近事件、御令历史与底册（卷宗）。在用户问「天章现在怎么样了 / 运行进度 / 有哪些案子」，或需要恢复上下文时使用。',
    parameters: {
      runId: { type: 'string', description: '运行 id；省略则列出全部运行' },
      limit: { type: 'number', description: '列表条数（默认 8）' },
      includeEvents: { type: 'boolean', description: '详情中是否包含完整事件列表（默认 true）' }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => text(v.ok ? v.text : `天章状态读取失败：${v.error || '未知错误'}`)
    },
    async execute(args) {
      const state = store.read();
      if (args.runId) {
        const run = findRun(state, args.runId);
        if (!run) return { ok: false, error: `未找到运行：${args.runId}` };
        const d = runDetail(run);
        const lines = [
          `【天章 · 卷宗 ${d.id}】${d.title}`,
          `状态：${d.statusLabel}　制度：${d.systemName}${d.systemVersion ? ' v' + d.systemVersion : ''}（${d.templateName}）　模式：${d.mode === 'degraded' ? '降级（' + d.degradation + '）' : '完整'}`,
          `阶段：${d.stagesCount ? d.stageIndex + 1 : 0}/${d.stagesCount}「${d.stageTitle}」— ${d.currentPosition || '—'}　检查点 ${d.checkpoints.length}　事件 ${d.eventCount}`,
          '', '■ 当前指令：', d.directive.text, ''
        ];
        if (d.events?.length) {
          lines.push(`■ 最近事件${args.includeEvents === false ? '（已按要求省略）' : ''}：`);
          if (args.includeEvents !== false) {
            for (const e of d.events.slice(-14)) lines.push(`· ${e.id} [${e.kind}] ${e.title} — ${e.detail}`);
          }
        }
        if (d.commands?.length) {
          lines.push('', '■ 御令历史：');
          for (const c of d.commands.slice(-8)) lines.push(`· ${c.id} ${c.type} [${c.status}] ${c.idempotencyKey}${c.result ? ' → ' + c.result : ''}`);
        }
        if (d.result) lines.push('', `■ 成案：${d.result.summary}（${d.result.via}）${d.result.score != null ? `　考课 ${d.result.score}/5` : ''}`);
        return { ok: true, text: lines.join('\n'), run: d };
      }
      const limit = Math.max(1, Math.min(30, Number(args.limit) || 8));
      const runs = state.runs.map(r => runSummary(r)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, limit);
      const st = statsOf(state);
      const lines = [
        '【天章 · 运行总览】',
        `案卷：共 ${st.total} 件，在办 ${st.active} 件（待御批 ${st.awaiting}），已成案 ${st.completed} 件，受阻 ${st.blocked} 件；累计事件 ${st.events} 条；沿用制度 ${st.institutionsEnabled}/8 项。`,
        runs.length ? '' : '当前没有运行。请调用 tianzhang_run { task, templateId? } 开朝。',
        ...runs.map(renderRunLine),
        '', `仪表盘：${dashboardPath}`
      ];
      return { ok: true, text: lines.join('\n'), runs, stats: st };
    }
  }));

  /* ---------------- 5. 御令 ---------------- */
  ctx.tools.register(tool({
    name: 'tianzhang_command',
    description: '向天章运行下御令（皇帝诏令）。用户说「准奏 / 批准 / 驳回 / 暂停 / 恢复 / 罢朝 / 重开 / 任命某某为某职 / 回滚到某检查点」时使用。类型：approve（御批准奏，仅在待御批或预下御令时有效）、reject（御批驳回，退回起草）、pause、resume、cancel（罢朝）、reopen（重开已结案/已罢朝的运行）、appoint（更换职位主官，需启用选官与任命制度；参数 positionId、name、persona）、rollback（回滚到检查点 checkpointId）。同一 idempotencyKey 重复提交不会重复生效。',
    parameters: {
      runId: { type: 'string', required: true, description: '运行 id' },
      type: { type: 'string', required: true, description: '御令类型：approve / reject / pause / resume / cancel / reopen / appoint / rollback' },
      idempotencyKey: { type: 'string', description: '幂等键（可选，重复提交相同键只生效一次）' },
      note: { type: 'string', description: '御令说明（准奏批语、暂停/重开理由等）' },
      reason: { type: 'string', description: '驳回理由（reject 时使用）' },
      positionId: { type: 'string', description: 'appoint：职位 id 或名称（如 zhongshu / 中书省）' },
      name: { type: 'string', description: 'appoint：新主官姓名' },
      persona: { type: 'string', description: 'appoint：新主官性情 / 工作方式' },
      checkpointId: { type: 'string', description: 'rollback：目标检查点 id（如 cp-02）' }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => text(v.ok ? `${v.message}${v.directive ? '\n\n' + v.directive.text : ''}` : `御令未生效：${v.message || v.error || '未知错误'}`)
    },
    async execute(args) {
      const payload = {};
      for (const k of ['note', 'reason', 'positionId', 'name', 'persona', 'checkpointId']) if (args[k] !== undefined) payload[k] = args[k];
      const result = store.mutate(state => issueCommand(state, { runId: args.runId, type: args.type, payload, idempotencyKey: args.idempotencyKey }));
      const dir = result.directive || (result.run ? buildDirective(result.run) : null);
      return {
        ok: !!result.ok, status: result.status || null, duplicate: !!result.duplicate,
        message: result.message || result.error || '', code: result.code || null,
        run: result.run ? runSummary(result.run) : null, directive: dir || null
      };
    }
  }));

  /* ---------------- 6. 制度定制 ---------------- */
  ctx.tools.register(tool({
    name: 'tianzhang_system',
    description: '管理天章的制度配置。action=set_default：设置默认政治制度（templateId 或 systemId + scope；scope="global" 全局生效，scope="session" 仅当前对话生效，其他对话仍用全局默认）；action=clear_session：清除当前对话的单独设定，恢复跟随全局默认；action=set_institution：全局开关某项制度（institutionId + enabled，如 council / appointment / merit / exam / supervise / auto / reward / grading），下一案生效；action=create / update：基于内置模板另存或更新自定义制度版本（可换主官 holderOverrides、增删权力 powerOverrides、移除职位 removePositionIds、新增职位 extraPositions、改职位名称/职责/坐标 positionOverrides、重连关系 relations、换承办部门 depts、改阶段主持 stageOverrides、覆写制度开关 institutionOverrides），保存不因结构冲突受阻，但运行时若缺少拆分权职位会进入受阻状态并说明恢复方法；action=list / remove。图形化设计与导出/导入 JSON 请让用户在仪表盘「制度设计」页操作。',
    parameters: {
      action: { type: 'string', required: true, description: 'set_default / clear_session / set_institution / create / update / list / remove' },
      templateId: { type: 'string', description: `set_default：模板 id（${TPL_IDS}）` },
      systemId: { type: 'string', description: 'set_default / update / remove：自定义制度 id' },
      scope: { type: 'string', description: 'set_default：global（全局默认）或 session（仅当前对话）；默认 global' },
      institutionId: { type: 'string', description: 'set_institution：制度 id（council / appointment / merit / exam / supervise / auto / reward / grading）' },
      enabled: { type: 'boolean', description: 'set_institution：是否启用' },
      name: { type: 'string', description: 'create / update：制度名称' },
      baseTemplate: { type: 'string', description: `create：基础模板 id（${TPL_IDS}）` },
      note: { type: 'string', description: '备注' },
      institutionOverrides: { type: 'object', additionalProperties: true, description: 'create/update：按制度 id 覆写开关，如 { "auto": false }' },
      positionOverrides: {
        type: 'array', description: 'create/update：修改模板职位（名称/主官称谓/职责/画布坐标）',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            positionId: { type: 'string', required: true, description: '职位 id（如 zhongshu / menxia / shangshu）' },
            name: { type: 'string', description: '新职位名称' },
            title: { type: 'string', description: '主官称谓' },
            duty: { type: 'string', description: '职责说明' },
            x: { type: 'number', description: '画布 x 坐标' },
            y: { type: 'number', description: '画布 y 坐标' }
          }
        }
      },
      relations: { type: 'array', description: 'create/update：职位关系连线 [[fromId, toId], ...]，给空数组表示不连任何线', items: { type: 'array', items: { type: 'string' } } },
      depts: {
        type: 'array', description: 'create/update：承办部门列表（覆盖底本的六部）',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', description: '部门 id' },
            name: { type: 'string', required: true, description: '部门名称' },
            duty: { type: 'string', description: '部门职责' }
          }
        }
      },
      stageOverrides: {
        type: 'object', additionalProperties: true,
        description: 'create/update：按阶段覆写主持职位或文案，如 { "review": { "positionId": "menxia", "title": "封驳 · 复核", "focus": "复核要点" } }'
      },
      holderOverrides: {
        type: 'array', description: 'create/update：更换模板职位的主官',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            positionId: { type: 'string', required: true, description: '职位 id（如 zhongshu / menxia / shangshu）' },
            name: { type: 'string', required: true, description: '新主官姓名' },
            persona: { type: 'string', description: '性情与工作方式' }
          }
        }
      },
      powerOverrides: {
        type: 'array', description: 'create/update：调整职位权力',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            positionId: { type: 'string', required: true, description: '职位 id' },
            add: { type: 'array', items: { type: 'string' }, description: '增加的权力代码，如 DECOMPOSE_TASK / VETO / SUPERVISE / EXECUTE' },
            remove: { type: 'array', items: { type: 'string' }, description: '移除的权力代码' }
          }
        }
      },
      removePositionIds: { type: 'array', items: { type: 'string' }, description: 'create/update：要移除的职位 id' },
      extraPositions: {
        type: 'array', description: 'create/update：新增职位',
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            id: { type: 'string', description: '职位 id（可选，默认 extra-N）' },
            name: { type: 'string', required: true, description: '职位名称' },
            title: { type: 'string', description: '主官称谓' },
            duty: { type: 'string', description: '职责' },
            holderName: { type: 'string', description: '主官姓名' },
            persona: { type: 'string', description: '性情' },
            powerIds: { type: 'array', items: { type: 'string' }, description: '权力代码（默认 EXECUTE）' },
            x: { type: 'number', description: '画布 x 坐标' },
            y: { type: 'number', description: '画布 y 坐标' }
          }
        }
      }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, v) => text(v.ok ? (v.text || v.message || '已保存') : `制度操作失败：${v.error || v.message || '未知错误'}`)
    },
    async execute(args, exec) {
      const action = String(args.action || '').toLowerCase();
      const sessionId = sessionIdOf(exec);
      if (action === 'set_default' || action === 'clear_session') {
        try {
          return store.mutate(state => {
            const r = action === 'clear_session'
              ? clearSessionTemplate(state, sessionId)
              : setDefaultTemplate(state, { templateId: args.templateId, systemId: args.systemId, scope: args.scope || 'global', sessionId });
            if (!r.ok) return { ok: false, error: r.error || '操作失败' };
            const view = stateView(state, {}, sessionId);
            const globalName = view.settings.globalSystemName || (TEMPLATES.find(t => t.id === view.settings.defaultTemplate)?.name || view.settings.defaultTemplate);
            const globalId = view.settings.defaultSystemId || view.settings.defaultTemplate;
            const sessTarget = view.session?.systemId
              ? `自定义制度「${view.session.systemName || view.session.systemId}」（${view.session.systemId}）`
              : view.session?.templateId
                ? `模板「${TEMPLATES.find(t => t.id === view.session.templateId)?.name || view.session.templateId}」（${view.session.templateId}）`
                : null;
            return {
              ok: true, scope: r.scope || (action === 'clear_session' ? 'session' : 'global'), message: r.message,
              text: `${r.message}\n全局默认：${globalName}（${globalId}）${sessionId ? `；当前对话${sessTarget ? '指定：' + sessTarget : '未单独指定，跟随全局默认'}` : ''}。\n下一案开朝时生效；也可在 tianzhang_run 显式传 templateId 或 systemId 覆盖。`,
              settings: view.settings, session: view.session
            };
          });
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
      }
      if (action === 'set_institution') {
        try {
          return store.mutate(state => {
            if (!args.institutionId) throw new Error('set_institution 需要 institutionId');
            const r = setInstitution(state, args.institutionId, args.enabled !== false);
            const view = stateView(state);
            return {
              ok: true, message: r.enabled ? `已启用「${r.name}」：${r.effect}（下一案生效）` : `已停用「${r.name}」（下一案生效）`,
              text: `${r.enabled ? '已启用' : '已停用'}「${r.name}」（${r.id}）：${r.effect}。\n当前运行时：${view.adapter.mode === 'degraded' ? '降级 — ' + view.adapter.explanation : '完整'}。\n当前启用：${view.institutions.filter(i => i.enabled).map(i => i.name).join('、') || '无'}。`,
              adapter: view.adapter
            };
          });
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
      }
      const res = store.mutate(state => saveSystemFromInput(state, args));
      if (!res.ok) return res;
      if (action === 'list') {
        return { ok: true, systems: res.systems, text: res.systems.length ? '自定义制度：\n' + res.systems.map(s => `· ${s.id}「${s.name}」基于 ${s.baseTemplate} v${s.version}`).join('\n') : '暂无自定义制度。' };
      }
      if (action === 'remove') return { ok: true, ...res, text: res.message };
      const rs = res.resolved;
      const issues = rs.issues.length ? rs.issues.map(i => `· [${i.severity}] ${i.message}`).join('\n') : '· 无结构问题';
      const out = `${res.message}\n制度 id：${rs.id}（v${rs.version}）${
        rs.blocked ? '\n注意：该制度当前受阻，tianzhang_run 以此 systemId 运行时会进入受阻状态（仍可保存）。' : ''
      }\n阶段：${rs.stages.map(s => s.title).join(' → ')}\n职位：${rs.positions.map(p => `${p.name}（${p.holder.name}${p.holder.trial ? '·试任' : ''}）`).join('、')}\n校验：\n${issues}\n启用制度：${Object.entries(rs.institutions).filter(([, v]) => v).map(([k]) => k).join('、') || '无'}\n\n使用方式：tianzhang_run { task: "……", systemId: "${rs.id}" }`;
      return { ok: true, system: res.system, resolved: rs, text: out };
    }
  }));
}
