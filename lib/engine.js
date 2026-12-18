/* 天章 · 确定性编排引擎
 * 一次「运行」是一个阶段状态机：draft → review → execute → supervise → confirm → completed。
 * 所有状态变化都写入事件（append-only）与检查点（可回滚快照）；御令与制度规则都在这里生效。
 * 纯函数：接收 state（用于解析制度），在 run 上做确定性变更，不触碰文件系统。 */

import { POWERS, INSTITUTIONS, INSTITUTION_MAP, CAP_LABEL, negotiate, resolveSystem } from './domain.js';

const nowIso = () => new Date().toISOString();
const clone = v => JSON.parse(JSON.stringify(v));
const short = (s, n = 42) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };

const STATUS_LABEL = {
  running: '运行中',
  awaiting_imperial: '待御批',
  paused: '已暂停',
  completed: '已成案',
  cancelled: '已罢朝',
  blocked: '受阻未行'
};
export const STATUS_LABELS = STATUS_LABEL;

const KIND_LABEL = { draft: '起草', review: '复核', execute: '执行', supervise: '监察', confirm: '御批' };

/* 复核被否的措辞：唐三省门下省、宋给事中、明六科给事中为「封驳」；
 * 西汉御史大夫掌按劾驳议、元御史台按制驳议、清都察院台谏复核，称「驳议」。 */
function vetoWord(run) {
  return ['san-gong-jiu-qing', 'yuan-yi-sheng', 'qing-junji'].includes(run.templateId) ? '驳议' : '封驳';
}

function emit(run, type, title, detail, kind = 'jade', actor = '天章') {
  run.counters.event += 1;
  run.events.push({
    id: `e-${run.counters.event}`, seq: run.counters.event, at: nowIso(),
    type, title, detail: String(detail || ''), kind, actor,
    stage: run.stageKind || null, stageIndex: run.stageIndex
  });
  run.updatedAt = nowIso();
}

function snapshotOf(run) {
  return clone({
    stageIndex: run.stageIndex, stageKind: run.stageKind, status: run.status,
    round: run.round, scratch: run.scratch, positions: run.positions, escalation: run.escalation
  });
}

function pushCheckpoint(run) {
  run.counters.cp += 1;
  const stage = run.stages[run.stageIndex];
  const cp = {
    id: `cp-${String(run.counters.cp).padStart(2, '0')}`,
    index: run.counters.cp,
    at: nowIso(),
    stageIndex: run.stageIndex,
    stageKind: run.stageKind,
    label: stage ? stage.title : '结案',
    snapshot: snapshotOf(run)
  };
  run.checkpoints.push(cp);
  if (run.checkpoints.length > 40) run.checkpoints.shift();
  return cp;
}

const findStageIndex = (run, kind) => run.stages.findIndex(s => s.kind === kind);
const currentPosition = (run, stage) => run.positions.find(p => p.id === stage.positionId) || null;

/* ------------------------------------------------------------
 * 指令（给模型看的下一步）
 * ------------------------------------------------------------ */
