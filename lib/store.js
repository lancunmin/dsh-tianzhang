/* 天章 · 持久化：单个 JSON 文件（默认 ~/.dsh/storages/tianzhang/state.json）。
 * 每次读写都重新读盘、原子写回，避免 DSH 桌面端与 dsh web 两个进程互相覆盖。 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { defaultInstitutions, INSTITUTIONS, INSTITUTION_MAP, TEMPLATE_MAP } from './domain.js';

export function defaultDataDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'storages', 'tianzhang');
}

export function defaultState() {
  return {
    schema: 1,
    settings: {
      defaultTemplate: 'san-sheng-liu-bu',
      defaultSystemId: null,
      sessionTemplates: {},
      institutions: defaultInstitutions(),
      motion: true
    },
    systems: {},
    runs: []
  };
}

function normalize(raw) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  const state = { ...base, ...raw };
  state.settings = { ...base.settings, ...(raw.settings || {}) };
  state.settings.institutions = { ...defaultInstitutions(), ...(raw.settings?.institutions || {}) };
  if (!TEMPLATE_MAP[state.settings.defaultTemplate]) state.settings.defaultTemplate = 'san-sheng-liu-bu';
  state.systems = raw.systems && typeof raw.systems === 'object' ? raw.systems : {};
  if (state.settings.defaultSystemId && !state.systems[state.settings.defaultSystemId]) state.settings.defaultSystemId = null;
  if (!state.settings.defaultSystemId) state.settings.defaultSystemId = null;
  const rawSessions = raw.settings?.sessionTemplates && typeof raw.settings.sessionTemplates === 'object' ? raw.settings.sessionTemplates : {};
  state.settings.sessionTemplates = {};
  for (const [sid, v] of Object.entries(rawSessions)) {
    if (!sid || !v || typeof v !== 'object') continue;
    const updatedAt = v.updatedAt || new Date().toISOString();
    if (v.systemId && state.systems[v.systemId]) state.settings.sessionTemplates[String(sid)] = { systemId: String(v.systemId), updatedAt };
    else if (v.templateId && TEMPLATE_MAP[v.templateId]) state.settings.sessionTemplates[String(sid)] = { templateId: v.templateId, updatedAt };
  }
  state.settings.motion = state.settings.motion !== false;
  state.runs = Array.isArray(raw.runs) ? raw.runs : [];
  return state;
}

export class Store {
  constructor(file) {
    this.file = file || path.join(defaultDataDir(), 'state.json');
  }

  read() {
    try {
      const text = fs.readFileSync(this.file, 'utf8');
      return normalize(JSON.parse(text));
    } catch (e) {
      if (e && e.code !== 'ENOENT') {
        // 损坏文件保留现场，换一份干净状态，避免插件整体不可用
        try { fs.copyFileSync(this.file, `${this.file}.corrupt-${Date.now()}`); } catch {}
      }
      return defaultState();
    }
  }

  write(state) {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  mutate(fn) {
    const state = this.read();
    const result = fn(state);
    this.write(state);
    return result;
  }
}

export function resolveStore(config) {
  const dir = config?.dataDir ? String(config.dataDir) : defaultDataDir();
  const file = config?.stateFile ? String(config.stateFile) : path.join(dir, 'state.json');
  return new Store(file);
}

/* 校验/辅助：制度模块开关只接受已知 id。 */
export function setInstitution(state, id, enabled) {
  const inst = INSTITUTION_MAP[id];
  if (!inst) throw new Error(`未知制度：${id}（可用：${INSTITUTIONS.map(i => i.id).join('、')}）`);
  state.settings.institutions[id] = !!enabled;
  return { id, name: inst.name, enabled: !!enabled, effect: inst.effect };
}
