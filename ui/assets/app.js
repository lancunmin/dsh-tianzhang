/* 天章 · DSH 插件仪表盘（真实数据版）
 * 数据来源：同源 /tianzhang/api/*（挂在 DSH Web 的 webServer 上）。
 * 视觉基线沿用已验收的暗色版画风 theme.css；本脚本只负责取数、渲染与交互。 */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const API = '/tianzhang/api';
  const pad2 = n => String(n).padStart(2, '0');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shorten = (s, n = 48) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
  const fmtTime = iso => { const d = new Date(iso); return isNaN(d) ? '—' : `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const fmtClock = iso => { const d = new Date(iso); return isNaN(d) ? '—' : `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };
  const KIND_COLOR = { jade: '#9cc9b5', gold: '#e8cb93', red: '#e0705a' };
  const CANVAS_W = 1200, CANVAS_H = 900;

  const CMD_LABEL = { approve: '准奏', reject: '驳回', pause: '暂停', resume: '恢复', cancel: '罢朝', reopen: '重开', appoint: '任命', rollback: '回滚' };
  const CMD_STATUS = { applied: '已生效', pending: '待检查点', received: '已受理' };
  const KIND_LABEL = { draft: '起草', review: '复核', execute: '执行', supervise: '监察', confirm: '御批' };

  const SESSION_ID = (() => { try { return new URLSearchParams(location.search).get('session') || ''; } catch (e) { return ''; } })();
  const D = { state: null, selectedRunId: null, run: null, archiveRunId: null, archiveDetail: null, busy: false, motion: true, view: 'overview', scope: 'global', scopeInit: false, canvasZoom: 1 };

  /* ---------------- API ---------------- */
  async function api(path, opts = {}) {
    let p = path;
    const init = { method: opts.method || 'GET', headers: {} };
    if (opts.body !== undefined) {
      init.method = opts.method || 'POST';
      init.headers['content-type'] = 'application/json';
      const body = SESSION_ID && opts.body && typeof opts.body === 'object' && !Array.isArray(opts.body)
        ? { ...opts.body, sessionId: opts.body.sessionId || SESSION_ID }
        : opts.body;
      init.body = JSON.stringify(body);
    } else if (SESSION_ID) {
      p += (p.includes('?') ? '&' : '?') + 'session=' + encodeURIComponent(SESSION_ID);
    }
    let res;
    try { res = await fetch(API + p, init); }
    catch (e) { throw new Error('无法连接天章宿主（DSH 服务可能已重启）'); }
    let data = null;
    try { data = await res.json(); } catch (e) { data = { ok: false, error: `HTTP ${res.status}` }; }
    if (!res.ok || data.ok === false) {
      const err = new Error(data.message || data.error || `HTTP ${res.status}`);
      err.data = data;
      throw err;
    }
    return data;
  }

  let toastTimer = 0;
  function toast(message, ms = 2800) {
    const el = $('#toast'); if (!el) return;
    el.textContent = message; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  /* ---------------- 视觉：印、滤镜、纹样层、Hero 徽记 ---------------- */
  function injectDefs() {
    if (document.getElementById('inkRough')) return;
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    defs.setAttribute('width', '0'); defs.setAttribute('height', '0'); defs.setAttribute('aria-hidden', 'true');
    defs.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    defs.innerHTML = `<defs>
      <filter id="inkRough" x="-6%" y="-6%" width="112%" height="112%">
        <feTurbulence type="fractalNoise" baseFrequency=".045 .08" numOctaves="2" seed="7" result="n"/>
        <feDisplacementMap in="SourceGraphic" in2="n" scale="2.1" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
      <filter id="sealRough" x="-15%" y="-15%" width="130%" height="130%">
        <feTurbulence type="fractalNoise" baseFrequency=".11 .14" numOctaves="2" seed="4" result="n"/>
        <feDisplacementMap in="SourceGraphic" in2="n" scale="3.8" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </defs>`;
    document.body.appendChild(defs);
  }

  function injectSeal() {
    const seal = $('#brandSeal');
    if (!seal || seal.querySelector('svg')) return;
    seal.innerHTML = `<svg viewBox="0 0 46 46" aria-hidden="true"><g filter="url(#sealRough)">
      <rect x="2.5" y="2.5" width="41" height="41" rx="2.5" fill="#a43a2b"/>
      <rect x="4.8" y="4.8" width="36.4" height="36.4" rx="1.6" fill="none" stroke="#f3e2c6" stroke-width="1" opacity=".55"/>
      <text x="14.3" y="22.6" font-size="16.5" font-weight="600" fill="#f7ecd8" font-family="SimSun,serif">天</text>
      <text x="14.3" y="39.2" font-size="16.5" font-weight="600" fill="#f7ecd8" font-family="SimSun,serif">章</text>
    </g></svg>`;
  }

  function buildTexture() {
    if ($('.texture-stage')) return;
    const stage = document.createElement('div');
    stage.className = 'texture-stage';
    stage.innerHTML = `<div class="tex-hall"></div><div class="tex-cloud"></div><div class="tex-thunder"></div><canvas class="tex-noise" id="noiseCanvas"></canvas><div class="tex-beam"></div><div class="tex-vignette"></div><div class="tex-frame"></div>`;
    document.body.insertBefore(stage, document.body.firstChild);
  }

  function injectHeroArt() {
    const marks = { overview: '天章', run: '议政', designer: '设计', institutions: '法度', ledger: '官制', archive: '史官' };
    const slogans = {
      overview: '奉天承运 · 制度立，则天下治',
      run: '朕躬临朝 · 御览万机',
      designer: '制随时变 · 法由人立',
      institutions: '法者 · 天下之程式',
      ledger: '观历代之制 · 知兴替之由',
      archive: '史笔如铁 · 留痕可考'
    };
    $$('.hero').forEach(h => {
      if (h.querySelector('.hero-emblem')) return;
      const vid = h.closest('.view') ? h.closest('.view').id : 'overview';
      const mark = document.createElement('div'); mark.className = 'hero-mark';
      mark.innerHTML = `<span>${marks[vid] || '天章'}</span>`;
      const first = h.querySelector('div');
      if (first && !first.querySelector('.hero-slogan')) {
        const sl = document.createElement('div'); sl.className = 'hero-slogan';
        sl.textContent = slogans[vid] || slogans.overview;
        first.appendChild(sl);
      }
      const em = document.createElement('div'); em.className = 'hero-emblem';
      const ticks = Array.from({ length: 24 }, (_, i) => {
        const a = i * 15 * Math.PI / 180, r1 = 58, r2 = i % 6 === 0 ? 66 : 62;
        return `<line x1="${(70 + r1 * Math.cos(a)).toFixed(1)}" y1="${(70 + r1 * Math.sin(a)).toFixed(1)}" x2="${(70 + r2 * Math.cos(a)).toFixed(1)}" y2="${(70 + r2 * Math.sin(a)).toFixed(1)}" stroke="rgba(200,161,93,${i % 6 === 0 ? .55 : .25})" stroke-width="1"/>`;
      }).join('');
      em.innerHTML = `<svg viewBox="0 0 140 140" aria-hidden="true">
        <circle cx="70" cy="70" r="62" fill="none" stroke="rgba(200,161,93,.28)" stroke-width="1"/>
        <g class="spin">
          <circle cx="70" cy="70" r="52" fill="none" stroke="rgba(200,161,93,.5)" stroke-width="1" stroke-dasharray="2 6"/>
          <circle cx="70" cy="70" r="44" fill="none" stroke="rgba(110,167,146,.34)" stroke-width="1" stroke-dasharray="16 8"/>
          ${ticks}
        </g>
        <circle cx="70" cy="70" r="30" fill="rgba(9,16,14,.72)" stroke="rgba(184,67,47,.75)" stroke-width="1.2"/>
        <text x="70" y="82" text-anchor="middle" font-size="30" font-family="Georgia,serif" fill="#e8cb93">章</text>
      </svg>`;
      h.appendChild(mark); h.appendChild(em);
    });
  }

  /* ---------------- 动态层（复用已验收的噪声雾 / 粒子 / 曲线 / 脉冲） ---------------- */
  const canvas = $('#signalCanvas');
  const ctx = canvas ? canvas.getContext('2d') : null;
  let signalNodes = [], pulses = [], noisePhase = 0, frame = 0;
  const noiseCanvas = document.createElement('canvas'); noiseCanvas.width = 128; noiseCanvas.height = 72;
  const nctx = noiseCanvas.getContext('2d');
  const seed = Array.from({ length: 256 }, () => Math.random());
  const hash = (x, y) => seed[((x * 57 + y * 131) & 255)] || 0;
  const smooth = t => t * t * (3 - 2 * t);
  function valueNoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    const u = smooth(xf), v = smooth(yf);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
  function fbm(x, y) { let s = 0, a = .5; for (let i = 0; i < 4; i++) { s += a * valueNoise(x, y); x *= 2; y *= 2; a *= .5; } return s; }
  function drawNoise(t) {
    const img = nctx.createImageData(128, 72), d = img.data;
    const p = noisePhase + t * .00008;
    for (let y = 0; y < 72; y++) for (let x = 0; x < 128; x++) {
      const n = fbm(x * .045 + p, y * .05 + Math.sin(p * .7) * .6);
      const v = Math.max(0, (n - .42)) * 2.2;
      const i = (y * 128 + x) * 4;
      d[i] = 90 + v * 60; d[i + 1] = 150 + v * 70; d[i + 2] = 130 + v * 55;
      d[i + 3] = Math.min(150, v * 190);
    }
    nctx.putImageData(img, 0, 0);
    const nc = $('#noiseCanvas');
    if (nc) { const c = nc.getContext('2d'); nc.width = 128; nc.height = 72; c.filter = 'blur(6px)'; c.drawImage(noiseCanvas, 0, 0); }
  }
  function resizeSignal() {
    if (!canvas) return;
    canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    signalNodes = Array.from({ length: 72 }, () => ({ x: Math.random() * innerWidth, y: Math.random() * innerHeight, phase: Math.random() * 6.28, speed: .18 + Math.random() * .65 }));
  }
  function pulseAt(x, y) { pulses.push({ x, y, r: 4, a: 1 }); if (pulses.length > 8) pulses.shift(); }
  function drawSignal(t) {
    if (!ctx || !D.motion) { requestAnimationFrame(drawSignal); return; }
    const w = innerWidth, h = innerHeight;
    ctx.clearRect(0, 0, w, h);
    if (++frame % 3 === 0) drawNoise(t);
    ctx.save(); ctx.globalAlpha = .62; ctx.imageSmoothingEnabled = true;
    ctx.filter = 'blur(22px)'; ctx.drawImage(noiseCanvas, 0, 0, w, h); ctx.restore();
    for (let k = 0; k < 5; k++) {
      ctx.strokeStyle = `rgba(214,184,128,${.085 + .04 * Math.sin(t * .0004 + k)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const yo = h * (.18 + k * .16), amp = 40 + k * 14;
      ctx.moveTo(-30, yo);
      ctx.bezierCurveTo(w * .3, yo + amp + Math.sin(t * .0003 + k) * 22, w * .68, yo - amp, w + 30, yo + Math.sin(t * .0005 + k) * 30);
      ctx.stroke();
    }
    for (let i = 0; i < signalNodes.length; i++) {
      const a = signalNodes[i]; a.y -= a.speed * .16; if (a.y < -20) a.y = h + 20;
      const pulse = (Math.sin(t * .001 + a.phase) + 1) / 2;
      ctx.fillStyle = `rgba(236,222,190,${.14 + .4 * pulse})`;
      ctx.beginPath(); ctx.arc(a.x, a.y, 1.1 + 2.1 * pulse, 0, Math.PI * 2); ctx.fill();
      if (i % 2 === 0) {
        const b = signalNodes[(i + 7) % signalNodes.length], dd = Math.hypot(a.x - b.x, a.y - b.y);
        if (dd < 250) {
          ctx.strokeStyle = `rgba(200,170,118,${.17 * (1 - dd / 250)})`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          const q = ((t * .00035 + i * .13) % 1);
          ctx.fillStyle = `rgba(232,196,130,${.78 * (1 - q)})`;
          ctx.beginPath(); ctx.arc(a.x + (b.x - a.x) * q, a.y + (b.y - a.y) * q, 2.2, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    pulses = pulses.filter(p => p.a > .01);
    pulses.forEach(p => {
      p.r += 3.4; p.a *= .955;
      ctx.strokeStyle = `rgba(200,120,85,${p.a * .4})`; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = `rgba(226,192,132,${p.a * .24})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * .6, 0, Math.PI * 2); ctx.stroke();
    });
    document.documentElement.style.setProperty('--scan-y', (48 + Math.sin(t * .0006) * 2) + '%');
    document.documentElement.style.setProperty('--mist-y', `${Math.sin(t * .00035) * 14}px`);
    document.documentElement.style.setProperty('--grid-y', `${Math.sin(t * .0005) * 16}px`);
    requestAnimationFrame(drawSignal);
  }

  /* ---------------- 渲染：顶栏 / 侧刊 ---------------- */
  function renderTopbar() {
    if (!D.state) return;
    const a = D.state.adapter;
    const chip = $('#runtimeChip');
    const deg = a.mode === 'degraded';
    chip.textContent = `运行时 · ${a.label} / ${deg ? '降级（缺 ' + a.missingLabels.join('、') + '）' : '完整'}`;
    chip.classList.toggle('degraded', deg);
    chip.classList.toggle('ok', !deg);
  }

  function renderSidebarNote() {
    const s = D.state.stats;
    const el = $('#sidebarNoteText'); if (!el) return;
    if (!D.state.runs.length) {
      el.textContent = '尚无运行。在 DSH 对话里让天章开朝，例如「用三省六部帮我完成……」，这里会实时显示奏折与御令。';
    } else {
      el.textContent = `在办 ${s.active} 案 · 待御批 ${s.awaiting} 件 · 已成案 ${s.completed} 件 · 累计事件 ${s.events} 条。` + (s.awaiting ? '有御批待决，请移步运行页裁决。' : '');
    }
  }

  /* ---------------- 渲染：总览 ---------------- */
  function renderStats() {
    const s = D.state.stats, a = D.state.adapter;
    const pad = n => String(n).padStart(2, '0');
    $('#statGrid').innerHTML = `
      <div class="stat"><div class="label">在办运行</div><div class="value">${pad(s.active)}</div><div class="detail">待御批 ${s.awaiting} 件 · 受阻 ${s.blocked} 件</div></div>
      <div class="stat"><div class="label">已成案</div><div class="value">${pad(s.completed)}</div><div class="detail">共 ${s.total} 案 · 自定义制度 ${s.systems} 版</div></div>
      <div class="stat"><div class="label">启用制度</div><div class="value">${pad(s.institutionsEnabled)}</div><div class="detail">共 ${D.state.institutions.length} 项 · 下一案生效</div></div>
      <div class="stat"><div class="label">当前运行时</div><div class="value">DSH</div><div class="detail">${esc(a.label)} · ${a.mode === 'degraded' ? '降级：缺 ' + esc(a.missingLabels.join('、')) : '完整能力'}</div></div>`;
    $$('#statGrid .stat').forEach((el, i) => {
      if (i >= 3) return;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'spark'); svg.setAttribute('viewBox', '0 0 94 30');
      const pts = [22, 18, 24, 12, 16, 9, 13, 6].map((v, k) => `${k * 13 + 2},${v + (i % 2) * 3}`).join(' ');
      svg.innerHTML = `<polyline points="${pts}" fill="none" stroke="rgba(168,61,50,.6)" stroke-width="1.3"/>`;
      el.appendChild(svg);
    });
  }

  function renderScopeBar() {
    const host = $('#scopeBar'); if (!host || !D.state) return;
    const sess = D.state.session;
    const globalSys = D.state.settings.defaultSystemId ? systemById(D.state.settings.defaultSystemId) : null;
    const globalTpl = D.state.templates.find(t => t.id === D.state.settings.defaultTemplate);
    const globalName = globalSys ? globalSys.name : (globalTpl ? globalTpl.name : D.state.settings.defaultTemplate);
    const sessSys = sess && sess.systemId ? systemById(sess.systemId) : null;
    const sessTpl = sess && sess.templateId ? D.state.templates.find(t => t.id === sess.templateId) : null;
    const sessName = sessSys ? sessSys.name : (sessTpl ? sessTpl.name : null);
    const canSession = !!SESSION_ID;
    host.innerHTML = `
      <div class="scope-left">
        <span class="scope-label">应用范围</span>
        <button type="button" class="scope-btn${D.scope === 'global' ? ' active' : ''}" data-scope="global">全局默认</button>
        <button type="button" class="scope-btn${D.scope === 'session' ? ' active' : ''}" data-scope="session"${canSession ? '' : ' disabled title="请在 DSH 对话内点击右下角「章」打开本页，才能仅对当前对话应用"'}>仅当前对话</button>
      </div>
      <div class="scope-hint">${canSession
        ? (sessName ? `当前对话已单独指定：<b>${esc(sessName)}</b>　<button type="button" class="link-btn" data-clear-session="1">恢复跟随全局</button>` : `当前对话未单独指定，跟随全局默认「<b>${esc(globalName)}</b>」`)
        : `当前为独立页面，只能修改全局默认；在 DSH 对话内点右下角「章」打开可仅对当前对话应用`}</div>`;
  }

  function renderTemplates() {
    const grid = $('#templateGrid'); if (!grid) return;
    const scope = D.scope === 'session' && SESSION_ID ? 'session' : 'global';
    grid.innerHTML = D.state.templates.map(t => {
      const central = t.positions.filter(p => p.central).slice(0, 1);
      const rest = t.positions.filter(p => !p.central).slice(0, 2);
      const show = [...central, ...rest];
      const on = scope === 'session' ? !!t.sessionSelected : !!t.selected;
      const label = scope === 'session'
        ? (on ? '当前对话使用中 · →' : '仅当前对话应用 · →')
        : (on ? '当前全局默认 · →' : '设为全局默认 · →');
      return `<article class="template${on ? ' selected' : ''}" data-seal="${esc(t.seal)}" data-tpl="${esc(t.id)}" role="button" tabindex="0" aria-pressed="${on ? 'true' : 'false'}">
        <div class="era">${esc(t.era)}${scope === 'session' && t.sessionSelected ? ' · 本对话' : ''}</div>
        <h4>${esc(t.name)}</h4>
        <p>${esc(t.desc)}</p>
        <div class="mini-map">${show.map(p => `<div class="mini-node${p.central ? ' central' : ''}">${esc(p.name.length > 3 ? p.name.slice(0, 3) : p.name)}</div>`).join('')}</div>
        <div class="select-label">${label}</div>
      </article>`;
    }).join('');
  }

  function runRow(r, selected = false) {
    const pillClass = r.status === 'completed' ? 'jade' : (r.status === 'awaiting_imperial' || r.status === 'blocked') ? 'red' : r.status === 'paused' ? 'gold' : 'ink';
    return `<div class="run-row${selected ? ' selected' : ''}" data-run="${esc(r.id)}" role="button" tabindex="0">
      <div>
        <div class="run-row-title">${esc(r.title)}<span class="pill ${pillClass}">${esc(r.statusLabel)}</span>${r.confidential ? '<span class="pill red">机密</span>' : ''}</div>
        <div class="run-row-meta">${esc(r.systemName)} · ${esc(r.templateName)} · ${esc(r.stageTitle)}（${r.progress}%）· 检查点 ${r.checkpoints} · 事件 ${r.eventCount} · 更新 ${fmtTime(r.updatedAt)}</div>
      </div>
      <div class="run-row-side"><div class="run-meter"><i style="width:${r.progress}%"></i></div><span class="run-row-time">${r.mode === 'degraded' ? '降级' : '完整'}</span></div>
    </div>`;
  }

  function renderRecentRuns() {
    const host = $('#recentRuns'); if (!host) return;
    const runs = D.state.runs.slice(0, 5);
    if (!runs.length) {
      host.innerHTML = `<div class="empty-state"><strong>朝堂未升，尚无运行</strong>
        <p>在 DSH 对话中调用天章开朝即可：例如「用<code>三省六部</code>帮我完成一份新品发布方案」。也可以先在制度图鉴里选定默认模板，再在对话中对 Agent 说「以天章按默认制度办理：……」。<br>开朝后，本案的阶段、封驳、监察、御令与检查点会实时出现在这里。</p></div>`;
      return;
    }
    host.innerHTML = `<div class="run-list">${runs.map(r => runRow(r, false)).join('')}</div>`;
  }

  /* ---------------- 渲染：制度模块 ---------------- */
  function renderInstitutions() {
    const list = D.state.institutions;
    const enabled = list.filter(i => i.enabled).length;
    const a = D.state.adapter;
    $('#instNotice').innerHTML = `已启用 <b>${enabled}</b> / ${list.length} 项制度　　当前运行时：<b>${esc(a.label)}</b>（${a.mode === 'degraded' ? '降级 — ' + esc(a.missingLabels.join('、')) + ' 缺失' : '完整能力'}）　　开关在下一案生效`;
    const colA = list.filter((_, i) => i % 2 === 0), colB = list.filter((_, i) => i % 2 === 1);
    const ruleHtml = r => `<div class="rule${r.enabled ? '' : ' off'}" data-inst="${esc(r.id)}" role="button" tabindex="0" aria-pressed="${r.enabled ? 'true' : 'false'}">
      <span class="toggle"></span><strong>${esc(r.name)}</strong>
      <p>${esc(r.desc)}</p>
      <div class="impact">${esc(r.impact)} · ${esc(r.trigger)}</div>
      <span class="rule-effect">→ ${esc(r.effect)}</span>
    </div>`;
    $('#instGrid').innerHTML = `<div>${colA.map(ruleHtml).join('')}</div><div>${colB.map(ruleHtml).join('')}</div>`;

    const caps = Object.entries(a.capabilities).map(([k, v]) => `<span class="cap${v ? '' : ' missing'}" title="${v ? '当前运行时声明支持' : '当前运行时缺少，则相关制度降级'}">${esc(a.capLabels[k] || k)} · ${v ? '有' : '缺'}</span>`).join('');
    $('#adapterPanel').innerHTML = `<h3>${esc(a.label)} <span style="font:10px var(--mono);color:#8d8a7a;letter-spacing:.14em">· 适配器能力清单</span></h3>
      <div class="caption">${esc(a.subtitle || '当前 DSH 会话')} · ${a.mode === 'full' ? '完整能力' : '降级运行（如实标注，不影响开朝）'}</div>
      <div class="capability-strip">${caps}</div>
      <p class="adapter-note">${esc(a.explanation)}</p>
      <p class="adapter-note">说明：天章以插件形式运行在当前 DSH 会话内，不拦截模型对其他工具的调用；需要硬拦截的制度因此转为事后复核。降级只影响制度执行的刚性，不影响开朝、封驳、监察、御批与回滚。</p>
      ${subagentBlock(a.subagents)}`;
  }

  /* 宿主真实子智能体（ctx.subagents）能力块：仪表盘如实显示可用提供方。 */
  function subagentBlock(sa) {
    if (!sa) return '';
    if (!sa.available) return `<div class="adapter-subagent off"><b>真实子智能体：不可用</b> — ${esc(sa.reason || '宿主未注册提供方')}。执行阶段仍可由模型自行逐项承办。</div>`;
    const rows = sa.providers.map(p => `<b>${esc(p.name)}</b>（${p.inheritsParentContext ? '继承父会话上下文' : '独立子会话'}${p.capabilities?.persona ? ' · 可配 persona' : ''}${p.capabilities?.toolFilter ? ' · 可限工具' : ''}）`).join('　');
    return `<div class="adapter-subagent"><b>真实子智能体：可用</b> — 提供方 ${rows}。执行阶段由 <code>tianzhang_dispatch</code> 通过宿主 subagent 服务派生独立子会话并回收产出，作为真实多智能体分办记入卷宗。</div>`;
  }

  /* ---------------- 渲染：历代总表 ---------------- */
  function renderLedger() {
    const host = $('#ledgerHost'); if (!host) return;
    const { cols, rows } = D.state.ledger;
    const def = D.state.settings.defaultTemplate;
    const defName = (D.state.templates.find(t => t.id === def) || {}).name || def;
    const eff = (D.state.session && D.state.session.effectiveTemplate) || def;
    const effName = (D.state.session && D.state.session.effectiveName) || (D.state.templates.find(t => t.id === eff) || {}).name || eff;
    host.innerHTML = `<div class="ledger-wrap"><div class="ledger" role="table" aria-label="历代官制总表">
      <div class="ledger-row ledger-head"><div class="era-cell">朝代</div>${cols.map(c => `<div>${esc(c)}</div>`).join('')}</div>
      ${rows.map(r => `<div class="ledger-row${r.key === eff ? ' current' : ''}"><div class="era-cell">${esc(r.era)}</div>${r.cells.map(c => `<div class="${c === '—' ? 'dash' : ''}">${esc(c)}</div>`).join('')}</div>`).join('')}
    </div>
    <div class="ledger-legend"><span><i class="lg-red"></i>当前生效底本对应朝代</span><span><i class="lg-gold"></i>当前生效：${esc(effName)}${D.state.session && (D.state.session.templateId || D.state.session.systemId) ? '（当前对话指定）' : '（全局默认）'}</span><span>据正史《百官志》《职官志》与通行说法整理；夏商西周多据文献、卜辞与金文</span></div></div>`;
  }

  /* ---------------- 渲染：运行页 ---------------- */
  function delegationPanel(run) {
    const list = (run.delegations || []).slice().reverse();
    const rows = list.map(d => {
      const ok = d.status === 'completed';
      const secs = (Number(d.durationMs || 0) / 1000).toFixed(1);
      return `<div class="dlg-card${ok ? '' : ' failed'}">
        <div class="dlg-head"><span class="dept-tag">${esc(d.dept || '未定部')}</span><strong>${esc(d.label || shorten(d.task, 40))}</strong>
          <span class="status ${ok ? 'ok' : 'degraded'}">${ok ? '子智能体办竣' : '未竟 · ' + esc(d.stopReason || 'error')}</span></div>
        <div class="dlg-meta">${esc(d.id || '')} · 第 ${esc(d.round || 1)} 轮 · ${esc(d.provider || 'spawn')}${d.subagentRunId ? ' · 子会话 ' + esc(d.subagentRunId) : ''} · ${secs}s${d.task ? ' · ' + esc(shorten(d.task, 46)) : ''}</div>
        ${ok ? `<pre class="dlg-text">${esc(d.text || '（空产出）')}</pre>` : `<p class="caption">${esc(d.error || d.diagnostic || d.stopReason || '子智能体未竟')}</p>`}
      </div>`;
    }).join('');
    return `<div class="panel"><h3>遣使分办 · 真实子智能体</h3>
      <div class="caption">执行阶段由 <code>tianzhang_dispatch</code> 经 DSH subagent 服务派生的独立子会话（各自上下文与工具权限）；每个子会话的交付全文回收后记入此卷，全部办竣则自动呈报进入监察。</div>
      ${rows ? `<div class="dlg-list">${rows}</div>` : '<p class="caption dlg-empty">尚无遣使记录。到执行阶段时，在 DSH 对话中让 Agent 调用 tianzhang_dispatch，这里会列出每路子智能体的子会话 id、耗时与产出全文；模型自己逐项承办的产出则显示在「分项与产出」。</p>'}
    </div>`;
  }

  function agentMonitorPanel(run) {
    const dlgs = run.delegations || [];
    const done = dlgs.filter(d => d.status === 'completed').length;
    const failed = dlgs.filter(d => d.status === 'failed').length;
    const latestByKey = new Map();
    dlgs.forEach(d => latestByKey.set(d.key || d.task, d));
    const plan = run.scratch.plan || [];
    const tasks = plan.length ? plan.map((p, i) => {
      const d = latestByKey.get(p.id) || latestByKey.get(p.task);
      const status = d ? d.status : 'pending';
      return { id: p.id || `item-${i + 1}`, dept: p.dept || '未定部', task: p.task || '未命名分项', status, detail: d ? (d.subagentRunId || d.provider || '子智能体') : '等待遣使' };
    }) : dlgs.map(d => ({ id: d.key || d.id, dept: d.dept, task: d.label || d.task, status: d.status, detail: d.subagentRunId || d.provider || '子智能体' }));
    const taskLabel = { completed: '办竣', failed: '未竟', pending: '待办' };
    const taskRows = tasks.slice(-30).map(t => `<div class="agent-task ${t.status}">
      <span class="agent-task-dot"></span>
      <div class="agent-task-body"><div class="agent-task-head"><b>${esc(t.dept)}</b><span>${taskLabel[t.status] || esc(t.status)}</span></div>
      <div class="agent-task-title">${esc(shorten(t.task, 42))}</div><small>${esc(t.id)} · ${esc(t.detail)}</small></div>
    </div>`).join('');
    const stageNodes = run.stages.map((s, i) => {
      const isDone = run.status === 'completed' || i < run.stageIndex;
      const isActive = run.status !== 'completed' && i === run.stageIndex;
      return `<div class="agent-stage${isDone ? ' done' : ''}${isActive ? ' active' : ''}"><span>${pad2(i + 1)}</span><b>${esc(STAGE_SHORT[s.kind] || s.kind)}</b></div>`;
    }).join('');
    const roster = run.positions.map(p => {
      const hosted = run.stages.map((s, i) => ({ s, i })).filter(x => x.s.positionId === p.id);
      const isActive = hosted.some(x => x.i === run.stageIndex) && run.status !== 'completed';
      const isDone = run.status === 'completed' || hosted.some(x => x.i < run.stageIndex);
      const state = isActive ? 'active' : isDone ? 'done' : 'idle';
      const stateText = isActive ? '执政中' : isDone ? '已办' : '待命';
      return `<div class="agent-member ${state}"><span class="agent-member-dot"></span><div><strong>${esc(p.name)}<em>${esc(p.title)}</em></strong><small>${esc(p.holder.name)} · ${stateText}</small></div></div>`;
    }).join('');
    const activeCount = run.positions.filter(p => run.stages.some((s, i) => s.positionId === p.id && i === run.stageIndex) && run.status !== 'completed').length;
    return `<div class="panel agent-monitor">
      <div class="agent-monitor-head"><h3>智能体架构</h3><span class="pill ${run.status === 'running' ? 'gold' : run.status === 'completed' ? 'jade' : 'ink'}">${esc(run.statusLabel)}</span></div>
      <div class="caption">主理 Agent → 职位 Agent → 真实子智能体 · 每 5 秒同步</div>
      <div class="agent-kpis">
        <div><b>${activeCount}</b><span>执政职位</span></div>
        <div><b>${dlgs.length}</b><span>子智能体</span></div>
        <div><b>${done}</b><span>已办竣</span></div>
        <div><b>${run.progress}%</b><span>总进程</span></div>
      </div>
      <div class="agent-root"><span class="agent-root-seal">御</span><div><strong>主理 Agent</strong><small>${esc(run.currentPosition || '待命')} · ${esc(run.currentStageTitle || run.stageTitle)}</small></div></div>
      <div class="agent-stage-rail">${stageNodes}</div>
      <div class="agent-section-title"><span>职位架构</span><small>${run.positions.length} 个职位</small></div>
      <div class="agent-roster">${roster}</div>
      <div class="agent-section-title"><span>任务进程</span><small>${tasks.length ? `${done}/${tasks.length} 办竣${failed ? ` · ${failed} 未竟` : ''}` : '尚未拆分'}</small></div>
      <div class="agent-tasks">${taskRows || '<div class="agent-empty">起草阶段提交计划后，这里会显示分项；遣使结果实时回写。</div>'}</div>
    </div>`;
  }

  function renderRun() {
    const run = D.run;
    const heroSub = $('#runHeroSub');
    const main = $('#runMain'), aside = $('#runAside');
    if (!run) {
      if (heroSub) heroSub.textContent = D.state && D.state.runs.length ? '从下方选择一宗运行查看。' : '尚无运行在办。在 DSH 对话中让天章开朝后，这里会实时显示。';
      main.innerHTML = `<div class="empty-state"><strong>尚无奏折呈上</strong><p>在 DSH 对话中调用天章开朝即可，例如：「用<code>三省六部</code>帮我完成……」。开朝后，此页依次呈现：<br>① 当前阶段与诏令　② 奏折与事件流　③ 御前裁决与检查点　④ Agent 双层身份与任命。</p></div>` +
        (D.state && D.state.runs.length ? `<div class="panel" style="margin-top:16px"><h3>选择运行</h3><div class="caption">点击御览</div><div class="run-list">${D.state.runs.map(r => runRow(r, false)).join('')}</div></div>` : '');
      aside.innerHTML = '';
      return;
    }
    if (heroSub) heroSub.textContent = `${run.systemName} · ${run.templateName} · ${run.statusLabel} · ${run.stageTitle}（${run.progress}%）`;

    const stages = run.stages.map((s, i) => {
      const done = run.status === 'completed' || i < run.stageIndex;
      const active = run.status !== 'completed' && i === run.stageIndex;
      return `<div class="stage-step${done ? ' done' : ''}${active ? ' active' : ''}"><span class="idx">${pad2(i + 1)} · ${esc(KIND_LABEL[s.kind] || s.kind)}</span><span class="name">${esc(s.title.split(' · ')[0])}</span></div>`;
    }).join('');

    const cur = run.positions.find(p => p.name === run.currentPosition) || run.positions.find(p => p.id === (run.stages[run.stageIndex] || {}).positionId) || null;

    const constraints = run.task.constraints?.length ? `<p style="margin-top:8px">约束：${esc(run.task.constraints.join('；'))}${run.task.deliverable ? '　交付物：' + esc(run.task.deliverable) : ''}</p>` : (run.task.deliverable ? `<p style="margin-top:8px">交付物：${esc(run.task.deliverable)}</p>` : '');

    const events = run.events.slice().reverse().slice(0, 60).map(e => {
      const c = KIND_COLOR[e.kind] || KIND_COLOR.jade;
      return `<div class="event"><i class="event-dot" style="color:${c};background:${c}"></i><div><strong>${esc(e.title)}</strong><p>${esc(e.detail)}</p></div><time>${fmtClock(e.at)}</time></div>`;
    }).join('');

    const planRows = (run.scratch.plan || []).map(p => `<div class="kv-row"><span class="dept-tag">${esc(p.dept || '未定部')}</span><div><strong>${esc(p.task)}</strong><p>验收：${esc(p.deliverable || '—')}</p></div></div>`).join('');
    const artRows = (run.scratch.artifacts || []).map(a => `<div class="kv-row"><span class="dept-tag jade">产出</span><div><strong>${esc(a.name || a.path || '产出')}</strong><p>${esc([a.path, a.note].filter(Boolean).join(' · ') || '—')}</p></div></div>`).join('');
    const resultBlock = run.result ? `<div class="field" style="margin-top:14px"><label>成案</label><p class="caption">${esc(run.result.summary || '—')}${run.result.score != null ? `　考课 ${run.result.score}/5` : ''}　${run.result.via === 'imperial' ? '御批准奏' : '依例自动御准'}${run.confidential ? '　<span class="mask-inline">机密 · 总览与导出已打码</span>' : ''}</p></div>` : '';
    const noticeBlock = run.status === 'blocked' ? `<div class="notice danger"><strong>运行受阻：</strong>${esc(run.blockedReason || '制度结构不完整')}　可恢复：改用完整模板重新开朝，或为职位补回 DECOMPOSE_TASK 权力后重新运行。</div>` : '';

    main.innerHTML = `
      <div class="dispatch">
        <h3>${esc(run.title)}</h3>
        <p>${esc(run.task.objective)}</p>
        ${constraints}
        <div class="bar"><i style="width:${run.progress}%"></i></div>
        <div class="dispatch-meta"><span>阶段 <b>${Math.max(0, run.stageIndex + 1)}/${run.stagesCount}</b> · ${esc(run.stageTitle)}</span><span>状态 <b>${esc(run.statusLabel)}</b></span><span>检查点 <b>${run.checkpoints.length}</b></span></div>
        <div class="stage-strip">${stages}</div>
      </div>
      ${noticeBlock}
      <div class="section-head"><h3>奏折与事件</h3><span>${run.eventCount} 条 · 事件流可追溯 · 最新在上</span></div>
      <div class="event-list reveal-card">${events || '<div class="event"><div><strong>暂无事件</strong></div></div>'}</div>
      <div class="panel"><h3>当前诏令</h3><div class="caption">由天章引擎按当前阶段生成 · 对话中的 Agent 依此行动</div><pre class="directive-text">${esc(run.directive.text)}</pre></div>
      <div class="panel"><h3>分项与产出</h3><div class="caption">${(run.scratch.plan || []).length} 个分项 · ${(run.scratch.artifacts || []).length} 项产出${run.scratch.score != null ? ` · 考课等第 ${run.scratch.score}/5` : ''}</div>
        ${planRows || artRows ? `<div class="kv-list">${planRows}${artRows}</div>` : '<p class="caption">尚无分项与产出。起草阶段提交计划、执行阶段呈报产出后会出现在这里。</p>'}
        ${resultBlock}
      </div>
      ${delegationPanel(run)}`;

    /* ---- 右侧：御前裁决 ---- */
    const st = run.status;
    const terminal = st === 'completed' || st === 'cancelled';
    const blocked = st === 'blocked';
    const paused = st === 'paused';
    const dis = c => c ? ' disabled' : '';
    const cmdLog = (run.commands || []).slice(-8).reverse().map(c => {
      const note = c.payload?.note || c.payload?.reason || '';
      return `<div class="cmd-item"><span>${fmtClock(c.requestedAt)}</span><span>${CMD_LABEL[c.type] || c.type} · ${CMD_STATUS[c.status] || c.status}${note ? ' — ' + esc(note) : ''}</span><span>${esc(c.checkpointId || c.id)}</span></div>`;
    }).join('');
    const cps = (run.checkpoints || []).slice().reverse().map(cp => `<div class="checkpoint-row"><span class="cp-id">${esc(cp.id)}</span><div><strong>${esc(cp.label)}</strong><small>${fmtTime(cp.at)} · ${esc(KIND_LABEL[cp.stageKind] || cp.stageKind || '')}</small></div><button type="button" class="ghost" data-rollback="${esc(cp.id)}"${dis(blocked)}>回滚</button></div>`).join('');
    const staff = run.positions.filter(p => p.id !== 'emperor').map(p => `<div class="staff-row"><strong>${esc(p.name)}<em>${esc(p.title)}</em></strong><span>${esc(p.holder.name)}${p.holder.trial ? ' · 试任' : ''}</span></div>`).join('');
    const posOptions = run.positions.map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.title)}</option>`).join('');

    aside.innerHTML = `
      ${agentMonitorPanel(run)}
      <div class="command-panel">
        <h3>御前裁决</h3>
        <p>诏令即时保存并标注生效检查点，可随时回滚。在对话中也可以直接对 Agent 说「准奏 / 驳回 / 暂停 / 恢复」。</p>
        <div class="command-actions">
          <button type="button" data-cmd="approve"${dis(terminal || paused || blocked)}>准奏 · approve</button>
          <button type="button" data-cmd="reject"${dis(terminal || paused || blocked)}>驳回 · reject</button>
          <button type="button" data-cmd="pause"${dis(terminal || paused || blocked)}>暂停 · pause</button>
          <button type="button" data-cmd="resume"${dis(!paused)}>恢复 · resume</button>
          <button type="button" data-cmd="cancel"${dis(terminal)}>罢朝 · cancel</button>
          <button type="button" data-cmd="reopen"${dis(!terminal)}>重开 · reopen</button>
        </div>
        <input id="cmdNote" class="cmd-input" placeholder="批语 / 驳回理由 / 重开事由（可选）" autocomplete="off" />
        <p class="btn-row-hint">${st === 'awaiting_imperial' ? '本案正在等待御批，请陛下裁决。' : terminal ? '本案已结案，可重开；结案后只保留卷宗。' : paused ? '本案已暂停，下「恢复」御令后从当前阶段继续。' : '运行中预下「准奏 / 驳回」，会在御批检查点自动生效。'}</p>
        <div class="command-log">${cmdLog || '<p class="btn-row-hint" style="border:0">尚无御令记录。</p>'}</div>
      </div>
      <div class="panel">
        <h3>检查点</h3>
        <div class="caption">回滚只恢复阶段状态与底册，事件历史保留并追加记录</div>
        <div class="checkpoint-list">${cps || '<p class="caption">尚无检查点。</p>'}</div>
      </div>
      <div class="panel">
        <h3>Agent 双层身份</h3>
        <div class="caption">职位与权力层不变，只更换底层主官</div>
        ${cur ? `<div class="field"><label>当前执政 · Upper position</label><strong>${esc(cur.name)} · ${esc(cur.title)}</strong><p class="caption">${esc(cur.duty)}　权力：${esc((cur.powers || []).join('、'))}</p></div>
        <div class="field"><label>底层身份 · Lower identity</label><strong>${esc(cur.holder.name)}${cur.holder.trial ? '（试任）' : ''}</strong><p class="caption">${esc(cur.holder.persona || '—')}</p></div>` : ''}
        <div class="staff-list">${staff}</div>
        <div class="field"><label>下诏任命</label>
          <div class="appoint-grid">
            <div class="field"><select id="appointPos">${posOptions}</select></div>
            <div class="field"><input id="appointName" placeholder="新主官姓名" autocomplete="off" /></div>
            <div class="field full"><input id="appointPersona" placeholder="性情与工作方式（可选）" autocomplete="off" /></div>
          </div>
          <button type="button" class="primary mini-btn" id="appointBtn"${dis(blocked || !run.institutions.appointment)}>任命 · appoint</button>
          <p class="btn-row-hint">${run.institutions.appointment ? `保留职位与权力，仅替换底层 Agent 身份${run.institutions.exam ? '；科举制已启用，新官先试任，成案后转正。' : '。'}` : '「选官与任命」制度当前停用，无法更换主官；可在「制度模块」中启用。'}</p>
        </div>
      </div>`;
  }

  /* ---------------- 渲染：卷宗 ---------------- */
  function renderArchive() {
    const list = D.state.runs || [];
    const listHost = $('#archiveList'), detailHost = $('#archiveDetail');
    if (!listHost || !detailHost) return;
    listHost.innerHTML = `<div class="panel archive-list-panel"><h3>卷宗目录</h3><div class="caption">共 ${list.length} 案 · 点击查看成案卷宗</div>
      ${list.length ? `<div class="run-list">${list.map(r => runRow(r, r.id === D.archiveRunId)).join('')}</div>` : '<p class="caption">尚无卷宗。开朝并办结一案后会出现在这里。</p>'}</div>`;
    const run = D.archiveDetail;
    if (!run) { detailHost.innerHTML = `<div class="panel"><h3>成案卷宗</h3><div class="caption">选择左侧一案查看</div><p class="caption">尚无运行记录。</p></div>`; return; }
    const plan = (run.scratch.plan || []).map(p => `<div class="kv-row"><span class="dept-tag">${esc(p.dept || '未定部')}</span><div><strong>${esc(p.task)}</strong><p>验收：${esc(p.deliverable || '—')}</p></div></div>`).join('');
    const arts = (run.scratch.artifacts || []).map(a => `<div class="kv-row"><span class="dept-tag jade">产出</span><div><strong>${esc(a.name || '产出')}</strong><p>${esc([a.path, a.note].filter(Boolean).join(' · ') || '—')}</p></div></div>`).join('');
    const merits = Object.values(run.merits || {}).map(m => `<div class="kv-row"><span class="dept-tag">记功</span><div><strong>${esc(m.position)} · ${esc(m.holder)}</strong><p>累计 ${m.count} 次</p></div></div>`).join('');
    const dlgs = (run.delegations || []).length ? (run.delegations || []).map(d => `<div class="kv-row"><span class="dept-tag${d.status === 'completed' ? ' jade' : ''}">${d.status === 'completed' ? '遣使' : '未竟'}</span><div><strong>${esc(d.dept)} · ${esc(d.label || shorten(d.task, 36))}</strong><p>${esc(d.provider || 'spawn')}${d.subagentRunId ? ' · 子会话 ' + esc(d.subagentRunId) : ''} · ${(Number(d.durationMs || 0) / 1000).toFixed(1)}s · ${esc(shorten(d.text || d.error || d.stopReason || '—', 120))}</p></div></div>`).join('') : '';
    const instNames = D.state.institutions.filter(i => run.institutions?.[i.id]).map(i => i.name).join(' · ');
    detailHost.innerHTML = `<div class="panel archive-detail"><h3>${esc(run.title)}</h3><div class="caption">${esc(run.id)} · ${esc(run.systemName)}${run.systemVersion ? ' v' + run.systemVersion : ''} · ${esc(run.statusLabel)} · ${run.eventCount} 条事件 · 检查点 ${run.checkpoints.length}</div>
      <div class="field"><label>任务</label><p class="caption">${esc(run.task.objective)}</p></div>
      ${run.status === 'blocked' ? `<div class="notice danger"><strong>运行受阻：</strong>${esc(run.blockedReason || '')}</div>` : ''}
      ${run.result ? `<div class="field"><label>成案结论</label><p class="caption">${esc(run.result.summary || '—')}　${run.result.via === 'imperial' ? '御批准奏' : '依例自动御准'}${run.result.score != null ? ` · 考课 ${run.result.score}/5` : ''}${run.confidential ? ' · <span class="mask-inline">机密 · 已打码</span>' : ''}（草诏 ${run.result.rounds.draft} 稿 · 封驳 ${run.result.rounds.review} 次 · 整改 ${run.result.rounds.rework} 次）</p></div>` : ''}
      ${plan || arts ? `<div class="field"><label>分项与产出</label><div class="kv-list">${plan}${arts}</div></div>` : ''}
      ${merits ? `<div class="field"><label>记功 · 奖励与晋升</label><div class="kv-list">${merits}</div></div>` : ''}
      ${dlgs ? `<div class="field"><label>遣使分办 · 子智能体（${run.delegations.length} 路）</label><div class="kv-list">${dlgs}</div></div>` : ''}
      <div class="field"><label>制度快照</label><p class="caption">${esc(instNames || '无')}<br>运行时：${esc(run.mode === 'degraded' ? '降级（' + run.degradation + '）' : '完整')}</p></div>
      <div class="side-buttons">
        <a class="ghost export-link" href="${API}/runs/${encodeURIComponent(run.id)}/export" download="tianzhang-${esc(run.id)}.jsonl">导出 JSONL</a>
        <button type="button" class="primary" data-open-run="${esc(run.id)}">御览此案</button>
      </div>
    </div>`;
  }

  /* ============================================================
   * 制度设计器：图形交互（拖动 / 连线 / 增删 / 改权 / 阶段）+ 导出导入
   * 参考 Langflow / Flowise / n8n 的开源画布惯例：节点拖动、拉线连接、
   * 实时校验、模板库、JSON 导出导入与版本化。
   * ============================================================ */
  const STAGE_KINDS = ['draft', 'review', 'execute', 'supervise', 'confirm'];
  const STAGE_SHORT = { draft: '起草', review: '复核', execute: '执行', supervise: '监察', confirm: '御批' };
  const STAGE_BADGE = { draft: '', review: 'review', execute: 'execute', supervise: '', confirm: '' };

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function templateById(id) { return ((D.state && D.state.templates) || []).find(t => t.id === id) || null; }
  function systemById(id) { return ((D.state && D.state.systems) || []).find(s => s.id === id) || null; }

  function designFromTemplate(tpl) {
    return {
      name: `${tpl.name} · 自定义`,
      baseTemplate: tpl.id,
      note: '',
      holderOverrides: [], powerOverrides: [], removePositionIds: [], positionOverrides: [], extraPositions: [],
      relations: clone(tpl.relations || []),
      depts: clone(tpl.depts || []),
      stageOverrides: {},
      institutionOverrides: {}
    };
  }

  function designFromSystem(sys) {
    const tpl = templateById(sys.baseTemplate);
    return {
      name: sys.name,
      baseTemplate: sys.baseTemplate,
      note: sys.note || '',
      holderOverrides: clone(sys.holderOverrides || []),
      powerOverrides: clone(sys.powerOverrides || []),
      removePositionIds: clone(sys.removePositionIds || []),
      positionOverrides: clone(sys.positionOverrides || []),
      extraPositions: clone(sys.extraPositions || []),
      relations: clone(Array.isArray(sys.relations) ? sys.relations : ((tpl && tpl.relations) || [])),
      depts: clone(Array.isArray(sys.depts) ? sys.depts : ((tpl && tpl.depts) || [])),
      stageOverrides: clone(sys.stageOverrides || {}),
      institutionOverrides: clone(sys.institutionOverrides || {})
    };
  }

  function designDraftPayload() {
    const d = D.design.draft;
    const out = {
      name: String(d.name || '').trim() || '未命名制度',
      baseTemplate: d.baseTemplate,
      note: d.note || '',
      holderOverrides: d.holderOverrides, powerOverrides: d.powerOverrides,
      removePositionIds: d.removePositionIds, positionOverrides: d.positionOverrides,
      extraPositions: d.extraPositions, relations: d.relations, depts: d.depts,
      stageOverrides: d.stageOverrides, institutionOverrides: d.institutionOverrides
    };
    if (D.design.source.kind === 'system') out.id = D.design.source.id;
    return out;
  }

  /* 本地即时解析（用于拖动与渲染；权威校验仍由后端 /systems/preview 给出）。 */
  function computeDraftPositions() {
    const d = D.design.draft;
    const base = templateById(d.baseTemplate) || (D.state.templates[0] || { positions: [], stages: [], relations: [], depts: [] });
    const removed = new Set(d.removePositionIds || []);
    const list = base.positions.filter(p => !removed.has(p.id)).map(p => ({ ...p, holder: { ...p.holder }, powerIds: [...p.powerIds], extra: false }));
    const map = Object.fromEntries(list.map(p => [p.id, p]));
    for (const ov of d.positionOverrides || []) {
      const p = map[ov.positionId]; if (!p) continue;
      for (const k of ['name', 'title', 'duty']) if (ov[k] !== undefined && String(ov[k]).trim()) p[k] = ov[k];
      if (Number.isFinite(Number(ov.x))) p.x = Number(ov.x);
      if (Number.isFinite(Number(ov.y))) p.y = Number(ov.y);
    }
    for (const h of d.holderOverrides || []) {
      const p = map[h.positionId]; if (p) p.holder = { name: h.name, persona: h.persona || p.holder.persona };
    }
    for (const pw of d.powerOverrides || []) {
      const p = map[pw.positionId]; if (!p) continue;
      for (const r of pw.remove || []) p.powerIds = p.powerIds.filter(x => x !== r);
      for (const a of pw.add || []) if (!p.powerIds.includes(a)) p.powerIds.push(a);
    }
    for (const ex of d.extraPositions || []) {
      if (map[ex.id]) continue;
      const np = {
        id: ex.id, name: ex.name, title: ex.title || '主事', duty: ex.duty || '待定义职责',
        powerIds: [...(ex.powerIds || ['EXECUTE'])],
        holder: { name: (ex.holder && ex.holder.name) || '主事', persona: (ex.holder && ex.holder.persona) || '' },
        x: Number.isFinite(Number(ex.x)) ? Number(ex.x) : 300, y: Number.isFinite(Number(ex.y)) ? Number(ex.y) : 320,
        central: !!ex.central, extra: true
      };
      list.push(np); map[np.id] = np;
    }
    return { base, list, map };
  }

  function computeDraftStages() {
    const d = D.design.draft;
    const { base, map } = computeDraftPositions();
    return (base.stages || []).map(st => {
      const ov = (d.stageOverrides || {})[st.kind] || {};
      const out = { ...st };
      if (ov.positionId) out.positionId = ov.positionId;
      if (ov.title) out.title = ov.title;
      if (ov.focus) out.focus = ov.focus;
      return out;
    }).map(st => ({ ...st, missing: !map[st.positionId] }));
  }

  function stageHostsOf(posId) {
    return computeDraftStages().filter(st => st.positionId === posId).map(st => st.kind);
  }

  function ensureDesigner() {
    if (!D.state) return;
    if (D.design && D.design.draft) return;
    if (!D.design) D.design = { history: [], previewTimer: 0, previewToken: 0, editingField: false };
    let source;
    if (D.state.settings.defaultSystemId && systemById(D.state.settings.defaultSystemId)) {
      source = { kind: 'system', id: D.state.settings.defaultSystemId };
    } else {
      source = { kind: 'template', id: D.state.settings.defaultTemplate || (D.state.templates[0] && D.state.templates[0].id) };
    }
    loadDesignSource(source, true);
  }

  function loadDesignSource(source, silent = false) {
    if (!D.state) return;
    let draft = null, label = '';
    if (source.kind === 'system') {
      const sys = systemById(source.id);
      if (sys) { draft = designFromSystem(sys); label = `自定义制度「${sys.name}」v${sys.version}`; }
      else { source = { kind: 'template', id: D.state.settings.defaultTemplate || D.state.templates[0].id }; }
    }
    if (!draft) {
      const tpl = templateById(source.id) || D.state.templates[0];
      source = { kind: 'template', id: tpl.id };
      draft = designFromTemplate(tpl);
      label = `内置模板「${tpl.name}」`;
    }
    Object.assign(D.design, {
      source: { ...source }, draft, loadedLabel: label,
      selectedPosId: null, selectedEdge: null, connectFrom: null, connectMode: false,
      dirty: false, history: [], resolved: null, editingField: false
    });
    renderDesigner();
    requestAnimationFrame(fitDesignCanvas);
    schedulePreview();
    if (!silent) toast(`已载入${label}`);
  }

  function pushDesignHistory() {
    const d = D.design; if (!d || !d.draft) return;
    d.history.push(JSON.stringify(d.draft));
    if (d.history.length > 40) d.history.shift();
  }
  function beginDesignEdit() {
    const d = D.design; if (!d || !d.draft) return;
    if (!d.editingField) { pushDesignHistory(); d.editingField = true; }
  }
  function markDesignDirty() {
    const d = D.design; if (!d) return;
    d.dirty = true;
    renderDesignStatus();
    schedulePreview();
  }

  function schedulePreview() {
    const d = D.design; if (!d || !d.draft) return;
    clearTimeout(d.previewTimer);
    d.previewTimer = setTimeout(async () => {
      const token = ++d.previewToken;
      try {
        const res = await api('/systems/preview', { method: 'POST', body: { system: designDraftPayload() } });
        if (token !== d.previewToken) return;
        d.resolved = res.resolved;
        renderDesignIssues();
        const ae = document.activeElement;
        if (!ae || !ae.closest || !ae.closest('#designStages')) renderDesignStages();
      } catch (e) { /* 预览失败不打断编辑 */ }
    }, 180);
  }

  /* ---------- 设计器渲染 ---------- */
  function renderDesigner() {
    if (!D.design || !D.design.draft) return;
    renderDesignerChrome();
    renderDesignStages();
    renderDesignCanvas();
    renderDesignPanel();
    renderDesignIssues();
  }

  function renderDesignerChrome() {
    if (!D.design || !D.design.draft || !D.state) return;
    const d = D.design;
    const sel = $('#designSource');
    if (sel) {
      const tplOpts = D.state.templates.map(t => `<option value="template:${esc(t.id)}"${d.source.kind === 'template' && d.source.id === t.id ? ' selected' : ''}>${esc(t.name)}（${esc(t.era)}）</option>`).join('');
      const sysOpts = (D.state.systems || []).map(s => `<option value="system:${esc(s.id)}"${d.source.kind === 'system' && d.source.id === s.id ? ' selected' : ''}>${esc(s.name)} · v${s.version}</option>`).join('');
      sel.innerHTML = `<optgroup label="内置模板">${tplOpts}</optgroup>${sysOpts ? `<optgroup label="我的制度">${sysOpts}</optgroup>` : ''}`;
      sel.value = `${d.source.kind}:${d.source.id}`;
    }
    const nameInput = $('#designName');
    if (nameInput && document.activeElement !== nameInput) nameInput.value = d.draft.name || '';
    const saveBtn = $('#designSave');
    if (saveBtn) saveBtn.textContent = d.source.kind === 'template' ? '保存为新制度' : '保存修改';
    const saveAs = $('#designSaveAs');
    if (saveAs) saveAs.hidden = d.source.kind !== 'system';
    const del = $('#designDelete');
    if (del) del.disabled = d.source.kind !== 'system';
    renderDesignStatus();
  }

  function renderDesignStatus() {
    const host = $('#designStatus'); const d = D.design;
    if (!host || !d || !d.draft) return;
    const s = D.state ? D.state.session : null;
    const sys = d.source.kind === 'system' ? systemById(d.source.id) : null;
    const tags = [];
    if (sys && sys.selected) tags.push('<b>全局默认</b>');
    if (sys && sys.sessionSelected) tags.push('<b>当前对话指定</b>');
    const stateText = d.dirty ? '<span class="dirty">● 有未保存改动</span>' : '<span class="ok">✓ 已保存 / 与底本一致</span>';
    const tip = d.source.kind === 'template'
      ? '改动只存在于草稿；点「保存为新制度」另存为自定义制度，不会改动内置模板。'
      : `正在编辑自定义制度 <b>${esc(sys ? sys.name : d.source.id)}</b>（${esc(d.source.id)}）；保存后版本号 +1，并保留在「我的制度」。`;
    host.innerHTML = `正在编辑：<b>${esc(d.loadedLabel || '')}</b>　${stateText}${tags.length ? '　' + tags.join(' · ') : ''}${s && s.systemId && d.source.kind === 'system' && s.systemId === d.source.id ? '　· 当前对话正在使用本制度' : ''}<br>${tip}`;
  }

  function renderDesignStages() {
    const host = $('#designStages'); if (!host || !D.design || !D.design.draft) return;
    const { list } = computeDraftPositions();
    const stages = computeDraftStages();
    const selectedHosts = D.design.selectedPosId ? stageHostsOf(D.design.selectedPosId) : [];
    host.innerHTML = stages.map((st, i) => {
      const options = list.map(p => `<option value="${esc(p.id)}"${p.id === st.positionId ? ' selected' : ''}>${esc(p.name)} · ${esc(p.title)}</option>`).join('');
      const missingOpt = st.missing ? '<option value="" selected>（职位已移除，请选择主持）</option>' : '';
      const active = selectedHosts.includes(st.kind);
      return `<div class="stage-step${st.missing ? ' missing' : ''}${active ? ' active' : ''}">
        <span class="idx">${pad2(i + 1)} · ${esc(KIND_LABEL[st.kind] || st.kind)}</span>
        <select data-stage-pos="${esc(st.kind)}" aria-label="${esc(STAGE_SHORT[st.kind] || st.kind)}阶段主持职位">${missingOpt}${options}</select>
      </div>`;
    }).join('');
  }

  function canvasZoom() {
    const z = Number(D.canvasZoom);
    return Number.isFinite(z) ? Math.min(1.6, Math.max(0.25, z)) : 1;
  }

  function applyCanvasZoom(value) {
    const canvas = $('#designCanvas'); if (!canvas) return;
    D.canvasZoom = Math.min(1.6, Math.max(0.25, Number(value) || 1));
    canvas.style.setProperty('--canvas-zoom', String(canvasZoom()));
    const label = $('#designZoomLabel'); if (label) label.textContent = Math.round(canvasZoom() * 100) + '%';
    drawDesignEdges();
  }

  function fitDesignCanvas() {
    const canvas = $('#designCanvas'); if (!canvas || !D.design || !D.design.draft) return;
    const z = Math.min((canvas.clientWidth - 28) / CANVAS_W, (canvas.clientHeight - 52) / CANVAS_H, 1);
    applyCanvasZoom(z);
    canvas.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
  }

  function renderDesignCanvas() {
    const host = $('#designNodes'); if (!host || !D.design || !D.design.draft) return;
    const d = D.design;
    const { list, map } = computeDraftPositions();
    if (d.selectedPosId && !map[d.selectedPosId]) d.selectedPosId = null;
    host.innerHTML = list.map(p => {
      const badges = stageHostsOf(p.id).map(k => `<span class="node-badge ${STAGE_BADGE[k] || ''}">${esc(STAGE_SHORT[k] || k)}</span>`).join('');
      const cls = ['node'];
      if (d.selectedPosId === p.id) cls.push('active');
      if (p.extra) cls.push('extra');
      if (p.central) cls.push('central');
      if (d.connectFrom === p.id) cls.push('connect-from');
      return `<div class="${cls.join(' ')}" data-pos="${esc(p.id)}" style="left:${Math.max(4, Math.min(CANVAS_W - 158, Number(p.x) || 0))}px;top:${Math.max(24, Math.min(CANVAS_H - 116, Number(p.y) || 0))}px" tabindex="0" role="button" aria-label="职位 ${esc(p.name)}">
        <strong>${esc(p.name)}</strong>
        <small>${esc(p.title)} · ${esc(p.holder.name)}</small>
        <em>${esc(shorten(p.duty, 18))}</em>
        <div class="node-badges">${badges}</div>
        <button type="button" class="node-port" data-port="${esc(p.id)}" title="从圆点拖到另一职位建立关系" aria-label="从${esc(p.name)}连线"></button>
      </div>`;
    }).join('');
    applyCanvasZoom(canvasZoom());
  }

  function edgeGeometry(A, B, curve = 0) {
    const dx = B.x - A.x, dy = B.y - A.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    const exit = (N, sgn) => {
      const tx = Math.abs(ux) > 1e-3 ? (N.w / 2 + 3) / Math.abs(ux) : Infinity;
      const ty = Math.abs(uy) > 1e-3 ? (N.h / 2 + 3) / Math.abs(uy) : Infinity;
      const t = Math.min(tx, ty);
      return { x: N.x + ux * t * sgn, y: N.y + uy * t * sgn };
    };
    const p1 = exit(A, 1), p2 = exit(B, -1);
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    const nx = -uy, ny = ux;
    const cx = mx + nx * curve, cy = my + ny * curve;
    return { d: `M${p1.x.toFixed(1)},${p1.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}` };
  }

  function drawDesignEdges() {
    const svg = $('#designEdges'); if (!svg || !D.design || !D.design.draft) return;
    const nodes = {};
    $$('#designNodes .node').forEach(el => {
      nodes[el.dataset.pos] = {
        x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2,
        w: el.offsetWidth, h: el.offsetHeight
      };
    });
    const rels = D.design.draft.relations || [];
    const parts = [];
    rels.forEach((r, i) => {
      const [a, b] = r || []; const A = nodes[a], B = nodes[b]; if (!A || !B) return;
      const rev = rels.some(x => x && x[0] === b && x[1] === a);
      const g = edgeGeometry(A, B, rev ? 22 : 0);
      const sel = D.design.selectedEdge === i;
      parts.push(`<path class="edge-hit" data-edge="${i}" d="${g.d}"></path>`);
      parts.push(`<path class="edge-line${sel ? ' selected' : ''}" d="${g.d}" marker-end="url(#${sel ? 'tzArrowSel' : 'tzArrow'})"></path>`);
    });
    svg.innerHTML = `<defs>
      <marker id="tzArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#d65b45"/></marker>
      <marker id="tzArrowSel" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#f0b2a2"/></marker>
    </defs>${parts.join('')}`;
  }

  function drawTempEdge(fromId, clientX, clientY) {
    const svg = $('#designEdges'), canvasEl = $('#designCanvas');
    const fromEl = $(`#designNodes .node[data-pos="${fromId}"]`);
    if (!svg || !canvasEl || !fromEl) return;
    const r = canvasEl.getBoundingClientRect();
    const A = { x: fromEl.offsetLeft + fromEl.offsetWidth / 2, y: fromEl.offsetTop + fromEl.offsetHeight / 2, w: fromEl.offsetWidth, h: fromEl.offsetHeight };
    const z = canvasZoom();
  const B = { x: (clientX - r.left + canvasEl.scrollLeft) / z, y: (clientY - r.top + canvasEl.scrollTop) / z, w: 2, h: 2 };
    const g = edgeGeometry(A, B, 0);
    let p = svg.querySelector('.edge-temp');
    if (!p) { p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('class', 'edge-temp'); svg.appendChild(p); }
    p.setAttribute('d', g.d);
  }

  function renderDesignIssues() {
    const host = $('#designIssues'); if (!host || !D.design) return;
    const r = D.design.resolved;
    const issues = r ? r.issues : [];
    const blocked = !!(r && r.blocked);
    const head = !r ? '<h3>校验 · 计算中</h3>' : blocked ? '<h3>校验 · 存在阻塞项</h3>' : issues.length ? `<h3>校验 · ${issues.length} 项提醒</h3>` : '<h3>校验 · 通过</h3>';
    const cap = `<div class="caption">${r
      ? `解析后 ${r.positions.length} 个职位 · ${r.stages.length} 个阶段 · ${(r.relations || []).length} 条关系 · ${(r.depts || []).length} 个承办部门${blocked ? ' · 仍可保存，但运行时将受阻并说明原因' : ''}`
      : '正在校验草稿…'}</div>`;
    const list = issues.length
      ? `<div class="issue-list">${issues.map(i => `<div class="issue ${i.severity === 'error' ? 'error' : 'warn'}"><span class="tag">${i.severity === 'error' ? '阻塞' : '提醒'}</span><span>${esc(i.message)}</span></div>`).join('')}</div>`
      : (r ? `<div class="issue-list"><div class="issue ok"><span class="tag">通过</span><span>制度结构完整：有可起草的职位、可执行的阶段与主持安排，可以保存并用于开朝。</span></div></div>` : '');
    host.innerHTML = `${head}${cap}${list}`;
  }

  function renderDesignPanel() {
    const host = $('#designPanel'); if (!host || !D.design || !D.design.draft) return;
    const d = D.design;
    const { base, map } = computeDraftPositions();
    const powers = D.state.powers || {};
    const pos = d.selectedPosId ? map[d.selectedPosId] : null;

    if (!pos) {
      if (d.selectedEdge != null) {
        const rel = (d.draft.relations || [])[d.selectedEdge];
        if (rel) {
          const A = map[rel[0]], B = map[rel[1]];
          host.innerHTML = `<h3>关系</h3><div class="caption">点击连线后在此查看或断开</div>
            <div class="rel-list"><div class="rel-row"><span><b>${esc(A ? A.name : rel[0])}</b> → <b>${esc(B ? B.name : rel[1])}</b></span><button type="button" data-del-rel="${d.selectedEdge}">断开</button></div></div>
            <div class="side-buttons"><button type="button" class="ghost" data-deselect="1">取消选择</button></div>
            <p class="side-tip">在画布空白处点击也可取消选择；按 Delete 键可删除选中的职位或连线。</p>`;
          return;
        }
      }
      const sys = d.source.kind === 'system' ? systemById(d.source.id) : null;
      const instOverrides = d.draft.institutionOverrides || {};
      const instRows = (D.state.institutions || []).map(i => {
        const v = instOverrides[i.id];
        const cur = v === true ? 'true' : v === false ? 'false' : '';
        return `<div class="rel-row"><span>${esc(i.name)} <small style="color:#8b8676">（全局${i.enabled ? '启用' : '停用'}）</small></span>
          <select data-inst-override="${esc(i.id)}" style="padding:4px 6px;border:1px solid var(--line);background:rgba(6,12,10,.85);color:var(--ink);font:11px 'Microsoft YaHei',sans-serif">
            <option value=""${cur === '' ? ' selected' : ''}>跟随全局</option>
            <option value="true"${cur === 'true' ? ' selected' : ''}>强制启用</option>
            <option value="false"${cur === 'false' ? ' selected' : ''}>强制停用</option>
          </select></div>`;
      }).join('');
      const depts = d.draft.depts || [];
      const deptRows = depts.map((dp, i) => `<div class="rel-row" style="align-items:stretch;flex-direction:column;gap:6px">
        <div style="display:flex;gap:6px"><input data-dept-name="${i}" value="${esc(dp.name)}" placeholder="部门名称" style="flex:1;padding:5px 7px;border:1px solid var(--line);background:rgba(6,12,10,.85);color:var(--ink);font-size:11px" />
        <button type="button" data-del-dept="${i}">删除</button></div>
        <input data-dept-duty="${i}" value="${esc(dp.duty || '')}" placeholder="职责说明" style="padding:5px 7px;border:1px solid var(--line);background:rgba(6,12,10,.85);color:var(--ink);font-size:11px" /></div>`).join('');
      host.innerHTML = `<h3>制度设置</h3><div class="caption">${d.source.kind === 'template' ? '内置模板 · 改动需另存为自定义制度' : `自定义制度 · v${sys ? sys.version : 1} · ${esc(d.source.id)}`}</div>
        <div class="field"><label>备注</label><textarea data-field="note" rows="2" placeholder="这套制度想解决什么问题、适合什么任务">${esc(d.draft.note || '')}</textarea></div>
        <div class="field"><label>底本</label><p class="caption">${esc(base.name)} · ${esc(base.era || '')}<br>${esc(base.desc || '')}</p></div>
        <div class="field"><label>制度模块覆写</label><div class="rel-list">${instRows}</div></div>
        <div class="field"><label>承办部门（分办时的部门清单）</label><div class="rel-list">${deptRows || '<p class="caption" style="border:0;padding:0">暂无部门。</p>'}</div>
          <button type="button" class="ghost" data-add-dept="1" style="margin-top:6px;padding:5px 10px;font-size:10px">＋ 新增部门</button></div>
        <div class="side-buttons"><button type="button" class="ghost" data-deselect="1">取消选择</button></div>
        <p class="side-tip">操作：拖动职位调整位置；从职位右侧圆点拖到另一职位建立关系；点击连线后按 Delete 或点「断开」删除；点击职位在右侧编辑名称、主官、权力与阶段主持；底部可撤销。</p>`;
      return;
    }

    const isExtra = !!pos.extra;
    const hosted = computeDraftStages().filter(st => st.positionId === pos.id);
    const stageEdits = hosted.map(st => {
      const baseStage = (base.stages || []).find(x => x.kind === st.kind) || {};
      const curTitle = (d.draft.stageOverrides && d.draft.stageOverrides[st.kind] && d.draft.stageOverrides[st.kind].title) || baseStage.title || st.title;
      const curFocus = (d.draft.stageOverrides && d.draft.stageOverrides[st.kind] && d.draft.stageOverrides[st.kind].focus) || baseStage.focus || st.focus || '';
      return `<div class="stage-edit">
        <div class="field"><label>${esc(KIND_LABEL[st.kind] || st.kind)}阶段 · 标题</label><input data-stage-title="${esc(st.kind)}" value="${esc(curTitle)}" /></div>
        <div class="field" style="margin-bottom:0"><label>阶段要点</label><textarea data-stage-focus="${esc(st.kind)}" rows="2">${esc(curFocus)}</textarea></div>
      </div>`;
    }).join('');

    const powerChecks = Object.entries(powers).map(([code, label]) => `<label class="check"><input type="checkbox" data-power="${esc(code)}"${(pos.powerIds || []).includes(code) ? ' checked' : ''} /><span>${esc(label)}</span></label>`).join('');

    const rels = d.draft.relations || [];
    const relRows = rels.map((r, i) => ({ r, i })).filter(({ r }) => r[0] === pos.id || r[1] === pos.id).map(({ r, i }) => {
      const A = map[r[0]], B = map[r[1]];
      return `<div class="rel-row"><span><b>${esc(A ? A.name : r[0])}</b> → <b>${esc(B ? B.name : r[1])}</b></span><button type="button" data-del-rel="${i}">断开</button></div>`;
    }).join('');

    const hasOverrides = !isExtra && ((d.draft.positionOverrides || []).some(o => o.positionId === pos.id)
      || (d.draft.holderOverrides || []).some(o => o.positionId === pos.id)
      || (d.draft.powerOverrides || []).some(o => o.positionId === pos.id));

    host.innerHTML = `<div class="side-title-row"><h3 style="margin:0">${esc(pos.name)}</h3><span class="pill ${isExtra ? 'gold' : 'ink'}">${isExtra ? '新增职位' : '内置职位'}</span></div>
      <div class="caption">${esc(pos.id)} · ${esc(pos.title)} · 主官 ${esc(pos.holder.name)}${hosted.length ? ' · 主持 ' + hosted.map(st => STAGE_SHORT[st.kind] || st.kind).join('、') : ''}</div>
      <div class="field"><label>职位名称</label><input data-field="name" value="${esc(pos.name)}" maxlength="30" /></div>
      <div class="field"><label>主官称谓</label><input data-field="title" value="${esc(pos.title)}" maxlength="30" /></div>
      <div class="field"><label>职责说明</label><textarea data-field="duty" rows="2">${esc(pos.duty)}</textarea></div>
      <div class="field"><label>主官姓名</label><input data-field="holderName" value="${esc(pos.holder.name)}" maxlength="30" /></div>
      <div class="field"><label>性情与工作方式</label><textarea data-field="persona" rows="2" placeholder="可选：这位主官的行事风格">${esc(pos.holder.persona || '')}</textarea></div>
      <div class="field"><label>可用权力</label><div class="power-grid">${powerChecks}</div></div>
      ${stageEdits ? `<div class="field"><label>本职位主持的阶段</label>${stageEdits}</div>` : ''}
      <div class="field"><label>关系连线（${relRows ? rels.filter(r => r[0] === pos.id || r[1] === pos.id).length : 0}）</label>
        <div class="rel-list">${relRows || '<p class="caption" style="border:0;padding:0">暂无连线。从本职位右侧圆点拖到另一职位即可建立。</p>'}</div></div>
      <div class="side-buttons">
        <button type="button" class="tool danger" data-del-pos="1">删除此职位</button>
        ${hasOverrides ? '<button type="button" class="ghost" data-reset-pos="1">还原此职位</button>' : ''}
        <button type="button" class="ghost" data-deselect="1">取消选择</button>
      </div>`;

    if (d.pendingFocusPos === pos.id) {
      d.pendingFocusPos = null;
      const input = host.querySelector('[data-field="name"]');
      if (input) { input.focus(); input.select(); }
    }
  }

  /* ---------- 设计器操作 ---------- */
  function setPositionCoords(id, x, y) {
    const d = D.design.draft;
    const tpl = templateById(d.baseTemplate);
    const isBase = tpl && tpl.positions.some(p => p.id === id);
    if (isBase) {
      let ov = (d.positionOverrides || []).find(o => o.positionId === id);
      if (!ov) { ov = { positionId: id }; d.positionOverrides.push(ov); }
      ov.x = x; ov.y = y;
    } else {
      const ex = (d.extraPositions || []).find(p => p.id === id);
      if (ex) { ex.x = x; ex.y = y; }
    }
  }

  function updatePositionField(id, field, value) {
    const d = D.design.draft;
    const tpl = templateById(d.baseTemplate);
    const basePos = tpl && tpl.positions.find(p => p.id === id);
    if (basePos) {
      if (field === 'holderName' || field === 'persona') {
        let ov = (d.holderOverrides || []).find(o => o.positionId === id);
        if (!ov) { ov = { positionId: id, name: basePos.holder.name, persona: basePos.holder.persona || '' }; d.holderOverrides.push(ov); }
        if (field === 'holderName') ov.name = value; else ov.persona = value;
        if (ov.name === basePos.holder.name && (ov.persona || '') === (basePos.holder.persona || '')) d.holderOverrides = d.holderOverrides.filter(o => o !== ov);
      } else {
        let ov = (d.positionOverrides || []).find(o => o.positionId === id);
        if (!ov) { ov = { positionId: id }; d.positionOverrides.push(ov); }
        ov[field] = value;
      }
    } else {
      const ex = (d.extraPositions || []).find(p => p.id === id); if (!ex) return;
      if (field === 'holderName') ex.holder = { ...(ex.holder || {}), name: value };
      else if (field === 'persona') ex.holder = { ...(ex.holder || {}), persona: value };
      else ex[field] = value;
    }
    /* 节点文字即时更新，不重绘面板以保留输入焦点 */
    const el = $(`#designNodes .node[data-pos="${id}"]`);
    if (el) {
      const { map } = computeDraftPositions(); const p = map[id]; if (!p) return;
      const s = el.querySelector('strong'), sm = el.querySelector('small');
      if (s) s.textContent = p.name;
      if (sm) sm.textContent = `${p.title} · ${p.holder.name}`;
    }
  }

  function setPositionPower(id, code, on) {
    const d = D.design.draft;
    const tpl = templateById(d.baseTemplate);
    const basePos = tpl && tpl.positions.find(p => p.id === id);
    if (basePos) {
      let ov = (d.powerOverrides || []).find(o => o.positionId === id);
      if (!ov) { ov = { positionId: id, add: [], remove: [] }; d.powerOverrides.push(ov); }
      ov.add = (ov.add || []).filter(x => x !== code);
      ov.remove = (ov.remove || []).filter(x => x !== code);
      if (on) { if (!basePos.powerIds.includes(code)) ov.add.push(code); }
      else if (basePos.powerIds.includes(code)) ov.remove.push(code);
      if (!ov.add.length && !ov.remove.length) d.powerOverrides = d.powerOverrides.filter(o => o !== ov);
    } else {
      const ex = (d.extraPositions || []).find(p => p.id === id); if (!ex) return;
      ex.powerIds = ex.powerIds || [];
      if (on) { if (!ex.powerIds.includes(code)) ex.powerIds.push(code); }
      else ex.powerIds = ex.powerIds.filter(x => x !== code);
    }
  }

  function resetDesignPosition(id) {
    const d = D.design.draft;
    pushDesignHistory();
    d.positionOverrides = (d.positionOverrides || []).filter(o => o.positionId !== id);
    d.holderOverrides = (d.holderOverrides || []).filter(o => o.positionId !== id);
    d.powerOverrides = (d.powerOverrides || []).filter(o => o.positionId !== id);
    markDesignDirty(); renderDesigner();
    toast('已还原该职位到底本设定');
  }

  function openAddPositionModal() {
    const modal = $('#positionModal'); if (!modal || !D.design || !D.design.draft) return;
    modal.hidden = false;
    const form = $('#positionForm'); if (form) form.reset();
    setTimeout(() => { const input = $('#positionName'); if (input) input.focus(); }, 30);
  }
  function closeAddPositionModal() { const modal = $('#positionModal'); if (modal) modal.hidden = true; }

  function addDesignPosition(values = {}) {
    const d = D.design.draft;
    pushDesignHistory();
    const { list } = computeDraftPositions();
    let n = 1, id;
    do { id = `extra-${n++}`; } while (list.some(p => p.id === id) || (d.extraPositions || []).some(p => p.id === id));
    const count = (d.extraPositions || []).length;
    const name = String(values.name || '').trim() || '新职位';
    const pos = {
      id, name,
      title: String(values.title || '').trim() || '主事',
      duty: String(values.duty || '').trim() || '待定义职责',
      powerIds: ['EXECUTE'],
      holder: { name: String(values.holderName || '').trim() || '苏轼', persona: String(values.persona || '').trim() || '综合型主事' },
      x: Math.min(CANVAS_W - 180, 300 + (count % 3) * 150), y: Math.min(CANVAS_H - 150, 330 + Math.floor(count / 3) * 90),
      extra: true
    };
    d.extraPositions = [...(d.extraPositions || []), pos];
    d.selectedPosId = id; d.selectedEdge = null; d.connectFrom = null; d.connectMode = false;
    d.pendingFocusPos = id;
    markDesignDirty(); renderDesigner();
    requestAnimationFrame(() => {
      const canvas = $('#designCanvas'); if (!canvas) return;
      const node = $(`#designNodes .node[data-pos="${id}"]`);
      if (node) canvas.scrollTo({ left: Math.max(0, node.offsetLeft * canvasZoom() - canvas.clientWidth / 2), top: Math.max(0, node.offsetTop * canvasZoom() - canvas.clientHeight / 2), behavior: 'smooth' });
    });
    toast(`已增设职位「${name}」，可在右侧继续编辑`);
  }

  function deleteDesignPosition(id) {
    if (!id) return;
    const d = D.design.draft;
    const tpl = templateById(d.baseTemplate);
    const isBase = tpl && tpl.positions.some(p => p.id === id);
    const { map } = computeDraftPositions(); const pos = map[id]; if (!pos) return;
    pushDesignHistory();
    if (isBase) {
      if (!(d.removePositionIds || []).includes(id)) d.removePositionIds = [...(d.removePositionIds || []), id];
      d.positionOverrides = (d.positionOverrides || []).filter(o => o.positionId !== id);
      d.holderOverrides = (d.holderOverrides || []).filter(o => o.positionId !== id);
      d.powerOverrides = (d.powerOverrides || []).filter(o => o.positionId !== id);
    } else {
      d.extraPositions = (d.extraPositions || []).filter(p => p.id !== id);
    }
    d.relations = (d.relations || []).filter(r => r[0] !== id && r[1] !== id);
    for (const [kind, ov] of Object.entries(d.stageOverrides || {})) {
      if (ov && ov.positionId === id) { delete ov.positionId; if (!Object.keys(ov).length) delete d.stageOverrides[kind]; }
    }
    d.selectedPosId = null; d.selectedEdge = null; d.connectFrom = null; d.connectMode = false;
    markDesignDirty(); renderDesigner();
    toast(`已删除职位「${pos.name}」；如它是某阶段主持，请在上方阶段条改选主持职位`);
  }

  function deleteDesignRelation(index) {
    const d = D.design.draft;
    if (!Array.isArray(d.relations) || index < 0 || index >= d.relations.length) return;
    pushDesignHistory();
    d.relations = d.relations.filter((_, i) => i !== index);
    D.design.selectedEdge = null;
    markDesignDirty(); renderDesignCanvas(); renderDesignPanel();
    toast('已断开关系');
  }

  function undoDesign() {
    const d = D.design; if (!d.history.length) { toast('没有可撤销的改动'); return; }
    d.draft = JSON.parse(d.history.pop());
    d.editingField = false; d.dirty = true;
    const { map } = computeDraftPositions();
    if (d.selectedPosId && !map[d.selectedPosId]) d.selectedPosId = null;
    if (d.selectedEdge != null && d.selectedEdge >= (d.draft.relations || []).length) d.selectedEdge = null;
    renderDesigner(); schedulePreview();
    toast('已撤销上一步');
  }

  function startConnectFrom(fromId) {
    D.design.connectFrom = fromId;
    D.design.connectMode = true;
    D.design.selectedPosId = fromId;
    D.design.selectedEdge = null;
    renderDesignCanvas(); renderDesignPanel();
  }

  function cancelConnect() {
    D.design.connectFrom = null; D.design.connectMode = false;
    renderDesignCanvas(); renderDesignPanel();
  }

  function completeConnect(toId) {
    const d = D.design;
    const from = d.connectFrom;
    if (!from) return;
    if (from === toId) { toast('不能连向自己'); return; }
    if ((d.draft.relations || []).some(r => r[0] === from && r[1] === toId)) { toast('这两个职位之间已有关系'); cancelConnect(); return; }
    pushDesignHistory();
    d.draft.relations = [...(d.draft.relations || []), [from, toId]];
    d.connectFrom = null; d.connectMode = false; d.selectedEdge = null;
    markDesignDirty(); renderDesignCanvas(); renderDesignPanel();
    toast('已建立关系');
  }

  async function saveDesign(asNew = false) {
    const d = D.design; if (!d || !d.draft || D.busy) return;
    const name = String(d.draft.name || '').trim();
    if (!name) { toast('请先填写制度名称'); const el = $('#designName'); if (el) el.focus(); return; }
    const isTemplate = d.source.kind === 'template';
    const action = (isTemplate || asNew) ? 'create' : 'update';
    const payload = designDraftPayload();
    if (action === 'create') {
      delete payload.id;
      const existingNames = new Set((D.state.systems || []).map(s => s.name));
      if (existingNames.has(payload.name)) payload.name = `${payload.name}（副本）`;
    } else {
      payload.systemId = d.source.id;
    }
    D.busy = true;
    try {
      const res = await api('/systems', { method: 'POST', body: { action, ...payload } });
      const view = await api('/state');
      applyView(view);
      const sys = systemById(res.system.id) || res.system;
      Object.assign(D.design, {
        source: { kind: 'system', id: sys.id },
        draft: designFromSystem(sys),
        loadedLabel: `自定义制度「${sys.name}」v${sys.version}`,
        dirty: false, history: [], resolved: null,
        selectedPosId: null, selectedEdge: null, connectFrom: null, connectMode: false, editingField: false
      });
      renderDesigner(); schedulePreview();
      toast(res.message || '已保存');
    } catch (e) { toast(e.message || '保存失败'); }
    finally { D.busy = false; }
  }

  function exportDesign() {
    const d = D.design; if (!d || !d.draft) return;
    const payload = {
      kind: 'tianzhang.system', schemaVersion: 1,
      exportedAt: new Date().toISOString(), generator: '天章 · DSH 插件',
      system: designDraftPayload()
    };
    if (d.source.kind === 'system') payload.system.id = d.source.id;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const safe = String(d.draft.name || 'system').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 40) || 'system';
    a.href = URL.createObjectURL(blob);
    a.download = `tianzhang-system-${safe}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 2500);
    toast('已导出当前设计的 JSON 文件');
  }

  function openImportModal() {
    const m = $('#importModal'); if (!m) return;
    m.hidden = false;
    const ta = $('#importText'); if (ta) ta.value = '';
    const file = $('#importFile'); if (file) file.value = '';
    const hint = $('#importHint'); if (hint) hint.textContent = '导入后会生成新的制度 id；重名会自动加「（导入）」。校验有阻塞项也仍可保存。';
    setTimeout(() => { if (ta) ta.focus(); }, 30);
  }
  function closeImportModal() { const m = $('#importModal'); if (m) m.hidden = true; }

  async function confirmImport() {
    if (D.busy) return;
    const text = (($('#importText') && $('#importText').value) || '').trim();
    if (!text) { toast('请先选择 JSON 文件或粘贴 JSON 文本'); return; }
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { toast('JSON 解析失败：' + e.message); return; }
    const overwrite = !!($('#importOverwrite') && $('#importOverwrite').checked);
    D.busy = true;
    try {
      const res = await api('/systems/import', { method: 'POST', body: { payload: parsed, overwrite } });
      const view = await api('/state');
      applyView(view);
      closeImportModal();
      toast(res.message || '导入成功');
      if (res.system && systemById(res.system.id)) {
        loadDesignSource({ kind: 'system', id: res.system.id }, true);
        showView('designer');
      }
    } catch (e) { toast(e.message || '导入失败'); }
    finally { D.busy = false; }
  }

  function sysCard(s) {
    const base = templateById(s.baseTemplate);
    const scope = D.scope === 'session' && SESSION_ID ? 'session' : 'global';
    const on = scope === 'session' ? !!s.sessionSelected : !!s.selected;
    const warn = (s.issues || []).filter(i => i.severity === 'warn').length;
    const applyLabel = scope === 'session'
      ? (s.sessionSelected ? '当前对话使用中' : '仅当前对话应用')
      : (s.selected ? '已是全局默认' : '设为全局默认');
    return `<article class="sys-card${on ? ' selected' : ''}" data-sys="${esc(s.id)}">
      <div class="sys-card-head"><h4 title="${esc(s.name)}">${esc(s.name)}</h4><span class="ver">v${s.version}</span></div>
      <div class="meta">基于 ${esc(base ? base.name : s.baseTemplate)} · ${s.positions.length} 职位 · ${s.stages.length} 阶段 · 更新 ${fmtTime(s.updatedAt)}</div>
      <p class="note">${esc(s.note || '（无备注）')}</p>
      <div class="sys-badges">${s.selected ? '<span class="pill red">全局默认</span>' : ''}${s.sessionSelected ? '<span class="pill gold">当前对话使用中</span>' : ''}${s.blocked ? '<span class="pill red">校验受阻</span>' : ''}${warn ? `<span class="pill gold">${warn} 项提醒</span>` : ''}${!s.blocked && !warn ? '<span class="pill ink">结构通过</span>' : ''}</div>
      <div class="sys-actions">
        <button type="button" class="tool" data-sys-act="edit" data-sys-id="${esc(s.id)}">编辑</button>
        <button type="button" class="tool" data-sys-act="apply" data-sys-id="${esc(s.id)}"${on ? ' disabled' : ''}>${applyLabel}</button>
        <a class="ghost" href="${API}/systems/${encodeURIComponent(s.id)}/export" download="tianzhang-system-${esc(s.id)}.json">导出</a>
        <button type="button" class="tool danger" data-sys-act="remove" data-sys-id="${esc(s.id)}">删除</button>
      </div>
    </article>`;
  }

  function renderMySystems() {
    if (!D.state) return;
    const systems = D.state.systems || [];
    const ov = $('#mySystemsOverview');
    if (ov) {
      ov.innerHTML = systems.length
        ? `<div class="system-grid overview-systems">${systems.map(s => sysCard(s)).join('')}</div>`
        : `<div class="sys-empty"><b>还没有自定义制度。</b>到「制度设计」里拖动职位、拉线连接、改权改职，另存为你的第一套制度；也可以导入别人导出的 JSON 制度文件。</div>`;
    }
    const grid = $('#systemGrid');
    if (grid) {
      grid.innerHTML = systems.length
        ? systems.map(s => sysCard(s)).join('')
        : `<div class="sys-empty" style="grid-column:1/-1"><b>尚无自定义制度。</b>在画布上改完后点「保存为新制度」；或点「导入 JSON」载入一份制度文件。</div>`;
    }
  }

  async function applySystem(id) {
    if (D.busy || !D.state) return;
    const sys = systemById(id); if (!sys) return;
    const scope = D.scope === 'session' && SESSION_ID ? 'session' : 'global';
    if (scope === 'global' && sys.selected) { toast(`「${sys.name}」已是全局默认制度。`); return; }
    if (scope === 'session' && sys.sessionSelected) { toast(`当前对话已在使用「${sys.name}」。`); return; }
    D.busy = true;
    try {
      const view = await api('/settings', { method: 'POST', body: { systemId: id, scope } });
      applyView(view);
      toast(view.message || (scope === 'session' ? `当前对话已设为「${sys.name}」。` : `全局默认制度已设为「${sys.name}」。`));
      pulseAt(innerWidth * 0.5, 240);
    } catch (e) { toast(e.message || '设置失败'); }
    finally { D.busy = false; }
  }

  async function removeSystem(id) {
    if (D.busy) return;
    const sys = systemById(id); if (!sys) return;
    if (!window.confirm(`确定删除自定义制度「${sys.name}」？此操作不可恢复（建议先导出 JSON 备份）。`)) return;
    D.busy = true;
    try {
      const res = await api('/systems', { method: 'POST', body: { action: 'remove', systemId: id } });
      const wasCurrent = D.design && D.design.source && D.design.source.kind === 'system' && D.design.source.id === id;
      const view = await api('/state');
      applyView(view);
      if (wasCurrent) loadDesignSource({ kind: 'template', id: D.state.settings.defaultTemplate || D.state.templates[0].id }, true);
      toast(res.message || '已删除');
    } catch (e) { toast(e.message || '删除失败'); }
    finally { D.busy = false; }
  }

  /* 画布指针交互：节点拖动、圆点拉线、点击选择 */
  function bindDesignCanvas() {
    const nodesLayer = $('#designNodes');
    if (!nodesLayer) return;

    nodesLayer.addEventListener('pointerdown', e => {
      if (!D.design || !D.design.draft) return;
      const port = e.target.closest('[data-port]');
      if (port) {
        e.preventDefault(); e.stopPropagation();
        const fromId = port.dataset.port;
        startConnectFrom(fromId);
        let moved = false;
        const onMove = ev => {
          moved = true;
          const targetEl = document.elementFromPoint(ev.clientX, ev.clientY);
          const nodeEl = targetEl && targetEl.closest ? targetEl.closest('.node') : null;
          const targetId = nodeEl && nodeEl.dataset.pos !== fromId ? nodeEl.dataset.pos : null;
          $$('#designNodes .node').forEach(n => n.classList.toggle('connect-target', n.dataset.pos === targetId));
          drawTempEdge(fromId, ev.clientX, ev.clientY);
        };
        const onUp = ev => {
          document.removeEventListener('pointermove', onMove);
          document.removeEventListener('pointerup', onUp);
          const targetEl = document.elementFromPoint(ev.clientX, ev.clientY);
          const nodeEl = targetEl && targetEl.closest ? targetEl.closest('.node') : null;
          const targetId = nodeEl ? nodeEl.dataset.pos : null;
          if (moved && targetId && targetId !== fromId) completeConnect(targetId);
          else {
            renderDesignCanvas(); renderDesignPanel();
            if (!moved) toast('已选起点，再点另一个职位即可连线');
          }
        };
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', onUp);
        return;
      }
      const nodeEl = e.target.closest('.node'); if (!nodeEl) return;
      e.preventDefault();
      const id = nodeEl.dataset.pos;
      if (D.design.connectFrom) { completeConnect(id); return; }
      if (D.design.connectMode) { startConnectFrom(id); toast('已选起点，再点另一个职位即可连线'); return; }
      const { map } = computeDraftPositions();
      const pos = map[id]; if (!pos) return;
      D.design.selectedPosId = id; D.design.selectedEdge = null;
      nodeEl.classList.add('active', 'dragging');
      $$('#designNodes .node').forEach(n => { if (n !== nodeEl) n.classList.remove('active'); });
      const start = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y, moved: false, nx: null, ny: null };
      let pushed = false;
      const onMove = ev => {
        const z = canvasZoom();
        const dx = (ev.clientX - start.px) / z, dy = (ev.clientY - start.py) / z;
        if (!start.moved && Math.hypot(dx, dy) > 4) {
          start.moved = true;
          if (!pushed) { pushDesignHistory(); pushed = true; }
          nodeEl.classList.remove('active');
        }
        if (!start.moved) return;
        start.nx = Math.min(CANVAS_W - 158, Math.max(4, start.x + dx));
        start.ny = Math.min(CANVAS_H - 124, Math.max(24, start.y + dy));
        nodeEl.style.left = start.nx + 'px';
        nodeEl.style.top = start.ny + 'px';
        drawDesignEdges();
      };
      const onUp = () => {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        nodeEl.classList.remove('dragging');
        if (start.moved && start.nx != null) {
          setPositionCoords(id, Math.round(start.nx), Math.round(start.ny));
          markDesignDirty();
        }
        renderDesignCanvas(); renderDesignPanel();
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });

    const edges = $('#designEdges');
    if (edges) {
      edges.addEventListener('click', e => {
        const hit = e.target.closest ? e.target.closest('[data-edge]') : null;
        if (!hit || !D.design) return;
        D.design.selectedEdge = Number(hit.dataset.edge);
        D.design.selectedPosId = null;
        D.design.connectFrom = null; D.design.connectMode = false;
        renderDesignCanvas(); renderDesignPanel();
      });
    }

    const canvasEl = $('#designCanvas');
    if (canvasEl) {
      canvasEl.addEventListener('wheel', e => {
        if (!D.design || !D.design.draft) return;
        e.preventDefault();
        const rect = canvasEl.getBoundingClientRect();
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        const oldZoom = canvasZoom();
        const wx = (px + canvasEl.scrollLeft) / oldZoom;
        const wy = (py + canvasEl.scrollTop) / oldZoom;
        const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        const nextZoom = Math.min(1.6, Math.max(0.25, oldZoom * (delta > 0 ? 0.9 : 1.1)));
        applyCanvasZoom(nextZoom);
        requestAnimationFrame(() => {
          canvasEl.scrollLeft = Math.max(0, wx * nextZoom - px);
          canvasEl.scrollTop = Math.max(0, wy * nextZoom - py);
        });
      }, { passive: false });

      let pan = null;
      canvasEl.addEventListener('pointerdown', e => {
        if (!D.design || e.target.closest('.node') || e.target.closest('.tool') || e.target.closest('[data-edge]')) return;
        if (e.button != null && e.button !== 0 && e.button !== 1) return;
        pan = { id: e.pointerId, x: e.clientX, y: e.clientY, left: canvasEl.scrollLeft, top: canvasEl.scrollTop, moved: false };
        canvasEl.classList.add('panning');
        try { canvasEl.setPointerCapture(e.pointerId); } catch (err) {}
        if (e.button === 1) e.preventDefault();
      });
      canvasEl.addEventListener('pointermove', e => {
        if (!pan || pan.id !== e.pointerId) return;
        const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
        if (Math.hypot(dx, dy) > 3) pan.moved = true;
        if (!pan.moved) return;
        canvasEl.scrollLeft = pan.left - dx;
        canvasEl.scrollTop = pan.top - dy;
      });
      const endPan = e => {
        if (!pan || pan.id !== e.pointerId) return;
        pan = null;
        canvasEl.classList.remove('panning');
        try { canvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
      };
      canvasEl.addEventListener('pointerup', endPan);
      canvasEl.addEventListener('pointercancel', endPan);

      canvasEl.addEventListener('click', e => {
        if (!D.design) return;
        if (e.target.closest('.node') || e.target.closest('.tool') || e.target.closest('[data-edge]')) return;
        if (D.design.connectMode || D.design.connectFrom) { cancelConnect(); return; }
        if (D.design.selectedPosId || D.design.selectedEdge != null) {
          D.design.selectedPosId = null; D.design.selectedEdge = null;
          renderDesignCanvas(); renderDesignPanel();
        }
      });
    }

    document.addEventListener('keydown', e => {
      if (!D.design || !D.design.draft) return;
      const ae = document.activeElement;
      const typing = ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable);
      if (e.key === 'Escape' && !$('#positionModal').hidden) { closeAddPositionModal(); return; }
      if (e.key === 'Escape' && !$('#importModal').hidden) { closeImportModal(); return; }
      if (typing) return;
      if (D.view !== 'designer') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (D.design.selectedEdge != null) { e.preventDefault(); deleteDesignRelation(D.design.selectedEdge); }
        else if (D.design.selectedPosId) { e.preventDefault(); deleteDesignPosition(D.design.selectedPosId); }
      }
    });
  }

  /* ---------------- 数据流 ---------------- */
  function applyView(view) {
    D.state = view;
    if (!D.scopeInit) {
      if (view.session && (view.session.templateId || view.session.systemId)) D.scope = 'session';
      D.scopeInit = true;
    }
    if (D.selectedRunId && !view.runs.some(r => r.id === D.selectedRunId)) { D.selectedRunId = null; D.run = null; }
    if (D.archiveRunId && !view.runs.some(r => r.id === D.archiveRunId)) { D.archiveRunId = null; D.archiveDetail = null; }
    renderAll();
  }

  function renderAll() {
    if (!D.state) return;
    renderTopbar(); renderSidebarNote(); renderStats(); renderScopeBar(); renderTemplates(); renderMySystems(); renderRecentRuns();
    renderInstitutions(); renderLedger(); renderArchive(); renderRun();
    if (D.design && D.design.draft) renderDesignerChrome();
  }

  async function refreshSelectedRun() {
    if (!D.state) return;
    const list = D.state.runs;
    if (!D.selectedRunId) {
      const pick = list.find(r => r.status === 'awaiting_imperial') || list.find(r => r.status === 'running' || r.status === 'paused') || list[0];
      D.selectedRunId = pick ? pick.id : null;
    }
    if (!D.selectedRunId) { D.run = null; renderRun(); return; }
    try {
      const res = await api('/runs/' + encodeURIComponent(D.selectedRunId));
      D.run = res.run;
    } catch (e) { D.run = null; D.selectedRunId = null; }
    renderRun();
  }

  async function refreshArchiveDetail() {
    if (!D.state) return;
    const list = D.state.runs;
    if (!list.length) { D.archiveRunId = null; D.archiveDetail = null; renderArchive(); return; }
    if (!D.archiveRunId || !list.some(r => r.id === D.archiveRunId)) {
      D.archiveRunId = (list.find(r => r.status === 'completed') || list[0]).id;
    }
    try { const res = await api('/runs/' + encodeURIComponent(D.archiveRunId)); D.archiveDetail = res.run; }
    catch (e) { D.archiveDetail = null; }
    renderArchive();
  }

  async function selectRun(id, goView = true) {
    if (!id) return;
    D.selectedRunId = id;
    try { const res = await api('/runs/' + encodeURIComponent(id)); D.run = res.run; }
    catch (e) { toast(e.message || '读取运行失败'); D.run = null; }
    renderRun();
    renderArchive();
    if (goView) showView('run');
  }

  async function issueCommand(type, payload = {}) {
    if (!D.selectedRunId || D.busy) return;
    D.busy = true;
    try {
      const note = ($('#cmdNote') && $('#cmdNote').value || '').trim();
      if (note && ['approve', 'reject', 'pause', 'resume', 'cancel', 'reopen'].includes(type)) {
        if (type === 'reject') payload.reason = payload.reason || note;
        else payload.note = payload.note || note;
      }
      const key = `ui-${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await api(`/runs/${encodeURIComponent(D.selectedRunId)}/commands`, { method: 'POST', body: { type, payload, idempotencyKey: key } });
      if (res.run) D.run = res.run;
      toast(res.message || '御令已下');
      pulseAt(innerWidth * 0.72, 200);
      const view = await api('/state');
      applyView(view);
      renderRun();
      await refreshArchiveDetail();
    } catch (e) { toast(e.message || '御令未生效'); }
    finally { D.busy = false; }
  }

  async function toggleInstitution(id) {
    if (D.busy || !D.state) return;
    const cur = D.state.institutions.find(i => i.id === id); if (!cur) return;
    D.busy = true;
    try {
      const view = await api('/institutions/' + encodeURIComponent(id), { method: 'POST', body: { enabled: !cur.enabled } });
      applyView(view);
      toast(`${cur.enabled ? '已停用' : '已启用'}「${cur.name}」，下一案生效。`);
      pulseAt(innerWidth * 0.5, 240);
    } catch (e) { toast(e.message || '制度未切换'); }
    finally { D.busy = false; }
  }

  async function setDefaultTemplate(id) {
    if (D.busy || !D.state) return;
    const cur = D.state.templates.find(t => t.id === id); if (!cur) return;
    const scope = D.scope === 'session' && SESSION_ID ? 'session' : 'global';
    if (scope === 'global' && D.state.settings.defaultTemplate === id) { toast(`「${cur.name}」已是全局默认制度。`); return; }
    if (scope === 'session' && D.state.session && D.state.session.templateId === id) { toast(`当前对话已在使用「${cur.name}」。`); return; }
    D.busy = true;
    try {
      const view = await api('/settings', { method: 'POST', body: { defaultTemplate: id, scope } });
      applyView(view);
      toast(view.message || (scope === 'session' ? `当前对话已设为「${cur.name}」，其他对话不受影响。` : `全局默认制度已设为「${cur.name}」。`));
      pulseAt(innerWidth * 0.5, 240);
    } catch (e) { toast(e.message || '设置失败'); }
    finally { D.busy = false; }
  }

  async function clearSessionTemplate() {
    if (D.busy || !SESSION_ID) return;
    D.busy = true;
    try {
      const view = await api('/settings', { method: 'POST', body: { clearSession: true } });
      D.scope = 'global';
      applyView(view);
      renderScopeBar(); renderTemplates();
      toast(view.message || '已恢复跟随全局默认。');
    } catch (e) { toast(e.message || '操作失败'); }
    finally { D.busy = false; }
  }

  async function handleAppoint() {
    if (D.busy) return;
    const positionId = $('#appointPos') && $('#appointPos').value;
    const name = ($('#appointName') && $('#appointName').value || '').trim();
    const persona = ($('#appointPersona') && $('#appointPersona').value || '').trim();
    if (!name) { toast('请填写新主官姓名'); return; }
    await issueCommand('appoint', { positionId, name, persona });
  }

  async function refreshNow(manual = false) {
    try {
      const view = await api('/state');
      applyView(view);
      await refreshSelectedRun();
      await refreshArchiveDetail();
      if (manual) toast('朝报已刷新');
    } catch (e) { toast(e.message || '刷新失败'); }
  }

  /* ---------------- 视图切换 / 动态层开关 ---------------- */
  function showView(id, initial = false) {
    if (!document.getElementById(id)) id = 'overview';
    D.view = id;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === id));
    $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === id));
    if (id === 'designer') ensureDesigner();
    if (!initial) {
      try {
        const params = new URLSearchParams();
        if (id !== 'overview') params.set('view', id);
        if (SESSION_ID) params.set('session', SESSION_ID);
        const qs = params.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : ''));
      } catch (e) {}
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function applyMotionClass() {
    document.body.classList.toggle('motion-off', !D.motion);
    const b = $('#motionToggle');
    if (b) b.textContent = D.motion ? '◉ 动态层 · 开启' : '○ 动态层 · 关闭';
  }
  async function toggleMotion() {
    D.motion = !D.motion; applyMotionClass();
    toast(D.motion ? '动态层已开启' : '动态层已关闭');
    try { await api('/settings', { method: 'POST', body: { motion: D.motion } }); } catch (e) {}
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindUI() {
    $$('#nav button').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
    $('#overviewGoRun').addEventListener('click', () => showView('run'));
    $('#overviewAllRuns').addEventListener('click', () => showView('archive'));
    $('#runRefresh').addEventListener('click', () => refreshNow(true));
    $('#motionToggle').addEventListener('click', toggleMotion);

    const onKeyActivate = (host, sel, fn) => host.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = e.target.closest(sel); if (!el) return;
      e.preventDefault(); fn(el);
    });

    $('#scopeBar').addEventListener('click', e => {
      const sb = e.target.closest('[data-scope]');
      if (sb && !sb.disabled) {
        const next = sb.dataset.scope === 'session' && SESSION_ID ? 'session' : 'global';
        if (D.scope !== next) { D.scope = next; renderScopeBar(); renderTemplates(); renderMySystems(); }
        return;
      }
      if (e.target.closest('[data-clear-session]')) { clearSessionTemplate(); }
    });

    $('#templateGrid').addEventListener('click', e => { const el = e.target.closest('[data-tpl]'); if (el) setDefaultTemplate(el.dataset.tpl); });
    onKeyActivate($('#templateGrid'), '[data-tpl]', el => setDefaultTemplate(el.dataset.tpl));

    const recentClick = e => { const el = e.target.closest('[data-run]'); if (el) selectRun(el.dataset.run); };
    $('#recentRuns').addEventListener('click', recentClick);
    onKeyActivate($('#recentRuns'), '[data-run]', el => selectRun(el.dataset.run));

    $('#instGrid').addEventListener('click', e => { const el = e.target.closest('[data-inst]'); if (el) toggleInstitution(el.dataset.inst); });
    onKeyActivate($('#instGrid'), '[data-inst]', el => toggleInstitution(el.dataset.inst));

    $('#runMain').addEventListener('click', e => {
      const el = e.target.closest('[data-run]'); if (el) selectRun(el.dataset.run, false);
      const rb = e.target.closest('[data-rollback]'); if (rb) issueCommand('rollback', { checkpointId: rb.dataset.rollback });
    });

    $('#runAside').addEventListener('click', e => {
      const cmdBtn = e.target.closest('[data-cmd]');
      if (cmdBtn && !cmdBtn.disabled) { issueCommand(cmdBtn.dataset.cmd, {}); return; }
      if (e.target.closest('#appointBtn')) { handleAppoint(); return; }
      const rb = e.target.closest('[data-rollback]');
      if (rb && !rb.disabled) { issueCommand('rollback', { checkpointId: rb.dataset.rollback }); }
    });

    const archiveClick = e => {
      const openBtn = e.target.closest('[data-open-run]');
      if (openBtn) { selectRun(openBtn.dataset.openRun); return; }
      const item = e.target.closest('[data-run]');
      if (item) {
        D.archiveRunId = item.dataset.run;
        api('/runs/' + encodeURIComponent(D.archiveRunId)).then(res => { D.archiveDetail = res.run; renderArchive(); }).catch(err => toast(err.message));
      }
    };
    $('#archiveList').addEventListener('click', archiveClick);
    $('#archiveDetail').addEventListener('click', archiveClick);

    /* ---------- 制度设计器 ---------- */
    $('#overviewGoDesigner').addEventListener('click', () => showView('designer'));

    $('#designSource').addEventListener('change', e => {
      const val = e.target.value || '';
      const idx = val.indexOf(':');
      const kind = idx === -1 ? '' : val.slice(0, idx);
      const id = idx === -1 ? '' : val.slice(idx + 1);
      if (!kind || !id) return;
      if (D.design && D.design.dirty && !window.confirm('当前改动尚未保存，切换底本会丢弃这些改动。继续？')) {
        e.target.value = `${D.design.source.kind}:${D.design.source.id}`;
        return;
      }
      loadDesignSource({ kind, id });
    });

    $('#designName').addEventListener('focusin', () => beginDesignEdit());
    $('#designName').addEventListener('input', e => {
      if (!D.design || !D.design.draft) return;
      D.design.draft.name = e.target.value;
      markDesignDirty();
    });
    $('#designName').addEventListener('focusout', () => { if (D.design) D.design.editingField = false; });

    $('#designSave').addEventListener('click', () => saveDesign(false));
    $('#designSaveAs').addEventListener('click', () => saveDesign(true));
    $('#designExport').addEventListener('click', exportDesign);
    $('#designImport').addEventListener('click', openImportModal);
    $('#designImport2').addEventListener('click', openImportModal);
    $('#designDelete').addEventListener('click', () => {
      if (D.design && D.design.source.kind === 'system') removeSystem(D.design.source.id);
    });

    $('#importClose').addEventListener('click', closeImportModal);
    $('#importCancel').addEventListener('click', closeImportModal);
    $('#importConfirm').addEventListener('click', confirmImport);
    $('#importModal').addEventListener('click', e => { if (e.target === $('#importModal')) closeImportModal(); });
    $('#importFile').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      try {
        const text = await f.text();
        $('#importText').value = text;
        const hint = $('#importHint');
        if (hint) hint.textContent = `已读取文件：${f.name}（${text.length} 字符），点「导入」确认。`;
      } catch (err) { toast('读取文件失败'); }
    });

    $('#designZoomOut').addEventListener('click', () => applyCanvasZoom(canvasZoom() - 0.1));
    $('#designZoomIn').addEventListener('click', () => applyCanvasZoom(canvasZoom() + 0.1));
    $('#designZoomLabel').addEventListener('click', () => applyCanvasZoom(1));
    $('#designFit').addEventListener('click', fitDesignCanvas);
    $('#designAddPos').addEventListener('click', openAddPositionModal);
    $('#positionClose').addEventListener('click', closeAddPositionModal);
    $('#positionCancel').addEventListener('click', closeAddPositionModal);
    $('#positionModal').addEventListener('click', e => { if (e.target === $('#positionModal')) closeAddPositionModal(); });
    $('#positionForm').addEventListener('submit', e => {
      e.preventDefault();
      const form = e.currentTarget;
      const data = new FormData(form);
      addDesignPosition(Object.fromEntries(data.entries()));
      closeAddPositionModal();
    });
    $('#designConnect').addEventListener('click', () => {
      if (!D.design) return;
      if (D.design.connectMode || D.design.connectFrom) { cancelConnect(); toast('已退出连接模式'); return; }
      D.design.connectMode = true;
      renderDesignCanvas(); renderDesignPanel();
      toast('连接模式：点击起点职位，再点终点职位');
    });
    $('#designDelPos').addEventListener('click', () => {
      if (D.design && D.design.selectedEdge != null) deleteDesignRelation(D.design.selectedEdge);
      else if (D.design && D.design.selectedPosId) deleteDesignPosition(D.design.selectedPosId);
      else toast('请先选中一个职位或一条连线');
    });
    $('#designUndo').addEventListener('click', undoDesign);

    $('#designStages').addEventListener('focusin', () => beginDesignEdit());
    $('#designStages').addEventListener('change', e => {
      const sel = e.target.closest('[data-stage-pos]'); if (!sel || !D.design) return;
      const kind = sel.dataset.stagePos; const posId = sel.value;
      if (!posId) return;
      const d = D.design.draft;
      d.stageOverrides = d.stageOverrides || {};
      d.stageOverrides[kind] = { ...(d.stageOverrides[kind] || {}), positionId: posId };
      D.design.editingField = false;
      markDesignDirty();
      renderDesignCanvas(); renderDesignPanel(); renderDesignStages();
    });

    const panel = $('#designPanel');
    panel.addEventListener('focusin', () => beginDesignEdit());
    panel.addEventListener('focusout', () => setTimeout(() => {
      if (D.design && !panel.contains(document.activeElement)) D.design.editingField = false;
    }, 0));
    panel.addEventListener('input', e => {
      if (!D.design || !D.design.draft) return;
      const d = D.design.draft;
      const t = e.target;
      if (t.dataset.field === 'note') { d.note = t.value; markDesignDirty(); return; }
      const field = t.dataset.field;
      if (field && d.selectedPosId) {
        updatePositionField(d.selectedPosId, field, t.value);
        markDesignDirty();
        return;
      }
      const stTitle = t.dataset.stageTitle, stFocus = t.dataset.stageFocus;
      if (stTitle || stFocus) {
        const kind = stTitle || stFocus;
        d.stageOverrides = d.stageOverrides || {};
        const cur = { ...(d.stageOverrides[kind] || {}) };
        if (stTitle) cur.title = t.value; else cur.focus = t.value;
        d.stageOverrides[kind] = cur;
        markDesignDirty();
        return;
      }
      if (t.dataset.deptName !== undefined) {
        const i = Number(t.dataset.deptName);
        if (d.depts && d.depts[i]) { d.depts[i].name = t.value; markDesignDirty(); }
        return;
      }
      if (t.dataset.deptDuty !== undefined) {
        const i = Number(t.dataset.deptDuty);
        if (d.depts && d.depts[i]) { d.depts[i].duty = t.value; markDesignDirty(); }
      }
    });
    panel.addEventListener('change', e => {
      if (!D.design || !D.design.draft) return;
      const t = e.target;
      if (t.dataset.power && D.design.selectedPosId) {
        beginDesignEdit();
        setPositionPower(D.design.selectedPosId, t.dataset.power, t.checked);
        D.design.editingField = false;
        markDesignDirty();
        return;
      }
      if (t.dataset.instOverride) {
        beginDesignEdit();
        const id = t.dataset.instOverride;
        const d = D.design.draft;
        d.institutionOverrides = d.institutionOverrides || {};
        if (t.value === '') delete d.institutionOverrides[id];
        else d.institutionOverrides[id] = t.value === 'true';
        D.design.editingField = false;
        markDesignDirty();
      }
    });
    panel.addEventListener('click', e => {
      if (!D.design || !D.design.draft) return;
      const d = D.design;
      const delRel = e.target.closest('[data-del-rel]');
      if (delRel) { deleteDesignRelation(Number(delRel.dataset.delRel)); return; }
      if (e.target.closest('[data-del-pos]')) { deleteDesignPosition(d.selectedPosId); return; }
      if (e.target.closest('[data-reset-pos]')) { if (d.selectedPosId) resetDesignPosition(d.selectedPosId); return; }
      if (e.target.closest('[data-deselect]')) {
        d.selectedPosId = null; d.selectedEdge = null; d.connectFrom = null; d.connectMode = false;
        renderDesignCanvas(); renderDesignPanel(); return;
      }
      if (e.target.closest('[data-add-dept]')) {
        pushDesignHistory();
        d.draft.depts = [...(d.draft.depts || []), { id: `dept-${Date.now().toString(36)}`, name: '新部门', duty: '职责说明' }];
        D.design.editingField = false;
        markDesignDirty(); renderDesignPanel(); return;
      }
      const delDept = e.target.closest('[data-del-dept]');
      if (delDept) {
        const i = Number(delDept.dataset.delDept);
        pushDesignHistory();
        d.draft.depts = (d.draft.depts || []).filter((_, k) => k !== i);
        D.design.editingField = false;
        markDesignDirty(); renderDesignPanel();
      }
    });

    const sysClick = e => {
      const btn = e.target.closest('[data-sys-act]'); if (!btn) return;
      const id = btn.dataset.sysId; const act = btn.dataset.sysAct;
      if (act === 'edit') {
        const same = D.design && D.design.source.kind === 'system' && D.design.source.id === id;
        if (D.design && D.design.dirty && !same && !window.confirm('当前改动尚未保存，载入其他制度会丢弃这些改动。继续？')) return;
        loadDesignSource({ kind: 'system', id }, true);
        showView('designer');
        toast('已载入该制度，可继续编辑');
      } else if (act === 'apply') applySystem(id);
      else if (act === 'remove') removeSystem(id);
    };
    $('#mySystemsOverview').addEventListener('click', sysClick);
    $('#systemGrid').addEventListener('click', sysClick);

    bindDesignCanvas();
  }

  /* ---------------- 自动刷新 ---------------- */
  async function autoRefresh() {
    if (document.hidden || D.busy || !D.state) return;
    const ae = document.activeElement;
    if (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) return;
    try {
      const view = await api('/state');
      applyView(view);
      if (D.selectedRunId) { const res = await api('/runs/' + encodeURIComponent(D.selectedRunId)); D.run = res.run; renderRun(); }
      if (D.archiveRunId) { const res = await api('/runs/' + encodeURIComponent(D.archiveRunId)); D.archiveDetail = res.run; renderArchive(); }
    } catch (e) {
      const chip = $('#runtimeChip');
      if (chip) { chip.textContent = '连接中断 · 重试中…'; chip.classList.add('degraded'); }
    }
  }

  /* ---------------- 启动 ---------------- */
  async function boot() {
    injectDefs(); injectSeal(); buildTexture(); injectHeroArt(); bindUI();
    // 动态层
    const q = new URLSearchParams(location.search);
    const v = q.get('view'); if (v && document.getElementById(v)) showView(v, true);
    if (canvas && ctx) {
      resizeSignal();
      addEventListener('resize', resizeSignal);
      addEventListener('scroll', () => {
        const y = window.scrollY;
        document.documentElement.style.setProperty('--par-hall', (-y * .09) + 'px');
        document.documentElement.style.setProperty('--par-cloud', (-y * .045) + 'px');
        document.documentElement.style.setProperty('--par-beam', (y * .03) + 'px');
      }, { passive: true });
      requestAnimationFrame(drawSignal);
    }
    await refreshNow(false);
    if (D.state) { D.motion = D.state.settings.motion !== false; applyMotionClass(); }
    if (D.view === 'designer') ensureDesigner();
    // 首次进入若指定了运行
    const qr = q.get('run');
    if (qr) selectRun(qr, false);
    setInterval(autoRefresh, 5000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
