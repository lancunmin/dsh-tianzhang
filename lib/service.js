/* 天章 · 视图聚合：把 state 汇总成工具与仪表盘共用的目录、统计与系统管理操作。 */

import {
  TEMPLATES, templateSummary, institutionCatalog, INSTITUTIONS, RUNTIME, CAP_LABEL,
  LEDGER, LEDGER_COLS, negotiate, createCustomSystem, resolveSystem, POWERS,
  getTemplate, defaultTemplateFor, defaultTargetFor
} from './domain.js';
import { runSummary, runDetail, exportRunJsonl } from './engine.js';

export function statsOf(state) {
  const runs = state.runs || [];
  const by = { running: 0, awaiting_imperial: 0, paused: 0, completed: 0, cancelled: 0, blocked: 0 };
  for (const r of runs) by[r.status] = (by[r.status] || 0) + 1;
  const events = runs.reduce((n, r) => n + (r.events?.length || 0), 0);
  return {
    total: runs.length, active: (by.running || 0) + (by.awaiting_imperial || 0) + (by.paused || 0),
    completed: by.completed || 0, awaiting: by.awaiting_imperial || 0, blocked: by.blocked || 0,
    events, systems: Object.keys(state.systems || {}).length,
    institutionsEnabled: INSTITUTIONS.filter(i => state.settings.institutions?.[i.id]).length,
    by
  };
}

