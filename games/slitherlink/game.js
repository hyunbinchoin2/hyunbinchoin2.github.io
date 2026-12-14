/* 슬리더링크
   판: 가로 w칸 × 세로 h칸, 점은 (w+1)×(h+1)개.
   변 번호(서버의 정답 지문과 같은 순서): 가로 변 (r, c) = r*w + c  (r: 0..h, c: 0..w-1)
                                          세로 변 (r, c) = (h+1)*w + r*(w+1) + c  (r: 0..h-1, c: 0..w)
   정답: 변마다 선이면 '1', 아니면 '0'을 이은 글자. 서버는 이 글자의 sha256만 비교합니다.
   힌트 기능은 없습니다. 숫자 둘레의 선 수가 숫자와 같아지면 숫자만 옅게 바뀝니다. */
(function () {
  'use strict';
  var SVGNS = 'http://www.w3.org/2000/svg';

  function mount(root, opt) {
    var P = opt.puzzle || {}, w = P.w | 0, h = P.h | 0, clues = String(P.clues || '');
    if (!w || !h || clues.length !== w * h) { root.textContent = '문제를 읽지 못했어요.'; return { reset: function () {}, lock: function () {}, destroy: function () {} }; }
    var NH = (h + 1) * w, N = NH + h * (w + 1);
    var E = new Uint8Array(N);   // 0 빈칸, 1 선, 2 X
    var locked = false;
    if (opt.saved && typeof opt.saved === 'string' && opt.saved.length === N && /^[012]+$/.test(opt.saved)) for (var i = 0; i < N; i++) E[i] = +opt.saved[i];

    var Hi = function (r, c) { return r * w + c; }, Vi = function (r, c) { return NH + r * (w + 1) + c; };
    function ends(e) { if (e < NH) { var r = Math.floor(e / w), c = e % w; return [r, c, r, c + 1]; } var k = e - NH, r2 = Math.floor(k / (w + 1)), c2 = k % (w + 1); return [r2, c2, r2 + 1, c2]; }
    function cellEdges(r, c) { return [Hi(r, c), Hi(r + 1, c), Vi(r, c), Vi(r, c + 1)]; }
    function dotEdges(r, c) { var a = []; if (c > 0) a.push(Hi(r, c - 1)); if (c < w) a.push(Hi(r, c)); if (r > 0) a.push(Vi(r - 1, c)); if (r < h) a.push(Vi(r, c)); return a; }

    /* ── 그리기 ── */
    var pad = 0.45, svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', (-pad) + ' ' + (-pad) + ' ' + (w + 2 * pad) + ' ' + (h + 2 * pad));
    svg.setAttribute('class', 'sl-board sl-' + (w <= 5 ? 's' : w <= 7 ? 'm' : 'l'));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '슬리더링크 ' + w + '×' + h + ' 판. 변을 눌러 선을 긋습니다.');
    function el(tag, attrs, parent) { var x = document.createElementNS(SVGNS, tag); for (var k in attrs) x.setAttribute(k, attrs[k]); (parent || svg).appendChild(x); return x; }
    el('rect', { x: -pad, y: -pad, width: w + 2 * pad, height: h + 2 * pad, fill: 'transparent' });
    var gX = el('g', { class: 'sl-x' }), gLine = el('g', { class: 'sl-line' }), gDot = el('g', { class: 'sl-dot' }), gNum = el('g', { class: 'sl-num' });
    var lines = [], xs = [], nums = [];
    for (var e = 0; e < N; e++) {
      var q = ends(e);
      lines[e] = el('line', { x1: q[1], y1: q[0], x2: q[3], y2: q[2] }, gLine);
      var mx = (q[1] + q[3]) / 2, my = (q[0] + q[2]) / 2, s = 0.09;
      xs[e] = el('path', { d: 'M' + (mx - s) + ' ' + (my - s) + 'L' + (mx + s) + ' ' + (my + s) + 'M' + (mx + s) + ' ' + (my - s) + 'L' + (mx - s) + ' ' + (my + s) }, gX);
    }
    for (var r = 0; r <= h; r++) for (var c = 0; c <= w; c++) el('circle', { cx: c, cy: r, r: 0.075 }, gDot);
    for (r = 0; r < h; r++) for (c = 0; c < w; c++) {
      var ch = clues[r * w + c];
      if (ch >= '0' && ch <= '3') { var t = el('text', { x: c + 0.5, y: r + 0.5 }, gNum); t.textContent = ch; nums.push({ el: t, r: r, c: c, k: +ch }); }
    }
    root.appendChild(svg);

    function paint() {
      for (var e = 0; e < N; e++) {
        lines[e].style.display = E[e] === 1 ? '' : 'none';
        xs[e].style.display = E[e] === 2 ? '' : 'none';
      }
      nums.forEach(function (n) {
        var k = 0; cellEdges(n.r, n.c).forEach(function (e) { if (E[e] === 1) k++; });
        n.el.classList.toggle('ok', k === n.k);
      });
    }

    /* ── 다 풀었는지(숫자, 점마다 선 0개나 2개, 고리 하나) ── */
    function solved() {
      for (var i = 0; i < nums.length; i++) { var k = 0, n = nums[i]; cellEdges(n.r, n.c).forEach(function (e) { if (E[e] === 1) k++; }); if (k !== n.k) return false; }
      var on = 0, first = -1;
      for (var r = 0; r <= h; r++) for (var c = 0; c <= w; c++) { var d = 0; dotEdges(r, c).forEach(function (e) { if (E[e] === 1) d++; }); if (d !== 0 && d !== 2) return false; }
      for (var e = 0; e < N; e++) if (E[e] === 1) { on++; if (first < 0) first = e; }
      if (!on) return false;
      // 한 고리인지: 첫 선에서 따라가 몇 개를 지나는지 셈
      var seen = new Uint8Array(N), q0 = ends(first), cur = [q0[0], q0[1]], prev = first, count = 1; seen[first] = 1;
      var target = [q0[2], q0[3]];
      while (!(cur[0] === target[0] && cur[1] === target[1])) {
        var nx = -1, de = dotEdges(cur[0], cur[1]);
        for (var j = 0; j < de.length; j++) if (E[de[j]] === 1 && de[j] !== prev) { nx = de[j]; break; }
        if (nx < 0 || seen[nx]) return false;
        seen[nx] = 1; count++; prev = nx;
        var qq = ends(nx); cur = (qq[0] === cur[0] && qq[1] === cur[1]) ? [qq[2], qq[3]] : [qq[0], qq[1]];
      }
      return count === on;
    }
    function changed() {
      paint();
      var st = ''; for (var i = 0; i < N; i++) st += E[i];
      opt.onChange && opt.onChange(st);
      if (solved()) { var a = ''; for (var j = 0; j < N; j++) a += E[j] === 1 ? '1' : '0'; opt.onSolved && opt.onSolved(a); }
    }

    /* ── 손가락·마우스 ── */
    function pt(ev) { var m = svg.getScreenCTM(); if (!m) return null; var p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; p = p.matrixTransform(m.inverse()); return { x: p.x, y: p.y }; }
    function nearestEdge(p) {
      var best = -1, bd = 0.42;
      var r = Math.round(p.y), c = Math.floor(p.x);
      if (r >= 0 && r <= h && c >= 0 && c < w) { var d = Math.abs(p.y - r); if (d < bd) { bd = d; best = Hi(r, c); } }
      r = Math.floor(p.y); c = Math.round(p.x);
      if (r >= 0 && r < h && c >= 0 && c <= w) { var d2 = Math.abs(p.x - c); if (d2 < bd) { bd = d2; best = Vi(r, c); } }
      return best;
    }
    function nearDot(p) { var r = Math.round(p.y), c = Math.round(p.x); if (r < 0 || r > h || c < 0 || c > w) return null; return Math.hypot(p.x - c, p.y - r) < 0.34 ? [r, c] : null; }
    function between(a, b) {
      if (a[0] === b[0] && Math.abs(a[1] - b[1]) === 1) return Hi(a[0], Math.min(a[1], b[1]));
      if (a[1] === b[1] && Math.abs(a[0] - b[0]) === 1) return Vi(Math.min(a[0], b[0]), a[1]);
      return -1;
    }
    var drag = null;
    svg.addEventListener('pointerdown', function (ev) {
      if (locked || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      var p = pt(ev); if (!p) return;
      ev.preventDefault();
      try { svg.setPointerCapture(ev.pointerId); } catch (x) {}
      drag = { id: ev.pointerId, start: p, dot: nearDot(p), moved: false, mode: 0, right: ev.button === 2 };
    });
    svg.addEventListener('pointermove', function (ev) {
      if (!drag || ev.pointerId !== drag.id || locked) return;
      var p = pt(ev); if (!p) return;
      var d = nearDot(p);
      if (!d) return;
      if (!drag.dot) { drag.dot = d; return; }
      if (d[0] === drag.dot[0] && d[1] === drag.dot[1]) return;
      var e = between(drag.dot, d);
      drag.dot = d;
      if (e < 0) return;
      if (!drag.mode) drag.mode = E[e] === 1 ? 'erase' : 'draw';   // 첫 변이 선이면 지우며 끌고, 아니면 그으며 끔
      drag.moved = true;
      E[e] = drag.mode === 'draw' ? 1 : 0;
      changed();
    });
    function up(ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      var dd = drag; drag = null;
      if (locked || dd.moved) return;
      var e = nearestEdge(dd.start);
      if (e < 0) return;
      E[e] = dd.right ? (E[e] === 2 ? 0 : 2) : (E[e] + 1) % 3;   // 누름: 선 → X → 빈칸 (오른쪽 단추: X)
      changed();
    }
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', function () { drag = null; });
    svg.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    paint();
    return {
      reset: function () { if (locked) return; E.fill(0); changed(); },
      lock: function () { locked = true; svg.classList.add('done'); },
      destroy: function () { locked = true; svg.remove(); }
    };
  }

  window.N2G.register('slitherlink', { mount: mount });
})();