export function buildDirective(run) {
  const stage = run.stages[run.stageIndex] || null;
  const statusLine = STATUS_LABEL[run.status] || run.status;
  const head = `【天章 · ${run.systemName} · ${statusLine}】`;
  const baseInfo = `运行：${run.id}　任务：${run.task.objective}${run.task.constraints?.length ? `\n约束：${run.task.constraints.join('；')}` : ''}${run.task.deliverable ? `\n交付物：${run.task.deliverable}` : ''}`;

  if (run.status === 'blocked') {
    return {
      stage: null, title: '运行受阻', text: `${head}\n${baseInfo}\n\n当前制度无法启动：${run.blockReason || '缺少有权的任务拆分职位。'}\n可恢复动作：\n1. 用 tianzhang_catalog 查看可用模板；\n2. 改用完整模板（如 san-sheng-liu-bu）重新调用 tianzhang_run；\n3. 或自定义制度时为某职位补回 DECOMPOSE_TASK 权力后再运行。`
    };
  }
  if (run.status === 'completed') {
    return {
      stage: 'done', title: '已成案',
      text: `${head}\n${baseInfo}\n\n本案已御准结案，无需再调用 tianzhang_advance。\n成案摘要：${run.result?.summary || run.scratch.summary || ''}${run.result?.classification ? `\n密级：${run.result.classification}` : ''}${run.result?.score != null ? `\n考课等第：${run.result.score}/5` : ''}\n后续：可用 tianzhang_status 复查卷宗，或向陛下复命。`
    };
  }
  if (run.status === 'cancelled') {
    return { stage: null, title: '已罢朝', text: `${head}\n${baseInfo}\n\n本案已按御令罢朝，不再推进。如需重启，可调用 tianzhang_command（type="reopen"）。` };
  }
  if (run.status === 'paused') {
    return { stage: stage?.kind, title: '已暂停', text: `${head}\n${baseInfo}\n\n运行已按御令暂停。陛下在对话中说「恢复运行」或在仪表盘点「恢复」后，调用 tianzhang_command（type="resume"）。` };
  }
  if (!stage) return { stage: null, title: '无阶段', text: `${head}\n${baseInfo}\n\n当前没有可执行阶段。` };

  const position = currentPosition(run, stage);
  const role = position ? `${position.name}（${position.title} · 主官 ${position.holder.name}${position.holder.trial ? ' · 试任' : ''}）` : '（职位已撤）';
  const stageNo = `${run.stageIndex + 1}/${run.stages.length}`;
  const lines = [`${head}`, baseInfo, `阶段：${stageNo}「${stage.title}」— ${role}`, `职司：${stage.focus}`, ''];

  if (run.status === 'awaiting_imperial') {
    lines.push('状态：御批待决 — 检查点已就绪，等待陛下圣裁。');
    const digest = `草诏主张：${short(run.scratch.summary, 240)}\n分项：${run.scratch.plan.map(p => `${p.dept || '未定部'}·${short(p.task, 40)}`).join('；') || '（未列）'}\n产出：${run.scratch.artifacts.map(a => a.name || a.path || short(a.note, 24)).join('、') || '（未列）'}${run.scratch.score != null ? `\n考课等第：${run.scratch.score}/5` : ''}${run.escalation ? `\n待决事由：${run.escalation.message}` : ''}`;
    return {
      stage: 'confirm', title: '御批待决',
      text: `${lines.join('\n')}\n已到御前检查点，等陛下圣裁。请把上面的情况告诉陛下，并问「准奏」还是「驳回（附理由）」。\n不要自行调用 tianzhang_advance；陛下表态后调用 tianzhang_command：\n- 准奏：{ "runId": "${run.id}", "type": "approve" }\n- 驳回：{ "runId": "${run.id}", "type": "reject", "payload": { "reason": "陛下驳回的理由" } }\n${digest}`
    };
  }

  let todo = [];
  if (stage.kind === 'draft') {
    todo = [
      '把任务拆成 2–6 个可交付分项，每项指定承办部门（dept）与验收标准（deliverable）；',
      '给出总体主张（summary）。',
      '然后调用 tianzhang_advance：{ "runId": "' + run.id + '", "outcome": "draft", "summary": "总体主张", "plan": [ { "dept": "工部", "task": "……", "deliverable": "……" } ] }'
    ];
    if (run.scratch.objections?.length) {
      todo.unshift(`以下是${vetoWord(run)} / 驳回意见，本稿必须逐条回应：\n` + run.scratch.objections.map((o, i) => `  ${i + 1}. ${o.text}`).join('\n'));
    }
  } else if (stage.kind === 'review') {
    todo = [
      `对照任务目标与约束，审查草诏：完整性、可执行性、证据与风险。当前草诏主张：${short(run.scratch.summary, 220)}`,
      '分项计划：' + (run.scratch.plan.map(p => `${p.dept || '未定部'}：${short(p.task, 40)} → ${short(p.deliverable, 36)}`).join('；') || '（未列）'),
      '通过 → tianzhang_advance: { "runId": "' + run.id + '", "outcome": "approve", "summary": "复核意见" }',
      `${vetoWord(run)} → tianzhang_advance: { "runId": "${run.id}", "outcome": "reject", "feedback": "具体理由与补证要求（可执行）" }`
    ];
  } else if (stage.kind === 'execute') {
    const depts = (run.depts || []).map(d => `${d.name}（${d.duty}）`).join('；');
    todo = [
      '按已通过的计划逐项承办。推荐调用 tianzhang_dispatch：把各分项并行交办给宿主真实子智能体（每项一个独立上下文的子会话，可并发），产出会自动回收、记账并推进到监察；也可自行逐项完成，或混合使用。',
      `可用的承办部门：${depts || '按分项自行安排'}`,
      '分项清单：' + (run.scratch.plan.map((p, i) => `${i + 1}. [${p.dept || '未定部'}] ${p.task}（验收：${p.deliverable || '明确可检'}）`).join('；') || '按草诏执行'),
      (run.institutions.grading ? '信息分级已启用：在 classification 中标注密级（public / internal / confidential）。' : ''),
      '遣使分办 → tianzhang_dispatch: { "runId": "' + run.id + '", "autoAdvance": true }（默认用草诏分项清单与 spawn 提供方）',
      '自行承办 → tianzhang_advance: { "runId": "' + run.id + '", "outcome": "execute", "summary": "产出摘要", "artifacts": [ { "name": "产物名", "path": "可选路径", "note": "要点" } ], "classification": "internal" }',
      run.round.rework > 0 && run.scratch.lastIssues?.length ? '上次监察弹劾的整改事项（必须逐条处理）：\n' + run.scratch.lastIssues.map((x, i) => `  ${i + 1}. ${x}`).join('\n') : ''
    ].filter(Boolean);
  } else if (stage.kind === 'supervise') {
    todo = [
      `核对产出是否兑现草诏分项与验收标准：${run.scratch.plan.map(p => `${p.dept || '未定部'}·${short(p.task, 30)}`).join('；') || '（未列）'}`,
      `已呈报产出：${run.scratch.artifacts.map(a => a.name || a.path || short(a.note, 24)).join('、') || '（未列）'}　摘要：${short(run.scratch.summary, 200)}`,
      '通过 → { "runId": "' + run.id + '", "outcome": "pass", "summary": "监察结论", "score": 4, "issues": [] }（score 为考课等第 1–5）',
      '弹劾 → { "runId": "' + run.id + '", "outcome": "fail", "summary": "结论", "issues": ["可整改的具体问题 1", "问题 2"] }'
    ];
  } else if (stage.kind === 'confirm') {
    todo = ['等待陛下御批。'];
  }

  const instNotice = INSTITUTIONS.filter(i => run.institutions[i.id]).map(i => `${i.name}（${i.effect}）`).join('；');
  const policy = `已启用制度：${instNotice || '无'}\n运行时：${run.mode === 'full' ? '完整' : '降级'}${run.degradation ? ' — ' + run.degradation : ''}`;
  const text = lines.concat(todo.map((t, i) => `${i + 1}. ${t}`)).concat(['', policy]).join('\n');
  return { stage: stage.kind, title: stage.title, role, text };
}

/* ------------------------------------------------------------
 * 运行生命周期
 * ------------------------------------------------------------ */
