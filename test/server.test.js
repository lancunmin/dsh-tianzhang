import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import vm from 'node:vm';
import { Store, defaultState } from '../lib/store.js';
import { createRun, advanceRun } from '../lib/engine.js';
import { mountRoutes } from '../lib/server.js';

function fakeHost() {
  const routes = [];
  return {
    webServer: {
      register(route) {
        routes.push(route);
        return () => { const i = routes.indexOf(route); if (i !== -1) routes.splice(i, 1); };
      }
    },
    routes,
    handle(input) {
      const url = new URL(input.url, 'http://127.0.0.1');
      let match = routes.find(r => r.kind === 'exact' && r.path === url.pathname);
      if (!match) {
        const prefixes = routes.filter(r => r.kind === 'prefix' && (url.pathname === r.path || url.pathname.startsWith(r.path + '/'))).sort((a, b) => b.path.length - a.path.length);
        match = prefixes[0];
      }
      if (!match) throw new Error('no route: ' + url.pathname);
      return new Promise((resolve, reject) => {
        const req = Readable.from(input.body ? [Buffer.from(input.body)] : []);
        req.method = input.method || 'GET';
        req.url = input.url;
        req.headers = input.headers || { host: '127.0.0.1:3999' };
        const res = {
          statusCode: 200, headers: {}, body: null,
          writeHead(code, headers = {}) { this.statusCode = code; Object.assign(this.headers, headers); },
          end(chunk) { this.body = chunk === undefined ? '' : Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)); const out = { status: this.statusCode, headers: this.headers, body: this.body.toString('utf8') }; resolve(out); if (typeof this.onDone === 'function') this.onDone(out); }
        };
        try { match.handler(req, res); } catch (e) { reject(e); }
      });
    }
  };
}

