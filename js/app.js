/* 엔투소프트 통합 포털 (v10)
   - 로그인: 회사 메일로 받은 인증번호 (Supabase Auth, Email OTP)
   - 계정: 관리자가 발급 (public.members)
   - 서비스·권한·권한 요청·즐겨찾기: Supabase DB, 행 단위 보안(RLS)으로 보호 */
(function () {
  'use strict';
  var C = window.PORTAL_CONFIG || {};
  var LOGO = 'assets/n2soft-logo.png';
  var ROLE = { admin: '관리자', maker: '서비스 담당자', member: '일반 직원' };
  // 부서 목록은 DB(departments)에서 불러옵니다. DB에 아직 없을 때만 config.js의 부서 목록을 씁니다.
  var FALLBACK_GROUPS = C.GROUPS || ['경영지원', '개발', '영업', '기획'];
  function groups() { return data.departments.length ? data.departments.map(function (d) { return d.name; }) : FALLBACK_GROUPS; }
  var CATS = C.CATS || ['업무', '개발', '영업', '경영'];
  // N2 픽(공유 사이트) 분류. config.js에 PICK_CATS를 넣으면 그것을 씁니다.
  var PICK_CATS = C.PICK_CATS || ['업무 도구', 'AI', '개발', '디자인', '보안', '배움', '읽을거리'];
  var DOMAINS = (C.EMAIL_DOMAINS || []).map(function (d) { return String(d).toLowerCase().replace(/^@/, ''); });
  var RESEND = Number(C.RESEND_SECONDS) || 60;
  var CODE_MIN = Number(C.CODE_VALID_MINUTES) || 10;
  var $app = document.getElementById('app');

  function ic(size, sw, path) { return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + sw + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + path + '</svg>'; }
  var P_STAR = '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>';
  var P_LOCK = '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>';
  var P_SEARCH = '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>';
  var P_X = '<path d="M6 6l12 12M18 6 6 18"/>';
  var I = {
    search: ic(20, 2, P_SEARCH), searchLg: ic(24, 1.8, P_SEARCH),
    star: ic(20, 1.8, P_STAR), starSm: ic(16, 1.8, P_STAR),
    lock: ic(18, 1.9, P_LOCK),
    check: ic(18, 2.2, '<path d="m5 12 5 5 9-10"/>'),
    alert: ic(18, 2, '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>'),
    chev: ic(20, 1.8, '<path d="m9 6 6 6-6 6"/>'),
    x: ic(16, 2, P_X), xLg: ic(20, 1.8, P_X),
    out: ic(18, 1.8, '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>'),
    plus: ic(18, 2, '<path d="M12 5v14M5 12h14"/>'),
    like: ic(17, 1.8, '<path d="M7 10.5V20H4.5A1.5 1.5 0 0 1 3 18.5V12a1.5 1.5 0 0 1 1.5-1.5H7zm0 0 3.6-6.6A1.8 1.8 0 0 1 14 4.6V9h4.8a2 2 0 0 1 2 2.4l-1.3 6.8A2.2 2.2 0 0 1 17.3 20H7"/>')
  };

  /* ---------- 내장 아이콘 ---------- */
  var ICONS = {
    layers: ['시스템', '<path d="m12 3 9 4.5-9 4.5-9-4.5z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/>'],
    news: ['뉴스', '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h10A1.5 1.5 0 0 1 17 5.5V18a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z"/><path d="M17 9h2.5a.5.5 0 0 1 .5.5V18a2 2 0 0 1-2 2"/><path d="M7.5 8h6M7.5 11.5h6M7.5 15h3.5"/>'],
    grid: ['앱', '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>'],
    chart: ['차트', '<path d="M4 20h16"/><path d="M7 16v-5M12 16V7M17 16v-8"/>'],
    doc: ['문서', '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>'],
    check: ['결재', '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'],
    calendar: ['일정', '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'],
    clock: ['근태', '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'],
    users: ['사람', '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.2a3.5 3.5 0 0 1 0 6.6"/><path d="M18 14.2A6 6 0 0 1 21 20"/>'],
    mail: ['메일', '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>'],
    chat: ['메신저', '<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4A8 8 0 1 1 20 12z"/>'],
    book: ['위키', '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19"/><path d="M9 7h6"/>'],
    code: ['개발', '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>'],
    server: ['서버', '<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01"/>'],
    wallet: ['재무', '<rect x="3.5" y="6" width="17" height="13" rx="2"/><path d="M3.5 10h17"/><path d="M15.5 14.5h2"/>'],
    cart: ['구매', '<path d="M3 4h2l2.2 10.5a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.2L20 8H6.2"/><circle cx="9.5" cy="19.5" r="1.2"/><circle cx="16.5" cy="19.5" r="1.2"/>'],
    folder: ['파일', '<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4.5l2 2.5H19a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18z"/>'],
    shield: ['보안', '<path d="M12 3 5 6v5.5c0 4.3 3 7.9 7 9.5 4-1.6 7-5.2 7-9.5V6z"/><path d="m9 12 2 2 4-4"/>'],
    headset: ['지원', '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3.5" y="13.5" width="4" height="6" rx="1.5"/><rect x="16.5" y="13.5" width="4" height="6" rx="1.5"/><path d="M18.5 19.5a3 3 0 0 1-3 2.5H13"/>'],
    globe: ['웹', '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.3 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.3-3.5-8.5S9.6 5.9 12 3.5z"/>']
  };
  function svgIcon(k, size) { return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[k][1] + '</svg>'; }

  /* ---------- 저장소 (막혀 있으면 메모리로 대신) ---------- */
  function makeStore(name) {
    var st = null, mem = {};
    try { st = window[name]; st.setItem('__n2_probe', '1'); st.removeItem('__n2_probe'); } catch (e) { st = null; }
    return {
      ok: !!st,
      get: function (k) {
        if (Object.prototype.hasOwnProperty.call(mem, k)) return mem[k];
        try { return st ? st.getItem(k) : null; } catch (e) { return null; }
      },
      set: function (k, v) {
        try { if (st) { st.setItem(k, v); delete mem[k]; return; } } catch (e) {}
        mem[k] = v;
      },
      del: function (k) { delete mem[k]; try { if (st) st.removeItem(k); } catch (e) {} }
    };
  }
  var LOCAL = makeStore('localStorage'), SESSION = makeStore('sessionStorage');
  var PENDING_KEY = 'n2portal:pending-code';   // 인증번호를 보낸 메일 주소(10분 동안만)
  var KEEP_KEY = 'n2portal:keep';
  function keepLogin() { return LOCAL.get(KEEP_KEY) === '1'; }
  // '오늘만 로그인 유지'를 고르면 브라우저를 닫아도 자정까지 유지, 아니면 창을 닫을 때까지만 유지합니다. 자정에 지우는 일은 js/session.js가 합니다.
  var authStorage = {
    getItem: function (k) { var v = SESSION.get(k); return v !== null && v !== undefined ? v : LOCAL.get(k); },
    setItem: function (k, v) { if (keepLogin()) { LOCAL.set(k, v); SESSION.del(k); } else { SESSION.set(k, v); LOCAL.del(k); } },
    removeItem: function (k) { LOCAL.del(k); SESSION.del(k); }
  };

  /* ---------- 유틸 ---------- */
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function safeUrl(u) { try { var x = new URL(String(u)); return /^https?:$/.test(x.protocol) ? x.href.replace(/\/$/, '') : ''; } catch (e) { return ''; } }
  function okIcon(v) {
    v = String(v || '');
    if (!v) return '';
    if (/^i:[a-z]+$/.test(v)) return ICONS[v.slice(2)] ? v : '';
    if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+\/=]+$/.test(v) && v.length < 300000) return v;
    if (/^[A-Za-z0-9_][A-Za-z0-9_\-\/.]*\.(png|jpe?g|gif|webp|svg|ico)$/i.test(v) && v.indexOf('..') < 0 && v.indexOf('//') < 0) return v;
    return safeUrl(v);
  }
  function hostOf(u) { try { return new URL(u).host.replace(/^www\./, ''); } catch (e) { return String(u); } }
  // 포털과 같은 주소(예: /c1report/)의 서비스는 같은 탭에서 엽니다. 새 탭은 '오늘만 로그인 유지'를 안 했으면 세션이 없습니다.
  function sameSite(u) { try { return new URL(u, location.href).origin === location.origin; } catch (e) { return false; } }
  function openAttrs(u) { return sameSite(u) ? '' : ' target="_blank" rel="noopener noreferrer"'; }
  // 포털 안 페이지(선물 추첨처럼 포털 로그인을 그대로 쓰는 곳): 포털과 같은 주소이고 N2 패스 대상 이름이 비었거나 'portal'.
  // 같은 주소에 올린 다른 서비스(예: 아카이브)는 대상 이름이 달라서, 다른 주소의 서비스처럼 1회용 티켓을 붙여 엽니다.
  function portalPage(s) { return sameSite(s.url) && (!s.sso_audience || s.sso_audience === 'portal'); }
  function viaTicket(s) { return loginType(s) === 'sso' && !portalPage(s); }
  function tabNote(s) { return viaTicket(s) || !sameSite(s.url) ? ' (새 창)' : ''; }
  function originOf(u) { try { return new URL(u).origin; } catch (e) { return ''; } }
  function norm(u) { return String(u).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, ''); }
  function monoOf(n) { var t = String(n || '?').trim() || '?'; return t.charAt(0).toUpperCase(); }
  function pp(w) { var s = String(w), c = s.charCodeAt(s.length - 1); if (c >= 0xAC00 && c <= 0xD7A3) return (c - 0xAC00) % 28 ? '을' : '를'; return '을(를)'; }
  function fmtTime(ts) { try { return new Date(ts).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
  function okEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }
  function okDomain(e) { if (!DOMAINS.length) return true; var d = e.split('@')[1] || ''; return DOMAINS.indexOf(d) >= 0; }
  function domainText() { return DOMAINS.map(function (d) { return '@' + d; }).join(', '); }

  var WORDS = {
    eos: ['EOS', '업무', 'layers'], news: ['뉴스', '업무', 'news'], sign: ['전자결재', '업무', 'check'], approval: ['전자결재', '업무', 'check'], gw: ['그룹웨어', '업무', 'grid'],
    time: ['근태·휴가', '업무', 'clock'], wiki: ['사내 위키', '업무', 'book'], docs: ['문서함', '업무', 'doc'], drive: ['파일함', '업무', 'folder'], mail: ['메일', '업무', 'mail'],
    cal: ['일정', '업무', 'calendar'], calendar: ['일정', '업무', 'calendar'], meet: ['회의실 예약', '업무', 'users'], edu: ['사내 교육', '업무', 'book'], help: ['헬프데스크', '업무', 'headset'],
    chat: ['메신저', '업무', 'chat'], board: ['프로젝트 보드', '개발', 'grid'], issue: ['이슈 관리', '개발', 'check'], git: ['코드 저장소', '개발', 'code'], ci: ['빌드·배포', '개발', 'server'],
    deploy: ['배포', '개발', 'server'], monitor: ['모니터링', '개발', 'chart'], status: ['서비스 상태', '개발', 'chart'], api: ['API 문서', '개발', 'code'], dev: ['개발 서버', '개발', 'code'],
    crm: ['고객관리 CRM', '영업', 'users'], sales: ['영업 관리', '영업', 'chart'], quote: ['견적·계약', '영업', 'doc'], shop: ['구매 요청', '경영', 'cart'],
    hr: ['인사', '경영', 'users'], fin: ['재무·회계', '경영', 'wallet'], erp: ['ERP', '경영', 'layers'], asset: ['자산 관리', '경영', 'folder'], sec: ['보안', '경영', 'shield']
  };
  function parseUrl(raw) {
    var t = String(raw || '').trim();
    if (!t) return { err: 'URL을 입력하세요.' };
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = 'https://' + t;
    var u;
    try { u = new URL(t); } catch (e) { return { err: '주소 형식이 올바르지 않습니다. 예: https://eos.n2soft.co.kr' }; }
    if (!/^https?:$/.test(u.protocol)) return { err: 'http 또는 https 주소만 등록할 수 있습니다.' };
    var host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host.indexOf('.') < 0 && host !== 'localhost') return { err: '도메인을 확인하세요. 예: https://eos.n2soft.co.kr' };
    var sub = host.split('.')[0];
    var seg = (u.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
    var hit = WORDS[sub] || WORDS[seg];
    var name = hit ? hit[0] : (sub.length <= 4 ? sub.toUpperCase() : sub.charAt(0).toUpperCase() + sub.slice(1));
    var url = u.protocol + '//' + u.host + u.pathname.replace(/\/+$/, '') + u.search;
    return { url: url, host: host, name: name, cat: hit && CATS.indexOf(hit[1]) >= 0 ? hit[1] : CATS[0], icon: hit ? 'i:' + hit[2] : u.origin + '/favicon.ico' };
  }

  /* ---------- 상태 ---------- */
  var sb = null, session = null, me = null;
  var phase = 'loading';          // loading | setup | fatal | ready
  var fatalMsg = '';
  var data = { members: [], services: [], requests: [], favs: [], locked: [], departments: [], deptMissing: false, v7: true, links: [], likes: [], pickMissing: false };
  var favServer = {};               // 즐겨찾기의 서버 저장 상태 (화면은 먼저 바꾸고 뒤에서 맞춥니다)
  var favChain = Promise.resolve();
  function blankForm() { return { step: 'url', open: false, raw: '', err: '', url: '', host: '', icon: '', iconErr: '', iconBusy: false, iconSite: false, name: '', desc: '', cat: CATS[0], groups: ['all'], users: [], editId: null, loginType: 'own', ssoAud: '' }; }
  function blankIssue() { return { email: '', name: '', dept: groups()[0], role: 'member', err: '' }; }
  function freshUi() {
    return { step: 'email', email: '', loginErr: '', loginNote: '', resendAt: 0, busy: false,
      q: '', cat: '전체', flash: null, pendingDel: null, pendingUserDel: null, form: blankForm(), issue: blankIssue(), issueOpen: false,
      deptNew: '', deptErr: '', deptEdit: null, deptEditName: '', deptDel: null,
      pq: '', pcat: '전체', psort: 'new', pform: blankPick(), pdel: null, vw: null, ifill: null };
  }
  var ui = freshUi();
  function flash(msg, isErr) { ui.flash = { msg: msg, err: !!isErr }; }

  /* ---------- 데이터 도우미 ---------- */
  function memberBy(email) { for (var i = 0; i < data.members.length; i++) if (data.members[i].email === email) return data.members[i]; return null; }
  function svcById(id) { for (var i = 0; i < data.services.length; i++) if (data.services[i].id === id) return data.services[i]; return null; }
  function ownerName(email) { var m = memberBy(email); return m ? m.name : email; }
  function canView(m, s) {
    var g = s.groups || [], a = s.allowed_emails || [];
    return !!m && m.active !== false && (m.role === 'admin' || g.indexOf('all') >= 0 || g.indexOf(m.dept) >= 0 || a.indexOf(m.email) >= 0);
  }
  var LOGIN_LABEL = { sso: 'N2 패스', none: 'N2 채널' };
  function loginType(s) { return s && (s.login_type === 'sso' || s.login_type === 'none') ? s.login_type : 'own'; }
  function guessAud(host) { var h = String(host || '').toLowerCase().split('.')[0].replace(/[^a-z0-9_-]/g, ''); return h.slice(0, 30); }
  function loginTag(s) { var t = loginType(s); return LOGIN_LABEL[t] ? '<span class="tag' + (t === 'sso' ? ' tag-sso' : '') + '">' + LOGIN_LABEL[t] + '</span>' : ''; }
  function isManager(m) { return !!m && (m.role === 'admin' || m.role === 'maker'); }
  function groupText(g, allowed) { g = g || []; var t = g.indexOf('all') >= 0 ? '전체 직원' : g.join(', '); return t || ((allowed && allowed.length) ? '개별 허용만' : '지정 안 됨'); }
  function myRows() { return me.role === 'admin' ? data.services : data.services.filter(function (s) { return s.owner_email === me.email; }); }
  function relevantRequests() {
    if (!isManager(me)) return [];
    return data.requests.filter(function (q) {
      var s = svcById(q.service_id), who = memberBy(q.email);
      if (!s || !who || canView(who, s)) return false;
      return me.role === 'admin' || s.owner_email === me.email;
    });
  }
  function hasMyRequest(sid) { return data.requests.some(function (q) { return q.service_id === sid && q.email === me.email; }); }

  /* ---------- 라우팅 ---------- */
  var ROUTES = ['login', 'portal', 'pick', 'admin', 'admin-requests', 'admin-users', 'admin-depts'];
  function route() {
    var r = (location.hash || '').replace(/^#/, '') || 'portal';
    if (ROUTES.indexOf(r) < 0) r = 'portal';
    if (!me) return 'login';
    if (r === 'login') return 'portal';
    if (r.indexOf('admin') === 0 && !isManager(me)) return 'portal';
    if (r === 'pick' && data.pickMissing && me.role !== 'admin') return 'portal';
    if ((r === 'admin-users' || r === 'admin-depts') && me.role !== 'admin') return 'admin';
    return r;
  }
  function go(r) { if (location.hash === '#' + r) render(); else location.hash = r; }
  function focusId(id) { var el = document.getElementById(id); if (el) el.focus(); }
  function dis() { return ui.busy ? ' disabled' : ''; }

  var lastView = '', stillDrawer = false, flyFrom = null, passIssued = false, lastTab = null;
  var EASE = 'cubic-bezier(.22,.8,.24,1)';
  function render() {
    var keep = beforeRender();
    if (phase === 'loading') { $app.innerHTML = viewLoading(); lastView = 'loading'; return; }
    if (phase === 'setup') { $app.innerHTML = viewSetup(); afterRender('setup', keep); return; }
    if (phase === 'fatal') { $app.innerHTML = viewFatal(); afterRender('fatal', keep); return; }
    var r = route();
    if (r === 'login') { $app.innerHTML = viewLogin(); document.title = '로그인 · 엔투소프트 통합 포털'; tick(); afterRender('login:' + ui.step, keep); return; }
    $app.innerHTML = shell(r, r === 'portal' ? viewPortal() : r === 'pick' ? viewPick() : viewAdmin(r));
    document.title = (r === 'portal' ? '서비스' : r === 'pick' ? 'N2 픽' : '관리 콘솔') + ' · 엔투소프트 통합 포털';
    afterRender(r, keep);
  }
  function cssEsc(v) { return String(v).replace(/["\\]/g, '\\$&'); }
  // 다시 그려도 서랍의 스크롤 위치와 누르던 단추의 초점이 그대로 남게 합니다.
  function beforeRender() {
    var a = document.activeElement, key = '';
    if (a && a !== document.body && $app.contains(a)) {
      if (a.id) key = '#' + cssEsc(a.id);
      else if (a.dataset && a.dataset.act) key = '[data-act="' + a.dataset.act + '"]' + (a.dataset.v != null ? '[data-v="' + cssEsc(a.dataset.v) + '"]' : '') + (a.dataset.id ? '[data-id="' + cssEsc(a.dataset.id) + '"]' : '');
    }
    var dr = $app.querySelector('.dr-b'), sel = null;
    if (key && a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) { try { if (a.selectionStart != null) sel = [a.selectionStart, a.selectionEnd]; } catch (e) {} }
    stillDrawer = !!$app.querySelector('.drw');
    return { focus: key, drTop: dr ? dr.scrollTop : 0, sel: sel };
  }

  /* ---------- 움직임 ---------- */
  function reduced() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  var enterTimer = null;
  // 렌더할 때마다 하는 뒷정리: 처음 들어온 화면이면 등장 움직임, 표 제목, 탭 표시, 상단바 그림자, 알림
  function afterRender(viewKey, keep) {
    var fresh = viewKey !== lastView; lastView = viewKey;
    if (fresh && !reduced()) {
      clearTimeout(enterTimer); $app.classList.add('enter');
      enterTimer = setTimeout(function () { $app.classList.remove('enter'); }, 900);
    } else if (!fresh) { $app.classList.remove('enter'); }
    labelTables(); onScroll();
    placeInd(document.getElementById('cats')); placeInd(document.getElementById('pcats'));
    placeTabs();
    var dr = $app.querySelector('.dr-b');
    document.body.classList.toggle('lock', !!dr);
    if (keep && !fresh) {
      if (dr && keep.drTop) dr.scrollTop = keep.drTop;
      if (keep.focus) {
        var el = null; try { el = $app.querySelector(keep.focus); } catch (e) {}
        if (el && el !== document.activeElement) {
          try { el.focus({ preventScroll: true }); } catch (e) {}
          if (keep.sel) try { el.setSelectionRange(keep.sel[0], keep.sel[1]); } catch (e) {}
        }
      }
    }
    if (viewKey === 'portal') afterPortal(fresh); else flyFrom = null;
    showToast();
  }
  // 좁은 화면에서 표를 쌓을 때 쓰는 칸 제목
  function labelTables() {
    $app.querySelectorAll('table.tbl').forEach(function (t) {
      var heads = [].map.call(t.querySelectorAll('thead th'), function (th) { return th.textContent.trim(); });
      t.querySelectorAll('tbody tr').forEach(function (tr) {
        [].forEach.call(tr.children, function (td, i) { if (heads[i]) td.setAttribute('data-label', heads[i]); });
      });
    });
  }
  // 탭 아래 선이 고른 탭으로 미끄러져 갑니다.
  function placeInd(box) {
    if (!box) return;
    var a = box.querySelector('[aria-pressed=true],[aria-current=page]'), ind = box.querySelector('.ind'); if (!a || !ind) return;
    ind.style.width = a.offsetWidth + 'px'; ind.style.transform = 'translateX(' + a.offsetLeft + 'px)';
    if (!box.classList.contains('ready')) requestAnimationFrame(function () { box.classList.add('ready'); });
  }
  // 관리 메뉴는 주소가 바뀌며 다시 그려지므로, 앞 탭 자리에서 새 탭 자리로 선을 옮깁니다.
  function placeTabs() {
    var box = document.getElementById('atabs'); if (!box) { lastTab = null; return; }
    var a = box.querySelector('[aria-current=page]'), ind = box.querySelector('.ind'); if (!a || !ind) return;
    var to = { x: a.offsetLeft, w: a.offsetWidth };
    var set = function (p) { ind.style.width = p.w + 'px'; ind.style.transform = 'translateX(' + p.x + 'px)'; };
    if (lastTab && !reduced() && (lastTab.x !== to.x || lastTab.w !== to.w)) { set(lastTab); void ind.offsetWidth; box.classList.add('ready'); set(to); }
    else { set(to); requestAnimationFrame(function () { box.classList.add('ready'); }); }
    lastTab = to;
  }
  // 목록이 바뀔 때 줄이 순간이동하지 않고 새 자리로 옮겨 갑니다 (FLIP).
  function flip(root, mutate) {
    if (!root || reduced() || !root.animate) { mutate(); return; }
    var before = {};
    root.querySelectorAll('[data-flip]').forEach(function (el) { before[el.getAttribute('data-flip')] = el.getBoundingClientRect(); });
    mutate();
    var n = 0;
    root.querySelectorAll('[data-flip]').forEach(function (el) {
      var b = before[el.getAttribute('data-flip')], a = el.getBoundingClientRect();
      if (b) {
        var dx = b.left - a.left, dy = b.top - a.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 380, easing: EASE });
      } else {
        el.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 280, delay: Math.min(n++, 8) * 25, easing: EASE, fill: 'backwards' });
      }
    });
    var empty = root.querySelector('.empty');
    if (empty) empty.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
  }
  function onScroll() {
    var t = $app.querySelector('.top'); if (t) t.classList.toggle('scrolled', (window.scrollY || 0) > 4);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  var resizeRaf = 0;
  window.addEventListener('resize', function () { cancelAnimationFrame(resizeRaf); resizeRaf = requestAnimationFrame(function () { placeInd(document.getElementById('cats')); placeTabs(); placeCursor(true); }); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { placeInd(document.getElementById('cats')); placeTabs(); placeCursor(true); });
  // 프로필 메뉴: 바깥을 누르거나 Esc를 누르면 닫힘
  function closeMenu(focusBack) {
    var m = document.getElementById('pmenu'), b = $app.querySelector('.av');
    if (!m || m.hidden) return;
    m.hidden = true; if (b) { b.setAttribute('aria-expanded', 'false'); if (focusBack) b.focus(); }
  }
  document.addEventListener('click', function (e) { if (!e.target.closest || !e.target.closest('.me')) closeMenu(false); });

  /* ---------- 알림 (화면 아래에 잠깐 뜸) ---------- */
  var toastShown = null, toastTimer = 0;
  function showToast() {
    if (!ui.flash || ui.flash === toastShown) return;
    toastShown = ui.flash;
    var f = ui.flash, box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    box.innerHTML = '<div class="toast' + (f.err ? ' bad' : '') + '" role="' + (f.err ? 'alert' : 'status') + '">' + (f.err ? I.alert : I.check) +
      '<span>' + esc(f.msg) + '</span><button type="button" class="toast-x" aria-label="알림 닫기">' + I.x + '</button></div>';
    clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, f.err ? 9000 : 4200);
  }
  function hideToast() {
    var t = document.querySelector('#toasts .toast'); if (!t) return;
    if (reduced()) { t.remove(); return; }
    t.classList.add('out'); setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 220);
  }
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.toast-x')) hideToast(); });

  /* ---------- N2 패스 카드 ---------- */
  var GL = (function () {
    var a = ''; for (var i = 0; i < 17; i++) a += '<circle cx="338" cy="236" r="' + (24 + i * 13) + '"/><circle cx="300" cy="266" r="' + (18 + i * 13) + '"/>';
    return '<svg class="gl" viewBox="0 0 360 227" preserveAspectRatio="xMaxYMax slice" aria-hidden="true" focusable="false"><g fill="none" stroke="#fff" stroke-opacity=".055">' + a + '</g></svg>';
  })();
  var FOIL = GL.replace('class="gl"', 'class="gl foil"').replace('stroke-opacity=".055"', 'stroke-opacity=".3"');
  var CHIP = '<span class="chip-ic" aria-hidden="true"><svg width="40" height="30" viewBox="0 0 40 30" focusable="false"><path d="M0 10.5h14M0 19.5h14M26 10.5h14M26 19.5h14M14 0v30M26 0v30" fill="none" stroke="#000" stroke-opacity=".24"/></svg></span>';
  var bootTime = new Date();
  function ssoList() { return mine().filter(function (s) { return loginType(s) === 'sso'; }); }
  function issuedText() {
    var t = session && session.user && session.user.last_sign_in_at ? new Date(session.user.last_sign_in_at) : bootTime;
    if (isNaN(t)) t = bootTime;
    var hm = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0'), now = new Date();
    return (t.toDateString() === now.toDateString() ? '오늘 ' : (t.getMonth() + 1) + '월 ' + t.getDate() + '일 ') + hm;
  }
  // mode: portal(내 패스) | login(발급 전, 입력한 메일이 비침) | issued(방금 발급) | blank
  function passHtml(mode) {
    var name, sub, foot;
    if (mode === 'portal' || mode === 'issued') {
      var tag = me.role !== 'member' ? '<span class="p-role">' + ROLE[me.role] + '</span>' : '';
      name = '<span class="p-name">' + esc(me.name) + '</span>';
      sub = '<span class="p-sub"><span>' + esc(me.dept) + '</span>' + tag + '</span>';
      foot = mode === 'portal' ? '<span><b>' + ssoList().length + '</b>곳 바로 입장</span>' : '<span class="ok">' + I.check + '발급했습니다</span>';
    } else {
      var em = mode === 'blank' ? '' : String(ui.email || '').trim();
      name = '<span class="p-name p-mail' + (em ? '' : ' dim') + '" id="pmail">' + (em ? esc(em) : '회사 메일') + '</span>';
      sub = '<span class="p-sub">' + (mode === 'blank' ? '엔투소프트 임직원 전용' : ui.step === 'code' ? '인증번호를 기다리고 있습니다' : '인증하면 오늘의 N2 패스가 발급됩니다') + '</span>';
      foot = '<span id="pkeep">' + (keepLogin() ? '오늘만 로그인 유지' : '창을 닫으면 로그아웃') + '</span>';
    }
    var front = '<span class="face front">' + GL + FOIL + '<span class="shine"></span><span class="scan"></span><span class="p-top"><span class="p-lab">N2 패스</span>' + CHIP + '</span>' +
      name + sub + '<span class="p-foot">' + foot + '<img src="' + LOGO + '" alt=""></span></span>';
    if (mode !== 'portal') return '<div class="pass" id="pass" aria-hidden="true"><span class="card-in">' + front + '</span></div>';
    var sso = ssoList();
    var names = sso.slice(0, 3).map(function (s) { return '<em>' + esc(s.name) + '</em>'; }).join('') + (sso.length > 3 ? '<em>외 ' + (sso.length - 3) + '곳</em>' : '');
    var back = '<span class="face back"><span class="shine"></span><span class="stripe"></span><span class="b-body">' +
      '<span class="b-row"><span>회사 메일</span><b>' + esc(me.email) + '</b></span>' +
      '<span class="b-row"><span>발급</span><b>' + esc(issuedText()) + '</b></span>' +
      '<span class="b-row"><span>오늘만 로그인 유지</span><b>' + (keepLogin() ? '켜짐' : '꺼짐') + '</b></span></span>' +
      '<span class="b-foot">' + (sso.length ? '열리는 곳' + names : 'N2 패스로 열리는 서비스가 아직 없습니다') + '</span></span>';
    var label = 'N2 패스, ' + me.name + ', ' + me.dept + (me.role !== 'member' ? ' ' + ROLE[me.role] : '') + ', ' + sso.length + '곳 바로 입장. 누르면 뒷면을 봅니다';
    return '<button type="button" class="pass" id="pass" data-act="flipPass" aria-pressed="false" aria-label="' + esc(label) + '" title="눌러서 뒷면 보기"><span class="card-in">' + front + back + '</span></button>';
  }
  // 마우스가 있는 기기에서만: 카드가 손에 든 것처럼 기울고 빛이 따라감
  function tiltOK() { return !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches) && !reduced(); }
  function bindPass() {
    var p = document.getElementById('pass'); if (!p || p.__bound) return;
    p.__bound = true;
    var raf = 0, v = { rx: 0, ry: 0, mx: 50, my: 30 };
    var apply = function () {
      raf = 0; var st = p.style;
      st.setProperty('--rx', v.rx.toFixed(2) + 'deg'); st.setProperty('--ry', v.ry.toFixed(2) + 'deg');
      st.setProperty('--mx', v.mx.toFixed(1) + '%'); st.setProperty('--my', v.my.toFixed(1) + '%');
      st.setProperty('--sx', (-v.ry * 1.4).toFixed(1) + 'px'); st.setProperty('--sy', (v.rx * 1.4).toFixed(1) + 'px');
    };
    p.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' || !tiltOK()) return;
      var r = p.getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      v = { rx: (0.5 - y) * 10, ry: (x - 0.5) * 14, mx: x * 100, my: y * 100 };
      p.classList.add('lit'); if (!raf) raf = requestAnimationFrame(apply);
    });
    p.addEventListener('pointerleave', function () { p.classList.remove('lit'); v = { rx: 0, ry: 0, mx: 50, my: 30 }; if (!raf) raf = requestAnimationFrame(apply); });
  }
  // 서비스를 열 때 카드가 한 번 찍힘
  function tapPass() {
    var p = document.getElementById('pass'); if (!p) return;
    p.classList.remove('tap', 'issue', 'flipped'); p.setAttribute('aria-pressed', 'false');
    void p.offsetWidth; p.classList.add('tap');
  }
  function afterPortal(fresh) {
    hot = null;
    bindPass();
    var p = document.getElementById('pass');
    if (p && fresh) {
      if (flyFrom && !reduced() && p.animate) {
        // 로그인 화면에서 발급한 카드가 제자리로 날아와 앉습니다.
        var to = p.getBoundingClientRect(), f = flyFrom;
        p.style.transformOrigin = '0 0';
        var an = p.animate([{ transform: 'translate(' + (f.left - to.left) + 'px,' + (f.top - to.top) + 'px) scale(' + (f.width / to.width) + ')' }, { transform: 'none' }], { duration: 760, easing: EASE });
        an.onfinish = function () { p.style.transformOrigin = ''; };
        var mn = document.getElementById('main'); if (mn) { mn.classList.add('arrive'); setTimeout(function () { mn.classList.remove('arrive'); }, 1200); }
        passIssued = true;
      } else if (!passIssued && !reduced()) { p.classList.add('issue'); passIssued = true; }
    }
    flyFrom = null;
  }

  /* ---------- 화면: 시작 전 ---------- */
  // 로그인 화면: 가운데 한 줄로 로고, N2 패스 카드, 로그인 칸을 쌓습니다.
  function loginFrame(inner, cardMode) {
    return '<div class="login"><div class="lg-col">' +
      '<div class="lg-top"><span class="brand"><img src="' + LOGO + '" alt="N2SOFT"><i aria-hidden="true"></i><span>통합 포털</span></span></div>' +
      '<div class="holder" id="holder" aria-hidden="true">' + passHtml(cardMode || 'login') + '</div>' +
      '<main class="lg-main">' + inner + '</main>' +
      '<footer class="lg-foot">엔투소프트 임직원 전용 시스템입니다.<br>허가받지 않은 사용자의 접근을 금지합니다. © N2SOFT</footer></div></div>';
  }
  // 불러오는 중: 로그인해 둔 상태면 포털 모양의 뼈대를, 아니면 로그인 화면 모양의 뼈대를 먼저 보여 줍니다.
  function hasSavedSession() {
    try {
      var stores = [window.localStorage, window.sessionStorage];
      for (var i = 0; i < stores.length; i++) for (var k = 0; k < stores[i].length; k++) if (/auth-token/.test(stores[i].key(k) || '')) return true;
    } catch (e) {}
    return false;
  }
  function viewLoading() {
    var status = '<p class="sr" role="status">불러오는 중입니다…</p>';
    if (!hasSavedSession()) {
      return '<div class="login" aria-hidden="true"><div class="lg-col"><div class="lg-top"><span class="brand"><img src="' + LOGO + '" alt="" style="opacity:.5"></span></div>' +
        '<div class="holder"><span class="sk sk-pass"></span></div>' +
        '<main class="lg-main"><div class="lg-form"><span class="sk" style="height:34px;width:40%"></span><span class="sk" style="height:18px;width:80%"></span><span class="sk" style="height:48px"></span><span class="sk" style="height:52px"></span></div></main></div></div>' + status;
    }
    var row = '<div class="sk-row"><span class="sk" style="width:40px;height:40px;border-radius:11px"></span><span class="sk" style="height:16px;width:min(260px,50%)"></span></div>';
    return '<div aria-hidden="true"><header class="top"><div class="wrap top-in"><img src="' + LOGO + '" alt="" style="height:24px;opacity:.5"></div></header>' +
      '<section class="hero"><div class="wrap hero-in"><div class="hi"><span class="sk" style="height:44px;width:min(380px,90%)"></span><span class="sk" style="height:18px;width:min(460px,90%);margin-top:14px"></span></div>' +
      '<span class="sk sk-pass"></span><span class="sk" style="grid-area:find;height:56px;border-radius:14px"></span></div></section>' +
      '<div class="wrap"><div class="sk-rows">' + row + row + row + row + '</div></div></div>' + status;
  }
  function viewSetup() {
    return loginFrame('<div class="lg-form"><div><h1>설정이 필요합니다</h1><p class="lead">포털을 쓰려면 Supabase 연결 정보를 넣어야 합니다.</p></div>' +
      '<ol class="steps"><li>Supabase에서 프로젝트를 만듭니다.</li><li>SQL Editor에서 <code>supabase/schema.sql</code>을 실행합니다.</li><li><code>config.js</code>의 <code>SUPABASE_URL</code>과 <code>SUPABASE_KEY</code>를 채웁니다.</li></ol>' +
      '<p class="hint">자세한 순서는 저장소의 README.md에 있습니다.</p></div>', 'blank');
  }
  function viewFatal() {
    return loginFrame('<div class="lg-form"><div><h1>포털을 열 수 없습니다</h1><p class="lead">' + esc(fatalMsg) + '</p></div>' +
      '<button class="btn btn-dark btn-lg" type="button" data-act="reload">다시 시도</button></div>', 'blank');
  }

  /* ---------- 화면: 로그인 ---------- */
  function viewLogin() {
    var body;
    if (ui.step === 'code') {
      body = '<form class="lg-form" data-submit="verifyCode" novalidate>' +
        '<div><h1>인증번호 입력</h1><p class="lead"><b class="addr">' + esc(ui.email) + '</b>로 보낸 인증번호를 <b class="nowrap">' + CODE_MIN + '분 안에</b> 입력하세요.</p></div>' +
        '<div class="field' + (ui.loginErr ? ' shake' : '') + '"><label for="lg-code">인증번호</label><input class="in otp" id="lg-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" spellcheck="false"' + errAttr() + '>' + errHtml() + '</div>' +
        (ui.loginErr ? '' : ui.loginNote ? '<p class="hint" role="status">' + esc(ui.loginNote) + '</p>'
          : '<p class="hint">발급된 계정일 때만 메일이 갑니다. 몇 분 안에 오지 않으면 스팸함을 확인하고, 그래도 없으면 관리자에게 계정 발급 여부를 물어보세요.</p>') +
        '<button class="btn btn-p btn-lg" type="submit"' + dis() + '>' + (ui.busy ? '<span class="spin" aria-hidden="true"></span>확인 중…' : '로그인') + '</button>' +
        '<div class="row-b"><button class="btn-t" type="button" data-act="changeEmail">메일 주소 바꾸기</button>' +
        // 다시 받기는 처음 1분 동안 숨겨 두고, 1분이 지나면 저절로 나타납니다.
        '<button class="btn-t" type="button" id="resend" data-act="resend"' + (Date.now() < ui.resendAt ? ' hidden' : '') + dis() + '>인증번호 다시 받기</button></div></form>';
    } else {
      body = '<form class="lg-form" data-submit="sendCode" novalidate>' +
        '<div><h1>로그인</h1><p class="lead">회사 메일로 받은 인증번호로 로그인합니다.</p></div>' +
        '<div class="field' + (ui.loginErr ? ' shake' : '') + '"><label for="lg-email">회사 메일</label><input class="in" id="lg-email" name="email" type="email" autocomplete="email" autocapitalize="off" spellcheck="false" value="' + esc(ui.email) + '"' + errAttr() + '>' + errHtml() + '</div>' +
        '<label class="check"><input type="checkbox" name="keep"' + (keepLogin() ? ' checked' : '') + '><span>오늘만 로그인 유지 (밤 12시에 로그아웃)</span></label>' +
        (ui.loginNote ? '<p class="hint" role="status">' + esc(ui.loginNote) + '</p>' : '') +
        '<button class="btn btn-p btn-lg" type="submit"' + dis() + '>' + (ui.busy ? '<span class="spin" aria-hidden="true"></span>보내는 중…' : '인증번호 받기') + '</button>' +
        '<p class="hint">계정은 관리자가 발급합니다.<br>처음이라면 관리자에게 발급을 요청하세요.</p></form>';
    }
    return loginFrame(body, 'login');
  }
  function errAttr() { return ui.loginErr ? ' aria-invalid="true" aria-describedby="lg-err"' : ''; }
  function errHtml() { return ui.loginErr ? '<p class="err" id="lg-err" role="alert">' + esc(ui.loginErr) + '</p>' : ''; }
  function tick() {
    var b = document.getElementById('resend');
    if (!b) return;
    var wait = Date.now() < ui.resendAt;
    if (b.hidden !== wait) b.hidden = wait;
  }
  setInterval(tick, 250);

  /* ---------- 화면: 공통 틀 ---------- */
  function shell(r, body) {
    var pend = relevantRequests().length;
    var on = function (cond) { return cond ? ' aria-current="page"' : ''; };
    return '<header class="top"><div class="wrap top-in">' +
      '<a class="brand" href="#portal" aria-label="엔투소프트 통합 포털"><img src="' + LOGO + '" alt="N2SOFT"><i aria-hidden="true"></i><span>통합 포털</span></a>' +
      '<nav class="nav" aria-label="주요 메뉴"><a href="#portal"' + on(r === 'portal') + '>서비스</a>' +
        (!data.pickMissing || me.role === 'admin' ? '<a href="#pick"' + on(r === 'pick') + '>N2 픽</a>' : '') +
        '<a href="games/"><span><span class="nv-l">미니</span>게임</span></a>' +
        (isManager(me) ? '<a href="#admin"' + on(r.indexOf('admin') === 0) + '><span>관리<span class="nv-l"> 콘솔</span></span>' + (pend ? '<span class="badge">' + pend + '</span><span class="sr">건 대기</span>' : '') + '</a>' : '') +
      '</nav>' +
      '<div class="me"><button class="av" type="button" data-act="profile" aria-expanded="false" aria-controls="pmenu" aria-haspopup="true" aria-label="내 계정: ' + esc(me.name) + '">' + esc(me.name.charAt(0)) + '</button>' +
        '<div class="menu" id="pmenu" hidden><div class="m-who"><b>' + esc(me.name) + '</b><span>' + esc(me.email) + '</span><span class="m-tags"><em>' + esc(me.dept) + '</em><em>' + ROLE[me.role] + '</em></span></div>' +
        '<button class="m-out" type="button" data-act="logout">' + I.out + '로그아웃</button></div></div>' +
      '</div></header><main id="main" class="' + (r === 'portal' ? 'pmain' : r === 'pick' ? 'kmain' : 'amain') + '">' + body + '</main>' +
      '<footer class="foot"><div class="wrap">© N2SOFT</div></footer>';
  }
  function iconHtml(name, icon, sm) {
    var v = icon || '', cls = 'tile' + (sm ? ' sm' : '');
    if (v.indexOf('i:') === 0 && ICONS[v.slice(2)]) return '<span class="' + cls + '" aria-hidden="true">' + svgIcon(v.slice(2), sm ? 18 : 20) + '</span>';
    return '<span class="' + cls + '" aria-hidden="true"><span class="lt">' + esc(monoOf(name)) + '</span>' +
      (v ? '<img src="' + esc(v) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : '') + '</span>';
  }

  /* ---------- 화면: 포털 ---------- */
  var KIND = {
    sso: { label: 'N2 패스', title: 'N2 패스로 바로 입장', note: '포털에 로그인한 상태 그대로 들어갑니다.', go: '바로 입장' },
    own: { label: '개별 계정', title: '각자 계정으로 로그인', note: '열린 뒤 그 서비스의 계정으로 한 번 더 로그인합니다.', go: '바로가기' },
    none: { label: 'N2 채널', title: 'N2 채널', note: '홈페이지, 뉴스처럼 누구나 볼 수 있는 회사 채널입니다.', go: '둘러보기' }
  };
  function mine() { return data.services.filter(function (s) { return s.is_public && canView(me, s); }); }
  function viewPortal() {
    var list = mine();
    var cats = ['전체'].concat(CATS.filter(function (c) { return list.some(function (s) { return s.category === c; }); }));
    if (cats.indexOf(ui.cat) < 0) ui.cat = '전체';
    var lead = (me.role === 'admin' ? '관리자 계정이라 공개된 서비스 ' + list.length + '개를 모두 봅니다.' : esc(me.dept) + '에서 쓸 수 있는 서비스는 ' + list.length + '개입니다.') +
      (list.length ? ' 별표를 누른 서비스는 맨 위에 모입니다.' : '');
    var hero = '<section class="hero"><div class="wrap hero-in"><div class="hi"><h1>안녕하세요, ' + esc(me.name) + '님</h1><p class="lead">' + lead + '</p></div>' +
      passHtml('portal') +
      (list.length ? '<div class="find">' + I.search + '<label class="sr" for="svc-search">서비스 검색</label><input id="svc-search" type="search" value="' + esc(ui.q) + '" placeholder="서비스 이름이나 주소로 찾기" autocomplete="off" spellcheck="false">' +
        '<button type="button" class="clr" data-act="clearQ" aria-label="검색어 지우기"' + (ui.q ? '' : ' hidden') + '>' + I.x + '</button><kbd class="kbd" aria-hidden="true" title="/ 키로 바로 검색">/</kbd></div>' : '') +
      '</div></section>';
    var tabs = cats.length > 2 ? '<div class="tabs" id="cats" role="group" aria-label="분류">' + cats.map(function (c) {
      var n = c === '전체' ? list.length : list.filter(function (s) { return s.category === c; }).length;
      return '<button type="button" class="tab" data-act="cat" data-v="' + esc(c) + '" aria-pressed="' + (c === ui.cat) + '">' + esc(c) + '<span class="n">' + n + '</span></button>';
    }).join('') + '<span class="ind" aria-hidden="true"></span></div>' : '';
    var pins = list.length ? '<section class="pins" aria-labelledby="pins-h"><h2 class="sec-t" id="pins-h">고정한 서비스</h2><div class="pin-row" id="pins">' + pinsHtml() + '</div></section>' : '';
    var locked = C.SHOW_LOCKED === false ? [] : data.locked;
    var lockedHtml = locked.length ? '<section class="locked" aria-labelledby="lk-h"><header class="grp-h"><span class="mk" aria-hidden="true"></span><h2 id="lk-h">권한이 필요한 서비스</h2><span class="n">' + locked.length + '</span><p>요청하면 서비스 담당자나 관리자가 승인합니다.</p></header><ul class="rows">' +
      locked.map(function (s) {
        return '<li class="row row-lock"><span class="tile" aria-hidden="true">' + I.lock + '</span><span class="nm"><b>' + esc(s.name) + '</b><span class="ds">' + esc(groupText(s.groups)) + ' 전용, 담당 ' + esc(s.owner_name) + '</span></span>' +
          (hasMyRequest(s.id) ? '<span class="done">요청했습니다</span>' : '<button class="btn btn-o btn-sm" type="button" data-act="request" data-id="' + esc(s.id) + '"' + dis() + '>권한 요청</button>') + '</li>';
      }).join('') + '</ul></section>' : '';
    return hero + '<div class="wrap later">' + pins + tabs + '<div class="dir" id="dir">' + dirHtml() + '</div>' + lockedHtml + '</div>';
  }
  function favList() {
    return mine().filter(function (s) { return data.favs.indexOf(s.id) >= 0; }).sort(function (a, b) { return data.favs.indexOf(a.id) - data.favs.indexOf(b.id); });
  }
  function pinsHtml() {
    var list = favList();
    if (!list.length) return '<p class="pin-empty">목록의 ' + I.starSm + ' 별표를 누르면 자주 여는 서비스가 여기에 모입니다.</p>';
    return list.map(function (s) {
      var t = loginType(s), id = esc(s.id), label = KIND[t].go;
      var inner = iconHtml(s.name, s.icon) + '<span class="pin-t"><b>' + esc(s.name) + '</b><small>' + KIND[t].label + '</small></span>';
      var aria = ' aria-label="' + esc(s.name) + ' ' + label + tabNote(s) + '"';
      return viaTicket(s)
        ? '<button type="button" class="pin" data-pin="' + id + '" data-id="' + id + '" data-act="openSso"' + aria + '>' + inner + '</button>'
        : '<a class="pin" data-pin="' + id + '" data-id="' + id + '" href="' + esc(s.url) + '"' + openAttrs(s.url) + aria + '>' + inner + '</a>';
    }).join('');
  }
  // 별표를 누르면 그 줄의 아이콘 자리에서 "고정한 서비스"로 날아가 붙습니다.
  function renderPins(from) {
    var box = document.getElementById('pins'); if (!box) return;
    var before = {};
    box.querySelectorAll('[data-pin]').forEach(function (el) { before[el.getAttribute('data-pin')] = el.getBoundingClientRect(); });
    box.innerHTML = pinsHtml();
    if (reduced() || !box.animate) return;
    box.querySelectorAll('[data-pin]').forEach(function (el) {
      var id = el.getAttribute('data-pin'), r = el.getBoundingClientRect(), o = before[id];
      if (from && from.id === id) {
        var t = (el.querySelector('.tile') || el).getBoundingClientRect();
        el.animate([{ transform: 'translate(' + (from.rect.left - t.left) + 'px,' + (from.rect.top - t.top) + 'px)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 600, easing: EASE });
      } else if (o) {
        var dx = o.left - r.left, dy = o.top - r.top;
        if (dx || dy) el.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 380, easing: EASE });
      } else if (Object.keys(before).length) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
    });
  }
  function hl(t) {
    t = String(t || ''); var q = ui.q.trim(), i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
    return i < 0 ? esc(t) : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
  }
  function shownList() {
    var q = ui.q.trim().toLowerCase();
    return mine().filter(function (s) {
      return (ui.cat === '전체' || s.category === ui.cat) && (!q || (s.name + ' ' + (s.description || '') + ' ' + s.url).toLowerCase().indexOf(q) >= 0);
    });
  }
  function dirHtml() {
    var q = ui.q.trim(), list = shownList();
    if (!list.length) {
      if (q) return '<div class="empty">' + I.searchLg + '<p><b>‘' + esc(q) + '’에 맞는 서비스가 없습니다.</b><br>주소 일부(예: sales)로도 찾을 수 있습니다.</p><button type="button" class="btn btn-o" data-act="clearQ">검색 지우기</button></div>';
      return '<div class="empty"><p><b>아직 쓸 수 있는 서비스가 없습니다.</b><br>' + (data.locked.length ? '필요한 서비스는 아래에서 권한을 요청하세요.' : '관리자에게 문의하세요.') + '</p></div>';
    }
    return '<span class="cursor" id="cur" aria-hidden="true"></span>' + ['sso', 'own', 'none'].map(function (k) {
      var g = list.filter(function (s) { return loginType(s) === k; }); if (!g.length) return '';
      return '<section class="grp grp-' + k + '" aria-labelledby="g-' + k + '"><header class="grp-h" data-flip="g-' + k + '"><span class="mk" aria-hidden="true"></span><h2 id="g-' + k + '">' + KIND[k].title + '</h2><span class="n">' + g.length + '</span><p>' + KIND[k].note + '</p></header>' +
        '<ul class="rows">' + g.map(svcRow).join('') + '</ul></section>';
    }).join('');
  }
  function svcRow(s) {
    var t = loginType(s), id = esc(s.id), fav = data.favs.indexOf(s.id) >= 0, label = KIND[t].go;
    var aria = ' aria-label="' + esc(s.name) + ' ' + label + tabNote(s) + '"';
    var inner = '<span class="go-t" aria-hidden="true">' + label + '</span>' + I.chev;
    // 줄 어디를 눌러도 열리도록 이동 단추가 줄 전체를 덮습니다(.go::after). 별표는 그 위에 있습니다.
    var go = viaTicket(s)
      ? '<button class="go" type="button" data-act="openSso" data-id="' + id + '"' + aria + '>' + inner + '</button>'
      : '<a class="go" href="' + esc(s.url) + '"' + openAttrs(s.url) + aria + '>' + inner + '</a>';
    return '<li class="row" data-id="' + id + '" data-flip="' + id + '">' + iconHtml(s.name, s.icon) +
      '<span class="nm"><b>' + hl(s.name) + '</b><span class="ds">' + hl(s.description) + '</span></span>' +
      '<span class="host">' + hl(hostOf(s.url)) + '</span>' +
      '<button class="star' + (fav ? ' on' : '') + '" type="button" data-act="fav" data-id="' + id + '" aria-pressed="' + fav + '" aria-label="' + esc(s.name) + (fav ? ' 고정 풀기' : ' 맨 위에 고정') + '">' + I.star + '</button>' + go + '</li>';
  }
  function renderDir(animate) {
    var el = document.getElementById('dir'); if (!me || !el) return;
    if (animate) flip(el, function () { el.innerHTML = dirHtml(); }); else el.innerHTML = dirHtml();
    if (hot && !rowEl(hot)) hot = null;
    placeCursor(true);
  }

  /* ---------- 안내판: 가리키는 줄 표시 ---------- */
  var hot = null, opening = null;
  function rowEl(id) { return id ? $app.querySelector('#dir .row[data-id="' + cssEsc(id) + '"]') : null; }
  function firstRowId() { var r = $app.querySelector('#dir .row'); return r ? r.dataset.id : null; }
  // 마우스나 화살표 키가 가리키는 줄을 따라 회색 표시 하나가 미끄러집니다.
  function placeCursor(instant) {
    var cur = document.getElementById('cur'); if (!cur) return;
    $app.querySelectorAll('#dir .row.hot').forEach(function (r) { r.classList.remove('hot'); });
    var r = rowEl(hot);
    if (!r) { cur.style.opacity = 0; return; }
    r.classList.add('hot');
    var jump = instant || cur.style.opacity !== '1';
    if (jump) cur.style.transition = 'none';
    cur.style.transform = 'translateY(' + r.offsetTop + 'px)'; cur.style.height = r.offsetHeight + 'px'; cur.style.opacity = 1;
    if (jump) { void cur.offsetWidth; cur.style.transition = ''; }
  }
  /* ---------- 화면: N2 픽 (직원들이 공유하는 유익한 사이트) ---------- */
  function blankPick() { return { open: false, step: 'url', raw: '', err: '', url: '', host: '', icon: '', title: '', desc: '', cat: PICK_CATS[0], editId: null }; }
  function linkById(id) { for (var i = 0; i < data.links.length; i++) if (data.links[i].id === id) return data.links[i]; return null; }
  function likeCount(id) { var n = 0; data.likes.forEach(function (x) { if (x.link_id === id) n++; }); return n; }
  function likedByMe(id) { return data.likes.some(function (x) { return x.link_id === id && x.email === me.email; }); }
  function sharerName(email) { var m = memberBy(email); return m ? m.name : String(email || '').split('@')[0]; }
  function canEditLink(l) { return l.created_by === me.email || me.role === 'admin'; }
  // 주소에서 사이트 이름을 짐작합니다. 예: www.notion.so → Notion, n2soft.co.kr → N2soft
  function guessTitle(host) {
    var p = String(host || '').split('.'), i = p.length - 2;
    if (i > 0 && /^(co|or|go|ac|ne|re|pe|com|net|org|gov|edu)$/.test(p[i]) && p[i - 1]) i--;
    var w = p[Math.max(0, i)] || host;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }
  function ago(ts) {
    var t = new Date(ts).getTime(); if (isNaN(t)) return '';
    var s = (Date.now() - t) / 1000;
    if (s < 60) return '방금';
    if (s < 3600) return Math.floor(s / 60) + '분 전';
    if (s < 86400) return Math.floor(s / 3600) + '시간 전';
    if (s < 86400 * 7) return Math.floor(s / 86400) + '일 전';
    var d = new Date(t), y = d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + '년 ' : '';
    return y + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }
  function hlq(t, q) {
    t = String(t || ''); q = String(q || '').trim(); var i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
    return i < 0 ? esc(t) : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
  }
  function pickList() {
    var q = ui.pq.trim().toLowerCase();
    var list = data.links.filter(function (l) {
      return (ui.pcat === '전체' || l.category === ui.pcat) &&
        (!q || [l.title, l.description, hostOf(l.url), l.category, sharerName(l.created_by)].join(' ').toLowerCase().indexOf(q) >= 0);
    });
    var byNew = function (a, b) { return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0; };
    if (ui.psort === 'like') list.sort(function (a, b) { return (likeCount(b.id) - likeCount(a.id)) || byNew(a, b); });
    else list.sort(byNew);
    return list;
  }
  function viewPick() {
    var n = data.links.length;
    var head = '<section class="hero"><div class="wrap phead-in"><div class="hi"><h1>N2 픽</h1><p class="lead">' +
      (n ? '동료들이 직접 써 보고 고른 유익한 사이트 ' + n + '곳입니다. 알고 있는 좋은 곳이 있으면 공유해 주세요.'
         : '동료들이 직접 써 보고 고른 유익한 사이트를 모읍니다. 업무에 도움이 된 곳이 있으면 첫 번째로 공유해 주세요.') + '</p></div>' +
      (data.pickMissing ? '' : '<button class="btn btn-p" type="button" data-act="pickOpen">' + I.plus + '사이트 공유</button>') + '</div></section>';
    if (data.pickMissing) {
      return head + '<div class="wrap"><div class="empty"><p><b>N2 픽을 쓰려면 DB 업그레이드가 필요합니다.</b><br>Supabase SQL Editor에서 <code>supabase/upgrade-pick.sql</code>을 한 번 실행하세요. 실행하기 전에는 관리자에게만 이 메뉴가 보입니다.</p></div></div>';
    }
    var cats = ['전체'].concat(PICK_CATS.filter(function (c) { return data.links.some(function (l) { return l.category === c; }); }));
    data.links.forEach(function (l) { if (l.category && cats.indexOf(l.category) < 0) cats.push(l.category); });
    if (cats.indexOf(ui.pcat) < 0) ui.pcat = '전체';
    var tools = n ? '<div class="ptool"><div class="find">' + I.search + '<label class="sr" for="pick-search">공유된 사이트 검색</label>' +
        '<input id="pick-search" type="search" value="' + esc(ui.pq) + '" placeholder="사이트 이름, 설명, 공유한 사람으로 찾기" autocomplete="off" spellcheck="false">' +
        '<button type="button" class="clr" data-act="pickClearQ" aria-label="검색어 지우기"' + (ui.pq ? '' : ' hidden') + '>' + I.x + '</button></div>' +
      '<div class="seg" role="group" aria-label="정렬">' +
        '<button type="button" data-act="pickSort" data-v="new" aria-pressed="' + (ui.psort === 'new') + '">최신순</button>' +
        '<button type="button" data-act="pickSort" data-v="like" aria-pressed="' + (ui.psort === 'like') + '">도움 돼요 순</button></div></div>' : '';
    var tabs = cats.length > 2 ? '<div class="tabs" id="pcats" role="group" aria-label="분류">' + cats.map(function (c) {
      var k = c === '전체' ? n : data.links.filter(function (l) { return l.category === c; }).length;
      return '<button type="button" class="tab" data-act="pickCat" data-v="' + esc(c) + '" aria-pressed="' + (c === ui.pcat) + '">' + esc(c) + '<span class="n">' + k + '</span></button>';
    }).join('') + '<span class="ind" aria-hidden="true"></span></div>' : '';
    return head + '<div class="wrap later">' + tools + tabs + '<div id="picks">' + picksHtml() + '</div></div>' + pickDrawer();
  }
  function picksHtml() {
    var list = pickList(), q = ui.pq.trim();
    if (!data.links.length) return '<div class="empty"><p><b>아직 공유된 사이트가 없습니다.</b><br>업무에 도움이 된 사이트를 공유하면 동료들의 시간을 아낄 수 있습니다.</p><button class="btn btn-o" type="button" data-act="pickOpen">' + I.plus + '첫 사이트 공유하기</button></div>';
    if (!list.length) return '<div class="empty">' + I.searchLg + '<p><b>‘' + esc(q) + '’에 맞는 사이트가 없습니다.</b><br>다른 말로 찾아보거나, 알고 있는 곳이라면 직접 공유해 주세요.</p><button type="button" class="btn btn-o" data-act="pickClearQ">검색 지우기</button></div>';
    return '<ul class="picks">' + list.map(pickRow).join('') + '</ul>';
  }
  function pickRow(l) {
    var id = esc(l.id), n = likeCount(l.id), liked = likedByMe(l.id), q = ui.pq, who = sharerName(l.created_by);
    var fresh = Date.now() - new Date(l.created_at).getTime() < 3 * 86400000 && l.created_by !== me.email;
    var tools = !canEditLink(l) ? '' : ui.pdel === l.id
      ? '<span class="acts"><span class="sub2">삭제할까요?</span><button class="btn btn-danger btn-sm" type="button" data-act="pickDelYes" data-id="' + id + '"' + dis() + '>삭제</button><button class="btn-t btn-sm" type="button" data-act="pickDelNo">취소</button></span>'
      : '<span class="acts"><button class="btn-t btn-sm" type="button" data-act="pickEdit" data-id="' + id + '">고치기</button><button class="btn-t btn-sm muted" type="button" data-act="pickDelAsk" data-id="' + id + '">삭제</button></span>';
    return '<li class="pk" data-flip="k' + id + '">' + iconHtml(l.title, l.icon) +
      '<div class="pk-main"><div class="pk-h"><a class="pk-t" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + hlq(l.title, q) + '<span class="sr"> (새 창)</span></a>' +
        (fresh ? '<span class="pk-new">새로 올라옴</span>' : '') + '</div>' +
        (l.description ? '<p class="pk-d">' + hlq(l.description, q) + '</p>' : '') +
        '<p class="pk-m"><span class="pk-host">' + hlq(hostOf(l.url), q) + '</span>' + (l.category ? '<span class="pk-cat">' + esc(l.category) + '</span>' : '') +
        '<span class="pk-who"><i aria-hidden="true">' + esc(who.charAt(0)) + '</i>' + hlq(who, q) + '<span class="sr">님이 공유</span></span><span>' + esc(ago(l.created_at)) + '</span></p></div>' +
      '<div class="pk-side"><button class="like" type="button" data-act="pickLike" data-id="' + id + '" aria-pressed="' + liked + '" aria-label="' + esc(l.title) + ' 도움 돼요, ' + n + '명">' +
        I.like + '<span>도움 돼요</span><b>' + n + '</b></button>' + tools + '</div></li>';
  }
  function renderPicks(animate) {
    var el = document.getElementById('picks'); if (!me || !el) return;
    if (animate) flip(el, function () { el.innerHTML = picksHtml(); }); else el.innerHTML = picksHtml();
  }
  function paintLike(b, id, on) {
    var n = likeCount(id), l = linkById(id);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', (l ? l.title : '') + ' 도움 돼요, ' + n + '명');
    var c = b.querySelector('b'); if (c) c.textContent = n;
    b.classList.remove('pop'); if (on && !reduced()) { void b.offsetWidth; b.classList.add('pop'); }
  }
  function pickDrawer() {
    var f = ui.pform; if (!f.open) return '';
    var cancel = '<button class="btn btn-o" type="button" data-act="drawerClose">취소</button>';
    if (f.step !== 'detail') {
      return drawerHtml('사이트 공유', 'pickFetch',
        '<p class="hint">업무에 도움이 된 사이트를 동료들과 나눕니다. 공유한 사이트는 직원 모두에게 보입니다.</p>' +
        '<div class="field"><label for="pk-url">사이트 주소</label><div class="row-in"><input class="in" id="pk-url" data-model="pform.raw" value="' + esc(f.raw) + '" placeholder="예: https://www.notion.so" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"' + (f.err ? ' aria-invalid="true" aria-describedby="pk-err"' : '') + '>' +
        '<button class="btn btn-dark" type="submit">다음</button></div>' +
        (f.err ? '<p class="err" id="pk-err" role="alert">' + esc(f.err) + '</p>' : '<span class="hint">https:// 없이 넣어도 됩니다.</span>') + '</div>', cancel);
    }
    var editing = !!f.editId;
    var body = '<div class="preview">' + iconHtml(f.title || f.host, f.icon) + '<div><b id="pk-pv">' + esc(f.title.trim() || f.host) + '</b><span class="url">' + esc(f.url) + '</span></div>' +
        (editing ? '' : '<button class="btn-t btn-sm" type="button" data-act="pickBack">주소 바꾸기</button>') + '</div>' +
      '<div class="field"><label for="pk-title">사이트 이름</label><input class="in" id="pk-title" data-model="pform.title" value="' + esc(f.title) + '" maxlength="80"></div>' +
      '<div class="field"><label for="pk-desc">어떤 점이 유익한가요?</label><textarea class="in" id="pk-desc" data-model="pform.desc" maxlength="200" rows="3" placeholder="예: 회의록을 자동으로 요약해 줘서 정리하는 시간이 줄었습니다">' + esc(f.desc) + '</textarea>' +
        '<span class="hint">한두 문장이면 충분합니다. 동료가 열어 볼지 정할 때 가장 큰 도움이 됩니다.</span></div>' +
      '<fieldset class="field"><legend>분류</legend><div class="tgs">' + PICK_CATS.map(function (c) { return tg('pickFormCat', c, c, f.cat === c); }).join('') + '</div></fieldset>' +
      (f.err ? '<p class="err" role="alert">' + esc(f.err) + '</p>' : '');
    return drawerHtml(editing ? '공유한 사이트 고치기' : '사이트 공유', 'pickSave', body,
      cancel + '<button class="btn btn-p" type="submit"' + dis() + '>' + (ui.busy ? '<span class="spin" aria-hidden="true"></span>저장 중…' : editing ? '저장' : '공유하기') + '</button>');
  }

  /* ---------- 화면: 관리 콘솔 ---------- */
  function viewAdmin(r) {
    var isA = me.role === 'admin', rows = myRows(), reqs = relevantRequests();
    var tabs = [['admin', '서비스', rows.length], ['admin-requests', '권한 요청', reqs.length]];
    if (isA) tabs.push(['admin-users', '계정', data.members.length], ['admin-depts', '부서', groups().length]);
    var head = '<h1>' + (isA ? '관리 콘솔' : '내 서비스 관리') + '</h1><p class="lead">' +
      (isA ? '서비스를 등록하고, 누가 어떤 서비스를 볼지 정합니다. 직원 계정과 부서도 여기서 관리합니다.'
           : '직접 만든 서비스를 등록하고 볼 수 있는 부서를 정합니다. 다른 사람이 등록한 서비스는 관리자만 고칠 수 있습니다.') + '</p>' +
      '<nav class="tabs" id="atabs" aria-label="관리 메뉴">' + tabs.map(function (t) {
        var badge = t[0] === 'admin-requests' && t[2] ? '<span class="badge">' + t[2] + '</span>' : '<span class="n">' + t[2] + '</span>';
        return '<a class="tab" href="#' + t[0] + '"' + (r === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + badge + '</a>';
      }).join('') + '<span class="ind" aria-hidden="true"></span></nav>';
    var body = r === 'admin' ? tabSvc(rows) : r === 'admin-requests' ? tabReq(reqs) : r === 'admin-depts' ? tabDepts() : tabUsers();
    return '<div class="wrap">' + head + body + '</div>' + (r === 'admin' ? svcDrawer() + viewersDrawer() + ifillDrawer() : r === 'admin-users' ? issueDrawer() : '');
  }
  function sw(act, id, on, label, disabled) {
    return '<button class="swb" type="button" role="switch" aria-checked="' + !!on + '" aria-label="' + esc(label) + '" data-act="' + act + '" data-id="' + esc(id) + '"' + (disabled ? ' disabled' : '') + '><span class="sw"></span></button>';
  }
  function tabSvc(rows) {
    var pub = rows.filter(function (s) { return s.is_public; }).length;
    var bar = '<div class="tbar"><p class="hint">' + (rows.length ? '공개 ' + pub + '개, 숨김 ' + (rows.length - pub) + '개. 직원 포털에는 공개를 켠 서비스만 보입니다.' : '서비스 주소를 넣어 첫 서비스를 등록하세요.') + '</p>' +
      '<span class="tbar-acts">' + (rows.length ? '<button class="btn btn-o" type="button" data-act="ifillOpen">사이트 아이콘 채우기</button>' : '') +
      '<button class="btn btn-p" type="button" data-act="formOpen">' + I.plus + '서비스 등록</button></span></div>';
    if (!rows.length) return bar + '<div class="empty"><p><b>아직 등록한 서비스가 없습니다.</b><br>서비스 등록을 누르고 주소만 넣으면 이름과 아이콘을 채워 드립니다.</p></div>';
    return bar + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">서비스</th><th scope="col">로그인 방식</th><th scope="col">볼 수 있는 사람</th><th scope="col">담당</th><th scope="col">공개</th><th scope="col">관리</th></tr></thead><tbody>' + rows.map(rowHtml).join('') + '</tbody></table></div>';
  }
  function rowHtml(s) {
    var conf = ui.pendingDel === s.id, id = esc(s.id), t = loginType(s);
    var viewers = data.members.filter(function (m) { return m.active && canView(m, s); }).length;
    var allowed = s.allowed_emails || [];
    return '<tr class="' + (s.is_public ? '' : 'off') + '"><td><div class="svc-c">' + iconHtml(s.name, s.icon, true) + '<div><b>' + esc(s.name) + '</b><a class="host-l" href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(hostOf(s.url)) + '</a></div></div></td>' +
      '<td><span class="kb kb-' + t + '">' + KIND[t].label + '</span></td>' +
      '<td><div>' + esc(groupText(s.groups, allowed)) + '</div><div class="sub2">직원 ' + viewers + '명' + (allowed.length ? ', 개별 허용 ' + allowed.length + '명' : '') +
        ' <button class="vw-more" type="button" data-act="viewersOpen" data-id="' + id + '" aria-label="' + esc(s.name) + ' 볼 수 있는 사람 자세히 보기">자세히 보기</button></div></td>' +
      '<td class="nowrap">' + esc(ownerName(s.owner_email)) + '</td>' +
      '<td>' + sw('togglePublic', s.id, s.is_public, s.name + ' 포털에 공개', ui.busy) + '</td>' +
      '<td>' + (conf
        ? '<span class="acts"><span class="sub2">삭제할까요?</span><button class="btn btn-danger btn-sm" type="button" data-act="delYes" data-id="' + id + '"' + dis() + '>삭제</button><button class="btn-t btn-sm" type="button" data-act="delNo">취소</button></span>'
        : '<span class="acts"><button class="btn btn-o btn-sm" type="button" data-act="edit" data-id="' + id + '">고치기</button><button class="btn-t btn-sm muted" type="button" data-act="delAsk" data-id="' + id + '">삭제</button></span>') +
      '</td></tr>';
  }
  // 서비스를 볼 수 있는 사람 자세히 보기: 부서별, 개별 허용, 관리자로 나눠 한 사람은 한 번만 보여 줍니다
  function viewersDrawer() {
    var s = ui.vw && svcById(ui.vw);
    if (!s) return '';
    var g = s.groups || [], allowed = s.allowed_emails || [], all = g.indexOf('all') >= 0, seen = {};
    var active = data.members.filter(function (m) { return m.active; });
    var total = active.filter(function (m) { return canView(m, s); }).length;
    var byName = function (a, b) { return a.name.localeCompare(b.name, 'ko'); };
    var take = function (list) { return list.filter(function (m) { if (seen[m.email]) return false; seen[m.email] = 1; return true; }).sort(byName); };
    var person = function (m, showDept, note) {
      return '<li><span><b>' + esc(m.name) + '</b><small>' + esc(m.email) + '</small></span><span class="vw-r">' +
        (note ? '<span class="vw-note">' + esc(note) + '</span>' : '') + (showDept && m.dept ? '<span class="kb">' + esc(m.dept) + '</span>' : '') + '</span></li>';
    };
    var sec = function (title, sub, items) {
      return '<section class="vw-sec"><h3>' + esc(title) + '<span>' + sub + '</span></h3>' +
        (items.length ? '<ul class="vw-list">' + items.join('') + '</ul>' : '<p class="hint">해당하는 직원이 없습니다.</p>') + '</section>';
    };
    var out = [];
    var depts = all ? groups().concat(active.map(function (m) { return m.dept; }).filter(function (d, i, a) { return d && groups().indexOf(d) < 0 && a.indexOf(d) === i; })) : g;
    depts.forEach(function (d) {
      var list = take(active.filter(function (m) { return m.dept === d; }));
      if (all && !list.length) return;
      out.push(sec((all ? '' : '부서 · ') + d, list.length + '명', list.map(function (m) { return person(m, false); })));
    });
    if (allowed.length) {
      var items = [];
      allowed.forEach(function (e) {
        var m = memberBy(e);
        if (!m) items.push('<li><span><b>' + esc(e) + '</b><small>포털 계정이 없습니다</small></span></li>');
        else if (!m.active) items.push(person(m, true, '사용 중지'));
        else if (!seen[m.email]) { seen[m.email] = 1; items.push(person(m, true)); }
      });
      if (items.length) out.push(sec('개별 허용', allowed.length + '명', items));
    }
    var admins = take(active.filter(function (m) { return m.role === 'admin'; }));
    if (admins.length) out.push(sec('관리자', '부서와 상관없이 볼 수 있음', admins.map(function (m) { return person(m, true); })));
    var lead = '<div class="vw-sum"><b>직원 ' + total + '명</b>이 볼 수 있습니다.' + (all ? ' 전체 직원에게 열려 있어 부서별로 보여 드립니다.' : '') +
      (s.is_public ? '' : '<br><span class="vw-off">지금은 공개가 꺼져 있어 아무에게도 보이지 않습니다. 공개를 켜면 아래 직원에게 보입니다.</span>') +
      '<br><small>사용 중지된 계정은 빼고 셉니다.</small></div>';
    var foot = (svcCanEdit(s) ? '<button class="btn btn-o" type="button" data-act="viewersEdit" data-id="' + esc(s.id) + '">볼 수 있는 사람 바꾸기</button>' : '') +
      '<button class="btn btn-p" type="button" data-act="drawerClose">닫기</button>';
    return drawerHtml(esc(s.name) + ' · 볼 수 있는 사람', 'viewers', lead + out.join(''), foot);
  }
  function drawerHtml(title, submit, body, foot) {
    return '<div class="drw' + (stillDrawer ? ' still' : '') + '"><div class="scrim" data-act="drawerClose"></div>' +
      '<form class="drawer" role="dialog" aria-modal="true" aria-labelledby="dr-t" data-submit="' + submit + '" novalidate>' +
      '<div class="dr-h"><h2 id="dr-t">' + title + '</h2><button type="button" class="x" data-act="drawerClose" aria-label="닫기">' + I.xLg + '</button></div>' +
      '<div class="dr-b">' + body + '</div><div class="dr-f">' + foot + '</div></form></div>';
  }
  function opt(act, v, on, title, desc) {
    return '<button type="button" class="opt" role="radio" data-act="' + act + '" data-v="' + esc(v) + '" aria-checked="' + !!on + '"><span class="dot"></span><span><b>' + title + '</b><small>' + desc + '</small></span></button>';
  }
  function tg(act, v, label, on) { return '<button type="button" class="tg" data-act="' + act + '" data-v="' + esc(v) + '" aria-pressed="' + !!on + '">' + esc(label) + '</button>'; }
  function svcDrawer() {
    var f = ui.form, editing = !!f.editId;
    if (!f.open && f.step !== 'detail') return '';
    var cancel = '<button class="btn btn-o" type="button" data-act="drawerClose">취소</button>';
    if (f.step !== 'detail') {
      return drawerHtml('서비스 등록', 'fetch',
        '<p class="hint">주소만 넣으면 이름과 아이콘을 채워 드립니다. 확인한 뒤 볼 수 있는 부서만 고르세요.</p>' +
        '<div class="field"><label for="rg-url">서비스 주소</label><div class="row-in"><input class="in" id="rg-url" data-model="form.raw" value="' + esc(f.raw) + '" placeholder="eos.n2soft.co.kr" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"' + (f.err ? ' aria-invalid="true" aria-describedby="rg-err"' : '') + '><button class="btn btn-dark" type="submit">불러오기</button></div>' +
        (f.err ? '<p class="err" id="rg-err" role="alert">' + esc(f.err) + '</p>' : '<span class="hint">https:// 없이 넣어도 됩니다.</span>') + '</div>', cancel);
    }
    var probe = { groups: f.groups, allowed_emails: f.users };
    var active = data.members.filter(function (m) { return m.active; });
    var vc = active.filter(function (m) { return canView(m, probe); }).length, total = active.length;
    var vText = !f.groups.length && !f.users.length ? '아직 고른 부서가 없습니다. 지금은 관리자만 볼 수 있습니다.'
      : vc === total ? '직원 ' + total + '명 모두의 포털에 보입니다.'
      : '직원 ' + total + '명 중 ' + vc + '명의 포털에 보입니다. 관리자는 항상 볼 수 있습니다.';
    var body =
      '<div><div class="preview">' + iconHtml(f.name || f.host, f.icon) + '<div><b id="pv-name">' + esc(f.name.trim() || '이름 없음') + '</b><span class="url">' + esc(f.url) + '</span></div>' +
        (editing ? '' : '<button class="btn-t btn-sm" type="button" data-act="formBack">주소 바꾸기</button>') + '</div>' +
        '<p class="hint" style="margin-top:8px">' + (editing ? '주소를 바꾸려면 삭제한 뒤 다시 등록하세요.' : '이름과 아이콘은 주소를 보고 골랐으니 확인하세요.') + '</p></div>' +
      '<div class="field"><label for="rg-name">서비스 이름</label><input class="in" id="rg-name" data-model="form.name" value="' + esc(f.name) + '" maxlength="60"></div>' +
      '<div class="field"><label for="rg-desc">한 줄 설명 <span class="muted">(선택)</span></label><input class="in" id="rg-desc" data-model="form.desc" value="' + esc(f.desc) + '" maxlength="200" placeholder="예: 사내 소식과 공지"></div>' +
      (data.v7
        ? '<fieldset class="field"><legend>로그인 방식</legend><div class="opts" role="radiogroup" aria-label="로그인 방식">' +
            opt('formLogin', 'sso', f.loginType === 'sso', 'N2 패스', '포털 로그인만으로 열립니다. 서비스 쪽에 N2 패스 연동이 필요합니다.') +
            opt('formLogin', 'own', f.loginType === 'own', '개별 계정', '열면 그 서비스의 로그인 화면이 나옵니다.') +
            opt('formLogin', 'none', f.loginType === 'none', 'N2 채널', '홈페이지, 뉴스처럼 로그인 없이 누구나 보는 페이지입니다.') + '</div>' +
            (f.loginType === 'sso'
              ? '<div class="field opt-sub"><label for="rg-aud">N2 패스 대상 이름</label><input class="in" id="rg-aud" data-model="form.ssoAud" value="' + esc(f.ssoAud) + '" maxlength="30" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="예: eos">' +
                '<span class="hint">영문 소문자와 숫자로 씁니다. Supabase 서버 함수의 비밀 값(서버가 있는 서비스는 SSO_SECRET_대상이름, Firebase 서비스는 SSO_FIREBASE_대상이름, 대문자)과 서비스 쪽 연동 코드가 함께 있어야 열립니다. 선물 추첨처럼 포털 안에 있는 페이지는 <code>portal</code>로 둡니다.</span></div>' : '') +
          '</fieldset>'
        : '<p class="hint">N2 패스를 쓰려면 Supabase SQL Editor에서 <code>supabase/upgrade-v7.sql</code>을 한 번 실행하세요.</p>') +
      '<fieldset class="field"><legend>아이콘</legend><div class="icon-pick">' + Object.keys(ICONS).map(function (k) {
          return '<button type="button" class="ipk" data-act="pickIcon" data-v="i:' + k + '" aria-pressed="' + (f.icon === 'i:' + k) + '" aria-label="' + ICONS[k][0] + ' 아이콘" title="' + ICONS[k][0] + '">' + svgIcon(k, 20) + '</button>';
        }).join('') + '</div>' +
        '<div class="tgs" style="margin-top:10px">' +
          (f.iconBusy ? '<button type="button" class="tg" disabled aria-busy="true"><span class="spin" aria-hidden="true"></span>사이트 아이콘 찾는 중…</button>'
                      : tg('pickIcon', 'site', '사이트 아이콘', f.iconSite || /^https?:/.test(f.icon))) + tg('pickIcon', 'letter', '이름 첫 글자', f.icon === '') +
          '<input class="sr" type="file" id="rg-icon" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" data-upload="icon"><label class="tg' + (f.icon.indexOf('data:') === 0 && !f.iconSite ? ' on' : '') + '" for="rg-icon">이미지 올리기</label></div>' +
        (f.iconErr ? '<p class="err" role="alert">' + esc(f.iconErr) + '</p>' : '<span class="hint">사이트 아이콘은 서비스 주소에서 찾아 그림으로 저장합니다. 올린 이미지는 정사각형 128px로 줄여 저장합니다.</span>') +
      '</fieldset>' +
      '<fieldset class="field"><legend>분류</legend><div class="tgs">' + CATS.map(function (c) { return tg('formCat', c, c, f.cat === c); }).join('') + '</div></fieldset>' +
      '<fieldset class="field"><legend>볼 수 있는 사람</legend><div class="tgs">' + tg('formGroup', 'all', '전체 직원', f.groups.indexOf('all') >= 0) +
        groups().map(function (g) { return tg('formGroup', g, g, f.groups.indexOf(g) >= 0); }).join('') + '</div>' +
        (f.users.length ? '<p class="hint" style="margin:12px 0 8px">개별로 허용한 직원 (누르면 해제)</p><div class="tgs">' + f.users.map(function (em) {
          return '<button type="button" class="tg" data-act="formUserRm" data-v="' + esc(em) + '" aria-label="' + esc(ownerName(em)) + ' 개별 허용 해제">' + esc(ownerName(em)) + '<span class="tg-x" aria-hidden="true">×</span></button>';
        }).join('') + '</div>' : '') +
        '<span class="hint" style="color:var(--ink2)">' + vText + '</span></fieldset>' +
      (f.err ? '<p class="err" role="alert">' + esc(f.err) + '</p>' : '');
    return drawerHtml(editing ? '서비스 고치기' : '서비스 등록', 'save', body,
      cancel + '<button class="btn btn-p" type="submit"' + dis() + '>' + (ui.busy ? '<span class="spin" aria-hidden="true"></span>저장 중…' : (editing ? '저장' : '등록')) + '</button>');
  }
  function tabReq(reqs) {
    if (!reqs.length) return '<div class="empty"><p><b>대기 중인 권한 요청이 없습니다.</b><br>직원이 포털에서 권한을 요청하면 여기에 나타납니다.</p></div>';
    return '<div class="tbl-wrap" style="margin-top:20px"><table class="tbl"><thead><tr><th scope="col">직원</th><th scope="col">요청한 서비스</th><th scope="col">요청 시각</th><th scope="col">처리</th></tr></thead><tbody>' +
      reqs.map(function (q) {
        var who = memberBy(q.email), s = svcById(q.service_id);
        return '<tr><td><b>' + esc(who.name) + '</b><div class="sub2">' + esc(who.dept) + ', ' + esc(who.email) + '</div></td><td>' + esc(s.name) + '</td><td class="nowrap">' + esc(fmtTime(q.created_at)) + '</td>' +
          '<td><span class="acts"><button class="btn btn-dark btn-sm" type="button" data-act="reqOk" data-id="' + esc(q.id) + '"' + dis() + '>승인</button><button class="btn-t btn-sm" type="button" data-act="reqNo" data-id="' + esc(q.id) + '"' + dis() + '>거절</button></span></td></tr>';
      }).join('') + '</tbody></table></div><p class="note">승인하면 그 직원에게만 개별로 열립니다. 부서 전체에 열려면 서비스의 볼 수 있는 사람을 바꾸세요.</p>';
  }

  var ROLE_DESC = { admin: '모든 서비스와 직원 계정을 관리합니다. 공개된 서비스는 모두 보입니다.', maker: '직접 만든 서비스를 등록하고 볼 수 있는 부서를 정합니다.', member: '소속 부서에 열린 서비스와 전체 공개 서비스만 씁니다.' };
  function tabUsers() {
    var opts = function (list, cur) { return list.map(function (v) { var val = Array.isArray(v) ? v[0] : v, lab = Array.isArray(v) ? v[1] : v; return '<option value="' + esc(val) + '"' + (val === cur ? ' selected' : '') + '>' + esc(lab) + '</option>'; }).join(''); };
    var roleOpts = [['admin', ROLE.admin], ['maker', ROLE.maker], ['member', ROLE.member]];
    var G = groups();
    var deptList = function (cur) { return G.indexOf(cur) >= 0 ? G : G.concat([cur]); };
    var rows = data.members.map(function (m) {
      var self = m.email === me.email, conf = ui.pendingUserDel === m.email, em = esc(m.email);
      var access = data.services.filter(function (s) { return s.is_public && canView(m, s); }).length;
      return '<tr class="' + (m.active ? '' : 'off') + '"><td><b>' + esc(m.name) + '</b><div class="sub2">' + em + '</div></td>' +
        '<td><select class="in" aria-label="' + esc(m.name) + ' 부서" data-change="memberDept" data-id="' + em + '"' + dis() + '>' + opts(deptList(m.dept), m.dept) + '</select></td>' +
        '<td><select class="in" aria-label="' + esc(m.name) + ' 역할" data-change="memberRole" data-id="' + em + '"' + (self || ui.busy ? ' disabled' : '') + '>' + opts(roleOpts, m.role) + '</select></td>' +
        '<td class="nowrap">' + (m.active ? access + '개' : '-') + '</td>' +
        '<td>' + sw('memberActive', m.email, m.active, m.name + ' 계정 사용', self || ui.busy) + '</td>' +
        '<td>' + (self ? '<span class="sub2">본인</span>' : conf
          ? '<span class="acts"><span class="sub2">삭제할까요?</span><button class="btn btn-danger btn-sm" type="button" data-act="userDelYes" data-id="' + em + '"' + dis() + '>삭제</button><button class="btn-t btn-sm" type="button" data-act="userDelNo">취소</button></span>'
          : '<button class="btn-t btn-sm muted" type="button" data-act="userDelAsk" data-id="' + em + '">삭제</button>') +
        '</td></tr>';
    }).join('');
    return '<div class="tbar"><p class="hint">발급한 회사 메일로만 로그인할 수 있습니다. 사용을 끄면 그 계정은 로그인해도 아무것도 볼 수 없습니다.</p>' +
      '<button class="btn btn-p" type="button" data-act="issueOpen">' + I.plus + '계정 발급</button></div>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">직원</th><th scope="col">부서</th><th scope="col">역할</th><th scope="col">볼 수 있는 서비스</th><th scope="col">사용</th><th scope="col">관리</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function issueDrawer() {
    if (!ui.issueOpen) return '';
    var n = ui.issue, G = groups();
    if (G.indexOf(n.dept) < 0) n.dept = G[0];
    var body = '<p class="hint">발급한 뒤 직원에게 포털 주소를 알려 주면, 직원이 그 메일로 인증번호를 받아 들어옵니다.</p>' +
      '<div class="field"><label for="iu-email">회사 메일</label><input class="in" id="iu-email" type="email" data-model="issue.email" value="' + esc(n.email) + '" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + esc(DOMAINS.length ? '이름@' + DOMAINS[0] : '') + '"></div>' +
      '<div class="field"><label for="iu-name">이름</label><input class="in" id="iu-name" data-model="issue.name" value="' + esc(n.name) + '" maxlength="30"></div>' +
      '<div class="field"><label for="iu-dept">부서</label><select class="in" id="iu-dept" data-model="issue.dept">' + G.map(function (g) { return '<option' + (g === n.dept ? ' selected' : '') + '>' + esc(g) + '</option>'; }).join('') + '</select></div>' +
      '<fieldset class="field"><legend>역할</legend><div class="opts" role="radiogroup" aria-label="역할">' +
        ['member', 'maker', 'admin'].map(function (k) { return opt('issueRole', k, n.role === k, ROLE[k], ROLE_DESC[k]); }).join('') + '</div></fieldset>' +
      (n.err ? '<p class="err" role="alert">' + esc(n.err) + '</p>' : '');
    return drawerHtml('계정 발급', 'issue', body,
      '<button class="btn btn-o" type="button" data-act="drawerClose">취소</button><button class="btn btn-p" type="submit"' + dis() + '>' + (ui.busy ? '<span class="spin" aria-hidden="true"></span>발급 중…' : '발급') + '</button>');
  }

  function tabDepts() {
    if (data.deptMissing) {
      return '<div class="empty"><p>부서를 관리하려면 Supabase SQL Editor에서 <code>supabase/upgrade-v6.sql</code>을 한 번 실행해 주세요. 지금은 config.js의 부서 목록을 쓰고 있습니다.</p></div>';
    }
    var rows = data.departments.map(function (d) {
      var name = d.name, en = esc(name);
      var people = data.members.filter(function (m) { return m.dept === name; }).length;
      var svcs = data.services.filter(function (s) { return (s.groups || []).indexOf(name) >= 0; }).length;
      var editing = ui.deptEdit === name, conf = ui.deptDel === name;
      var nameCell = editing
        ? '<form class="row-in" data-submit="deptRename" data-id="' + en + '" novalidate><label class="sr" for="dp-edit">새 부서 이름</label>' +
          '<input class="in" id="dp-edit" data-model="deptEditName" value="' + esc(ui.deptEditName) + '" maxlength="30" style="min-width:120px">' +
          '<button class="btn btn-dark btn-sm" type="submit"' + dis() + '>저장</button><button class="btn-t btn-sm" type="button" data-act="deptEditNo">취소</button></form>'
        : '<b>' + en + '</b>';
      var acts = editing ? '' : conf
        ? '<span class="acts"><span class="sub2">지울까요?</span><button class="btn btn-danger btn-sm" type="button" data-act="deptDelYes" data-id="' + en + '"' + dis() + '>삭제</button><button class="btn-t btn-sm" type="button" data-act="deptDelNo">취소</button></span>'
        : '<span class="acts"><button class="btn btn-o btn-sm" type="button" data-act="deptEdit" data-id="' + en + '">이름 바꾸기</button>' +
          (people ? '<span class="sub2" style="padding:0 8px">직원이 있어 삭제 불가</span>' : '<button class="btn-t btn-sm muted" type="button" data-act="deptDelAsk" data-id="' + en + '">삭제</button>') + '</span>';
      return '<tr><td>' + nameCell + '</td><td class="nowrap">' + people + '명</td><td class="nowrap">' + svcs + '개</td><td>' + acts + '</td></tr>';
    }).join('');
    return '<form class="tbar-form" data-submit="deptAdd" novalidate><div class="field"><label class="sr" for="dp-new">새 부서 이름</label>' +
        '<input class="in" id="dp-new" data-model="deptNew" value="' + esc(ui.deptNew) + '" maxlength="30" placeholder="새 부서 이름 (예: 디자인)"' + (ui.deptErr ? ' aria-invalid="true" aria-describedby="dp-err"' : '') + '>' +
        (ui.deptErr ? '<p class="err" id="dp-err" role="alert">' + esc(ui.deptErr) + '</p>' : '') + '</div>' +
        '<button class="btn btn-p" type="submit"' + dis() + '>' + I.plus + '부서 추가</button></form>' +
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">부서</th><th scope="col">직원</th><th scope="col">이 부서에 연 서비스</th><th scope="col">관리</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="note">추가한 부서는 계정 발급과 서비스의 볼 수 있는 사람에서 바로 고를 수 있습니다. 이름을 바꾸면 소속 직원과 서비스 권한도 함께 바뀝니다. 직원이 있는 부서는 지울 수 없으니 계정 탭에서 직원의 부서를 먼저 옮기세요.</p>';
  }

  /* ---------- Supabase 연동 ---------- */
  function fnError(err) {
    var res = err && err.context;
    if (res && typeof res.json === 'function') {
      var status = res.status;
      return res.json().then(function (j) {
        if (status === 404 && !(j && j.error)) return 'N2 패스 서버 함수(sso-ticket)가 아직 배포되지 않았습니다. 포털 관리자에게 알려 주세요.';
        return (j && (j.error || j.message)) || ('N2 패스로 열지 못했습니다. (' + status + ')');
      }).catch(function () { return status === 404 ? 'N2 패스 서버 함수(sso-ticket)가 아직 배포되지 않았습니다.' : 'N2 패스로 열지 못했습니다. (' + status + ')'; });
    }
    var m = String((err && err.message) || err || '');
    if (/Failed to send|fetch/i.test(m)) m = 'N2 패스 서버 함수(sso-ticket)에 연결하지 못했습니다. 배포 상태를 확인해 주세요.';
    return Promise.resolve(m || 'N2 패스로 열지 못했습니다.');
  }
  function errMsg(e) {
    var m = String((e && (e.message || e.error_description || e.msg)) || e || '');
    if (e && e.code === 'P0001') return m;   // DB 함수가 직접 알려 주는 안내 문구
    if (/login_type|sso_audience/.test(m) && /column|schema cache/i.test(m)) return 'DB 업그레이드가 필요합니다. Supabase SQL Editor에서 supabase/upgrade-v7.sql을 실행해 주세요.';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return '서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.';
    if (/관리자가 최소 한 명/.test(m)) return '관리자가 최소 한 명은 있어야 합니다.';
    if (/duplicate key|already exists|23505/i.test(m + (e && e.code))) {
      if (/links_url/i.test(m + (e && e.details))) return '이미 공유된 사이트입니다.';
      if (/services_url|url/i.test(m + (e && e.details))) return '이미 등록된 주소입니다.';
      if (/departments_pkey/i.test(m + (e && e.details))) return '이미 있는 부서입니다.';
      if (/members_pkey|email/i.test(m + (e && e.details))) return '이미 발급된 메일 주소입니다.';
      return '이미 있는 항목입니다.';
    }
    if (/row-level security|permission denied|42501/i.test(m + (e && e.code))) return '이 작업을 할 권한이 없습니다.';
    if (/JWT|session|token/i.test(m)) return '로그인이 만료되었습니다. 다시 로그인해 주세요.';
    return '처리하지 못했습니다. (' + m + ')';
  }
  function unwrap(res) { if (res && res.error) throw res.error; return res; }

  function loadAll() {
    return Promise.all([
      sb.from('members').select('*').order('created_at'),
      sb.from('services').select('*').order('sort').order('created_at'),
      sb.from('access_requests').select('*').order('created_at'),
      sb.from('favorites').select('service_id'),
      C.SHOW_LOCKED === false ? Promise.resolve({ data: [] }) : sb.rpc('locked_services'),
      sb.from('departments').select('*').order('sort').order('name'),
      sb.from('links').select('*').order('created_at'),
      sb.from('link_likes').select('link_id, email')
    ]).then(function (rs) {
      var likes = rs.pop(), links = rs.pop(), dep = rs.pop();
      // upgrade-pick.sql(N2 픽 표)을 실행했는지
      var miss = function (r) { return r.error && /PGRST205|42P01|links|link_likes/i.test(String(r.error.code) + ' ' + r.error.message); };
      if (miss(links) || miss(likes)) { data.links = []; data.likes = []; data.pickMissing = true; }
      else { unwrap(links); unwrap(likes); data.links = links.data || []; data.likes = likes.data || []; data.pickMissing = false; }
      rs.forEach(unwrap);
      if (dep.error && /PGRST205|42P01|departments/i.test(String(dep.error.code) + ' ' + dep.error.message)) { data.departments = []; data.deptMissing = true; }
      else { unwrap(dep); data.departments = dep.data || []; data.deptMissing = false; }
      data.members = rs[0].data || [];
      data.services = (rs[1].data || []).map(function (s) { s.groups = s.groups || []; s.allowed_emails = s.allowed_emails || []; return s; });
      data.requests = rs[2].data || [];
      data.favs = (rs[3].data || []).map(function (x) { return x.service_id; });
      favServer = {}; data.favs.forEach(function (id) { favServer[id] = true; });
      data.locked = rs[4].data || [];
      // upgrade-v7.sql(로그인 방식 열)을 실행했는지: 서비스가 하나라도 보이면 그 행에 열이 있는지로 판단
      data.v7 = !data.services.length || Object.prototype.hasOwnProperty.call(data.services[0], 'login_type');
      var mrow = memberBy(me.email);
      if (!mrow || !mrow.active) throw { message: 'not-member' };
      me = mrow;
    });
  }
  // 버튼을 잠그고, 작업 → 다시 불러오기 → 결과 표시
  function run(task, okMsg, after) {
    ui.busy = true; ui.flash = null; render();
    return Promise.resolve().then(task).then(unwrap).then(function () { return loadAll(); }).then(function () {
      if (okMsg) flash(typeof okMsg === 'function' ? okMsg() : okMsg);
      if (after) after();
    }).catch(function (e) {
      if (e && e.message === 'not-member') return signOutWith('계정 사용이 중지되었습니다. 관리자에게 문의하세요.');
      flash(errMsg(e), true);
    }).then(function () { ui.busy = false; render(); });
  }
  function signOutWith(msg) {
    return sb.auth.signOut().catch(function () {}).then(function () {
      session = null; me = null; ui = freshUi(); ui.loginErr = msg || ''; phase = 'ready'; go('login');
    });
  }
  function enter() {
    LOCAL.del(PENDING_KEY);
    var email = String((session && session.user && session.user.email) || '').toLowerCase();
    return sb.from('members').select('*').eq('email', email).maybeSingle().then(function (res) {
      unwrap(res);
      if (!res.data || !res.data.active) return signOutWith('관리자가 발급한 계정이 아니거나 사용이 중지된 계정입니다. 관리자에게 문의하세요.');
      me = res.data;
      return loadAll().then(function () {
        phase = 'ready';
        var keepHash = (location.hash || '').replace(/^#/, '');
        ui = freshUi();
        var proceed = function () { if (goNext()) return; if (!keepHash || keepHash === 'login') go('portal'); else render(); };
        var hold = document.getElementById('holder');
        if (!hold || reduced()) return proceed();
        hold.innerHTML = passHtml('issued');
        var pc = document.getElementById('pass'); if (pc) pc.classList.add('issued');
        setTimeout(function () { var p2 = document.getElementById('pass'); flyFrom = p2 ? p2.getBoundingClientRect() : null; proceed(); }, 950);
      });
    }).catch(function (e) {
      if (e && e.message === 'not-member') return signOutWith('관리자가 발급한 계정이 아니거나 사용이 중지된 계정입니다.');
      phase = 'ready'; me = null; ui.busy = false; ui.loginErr = errMsg(e); render();
    });
  }
  /* ---------- 로그인 뒤 돌아갈 곳 (?next=) ---------- */
  // 같은 포털 안의 페이지(예: /c1report/)만 받습니다. 다른 사이트 주소는 무시합니다.
  var NEXT_KEY = 'n2portal:next';
  function safeNext(v) {
    try {
      if (!v) return '';
      var u = new URL(String(v), location.href), base = location.pathname.replace(/[^\/]*$/, '');
      if (u.origin !== location.origin || u.pathname.indexOf(base) !== 0) return '';
      if (u.pathname === base || u.pathname === base + 'index.html') return '';
      return u.pathname + u.search + u.hash;
    } catch (e) { return ''; }
  }
  function takeNext() {
    var q; try { q = new URLSearchParams(location.search); } catch (e) { return; }
    if (!q.has('next')) return;
    var n = safeNext(q.get('next'));
    if (n) SESSION.set(NEXT_KEY, JSON.stringify({ u: n, t: Date.now() }));
    q.delete('next');
    var rest = q.toString();
    try { history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash); } catch (e) {}
  }
  function goNext() {
    var v = null; try { v = JSON.parse(SESSION.get(NEXT_KEY) || 'null'); } catch (e) {}
    SESSION.del(NEXT_KEY);
    var n = v && Date.now() - v.t < 15 * 60 * 1000 ? safeNext(v.u) : '';
    if (!n) return false;
    location.replace(n);
    return true;
  }
  function boot() {
    takeNext();
    if (!C.SUPABASE_URL || /YOUR-PROJECT/.test(C.SUPABASE_URL) || !C.SUPABASE_KEY || /^YOUR-/.test(C.SUPABASE_KEY)) { phase = 'setup'; render(); return; }
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      phase = 'fatal'; fatalMsg = '로그인 모듈을 불러오지 못했습니다. 인터넷 연결과, 회사 방화벽에서 cdn.jsdelivr.net 접속이 막혀 있지 않은지 확인해 주세요.'; render(); return;
    }
    try {
      sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, {
        auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
      });
    } catch (e) { phase = 'fatal'; fatalMsg = 'config.js의 Supabase 주소나 키가 올바르지 않습니다. (' + (e.message || e) + ')'; render(); return; }
    sb.auth.onAuthStateChange(function (event) {
      if (event === 'SIGNED_OUT' && me) { session = null; me = null; ui = freshUi(); setTimeout(function () { go('login'); }, 0); }
    });
    render();
    sb.auth.getSession().then(function (res) {
      session = res && res.data && res.data.session;
      if (session) return enter();
      var pend = null; try { pend = JSON.parse(LOCAL.get(PENDING_KEY) || 'null'); } catch (e) {}
      if (pend && pend.email && Date.now() - pend.t < CODE_MIN * 60000) {
        ui.step = 'code'; ui.email = pend.email; ui.resendAt = pend.resendAt || 0; ui.loginNote = '이미 보낸 인증번호를 입력하면 됩니다.';
      } else LOCAL.del(PENDING_KEY);
      phase = 'ready'; render(); focusId(ui.step === 'code' ? 'lg-code' : 'lg-email');
    }).catch(function (e) { phase = 'ready'; ui.loginErr = errMsg(e); render(); });
  }

  /* ---------- 사이트 아이콘 찾기 (서버 함수 site-icon) ---------- */
  // 받은 그림을 128px 정사각 PNG로 바꿉니다. 작은 아이콘(64px 이하)은 정수배로 키워 또렷하게 둡니다.
  function toIconPng(src) {
    return new Promise(function (ok, no) {
      var img = new Image();
      img.onload = function () {
        var S = 128, c = document.createElement('canvas'); c.width = S; c.height = S;
        var x = c.getContext('2d'), w = img.naturalWidth || S, h = img.naturalHeight || S, m = Math.max(w, h);
        var k = m <= 64 ? Math.max(1, Math.floor(S / m)) : S / m;
        x.imageSmoothingEnabled = m > 64;
        x.drawImage(img, Math.round((S - w * k) / 2), Math.round((S - h * k) / 2), Math.round(w * k), Math.round(h * k));
        var d = '', seen = false;
        try {
          var px = x.getImageData(0, 0, S, S).data;
          for (var i = 3; i < px.length; i += 4) if (px[i] > 8) { seen = true; break; }
          if (seen) d = c.toDataURL('image/png');
        } catch (e) {}
        if (!seen) return no(new Error('사이트 아이콘이 빈 그림입니다.'));
        if (okIcon(d)) ok(d); else no(new Error('사이트 아이콘 그림을 읽지 못했습니다.'));
      };
      img.onerror = function () { no(new Error('브라우저가 읽을 수 없는 형식의 아이콘입니다.')); };
      img.src = src;
    });
  }
  function iconFnError(err) {
    var res = err && err.context, gone = '서버 함수(site-icon)가 아직 배포되지 않았습니다. 설치 안내를 확인해 주세요.';
    if (res && typeof res.json === 'function') {
      var st = res.status;
      return res.json().then(function (j) {
        if (st === 404 && !(j && j.error)) return gone;
        return (j && (j.error || j.message)) || ('아이콘을 찾지 못했습니다. (' + st + ')');
      }, function () { return st === 404 ? gone : '아이콘을 찾지 못했습니다. (' + st + ')'; });
    }
    var m = String((err && err.message) || err || '');
    return Promise.resolve(/Failed to send|fetch/i.test(m) ? '서버 함수(site-icon)에 연결하지 못했습니다. 배포 상태를 확인해 주세요.' : (m || '아이콘을 찾지 못했습니다.'));
  }
  // 서비스 주소에서 아이콘을 찾아 128px PNG(data URL)로 돌려줍니다. 함수가 없거나 권한이 없으면 e.fatal.
  function findSiteIcon(url) {
    return Promise.resolve().then(function () {
      return sb.functions.invoke('site-icon', { body: { url: url }, region: 'ap-northeast-2' });
    }).catch(function (e) { return { error: e }; }).then(function (res) {
      if (res.error) return iconFnError(res.error).then(function (m) { var e = new Error(m); e.fatal = /배포|연결하지 못|담당자나 관리자|로그인/.test(m); throw e; });
      var d = res.data || {};
      if (!d.ok || !d.data) throw new Error(d.error || '아이콘을 찾지 못했습니다.');
      return toIconPng(d.data);
    });
  }
  // 등록·고치기 화면: quiet이면(등록 직후 자동) 실패해도 조용히 지금 아이콘을 둡니다.
  function siteIconFor(f, quiet) {
    if (f.iconBusy || !f.url) return;
    var before = f.icon;
    f.iconBusy = true; f.iconErr = ''; render();
    findSiteIcon(f.url).then(function (d) {
      if (ui.form !== f || (quiet && f.icon !== before)) return;
      f.icon = d; f.iconSite = true;
    }, function (e) {
      if (ui.form !== f || quiet) return;
      if (e.fatal && /배포|연결하지 못/.test(e.message)) { f.icon = originOf(f.url) + '/favicon.ico'; f.iconSite = false; f.iconErr = e.message + ' 우선 사이트 주소의 /favicon.ico를 씁니다.'; return; }
      f.iconErr = e.message + ' 아래 기호 아이콘을 고르거나 이미지를 올려 주세요.';
    }).then(function () { if (ui.form === f) { f.iconBusy = false; render(); } });
  }
  function iconLoads(src) {
    return new Promise(function (ok) {
      var img = new Image(), done = false, fin = function (v) { if (!done) { done = true; ok(v); } };
      try { img.referrerPolicy = 'no-referrer'; } catch (e) {}
      img.onload = function () { fin(img.naturalWidth > 0); };
      img.onerror = function () { fin(false); };
      setTimeout(function () { fin(false); }, 8000);
      img.src = src;
    });
  }

  // 사이트 아이콘 채우기: 아이콘이 없거나(이름 첫 글자) 사이트 아이콘이 열리지 않는 서비스를 골라 한꺼번에 찾습니다.
  var IKIND = { none: ['아이콘 없음', '지금은 이름 첫 글자가 보입니다'], broken: ['사이트 아이콘이 열리지 않음', '지금은 이름 첫 글자가 보입니다'], symbol: ['기호 아이콘', '바꾸고 싶은 것만 고르세요'] };
  function ifillRow(F, it) {
    var s = svcById(it.id); if (!s) return '';
    var res = it.st === 'busy' ? '<span class="if-st"><span class="spin" aria-hidden="true"></span>찾는 중</span>'
      : it.st === 'found' ? '<span class="if-st ok"><span class="if-arrow" aria-hidden="true">→</span>' + iconHtml(s.name, it.icon, true) + '<span class="sr">새 아이콘을 </span>찾았습니다</span>'
      : it.st === 'fail' ? '<span class="if-st bad">' + esc(it.err) + '</span>' : '';
    return '<li class="if-row' + (it.st ? ' is-' + it.st : '') + '"><label class="if-ck"><input type="checkbox" data-act="ifillSel" data-id="' + esc(s.id) + '"' + (it.sel ? ' checked' : '') + (F.phase === 'search' || ui.busy ? ' disabled' : '') + '>' +
      iconHtml(s.name, s.icon, true) + '<span class="if-n"><b>' + esc(s.name) + '</b><small>' + esc(hostOf(s.url)) + '</small></span></label>' + res + '</li>';
  }
  function ifillDrawer() {
    var F = ui.ifill; if (!F) return '';
    var title = '사이트 아이콘 채우기', close = '<button class="btn btn-o" type="button" data-act="drawerClose">' + (F.phase === 'search' ? '그만하기' : '닫기') + '</button>';
    if (F.phase === 'scan') return drawerHtml(title, 'ifillFind', '<p class="if-wait" role="status"><span class="spin" aria-hidden="true"></span>서비스 아이콘이 잘 보이는지 확인하는 중…</p>', close);
    var sel = F.items.filter(function (it) { return it.sel; });
    var todo = sel.filter(function (it) { return it.st !== 'found'; });
    var found = sel.filter(function (it) { return it.st === 'found'; });
    var lead = '<p class="hint">서비스 주소에서 사이트 아이콘(파비콘)을 찾아 넣습니다. 찾은 아이콘은 그림으로 저장해서, 사이트 사정과 상관없이 늘 보입니다. 사내망에서만 열리는 서비스는 찾을 수 없으니 고치기에서 기호 아이콘을 고르거나 이미지를 올려 주세요.</p>' +
      (F.hidden ? '<p class="hint">아이콘이 이미 잘 보이는 서비스 ' + F.hidden + '개는 뺐습니다.</p>' : '');
    var secs = ['none', 'broken', 'symbol'].map(function (k) {
      var list = F.items.filter(function (it) { return it.kind === k; }); if (!list.length) return '';
      var all = list.every(function (it) { return it.sel; });
      return '<section class="if-sec"><div class="if-h"><h3>' + IKIND[k][0] + '<span>' + list.length + '개 · ' + IKIND[k][1] + '</span></h3>' +
        '<button class="btn-t btn-sm" type="button" data-act="ifillGroup" data-v="' + k + '"' + (F.phase === 'search' || ui.busy ? ' disabled' : '') + '>' + (all ? '모두 빼기' : '모두 고르기') + '</button></div>' +
        '<ul class="if-list">' + list.map(function (it) { return ifillRow(F, it); }).join('') + '</ul></section>';
    }).join('');
    var body = lead + (F.items.length ? secs : '<div class="empty"><p><b>모든 서비스에 아이콘이 잘 보입니다.</b><br>채울 서비스가 없습니다.</p></div>') +
      (F.note ? '<p class="if-note' + (F.noteErr ? ' err' : '') + '" role="' + (F.noteErr ? 'alert' : 'status') + '">' + esc(F.note) + '</p>' : '');
    var busy = F.phase === 'search', primary;
    if (busy) primary = '<button class="btn btn-p" type="submit" disabled><span class="spin" aria-hidden="true"></span>찾는 중… ' + F.done + '/' + F.total + '</button>';
    else if (found.length) primary = (todo.length ? '<button class="btn btn-o" type="submit"' + dis() + '>남은 ' + todo.length + '개 찾기</button>' : '') +
      '<button class="btn btn-p" type="button" data-act="ifillSave"' + dis() + '>' + (ui.busy ? '<span class="spin" aria-hidden="true"></span>저장 중…' : '찾은 ' + found.length + '개 저장') + '</button>';
    else primary = F.items.length ? '<button class="btn btn-p" type="submit"' + (todo.length && !ui.busy ? '' : ' disabled') + '>선택한 ' + todo.length + '개 찾기</button>' : '';
    return drawerHtml(title, 'ifillFind', body, close + primary);
  }

  /* ---------- 아이콘 이미지 올리기 ---------- */
  function readIcon(file) {
    var f = ui.form;
    if (!file) return;
    if (!/^image\//.test(file.type)) { f.iconErr = '이미지 파일만 올릴 수 있습니다.'; render(); return; }
    if (file.size > 5 * 1024 * 1024) { f.iconErr = '5MB 이하 이미지를 올려 주세요.'; render(); return; }
    var src = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var S = 128, c = document.createElement('canvas'); c.width = S; c.height = S;
      var w = img.naturalWidth || S, h = img.naturalHeight || S, k = Math.min(S / w, S / h);
      c.getContext('2d').drawImage(img, (S - w * k) / 2, (S - h * k) / 2, w * k, h * k);
      URL.revokeObjectURL(src);
      var d = ''; try { d = c.toDataURL('image/png'); } catch (e) {}
      if (okIcon(d)) { f.icon = d; f.iconErr = ''; f.iconSite = false; } else f.iconErr = '이미지를 읽지 못했습니다. 다른 파일로 해 보세요.';
      render();
    };
    img.onerror = function () { URL.revokeObjectURL(src); f.iconErr = '이미지를 읽지 못했습니다. 다른 파일로 해 보세요.'; render(); };
    img.src = src;
  }

  var likeBusy = {};
  /* ---------- 동작 ---------- */
  function svcCanEdit(s) { return !!s && (me.role === 'admin' || (me.role === 'maker' && s.owner_email === me.email)); }
  var ACT = {
    reload: function () { location.reload(); },
    flipPass: function (el) { var on = !el.classList.contains('flipped'); el.classList.remove('tap', 'issue'); el.classList.toggle('flipped', on); el.setAttribute('aria-pressed', String(on)); },
    clearQ: function () {
      ui.q = ''; var q = document.getElementById('svc-search'); if (q) q.value = '';
      var c = $app.querySelector('.clr'); if (c) c.hidden = true;
      hot = null; renderDir(true); if (q) q.focus();
    },
    formOpen: function () { ui.form = blankForm(); ui.form.open = true; ui.flash = null; ui.pendingDel = null; render(); focusId('rg-url'); },
    formBack: function () { var raw = ui.form.raw; ui.form = blankForm(); ui.form.open = true; ui.form.raw = raw; render(); focusId('rg-url'); },
    viewersOpen: function (el) { ui.vw = el.dataset.id; ui.flash = null; ui.pendingDel = null; render(); var x = $app.querySelector('.drawer .x'); if (x) x.focus(); },
    viewersEdit: function (el) { ui.vw = null; ACT.edit(el); },
    drawerClose: function () {
      var d = $app.querySelector('.drw');
      var finish = function () {
        if (ui.ifill) { ui.ifill = null; render(); var bf = $app.querySelector('[data-act="ifillOpen"]'); if (bf) bf.focus(); return; }
        if (ui.vw) { var id = ui.vw; ui.vw = null; render(); var bb = $app.querySelector('[data-act="viewersOpen"][data-id="' + id + '"]'); if (bb) bb.focus(); return; }
        if (ui.issueOpen) { ui.issueOpen = false; ui.issue = blankIssue(); } else if (ui.pform.open) ui.pform = blankPick(); else ui.form = blankForm();
        render(); var b = $app.querySelector('[data-act="formOpen"],[data-act="issueOpen"],[data-act="pickOpen"]'); if (b) b.focus();
      };
      if (!d || reduced()) return finish();
      if (d.classList.contains('closing')) return;
      d.classList.add('closing'); setTimeout(finish, 210);
    },
    issueOpen: function () { ui.issue = blankIssue(); ui.issueOpen = true; ui.flash = null; render(); focusId('iu-email'); },
    issueRole: function (el) { ui.issue.role = el.dataset.v; render(); },
    pickOpen: function () { ui.pform = blankPick(); ui.pform.open = true; ui.flash = null; ui.pdel = null; render(); focusId('pk-url'); },
    pickBack: function () { var raw = ui.pform.raw, cat = ui.pform.cat; ui.pform = blankPick(); ui.pform.open = true; ui.pform.raw = raw; ui.pform.cat = cat; render(); focusId('pk-url'); },
    pickFormCat: function (el) { ui.pform.cat = el.dataset.v; render(); },
    pickEdit: function (el) {
      var l = linkById(el.dataset.id); if (!l || !canEditLink(l)) return;
      ui.pform = { open: true, step: 'detail', raw: '', err: '', url: l.url, host: hostOf(l.url), icon: l.icon || '', title: l.title, desc: l.description || '', cat: l.category || PICK_CATS[0], editId: l.id };
      ui.pdel = null; ui.flash = null; render(); focusId('pk-title');
    },
    pickDelAsk: function (el) { ui.pdel = el.dataset.id; renderPicks(false); var b = $app.querySelector('[data-act="pickDelYes"]'); if (b) b.focus(); },
    pickDelNo: function () { var id = ui.pdel; ui.pdel = null; renderPicks(false); var b = $app.querySelector('[data-act="pickDelAsk"][data-id="' + cssEsc(id || '') + '"]'); if (b) b.focus(); },
    pickDelYes: function (el) {
      var l = linkById(el.dataset.id); if (!l) return;
      ui.pdel = null;
      run(function () { return sb.from('links').delete().eq('id', l.id); }, '‘' + l.title + '’ 사이트를 N2 픽에서 지웠습니다.');
    },
    pickCat: function (el) {
      if (ui.pcat === el.dataset.v) return;
      ui.pcat = el.dataset.v;
      $app.querySelectorAll('#pcats .tab').forEach(function (c) { c.setAttribute('aria-pressed', String(c.dataset.v === ui.pcat)); });
      placeInd(document.getElementById('pcats')); renderPicks(true);
    },
    pickSort: function (el) {
      if (ui.psort === el.dataset.v) return;
      ui.psort = el.dataset.v;
      $app.querySelectorAll('[data-act="pickSort"]').forEach(function (c) { c.setAttribute('aria-pressed', String(c.dataset.v === ui.psort)); });
      renderPicks(true);
    },
    pickClearQ: function () {
      ui.pq = ''; var q = document.getElementById('pick-search'); if (q) q.value = '';
      var c = $app.querySelector('[data-act="pickClearQ"].clr'); if (c) c.hidden = true;
      renderPicks(true); if (q) q.focus();
    },
    // 도움 돼요: 화면을 먼저 바꾸고 저장은 뒤에서 합니다. 실패하면 되돌립니다. 숫자가 바뀌어도 줄 순서는 그대로 둡니다.
    pickLike: function (el) {
      var id = el.dataset.id; if (likeBusy[id]) return;
      var had = likedByMe(id), mineRow = function (x) { return x.link_id === id && x.email === me.email; };
      likeBusy[id] = true;
      data.likes = had ? data.likes.filter(function (x) { return !mineRow(x); }) : data.likes.concat([{ link_id: id, email: me.email }]);
      paintLike(el, id, !had);
      var q = had ? sb.from('link_likes').delete().eq('link_id', id).eq('email', me.email) : sb.from('link_likes').insert({ link_id: id, email: me.email });
      q.then(unwrap).catch(function (e) {
        data.likes = had ? data.likes.concat([{ link_id: id, email: me.email }]) : data.likes.filter(function (x) { return !mineRow(x); });
        var b = $app.querySelector('.like[data-id="' + cssEsc(id) + '"]'); if (b) paintLike(b, id, had);
        flash('도움 돼요를 저장하지 못했습니다. ' + errMsg(e), true); showToast();
      }).then(function () { likeBusy[id] = false; });
    },
    logout: function () { ui.busy = true; render(); signOutWith(''); },
    changeEmail: function () { LOCAL.del(PENDING_KEY); ui.step = 'email'; ui.loginErr = ''; ui.loginNote = ''; render(); focusId('lg-email'); },
    resend: function () {
      if (Date.now() < ui.resendAt || ui.busy) return;
      sendOtp(ui.email, '새 인증번호를 보냈습니다. 방금 받은 번호를 ' + CODE_MIN + '분 안에 입력하세요.');
    },
    cat: function (el) {
      if (ui.cat === el.dataset.v) return;
      ui.cat = el.dataset.v;
      $app.querySelectorAll('#cats .tab').forEach(function (c) { c.setAttribute('aria-pressed', String(c.dataset.v === ui.cat)); });
      placeInd(document.getElementById('cats'));
      renderDir(true);
    },
    profile: function (el) {
      var m = document.getElementById('pmenu'); if (!m) return;
      if (!m.hidden) { closeMenu(true); return; }
      m.hidden = false; el.setAttribute('aria-expanded', 'true');
      var b = m.querySelector('button'); if (b) b.focus();
    },
    fav: function (el) {
      // 화면을 바로 바꾸고, 저장은 뒤에서 순서대로 합니다. 실패하면 원래대로 돌려놓습니다.
      var id = el.dataset.id, on = data.favs.indexOf(id) >= 0, s = svcById(id);
      var tile = $app.querySelector('#dir .row[data-id="' + cssEsc(id) + '"] .tile');
      var from = !on && tile ? { id: id, rect: tile.getBoundingClientRect() } : null;
      data.favs = on ? data.favs.filter(function (x) { return x !== id; }) : data.favs.concat([id]);
      el.classList.toggle('on', !on); el.setAttribute('aria-pressed', String(!on));
      if (s) el.setAttribute('aria-label', s.name + (on ? ' 맨 위에 고정' : ' 고정 풀기'));
      el.classList.remove('pop'); if (!on && !reduced()) { void el.offsetWidth; el.classList.add('pop'); }
      renderPins(from);
      syncFav(id);
    },
    request: function (el) {
      var id = el.dataset.id;
      run(function () { return sb.from('access_requests').insert({ service_id: id, email: me.email }); }, '권한을 요청했습니다. 승인되면 위 목록에 나타납니다.');
    },
    formReset: function () { ui.form = blankForm(); render(); focusId('rg-url'); },
    formCat: function (el) { ui.form.cat = el.dataset.v; render(); },
    formGroup: function (el) {
      var v = el.dataset.v, gs = ui.form.groups.slice();
      if (v === 'all') gs = gs.indexOf('all') >= 0 ? [] : ['all'];
      else { gs = gs.filter(function (x) { return x !== 'all'; }); gs = gs.indexOf(v) >= 0 ? gs.filter(function (x) { return x !== v; }) : gs.concat([v]); }
      ui.form.groups = gs; ui.form.err = ''; render();
    },
    formLogin: function (el) {
      var f = ui.form;
      f.loginType = el.dataset.v;
      if (f.loginType === 'sso' && !f.ssoAud) f.ssoAud = guessAud(f.host);
      f.err = ''; render();
    },
    openSso: function (el) {
      var s = svcById(el.dataset.id); if (!s || opening) return;
      if (portalPage(s)) { location.href = s.url; return; }
      // 팝업 차단을 피하려고 누르는 순간 빈 창을 먼저 열고, 티켓을 받으면 그 창을 서비스로 보냅니다.
      var w = null;
      try { w = window.open('', '_blank'); } catch (e) { w = null; }
      if (w) { try { w.document.title = s.name; w.document.body.innerHTML = '<p style="font:15px sans-serif;padding:24px;color:#5b616b">' + esc(s.name) + ' 여는 중…</p>'; } catch (e) {} }
      opening = s.id;
      var sel = '[data-id="' + cssEsc(s.id) + '"]';
      var els = [].slice.call($app.querySelectorAll('#dir .row' + sel + ', .pin' + sel));
      var btns = els.map(function (x) { return x.classList.contains('pin') ? x : x.querySelector('.go'); }).filter(Boolean);
      els.forEach(function (x) { x.classList.add('opening'); });
      btns.forEach(function (b) { b.disabled = true; });
      var lab = $app.querySelector('#dir .row' + sel + ' .go-t'), was = lab ? lab.textContent : '';
      if (lab) lab.innerHTML = '<span class="spin" aria-hidden="true"></span>여는 중';
      tapPass();
      var done = function () {
        opening = null;
        els.forEach(function (x) { x.classList.remove('opening'); });
        btns.forEach(function (b) { b.disabled = false; });
        if (lab) lab.textContent = was;
      };
      sb.functions.invoke('sso-ticket', { body: { service_id: s.id } }).then(function (res) {
        if (res.error) return fnError(res.error).then(function (m) { throw new Error(m); });
        var url = res.data && res.data.url;
        if (!url || !/^https:\/\//.test(url)) throw new Error('서비스 주소를 받지 못했습니다.');
        if (w && !w.closed) { try { w.opener = null; } catch (e) {} w.location.replace(url); }
        else location.href = url;
      }).catch(function (e) {
        var m = (e && e.message) || 'N2 패스로 열지 못했습니다.';
        // 포털 안 페이지인데 대상 이름이 portal이 아니어서 비밀 키가 없을 때: 티켓 없이 그대로 엽니다(포털 로그인을 같이 씀)
        if (sameSite(s.url) && /SSO 비밀 키|SSO_SECRET_/.test(m)) {
          if (w && !w.closed) w.location.replace(s.url); else location.href = s.url;
          return;
        }
        if (w && !w.closed) w.close();
        done();
        flash(m, true); render();
      }).then(done);
    },
    formUserRm: function (el) { ui.form.users = ui.form.users.filter(function (x) { return x !== el.dataset.v; }); render(); },
    pickIcon: function (el) {
      var v = el.dataset.v, f = ui.form;
      if (v === 'site') return siteIconFor(f, false);
      if (f.iconBusy) return;
      f.icon = v === 'letter' ? '' : v; f.iconSite = false;
      f.iconErr = ''; render();
    },
    ifillOpen: function () {
      var F = { phase: 'scan', items: [], hidden: 0, note: '', noteErr: false, done: 0, total: 0, run: 0 };
      ui.ifill = F; ui.flash = null; ui.pendingDel = null; render();
      Promise.all(myRows().map(function (s) {
        var v = s.icon || '';
        if (!v) return { s: s, kind: 'none' };
        if (/^i:/.test(v)) return { s: s, kind: 'symbol' };
        if (/^data:/.test(v)) return { s: s, kind: '' };
        return iconLoads(v).then(function (ok) { return { s: s, kind: ok ? '' : 'broken' }; });
      })).then(function (rs) {
        if (ui.ifill !== F) return;
        rs.forEach(function (r) { if (r.kind) F.items.push({ id: r.s.id, kind: r.kind, sel: r.kind !== 'symbol', st: '', icon: '', err: '' }); else F.hidden++; });
        F.phase = 'ready'; render();
        var b = $app.querySelector('.drawer [type=submit]:not([disabled])') || $app.querySelector('.drawer .x'); if (b) b.focus();
      });
    },
    ifillSel: function (el) {
      var F = ui.ifill; if (!F || F.phase === 'search' || ui.busy) return;
      F.items.forEach(function (it) { if (it.id === el.dataset.id) it.sel = !it.sel; }); render();
    },
    ifillGroup: function (el) {
      var F = ui.ifill; if (!F || F.phase === 'search' || ui.busy) return;
      var list = F.items.filter(function (it) { return it.kind === el.dataset.v; }), all = list.every(function (it) { return it.sel; });
      list.forEach(function (it) { it.sel = !all; }); render();
    },
    ifillSave: function () {
      var F = ui.ifill; if (!F || F.phase === 'search') return;
      var list = F.items.filter(function (it) { return it.sel && it.st === 'found'; });
      if (!list.length) return;
      run(function () {
        return Promise.all(list.map(function (it) { return sb.from('services').update({ icon: it.icon }).eq('id', it.id).then(unwrap); }));
      }, '서비스 ' + list.length + '개에 사이트 아이콘을 넣었습니다.', function () { ui.ifill = null; });
    },
    togglePublic: function (el) {
      var s = svcById(el.dataset.id); if (!svcCanEdit(s)) return;
      var next = !s.is_public;
      run(function () { return sb.from('services').update({ is_public: next }).eq('id', s.id); },
        '‘' + s.name + '’' + pp(s.name) + (next ? ' 포털에 공개했습니다.' : ' 포털에서 숨겼습니다.'));
    },
    edit: function (el) {
      var s = svcById(el.dataset.id); if (!svcCanEdit(s)) return;
      ui.form = { step: 'detail', open: true, raw: '', err: '', url: s.url, host: hostOf(s.url), icon: s.icon || '', iconErr: '', iconBusy: false, iconSite: false, name: s.name, desc: s.description || '', cat: s.category, groups: s.groups.slice(), users: s.allowed_emails.slice(), editId: s.id, loginType: loginType(s), ssoAud: s.sso_audience || guessAud(hostOf(s.url)) };
      ui.flash = null; ui.pendingDel = null; render(); focusId('rg-name');
    },
    delAsk: function (el) { ui.pendingDel = el.dataset.id; ui.flash = null; render(); },
    delNo: function () { ui.pendingDel = null; render(); },
    delYes: function (el) {
      var s = svcById(el.dataset.id); if (!svcCanEdit(s)) return;
      ui.pendingDel = null;
      if (ui.form.editId === s.id) ui.form = blankForm();
      run(function () { return sb.from('services').delete().eq('id', s.id); }, '‘' + s.name + '’' + pp(s.name) + ' 삭제했습니다.');
    },
    reqOk: function (el) {
      var q = data.requests.filter(function (x) { return x.id === el.dataset.id; })[0]; if (!q) return;
      var s = svcById(q.service_id), who = memberBy(q.email); if (!svcCanEdit(s)) return;
      var allowed = s.allowed_emails.indexOf(q.email) >= 0 ? s.allowed_emails : s.allowed_emails.concat([q.email]);
      run(function () {
        return sb.from('services').update({ allowed_emails: allowed }).eq('id', s.id).then(unwrap).then(function () {
          return sb.from('access_requests').delete().eq('id', q.id);
        });
      }, '‘' + who.name + '’님에게 ‘' + s.name + '’ 권한을 열었습니다.');
    },
    reqNo: function (el) {
      var id = el.dataset.id;
      run(function () { return sb.from('access_requests').delete().eq('id', id); }, '요청을 거절했습니다.');
    },
    deptEdit: function (el) { ui.deptEdit = el.dataset.id; ui.deptEditName = el.dataset.id; ui.deptDel = null; ui.flash = null; render(); focusId('dp-edit'); },
    deptEditNo: function () { ui.deptEdit = null; render(); },
    deptDelAsk: function (el) { ui.deptDel = el.dataset.id; ui.deptEdit = null; ui.flash = null; render(); },
    deptDelNo: function () { ui.deptDel = null; render(); },
    deptDelYes: function (el) {
      var name = el.dataset.id; ui.deptDel = null;
      run(function () { return sb.rpc('delete_department', { p_name: name }); }, '‘' + name + '’ 부서를 지웠습니다.');
    },
    memberActive: function (el) {
      var m = memberBy(el.dataset.id); if (!m || m.email === me.email) return;
      var next = !m.active;
      run(function () { return sb.from('members').update({ active: next }).eq('email', m.email); },
        '‘' + m.name + '’님 계정을 ' + (next ? '다시 쓸 수 있게 했습니다.' : '사용 중지했습니다.'));
    },
    userDelAsk: function (el) { ui.pendingUserDel = el.dataset.id; ui.flash = null; render(); },
    userDelNo: function () { ui.pendingUserDel = null; render(); },
    userDelYes: function (el) {
      var m = memberBy(el.dataset.id); if (!m || m.email === me.email) return;
      ui.pendingUserDel = null;
      run(function () {
        return sb.from('services').update({ owner_email: me.email }).eq('owner_email', m.email).then(unwrap)
          .then(function () { return sb.from('access_requests').delete().eq('email', m.email); }).then(unwrap)
          .then(function () { return sb.from('members').delete().eq('email', m.email); });
      }, '‘' + m.name + '’님 계정을 삭제했습니다. 이 직원이 담당하던 서비스는 내 담당으로 옮겼습니다.');
    }
  };

  function syncFav(id) {
    favChain = favChain.then(function () {
      var want = data.favs.indexOf(id) >= 0;
      if (!!favServer[id] === want) return;
      var req = want ? sb.from('favorites').insert({ email: me.email, service_id: id })
                     : sb.from('favorites').delete().eq('email', me.email).eq('service_id', id);
      return req.then(function (res) {
        if (res.error && !/23505|duplicate key/i.test(String(res.error.code) + res.error.message)) throw res.error;
        favServer[id] = want;
      });
    }).catch(function (e) {
      data.favs = Object.keys(favServer).filter(function (k) { return favServer[k]; });
      flash('즐겨찾기를 저장하지 못했습니다. ' + errMsg(e), true);
      render();
    });
  }

  function sendOtp(email, okNote) {
    ui.busy = true; ui.loginErr = ''; render();
    sb.auth.signInWithOtp({ email: email, options: { shouldCreateUser: true } }).then(function (res) {
      var e = res && res.error, m = String((e && e.message) || '');
      ui.busy = false;
      if (e && (e.status === 429 || /security purposes|rate limit|too many/i.test(m))) {
        ui.loginErr = '인증번호는 잠시 뒤에 다시 요청할 수 있습니다. 1분쯤 기다렸다가 해 주세요.';
      } else if (e && /Failed to fetch|NetworkError|network|fetch/i.test(m)) {
        ui.loginErr = errMsg(e);
      } else if (e && !/Database error|Signups not allowed|not allowed|saving new user/i.test(m)) {
        ui.loginErr = '인증번호를 보내지 못했습니다. (' + m + ')';
      } else {
        // 발급되지 않은 메일도 같은 화면을 보여 줘서, 어떤 메일이 발급됐는지 밖에서 알 수 없게 합니다.
        ui.step = 'code'; ui.email = email; ui.resendAt = Date.now() + RESEND * 1000; ui.loginErr = '';
        ui.loginNote = okNote || '';
        // 메일 앱에 다녀오는 사이 화면이 새로 열려도 인증번호 입력 단계로 돌아오게 잠깐 기억
        LOCAL.set(PENDING_KEY, JSON.stringify({ email: email, t: Date.now(), resendAt: ui.resendAt }));
      }
      render();
      focusId(ui.step === 'code' ? 'lg-code' : 'lg-email');
    }).catch(function (e) { ui.busy = false; ui.loginErr = errMsg(e); render(); });
  }

  var SUBMIT = {
    // 사이트 아이콘 채우기: 고른 서비스의 아이콘을 3개씩 동시에 찾습니다.
    ifillFind: function () {
      var F = ui.ifill; if (!F || F.phase !== 'ready' && F.phase !== 'done') return;
      var todo = F.items.filter(function (it) { return it.sel && it.st !== 'found'; });
      if (!todo.length) return;
      var run0 = ++F.run, stop = false, q = todo.slice();
      F.phase = 'search'; F.note = ''; F.noteErr = false; F.done = 0; F.total = todo.length;
      todo.forEach(function (it) { it.st = 'busy'; it.err = ''; });
      render();
      var alive = function () { return ui.ifill === F && F.run === run0; };
      var next = function () {
        if (!alive() || stop) return Promise.resolve();
        var it = q.shift(); if (!it) return Promise.resolve();
        var s = svcById(it.id);
        return (s ? findSiteIcon(s.url) : Promise.reject(new Error('지워진 서비스입니다.'))).then(function (d) { it.st = 'found'; it.icon = d; }, function (e) {
          if (e.fatal) {   // 함수가 없거나 권한 문제: 서비스마다 같은 말을 늘어놓지 않고 한 번만 알림
            it.st = '';
            if (!stop) { stop = true; F.note = e.message; F.noteErr = true; q.forEach(function (x) { x.st = ''; }); q = []; }
            return;
          }
          it.st = 'fail'; it.err = e.message;
        }).then(function () { F.done++; if (alive()) render(); return next(); });
      };
      Promise.all([next(), next(), next()]).then(function () {
        if (!alive()) return;
        F.phase = 'done';
        var got = todo.filter(function (x) { return x.st === 'found'; }).length;
        if (!F.note) F.note = got ? todo.length + '개 중 ' + got + '개를 찾았습니다. 아이콘을 확인하고 저장을 누르면 포털에 반영됩니다.' : '찾은 아이콘이 없습니다. 서비스마다 적힌 이유를 확인해 주세요.';
        render();
        var b = $app.querySelector('[data-act="ifillSave"]') || $app.querySelector('.drawer [type=submit]:not([disabled])'); if (b) b.focus();
      });
    },
    // N2 픽: 주소 확인 → 이름·추천 이유·분류
    pickFetch: function () {
      var f = ui.pform, r = parseUrl(f.raw);
      if (r.err) { f.err = r.err; render(); focusId('pk-url'); return; }
      // http/https, www 유무, 끝의 / 차이는 같은 사이트로 봅니다.
      var key = function (u) { return String(u).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, ''); };
      var dup = data.links.filter(function (l) { return key(l.url) === key(r.url); })[0];
      if (dup) { f.err = '이미 공유된 사이트입니다. 목록에서 ‘' + dup.title + '’ 항목을 확인하세요.'; render(); focusId('pk-url'); return; }
      var icon = ''; try { var u = new URL(r.url); if (u.protocol === 'https:') icon = u.origin + '/favicon.ico'; } catch (e) {}
      ui.pform = { open: true, step: 'detail', raw: f.raw, err: '', url: r.url, host: r.host, icon: icon, title: guessTitle(r.host), desc: '', cat: f.cat || PICK_CATS[0], editId: null };
      render(); focusId('pk-title');
    },
    pickSave: function () {
      var f = ui.pform, title = f.title.trim(), desc = f.desc.trim();
      if (!title) { f.err = '사이트 이름을 입력하세요.'; render(); focusId('pk-title'); return; }
      if (!desc) { f.err = '어떤 점이 유익한지 한 줄 적어 주세요.'; render(); focusId('pk-desc'); return; }
      f.err = '';
      var row = { title: title, description: desc, category: f.cat };
      if (f.editId) return run(function () { return sb.from('links').update(row).eq('id', f.editId); }, '‘' + title + '’ 사이트 정보를 고쳤습니다.', function () { ui.pform = blankPick(); });
      row.url = f.url; row.icon = f.icon; row.created_by = me.email;
      run(function () { return sb.from('links').insert(row); }, 'N2 픽에 ‘' + title + '’ 사이트를 공유했습니다.', function () { ui.pform = blankPick(); ui.psort = 'new'; ui.pq = ''; ui.pcat = '전체'; });
    },
    sendCode: function (form) {
      var email = form.elements.email.value.trim().toLowerCase();
      LOCAL.set(KEEP_KEY, form.elements.keep.checked ? '1' : '0');
      ui.email = email; ui.loginNote = '';
      if (!okEmail(email)) { ui.loginErr = '메일 주소를 확인해 주세요.'; render(); focusId('lg-email'); return; }
      if (!okDomain(email)) { ui.loginErr = '회사 메일(' + domainText() + ')로만 로그인할 수 있습니다.'; render(); focusId('lg-email'); return; }
      sendOtp(email);
    },
    verifyCode: function (form) {
      var token = form.elements.code.value.replace(/\s/g, '');
      if (!/^\d{6,10}$/.test(token)) { ui.loginErr = '메일에 적힌 숫자 인증번호를 입력하세요.'; render(); focusId('lg-code'); return; }
      ui.busy = true; ui.loginErr = ''; render();
      sb.auth.verifyOtp({ email: ui.email, token: token, type: 'email' }).then(function (res) {
        if (res.error || !res.data || !res.data.session) {
          var net = res.error && /Failed to fetch|NetworkError|network/i.test(String(res.error.message));
          ui.busy = false; ui.loginErr = net ? errMsg(res.error) : '인증번호가 맞지 않거나 시간이 지났습니다. 다시 받아 주세요.'; render(); focusId('lg-code'); return;
        }
        session = res.data.session;
        return enter();
      }).catch(function (e) { ui.busy = false; ui.loginErr = errMsg(e); render(); });
    },
    fetch: function () {
      var f = ui.form, r = parseUrl(f.raw);
      if (r.err) { f.err = r.err; render(); focusId('rg-url'); return; }
      var dup = data.services.filter(function (s) { return norm(s.url) === norm(r.url); })[0];
      if (dup) { f.err = '이미 등록된 주소입니다: ' + dup.name; render(); focusId('rg-url'); return; }
      ui.form = { step: 'detail', open: true, raw: f.raw, err: '', url: r.url, host: r.host, icon: r.icon, iconErr: '', iconBusy: false, iconSite: false, name: r.name, desc: '', cat: r.cat, groups: ['all'], users: [], editId: null, loginType: 'own', ssoAud: guessAud(r.host) };
      ui.flash = null; render(); focusId('rg-name');
      if (!/^i:/.test(r.icon)) siteIconFor(ui.form, true);   // 이름으로 짐작한 기호가 없으면 사이트 아이콘을 바로 찾아 둠
    },
    save: function () {
      var f = ui.form, name = f.name.trim();
      if (!name) { f.err = '서비스 이름을 입력하세요.'; render(); focusId('rg-name'); return; }
      if (!f.groups.length && !f.users.length) { f.err = '접근 권한을 하나 이상 고르세요.'; render(); return; }
      f.err = '';
      var row = { name: name, description: f.desc.trim(), icon: okIcon(f.icon), category: f.cat, groups: f.groups.slice(), allowed_emails: f.users.slice() };
      if (data.v7) {
        var aud = String(f.ssoAud || '').trim().toLowerCase();
        if (f.loginType === 'sso' && !/^[a-z0-9_-]{1,30}$/.test(aud)) { f.err = 'SSO 대상 이름은 영문 소문자, 숫자, -, _ 로 1~30자입니다. 예: eos'; render(); focusId('rg-aud'); return; }
        row.login_type = f.loginType; row.sso_audience = f.loginType === 'sso' ? aud : '';
      }
      if (f.editId) {
        var id = f.editId;
        run(function () { return sb.from('services').update(row).eq('id', id); }, '‘' + name + '’ 정보를 저장했습니다.', function () { ui.form = blankForm(); });
      } else {
        row.url = f.url; row.owner_email = me.email; row.is_public = true;
        row.sort = data.services.reduce(function (mx, s) { return Math.max(mx, s.sort || 0); }, 0) + 1;
        run(function () { return sb.from('services').insert(row); },
          '‘' + name + '’' + pp(name) + ' 등록했습니다. 권한이 있는 직원의 포털에 바로 나타납니다.', function () { ui.form = blankForm(); });
      }
    },
    deptAdd: function () {
      var name = String(ui.deptNew || '').trim();
      if (!name) { ui.deptErr = '부서 이름을 입력하세요.'; render(); focusId('dp-new'); return; }
      if (name.length > 30) { ui.deptErr = '부서 이름은 30자까지 쓸 수 있습니다.'; render(); focusId('dp-new'); return; }
      if (name === 'all' || groups().indexOf(name) >= 0) { ui.deptErr = '이미 있거나 쓸 수 없는 이름입니다.'; render(); focusId('dp-new'); return; }
      ui.deptErr = '';
      var sort = data.departments.reduce(function (mx, d) { return Math.max(mx, d.sort || 0); }, 0) + 1;
      run(function () { return sb.from('departments').insert({ name: name, sort: sort }); }, '‘' + name + '’ 부서를 추가했습니다.', function () { ui.deptNew = ''; });
    },
    deptRename: function (form) {
      var oldName = form.dataset.id, name = String(ui.deptEditName || '').trim();
      if (!name) { ui.flash = { msg: '부서 이름을 입력하세요.', err: true }; render(); focusId('dp-edit'); return; }
      if (name === oldName) { ui.deptEdit = null; render(); return; }
      if (name === 'all' || groups().indexOf(name) >= 0) { ui.flash = { msg: '이미 있거나 쓸 수 없는 이름입니다.', err: true }; render(); focusId('dp-edit'); return; }
      run(function () { return sb.rpc('rename_department', { p_old: oldName, p_new: name }); },
        '‘' + oldName + '’ 부서 이름을 ‘' + name + '’' + '(으)로 바꿨습니다. 소속 직원과 서비스 권한도 함께 바뀌었습니다.', function () { ui.deptEdit = null; });
    },
    issue: function () {
      var n = ui.issue, email = n.email.trim().toLowerCase(), name = n.name.trim();
      if (!okEmail(email)) { n.err = '메일 주소를 확인해 주세요.'; render(); focusId('iu-email'); return; }
      if (!okDomain(email)) { n.err = '회사 메일(' + domainText() + ')만 발급할 수 있습니다.'; render(); focusId('iu-email'); return; }
      if (memberBy(email)) { n.err = '이미 발급된 메일 주소입니다.'; render(); focusId('iu-email'); return; }
      if (!name) { n.err = '이름을 입력하세요.'; render(); focusId('iu-name'); return; }
      n.err = '';
      run(function () { return sb.from('members').insert({ email: email, name: name, dept: n.dept, role: n.role }); },
        '‘' + name + '’님(' + email + ') 계정을 발급했습니다. 이제 이 메일로 인증번호를 받아 로그인할 수 있습니다.', function () { ui.issue = blankIssue(); ui.issueOpen = false; });
    }
  };

  var CHANGE = {
    memberDept: function (el) {
      var m = memberBy(el.dataset.id); if (!m) return;
      var v = el.value;
      run(function () { return sb.from('members').update({ dept: v }).eq('email', m.email); }, '‘' + m.name + '’님의 부서를 ' + v + '(으)로 바꿨습니다.');
    },
    memberRole: function (el) {
      var m = memberBy(el.dataset.id); if (!m || m.email === me.email) return;
      var v = el.value;
      run(function () { return sb.from('members').update({ role: v }).eq('email', m.email); }, '‘' + m.name + '’님의 역할을 ' + ROLE[v] + '(으)로 바꿨습니다.');
    }
  };

  $app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (el && !el.disabled && ACT[el.dataset.act]) { e.preventDefault(); ACT[el.dataset.act](el); }
  });
  $app.addEventListener('submit', function (e) {
    var f = e.target.closest('form[data-submit]');
    if (!f) return;
    e.preventDefault();
    if (!ui.busy && SUBMIT[f.dataset.submit]) SUBMIT[f.dataset.submit](f);
  });
  // 인증번호 칸에 붙여 넣으면 숫자만 골라 바로 로그인 (메일 글자를 통째로 붙여 넣어도 됨)
  $app.addEventListener('paste', function (e) {
    var el = e.target;
    if (!el || el.id !== 'lg-code' || ui.busy) return;
    var t = ((e.clipboardData || window.clipboardData) || { getData: function () { return ''; } }).getData('text') || '';
    var m = /^[\d\s-]{6,14}$/.test(t.trim()) ? [t.replace(/\D/g, '')] : t.match(/(^|\D)(\d{6,10})(?!\d)/);
    var code = m ? (m.length > 2 ? m[2] : m[0]) : '';
    if (!/^\d{6,10}$/.test(code)) return;
    e.preventDefault(); el.value = code;
    if (el.form) SUBMIT.verifyCode(el.form);
  });
  $app.addEventListener('input', function (e) {
    var el = e.target;
    if (el.id === 'svc-search') {
      ui.q = el.value;
      var c = $app.querySelector('.clr'); if (c) c.hidden = !ui.q;
      renderDir(true);
      // 찾는 동안 첫 번째 결과를 가리켜 두어 Enter로 바로 엽니다.
      hot = ui.q.trim() ? firstRowId() : null; placeCursor(true);
      return;
    }
    if (el.id === 'pick-search') {
      ui.pq = el.value;
      var cq = $app.querySelector('[data-act="pickClearQ"].clr'); if (cq) cq.hidden = !ui.pq;
      renderPicks(true);
      return;
    }
    if (el.id === 'lg-email') {
      ui.email = el.value;
      var pm = document.getElementById('pmail'), t = el.value.trim();
      if (pm) { pm.textContent = t || '회사 메일'; pm.classList.toggle('dim', !t); }
      return;
    }
    var m = el.dataset.model; if (!m) return;
    var p = m.split('.');
    if (p.length === 2) ui[p[0]][p[1]] = el.value; else ui[p[0]] = el.value;
    if (m === 'form.name') {
      var pv = document.getElementById('pv-name'); if (pv) pv.textContent = el.value.trim() || '이름 없음';
    }
    if (m === 'pform.title') {
      var kp = document.getElementById('pk-pv'); if (kp) kp.textContent = el.value.trim() || ui.pform.host;
    }
  });
  $app.addEventListener('change', function (e) {
    var el = e.target;
    if (el.name === 'keep') { var k = document.getElementById('pkeep'); if (k) k.textContent = el.checked ? '오늘만 로그인 유지' : '창을 닫으면 로그아웃'; }
    if (el.dataset.model) { var p = el.dataset.model.split('.'); if (p.length === 2) ui[p[0]][p[1]] = el.value; else ui[p[0]] = el.value; }
    if (el.dataset.upload === 'icon') readIcon(el.files && el.files[0]);
    if (el.dataset.change && CHANGE[el.dataset.change] && !ui.busy) CHANGE[el.dataset.change](el);
  });
  // 안내판: 마우스를 따라 가리키는 줄 표시가 움직입니다.
  $app.addEventListener('mouseover', function (e) {
    var r = e.target.closest && e.target.closest('#dir .row');
    if (r) { if (r.dataset.id !== hot) { hot = r.dataset.id; placeCursor(); } return; }
    var q = document.getElementById('svc-search');
    if (hot && !(e.target.closest && e.target.closest('#dir')) && document.activeElement !== q && !opening) { hot = null; placeCursor(); }
  });
  $app.addEventListener('focusin', function (e) {
    var r = e.target.closest && e.target.closest('#dir .row');
    if (r && r.dataset.id !== hot) { hot = r.dataset.id; placeCursor(); }
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target, k = e.key;
    if (k === 'Escape') {
      var mn = document.getElementById('pmenu');
      if (mn && !mn.hidden) { closeMenu(true); return; }
      if ($app.querySelector('.drw')) { ACT.drawerClose(); return; }
      if (t.id === 'svc-search' && ui.q) { ACT.clearQ(); return; }
      if (t.id === 'pick-search' && ui.pq) { ACT.pickClearQ(); return; }
      var ps = document.getElementById('pass'); if (ps && ps.classList.contains('flipped')) { ACT.flipPass(ps); return; }
      return;
    }
    if (phase !== 'ready' || route() !== 'portal' || $app.querySelector('.drw')) return;
    var typing = /INPUT|TEXTAREA|SELECT/.test(t.tagName);
    if (k === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      var q = document.getElementById('svc-search'); if (q) { e.preventDefault(); q.focus(); } return;
    }
    if ((k === 'ArrowDown' || k === 'ArrowUp') && (t.id === 'svc-search' || (t.closest && t.closest('#dir')))) {
      var ids = [].map.call($app.querySelectorAll('#dir .row'), function (r) { return r.dataset.id; }); if (!ids.length) return;
      e.preventDefault();
      var i = ids.indexOf(hot);
      i = k === 'ArrowDown' ? (i + 1) % ids.length : (i <= 0 ? ids.length - 1 : i - 1);
      hot = ids[i]; placeCursor();
      var row = rowEl(hot);
      if (row) { row.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); if (t.id !== 'svc-search') { var g = row.querySelector('.go'); if (g) g.focus({ preventScroll: true }); } }
      return;
    }
    if (k === 'Enter' && t.id === 'svc-search' && hot) {
      e.preventDefault();
      var rr = rowEl(hot), go = rr && rr.querySelector('.go'); if (go) go.click();
    }
  });
  window.addEventListener('hashchange', function () {
    ui.flash = null; ui.pendingDel = null; ui.pendingUserDel = null; ui.pdel = null; ui.deptEdit = null; ui.deptDel = null; ui.deptErr = ''; ui.deptNew = '';
    render(); window.scrollTo(0, 0);
  });

  /* ---------- 메일의 '인증번호 복사하기' 버튼 → 열려 있는 로그인 화면에 바로 넣기 ----------
     메일 버튼은 /otp/ 페이지를 엽니다. 그 페이지가 같은 브라우저의 이 화면으로 번호를 보내면,
     인증번호를 기다리는 중일 때만 받아서 바로 로그인합니다. 로그인 링크가 아니라서
     메일 보안 검사기가 미리 열어도 인증번호가 쓰이지 않습니다. */
  var OTP_CH = null, OTP_CLAIM = 'n2portal:otp-claim';
  function otpWaiting(code) { return !session && ui.step === 'code' && !ui.busy && /^\d{6,10}$/.test(code) && !!document.getElementById('lg-code'); }
  function useOtp(code) {
    var c = null; try { c = JSON.parse(LOCAL.get(OTP_CLAIM) || 'null'); } catch (e) {}
    if (c && c.code === code && Date.now() - c.t < 15000) return false;   // 다른 탭이 이미 받음
    if (!otpWaiting(code)) return false;
    LOCAL.set(OTP_CLAIM, JSON.stringify({ code: code, t: Date.now() }));
    var inp = document.getElementById('lg-code'); inp.value = code; SUBMIT.verifyCode(inp.form);
    try { if (OTP_CH) OTP_CH.postMessage({ ack: code }); } catch (e) {}
    LOCAL.set('n2portal:otp-ack', JSON.stringify({ code: code, t: Date.now() }));
    return true;
  }
  // 포털 탭이 여러 개 열려 있어도 한 탭만 받도록 브라우저 잠금을 씀(없으면 약간 늦춰 순서를 정함)
  function takeOtp(code) {
    code = String(code || '');
    if (!otpWaiting(code)) return;
    if (navigator.locks && navigator.locks.request) {
      navigator.locks.request('n2portal-otp', { ifAvailable: true }, function (lock) {
        if (!lock || !useOtp(code)) return;
        return new Promise(function (r) { setTimeout(r, 4000); });   // 잠깐 잡고 있어 다른 탭이 못 받게
      }).catch(function () {});
    } else setTimeout(function () { useOtp(code); }, Math.random() * 200);
  }
  try {
    OTP_CH = new BroadcastChannel('n2portal-otp');
    OTP_CH.onmessage = function (e) { var c = e.data && e.data.code; if (c) takeOtp(c); };
  } catch (e) { OTP_CH = null; }
  window.addEventListener('storage', function (e) {   // BroadcastChannel이 없는 옛 브라우저용
    if (OTP_CH || e.key !== 'n2portal:otp' || !e.newValue) return;
    try { var v = JSON.parse(e.newValue); if (v && Date.now() - v.t < 15000) takeOtp(v.code); } catch (x) {}
  });

  boot();
})();
