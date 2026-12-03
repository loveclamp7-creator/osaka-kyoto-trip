import {projectUrl, publishableKey} from './ledger-config.js';

const byId = name => document.getElementById(name);
const login = byId('ledger-login');
const member = byId('ledger-member');
const entry = byId('ledger-entry');
const status = byId('ledger-status');
const list = byId('ledger-list');
const totals = byId('ledger-totals');
const saveButton = byId('ledger-save');
const cancelButton = byId('ledger-cancel');
const dateToday = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
const yen = amount => '¥' + amount.toLocaleString('ko-KR');
const won = amount => '₩' + amount.toLocaleString('ko-KR');
const safe = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const badge = person => '<span class="ledger-' + person.toLowerCase() + '">' + person + '</span>';
const field = name => entry.elements.namedItem(name);
const fields = ['spent_on','merchant','amount_jpy','category','payer','beneficiary','note'];
let db, session, account, editing, rate;
let rows = [];
let busy = false;
let refreshId = 0;
let rateBusy = false;

export function summarize(records) {
  let total = 0;
  const paid = {A:0,B:0};
  const owed = {A:0,B:0};
  for (const row of records) {
    total += row.amount_jpy;
    paid[row.payer] += row.amount_jpy;
    if (row.beneficiary !== 'shared') owed[row.beneficiary] += row.amount_jpy;
  }
  const shared = total - owed.A - owed.B;
  owed.A += Math.floor(shared / 2);
  owed.B += Math.ceil(shared / 2);
  return {total, paid, owed, transfer:paid.A - owed.A};
}

function charge(amount) {
  return yen(amount) + (rate ? ' · 약 ' + won(Math.round(amount * rate.rate)) : '');
}

function render() {
  if (!account) return;
  const {total, paid, owed, transfer} = summarize(rows);
  totals.innerHTML = `<div class="ledger-summary"><h3>전체 합계 · ${charge(total)}</h3>
    <p>${badge('A')} 결제 ${charge(paid.A)} / 부담 ${charge(owed.A)}</p>
    <p>${badge('B')} 결제 ${charge(paid.B)} / 부담 ${charge(owed.B)}</p>
    <p><strong>${transfer ? (transfer > 0 ? 'B → A ' : 'A → B ') + charge(Math.abs(transfer)) : '보낼 정산금 없음'}</strong></p>
    <p>공동 지출은 합산 후 반반씩 부담해. 남는 1엔은 B가 부담해.</p></div>`;
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.spent_on)) groups.set(row.spent_on, []);
    groups.get(row.spent_on).push(row);
  }
  list.innerHTML = [...groups].map(([day, records]) => `<div class="ledger-day">
    <h3>${safe(day)} · ${charge(summarize(records).total)}</h3>
    ${records.map(row => `<article class="ledger-row"><div>
      <p><strong>${safe(row.merchant)}</strong> · ${safe(row.category)}</p>
      <p>${badge(row.payer)} 결제 · ${charge(row.amount_jpy)} · ${row.beneficiary === 'shared' ? '공동 부담' : badge(row.beneficiary) + ' 개인 부담'}</p>
      ${row.note ? '<p>' + safe(row.note) + '</p>' : ''}
    </div><div class="ledger-actions">
      <button class="btn soft" type="button" data-action="edit" data-id="${safe(row.id)}">수정</button>
      <button class="btn soft" type="button" data-action="delete" data-id="${safe(row.id)}">삭제</button>
    </div></article>`).join('')}</div>`).join('') || '<p>기록한 지출이 없어.</p>';
}

