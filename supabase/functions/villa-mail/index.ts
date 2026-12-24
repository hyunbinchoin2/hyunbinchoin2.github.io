// =========================================================================
// villa-mail: 엔투별장예약 안내 메일 (Supabase Edge Function)
//   POST /flush       로그인한 직원: 쌓인 메일 보내기(예약·취소 직후 화면이 부름)
//   POST /test        관리자: 화면에서 고치는 중인 문구를 나에게 시험 발송 {subject, body}
//   POST /daily       예약 작업(매일 오전 9시): 입실 전 안내를 넣고 보내기
//   POST /flush-cron  예약 작업(5분마다, 남은 메일이 있을 때만)
// 메일 계정과 예약 키는 C1 리포트 설정(C1_SMTP_*, C1_IMAP_*, C1_CRON_SECRET)을 같이 씁니다. 새로 넣을 값은 없습니다.
// 선택: VILLA_SMTP_HOST/PORT/USER/PASS/TLS, VILLA_MAIL_FROM, VILLA_MAIL_FROM_NAME,
//       VILLA_TEST_TO(시험 중 모든 메일을 이 주소로만), PORTAL_URL, PORTAL_ORIGINS
// 배포: 이름 villa-mail, Verify JWT 끄기(예약 작업은 로그인 없이 예약 키로 부르고, 나머지는 함수가 로그인을 직접 확인)
// =========================================================================
import postgres from 'npm:postgres@3.4.7';

type Sql = ReturnType<typeof postgres>;
type Conn = { read(p: Uint8Array): Promise<number | null>; write(p: Uint8Array): Promise<number>; close(): void };
export interface Deps {
  sql: Sql;
  env: (name: string) => string | undefined;
  verifyUser: (token: string, apikey: string) => Promise<string>;
  connect: (hostname: string, port: number, tls: boolean) => Promise<Conn>;
  startTls: (conn: Conn, hostname: string) => Promise<Conn>;
  now: () => number;
}
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const enc = new TextEncoder();
const dec = new TextDecoder();
const KST_MS = 9 * 3600_000;
const pad = (n: number) => String(n).padStart(2, '0');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
const IO_TIMEOUT = 10_000;
function timeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`${what} 응답이 ${Math.round(ms / 1000)}초 동안 없어요.`)), ms); })]).finally(() => clearTimeout(t));
}
function concat(a: Uint8Array, b: Uint8Array) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }
async function writeAll(conn: Conn, data: Uint8Array) {
  let off = 0;
  while (off < data.length) off += await timeout(conn.write(data.subarray(off)), IO_TIMEOUT, '쓰기');
}
const b64 = (s: string | Uint8Array) => { const u = typeof s === 'string' ? enc.encode(s) : s; let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(bin); };


type Settings = {
  cronSecret: string; smtp: { host: string; port: number; user: string; pass: string; ssl: boolean };
  mail: { from: string; fromName: string; testTo: string }; portalUrl: string; origins: string[];
};
function settings(d: Deps): Settings {
  const e = (k: string, def = '') => (d.env(k) ?? '').trim() || def;
  const port = Number(e('VILLA_SMTP_PORT', e('C1_SMTP_PORT', '465'))) || 465, tlsMode = e('VILLA_SMTP_TLS', e('C1_SMTP_TLS'));
  const user = e('VILLA_SMTP_USER', e('C1_SMTP_USER', e('C1_IMAP_USER')));
  return {
    cronSecret: e('C1_CRON_SECRET'),
    smtp: { host: e('VILLA_SMTP_HOST', e('C1_SMTP_HOST', 'ezsmtp.bizmeka.com')), port, user, pass: d.env('VILLA_SMTP_PASS') || d.env('C1_SMTP_PASS') || d.env('C1_IMAP_PASS') || '',
      ssl: /^(ssl|tls)$/i.test(tlsMode) || (!/^starttls$/i.test(tlsMode) && port === 465) },
    mail: { from: e('VILLA_MAIL_FROM', e('C1_MAIL_FROM', user)), fromName: e('VILLA_MAIL_FROM_NAME', '엔투별장예약'), testTo: e('VILLA_TEST_TO') },
    portalUrl: e('PORTAL_URL', 'https://portal.n2soft.co.kr').replace(/\/+$/, ''),
    origins: e('PORTAL_ORIGINS').split(/[,;\s]+/).filter(Boolean).map((o) => o.replace(/\/+$/, '')),
  };
}