export function createRun(state, input) {
  const objective = String(input.task || input.objective || '').trim();
  if (!objective) throw new Error('缺少任务目标（task）');
  const resolved = resolveSystem(state, { templateId: input.templateId, systemId: input.systemId, sessionId: input.sessionId });
  const neg = negotiate(resolved.institutions);
  const id = input.id || `r-${nowIso().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;
  const title = String(input.title || short(objective, 26)).trim();
  const constraints = Array.isArray(input.constraints) ? input.constraints.map(String).filter(Boolean) : [];
  const deliverable = input.deliverable ? String(input.deliverable) : '';

  const run = {
    id, title,
    task: { objective, constraints, deliverable },
    templateId: resolved.template.id, templateName: resolved.template.name,
    systemId: resolved.systemId, systemName: resolved.systemName, systemVersion: resolved.systemVersion,
    sessionId: resolved.sessionId || null, defaultScope: resolved.defaultScope || 'explicit',
    mode: neg.mode, missing: neg.missing, affected: neg.affectedInstitutionIds, degradation: neg.explanation,
    institutions: clone(resolved.institutions),
    positions: clone(resolved.positions.map(p => ({ id: p.id, name: p.name, title: p.title, duty: p.duty, powerIds: p.powerIds, holder: p.holder }))),
    stages: clone(resolved.stages),
    depts: clone(resolved.depts || resolved.template.depts || []),
    relations: clone(resolved.relations || resolved.template.relations || []),
    status: 'running', stageIndex: 0, stageKind: 'draft', pausedFrom: null,
    round: { draft: 0, review: 0, execute: 0, supervise: 0, rework: 0 },
    scratch: { plan: [], objections: [], artifacts: [], summary: '', classification: 'internal', score: null, verdict: '', lastIssues: [] },
    escalation: null, blockedReason: null,
    events: [], checkpoints: [], commands: [], pending: [], delegations: [],
    merits: {}, issues: clone(resolved.issues),
    counters: { event: 0, cp: 0, cmd: 0 },
    createdAt: nowIso(), updatedAt: nowIso(), completedAt: null,
    result: null
  };

  emit(run, 'run.created', `${resolved.systemId ? resolved.systemName : resolved.template.name} 开朝`, `任务：${objective}；制度：${resolved.systemName}${resolved.systemId ? ' v' + resolved.systemVersion : ''}${resolved.defaultScope === 'session' ? '（本对话指定）' : ''}；运行时：DeepSeek Harness。`);
  if (neg.mode === 'degraded') {
    emit(run, 'runtime.degraded', `运行时降级 · 缺 ${neg.missing.map(c => CAP_LABEL[c] || c).join('、')}`, neg.explanation, 'gold');
  }
  if (resolved.blocked) {
    run.status = 'blocked';
    run.stageKind = null;
    run.stageIndex = -1;
    run.blockedReason = resolved.blockReason || '缺少有权的任务拆分职位。';
    emit(run, 'run.blocked', '运行受阻 · 制度缺位', `${run.blockedReason} 可恢复动作：改用完整模板重新开朝，或为某职位补回 DECOMPOSE_TASK 权力。`, 'red');
    return run;
  }
  if (!run.stages.length || run.stages[0].kind !== 'draft') {
    run.status = 'blocked'; run.stageKind = null; run.stageIndex = -1;
    run.blockedReason = '制度没有合法的起草阶段。';
    emit(run, 'run.blocked', '运行受阻 · 无起草阶段', run.blockedReason, 'red');
    return run;
  }
  run.stageKind = 'draft';
  run.stageIndex = 0;
  const st = run.stages[0];
  const p = currentPosition(run, st);
  emit(run, 'stage.entered', `进入 · ${st.title}`, `${p ? p.name + '（' + p.holder.name + '）' : ''}承旨：${st.focus}`);
  return run;
}

function draftIndexOf(run) {
  const i = findStageIndex(run, 'draft');
  return i === -1 ? 0 : i;
}
function nextStageIndex(run, kind) {
  // 找到当前阶段之后最近的指定类型阶段
  for (let i = run.stageIndex + 1; i < run.stages.length; i++) if (run.stages[i].kind === kind) return i;
  return -1;
}

function completeRun(run, via) {
  run.status = 'completed';
  run.completedAt = nowIso();
  run.stageKind = 'done';
  run.result = {
    summary: run.scratch.summary,
    plan: clone(run.scratch.plan),
    artifacts: clone(run.scratch.artifacts),
    classification: run.scratch.classification || 'internal',
    score: run.scratch.score,
    rounds: clone(run.round),
    via,
    systemName: run.systemName, systemVersion: run.systemVersion,
    completedAt: run.completedAt
  };
  // 奖励与晋升：参与阶段的主官记功
  if (run.institutions.reward) {
    const seen = new Set();
    for (const st of run.stages) {
      if (st.kind === 'confirm') continue;
      const p = currentPosition(run, st);
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      const prev = run.merits[p.id] || { holder: p.holder.name, position: p.name, count: 0 };
      run.merits[p.id] = { holder: p.holder.name, position: p.name, count: prev.count + 1 };
    }
    emit(run, 'merit.recorded', '记功 · 奖励与晋升', Object.values(run.merits).map(m => `${m.position}主官 ${m.holder} 累计记功 ${m.count} 次`).join('；'), 'jade');
  }
  // 科举制：试任主官转正
  if (run.institutions.exam) {
    for (const p of run.positions) {
      if (p.holder?.trial) {
        p.holder.trial = false;
        p.holder.promotedAt = nowIso();
        emit(run, 'promotion.granted', `转正 · ${p.holder.name}`, `${p.holder.name} 试任${p.name}${p.title}，本案已结，准予转正。`, 'jade');
      }
    }
  }
  emit(run, 'run.completed', via === 'imperial' ? '成案 · 御准' : via === 'auto' ? '成案 · 依例自动御准' : '成案',
    run.result.summary || '本案已结案。', 'jade');
}

function applyImperialDecision(run, type, note, record) {
  if (type === 'approve') {
    emit(run, 'imperial.approved', '御批 · 准奏', note || '陛下御准结案。', 'jade', '皇帝');
    if (record) { record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'completed'; }
    completeRun(run, 'imperial');
    return;
  }
  const reason = note || '陛下驳回，退回重拟。';
  emit(run, 'imperial.rejected', '御批 · 驳回', reason, 'red', '皇帝');
  if (record) { record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'reopened_draft'; }
  run.escalation = null;
  run.scratch.objections.push({ round: run.round.review + 1, text: `御批驳回：${reason}`, source: 'imperial' });
  run.round.review += 1;
  enterStage(run, draftIndexOf(run));
}

function enterStage(run, index) {
  const stage = run.stages[index];
  if (!stage) { completeRun(run, 'auto'); return; }
  run.stageIndex = index;
  run.stageKind = stage.kind;

  if (stage.kind === 'confirm') {
    run.status = 'running';
    pushCheckpoint(run);
    const p = currentPosition(run, stage);
    emit(run, 'stage.entered', `进入 · ${stage.title}`, `${p ? p.name + '（' + p.holder.name + '）' : '御前'} · 检查点已就绪，等待圣裁。`);
    // 预下的御令在检查点生效
    const qi = run.pending.findIndex(p => p.type === 'approve' || p.type === 'reject');
    if (qi !== -1) {
      const [pend] = run.pending.splice(qi, 1);
      const rec = run.commands.find(c => c.id === pend.commandId) || null;
      emit(run, 'command.applied', `御令生效 · ${pend.type === 'approve' ? '准奏' : '驳回'}`, '先前预下的御令在本检查点生效。', 'gold');
      applyImperialDecision(run, pend.type, pend.note, rec);
      return;
    }
    if (run.escalation || !run.institutions.auto) {
      run.status = 'awaiting_imperial';
      emit(run, 'imperial.awaiting', '御批待决', run.escalation ? `${run.escalation.message} 请陛下裁决：准奏或驳回。` : '自动化运行未启用，请陛下御览后裁决：准奏或驳回。', 'gold');
      return;
    }
    emit(run, 'imperial.auto_approved', '依例自动御准', '监察通过且无未决弹劾，依自动化运行制度自动结案。', 'jade');
    completeRun(run, 'auto');
    return;
  }

  run.status = 'running';
  pushCheckpoint(run);
  const p = currentPosition(run, stage);
  emit(run, 'stage.entered', `进入 · ${stage.title}`, `${p ? p.name + '（' + p.holder.name + '）' : ''}承旨：${stage.focus}`);
}

function fail(message, code = 'invalid_request', extra = {}) {
  return { ok: false, code, message, ...extra };
}

/* ------------------------------------------------------------
 * 推进阶段（模型 / 工具调用）
 * ------------------------------------------------------------ */
export function advanceRun(state, input) {
  const run = state.runs?.find(r => r.id === input.runId);
  if (!run) return fail(`未找到运行：${input.runId}`, 'run_not_found');
  if (run.status === 'blocked') return fail('运行受阻，不能推进。请查看 tianzhang_status 的受阻原因并改用完整制度。', 'blocked', { run, directive: buildDirective(run) });
  if (run.status === 'completed') return fail('本案已成案，无需再推进。', 'completed', { run, directive: buildDirective(run) });
  if (run.status === 'cancelled') return fail('本案已罢朝，如需继续请先下 reopen 御令。', 'cancelled', { run, directive: buildDirective(run) });
  if (run.status === 'paused') return fail('运行已暂停，请先下 resume 御令恢复。', 'paused', { run, directive: buildDirective(run) });
  if (run.status === 'awaiting_imperial') return fail('正在等待御批。请向陛下说明情况，等「准奏」或「驳回」后再调用 tianzhang_command。', 'awaiting_imperial', { run, directive: buildDirective(run) });

  const stage = run.stages[run.stageIndex];
  if (!stage) return fail('没有可推进的阶段。', 'no_stage');
  const outcome = String(input.outcome || '').trim().toLowerCase();
  const summary = String(input.summary || '').trim();

  if (stage.kind === 'draft') {
    if (!['draft', 'submit'].includes(outcome)) return fail(`起草阶段需要 outcome="draft"，收到 "${input.outcome || ''}"。`, 'invalid_outcome', { directive: buildDirective(run) });
    if (!summary) return fail('起草阶段必须提供非空的 summary（总体主张）。', 'missing_summary', { directive: buildDirective(run) });
    const planIn = Array.isArray(input.plan) ? input.plan : [];
    const plan = planIn.map((p, i) => ({
      id: `item-${i + 1}`,
      dept: String(p?.dept || '未定部').trim() || '未定部',
      task: String(p?.task || p?.title || '').trim() || `分项 ${i + 1}`,
      deliverable: String(p?.deliverable || p?.acceptance || '').trim() || '明确可检验的产出'
    })).filter(p => p.task);
    run.scratch.summary = summary;
    run.scratch.plan = plan.length ? plan : [{ id: 'item-1', dept: '未定部', task: short(summary, 80), deliverable: run.task.deliverable || '明确可检验的产出' }];
    run.round.draft += 1;
    const addressed = run.scratch.objections?.length ? `；已附${vetoWord(run)}/驳回意见 ${run.scratch.objections.length} 条待回应` : '';
    emit(run, 'draft.submitted', `草诏呈上 · 第 ${run.round.draft} 稿`, `${summary}${plan.length ? `（分项 ${plan.length} 条）` : '（未列分项，已按主张生成一条）'}${addressed}${plan.length ? '' : '；建议下次列明 plan'}`, 'jade', run.positions.find(p => p.id === stage.positionId)?.name || '中书');
    const next = nextStageIndex(run, 'review');
    enterStage(run, next === -1 ? (nextStageIndex(run, 'execute') !== -1 ? nextStageIndex(run, 'execute') : run.stages.length - 1) : next);
    return { ok: true, run, directive: buildDirective(run), message: `草诏已呈，进入「${run.stages[run.stageIndex]?.title || '下一阶段'}」。` };
  }

  if (stage.kind === 'review') {
    const approve = ['approve', 'pass', '准'].includes(outcome);
    const reject = ['reject', 'veto', 'fail', '驳'].includes(outcome);
    if (!approve && !reject) return fail('复核阶段需要 outcome="approve" 或 "reject"。', 'invalid_outcome', { directive: buildDirective(run) });
    const actor = currentPosition(run, stage)?.name || '门下';
    const feedback = String(input.feedback || input.reason || summary || '').trim();
    if (approve) {
      emit(run, 'review.approved', `${actor}复核通过`, summary || '草诏可行，准予执行。', 'jade', actor);
      const ex = nextStageIndex(run, 'execute');
      if (ex === -1) { const cf = nextStageIndex(run, 'confirm'); enterStage(run, cf === -1 ? run.stages.length : cf); }
      else enterStage(run, ex);
      return { ok: true, run, directive: buildDirective(run), message: `复核通过，进入「${run.stages[run.stageIndex]?.title || '下一阶段'}」。` };
    }
    if (!feedback) return fail(`${vetoWord(run)}必须提供 feedback（具体理由与补证要求）。`, 'missing_feedback', { directive: buildDirective(run) });
    if (run.institutions.council) {
      run.round.review += 1;
      run.scratch.objections.push({ round: run.round.review, text: `${actor}${vetoWord(run)}：${feedback}`, source: 'review' });
      emit(run, 'review.rejected', `${actor}${vetoWord(run)} · 退回重拟`, feedback, 'gold', actor);
      enterStage(run, draftIndexOf(run));
      return { ok: true, run, directive: buildDirective(run), message: `${vetoWord(run)}已记录，退回起草阶段逐条回应。` };
    }
    emit(run, 'review.noted', `${actor}复核意见（朝议制关闭，不阻断）`, feedback, 'gold', actor);
    const ex = nextStageIndex(run, 'execute');
    if (ex === -1) { const cf = nextStageIndex(run, 'confirm'); enterStage(run, cf === -1 ? run.stages.length : cf); }
    else enterStage(run, ex);
    return { ok: true, run, directive: buildDirective(run), message: '朝议制未启用：意见已记录，不阻断，进入执行。' };
  }

  if (stage.kind === 'execute') {
    if (!['execute', 'submit', 'done'].includes(outcome)) return fail('执行阶段需要 outcome="execute"。', 'invalid_outcome', { directive: buildDirective(run) });
    if (!summary) return fail('执行阶段必须提供非空的 summary（产出摘要）。', 'missing_summary', { directive: buildDirective(run) });
    const arts = Array.isArray(input.artifacts) ? input.artifacts.map((a, i) => {
      if (typeof a === 'string') return { name: a, note: '' };
      return { name: String(a?.name || `产出 ${i + 1}`), path: a?.path ? String(a.path) : '', note: a?.note ? String(a.note) : '' };
    }) : [];
    const cls = ['public', 'internal', 'confidential'].includes(String(input.classification || '').toLowerCase())
      ? String(input.classification).toLowerCase()
      : (run.scratch.classification || 'internal');
    run.round.execute += 1;
    run.scratch.summary = summary;
    run.scratch.artifacts = arts.length ? arts : [{ name: '产出摘要', note: summary }];
    run.scratch.classification = run.institutions.grading ? cls : 'internal';
    const actor = currentPosition(run, stage)?.name || '尚书';
    emit(run, 'execute.submitted', `${actor}呈报产出`, `${summary}${arts.length ? `（产物 ${arts.length} 项：${arts.map(a => a.name).join('、')}）` : ''}${run.institutions.grading ? `　密级：${cls}` : ''}`, 'jade', actor);
    const sv = nextStageIndex(run, 'supervise');
    const cf = nextStageIndex(run, 'confirm');
    enterStage(run, sv !== -1 ? sv : (cf !== -1 ? cf : run.stages.length));
    return { ok: true, run, directive: buildDirective(run), message: `产出已呈报，进入「${run.stages[run.stageIndex]?.title || '下一阶段'}」。` };
  }

  if (stage.kind === 'supervise') {
    const passOutcomes = ['pass', 'approve', '通过'];
    const failOutcomes = ['fail', 'reject', 'impeach', '弹劾', '不通过'];
    if (!passOutcomes.includes(outcome) && !failOutcomes.includes(outcome)) return fail('监察阶段需要 outcome="pass" 或 "fail"（弹劾）。', 'invalid_outcome', { directive: buildDirective(run) });
    const actor = currentPosition(run, stage)?.name || '御史台';
    const issues = Array.isArray(input.issues) ? input.issues.map(x => String(x).trim()).filter(Boolean) : [];
    let score = Number.isFinite(Number(input.score)) ? Math.max(1, Math.min(5, Math.round(Number(input.score)))) : null;
    run.round.supervise += 1;
    run.scratch.score = score;

    if (passOutcomes.includes(outcome)) {
      if (run.institutions.merit && score !== null && score <= 2) {
        emit(run, 'supervise.passed', `${actor}监察通过 · 考课下等`, `${summary || '产出基本达标'}；考课等第 ${score}/5，记罢免建议，提交御前裁决。`, 'gold', actor);
        emit(run, 'merit.low', '考课下等 · 罢免建议', `考课等第 ${score}/5，建议复核主官是否留任。`, 'gold', actor);
        run.escalation = { type: 'merit_low', message: `考课等第 ${score}/5（下等），须御批裁断。` };
      } else {
        emit(run, 'supervise.passed', `${actor}监察通过`, `${summary || '产出与诏令相符'}${score !== null ? `；考课等第 ${score}/5` : ''}`, 'jade', actor);
      }
      const cf = nextStageIndex(run, 'confirm');
      enterStage(run, cf !== -1 ? cf : run.stages.length);
      return { ok: true, run, directive: buildDirective(run), message: '监察通过，进入御批检查点。' };
    }

    const cleanIssues = issues.length ? issues : [summary || '监察认为产出未达标，需整改。'];
    emit(run, 'supervise.impeached', `${actor}弹劾 · 产出未通过`, cleanIssues.join('；'), 'red', actor);
    run.scratch.lastIssues = cleanIssues;
    if (run.round.rework < 1) {
      run.round.rework += 1;
      emit(run, 'rework.ordered', '责令整改 · 退回执行', `退回执行阶段，须逐条整改：${cleanIssues.map((x, i) => `${i + 1}. ${x}`).join('；')}`, 'gold', actor);
      const ex = findStageIndex(run, 'execute');
      enterStage(run, ex !== -1 ? ex : run.stageIndex);
      return { ok: true, run, directive: buildDirective(run), message: '弹劾成立，已退回执行阶段整改（一轮）。' };
    }
    run.escalation = { type: 'impeach_unresolved', message: `整改后监察仍未通过：${cleanIssues.join('；')}` };
    emit(run, 'supervise.escalated', '弹劾未决 · 提交御批', run.escalation.message, 'red', actor);
    const cf = nextStageIndex(run, 'confirm');
    enterStage(run, cf !== -1 ? cf : run.stages.length);
    return { ok: true, run, directive: buildDirective(run), message: '整改后仍未通过，已提交御批检查点，等待圣裁。' };
  }

  return fail('当前阶段不能通过 tianzhang_advance 推进。', 'invalid_stage', { directive: buildDirective(run) });
}

/* ------------------------------------------------------------
 * 御令（可在对话中由模型代传，也可在仪表盘点击）
 * ------------------------------------------------------------ */
const COMMAND_TYPES = ['approve', 'reject', 'pause', 'resume', 'cancel', 'reopen', 'appoint', 'rollback'];

export function issueCommand(state, input) {
  const run = state.runs?.find(r => r.id === input.runId);
  if (!run) return fail(`未找到运行：${input.runId}`, 'run_not_found');
  const type = String(input.type || '').trim().toLowerCase();
  if (!COMMAND_TYPES.includes(type)) return fail(`未知御令类型：${input.type}。可用：${COMMAND_TYPES.join(' / ')}`, 'unknown_command');
  const payload = (input.payload && typeof input.payload === 'object') ? input.payload : {};
  const key = String(input.idempotencyKey || '').trim() || `auto-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const existing = run.commands.find(c => c.idempotencyKey === key);
  if (existing) {
    return { ok: true, duplicate: true, status: existing.status, message: `幂等命中：御令 ${key} 已受理（${existing.status}），未重复生效。`, run, directive: buildDirective(run), command: existing };
  }
  run.counters.cmd += 1;
  const record = {
    id: `cmd-${String(run.counters.cmd).padStart(2, '0')}`, idempotencyKey: key, type, payload: clone(payload),
    status: 'received', requestedAt: nowIso(), appliedAt: null, checkpointId: null, result: null
  };
  run.commands.push(record);
  if (run.commands.length > 80) run.commands.splice(0, run.commands.length - 80);
  run.updatedAt = nowIso();

  const note = String(payload.note || payload.reason || payload.summary || '').trim();

  if (type === 'approve') {
    if (run.status === 'completed') return fail('本案已结案，无需再准奏。', 'completed', { run });
    if (run.status === 'cancelled') return fail('本案已罢朝，不能准奏；可用 reopen 重开。', 'cancelled', { run });
    if (run.status === 'awaiting_imperial') {
      record.status = 'applied'; record.appliedAt = nowIso(); record.checkpointId = run.checkpoints.at(-1)?.id || null; record.result = 'completed';
      applyImperialDecision(run, 'approve', note, record);
      pushCheckpoint(run); // 结案检查点
      return { ok: true, status: 'applied', message: '御批已准奏，本案结案。', run, directive: buildDirective(run), command: record };
    }
    // 运行中预先准奏：下一个御批检查点自动生效
    run.pending.push({ type: 'approve', note, commandId: record.id });
    record.status = 'pending';
    return { ok: true, status: 'pending', message: '御令已下，到达御批检查点后自动生效（当前尚未到检查点）。', run, directive: buildDirective(run), command: record };
  }

  if (type === 'reject') {
    if (run.status === 'completed') return fail('本案已成案；如需重审请先下 reopen 御令。', 'completed', { run });
    if (run.status === 'cancelled') return fail('本案已罢朝。', 'cancelled', { run });
    if (run.status === 'awaiting_imperial') {
      record.status = 'applied'; record.appliedAt = nowIso(); record.checkpointId = run.checkpoints.at(-1)?.id || null; record.result = 'reopened_draft';
      applyImperialDecision(run, 'reject', note, record);
      return { ok: true, status: 'applied', message: '御批已驳回，已退回起草阶段重拟。', run, directive: buildDirective(run), command: record };
    }
    run.pending.push({ type: 'reject', note, commandId: record.id });
    record.status = 'pending';
    return { ok: true, status: 'pending', message: '驳回御令已下，到达御批检查点后生效；当前运行继续。', run, directive: buildDirective(run), command: record };
  }

  if (type === 'pause') {
    if (['completed', 'cancelled', 'blocked'].includes(run.status)) return fail('当前状态不可暂停。', 'invalid_state', { run });
    if (run.status === 'paused') { record.status = 'applied'; record.appliedAt = nowIso(); return { ok: true, status: 'applied', message: '运行已在暂停中。', run, directive: buildDirective(run), command: record }; }
    run.pausedFrom = run.status;
    run.status = 'paused';
    record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'paused';
    emit(run, 'run.paused', '御令 · 暂停运行', note || '按御令暂停，收到「恢复」御令后从当前阶段继续。', 'gold', '皇帝');
    pushCheckpoint(run);
    return { ok: true, status: 'applied', message: '运行已暂停，等待恢复御令。', run, directive: buildDirective(run), command: record };
  }

  if (type === 'resume') {
    if (run.status !== 'paused') return fail('当前不在暂停状态，无需恢复。', 'invalid_state', { run });
    run.status = run.pausedFrom || 'running';
    run.pausedFrom = null;
    record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'resumed';
    emit(run, 'run.resumed', '御令 · 恢复运行', note || '从当前阶段继续。', 'jade', '皇帝');
    return { ok: true, status: 'applied', message: '已恢复运行，从当前阶段继续。', run, directive: buildDirective(run), command: record };
  }

  if (type === 'cancel') {
    if (['completed', 'cancelled'].includes(run.status)) return fail('当前状态不可罢朝。', 'invalid_state', { run });
    run.status = 'cancelled';
    record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'cancelled';
    emit(run, 'run.cancelled', '御令 · 罢朝', note || '按御令罢朝，本案终止。', 'red', '皇帝');
    pushCheckpoint(run);
    return { ok: true, status: 'applied', message: '本案已罢朝。', run, directive: buildDirective(run), command: record };
  }

  if (type === 'reopen') {
    if (!['completed', 'cancelled'].includes(run.status)) return fail('仅已成案或已罢朝的运行可以重开。', 'invalid_state', { run });
    run.status = 'running';
    run.escalation = null;
    run.completedAt = null;
    record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'reopened';
    run.scratch.objections.push({ round: run.round.review + 1, text: `重开事由：${note || '按御令重开此案，请复核前稿。'}`, source: 'imperial' });
    emit(run, 'run.reopened', '御令 · 重开此案', note || '回到起草阶段重新起草，事件历史保留。', 'gold', '皇帝');
    enterStage(run, draftIndexOf(run));
    return { ok: true, status: 'applied', message: '本案已重开，回到起草阶段。', run, directive: buildDirective(run), command: record };
  }

  if (type === 'appoint') {
    if (!run.institutions.appointment) return fail('「选官与任命」制度未启用，无法更换主官。', 'institution_disabled', { run });
    if (run.status === 'blocked') return fail('运行受阻，无法任命。', 'blocked', { run });
    const pid = String(payload.positionId || payload.position || '').trim();
    const p = run.positions.find(x => x.id === pid || x.name === pid);
    if (!p) return fail(`未找到职位：${pid}。可用职位：${run.positions.map(x => x.id + '（' + x.name + '）').join('、')}`, 'position_not_found', { run });
    const name = String(payload.name || payload.holder || payload.holderName || '').trim();
    if (!name) return fail('任命须提供新主官姓名（payload.name）。', 'missing_holder', { run });
    const prev = p.holder?.name || '';
    p.holder = {
      name,
      persona: String(payload.persona || '').trim() || '新任主官',
      trial: !!run.institutions.exam,
      appointedAt: nowIso()
    };
    record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'appointed';
    emit(run, 'appointment.changed', `御令 · 任命${p.name}主官`, `${prev || '空缺'} → ${name}（${p.holder.persona}）。职位与权力不变${p.holder.trial ? '；科举制启用，标为试任。' : '；即日到任。'}`, 'gold', '皇帝');
    pushCheckpoint(run);
    return { ok: true, status: 'applied', message: `已任命 ${name} 为${p.name}（${p.title}）。`, run, directive: buildDirective(run), command: record };
  }

  if (type === 'rollback') {
    const cpId = String(payload.checkpointId || payload.checkpoint || '').trim();
    const cp = run.checkpoints.find(c => c.id === cpId);
    if (!cp) return fail(`未找到检查点：${cpId || '（未指定）'}。可用：${run.checkpoints.map(c => c.id).join('、')}`, 'checkpoint_not_found', { run });
    if (!cp.snapshot) return fail('该检查点没有可回滚快照。', 'no_snapshot', { run });
    const snap = clone(cp.snapshot);
    run.stageIndex = snap.stageIndex;
    run.stageKind = snap.stageKind;
    run.status = snap.status === 'paused' ? 'paused' : (snap.status === 'awaiting_imperial' ? 'awaiting_imperial' : 'running');
    run.round = snap.round;
    run.scratch = snap.scratch;
    run.positions = snap.positions;
    run.escalation = snap.escalation || null;
    run.completedAt = null;
    record.status = 'applied'; record.appliedAt = nowIso(); record.result = 'rolled_back';
    emit(run, 'run.rolled_back', `回滚至检查点 ${cp.id}`, `状态恢复至「${cp.label}」（${cp.at}）；事件历史保留并追加此条。`, 'gold', '皇帝');
    return { ok: true, status: 'applied', message: `已回滚至 ${cp.id} · ${cp.label}。`, run, directive: buildDirective(run), command: record };
  }

  return fail('御令未处理。', 'unknown_command');
}