const fxKey = 'osaka-ledger-ecb-jpy-krw-v1';
const validRate = value => value && Number.isFinite(value.rate) && value.rate > 0 && /^\d{4}-\d{2}-\d{2}$/.test(value.date) && Number.isFinite(value.checked);
function showRate(label) {
  const display = rate
    ? `${label} · 100엔 ≈ ${(100 * rate.rate).toFixed(2)}원 · 기준일 ${rate.date} (ECB 현지 날짜) · 조회 ${new Date(rate.checked).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} KST`
    : `${label} · 이전 환율이 없어 엔화만 표시해.`;
  byId('ledger-fx').textContent = display;
  const budgetFx = byId('fx');
  if (rate) {
    budgetFx.value = (100 * rate.rate).toFixed(2);
    budgetFx.readOnly = true;
    window.calculate();
  }
  byId('ledger-budget-status').textContent = rate ? display : '자동 환율 없음 · 수동 입력값으로 예산을 계산해.';
  render();
}
async function updateRate() {
  if (rateBusy) return;
  rateBusy = true;
  try {
    const response = await fetch('https://api.frankfurter.dev/v2/rate/JPY/KRW?providers=ECB', {cache:'no-cache', signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error();
    const data = await response.json();
    const next = {rate:data.rate, date:data.date, checked:Date.now()};
    if (!validRate(next) || data.base !== 'JPY' || data.quote !== 'KRW') throw Error();
    rate = next;
    try { localStorage.setItem(fxKey, JSON.stringify(rate)); } catch {}
    showRate('최신 공시 환율');
  } catch {
    showRate(rate ? '조회 실패 · 마지막 저장 환율' : '환율 조회 실패');
  } finally {
    rateBusy = false;
  }
}
try {
  const cached = JSON.parse(localStorage.getItem(fxKey));
  if (validRate(cached)) {
    rate = cached;
    showRate('저장 환율 · 최신 공시 확인 중');
  }
} catch {}
updateRate();

const budgetStatus = byId('ledger-budget-status');
budgetStatus.insertAdjacentElement('afterend', Object.assign(document.createElement('a'), {href:'#ledger', textContent:'공유 가계부 보기'}));
budgetStatus.nextElementSibling.addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('[data-ledger-tab]').click();
});

function resetForm() {
  editing = null;
  const keptDate = field('spent_on').value;
  entry.reset();
  field('spent_on').value = keptDate || dateToday();
  field('payer').value = account || 'A';
  saveButton.textContent = '지출 추가';
  cancelButton.hidden = true;
}
function setBusy(value) {
  busy = value;
  for (const control of entry.elements) control.disabled = value;
  byId('ledger-refresh').disabled = value;
  byId('ledger-logout').disabled = value;
}
async function refresh({duringWrite = false, afterWrite = false} = {}) {
  if (!account || (busy && !duringWrite)) return;
  const id = ++refreshId;
  try {
    const all = [];
    const pageSize = 250;
    for (let start = 0; ; start += pageSize) {
      const {data,error} = await db.from('trip_expenses').select('*').order('spent_on',{ascending:false})
        .order('id',{ascending:false}).range(start,start + pageSize - 1);
      if (error) throw error;
      all.push(...data);
      if (data.length < pageSize) break;
    }
    if (id !== refreshId || !account) return;
    rows = all;
    render();
    status.textContent = (afterWrite ? '저장 완료 · ' : '') + account + ' 계정 · 공유 내역 확인 ' + new Date().toLocaleTimeString('ko-KR');
  } catch {
    if (id === refreshId && account) status.textContent = (afterWrite ? '변경은 저장됐어. ' : '') + '공유 내역을 불러오지 못했어. 화면에 마지막으로 확인한 내역을 표시해.';
  }
}

async function connect(next) {
  const current = next?.user.id;
  if (current && current === session?.user.id && account) return;
  session = next;
  delete entry.dataset.pendingId;
  ++refreshId;
  account = null;
  rows = [];
  list.replaceChildren();
  totals.replaceChildren();
  member.hidden = true;
  login.hidden = Boolean(next);
  resetForm();
  if (!next) {
    status.textContent = 'A 또는 B 계정으로 로그인해.';
    return;
  }
  status.textContent = '가계부 접근 권한 확인 중';
  const {data,error} = await db.from('trip_members').select('person').eq('user_id',current).maybeSingle();
  if (session?.user.id !== current) return;
  if (error || !data) {
    await db.auth.signOut({scope:'local'});
    status.textContent = error ? '공유 저장소 설정이나 연결을 확인해 줘.' : '이 계정은 가계부에 접근할 수 없어.';
    return;
  }
  account = data.person;
  resetForm();
  member.hidden = false;
  await refresh();
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  const button = login.querySelector('button');
  button.disabled = true;
  status.textContent = '로그인 중';
  try {
    const {error} = await db.auth.signInWithPassword({
      email:login.elements.email.value.trim(), password:login.elements.password.value
    });
    if (error) status.textContent = '로그인에 실패했어. 이메일, 비밀번호, 인터넷 연결을 확인해.';
  } catch {
    status.textContent = '로그인 서버에 연결하지 못했어.';
  } finally {
    login.elements.password.value = '';
    button.disabled = false;
  }
});

