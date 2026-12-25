/* 경단 꼬치 가게: 받은 웹 버전(게임 규칙, 그림, 조작)을 미니게임 틀에 맞춘 것
   - 점수는 서버가 계산합니다. 화면은 옮긴 순서(log)만 보냅니다: '꼬치-꼬치', u(되돌리기), h(힌트), a(빈 꼬치)
   - 아래 규칙(CAP, flavors, deal, points, 아이템 개수)을 바꾸면 supabase/upgrade-gyeongdan.sql의
     문제 목록과 gd_finish도 같이 바꿔야 합니다. */
(function(){
'use strict';
/* 게임 규칙: 난이도, 문제 만들기, 풀이 검사, 점수 */
const CAP=4;
const rnd=s=>()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
// 스테이지별 맛 개수: 난이도를 바꾸려면 여기만 고치면 돼요
const flavors=n=>n<3?3:n<5?4:n<9?5:n<15?6:n<23?7:n<35?8:9;
const full=t=>t.length===CAP&&t.every(c=>c===t[0]);
const same=t=>t.every(c=>c===t[0]);
// 풀이 탐색: 해답(이동 목록) / null(해답 없음) / undefined(탐색 한도 초과)
function solve(start,limit=60000){
  const seen=new Set(),path=[];let left=limit,over=false;
  const key=T=>T.map(t=>t.join('')).sort().join('|');
  const go=T=>{
    if(T.every(t=>!t.length||full(t)))return true;
    const k=key(T);if(seen.has(k))return false;seen.add(k);
    if(--left<0){over=true;return false}
    const mv=[];
    T.forEach((a,i)=>{
      if(!a.length||full(a))return;
      const c=a[a.length-1];let r=1;while(a[a.length-1-r]===c)r++;
      let empty=false;
      T.forEach((b,j)=>{
        if(i===j||b.length===CAP)return;
        if(!b.length){if(empty||same(a))return;empty=true;mv.push([i,j,r,5])}
        else if(b[b.length-1]===c){const n=Math.min(r,CAP-b.length);mv.push([i,j,n,n===r?0:3])}
      });
    });
    mv.sort((x,y)=>x[3]-y[3]);
    for(const[i,j,n]of mv){
      const U=T.slice();U[i]=T[i].slice(0,-n);U[j]=T[j].concat(T[i].slice(-n));
      path.push([i,j]);if(go(U))return true;path.pop();if(over)return false;
    }
    return false;
  };
  return go(start)?path:over?undefined:null;
}
// 같은 번호는 누구에게나 같은 문제. 풀 수 있는 문제만 나와요
function deal(stage){
  const n=flavors(stage);
  for(let k=0;;k++){
    const r=rnd(stage*7919+k*104729),pick=[...Array(10).keys()];
    const shuf=a=>{for(let i=a.length-1;i>0;i--){const j=r()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
    const fl=shuf(pick).slice(0,n),bag=shuf(fl.flatMap(c=>Array(CAP).fill(c))),T=[];
    for(let i=0;i<n;i++)T.push(bag.slice(i*CAP,i*CAP+CAP));
    if(T.some(same))continue;
    T.push([],[]);
    if(!solve(T,20000))continue;
    // 콩고물 경단: 6번째 주문부터 세 판에 한 번, 맨 위로 올라와야 맛이 보여요
    const hide=stage>=6&&stage%3===0?Math.min(.75,.3+stage/100):0;
    return{fl,tubes:T.map(t=>t.map((c,i)=>({c,h:i<t.length-1&&r()<hide?1:0})))};
  }
}
// 점수: 맛 개수 x 100 + 적게 옮긴 보너스 + 아이템을 안 쓴 보너스 50. 주문마다 가장 높은 점수만 더해요
const points=(n,moves,clean)=>n*100+Math.max(0,n*60-moves*10)+(clean?50:0);
const HTML=`<div class="gd-head">
  <button type="button" id="gd-set" aria-label="설정 열기"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
  <button type="button" id="gd-cup" aria-label="내 기록"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v6a5 5 0 0 1-10 0zM7 6H3c0 4 2 5 4 5M17 6h4c0 4-2 5-4 5M12 15v5M8 20h8"/></svg></button>
  <b class="gd-name">경단 꼬치 가게</b><p id="gd-stage">1번째 주문</p>
</div>
<div class="gd-awn"></div>
<div class="gd-pts"><span>지금 완성하면 <b id="gd-now">0점</b></span><span>내 총점 <b id="gd-sum1">0점</b></span></div>
<div id="gd-guests" aria-label="기다리는 손님"></div>
<div class="gd-shelf"></div>

<div class="gd-main"><div id="gd-board"></div><div id="gd-msg" role="status"></div></div>
<div class="gd-nav"><div>
  <button type="button" id="gd-undo"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10H9"/></svg>되돌리기<b></b></button>
  <button type="button" id="gd-hint"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17c0-3-3-4-3-8a6 6 0 0 1 12 0c0 4-3 5-3 8zM10 21h4"/></svg>힌트<b></b></button>
  <button type="button" id="gd-add"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M8 3v18M13 12h8M17 8v8"/></svg>빈 꼬치<b></b></button>
  <button type="button" id="gd-again"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12a7 7 0 1 1-2-5l2 2M19 4v5h-5"/></svg>처음부터</button>
</div></div>

<div class="gd-pop" id="gd-win" role="dialog" aria-modal="true" aria-labelledby="gd-wt"><div class="gd-card">
  <div id="gd-party"></div><h2 id="gd-wt">주문 완료!</h2><p id="gd-wp"></p><button type="button" class="gd-big" id="gd-next">다음 손님 받기</button><button type="button" class="gd-sub" id="gd-wr">내 기록 보기</button></div></div>
<div class="gd-pop" id="gd-opt" role="dialog" aria-modal="true" aria-labelledby="gd-ot"><div class="gd-card">
  <h2 id="gd-ot">설정</h2>
  <div class="gd-row">게임 방법<button type="button" class="gd-sw" id="gd-help">보기</button></div>
  <div class="gd-row">소리<button type="button" class="gd-sw" id="gd-snd"></button></div>
  <div class="gd-row">진동<button type="button" class="gd-sw" id="gd-vib"></button></div>
  <div class="gd-row">주문 고르기<div class="gd-step"><button type="button" id="gd-pv" aria-label="이전 주문">&lt;</button><span id="gd-pn"></span><button type="button" id="gd-nx" aria-label="다음 주문">&gt;</button></div></div>
  <button type="button" class="gd-big" id="gd-go">가게로 돌아가기</button></div></div>

<div class="gd-pop" id="gd-guide" role="dialog" aria-modal="true" aria-labelledby="gd-gt"><div class="gd-card gd-long">
  <h2 id="gd-gt">게임 방법</h2>
  <div class="gd-yes1"><strong>모든 주문은 '빈 꼬치 추가' 없이도 깰 수 있어요</strong>처음에 주는 빈 꼬치 2개만으로 풀리는 문제만 나와요. 막혔다면 옮기는 순서를 바꿔 보세요.</div>
  <ul class="gd-how" id="gd-how"></ul>
  <button type="button" class="gd-big" data-close>알겠어요</button></div></div>
<div class="gd-pop" id="gd-rank" role="dialog" aria-modal="true" aria-labelledby="gd-rt"><div class="gd-card gd-long">
  <h2 id="gd-rt">내 기록</h2>
  <p class="gd-tot" id="gd-tot"></p><p class="gd-cen" id="gd-sum"></p>
  <ol id="gd-tops"></ol>
  <p class="gd-cen" style="margin:12px 0 0;font-size:15px">총점은 주문마다 가장 높은 점수를 더한 값이고, 순위표에 올라가요. 하던 판은 이 브라우저에서만 이어져요.</p>
  <button type="button" class="gd-sub" data-close>닫기</button></div></div>`;
if(!document.querySelector('link[data-gd]')){const l=document.createElement('link');l.rel='stylesheet';l.dataset.gd='1';l.href='gyeongdan/style.css?v=2';document.head.appendChild(l)}
N2G.register('gyeongdan',{mount(root,o){
const el=document.createElement('div');el.className='gd';el.innerHTML=HTML;root.appendChild(el);
const $=i=>el.querySelector('#gd-'+i);
const NAME=['쑥','딸기','단호박','흑임자','자색고구마','백설기','블루베리','팥','박하','유자'];
const COL=[['#7dbb4f','#558f33'],['#ff8fae','#dd5a80'],['#ffa22e','#d97510'],['#716a80','#4b455a'],['#a06ad0','#7644a6'],['#fffdf5','#dccfb6'],['#5e93ee','#3766c2'],['#b34a3e','#842e27'],['#3cc4ae','#1b917f'],['#ffe54a','#d8b414']];
const TOP=[
 '<path d="M50 34C36 30 34 16 50 8c16 8 14 22 0 26zM50 12v20" fill="#c9ec9d" stroke="#3f7022" stroke-width="3"/>',
 '<g fill="#fff3c4"><ellipse cx="30" cy="30" rx="3" ry="5"/><ellipse cx="50" cy="20" rx="3" ry="5"/><ellipse cx="70" cy="30" rx="3" ry="5"/><ellipse cx="50" cy="38" rx="3" ry="5"/><ellipse cx="18" cy="52" rx="3" ry="5"/><ellipse cx="82" cy="52" rx="3" ry="5"/></g>',
 '<path d="M50 5v32M32 10q-9 12-7 28M68 10q9 12 7 28" fill="none" stroke="#b95d08" stroke-width="5" stroke-linecap="round"/>',
 '<g fill="#fff"><circle cx="28" cy="28" r="3.5"/><circle cx="42" cy="16" r="3.5"/><circle cx="56" cy="30" r="3.5"/><circle cx="68" cy="18" r="3.5"/><circle cx="78" cy="36" r="3.5"/><circle cx="40" cy="36" r="3.5"/><circle cx="16" cy="44" r="3.5"/></g>',
 '<path d="M50 26q-7 0-6-6t10-5q11 2 9 12T47 37q-15-2-14-17" fill="none" stroke="#efd8ff" stroke-width="5" stroke-linecap="round"/>',
 '<g fill="#e2433a"><circle cx="50" cy="13" r="7"/><circle cx="61" cy="21" r="7"/><circle cx="57" cy="33" r="7"/><circle cx="43" cy="33" r="7"/><circle cx="39" cy="21" r="7"/></g><circle cx="50" cy="24" r="6" fill="#ffd23f"/>',
 '<g fill="#e4eeff"><circle cx="50" cy="22" r="13"/></g><path d="M50 12l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z" fill="#2c54a8"/>',
 '<g fill="#5a1a16" stroke="#e79a8a" stroke-width="2.5"><ellipse cx="36" cy="25" rx="8" ry="11" transform="rotate(30 36 25)"/><ellipse cx="63" cy="25" rx="8" ry="11" transform="rotate(-30 63 25)"/></g>',
 '<path d="M14 36l12-12 12 12 12-12 12 12 12-12 12 12" fill="none" stroke="#eafff9" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>',
 '<circle cx="50" cy="23" r="15" fill="#fffbd6" stroke="#e8951a" stroke-width="4"/><path d="M50 10v26M39 16l22 14M61 16 39 30" stroke="#e8951a" stroke-width="3"/>'];
const face=(e='#2a2148')=>`<g fill="${e}"><circle cx="33" cy="56" r="4.5"/><circle cx="67" cy="56" r="4.5"/></g><path d="M44 61q6 7 12 0" fill="none" stroke="${e}" stroke-width="3.5" stroke-linecap="round"/><g fill="#ff5a6e" opacity=".45"><circle cx="23" cy="65" r="6"/><circle cx="77" cy="65" r="6"/></g>`;
const ball=(c,f=1)=>{const h=c<0,[a,b]=h?['#e2bd84','#b78a4c']:COL[c];return`<circle cx="50" cy="50" r="46" fill="${b}"/><path d="M50 6a44 44 0 0 1 41 57C76 88 24 88 9 63A44 44 0 0 1 50 6z" fill="${a}"/><ellipse cx="25" cy="24" rx="10" ry="6" fill="#fff" opacity=".6" transform="rotate(-40 25 24)"/>${h?'<g fill="#8f6428"><circle cx="24" cy="44" r="3"/><circle cx="76" cy="40" r="3"/><circle cx="30" cy="72" r="3"/><circle cx="72" cy="70" r="3"/></g><path d="M38 40q0-13 12-13t12 12q0 9-12 13v7" fill="none" stroke="#6b4615" stroke-width="8" stroke-linecap="round"/><circle cx="50" cy="73" r="5" fill="#6b4615"/>':TOP[c]+(f?face(c===3||c===7?'#fff':undefined):'')}<circle cx="50" cy="50" r="46" fill="none" stroke="#2a2148" stroke-opacity=".55" stroke-width="3"/>`};
// 동물 손님: 토끼, 호랑이, 곰, 고양이, 돼지
const EAR=[
 ['#fff4ef','<ellipse cx="26" cy="54" rx="8" ry="22"/><ellipse cx="54" cy="54" rx="8" ry="22"/>','<path d="M26 42v18M54 42v18" stroke="#ffb0bd" stroke-width="6" stroke-linecap="round"/>'],
 ['#ffa53a','<circle cx="17" cy="70" r="11"/><circle cx="63" cy="70" r="11"/>','<path d="M40 64v11M31 66l3 8M49 66l-3 8M10 92l8 2M70 92l-8 2" stroke="#2a2148" stroke-width="4" stroke-linecap="round"/>'],
 ['#a8693f','<circle cx="16" cy="70" r="12"/><circle cx="64" cy="70" r="12"/>','<ellipse cx="40" cy="101" rx="13" ry="9" fill="#e9c39c"/>'],
 ['#8c8aa8','<path d="M10 86l2-32 22 14zM70 86l-2-32-22 14z"/>','<path d="M6 98h12M62 98h12" stroke="#fff" stroke-width="3" stroke-linecap="round"/>'],
 ['#ffb3c0','<path d="M10 80l4-20 18 10zM70 80l-4-20-18 10z"/>','<ellipse cx="40" cy="99" rx="11" ry="8" fill="#f07f95"/>']];
const animal=(k,bub='')=>{const[c,e,x]=EAR[k%5];return`${bub}<g class="hd"><g fill="${c}" stroke="#2a2148" stroke-width="3">${e}</g><path d="M10 124V98a30 32 0 0 1 60 0v26z" fill="${c}" stroke="#2a2148" stroke-width="3"/>${x}<g class="sad" fill="#2a2148"><circle cx="29" cy="90" r="3.6"/><circle cx="51" cy="90" r="3.6"/><circle cx="40" cy="98" r="3"/></g><g class="yes" fill="none" stroke="#2a2148" stroke-width="3.6" stroke-linecap="round"><path d="M24 91q5-7 10 0M46 91q5-7 10 0"/><path d="M33 99q7 10 14 0z" fill="#e2433a"/></g></g>`};

/* 저장: 점수는 서버에, 하던 판과 소리 설정은 이 브라우저에 */
const KEY='n2g:gyeongdan:'+o.user;
let S={sound:true,vib:true,game:null,pending:null};
try{Object.assign(S,JSON.parse(localStorage.getItem(KEY)||'{}'))}catch(e){}
S.rec={};(o.me.scores||[]).forEach(([k,v])=>S.rec[k]=v);
const LAST=o.me.stages;   // 서버에 있는 마지막 주문
S.best=Math.min(LAST,o.me.cleared+1);S.stage=S.best;
const total=()=>Object.values(S.rec).reduce((a,b)=>a+b,0);
const store=()=>{try{localStorage.setItem(KEY,JSON.stringify({sound:S.sound,vib:S.vib,game:S.game,pending:S.pending}))}catch(e){}};
const save=()=>{S.game={stage:S.stage,tubes:tubes.map(t=>t.map(b=>[b.c,b.h])),fl,moves,left,log};store()};

/* 소리: 파일 없이 바로 만들어요. 화면을 벗어나면 멈춰요 */
let ac;
const tone=(f,t=0,d=.12,type='triangle',v=.16)=>{if(!S.sound||document.hidden)return;try{ac??=new(window.AudioContext||window.webkitAudioContext)();ac.state==='suspended'&&ac.resume();const o=ac.createOscillator(),g=ac.createGain(),s=ac.currentTime+t;o.type=type;o.frequency.setValueAtTime(f,s);g.gain.setValueAtTime(v,s);g.gain.exponentialRampToValueAtTime(.001,s+d);o.connect(g).connect(ac.destination);o.start(s);o.stop(s+d)}catch(e){}};
const onVis=()=>{if(ac)document.hidden?ac.suspend():ac.resume()};document.addEventListener('visibilitychange',onVis);
const buzz=n=>{if(S.vib)try{navigator.vibrate?.(n)}catch(e){}};
const calm=matchMedia('(prefers-reduced-motion:reduce)');

const B=$('board');
let tubes,fl,moves,left,hist,log=[],alive=true,sel=-1,plan=null,d=50,pos=[],sks=[],mt,wt;
const say=(t,ms=2600)=>{const m=$('msg');m.textContent=t;m.classList.add('on');clearTimeout(mt);mt=setTimeout(()=>m.classList.remove('on'),ms)};
const isDone=t=>t.length===CAP&&t.every(b=>!b.h&&b.c===t[0].c);
// 맨 위 경단과, 그 아래 이어진 같은 맛 경단의 콩고물을 벗겨요
const reveal=t=>{const o=[];for(let k=t.length-1;k>=0&&t[k].c===t.at(-1).c;k--)if(t[k].h){t[k].h=0;o.push(t[k])}return o};
const raw=()=>tubes.map(t=>t.map(b=>b.c));
const step=()=>d*.9;
const at=(i,k,lift=0)=>[pos[i][0]+d*.08,pos[i][1]+d*.62+(CAP-1-k)*step()-lift];
const tf=p=>`translate(${p[0]}px,${p[1]}px)`;
const draw=b=>b.el.innerHTML=`<svg viewBox="0 0 100 100">${ball(b.h?-1:b.c)}</svg>`;

function start(stage,saved){
  clearTimeout(wt);S.stage=stage;sel=-1;plan=null;hist=[];
  const g=saved||deal(stage);
  tubes=saved?saved.tubes.map(t=>t.map(([c,h])=>({c,h}))):g.tubes;
  tubes.forEach(reveal);fl=g.fl;moves=saved?.moves||0;left=saved?.left||{undo:5,hint:3,add:1};log=saved?.log||[];
  B.innerHTML='';sks=[];
  tubes.forEach(addSk);
  tubes.flat().forEach(b=>{b.el=document.createElement('div');b.el.className='gd-d';draw(b);B.append(b.el)});
  $('stage').textContent=`${stage}번째 주문`;
  $('guests').innerHTML=fl.map((c,i)=>`<div class="gd-g" role="img" aria-label="${NAME[c]} 경단 주문"><svg viewBox="0 0 80 124">${animal(i+stage,`<path d="M8 2h64a7 7 0 0 1 7 7v31a7 7 0 0 1-7 7H47l-7 7-7-7H8a7 7 0 0 1-7-7V9a7 7 0 0 1 7-7z" fill="#fff8ea" stroke="#2a2148" stroke-width="2.5"/><g class="sad"><svg x="19" y="4" width="41" height="41" viewBox="0 0 100 100">${ball(c)}</svg></g><path class="yes" d="M26 25l10 10 18-20" fill="none" stroke="#e2433a" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`)}</svg></div>`).join('');
  layout();ui();save();
  if(!moves){
    if(stage===1)say('꼬치를 눌러 맨 위 경단을 집고, 옮길 꼬치를 눌러요',6000);
    else if(tubes.flat().some(b=>b.h))say('콩고물 묻은 경단은 맨 위로 올라오면 맛이 보여요',5000);
  }
}
function addSk(_,i){
  const s=document.createElement('button');s.type='button';s.className='gd-sk';
  s.innerHTML=`<svg viewBox="0 0 116 500" preserveAspectRatio="none"><path d="M58 4l7 22v446h-14V26z" fill="#e8c07a" stroke="#7a4a1c" stroke-width="3"/><path d="M61 24v446" stroke="#fff3cf" stroke-width="3"/><path d="M20 470h76l-8 28H28z" fill="var(--wood)" stroke="var(--wood2)" stroke-width="4"/><g class="band"><path d="M38 436h40v28H38z" fill="#e2433a"/><path d="M58 450c-26-22-34 20 0 0 34 20 26-22 0 0z" fill="#ffd23f" stroke="#2a2148" stroke-width="2.5"/></g></svg>`;
  s.onclick=()=>tap(sks.indexOf(s));sks[i]=s;B.prepend(s);
}
function layout(){
  const W=B.clientWidth,H=B.clientHeight,n=tubes.length;if(!W||!H)return;
  let best=0,R=1;
  for(let r=1;r<4;r++){const c=Math.ceil(n/r),x=Math.min(W/c/1.2,H/r/5.35,66);if(x>best+.5){best=x;R=r}}
  d=best;const w=d*1.16,h=d*5,per=Math.ceil(n/R),gy=Math.min((H-h*R)/(R+1),d*.9);
  const y0=(H-h*R-gy*(R-1))/2;
  pos=tubes.map((_,i)=>{const r=i/per|0,m=Math.min(per,n-r*per),gx=Math.min((W-m*w)/(m+1),d*.55),x0=(W-m*w-gx*(m-1))/2;return[x0+(i%per)*(w+gx),y0+r*(h+gy)]});
  const gap=pos.length>1&&per>1?pos[1][0]-pos[0][0]-w:0;
  sks.forEach((s,i)=>{s.style.cssText=`--gx:${Math.max(0,gap)}px;width:${w}px;height:${h}px;transform:${tf(pos[i])}`});
  tubes.forEach((t,i)=>t.forEach((b,k)=>{b.el.style.width=b.el.style.height=d+'px';b.el.style.transform=tf(at(i,k))}));
  sel=-1;
}
function ui(){
  tubes.forEach((t,i)=>{sks[i].classList.toggle('done',isDone(t));sks[i].setAttribute('aria-label',`${i+1}번 꼬치, `+(t.length?'아래부터 '+t.map(b=>b.h?'모름':NAME[b.c]).join(', '):'비어 있음'))});
  const ok=new Set(tubes.filter(isDone).map(t=>t[0].c));
  [...$('guests').children].forEach((g,i)=>g.classList.toggle('ok',ok.has(fl[i])));
  for(const k of['undo','hint','add']){$(k).lastElementChild.textContent=left[k];$(k).disabled=!left[k]}
  if(!hist.length)$('undo').disabled=true;score();
  el.querySelectorAll('.gd-hint').forEach(e=>e.classList.remove('gd-hint'));
}
const run=i=>{const t=tubes[i];let n=0;while(n<t.length&&!t[t.length-1-n].h&&t[t.length-1-n].c===t[t.length-1].c)n++;return n};
const can=(i,j)=>i!==j&&tubes[i].length&&!isDone(tubes[i])&&tubes[j].length<CAP&&(!tubes[j].length||tubes[j].at(-1).c===tubes[i].at(-1).c);
const lift=(i,up)=>{const t=tubes[i],n=run(i);for(let k=t.length-n;k<t.length;k++)glide(t[k],[at(i,k,up?d*.42:0)],140)};
function glide(b,pts,ms,delay=0){
  const from=b.el.style.transform,to=tf(pts.at(-1));b.el.style.transform=to;
  if(!calm.matches)b.el.animate([{transform:from},...pts.map(p=>({transform:tf(p)}))],{duration:ms,delay,easing:'ease-in-out',fill:'backwards'});
}
function tap(i){
  if(el.querySelector('.gd-pop.on')||won())return;
  if(sel<0){
    if(!tubes[i].length)return;
    if(isDone(tubes[i]))return say('이 꼬치는 포장이 끝났어요');
    sel=i;lift(i,1);tone(520);buzz(8);return;
  }
  if(sel===i){lift(i,0);sel=-1;tone(390);return}
  if(can(sel,i)){const s=sel;sel=-1;move(s,i);return}
  lift(sel,0);sel=-1;
  if(tubes[i].length&&!isDone(tubes[i])){sel=i;lift(i,1);tone(520)}else{tone(180,0,.15,'square',.05);buzz(30)}
}
function move(i,j){
  hist.push(tubes.map(t=>t.slice()));
  const n=Math.min(run(i),CAP-tubes[j].length),was=isDone(tubes[j]);
  lift(i,0);
  for(let q=0;q<n;q++){
    const b=tubes[i].pop(),k=tubes[j].push(b)-1,top=Math.min(pos[i][1],pos[j][1])-d*.35;
    b.el.style.zIndex=5;
    glide(b,[[pos[i][0]+d*.08,top],[pos[j][0]+d*.08,top],at(j,k)],380,q*70);
    setTimeout(()=>b.el.style.zIndex='',480+q*70);
    tone(440+k*90,.3+q*.07,.1);
  }
  const shown=reveal(tubes[i]);if(shown.length)setTimeout(()=>{shown.forEach(draw);tone(880,0,.15,'sine')},200);
  moves++;log.push(i+'-'+j);
  if(plan?.[0]?.[0]===i&&plan[0][1]===j)plan.shift();else plan=null;
  ui();
  if(!was&&isDone(tubes[j])){[523,659,784].forEach((f,x)=>tone(f,.4+x*.08,.2));buzz([15,40,25])}
  if(won()){S.pending={stage:S.stage,log:log.join(',')};S.game=null;store();const st=S.stage,mv=moves;
    wt=setTimeout(()=>{[523,659,784,1047].forEach((f,x)=>tone(f,x*.11,.3));$('party').innerHTML=[0,1,2].map(k=>`<svg class="gd-g ok" viewBox="0 40 80 90">${animal(st+k)}</svg>`).join('');$('wt').textContent='주문 완료!';$('win').classList.add('on');submit(mv)},calm.matches?200:1300);return}
  save();
  if(!tubes.some((_,a)=>tubes.some((t,b)=>can(a,b)&&(t.length||!(run(a)===tubes[a].length)))))say(left.add?'옮길 곳이 없어요. 되돌리거나 빈 꼬치를 써 보세요':'옮길 곳이 없어요. 꼭 풀리는 문제니까 처음부터 다시 해 보세요',5000);
}
// 옮긴 순서를 서버로 보내면 서버가 그대로 다시 해 보고 점수를 매겨요
let busy=false;
async function submit(mv){
  if(busy||!S.pending)return;busy=true;const p=S.pending,nx=$('next');
  nx.disabled=true;nx.textContent='점수를 저장하는 중…';$('wp').textContent=`${mv}번 옮겨서 완성했어요.`;
  try{
    const x=await o.finish(p.stage,p.log);if(!alive)return;
    const old=S.rec[p.stage]||0;S.rec[p.stage]=x.best;S.best=Math.min(LAST,Math.max(S.best,p.stage+1));S.pending=null;store();
    $('wp').innerHTML=`${mv}번 옮겨서 <b>${x.score.toLocaleString()}점</b>${old&&x.score>old?', 내 최고 기록이에요!':old&&x.score<old?` (이 주문의 내 최고는 ${x.best.toLocaleString()}점)`:'!'}<br>총점 <b>${x.total.toLocaleString()}점</b>, 순위 <b>${x.rank}위</b> / ${x.players}명`;
    nx.textContent=p.stage<LAST?'다음 손님 받기':'처음 주문부터 다시 하기';nx.dataset.go=p.stage<LAST?p.stage+1:1;score();
  }catch(e){if(!alive)return;
    $('wp').textContent=e.message;
    if(e.code==='P0001'){S.pending=null;store();nx.textContent='이 주문 다시 하기';nx.dataset.go=p.stage}
    else{nx.textContent='다시 저장하기';nx.dataset.go=''}
  }finally{busy=false;if(alive){nx.disabled=false;nx.focus()}}
}
// 지금 완성하면 받을 점수와 총점
const score=()=>{$('now').textContent=points(fl.length,moves,left.undo===5&&left.hint===3&&left.add===1).toLocaleString()+'점';$('sum1').textContent=total().toLocaleString()+'점'};
const won=()=>tubes.every(t=>!t.length||isDone(t));

/* 아이템. 나중에 광고를 붙일 땐 left 값이 0일 때 광고를 띄우고 +1 하면 돼요 */
$('undo').onclick=()=>{if(!hist.length||!left.undo||won())return;tubes=hist.pop();while(tubes.length<sks.length)tubes.push([]);left.undo--;moves--;log.push('u');plan=null;sel=-1;
  tubes.forEach((t,i)=>t.forEach((b,k)=>glide(b,[at(i,k)],220)));tone(350);ui();save()};
$('add').onclick=()=>{if(!left.add||won())return;left.add--;log.push('a');tubes.push([]);addSk(0,tubes.length-1);plan=null;layout();tone(600);tone(800,.1);ui();save();say('빈 꼬치가 하나 생겼어요')};
$('hint').onclick=()=>{if(!left.hint||won())return;
  if(sel>=0){lift(sel,0);sel=-1}
  plan=plan?.length?plan:solve(raw());
  if(!plan?.length)return say('여기서는 풀기 어려워요. 되돌리거나 빈 꼬치를 써 보세요',4500);
  left.hint--;log.push('h');ui();save();plan[0].forEach(i=>sks[i].classList.add('gd-hint'));say('반짝이는 두 꼬치 사이로 옮겨 보세요');tone(700)};
$('again').onclick=()=>{if(won())return;tone(390);start(S.stage)};
$('next').onclick=e=>{const go=+e.currentTarget.dataset.go;if(!go)return submit(moves);$('win').classList.remove('on');start(go)};
const opt=()=>{for(const[k,v]of[['snd',S.sound],['vib',S.vib]]){$(k).textContent=v?'켜짐':'꺼짐';$(k).setAttribute('aria-pressed',v);$(k).setAttribute('aria-label',k==='snd'?'소리':'진동')}$('pn').textContent=S.stage;$('pv').disabled=S.stage<2;$('nx').disabled=S.stage>=S.best};
$('set').onclick=()=>{if(won())return;opt();$('opt').classList.add('on');$('go').focus()};
$('go').onclick=()=>$('opt').classList.remove('on');
$('snd').onclick=()=>{S.sound=!S.sound;opt();save();tone(600)};
$('vib').onclick=()=>{S.vib=!S.vib;opt();save();buzz(20)};
$('pv').onclick=()=>{start(S.stage-1);opt()};
$('nx').onclick=()=>{start(S.stage+1);opt()};
const ic=x=>`<svg viewBox="0 0 100 100">${x}</svg>`,mini=(c,x,y,z)=>`<svg x="${x}" y="${y}" width="${z}" height="${z}" viewBox="0 0 100 100">${ball(c)}</svg>`,stick='<path d="M50 2v96" stroke="#c98f3f" stroke-width="7" stroke-linecap="round"/>';
$('how').innerHTML=[
 [stick+mini(1,28,4,44)+mini(4,28,50,44),'눌러서 옮겨요','꼬치를 누르면 맨 위 경단을 집어요. 같은 맛 위나 빈 꼬치에만 꽂을 수 있어요.'],
 [stick+[0,1,2,3].map(k=>mini(0,38,3+k*23,24)).join(''),'같은 맛 4개면 완성','한 꼬치에 같은 맛을 모으면 포장해서 손님에게 내요. 주문을 모두 내면 다음 손님이 와요.'],
 [mini(-1,8,8,84),'콩고물 경단','어떤 맛인지 가려져 있어요. 맨 위로 올라오면 맛이 보여요.'],
 ['<rect x="8" y="8" width="84" height="84" rx="24" fill="#fff8ea" stroke="#2a2148" stroke-width="3"/><path d="M38 28 24 42l14 14M24 42h34a16 16 0 0 1 0 32H42" fill="none" stroke="#2a2148" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>','막혔을 때','되돌리기 5번, 힌트 3번, 빈 꼬치 1번을 쓸 수 있어요. 처음부터를 누르면 같은 문제가 다시 나오고 아이템도 채워져요.'],
 ['<path d="M28 12h44v28a22 22 0 0 1-44 0zM28 20H10c0 18 8 24 20 24M72 20h18c0 18-8 24-20 24M50 62v22M30 88h40" fill="#ffd23f" stroke="#2a2148" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>','점수','맛이 많을수록, 적게 옮길수록 높아요. 아이템을 하나도 안 쓰면 50점을 더 받아요. 다시 깨면 더 높은 점수로 바뀌어요.']
].map(([a,b,c])=>`<li>${ic(a)}<div><strong>${b}</strong>${c}</div></li>`).join('');
const show=k=>{el.querySelectorAll('#gd-opt,#gd-guide,#gd-rank').forEach(e=>e.classList.remove('on'));$(k).classList.add('on');$(k).firstElementChild.scrollTop=0};
$('help').onclick=()=>show('guide');
$('cup').onclick=$('wr').onclick=()=>{
  const e=Object.entries(S.rec).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
  $('tot').textContent=total().toLocaleString()+'점';
  $('sum').textContent=e.length?`주문 ${e.length}개를 끝냈어요`:'첫 주문을 끝내면 점수가 쌓여요';
  $('tops').innerHTML=e.slice(0,5).map(([k,v])=>`<li><span>${+k}번째 주문</span><span>${+v}점</span></li>`).join('');
  show('rank')};
el.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('.gd-pop').classList.remove('on'));
const onKey=e=>{if(e.key==='Escape')el.querySelectorAll('#gd-opt,#gd-guide,#gd-rank').forEach(x=>x.classList.remove('on'))};addEventListener('keydown',onKey);
{const G=S.game;start(G&&G.stage>=1&&G.stage<=S.best&&Array.isArray(G.log)?G.stage:S.stage,G&&G.stage<=S.best&&Array.isArray(G.log)?G:null)}
if(S.pending){const n=S.pending.log.split(',').reduce((a,x)=>a+(x==='u'?-1:x.includes('-')?1:0),0);$('party').innerHTML='';$('wt').textContent=S.pending.stage+'번째 주문 완료!';$('win').classList.add('on');submit(n)}
// 휴대폰에서는 게임이 화면 가득 보이게 맞춤
if(matchMedia('(max-width:560px),(orientation:landscape) and (max-height:500px)').matches)requestAnimationFrame(()=>el.scrollIntoView({block:'start'}));
const ro=new ResizeObserver(()=>layout());ro.observe(B);
return{destroy(){alive=false;clearTimeout(wt);clearTimeout(mt);ro.disconnect();removeEventListener('keydown',onKey);document.removeEventListener('visibilitychange',onVis);if(ac)ac.close().catch(()=>{});el.remove()}};
}});
})();
