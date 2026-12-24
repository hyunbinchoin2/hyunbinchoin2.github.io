/* 엔투별장예약 관리(#admin): 현황, 예약 내역, 직원별 일수, 별장 소개, 안내 메일, 설정. 포털 관리자만(DB 함수가 확인) */
(function () {
  'use strict';
  var V = window.VILLA, A = null, S = { tab: 'now', villa: '', month: '', mon: null, list: null, f: null, year: 0, people: null, pq: '', sel: {}, tpl: 'confirm' };
  var esc, $, $$, rpc, toast, busy, mdw, add, diff;
  var KIND = { confirm: '예약 확정', remind: '입실 전 안내', access: '출입 정보', cancel: '예약 취소', admin_new: '관리자 알림(예약)', admin_cancel: '관리자 알림(취소)', test: '시험' };
  var MST = { wait: '보낼 예정', sending: '보내는 중', sent: '보냄', failed: '실패', skipped: '보내지 않음' };
  var TABS = [['now', '현황'], ['list', '예약 내역'], ['people', '직원별 일수'], ['villa', '별장 소개'], ['mail', '안내 메일'], ['set', '설정']];
  var VARS = ['이름', '별장', '입실일', '퇴실일', '박수', '인원', '출입정보', '이용안내', '주소', '찾아가는길', '취소사유', '취소기한'];

  V.admin = async function (tab) {
    esc = V.esc; $ = V.$; $$ = V.$$; rpc = V.rpc; toast = V.toast; busy = V.busy; mdw = V.mdw; add = V.add; diff = V.diff;
    if (!TABS.some(function (t) { return t[0] === tab; })) tab = 'now';
    S.tab = tab;
    V.app.innerHTML = V.shell('<div class="wrap">' + V.tabs('admin') + '<h1 class="v-h1">별장 관리</h1><nav class="a-nav" aria-label="관리 메뉴">' + TABS.map(function (t) { return '<a href="#admin/' + t[0] + '"' + (t[0] === tab ? ' aria-current="page"' : '') + '>' + t[1] + '</a>'; }).join('') + '</nav><div id="a-body"><p class="hint">불러오는 중…</p></div></div>');
    var cur = $('.a-nav [aria-current]'); if (cur) cur.parentNode.scrollLeft = cur.offsetLeft - 40;
    try { await load(); } catch (e) { put('<p class="err" role="alert">' + esc(e.message) + '</p>'); return; }
    if (S.tab === tab) await ({ now: now, list: list, people: people, villa: villa, mail: mail, set: set })[tab]();
  };
  async function load() {
    A = await rpc('villa_admin_home');
    if (!A.villas.some(function (v) { return v.id === S.villa; })) S.villa = ((A.villas.filter(function (v) { return v.active; })[0] || A.villas[0]) || {}).id || '';
  }
  function put(h) { var b = $('#a-body'); if (b) b.innerHTML = h; }
  function vl() { return A.villas.filter(function (v) { return v.id === S.villa; })[0]; }
  function villaSel(id, val) { return '<select class="in" id="' + id + '">' + A.villas.map(function (v) { return '<option value="' + v.id + '"' + (v.id === val ? ' selected' : '') + '>' + esc(v.name) + (v.active ? '' : ' (예약 안 받음)') + '</option>'; }).join('') + '</select>'; }
  function opt(list, val) { return list.map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); }
  function failNote() { return A.mail_failed ? '<div class="a-warn" role="alert"><p><b>보내지 못한 안내 메일이 ' + A.mail_failed + '통 있어요.</b> 예약은 정상으로 저장돼 있어요.</p><a class="btn btn-o btn-sm" href="#admin/mail">메일 확인</a></div>' : ''; }

  /* ───── 현황 ───── */
  async function now() {
    if (S.tab !== 'now') return;   // 기다리는 사이 다른 메뉴로 옮긴 경우
    S.month = S.month || V.monthOf(A.today);
    var t = A.today, here = A.upcoming.filter(function (b) { return b.check_in <= t; }), next = A.upcoming.filter(function (b) { return b.check_in > t; });
    put(failNote() + (vl() && !A.villas.some(function (v) { return v.active; }) ? '<div class="a-warn"><p><b>아직 직원에게 보이지 않아요.</b> 별장 소개를 채운 뒤 \'예약 받기\'를 켜 주세요.</p><a class="btn btn-o btn-sm" href="#admin/villa">별장 소개</a></div>' : '') +
      '<div class="a-now"><div class="a-cal"><div class="a-bar">' + (A.villas.length > 1 ? '<label class="sr" for="n-villa">별장</label>' + villaSel('n-villa', S.villa) : '') + '<span class="grow"></span><button class="btn btn-o" type="button" data-act="aBlock">예약 막기</button><button class="btn btn-p" type="button" data-act="aNew">대신 예약</button></div><div id="a-month"></div></div>' +
      '<aside class="a-side"><section><h2>지금 이용 중</h2>' + (here.length ? here.map(item).join('') : '<p class="hint">오늘은 비어 있어요.</p>') + '</section><section><h2>다가오는 예약 <span class="n">' + next.length + '</span></h2>' + (next.length ? next.map(item).join('') : '<p class="hint">예정된 예약이 없어요.</p>') + '</section></aside></div>');
    var s = $('#n-villa'); if (s) s.onchange = function () { S.villa = s.value; month(); };
    await month();
  }
  function item(b) { return '<button type="button" class="a-item" data-act="aOpen" data-id="' + b.id + '"><b>' + esc(b.name) + '</b><span>' + mdw(b.check_in) + ' → ' + mdw(b.check_out) + '</span><small>' + (A.villas.length > 1 ? esc(b.villa) + ' · ' : '') + (b.is_guest ? '외부 손님' : esc(b.dept)) + ' · ' + b.nights + '박 · ' + b.guests + '명</small></button>'; }
  async function month() {
    var m = S.month, first = m + '-01', last = V.monthEnd(m), from = add(first, -V.D(first).getUTCDay()), to = add(last, 6 - V.D(last).getUTCDay());
    try { S.mon = await rpc('villa_admin_month', { p_villa: S.villa, p_from: from, p_to: to }); } catch (e) { toast(e.message, true); return; }
    var box = $('#a-month'); if (!box || m !== S.month) return;
    var cells = '';
    for (var d = from; d <= to; d = add(d, 1)) {
      var bk = S.mon.bookings.filter(function (b) { return b.check_in <= d && d < b.check_out; })[0], bl = S.mon.blocks.filter(function (b) { return b.from <= d && d <= b.to; })[0], sun = V.D(d).getUTCDay() === 0, bar = '';
      if (bk) bar = '<button type="button" class="bar' + (bk.check_in === d ? ' st' : '') + (add(d, 1) === bk.check_out ? ' en' : '') + (bk.check_out <= A.today ? ' past' : '') + '" data-act="aOpen" data-id="' + bk.id + '" aria-label="' + esc(bk.name) + ' 예약, ' + mdw(d) + '"' + (bk.check_in === d || sun ? '' : ' tabindex="-1"') + '>' + (bk.check_in === d || sun ? esc(bk.name) : '') + '</button>';
      else if (bl) bar = '<button type="button" class="bar bl' + (bl.from === d ? ' st' : '') + (bl.to === d ? ' en' : '') + '" data-act="aBlockOpen" data-id="' + bl.id + '" aria-label="예약 막음 ' + esc(bl.reason) + ', ' + mdw(d) + '"' + (bl.from === d || sun ? '' : ' tabindex="-1"') + '>' + (bl.from === d || sun ? esc(bl.reason || '막음') : '') + '</button>';
      else bar = '<button type="button" class="plus" data-act="aNew" data-d="' + d + '" aria-label="' + mdw(d) + '에 대신 예약">+</button>';
      cells += '<div class="ac' + (V.monthOf(d) !== m ? ' dim' : '') + (d === A.today ? ' today' : '') + (V.holi(d) || sun ? ' red' : '') + '"><b>' + (+d.slice(8)) + '</b>' + (V.holi(d) ? '<i title="' + esc(V.holi(d)) + '"><span class="sr">' + esc(V.holi(d)) + '</span><span aria-hidden="true">' + esc(V.holiShort(d)) + '</span></i>' : '') + bar + '</div>';
    }
    box.innerHTML = '<div class="cal-h"><button type="button" class="cal-n" data-act="aMon" data-v="-1" aria-label="이전 달">‹</button><b aria-live="polite">' + m.slice(0, 4) + '년 ' + (+m.slice(5)) + '월</b><button type="button" class="cal-n" data-act="aMon" data-v="1" aria-label="다음 달">›</button>' +
      (m !== V.monthOf(A.today) ? '<button class="btn-t btn-sm" type="button" data-act="aMon" data-v="0">오늘</button>' : '') + '</div><div class="ac-g ac-w" aria-hidden="true">' + V.WEEK.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div><div class="ac-g">' + cells + '</div>';
  }
  function find(id) { return [].concat(A.upcoming, S.mon ? S.mon.bookings : [], S.list || []).filter(function (b) { return b.id === id; })[0]; }
  function detail(b) {
    var row = function (k, v) { return v ? '<dt>' + k + '</dt><dd>' + v + '</dd>' : ''; }, on = b.status === 'confirmed';
    V.drawer(b.name + (b.is_guest ? ' (외부 손님)' : ''), '<dl class="a-dl">' + row('상태', on ? '예약 확정' : '취소됨') + row('별장', esc(b.villa)) + row('입실', V.ymdw(b.check_in)) + row('퇴실', V.ymdw(b.check_out) + ' · ' + V.split(b.nights, b.nights_h)) + row('인원', b.guests + '명') + row('부서', esc(b.dept)) + row('메일', esc(b.email)) + row('일수', b.is_guest ? '' : b.charge ? '차감함' : '차감 안 함') +
      row('메모', b.memo && '<span class="v-txt">' + esc(b.memo) + '</span>') + row('관리자 메모', b.admin_memo && '<span class="v-txt">' + esc(b.admin_memo) + '</span>') + row('예약한 때', when(b.created_at) + (b.by_admin ? ' · ' + esc(b.created_by) + ' 대신 예약' : '')) + (on ? '' : row('취소한 때', when(b.cancelled_at) + ' · ' + esc(b.cancelled_by)) + row('취소 사유', esc(b.cancel_reason))) + '</dl>' +
      '<section><h3>안내 메일</h3>' + (b.mails.length ? '<ul class="a-mails">' + b.mails.map(function (m) { return '<li' + (m.status === 'failed' ? ' class="bad"' : '') + '><b>' + KIND[m.kind] + '</b><span>' + MST[m.status] + ' · ' + when(m.at) + '</span></li>'; }).join('') + '</ul>' : '<p class="hint">보낸 메일이 없어요.</p>') +
      (on && b.email && b.check_out >= A.today ? '<button class="btn btn-o btn-sm" type="button" data-act="aAccess" data-id="' + b.id + '">출입 정보 메일 지금 보내기</button>' : '') + '</section>',
      on ? '<button class="btn btn-o" type="button" data-act="aCancel" data-id="' + b.id + '">예약 취소</button><button class="btn btn-dark" type="button" data-act="aEdit" data-id="' + b.id + '">고치기</button>' : '');
  }
  function when(iso) { if (!iso) return ''; var d = new Date(Date.parse(iso) + 9 * 36e5).toISOString(); return d.slice(0, 10).replace(/-/g, '.') + ' ' + d.slice(11, 16); }

  function form(b, day) {
    var ci = b ? b.check_in : day || '', co = b ? b.check_out : day ? add(day, 1) : '';
    V.drawer(b ? '예약 고치기' : '대신 예약', (b ? '<p class="a-who"><b>' + esc(b.name) + '</b> ' + esc(b.dept) + '</p>' :
      '<fieldset class="field"><legend>누구 예약인가요?</legend><div class="a-seg"><label><input type="radio" name="g-kind" value="m" checked> 직원</label><label><input type="radio" name="g-kind" value="g"> 외부 손님</label></div></fieldset>' +
      '<div class="field" id="g-mbox"><label for="g-mem">직원</label><input class="in" id="g-mem" list="g-mems" autocomplete="off" placeholder="이름으로 찾기" autofocus><datalist id="g-mems">' + A.members.map(function (m) { return '<option value="' + esc(m.name + ' · ' + m.dept + ' · ' + m.email) + '">'; }).join('') + '</datalist></div>' +
      '<div id="g-gbox" class="a-stack" hidden><div class="field"><label for="g-name">손님 이름</label><input class="in" id="g-name" maxlength="60"></div><div class="field"><label for="g-mail">메일 <span class="n">(선택, 안내 메일을 받을 주소)</span></label><input class="in" id="g-mail" type="email" maxlength="200"></div></div>') +
      (A.villas.length > 1 ? '<div class="field"><label for="g-villa">별장</label>' + villaSel('g-villa', b ? b.villa_id : S.villa) + '</div>' : '') +
      '<div class="a-two"><div class="field"><label for="g-in">입실일</label><input class="in" type="date" id="g-in" value="' + ci + '"></div><div class="field"><label for="g-out">퇴실일</label><input class="in" type="date" id="g-out" value="' + co + '"></div></div>' +
      '<div class="field"><label for="g-n">인원</label><input class="in" type="number" id="g-n" min="1" max="99" value="' + (b ? b.guests : 2) + '"></div>' +
      '<div class="field"><label for="g-memo">메모 <span class="n">(예약한 사람에게도 보임)</span></label><textarea class="in" id="g-memo" rows="2" maxlength="500">' + esc(b ? b.memo : '') + '</textarea></div>' +
      '<div class="field"><label for="g-amemo">관리자 메모 <span class="n">(관리자만 봄)</span></label><textarea class="in" id="g-amemo" rows="2" maxlength="1000">' + esc(b ? b.admin_memo : '') + '</textarea></div>' +
      '<div class="a-stack">' + (b && b.is_guest ? '' : '<label class="a-ck" id="g-cbox"><input type="checkbox" id="g-charge"' + (!b || b.charge ? ' checked' : '') + '> 예약 가능 일수에서 차감</label>') + '<label class="a-ck"><input type="checkbox" id="g-send"' + (b ? '' : ' checked') + '> ' + (b ? '바뀐 내용으로 확정 메일 다시 보내기' : '확정 안내 메일 보내기') + '</label></div><p class="err" id="g-err" role="alert" hidden></p>',
      '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-p" type="button" data-act="aSave" data-id="' + (b ? b.id : '') + '">' + (b ? '저장' : '예약하기') + '</button>');
    $$('[name=g-kind]').forEach(function (r) { r.onchange = function () { var g = $('[name=g-kind]:checked').value === 'g'; $('#g-mbox').hidden = g; $('#g-gbox').hidden = !g; $('#g-cbox').hidden = g; }; });
    $('#g-in').onchange = function () { var o = $('#g-out'); if (this.value && (!o.value || o.value <= this.value)) o.value = add(this.value, 1); };
  }
  function ferr(m) { var e = $('#g-err'); if (e) { e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'nearest' }); } }
  async function again() { await V.refresh(); await load(); if (S.tab === 'now') await now(); else if (S.tab === 'list') await search(); }

  /* ───── 예약 내역 ───── */
  async function list() {
    if (S.tab !== 'list') return;   // 기다리는 사이 다른 메뉴로 옮긴 경우
    var y = A.today.slice(0, 4); S.f = S.f || { from: y + '-01-01', to: '', q: '', st: '' };
    put('<form class="a-filter" data-form="list"><div class="field"><label for="l-from">입실일부터</label><input class="in" type="date" id="l-from" value="' + S.f.from + '"></div><div class="field"><label for="l-to">입실일까지</label><input class="in" type="date" id="l-to" value="' + S.f.to + '"></div>' +
      '<div class="field"><label for="l-st">상태</label><select class="in" id="l-st">' + opt([['', '전체'], ['confirmed', '확정'], ['cancelled', '취소']], S.f.st) + '</select></div><div class="field w"><label for="l-q">이름·부서·메일</label><input class="in" type="search" id="l-q" value="' + esc(S.f.q) + '"></div><button class="btn btn-dark" type="submit">찾기</button></form>' +
      '<div class="a-bar"><p class="hint" id="l-sum" role="status"></p><span class="grow"></span><button class="btn btn-o btn-sm" type="button" data-act="aCsv">엑셀로 내려받기</button></div><div id="l-body"></div>');
    await search();
  }
  async function search() {
    try { S.list = await rpc('villa_admin_list', { p_from: S.f.from || null, p_to: S.f.to || null, p_q: S.f.q, p_status: S.f.st }); } catch (e) { toast(e.message, true); return; }
    var L = S.list, ok = L.filter(function (b) { return b.status === 'confirmed'; }), box = $('#l-body'); if (!box) return;
    $('#l-sum').textContent = '확정 ' + ok.length + '건 ' + ok.reduce(function (n, b) { return n + b.nights; }, 0) + '박, 취소 ' + (L.length - ok.length) + '건' + (L.length >= 2000 ? ' (2000건까지만 표시)' : '');
    box.innerHTML = L.length ? '<table class="a-tbl"><thead><tr><th>입실일</th><th>기간</th><th>예약한 사람</th><th>인원</th><th>상태</th></tr></thead><tbody>' + L.map(function (b) {
      return '<tr><td><button type="button" class="a-link" data-act="aOpen" data-id="' + b.id + '">' + V.ymdw(b.check_in) + '</button></td><td>' + V.split(b.nights, b.nights_h) + (A.villas.length > 1 ? ' · ' + esc(b.villa) : '') + '</td><td><b>' + esc(b.name) + '</b> <span class="n">' + (b.is_guest ? '외부 손님' : esc(b.dept)) + '</span></td><td>' + b.guests + '명</td><td>' + (b.status === 'cancelled' ? '<span class="a-off">취소</span>' : b.check_out <= A.today ? '이용 완료' : b.check_in <= A.today ? '이용 중' : '예약 확정') + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="v-none">조건에 맞는 예약이 없어요.</p>';
  }
  function csv() {
    var rows = [['별장', '입실일', '퇴실일', '박수', '휴일 박수', '이름', '부서', '메일', '인원', '상태', '일수 차감', '메모', '관리자 메모', '예약한 때', '취소한 때', '취소 사유']];
    (S.list || []).forEach(function (b) { rows.push([b.villa, b.check_in, b.check_out, b.nights, b.nights_h, b.name, b.is_guest ? '외부 손님' : b.dept, b.email, b.guests, b.status === 'confirmed' ? '확정' : '취소', b.charge ? '예' : '아니오', b.memo, b.admin_memo, when(b.created_at), when(b.cancelled_at), b.cancel_reason]); });
    var t = '\ufeff' + rows.map(function (r) { return r.map(function (v) { v = String(v == null ? '' : v); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv;charset=utf-8' })); a.download = '별장 예약 내역 ' + A.today + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ───── 직원별 일수 ───── */
  async function people() {
    if (S.tab !== 'people') return;   // 기다리는 사이 다른 메뉴로 옮긴 경우
    S.year = S.year || +A.today.slice(0, 4); S.sel = {};
    try { S.people = await rpc('villa_admin_people', { p_year: S.year }); } catch (e) { put('<p class="err">' + esc(e.message) + '</p>'); return; }
    if (S.tab !== 'people') return;
    var y0 = +A.today.slice(0, 4), ys = [y0 - 1, y0, y0 + 1].map(function (y) { return [y, y + '년']; });
    put('<div class="a-base"><div class="field"><label for="p-year">연도</label><select class="in" id="p-year">' + opt(ys, S.year) + '</select></div><form class="field" data-form="base"><label for="p-base">모든 직원의 기본 일수</label><div class="row-in"><span>평일</span><input class="in" id="p-base" type="number" min="0" max="366" value="' + S.people.base + '"><label for="p-base-h">휴일</label><input class="in" id="p-base-h" type="number" min="0" max="366" value="' + S.people.base_h + '"><span>박</span><button class="btn btn-dark" type="submit">저장</button></div></form>' +
      '<p class="hint">금·토요일 밤과 공휴일 전날 밤은 휴일, 나머지는 평일 일수에서 차감해요. ' + S.year + '년부터 적용돼요. 다음 해에 따로 정하지 않으면 같은 값이 이어져요. 직원별로 더하거나 뺀 일수는 그 해에만 적용돼요.</p></div>' +
      '<div class="a-bar"><label class="sr" for="p-q">직원 찾기</label><input class="in a-q" id="p-q" type="search" placeholder="이름·부서로 찾기" value="' + esc(S.pq) + '"><span class="grow"></span><form class="a-bulk" id="p-bulk" data-form="bulk" hidden></form></div><div id="p-body"></div>');
    $('#p-year').onchange = function () { S.year = +this.value; people(); };
    $('#p-q').oninput = function () { S.pq = this.value; plist(); };
    plist();
  }
  function shown() { var q = S.pq.trim().toLowerCase(); return S.people.people.filter(function (p) { return !q || (p.name + ' ' + p.dept + ' ' + p.email).toLowerCase().indexOf(q) >= 0; }); }
  function sgn(n) { return n > 0 ? '+' + n : String(n).replace('-', '−'); }
  function plist() {
    var L = shown(), n = Object.keys(S.sel).length, all = L.length && L.every(function (p) { return S.sel[p.email]; });
    var cell = function (p, h) {
      var q = h ? p.hd : p.wd, d = h ? p.delta_h : p.delta, l = h ? '휴일' : '평일', over = q.used > q.total;
      return '<td data-l="' + l + '"><div class="p-q"><div class="stp"><button type="button" data-act="pStep" data-h="' + (h ? 1 : '') + '" data-v="-1" aria-label="' + esc(p.name) + ' ' + l + ' 1박 빼기">−</button><output>' + sgn(d) + '</output><button type="button" data-act="pStep" data-h="' + (h ? 1 : '') + '" data-v="1" aria-label="' + esc(p.name) + ' ' + l + ' 1박 더하기">+</button></div>' +
        '<span><b' + (over ? ' class="a-off"' : '') + '>' + (over ? (q.used - q.total) + '박 초과' : (q.total - q.used) + '박 남음') + '</b><small>' + q.total + '박 중 ' + q.used + '박 씀</small></span></div></td>'; };
    $('#p-body').innerHTML = L.length ? '<table class="a-tbl a-ppl"><thead><tr><th class="ck"><input type="checkbox" aria-label="보이는 직원 모두 고르기" data-act="pAll"' + (all ? ' checked' : '') + '></th><th>직원</th><th>평일 추가·차감</th><th>휴일 추가·차감</th><th>메모</th></tr></thead><tbody>' + L.map(function (p) {
      return '<tr data-e="' + esc(p.email) + '"><td class="ck"><input type="checkbox" aria-label="' + esc(p.name) + ' 고르기" data-act="pSel"' + (S.sel[p.email] ? ' checked' : '') + '></td><td><b>' + esc(p.name) + '</b> <span class="n">' + esc(p.dept) + '</span></td>' + cell(p, false) + cell(p, true) +
        '<td><input class="in a-note" aria-label="' + esc(p.name) + ' 메모" maxlength="200" placeholder="사유" value="' + esc(p.note) + '"></td></tr>'; }).join('') + '</tbody></table>' : '<p class="v-none">찾는 직원이 없어요.</p>';
    $$('.a-note').forEach(function (i) { i.onchange = function () { var p = who(i); p.note = i.value; quota(p); }; });
    var b = $('#p-bulk'); b.hidden = !n;
    if (n) b.innerHTML = '<b>' + n + '명</b><label for="p-delta">평일</label><input class="in" id="p-delta" type="number" min="-366" max="366" placeholder="그대로"><label for="p-delta-h">휴일</label><input class="in" id="p-delta-h" type="number" min="-366" max="366" placeholder="그대로"><span>박 추가·차감</span><button class="btn btn-dark btn-sm" type="submit">한꺼번에 적용</button>';
  }
  function who(el) { var e = el.closest('[data-e]').dataset.e; return S.people.people.filter(function (p) { return p.email === e; })[0]; }
  async function quota(p) { try { await rpc('villa_admin_quota', { p_emails: [p.email], p_year: S.year, p_delta: p.delta, p_delta_h: p.delta_h, p_note: p.note }); return true; } catch (e) { toast(e.message, true); people(); return false; } }

  /* ───── 별장 소개 ───── */
  async function villa(isNew) {
    if (S.tab !== 'villa') return;   // 기다리는 사이 다른 메뉴로 옮긴 경우
    var v = isNew === true ? null : vl(), g = function (k) { return esc(v ? v[k] : ''); };
    var area = function (k, label, hint, rows, ph) { return '<div class="field"><label for="v-' + k + '">' + label + '</label>' + (hint ? '<p class="hint a-h">' + hint + '</p>' : '') + '<textarea class="in" id="v-' + k + '" rows="' + rows + '" placeholder="' + esc(ph || '') + '">' + g(k) + '</textarea></div>'; };
    put('<div class="a-bar">' + (A.villas.length > 1 && v ? '<label class="sr" for="v-sel">별장</label>' + villaSel('v-sel', v.id) : '') + '<span class="grow"></span>' + (v ? '<button class="btn btn-t" type="button" data-act="vNew">별장 추가</button>' : '') + '</div>' +
      '<form class="a-form" data-form="villa" data-dirty data-id="' + (v ? v.id : '') + '"><label class="a-ck a-on"><input type="checkbox" id="v-active"' + (v && v.active ? ' checked' : '') + '> <span><b>예약 받기</b><small>끄면 직원 화면에 보이지 않아요. 이미 받은 예약은 그대로예요.</small></span></label>' +
      '<div class="field"><label for="v-name">별장 이름</label><input class="in" id="v-name" maxlength="60" value="' + g('name') + '"></div><div class="field"><label for="v-tagline">한 줄 소개 <span class="n">(선택)</span></label><input class="in" id="v-tagline" maxlength="200" value="' + g('tagline') + '"></div>' +
      '<fieldset class="field"><legend>사진</legend>' + (v ? '<p class="hint a-h">첫 번째 사진이 크게 보여요. 30장까지 올릴 수 있고, 크기는 자동으로 줄여요. 사진은 올리는 즉시 저장돼요.</p><div id="v-photos"></div>' : '<p class="hint">별장을 먼저 저장하면 사진을 올릴 수 있어요.</p>') + '</fieldset>' +
      area('description', '소개', '', 6) + area('facilities', '시설', '한 줄에 하나씩 적어 주세요.', 6, '침실 3개\n바비큐장\n주차 4대') + area('stay_info', '이용 안내', '입실·퇴실 시간, 최대 인원, 분리수거처럼 이용에 필요한 내용을 적어 주세요. 확정 메일에도 들어가요.', 7, '입실 오후 3시, 퇴실 오전 11시\n최대 8명') +
      '<div class="field"><label for="v-address">주소</label><p class="hint a-h">지도 버튼이 이 주소로 열려요.</p><input class="in" id="v-address" maxlength="300" value="' + g('address') + '"></div>' + area('directions', '찾아가는 길', '', 5) +
      '<div class="a-secret">' + area('access_info', '출입 정보', '현관 비밀번호, 열쇠 위치, 와이파이. 예약이 확정된 사람에게만 ' + (A.settings.access_days >= 999 ? '확정 즉시' : '입실 ' + A.settings.access_days + '일 전부터') + ' 보여요.', 4) + '</div>' +
      '<div class="a-save"><button class="btn btn-p" type="submit">저장</button>' + (v && !v.bookings && A.villas.length > 1 ? '<button class="btn btn-t" type="button" data-act="vDel">이 별장 지우기</button>' : '') + (v ? '' : '<button class="btn btn-t" type="button" data-act="vBack">취소</button>') + '</div></form>');
    var s = $('#v-sel'); if (s) s.onchange = function () { if (V.dirty && !confirm('저장하지 않은 내용이 있어요. 그냥 바꿀까요?')) { s.value = S.villa; return; } V.dirty = false; S.villa = s.value; villa(); };
    if (v) photos();
  }
  function photos(msg) {
    var box = $('#v-photos'), v = vl(), P = v.photos; if (!box) return;
    box.innerHTML = '<ul class="a-ph">' + P.map(function (p, i) {
      return '<li data-id="' + p.id + '"><img src="' + p.thumb + '" alt=""><input class="in" aria-label="' + (i + 1) + '번째 사진 설명" maxlength="100" placeholder="설명(선택)" value="' + esc(p.caption) + '"><div><button type="button" data-act="phMove" data-v="-1" aria-label="앞으로"' + (i ? '' : ' disabled') + '>←</button><button type="button" data-act="phMove" data-v="1" aria-label="뒤로"' + (i < P.length - 1 ? '' : ' disabled') + '>→</button><span class="grow">' + (i ? '' : '대표') + '</span><button type="button" data-act="phDel">삭제</button></div></li>'; }).join('') +
      '</ul><input class="sr" type="file" id="ph-file" accept="image/*" multiple><label class="btn btn-o" for="ph-file" aria-disabled="' + !!msg + '">' + (msg ? '<span class="spin" aria-hidden="true"></span>' + msg : '사진 올리기') + '</label>';
    $('#ph-file').onchange = function () { upload(Array.prototype.slice.call(this.files)); };
    $$('.a-ph input').forEach(function (i) { i.oninput = function (e) { e.stopPropagation(); }; i.onchange = function () { var id = i.closest('li').dataset.id; P.filter(function (p) { return p.id === id; })[0].caption = i.value; rpc('villa_admin_photo_caption', { p_id: id, p_caption: i.value }).then(function () { toast('사진 설명을 저장했어요.'); }, function (e) { toast(e.message, true); }); }; });
  }
  async function upload(files) {
    var v = vl(), bad = [], n = 0;
    for (var i = 0; i < files.length; i++) {
      photos('올리는 중 ' + (i + 1) + '/' + files.length);
      try {
        var ph = await V.toPhoto(files[i], 1600, 1400000, 560), th = ph.thumb, id = await rpc('villa_admin_photo_add', { p_villa: v.id, p_image: ph.image, p_thumb: th });
        v.photos.push({ id: id, thumb: th, caption: '' }); n++;
      } catch (e) { bad.push(files[i].name + ': ' + e.message); if (/30장/.test(e.message)) break; }
    }
    photos(); V.refresh(); toast(bad.length ? (n ? n + '장을 올렸어요. ' : '') + '올리지 못한 사진 ' + bad.length + '장. ' + bad[0] : '사진 ' + n + '장을 올렸어요.', !!bad.length);
  }

  /* ───── 안내 메일 ───── */
  function mail() {
    if (S.tab !== 'mail') return;   // 기다리는 사이 다른 메뉴로 옮긴 경우
    var t = A.templates.filter(function (x) { return x.kind === S.tpl; })[0];
    var WHEN = { confirm: '예약하면 바로 보내요.', remind: '입실 ' + A.settings.remind_days + '일 전 오전 9시에 보내요. 날짜는 설정에서 바꿀 수 있어요.', access: '예약 상세에서 \'출입 정보 메일 지금 보내기\'를 누를 때 보내요.', cancel: '본인이나 관리자가 취소하면 보내요.' };
    put(failNote().replace('<a class="btn btn-o btn-sm" href="#admin/mail">메일 확인</a>', '<button class="btn btn-o btn-sm" type="button" data-act="mRetry">다시 보내기</button>') +
      '<div class="a-mail"><div class="a-kinds" role="group" aria-label="메일 종류">' + A.templates.map(function (x) { return '<button type="button" data-act="mKind" data-v="' + x.kind + '" aria-pressed="' + (x.kind === S.tpl) + '">' + KIND[x.kind] + (x.enabled || x.kind === 'access' ? '' : '<small>꺼짐</small>') + '</button>'; }).join('') + '</div>' +
      '<form class="a-form" data-form="mail" data-dirty><p class="hint">' + WHEN[t.kind] + '</p>' + (t.kind === 'access' ? '' : '<label class="a-ck"><input type="checkbox" id="m-on"' + (t.enabled ? ' checked' : '') + '> 이 메일 보내기</label>') +
      '<div class="field"><label for="m-sub">제목</label><input class="in" id="m-sub" maxlength="200" value="' + esc(t.subject) + '"></div><div class="field"><label for="m-body">내용</label><textarea class="in" id="m-body" rows="16" maxlength="5000">' + esc(t.body) + '</textarea></div>' +
      '<div><p class="hint a-h">누르면 커서 자리에 들어가고, 보낼 때 예약 내용으로 바뀌어요.</p><div class="a-vars">' + VARS.map(function (k) { return '<button type="button" class="tg" data-act="mVar" data-v="{' + k + '}">' + k + '</button>'; }).join('') + '</div></div>' +
      '<div class="a-save"><button class="btn btn-p" type="submit">저장</button><button class="btn btn-o" type="button" data-act="mTest">나에게 시험 메일 보내기</button></div></form></div>' +
      '<section class="a-log"><h2>최근 보낸 메일</h2>' + (A.mail.length ? '<ul class="a-mails">' + A.mail.map(function (m) { return '<li' + (m.status === 'failed' ? ' class="bad"' : '') + '><b>' + KIND[m.kind] + '</b><span>' + esc(m.to) + (m.error && m.status !== 'sent' ? '<br>' + esc(m.error) : '') + '</span><em>' + MST[m.status] + ' · ' + when(m.at) + '</em></li>'; }).join('') + '</ul>' : '<p class="hint">아직 보낸 메일이 없어요.</p>') + '</section>');
  }

  /* ───── 설정 ───── */
  function set() {
    if (S.tab !== 'set') return;   // 기다리는 사이 다른 메뉴로 옮긴 경우
    var s = A.settings, num = function (id, v, min, max, unit) { return '<div class="row-in a-num"><input class="in" type="number" id="' + id + '" min="' + min + '" max="' + max + '" value="' + v + '"><span>' + unit + '</span></div>'; };
    put('<form class="a-form" data-form="set" data-dirty><div class="field"><label for="s-open">예약 열기</label><p class="hint a-h">매월 1일에 다음 몇 달까지 열지 정해요. 3이면 12월에는 3월 말까지, 1월 1일이 되면 4월 말까지 열려요.</p>' + num('s-open', s.open_months, 1, 24, '개월') + '</div>' +
      '<div class="field"><label for="s-cancel">직원이 직접 취소할 수 있는 기한</label>' + num('s-cancel', s.cancel_days, 0, 60, '일 전까지') + '</div><div class="field"><label for="s-notice">기한이 지났을 때 안내</label><textarea class="in" id="s-notice" rows="2" maxlength="300">' + esc(s.cancel_notice) + '</textarea></div>' +
      '<div class="field"><label for="s-contact">문의할 곳 <span class="n">(선택)</span></label><p class="hint a-h">예약 화면과 취소 안내 아래에 함께 보여요.</p><input class="in" id="s-contact" maxlength="200" placeholder="예: 경영지원팀 내선 000" value="' + esc(s.contact) + '"></div>' +
      '<div class="field"><label for="s-access">출입 정보를 보여 주는 때</label><select class="in" id="s-access">' + opt([[999, '예약 확정 즉시'], [14, '입실 14일 전부터'], [7, '입실 7일 전부터'], [3, '입실 3일 전부터'], [2, '입실 2일 전부터'], [1, '입실 1일 전부터'], [0, '입실 당일부터']], s.access_days) + '</select></div>' +
      '<div class="field"><label for="s-remind">입실 전 안내 메일</label>' + num('s-remind', s.remind_days, 1, 14, '일 전 오전 9시') + '</div><label class="a-ck"><input type="checkbox" id="s-notify"' + (s.notify_admin ? ' checked' : '') + '> 직원이 예약하거나 취소하면 포털 관리자에게 메일로 알리기</label><div class="a-save"><button class="btn btn-p" type="submit">저장</button></div></form>' +
      '<section class="a-hol"><h2>공휴일</h2><p class="hint">달력에 표시하고, 공휴일 전날 밤을 휴일 일수로 계산해요. 임시공휴일이 정해지면 추가해 주세요. 이미 받은 예약의 차감은 바뀌지 않아요.</p><form class="a-filter" data-form="holiday"><div class="field"><label for="h-day">날짜</label><input class="in" type="date" id="h-day" required></div><div class="field w"><label for="h-name">이름</label><input class="in" id="h-name" maxlength="30" placeholder="예: 임시공휴일" required></div><button class="btn btn-dark" type="submit">추가</button></form><ul id="h-list"></ul></section>');
    hlist();
  }
  function hlist() {
    var H = V.home.holidays, y0 = A.today.slice(0, 4), L = Object.keys(H).filter(function (d) { return d >= A.today && +d.slice(0, 4) <= +y0 + 1; }).sort();
    $('#h-list').innerHTML = L.length ? L.map(function (d) { return '<li><b>' + V.ymdw(d) + '</b><span>' + esc(H[d]) + '</span><button class="btn-t btn-sm" type="button" data-act="hDel" data-d="' + d + '" aria-label="' + mdw(d) + ' ' + esc(H[d]) + ' 삭제">삭제</button></li>'; }).join('') : '<li><span>앞으로 등록된 공휴일이 없어요.</span></li>';
  }

  /* ───── 저장·버튼 ───── */
  var FORM = {
    list: async function () { S.f = { from: $('#l-from').value, to: $('#l-to').value, q: $('#l-q').value, st: $('#l-st').value }; await search(); },
    base: async function () { var n = $('#p-base').value, h = $('#p-base-h').value; if (n === '' || h === '') throw new Error('평일과 휴일 기본 일수를 모두 넣어 주세요.'); await rpc('villa_admin_base', { p_year: S.year, p_nights: +n, p_nights_h: +h }); toast(S.year + '년 기본 일수를 평일 ' + (+n) + '박, 휴일 ' + (+h) + '박으로 저장했어요.'); V.refresh(); await people(); },
    bulk: async function () {
      var v = function (id) { var x = $(id).value; return x === '' ? null : +x; }, w = v('#p-delta'), h = v('#p-delta-h'), L = Object.keys(S.sel);
      if (w === null && h === null) throw new Error('평일이나 휴일에 추가·차감할 일수를 넣어 주세요.');
      await rpc('villa_admin_quota', { p_emails: L, p_year: S.year, p_delta: w, p_delta_h: h, p_note: null });
      toast(L.length + '명의 추가·차감을 ' + [w === null ? '' : '평일 ' + sgn(w) + '박', h === null ? '' : '휴일 ' + sgn(h) + '박'].filter(Boolean).join(', ') + '으로 바꿨어요.'); V.refresh(); await people();
    },
    holiday: async function (f) { var d = $('#h-day').value; await rpc('villa_admin_holiday', { p_day: d, p_name: $('#h-name').value }); toast(mdw(d) + '을 공휴일로 추가했어요.'); f.reset(); await V.refresh(); hlist(); },
    villa: async function (f) {
      var p = { active: $('#v-active').checked }; ['name', 'tagline', 'description', 'facilities', 'stay_info', 'address', 'directions', 'access_info'].forEach(function (k) { p[k] = $('#v-' + k).value; });
      S.villa = await rpc('villa_admin_villa', { p_id: f.dataset.id || null, p: p }); V.dirty = false; toast('별장 소개를 저장했어요.'); await V.refresh(); await load(); await villa();
    },
    mail: async function () { var on = $('#m-on'); await rpc('villa_admin_template', { p_kind: S.tpl, p_enabled: on ? on.checked : true, p_subject: $('#m-sub').value, p_body: $('#m-body').value }); V.dirty = false; toast('메일 문구를 저장했어요.'); await load(); mail(); },
    set: async function () {
      await rpc('villa_admin_settings', { p: { open_months: $('#s-open').value, cancel_days: $('#s-cancel').value, cancel_notice: $('#s-notice').value, contact: $('#s-contact').value, access_days: $('#s-access').value, remind_days: $('#s-remind').value, notify_admin: $('#s-notify').checked } });
      V.dirty = false; toast('설정을 저장했어요.'); await V.refresh(); await load(); set();
    }
  };
  document.addEventListener('submit', async function (e) {
    var f = e.target, k = f.dataset.form; if (!k || !FORM[k]) return; e.preventDefault();
    var done = busy($('[type=submit]', f), '처리하는 중'); try { await FORM[k](f); } catch (x) { toast(x.message, true); } done();
  });
  Object.assign(V.acts, {
    aMon: function (el) { S.month = el.dataset.v === '0' ? V.monthOf(A.today) : V.addMonth(S.month, +el.dataset.v); month(); },
    aOpen: function (el) { var b = find(el.dataset.id); if (b) detail(b); }, aNew: function (el) { form(null, el.dataset.d); }, aEdit: function (el) { form(find(el.dataset.id)); }, aCsv: csv,
    aSave: async function (el) {
      var id = el.dataset.id || null, g = id ? null : $('[name=g-kind]:checked').value, email = null, name = null, vs = $('#g-villa'), old = id && find(id), ch = $('#g-charge');
      if (g === 'm') { var t = $('#g-mem').value.trim(), m = A.members.filter(function (x) { return x.name + ' · ' + x.dept + ' · ' + x.email === t; })[0]; if (!m) { var c = A.members.filter(function (x) { return x.name === t || x.email === t; }); m = c.length === 1 ? c[0] : null; } if (!m) return ferr('목록에서 직원을 골라 주세요.'); email = m.email; }
      if (g === 'g') { name = $('#g-name').value; email = $('#g-mail').value; if (!name.trim()) return ferr('손님 이름을 넣어 주세요.'); }
      if (!$('#g-in').value || !$('#g-out').value) return ferr('입실일과 퇴실일을 골라 주세요.');
      var done = busy(el, '저장하는 중');
      try { await rpc('villa_admin_save', { p_id: id, p_villa: vs ? vs.value : old ? old.villa_id : S.villa, p_email: email, p_name: name, p_in: $('#g-in').value, p_out: $('#g-out').value, p_guests: +$('#g-n').value, p_memo: $('#g-memo').value, p_admin_memo: $('#g-amemo').value, p_charge: ch ? ch.checked : false, p_mail: $('#g-send').checked }); }
      catch (e) { done(); return ferr(e.message + (/남은 일수/.test(e.message) ? ' \'직원별 일수\'에서 늘리거나 \'일수에서 차감\'을 꺼 주세요.' : '')); }
      V.closeDrawer(); toast(id ? '예약을 고쳤어요.' : '예약했어요.'); V.sendMails(); await again();
    },
    aCancel: function (el) {
      var b = find(el.dataset.id);
      V.drawer('예약 취소', '<p><b>' + esc(b.name) + '</b> · ' + mdw(b.check_in) + ' → ' + mdw(b.check_out) + '</p><div class="field"><label for="g-why">취소 사유</label><textarea class="in" id="g-why" rows="3" maxlength="500" placeholder="예: 보일러 수리로 이용할 수 없어요" autofocus></textarea></div><p class="hint">차감된 일수는 자동으로 돌려줘요.</p>' + (b.email ? '<label class="a-ck"><input type="checkbox" id="g-send" checked> 취소 안내 메일 보내기</label>' : ''),
        '<button class="btn btn-t" type="button" data-act="aOpen" data-id="' + b.id + '">돌아가기</button><button class="btn btn-danger" type="button" data-act="aCancelGo" data-id="' + b.id + '">예약 취소하기</button>');
    },
    aCancelGo: async function (el) { var s = $('#g-send'), done = busy(el, '취소하는 중'); try { await rpc('villa_admin_cancel', { p_id: el.dataset.id, p_reason: $('#g-why').value, p_mail: s ? s.checked : false }); } catch (e) { done(); return toast(e.message, true); } V.closeDrawer(); toast('예약을 취소했어요.'); V.sendMails(); await again(); },
    aAccess: async function (el) { var done = busy(el, '보내는 중'); try { await rpc('villa_admin_access', { p_id: el.dataset.id }); await V.mailFn('flush'); await load(); if (S.mon && S.tab === 'now') await month(); if (S.tab === 'list') await search(); var b = find(el.dataset.id); detail(b); var m = b.mails[b.mails.length - 1]; toast(m.status === 'sent' ? '출입 정보 메일을 보냈어요.' : '메일을 아직 보내지 못했어요. 잠시 뒤 자동으로 다시 보내요.', m.status !== 'sent'); } catch (e) { done(); toast(e.message, true); } },
    aBlock: function () {
      V.drawer('예약 막기', '<p class="hint">청소, 수리, 회사 행사처럼 예약을 받지 않을 날이에요. 이미 예약된 날은 막을 수 없어요.</p>' + (A.villas.length > 1 ? '<div class="field"><label for="g-villa">별장</label>' + villaSel('g-villa', S.villa) + '</div>' : '') + '<div class="a-two"><div class="field"><label for="g-in">첫 날</label><input class="in" type="date" id="g-in"></div><div class="field"><label for="g-out">마지막 날</label><input class="in" type="date" id="g-out"></div></div><p class="hint">마지막 날 밤까지 막아요.</p><div class="field"><label for="g-why">사유 <span class="n">(관리자만 봄)</span></label><input class="in" id="g-why" maxlength="100" placeholder="예: 정기 청소"></div><p class="err" id="g-err" role="alert" hidden></p>',
        '<button class="btn btn-t" type="button" data-act="close">닫기</button><button class="btn btn-dark" type="button" data-act="aBlockGo">막기</button>');
      $('#g-in').onchange = function () { var o = $('#g-out'); if (!o.value || o.value < this.value) o.value = this.value; };
    },
    aBlockGo: async function (el) { if (!$('#g-in').value || !$('#g-out').value) return ferr('기간을 골라 주세요.'); var vs = $('#g-villa'), done = busy(el, '저장하는 중'); try { await rpc('villa_admin_block', { p_villa: vs ? vs.value : S.villa, p_from: $('#g-in').value, p_to: $('#g-out').value, p_reason: $('#g-why').value }); } catch (e) { done(); return ferr(e.message); } V.closeDrawer(); toast('예약을 막았어요.'); await month(); },
    aBlockOpen: function (el) { var b = S.mon.blocks.filter(function (x) { return x.id === el.dataset.id; })[0]; V.drawer('막아 둔 날', '<dl class="a-dl"><dt>기간</dt><dd>' + V.ymdw(b.from) + ' ~ ' + V.ymdw(b.to) + '</dd><dt>사유</dt><dd>' + esc(b.reason || '없음') + '</dd></dl>', '<button class="btn btn-dark" type="button" data-act="aUnblock" data-id="' + b.id + '">막기 풀기</button>'); },
    aUnblock: async function (el) { try { await rpc('villa_admin_unblock', { p_id: el.dataset.id }); V.closeDrawer(); toast('다시 예약할 수 있어요.'); await month(); } catch (e) { toast(e.message, true); } },
    pAll: function (el) { shown().forEach(function (p) { if (el.checked) S.sel[p.email] = 1; else delete S.sel[p.email]; }); plist(); },
    pSel: function (el) { var p = who(el); if (el.checked) S.sel[p.email] = 1; else delete S.sel[p.email]; var e = p.email; plist(); var r = $$('[data-e]').filter(function (x) { return x.dataset.e === e; })[0]; if (r) $('input', r).focus(); },
    pStep: function (el) {
      var p = who(el), v = +el.dataset.v, h = !!el.dataset.h, k = h ? 'delta_h' : 'delta', q = h ? p.hd : p.wd; if (Math.abs(p[k] + v) > 366) return;
      p[k] += v; q.total = Math.max(0, (h ? S.people.base_h : S.people.base) + p[k]);
      var e = p.email, keep = ['#p-delta', '#p-delta-h'].map(function (x) { return $(x) && $(x).value; }); plist(); ['#p-delta', '#p-delta-h'].forEach(function (x, i) { if ($(x) && keep[i]) $(x).value = keep[i]; });
      var r = $$('[data-e]').filter(function (x) { return x.dataset.e === e; })[0]; if (r) $('[data-h="' + el.dataset.h + '"][data-v="' + v + '"]', r).focus();
      clearTimeout(p.t); p.t = setTimeout(function () { quota(p).then(function (ok) { if (ok) { toast(p.name + '님 ' + S.year + '년 평일 ' + p.wd.total + '박, 휴일 ' + p.hd.total + '박으로 저장했어요.'); V.refresh(); } }); }, 500);
    },
    hDel: async function (el) { if (!confirm(mdw(el.dataset.d) + ' 공휴일을 지울까요?')) return; try { await rpc('villa_admin_holiday', { p_day: el.dataset.d, p_name: '' }); toast('공휴일을 지웠어요.'); await V.refresh(); hlist(); } catch (e) { toast(e.message, true); } },
    vNew: function () { if (V.dirty && !confirm('저장하지 않은 내용이 있어요. 그냥 나갈까요?')) return; V.dirty = false; villa(true); }, vBack: function () { V.dirty = false; villa(); },
    vDel: async function () { if (!confirm('이 별장과 사진을 지울까요?')) return; try { await rpc('villa_admin_villa_delete', { p_id: S.villa }); V.dirty = false; toast('별장을 지웠어요.'); await V.refresh(); await load(); villa(); } catch (e) { toast(e.message, true); } },
    phMove: async function (el) { var P = vl().photos, id = el.closest('li').dataset.id, i = P.findIndex(function (p) { return p.id === id; }), j = i + +el.dataset.v; P.splice(j, 0, P.splice(i, 1)[0]); photos(); try { await rpc('villa_admin_photo_sort', { p_ids: P.map(function (p) { return p.id; }) }); V.refresh(); } catch (e) { toast(e.message, true); } },
    phDel: async function (el) { if (!confirm('이 사진을 지울까요?')) return; var v = vl(), id = el.closest('li').dataset.id; try { await rpc('villa_admin_photo_delete', { p_id: id }); v.photos = v.photos.filter(function (p) { return p.id !== id; }); photos(); V.refresh(); } catch (e) { toast(e.message, true); } },
    mKind: function (el) { if (V.dirty && !confirm('저장하지 않은 문구가 있어요. 그냥 바꿀까요?')) return; V.dirty = false; S.tpl = el.dataset.v; mail(); },
    mVar: function (el) { var t = $('#m-body'), a = t.selectionStart, b = t.selectionEnd; t.setRangeText(el.dataset.v, a, b, 'end'); t.focus(); V.dirty = true; },
    mTest: async function (el) { var done = busy(el, '보내는 중'); try { var r = await V.mailFn('test', { subject: $('#m-sub').value, body: $('#m-body').value }); toast(r.sent.join(', ') + '로 시험 메일을 보냈어요.'); } catch (e) { toast(e.message, true); } done(); },
    mRetry: async function (el) { var done = busy(el, '보내는 중'); try { await rpc('villa_admin_mail_retry'); var r = await V.mailFn('flush'); toast(r.failed ? '아직 보내지 못한 메일이 있어요. 아래 기록에서 이유를 확인해 주세요.' : r.sent + '통을 보냈어요.', !!r.failed); await load(); mail(); } catch (e) { done(); toast(e.message, true); } }
  });
})();