export function stateView(state, extras = {}, sessionId = null) {
  const enabled = state.settings.institutions || {};
  const neg = negotiate(enabled);
  const now = new Date().toISOString();
  const sid = sessionId ? String(sessionId) : null;
  const override = sid ? state.settings.sessionTemplates?.[sid] : null;
  const effective = defaultTemplateFor(state, sid);
  const subagents = extras.subagents || { available: false, providers: [], providerNames: [], reason: '未探测宿主 subagent 服务' };
  const capabilities = { ...RUNTIME.capabilities };
  if (extras.subagents) capabilities.parallelAgents = !!subagents.available;
  const customSystems = Object.values(state.systems || {});
  const systemById = Object.fromEntries(customSystems.map(s => [s.id, s]));
  const systems = customSystems.map(s => {
    const r = resolveSystem(state, { systemId: s.id });
    return {
      id: s.id, name: s.name, baseTemplate: s.baseTemplate, version: s.version,
      note: s.note || '', createdAt: s.createdAt, updatedAt: s.updatedAt,
      holderOverrides: s.holderOverrides || [], powerOverrides: s.powerOverrides || [],
      removePositionIds: s.removePositionIds || [], extraPositions: s.extraPositions || [],
      positionOverrides: s.positionOverrides || [],
      relations: s.relations, depts: s.depts,
      stageOverrides: s.stageOverrides || {}, institutionOverrides: s.institutionOverrides || {},
      positions: r.positions.map(p => ({
        id: p.id, name: p.name, title: p.title, duty: p.duty, holder: p.holder,
        powerIds: p.powerIds, x: p.x, y: p.y, central: !!p.central, extra: !!p.extra
      })),
      stages: r.stages.map(st => ({ kind: st.kind, title: st.title, positionId: st.positionId })),
      relationsResolved: r.relations, deptsResolved: r.depts,
      issues: r.issues, blocked: r.blocked,
      selected: state.settings.defaultSystemId === s.id,
      sessionSelected: !!sid && override?.systemId === s.id
    };
  });
  const sessionTemplate = override?.templateId ? getTemplate(override.templateId) : null;
  const sessionSystem = override?.systemId ? systemById[override.systemId] : null;
  const globalSystem = state.settings.defaultSystemId ? systemById[state.settings.defaultSystemId] : null;
  const effectiveName = effective.systemId
    ? (systemById[effective.systemId]?.name || effective.systemId)
    : (getTemplate(effective.templateId)?.name || effective.templateId);
  const runs = (state.runs || []).map(r => runSummary(r)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return {
    now,
    settings: {
      defaultTemplate: state.settings.defaultTemplate, motion: state.settings.motion,
      institutions: { ...state.settings.institutions },
      defaultSystemId: state.settings.defaultSystemId || null,
      globalSystemName: globalSystem?.name || null,
      sessionTemplateCount: Object.keys(state.settings.sessionTemplates || {}).length
    },
    session: sid ? {
      id: sid,
      templateId: sessionTemplate ? sessionTemplate.id : null,
      systemId: sessionSystem ? sessionSystem.id : null,
      systemName: sessionSystem?.name || null,
      effectiveTemplate: effective.templateId,
      effectiveSystem: effective.systemId || null,
      effectiveName,
      scope: effective.scope
    } : null,
    templates: TEMPLATES.map(templateSummary).map(t => ({
      ...t,
      selected: !state.settings.defaultSystemId && t.id === state.settings.defaultTemplate,
      sessionSelected: !!sid && !override?.systemId && t.id === override?.templateId
    })),
    institutions: institutionCatalog().map(i => ({ ...i, enabled: !!enabled[i.id] })),
    systems, runs, stats: statsOf(state),
    adapter: {
      id: RUNTIME.id, label: RUNTIME.label, subtitle: RUNTIME.subtitle,
      capabilities, capLabels: CAP_LABEL,
      mode: neg.mode, missing: neg.missing, affected: neg.affectedInstitutionIds, explanation: neg.explanation,
      missingLabels: neg.missing.map(c => CAP_LABEL[c] || c),
      affectedNames: neg.affectedInstitutionIds.map(id => INSTITUTIONS.find(i => i.id === id)?.name || id),
      subagents
    },
    ledger: { cols: LEDGER_COLS, rows: LEDGER },
    powers: POWERS
  };
}

/* 宿主原生右侧栏的轻量快照：只返回架构与任务进度，不携带事件长文。 */
export function sidebarView(state, extras = {}, sessionId = null) {
  const sid = sessionId ? String(sessionId) : null;
  const resolved = resolveSystem(state, { sessionId: sid });
  const ordered = (state.runs || []).slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const own = sid ? ordered.filter(r => r.sessionId === sid) : [];
  const current = own[0] || ordered.find(r => ['running', 'awaiting_imperial', 'paused'].includes(r.status)) || ordered[0] || null;
  const detail = current ? runDetail(current) : null;
  const positions = detail ? detail.positions : resolved.positions.map(p => ({
    id: p.id, name: p.name, title: p.title, duty: p.duty, powerIds: p.powerIds, holder: p.holder
  }));
  const stages = detail ? detail.stages : resolved.stages;
  const relations = detail ? detail.relations : resolved.relations;
  const depts = detail ? detail.depts : resolved.depts;
  const activeIds = new Set(detail && detail.status !== 'completed'
    ? stages.slice(detail.stageIndex).filter(s => s.positionId).map(s => s.positionId)
    : []);
  const currentStage = detail ? stages[detail.stageIndex] || null : null;
  const doneIds = new Set(detail ? stages.slice(0, detail.stageIndex).map(s => s.positionId).filter(Boolean) : []);
  const roster = positions.map(p => ({
    id: p.id, name: p.name, title: p.title, duty: p.duty, holder: p.holder,
    state: detail?.status === 'completed' ? 'done' : activeIds.has(p.id) ? 'active' : doneIds.has(p.id) ? 'done' : 'idle'
  }));
  const byId = new Map(roster.map(p => [p.id, p]));
  const children = new Map(roster.map(p => [p.id, []]));
  const incoming = new Set();
  for (const edge of relations || []) {
    if (!Array.isArray(edge) || edge.length !== 2 || !byId.has(edge[0]) || !byId.has(edge[1]) || edge[0] === edge[1]) continue;
    children.get(edge[0]).push(byId.get(edge[1]));
    incoming.add(edge[1]);
  }
  const roots = roster.filter(p => p.id === 'emperor' || !incoming.has(p.id));
  const attached = new Set();
  const tree = [];
  const queue = roots.slice();
  while (queue.length) {
    const node = queue.shift();
    if (!node || attached.has(node.id)) continue;
    attached.add(node.id);
    const item = { ...node, children: [] };
    tree.push(item);
    for (const child of children.get(node.id) || []) {
      if (!attached.has(child.id)) {
        const holder = { ...child, children: [] };
        item.children.push(holder);
        attached.add(child.id);
        queue.push(holder);
      }
    }
  }
  for (const p of roster) if (!attached.has(p.id)) tree.push({ ...p, children: [] });

  const delegations = detail?.delegations || [];
  const latestByKey = new Map();
  for (const d of delegations) latestByKey.set(d.key || d.task, d);
  const plan = detail?.scratch?.plan || [];
  const tasks = (plan.length ? plan.map((p, i) => ({ id: p.id || `item-${i + 1}`, dept: p.dept || '未定部', task: p.task || '未命名分项', deliverable: p.deliverable || '' })) : delegations.map(d => ({
    id: d.key || d.id, dept: d.dept || '未定部', task: d.label || d.task, deliverable: ''
  }))).map(t => {
    const d = latestByKey.get(t.id) || latestByKey.get(t.task);
    return { ...t, status: d?.status || 'pending', detail: d?.subagentRunId || d?.provider || (d ? '子智能体' : '等待遣使') };
  });
  const completed = tasks.filter(t => t.status === 'completed').length;
  const failed = tasks.filter(t => t.status === 'failed').length;
  const subagents = extras.subagents || { available: false, providers: [], providerNames: [], reason: '未探测宿主 subagent 服务' };
  return {
    now: new Date().toISOString(), sessionId: sid,
    system: {
      id: resolved.systemId || resolved.template.id, name: resolved.systemName, templateName: resolved.template.name,
      version: resolved.systemVersion || 1, scope: resolved.defaultScope, blocked: resolved.blocked,
      positions: roster, tree, relations, depts,
      stages: stages.map((s, i) => ({
        kind: s.kind, title: s.title, positionId: s.positionId,
        state: detail?.status === 'completed' || i < (detail?.stageIndex ?? 0) ? 'done' : detail && i === detail.stageIndex ? 'active' : 'idle'
      }))
    },
    run: detail ? {
      id: detail.id, sessionId: detail.sessionId || null, title: detail.title, objective: detail.task?.objective || '', status: detail.status,
      statusLabel: detail.statusLabel, stageIndex: detail.stageIndex, stageTitle: detail.stageTitle,
      currentPosition: detail.currentPosition, currentStageTitle: detail.currentStageTitle,
      progress: detail.progress, updatedAt: detail.updatedAt, summary: detail.summary || '',
      eventCount: detail.eventCount, awaitingImperial: detail.awaitingImperial
    } : null,
    tasks,
    counts: {
      positions: roster.length, active: roster.filter(p => p.state === 'active').length,
      subagents: delegations.length, completed, failed,
      progress: detail?.progress || 0
    },
    currentStage: currentStage ? { kind: currentStage.kind, title: currentStage.title, positionId: currentStage.positionId } : null,
    adapter: { subagents }
  };
}

export function catalogView(state, extras = {}, sessionId = null) {
  const sid = sessionId ? String(sessionId) : null;
  const override = sid ? state.settings.sessionTemplates?.[sid] : null;
  const effective = defaultTemplateFor(state, sid);
  const target = defaultTargetFor(state, sid);
  const systems = Object.values(state.systems || {}).map(s => {
    const r = resolveSystem(state, { systemId: s.id });
    return {
      id: s.id, name: s.name, baseTemplate: s.baseTemplate, version: s.version,
      note: s.note || '', institutionOverrides: s.institutionOverrides, updatedAt: s.updatedAt,
      positions: r.positions.map(p => ({ id: p.id, name: p.name, title: p.title, holder: p.holder })),
      stages: r.stages.map(st => ({ kind: st.kind, title: st.title })),
      issues: r.issues, blocked: r.blocked,
      selected: state.settings.defaultSystemId === s.id,
      sessionSelected: !!sid && override?.systemId === s.id
    };
  });
  const globalSystem = state.settings.defaultSystemId ? state.systems?.[state.settings.defaultSystemId] : null;
  const sessionSystem = override?.systemId ? state.systems?.[override.systemId] : null;
  return {
    templates: TEMPLATES.map(templateSummary).map(t => ({
      ...t,
      powers: Object.fromEntries(Object.entries(POWERS)),
      selected: !state.settings.defaultSystemId && t.id === state.settings.defaultTemplate,
      sessionSelected: !!sid && !override?.systemId && t.id === override?.templateId
    })),
    institutions: institutionCatalog().map(i => ({ ...i, enabled: !!state.settings.institutions?.[i.id] })),
    systems,
    defaultTemplate: state.settings.defaultTemplate,
    defaultSystemId: state.settings.defaultSystemId || null,
    defaultTarget: target,
    session: sid ? {
      id: sid,
      templateId: override?.templateId || null,
      systemId: override?.systemId || null,
      systemName: sessionSystem?.name || null,
      effectiveTemplate: effective.templateId,
      effectiveSystem: effective.systemId || null,
      scope: effective.scope
    } : null,
    adapter: {
      label: RUNTIME.label,
      mode: negotiate(state.settings.institutions).mode,
      missing: negotiate(state.settings.institutions).missing,
      missingLabels: negotiate(state.settings.institutions).missing.map(c => CAP_LABEL[c] || c)
    },
    subagents: extras.subagents || null,
    commandTypes: ['approve', 'reject', 'pause', 'resume', 'cancel', 'reopen', 'appoint', 'rollback']
  };
}

/* 设置默认目标：模板或自定义制度，scope='global' 改全局默认；scope='session' 只改当前对话（需 sessionId）。 */
export function setDefaultTarget(state, { templateId, systemId, scope = 'global', sessionId = null } = {}) {
  let name, target;
  if (systemId) {
    const sys = state.systems?.[String(systemId)];
    if (!sys) return { ok: false, error: `未找到自定义制度：${systemId}` };
    name = sys.name; target = { systemId: sys.id };
  } else {
    const t = getTemplate(String(templateId || ''));
    if (!t) return { ok: false, error: `未知模板：${templateId || '（未指定）'}` };
    name = t.name; target = { templateId: t.id };
  }
  const label = systemId ? `自定义制度「${name}」` : `模板「${name}」`;
  if (scope === 'session') {
    if (!sessionId) return { ok: false, error: '仅当前对话应用需要会话标识：请在 DSH 对话中打开，或直接对 Agent 说「只在这个对话用某某制度」。' };
    state.settings.sessionTemplates ||= {};
    state.settings.sessionTemplates[String(sessionId)] = { ...target, updatedAt: new Date().toISOString() };
    return { ok: true, scope: 'session', ...target, name, message: `当前对话已单独设为${label}；其他对话仍用全局默认。` };
  }
  if (systemId) {
    state.settings.defaultSystemId = target.systemId;
  } else {
    state.settings.defaultSystemId = null;
    state.settings.defaultTemplate = target.templateId;
  }
  return { ok: true, scope: 'global', ...target, name, message: `全局默认制度已设为${label}，所有未单独设置的对话生效。` };
}

export function setDefaultTemplate(state, opts = {}) {
  return setDefaultTarget(state, opts);
}

export function clearSessionTemplate(state, sessionId) {
  if (!sessionId) return { ok: false, error: '缺少会话标识' };
  const sid = String(sessionId);
  const had = state.settings.sessionTemplates?.[sid];
  if (had) delete state.settings.sessionTemplates[sid];
  const globalSys = state.settings.defaultSystemId ? state.systems?.[state.settings.defaultSystemId] : null;
  const globalName = globalSys ? globalSys.name : (getTemplate(state.settings.defaultTemplate)?.name || state.settings.defaultTemplate);
  return { ok: true, removed: !!had, message: had ? `已恢复跟随全局默认（${globalName}）。` : `当前对话本就跟随全局默认（${globalName}）。` };
}

export function saveSystemFromInput(state, input) {
  const action = String(input.action || 'create').trim().toLowerCase();
  if (action === 'list') {
    return { ok: true, systems: catalogView(state).systems };
  }
  if (action === 'remove') {
    const id = String(input.systemId || '').trim();
    if (!state.systems[id]) return { ok: false, error: `未找到制度版本：${id || '（未指定）'}` };
    const removed = state.systems[id];
    delete state.systems[id];
    if (state.settings.defaultSystemId === id) state.settings.defaultSystemId = null;
    for (const [sid, ov] of Object.entries(state.settings.sessionTemplates || {})) {
      if (ov?.systemId === id) delete state.settings.sessionTemplates[sid];
    }
    return { ok: true, removed: { id, name: removed.name }, message: `已删除自定义制度「${removed.name}」（${id}）。` };
  }
  if (action === 'update') {
    const id = String(input.systemId || '').trim();
    const prev = state.systems[id];
    if (!prev) return { ok: false, error: `未找到制度版本：${id || '（未指定）'}` };
    const next = createCustomSystem({ ...prev, ...pickSystemInput(input), id }, state.settings);
    next.version = (prev.version || 1) + 1;
    next.createdAt = prev.createdAt;
    next.updatedAt = new Date().toISOString();
    state.systems[id] = next;
    const resolved = resolveSystem(state, { systemId: id });
    return { ok: true, system: next, resolved: summarizeResolved(resolved), message: `制度「${next.name}」已更新至 v${next.version}。` };
  }
  if (action !== 'create') return { ok: false, error: `未知操作：${action}（可用：create / update / list / remove）` };

  if (!input.baseTemplate) return { ok: false, error: `创建自定义制度需要 baseTemplate（${TEMPLATES.map(t => t.id).join(' / ')} 之一）` };
  const sys = createCustomSystem(pickSystemInput(input), state.settings);
  state.systems[sys.id] = sys;
  const resolved = resolveSystem(state, { systemId: sys.id });
  return { ok: true, system: sys, resolved: summarizeResolved(resolved), message: `已保存自定义制度「${sys.name}」v1${resolved.blocked ? '（校验：存在阻塞级问题，仍可保存，运行时将进入受阻状态并说明原因）' : ''}。` };
}

/* 只挑出「调用方明确给了」的字段，更新时缺省字段沿用旧值。 */
function pickSystemInput(input) {
  const keys = ['name', 'baseTemplate', 'note', 'holderOverrides', 'powerOverrides', 'removePositionIds', 'positionOverrides', 'extraPositions', 'relations', 'depts', 'stageOverrides', 'institutionOverrides'];
  const out = {};
  for (const k of keys) if (input[k] !== undefined) out[k] = input[k];
  return out;
}

function summarizeResolved(r) {
  return {
    id: r.systemId, name: r.systemName, version: r.systemVersion, baseTemplate: r.template.id,
    blocked: r.blocked, blockReason: r.blockReason || '',
    positions: r.positions.map(p => ({
      id: p.id, name: p.name, title: p.title, duty: p.duty, holder: p.holder, powerIds: p.powerIds,
      x: p.x, y: p.y, central: !!p.central, extra: !!p.extra
    })),
    stages: r.stages.map(s => ({ kind: s.kind, title: s.title, focus: s.focus, positionId: s.positionId })),
    relations: r.relations, depts: r.depts,
    issues: r.issues,
    institutions: r.institutions
  };
}

/* 预览草稿制度：不落盘，返回解析后的职位/阶段/关系/部门与校验结果。 */
export function previewSystemFromInput(state, input) {
  const src = input && typeof input.system === 'object' && input.system ? input.system : (input || {});
  const baseTemplate = src.baseTemplate || state.settings.defaultTemplate || TEMPLATES[0].id;
  if (!getTemplate(baseTemplate)) return { ok: false, error: `未知的底本模板：${baseTemplate}` };
  const name = String(src.name || '').trim() || '未命名制度';
  const sys = createCustomSystem({ ...src, name, baseTemplate, id: '__preview__' }, state.settings);
  const temp = { ...state, systems: { ...(state.systems || {}), __preview__: sys } };
  const r = resolveSystem(temp, { systemId: '__preview__' });
  return { ok: true, system: { ...sys, id: null }, resolved: summarizeResolved(r) };
}

function systemDesign(s) {
  return {
    id: s.id, name: s.name, baseTemplate: s.baseTemplate, version: s.version, note: s.note || '',
    holderOverrides: s.holderOverrides || [], powerOverrides: s.powerOverrides || [],
    removePositionIds: s.removePositionIds || [], extraPositions: s.extraPositions || [],
    positionOverrides: s.positionOverrides || [], relations: s.relations, depts: s.depts,
    stageOverrides: s.stageOverrides || {}, institutionOverrides: s.institutionOverrides || {}
  };
}

/* 可移植的单套制度导出文件（导入时按 schemaVersion 校验）。 */
export function exportSystemPayload(state, id) {
  const s = state.systems?.[id];
  if (!s) return { ok: false, error: `未找到自定义制度：${id}` };
  return {
    ok: true,
    payload: {
      kind: 'tianzhang.system', schemaVersion: 1,
      exportedAt: new Date().toISOString(), generator: '天章 · DSH 插件',
      system: systemDesign(s)
    }
  };
}

export function exportAllSystemsPayload(state) {
  return {
    kind: 'tianzhang.systems', schemaVersion: 1,
    exportedAt: new Date().toISOString(), generator: '天章 · DSH 插件',
    systems: Object.values(state.systems || {}).map(systemDesign)
  };
}

/* 导入：接受单套导出文件、制度数组、全部导出包，或裸的制度对象。
 * overwrite=true 时若同 id 已存在则覆盖并升版本；否则生成新 id，重名自动加「（导入）」。 */
export function importSystemsPayload(state, payload, opts = {}) {
  const overwrite = !!opts.overwrite;
  let incoming = [];
  if (Array.isArray(payload)) incoming = payload;
  else if (payload && payload.kind === 'tianzhang.systems' && Array.isArray(payload.systems)) incoming = payload.systems;
  else if (payload && payload.kind === 'tianzhang.system' && payload.system) incoming = [payload.system];
  else if (payload && payload.system && typeof payload.system === 'object') incoming = [payload.system];
  else if (payload && typeof payload === 'object' && payload.baseTemplate) incoming = [payload];
  if (!incoming.length) return { ok: false, error: '无法识别的制度文件：需要天章导出的 JSON（包含 baseTemplate 与 name）。' };
  const saved = [];
  for (const raw of incoming.slice(0, 50)) {
    if (!raw || typeof raw !== 'object') continue;
    const baseTemplate = String(raw.baseTemplate || '');
    if (!getTemplate(baseTemplate)) return { ok: false, error: `制度「${raw.name || '未命名'}」的底本模板不存在：${baseTemplate || '（空）'}` };
    const srcId = raw.id ? String(raw.id) : '';
    const existing = srcId && state.systems?.[srcId] ? state.systems[srcId] : null;
    if (existing && overwrite) {
      const next = createCustomSystem({ ...existing, ...raw, id: srcId, name: raw.name || existing.name }, state.settings);
      next.version = (existing.version || 1) + 1;
      next.createdAt = existing.createdAt;
      next.updatedAt = new Date().toISOString();
      state.systems[srcId] = next;
      saved.push({ system: next, updated: true });
      continue;
    }
    let name = String(raw.name || '').trim() || '导入的制度';
    if (Object.values(state.systems || {}).some(s => s.name === name)) name = `${name}（导入）`;
    const sys = createCustomSystem({ ...raw, name, id: undefined }, state.settings);
    state.systems[sys.id] = sys;
    saved.push({ system: sys, updated: false });
  }
  if (!saved.length) return { ok: false, error: '制度文件里没有可导入的制度。' };
  const first = saved[0].system;
  const resolved = summarizeResolved(resolveSystem(state, { systemId: first.id }));
  const message = saved.length === 1
    ? `已导入自定义制度「${first.name}」v${first.version}${resolved.blocked ? '（校验存在阻塞级问题，仍可保存）' : ''}。`
    : `已导入 ${saved.length} 套自定义制度。`;
  return {
    ok: true,
    systems: saved.map(x => ({ id: x.system.id, name: x.system.name, version: x.system.version, updated: x.updated })),
    system: first, resolved, message
  };
}

export function findRun(state, runId) {
  return (state.runs || []).find(r => r.id === runId) || null;
}

export function detailView(run) {
  // 避免循环依赖，动态导入没有必要；engine 的 runDetail 在调用方传 run。
  return run;
}

export { exportRunJsonl };
