import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultState } from '../lib/store.js';
import { defaultInstitutions } from '../lib/domain.js';
import { createRun, advanceRun, applyDelegations, runDetail, exportRunJsonl, buildDirective } from '../lib/engine.js';
import { describeSubagents, buildSubtaskPrompt, dispatchSubtasks } from '../lib/delegate.js';
import { stateView } from '../lib/service.js';

function freshState(instOverrides = {}) {
  const s = defaultState();
  s.settings.institutions = { ...defaultInstitutions(), ...instOverrides };
  return s;
}

/* 推进到执行阶段：起草（分三项）→ 复核通过 */
function runAtExecute(state, extra = {}) {
  const run = createRun(state, { task: '为新品发布准备三份材料：市场数据、品牌文案、发布物料', deliverable: '数据表 + 文案稿 + 物料清单', constraints: ['不得夸大性能', '引用须有出处'], ...extra });
  state.runs.push(run);
  let r = advanceRun(state, {
    runId: run.id, outcome: 'draft', summary: '以实测数据立主张，分三路承办',
    plan: [
      { dept: '户部', task: '整理市场数据', deliverable: '数据表' },
      { dept: '礼部', task: '撰写品牌文案', deliverable: '文案稿' },
      { dept: '工部', task: '制作发布物料', deliverable: '物料清单' }
    ]
  });
  assert.equal(r.ok, true, r.message);
  r = advanceRun(state, { runId: run.id, outcome: 'approve', summary: '框架完整，准予付执行' });
  assert.equal(r.ok, true, r.message);
  assert.equal(run.stageKind, 'execute');
  return run;
}

function fakeSubagents({ failDepts = [], crashDepts = [], startErrorDepts = [], providers = ['spawn', 'fork'] } = {}) {
  const started = [];
  const disposed = [];
  let seq = 0;
  const svc = {
    list: () => providers,
    getProvider: name => (providers.includes(name) ? { name, inheritsParentContext: name === 'fork', capabilities: { persona: true, toolFilter: true, depthLimit: true, agentOptions: true, outputSchema: true } } : undefined),
    async start(name, request) {
      const dept = (request.label.match(/^天章·([^：]+)：/) || [])[1] || '未知部';
      const id = `sub-${++seq}`;
      started.push({ id, name, label: request.label, promptText: request.prompt[0].text, hasParent: !!request.parent });
      if (startErrorDepts.includes(dept)) throw new Error(`provider refused ${dept}`);
      return {
        id,
        result: (async () => {
          await new Promise(r => setTimeout(r, 5));
          if (crashDepts.includes(dept)) throw new Error('child crashed');
          if (failDepts.includes(dept)) return { stopReason: 'max-tokens', output: [{ type: 'text', text: `${dept} 写到一半被截断` }] };
          return { stopReason: 'completed', output: [{ type: 'text', text: `【${dept}】交付：${request.label} 已完成，结论与依据齐备。` }] };
        })(),
        dispose: () => { disposed.push(id); }
      };
    }
  };
  return { svc, started, disposed };
}

test('describeSubagents：无服务时如实报告不可用，有提供方时列出名称与能力', () => {
  assert.equal(describeSubagents(undefined).available, false);
  const fakeCtx = { get: n => n === 'subagents' ? fakeSubagents().svc : undefined };
  const info = describeSubagents(fakeCtx);
  assert.equal(info.available, true);
  assert.deepEqual(info.providerNames, ['spawn', 'fork']);
  assert.equal(info.providers[0].inheritsParentContext, false);
  assert.equal(info.providers[1].inheritsParentContext, true);
  assert.equal(info.providers[0].capabilities.persona, true);
});

test('buildSubtaskPrompt：自包含（任务、约束、分项、验收、禁止干涉及天章状态）', () => {
  const state = freshState();
  const run = runAtExecute(state);
  const text = buildSubtaskPrompt(run, run.scratch.plan[1], 1, 3);
  assert.match(text, /独立子会话/);
  assert.match(text, /撰写品牌文案/);
  assert.match(text, /第 2\/3 项/);
  assert.match(text, /验收标准：文案稿/);
  assert.match(text, /不得夸大性能；引用须有出处/);
  assert.match(text, /不要调用任何 tianzhang_\* 工具/);
  assert.match(text, /其余分项由其他子智能体并行承办/);
});

test('dispatchSubtasks：并行启动真实 start(provider,{label,prompt,parent})，回收输出并逐个 dispose', async () => {
  const state = freshState();
  const run = runAtExecute(state);
  const fake = fakeSubagents();
  const parent = { id: 'agent-parent' };
  const results = await dispatchSubtasks({ subagents: fake.svc, run, parent });
  assert.equal(results.length, 3);
  assert.equal(fake.started.length, 3);
  assert.ok(fake.started.every(s => s.name === 'spawn' && s.hasParent));
  assert.deepEqual(fake.disposed.sort(), ['sub-1', 'sub-2', 'sub-3']);
  assert.ok(results.every(r => r.status === 'completed' && r.subagentRunId && r.text.includes('交付')));
  assert.deepEqual(results.map(r => r.dept), ['户部', '礼部', '工部']);
  // 并发：三路几乎同时派发，而不是串行
  const total = results.reduce((n, r) => n + r.durationMs, 0);
  assert.ok(total < 300, `三路应并行，累计耗时异常：${total}ms`);
});

