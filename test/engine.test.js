import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEMPLATES, INSTITUTIONS, negotiate, defaultInstitutions, resolveSystem } from '../lib/domain.js';
import { createRun, advanceRun, issueCommand, buildDirective, runDetail, runSummary, exportRunJsonl } from '../lib/engine.js';
import { Store, defaultState, setInstitution } from '../lib/store.js';
import { stateView, saveSystemFromInput, setDefaultTemplate, clearSessionTemplate, previewSystemFromInput, exportSystemPayload, exportAllSystemsPayload, importSystemsPayload } from '../lib/service.js';

function freshState(instOverrides = {}) {
  const s = defaultState();
  s.settings.institutions = { ...defaultInstitutions(), ...instOverrides };
  return s;
}

function addRun(state, input = {}) {
  const run = createRun(state, { task: '为新品写一份发布方案', ...input });
  state.runs.push(run);
  return run;
}

/* 走完：起草 → 复核通过 → 执行 → 监察通过 */
function driveToConfirm(state, run, opts = {}) {
  let r = advanceRun(state, {
    runId: run.id, outcome: 'draft', summary: '以年轻化叙事为主张，分三路推进',
    plan: [
      { dept: '户部', task: '整理市场数据', deliverable: '数据表' },
      { dept: '礼部', task: '撰写品牌文案', deliverable: '文案稿' },
      { dept: '工部', task: '制作发布物料', deliverable: '可验收物料' }
    ]
  });
  assert.equal(r.ok, true, r.message);
  r = advanceRun(state, { runId: run.id, outcome: 'approve', summary: '框架完整，准予付执行' });
  assert.equal(r.ok, true, r.message);
  r = advanceRun(state, {
    runId: run.id, outcome: 'execute', summary: '三项产出已交付',
    artifacts: [{ name: '数据表', path: 'out/data.csv' }, { name: '方案稿', note: '三章十二节' }],
    classification: opts.classification
  });
  assert.equal(r.ok, true, r.message);
  if (opts.superviseOutcome === 'fail') {
    return advanceRun(state, { runId: run.id, outcome: 'fail', summary: '部分未达标', issues: ['缺引用来源', '未覆盖目标用户'] });
  }
  return advanceRun(state, { runId: run.id, outcome: 'pass', summary: '产出与诏令一致', score: opts.score ?? 4, issues: [] });
}

test('六套内置模板与八项制度齐备', () => {
  assert.equal(TEMPLATES.length, 6);
  assert.equal(INSTITUTIONS.length, 8);
  for (const t of TEMPLATES) {
    const r = resolveSystem(defaultState(), { templateId: t.id });
    assert.equal(r.blocked, false, t.id);
    assert.ok(r.stages.some(s => s.kind === 'draft'));
    assert.ok(r.stages.some(s => s.kind === 'confirm'));
    assert.ok(r.stages.some(s => s.kind === 'review'));
    assert.ok(r.stages.some(s => s.kind === 'supervise'));
  }
});

test('能力协商：监察与复核因缺少工具硬拦截而降级，且不影响运行', () => {
  const neg = negotiate(defaultInstitutions());
  assert.equal(neg.mode, 'degraded');
  assert.deepEqual(neg.missing, ['hardToolInterception']);
  assert.deepEqual(neg.affectedInstitutionIds, ['supervise']);
  assert.match(neg.explanation, /工具硬拦截/);
  assert.match(neg.explanation, /监察与复核/);

  const state = freshState({ supervise: false });
  const run = addRun(state);
  // 监察制度关闭 → 协商不再要求硬拦截 → 完整模式
  assert.equal(run.mode, 'full');
  assert.equal(run.stages.some(s => s.kind === 'supervise'), false);
});

test('三省六部主流程：自动御准成案，记功并写事件', () => {
  const state = freshState();
  const run = addRun(state);
  assert.equal(run.status, 'running');
  assert.equal(run.mode, 'degraded');
  const r = driveToConfirm(state, run);
  assert.equal(r.ok, true, r.message);
  assert.equal(run.status, 'completed');
  assert.equal(run.stageKind, 'done');
  assert.equal(run.result.via, 'auto');
  assert.equal(run.result.score, 4);
  assert.equal(run.events[0].type, 'run.created');
  assert.ok(run.events.some(e => e.type === 'runtime.degraded'));
  assert.ok(run.events.some(e => e.type === 'imperial.auto_approved'));
  assert.ok(run.checkpoints.length >= 4);
  // 奖励与晋升：中书、门下、尚书、御史都记功一次
  assert.equal(Object.keys(run.merits).length, 4);
  assert.equal(Object.values(run.merits).every(m => m.count === 1), true);
  // 成案后不能再推进
  const again = advanceRun(state, { runId: run.id, outcome: 'draft', summary: 'x' });
  assert.equal(again.ok, false);
  assert.equal(again.code, 'completed');
});

