/* 天章 · 浏览器端插件（CJS 模块包，遵循 DSH __ModuleLoader__ 约定）
 * 1) 设置页「天章」分区：内嵌 /tianzhang/ 仪表盘；
 * 2) 全局悬浮朱印「章」：打开右下角浮动终端（不占满全屏，可点关闭 / 点面板外 / 按 Esc），
 *    并把当前对话的 sessionId 传给仪表盘，用于「仅当前对话应用」制度；
 * 3) 原生右侧栏「天章」页签：展示多智能体工作框架与任务进程；天章开朝后自动展开，
 *    同时提供右侧栏引导页入口，便于手动打开。 */
window.__ModuleLoader__.load({
  id: 'dsh-tianzhang',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;

    var name = 'tianzhang';
    var inject = ['slots', 'sessions'];
    var clientCtx = null;

    function readSessionId() {
      try {
        var svc = (clientCtx && (clientCtx.sessions || (typeof clientCtx.get === 'function' && clientCtx.get('sessions')))) || null;
        var list = svc && svc.list;
        var snap = list && typeof list.getSnapshot === 'function' ? list.getSnapshot() : null;
        if (snap && snap.byId) {
          var ids = Object.keys(snap.byId).filter(function (id) {
            var r = snap.byId[id] && snap.byId[id].retainedBy;
            return r && r.mainView > 0;
          });
          if (ids.length) return ids[0];
        }
      } catch (e) {}
      try {
        var hay = String(location.hash || '') + ' ' + String(location.search || '') + ' ' + String(location.pathname || '');
        var m = hay.match(/(?:session[=\/]|sessions?\/)([A-Za-z0-9_-]{6,})/);
        if (m) return m[1];
      } catch (e) {}
      return '';
    }

    var sidebarRightService = null;
    // 每个（会话, 运行）只自动展开一次右侧栏，用户手动收起后不再反复打扰。
    var autoOpenedRuns = {};
    var AUTO_OPEN_STATUSES = { running: true, awaiting_imperial: true, paused: true };

    function currentSidebarSessionId(svc) {
      try {
        var mounted = svc && svc.mounted;
        if (mounted && typeof mounted.getSnapshot === 'function') {
          var sid = mounted.getSnapshot();
          if (sid) return String(sid);
        }
      } catch (e) {}
      return readSessionId();
    }

    // 天章开朝后自动把原生右侧栏展开到「天章」页签，形成多智能体工作框架可视化。
    function useAutoOpenSidebar() {
      React.useEffect(function () {
        if (typeof fetch !== 'function' || typeof setInterval !== 'function') return undefined;
        var stopped = false;
        var inFlight = false;
        var check = function () {
          if (stopped || inFlight) return;
          var svc = sidebarRightService;
          if (!svc || typeof svc.openTab !== 'function') return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          var sid = currentSidebarSessionId(svc);
          if (!sid) return;
          inFlight = true;
          fetch('/tianzhang/api/sidebar?session=' + encodeURIComponent(sid), { cache: 'no-store' })
            .then(function (res) { return res.ok ? res.json() : null; })
            .then(function (body) {
              inFlight = false;
              if (stopped || !body || !body.ok || !body.run) return;
              if (!AUTO_OPEN_STATUSES[body.run.status]) return;
              // 只为当前对话自己的运行自动展开，避免把别处的任务显示到当前右侧栏。
              if (String(body.run.sessionId || '') !== sid) return;
              if (currentSidebarSessionId(svc) !== sid) return;
              var key = sid + '|' + body.run.id;
              if (autoOpenedRuns[key]) return;
              try {
                svc.openTab(SIDEBAR_TAB_KIND);
                autoOpenedRuns[key] = true;
              } catch (e) { /* 会话可能尚未挂载，下一轮再试 */ }
            })
            .catch(function () { inFlight = false; });
        };
        check();
        var timer = setInterval(check, 4000);
        return function () { stopped = true; clearInterval(timer); };
      }, []);
    }

    function TianzhangSection() {
      return h('div', {
        style: { width: '100%', height: '100%', minHeight: '72vh', display: 'flex', flexDirection: 'column', background: '#070d0b', border: '1px solid rgba(200,161,93,.22)' }
      }, h('iframe', {
        src: '/tianzhang/?view=overview',
        title: '天章 · 制度化 Agent 编排器',
        style: { width: '100%', flex: '1 1 auto', minHeight: '72vh', border: '0', display: 'block', background: '#070d0b' }
      }));
    }

    var LAUNCHER_POS_KEY = 'dsh-tianzhang-launcher-position-v1';
    function clampLauncherPos(pos) {
      var size = 46, edge = 8;
      var top = edge + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-frame-chrome-top')) || 0);
      return {
        x: Math.min(Math.max(edge, Number(pos.x) || 0), Math.max(edge, window.innerWidth - size - edge)),
        y: Math.min(Math.max(top, Number(pos.y) || 0), Math.max(top, window.innerHeight - size - edge))
      };
    }
    function readLauncherPos() {
      try {
        var raw = localStorage.getItem(LAUNCHER_POS_KEY);
        return raw ? clampLauncherPos(JSON.parse(raw)) : null;
      } catch (e) { return null; }
    }

    function Launcher() {
      useAutoOpenSidebar();
      var s0 = React.useState(false);
      var open = s0[0], setOpen = s0[1];
      var s1 = React.useState('');
      var sessionId = s1[0], setSessionId = s1[1];
      var s2 = React.useState(readLauncherPos);
      var launcherPos = s2[0], setLauncherPos = s2[1];
      var dragRef = React.useRef(null);
      var suppressClick = React.useRef(false);
      React.useEffect(function () {
        var onResize = function () { setLauncherPos(function (p) { return p ? clampLauncherPos(p) : p; }); };
        window.addEventListener('resize', onResize);
        return function () { window.removeEventListener('resize', onResize); };
      }, []);
      var saveLauncherPos = function (pos) {
        var next = clampLauncherPos(pos);
        setLauncherPos(next);
        try { localStorage.setItem(LAUNCHER_POS_KEY, JSON.stringify(next)); } catch (e) {}
      };
      var onLauncherPointerDown = function (e) {
        if (e.button != null && e.button !== 0) return;
        var rect = e.currentTarget.getBoundingClientRect();
        dragRef.current = {
          pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
          originX: rect.left, originY: rect.top, moved: false
        };
        suppressClick.current = false;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
      };
      var onLauncherPointerMove = function (e) {
        var drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        var dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) < 4) return;
        drag.moved = true;
        e.currentTarget.style.cursor = 'grabbing';
        saveLauncherPos({ x: drag.originX + dx, y: drag.originY + dy });
      };
      var endLauncherDrag = function (e) {
        var drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        dragRef.current = null;
        suppressClick.current = drag.moved;
        e.currentTarget.style.cursor = 'grab';
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) {}
      };
      React.useEffect(function () {
        var onOpen = function (e) {
          if (e && e.detail && e.detail.sessionId) setSessionId(e.detail.sessionId);
          else setSessionId(readSessionId());
          setOpen(true);
        };
        window.addEventListener(SIDEBAR_OPEN_EVENT, onOpen);
        return function () { window.removeEventListener(SIDEBAR_OPEN_EVENT, onOpen); };
      }, []);
      React.useEffect(function () {
        if (!open) return undefined;
        var onKey = function (e) { if (e.key === 'Escape') setOpen(false); };
        window.addEventListener('keydown', onKey);
        return function () { window.removeEventListener('keydown', onKey); };
      }, [open]);
      var openPanel = function () {
        setSessionId(readSessionId());
        setOpen(true);
      };
      var closePanel = function () { setOpen(false); };
      var btn = h('button', {
        type: 'button',
        title: '天章 · 御前制度终端',
        'aria-label': '打开天章御前制度终端',
        onClick: function () { if (suppressClick.current) { suppressClick.current = false; return; } open ? closePanel() : openPanel(); },
        onPointerDown: onLauncherPointerDown,
        onPointerMove: onLauncherPointerMove,
        onPointerUp: endLauncherDrag,
        onPointerCancel: endLauncherDrag,
        title: '天章 · 拖动「章」可移动位置，点击打开',
        style: Object.assign({
          position: 'fixed', zIndex: 2147483002, pointerEvents: 'auto',
          width: '46px', height: '46px', borderRadius: '6px', cursor: 'grab', touchAction: 'none',
          border: '1px solid rgba(243,226,198,.5)', background: open ? '#7d2a1f' : '#a43a2b', color: '#f7ecd8',
          font: '600 20px/1 SimSun, "Songti SC", serif', letterSpacing: '.02em',
          boxShadow: '0 6px 18px rgba(0,0,0,.45), inset 0 0 0 2px rgba(243,226,198,.22)',
          transform: 'rotate(-2.5deg)', WebkitAppRegion: 'no-drag'
        }, launcherPos ? { left: launcherPos.x + 'px', top: launcherPos.y + 'px' } : { right: '24px', bottom: '78px' })
      }, '章');

      var iframeSrc = '/tianzhang/' + (sessionId ? '?session=' + encodeURIComponent(sessionId) + '&view=overview' : '?view=overview');
      var closeBtn = function (extraStyle) {
        return h('button', {
          type: 'button',
          'aria-label': '关闭天章御前制度终端',
          onClick: closePanel,
          style: Object.assign({
            cursor: 'pointer', padding: '7px 16px', border: '1px solid rgba(243,226,198,.55)',
            background: '#a43a2b', color: '#f7ecd8', fontSize: '12px', lineHeight: '1.4',
            fontFamily: '"Microsoft YaHei", sans-serif', letterSpacing: '.06em', WebkitAppRegion: 'no-drag'
          }, extraStyle || {})
        }, '✕ 关闭 · Esc');
      };

      // 非全屏浮动面板：右下角悬浮，面板外半透明遮罩可点击关闭；不覆盖整个窗口，不会挡住系统关闭按钮。
      var overlay = open ? h('div', {
        role: 'dialog', 'aria-label': '天章御前制度终端',
        onMouseDown: function (e) { if (e.target === e.currentTarget) closePanel(); },
        style: {
          position: 'fixed', inset: 0, zIndex: 2147483001, pointerEvents: 'auto',
          background: 'rgba(3,6,5,.42)',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end',
          paddingLeft: '24px', paddingRight: '24px', paddingBottom: '136px',
          paddingTop: 'calc(var(--dsh-frame-chrome-top, 0px) + 16px)', boxSizing: 'border-box',
          WebkitAppRegion: 'no-drag'
        }
      },
        h('div', {
          onMouseDown: function (e) { e.stopPropagation(); },
          style: {
            width: 'min(1180px, calc(100vw - 48px))',
            height: 'min(760px, calc(100vh - 156px - var(--dsh-frame-chrome-top, 0px)))',
            minHeight: '360px', display: 'flex', flexDirection: 'column',
            background: '#070d0b', border: '1px solid rgba(200,161,93,.55)',
            boxShadow: '0 24px 70px rgba(0,0,0,.65), inset 0 0 0 1px rgba(243,226,198,.06)',
            overflow: 'hidden', WebkitAppRegion: 'no-drag'
          }
        },
          // 面板头部：标题 + 醒目的关闭按钮（不依赖宿主窗口标题栏，任何平台都能点）
          h('div', {
            style: {
              flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '14px',
              padding: '9px 14px 9px 18px', borderBottom: '1px solid rgba(200,161,93,.3)',
              background: '#0b1411', color: '#e8cb93',
              font: '600 14px/1.4 SimSun, "Songti SC", serif', letterSpacing: '.14em',
              WebkitAppRegion: 'no-drag'
            }
          },
            h('span', null, '天章 · 御前制度终端'),
            h('span', { style: { display: 'flex', alignItems: 'center', gap: '12px', WebkitAppRegion: 'no-drag' } },
              h('a', {
                href: iframeSrc, target: '_blank', rel: 'noreferrer',
                style: { color: '#c8a15d', fontSize: '12px', textDecoration: 'none', fontFamily: '"Microsoft YaHei", sans-serif', letterSpacing: '.04em' }
              }, '新窗口打开'),
              closeBtn({ padding: '7px 18px', fontSize: '13px' })
            )
          ),
          h('div', { style: { flex: '1 1 auto', minHeight: 0, background: '#070d0b' } },
            h('iframe', {
              src: iframeSrc,
              title: '天章 · 制度化 Agent 编排器',
              style: { width: '100%', height: '100%', border: '0', display: 'block', background: '#070d0b' }
            })
          ),
          // 面板底部：再次给出关闭入口与提示
          h('div', {
            style: {
              flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '14px',
              padding: '8px 14px 8px 18px', borderTop: '1px solid rgba(200,161,93,.22)',
              background: '#0b1411', color: '#8f8a78', fontSize: '11px',
              fontFamily: '"Microsoft YaHei", sans-serif', letterSpacing: '.04em', WebkitAppRegion: 'no-drag'
            }
          },
            h('span', null, sessionId ? '已关联当前对话：可只对当前对话应用制度' : '点击面板外或按 Esc 也可关闭'),
            closeBtn({ padding: '5px 14px', fontSize: '12px' })
          )
        )
      ) : null;
      return h(React.Fragment, null, btn, overlay);
    }

    var SIDEBAR_TAB_ID = '@dsh-tianzhang/sidebar';
    var SIDEBAR_TAB_KIND = 'tianzhang';
    var SIDEBAR_OPEN_EVENT = 'tianzhang:open-terminal';
    var SB = {
      bg: 'var(--dsw-alias-bg-base, #070d0b)',
      panel: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base, #0b1411))',
      text: 'var(--dsw-alias-label-primary, #e8cb93)',
      secondary: 'var(--dsw-alias-label-secondary, #aaa28d)',
      muted: 'var(--dsw-alias-label-tertiary, #777364)',
      border: 'var(--dsw-alias-border-l2, rgba(200,161,93,.24))',
      accent: 'var(--dsw-alias-state-business-primary, #b88942)',
      success: 'var(--dsw-alias-state-success-primary, #4f9b78)',
      warning: 'var(--dsw-alias-state-warn-primary, #c79a4a)',
      error: 'var(--dsw-alias-state-error-primary, #b95545)'
    };

    function SidebarPosition(props) {
      var p = props.position, depth = props.depth || 0;
      var stateColor = p.state === 'active' ? SB.warning : p.state === 'done' ? SB.success : SB.muted;
      return h('div', { style: { position: 'relative', paddingLeft: depth ? 16 : 0 } },
        depth ? h('span', { style: { position: 'absolute', left: 4, top: 0, bottom: 0, width: 1, background: SB.border } }) : null,
        h('div', { title: p.duty || '', style: {
          display: 'flex', alignItems: 'center', gap: 8, padding: '7px 8px', margin: '2px 0',
          border: '1px solid ' + (p.state === 'active' ? stateColor : SB.border), borderRadius: 7,
          background: p.state === 'active' ? 'color-mix(in srgb, ' + stateColor + ' 10%, transparent)' : 'transparent'
        } },
          h('span', { style: { width: 7, height: 7, borderRadius: '50%', flex: '0 0 auto', background: stateColor, boxShadow: p.state === 'active' ? '0 0 0 3px color-mix(in srgb, ' + stateColor + ' 16%, transparent)' : 'none' } }),
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 } },
              h('strong', { style: { color: SB.text, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, p.name),
              h('span', { style: { color: SB.muted, fontSize: 10, whiteSpace: 'nowrap' } }, p.title)
            ),
            h('small', { style: { display: 'block', color: SB.secondary, fontSize: 10, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, (p.holder && p.holder.name || '待任命') + ' · ' + (p.state === 'active' ? '执政中' : p.state === 'done' ? '已办' : '待命'))
          )
        ),
        (p.children || []).length ? h('div', { style: { marginTop: 2 } }, p.children.map(function (child) {
          return h(SidebarPosition, { key: child.id, position: child, depth: depth + 1 });
        })) : null
      );
    }

    function TianzhangSidebar(props) {
      var sessionId = props.sessionId || '';
      var tabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
      var visible = !tabInfo || !tabInfo.tab || tabInfo.tab.visible !== false;
      var s0 = React.useState(null); var data = s0[0], setData = s0[1];
      var s1 = React.useState(true); var loading = s1[0], setLoading = s1[1];
      var s2 = React.useState(''); var error = s2[0], setError = s2[1];
      var s3 = React.useState(0); var tick = s3[0], setTick = s3[1];
      React.useEffect(function () {
        if (!visible) return undefined;
        var stopped = false, controller = null;
        var load = function () {
          if (controller) controller.abort();
          controller = new AbortController();
          setLoading(true);
          fetch('/tianzhang/api/sidebar' + (sessionId ? '?session=' + encodeURIComponent(sessionId) : ''), { cache: 'no-store', signal: controller.signal })
            .then(function (res) { return res.json().then(function (body) { if (!res.ok || !body.ok) throw new Error(body.error || ('HTTP ' + res.status)); return body; }); })
            .then(function (body) { if (!stopped) { setData(body); setError(''); } })
            .catch(function (e) { if (!stopped && e.name !== 'AbortError') setError(e.message || '读取失败'); })
            .finally(function () { if (!stopped) setLoading(false); });
        };
        load();
        var timer = setInterval(function () { if (document.visibilityState !== 'hidden') load(); }, 5000);
        return function () { stopped = true; clearInterval(timer); if (controller) controller.abort(); };
      }, [sessionId, visible, tick]);
      var openTerminal = function () { try { window.dispatchEvent(new CustomEvent(SIDEBAR_OPEN_EVENT, { detail: { sessionId: sessionId } })); } catch (e) {} };
      if (loading && !data) return h('div', { style: { padding: 24, color: SB.secondary, fontSize: 12 } }, '正在读取天章架构…');
      if (error && !data) return h('div', { style: { padding: 20, color: SB.error, fontSize: 12 } },
        h('div', { style: { marginBottom: 12 } }, '天章侧栏暂不可用：' + error),
        h('button', { onClick: function () { setTick(function (v) { return v + 1; }); }, style: { color: SB.text, background: 'transparent', border: '1px solid ' + SB.border, borderRadius: 6, padding: '6px 10px', cursor: 'pointer' } }, '重试')
      );
      if (!data) return null;
      var run = data.run, c = data.counts;
      var statusText = run ? run.statusLabel : '待命';
      var statusColor = run && run.status === 'running' ? SB.warning : run && run.status === 'completed' ? SB.success : SB.muted;
      // 宿主右侧栏的 tabBody 是 overflow:hidden 的纵向 flex 容器；这里必须自己成为滚动容器，
      // 否则内容超出后会被裁剪，滚轮和拖拽滚动条都不会生效。
      return h('div', { style: {
        flex: '1 1 auto', minHeight: 0, minWidth: 0, height: '100%',
        boxSizing: 'border-box', overflowY: 'auto', overflowX: 'hidden',
        overscrollBehavior: 'contain', scrollbarGutter: 'stable',
        WebkitOverflowScrolling: 'touch', userSelect: 'text',
        background: SB.bg, color: SB.text, padding: '14px 12px 24px', fontSize: 12
      } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 9, marginBottom: 14 } },
          h('span', { style: { width: 30, height: 30, display: 'grid', placeItems: 'center', background: '#a43a2b', color: '#f7ecd8', border: '1px solid rgba(243,226,198,.5)', borderRadius: 5, font: '600 17px/1 SimSun, serif', transform: 'rotate(-2deg)' } }, '章'),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('strong', { style: { display: 'block', font: '600 14px/1.3 SimSun, serif', letterSpacing: '.12em' } }, '天章'),
            h('small', { style: { color: SB.muted, fontSize: 10 } }, '智能体架构 · 实时任务进程')
          ),
          h('button', { onClick: function () { setTick(function (v) { return v + 1; }); }, title: '立即刷新', style: { border: '1px solid ' + SB.border, background: 'transparent', color: SB.secondary, borderRadius: 6, width: 28, height: 28, cursor: 'pointer' } }, '↻')
        ),
        h('div', { style: { border: '1px solid ' + SB.border, borderRadius: 9, padding: 11, background: SB.panel, marginBottom: 10 } },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' } },
            h('strong', { style: { fontSize: 13, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, data.system.name),
            h('span', { style: { flex: '0 0 auto', color: statusColor, fontSize: 10 } }, statusText)
          ),
          h('div', { style: { color: SB.muted, fontSize: 10, marginTop: 4 } }, data.system.templateName + ' · v' + data.system.version + ' · ' + (data.system.scope === 'session' ? '仅当前对话' : '全局应用')),
          run ? h('div', { style: { marginTop: 10 } },
            h('div', { style: { color: SB.secondary, fontSize: 11, lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, run.title),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', color: SB.muted, fontSize: 10, margin: '8px 0 5px' } }, h('span', null, run.stageTitle), h('span', null, run.progress + '%')),
            h('div', { style: { height: 4, borderRadius: 4, overflow: 'hidden', background: 'color-mix(in srgb, ' + SB.border + ' 65%, transparent)' } }, h('div', { style: { height: '100%', width: run.progress + '%', background: SB.accent, transition: 'width .3s ease' } }))
          ) : h('div', { style: { color: SB.muted, fontSize: 11, marginTop: 9, lineHeight: 1.6 } }, '当前制度已就绪。在对话中让天章开朝后，这里会显示真实运行与子智能体。')
        ),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, marginBottom: 14 } },
          [[c.active, '执政'], [c.subagents, '子智能体'], [c.completed, '办竣'], [c.failed, '未竟']].map(function (item, i) {
            return h('div', { key: i, style: { border: '1px solid ' + SB.border, borderRadius: 7, padding: '7px 3px', textAlign: 'center', background: SB.panel } },
              h('b', { style: { display: 'block', color: i === 3 && item[0] ? SB.error : SB.text, fontSize: 15 } }, item[0]),
              h('small', { style: { color: SB.muted, fontSize: 9 } }, item[1])
            );
          })
        ),
        h('div', { style: { color: SB.secondary, fontSize: 10, marginBottom: 7, letterSpacing: '.06em' } }, '五阶段'),
        h('div', { style: { display: 'flex', gap: 3, marginBottom: 15 } }, data.system.stages.map(function (stage, i) {
          var color = stage.state === 'active' ? SB.warning : stage.state === 'done' ? SB.success : SB.muted;
          return h('div', { key: stage.kind + i, title: stage.title, style: { flex: 1, minWidth: 0, borderTop: '2px solid ' + color, paddingTop: 5, color: stage.state === 'idle' ? SB.muted : color, fontSize: 9, textAlign: 'center' } }, ['起草', '复核', '执行', '监察', '御批'][i] || stage.kind);
        })),
        h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 } },
          h('strong', { style: { fontSize: 12 } }, '智能体架构'),
          h('small', { style: { color: SB.muted, fontSize: 9 } }, c.positions + ' 个职位')
        ),
        h('div', { style: { border: '1px solid ' + SB.border, borderRadius: 9, padding: '7px 5px', background: SB.panel, marginBottom: 15 } }, data.system.tree.map(function (p) {
          return h(SidebarPosition, { key: p.id, position: p });
        })),
        h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 } },
          h('strong', { style: { fontSize: 12 } }, '任务进程'),
          h('small', { style: { color: SB.muted, fontSize: 9 } }, c.completed + '/' + data.tasks.length + ' 办竣')
        ),
        h('div', { style: { border: '1px solid ' + SB.border, borderRadius: 9, overflow: 'hidden', background: SB.panel } }, data.tasks.length ? data.tasks.slice(0, 40).map(function (task, i) {
          var color = task.status === 'completed' ? SB.success : task.status === 'failed' ? SB.error : task.status === 'running' ? SB.warning : SB.muted;
          return h('div', { key: String(task.id) + i, style: { display: 'flex', gap: 8, padding: '9px 10px', borderBottom: i < data.tasks.length - 1 ? '1px solid ' + SB.border : 'none' } },
            h('span', { style: { width: 6, height: 6, marginTop: 5, borderRadius: '50%', flex: '0 0 auto', background: color } }),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8 } }, h('b', { style: { color: SB.secondary, fontSize: 10 } }, task.dept), h('span', { style: { color, fontSize: 9, flex: '0 0 auto' } }, task.status === 'completed' ? '办竣' : task.status === 'failed' ? '未竟' : task.status === 'running' ? '进行中' : '待办')),
              h('div', { style: { color: SB.text, fontSize: 11, lineHeight: 1.5, marginTop: 3, wordBreak: 'break-word' } }, task.task),
              h('small', { style: { display: 'block', color: SB.muted, fontSize: 9, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, task.detail)
            )
          );
        }) : h('div', { style: { padding: '13px 10px', color: SB.muted, fontSize: 10, lineHeight: 1.6 } }, '尚未拆分任务。起草阶段提交计划后，这里会显示真实分项与遣使结果。')),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 13 } },
          h('small', { style: { color: data.adapter.subagents.available ? SB.success : SB.warning, fontSize: 9 } }, data.adapter.subagents.available ? '真实子智能体已连接' : '子智能体服务不可用'),
          h('button', { onClick: openTerminal, style: { color: SB.text, background: 'transparent', border: '1px solid ' + SB.border, borderRadius: 6, padding: '6px 9px', fontSize: 10, cursor: 'pointer', whiteSpace: 'nowrap' } }, '打开天章 →')
        ),
        error ? h('small', { style: { display: 'block', color: SB.error, marginTop: 8, fontSize: 9 } }, '同步暂时失败：' + error) : null
      );
    }

    function apply(ctx) {
      clientCtx = ctx;
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'tianzhang',
          order: 36,
          label: function () { return '天章'; }
        }, TianzhangSection);
      });
      ctx.slots.inject('shell.overlay', function () {
        return ctx.slots.register({
          name: 'shell.overlay',
          id: 'tianzhang-launcher',
          label: function () { return '天章'; }
        }, Launcher);
      });
      // 原生右侧栏：与宿主内置的文件/终端/浏览器页签走同一套 tab 类型与内容插槽。
      ctx.inject(['sidebarRight', 'sidebarRightTabs'], function (native) {
        sidebarRightService = native.sidebarRight || null;
        native.effect(function () {
          return native.sidebarRightTabs.register({
            id: SIDEBAR_TAB_ID,
            kind: SIDEBAR_TAB_KIND,
            title: function () { return '天章'; },
            // 右侧栏引导页（“开始”页）入口：没有它，页签只能靠程序打开，用户点不到。
            guide: [{
              id: 'tianzhang',
              order: 40,
              title: function () { return '天章'; },
              description: function () { return '多智能体工作框架 · 任务进程实时可视化'; }
            }]
          });
        });
        native.effect(function () {
          return native.slots.inject('sidebar.right.pane.tab', function () {
            return native.slots.register({
              name: 'sidebar.right.pane.tab',
              key: SIDEBAR_TAB_ID
            }, TianzhangSidebar);
          });
        });
      });
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  }
});