/* ------------------------------------------------------------
 * 遣使分办 · 真实子智能体
 * 工具层（lib/tools.js）通过宿主 ctx.subagents 派生子会话并回收结果后，
 * 交由这里做确定性的记账、事件追加与（全部办竣时）自动呈报推进。
 * ------------------------------------------------------------ */
const CLASSIFICATIONS = ['public', 'internal', 'confidential'];

export function applyDelegations(state, runId, results, opts = {}) {
  const run = state.runs?.find(r => r.id === runId);
  if (!run) return fail(`未找到运行：${runId}`, 'run_not_found');
  const stage = run.stages?.[run.stageIndex];
  if (run.status !== 'running' || run.stageKind !== 'execute' || !stage || stage.kind !== 'execute') {
    return fail(`当前状态（${STATUS_LABEL[run.status] || run.status} · ${stage?.title || '无阶段'}）不在执行阶段，不能遣使分办。`, 'invalid_stage', { run, directive: buildDirective(run) });
  }
  if (!Array.isArray(results) || !results.length) return fail('没有遣使结果可记账（results 为空）。', 'empty_results', { run, directive: buildDirective(run) });

  run.delegations = Array.isArray(run.delegations) ? run.delegations : [];
  const round = (run.round.execute || 0) + 1;
  const startNo = run.delegations.length;
  const records = results.map((r, i) => {
    const ok = r.status === 'completed';
    const rec = {
      id: `dlg-${String(startNo + i + 1).padStart(2, '0')}`,
      key: String(r.key || `item-${i + 1}`),
      round,
      dept: String(r.dept || '未定部'),
      task: String(r.task || ''),
      deliverable: String(r.deliverable || ''),
      label: String(r.label || ''),
      provider: String(r.provider || 'spawn'),
      subagentRunId: r.subagentRunId || null,
      status: ok ? 'completed' : 'failed',
      stopReason: r.stopReason || (ok ? 'completed' : 'error'),
      error: String(r.error || ''),
      diagnostic: String(r.diagnostic || ''),
      text: String(r.text || '').slice(0, 12000),
      durationMs: Math.max(0, Number(r.durationMs) || 0),
      at: nowIso()
    };
    run.delegations.push(rec);
    if (ok) {
      emit(run, 'delegate.completed', `子智能体办竣 · ${rec.dept}`,
        `${rec.label || rec.task}（${rec.provider}${rec.subagentRunId ? ' · ' + rec.subagentRunId : ''} · ${(rec.durationMs / 1000).toFixed(1)}s）— ${short(rec.text, 150) || '（空产出）'}`, 'jade', '遣使');
    } else {
      const why = rec.error ? `${rec.stopReason}：${rec.error}` : rec.diagnostic ? `${rec.stopReason}：${rec.diagnostic}` : rec.stopReason;
      emit(run, 'delegate.failed', `子智能体未竟 · ${rec.dept}`,
        `${rec.label || rec.task}（${rec.provider} · ${(rec.durationMs / 1000).toFixed(1)}s）— ${short(why, 160)}${rec.text ? `；部分产出：${short(rec.text, 100)}` : ''}`, 'red', '遣使');
    }
    return rec;
  });
  if (run.delegations.length > 120) run.delegations.splice(0, run.delegations.length - 120);

  // 本轮（round）已完成的分项（同 key 取最后一次）
  const done = new Map();
  for (const d of run.delegations) if (d.round === round && d.status === 'completed') done.set(d.key, d);
  const planKeys = (run.scratch.plan || []).map(p => p.id || '');
  const missing = planKeys.filter(k => k && !done.has(k));
  const allOk = records.every(r => r.status === 'completed');
  const coverage = missing.length === 0;

  if (allOk && coverage && opts.autoAdvance !== false) {
    const pieces = [...done.values()];
    const summary = `遣使分办 ${pieces.length} 项，真实子智能体并行办竣：` + pieces.map(d => `${d.dept}·${short(d.task, 16)} → ${short(d.text, 60) || '（空产出）'}`).join('；');
    const artifacts = pieces.map(d => ({ name: `${d.dept}·${short(d.task, 22)}`, path: '', note: short(d.text, 240) }));
    const advance = advanceRun(state, {
      runId, outcome: 'execute', summary, artifacts,
      ...(CLASSIFICATIONS.includes(String(opts.classification || '').toLowerCase()) ? { classification: String(opts.classification).toLowerCase() } : {})
    });
    const directive = advance.directive || buildDirective(run);
    if (advance.ok) {
      return {
        ok: true, run, advanced: true, allOk: true, coverage, delegations: records, directive,
        message: `遣使 ${records.length} 项全部办竣（子智能体 ${new Set(records.map(r => r.subagentRunId).filter(Boolean)).size || records.length} 路），产出已记账并呈报，进入「${run.stages[run.stageIndex]?.title || '下一阶段'}」。`
      };
    }
    return { ...advance, advanced: false, allOk: true, coverage, delegations: records };
  }

  const okCount = records.filter(r => r.status === 'completed').length;
  const failCount = records.length - okCount;
  const parts = [`遣使分办 ${records.length} 项：办竣 ${okCount}，未竟 ${failCount}。`];
  if (failCount) {
    const failedItems = records.filter(r => r.status === 'failed').map(r => `${r.dept}·${short(r.task, 24)}`);
    parts.push(`未竟：${failedItems.join('；')}。已办竣的产出已入卷；可只对未竟分项再次调用 tianzhang_dispatch（items 只传未竟项）重试。`);
  }
  if (!failCount && coverage && opts.autoAdvance === false) parts.push('autoAdvance 已关闭：产出已记账但未呈报，可再次调用 tianzhang_dispatch 或 tianzhang_advance（outcome="execute"）呈报。');
  if (!coverage && failCount === 0) {
    const pending = planKeys.filter(k => k && !done.has(k));
    parts.push(`本轮尚缺分项：${pending.join('、')}；补齐后自动呈报（或手动 tianzhang_advance）。`);
  }
  return { ok: true, run, advanced: false, allOk, coverage, delegations: records, directive: buildDirective(run), message: parts.join('') };
}

