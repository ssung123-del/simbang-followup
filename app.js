// 심방 후속 — 날짜 있는 일은 캘린더로, 날짜 없는 일은 체크리스트로.
const CFG = window.SVFT_CONFIG || {};
const USE_SUPA = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);

const KINDS = {
  call: ['📞', '전화'], visit: ['🏠', '재심방'], pray: ['🙏', '기도'],
  connect: ['🤝', '연결·소개'], help: ['🎁', '도움'], etc: ['📝', '기타'],
};
const PRI = ['보통', '중요', '긴급'];
const WD = '일월화수목금토';
const TABLES = ['members', 'visits', 'followups'];

const S = { members: [], visits: [], followups: [] };
let sb = null, user = null;
const ui = { tab: 'today', memberId: null, calMonth: null, calSel: null, q: '' };

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const diffDays = (a, b) => Math.round((parseYmd(a) - parseYmd(b)) / 86400000);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const tel = (p) => String(p || '').replace(/[^\d+]/g, '');
const memberOf = (id) => S.members.find((m) => m.id === id);
const longDate = (s) => { const d = parseYmd(s); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`; };
const shortDate = (s) => { const d = parseYmd(s); return `${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`; };
const isoToYmd = (iso) => ymd(new Date(iso));

function dueLabel(due) {
  const n = diffDays(due, today());
  if (n === 0) return '오늘';
  if (n === 1) return '내일';
  if (n < 0) return `${-n}일 지남`;
  if (n < 7) return `${WD[parseYmd(due).getDay()]}요일`;
  return shortDate(due);
}
const byDue = (a, b) => (a.due || '').localeCompare(b.due || '') || (b.priority || 0) - (a.priority || 0);
const byPri = (a, b) => (b.priority || 0) - (a.priority || 0) || (a.created_at || '').localeCompare(b.created_at || '');
const byName = (a, b) => (a.soon || '힣').localeCompare(b.soon || '힣', 'ko', { numeric: true }) || a.name.localeCompare(b.name, 'ko');

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), 2200);
}
async function run(fn) {
  try { await fn(); } catch (err) { console.error(err); toast('오류: ' + (err.message || err)); }
}

/* ---------- data layer: Supabase or localStorage ---------- */
const LS_KEY = 'svft-data-v1';
const saveLocal = () => { if (!sb) localStorage.setItem(LS_KEY, JSON.stringify(S)); };

const db = {
  async loadAll() {
    if (!sb) {
      let d = {};
      try { d = JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch {}
      for (const t of TABLES) S[t] = d[t] || [];
      return;
    }
    const res = await Promise.all(TABLES.map((t) => sb.from(t).select('*')));
    res.forEach((r, i) => { if (r.error) throw r.error; S[TABLES[i]] = r.data; });
  },
  async insert(t, obj) {
    if (!sb) {
      const row = { id: uid(), created_at: new Date().toISOString(), ...obj };
      S[t].push(row); saveLocal(); return row;
    }
    const { data, error } = await sb.from(t).insert(obj).select().single();
    if (error) throw error;
    S[t].push(data); return data;
  },
  async update(t, id, patch) {
    if (!sb) {
      const row = S[t].find((r) => r.id === id); Object.assign(row, patch); saveLocal(); return row;
    }
    const { data, error } = await sb.from(t).update(patch).eq('id', id).select().single();
    if (error) throw error;
    S[t][S[t].findIndex((r) => r.id === id)] = data; return data;
  },
  async remove(t, id) {
    if (sb) { const { error } = await sb.from(t).delete().eq('id', id); if (error) throw error; }
    S[t] = S[t].filter((r) => r.id !== id);
    if (t === 'members') { // DB의 on delete 규칙을 화면 데이터에도 반영
      S.visits = S.visits.filter((v) => v.member_id !== id);
      S.followups.forEach((f) => { if (f.member_id === id) f.member_id = null; });
    }
    saveLocal();
  },
  async importAll(data) {
    for (const t of TABLES) {
      const rows = (data[t] || []).map(({ owner_id, ...r }) => r);
      if (!rows.length) continue;
      if (sb) {
        const { error } = await sb.from(t).upsert(rows); if (error) throw error;
      } else {
        const map = new Map(S[t].map((r) => [r.id, r]));
        rows.forEach((r) => map.set(r.id, r)); S[t] = [...map.values()];
      }
    }
    if (sb) await db.loadAll(); else saveLocal();
  },
};

/* ---------- views ---------- */
function setHead(title, sub = '') { $('#title').textContent = title; $('#sub').textContent = sub; }

function render() {
  document.body.classList.remove('login');
  const navTab = ui.tab === 'member' ? 'members' : ui.tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === navTab));
  const view = { today: viewToday, cal: viewCal, members: viewMembers, member: viewMember, settings: viewSettings }[ui.tab];
  $('#main').innerHTML = view();
}

function itemRow(f) {
  const m = memberOf(f.member_id);
  const k = KINDS[f.kind] || KINDS.etc;
  const t = today();
  const dueCls = !f.done_at && f.due ? (f.due < t ? 'late' : f.due === t ? 'today' : '') : '';
  return `<li class="item p${f.priority || 0} ${f.done_at ? 'done' : ''}">
    <button class="chk" data-act="toggle" data-id="${f.id}" aria-label="${f.done_at ? '완료 취소' : '완료'}">${f.done_at ? '✓' : ''}</button>
    <div class="body" data-act="editF" data-id="${f.id}">
      <div class="t">${k[0]} ${esc(f.title)}</div>
      <div class="meta">
        ${m ? `<span class="who" data-act="openM" data-id="${m.id}">${esc(m.name)}${m.soon ? ' · ' + esc(m.soon) : ''}</span>` : ''}
        ${f.due ? `<span class="due ${dueCls}">${f.done_at ? shortDate(f.due) : dueLabel(f.due)}</span>` : ''}
        ${f.assignee ? `<span class="asg">담당 ${esc(f.assignee)}</span>` : ''}
        ${f.repeat_days ? `<span>🔁 ${f.repeat_days}일</span>` : ''}
        ${f.done_at ? `<span>완료 ${shortDate(isoToYmd(f.done_at))}</span>` : ''}
      </div>
      ${f.done_note ? `<div class="note">${esc(f.done_note)}</div>` : ''}
    </div>
    ${m && m.phone && !f.done_at ? `<a class="call" href="tel:${esc(tel(m.phone))}" aria-label="${esc(m.name)}에게 전화">📞</a>` : ''}
  </li>`;
}
const listHtml = (items) => `<ul class="list">${items.map(itemRow).join('')}</ul>`;
function section(title, items, cls = '', emptyMsg = '') {
  if (!items.length && !emptyMsg) return '';
  return `<section class="sec ${cls}"><h2>${title} ${items.length ? `<b>${items.length}</b>` : ''}</h2>
    ${items.length ? listHtml(items) : `<div class="empty">${emptyMsg}</div>`}</section>`;
}
const fold = (title, items) => items.length
  ? `<details class="sec"><summary>${title} <b>${items.length}</b></summary>${listHtml(items)}</details>` : '';
const stat = (label, n, cls = '') => `<div class="stat ${cls} ${n ? '' : 'zero'}"><b>${n}</b><span>${label}</span></div>`;

const pwNudge = () => (sb && user && !user.user_metadata?.has_password)
  ? '<div class="banner">다음부터 메일 없이 로그인하려면 비밀번호를 정해 두세요. <button class="btn-sm" data-act="setPw">비밀번호 정하기</button></div>' : '';

function viewToday() {
  const t = today(), wk = addDays(t, 7);
  setHead('오늘', longDate(t));
  if (!S.followups.length && !S.members.length) {
    return `${pwNudge()}<div class="empty pad">
      <p style="font-size:40px;margin:0">🌱</p>
      <p><b>아직 등록된 후속조치가 없습니다.</b><br>오른쪽 아래 ＋ 버튼으로 첫 할 일을 등록해 보세요.</p>
      ${sb ? '' : '<p><button class="btn" data-act="demo">예시 데이터로 둘러보기</button></p>'}
    </div>`;
  }
  const open = S.followups.filter((f) => !f.done_at);
  const late = open.filter((f) => f.due && f.due < t).sort(byDue);
  const tod = open.filter((f) => f.due === t).sort(byPri);
  const week = open.filter((f) => f.due > t && f.due <= wk).sort(byDue);
  const later = open.filter((f) => f.due > wk).sort(byDue);
  const nod = open.filter((f) => !f.due).sort(byPri);
  const done = S.followups.filter((f) => f.done_at).sort((a, b) => b.done_at.localeCompare(a.done_at)).slice(0, 30);
  return `
    ${sb ? '' : '<div class="banner">로컬 모드: 이 기기에만 저장됩니다. PC·폰 연동은 ⚙︎ 설정을 보세요.</div>'}
    ${pwNudge()}
    <div class="stats">${stat('기한 지남', late.length, 'late')}${stat('오늘', tod.length)}${stat('7일 안', week.length)}${stat('체크리스트', nod.length)}</div>
    ${section('기한 지남', late, 'late')}
    ${section('오늘', tod, '', '오늘 날짜로 잡힌 일은 없습니다.')}
    ${section('앞으로 7일', week)}
    ${fold('그 뒤 일정', later)}
    ${section('체크리스트 · 날짜 없음', nod, '', '날짜 없이 챙길 일이 여기에 모입니다.')}
    ${fold('최근 완료', done)}`;
}

function viewCal() {
  ui.calMonth ||= today().slice(0, 7);
  ui.calSel ||= today();
  const [y, m] = ui.calMonth.split('-').map(Number);
  setHead('캘린더', '날짜 있는 후속조치');
  const first = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const t = today();
  const byDay = {};
  for (const f of S.followups) {
    if (!f.due || !f.due.startsWith(ui.calMonth)) continue;
    const c = (byDay[f.due] ||= { open: 0, done: 0 });
    f.done_at ? c.done++ : c.open++;
  }
  let cells = [...WD].map((w, i) => `<div class="wd ${i === 0 ? 'sun' : ''}">${w}</div>`).join('');
  for (let i = 0; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= days; d++) {
    const ds = `${ui.calMonth}-${pad(d)}`;
    const c = byDay[ds];
    let badge = '';
    if (c?.open) badge = `<i class="${ds < t ? 'late' : ''}">${c.open}</i>`;
    else if (c?.done) badge = '<i class="alldone">✓</i>';
    cells += `<button class="day ${ds === t ? 'today' : ''} ${ds === ui.calSel ? 'sel' : ''} ${(first + d - 1) % 7 === 0 ? 'sun' : ''}" data-act="selDay" data-d="${ds}"><span>${d}</span>${badge}</button>`;
  }
  const items = S.followups.filter((f) => f.due === ui.calSel)
    .sort((a, b) => (!!a.done_at - !!b.done_at) || byPri(a, b));
  const visits = S.visits.filter((v) => v.date === ui.calSel);
  return `
    <div class="cal-head">
      <h2>${y}년 ${m}월</h2>
      <button class="btn-sm" data-act="month" data-n="-1" aria-label="이전 달">‹</button>
      <button class="btn-sm" data-act="month" data-n="0">오늘</button>
      <button class="btn-sm" data-act="month" data-n="1" aria-label="다음 달">›</button>
    </div>
    <div class="grid">${cells}</div>
    <div class="day-title"><h3>${longDate(ui.calSel)}</h3><button class="btn-sm" data-act="addF">＋ 이 날에 추가</button></div>
    ${items.length ? listHtml(items) : '<div class="empty">이 날 잡힌 후속조치가 없습니다.</div>'}
    ${visits.length ? `<section class="sec" style="margin-top:14px"><h2>이 날 심방 <b>${visits.length}</b></h2><div class="list">${visits.map((v) => {
      const mm = memberOf(v.member_id);
      return `<div class="visit-line"><span class="who" data-act="openM" data-id="${v.member_id}">${esc(mm?.name || '')}</span> ${esc(v.summary || '')}</div>`;
    }).join('')}</div></section>` : ''}`;
}

function memberMatches(m, q) {
  if (!q) return true;
  const qq = q.toLowerCase().replace(/\s/g, '');
  const digits = q.replace(/\D/g, '');
  return [m.name, m.soon, m.leader, m.family].some((x) => (x || '').toLowerCase().replace(/\s/g, '').includes(qq))
    || (digits.length >= 3 && tel(m.phone).includes(digits));
}
function memberList() {
  const ms = S.members.filter((m) => memberMatches(m, ui.q)).sort(byName);
  if (!ms.length) return `<div class="empty">${S.members.length ? '검색 결과가 없습니다.' : '등록된 성도가 없습니다.'}</div>`;
  const t = today();
  return `<div class="list">${ms.map((m) => {
    const open = S.followups.filter((f) => f.member_id === m.id && !f.done_at);
    const late = open.some((f) => f.due && f.due < t);
    return `<div class="mrow">
      <div class="body" data-act="openM" data-id="${m.id}">
        <div class="name">${esc(m.name)}${open.length ? `<span class="badge ${late ? 'late' : ''}">${open.length}</span>` : ''}</div>
        <div class="meta">${[m.soon, m.leader && '순장 ' + m.leader, m.phone].filter(Boolean).map(esc).join(' · ')}</div>
      </div>
      ${m.phone ? `<a class="call sms" href="sms:${esc(tel(m.phone))}" aria-label="문자">💬</a><a class="call" href="tel:${esc(tel(m.phone))}" aria-label="전화">📞</a>` : ''}
    </div>`;
  }).join('')}</div>`;
}
function viewMembers() {
  setHead('성도', `${S.members.length}명`);
  return `<div class="toolbar">
      <input id="q" class="search" type="search" placeholder="이름 · 순 · 순장 · 전화번호 검색" value="${esc(ui.q)}" autocomplete="off">
      <button class="btn primary" data-act="addM">＋ 성도</button>
    </div>
    <div id="mlist">${memberList()}</div>`;
}

function viewMember() {
  const m = memberOf(ui.memberId);
  if (!m) { ui.tab = 'members'; return viewMembers(); }
  setHead(m.name, [m.soon, m.leader && '순장 ' + m.leader].filter(Boolean).join(' · '));
  const t = today();
  const open = S.followups.filter((f) => f.member_id === m.id && !f.done_at)
    .sort((a, b) => (!a.due - !b.due) || byDue(a, b));
  const events = [
    ...S.visits.filter((v) => v.member_id === m.id).map((v) => ({ d: v.date, html: `<b>🏠 심방</b> ${esc(v.summary || '')}`, id: v.id, act: 'editV' })),
    ...S.followups.filter((f) => f.member_id === m.id && f.done_at).map((f) => ({
      d: isoToYmd(f.done_at), html: `<b>${(KINDS[f.kind] || KINDS.etc)[0]} ${esc(f.title)}</b>${f.done_note ? '\n' + esc(f.done_note) : ''}`, id: f.id, act: 'editF',
    })),
  ].sort((a, b) => b.d.localeCompare(a.d));
  return `
    <button class="back" data-act="tab" data-tab="members">‹ 성도 목록</button>
    ${m.phone ? `<div class="btnrow">
      <a class="btn primary grow" href="tel:${esc(tel(m.phone))}">📞 전화</a>
      <a class="btn grow" href="sms:${esc(tel(m.phone))}">💬 문자</a>
    </div>` : ''}
    <div class="card"><dl>
      <dt>전화</dt><dd>${esc(m.phone || '—')}</dd>
      ${m.soon ? `<dt>순</dt><dd>${esc(m.soon)}</dd>` : ''}
      ${m.leader ? `<dt>순장</dt><dd>${esc(m.leader)}</dd>` : ''}
      ${m.family ? `<dt>가족</dt><dd>${esc(m.family)}</dd>` : ''}
      ${m.memo ? `<dt>메모</dt><dd>${esc(m.memo)}</dd>` : ''}
    </dl>
    <div style="text-align:right;margin-top:6px"><button class="btn-sm" data-act="editM" data-id="${m.id}">정보 수정</button></div></div>
    <div class="btnrow">
      <button class="btn grow" data-act="addF">＋ 후속조치</button>
      <button class="btn grow" data-act="addV">＋ 심방 기록</button>
    </div>
    ${section('남은 후속조치', open, open.some((f) => f.due && f.due < t) ? 'late' : '', '남은 후속조치가 없습니다.')}
    <section class="sec"><h2>이력</h2>
      ${events.length ? `<div class="card"><ul class="tl">${events.map((e) => `<li data-act="${e.act}" data-id="${e.id}" style="cursor:pointer"><div class="d">${shortDate(e.d)}</div><div class="x">${e.html}</div></li>`).join('')}</ul></div>`
        : '<div class="empty">심방 기록이나 완료한 후속조치가 여기에 쌓입니다.</div>'}
    </section>`;
}

function viewSettings() {
  setHead('설정');
  return `
    <button class="back" data-act="tab" data-tab="today">‹ 오늘로</button>
    <div class="card">
      <h3 style="margin-top:0">저장 위치</h3>
      ${sb
        ? `<p>☁︎ 클라우드(Supabase)에 저장 중입니다. PC와 폰에서 같은 이메일로 로그인하면 함께 보입니다.</p>
           <p class="muted">로그인: ${esc(user?.email || '')}</p>
           <div class="btnrow" style="margin:0">
             <button class="btn" data-act="setPw">${user?.user_metadata?.has_password ? '비밀번호 변경' : '비밀번호 정하기'}</button>
             <button class="btn" data-act="logout">로그아웃</button>
           </div>`
        : `<p>📱 <b>로컬 모드</b>: 이 기기의 브라우저에만 저장됩니다.</p>
           <p class="muted">PC·폰을 연동하려면 README.md의 안내대로 Supabase를 만들고 <code>config.js</code>에 주소와 키를 넣으세요. 그 전에 쓴 데이터는 아래 ‘백업 내보내기’ 후 클라우드에서 ‘가져오기’로 옮길 수 있습니다.</p>`}
    </div>
    <div class="card">
      <h3 style="margin-top:0">백업</h3>
      <p class="muted">성도 ${S.members.length}명 · 심방 ${S.visits.length}건 · 후속조치 ${S.followups.length}건</p>
      <div class="btnrow" style="margin:0">
        <button class="btn" data-act="export">백업 내보내기 (JSON)</button>
        <label class="btn" style="cursor:pointer">가져오기<input type="file" accept=".json,application/json" id="importFile" hidden></label>
      </div>
      ${sb ? '' : '<p style="margin:14px 0 0"><button class="btn-sm danger" data-act="wipe">이 기기의 데이터 모두 지우기</button></p>'}
    </div>`;
}

function viewLogin(msg = '') {
  document.body.classList.add('login');
  setHead('심방 후속');
  const email = localStorage.getItem('svft-email') || '';
  $('#main').innerHTML = `<div class="login-box">
    <div class="logo">🌿</div>
    <h2>심방 후속</h2>
    <p class="muted">심방 뒤 챙길 일을 날짜와 체크리스트로 관리합니다.</p>
    ${msg ? `<p class="banner">${esc(msg)}</p>` : ''}
    <form id="loginForm" class="login-form">
      <input id="loginEmail" type="email" required autocomplete="username" placeholder="이메일" value="${esc(email)}">
      <input id="loginPw" type="password" required autocomplete="current-password" placeholder="비밀번호">
      <button class="btn primary">로그인</button>
    </form>
    <p style="margin-top:18px"><button class="btn-sm" data-act="linkLogin">비밀번호가 없거나 잊었어요 → 로그인 메일 받기</button></p>
    <p class="muted" id="linkMsg" style="font-size:14px"></p>
  </div>`;
  $('#loginForm').onsubmit = (e) => {
    e.preventDefault();
    const em = $('#loginEmail').value.trim();
    run(async () => {
      const { error } = await sb.auth.signInWithPassword({ email: em, password: $('#loginPw').value });
      if (error) throw new Error(/invalid/i.test(error.message) ? '이메일 또는 비밀번호가 맞지 않습니다' : error.message);
      localStorage.setItem('svft-email', em);
      // 화면 전환은 onAuthStateChange(SIGNED_IN)에서
    });
  };
}

async function sendLoginLink() {
  const em = $('#loginEmail').value.trim();
  if (!em) { toast('이메일을 먼저 입력하세요'); $('#loginEmail').focus(); return; }
  await run(async () => {
    const { error } = await sb.auth.signInWithOtp({ email: em, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
    if (error) throw new Error(/rate|seconds/i.test(error.message) ? '메일을 너무 자주 보냈습니다. 잠시 뒤 다시 시도하세요' : error.message);
    localStorage.setItem('svft-email', em);
    $('#linkMsg').textContent = `${em} 로 로그인 메일(영문, Supabase 발신)을 보냈습니다. 메일의 링크를 누르면 로그인되고, 이 창도 자동으로 열립니다. 로그인한 뒤 ⚙︎ 설정에서 비밀번호를 정해 두세요.`;
  });
}

function openSetPassword() {
  openSheet(`<form id="pwf">
    <h2>비밀번호 ${user?.user_metadata?.has_password ? '변경' : '정하기'}</h2>
    <p class="muted" style="margin:0">정해 두면 PC·폰에서 메일 없이 이메일과 비밀번호로 로그인합니다.</p>
    <input type="email" autocomplete="username" value="${esc(user?.email || '')}" hidden>
    <label for="pw1">새 비밀번호 <small>8자 이상</small></label>
    <input id="pw1" type="password" autocomplete="new-password" minlength="8" required>
    <label for="pw2">한 번 더</label>
    <input id="pw2" type="password" autocomplete="new-password" minlength="8" required>
    <div class="actions"><span class="sp"></span>
      <button type="button" data-act="close">취소</button>
      <button class="primary">저장</button>
    </div>
  </form>`, (el) => {
    el.querySelector('#pwf').onsubmit = (e) => {
      e.preventDefault();
      const p1 = $('#pw1').value, p2 = $('#pw2').value;
      if (p1 !== p2) { toast('두 비밀번호가 다릅니다'); return; }
      run(async () => {
        const { data, error } = await sb.auth.updateUser({ password: p1, data: { has_password: true } });
        if (error) throw error;
        user = data.user; closeSheet(); toast('비밀번호를 저장했습니다'); render();
      });
    };
  });
}

/* ---------- sheets ---------- */
function openSheet(html, mount) {
  $('#sheet').innerHTML = html;
  $('#sheetWrap').hidden = false;
  mount?.($('#sheet'));
}
function closeSheet() { $('#sheetWrap').hidden = true; $('#sheet').innerHTML = ''; }

const pickSel = (m) => m
  ? `<span class="sel">${esc(m.name)}${m.soon ? ' · ' + esc(m.soon) : ''}<button type="button" data-act="unpick" aria-label="선택 해제">✕</button></span>`
  : '<span class="muted" style="font-size:14px">선택 안 함 (공동 업무)</span>';

function openFollowup(f = {}, preset = {}) {
  const isNew = !f.id;
  const v = { kind: 'call', priority: 0, ...preset, ...f };
  const repeatOpts = [[0, '반복 안 함'], [7, '1주마다'], [14, '2주마다'], [30, '한 달마다']];
  const quick = [['', '날짜 없음'], [0, '오늘'], [1, '내일'], [3, '3일 뒤'], [7, '1주 뒤'], [14, '2주 뒤']];
  openSheet(`<form id="ff">
    <h2>${isNew ? '후속조치 추가' : '후속조치 편집'}</h2>
    <label>성도</label>
    <div class="picker">
      <input type="hidden" name="member_id" value="${esc(v.member_id || '')}">
      <div id="pickSel">${pickSel(memberOf(v.member_id))}</div>
      <input id="mq" type="search" placeholder="이름·순으로 찾기" autocomplete="off">
      <div id="mres"></div>
    </div>
    <label for="f-title">할 일</label>
    <input id="f-title" name="title" required maxlength="200" value="${esc(v.title || '')}" placeholder="예: 수술 경과 전화드리기">
    <label for="f-asg">담당 <small>비우면 내가 할 일 · 예: 순장, 교구, 본인</small></label>
    <input id="f-asg" name="assignee" maxlength="40" value="${esc(v.assignee || '')}" placeholder="내가 할 일이면 비워 두세요">
    <label>유형</label>
    <div class="chips">${Object.entries(KINDS).map(([k, [e, n]]) => `<label class="chip"><input type="radio" name="kind" value="${k}" ${v.kind === k ? 'checked' : ''}><span>${e} ${n}</span></label>`).join('')}</div>
    <label for="f-due">날짜 <small>비워 두면 체크리스트로 갑니다</small></label>
    <input id="f-due" type="date" name="due" value="${esc(v.due || '')}">
    <div class="chips quick">
      ${quick.map(([n, l]) => `<button type="button" class="chip-btn" data-act="setDue" data-n="${n}">${l}</button>`).join('')}
      ${!isNew && v.due ? '<button type="button" class="chip-btn" data-act="snooze" data-n="1">＋1일 미루기</button><button type="button" class="chip-btn" data-act="snooze" data-n="7">＋1주 미루기</button>' : ''}
    </div>
    <label>중요도</label>
    <div class="chips">${PRI.map((p, i) => `<label class="chip pri${i}"><input type="radio" name="priority" value="${i}" ${+v.priority === i ? 'checked' : ''}><span>${p}</span></label>`).join('')}</div>
    <label for="f-rep">반복 <small>완료하면 다음 할 일이 자동으로 생깁니다</small></label>
    <select id="f-rep" name="repeat_days">${repeatOpts.map(([n, l]) => `<option value="${n}" ${(+v.repeat_days || 0) === n ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <label for="f-memo">메모</label>
    <textarea id="f-memo" name="memo" rows="2">${esc(v.memo || '')}</textarea>
    ${v.done_at ? `<label>완료 메모 <small>${shortDate(isoToYmd(v.done_at))} 완료</small></label><textarea name="done_note" rows="2">${esc(v.done_note || '')}</textarea>` : ''}
    <div class="actions">
      ${isNew ? '' : `<button type="button" class="danger" data-act="delF" data-id="${f.id}">삭제</button>`}
      <span class="sp"></span>
      <button type="button" data-act="close">취소</button>
      <button class="primary">저장</button>
    </div>
  </form>`, (el) => {
    el.querySelector('#ff').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const row = {
        member_id: fd.get('member_id') || null,
        title: fd.get('title').trim(),
        kind: fd.get('kind') || 'etc',
        due: fd.get('due') || null,
        priority: +fd.get('priority') || 0,
        repeat_days: +fd.get('repeat_days') || null,
        memo: fd.get('memo').trim() || null,
        assignee: (fd.get('assignee') || '').trim() || null,
      };
      if (fd.has('done_note')) row.done_note = fd.get('done_note').trim() || null;
      run(async () => {
        if (isNew) await db.insert('followups', row); else await db.update('followups', f.id, row);
        closeSheet();
        toast(row.due ? `${shortDate(row.due)} 캘린더에 넣었습니다` : '체크리스트에 넣었습니다');
        render();
      });
    };
  });
}

function openComplete(f) {
  openSheet(`<form id="cf">
    <h2>✓ 완료: ${esc(f.title)}</h2>
    <label for="c-note">결과 메모 <small>성도 이력에 남습니다 (선택)</small></label>
    <textarea id="c-note" name="note" rows="3" placeholder="예: 통화함. 수술 잘 끝나서 다음 주 퇴원 예정"></textarea>
    ${f.repeat_days ? `<p class="muted">🔁 ${f.repeat_days}일 뒤(${shortDate(addDays(today(), f.repeat_days))}) 같은 할 일이 다시 생깁니다.</p>` : ''}
    <div class="actions"><span class="sp"></span>
      <button type="button" data-act="close">취소</button>
      <button class="primary">완료</button>
    </div>
  </form>`, (el) => {
    el.querySelector('#cf').onsubmit = (e) => {
      e.preventDefault();
      const note = new FormData(e.target).get('note').trim();
      const { id, created_at, done_at, done_note, owner_id, source, ...rest } = f;
      run(async () => {
        await db.update('followups', f.id, { done_at: new Date().toISOString(), done_note: note || null });
        if (f.repeat_days) await db.insert('followups', { ...rest, due: addDays(today(), f.repeat_days) });
        closeSheet(); toast('완료했습니다'); render();
      });
    };
  });
}

function openMember(m = {}, after) {
  const isNew = !m.id;
  const field = (name, label, attrs = '') => `<label for="m-${name}">${label}</label><input id="m-${name}" name="${name}" value="${esc(m[name] || '')}" ${attrs}>`;
  openSheet(`<form id="mf">
    <h2>${isNew ? '성도 추가' : '성도 정보 수정'}</h2>
    ${field('name', '이름', 'required maxlength="50"')}
    ${field('phone', '전화번호', 'type="tel" inputmode="tel" placeholder="010-0000-0000"')}
    ${field('soon', '순', 'placeholder="예: 101순"')}
    ${field('leader', '순장')}
    <label for="m-family">가족</label><textarea id="m-family" name="family" rows="2">${esc(m.family || '')}</textarea>
    <label for="m-memo">메모</label><textarea id="m-memo" name="memo" rows="2">${esc(m.memo || '')}</textarea>
    <div class="actions">
      ${isNew ? '' : `<button type="button" class="danger" data-act="delM" data-id="${m.id}">삭제</button>`}
      <span class="sp"></span>
      <button type="button" data-act="close">취소</button>
      <button class="primary">저장</button>
    </div>
  </form>`, (el) => {
    el.querySelector('#mf').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const row = {};
      for (const k of ['name', 'phone', 'soon', 'leader', 'family', 'memo']) row[k] = (fd.get(k) || '').trim() || null;
      run(async () => {
        const saved = isNew ? await db.insert('members', row) : await db.update('members', m.id, row);
        closeSheet(); toast('저장했습니다');
        if (after) after(saved);
        else { ui.tab = 'member'; ui.memberId = saved.id; render(); }
      });
    };
  });
}