test('朝议制：封驳退回起草并附意见清单，下一稿必须携带意见', () => {
  const state = freshState();
  const run = addRun(state);
  advanceRun(state, { runId: run.id, outcome: 'draft', summary: '首稿', plan: [{ dept: '户部', task: '数据', deliverable: '表' }] });
  const rej = advanceRun(state, { runId: run.id, outcome: 'reject', feedback: '缺少近三年用户访谈来源' });
  assert.equal(rej.ok, true);
  assert.equal(run.stageKind, 'draft');
  assert.equal(run.status, 'running');
  assert.equal(run.scratch.objections.length, 1);
  assert.match(run.scratch.objections[0].text, /封驳/);
  const dir = buildDirective(run);
  assert.match(dir.text, /缺少近三年用户访谈来源/);
  assert.equal(dir.stage, 'draft');
  // 再次提交进入复核
  advanceRun(state, { runId: run.id, outcome: 'draft', summary: '补证后二稿', plan: [{ dept: '户部', task: '数据+访谈', deliverable: '表与引用' }] });
  assert.equal(run.stageKind, 'review');
  assert.equal(run.round.draft, 2);
});

test('朝议制关闭：复核意见只记录、不阻断', () => {
  const state = freshState({ council: false });
  const run = addRun(state);
  advanceRun(state, { runId: run.id, outcome: 'draft', summary: '首稿' });
  const r = advanceRun(state, { runId: run.id, outcome: 'reject', feedback: '可以更好' });
  assert.equal(r.ok, true);
  assert.equal(run.stageKind, 'execute');
  assert.ok(run.events.some(e => e.type === 'review.noted'));
  assert.equal(run.round.review, 0);
});

test('监察：首次弹劾退回执行整改，再次不通过则上达御批', () => {
  const state = freshState();
  const run = addRun(state);
  let r = driveToConfirm(state, run, { superviseOutcome: 'fail' });
  assert.equal(r.ok, true, r.message);
  assert.equal(run.stageKind, 'execute');
  assert.equal(run.round.rework, 1);
  assert.deepEqual(run.scratch.lastIssues, ['缺引用来源', '未覆盖目标用户']);
  // 整改后执行
  advanceRun(state, { runId: run.id, outcome: 'execute', summary: '已补引用与用户覆盖', artifacts: [{ name: '整改说明' }] });
  // 第二次监察通过 → 御批检查点（自动化）→ 成案
  r = advanceRun(state, { runId: run.id, outcome: 'pass', summary: '整改到位', score: 4 });
  assert.equal(run.status, 'completed');
  assert.equal(run.result.rounds.rework, 1);

  // 另一案：第二次仍不通过 → 上达御批
  const run2 = addRun(state);
  driveToConfirm(state, run2, { superviseOutcome: 'fail' });
  advanceRun(state, { runId: run2.id, outcome: 'execute', summary: '二改', artifacts: [{ name: '二改' }] });
  r = advanceRun(state, { runId: run2.id, outcome: 'fail', summary: '仍缺证据', issues: ['证据不足'] });
  assert.equal(r.ok, true);
  assert.equal(run2.status, 'awaiting_imperial');
  assert.equal(run2.escalation.type, 'impeach_unresolved');
  const blocked = advanceRun(state, { runId: run2.id, outcome: 'pass', summary: 'x' });
  assert.equal(blocked.code, 'awaiting_imperial');
});

test('自动化关闭：每案停在御批检查点，准奏 / 驳回（可幂等）', () => {
  const state = freshState({ auto: false });
  const run = addRun(state);
  let r = driveToConfirm(state, run);
  assert.equal(run.status, 'awaiting_imperial');
  assert.match(buildDirective(run).text, /御批待决/);
  const idem = 'imperial-001';
  r = issueCommand(state, { runId: run.id, type: 'approve', idempotencyKey: idem });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'applied');
  assert.equal(run.status, 'completed');
  const dup = issueCommand(state, { runId: run.id, type: 'approve', idempotencyKey: idem });
  assert.equal(dup.duplicate, true);
  assert.equal(run.events.filter(e => e.type === 'imperial.approved').length, 1);

  // 驳回答回起草，且携带御批理由
  const run2 = addRun(state);
  driveToConfirm(state, run2);
  assert.equal(run2.status, 'awaiting_imperial');
  r = issueCommand(state, { runId: run2.id, type: 'reject', payload: { reason: '论据不足，重新调研' } });
  assert.equal(r.ok, true);
  assert.equal(run2.status, 'running');
  assert.equal(run2.stageKind, 'draft');
  assert.match(run2.scratch.objections.at(-1).text, /论据不足/);
});

test('运行中预下准奏：在御批检查点自动生效', () => {
  const state = freshState({ auto: false });
  const run = addRun(state);
  advanceRun(state, { runId: run.id, outcome: 'draft', summary: 'x' });
  const early = issueCommand(state, { runId: run.id, type: 'approve' });
  assert.equal(early.ok, true);
  assert.equal(early.status, 'pending');
  assert.equal(run.pending.length, 1);
  advanceRun(state, { runId: run.id, outcome: 'approve', summary: '过' });
  advanceRun(state, { runId: run.id, outcome: 'execute', summary: '完', artifacts: [{ name: 'a' }] });
  advanceRun(state, { runId: run.id, outcome: 'pass', summary: '好', score: 5 });
  assert.equal(run.status, 'completed');
  assert.ok(run.events.some(e => e.type === 'command.applied'));
});