/* ------------------------------------------------------------
 * 视图与导出
 * ------------------------------------------------------------ */
export function maskIfConfidential(run, text) {
  if (run.institutions?.grading && run.scratch?.classification === 'confidential' && text) return '（机密 · 御览摘要已隐去正文）';
  return text || '';
}

export function runSummary(run, { mask = true } = {}) {
  const stage = run.stages?.[run.stageIndex] || null;
  const total = run.stages?.length || 0;
  const cp = run.checkpoints?.length || 0;
  const doneSteps = ['supervise', 'confirm', 'done'].includes(run.stageKind) ? run.stageIndex + 1 : run.stageIndex;
  const progress = run.status === 'completed' ? 100 : run.status === 'cancelled' ? Math.round((doneSteps / Math.max(total, 1)) * 100) : Math.round(((Math.max(run.stageIndex, 0) + (run.status === 'awaiting_imperial' ? 0.8 : 0.35)) / Math.max(total, 1)) * 100);
  const confidential = !!(run.institutions?.grading && run.scratch?.classification === 'confidential');
  const resultText = run.result?.summary || run.scratch?.summary || '';
  return {
    id: run.id, title: run.title, systemName: run.systemName, systemId: run.systemId, templateId: run.templateId,
    templateName: run.templateName, status: run.status, statusLabel: STATUS_LABEL[run.status] || run.status,
    defaultScope: run.defaultScope || 'explicit', sessionId: run.sessionId || null,
    mode: run.mode, missing: run.missing, affected: run.affected, degradation: run.degradation,
    stageKind: run.stageKind, stageTitle: stage ? stage.title : (run.status === 'completed' ? '已结案' : '—'),
    stageIndex: run.stageIndex, stagesCount: total, stageLabel: stage ? `${KIND_LABEL[stage.kind] || stage.kind}` : '',
    progress: Math.max(0, Math.min(100, progress)),
    checkpoints: cp, eventCount: run.events?.length || 0,
    createdAt: run.createdAt, updatedAt: run.updatedAt, completedAt: run.completedAt || null,
    objective: run.task?.objective || '', summary: (mask && confidential) ? maskIfConfidential(run, resultText) : resultText,
    classification: run.scratch?.classification || 'internal', confidential,
    score: run.scratch?.score ?? null, blockedReason: run.blockedReason || null,
    escalation: run.escalation || null, pendingCommands: (run.pending || []).length,
    awaitingImperial: run.status === 'awaiting_imperial',
    delegations: (run.delegations || []).length,
    subagentRuns: (run.delegations || []).filter(d => d.subagentRunId).length
  };
}

