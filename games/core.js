/* 미니게임 공통 틀
   - 포털 로그인(같은 저장소)을 그대로 씁니다. 로그인이 안 돼 있으면 포털 로그인 뒤 돌아옵니다.
   - 화면: #/ 게임 목록과 순위 요약, #/<게임id>/<난이도> 게임 화면
   - 게임마다 games/<id>/game.js가 N2G.register(id, 게임)로 자기를 알립니다. 게임이 할 일은
     mount(칸, { puzzle, saved, onChange(상태), onSolved(답) }) → { reset(), lock(), destroy() } 뿐이고,
     시작·이어 하기·시간 재기·정답 내기·순위표는 이 파일이 맡습니다.
   - 시간과 정답은 서버(DB 함수 game_start, game_finish)가 확인합니다. 화면의 시계는 보여 주기만 합니다. */
(function () {
  'use strict';
  var C = window.PORTAL_CONFIG || {}, CATALOG = window.N2G_CATALOG || [];
  var app = document.getElementById('app');
  var LOGO = '../assets/n2soft-logo.png', SSO_KEY = 'n2g:sso-at';
  var ROLE = { admin: '관리자', maker: '서비스 담당자', member: '일반 직원' };
  var authStorage = {
    getItem: function (k) { try { var v = sessionStorage.getItem(k); return v !== null ? v : localStorage.getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) { try { if (localStorage.getItem('n2portal:keep') === '1') { localStorage.setItem(k, v); sessionStorage.removeItem(k); } else { sessionStorage.setItem(k, v); localStorage.removeItem(k); } } catch (e) {} },
    removeItem: function (k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} }
  };
  var LS = {
    get: function (k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var sb = null, me = null, games = {}, loading = {}, view = null;   // view: 지금 화면의 정리 함수들

  /* ───── 작은 도구 ───── */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function fmt(ms, tenths) {
    ms = Math.max(0, ms | 0);
    var s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
    var t = (h ? h + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
    return tenths ? t + '.' + Math.floor((ms % 1000) / 100) : t;
  }
  // 기록 보여 주기: catalog의 score가 'points'면 점수, 아니면 시간
  function rec(game, v) {
    var cat = gameById(game);
    return cat && cat.score === 'points' ? Number(v || 0).toLocaleString('ko-KR') + '점' : fmt(v, true);
  }
  function when(iso) {
    var d = new Date(iso), now = new Date();
    if (d.toDateString() === now.toDateString()) return '오늘';
    var y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return '어제';
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'g-toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3200);
  }
  function gameById(id) { for (var i = 0; i < CATALOG.length; i++) if (CATALOG[i].id === id) return CATALOG[i]; return null; }
  function levelOf(g, id) { for (var i = 0; i < g.levels.length; i++) if (g.levels[i].id === id) return g.levels[i]; return g.levels[0]; }

  /* ───── 서버 ───── */
  async function rpc(fn, args) {
    var r = await sb.rpc(fn, args || {});
    if (r.error) { var e = new Error(r.error.message || '요청을 처리하지 못했어요.'); e.code = r.error.code; e.status = r.status; throw e; }
    return r.data;
  }
  function setupMissing(e) { return e && (e.code === 'PGRST202' || e.code === '42883' || /function .* does not exist|Could not find the function/i.test(e.message)); }
  var api = {
    start: function (game, level) { return rpc('game_start', { p_game: game, p_level: level }); },
    resume: function (run) { return rpc('game_resume', { p_run: run }); },
    finish: function (run, answer) { return rpc('game_finish', { p_run: run, p_answer: answer }); },
    board: function (game, level, limit) { return rpc('game_board', { p_game: game, p_level: level, p_limit: limit || 20 }); }
  };

  /* ───── 틀(포털과 같은 머리글) ───── */
  function shell(body) {
    var mgr = me && (me.role === 'admin' || me.role === 'maker');
    return '<header class="top"><div class="wrap top-in">' +
      '<a class="brand" href="../#portal" aria-label="엔투소프트 통합 포털"><img src="' + LOGO + '" alt="N2SOFT"><i aria-hidden="true"></i><span>통합 포털</span></a>' +
      '<nav class="nav" aria-label="주요 메뉴"><a href="../#portal">서비스</a><a href="../#pick">N2 픽</a><a href="#/" aria-current="page"><span><span class="nv-l">미니</span>게임</span></a>' +
        (mgr ? '<a href="../#admin"><span>관리<span class="nv-l"> 콘솔</span></span></a>' : '') + '</nav>' +
      (me ? '<div class="me"><button class="av" type="button" id="g-av" aria-expanded="false" aria-controls="g-menu" aria-label="내 계정: ' + esc(me.name) + '">' + esc(me.name.charAt(0)) + '</button>' +
        '<div class="menu" id="g-menu" hidden><div class="m-who"><b>' + esc(me.name) + '</b><span>' + esc(me.email) + '</span><span class="m-tags"><em>' + esc(me.dept) + '</em><em>' + (ROLE[me.role] || '') + '</em></span></div>' +
        '<button class="m-out" type="button" id="g-out">로그아웃</button></div></div>' : '') +
      '</div></header><main id="main" class="gmain">' + body + '</main><footer class="foot"><div class="wrap">© N2SOFT</div></footer>';
  }
  function bindShell() {
    var av = $('#g-av'), mn = $('#g-menu');
    if (av) av.addEventListener('click', function (e) { e.stopPropagation(); var open = mn.hidden; mn.hidden = !open; av.setAttribute('aria-expanded', String(open)); });
    var out = $('#g-out');
    if (out) out.addEventListener('click', async function () { try { await sb.auth.signOut(); } catch (e) {} location.href = '../'; });
  }
  function fatal(title, msg, link) {
    app.innerHTML = shell('<div class="wrap g-fatal"><h1>' + esc(title) + '</h1><p class="lead">' + esc(msg) + '</p>' +
      (link ? '<p style="margin-top:20px"><a class="btn btn-o" href="' + esc(link[1]) + '">' + esc(link[0]) + '</a></p>' : '') + '</div>');
    bindShell();
  }

  /* ───── 순위표 ───── */
  function boardHtml(rows, opts) {
    opts = opts || {};
    if (!rows || !rows.length) return '<p class="g-empty">아직 기록이 없어요. 첫 기록의 주인공이 되어 보세요.</p>';
    var out = [], prev = 0;
    rows.forEach(function (r) {
      if (prev && r.rank > prev + 1) out.push('<li class="gap" aria-hidden="true">⋯</li>');
      prev = r.rank;
      out.push('<li class="' + (r.me ? 'me' : '') + (r.rank <= 3 ? ' top' + r.rank : '') + '">' +
        '<span class="rk">' + r.rank + '</span>' +
        '<span class="who"><b>' + esc(r.name) + (r.me ? ' <em>나</em>' : '') + '</b><small>' + esc(r.dept || '') + (opts.compact ? '' : ' · ' + r.solved + '판 · ' + when(r.achieved_at)) + '</small></span>' +
        '<span class="tm">' + rec(opts.game, r.best_ms) + '</span></li>');
    });
    return '<ol class="g-board' + (opts.compact ? ' compact' : '') + '">' + out.join('') + '</ol>';
  }

  /* ───── 화면: 게임 목록 ───── */
  async function viewHub() {
    app.innerHTML = shell('<section class="hero"><div class="wrap phead-in"><div class="hi"><h1>미니게임</h1>' +
      '<p class="lead">쉬는 시간에 가볍게 한 판. 기록은 직원 모두가 보는 순위표에 올라갑니다.</p></div></div></section>' +
      '<div class="wrap g-hub">' + (CATALOG.length ? '' : '<p class="g-empty">지금 열려 있는 게임이 없어요.</p>') + CATALOG.map(function (g) {
        return '<article class="g-card"><div class="g-card-h"><div class="g-art" aria-hidden="true">' + art(g.id) + '</div><div><h2>' + esc(g.name) + '</h2><p>' + esc(g.tagline) + '</p></div>' +
          '<a class="btn btn-p" href="#/' + esc(g.id) + '">하러 가기</a></div>' +
          '<div class="g-tops">' + g.levels.map(function (l) {
            return '<section><h3>' + esc(l.name) + ' <span>' + esc(l.note || '') + '</span></h3><div class="g-top" data-g="' + esc(g.id) + '" data-l="' + esc(l.id) + '"><p class="g-empty">불러오는 중…</p></div></section>';
          }).join('') + '</div></article>';
      }).join('') +
      '<p class="note">다른 게임도 차례로 늘어납니다. 하고 싶은 게임이 있으면 포털 관리자에게 알려 주세요.</p></div>');
    bindShell();
    document.title = '미니게임 · 엔투소프트 통합 포털';
    var boxes = Array.prototype.slice.call(document.querySelectorAll('.g-top'));
    await Promise.all(boxes.map(async function (b) {
      try {
        var rows = await api.board(b.dataset.g, b.dataset.l, 3);
        b.innerHTML = boardHtml(rows, { compact: true, game: b.dataset.g });
      } catch (e) {
        b.innerHTML = setupMissing(e) ? '<p class="err">DB 준비가 필요해요. 관리자에게 알려 주세요.</p>' : '<p class="err">순위를 불러오지 못했어요.</p>';
      }
    }));
  }
  function art(id) {
    if (id === 'slitherlink') return '<svg viewBox="-0.3 -0.3 3.6 3.6"><path d="M0 0H2V1H3V3H1V2H0Z" fill="none" stroke="currentColor" stroke-width=".16" stroke-linejoin="round"/>' +
      [0, 1, 2, 3].map(function (r) { return [0, 1, 2, 3].map(function (c) { return '<circle cx="' + c + '" cy="' + r + '" r=".09"/>'; }).join(''); }).join('') +
      '<text x="1.5" y="1.5" font-size=".7" text-anchor="middle" dominant-baseline="central">2</text><text x=".5" y="2.5" font-size=".7" text-anchor="middle" dominant-baseline="central">3</text></svg>';
    return '';
  }

  /* ───── 게임 모듈 불러오기 ───── */
  window.N2G = { register: function (id, def) { games[id] = def; if (loading[id]) loading[id].ok(def); } };
  function loadGame(g) {
    if (games[g.id]) return Promise.resolve(games[g.id]);
    if (loading[g.id]) return loading[g.id].p;
    var d = {}; d.p = new Promise(function (ok, no) { d.ok = ok; d.no = no; });
    loading[g.id] = d;
    var s = document.createElement('script'); s.src = g.src + '?v=1'; s.async = true;
    s.onerror = function () { delete loading[g.id]; d.no(new Error('게임 파일을 불러오지 못했어요.')); };
    document.head.appendChild(s);
    return d.p;
  }

  /* ───── 화면: 게임 ───── */
  async function viewGame(g, levelId) {
    var lv = levelOf(g, levelId), key = 'n2g:' + g.id + ':' + lv.id;
    app.innerHTML = shell('<div class="wrap g-play">' +
      '<div class="g-head"><a class="g-back" href="#/">← 미니게임</a><h1>' + esc(g.name) + '</h1>' +
        '<details class="g-rules"><summary>규칙 보기</summary><ul>' + g.rules.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details></div>' +
      '<nav class="g-levels" aria-label="난이도">' + g.levels.map(function (l) {
        return '<a href="#/' + esc(g.id) + '/' + esc(l.id) + '"' + (l.id === lv.id ? ' aria-current="page"' : '') + '>' + esc(l.name) + '<small>' + esc(l.note || '') + '</small></a>';
      }).join('') + '</nav>' +
      '<div class="g-grid"><section class="g-stage" aria-label="' + esc(g.name + ' ' + lv.name) + '">' +
        '<div class="g-bar"><span class="g-clock" id="g-clock" aria-live="off">0:00</span><span class="g-acts" id="g-acts" hidden>' +
          '<button class="btn btn-o btn-sm" type="button" id="g-reset">초기화</button><button class="btn-t btn-sm" type="button" id="g-new">새 문제</button></span></div>' +
        '<div class="g-board-wrap" id="g-area"></div></section>' +
      '<aside class="g-side"><h2>' + esc(lv.name) + ' 순위</h2><div id="g-rank"><p class="g-empty">불러오는 중…</p></div></aside></div>' +
      '</div>' +
      '<dialog class="g-dlg" id="g-done" aria-labelledby="g-done-t"><div class="g-dlg-b"><p class="g-dlg-k">완성!</p><h2 id="g-done-t">0:00.0</h2><p id="g-done-s"></p>' +
        '<div class="g-dlg-a"><button class="btn btn-p" type="button" id="g-next">다음 문제</button><button class="btn btn-o" type="button" id="g-close">닫기</button></div></div></dialog>');
    bindShell();
    document.title = g.name + ' · 미니게임 · 엔투소프트 통합 포털';

    var area = $('#g-area'), clock = $('#g-clock'), acts = $('#g-acts'), dlg = $('#g-done');
    var run = null, ctrl = null, t0 = 0, tick = 0, done = false, sending = false, alive = true;
    function stopClock() { clearInterval(tick); tick = 0; }
    function startClock(elapsed) {
      stopClock(); t0 = performance.now() - elapsed;
      var upd = function () { clock.textContent = fmt(performance.now() - t0); };
      upd(); tick = setInterval(upd, 250);
    }
    async function refreshBoard() {
      try { $('#g-rank').innerHTML = boardHtml(await api.board(g.id, lv.id, 20), { game: g.id }); }
      catch (e) { $('#g-rank').innerHTML = '<p class="err">' + (setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : '순위를 불러오지 못했어요.') + '</p>'; }
    }
    function intro(msg) {
      if (ctrl) { ctrl.destroy(); ctrl = null; }
      run = null; done = false; acts.hidden = true; stopClock(); clock.textContent = '0:00';
      area.innerHTML = '<div class="g-intro"><p class="g-intro-k">' + esc(lv.name) + ' · ' + esc(lv.note || '') + '</p>' +
        '<p>' + (msg ? esc(msg) : '시작을 누르면 시간을 잽니다. 순위는 각자 가장 빠른 기록으로 정해집니다.') + '</p>' +
        '<button class="btn btn-p g-go" type="button" id="g-start">시작하기</button></div>';
      $('#g-start').addEventListener('click', start);
    }
    async function mount(p, saved) {
      var def = await loadGame(g);
      if (!alive) return;
      if (ctrl) ctrl.destroy();
      area.innerHTML = '';
      run = p.run; done = false;
      ctrl = def.mount(area, {
        puzzle: p.puzzle, saved: saved || null, level: lv.id,
        onChange: function (state) { if (!done) LS.set(key, { run: run, state: state }); },
        onSolved: solved
      });
      acts.hidden = false;
      startClock(Number(p.elapsed_ms) || 0);
    }
    var starting = false;
    async function start() {
      if (starting) return; starting = true;
      var b = $('#g-start'), nb = $('#g-new'); if (b) { b.disabled = true; b.textContent = '문제를 고르는 중…'; } nb.disabled = true;
      try { var p = await api.start(g.id, lv.id); LS.set(key, { run: p.run, state: null }); await mount(p, null); }
      catch (e) { if (b) { b.disabled = false; b.textContent = '시작하기'; } toast(setupMissing(e) ? 'DB 준비가 필요해요. 관리자에게 알려 주세요.' : e.message); }
      finally { starting = false; nb.disabled = false; }
    }
    async function solved(answer) {
      if (done || sending || !run) return;
      sending = true;
      try {
        var r = await api.finish(run, answer);
        if (!r || !r.ok) { toast('정답이 아니에요. 다시 살펴보세요.'); return; }
        done = true; stopClock(); clock.textContent = fmt(r.ms, true); LS.del(key);
        if (ctrl) ctrl.lock();
        acts.hidden = true;
        $('#g-done-t').textContent = fmt(r.ms, true);
        $('#g-done-s').innerHTML = (r.new_best ? '<b>내 최고 기록이에요!</b> ' : '내 최고 기록 ' + fmt(r.best, true) + ' · ') +
          '<b>' + lv.name + '</b> 순위 <b>' + r.rank + '위</b> / ' + r.players + '명';
        if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
        refreshBoard();
      } catch (e) { toast(e.message); }
      finally { sending = false; }
    }
    $('#g-reset').addEventListener('click', function () { if (ctrl && !done && confirm('그린 선을 모두 지울까요? 시간은 계속 흘러요.')) ctrl.reset(); });
    $('#g-new').addEventListener('click', function () { if (!done && run && !confirm('지금 문제를 그만두고 새 문제를 시작할까요? 지금 판은 기록되지 않아요.')) return; start(); });
    $('#g-next').addEventListener('click', function () { dlg.close(); start(); });
    $('#g-close').addEventListener('click', function () { dlg.close(); intro('다른 문제에 도전하려면 시작을 누르세요.'); });
    view = { destroy: function () { alive = false; stopClock(); if (ctrl) ctrl.destroy(); } };

    refreshBoard();
    // 하던 판이 있으면 이어서(시간은 처음 시작한 때부터 계속)
    var saved = LS.get(key);
    if (saved && saved.run) {
      try { var p = await api.resume(saved.run); if (p && alive) { await mount(p, saved.state); toast('하던 문제를 이어서 해요.'); return; } } catch (e) { /* 새로 시작 */ }
      LS.del(key);
    }
    if (alive) intro();
  }

  // 계정 메뉴 밖을 누르거나 Esc를 누르면 닫음(한 번만 연결)
  function closeMenu() { var mn = $('#g-menu'), av = $('#g-av'); if (mn && !mn.hidden) { mn.hidden = true; if (av) av.setAttribute('aria-expanded', 'false'); } }
  document.addEventListener('click', function (e) { var mn = $('#g-menu'); if (mn && !mn.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });

  /* ───── 길 찾기 ───── */
  function route() {
    if (view) { view.destroy(); view = null; }
    var m = /^#\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?/.exec(location.hash || '');
    var g = m && gameById(m[1]);
    window.scrollTo(0, 0);
    if (g) return viewGame(g, m[2]);
    return viewHub();
  }

  /* ───── 시작 ───── */
  function toLogin() {
    var last = 0; try { last = Number(sessionStorage.getItem(SSO_KEY)) || 0; } catch (e) {}
    if (Date.now() - last < 30000) return fatal('로그인을 확인하지 못했어요', '포털에서 다시 로그인해 보세요.', ['통합 포털로', '../']);
    try { sessionStorage.setItem(SSO_KEY, String(Date.now())); } catch (e) {}
    location.replace('../?next=' + encodeURIComponent(location.href));
  }
  async function boot() {
    if (!window.supabase || !C.SUPABASE_URL || !C.SUPABASE_KEY) return fatal('설정을 읽지 못했어요', '포털 설정(config.js)을 읽지 못했어요. 포털 관리자에게 알려 주세요.');
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    var sess = null; try { sess = (await sb.auth.getSession()).data.session; } catch (e) {}
    if (!sess) return toLogin();
    try {
      me = await rpc('game_me'); try { sessionStorage.removeItem(SSO_KEY); } catch (e) {}
      // DB에서 꺼 둔 게임(game_defs.active = false)은 목록에서 숨김
      if (me && Array.isArray(me.games)) CATALOG = CATALOG.filter(function (c) { return me.games.indexOf(c.id) >= 0; });
    }
    catch (e) {
      if (setupMissing(e)) return fatal('준비 중이에요', '미니게임 DB 설정이 아직 없어요. 포털 관리자에게 알려 주세요.', ['통합 포털로', '../']);
      if (e.code !== 'P0001' && (e.status === 401 || /^PGRST30/.test(e.code || '') || /JWT/i.test(e.message))) return toLogin();
      return fatal('들어갈 수 없어요', e.message, ['통합 포털로', '../']);
    }
    window.addEventListener('hashchange', route);
    route();
  }
  boot();
})();
