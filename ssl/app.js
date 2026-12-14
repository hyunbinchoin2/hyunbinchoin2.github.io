/* SSL 인증서 관리 (/ssl/)
   - 포털 로그인(같은 저장소)을 그대로 씁니다. 포털 관리자만 들어옵니다(DB 함수 ssl_me가 확인).
   - 화면 데이터는 DB 함수(ssl_data 등)로만 읽고 씁니다.
   - 인증서 읽기·지금 확인·시험 메일은 서버 함수 ssl-check가 합니다(서울 지역에서 실행).
   - 매일 오전 7시 자동 확인과 알림 메일은 예약 작업(supabase/ssl-schedule.sql)이 부릅니다. */
(function () {
  'use strict';
  var C = window.PORTAL_CONFIG || {};
  var app = document.getElementById('app');
  var LOGO = '../assets/n2soft-logo.png', SSO_KEY = 'n2ssl:sso-at';
  var ROLE = { admin: '관리자', maker: '서비스 담당자', member: '일반 직원' };
  var FN = 'ssl-check', REGION = 'ap-northeast-2';   // 서울 지역에서 실행(국내 서버에 국내 IP로 접속)
  var authStorage = {
    getItem: function (k) { try { var v = sessionStorage.getItem(k); return v !== null ? v : localStorage.getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) { try { if (localStorage.getItem('n2portal:keep') === '1') { localStorage.setItem(k, v); sessionStorage.removeItem(k); } else { sessionStorage.setItem(k, v); localStorage.removeItem(k); } } catch (e) {} },
    removeItem: function (k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} }
  };
  var sb = null, me = null, data = null, ui = { status: 'all', customer: '', q: '' }, drawer = null, busyAll = false;

  /* ───── 작은 도구 ───── */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  var KST = 9 * 3600e3, DAY = 864e5, WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  function kd(ms) { return Math.floor((ms + KST) / DAY); }
  function kdate(ms) { return new Date(ms + KST); }
  function ymd(ms) { var d = kdate(ms); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
  function ymdw(ms) { return ymd(ms) + ' (' + WEEK[kdate(ms).getUTCDay()] + ')'; }
  function hm(ms) { var d = kdate(ms); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); }
  function when(iso) {
    if (!iso) return '-';
    var t = Date.parse(iso), n = Date.now(), dd = kd(n) - kd(t);
    if (dd === 0) return '오늘 ' + hm(t);
    if (dd === 1) return '어제 ' + hm(t);
    var d = kdate(t); return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + hm(t);
  }
  function toast(msg, bad) {
    $$('.s-toast').forEach(function (x) { x.remove(); });
    var t = document.createElement('div'); t.className = 's-toast' + (bad ? ' bad' : ''); t.setAttribute('role', bad ? 'alert' : 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 260); }, bad ? 5200 : 3000);
  }
  var KIND = { single: '단일', wildcard: '와일드카드', multi: '멀티도메인' };
  var TRUST = {
    name: ['이름 불일치', '인증서에 이 도메인이 들어 있지 않아요. 브라우저에서 경고가 떠요. 이 도메인이 포함된 인증서로 바꿔 설치해야 해요.'],
    chain: ['중간 인증서 누락', '서버가 중간 인증서를 같이 보내지 않아요. 일부 PC·휴대폰·앱에서 오류가 나요. 인증서를 설치할 때 중간 인증서(체인)도 함께 넣어 주세요.'],
    untrusted: ['믿을 수 없는 발급 기관', '공인 인증기관이 아닌 곳에서 발급한 인증서(사설 인증서)예요. 일반 사용자 브라우저에서는 경고가 떠요.'],
    self: ['자체 서명', '서버가 스스로 만든 인증서예요. 일반 사용자 브라우저에서는 경고가 떠요.'],
    expired: ['만료된 인증서', '이미 만료된 인증서를 쓰고 있어요. 바로 새 인증서를 설치해야 해요.']
  };
  var STAGE = { '': '', progress: '진행 중', install: '설치 대기' };

  /* ───── 서버 ───── */
  async function rpc(fn, args) {
    var r = await sb.rpc(fn, args || {});
    if (r.error) { var e = new Error(r.error.message || '요청을 처리하지 못했어요.'); e.code = r.error.code; e.status = r.status; throw e; }
    return r.data;
  }
  function setupMissing(e) { return e && (e.code === 'PGRST202' || e.code === '42883' || /function .* does not exist|Could not find the function/i.test(e.message)); }
  async function call(path, body) {
    var res;
    try { res = await sb.functions.invoke(FN + '/' + path, { body: body || {}, region: REGION }); }
    catch (e) { throw new Error('인증서 확인 서버 함수(ssl-check)에 연결하지 못했어요.'); }
    if (!res.error) return res.data;
    var ctx = res.error.context, msg = '';
    if (ctx && typeof ctx.json === 'function') {
      var j = null; try { j = await ctx.json(); } catch (e) {}
      msg = (j && (j.message || j.error)) || '';
      if (ctx.status === 404 && (!msg || (j && j.code === 'NOT_FOUND') || /not found/i.test(msg))) msg = '인증서 확인 서버 함수(ssl-check)가 아직 배포되지 않았어요. 설치 안내(README)의 서버 함수 배포를 해 주세요.';
      if (!msg) msg = '처리하지 못했어요. (' + ctx.status + ')';
    } else msg = /Failed to send|fetch/i.test(String(res.error.message)) ? '인증서 확인 서버 함수(ssl-check)에 연결하지 못했어요. 배포 상태를 확인해 주세요.' : String(res.error.message || '처리하지 못했어요.');
    throw new Error(msg);
  }

  /* ───── 상태 계산 ───── */
  function stat(d) {
    var now = Date.now();
    if (!d.expires_at) return d.checked_at ? { key: 'fail', label: '확인 실패', rank: 1 } : { key: 'new', label: '확인 전', rank: 0 };
    var exp = Date.parse(d.expires_at), days = kd(exp) - kd(now);
    if (exp <= now) return { key: 'expired', label: '만료됨', days: days, exp: exp, rank: 2 };
    if (days <= 7) return { key: 'd7', label: days === 0 ? '오늘 만료' : '7일 이내', days: days, exp: exp, rank: 3 };
    if (days <= 30) return { key: 'd30', label: '30일 이내', days: days, exp: exp, rank: 4 };
    if (days <= 60) return { key: 'd60', label: '60일 이내', days: days, exp: exp, rank: 5 };
    return { key: 'ok', label: '정상', days: days, exp: exp, rank: 6 };
  }
  // 교체 누락: 같은 인증서(일련번호)를 쓰던 다른 도메인이 새 인증서로 연장됐는데 이 도메인은 아직 옛 인증서
  function stale(d) {
    if (!d.serial || !d.expires_at) return false;
    var exp = Date.parse(d.expires_at);
    return data.renewals.some(function (r) { return r.old_serial === d.serial && r.domain_id !== d.id && Date.parse(r.new_expires) > exp; });
  }
  function flags(d) {
    var f = [];
    if (d.trust && TRUST[d.trust] && d.trust !== 'expired') f.push({ key: d.trust, text: TRUST[d.trust][0] });
    if (d.check_ok === false) f.push({ key: 'fail', text: d.fail_streak >= 2 ? '접속 실패 ' + d.fail_streak + '일째' : '마지막 확인 실패' });
    if (stale(d)) f.push({ key: 'stale', text: '교체 누락' });
    return f;
  }
  function problem(d) { return flags(d).length > 0; }
  function dayText(s) {
    if (s.days == null) return '–';
    if (s.key === 'expired') return '+' + Math.max(0, -s.days);
    return 'D-' + s.days;
  }
  function sameCert(d) { return d.serial ? data.domains.filter(function (x) { return x.id !== d.id && x.serial === d.serial; }) : []; }

  /* ───── 틀(포털과 같은 머리글) ───── */
  function shell(body) {
    return '<header class="top"><div class="wrap top-in">' +
      '<a class="brand" href="../#portal" aria-label="엔투소프트 통합 포털"><img src="' + LOGO + '" alt="N2SOFT"><i aria-hidden="true"></i><span>통합 포털</span></a>' +
      '<nav class="nav" aria-label="주요 메뉴"><a href="../#portal">서비스</a><a href="../#pick">N2 픽</a><a href="../games/"><span><span class="nv-l">미니</span>게임</span></a>' +
        '<a href="../#admin"><span>관리<span class="nv-l"> 콘솔</span></span></a></nav>' +
      (me ? '<div class="me"><button class="av" type="button" id="s-av" aria-expanded="false" aria-controls="s-menu" aria-label="내 계정: ' + esc(me.name) + '">' + esc(me.name.charAt(0)) + '</button>' +
        '<div class="menu" id="s-menu" hidden><div class="m-who"><b>' + esc(me.name) + '</b><span>' + esc(me.email) + '</span><span class="m-tags"><em>' + esc(me.dept) + '</em><em>' + (ROLE[me.role] || '') + '</em></span></div>' +
        '<button class="m-out" type="button" id="s-out">로그아웃</button></div></div>' : '') +
      '</div></header><main id="main" class="smain">' + body + '</main><footer class="foot"><div class="wrap">© N2SOFT</div></footer>';
  }
  function bindShell() {
    var av = $('#s-av'), mn = $('#s-menu');
    if (av) av.addEventListener('click', function (e) { e.stopPropagation(); var open = mn.hidden; mn.hidden = !open; av.setAttribute('aria-expanded', String(open)); });
    var out = $('#s-out');
    if (out) out.addEventListener('click', async function () { try { await sb.auth.signOut(); } catch (e) {} location.href = '../'; });
  }
  document.addEventListener('click', function (e) { var mn = $('#s-menu'); if (mn && !mn.hidden && !e.target.closest('.me')) { mn.hidden = true; var av = $('#s-av'); if (av) av.setAttribute('aria-expanded', 'false'); } });
  function fatal(title, msg, link) {
    app.innerHTML = shell('<div class="wrap s-fatal"><h1>' + esc(title) + '</h1><p class="lead">' + esc(msg) + '</p>' +
      (link ? '<p style="margin-top:20px"><a class="btn btn-o" href="' + esc(link[1]) + '">' + esc(link[0]) + '</a></p>' : '') + '</div>');
    bindShell();
  }

  /* ───── 첫 화면 ───── */
  function counts() {
    var c = { all: 0, expired: 0, d7: 0, d30: 0, d60: 0, ok: 0, problem: 0, renew: 0 };
    data.domains.forEach(function (d) {
      var s = stat(d); c.all++; if (c[s.key] != null) c[s.key]++;
      if (problem(d) || s.key === 'fail' || s.key === 'new') c.problem++;
      if (d.renew_stage) c.renew++;
    });
    return c;
  }
  var CHIPS = [['all', '전체'], ['expired', '만료됨'], ['d7', '7일 이내'], ['d30', '30일 이내'], ['d60', '60일 이내'], ['ok', '정상'], ['problem', '확인 필요'], ['renew', '연장 중']];
  function visible() {
    var q = ui.q.trim().toLowerCase();
    return data.domains.filter(function (d) {
      var s = stat(d);
      if (ui.customer && d.customer_id !== ui.customer) return false;
      if (q && d.host.indexOf(q) < 0 && String(d.customer).toLowerCase().indexOf(q) < 0 && String(d.memo || '').toLowerCase().indexOf(q) < 0) return false;
      if (ui.status === 'all') return true;
      if (ui.status === 'problem') return problem(d) || s.key === 'fail' || s.key === 'new';
      if (ui.status === 'renew') return !!d.renew_stage;
      return s.key === ui.status;
    }).sort(function (a, b) {
      var sa = stat(a), sb2 = stat(b);
      if (sa.exp && sb2.exp) return sa.exp - sb2.exp || a.host.localeCompare(b.host);
      if (sa.exp || sb2.exp) return sa.exp ? -1 : 1;   // 만료일을 모르는 것(확인 전·실패)은 뒤로
      return sa.rank - sb2.rank || a.host.localeCompare(b.host);
    });
  }
  function lastCheck() {
    var t = 0; data.domains.forEach(function (d) { if (d.checked_at) t = Math.max(t, Date.parse(d.checked_at)); });
    return t ? when(new Date(t).toISOString()) : '아직 없음';
  }
  function page() {
    var c = counts();
    var head = '<div class="s-head"><div><h1>SSL 인증서</h1><p class="lead">도메인 ' + c.all + '개 · 매일 오전 7시 자동 확인 · 마지막 확인 ' + esc(lastCheck()) + '</p></div>' +
      '<div class="s-acts"><button class="btn btn-t" type="button" data-act="settings">설정·기록</button>' +
      '<button class="btn btn-o" type="button" data-act="checkAll"' + (busyAll || !c.all ? ' disabled' : '') + '>' + (busyAll ? '<span class="spin" aria-hidden="true"></span>확인하는 중…' : '모두 지금 확인') + '</button>' +
      '<button class="btn btn-p" type="button" data-act="add">도메인 등록</button></div></div>';
    if (!c.all) {
      return head + '<section class="s-empty"><h2>첫 도메인을 등록해 주세요</h2><p>도메인과 고객사만 넣으면 만료일, 발급 기관, 종류는 자동으로 읽어 와요. 그다음부터 매일 아침 확인하고, 만료 60일 전부터 메일로 알려 드려요.</p>' +
        '<button class="btn btn-p" type="button" data-act="add">도메인 등록</button></section>';
    }
    var cust = '<select class="in s-sel" id="s-cust" aria-label="고객사"><option value="">고객사 전체</option>' + data.customers.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (ui.customer === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select>';
    return head + runway() +
      '<div class="s-bar"><div class="s-chips" role="group" aria-label="상태로 거르기">' + CHIPS.map(function (k) {
        var n = c[k[0]]; if (!n && k[0] !== 'all' && ui.status !== k[0]) return '';
        return '<button type="button" class="s-chip s-' + k[0] + '" data-act="filter" data-v="' + k[0] + '" aria-pressed="' + (ui.status === k[0]) + '">' + k[1] + ' <b>' + n + '</b></button>';
      }).join('') + '</div>' +
      '<div class="s-tools">' + cust + '<input class="in s-q" id="s-q" type="search" placeholder="도메인·고객사 검색" aria-label="도메인·고객사 검색" value="' + esc(ui.q) + '">' +
      '<button class="btn btn-t btn-sm" type="button" data-act="csv">엑셀로 내려받기</button></div></div>' +
      '<div id="s-list">' + listHtml() + '</div>';
  }
  /* 연장 활주로: 앞으로 90일 안에 만료되는 인증서를 날짜 위치에 표시 */
  function runway() {
    var now = Date.now(), items = [], expired = [], later = 0;
    data.domains.forEach(function (d) {
      var s = stat(d);
      if (s.key === 'expired') expired.push(d);
      else if (s.days != null && s.days <= 90) items.push({ d: d, s: s });
      else if (s.days != null) later++;
    });
    items.sort(function (a, b) { return a.s.exp - b.s.exp; });
    var marks = [0, 7, 30, 60, 90].map(function (n) { return '<span class="rw-t t' + n + '" style="left:' + (n / 90 * 100) + '%"><i></i>' + (n === 0 ? '오늘' : n + '일') + '</span>'; }).join('');
    var pins = items.map(function (it, i) {
      var x = Math.max(0, Math.min(100, it.s.days / 90 * 100));
      return '<button type="button" class="rw-p rw-' + it.s.key + '" data-act="open" data-id="' + esc(it.d.id) + '" style="left:' + x + '%" data-x="' + x + '" aria-label="' + esc(it.d.host + ', ' + (it.s.days === 0 ? '오늘 만료' : it.s.days + '일 남음')) + '">' +
        '<i aria-hidden="true"></i><span>' + esc(it.d.host) + '<b>' + (it.s.days === 0 ? '오늘' : 'D-' + it.s.days) + '</b></span></button>';
    }).join('');
    return '<section class="rw" aria-label="앞으로 90일 만료 일정"><div class="rw-h"><h2>만료 일정</h2><p>앞으로 90일 안에 만료되는 인증서예요. 눌러서 자세히 볼 수 있어요.</p></div>' +
      '<div class="rw-body">' +
        (expired.length ? '<div class="rw-x"><span class="rw-xl">만료됨</span>' + expired.map(function (d) {
          return '<button type="button" class="rw-xp" data-act="open" data-id="' + esc(d.id) + '">' + esc(d.host) + '</button>'; }).join('') + '</div>' : '') +
        '<div class="rw-track"><div class="rw-zones" aria-hidden="true"><span class="z7"></span><span class="z30"></span><span class="z60"></span><span class="z90"></span></div>' + marks +
          '<div class="rw-pins" id="rw-pins">' + (pins || '<p class="rw-none">90일 안에 만료되는 인증서가 없어요.</p>') + '</div></div>' +
        (later ? '<button type="button" class="rw-later" data-act="filter" data-v="ok">90일 넘게 남음<b>' + later + '개</b></button>' : '') +
      '</div></section>';
  }
  // 이름표 배치: 오른쪽(늦게 만료) 핀부터 위 줄에 놓고, 왼쪽 핀은 필요한 만큼 아래 줄로.
  // 이름표끼리 겹치지 않고, 세로선이 다른 이름표를 지나지 않게 합니다(같은 날짜끼리는 예외).
  function layoutPins() {
    var box = $('#rw-pins'); if (!box) return;
    var w = box.clientWidth || 1, placed = [], depth = 0;
    $$('.rw-p', box).reverse().forEach(function (p) {
      var x = parseFloat(p.dataset.x) / 100 * w, span = p.querySelector('span'), lw = span.offsetWidth;
      var left = Math.min(Math.max(0, x - 6), Math.max(0, w - lw)), right = left + lw + 8;
      function free(lane, strict) {
        return placed.every(function (q) {
          if (q.lane === lane && q.left < right && left < q.right) return false;               // 같은 줄 겹침
          if (!strict) return true;
          if (q.lane < lane && x >= q.left - 2 && x <= q.right) return false;                  // 내 선이 위 이름표를 지남
          if (q.lane > lane && q.x >= left - 2 && q.x <= right) return false;                  // 아래로 가는 선이 내 이름표를 지남
          return true;
        });
      }
      var lane = 0; while (lane < 20 && !free(lane, true)) lane++;
      if (lane >= 20) { lane = 0; while (!free(lane, false)) lane++; }
      placed.push({ x: x, left: left, right: right, lane: lane }); depth = Math.max(depth, lane + 1);
      span.style.left = (left - x) + 'px'; p.style.setProperty('--lane', lane);
    });
    box.style.height = (Math.max(1, depth) * 34 + 14) + 'px';
  }
  function listHtml() {
    var rows = visible();
    if (!rows.length) return '<p class="s-none">조건에 맞는 도메인이 없어요.</p>';
    return '<table class="s-tbl"><thead><tr><th scope="col">남은 날</th><th scope="col">도메인</th><th scope="col">발급 기관 · 종류</th><th scope="col">만료일</th><th scope="col">연장</th><th scope="col">마지막 확인</th></tr></thead><tbody>' +
      rows.map(function (d) {
        var s = stat(d), f = flags(d);
        return '<tr class="s-row s-' + s.key + '" data-act="open" data-id="' + esc(d.id) + '" tabindex="0">' +
          '<td class="c-day"><b>' + dayText(s) + '</b><span>' + esc(s.label) + '</span></td>' +
          '<td class="c-host"><b>' + esc(d.host) + '</b><span>' + esc(d.customer) + (d.customer_kind === 'own' ? ' · 자사' : '') + '</span>' +
            (f.length ? '<span class="tags">' + f.map(function (x) { return '<em class="t-' + x.key + '">' + esc(x.text) + '</em>'; }).join('') + '</span>' : '') + '</td>' +
          '<td class="c-iss">' + (d.issuer ? esc(d.issuer.split(' — ')[0]) + '<span>' + esc(KIND[d.cert_kind] || '') + '</span>' : '<span>–</span>') + '</td>' +
          '<td class="c-exp">' + (s.exp ? esc(ymd(s.exp)) : '–') + '</td>' +
          '<td class="c-ren">' + (d.renew_stage ? '<em class="st st-' + d.renew_stage + '">' + STAGE[d.renew_stage] + '</em>' : (s.key === 'd60' || s.key === 'd30' || s.key === 'd7' || s.key === 'expired') ? '<em class="st st-need">연장 필요</em>' : '') + '</td>' +
          '<td class="c-chk">' + esc(when(d.checked_at)) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function render() {
    var keepQ = document.activeElement && document.activeElement.id === 's-q';
    app.innerHTML = shell('<div class="wrap">' + page() + '</div>');
    bindShell();
    var q = $('#s-q'); if (q) { q.addEventListener('input', function () { ui.q = q.value; $('#s-list').innerHTML = listHtml(); }); if (keepQ) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
    var cs = $('#s-cust'); if (cs) cs.addEventListener('change', function () { ui.customer = cs.value; $('#s-list').innerHTML = listHtml(); });
    layoutPins();
  }
  async function reload() {
    data = await rpc('ssl_data');
    render();
    if (drawer && drawer.kind === 'detail') openDetail(drawer.id, true);
  }

  /* ───── 서랍(포털 관리 콘솔과 같은 모양) ───── */
  function openDrawer(kind, title, body, foot, id) {
    closeDrawer(true);
    var el = document.createElement('div'); el.className = 'drw'; el.id = 's-drw';
    el.innerHTML = '<div class="scrim" data-act="close"></div><section class="drawer" role="dialog" aria-modal="true" aria-labelledby="s-dr-t">' +
      '<div class="dr-h"><h2 id="s-dr-t">' + title + '</h2><button class="x" type="button" data-act="close" aria-label="닫기"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
      '<div class="dr-b">' + body + '</div>' + (foot ? '<div class="dr-f">' + foot + '</div>' : '') + '</section>';
    document.body.appendChild(el); document.body.classList.add('lock');
    drawer = { kind: kind, id: id, el: el, back: drawer && drawer.back || document.activeElement };
    var first = el.querySelector('[autofocus]') || el.querySelector('.x'); if (first) first.focus();
    return el;
  }
  function closeDrawer(instant) {
    var d = $('#s-drw'); if (!d) return;
    var back = drawer && drawer.back; drawer = null;
    document.body.classList.remove('lock');
    if (instant) { d.remove(); return; }
    d.classList.add('closing'); setTimeout(function () { d.remove(); }, 220);
    if (back && back.focus && document.contains(back)) back.focus();
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $('#s-drw')) { closeDrawer(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr.s-row')) { e.preventDefault(); openDetail(e.target.dataset.id); }
    if (e.key === 'Tab' && $('#s-drw')) {   // 서랍 안에서만 이동
      var f = $$('#s-drw button:not([disabled]), #s-drw input, #s-drw select, #s-drw textarea, #s-drw a[href]').filter(function (x) { return x.offsetParent !== null; });
      if (!f.length) return; var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });

  /* ───── 상세 ───── */
  function byId(id) { for (var i = 0; i < data.domains.length; i++) if (data.domains[i].id === id) return data.domains[i]; return null; }
  function openDetail(id, still) {
    var d = byId(id); if (!d) { closeDrawer(true); return; }
    var s = stat(d), f = flags(d), same = sameCert(d), rens = data.renewals.filter(function (r) { return r.domain_id === d.id; });
    var need = !d.renew_stage && (s.key === 'd60' || s.key === 'd30' || s.key === 'd7' || s.key === 'expired');
    var stepAt = d.renew_stage === 'progress' ? 1 : d.renew_stage === 'install' ? 2 : need ? 0 : -1;
    var steps = ['연장 필요', '진행 중', '설치 대기', '완료'].map(function (t, i) {
      return '<li class="' + (i < stepAt ? 'done' : i === stepAt ? 'now' : '') + '"><i aria-hidden="true"></i>' + t + (i === stepAt ? '<span class="sr"> (지금 단계)</span>' : '') + '</li>'; }).join('');
    var renewBtns = d.renew_stage === 'progress' ? '<button class="btn btn-dark btn-sm" type="button" data-act="stage" data-v="install">설치 대기로</button><button class="btn btn-t btn-sm" type="button" data-act="stage" data-v="">연장 취소</button>'
      : d.renew_stage === 'install' ? '<button class="btn btn-t btn-sm" type="button" data-act="stage" data-v="progress">진행 중으로 되돌리기</button><button class="btn btn-t btn-sm" type="button" data-act="stage" data-v="">연장 취소</button>'
      : '<button class="btn btn-dark btn-sm" type="button" data-act="stage" data-v="progress">연장 시작</button>';
    var body =
      '<div class="d-top s-' + s.key + '"><div class="d-day"><b>' + dayText(s) + '</b><span>' + esc(s.label) + '</span></div>' +
        '<div><p class="d-exp">' + (s.exp ? esc(ymdw(s.exp)) + ' 만료' : d.checked_at ? '인증서를 읽지 못했어요' : '아직 확인 전이에요') + '</p>' +
        '<p class="d-cust">' + esc(d.customer) + (d.customer_kind === 'own' ? ' · 자사' : '') + '</p></div></div>' +
      (f.length || d.check_error ? '<div class="d-warn">' + f.map(function (x) {
          var why = TRUST[x.key] ? TRUST[x.key][1] : x.key === 'stale' ? '같은 인증서를 쓰던 다른 도메인은 새 인증서로 바뀌었는데, 이 도메인은 아직 이전 인증서예요. 이 서버에도 새 인증서를 설치해 주세요.'
            : x.key === 'fail' ? '서버에 접속하지 못했어요: ' + (d.check_error || '') + (d.expires_at ? ' 만료일은 마지막으로 읽은 값이에요.' : '') : '';
          return '<p><b>' + esc(x.text) + '</b>' + esc(why) + '</p>';
        }).join('') + '</div>' : '') +
      '<section class="d-sec"><h3>연장</h3><ol class="d-steps">' + steps + '</ol>' +
        '<div class="d-renew"><label class="sr" for="d-note">연장 메모</label><textarea class="in d-note" id="d-note" rows="2" maxlength="2000" placeholder="구매·발급 요청 내용, 설치 일정 등">' + esc(d.renew_note || '') + '</textarea>' +
        '<div class="d-rb">' + renewBtns + '<button class="btn btn-t btn-sm" type="button" data-act="saveNote">메모 저장</button></div>' +
        '<p class="hint">새 인증서가 설치되면 자동 확인이 알아채고 완료로 바꿔요. 바로 보려면 \'지금 확인\'을 누르세요.' + (d.renew_updated_at ? ' 마지막 변경: ' + esc(when(d.renew_updated_at)) + (d.renew_by ? ' · ' + esc(d.renew_by) : '') : '') + '</p></div></section>' +
      '<section class="d-sec"><h3>인증서 정보</h3>' + (d.serial ? '<dl class="d-dl">' +
        '<dt>발급 기관</dt><dd>' + esc(d.issuer || '') + '</dd>' +
        '<dt>종류</dt><dd>' + esc(KIND[d.cert_kind] || '-') + (d.trust === 'ok' ? ' · 공인 인증서' : d.trust === 'self' || d.trust === 'untrusted' ? ' · 사설 인증서' : '') + '</dd>' +
        '<dt>들어 있는 도메인</dt><dd class="d-sans">' + (d.sans || []).map(function (x) { return '<code>' + esc(x) + '</code>'; }).join('') + '</dd>' +
        '<dt>발급일</dt><dd>' + (d.issued_at ? esc(ymd(Date.parse(d.issued_at))) : '-') + '</dd>' +
        '<dt>만료일</dt><dd>' + (s.exp ? esc(ymdw(s.exp)) + ' ' + esc(hm(s.exp)) : '-') + '</dd>' +
        '<dt>일련번호</dt><dd class="mono">' + esc(d.serial) + '</dd>' +
        '<dt>지문(SHA-256)</dt><dd class="mono">' + esc(d.fingerprint || '') + '</dd>' +
        '<dt>마지막 확인</dt><dd>' + esc(when(d.checked_at)) + (d.check_ok === false ? ' · 실패' : '') + '</dd></dl>'
        : '<p class="hint">아직 읽은 인증서가 없어요. \'지금 확인\'을 눌러 보세요.</p>') + '</section>' +
      (same.length ? '<section class="d-sec"><h3>같은 인증서를 쓰는 도메인</h3><ul class="d-same">' + same.map(function (x) {
        return '<li><button type="button" class="btn-t" data-act="open" data-id="' + esc(x.id) + '">' + esc(x.host) + '</button><span>' + esc(x.customer) + '</span></li>'; }).join('') + '</ul>' +
        '<p class="hint">연장할 때 이 도메인들에도 새 인증서를 설치해야 해요.</p></section>' : '') +
      '<section class="d-sec"><h3>연장 이력</h3>' + (rens.length ? '<ul class="d-hist">' + rens.map(function (r) {
        return '<li><b>' + esc(ymd(Date.parse(r.detected_at))) + '</b><span>만료일 ' + (r.old_expires ? esc(ymd(Date.parse(r.old_expires))) : '-') + ' → ' + esc(ymd(Date.parse(r.new_expires))) + (r.handled_by ? ' · ' + esc(r.handled_by) : '') + '</span>' +
          (r.note ? '<span class="n2">' + esc(r.note) + '</span>' : '') + '</li>'; }).join('') + '</ul>' : '<p class="hint">아직 없어요. 새 인증서가 확인되면 자동으로 남아요.</p>') + '</section>' +
      (d.memo ? '<section class="d-sec"><h3>메모</h3><p class="d-memo">' + esc(d.memo) + '</p></section>' : '') +
      '<section class="d-sec"><h3>최근 확인 기록</h3><div id="d-checks"><p class="hint">불러오는 중…</p></div></section>';
    var foot = '<button class="btn btn-t" type="button" data-act="del">삭제</button><span class="grow"></span>' +
      '<button class="btn btn-o" type="button" data-act="edit">수정</button><button class="btn btn-dark" type="button" data-act="checkOne">지금 확인</button>';
    var el = openDrawer('detail', esc(d.host), body, foot, d.id);
    if (still) el.classList.add('still');
    rpc('ssl_checks_of', { p_id: d.id }).then(function (rows) {
      var box = $('#d-checks'); if (!box) return;
      box.innerHTML = rows.length ? '<ul class="d-checks">' + rows.map(function (k) {
        var t = k.ok ? (k.trust && TRUST[k.trust] ? TRUST[k.trust][0] : '정상') : '실패';
        return '<li class="' + (k.ok && (!k.trust || k.trust === 'ok') ? '' : 'bad') + '"><b>' + esc(when(k.checked_at)) + '</b><span>' + esc(t) + (k.ok && k.expires_at ? ' · 만료 ' + esc(ymd(Date.parse(k.expires_at))) : '') +
          (!k.ok && k.error ? ' · ' + esc(k.error) : '') + '</span><em>' + (k.via === 'manual' ? '지금 확인' : '매일') + '</em></li>'; }).join('') + '</ul>' : '<p class="hint">아직 확인 기록이 없어요.</p>';
    }, function () { var box = $('#d-checks'); if (box) box.innerHTML = '<p class="err">기록을 불러오지 못했어요.</p>'; });
  }

  /* ───── 등록·수정 ───── */
  function openForm(id) {
    var d = id ? byId(id) : null;
    var opts = data.customers.map(function (c) { return '<option value="' + esc(c.id) + '"' + (d && d.customer_id === c.id ? ' selected' : '') + '>' + esc(c.name) + (c.kind === 'own' ? ' (자사)' : '') + '</option>'; }).join('');
    var body =
      '<div class="field"><label for="f-host">도메인</label><div class="row-in"><input class="in" id="f-host" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url" placeholder="www.example.co.kr" value="' + esc(d ? d.host : '') + '"' + (d ? '' : ' autofocus') + '>' +
        '<button class="btn btn-o" type="button" data-act="preview">읽어 오기</button></div><span class="hint">https:// 나 주소 뒤쪽은 넣어도 알아서 뗍니다. 포트는 443으로 확인해요.</span><p class="err" id="f-host-e" hidden></p></div>' +
      '<div id="f-prev"></div>' +
      '<div class="field"><label for="f-cust">고객사</label><select class="in" id="f-cust"><option value="">고르세요</option>' + opts + '<option value="__new">+ 새 고객사 추가</option></select><p class="err" id="f-cust-e" hidden></p></div>' +
      '<div class="f-new" id="f-new" hidden><div class="field"><label for="f-cname">새 고객사 이름</label><input class="in" id="f-cname" maxlength="60" placeholder="예: ○○저축은행"></div>' +
        '<fieldset class="field f-kind"><legend>구분</legend><label><input type="radio" name="f-kind" value="client" checked> 고객사</label><label><input type="radio" name="f-kind" value="own"> 자사</label></fieldset></div>' +
      '<div class="field"><label for="f-memo">메모 <span class="n">(선택)</span></label><textarea class="in" id="f-memo" rows="3" maxlength="2000" placeholder="예: 인터넷뱅킹, 와일드카드를 L4에도 설치">' + esc(d ? d.memo : '') + '</textarea></div>';
    var foot = '<button class="btn btn-t" type="button" data-act="close">취소</button><button class="btn btn-p" type="button" data-act="save"' + (d ? ' data-id="' + esc(d.id) + '"' : '') + '>' + (d ? '저장' : '등록하고 확인') + '</button>';
    var el = openDrawer('form', d ? '도메인 수정' : '도메인 등록', body, foot, id);
    var sel = $('#f-cust', el);
    sel.addEventListener('change', function () { $('#f-new').hidden = sel.value !== '__new'; if (sel.value === '__new') $('#f-cname').focus(); $('#f-cust-e').hidden = true; });
    $('#f-host', el).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); preview(); } });
    $('#f-host', el).addEventListener('input', function () { $('#f-host-e').hidden = true; $('#f-host').removeAttribute('aria-invalid'); });
    if (!data.customers.length) { sel.value = '__new'; $('#f-new').hidden = false; }
  }
  function fieldErr(id, msg) { var e = $('#' + id + '-e'), i = $('#' + id); if (e) { e.textContent = msg; e.hidden = false; } if (i) { i.setAttribute('aria-invalid', 'true'); i.focus(); } }
  async function preview() {
    var host = $('#f-host').value.trim(), box = $('#f-prev'), btn = $('[data-act=preview]');
    if (!host) return fieldErr('f-host', '도메인을 넣어 주세요.');
    btn.disabled = true; btn.innerHTML = '<span class="spin" aria-hidden="true"></span>읽는 중';
    box.innerHTML = '';
    try {
      var r = await call('preview', { host: host });
      if (!r.ok) { box.innerHTML = '<div class="f-pv bad" role="status"><b>인증서를 읽지 못했어요</b><span>' + esc(r.error) + '</span><span class="hint">그래도 등록할 수 있어요. 매일 다시 확인해요.</span></div>'; }
      else {
        var c = r.cert, exp = Date.parse(c.notAfter), days = r.daysLeft;
        $('#f-host').value = r.host;
        box.innerHTML = '<div class="f-pv" role="status"><b>' + esc(r.host) + '</b>' +
          '<dl><dt>만료일</dt><dd>' + esc(ymdw(exp)) + ' · ' + (exp <= Date.now() ? '만료됨' : days === 0 ? '오늘 만료' : days + '일 남음') + '</dd>' +
          '<dt>발급 기관</dt><dd>' + esc(c.issuer) + (c.issuerCn && c.issuerCn !== c.issuer ? ' · ' + esc(c.issuerCn) : '') + '</dd>' +
          '<dt>종류</dt><dd>' + esc(KIND[c.kind] || '') + '</dd>' +
          '<dt>들어 있는 도메인</dt><dd>' + c.sans.map(esc).join(', ') + '</dd></dl>' +
          (r.trust !== 'ok' && TRUST[r.trust] ? '<p class="f-pw"><b>' + esc(TRUST[r.trust][0]) + '</b> ' + esc(TRUST[r.trust][1]) + '</p>' : '') + '</div>';
      }
    } catch (e) { box.innerHTML = '<p class="err" role="alert">' + esc(e.message) + '</p>'; }
    finally { btn.disabled = false; btn.textContent = '읽어 오기'; }
  }
  async function save(btn) {
    var id = btn.dataset.id || null, host = $('#f-host').value.trim(), cust = $('#f-cust').value, memo = $('#f-memo').value;
    if (!host) return fieldErr('f-host', '도메인을 넣어 주세요.');
    if (!cust) return fieldErr('f-cust', '고객사를 골라 주세요.');
    btn.disabled = true; var label = btn.textContent; btn.innerHTML = '<span class="spin" aria-hidden="true"></span>저장하는 중';
    try {
      if (cust === '__new') {
        var nm = $('#f-cname').value.trim(); if (!nm) { btn.disabled = false; btn.textContent = label; return fieldErr('f-cname', '새 고객사 이름을 넣어 주세요.'); }
        var kind = ($('input[name=f-kind]:checked') || {}).value || 'client';
        cust = await rpc('ssl_customer_save', { p_id: null, p_name: nm, p_kind: kind });
      }
      var newId = await rpc('ssl_domain_save', { p_id: id, p_customer: cust, p_host: host, p_memo: memo });
      var hostChanged = id && byId(id) && byId(id).host !== host.toLowerCase();
      if (!id || hostChanged) { btn.innerHTML = '<span class="spin" aria-hidden="true"></span>인증서 확인 중'; try { await call('check', { id: newId }); } catch (e) { toast('저장했어요. 인증서 확인은 실패했어요: ' + e.message, true); } }
      data = await rpc('ssl_data'); render();
      toast(id ? '저장했어요.' : '등록했어요.');
      openDetail(newId);
    } catch (e) {
      btn.disabled = false; btn.textContent = label;
      if (/도메인/.test(e.message)) fieldErr('f-host', e.message); else if (/고객사/.test(e.message)) fieldErr($('#f-cust').value === '__new' ? 'f-cname' : 'f-cust', e.message); else toast(e.message, true);
    }
  }

  /* ───── 설정·기록 ───── */
  function openSettings(still) {
    var body =
      '<section class="d-sec"><h3>알림 메일</h3><p class="d-p">매일 오전 7시에 모든 도메인을 확인하고, 만료 60·30·14·7·3·1일 전과 당일, 만료된 뒤에는 매일, 접속이 이틀 연속 실패할 때 메일을 보내요. 월요일에는 60일 안에 만료되는 목록을 정리해 보내요.</p>' +
        '<p class="d-p">받는 사람은 포털 관리자 전원이에요(서버 설정 SSL_ALERT_TO로 바꿀 수 있어요). 보내는 계정은 C1 리포트와 같아요.</p>' +
        '<button class="btn btn-o btn-sm" type="button" data-act="testMail">나에게 시험 메일 보내기</button>' +
        '<h4>최근 보낸 메일</h4>' + (data.mail.length ? '<ul class="d-checks">' + data.mail.map(function (m) {
          return '<li class="' + (m.ok ? '' : 'bad') + '"><b>' + esc(when(m.sent_at)) + '</b><span>' + esc(m.kind === 'daily' ? '매일 알림' : m.kind === 'weekly' ? '주간 요약' : '시험') + (m.ok ? ' · ' + m.recipients + '명' : ' · 실패') + (m.detail ? ' · ' + esc(m.detail) : '') + '</span></li>'; }).join('') + '</ul>' : '<p class="hint">아직 보낸 메일이 없어요.</p>') + '</section>' +
      '<section class="d-sec"><h3>고객사</h3>' + (data.customers.length ? '<ul class="d-cust-l">' + data.customers.map(function (c) {
          return '<li><div><b>' + esc(c.name) + '</b><span>' + (c.kind === 'own' ? '자사' : '고객사') + ' · 도메인 ' + c.domains + '개</span></div>' +
            '<button class="btn btn-t btn-sm" type="button" data-act="custEdit" data-id="' + esc(c.id) + '">이름 바꾸기</button>' +
            (c.domains ? '' : '<button class="btn btn-t btn-sm" type="button" data-act="custDel" data-id="' + esc(c.id) + '">삭제</button>') + '</li>'; }).join('') + '</ul>' : '<p class="hint">도메인을 등록할 때 고객사를 함께 만들어요.</p>') + '</section>' +
      '<section class="d-sec"><h3>변경 기록</h3>' + (data.audit.length ? '<ul class="d-checks">' + data.audit.map(function (a) {
          return '<li><b>' + esc(when(a.at)) + '</b><span>' + esc(a.actor) + ' · ' + esc(a.target) + ' ' + esc(a.action) + '</span></li>'; }).join('') + '</ul>' : '<p class="hint">아직 없어요.</p>') + '</section>';
    var el = openDrawer('settings', '설정·기록', body, '', null);
    if (still) el.classList.add('still');
  }

  /* ───── 동작 ───── */
  async function act(name, el) {
    var d = drawer && drawer.kind === 'detail' ? byId(drawer.id) : null;
    if (name === 'close') return closeDrawer();
    if (name === 'filter') { ui.status = el.dataset.v; render(); var l = $('#s-list'); if (l && el.classList.contains('rw-later')) l.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (name === 'open') return openDetail(el.dataset.id);
    if (name === 'add') return openForm(null);
    if (name === 'edit' && d) return openForm(d.id);
    if (name === 'settings') return openSettings();
    if (name === 'preview') return preview();
    if (name === 'save') return save(el);
    if (name === 'csv') return csv();
    if (name === 'checkAll') {
      busyAll = true; render();
      try { var r = await call('check-all'); toast(r.checked + '개를 확인했어요' + (r.failed ? ', ' + r.failed + '개는 접속하지 못했어요' : '') + (r.renewed ? ', 새 인증서 ' + r.renewed + '개를 찾았어요' : '') + '.'); }
      catch (e) { toast(e.message, true); }
      busyAll = false; return reload();
    }
    if (name === 'checkOne' && d) {
      el.disabled = true; el.innerHTML = '<span class="spin" aria-hidden="true"></span>확인하는 중';
      try { var c = await call('check', { id: d.id }); toast(c.ok ? (c.renewed ? '새 인증서를 확인했어요. 연장을 완료로 바꿨어요.' : '확인했어요.') : '접속하지 못했어요: ' + c.error, !c.ok); }
      catch (e) { toast(e.message, true); }
      return reload();
    }
    if (name === 'stage' && d) {
      try { await rpc('ssl_renew_set', { p_id: d.id, p_stage: el.dataset.v, p_note: $('#d-note').value }); toast(el.dataset.v ? '연장 단계를 ' + STAGE[el.dataset.v] + '(으)로 바꿨어요.' : '연장을 취소했어요.'); }
      catch (e) { toast(e.message, true); }
      return reload();
    }
    if (name === 'saveNote' && d) {
      try { await rpc('ssl_renew_set', { p_id: d.id, p_stage: d.renew_stage, p_note: $('#d-note').value }); toast('메모를 저장했어요.'); } catch (e) { toast(e.message, true); }
      return reload();
    }
    if (name === 'del' && d) {
      if (!confirm(d.host + ' 도메인을 지울까요? 확인 기록과 연장 이력도 함께 지워져요.')) return;
      try { await rpc('ssl_domain_delete', { p_id: d.id }); closeDrawer(); toast('지웠어요.'); } catch (e) { toast(e.message, true); }
      return reload();
    }
    if (name === 'testMail') {
      el.disabled = true; el.innerHTML = '<span class="spin" aria-hidden="true"></span>보내는 중';
      try { var t = await call('test-mail'); toast(t.sent.join(', ') + '(으)로 시험 메일을 보냈어요.'); } catch (e) { toast(e.message, true); }
      data = await rpc('ssl_data'); render(); return openSettings(true);
    }
    if (name === 'custEdit') {
      var c0 = data.customers.filter(function (x) { return x.id === el.dataset.id; })[0]; if (!c0) return;
      var nm = prompt('고객사 이름', c0.name); if (nm == null || !nm.trim() || nm.trim() === c0.name) return;
      try { await rpc('ssl_customer_save', { p_id: c0.id, p_name: nm.trim(), p_kind: c0.kind }); toast('이름을 바꿨어요.'); } catch (e) { toast(e.message, true); }
      data = await rpc('ssl_data'); render(); return openSettings(true);
    }
    if (name === 'custDel') {
      try { await rpc('ssl_customer_delete', { p_id: el.dataset.id }); toast('고객사를 지웠어요.'); } catch (e) { toast(e.message, true); }
      data = await rpc('ssl_data'); render(); return openSettings(true);
    }
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
    if (el.tagName === 'A') return;
    e.preventDefault(); act(el.dataset.act, el);
  });
  var rz = 0; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(layoutPins, 120); });

  function csv() {
    var rows = [['고객사', '도메인', '만료일', '남은 날', '상태', '발급 기관', '종류', '확인 필요', '연장', '마지막 확인', '메모']];
    visible().forEach(function (d) {
      var s = stat(d);
      rows.push([d.customer, d.host, s.exp ? ymd(s.exp) : '', s.days == null ? '' : s.days, s.label, d.issuer || '', KIND[d.cert_kind] || '',
        flags(d).map(function (x) { return x.text; }).join(' / '), STAGE[d.renew_stage] || '', d.checked_at ? ymd(Date.parse(d.checked_at)) + ' ' + hm(Date.parse(d.checked_at)) : '', d.memo || '']);
    });
    var text = '﻿' + rows.map(function (r) { return r.map(function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = 'SSL 인증서 ' + ymd(Date.now()) + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ───── 시작 ───── */
  function toLogin() {
    var last = 0; try { last = Number(sessionStorage.getItem(SSO_KEY)) || 0; } catch (e) {}
    if (Date.now() - last < 15000) return fatal('로그인이 필요해요', '포털에서 로그인한 뒤 다시 열어 주세요.', ['통합 포털로', '../']);
    try { sessionStorage.setItem(SSO_KEY, String(Date.now())); } catch (e) {}
    location.replace('../?next=' + encodeURIComponent(location.href));
  }
  async function boot() {
    if (!window.supabase || !C.SUPABASE_URL || !C.SUPABASE_KEY) return fatal('설정을 읽지 못했어요', '포털 설정(config.js)을 읽지 못했어요. 포털 관리자에게 알려 주세요.');
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { storage: authStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    var sess = null; try { sess = (await sb.auth.getSession()).data.session; } catch (e) {}
    if (!sess) return toLogin();
    try { me = await rpc('ssl_me'); try { sessionStorage.removeItem(SSO_KEY); } catch (e) {} }
    catch (e) {
      if (setupMissing(e)) return fatal('준비 중이에요', 'SSL 인증서 관리 DB 설정이 아직 없어요. Supabase에서 supabase/upgrade-ssl.sql을 실행해 주세요.', ['통합 포털로', '../']);
      if (e.code !== 'P0001' && (e.status === 401 || /^PGRST30/.test(e.code || '') || /JWT/i.test(e.message))) return toLogin();
      return fatal('들어갈 수 없어요', e.message, ['통합 포털로', '../']);
    }
    try { data = await rpc('ssl_data'); } catch (e) { return fatal('불러오지 못했어요', e.message, ['통합 포털로', '../']); }
    render();
  }
  boot();
})();
