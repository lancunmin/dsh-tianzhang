/* 天章 · HTTP 路由（挂在 DSH Web 的 webServer 上）
 *   GET  /tianzhang/                     仪表盘 SPA
 *   GET  /tianzhang/assets/*             样式、脚本、纹样素材
 *   GET  /tianzhang/api/state            总览（模板、制度、运行、统计、适配器）
 *   GET  /tianzhang/api/catalog          制度库
 *   GET  /tianzhang/api/runs             运行列表
 *   GET  /tianzhang/api/runs/:id         运行详情（时间轴、检查点、御令、指令）
 *   GET  /tianzhang/api/runs/:id/export  导出 JSONL
 *   POST /tianzhang/api/runs/:id/commands   下御令
 *   POST /tianzhang/api/institutions/:id    开关制度
 *   POST /tianzhang/api/settings            默认模板 / 动态层
 *   POST /tianzhang/api/systems             保存自定义制度
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { issueCommand, runDetail, runSummary, exportRunJsonl, buildDirective } from './engine.js';
import { stateView, catalogView, sidebarView, saveSystemFromInput, findRun, statsOf, setDefaultTarget, clearSessionTemplate, previewSystemFromInput, exportSystemPayload, exportAllSystemsPayload, importSystemsPayload } from './service.js';
import { setInstitution } from './store.js';
import { describeSubagents } from './delegate.js';

const UI_DIR = fileURLToPath(new URL('../ui/', import.meta.url));
const API_PREFIX = '/tianzhang/api';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8'
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendFile(res, file, { download, status = 200, contentType } = {}) {
  let data;
  try { data = fs.readFileSync(file); } catch { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
  const headers = {
    'content-type': contentType || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-store',
    'content-length': data.length
  };
  if (download) headers['content-disposition'] = `attachment; filename="${download}"`;
  res.writeHead(status, headers);
  res.end(data);
}

async function readJsonBody(req, limit = 524288) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) throw Object.assign(new Error('请求体过大'), { status: 413 });
    chunks.push(buf);
  }
  if (size === 0) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }); }
}

/* 同源校验：浏览器带 Origin 时必须与 Host 一致；桌面端 / 本地工具可无 Origin。 */
function trustedPost(req) {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return true;
  const host = req.headers.host;
  if (!host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

function serveAssets(req, res, pathname) {
  const rel = pathname.slice('/tianzhang/assets/'.length);
  if (!rel || rel.includes('/') || rel.includes('\\') || rel.includes('..') || !/^[a-zA-Z0-9._-]+$/.test(rel)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); return;
  }
  sendFile(res, path.join(UI_DIR, 'assets', rel));
}

async function handleApi(req, res, url, store, extras = {}) {
  const method = req.method || 'GET';
  const sub = url.pathname.slice(API_PREFIX.length) || '/';
  const seg = sub.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
  const querySession = url.searchParams.get('session') || null;

  if (method === 'GET') {
    if (seg.length === 0 || (seg.length === 1 && seg[0] === 'health')) {
      sendJson(res, 200, { ok: true, name: 'tianzhang', time: new Date().toISOString(), subagents: extras.subagents || null });
      return;
    }
    if (seg[0] === 'state' && seg.length === 1) { sendJson(res, 200, { ok: true, ...stateView(store.read(), extras, querySession) }); return; }
    if (seg[0] === 'catalog' && seg.length === 1) { sendJson(res, 200, { ok: true, ...catalogView(store.read(), extras, querySession) }); return; }
    if (seg[0] === 'sidebar' && seg.length === 1) { sendJson(res, 200, { ok: true, ...sidebarView(store.read(), extras, querySession) }); return; }
    if (seg[0] === 'runs' && seg.length === 1) {
      const state = store.read();
      const runs = state.runs.map(r => runSummary(r)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      sendJson(res, 200, { ok: true, runs, stats: statsOf(state) });
      return;
    }
    if (seg[0] === 'runs' && seg.length === 2) {
      const run = findRun(store.read(), seg[1]);
      if (!run) return sendJson(res, 404, { ok: false, error: `未找到运行：${seg[1]}` });
      sendJson(res, 200, { ok: true, run: runDetail(run) });
      return;
    }
    if (seg[0] === 'runs' && seg.length === 3 && seg[2] === 'export') {
      const run = findRun(store.read(), seg[1]);
      if (!run) return sendJson(res, 404, { ok: false, error: `未找到运行：${seg[1]}` });
      const body = exportRunJsonl(run);
      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
        'content-disposition': `attachment; filename="tianzhang-${run.id}.jsonl"`,
        'content-length': Buffer.byteLength(body)
      });
      res.end(body);
      return;
    }
    if (seg[0] === 'systems' && seg.length === 2 && seg[1] === 'export') {
      const body = JSON.stringify(exportAllSystemsPayload(store.read()), null, 2);
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-disposition': 'attachment; filename="tianzhang-systems.json"',
        'content-length': Buffer.byteLength(body)
      });
      res.end(body);
      return;
    }
    if (seg[0] === 'systems' && seg.length === 3 && seg[2] === 'export') {
      const out = exportSystemPayload(store.read(), seg[1]);
      if (!out.ok) return sendJson(res, 404, { ok: false, error: out.error });
      const body = JSON.stringify(out.payload, null, 2);
      const safe = String(seg[1]).replace(/[^a-zA-Z0-9._-]/g, '_');
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-disposition': `attachment; filename="tianzhang-system-${safe}.json"`,
        'content-length': Buffer.byteLength(body)
      });
      res.end(body);
      return;
    }
    sendJson(res, 404, { ok: false, error: '未知的 API 路径' });
    return;
  }

  if (method === 'POST') {
    if (!trustedPost(req)) return sendJson(res, 403, { ok: false, error: '仅接受同源请求' });
    let body;
    try { body = await readJsonBody(req); }
    catch (e) { return sendJson(res, e.status || 400, { ok: false, error: e.message }); }

    try {
      if (seg[0] === 'runs' && seg.length === 3 && seg[2] === 'commands') {
        const result = store.mutate(state => {
          const r = issueCommand(state, { runId: seg[1], type: body.type, payload: body.payload || {}, idempotencyKey: body.idempotencyKey });
          return r;
        });
        const run = result.run || null;
        const payload = {
          ok: !!result.ok, status: result.status || null, duplicate: !!result.duplicate,
          message: result.message || result.error || '', code: result.code || null,
          command: result.command || null,
          run: run ? runDetail(run) : null,
          directive: result.directive || (run ? buildDirective(run) : null)
        };
        return sendJson(res, result.ok ? 200 : 400, payload);
      }
      if (seg[0] === 'institutions' && seg.length === 2) {
        const view = store.mutate(state => {
          setInstitution(state, seg[1], body.enabled !== false);
          return stateView(state);
        });
        return sendJson(res, 200, { ok: true, message: '制度开关已更新，下一案生效。', ...view });
      }
      if (seg[0] === 'settings' && seg.length === 1) {
        const sid = body.sessionId || querySession || null;
        let message = '设置已保存。';
        const view = store.mutate(state => {
          const wantsSystem = body.systemId !== undefined || body.defaultSystemId !== undefined;
          if (body.defaultTemplate !== undefined || wantsSystem) {
            const sysId = body.systemId !== undefined ? body.systemId : body.defaultSystemId;
            const r = setDefaultTarget(state, wantsSystem && sysId
              ? { systemId: sysId, scope: body.scope || 'global', sessionId: sid }
              : { templateId: body.defaultTemplate, scope: body.scope || 'global', sessionId: sid });
            if (!r.ok) throw new Error(r.error || '设置失败');
            message = r.message;
          }
          if (body.clearSession) {
            const r = clearSessionTemplate(state, sid);
            if (!r.ok) throw new Error(r.error || '清除失败');
            message = r.message;
          }
          if (body.motion !== undefined) state.settings.motion = !!body.motion;
          return stateView(state, extras, sid);
        });
        return sendJson(res, 200, { ok: true, message, ...view });
      }
      if (seg[0] === 'systems' && seg.length === 2 && seg[1] === 'preview') {
        const r = previewSystemFromInput(store.read(), body.system !== undefined ? body : body);
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      if (seg[0] === 'systems' && seg.length === 2 && seg[1] === 'import') {
        const sid = body.sessionId || querySession || null;
        const out = store.mutate(state => {
          const r = importSystemsPayload(state, body.payload !== undefined ? body.payload : body, { overwrite: !!body.overwrite });
          return { r, view: stateView(state, extras, sid) };
        });
        return sendJson(res, out.r.ok ? 200 : 400, { ...out.r, state: out.view });
      }
      if (seg[0] === 'systems' && seg.length === 1) {
        const sid = body.sessionId || querySession || null;
        const out = store.mutate(state => {
          const result = saveSystemFromInput(state, body);
          return { result, view: stateView(state, extras, sid) };
        });
        return sendJson(res, out.result.ok ? 200 : 400, { ...out.result, state: out.view });
      }
      sendJson(res, 404, { ok: false, error: '未知的 API 路径' });
    } catch (e) {
      sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : String(e) });
    }
    return;
  }

  sendJson(res, 405, { ok: false, error: '不支持的请求方法' });
}

export function mountRoutes(host, store, ctx) {
  const readExtras = () => ({ subagents: describeSubagents(ctx) });
  const web = host.webServer;
  const disposers = [];
  const reg = (route) => {
    const d = web.register(route);
    if (typeof d === 'function') disposers.push(d);
  };

  reg({
    kind: 'exact', path: '/tianzhang',
    handler: (req, res) => { res.writeHead(302, { location: '/tianzhang/' }); res.end(); }
  });
  reg({
    kind: 'exact', path: '/tianzhang/',
    handler: (req, res) => {
      if ((req.method || 'GET') !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET' }); res.end(); return; }
      sendFile(res, path.join(UI_DIR, 'index.html'));
    }
  });
  reg({
    kind: 'prefix', path: '/tianzhang/assets',
    handler: (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      serveAssets(req, res, url.pathname);
    }
  });
  reg({
    kind: 'prefix', path: API_PREFIX,
    handler: (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      handleApi(req, res, url, store, readExtras()).catch(e => {
        try { sendJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) }); } catch {}
      });
    }
  });

  return () => {
    for (const d of disposers.reverse()) { try { d(); } catch {} }
  };
}