function openVisit(v = {}, memberId) {
  const isNew = !v.id;
  const mid = v.member_id || memberId;
  openSheet(`<form id="vf">
    <h2>심방 기록 · ${esc(memberOf(mid)?.name || '')}</h2>
    <label for="v-date">날짜</label><input id="v-date" type="date" name="date" required value="${esc(v.date || today())}">
    <label for="v-sum">요약</label><textarea id="v-sum" name="summary" rows="5" placeholder="근황, 기도제목 등">${esc(v.summary || '')}</textarea>
    <div class="actions">
      ${isNew ? '' : `<button type="button" class="danger" data-act="delV" data-id="${v.id}">삭제</button>`}
      <span class="sp"></span>
      <button type="button" data-act="close">취소</button>
      ${isNew ? '<button name="next" value="1">저장 후 후속조치 추가</button>' : ''}
      <button class="primary">저장</button>
    </div>
  </form>`, (el) => {
    el.querySelector('#vf').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const row = { member_id: mid, date: fd.get('date'), summary: fd.get('summary').trim() || null };
      const next = e.submitter?.name === 'next';
      run(async () => {
        if (isNew) await db.insert('visits', row); else await db.update('visits', v.id, row);
        closeSheet(); render();
        if (next) openFollowup({}, { member_id: mid }); else toast('심방 기록을 저장했습니다');
      });
    };
  });
}