export function runDetail(run) {
  const summary = runSummary(run);
  const stage = run.stages?.[run.stageIndex] || null;
  return {
    ...summary,
    task: run.task, stages: clone(run.stages), depts: clone(run.depts || []), relations: clone(run.relations || []),
    positions: clone(run.positions.map(p => ({ id: p.id, name: p.name, title: p.title, duty: p.duty, powerIds: p.powerIds, powers: p.powerIds.map(x => POWERS[x] || x), holder: p.holder }))),
    institutions: clone(run.institutions), issues: clone(run.issues || []),
    events: clone(run.events), commands: clone(run.commands), pending: clone(run.pending || []),
    checkpoints: clone(run.checkpoints.map(c => ({ id: c.id, index: c.index, at: c.at, stageIndex: c.stageIndex, stageKind: c.stageKind, label: c.label }))),
    scratch: clone(run.scratch), round: clone(run.round),
    escalation: run.escalation ? clone(run.escalation) : null,
    result: run.result ? clone(run.result) : null,
    merits: clone(run.merits || {}),
    delegations: clone(run.delegations || []),
    directive: buildDirective(run),
    currentPosition: stage ? (run.positions.find(p => p.id === stage.positionId)?.name || null) : null,
    currentStageTitle: stage ? stage.title : null
  };
}

