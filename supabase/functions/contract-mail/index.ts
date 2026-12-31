// =========================================================================
// contract-mail: 계약·계산서 알림 메일 (Supabase Edge Function)
//   POST /daily  예약 작업(평일 오전 8시 30분)
//     월요일: 지금 늦은 건과 7일 안에 챙길 건을 모두 모아서
//     화~금: 기한(발행 예정일, 입금·지급 기한)이 어제여서 오늘 처음 늦어진 건만. 주말에 처음 늦어진 건은 월요일 메일에 들어감
//   POST /test   접근 권한이 있는 사람: 지금 기준 알림 메일을 나에게 시험 발송
// 받는 사람: 접근 권한이 있는 사람 모두(같은 내용). 보낼 것이 없으면 보내지 않음.
// 메일 계정과 예약 키는 C1 리포트 설정(C1_SMTP_*, C1_IMAP_*, C1_CRON_SECRET)을 같이 씁니다. 새로 넣을 값은 없습니다.
// 선택: CONTRACT_SMTP_HOST/PORT/USER/PASS/TLS, CONTRACT_MAIL_FROM, CONTRACT_MAIL_FROM_NAME, CONTRACT_TEST_TO, PORTAL_URL, PORTAL_ORIGINS
// 배포: 이름 contract-mail, Verify JWT 끄기(예약 작업은 예약 키로, 시험 발송은 함수가 로그인을 직접 확인)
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
  const port = Number(e('CONTRACT_SMTP_PORT', e('C1_SMTP_PORT', '465'))) || 465, tlsMode = e('CONTRACT_SMTP_TLS', e('C1_SMTP_TLS'));
  const user = e('CONTRACT_SMTP_USER', e('C1_SMTP_USER', e('C1_IMAP_USER')));
  return {
    cronSecret: e('C1_CRON_SECRET'),
    smtp: { host: e('CONTRACT_SMTP_HOST', e('C1_SMTP_HOST', 'ezsmtp.bizmeka.com')), port, user, pass: d.env('CONTRACT_SMTP_PASS') || d.env('C1_SMTP_PASS') || d.env('C1_IMAP_PASS') || '',
      ssl: /^(ssl|tls)$/i.test(tlsMode) || (!/^starttls$/i.test(tlsMode) && port === 465) },
    mail: { from: e('CONTRACT_MAIL_FROM', e('C1_MAIL_FROM', user)), fromName: e('CONTRACT_MAIL_FROM_NAME', '엔투소프트 계약 알림'), testTo: e('CONTRACT_TEST_TO') },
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
  if (!s.smtp.user || !s.smtp.pass || !s.mail.from) throw new Error('메일 발송 설정이 없어요(C1_SMTP_USER/C1_SMTP_PASS 또는 CONTRACT_SMTP_USER/CONTRACT_SMTP_PASS).');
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
    let caps = (await cmd('EHLO n2soft-contract-mail', [250])).text.toUpperCase();
    if (!s.smtp.ssl) {
      if (!/\bSTARTTLS\b/.test(caps)) throw new Error('메일 서버가 암호화 연결을 지원하지 않아 보내지 않았어요.');
      await cmd('STARTTLS', [220]); conn = await d.startTls(conn, s.smtp.host); r = new Reader(conn);
      caps = (await cmd('EHLO n2soft-contract-mail', [250])).text.toUpperCase();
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

/* ───────── 알림 내용 ───────── */
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const day = (s: string) => Math.round(Date.parse(s + 'T00:00:00Z') / 86400_000);
const md = (s: string) => { const d = new Date(s + 'T00:00:00Z'); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${WEEK[d.getUTCDay()]})`; };
const iso = (n: number) => new Date(n * 86400_000).toISOString().slice(0, 10);
export type Item = { kind: 'sale' | 'buy'; partner: string; name: string; manager: string | null; label: string; due: string; total: number; pay_days: number; invoice_on: string | null; paid_on: string | null };
type Row = Item & { n: number; when: string };
/** 회차를 네 묶음으로. n: 오늘부터 남은 날(음수면 지난 날). 다가오는 것은 7일 안만 */
export function group(items: Item[], today: string) {
  const t = day(today), g: Record<'lateInv' | 'latePay' | 'soonInv' | 'soonPay', Row[]> = { lateInv: [], latePay: [], soonInv: [], soonPay: [] };
  for (const i of items) {
    if (!i.invoice_on) { const n = day(i.due) - t; if (n <= 7) (n < 0 ? g.lateInv : g.soonInv).push({ ...i, n, when: i.due }); }
    else if (!i.paid_on) { const when = iso(day(i.invoice_on) + i.pay_days), n = day(when) - t; if (n <= 7) (n < 0 ? g.latePay : g.soonPay).push({ ...i, n, when }); }
  }
  for (const k of Object.keys(g) as (keyof typeof g)[]) g[k].sort((a, b) => a.n - b.n);
  return g;
}
export const monday = (today: string) => new Date(today + 'T00:00:00Z').getUTCDay() === 1;
/** 오늘 처음 늦어진 것만 */
export const firstLate = (g: ReturnType<typeof group>): ReturnType<typeof group> => ({ lateInv: g.lateInv.filter((x) => x.n === -1), latePay: g.latePay.filter((x) => x.n === -1), soonInv: [], soonPay: [] });
const count = (g: ReturnType<typeof group>) => g.lateInv.length + g.latePay.length + g.soonInv.length + g.soonPay.length;
const left = (n: number) => n < 0 ? `${-n}일 지남` : n === 0 ? '오늘' : `${n}일 남음`;
export function digest(s: Settings, g: ReturnType<typeof group>, weekly: boolean) {
  const late = g.lateInv.length + g.latePay.length, soon = g.soonInv.length + g.soonPay.length;
  const subject = !weekly ? `[계약·계산서] 오늘부터 지연 ${late}건` : `[계약·계산서] 이번 주 챙길 것: ${late ? `지연 ${late}건` : ''}${late && soon ? ', ' : ''}${soon ? `7일 안에 할 일 ${soon}건` : ''}${late + soon ? '' : '챙길 것이 없어요'}`;
  const sec = (title: string, rows: Row[], red: boolean) => !rows.length ? '' : `<h2 style="font-size:16px;margin:24px 0 6px;color:${red ? '#bc1d22' : '#16181b'}">${title} ${rows.length}건</h2>` +
    rows.map((r) => `<div style="padding:10px 0;border-bottom:1px solid #e6e8eb"><b>${esc(r.partner)}</b> ${esc(r.name)}<br>${r.kind === 'sale' ? '매출' : '매입'} ${esc(r.label)}, ${r.total.toLocaleString('ko-KR')}원(VAT 포함)${r.manager ? `, 담당 ${esc(r.manager)}` : ''}<br><span style="color:${red ? '#bc1d22' : '#5b626b'}">${md(r.when)}, ${left(r.n)}</span></div>`).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#16181b">
<div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border-radius:16px;padding:28px 24px;font-size:15px;line-height:1.6">
<div>${!weekly ? '어제까지였는데 아직 체크되지 않은 건이에요. 처리했으면 페이지에서 체크해 주세요.' : late ? '늦어진 건이 있어요. 처리했으면 페이지에서 체크해 주세요.' : soon ? '일주일 안에 챙길 건이에요.' : '지금은 늦었거나 일주일 안에 챙길 건이 없어요.'}</div>
${sec('계산서 발행·수취 지연', g.lateInv, true)}${sec('입금·지급 지연', g.latePay, true)}${sec('곧 계산서를 주고받을 건', g.soonInv, false)}${sec('곧 입금·지급될 건', g.soonPay, false)}
<p style="margin:26px 0 0"><a href="${esc(s.portalUrl)}/contract/" style="display:inline-block;background:#16181b;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600">확인하고 체크하기</a></p>
<p style="margin:18px 0 0;font-size:13px;color:#5b626b">계약·계산서 페이지를 볼 수 있는 분 모두에게 보내는 메일이에요. 다른 사람에게 전달하지 말아 주세요.</p>
</div></div></body></html>`;
  return { subject, html };
}
async function load(d: Deps) {
  const [t] = await d.sql<{ today: string }[]>`select public.ct_today()::text as today`;
  const items = (await d.sql<(Omit<Item, 'total'> & { total: string })[]>`
    select c.kind, c.partner, c.name, (select name from public.members where email = c.manager) as manager, i.label, i.due_date::text as due, (i.supply + i.vat)::text as total, i.pay_days, i.invoice_on::text, i.paid_on::text
      from public.ct_items i join public.ct_contracts c on c.id = i.contract_id and c.deleted_at is null where i.invoice_on is null or i.paid_on is null`).map((x) => ({ ...x, total: Number(x.total) })) as Item[];
  const people = (await d.sql<{ email: string }[]>`select a.email from public.ct_access a join public.members m on m.email = a.email and m.active order by 1`).map((x) => x.email);
  return { today: t.today, items, people };
}
async function daily(d: Deps, s: Settings) {
  const { today, items, people } = await load(d), weekly = monday(today); let sent = 0, failed = 0;
  const now = group(items, today), g = weekly ? now : firstLate(now); if (!count(g)) return { sent, failed };
  const m = digest(s, g, weekly);
  for (const email of people) {
    const [done] = await d.sql`select 1 from public.ct_mail where day = ${today} and email = ${email} and ok`; if (done) continue;
    try { await sendMail(d, s, [email], m.subject, m.html); await d.sql`insert into public.ct_mail (day, email, ok) values (${today}, ${email}, true) on conflict do nothing`; sent++; }
    catch (e) { const msg = String((e as Error)?.message ?? e).slice(0, 300); console.error('contract-mail', msg); await d.sql`insert into public.ct_mail (day, email, ok, error) values (${today}, ${email}, false, ${msg})`; failed++; }
  }
  return { sent, failed };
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
    const path = new URL(req.url).pathname.replace(/^.*?\/contract-mail/, '').replace(/\/+$/, '') || '/';
    let out: unknown;
    if (path === '/daily') {
      if (s.cronSecret.length < 32) throw new HttpError(500, '예약 키(C1_CRON_SECRET)가 설정되지 않았어요.');
      if (!sameSecret(req.headers.get('x-contract-cron-secret') ?? '', s.cronSecret)) throw new HttpError(401, '예약 키가 맞지 않아요.');
      out = await daily(d, s);
    } else if (path === '/test') {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
      const email = token ? await d.verifyUser(token, req.headers.get('apikey') ?? '') : '';
      const { today, items, people } = await load(d);
      if (!email || !people.includes(email)) throw new HttpError(404, '페이지를 찾을 수 없어요.');
      const m = digest(s, group(items, today), true);
      out = { sent: await sendMail(d, s, [email], '[시험] ' + m.subject, m.html) };
    } else throw new HttpError(404, '없는 주소예요.');
    return new Response(JSON.stringify(out), { status: 200, headers });
  } catch (e) {
    if (e instanceof HttpError) return new Response(JSON.stringify({ message: e.message }), { status: e.status, headers });
    console.error('contract-mail', e);
    return new Response(JSON.stringify({ message: '처리하지 못했어요. 잠시 뒤 다시 해 주세요.' }), { status: 500, headers });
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
if (!(globalThis as { CONTRACTMAIL_TEST?: boolean }).CONTRACTMAIL_TEST) {
  Deno.serve((req) => handle(req, realDeps ??= makeRealDeps()));
}
