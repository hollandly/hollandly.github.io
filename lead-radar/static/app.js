/* 线索雷达 LeadRadar v1.1 前端逻辑（无内联脚本，事件委托，全部动态内容转义） */
'use strict';

const $ = id => document.getElementById(id);
const TIT = { ov: '数据总览', leads: '线索池', dm: '触达中心', kw: '关键词库', scan: '扫描任务', logs: '运行日志' };
// API 地址：默认同源（本机/隧道页面）；GitHub Pages 静态前端通过 meta 指定后端地址，并用 Bearer 会话令牌鉴权
const API_BASE = (((document.querySelector('meta[name="lr-api"]') || {}).content) || '').replace(/\/+$/, '');
let TOKEN = '';
try { TOKEN = localStorage.getItem('lr_token') || ''; } catch { /* 隐私模式可能禁用存储 */ }
function setToken(t) {
  TOKEN = t || '';
  try { if (TOKEN) localStorage.setItem('lr_token', TOKEN); else localStorage.removeItem('lr_token'); } catch { /* ignore */ }
}
function authHeaders() { return TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {}; }

let KW = [], LEAD_CACHE = [], STAT = {}, DM_STATUS = '待触达', editingId = null;
let META = { platforms: ['抖音', '小红书', '快手', 'B站', '知乎', '微博', 'TikTok', 'X'] };
let booted = false;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(m) {
  const t = $('toast');
  t.textContent = m;
  t.classList.add('on');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('on'), 2600);
}

async function api(p, opt) {
  const o = Object.assign({ credentials: 'same-origin' }, opt || {});
  o.headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders(), o.headers || {});
  const r = await fetch(API_BASE + p, o);
  if (r.status === 401) {
    setToken('');
    showLogin();
    const e = new Error('登录已失效，请重新输入密钥');
    e.status = 401;
    throw e;
  }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) {
    const e = new Error((data && data.error) || ('请求失败 ' + r.status));
    e.status = r.status;
    throw e;
  }
  return data;
}

/* ===== 登录 ===== */
function showLogin() {
  $('authLayer').hidden = false;
  $('app').hidden = true;
  setTimeout(() => { try { $('keyInput').focus(); } catch { /* ignore */ } }, 50);
}
function hideLogin() {
  $('authLayer').hidden = true;
  $('app').hidden = false;
}