test('暂停 / 恢复 / 罢朝 / 重开', () => {
  const state = freshState();
  const run = addRun(state);
  advanceRun(state, { runId: run.id, outcome: 'draft', summary: 'x' });
  let r = issueCommand(state, { runId: run.id, type: 'pause', payload: { note: '待查' } });
  assert.equal(run.status, 'paused');
  const denied = advanceRun(state, { runId: run.id, outcome: 'approve', summary: 'y' });
  assert.equal(denied.code, 'paused');
  r = issueCommand(state, { runId: run.id, type: 'resume' });
  assert.equal(run.status, 'running');
  r = issueCommand(state, { runId: run.id, type: 'cancel' });
  assert.equal(run.status, 'cancelled');
  r = issueCommand(state, { runId: run.id, type: 'reopen', payload: { note: '再议一次' } });
  assert.equal(run.status, 'running');
  assert.equal(run.stageKind, 'draft');
  assert.equal(run.events.filter(e => e.type === 'run.reopened').length, 1);
});

test('回滚：恢复检查点快照，事件历史保留', () => {
  const state = freshState();
  const run = addRun(state);
  advanceRun(state, { runId: run.id, outcome: 'draft', summary: '初稿', plan: [{ dept: '户部', task: '数据', deliverable: '表' }] });
  const draftCp = run.checkpoints[0]; // 草诏提交后的检查点（位于复核阶段入口）
  const before = run.events.length;
  advanceRun(state, { runId: run.id, outcome: 'approve', summary: '过了' });
  assert.equal(run.stageKind, 'execute');
  const r = issueCommand(state, { runId: run.id, type: 'rollback', payload: { checkpointId: draftCp.id } });
  assert.equal(r.ok, true);
  assert.equal(run.stageKind, 'review');
  assert.equal(run.round.review, 0);
  assert.equal(run.scratch.plan.length, 1);
  assert.ok(run.events.length > before);
  assert.equal(run.events.at(-1).type, 'run.rolled_back');
});

test('任命主官：保留职位与权力，科举制下试任转正', () => {
  const state = freshState({ exam: true });
  const run = addRun(state);
  const before = run.positions.find(p => p.id === 'zhongshu');
  const r = issueCommand(state, { runId: run.id, type: 'appoint', payload: { positionId: 'zhongshu', name: '苏轼', persona: '旷达通变' } });
  assert.equal(r.ok, true, r.message);
  const after = run.positions.find(p => p.id === 'zhongshu');
  assert.equal(after.name, before.name);
  assert.deepEqual(after.powerIds, before.powerIds);
  assert.equal(after.holder.name, '苏轼');
  assert.equal(after.holder.trial, true);
  assert.ok(run.events.some(e => e.type === 'appointment.changed'));
  driveToConfirm(state, run);
  assert.equal(run.status, 'completed');
  assert.equal(after.holder.trial, false);
  assert.ok(run.events.some(e => e.type === 'promotion.granted'));

  // 制度关闭时拒绝任命
  const state2 = freshState({ appointment: false });
  const run2 = addRun(state2);
  const denied = issueCommand(state2, { runId: run2.id, type: 'appoint', payload: { positionId: 'zhongshu', name: '苏轼' } });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'institution_disabled');
});

test('考课下等触发御批，即使开启了自动化', () => {
  const state = freshState();
  const run = addRun(state);
  const r = driveToConfirm(state, run, { score: 2 });
  assert.equal(r.ok, true);
  assert.equal(run.status, 'awaiting_imperial');
  assert.equal(run.escalation.type, 'merit_low');
  assert.ok(run.events.some(e => e.type === 'merit.low'));
});

test('信息分级：机密成案在摘要与导出中打码', () => {
  const state = freshState({ grading: true });
  const run = addRun(state);
  const r = driveToConfirm(state, run, { classification: 'confidential' });
  assert.equal(r.ok, true);
  assert.equal(run.status, 'completed');
  assert.equal(run.result.classification, 'confidential');
  const sum = runSummary(run);
  assert.equal(sum.confidential, true);
  assert.match(sum.summary, /机密/);
  const jsonl = exportRunJsonl(run);
  assert.match(jsonl, /机密/);
  assert.doesNotMatch(jsonl, /三项产出已交付/);
  // 非机密不受影响
  const run2 = addRun(state);
  driveToConfirm(state, run2, { classification: 'public' });
  assert.equal(runSummary(run2).confidential, false);
  assert.match(runSummary(run2).summary, /三项产出已交付/);
});