test('dispatchSubtasks：缺少父会话 / 提供方未注册 / 指定 provider 时报错明确', async () => {
  const state = freshState();
  const run = runAtExecute(state);
  const fake = fakeSubagents();
  await assert.rejects(() => dispatchSubtasks({ subagents: fake.svc, run, parent: null }), /父 Agent 句柄/);
  await assert.rejects(() => dispatchSubtasks({ subagents: fake.svc, run, parent: {}, provider: 'acp' }), /未注册.*spawn、fork/);
  await assert.rejects(() => dispatchSubtasks({ subagents: null, run, parent: {} }), /subagent 服务/);
  const results = await dispatchSubtasks({ subagents: fake.svc, run, parent: {}, provider: 'fork' });
  assert.ok(fake.started.every(s => s.name === 'fork'));
  assert.equal(results.length, 3);
});

test('applyDelegations：全部办竣 → 记账事件、自动呈报并进入监察', async () => {
  const state = freshState();
  const run = runAtExecute(state);
  const results = await dispatchSubtasks({ subagents: fakeSubagents().svc, run, parent: {} });
  const out = applyDelegations(state, run.id, results, { autoAdvance: true });
  assert.equal(out.ok, true);
  assert.equal(out.advanced, true);
  assert.equal(run.stageKind, 'supervise');
  assert.equal(run.delegations.length, 3);
  assert.equal(run.events.filter(e => e.type === 'delegate.completed').length, 3);
  assert.ok(run.events.some(e => e.type === 'execute.submitted' && /遣使分办 3 项/.test(e.detail)));
  assert.ok(run.scratch.artifacts.length === 3);
  assert.match(run.scratch.artifacts[0].name, /^户部·/);
  const d = runDetail(run);
  assert.equal(d.delegations.length, 3);
  assert.equal(d.delegations[0].subagentRunId, 'sub-1');
  // 导出包含真实子会话 id
  const jsonl = exportRunJsonl(run);
  assert.match(jsonl, /"type":"delegation"/);
  assert.match(jsonl, /sub-1/);
});

test('applyDelegations：部分未竟仍记账不推进，重试未竟项补齐后自动呈报', async () => {
  const state = freshState();
  const run = runAtExecute(state);
  const fake = fakeSubagents({ failDepts: ['礼部'], crashDepts: ['工部'], startErrorDepts: [] });
  const first = await dispatchSubtasks({ subagents: fake.svc, run, parent: {} });
  const out1 = applyDelegations(state, run.id, first, { autoAdvance: true });
  assert.equal(out1.ok, true);
  assert.equal(out1.advanced, false);
  assert.equal(out1.allOk, false);
  assert.equal(run.stageKind, 'execute');
  assert.equal(run.delegations.length, 3);
  assert.equal(run.events.filter(e => e.type === 'delegate.completed').length, 1);
  assert.equal(run.events.filter(e => e.type === 'delegate.failed').length, 2);
  assert.match(out1.message, /办竣 1，未竟 2/);
  assert.match(out1.message, /items 只传未竟项/);

  // 只重试未竟的两项
  const retryItems = run.scratch.plan.filter(p => p.dept !== '户部');
  const fake2 = fakeSubagents();
  const second = await dispatchSubtasks({ subagents: fake2.svc, run, parent: {}, items: retryItems });
  assert.equal(fake2.started.length, 2);
  const out2 = applyDelegations(state, run.id, second, { autoAdvance: true });
  assert.equal(out2.ok, true);
  assert.equal(out2.advanced, true);
  assert.equal(run.stageKind, 'supervise');
  assert.equal(run.delegations.length, 5);
  // 自动呈报只收齐本轮全部三项（按 key 取最后一次）
  assert.equal(run.scratch.artifacts.length, 3);
  assert.deepEqual(run.scratch.artifacts.map(a => a.name.split('·')[0]), ['户部', '礼部', '工部']);
});

test('applyDelegations：非执行阶段拒绝；autoAdvance=false 仅记账不推进', async () => {
  const state = freshState();
  const run = runAtExecute(state);
  const fake = fakeSubagents();
  const results = await dispatchSubtasks({ subagents: fake.svc, run, parent: {} });
  const manual = applyDelegations(state, run.id, results, { autoAdvance: false });
  assert.equal(manual.ok, true);
  assert.equal(manual.advanced, false);
  assert.equal(run.stageKind, 'execute');
  assert.equal(run.delegations.length, 3);
  assert.match(manual.message, /autoAdvance 已关闭/);
  const state2 = freshState();
  const r2 = createRun(state2, { task: '起草中' });
  state2.runs.push(r2);
  const no = applyDelegations(state2, r2.id, [{ status: 'completed', text: 'x', key: 'item-1' }]);
  assert.equal(no.ok, false);
  assert.equal(no.code, 'invalid_stage');
});

test('stateView：传入宿主子智能体探测结果时，仪表盘适配器如实显示提供方', () => {
  const state = freshState();
  const info = describeSubagents({ get: n => n === 'subagents' ? fakeSubagents().svc : undefined });
  const view = stateView(state, { subagents: info });
  assert.equal(view.adapter.subagents.available, true);
  assert.deepEqual(view.adapter.subagents.providerNames, ['spawn', 'fork']);
  assert.equal(view.adapter.capabilities.parallelAgents, true);
  const off = stateView(state, { subagents: describeSubagents(undefined) });
  assert.equal(off.adapter.subagents.available, false);
  assert.equal(off.adapter.capabilities.parallelAgents, false);
  // 未传 extras 时保持旧行为（兼容既有调用与测试）
  assert.equal(stateView(state).adapter.capabilities.parallelAgents, true);
});

test('buildDirective：执行阶段指令同时给出遣使（真实子智能体）与自行承办两条路径', () => {
  const state = freshState();
  const run = runAtExecute(state);
  const text = buildDirective(run).text;
  assert.match(text, /tianzhang_dispatch/);
  assert.match(text, /真实子智能体/);
  assert.match(text, /tianzhang_advance/);
});