/* ---------- demo data (로컬 모드 둘러보기용, 가상의 인물) ---------- */
async function loadDemo() {
  const t = today();
  const ms = [
    { name: '김은혜', soon: '101순', leader: '박소망', phone: '010-1234-5678', family: '남편, 자녀 2' },
    { name: '이믿음', soon: '101순', leader: '박소망', phone: '010-2345-6789' },
    { name: '최사랑', soon: '102순', leader: '정기쁨', phone: '010-3456-7890', memo: '어머니 요양병원 입원 중' },
    { name: '한평안', soon: '103순', leader: '오온유', phone: '010-4567-8901' },
  ];
  const saved = [];
  for (const m of ms) saved.push(await db.insert('members', m));
  const [a, b, c, d] = saved.map((m) => m.id);
  await db.insert('visits', { member_id: a, date: addDays(t, -3), summary: '남편 무릎 수술 예정. 자녀 진로 고민.' });
  await db.insert('visits', { member_id: c, date: addDays(t, -3), summary: '어머니 병환으로 지쳐 있음. 주일 예배 출석 어려움.' });
  const fs = [
    { member_id: a, title: '남편 수술 경과 전화', kind: 'call', due: addDays(t, -1), priority: 2 },
    { member_id: c, title: '요양병원 어머니 병문안', kind: 'visit', due: t, priority: 1 },
    { member_id: b, title: '새가족반 안내 문자', kind: 'connect', due: t },
    { member_id: a, title: '자녀 진로 상담 — 청년부 목사님 연결', kind: 'connect', due: addDays(t, 4) },
    { member_id: c, title: '안부 전화', kind: 'call', due: addDays(t, 6), repeat_days: 14 },
    { member_id: d, title: '이사 후 새 주소 받기', kind: 'etc' },
    { member_id: c, title: '어머니 쾌유 중보기도 요청', kind: 'pray', priority: 1 },
    { member_id: b, title: '성경공부 교재 전달', kind: 'help' },
  ];
  for (const f of fs) await db.insert('followups', f);
  const done = await db.insert('followups', { member_id: d, title: '첫 심방 감사 문자', kind: 'call', due: addDays(t, -5) });
  await db.update('followups', done.id, { done_at: new Date(Date.now() - 4 * 86400000).toISOString(), done_note: '답장 옴. 다음 달 순모임 참석 약속.' });
}