test('自定义制度：无拆分权职位可保存，但运行受阻并给出恢复动作', () => {
  const state = freshState();
  const saved = saveSystemFromInput(state, {
    action: 'create', name: '虚君之制', baseTemplate: 'san-sheng-liu-bu',
    powerOverrides: [{ positionId: 'zhongshu', remove: ['DECOMPOSE_TASK', 'DRAFT'] }]
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.resolved.blocked, true);
  const run = addRun(state, { systemId: saved.system.id });
  assert.equal(run.status, 'blocked');
  assert.match(run.blockedReason, /拆分任务/);
  const dir = buildDirective(run);
  assert.match(dir.text, /受阻/);
  assert.match(dir.text, /恢复/);
  const adv = advanceRun(state, { runId: run.id, outcome: 'draft', summary: 'x' });
  assert.equal(adv.ok, false);
  assert.equal(adv.code, 'blocked');

  // 补回权力、加入新职位与制度覆盖后可运行
  const ok = saveSystemFromInput(state, {
    action: 'create', name: '中书独断', baseTemplate: 'san-sheng-liu-bu',
    holderOverrides: [{ positionId: 'zhongshu', name: '苏轼', persona: '通变' }],
    extraPositions: [{ name: '翰林院', duty: '润色文稿', powerIds: ['EXECUTE'], holderName: '欧阳修' }],
    institutionOverrides: { auto: false },
    powerOverrides: [{ positionId: 'menxia', add: ['SUPERVISE'] }]
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.resolved.blocked, false);
  const run2 = addRun(state, { systemId: ok.system.id });
  assert.equal(run2.status, 'running');
  assert.equal(run2.institutions.auto, false);
  assert.equal(run2.positions.find(p => p.id === 'zhongshu').holder.name, '苏轼');
  assert.ok(run2.positions.some(p => p.name === '翰林院'));
  // 自定义制度版本更新
  const upd = saveSystemFromInput(state, { action: 'update', systemId: ok.system.id, name: '中书独断 v2', baseTemplate: 'san-sheng-liu-bu' });
  assert.equal(upd.ok, true);
  assert.equal(upd.system.version, 2);
});

test('三公九卿与二府三司模板都能走通', () => {
  for (const tpl of ['san-gong-jiu-qing', 'er-fu-san-si']) {
    const state = freshState();
    const run = addRun(state, { templateId: tpl });
    assert.equal(run.status, 'running', tpl);
    const r = driveToConfirm(state, run);
    assert.equal(r.ok, true, `${tpl}: ${r.message}`);
    assert.equal(run.status, 'completed', tpl);
    assert.equal(run.result.via, 'auto');
  }
});

test('Store：持久化自定义制度、制度开关、损坏文件恢复与视图统计', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-store-'));
  const store = new Store(path.join(dir, 'state.json'));
  const state = store.read();
  setInstitution(state, 'grading', true);
  const saved = saveSystemFromInput(state, { action: 'create', name: '试验之制', baseTemplate: 'er-fu-san-si' });
  assert.equal(saved.ok, true);
  state.runs.push(createRun(state, { task: '测试持久化' }));
  store.write(state);

  const view = stateView(store.read());
  assert.equal(view.settings.institutions.grading, true);
  assert.equal(view.systems.length, 1);
  assert.equal(view.runs.length, 1);
  assert.equal(view.stats.total, 1);
  assert.equal(view.stats.active, 1);
  assert.equal(view.adapter.mode, 'degraded');
  assert.equal(view.ledger.rows.length, 10);
  assert.equal(view.institutions.find(i => i.id === 'grading').enabled, true);
  assert.equal(view.templates.find(t => t.id === 'san-sheng-liu-bu').selected, true);

  // 损坏文件不抛错，备份现场
  fs.writeFileSync(path.join(dir, 'state.json'), '{broken', 'utf8');
  const recovered = store.read();
  assert.equal(recovered.runs.length, 0);
  assert.ok(fs.readdirSync(dir).some(f => f.includes('.corrupt-')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('runDetail 包含可视化需要的阶段、职位、事件与指令', () => {
  const state = freshState();
  const run = addRun(state);
  advanceRun(state, { runId: run.id, outcome: 'draft', summary: '主张', plan: [{ dept: '工部', task: '做东西', deliverable: '可用物' }] });
  const d = runDetail(run);
  assert.equal(d.stageKind, 'review');
  assert.equal(d.stages.length, 5);
  assert.ok(d.positions.find(p => p.id === 'menxia').powers.some(x => x.includes('封驳')));
  assert.equal(d.events.at(-1).type, 'stage.entered');
  assert.match(d.directive.text, /已启用制度/);
});

test('史实守卫：六套模板的朝代、主官与权力归属符合官制', () => {
  const byId = Object.fromEntries(TEMPLATES.map(t => [t.id, t]));

  // 唐三省六部：中书令·张九龄、侍中·魏征、尚书左仆射·房玄龄（尚书令虚置）、御史大夫·颜真卿；封驳在门下省。
  const tang = byId['san-sheng-liu-bu'];
  assert.match(tang.era, /唐/);
  const tpos = Object.fromEntries(tang.positions.map(p => [p.id, p]));
  assert.deepEqual([tpos.zhongshu.title, tpos.zhongshu.holder.name], ['中书令', '张九龄']);
  assert.deepEqual([tpos.menxia.title, tpos.menxia.holder.name], ['侍中', '魏征']);
  assert.deepEqual([tpos.shangshu.title, tpos.shangshu.holder.name], ['尚书左仆射', '房玄龄']);
  assert.equal(tpos.yushi.holder.name, '颜真卿');
  assert.ok(!tang.positions.some(p => p.title === '尚书令'));
  assert.ok(tpos.menxia.powerIds.includes('VETO'));
  assert.ok(!tpos.yushi.powerIds.includes('VETO'));
  assert.ok(!tang.relations.some(([a, b]) => a === 'shangshu' && b === 'yushi'));

  // 西汉三公九卿：丞相·萧何、太尉·周勃、御史大夫·晁错、廷尉·张释之、大司农·桑弘羊、少府·阳城延。
  const han = byId['san-gong-jiu-qing'];
  assert.match(han.era, /西汉/);
  const hpos = Object.fromEntries(han.positions.map(p => [p.id, p]));
  assert.deepEqual(['chancellor', 'taiwei', 'yushi', 'tingwei', 'zhili', 'shaofu'].map(id => hpos[id].holder.name), ['萧何', '周勃', '晁错', '张释之', '桑弘羊', '阳城延']);
  assert.equal(hpos.zhili.name, '大司农');
  assert.ok(!han.positions.some(p => ['鲁班', '韩信', '狄仁杰', '包拯'].includes(p.holder.name)));
  assert.match(han.stages.find(s => s.kind === 'execute').title, /公卿/);

  // 北宋二府三司：封驳在门下省给事中（王岩叟），谏院（欧阳修）不再拥有 VETO；二府与三司主官用其确曾任者。
  const song = byId['er-fu-san-si'];
  assert.match(song.era, /北宋/);
  const spos = Object.fromEntries(song.positions.map(p => [p.id, p]));
  assert.equal(song.stages.find(s => s.kind === 'review').positionId, 'jishizhong');
  assert.deepEqual([spos.jishizhong.name, spos.jishizhong.title, spos.jishizhong.holder.name], ['门下省', '给事中', '王岩叟']);
  assert.ok(spos.jishizhong.powerIds.includes('VETO'));
  assert.ok(!spos.jianyuan.powerIds.includes('VETO'));
  assert.deepEqual([spos.jianyuan.title, spos.jianyuan.holder.name], ['知谏院', '欧阳修']);
  assert.deepEqual([spos.zhongshu.title, spos.zhongshu.holder.name], ['同平章事', '王安石']);
  assert.deepEqual([spos.shumi.title, spos.shumi.holder.name], ['枢密使', '韩琦']);
  assert.deepEqual([spos.sansi.title, spos.sansi.holder.name], ['三司使', '沈括']);
  assert.deepEqual([spos.yushitai.title, spos.yushitai.holder.name], ['御史中丞', '包拯']);

  // 元代一省制：废三省，中书省总政务；右丞相脱脱、知枢密院事伯颜、御史大夫玉昔帖木儿、帝师八思巴领宣政院。
  const yuan = byId['yuan-yi-sheng'];
  assert.match(yuan.era, /元/);
  const ypos = Object.fromEntries(yuan.positions.map(p => [p.id, p]));
  assert.deepEqual([ypos.zhongshu.name, ypos.zhongshu.title, ypos.zhongshu.holder.name], ['中书省', '右丞相', '脱脱']);
  assert.deepEqual([ypos.shumi.name, ypos.shumi.title, ypos.shumi.holder.name], ['枢密院', '知枢密院事', '伯颜']);
  assert.deepEqual([ypos.yushi.name, ypos.yushi.title, ypos.yushi.holder.name], ['御史台', '御史大夫', '玉昔帖木儿']);
  assert.deepEqual([ypos.xuanzheng.name, ypos.xuanzheng.title, ypos.xuanzheng.holder.name], ['宣政院', '帝师', '八思巴']);
  assert.ok(!yuan.positions.some(p => /门下省|尚书省/.test(p.name)));
  assert.equal(yuan.stages.find(s => s.kind === 'review').positionId, 'yushi');
  assert.ok(ypos.yushi.powerIds.includes('VETO'));

  // 明代内阁制：不设丞相；内阁首辅张居正票拟，六科给事中杨涟掌封驳，都察院右都御史海瑞监察。
  const ming = byId['ming-neige'];
  assert.match(ming.era, /明/);
  const mpos = Object.fromEntries(ming.positions.map(p => [p.id, p]));
  assert.ok(!ming.positions.some(p => p.name === '丞相' || p.title === '丞相'));
  assert.deepEqual([mpos.neige.name, mpos.neige.title, mpos.neige.holder.name], ['内阁', '首辅', '张居正']);
  assert.deepEqual([mpos.liuke.name, mpos.liuke.title, mpos.liuke.holder.name], ['六科', '兵科给事中', '杨涟']);
  assert.ok(mpos.liuke.powerIds.includes('VETO'));
  assert.deepEqual([mpos.ducha.name, mpos.ducha.title, mpos.ducha.holder.name], ['都察院', '右都御史', '海瑞']);
  assert.deepEqual([mpos.libu.title, mpos.libu.holder.name], ['吏部尚书', '王国光']);
  assert.deepEqual([mpos.bingbu.title, mpos.bingbu.holder.name], ['兵部尚书', '于谦']);
  assert.deepEqual([mpos.sili.title, mpos.sili.holder.name], ['秉笔太监', '冯保']);
  assert.equal(ming.stages.find(s => s.kind === 'review').positionId, 'liuke');

  // 清代军机处：军机大臣张廷玉承旨，东阁大学士刘统勋，左都御史刘墉监察，理藩院尚书松筠；不单设六科。
  const qing = byId['qing-junji'];
  assert.match(qing.era, /清/);
  const qpos = Object.fromEntries(qing.positions.map(p => [p.id, p]));
  assert.deepEqual([qpos.junjichu.name, qpos.junjichu.title, qpos.junjichu.holder.name], ['军机处', '军机大臣', '张廷玉']);
  assert.deepEqual([qpos.neige.name, qpos.neige.title, qpos.neige.holder.name], ['内阁', '东阁大学士', '刘统勋']);
  assert.deepEqual([qpos.ducha.name, qpos.ducha.title, qpos.ducha.holder.name], ['都察院', '左都御史', '刘墉']);
  assert.deepEqual([qpos.lifanyuan.name, qpos.lifanyuan.title, qpos.lifanyuan.holder.name], ['理藩院', '尚书', '松筠']);
  assert.ok(!qing.positions.some(p => p.name === '六科'));
  assert.equal(qing.stages.find(s => s.kind === 'draft').positionId, 'junjichu');
});

test('复核被否措辞按制度区分：三公九卿、元、清为「驳议」，唐三省、宋、明为「封驳」', () => {
  for (const [tpl, word] of [['san-gong-jiu-qing', '驳议'], ['san-sheng-liu-bu', '封驳'], ['yuan-yi-sheng', '驳议'], ['ming-neige', '封驳'], ['qing-junji', '驳议']]) {
    const state = freshState();
    const run = addRun(state, { templateId: tpl });
    advanceRun(state, { runId: run.id, outcome: 'draft', summary: '主张', plan: [{ dept: '工部', task: '做东西', deliverable: '可用物' }] });
    const r = advanceRun(state, { runId: run.id, outcome: 'reject', feedback: '依据不足，退回补证' });
    assert.equal(r.ok, true, tpl);
    const ev = run.events.find(e => e.type === 'review.rejected');
    assert.match(ev.title, new RegExp(word), tpl);
    assert.doesNotMatch(ev.title, word === '驳议' ? /封驳/ : /驳议/);
  }
});

test('默认模板作用域：全局默认与当前对话指定互不干扰，显式 templateId 优先', () => {
  const state = freshState();
  // 全局默认设为二府三司
  let r = setDefaultTemplate(state, { templateId: 'er-fu-san-si', scope: 'global' });
  assert.equal(r.ok, true);
  assert.equal(state.settings.defaultTemplate, 'er-fu-san-si');
  // 仅会话 A 指定明代内阁
  r = setDefaultTemplate(state, { templateId: 'ming-neige', scope: 'session', sessionId: 'sess-A' });
  assert.equal(r.ok, true);
  assert.equal(state.settings.sessionTemplates['sess-A'].templateId, 'ming-neige');
  // 没有会话 id 时不能设置会话级
  r = setDefaultTemplate(state, { templateId: 'ming-neige', scope: 'session', sessionId: null });
  assert.equal(r.ok, false);

  const runA = addRun(state, { task: '会话 A 的任务', sessionId: 'sess-A' });
  assert.equal(runA.templateId, 'ming-neige');
  assert.equal(runA.defaultScope, 'session');
  const runB = addRun(state, { task: '会话 B 的任务', sessionId: 'sess-B' });
  assert.equal(runB.templateId, 'er-fu-san-si');
  assert.equal(runB.defaultScope, 'global');
  const runNone = addRun(state, { task: '无会话任务' });
  assert.equal(runNone.templateId, 'er-fu-san-si');
  const runExplicit = addRun(state, { task: '显式指定', templateId: 'qing-junji', sessionId: 'sess-A' });
  assert.equal(runExplicit.templateId, 'qing-junji');
  assert.equal(runExplicit.defaultScope, 'explicit');

  const viewA = stateView(state, {}, 'sess-A');
  assert.equal(viewA.session.templateId, 'ming-neige');
  assert.equal(viewA.session.effectiveTemplate, 'ming-neige');
  assert.equal(viewA.templates.find(t => t.id === 'ming-neige').sessionSelected, true);
  assert.equal(viewA.templates.find(t => t.id === 'er-fu-san-si').selected, true);
  const viewB = stateView(state, {}, 'sess-B');
  assert.equal(viewB.session.templateId, null);
  assert.equal(viewB.session.effectiveTemplate, 'er-fu-san-si');

  // 清除会话指定后跟随全局
  r = clearSessionTemplate(state, 'sess-A');
  assert.equal(r.ok, true);
  assert.equal(state.settings.sessionTemplates['sess-A'], undefined);
  assert.equal(addRun(state, { task: '会话 A 清除后', sessionId: 'sess-A' }).templateId, 'er-fu-san-si');
});

test('自定义制度：职位改名/裁撤/新增、关系、部门、阶段主持与制度覆写进入解析与运行', () => {
  const state = freshState();
  const res = saveSystemFromInput(state, {
    action: 'create', name: '参议混合制', baseTemplate: 'san-sheng-liu-bu',
    positionOverrides: [{ positionId: 'zhongshu', name: '起草院', title: '首席', duty: '负责起草与拆分', x: 170, y: 92 }],
    removePositionIds: ['menxia'],
    extraPositions: [{ id: 'canyi', name: '参议府', title: '参议', duty: '评议与封驳', powerIds: ['REVIEW', 'VETO'], holderName: '苏轼', persona: '通达务实', x: 360, y: 140 }],
    stageOverrides: { review: { positionId: 'canyi', title: '参议 · 复核', focus: '由参议府逐条复核' } },
    relations: [['emperor', 'zhongshu'], ['zhongshu', 'canyi'], ['canyi', 'shangshu'], ['yushi', 'emperor']],
    depts: [{ id: 'd1', name: '策研组', duty: '研究与方案' }, { id: 'd2', name: '执行组', duty: '落地交付' }],
    institutionOverrides: { auto: false }
  });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.resolved.blocked, false);
  const sysId = res.system.id;

  const resolved = resolveSystem(state, { systemId: sysId });
  assert.equal(resolved.positions.some(p => p.id === 'menxia'), false);
  assert.deepEqual([resolved.positionMap.zhongshu.name, resolved.positionMap.zhongshu.title, resolved.positionMap.zhongshu.x], ['起草院', '首席', 170]);
  assert.deepEqual([resolved.positionMap.canyi.holder.name, resolved.positionMap.canyi.powerIds], ['苏轼', ['REVIEW', 'VETO']]);
  assert.equal(resolved.stages.find(s => s.kind === 'review').positionId, 'canyi');
  assert.equal(resolved.stages.find(s => s.kind === 'review').title, '参议 · 复核');
  assert.deepEqual(resolved.relations, [['emperor', 'zhongshu'], ['zhongshu', 'canyi'], ['canyi', 'shangshu'], ['yushi', 'emperor']]);
  assert.deepEqual(resolved.depts.map(d => d.name), ['策研组', '执行组']);
  assert.equal(resolved.institutions.auto, false);

  const run = addRun(state, { task: '用自定义制度办一场发布', systemId: sysId });
  assert.equal(run.systemName, '参议混合制');
  assert.equal(run.status, 'running');
  assert.equal(run.positions.find(p => p.id === 'zhongshu').name, '起草院');
  assert.equal(run.positions.some(p => p.id === 'menxia'), false);
  assert.deepEqual(run.depts.map(d => d.name), ['策研组', '执行组']);
  assert.equal(run.relations.length, 4);
  assert.equal(run.stages.find(s => s.kind === 'review').positionId, 'canyi');

  let r = advanceRun(state, { runId: run.id, outcome: 'draft', summary: '主张', plan: [{ dept: '策研组', task: '写方案', deliverable: '文档' }] });
  assert.equal(r.ok, true, r.message);
  assert.equal(run.stages[run.stageIndex].kind, 'review');
  r = advanceRun(state, { runId: run.id, outcome: 'reject', feedback: '依据不足，退回补证' });
  assert.equal(r.ok, true, r.message);
  assert.equal(run.stageKind, 'draft');
});

test('自定义制度导出/导入：单套与整套、重名自动加（导入）、覆盖升级版本', () => {
  const state = freshState();
  const a = saveSystemFromInput(state, {
    action: 'create', name: '导出测试制', baseTemplate: 'ming-neige',
    positionOverrides: [{ positionId: 'neige', name: '票拟厅', x: 220, y: 110 }],
    stageOverrides: { review: { positionId: 'liuke' } }
  });
  assert.equal(a.ok, true, a.error);
  const exp = exportSystemPayload(state, a.system.id);
  assert.equal(exp.ok, true);
  assert.equal(exp.payload.kind, 'tianzhang.system');
  assert.equal(exp.payload.system.name, '导出测试制');
  assert.deepEqual(exp.payload.system.positionOverrides, [{ positionId: 'neige', name: '票拟厅', x: 220, y: 110 }]);
  assert.deepEqual(exp.payload.system.stageOverrides, { review: { positionId: 'liuke' } });

  // 导入单套：生成新 id，重名加（导入）
  const imp = importSystemsPayload(state, exp.payload, {});
  assert.equal(imp.ok, true, imp.error);
  assert.notEqual(imp.system.id, a.system.id);
  assert.equal(imp.system.name, '导出测试制（导入）');
  assert.equal(imp.system.baseTemplate, 'ming-neige');
  assert.deepEqual(imp.system.positionOverrides, [{ positionId: 'neige', name: '票拟厅', x: 220, y: 110 }]);
  const rr = resolveSystem(state, { systemId: imp.system.id });
  assert.equal(rr.positionMap.neige.name, '票拟厅');
  assert.equal(rr.blocked, false);

  // 覆盖导入：同 id 已存在则版本 +1
  const ow = importSystemsPayload(state, exp.payload, { overwrite: true });
  assert.equal(ow.ok, true);
  assert.equal(ow.system.id, a.system.id);
  assert.equal(ow.system.version, 2);

  // 整套导出与导入
  const all = exportAllSystemsPayload(state);
  assert.equal(all.kind, 'tianzhang.systems');
  assert.equal(all.systems.length, 2);
  const state2 = freshState();
  const impAll = importSystemsPayload(state2, all, {});
  assert.equal(impAll.ok, true);
  assert.equal(Object.keys(state2.systems).length, 2);

  // 无法识别或底本不存在时拒绝
  assert.equal(importSystemsPayload(state2, { kind: 'other' }, {}).ok, false);
  assert.equal(importSystemsPayload(state2, { kind: 'tianzhang.system', system: { name: '坏底本', baseTemplate: 'nope' } }, {}).ok, false);
});

test('自定义制度可作为全局默认与当前对话默认，删除后自动回落', () => {
  const state = freshState();
  const a = saveSystemFromInput(state, { action: 'create', name: '默认测试制', baseTemplate: 'er-fu-san-si', extraPositions: [{ id: 'x1', name: '新司', powerIds: ['EXECUTE'] }] });
  const sysId = a.system.id;
  let r = setDefaultTemplate(state, { systemId: sysId, scope: 'global' });
  assert.equal(r.ok, true, r.error);
  assert.equal(state.settings.defaultSystemId, sysId);
  r = setDefaultTemplate(state, { systemId: sysId, scope: 'session', sessionId: 'sess-X' });
  assert.equal(r.ok, true);
  assert.equal(state.settings.sessionTemplates['sess-X'].systemId, sysId);

  const runG = addRun(state, { task: '全局默认自定义' });
  assert.equal(runG.systemId, sysId);
  assert.equal(runG.defaultScope, 'global');
  assert.equal(runG.templateId, 'er-fu-san-si');
  assert.ok(runG.positions.some(p => p.id === 'x1'));

  // 会话指定另一个模板时，该会话用模板，其他仍用自定义全局
  setDefaultTemplate(state, { templateId: 'qing-junji', scope: 'session', sessionId: 'sess-Y' });
  assert.equal(addRun(state, { task: '会话 Y', sessionId: 'sess-Y' }).templateId, 'qing-junji');
  assert.equal(addRun(state, { task: '会话 Z', sessionId: 'sess-Z' }).systemId, sysId);
  // 显式 templateId 优先于全局自定义
  assert.equal(addRun(state, { task: '显式', templateId: 'san-gong-jiu-qing' }).templateId, 'san-gong-jiu-qing');

  const view = stateView(state, {}, 'sess-X');
  assert.equal(view.settings.defaultSystemId, sysId);
  assert.equal(view.session.systemId, sysId);
  assert.equal(view.session.effectiveSystem, sysId);
  assert.equal(view.session.effectiveTemplate, 'er-fu-san-si');
  assert.equal(view.systems.find(s => s.id === sysId).selected, true);
  assert.equal(view.systems.find(s => s.id === sysId).sessionSelected, true);
  assert.equal(view.templates.find(t => t.id === 'er-fu-san-si').selected, false);

  // 删除自定义制度后：默认与会话指定回落，不残留悬空引用
  const del = saveSystemFromInput(state, { action: 'remove', systemId: sysId });
  assert.equal(del.ok, true);
  assert.equal(state.settings.defaultSystemId, null);
  assert.equal(state.settings.sessionTemplates['sess-X'], undefined);
  const fallback = addRun(state, { task: '回落', sessionId: 'sess-X' });
  assert.equal(fallback.systemId, null);
  assert.equal(fallback.templateId, 'san-sheng-liu-bu');
});

test('预览草稿制度不落盘并返回校验；缺少拆分权职位为阻塞', () => {
  const state = freshState();
  const ok = previewSystemFromInput(state, {
    system: { name: '预览制', baseTemplate: 'san-sheng-liu-bu', positionOverrides: [{ positionId: 'zhongshu', name: '起草院' }] }
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.resolved.blocked, false);
  assert.equal(ok.resolved.positions.find(p => p.id === 'zhongshu').name, '起草院');
  assert.equal(Object.keys(state.systems).length, 0);

  // 移除唯一拥有 DECOMPOSE_TASK 的中书省 → 阻塞
  const bad = previewSystemFromInput(state, {
    system: { name: '残缺制', baseTemplate: 'san-sheng-liu-bu', removePositionIds: ['zhongshu'] }
  });
  assert.equal(bad.ok, true);
  assert.equal(bad.resolved.blocked, true);
  assert.ok(bad.resolved.issues.some(i => i.severity === 'error' && i.code === 'no-decomposer'));
  assert.ok(bad.resolved.issues.some(i => i.code === 'stage-position-missing'));

  // 复核阶段交给无复核权的职位 → 提醒；有阻塞仍可保存
  const saved = saveSystemFromInput(state, {
    action: 'create', name: '残缺制', baseTemplate: 'san-sheng-liu-bu',
    removePositionIds: ['zhongshu'], stageOverrides: { draft: { positionId: 'shangshu' } }
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.resolved.blocked, true);
  const run = addRun(state, { task: '受阻测试', systemId: saved.system.id });
  assert.equal(run.status, 'blocked');
});