/* 导出为 JSONL（事件逐行；机密运行隐去正文，只留类型与元数据）。 */
export function exportRunJsonl(run) {
  const conf = !!(run.institutions?.grading && run.scratch?.classification === 'confidential');
  const lines = [];
  lines.push(JSON.stringify({ type: 'run.meta', runId: run.id, title: run.title, system: run.systemName, template: run.templateName, mode: run.mode, status: run.status, task: conf ? '（机密）' : run.task, institutions: run.institutions, createdAt: run.createdAt, exportedAt: nowIso() }));
  for (const e of run.events) {
    lines.push(JSON.stringify({ ...e, detail: conf ? '（机密 · 已隐去）' : e.detail }));
  }
  for (const c of run.commands) {
    lines.push(JSON.stringify({ type: 'command', ...c, payload: conf ? { masked: true } : c.payload }));
  }
  for (const d of (run.delegations || [])) {
    lines.push(JSON.stringify({ type: 'delegation', ...d, text: conf ? '（机密 · 已隐去）' : d.text }));
  }
  lines.push(JSON.stringify({ type: 'run.result', ...(run.result ? { ...run.result, summary: conf ? '（机密）' : run.result.summary, artifacts: conf ? [] : run.result.artifacts } : { status: run.status }) }));
  return lines.join('\n') + '\n';
}

export { INSTITUTION_MAP, INSTITUTIONS };