/* ---------- events ---------- */
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) {
    if (e.target.id === 'sheetWrap') closeSheet();
    return;
  }
  const { act, id } = el.dataset;
  const form = el.closest('form');
  const actions = {
    tab: () => { ui.tab = el.dataset.tab; window.scrollTo(0, 0); render(); },
    settings: () => { ui.tab = 'settings'; render(); },
    close: closeSheet,
    toggle: () => {
      const f = S.followups.find((x) => x.id === id);
      if (!f.done_at) return openComplete(f);
      run(async () => { await db.update('followups', id, { done_at: null, done_note: null }); toast('완료를 취소했습니다'); render(); });
    },
    editF: () => openFollowup(S.followups.find((x) => x.id === id)),
    delF: () => {
      if (!confirm('이 후속조치를 삭제할까요? 되돌릴 수 없습니다.')) return;
      run(async () => { await db.remove('followups', id); closeSheet(); toast('삭제했습니다'); render(); });
    },
    addF: () => openFollowup({}, {
      member_id: ui.tab === 'member' ? ui.memberId : undefined,
      due: ui.tab === 'cal' ? ui.calSel : undefined,
    }),
    openM: () => { if (!memberOf(id)) return; closeSheet(); ui.tab = 'member'; ui.memberId = id; window.scrollTo(0, 0); render(); },
    addM: () => openMember({ name: ui.q && !/\d{3}/.test(ui.q) ? ui.q : '' }),
    editM: () => openMember(memberOf(id)),
    delM: () => {
      const m = memberOf(id);
      if (!confirm(`${m.name} 님을 삭제할까요?\n심방 기록도 함께 지워지고, 후속조치는 성도 없이 남습니다. 되돌릴 수 없습니다.`)) return;
      run(async () => { await db.remove('members', id); closeSheet(); ui.tab = 'members'; toast('삭제했습니다'); render(); });
    },
    addV: () => openVisit({}, ui.memberId),
    editV: () => openVisit(S.visits.find((x) => x.id === id)),
    delV: () => {
      if (!confirm('이 심방 기록을 삭제할까요? 되돌릴 수 없습니다.')) return;
      run(async () => { await db.remove('visits', id); closeSheet(); toast('삭제했습니다'); render(); });
    },
    setDue: () => { const n = el.dataset.n; form.due.value = n === '' ? '' : addDays(today(), +n); },
    snooze: () => { form.due.value = addDays(form.due.value || today(), +el.dataset.n); },
    pickM: () => {
      form.member_id.value = id;
      $('#pickSel').innerHTML = pickSel(memberOf(id));
      $('#mq').value = ''; $('#mres').innerHTML = '';
    },
    unpick: () => { form.member_id.value = ''; $('#pickSel').innerHTML = pickSel(null); },
    quickM: () => {
      const name = $('#mq').value.trim();
      run(async () => {
        const m = await db.insert('members', { name });
        form.member_id.value = m.id; $('#pickSel').innerHTML = pickSel(m);
        $('#mq').value = ''; $('#mres').innerHTML = ''; toast(`${name} 님을 성도로 추가했습니다 (전화번호는 성도 탭에서)`);
      });
    },
    selDay: () => { ui.calSel = el.dataset.d; render(); },
    month: () => {
      const n = +el.dataset.n;
      if (n === 0) { ui.calMonth = today().slice(0, 7); ui.calSel = today(); }
      else { const [y, m] = ui.calMonth.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); ui.calMonth = ymd(d).slice(0, 7); }
      render();
    },
    wipe: () => {
      if (sb || !confirm('이 기기에 저장된 성도·심방·후속조치를 모두 지울까요? 되돌릴 수 없습니다.\n(필요하면 먼저 백업을 내보내세요)')) return;
      localStorage.removeItem(LS_KEY); for (const t of TABLES) S[t] = [];
      ui.tab = 'today'; toast('모두 지웠습니다'); render();
    },
    demo: () => run(async () => { await loadDemo(); toast('예시 데이터를 넣었습니다'); render(); }),
    export: () => {
      const blob = new Blob([JSON.stringify({ app: 'simbang-followup', version: 1, exported_at: new Date().toISOString(), ...S }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `심방후속-백업-${today()}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    linkLogin: () => sendLoginLink(),
    setPw: () => openSetPassword(),
    logout: () => run(async () => { await sb.auth.signOut(); }),
  };
  actions[act]?.();
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { ui.q = e.target.value; $('#mlist').innerHTML = memberList(); }
  if (e.target.id === 'mq') {
    const q = e.target.value.trim();
    if (!q) { $('#mres').innerHTML = ''; return; }
    const hits = S.members.filter((m) => memberMatches(m, q)).sort(byName).slice(0, 8);
    $('#mres').innerHTML = hits.map((m) => `<button type="button" class="chip-btn" data-act="pickM" data-id="${m.id}">${esc(m.name)}${m.soon ? ' · ' + esc(m.soon) : ''}</button>`).join('')
      + `<button type="button" class="chip-btn" data-act="quickM">＋ ‘${esc(q)}’ 새 성도</button>`;
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id !== 'importFile') return;
  const file = e.target.files[0]; if (!file) return;
  run(async () => {
    const data = JSON.parse(await file.text());
    if (!TABLES.some((t) => Array.isArray(data[t]))) throw new Error('심방 후속 백업 파일이 아닙니다');
    const n = TABLES.map((t) => (data[t] || []).length);
    if (!confirm(`성도 ${n[0]}명, 심방 ${n[1]}건, 후속조치 ${n[2]}건을 가져올까요?\n같은 항목은 백업 내용으로 덮어씁니다.`)) return;
    await db.importAll(data); toast('가져왔습니다'); render();
  });
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheetWrap').hidden) closeSheet(); });

// 다른 탭·기기에서 바뀐 내용을 앱으로 돌아올 때 다시 불러오기
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && sb && user && $('#sheetWrap').hidden) run(async () => { await db.loadAll(); render(); });
});
// 자정이 지나 '오늘'이 바뀌면 다시 그리기
let lastDay = today();
setInterval(() => { if (today() !== lastDay) { lastDay = today(); if ($('#sheetWrap').hidden) render(); } }, 60000);

/* ---------- start ---------- */
async function init() {
  if (USE_SUPA) {
    try {
      const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
      sb = createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
      const { data: { session } } = await sb.auth.getSession();
      // 다른 탭(메일 링크)이나 이 탭에서 로그인·로그아웃하면 화면을 바로 바꾼다
      sb.auth.onAuthStateChange((event, s2) => {
        if (event === 'SIGNED_IN' && s2 && !user) {
          user = s2.user;
          setTimeout(() => run(async () => { await db.loadAll(); render(); }), 0);
        } else if (event === 'SIGNED_OUT') {
          user = null; for (const t of TABLES) S[t] = []; viewLogin();
        } else if (s2) user = s2.user;
      });
      if (!session) return viewLogin();
      user = session.user;
      if (location.search.includes('code=') || location.hash.includes('access_token')) history.replaceState(null, '', location.pathname);
    } catch (err) {
      console.error(err);
      return viewLogin('서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
    }
  }
  await run(db.loadAll);
  render();
}
init();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