test('HTTP 路由：静态页、状态、运行详情、御令、制度开关、导出与安全检查', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-http-'));
  const store = new Store(path.join(dir, 'state.json'));
  // 准备一条运行（直接走引擎）并停在御批检查点
  store.mutate(state => {
    state.settings.institutions.auto = false;
    const run = createRun(state, { task: 'HTTP 测试任务：写一份发布方案' });
    state.runs.push(run);
    advanceRun(state, { runId: run.id, outcome: 'draft', summary: '主张', plan: [{ dept: '礼部', task: '文案', deliverable: '稿' }] });
    advanceRun(state, { runId: run.id, outcome: 'approve', summary: '准' });
    advanceRun(state, { runId: run.id, outcome: 'execute', summary: '交付完成', artifacts: [{ name: '方案' }] });
    advanceRun(state, { runId: run.id, outcome: 'pass', summary: '通过', score: 4 });
    return run.id;
  });
  const runId = store.read().runs[0].id;
  assert.equal(store.read().runs[0].status, 'awaiting_imperial');

  const host = fakeHost();
  const dispose = mountRoutes(host, store);
  assert.equal(host.routes.length, 4);

  // 静态页
  let r = await host.handle({ url: '/tianzhang/', method: 'GET' });
  assert.equal(r.status, 200);
  assert.match(r.body, /天章/);
  assert.match(r.headers['content-type'], /text\/html/);

  // 重定向
  r = await host.handle({ url: '/tianzhang', method: 'GET' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/tianzhang/');

  // 素材
  r = await host.handle({ url: '/tianzhang/assets/theme.css', method: 'GET' });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/css/);
  // 路径穿越被拒
  r = await host.handle({ url: '/tianzhang/assets/..%2F..%2Fpackage.json', method: 'GET' });
  assert.equal(r.status, 404);

  // 状态
  r = await host.handle({ url: '/tianzhang/api/state', method: 'GET' });
  assert.equal(r.status, 200);
  let data = JSON.parse(r.body);
  assert.equal(data.ok, true);
  assert.equal(data.templates.length, 6);
  assert.equal(data.institutions.length, 8);
  assert.equal(data.runs.length, 1);
  assert.equal(data.runs[0].status, 'awaiting_imperial');
  assert.equal(data.adapter.mode, 'degraded');
  assert.equal(data.ledger.rows.length, 10);

  // 原生右侧栏快照：真实运行、制度架构和任务进度
  r = await host.handle({ url: '/tianzhang/api/sidebar', method: 'GET' });
  data = JSON.parse(r.body);
  assert.equal(r.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.run.id, runId);
  assert.equal(data.run.status, 'awaiting_imperial');
  assert.ok(data.system.tree.length > 0);
  const sidebarIds = [];
  const walkSidebar = nodes => nodes.forEach(n => { sidebarIds.push(n.id); walkSidebar(n.children || []); });
  walkSidebar(data.system.tree);
  assert.equal(new Set(sidebarIds).size, data.system.positions.length);
  assert.equal(data.tasks.length, 1);
  assert.equal(data.tasks[0].dept, '礼部');

  // 运行详情
  r = await host.handle({ url: `/tianzhang/api/runs/${runId}`, method: 'GET' });
  data = JSON.parse(r.body);
  assert.equal(r.status, 200);
  assert.equal(data.run.stageKind, 'confirm');
  assert.match(data.run.directive.text, /御批待决/);
  assert.ok(data.run.events.length > 5);

  // 御令：跨源被拒
  r = await host.handle({ url: `/tianzhang/api/runs/${runId}/commands`, method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://evil.example' }, body: JSON.stringify({ type: 'approve' }) });
  assert.equal(r.status, 403);

  // 御令：准奏通过
  r = await host.handle({ url: `/tianzhang/api/runs/${runId}/commands`, method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ type: 'approve', idempotencyKey: 'ui-1', payload: { note: '准' } }) });
  data = JSON.parse(r.body);
  assert.equal(r.status, 200, r.body);
  assert.equal(data.ok, true);
  assert.equal(data.run.status, 'completed');
  // 幂等重放
  r = await host.handle({ url: `/tianzhang/api/runs/${runId}/commands`, method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ type: 'approve', idempotencyKey: 'ui-1' }) });
  data = JSON.parse(r.body);
  assert.equal(data.duplicate, true);
  assert.equal(store.read().runs[0].events.filter(e => e.type === 'imperial.approved').length, 1);

  // 导出 JSONL
  r = await host.handle({ url: `/tianzhang/api/runs/${runId}/export`, method: 'GET' });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-disposition'], /attachment/);
  const lines = r.body.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[0].type, 'run.meta');
  assert.ok(lines.some(l => l.type === 'imperial.approved'));

  // 制度开关
  r = await host.handle({ url: '/tianzhang/api/settings', method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ defaultTemplate: 'er-fu-san-si' }) });
  data = JSON.parse(r.body);
  assert.equal(data.settings.defaultTemplate, 'er-fu-san-si');
  // 仅当前对话应用：带 sessionId 设置，其他会话仍用全局默认
  r = await host.handle({ url: '/tianzhang/api/settings?session=sess-http', method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ defaultTemplate: 'ming-neige', scope: 'session', sessionId: 'sess-http' }) });
  data = JSON.parse(r.body);
  assert.equal(data.ok, true, r.body);
  assert.equal(data.session.templateId, 'ming-neige');
  assert.equal(data.settings.defaultTemplate, 'er-fu-san-si');
  r = await host.handle({ url: '/tianzhang/api/state?session=sess-http', method: 'GET' });
  data = JSON.parse(r.body);
  assert.equal(data.session.templateId, 'ming-neige');
  assert.equal(data.session.effectiveTemplate, 'ming-neige');
  assert.equal(data.templates.find(t => t.id === 'ming-neige').sessionSelected, true);
  // 清除会话指定
  r = await host.handle({ url: '/tianzhang/api/settings?session=sess-http', method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ clearSession: true, sessionId: 'sess-http' }) });
  data = JSON.parse(r.body);
  assert.equal(data.session.templateId, null);
  assert.equal(data.session.effectiveTemplate, 'er-fu-san-si');
  r = await host.handle({ url: '/tianzhang/api/institutions/grading', method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ enabled: true }) });
  data = JSON.parse(r.body);
  assert.equal(data.institutions.find(i => i.id === 'grading').enabled, true);
  // 未知制度 → 400
  r = await host.handle({ url: '/tianzhang/api/institutions/nope', method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ enabled: true }) });
  assert.equal(r.status, 400);

  // 保存自定义制度
  r = await host.handle({ url: '/tianzhang/api/systems', method: 'POST', headers: { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999' }, body: JSON.stringify({ action: 'create', name: '仪表盘之制', baseTemplate: 'san-sheng-liu-bu', institutionOverrides: { auto: false } }) });
  data = JSON.parse(r.body);
  assert.equal(data.ok, true);
  assert.equal(data.state.systems.length, 1);
  assert.equal(data.resolved.blocked, false);

  // 404
  r = await host.handle({ url: `/tianzhang/api/runs/nope`, method: 'GET' });
  assert.equal(r.status, 404);

  dispose();
  assert.equal(host.routes.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('客户端注册 DSH 原生右侧栏页签、引导入口并自动展开', async () => {
  const source = fs.readFileSync(new URL('../client/client.js', import.meta.url), 'utf8');
  const registered = [];
  const opened = [];
  const intervals = [];
  const cleanups = [];
  const slots = {
    inject(name, setup) { return setup(); },
    register(spec, component) { registered.push({ name: spec.name, key: spec.key, id: spec.id, component }); return () => {}; }
  };
  const native = {
    slots,
    effect(setup) { return setup(); },
    sidebarRightTabs: { register(spec) { registered.push({ name: 'sidebarRightTabs', ...spec }); return () => {}; } },
    sidebarRight: {
      mounted: { getSnapshot() { return 'sess-1'; } },
      openTab(kind) { opened.push(kind); }
    }
  };
  const ctx = { slots, inject(deps, setup) { if (deps.includes('sidebarRight')) setup(native); } };
  const React = {
    Fragment: 'fragment',
    createElement(type, props) { return { type, props }; },
    useState(init) { return [typeof init === 'function' ? init() : init, function () {}]; },
    useRef(init) { return { current: init }; },
    useEffect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') cleanups.push(cleanup); }
  };
  let plugin;
  const sandbox = {
    window: { __ModuleLoader__: { load(def) { plugin = def.factory(() => React); } }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
    location: {}, localStorage: { getItem() { return null; }, setItem() {} },
    getComputedStyle() { return { getPropertyValue() { return '0'; } }; },
    document: { visibilityState: 'visible' },
    fetch() {
      return Promise.resolve({ ok: true, json: async () => ({ ok: true, sessionId: 'sess-1', run: { id: 'run-1', sessionId: 'sess-1', status: 'running' } }) });
    },
    setInterval(fn) { intervals.push(fn); return 1; },
    clearInterval() {},
    AbortController, CustomEvent, console
  };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  plugin.apply(ctx);

  const spec = registered.find(r => r.name === 'sidebarRightTabs');
  assert.ok(spec && spec.kind === 'tianzhang' && spec.title() === '天章');
  assert.ok(Array.isArray(spec.guide) && spec.guide.length === 1, '必须提供右侧栏引导页入口，用户才能手动打开天章页签');
  assert.equal(spec.guide[0].id, 'tianzhang');
  assert.equal(spec.guide[0].title(), '天章');
  assert.equal(typeof spec.guide[0].description, 'function');
  assert.ok(registered.some(r => r.name === 'sidebar.right.pane.tab' && r.key === '@dsh-tianzhang/sidebar' && typeof r.component === 'function'));

  // 渲染常驻的悬浮「章」组件：运行中的天章案卷应自动展开右侧栏天章页签
  const overlay = registered.find(r => r.name === 'shell.overlay');
  overlay.component();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened, ['tianzhang']);
  assert.equal(intervals.length, 1, '应启动一次轮询');
  intervals[0]();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened, ['tianzhang'], '同一运行只自动打开一次');
  for (const cleanup of cleanups) cleanup();
});

test('右侧栏无运行时展示当前对话制度，不伪造任务', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-sidebar-'));
  const store = new Store(path.join(dir, 'state.json'));
  store.mutate(state => {
    state.settings.sessionTemplates['sess-sidebar'] = { templateId: 'er-fu-san-si', updatedAt: new Date().toISOString() };
    return state;
  });
  const host = fakeHost();
  mountRoutes(host, store);
  const r = await host.handle({ url: '/tianzhang/api/sidebar?session=sess-sidebar', method: 'GET' });
  const data = JSON.parse(r.body);
  assert.equal(r.status, 200);
  assert.equal(data.run, null);
  assert.equal(data.system.name, '二府三司');
  assert.equal(data.system.scope, 'session');
  assert.equal(data.tasks.length, 0);
  assert.equal(data.counts.subagents, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('右侧栏运行快照携带 sessionId，供客户端只为本会话自动展开', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-sidebar-run-'));
  const store = new Store(path.join(dir, 'state.json'));
  store.mutate(state => {
    state.runs.push(createRun(state, { task: '右侧栏自动展开', sessionId: 'sess-own' }));
    return state;
  });
  const host = fakeHost();
  mountRoutes(host, store);
  const r = await host.handle({ url: '/tianzhang/api/sidebar?session=sess-own', method: 'GET' });
  const data = JSON.parse(r.body);
  assert.equal(r.status, 200);
  assert.equal(data.run.sessionId, 'sess-own');
  assert.equal(data.run.status, 'running');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('HTTP 制度设计：预览、保存、导出、导入、应用为默认与删除', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tz-http-sys-'));
  const store = new Store(path.join(dir, 'state.json'));
  const host = fakeHost();
  mountRoutes(host, store);
  const H = { host: '127.0.0.1:3999', origin: 'http://127.0.0.1:3999', 'content-type': 'application/json' };
  const post = (url, body) => host.handle({ url, method: 'POST', headers: H, body: JSON.stringify(body) });

  // 预览
  let r = await post('/tianzhang/api/systems/preview', { system: { name: '草稿', baseTemplate: 'san-sheng-liu-bu', positionOverrides: [{ positionId: 'zhongshu', name: '起草院' }] } });
  assert.equal(r.status, 200);
  let j = JSON.parse(r.body);
  assert.equal(j.ok, true);
  assert.equal(j.resolved.positions.find(p => p.id === 'zhongshu').name, '起草院');
  assert.equal(store.read().systems && Object.keys(store.read().systems).length, 0);

  // 保存
  r = await post('/tianzhang/api/systems', {
    action: 'create', name: 'HTTP 测试制', baseTemplate: 'san-sheng-liu-bu',
    positionOverrides: [{ positionId: 'zhongshu', name: '起草院' }],
    extraPositions: [{ id: 'canyi', name: '参议府', powerIds: ['REVIEW', 'VETO'] }],
    stageOverrides: { review: { positionId: 'canyi' } }
  });
  assert.equal(r.status, 200);
  j = JSON.parse(r.body);
  const sysId = j.system.id;
  assert.equal(j.ok, true);
  assert.equal(j.system.name, 'HTTP 测试制');

  // 导出单套
  r = await host.handle({ url: `/tianzhang/api/systems/${sysId}/export`, method: 'GET' });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-disposition'], /attachment/);
  const exported = JSON.parse(r.body);
  assert.equal(exported.kind, 'tianzhang.system');
  assert.equal(exported.system.name, 'HTTP 测试制');
  assert.deepEqual(exported.system.stageOverrides, { review: { positionId: 'canyi' } });

  // 整套导出
  r = await host.handle({ url: '/tianzhang/api/systems/export', method: 'GET' });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.body).kind, 'tianzhang.systems');

  // 导入（不带覆盖 → 新 id、重名加（导入））
  r = await post('/tianzhang/api/systems/import', { payload: exported });
  assert.equal(r.status, 200);
  j = JSON.parse(r.body);
  assert.equal(j.ok, true);
  assert.notEqual(j.system.id, sysId);
  assert.equal(j.system.name, 'HTTP 测试制（导入）');
  const importedId = j.system.id;

  // 覆盖导入（版本 +1）
  r = await post('/tianzhang/api/systems/import', { payload: exported, overwrite: true });
  j = JSON.parse(r.body);
  assert.equal(j.ok, true);
  assert.equal(j.system.id, sysId);
  assert.equal(j.system.version, 2);

  // 设为全局默认（自定义制度）
  r = await post('/tianzhang/api/settings', { systemId: sysId, scope: 'global' });
  assert.equal(r.status, 200);
  j = JSON.parse(r.body);
  assert.equal(j.ok, true);
  assert.equal(j.settings.defaultSystemId, sysId);
  assert.equal(j.systems.find(s => s.id === sysId).selected, true);
  assert.equal(j.templates.every(t => !t.selected), true);

  // 会话级应用
  r = await post('/tianzhang/api/settings', { systemId: importedId, scope: 'session', sessionId: 'sess-http' });
  j = JSON.parse(r.body);
  assert.equal(j.session.systemId, importedId);
  assert.equal(j.session.effectiveSystem, importedId);
  assert.equal(j.settings.defaultSystemId, sysId);

  // 删除
  r = await post('/tianzhang/api/systems', { action: 'remove', systemId: sysId });
  j = JSON.parse(r.body);
  assert.equal(j.ok, true);
  assert.equal(store.read().settings.defaultSystemId, null);

  // 导出不存在的制度 → 404
  r = await host.handle({ url: '/tianzhang/api/systems/nope/export', method: 'GET' });
  assert.equal(r.status, 404);
});