async function submitLogin(ev) {
  ev.preventDefault();
  const key = $('keyInput').value.trim();
  if (!key) return;
  const btn = $('loginBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> 验证中…';
  $('loginErr').textContent = '';
  try {
    const r = await fetch(API_BASE + '/api/auth/login', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      $('loginErr').textContent = d.error || '登录失败，请稍后再试';
      return;
    }
    if (d.token) setToken(d.token);
    $('keyInput').value = '';
    hideLogin();
    boot();
  } catch {
    $('loginErr').textContent = '网络异常，请检查网络后重试';
  } finally {
    btn.disabled = false;
    btn.textContent = '进入工作台';
  }
}

async function logout() {
  try { await fetch(API_BASE + '/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: authHeaders() }); } catch { /* ignore */ }
  setToken('');
  location.reload();
}

async function exportData(fmt) {
  try {
    const r = await fetch(API_BASE + '/api/export?format=' + encodeURIComponent(fmt), { headers: authHeaders() });
    if (r.status === 401) { setToken(''); showLogin(); return; }
    if (!r.ok) { toast('导出失败，请稍后重试'); return; }
    const blob = await r.blob();
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = 'leads-' + new Date().toISOString().slice(0, 10) + '.' + (fmt === 'csv' ? 'csv' : 'json');
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('已开始下载 ' + fmt.toUpperCase());
  } catch { toast('导出失败，请检查网络'); }
}

/* ===== 导航 ===== */
function closeDrawer() {
  $('side').classList.remove('open');
  $('backdrop').classList.remove('on');
}
function go(v) {
  if (!TIT[v]) return;
  document.querySelectorAll('.view').forEach(x => x.classList.remove('on'));
  $('v-' + v).classList.add('on');
  document.querySelectorAll('.ni').forEach(n => n.classList.toggle('on', n.dataset.v === v));
  $('pt').textContent = TIT[v];
  closeDrawer();
  window.scrollTo({ top: 0 });
  if (v === 'leads') loadLeads();
  if (v === 'dm') loadDM();
  if (v === 'kw') loadKw();
  if (v === 'logs') loadRuns();
  if (v === 'ov') loadStats();
  if (v === 'scan') loadStatus();
}

async function refreshAll() {
  await Promise.all([loadStatus(), loadStats(), loadLeads(), loadDM(), loadKw(), loadRuns()]);
  toast('数据已刷新');
}

/* ===== 数据渲染 ===== */
async function loadStatus() {
  const s = await api('/api/status');
  META = s;
  const live = (s.loggedIn || []).filter(x => x.logged).map(x => x.platform);
  $('sfStatus').textContent = '服务在线';
  $('sfMode').textContent = '采集引擎：' + (s.cliReady ? '已就绪' : '未构建') + ' · ' + (live.length ? '已登录 ' + live.join('/') : '演示模式');
  $('loginState').innerHTML = (s.loggedIn || []).map(x =>
    '<span class="chk static' + (x.logged ? ' on' : '') + '">' +
      esc(x.platform) + (x.logged ? ' ✓ 已登录' : ' 未登录') +
      (x.searchable ? '' : ' · 无搜索') +
    '</span>').join('');
  if (!s.cliReady) {
    $('scanHint').textContent = '采集引擎未就绪，当前使用演示数据跑通闭环。';
  } else if (!live.length) {
    $('scanHint').innerHTML = '未检测到扫码登录态，当前为演示模式。要真实采集：在服务器终端运行 <code>./login.sh xhs</code>（小红书）或 <code>./login.sh douyin</code>（抖音）扫码，完成后刷新本页。';
  } else {
    $('scanHint').textContent = '已检测到登录态（' + live.join('、') + '），这些平台走真实采集；未登录平台用演示数据。';
  }
  // 自动任务回填
  const a = s.autoScan || {};
  $('autoEnabled').checked = !!a.enabled;
  $('autoTime').value = /^([01]\d|2[0-3]):[0-5]\d$/.test(a.time || '') ? a.time : '09:00';
  $('autoKw').value = a.keyword || '';
  renderChecks($('autoPlats'), a.platforms || [], true);
  const when = a.enabled ? ('已开启：每天 ' + a.time + ' 扫描「' + (a.platforms || []).join('、') + '」') : '未开启：开启后到点自动扫描并入库';
  $('autoState').textContent = when + (s.lastAutoScanDate ? ' · 最近自动执行 ' + s.lastAutoScanDate : '');
}

async function loadStats() {
  STAT = await api('/api/stats');
  $('kTotal').textContent = STAT.total ?? '—';
  $('kHigh').textContent = STAT.high ?? '—';
  $('kTouched').textContent = STAT.touched ?? '—';
  $('kReplied').textContent = STAT.replied ?? '—';
  $('byPlat').innerHTML = bars(STAT.byPlatform || [], 'platform', '#6366f1,#8b5cf6');
  $('byInd').innerHTML = bars(STAT.byIndustry || [], 'industry', '#0891b2,#4f46e5');
}
function bars(list, key, grad) {
  if (!list.length) return '<div class="empty">暂无数据</div>';
  const max = Math.max(1, ...list.map(x => x.c));
  return list.map(x =>
    '<div style="display:flex;align-items:center;gap:10px;margin:9px 0;font-size:12px">' +
      '<span style="width:68px;color:var(--muted);flex:0 0 68px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(x[key]) + '</span>' +
      '<div style="flex:1;height:8px;background:#f1f5f9;border-radius:5px;overflow:hidden"><div style="height:100%;width:' + (x.c / max * 100) + '%;background:linear-gradient(90deg,' + grad + ');border-radius:5px"></div></div>' +
      '<b style="width:28px;text-align:right">' + Number(x.c) + '</b>' +
    '</div>').join('');
}

function hl(t, kws) {
  let s = esc(t);
  (kws || '').split(',').filter(Boolean).forEach(k => {
    const ek = esc(k);
    if (ek) s = s.split(ek).join('<mark>' + ek + '</mark>');
  });
  return s;
}

function fillSelects() {
  const ps = META.platforms || [];
  $('fp').innerHTML = '<option value="">全部平台</option>' + ps.map(p => '<option>' + esc(p) + '</option>').join('');
  $('fi').innerHTML = '<option value="">全部行业</option>' + ['物流运输', '装修建材', '企业服务', '制造加工', '仓储租赁', '教育培训'].map(i => '<option>' + esc(i) + '</option>').join('');
  renderChecks($('platChecks'), ['抖音', '小红书'], true);
}

function renderChecks(el, selected, withClass) {
  const ps = (META && META.platforms) || [];
  const sel = new Set(selected || []);
  el.innerHTML = ps.map(p =>
    '<label class="chk' + (sel.has(p) ? ' on' : '') + '"><input type="checkbox" value="' + esc(p) + '"' + (sel.has(p) ? ' checked' : '') + '><span>' + esc(p) + '</span></label>').join('');
}

function checkedValues(id) {
  return [...$(id).querySelectorAll('input[type=checkbox]')].filter(x => x.checked).map(x => x.value);
}

async function loadLeads() {
  const q = new URLSearchParams();
  if ($('fq').value.trim()) q.set('q', $('fq').value.trim());
  if ($('fp').value) q.set('platform', $('fp').value);
  if ($('fi').value) q.set('industry', $('fi').value);
  if ($('fs').value) q.set('minScore', $('fs').value);
  const d = await api('/api/leads?' + q.toString());
  LEAD_CACHE = d.leads || [];
  $('leadCnt').textContent = '共 ' + d.total + ' 条';
  if (!LEAD_CACHE.length) {
    $('leadList').innerHTML = '<div class="card empty">暂无线索，先去「扫描任务」跑一轮</div>';
    return;
  }
  $('leadList').innerHTML = LEAD_CACHE.map(l => {
    const cls = l.score >= 80 ? 'a' : l.score >= 60 ? 'b' : 'c';
    const st = l.status === '待触达' ? 'w' : l.status === '已回复' ? 'r' : 'd';
    return '<div class="lead">' +
      '<div class="ltop"><span class="pf">' + esc(l.platform) + '</span><span class="au">' + esc(l.author || '匿名') + '</span><span class="tm">' + esc(l.collected_at) + '</span></div>' +
      '<div class="ltext">' + hl(l.content, l.keywords) + '</div>' +
      '<div class="lmeta"><span class="tag i">' + esc(l.industry) + '</span>' +
        (l.keywords ? '<span class="tag">' + esc(l.keywords) + '</span>' : '') +
        (l.contact ? '<span class="tag">' + esc(l.contact) + '</span>' : '') +
        '<span class="stat ' + st + '">' + esc(l.status) + '</span>' +
        '<div style="margin-left:auto;display:flex;align-items:center;gap:8px"><span style="font-size:10px;color:var(--faint)">' + Number(l.score) + '分</span><div class="score ' + cls + '">' + Number(l.score) + '</div></div></div>' +
      '<div class="lact">' +
        '<button class="btn sm" data-act="detail" data-id="' + Number(l.id) + '" type="button">详情/评分</button>' +
        '<button class="btn sm pri" data-act="draft" data-id="' + Number(l.id) + '" type="button">✦ 生成话术</button>' +
        '<button class="btn sm" data-act="mark" data-id="' + Number(l.id) + '" data-status="已触达" type="button">标记已触达</button>' +
        '<button class="btn sm" data-act="mark" data-id="' + Number(l.id) + '" data-status="已回复" type="button">标记已回复</button>' +
      '</div></div>';
  }).join('');
}

function viewDetail(id) {
  const l = LEAD_CACHE.find(x => Number(x.id) === Number(id));
  if (!l) { toast('线索数据已刷新，请重新点击'); return; }
  toast('意向 ' + l.score + ' 分 = 关键词' + l.score_kw + ' + 需求' + l.score_intent + ' + 时效' + l.score_time + ' + 联系方式' + l.score_contact + '（满分35/30/20/15）');
}

async function genDraft(id) {
  await api('/api/draft', { method: 'POST', body: JSON.stringify({ id: Number(id), channel: '站内私信' }) });
  toast('话术已生成，见触达中心');
  go('dm');
}
async function mark(id, status) {
  await api('/api/leads/' + Number(id), { method: 'PATCH', body: JSON.stringify({ status }) });
  toast('已标记为' + status);
  loadLeads();
  loadStats();
  if ($('v-dm').classList.contains('on')) loadDM();
}

async function loadDM() {
  const d = await api('/api/leads?status=' + encodeURIComponent(DM_STATUS));
  if (!d.leads.length) { $('dmList').innerHTML = '<div class="card empty">该状态下暂无线索</div>'; return; }
  $('dmList').innerHTML = d.leads.map(l =>
    '<div class="lead">' +
      '<div class="ltop"><span class="pf">' + esc(l.platform) + '</span><span class="au">' + esc(l.author || '匿名') + '</span><span class="tm">' + esc(l.industry) + ' · ' + Number(l.score) + '分</span></div>' +
      '<div class="ltext">' + esc(l.content) + '</div>' +
      (l.message ? '<div style="background:var(--paper);border-radius:8px;padding:11px 13px;font-size:12px;margin:8px 0;line-height:1.7">' + esc(l.message) + '</div>' : '<div style="font-size:11px;color:var(--faint);margin:8px 0">尚未生成话术</div>') +
      '<div class="lact">' +
        '<button class="btn sm" data-act="draft" data-id="' + Number(l.id) + '" type="button">✦ 生成话术</button>' +
        (l.status === '待触达'
          ? '<button class="btn sm pri" data-act="mark" data-id="' + Number(l.id) + '" data-status="已触达" type="button">确认发送</button>'
          : '<button class="btn sm" data-act="mark" data-id="' + Number(l.id) + '" data-status="已回复" type="button">标记已回复</button>') +
      '</div></div>').join('');
}

async function loadKw() {
  const d = await api('/api/keywords');
  KW = d.keywords || [];
  $('kwList').innerHTML = KW.length ? KW.map(k =>
    '<div class="kwrow">' +
      '<div class="kh"><span class="kn">' + esc(k.industry) + '</span><span class="ki">' + (k.enabled ? '启用中' : '已停用') + '</span>' +
        '<button class="sw' + (k.enabled ? ' on' : '') + '" data-act="kwToggle" data-id="' + Number(k.id) + '" type="button" aria-label="切换启用"></button></div>' +
      '<div style="font-size:11px;color:var(--muted);margin-top:6px;word-break:break-all"><b>包含：</b>' + esc(k.include_kw) + '</div>' +
      '<div style="font-size:11px;color:var(--faint);word-break:break-all"><b>排除：</b>' + esc(k.exclude_kw || '—') + '</div>' +
      '<div class="kacts"><button class="btn sm" data-act="kwEdit" data-id="' + Number(k.id) + '" type="button">编辑</button>' +
        '<button class="btn sm dg" data-act="kwDel" data-id="' + Number(k.id) + '" type="button">删除</button></div>' +
    '</div>').join('') : '<div class="card empty">暂无词库，点右上角新建</div>';
}
async function toggleKw(id) {
  const k = KW.find(x => x.id === Number(id));
  if (!k) return;
  await api('/api/keywords/toggle', { method: 'POST', body: JSON.stringify({ id: Number(id), enabled: !k.enabled }) });
  toast(k.enabled ? '已停用' : '已启用');
  loadKw();
}
function editKw(id) {
  editingId = id ? Number(id) : null;
  const k = KW.find(x => x.id === editingId) || {};
  $('mt').textContent = editingId ? '编辑词库' : '新建词库';
  $('mb').innerHTML =
    '<div class="fld"><label>行业名称</label><input id="k_ind" maxlength="30" value="' + esc(k.industry || '') + '"></div>' +
    '<div class="fld"><label>包含关键词（逗号分隔）</label><input id="k_inc" maxlength="300" value="' + esc(k.include_kw || '') + '"></div>' +
    '<div class="fld"><label>排除词（逗号分隔）</label><input id="k_exc" maxlength="200" value="' + esc(k.exclude_kw || '') + '"></div>';
  $('modal').classList.add('on');
}
function closeModal() { $('modal').classList.remove('on'); }
async function saveKw() {
  const body = {
    id: editingId,
    industry: $('k_ind').value.trim(),
    include_kw: $('k_inc').value.trim(),
    exclude_kw: $('k_exc').value.trim(),
    enabled: 1,
  };
  if (!body.industry || !body.include_kw) { toast('请填写行业和关键词'); return; }
  try {
    await api('/api/keywords', { method: 'POST', body: JSON.stringify(body) });
    closeModal();
    toast('已保存');
    loadKw();
  } catch (e) { toast(e.message); }
}
async function delKw(id) {
  const k = KW.find(x => x.id === Number(id));
  if (!k) return;
  if (!window.confirm('删除词库「' + k.industry + '」？此操作不可撤销')) return;
  await api('/api/keywords/' + Number(id), { method: 'DELETE' });
  toast('已删除');
  loadKw();
}

async function doScan() {
  const platforms = checkedValues('platChecks');
  if (!platforms.length) { toast('请至少选择一个平台'); return; }
  const btn = $('scanBtn');
  btn.innerHTML = '<span class="spin"></span> 扫描中…';
  btn.disabled = true;
  try {
    const d = await api('/api/scan', {
      method: 'POST',
      body: JSON.stringify({ platforms, keyword: $('scanKw').value.trim(), maxItems: Number($('scanMax').value) || 30 }),
    });
    const modeLabel = d.mode === 'real' ? '真实采集' : d.mode === 'mixed' ? '部分真实采集' : '演示数据（未扫码登录）';
    const modeColor = d.mode === 'demo' ? 'var(--amber)' : 'var(--green)';
    $('scanResult').className = 'pad';
    $('scanResult').innerHTML = '<div style="font-size:12px;line-height:2"><b>扫描完成</b> · 模式：<span style="color:' + modeColor + '">' + modeLabel + '</span><br>' +
      '扫描 ' + Number(d.scanned) + ' 条 → 命中 ' + Number(d.matched) + ' 条 → 入库 ' + Number(d.added) + ' 条' +
      ((d.details && d.details.length) ? '<br><span style="color:var(--muted);font-size:11px">' + esc(d.details.join('; ')) + '</span>' : '') + '</div>';
    toast('扫描完成，新增 ' + d.added + ' 条线索');
    await Promise.all([loadStats(), loadLeads(), loadRuns()]);
  } catch (e) {
    toast('扫描失败：' + e.message);
    $('scanResult').textContent = '扫描失败：' + e.message;
  } finally {
    btn.innerHTML = '▶ 开始扫描';
    btn.disabled = false;
  }
}

async function saveAuto() {
  const body = {
    autoScan: {
      enabled: $('autoEnabled').checked,
      time: $('autoTime').value || '09:00',
      platforms: checkedValues('autoPlats'),
      keyword: $('autoKw').value.trim(),
    },
  };
  if (body.autoScan.enabled && !body.autoScan.platforms.length) { toast('请至少选择一个平台'); return; }
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
    toast('自动任务已保存');
    loadStatus();
  } catch (e) { toast(e.message); }
}

async function loadRuns() {
  const d = await api('/api/runs');
  $('runList').innerHTML = d.runs.length ? d.runs.map(r =>
    '<div style="padding:11px 0;border-bottom:1px solid var(--line2);font-size:12px">' +
      '<b>' + esc(r.started_at) + '</b> <span style="color:var(--muted)">· ' + esc(r.platforms) + ' · 扫描 ' + Number(r.scanned) + ' → 入库 ' + Number(r.added) + ' · ' + esc(r.status) + '</span>' +
      '<div style="color:var(--faint);font-size:11px;margin-top:3px;word-break:break-all">' + esc(r.note || '') + '</div></div>').join('') : '<div class="empty">暂无运行记录</div>';
}

/* ===== 事件绑定（委托，无内联脚本） ===== */
document.addEventListener('click', ev => {
  const ni = ev.target.closest('.ni');
  if (ni && ni.dataset.v) { go(ni.dataset.v); return; }
  const tab = ev.target.closest('.tab');
  if (tab && tab.dataset.t) {
    document.querySelectorAll('.tab').forEach(x => x.classList.remove('on'));
    tab.classList.add('on');
    DM_STATUS = tab.dataset.t;
    loadDM();
    return;
  }
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id || '';
  if (act === 'refresh') refreshAll();
  else if (act === 'newScan') go('scan');
  else if (act === 'newKw') editKw(null);
  else if (act === 'closeModal') closeModal();
  else if (act === 'saveKw') saveKw();
  else if (act === 'scan') doScan();
  else if (act === 'saveAuto') saveAuto();
  else if (act === 'detail') viewDetail(id);
  else if (act === 'export') exportData(el.dataset.fmt === 'json' ? 'json' : 'csv');
  else if (act === 'draft') genDraft(id).catch(e => toast(e.message));
  else if (act === 'mark') mark(id, el.dataset.status).catch(e => toast(e.message));
  else if (act === 'kwToggle') toggleKw(id).catch(e => toast(e.message));
  else if (act === 'kwEdit') editKw(Number(id));
  else if (act === 'kwDel') delKw(id).catch(e => toast(e.message));
});

document.addEventListener('change', ev => {
  const t = ev.target;
  if (t.matches('.chk input[type=checkbox]')) t.closest('.chk').classList.toggle('on', t.checked);
  if (t.matches('[data-filter="leads"]')) loadLeads();
});

let fqTimer = null;
document.addEventListener('input', ev => {
  if (ev.target.id === 'fq') {
    clearTimeout(fqTimer);
    fqTimer = setTimeout(loadLeads, 220);
  }
});

function initEventsOnce() {
  $('menuBtn').addEventListener('click', () => {
    $('side').classList.add('open');
    $('backdrop').classList.add('on');
  });
  $('backdrop').addEventListener('click', closeDrawer);
  $('logoutBtn').addEventListener('click', logout);
  $('modal').addEventListener('click', ev => { if (ev.target === $('modal')) closeModal(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { closeModal(); closeDrawer(); } });
}

/* ===== 启动 ===== */
async function boot() {
  hideLogin();
  if (booted) return;
  booted = true;
  initEventsOnce();
  try {
    await loadStatus();
    fillSelects();
    await Promise.all([loadStats(), loadLeads(), loadDM(), loadKw(), loadRuns()]);
  } catch (e) {
    if (e.status !== 401) toast(e.message);
  }
  $('sfStatus').textContent = '服务在线';
  $('livePill').textContent = '● 在线';
}

(async function init() {
  $('loginForm').addEventListener('submit', submitLogin);
  try {
    const r = await fetch(API_BASE + '/api/auth/check', { credentials: 'same-origin', headers: authHeaders() });
    const d = await r.json();
    if (d.authed) boot();
    else { setToken(''); showLogin(); }
  } catch {
    showLogin();
    $('loginErr').textContent = '无法连接服务器，请稍后刷新重试';
  }
})();