/* ───────── 메일(SMTP) ───────── */
class Reader {
  private buf = new Uint8Array(0);
  constructor(private conn: Conn) {}
  async line(): Promise<string> {
    for (;;) {
      for (let i = 0; i + 1 < this.buf.length; i++) if (this.buf[i] === 13 && this.buf[i + 1] === 10) { const l = this.buf.subarray(0, i); this.buf = this.buf.subarray(i + 2); return dec.decode(l); }
      const chunk = new Uint8Array(8192);
      const n = await timeout(this.conn.read(chunk), 30_000, '메일 서버');
      if (n === null) throw new Error('메일 서버 연결이 끊어졌어요.');
      this.buf = concat(this.buf, chunk.subarray(0, n));
    }
  }
}
function encWord(s: string) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const parts: string[] = []; let cur = '';
  for (const ch of s) { if (enc.encode(cur + ch).length > 42) { parts.push(cur); cur = ch; } else cur += ch; }
  if (cur) parts.push(cur);
  return parts.map((p) => `=?UTF-8?B?${b64(p)}?=`).join('\r\n ');
}
function htmlToText(html: string) {
  return html.replace(/<(style|head|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n').replace(/<\/t[dh]>/gi, '\t').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter((l, i, a) => l || (a[i - 1] ?? '') !== '').join('\r\n').trim();
}
function buildMime(s: Settings, to: string[], subject: string, html: string, now: number) {
  const boundary = 'n2-' + crypto.randomUUID();
  const d = new Date(now + KST_MS), DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const date = `${DAY[d.getUTCDay()]}, ${pad(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0900`;
  const domain = (s.mail.from.split('@')[1] || 'n2soft.co.kr').replace(/[^A-Za-z0-9.-]/g, '');
  const part = (type: string, body: string) => `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body).replace(/.{1,76}/g, '$&\r\n')}`;
  return [`From: ${encWord(s.mail.fromName)} <${s.mail.from}>`, `To: ${to.join(',\r\n ')}`, `Subject: ${encWord(subject.replace(/[\r\n]+/g, ' '))}`, `Date: ${date}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`].join('\r\n') +
    `\r\n\r\n${part('text/plain', htmlToText(html))}${part('text/html', html)}--${boundary}--\r\n`;
}
async function sendMail(d: Deps, s: Settings, to: string[], subject: string, html: string): Promise<string[]> {
  const rcpt = s.mail.testTo ? [s.mail.testTo] : [...new Set(to.filter((x) => EMAIL_RE.test(x)))];
  if (!rcpt.length) throw new Error('받는 사람 메일 주소가 없어요.');
  if (!s.smtp.user || !s.smtp.pass || !s.mail.from) throw new Error('메일 발송 설정이 없어요(C1_SMTP_USER/C1_SMTP_PASS 또는 VILLA_SMTP_USER/VILLA_SMTP_PASS).');
  let conn = await timeout(d.connect(s.smtp.host, s.smtp.port, s.smtp.ssl), 30_000, '메일 서버');
  let r = new Reader(conn);
  const reply = async () => { const lines: string[] = []; for (;;) { const l = await r.line(); lines.push(l.slice(4)); if (l.length < 4 || l[3] !== '-') return { code: Number(l.slice(0, 3)), text: lines.join(' ') }; } };
  const cmd = async (line: string, ok: number[], what = line.split(' ')[0]) => {
    await writeAll(conn, enc.encode(line + '\r\n')); const res = await reply();
    if (!ok.includes(res.code)) throw new Error(`메일 서버가 ${what}을(를) 거절했어요 (${res.code} ${res.text.slice(0, 160)})`);
    return res;
  };
  try {
    const hello = await reply(); if (hello.code !== 220) throw new Error(`메일 서버가 연결을 받지 않았어요 (${hello.code})`);
    let caps = (await cmd('EHLO n2soft-villa-mail', [250])).text.toUpperCase();
    if (!s.smtp.ssl) {
      if (!/\bSTARTTLS\b/.test(caps)) throw new Error('메일 서버가 암호화 연결을 지원하지 않아 보내지 않았어요.');
      await cmd('STARTTLS', [220]); conn = await d.startTls(conn, s.smtp.host); r = new Reader(conn);
      caps = (await cmd('EHLO n2soft-villa-mail', [250])).text.toUpperCase();
    }
    if (/AUTH[ =][^\n]*\bPLAIN\b/.test(caps)) await cmd('AUTH PLAIN ' + b64(`\u0000${s.smtp.user}\u0000${s.smtp.pass}`), [235], '로그인');
    else { await cmd('AUTH LOGIN', [334], '로그인'); await cmd(b64(s.smtp.user), [334], '로그인'); await cmd(b64(s.smtp.pass), [235], '로그인'); }
    await cmd(`MAIL FROM:<${s.mail.from}>`, [250], '보낸 사람');
    for (const x of rcpt) await cmd(`RCPT TO:<${x}>`, [250, 251], `받는 사람 ${x}`);
    await cmd('DATA', [354]);
    const body = buildMime(s, rcpt, (s.mail.testTo ? '[시험] ' : '') + subject, html, d.now()).replace(/^\./gm, '..');
    await writeAll(conn, enc.encode(body + '.\r\n'));
    const res = await reply(); if (res.code !== 250) throw new Error(`메일 서버가 본문을 거절했어요 (${res.code} ${res.text.slice(0, 160)})`);
    try { await cmd('QUIT', [221]); } catch (_) { /* 무시 */ }
    return rcpt;
  } finally { try { conn.close(); } catch (_) { /* 이미 닫힘 */ } }
}

/* ───────── 문구 채우기 ───────── */
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
export function dateText(ymd: string) { const d = new Date(ymd + 'T00:00:00Z'); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${WEEK[d.getUTCDay()]})`; }
/** {이름} 같은 자리를 채웁니다. 모르는 자리는 그대로 두어 잘못 쓴 것을 알아보게 합니다. 한 번만 바꾸므로 값 안의 {…}는 다시 바꾸지 않습니다. */
export function fill(t: string, v: Record<string, string>) { return t.replace(/\{([^{}\n]{1,20})\}/g, (all, k) => Object.hasOwn(v, k.trim()) ? v[k.trim()] : all); }
type Row = {
  id: string; kind: string; to_email: string | null; booking_id: string; name: string; dept: string; is_guest: boolean; check_in: string; check_out: string; nights: number; guests: number; memo: string;
  cancel_reason: string; status: string; villa: string; address: string; directions: string; stay_info: string; access_info: string; access_ok: boolean; access_days: number; cancel_days: number;
};
function values(r: Row): Record<string, string> {
  const access = r.kind === 'access' || r.access_ok ? (r.access_info.trim() || '관리자에게 문의해 주세요.')
    : `입실 ${r.access_days}일 전부터 예약 페이지의 '내 예약'에서 볼 수 있어요.`;
  return { 이름: r.name, 부서: r.dept, 별장: r.villa, 입실일: dateText(r.check_in), 퇴실일: dateText(r.check_out), 박수: String(r.nights), 인원: String(r.guests), 메모: r.memo,
    주소: r.address, 찾아가는길: r.directions.trim(), 이용안내: r.stay_info.trim(), 출입정보: access, 취소사유: r.cancel_reason, 취소기한: String(r.cancel_days) };
}
export function mailHtml(s: Settings, text: string, link = true) {
  const body = esc(text.replace(/\n{3,}/g, '\n\n').trim()).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#bc1d22">${u}</a>`).replace(/\n/g, '<br>');
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#16181b">
<div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border-radius:16px;padding:28px 24px;font-size:15px;line-height:1.7">
<div>${body}</div>
${link ? `<p style="margin:26px 0 0"><a href="${esc(s.portalUrl)}/villa/" style="display:inline-block;background:#16181b;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600">예약 페이지 열기</a></p>` : ''}
</div></div></body></html>`;
}

/* ───────── 쌓인 메일 보내기 ───────── */
async function flush(d: Deps, s: Settings, max = 20) {
  let sent = 0, failed = 0;
  // 보내다 멈춘 것(10분 넘게 '보내는 중')은 다시 시도
  await d.sql`update public.villa_mail set status = 'wait', updated_at = now() where status = 'sending' and updated_at < now() - interval '10 minutes'`;
  for (let i = 0; i < max; i++) {
    // 한 통씩 맡습니다. 동시에 여러 번 불려도 같은 메일을 두 번 보내지 않습니다.
    const [q] = await d.sql<{ id: string; kind: string; booking_id: string | null; to_email: string | null; tries: number }[]>`
      update public.villa_mail set status = 'sending', tries = tries + 1, updated_at = now()
       where id = (select id from public.villa_mail where status = 'wait' and (tries = 0 or updated_at < now() - interval '4 minutes') order by id for update skip locked limit 1)
      returning id, kind, booking_id, to_email, tries`;
    if (!q) break;
    let subject = '';
    try {
      const [r] = await d.sql<Row[]>`
        select b.id as booking_id, b.name, b.dept, b.is_guest, b.check_in::text, b.check_out::text, (b.check_out - b.check_in) as nights, b.guests, b.memo, b.cancel_reason, b.status,
               v.name as villa, v.address, v.directions, v.stay_info, v.access_info, public.villa_access_ok(b) as access_ok, s.access_days, s.cancel_days
          from public.villa_bookings b join public.villas v on v.id = b.villa_id cross join public.villa_settings s where b.id = ${q.booking_id}`;
      // 그 사이 취소된 예약에는 확정·입실·출입 메일을 보내지 않음
      if (!r || (['confirm', 'remind', 'access'].includes(q.kind) && r.status !== 'confirmed')) { await d.sql`update public.villa_mail set status = 'skipped', updated_at = now() where id = ${q.id}`; continue; }
      r.kind = q.kind;
      let html: string, to: string[];
      if (q.kind === 'admin_new' || q.kind === 'admin_cancel') {
        const isNew = q.kind === 'admin_new';
        subject = `[별장 예약] ${r.name}님 ${dateText(r.check_in)} ${r.nights}박 ${isNew ? '예약' : '취소'}`;
        html = mailHtml(s, `${r.name}님(${r.dept})이 ${isNew ? '예약했어요' : '예약을 취소했어요'}.\n\n별장: ${r.villa}\n입실: ${dateText(r.check_in)}\n퇴실: ${dateText(r.check_out)} (${r.nights}박)\n인원: ${r.guests}명${r.memo ? '\n메모: ' + r.memo : ''}`);
        to = (await d.sql<{ email: string }[]>`select email from public.members where role = 'admin' and active order by email`).map((x) => x.email);
      } else {
        const [t] = await d.sql<{ subject: string; body: string }[]>`select subject, body from public.villa_templates where kind = ${q.kind}`;
        const v = values(r); subject = fill(t.subject, v);
        html = mailHtml(s, fill(t.body, v), !r.is_guest); to = [q.to_email ?? ''];
      }
      await sendMail(d, s, to, subject, html);
      await d.sql`update public.villa_mail set status = 'sent', error = null, subject = ${subject}, updated_at = now() where id = ${q.id}`;
      sent++;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      console.error('villa-mail', q.kind, msg);
      await d.sql`update public.villa_mail set status = ${q.tries >= 3 ? 'failed' : 'wait'}, error = ${msg}, subject = ${subject || null}, updated_at = now() where id = ${q.id}`;
      failed++;
    }
  }
  return { sent, failed };
}
/** 입실 N일 전(지난 며칠을 놓쳤어도 입실일 전까지) 확정 예약에 안내를 한 번만 넣습니다. */
async function queueReminders(d: Deps) {
  const rows = await d.sql`
    insert into public.villa_mail (booking_id, kind, to_email)
    select b.id, 'remind', b.email from public.villa_bookings b cross join public.villa_settings s
     where b.status = 'confirmed' and b.email is not null and (select enabled from public.villa_templates where kind = 'remind')
       and b.check_in - public.villa_today() between 0 and s.remind_days
       and not exists (select 1 from public.villa_mail q where q.booking_id = b.id and q.kind = 'remind' and q.status <> 'skipped')
    returning id`;
  return rows.length;
}

/* ───────── 요청 처리 ───────── */
function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0;
}
export async function handle(req: Request, d: Deps): Promise<Response> {
  const s = settings(d);
  const origin = (req.headers.get('origin') ?? '').replace(/\/+$/, '');
  const headers = {
    'Access-Control-Allow-Origin': !s.origins.length ? '*' : s.origins.includes(origin) ? origin : s.origins[0], 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region', 'Content-Type': 'application/json; charset=utf-8',
  };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST로 불러 주세요.');
    const path = new URL(req.url).pathname.replace(/^.*?\/villa-mail/, '').replace(/\/+$/, '') || '/';
    let out: unknown;
    if (path === '/daily' || path === '/flush-cron') {
      if (s.cronSecret.length < 32) throw new HttpError(500, '예약 키(C1_CRON_SECRET)가 설정되지 않았어요.');
      if (!sameSecret(req.headers.get('x-villa-cron-secret') ?? '', s.cronSecret)) throw new HttpError(401, '예약 키가 맞지 않아요.');
      const queued = path === '/daily' ? await queueReminders(d) : 0;
      out = { queued, ...await flush(d, s, 40) };
    } else {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
      const email = token ? await d.verifyUser(token, req.headers.get('apikey') ?? '') : '';
      const [m] = email ? await d.sql<{ role: string; name: string; dept: string }[]>`select role, name, dept from public.members where email = ${email} and active` : [];
      if (!m) throw new HttpError(401, '로그인이 필요해요. 포털에서 다시 로그인해 주세요.');
      if (path === '/flush') out = await flush(d, s);
      else if (path === '/test') {
        if (m.role !== 'admin') throw new HttpError(403, '포털 관리자만 할 수 있어요.');
        const body = await req.json().catch(() => ({})) as Record<string, unknown>;
        const subject = String(body.subject ?? '').slice(0, 200).trim(), text = String(body.body ?? '').slice(0, 5000);
        if (!subject || !text.trim()) throw new HttpError(400, '제목과 내용을 모두 넣어 주세요.');
        const day = (n: number) => new Date(d.now() + KST_MS + n * 86400_000).toISOString().slice(0, 10);
        const [v] = await d.sql`select name, address, directions, stay_info, access_info from public.villas order by active desc, sort limit 1`;
        const val = values({ kind: 'access', name: m.name, dept: m.dept, villa: v?.name ?? '엔투별장', check_in: day(7), check_out: day(9), nights: 2, guests: 4, memo: '시험 메모', cancel_reason: '시험 사유',
          address: v?.address ?? '', directions: v?.directions ?? '', stay_info: v?.stay_info ?? '', access_info: v?.access_info ?? '', access_ok: true, access_days: 3, cancel_days: 3 } as Row);
        out = { sent: await sendMail(d, s, [email], '[시험] ' + fill(subject, val), mailHtml(s, fill(text, val))) };
      } else throw new HttpError(404, '없는 주소예요.');
    }
    return new Response(JSON.stringify(out), { status: 200, headers });
  } catch (e) {
    if (e instanceof HttpError) return new Response(JSON.stringify({ message: e.message }), { status: e.status, headers });
    console.error('villa-mail', e);
    return new Response(JSON.stringify({ message: '처리하지 못했어요: ' + String((e as Error)?.message ?? '').slice(0, 200) }), { status: 500, headers });
  }
}

/* ───────── 실제 실행 ───────── */
let realDeps: Deps | null = null;
function makeRealDeps(): Deps {
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  return {
    sql: postgres(Deno.env.get('SUPABASE_DB_URL') ?? '', { prepare: false, max: 3, idle_timeout: 20, onnotice: () => {} }),
    env: (k) => Deno.env.get(k),
    async verifyUser(token, apikey) {
      const key = Deno.env.get('SUPABASE_ANON_KEY') || apikey;
      if (!supabaseUrl || !key) return '';
      const r = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
      if (!r.ok) return '';
      const j = await r.json().catch(() => null);
      return String(j?.email ?? '').toLowerCase();
    },
    connect: (hostname, port, tls) => tls ? Deno.connectTls({ hostname, port }) : Deno.connect({ hostname, port }),
    // deno-lint-ignore no-explicit-any
    startTls: (conn, hostname) => Deno.startTls(conn as any, { hostname }),
    now: () => Date.now(),
  };
}
// 테스트에서는 이 파일을 불러 handle()만 씁니다.
if (!(globalThis as { VILLAMAIL_TEST?: boolean }).VILLAMAIL_TEST) {
  Deno.serve((req) => handle(req, realDeps ??= makeRealDeps()));
}