byId('ledger-logout').addEventListener('click', async () => {
  const {error} = await db.auth.signOut({scope:'local'});
  if (error) status.textContent = '로그아웃하지 못했어. 인터넷 연결을 확인한 뒤 다시 시도해.';
});
byId('ledger-refresh').addEventListener('click', () => { refresh(); updateRate(); });
cancelButton.addEventListener('click', resetForm);

async function write(query, onSuccess, pending) {
  setBusy(true);
  ++refreshId;
  status.textContent = '공유 저장소에 저장 중';
  try {
    const {data,error} = await query.select('id').maybeSingle();
    if (error?.code === '23505' && pending) {
      const existing = await db.from('trip_expenses').select('*').eq('id',pending.id).maybeSingle();
      if (existing.error || !existing.data) throw error;
      if (!fields.every(name => existing.data[name] === pending[name])) {
        delete entry.dataset.pendingId;
        await refresh({duringWrite:true});
        status.textContent = '앞서 보낸 지출은 이미 저장됐어. 새 내용도 추가하려면 지출 추가를 다시 눌러 줘.';
        return;
      }
      onSuccess();
      await refresh({duringWrite:true, afterWrite:true});
      return;
    }
    if (error) throw error;
    if (!data) {
      await refresh({duringWrite:true});
      status.textContent = '다른 기기에서 먼저 변경했어. 최신 내역을 확인한 뒤 다시 시도해.';
      return;
    }
    onSuccess();
    await refresh({duringWrite:true, afterWrite:true});
  } catch {
    status.textContent = '변경 결과를 확인할 수 없어. 새로고침해 내역을 확인한 뒤 다시 시도해.';
  } finally {
    setBusy(false);
  }
}
entry.addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !account) return;
  const values = Object.fromEntries(fields.map(name => [name, field(name).value.trim()]));
  if (!values.merchant) {
    status.textContent = '가맹점이나 장소를 입력해 줘.';
    field('merchant').focus();
    return;
  }
  values.amount_jpy = Number(values.amount_jpy);
  const table = db.from('trip_expenses');
  const pending = editing ? null : {...values, id: entry.dataset.pendingId ||= crypto.randomUUID()};
  const query = editing
    ? table.update(values).eq('id',editing.id).eq('revision',editing.revision)
    : table.insert(pending);
  write(query, () => { if (pending) delete entry.dataset.pendingId; resetForm(); }, pending);
});
list.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || busy || !account) return;
  const row = rows.find(record => record.id === button.dataset.id);
  if (!row) return;
  if (button.dataset.action === 'edit') {
    editing = row;
    for (const name of fields) field(name).value = row[name];
    saveButton.textContent = '수정 저장';
    cancelButton.hidden = false;
    field('merchant').focus();
  } else if (confirm(row.merchant + ' 지출을 삭제할까? 두 기기에 반영돼.')) {
    write(db.from('trip_expenses').delete().eq('id',row.id).eq('revision',row.revision), () => {
      if (editing?.id === row.id) resetForm();
    });
  }
});

async function init() {
  if (!projectUrl || !publishableKey) {
    status.textContent = '공유 저장소 연결 전이야. 연결 후 A와 B가 로그인할 수 있어.';
    return;
  }
  try {
    const {createClient} = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm');
    db = createClient(projectUrl, publishableKey, {auth:{detectSessionInUrl:false, storageKey:'osaka-trip-ledger-auth'}});
    db.auth.onAuthStateChange((_event, next) => {
      setTimeout(() => connect(next).catch(() => { status.textContent = '공유 저장소 연결을 확인해 줘.'; }), 0);
    });
  } catch {
    status.textContent = '공유 저장소 연결 설정 또는 인터넷 연결을 확인해 줘.';
  }
}
init();
setInterval(() => { if (!document.hidden) refresh(); }, 10000);
setInterval(() => { if (!document.hidden) updateRate(); }, 300000);
window.addEventListener('online', () => { refresh(); updateRate(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); updateRate(); } });

