/* 天章 · 真实子智能体遣使层（DeepSeek Harness `ctx.subagents`）
 *
 * 天章本身只是阶段状态机 + 审计卷宗；要让「六部分办」成为真的多智能体协作，
 * 必须在执行阶段通过宿主提供的 subagent 服务派生独立的子会话（各自上下文与工具权限），
 * 再把它们的最终输出回收、记账、进入监察。
 *
 * 本模块不直接依赖 @deepseek-ai/dsh-subagent 包：宿主通过 ctx.get('subagents')
 * 注入服务对象，我们只按约定接口调用：
 *   subagents.list()                       -> string[]
 *   subagents.getProvider(name)            -> provider（检查能力/名称）
 *   subagents.start(name, request)         -> Promise<run>
 *     request = { label, prompt: [{type:'text', text}], parent, signal }
 *     run = { id, result: Promise<{ output: [{type,text}], stopReason, diagnostic? }>, dispose(): void|Promise }
 */

const short = (s, n = 60) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};

/* 从宿主 ctx 读取子智能体服务的能力快照（给仪表盘与工具提示用）。 */
export function describeSubagents(ctx) {
  try {
    const svc = ctx && typeof ctx.get === 'function' ? ctx.get('subagents') : ctx?.subagents;
    if (!svc || typeof svc.list !== 'function') {
      return { available: false, providers: [], providerNames: [], reason: '宿主未加载 subagent 服务（dsh-subagent）' };
    }
    const names = svc.list() || [];
    const providers = names.map(name => {
      let p = null;
      try { p = typeof svc.getProvider === 'function' ? svc.getProvider(name) : null; } catch { p = null; }
      const caps = p && p.capabilities ? p.capabilities : {};
      return {
        name,
        inheritsParentContext: !!(p && p.inheritsParentContext),
        capabilities: {
          persona: !!caps.persona, toolFilter: !!caps.toolFilter, depthLimit: !!caps.depthLimit,
          agentOptions: !!caps.agentOptions, outputSchema: !!caps.outputSchema
        }
      };
    });
    return {
      available: providers.length > 0, providers, providerNames: names,
      reason: providers.length ? '' : 'subagent 服务已加载，但没有注册任何提供方'
    };
  } catch (e) {
    return { available: false, providers: [], providerNames: [], reason: e instanceof Error ? e.message : String(e) };
  }
}

/* 单个分项的承办指令：完全自包含，因为 spawn 子智能体看不到父对话。 */
export function buildSubtaskPrompt(run, item, index, total) {
  const task = item.task || '';
  const dept = item.dept || '未定部';
  const deliverable = item.deliverable || run.task?.deliverable || '明确可检验的交付物';
  const constraints = run.task?.constraints?.length ? run.task.constraints.join('；') : '（无额外硬约束）';
  const plan = (run.scratch?.plan || []).map((p, i) => `  ${i + 1}. [${p.dept || '未定部'}] ${p.task}（验收：${p.deliverable || '明确可检'}）`).join('\n') || '  （未列）';
  const siblings = (run.scratch?.plan || []).filter((_, i) => i !== index).map(p => `${p.dept || '未定部'}·${short(p.task, 26)}`);
  return [
    '你是「天章」制度化编排中的一名承办子智能体（由 DeepSeek Harness 真实派生的独立子会话，拥有自己的上下文，不是主对话）。',
    '',
    '【本案】',
    `- 奏折：${run.title}`,
    `- 总任务：${run.task?.objective || ''}`,
    `- 总交付物：${run.task?.deliverable || '（见分项验收）'}`,
    `- 硬约束：${constraints}`,
    `- 制度：${run.systemName}（${run.templateName}）`,
    '',
    '【全案分项计划】',
    plan,
    siblings.length ? `其余分项由其他子智能体并行承办（不要越界替他们完成）：${siblings.join('；')}` : '',
    '',
    '【你的职司】',
    `- 第 ${index + 1}/${total} 项 · 承办部门：${dept}`,
    `- 分项任务：${task}`,
    `- 验收标准：${deliverable}`,
    '',
    '【要求】',
    '1. 只完成你这一项分项，独立作答；不要调用任何 tianzhang_* 工具，也不要修改天章状态或写天章存储文件。',
    '2. 产出必须可直接验收：给出结论、依据/数据、步骤或成品正文；需要落盘文件时写明路径；不确定处写明假设，不要编造署名或数据。',
    '3. 用简洁的 Markdown 输出你的交付物本身（会被回收、记为本案产出并送监察考课）。不要输出寒暄或过程旁白。'
  ].filter(line => line !== '').join('\n');
}

function outputText(output) {
  if (!Array.isArray(output)) return typeof output === 'string' ? output : '';
  return output.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n').trim();
}

/* 并发派遣：每个分项启动一个真实子智能体（subagents.start），全部回收后 dispose。
 * 单项失败不影响其它项；返回值按入参顺序排列，供 engine.applyDelegations 记账。 */
export async function dispatchSubtasks({ subagents, provider = 'spawn', run, items, parent, signal, personaFor }) {
  const names = (subagents && typeof subagents.list === 'function') ? subagents.list() : [];
  if (!subagents || typeof subagents.start !== 'function') throw new Error('宿主未提供 subagent 服务');
  if (!parent) throw new Error('缺少父 Agent 句柄（本工具只能由对话中的 Agent 调用，HTTP 接口无法遣使）');
  if (!names.includes(provider)) throw new Error(`子智能体提供方 "${provider}" 未注册；可用：${names.join('、') || '无'}`);
  const list = items && items.length ? items : (run.scratch?.plan || []).map(p => ({ dept: p.dept, task: p.task, deliverable: p.deliverable, id: p.id }));
  if (!list.length) throw new Error('没有可分派的分项（草诏 plan 为空且未提供 items）');

  const jobs = list.map(async (item, i) => {
    const label = `天章·${item.dept || '未定部'}：${short(item.task || '', 24)}`;
    const startedAt = Date.now();
    const base = {
      key: item.id || `item-${i + 1}`, dept: item.dept || '未定部', task: item.task || '',
      deliverable: item.deliverable || '', label, provider, round: (run.round?.execute || 0) + 1
    };
    let handle;
    try {
      const request = {
        label,
        prompt: [{ type: 'text', text: buildSubtaskPrompt(run, item, i, list.length) }],
        parent,
        ...(signal ? { signal } : {})
      };
      if (typeof personaFor === 'function') {
        const persona = personaFor(item);
        if (persona) request.persona = persona;
      }
      handle = await subagents.start(provider, request);
    } catch (e) {
      return { ...base, status: 'failed', stopReason: 'start_failed', error: e instanceof Error ? e.message : String(e), text: '', durationMs: Date.now() - startedAt };
    }
    let result;
    try {
      result = await handle.result;
    } catch (e) {
      result = { stopReason: 'error', output: [], diagnostic: e instanceof Error ? e.message : String(e) };
    }
    try { if (typeof handle.dispose === 'function') await handle.dispose(); } catch {}
    const text = outputText(result?.output);
    const stopReason = result?.stopReason || 'error';
    const ok = stopReason === 'completed';
    return {
      ...base,
      subagentRunId: handle.id || null,
      status: ok ? 'completed' : 'failed',
      stopReason,
      text: text.slice(0, 12000),
      ...(result?.diagnostic ? { diagnostic: String(result.diagnostic).slice(0, 600) } : {}),
      durationMs: Date.now() - startedAt
    };
  });

  return Promise.all(jobs);
}
