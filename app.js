/* ============ 智慧停车场系统 · 交互演示实例（纯前端仿真，无任何外部依赖） ============ */
'use strict';

/* ---------- 常量 ---------- */
const DEFAULT_RULE = { firstHour: 5, perHour: 3, freeMin: 15, cap: 40 };
const STEPS = ['入场', '引导', '监测', '寻车', '缴费', '出场'];
const STEP_OF = { idle: 0, entering: 1, entered: 1, driving: 1, parked: 2, finding: 3, payview: 4, paid: 5, exiting: 5, exited: 6 };
const PROV = ['川', '渝', '京', '沪', '粤', '浙', '苏', '鄂'];
const AL = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const STORE_KEY = 'smart_parking_state_v1';
const SESSION_KEY = 'smart_parking_session_v1';
const DEFAULT_PW = '123456';
const RESERVE_MIN = 15;
const DEMO_PLATE = '川A9D666';
const ROLE_LABEL = { owner: '车主', admin: '管理员', ops: '运维' };
const ROLE_VIEW = { owner: '车主端', admin: '管理员后台', ops: '运维中心' };
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 60 * 1000;

const GEO = {
  topY: 60, midY: 325, botY: 590,
  aisles: [65, 500, 935],
  colX: [[103, 171, 239, 307, 375], [563, 631, 699, 767, 835]],
  bandY: [[100, 194], [366, 460]],
  spotW: 62, spotH: 90,
  hub: [500, 325],
};

const els = {};
const state = {
  role: 'guest',
  speed: 1,
  now: 0,
  seq: 0,
  seqAlert: 100,
  spots: [],
  sessions: [],
  history: [],
  alerts: [],
  log: [],
  rule: { ...DEFAULT_RULE },
  userReserve: null,
  plateDraft: '',
  myPlate: '',
  mySessionId: null,
  flowSub: 'idle',
  targetSpotId: null,
  guideCandidates: [],
  guideIdx: 0,
  guideRoutePts: null,
  _guideDistMs: 0,
  walkSpotId: null,
  findPlate: null,
  payMethod: '微信支付',
  paying: false,
  lastReceipt: null,
  _lastPayMin: -1,
  carPos: null,
  popId: null,
  demoRunning: false,
  demoCancel: false,
  autopayPlate: null,
  accounts: [],
  session: null,
  fixingAlertId: null,
  showAllRecords: false,
  lastSavedAt: 0,
  _lastPersist: 0,
  _suspendSave: false,
  _loginTargetRole: null,
};

/* ---------- 小工具 ---------- */
const pad = n => String(n).padStart(2, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtHM(ts){ const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtHMS(ts){ const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
function fmtMD(ts){ const d = new Date(ts); return `${d.getMonth() + 1}月${d.getDate()}日`; }
function fmtDT(ts){ const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtPlate(p){ if(!p) return ''; if(p === '未识别') return p; return p.length > 2 ? p.slice(0, 2) + '·' + p.slice(2) : p; }
function fmtDur(mins){ mins = Math.max(0, Math.floor(mins || 0)); const h = Math.floor(mins / 60), m = mins % 60; return h > 0 ? `${h} 小时 ${m} 分钟` : `${m} 分钟`; }
function normPlate(s){ return String(s || '').toUpperCase().replace(/[^A-Z0-9\u4e00-\u9fa5]/g, ''); }
function validPlate(p){ return /^[\u4e00-\u9fa5][A-Z][A-Z0-9]{5,6}$/.test(p); }
function baseTime(){ const d = new Date(); d.setHours(9, 30, 0, 0); return d.getTime(); }
function spotById(id){ return state.spots.find(s => s.id === id); }
function mySession(){ return state.sessions.find(s => s.id === state.mySessionId) || null; }
function parkedSessions(){ return state.sessions.filter(s => s.spotId); }
function toPoints(pts){ return pts.map(p => `${(+p[0]).toFixed(1)},${(+p[1]).toFixed(1)}`).join(' '); }
function polyLen(pts){ let d = 0; for(let i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i-1][0], pts[i][1] - pts[i-1][1]); return d; }
function nearestAisleX(cx){ return GEO.aisles.reduce((a, b) => Math.abs(b - cx) < Math.abs(a - cx) ? b : a); }

/* ---------- 隐私脱敏（非管理员 / 运维视角） ---------- */
function isPrivileged(){ return state.role === 'admin' || state.role === 'ops'; }
function maskPlate(p){
  if(!p || p === '未识别') return p || '';
  const s = String(p);
  if(s.length <= 3) return s;
  return s.slice(0, 2) + '·' + s.charAt(2) + '***';
}
function dispPlate(plate, mine){
  if(!plate) return '';
  if(plate === '未识别') return plate;
  return (isPrivileged() || mine) ? fmtPlate(plate) : maskPlate(plate);
}
function maskLogForOwner(text){
  if(isPrivileged()) return text;
  const mine = state.myPlate;
  return String(text).replace(/([川渝京沪粤浙苏鄂][A-Z])·?([0-9A-Z]{5,6})/g, (m, pre, rest) => {
    const norm = pre + rest;
    if(mine && norm === mine) return fmtPlate(mine);
    return pre + '·' + rest.charAt(0) + '***';
  });
}

/* ---------- 账号与登录（系统管理） ---------- */
function hashPw(s){
  let h = 2166136261 >>> 0;
  const str = String(s == null ? '' : s);
  for(let i = 0; i < str.length; i++){ h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return 'h' + h.toString(16).padStart(8, '0');
}
function defaultAccounts(){
  return [
    { id: 'U1001', username: 'owner', name: '演示车主', role: 'owner', plate: DEMO_PLATE, enabled: true, hash: hashPw(DEFAULT_PW), fails: 0, lockedUntil: 0 },
    { id: 'U1002', username: 'owner2', name: '王女士', role: 'owner', plate: '川A8Q160', enabled: true, hash: hashPw(DEFAULT_PW), fails: 0, lockedUntil: 0 },
    { id: 'U2001', username: 'admin', name: '停车场管理员', role: 'admin', plate: '', enabled: true, hash: hashPw(DEFAULT_PW), fails: 0, lockedUntil: 0 },
    { id: 'U3001', username: 'ops', name: '设备运维员', role: 'ops', plate: '', enabled: true, hash: hashPw(DEFAULT_PW), fails: 0, lockedUntil: 0 },
  ];
}
function roleLabel(role){ return ROLE_LABEL[role] || role; }
function currentAccount(){ return state.session ? (state.accounts.find(a => a.id === state.session.accountId) || null) : null; }
function accountByRole(role){ return state.accounts.find(a => a.role === role && a.enabled) || state.accounts.find(a => a.role === role) || null; }
function newToken(){
  const rnd = (n) => Math.random().toString(16).slice(2, 2 + n).toUpperCase().padEnd(n, '0');
  return 'TK-' + rnd(8) + '-' + rnd(4);
}
function updateRoleTabs(){
  document.querySelectorAll('.role-tab').forEach(b => b.classList.toggle('active', !!state.session && state.session.role === b.dataset.role));
}
function setSession(acc){
  state.session = { accountId: acc.id, username: acc.username, role: acc.role, name: acc.name, token: newToken() };
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ accountId: acc.id })); } catch(e){}
  state.role = acc.role;
  updateRoleTabs();
}
function restoreSession(){
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if(raw){
      const { accountId } = JSON.parse(raw);
      const acc = state.accounts.find(a => a.id === accountId && a.enabled);
      if(acc){
        state.session = { accountId: acc.id, username: acc.username, role: acc.role, name: acc.name, token: newToken() };
        state.role = acc.role;
      }
    }
  } catch(e){}
  if(!state.session) state.role = 'guest';
  updateRoleTabs();
}
function clearSession(){
  state.session = null;
  state.role = 'guest';
  try { sessionStorage.removeItem(SESSION_KEY); } catch(e){}
  updateRoleTabs();
}

function ruleSummary(r){ return `首小时 ¥${r.firstHour} · 续停 ¥${r.perHour}/小时 · 免费 ${r.freeMin} 分钟 · ${r.cap > 0 ? `单次封顶 ¥${r.cap}` : '不封顶'}`; }

function calcFee(minutes, rule = state.rule){
  const m = Math.max(0, Math.floor(minutes));
  if(m <= rule.freeMin) return { total: 0, hours: 0, lines: [{ label: `免费时长内（≤ ${rule.freeMin} 分钟）`, amt: 0 }] };
  const hours = Math.ceil(m / 60);
  let raw = rule.firstHour + Math.max(0, hours - 1) * rule.perHour;
  const lines = [{ label: '首小时', amt: rule.firstHour }];
  if(hours > 1) lines.push({ label: `续停 ${hours - 1} 小时 × ¥${rule.perHour}`, amt: (hours - 1) * rule.perHour });
  if(rule.cap > 0 && raw > rule.cap){ lines.push({ label: '单次封顶', amt: -(raw - rule.cap) }); raw = rule.cap; }
  return { total: raw, hours, lines };
}

function genPlate(){
  for(let k = 0; k < 60; k++){
    let p = PROV[Math.floor(Math.random() * PROV.length)] + 'A';
    const n = Math.random() < 0.55 ? 5 : 6;
    for(let i = 0; i < n; i++) p += AL[Math.floor(Math.random() * AL.length)];
    if(!state.sessions.some(s => s.plate === p)) return p;
  }
  return '川A9D666';
}

/* ---------- 地图几何 ---------- */
function buildSpots(){
  const defs = [
    { zone: 'A', col: 0, band: 0 }, { zone: 'B', col: 1, band: 0 },
    { zone: 'C', col: 0, band: 1 }, { zone: 'D', col: 1, band: 1 },
  ];
  const spots = [];
  for(const d of defs){
    for(let row = 1; row <= 2; row++){
      for(let c = 0; c < 5; c++){
        const n = (row - 1) * 5 + c + 1;
        const x = GEO.colX[d.col][c], y = GEO.bandY[d.band][row - 1];
        const aisleY = d.band === 0 ? (row === 1 ? GEO.topY : GEO.midY) : (row === 1 ? GEO.midY : GEO.botY);
        spots.push({
          id: `${d.zone}${n}`, zone: d.zone, band: d.band, row,
          x, y, cx: x + GEO.spotW / 2, cy: y + GEO.spotH / 2, aisleY,
          status: 'free', plate: null, since: null, by: null,
        });
      }
    }
  }
  state.spots = spots;
}

function entryRoute(spot, from = [170, 60]){
  const { cx, cy } = spot;
  if(spot.band === 0 && spot.row === 1) return [[from[0], 60], [cx, 60], [cx, cy]];
  const ax = nearestAisleX(cx), ay = spot.aisleY;
  return [[from[0], 60], [ax, 60], [ax, ay], [cx, ay], [cx, cy]];
}
function exitRoute(spot){
  const { cx, cy } = spot;
  if(spot.band === 0 && spot.row === 1) return [[cx, cy], [cx, 60], [1002, 60]];
  const ax = nearestAisleX(cx), ay = spot.aisleY;
  return [[cx, cy], [cx, ay], [ax, ay], [ax, 60], [1002, 60]];
}
function walkRoute(spot){
  const { cx, cy } = spot;
  const ax = nearestAisleX(cx), ay = spot.aisleY;
  if(ay === GEO.midY) return [[500, 325], [cx, 325], [cx, cy]];
  return [[500, 325], [ax, 325], [ax, ay], [cx, ay], [cx, cy]];
}

/* ---------- 数据初始化 ---------- */
function seedData(){
  const T0 = state.now;

  // 已在场内停放的车辆（15 辆）
  const occPairs = [
    ['A2', '川A3F726', 38], ['A5', '川A7H219', 142], ['A7', '川AD5821', 76], ['A9', '川A6K903', 260],
    ['B1', '川A1M458', 54], ['B6', '川A9P772', 188], ['B8', '川AE2360', 95], ['B10', '川A5T814', 22],
    ['C1', '川A8Q160', 125], ['C3', '川A2W539', 305], ['C6', '川A4N627', 63], ['C9', '川A0L945', 44],
    ['D2', '川A6R308', 170], ['D5', '川A3B751', 30], ['D8', '川A7C264', 14],
  ];
  for(const [spotId, plate, off] of occPairs){
    const sp = spotById(spotId);
    if(!sp) continue;
    sp.status = 'occupied'; sp.plate = plate; sp.since = T0 - off * 60000;
    state.sessions.push({ id: 'S' + (++state.seq), plate, entryAt: sp.since, spotId, paid: false, fee: 0, method: null, txn: '', mine: false });
  }

  // 他人预约（D7）
  const d7 = spotById('D7');
  d7.status = 'reserved'; d7.by = 'other'; d7.since = T0 - 8 * 60000;

  // 设备离线（B4）
  const b4 = spotById('B4');
  b4.status = 'fault';

  // 异常占用、未识别车辆（C8）
  const c8 = spotById('C8');
  c8.status = 'occupied'; c8.plate = '未识别'; c8.since = T0 - 15 * 60000;

  // 今日已出场的历史记录
  const hist = [
    ['川AQ3817', 'A3', 98, 32, 8, '微信支付'],
    ['川AM6025', 'B2', 85, 43, 5, '无感支付'],
    ['川A5Z940', 'C4', 70, 20, 5, '支付宝'],
    ['川AH1738', 'D6', 140, 25, 8, '微信支付'],
    ['川A8U452', 'A8', 50, 12, 5, '无感支付'],
    ['川AK9260', 'B9', 175, 5, 11, '微信支付'],
  ];
  hist.forEach(([plate, spotId, eo, xo, fee, method], i) => {
    state.history.push({
      plate, spotId, entryAt: T0 - eo * 60000, exitAt: T0 - xo * 60000,
      fee, method, txn: 'PAY' + ymd(new Date(T0)) + '-' + (1000 + i), mine: false,
    });
  });

  // 告警
  state.alerts.push(
    { id: ++state.seqAlert, kind: '设备离线', cls: 'k-fault', where: 'B4 车位探测器', desc: '超声波探测器连续 3 次心跳超时，车位状态暂以视频检测为准', time: fmtHM(T0 - 12 * 60000), handled: false, spotId: 'B4' },
    { id: ++state.seqAlert, kind: '异常占用', cls: 'k-occ', where: 'C8 车位', desc: '视频检测到车辆，但无对应入场记录，请现场核实或补录车牌', time: fmtHM(T0 - 4 * 60000), handled: false, spotId: 'C8' },
  );

  // 初始日志（时间较早的在先）
  addLog('系统初始化完成：40 个车位已加载（占用 16 · 已预约 1 · 离线 1）', 'info', '09:18');
  addLog('告警：B4 车位探测器离线，已通知运维处理', 'warn', '09:18');
  addLog('告警：C8 车位检测到异常占用，请现场核实', 'warn', '09:26');
}

function ymd(d){ return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; }

/* ---------- 日志 ---------- */
function addLog(text, tone = 'info', timeStr){
  state.log.unshift({ time: timeStr || fmtHM(state.now), text, tone });
  if(state.log.length > 40) state.log.pop();
  renderLog();
  if(!state._suspendSave) saveState();
}
function renderLog(){
  els.logList.innerHTML = state.log.slice(0, 14).map(l =>
    `<div class="log-row tone-${l.tone}"><span class="log-time">${esc(l.time)}</span><span class="log-dot"></span><span class="log-text">${esc(maskLogForOwner(l.text))}</span></div>`
  ).join('');
}

/* ---------- Toast & 横幅 ---------- */
function toast(msg){
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = msg;
  els.toasts.appendChild(d);
  setTimeout(() => d.classList.add('out'), 2400);
  setTimeout(() => d.remove(), 2800);
}
function showBanner(text, done){
  els.narrationText.textContent = text;
  els.narration.hidden = false;
  els.narration.classList.toggle('done', !!done);
  els.btnCancelDemo.style.display = done ? 'none' : 'inline';
}
function hideBanner(){
  els.narration.hidden = true;
  els.narration.classList.remove('done');
}

/* ---------- 地图构建与刷新 ---------- */
function buildMap(){
  const svg = `
<svg class="map-svg" id="mapSvg" viewBox="0 0 1000 640" role="img" aria-label="停车场平面图">
  <rect x="0" y="0" width="1000" height="640" fill="#F5F3ED"/>
  <g fill="#E2E5DF">
    <rect x="40" y="30" width="920" height="60"/>
    <rect x="40" y="560" width="920" height="60"/>
    <rect x="40" y="300" width="920" height="50"/>
    <rect x="40" y="30" width="50" height="590"/>
    <rect x="910" y="30" width="50" height="590"/>
    <rect x="450" y="30" width="100" height="590"/>
  </g>
  <g stroke="#C7CCC2" stroke-width="2" stroke-dasharray="12 10" fill="none">
    <line x1="130" y1="60" x2="884" y2="60"/>
    <line x1="70" y1="590" x2="930" y2="590"/>
    <line x1="100" y1="325" x2="900" y2="325"/>
    <line x1="65" y1="110" x2="65" y2="556"/>
    <line x1="935" y1="110" x2="935" y2="556"/>
    <line x1="500" y1="104" x2="500" y2="556"/>
  </g>
  <g font-weight="800" font-size="118" fill="#2B3545" opacity="0.05" text-anchor="middle" dominant-baseline="central">
    <text x="270" y="192">A</text><text x="730" y="192">B</text>
    <text x="270" y="458">C</text><text x="730" y="458">D</text>
  </g>
  <g>
    <rect x="466" y="308" width="68" height="34" rx="9" fill="#2B3545"/>
    <text x="500" y="330" text-anchor="middle" font-size="14" font-weight="700" fill="#FFFFFF">电梯厅</text>
  </g>
  <text x="104" y="21" text-anchor="middle" font-size="12.5" font-weight="700" fill="#4A7059">入口</text>
  <text x="896" y="21" text-anchor="middle" font-size="12.5" font-weight="700" fill="#C0563F">出口</text>
  <g id="spotsLayer"></g>
  <g id="overlayLayer"></g>
  <g id="carLayer">
    <g id="car" opacity="0">
      <ellipse cx="0" cy="6" rx="15" ry="21" fill="rgba(43,53,69,.16)"/>
      <rect x="-11" y="-19" width="22" height="38" rx="8" fill="#C0563F"/>
      <rect x="-8" y="-12" width="16" height="9" rx="4" fill="#F8E4DE"/>
      <rect x="-8" y="4" width="16" height="8" rx="3.5" fill="#9C3F2C"/>
      <circle cx="-6.5" cy="-16.5" r="1.8" fill="#FBEED9"/>
      <circle cx="6.5" cy="-16.5" r="1.8" fill="#FBEED9"/>
    </g>
  </g>
  <g class="gate gate-in" id="gateIn">
    <g class="arm">
      <rect x="101" y="34" width="6" height="54" rx="3" fill="#C0563F"/>
      <rect x="101" y="42" width="6" height="9" fill="#FFFFFF" opacity=".85"/>
      <rect x="101" y="60" width="6" height="9" fill="#FFFFFF" opacity=".85"/>
      <rect x="101" y="78" width="6" height="8" fill="#FFFFFF" opacity=".85"/>
    </g>
    <rect x="96" y="84" width="16" height="14" rx="4" fill="#2B3545"/>
    <circle class="lamp" cx="104" cy="91" r="3.6"/>
  </g>
  <g class="gate gate-out" id="gateOut">
    <g class="arm">
      <rect x="893" y="34" width="6" height="54" rx="3" fill="#C0563F"/>
      <rect x="893" y="42" width="6" height="9" fill="#FFFFFF" opacity=".85"/>
      <rect x="893" y="60" width="6" height="9" fill="#FFFFFF" opacity=".85"/>
      <rect x="893" y="78" width="6" height="8" fill="#FFFFFF" opacity=".85"/>
    </g>
    <rect x="888" y="84" width="16" height="14" rx="4" fill="#2B3545"/>
    <circle class="lamp" cx="896" cy="91" r="3.6"/>
  </g>
  <g id="ledSign">
    <rect x="382" y="2" width="236" height="42" rx="10" fill="#1C2A30" stroke="#3A4E55"/>
    <text x="500" y="19" text-anchor="middle" font-size="15" font-weight="700" fill="#F2C14E">空余车位 <tspan id="ledFree">--</tspan> 个</text>
    <text x="500" y="36" text-anchor="middle" font-size="11" fill="#9FD8AE" id="ledZones">--</text>
  </g>
</svg>`;
  els.mapBox.innerHTML = svg;
  els.mapSvg = document.getElementById('mapSvg');
  els.spotsLayer = document.getElementById('spotsLayer');
  els.overlayLayer = document.getElementById('overlayLayer');
  els.car = document.getElementById('car');
  els.gateIn = document.getElementById('gateIn');
  els.gateOut = document.getElementById('gateOut');
  els.ledFree = document.getElementById('ledFree');
  els.ledZones = document.getElementById('ledZones');
}

function spotSvg(s){
  const isGuide = state.targetSpotId === s.id && (state.flowSub === 'entered' || state.flowSub === 'driving');
  const cls = ['spot', 'st-' + s.status, isGuide ? 'st-guide' : '', state.popId === s.id ? 'st-selected' : ''].filter(Boolean).join(' ');
  let inner = `<rect class="spot-bg" x="0" y="0" width="62" height="90" rx="7"/><text class="spot-id" x="6" y="15.5">${s.id}</text>`;
  if(s.status === 'occupied'){
    const sess = state.sessions.find(x => x.spotId === s.id);
    const mine = !!(sess && sess.mine);
    const plateTxt = s.plate === '未识别' ? '未识别' : dispPlate(s.plate, mine);
    inner += `<g class="mini-car"><rect x="19" y="17" width="24" height="45" rx="7"/><rect class="mini-glass" x="22.5" y="23" width="17" height="10" rx="4"/><rect class="mini-glass dark" x="22.5" y="45" width="17" height="9" rx="4"/></g>`
      + `<text class="spot-plate" x="31" y="80" text-anchor="middle">${plateTxt}</text>`;
  } else if(s.status === 'reserved'){
    inner += `<text class="spot-tag" x="31" y="56" text-anchor="middle">${s.by === 'me' ? '我的预约' : '已预约'}</text>`;
  } else if(s.status === 'fault'){
    inner += `<path class="fault-x" d="M23 33 L39 49 M39 33 L23 49"/><text class="spot-tag" x="31" y="74" text-anchor="middle">停用</text>`;
  }
  if(isGuide){
    inner += `<circle class="pulse" cx="31" cy="45" r="27"/><text class="guide-tag" x="31" y="84" text-anchor="middle">推荐</text>`;
  }
  return `<g class="${cls}" data-id="${s.id}" transform="translate(${s.x} ${s.y})" tabindex="0" role="button" aria-label="${s.id} 车位"><title>${s.id} 车位</title>${inner}</g>`;
}

function refreshMap(){
  const zoneFree = { A: 0, B: 0, C: 0, D: 0 };
  for(const s of state.spots) if(s.status === 'free') zoneFree[s.zone]++;
  const totalFree = state.spots.filter(s => s.status === 'free').length;
  els.ledFree.textContent = totalFree;
  els.ledZones.textContent = `A ${zoneFree.A} · B ${zoneFree.B} · C ${zoneFree.C} · D ${zoneFree.D}`;

  els.spotsLayer.innerHTML = state.spots.map(spotSvg).join('');

  let ov = '';
  if(state.targetSpotId && (state.flowSub === 'entered' || state.flowSub === 'driving') && state.guideRoutePts){
    ov += `<polyline class="route-guide" points="${toPoints(state.guideRoutePts)}"/>`;
  }
  if(state.walkSpotId && state.flowSub === 'finding'){
    const sp = spotById(state.walkSpotId);
    if(sp){
      ov += `<polyline class="route-walk" points="${toPoints(walkRoute(sp))}"/>`
        + `<circle cx="${sp.cx}" cy="${sp.cy}" r="10" fill="none" stroke="#C0563F" stroke-width="3"/>`
        + `<circle cx="${sp.cx}" cy="${sp.cy}" r="4" fill="#C0563F"/>`;
    }
  }
  els.overlayLayer.innerHTML = ov;
}

/* ---------- 车辆动画 ---------- */
function updateCar(x, y, ang){
  els.car.setAttribute('transform', `translate(${(+x).toFixed(1)} ${(+y).toFixed(1)}) rotate(${(+ang).toFixed(1)})`);
}
function setCarVisible(v){ els.car.setAttribute('opacity', v ? '1' : '0'); }

function driveRoute(points, speed = 250){
  return new Promise(resolve => {
    const segs = [];
    let total = 0;
    for(let i = 1; i < points.length; i++){
      const [x1, y1] = points[i - 1], [x2, y2] = points[i];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if(len < 0.01) continue;
      segs.push({ x1, y1, x2, y2, len, start: total });
      total += len;
    }
    if(!segs.length){ resolve(); return; }
    const first = segs[0];
    const ang0 = Math.atan2(first.y2 - first.y1, first.x2 - first.x1) * 180 / Math.PI + 90;
    updateCar(first.x1, first.y1, ang0);
    state.carPos = [first.x1, first.y1];
    let dist = 0, last = performance.now();
    function frame(now){
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      dist += dt * speed;
      if(dist >= total){
        const ls = segs[segs.length - 1];
        const ang = Math.atan2(ls.y2 - ls.y1, ls.x2 - ls.x1) * 180 / Math.PI + 90;
        updateCar(ls.x2, ls.y2, ang);
        state.carPos = [ls.x2, ls.y2];
        resolve();
        return;
      }
      const seg = segs.find(s => dist <= s.start + s.len) || segs[segs.length - 1];
      const t = (dist - seg.start) / seg.len;
      const x = seg.x1 + (seg.x2 - seg.x1) * t;
      const y = seg.y1 + (seg.y2 - seg.y1) * t;
      const ang = Math.atan2(seg.y2 - seg.y1, seg.x2 - seg.x1) * 180 / Math.PI + 90;
      updateCar(x, y, ang);
      state.carPos = [x, y];
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}

/* ---------- 道闸 ---------- */
function openGate(side, open){
  const g = side === 'in' ? els.gateIn : els.gateOut;
  const chip = side === 'in' ? els.chipGateIn : els.chipGateOut;
  g.classList.toggle('open', open);
  chip.classList.toggle('open', open);
  chip.innerHTML = `<i></i>${side === 'in' ? '入口' : '出口'}道闸 · ${open ? '开启' : '关闭'}`;
}

/* ---------- 车主端流程 ---------- */
function showFlowError(msg){
  const fe = document.getElementById('flowError');
  if(fe){ fe.textContent = msg; fe.hidden = false; }
}

function computeCandidates(){
  const free = state.spots.filter(s => s.status === 'free');
  const list = free.map(s => ({ s, d: polyLen(entryRoute(s, [170, 60])) }))
    .sort((a, b) => a.d - b.d || a.s.id.localeCompare(b.s.id));
  const ids = list.map(x => x.s.id);
  if(state.userReserve){
    const r = spotById(state.userReserve);
    if(r && r.status === 'reserved' && r.by === 'me') ids.unshift(r.id);
  }
  state.guideCandidates = ids;
  state.guideIdx = 0;
  setGuideTarget(ids[0] || null);
}
function setGuideTarget(id){
  state.targetSpotId = id;
  if(id){
    const sp = spotById(id);
    const pts = entryRoute(sp, [170, 60]);
    state.guideRoutePts = pts;
    state._guideDistMs = Math.round(polyLen(pts) * 0.08);
  } else {
    state.guideRoutePts = null;
    state._guideDistMs = 0;
  }
}

function nextSpot(){
  if(!state.guideCandidates.length) return;
  if(state.guideCandidates.length < 2){ toast('当前仅剩 1 个可选空位'); return; }
  state.guideIdx = (state.guideIdx + 1) % state.guideCandidates.length;
  setGuideTarget(state.guideCandidates[state.guideIdx]);
  refreshAll();
}

async function doEnter(){
  if(state.flowSub !== 'idle') return;
  const plate = normPlate(state.plateDraft);
  if(!validPlate(plate)){ showFlowError('车牌格式不正确，请输入如「川A·9D666」的车牌'); return; }
  if(state.sessions.some(s => s.plate === plate)){ showFlowError('该车牌已在场内，请勿重复入场'); return; }

  state.flowSub = 'entering';
  state.plateDraft = fmtPlate(plate);
  renderPanel();
  await sleep(800);

  openGate('in', true);
  const s = { id: 'S' + (++state.seq), plate, entryAt: state.now, spotId: null, paid: false, fee: 0, method: null, txn: '', mine: true };
  state.sessions.push(s);
  state.mySessionId = s.id;
  state.myPlate = plate;

  setCarVisible(true);
  updateCar(36, 60, 90);
  await driveRoute([[36, 60], [170, 60]], 120);
  openGate('in', false);
  state.carPos = [170, 60];

  addLog(`入场识别：${fmtPlate(plate)} 识别成功，入口道闸放行，入场时间 ${fmtHM(s.entryAt)}`, 'ok');
  computeCandidates();
  state.flowSub = 'entered';
  refreshAll();
  updateLive();
  toast(`入场成功，已记录入场时间 ${fmtHM(s.entryAt)}`);
}

async function confirmGuide(){
  if(state.flowSub !== 'entered') return;
  const sp = spotById(state.targetSpotId);
  if(!sp || (sp.status !== 'free' && sp.status !== 'reserved')) return;
  const pts = state.guideRoutePts.map(p => [p[0], p[1]]);
  state.flowSub = 'driving';
  renderPanel();
  refreshMap();

  setCarVisible(true);
  await driveRoute(pts, 270);

  const s = mySession();
  sp.status = 'occupied'; sp.plate = state.myPlate; sp.since = s.entryAt;
  s.spotId = sp.id;
  if(state.userReserve === sp.id) state.userReserve = null;

  setCarVisible(false);
  state.carPos = null;
  state.targetSpotId = null;
  state.guideRoutePts = null;
  state.guideCandidates = [];
  state.guideIdx = 0;
  state.flowSub = 'parked';
  addLog(`车位引导：${fmtPlate(s.plate)} 沿引导路线停入 ${sp.id} 车位`, 'ok');
  refreshAll();
  updateLive();
  toast(`已停入 ${sp.id} 车位，停放监测开启`);
}

function openReverseFind(){
  const s = mySession();
  const parked = parkedSessions();
  if(!parked.length){ toast('场内暂无可查找的车辆'); return; }
  let plate;
  if(s && s.spotId) plate = s.plate;
  else if(state.findPlate && parked.some(p => p.plate === state.findPlate)) plate = state.findPlate;
  else plate = parked[0].plate;
  state.flowSub = 'finding';
  onFindPlateChange(plate);
}

function onFindPlateChange(plate){
  state.findPlate = plate;
  const s = state.sessions.find(x => x.spotId && x.plate === plate);
  state.walkSpotId = s ? s.spotId : null;
  if(s){
    const sp = spotById(s.spotId);
    addLog(`反向寻车：定位 ${dispPlate(plate, s.mine)} → ${sp.zone} 区 ${sp.id} 车位`, 'info');
  }
  refreshMap();
  renderPanel();
}

function goPayView(){
  const s = mySession();
  if(!s || !s.spotId) return;
  state.walkSpotId = null;
  state.flowSub = 'payview';
  state._lastPayMin = -1;
  state.paying = false;
  if(!['微信支付', '支付宝'].includes(state.payMethod)) state.payMethod = '微信支付';
  refreshAll();
  updateLive();
}

async function doPay(method){
  if(state.flowSub !== 'payview' || state.paying) return;
  const s = mySession();
  if(!s) return;
  const fee0 = calcFee((state.now - s.entryAt) / 60000);
  if(fee0.total === 0){
    s.paid = true; s.fee = 0; s.method = '免费放行';
    s.txn = 'FREE-' + ymd(new Date(state.now)) + '-' + Math.floor(1000 + Math.random() * 9000);
    s.paidMinutes = Math.floor((state.now - s.entryAt) / 60000);
    state.flowSub = 'paid';
    addLog(`无需缴费：${fmtPlate(s.plate)} 停车 ${fmtDur(s.paidMinutes)}，免费放行`, 'ok');
    refreshAll();
    toast('免费时长内，直接放行');
    return;
  }
  state.paying = true;
  renderPanel();
  await sleep(750);
  const fee = calcFee((state.now - s.entryAt) / 60000);
  s.paid = true;
  s.fee = fee.total;
  s.method = method || state.payMethod || '微信支付';
  s.txn = 'PAY' + ymd(new Date(state.now)) + '-' + Math.floor(1000 + Math.random() * 9000);
  s.paidMinutes = Math.floor((state.now - s.entryAt) / 60000);
  state.paying = false;
  state.flowSub = 'paid';
  addLog(`缴费成功：${fmtPlate(s.plate)} ¥${s.fee}（${s.method}）`, 'ok');
  addLog(`支付回调：${s.method}支付成功通知已确认（订单 ${s.txn}）`, 'ok');
  refreshAll();
  toast(`缴费成功 ¥${s.fee}，出口道闸已授权放行`);
}

async function doAutopay(exitAfter = true){
  if(state.flowSub !== 'payview' || state.paying) return;
  const s = mySession();
  if(!s) return;
  if(state.autopayPlate !== s.plate){
    toast('该车牌未开通无感支付，请选择微信 / 支付宝支付');
    return;
  }
  state.paying = true;
  renderPanel();
  await sleep(650);
  const mins = Math.floor((state.now - s.entryAt) / 60000);
  const fee = calcFee((state.now - s.entryAt) / 60000);
  state.paying = false;
  if(fee.total === 0){
    s.paid = true; s.fee = 0; s.method = '免费放行';
    s.txn = 'FREE-' + ymd(new Date(state.now)) + '-' + Math.floor(1000 + Math.random() * 9000);
    s.paidMinutes = mins;
    state.flowSub = 'paid';
    addLog(`无需缴费：${fmtPlate(s.plate)} 停车 ${fmtDur(mins)}，无感放行`, 'ok');
    refreshAll();
    updateLive();
  } else {
    s.paid = true; s.fee = fee.total; s.method = '无感支付'; s.paidMinutes = mins;
    s.txn = 'PAY' + ymd(new Date(state.now)) + '-' + Math.floor(1000 + Math.random() * 9000);
    state.flowSub = 'paid';
    addLog(`无感支付自动扣费：${fmtPlate(s.plate)} ¥${s.fee}（交易单号 ${s.txn}）`, 'ok');
    addLog(`支付回调：无感支付扣款成功通知已确认，订单 ${s.txn} 状态已更新`, 'ok');
    refreshAll();
    updateLive();
    toast(`无感支付自动扣费 ¥${s.fee}，出口道闸已授权放行`);
  }
  if(exitAfter){
    await sleep(450);
    if(state.flowSub === 'paid') await doExit();
  }
}

function simulatePayFail(){
  if(state.flowSub !== 'payview') return;
  const method = state.payMethod || '微信支付';
  addLog(`支付失败：${method}扣款超时（模拟），订单未完成，已记录异常并提示重试`, 'warn');
  toast('支付失败：扣款超时，请重试');
}

/* ---------- 无感支付签约 ---------- */
function signAutopay(plate){
  const acc = currentAccount();
  const p = plate || (acc && acc.plate ? acc.plate : '');
  if(!p){ toast('当前账号未绑定车牌，无法开通无感支付'); return; }
  if(!validPlate(p)){ toast('绑定车牌格式不正确，请联系管理员在用户管理中核对'); return; }
  state.autopayPlate = p;
  addLog(`无感支付签约成功：${fmtPlate(p)} 已绑定自动扣费`, 'ok');
  toast(`已开通无感支付（${fmtPlate(p)}）`);
  if(state.flowSub === 'payview') state.payMethod = '微信支付';
  refreshAll();
  updateLive();
}
function unsignAutopay(){
  if(!state.autopayPlate) return;
  const p = state.autopayPlate;
  state.autopayPlate = null;
  addLog(`无感支付已解约：${fmtPlate(p)} 不再自动扣费`, 'info');
  toast(`已关闭无感支付（${fmtPlate(p)}）`);
  refreshAll();
  updateLive();
}

async function doExit(){
  if(state.flowSub !== 'paid') return;
  const s = mySession();
  if(!s || !s.spotId) return;
  const sp = spotById(s.spotId);
  if(!sp) return;
  state.flowSub = 'exiting';
  renderPanel();

  openGate('out', true);
  setCarVisible(true);
  updateCar(sp.cx, sp.cy, 180);
  sp.status = 'free'; sp.plate = null; sp.since = null;
  await driveRoute(exitRoute(sp), 320);

  openGate('out', false);
  setCarVisible(false);
  state.carPos = null;

  const rec = { plate: s.plate, spotId: s.spotId, entryAt: s.entryAt, exitAt: state.now, fee: s.fee || 0, method: s.method || '—', txn: s.txn || '', mine: true };
  state.history.unshift(rec);
  state.lastReceipt = rec;
  const i = state.sessions.indexOf(s);
  if(i >= 0) state.sessions.splice(i, 1);
  state.mySessionId = null;
  state.flowSub = 'exited';
  addLog(`出场放行：${fmtPlate(rec.plate)} 经出口道闸离场，${rec.fee > 0 ? `实收 ¥${rec.fee}（${rec.method}）` : '未产生费用'}，${rec.spotId} 车位已释放`, 'ok');
  refreshAll();
  updateLive();
  toast('车辆已出场，本次停车完成');
}

function resetFlow(){
  state.flowSub = 'idle';
  state.mySessionId = null;
  state.myPlate = '';
  state.plateDraft = '';
  state.targetSpotId = null;
  state.guideRoutePts = null;
  state.guideCandidates = [];
  state.guideIdx = 0;
  state.walkSpotId = null;
  state.findPlate = null;
  state.lastReceipt = null;
  state._lastPayMin = -1;
  state.paying = false;
  state.popId = null;
  closePopoverDom();
  refreshAll();
  updateLive();
}

/* ---------- 预约 ---------- */
function reserveSpot(id){
  const sp = spotById(id);
  if(!sp || sp.status !== 'free') return;
  if(state.userReserve){
    const old = spotById(state.userReserve);
    if(old && old.by === 'me' && old.status === 'reserved'){ old.status = 'free'; old.by = null; old.since = null; }
    state.userReserve = null;
  }
  sp.status = 'reserved'; sp.by = 'me'; sp.since = state.now;
  state.userReserve = id;
  addLog(`车主端预约 ${id} 车位成功，保留 ${RESERVE_MIN} 分钟，入场后将优先引导`, 'ok');
  if(state.flowSub === 'entered') computeCandidates();
  refreshAll();
  toast(`已预约 ${id} 车位，保留 ${RESERVE_MIN} 分钟`);
}
function cancelReservation(){
  if(!state.userReserve) return;
  const sp = spotById(state.userReserve);
  const id = state.userReserve;
  if(sp && sp.by === 'me' && sp.status === 'reserved'){ sp.status = 'free'; sp.by = null; sp.since = null; }
  state.userReserve = null;
  addLog(`已取消 ${id} 车位预约`, 'info');
  if(state.flowSub === 'entered') computeCandidates();
  refreshAll();
  toast('已取消预约');
}
function checkReservationExpiry(){
  if(!state.userReserve) return false;
  const sp = spotById(state.userReserve);
  if(!sp || sp.by !== 'me' || sp.status !== 'reserved' || sp.since == null) return false;
  if(state.now - sp.since < RESERVE_MIN * 60000) return false;
  const id = sp.id;
  sp.status = 'free'; sp.by = null; sp.since = null;
  state.userReserve = null;
  addLog(`预约超时：${id} 车位保留 ${RESERVE_MIN} 分钟未入场，已自动释放`, 'warn');
  toast(`预约 ${id} 已超时自动释放`);
  if(state.flowSub === 'entered') computeCandidates();
  refreshAll();
  return true;
}

/* ---------- 车位管理（管理员 / 运维） ---------- */
function resolveSpotAlerts(spotId){
  state.alerts.forEach(a => { if(a.spotId === spotId && !a.handled) a.handled = true; });
}
function disableSpot(id){
  const sp = spotById(id);
  if(!sp || sp.status !== 'free') return;
  if(state.targetSpotId === id && (state.flowSub === 'entered' || state.flowSub === 'driving')){ toast('该车位正在被引导使用，暂不可停用'); return; }
  sp.status = 'fault';
  state.alerts.unshift({ id: ++state.seqAlert, kind: '车位停用', cls: 'k-stop', where: `${id} 车位`, desc: '管理员手动停用该车位，恢复后重新开放', time: fmtHM(state.now), handled: false, spotId: id });
  addLog(`管理员已停用 ${id} 车位`, 'warn');
  refreshAll();
  toast(`${id} 车位已停用`);
}
function restoreSpot(id){
  const sp = spotById(id);
  if(!sp || sp.status !== 'fault') return;
  sp.status = 'free';
  resolveSpotAlerts(id);
  addLog(`运维已恢复 ${id} 车位设备，车位重新开放`, 'ok');
  refreshAll();
  toast(`${id} 车位已恢复使用`);
}
function handleAlert(id){
  const a = state.alerts.find(x => x.id === id);
  if(!a || a.handled) return;
  a.handled = true;
  if(a.spotId){
    const sp = spotById(a.spotId);
    if(sp && sp.status === 'fault') sp.status = 'free';
  }
  addLog(`告警已处理：${a.kind} · ${a.where}`, 'ok');
  refreshAll();
  toast('告警已处理');
}
function simulateFault(){
  const candidates = state.spots.filter(s => s.status === 'free' && s.id !== state.targetSpotId && s.id !== state.userReserve);
  if(!candidates.length){ toast('暂无可模拟故障的空闲车位'); return; }
  const sp = candidates[Math.floor(Math.random() * candidates.length)];
  sp.status = 'fault';
  state.alerts.unshift({ id: ++state.seqAlert, kind: '设备离线', cls: 'k-fault', where: `${sp.id} 车位探测器`, desc: '模拟心跳超时告警：探测数据中断，需运维现场检修', time: fmtHM(state.now), handled: false, spotId: sp.id });
  addLog(`模拟故障：${sp.id} 车位探测器离线`, 'warn');
  refreshAll();
  toast(`${sp.id} 车位探测器已模拟离线`);
}
function selfCheck(){
  const off = state.spots.filter(s => s.status === 'fault').length;
  addLog(`设备自检完成：车位探测器 ${40 - off}/40 在线，道闸 2/2 正常，LED 引导屏与识别相机在线`, 'info');
  toast('设备自检完成，结果已写入系统日志');
}

/* ---------- 异常占用处置（现场核实闭环） ---------- */
function confirmFixPlate(alertId){
  const a = state.alerts.find(x => x.id === alertId);
  const inp = document.getElementById('fixPlateInput');
  if(!a || a.handled) return;
  const plate = normPlate(inp ? inp.value : '');
  if(!validPlate(plate)){
    toast('车牌格式不正确，请输入如「川A·B8888」的车牌');
    if(inp) inp.focus();
    return;
  }
  if(state.sessions.some(s => s.plate === plate)){
    toast('该车牌已在场内，请核实后重试');
    if(inp) inp.focus();
    return;
  }
  const sp = spotById(a.spotId || 'C8');
  if(sp){
    sp.status = 'occupied'; sp.plate = plate;
    if(!sp.since) sp.since = state.now;
    state.sessions.push({ id: 'S' + (++state.seq), plate, entryAt: sp.since, spotId: sp.id, paid: false, fee: 0, method: null, txn: '', mine: false });
  }
  a.handled = true;
  state.fixingAlertId = null;
  addLog(`异常占用处理：${sp ? sp.id : '车位'} 现场核实并补录车牌 ${fmtPlate(plate)}，已生成入场记录`, 'ok');
  refreshAll();
  toast(`已补录 ${fmtPlate(plate)}，进出记录与反向寻车已同步`);
}
function releaseAbnormalSpot(alertId){
  const a = state.alerts.find(x => x.id === alertId);
  if(!a || a.handled) return;
  const sp = spotById(a.spotId || 'C8');
  if(sp && sp.status === 'occupied' && sp.plate === '未识别'){
    sp.status = 'free'; sp.plate = null; sp.since = null;
    if(state.targetSpotId === sp.id){ state.targetSpotId = null; state.guideRoutePts = null; }
  }
  a.handled = true;
  state.fixingAlertId = null;
  addLog(`异常占用处理：${sp ? sp.id : '车位'} 经现场核实为误报，已释放车位`, 'ok');
  refreshAll();
  toast('已释放车位并关闭告警');
}

/* ---------- 用户管理（管理员） ---------- */
function toggleUser(id){
  const acc = state.accounts.find(x => x.id === id);
  if(!acc) return;
  if(acc.role === 'admin'){ toast('管理员账号不可停用'); return; }
  acc.enabled = !acc.enabled;
  if(!acc.enabled && state.session && state.session.accountId === acc.id) clearSession();
  addLog(`用户管理：${acc.enabled ? '启用' : '停用'}账号 ${acc.username}（${acc.name}），该账号${acc.enabled ? '可正常登录' : '将无法登录'}`, acc.enabled ? 'ok' : 'warn');
  saveState();
  refreshAll();
  toast(`账号 ${acc.username} 已${acc.enabled ? '启用' : '停用'}`);
}
function resetUserPw(id){
  const acc = state.accounts.find(x => x.id === id);
  if(!acc) return;
  acc.hash = hashPw(DEFAULT_PW); acc.fails = 0; acc.lockedUntil = 0;
  addLog(`用户管理：已重置账号 ${acc.username}（${acc.name}）的登录密码并解除锁定`, 'info');
  saveState();
  refreshAll();
  toast(`已将 ${acc.username} 的密码重置为演示密码 ${DEFAULT_PW}`);
}

/* ---------- 管理员统计 / 记录 ---------- */
function adminStats(){
  const spots = state.spots;
  const total = spots.length;
  const occupied = spots.filter(s => s.status === 'occupied').length;
  const free = spots.filter(s => s.status === 'free').length;
  const reserved = spots.filter(s => s.status === 'reserved').length;
  const fault = spots.filter(s => s.status === 'fault').length;
  const entries = state.history.length + state.sessions.length;
  const revenue = state.history.reduce((a, r) => a + (r.fee || 0), 0)
    + state.sessions.reduce((a, s) => a + (s.paid ? (s.fee || 0) : 0), 0);
  const zones = {};
  for(const z of ['A', 'B', 'C', 'D']){
    const zs = spots.filter(s => s.zone === z);
    zones[z] = { occ: zs.filter(s => s.status === 'occupied').length, free: zs.filter(s => s.status === 'free').length };
  }
  return { total, occupied, free, reserved, fault, entries, revenue, zones, util: total ? Math.round(occupied / total * 100) : 0 };
}
function avgStayMin(){
  if(!state.history.length) return 0;
  return state.history.reduce((a, r) => a + Math.max(0, (r.exitAt - r.entryAt) / 60000), 0) / state.history.length;
}
function hourCounts(){
  const arr = new Array(24).fill(0);
  for(const r of state.history) arr[new Date(r.entryAt).getHours()]++;
  for(const s of state.sessions) arr[new Date(s.entryAt).getHours()]++;
  return arr;
}
function hourChartSvg(){
  const counts = hourCounts();
  const max = Math.max(1, ...counts);
  const curH = new Date(state.now).getHours();
  const baseY = 78, barW = 10, step = 14.55;
  let bars = '', labels = '';
  for(let h = 0; h < 24; h++){
    const n = counts[h];
    const bh = n ? Math.max(4, Math.round(n / max * 56)) : 0;
    const x = 4 + h * step;
    bars += `<rect x="${x.toFixed(1)}" y="${(baseY - bh).toFixed(1)}" width="${barW}" height="${bh}" rx="2" fill="${h === curH ? '#C0563F' : '#4A7059'}" opacity="${n ? 1 : 0.16}"><title>${h}:00–${h + 1}:00 入场 ${n} 车次</title></rect>`;
    if(h % 4 === 0) labels += `<text x="${(x + barW / 2).toFixed(1)}" y="91" text-anchor="middle">${h}</text>`;
  }
  return `<svg class="hour-chart" viewBox="0 0 360 96" role="img" aria-label="今日各时段入场车次柱状图"><line x1="2" y1="${baseY}" x2="358" y2="${baseY}" stroke="#D8DBD5" stroke-width="1"/>${bars}<g font-size="8.5" fill="#6F7680">${labels}<text x="358" y="91" text-anchor="end">时</text></g></svg>`;
}
function methodStats(){
  const map = {};
  const rows = state.history.slice();
  for(const s of state.sessions) if(s.paid && s.fee > 0 && s.method) rows.push({ fee: s.fee, method: s.method });
  for(const r of rows){
    if(!r.fee || !r.method || r.method === '免费放行') continue;
    map[r.method] = map[r.method] || { count: 0, amount: 0 };
    map[r.method].count++; map[r.method].amount += r.fee;
  }
  const total = Object.values(map).reduce((a, x) => a + x.count, 0);
  const colors = { '微信支付': '#4A7059', '支付宝': '#45695A', '无感支付': '#C0563F' };
  const list = Object.keys(map).map(k => ({ method: k, count: map[k].count, amount: map[k].amount, pct: total ? Math.round(map[k].count / total * 100) : 0, color: colors[k] || '#8A9099' }))
    .sort((a, b) => b.count - a.count);
  return { total, list };
}
function methodBarsHtml(){
  const ms = methodStats();
  if(!ms.total) return '<p class="rule-preview">暂无已完成的缴费订单</p>';
  return `<div class="mbar-list">${ms.list.map(r => `<div class="mbar-row">
      <span class="mbar-name">${r.method}</span>
      <div class="mbar"><i style="width:${r.pct}%;background:${r.color}"></i></div>
      <span class="mbar-val">${r.count} 笔 · ¥${r.amount}（${r.pct}%）</span>
    </div>`).join('')}</div>`;
}
function recordsList(){
  const rows = [];
  for(const r of state.history){
    rows.push({ plate: r.plate, spotId: r.spotId, entryAt: r.entryAt, exitAt: r.exitAt, fee: r.fee, status: '已出场', cls: 'tag-out', method: r.method || '' });
  }
  for(const s of state.sessions){
    if(!s.spotId) continue;
    rows.push({ plate: s.plate, spotId: s.spotId, entryAt: s.entryAt, exitAt: null, fee: s.paid ? s.fee : null, status: s.paid ? '待出场' : '停放中', cls: s.paid ? 'tag-paid' : 'tag-live', method: s.paid ? (s.method || '') : '' });
  }
  rows.sort((a, b) => b.entryAt - a.entryAt);
  return rows;
}
function csvCell(v){ const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function exportCsv(){
  const rows = recordsList().map(r => {
    const mins = Math.round(((r.exitAt || state.now) - r.entryAt) / 60000);
    return [fmtPlate(r.plate), r.spotId, fmtDT(r.entryAt), r.exitAt ? fmtDT(r.exitAt) : '—', mins, r.fee == null ? '' : r.fee, r.status, r.method || ''];
  });
  const head = ['车牌', '车位', '入场时间', '出场时间', '停车时长(分钟)', '金额(元)', '状态', '支付方式'];
  const csv = '\uFEFF' + [head].concat(rows).map(r => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const d = new Date(state.now);
  a.download = `停车记录_${ymd(d)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  addLog('数据报表：已导出进出记录（CSV，含支付方式与金额）', 'info');
  toast('CSV 报表已开始下载');
}

/* ---------- 面板渲染 ---------- */
function statCard(label, valueHtml, tone = '', tint = ''){
  return `<div class="stat ${tone} ${tint}"><label>${label}</label><b>${valueHtml}</b></div>`;
}

function flowCardHtml(s){
  const sub = state.flowSub;

  if(sub === 'idle'){
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">1</span>入场识别</div>
      <p class="flow-desc">输入车牌或随机生成，模拟入口车牌识别相机抓拍识别，道闸自动放行并记录入场时间。</p>
      <div class="plate-row">
        <input id="plateInput" class="plate-input" type="text" maxlength="9" placeholder="如 川A·9D666" value="${esc(state.plateDraft)}" autocomplete="off" spellcheck="false" aria-label="车牌号码">
        <button class="mini-btn" type="button" data-owner-action="random-plate">随机生成</button>
      </div>
      <div class="flow-error" id="flowError" hidden></div>
      <button class="primary-btn wide" type="button" data-owner-action="enter">识别入场</button>
      <p class="flow-hint">支持 5–6 位车牌号（如 川A·9D666）。演示为前端模拟识别，不会上传任何数据。</p>
    </div>`;
  }
  if(sub === 'entering'){
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">1</span>正在识别车牌…</div>
      <p class="flow-desc">入口相机抓拍中：OCR 提取车牌号码与入场时间</p>
      <div class="scan-bar"><span></span></div>
    </div>`;
  }
  if(sub === 'entered'){
    const sp = spotById(state.targetSpotId);
    if(!sp) return '';
    const isRes = sp.status === 'reserved' && sp.by === 'me';
    const ms = mySession();
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">2</span>车位引导</div>
      <p class="flow-desc">已记录入场时间 ${fmtHM(ms.entryAt)}。系统根据实时空位，${isRes ? '优先推荐您预约的车位' : '按入口距离推荐最近空位'}：</p>
      <div class="rec-box">
        <span class="rec-spot">${sp.id}</span>
        <span class="rec-meta">${sp.zone} 区 · 距入口约 <b>${state._guideDistMs || 0}</b> 米<br>${isRes ? '我的预约车位' : '最近空闲车位'} · 路线已在地图高亮</span>
      </div>
      <div class="btn-row">
        <button class="ghost-btn" type="button" data-owner-action="next-spot">换一个空位</button>
        <button class="primary-btn" type="button" data-owner-action="confirm-guide">确认引导，前往车位</button>
      </div>
    </div>`;
  }
  if(sub === 'driving'){
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">2</span>车辆行驶中…</div>
      <p class="flow-desc">车辆正沿引导路线前往 <b>${state.targetSpotId}</b> 车位，请留意地图上的引导线。</p>
      <div class="scan-bar"><span></span></div>
    </div>`;
  }
  if(sub === 'parked'){
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">3</span>停放监测</div>
      <p class="flow-desc">车辆已停入 <b>${s.spotId}</b> 车位，车位传感器持续上报占用状态，异常时自动告警。</p>
      <div class="sensor-grid">
        ${['地感线圈', '超声波', '视频检测'].map(n => `<div class="sensor on"><span><i></i>${n}</span><b>占用</b></div>`).join('')}
      </div>
      <div class="btn-row">
        <button class="ghost-btn" type="button" data-owner-action="find">反向寻车</button>
        <button class="primary-btn" type="button" data-owner-action="go-pay">去缴费</button>
      </div>
    </div>`;
  }
  if(sub === 'finding'){
    const parked = parkedSessions();
    const opts = parked.map(p => `<option value="${p.plate}" ${p.plate === state.findPlate ? 'selected' : ''}>${dispPlate(p.plate, p.mine)}${p.mine ? '（我的车）' : ''}</option>`).join('');
    const wsp = state.walkSpotId ? spotById(state.walkSpotId) : null;
    const fs = state.findPlate ? state.sessions.find(x => x.spotId && x.plate === state.findPlate) : null;
    let res;
    if(wsp){
      const m = Math.round(polyLen(walkRoute(wsp)) * 0.08);
      const mins = Math.max(1, Math.ceil(m / 72));
      res = `<div class="find-result">
        <div class="find-big">${wsp.zone} 区 · ${wsp.id} 车位</div>
        <p>车牌 ${dispPlate(state.findPlate, !!(fs && fs.mine))} · 距中央电梯厅约 ${m} 米 · 步行约 ${mins} 分钟</p>
        <p class="muted">已在地图上用红色虚线标注步行路线；其他车主车牌已脱敏显示</p>
      </div>`;
    } else {
      res = `<div class="find-result"><p>未找到该车辆的停放位置</p></div>`;
    }
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">4</span>反向寻车</div>
      <p class="flow-desc">选择要寻找的车辆，系统定位车位并从中央电梯厅规划步行路线。</p>
      <select id="findPlate" class="select" aria-label="选择车牌">${opts}</select>
      ${res}
      <div class="btn-row">
        <button class="ghost-btn" type="button" data-owner-action="back-park">返回监测</button>
        <button class="primary-btn" type="button" data-owner-action="go-pay">去缴费</button>
      </div>
    </div>`;
  }
  if(sub === 'payview'){
    const mins = Math.max(0, (state.now - s.entryAt) / 60000);
    const fee = calcFee(mins);
    const lines = fee.lines.map(l => `<div class="fee-row sub"><span>${l.label}</span><b>${l.amt < 0 ? '-¥' + Math.abs(l.amt) : '¥' + l.amt}</b></div>`).join('');
    const signed = state.autopayPlate === s.plate;
    const feeBox = `<div class="fee-box">
        <div class="fee-row"><span>停车时长</span><b>${fmtDur(mins)}</b></div>
        ${lines}
        <div class="fee-row total"><span>应付金额</span><b>¥${fee.total}</b></div>
      </div>`;
    if(signed){
      return `<div class="flow-card">
        <div class="flow-title"><span class="flow-step">5</span>计费缴费 · 无感支付</div>
        <p class="flow-desc">${ruleSummary(state.rule)}</p>
        ${feeBox}
        <div class="autopay-note">${fmtPlate(s.plate)} 已签约无感支付：确认离场后自动扣费，支付回调确认后出口道闸自动抬杆，无需现场操作。</div>
        <button class="primary-btn wide" type="button" data-owner-action="autopay" ${state.paying ? 'disabled' : ''}>${state.paying ? '自动扣费处理中…' : (fee.total > 0 ? `无感离场 · 自动扣费 ¥${fee.total}` : '无感放行（免费时长内）')}</button>
        <p class="flow-hint">提示：可用顶部「+30 分钟」推进模拟时间，观察时长与费用变化；如需手动选择支付方式，可在上方「解约」无感支付。</p>
      </div>`;
    }
    const methods = `<div class="pay-methods">${['微信支付', '支付宝'].map(m => `<label class="pay-method"><input type="radio" name="paymethod" value="${m}" ${state.payMethod === m ? 'checked' : ''}><span>${m}</span></label>`).join('')}</div>`;
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">5</span>计费缴费</div>
      <p class="flow-desc">${ruleSummary(state.rule)}</p>
      ${feeBox}
      ${methods}
      <button class="primary-btn wide" type="button" data-owner-action="pay" ${state.paying ? 'disabled' : ''}>${state.paying ? '支付处理中…' : (fee.total > 0 ? `确认缴费 ¥${fee.total}` : '无需缴费，直接放行')}</button>
      <p class="flow-hint">提示：可用顶部「+30 分钟」推进模拟时间，观察时长与费用变化；开通无感支付后离场可自动扣费。</p>
      <button class="link-btn" type="button" data-owner-action="pay-fail">模拟支付失败（异常留痕）</button>
    </div>`;
  }
  if(sub === 'paid'){
    return `<div class="flow-card success">
      <div class="flow-title"><span class="flow-step">✓</span>缴费成功</div>
      <div class="receipt">
        <div class="fee-row"><span>车牌</span><b>${fmtPlate(s.plate)}</b></div>
        <div class="fee-row"><span>车位</span><b>${s.spotId}</b></div>
        <div class="fee-row"><span>停车时长</span><b>${fmtDur(s.paidMinutes || 0)}</b></div>
        <div class="fee-row"><span>支付方式</span><b>${s.method || '—'}</b></div>
        <div class="fee-row"><span>交易单号</span><b class="mono">${s.txn || '—'}</b></div>
        <div class="fee-row total"><span>实付金额</span><b>¥${s.fee || 0}</b></div>
      </div>
      <button class="primary-btn wide" type="button" data-owner-action="exit">出场放行</button>
      <p class="flow-hint">确认后出口道闸开启，车辆按路线驶离，车位自动释放并写入进出记录。</p>
    </div>`;
  }
  if(sub === 'exiting'){
    return `<div class="flow-card">
      <div class="flow-title"><span class="flow-step">6</span>车辆正驶向出口…</div>
      <p class="flow-desc">出口道闸已开启，车辆离场后车位将自动释放。</p>
      <div class="scan-bar"><span></span></div>
    </div>`;
  }
  if(sub === 'exited'){
    const r = state.lastReceipt;
    if(!r) return '';
    return `<div class="flow-card success">
      <div class="flow-title"><span class="flow-step">✓</span>本次停车完成</div>
      <div class="receipt">
        <div class="fee-row"><span>车牌</span><b>${fmtPlate(r.plate)}</b></div>
        <div class="fee-row"><span>车位</span><b>${r.spotId}（已释放）</b></div>
        <div class="fee-row"><span>入场 / 出场</span><b>${fmtHM(r.entryAt)} → ${fmtHM(r.exitAt)}</b></div>
        <div class="fee-row"><span>停车时长</span><b>${fmtDur((r.exitAt - r.entryAt) / 60000)}</b></div>
        <div class="fee-row"><span>支付方式</span><b>${r.method || '—'}</b></div>
        <div class="fee-row total"><span>支付金额</span><b>¥${r.fee || 0}</b></div>
      </div>
      <button class="primary-btn wide" type="button" data-owner-action="new-flow">再停一辆（重新开始）</button>
      <p class="flow-hint">本次记录已写入管理员后台的进出记录与统计报表。</p>
    </div>`;
  }
  return '';
}

function sessionBarHtml(){
  if(!state.session) return '';
  const acc = currentAccount();
  return `<div class="session-bar">
    <span class="session-who">已登录：<b>${esc(state.session.name)}</b>${acc ? `<em>${esc(acc.username)} · ${roleLabel(acc.role)}</em>` : ''}</span>
    <span class="session-token" title="访问令牌（演示生成，仅本次会话有效）">${esc(state.session.token.slice(0, 11))}…</span>
    <button class="mini-btn" type="button" data-common-action="logout">退出</button>
  </div>`;
}

function autopayBarHtml(){
  const signed = state.autopayPlate;
  return `<div class="autopay-bar ${signed ? 'on' : ''}">
    <span>无感支付：${signed ? `已开通（${fmtPlate(signed)}）` : '未开通'}</span>
    <button class="mini-btn" type="button" data-owner-action="${signed ? 'unsign-autopay' : 'sign-autopay'}">${signed ? '解约' : '开通（绑定车牌）'}</button>
  </div>`;
}

function loginGateHtml(){
  return `<div class="panel-title"><h2>请先登录</h2><span class="role-chip">未登录</span></div>
  <div class="gate-card">
    <p>系统管理是平台运行的前置基础：登录用于核验身份并签发访问令牌，不同角色登录后加载不同功能与权限。</p>
    <ul class="gate-list">
      <li><b>车主端</b>车位预约 · 入场识别 · 车位引导 · 反向寻车 · 计费缴费 · 出场放行</li>
      <li><b>管理员后台</b>统计报表 · 收费规则 · 告警中心 · 进出记录 · 用户管理 · 数据备份</li>
      <li><b>运维中心</b>设备状态 · 设备自检 · 故障模拟与恢复（管理员侧设备运维）</li>
    </ul>
    <button class="primary-btn wide" type="button" data-common-action="open-login">打开登录（演示账号 owner / admin / ops）</button>
    <p class="flow-hint">访客仅可查看左侧实时车位，他人车牌已脱敏；预约、缴费、后台管理等操作需登录后使用。</p>
  </div>`;
}

function ownerPanelHtml(){
  const idx = STEP_OF[state.flowSub] ?? 0;
  const steps = STEPS.map((st, i) => {
    const done = i < idx, active = i === idx;
    return `<li class="step ${done ? 'done' : active ? 'active' : ''}"><span class="step-dot">${done ? '✓' : i + 1}</span><span class="step-label">${st}</span></li>`;
  }).join('');
  const s = mySession();
  let reserveTip = '';
  if(state.userReserve){
    const rsp = spotById(state.userReserve);
    const until = rsp && rsp.since != null ? fmtHM(rsp.since + RESERVE_MIN * 60000) : '--:--';
    reserveTip = `<div class="reserve-tip"><span>已预约车位 <b>${state.userReserve}</b>，保留至 ${until}（${RESERVE_MIN} 分钟内入场优先引导）</span><button type="button" data-owner-action="cancel-reserve">取消预约</button></div>`;
  }
  let carCard = '';
  if(s && !['idle', 'entering', 'exited'].includes(state.flowSub)){
    const mins = (state.now - s.entryAt) / 60000;
    const feeNow = s.paid ? s.fee : calcFee(mins).total;
    const labelMap = { entered: '已入场', driving: '行驶中', parked: '停放中', finding: '寻车中', payview: '待缴费', paid: '待出场', exiting: '出场中' };
    carCard = `<div class="mycar">
      <div class="mycar-head"><span>我的车辆</span><span class="status-pill">${labelMap[state.flowSub] || ''}</span></div>
      <div class="mycar-grid">
        <div><label>车牌</label><b>${fmtPlate(s.plate)}</b></div>
        <div><label>车位</label><b>${s.spotId || '待分配'}</b></div>
        <div><label>入场时间</label><b>${fmtHM(s.entryAt)}</b></div>
        <div><label>已停时长</label><b id="myDur">${fmtDur(mins)}</b></div>
        <div><label>预估费用</label><b id="myFee">¥${feeNow}</b></div>
        <div><label>支付状态</label><b>${s.paid ? '已支付' : '未支付'}</b></div>
      </div>
    </div>`;
  }
  return `<div class="panel-title"><h2>车主端</h2><span class="role-chip">车主</span></div>
    ${sessionBarHtml()}
    ${autopayBarHtml()}
    <ol class="stepper" aria-label="停车流程">${steps}</ol>
    ${reserveTip}
    ${flowCardHtml(s)}
    ${carCard}`;
}

function adminPanelHtml(){
  const st = adminStats();
  const pending = state.alerts.filter(a => !a.handled).length;
  const avg = avgStayMin();
  const recAll = recordsList();
  const recShown = state.showAllRecords ? recAll : recAll.slice(0, 10);
  const zones = ['A', 'B', 'C', 'D'].map(z => {
    const zs = st.zones[z];
    return `<div class="zone-row"><span class="zone-name">${z} 区</span><div class="bar"><i style="width:${Math.round(zs.occ / 10 * 100)}%"></i></div><span class="zone-num">占用 ${zs.occ}/10 · 空 ${zs.free}</span></div>`;
  }).join('');
  const alertsHtml = state.alerts.length ? state.alerts.map(a => {
    const side = a.handled
      ? '<span class="handled-tag">已处理</span>'
      : (a.kind === '异常占用'
        ? `<button class="mini-btn" type="button" data-admin-action="inspect-alert" data-id="${a.id}">现场核实</button>`
        : `<button class="mini-btn danger" type="button" data-admin-action="handle-alert" data-id="${a.id}">处理</button>`);
    let html = `<div class="alert-item ${a.handled ? 'handled' : ''}">
      <span class="alert-kind ${a.cls || 'k-stop'}">${a.kind}</span>
      <div class="alert-main"><b>${a.where}</b><p>${a.desc}</p></div>
      <div class="alert-side"><span class="alert-time">${a.time}</span>${side}</div>
    </div>`;
    if(!a.handled && state.fixingAlertId === a.id){
      html += `<div class="fix-box" data-fix="${a.id}">
        <div class="fix-title">现场核实 · 异常占用处理（${a.where}）</div>
        <div class="fix-row">
          <input id="fixPlateInput" class="fix-input" type="text" maxlength="9" placeholder="补录车牌，如 川A·B8888" autocomplete="off" spellcheck="false" aria-label="补录车牌">
          <button class="mini-btn" type="button" data-admin-action="fix-plate" data-id="${a.id}">确认补录</button>
        </div>
        <div class="fix-row">
          <button class="mini-btn" type="button" data-admin-action="release-spot" data-id="${a.id}">无牌 / 误报，释放车位</button>
          <button class="mini-btn" type="button" data-admin-action="cancel-fix">取消</button>
        </div>
        <p class="flow-hint">补录后将生成入场记录并纳入计时计费；若为误报则直接释放车位。</p>
      </div>`;
    }
    return html;
  }).join('') : '<p class="card-sub">暂无告警</p>';
  const recs = recShown.map(r => `<tr>
      <td class="b">${fmtPlate(r.plate)}</td><td>${r.spotId}</td><td class="mono">${fmtHM(r.entryAt)}</td><td class="mono">${r.exitAt ? fmtHM(r.exitAt) : '—'}</td><td>${r.fee == null ? '—' : '¥' + r.fee}</td><td class="${r.cls}">${r.status}</td>
    </tr>`).join('');
  const userRows = state.accounts.map(a => {
    const isSelf = state.session && state.session.accountId === a.id;
    const acts = [];
    if(a.role !== 'admin' && !isSelf) acts.push(`<button class="mini-btn" type="button" data-admin-action="toggle-user" data-id="${a.id}">${a.enabled ? '停用' : '启用'}</button>`);
    acts.push(`<button class="mini-btn" type="button" data-admin-action="reset-pw" data-id="${a.id}">重置密码</button>`);
    const sub = esc(a.username) + (a.plate ? ' · ' + fmtPlate(a.plate) : (a.role === 'owner' ? ' · 未绑定车牌' : ''));
    return `<tr>
      <td class="b">${esc(a.name)}<span class="td-sub">${sub}</span></td>
      <td>${roleLabel(a.role)}</td>
      <td class="${a.enabled ? 'tag-ok' : 'tag-fault'}">${a.enabled ? '启用' : '停用'}</td>
      <td class="td-ops">${acts.join('')}</td>
    </tr>`;
  }).join('');
  return `<div class="panel-title"><h2>管理员后台</h2><span class="role-chip">管理员</span></div>
  ${sessionBarHtml()}
  <div class="stat-grid">
    ${statCard('总车位', st.total + '<small>个</small>')}
    ${statCard('占用中', st.occupied + '<small>个</small>', 'green', 'tint-green')}
    ${statCard('空闲', st.free + '<small>个</small>', 'green', 'tint-green')}
    ${statCard('已预约', st.reserved + '<small>个</small>', 'terra', 'tint-terra')}
    ${statCard('今日进场', st.entries + '<small>车次</small>')}
    ${statCard('今日收入', '¥' + st.revenue, 'gold', 'tint-gold')}
  </div>
  <div class="section">
    <h3>分区车位利用率<span class="hint">全场占用率 ${st.util}%</span></h3>
    <div class="zone-bars">${zones}</div>
  </div>
  <div class="section">
    <h3>运营报表<span class="hint">今日数据 · 实时统计</span></h3>
    <div class="chart-card">
      <div class="chart-title"><span>各时段入场车次</span><span class="hint">今日累计 ${st.entries} 车次</span></div>
      ${hourChartSvg()}
    </div>
    <div class="chart-card">
      <div class="chart-title"><span>支付方式占比</span><span class="hint">平均停放 ${fmtDur(avg)}</span></div>
      ${methodBarsHtml()}
    </div>
  </div>
  <div class="section">
    <h3>收费规则<button class="mini-btn" type="button" data-admin-action="save-rule">保存规则</button></h3>
    <div class="rule-grid">
      <label>首小时（元）<input type="number" id="ruleFirst" min="0" step="1" value="${state.rule.firstHour}"></label>
      <label>续停每小时（元）<input type="number" id="rulePer" min="0" step="1" value="${state.rule.perHour}"></label>
      <label>免费时长（分钟）<input type="number" id="ruleFree" min="0" step="1" value="${state.rule.freeMin}"></label>
      <label>单次封顶（元，0 为不封顶）<input type="number" id="ruleCap" min="0" step="1" value="${state.rule.cap}"></label>
    </div>
    <p class="rule-preview">当前计费：${ruleSummary(state.rule)}</p>
  </div>
  <div class="section">
    <h3>告警中心<span class="hint">${pending} 条待处理</span></h3>
    <div class="alert-list">${alertsHtml}</div>
  </div>
  <div class="section">
    <h3>进出记录<span class="h-actions"><span class="hint">${state.showAllRecords ? `全部 ${recAll.length} 条` : `最近 ${recShown.length} / 共 ${recAll.length} 条`}</span><button class="mini-btn" type="button" data-admin-action="toggle-recs">${state.showAllRecords ? '收起' : '查看全部'}</button><button class="mini-btn" type="button" data-admin-action="export-csv">导出 CSV</button></span></h3>
    <div class="table-wrap ${state.showAllRecords ? 'tall' : ''}"><table class="data-table">
      <thead><tr><th>车牌</th><th>车位</th><th>入场</th><th>出场</th><th>金额</th><th>状态</th></tr></thead>
      <tbody>${recs || '<tr><td colspan="6">暂无记录</td></tr>'}</tbody>
    </table></div>
  </div>
  <div class="section">
    <h3>用户管理<span class="hint">角色权限 · 启用停用 · 密码重置</span></h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>用户 / 账号</th><th>角色</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${userRows}</tbody>
    </table></div>
    <p class="rule-preview">两类角色：车主、管理员（含设备运维）；账号操作均写入系统日志留痕，管理员账号不可停用。</p>
  </div>
  <div class="section">
    <h3>数据备份与恢复<span class="hint">${state.lastSavedAt ? '已保存 ' + fmtHMS(state.lastSavedAt) : '本地存储'}</span></h3>
    <div class="backup-box">
      <p>车位、订单、收费规则、告警、日志与账号自动保存在浏览器本地存储（localStorage），刷新不丢失；可导出 JSON 备份，或从备份文件恢复并覆盖当前数据。</p>
      <div class="btn-row">
        <button class="ghost-btn" type="button" data-admin-action="backup-export">导出备份 JSON</button>
        <button class="ghost-btn" type="button" data-admin-action="backup-import">导入备份</button>
      </div>
      <input type="file" id="backupFile" accept=".json,application/json" hidden>
    </div>
  </div>`;
}

function opsPanelHtml(){
  const faults = state.spots.filter(s => s.status === 'fault');
  const off = faults.length;
  const rows = faults.map(sp => `<tr><td class="b">${sp.id} 车位探测器</td><td>${sp.zone} 区 · ${sp.id} 车位</td><td class="tag-fault">离线</td><td><button class="mini-btn" type="button" data-ops-action="restore" data-spot="${sp.id}">恢复</button></td></tr>`).join('');
  const normals = [['入口道闸', '入口车道'], ['出口道闸', '出口车道'], ['中央 LED 引导屏', '主通道'], ['入口车牌识别相机', '入口车道'], ['出口车牌识别相机', '出口车道']]
    .map(([name, loc]) => `<tr><td class="b">${name}</td><td>${loc}</td><td class="tag-ok">正常</td><td class="tag-out">—</td></tr>`).join('');
  return `<div class="panel-title"><h2>运维中心</h2><span class="role-chip">管理员 · 设备运维</span></div>
  ${sessionBarHtml()}
  <div class="stat-grid cols2">
    ${statCard('车位探测器', `${40 - off}<small>/40 在线</small>`, off ? 'terra' : 'green', off ? 'tint-terra' : 'tint-green')}
    ${statCard('道闸设备', '2<small>台正常</small>', 'green', 'tint-green')}
    ${statCard('LED 引导屏', '1<small>台在线</small>', 'green', 'tint-green')}
    ${statCard('识别相机', '2<small>台在线</small>', 'green', 'tint-green')}
  </div>
  <div class="section">
    <div style="display:flex;gap:8px;margin-bottom:10px">
      <button class="ghost-btn" type="button" data-ops-action="self-check">设备自检</button>
      <button class="ghost-btn" type="button" data-ops-action="sim-fault">模拟设备故障</button>
    </div>
    <h3>设备状态<span class="hint">${off} 台离线</span></h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>设备</th><th>位置</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${rows}${normals}</tbody>
    </table></div>
    <p class="rule-preview">模拟故障会随机将一个空闲车位设为离线并生成告警；可在「管理员后台 → 告警中心」处理，或在本页恢复。</p>
  </div>`;
}

function renderPanel(){
  if(!state.session) els.rolePanel.innerHTML = loginGateHtml();
  else if(state.session.role === 'owner') els.rolePanel.innerHTML = ownerPanelHtml();
  else if(state.session.role === 'admin') els.rolePanel.innerHTML = adminPanelHtml();
  else els.rolePanel.innerHTML = opsPanelHtml();
  updateBadges();
}

function updateBadges(){
  const pending = state.alerts.filter(a => !a.handled).length;
  [els.badgeAdmin, els.badgeOps].forEach(b => {
    if(!b) return;
    if(pending > 0){ b.hidden = false; b.textContent = pending; }
    else b.hidden = true;
  });
}

function refreshAll(){
  refreshMap();
  renderPanel();
}

/* ---------- 实时刷新 ---------- */
function updateLive(){
  els.clockTime.textContent = `${fmtMD(state.now)} ${fmtHM(state.now)}`;
  const s = mySession();
  if(!s) return;
  const mins = (state.now - s.entryAt) / 60000;
  const durEl = document.getElementById('myDur');
  if(durEl) durEl.textContent = fmtDur(mins);
  const feeEl = document.getElementById('myFee');
  if(feeEl) feeEl.textContent = '¥' + (s.paid ? s.fee : calcFee(mins).total);
  if(state.flowSub === 'payview' && !state.paying && state.role === 'owner'){
    const pm = Math.floor(mins);
    if(pm !== state._lastPayMin){ state._lastPayMin = pm; renderPanel(); }
  }
}
function onTick(){
  if(state.demoRunning) return;
  state.now += 250 * state.speed;
  checkReservationExpiry();
  updateLive();
  if(Date.now() - state._lastPersist > 4000) saveState();
}
function setSpeed(v){
  state.speed = v;
  document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', +b.dataset.speed === v));
}

/* ---------- 弹层（车位详情 + 多源感知） ---------- */
function sensorDetail(sp){
  if(sp.status === 'occupied'){
    return {
      list: [['地感', '占用', 'occ'], ['超声波', '占用', 'occ'], ['视频', '占用', 'occ']],
      concl: sp.plate === '未识别' ? '三源均检测到占用，但无对应入场记录 → 异常占用' : '三源一致：占用',
    };
  }
  if(sp.status === 'fault'){
    return {
      list: [['地感', '空闲', 'free'], ['超声波', '离线', 'off'], ['视频', '空闲', 'free']],
      concl: '超声波离线 → 以地感 + 视频为准：空闲（设备停用 / 离线，暂不分配）',
    };
  }
  if(sp.status === 'reserved'){
    return {
      list: [['地感', '空闲', 'free'], ['超声波', '空闲', 'free'], ['视频', '空闲', 'free']],
      concl: '三源一致：空闲；车位已预约，暂不分配',
    };
  }
  return {
    list: [['地感', '空闲', 'free'], ['超声波', '空闲', 'free'], ['视频', '空闲', 'free']],
    concl: '三源一致：空闲',
  };
}
function popoverHtml(sp){
  const role = state.role;
  const logged = !!state.session;
  const priv = role === 'admin' || role === 'ops';
  let body = '', btn = '';
  if(sp.status === 'free'){
    body = `<b class="pop-title">${sp.id} 车位</b><p>${sp.zone} 区 · 空闲可停</p>`;
    if(!logged) btn = `<p class="muted">登录后可预约 / 管理车位</p>`;
    else if(role === 'owner') btn = `<button class="pop-btn" type="button" data-pop="reserve" data-spot="${sp.id}">预约该车位</button>`;
    else btn = `<button class="pop-btn warn" type="button" data-pop="disable" data-spot="${sp.id}">设为停用</button>`;
  } else if(sp.status === 'reserved'){
    const mine = sp.by === 'me';
    const until = sp.since != null ? fmtHM(sp.since + RESERVE_MIN * 60000) : '--:--';
    body = `<b class="pop-title">${sp.id} 车位</b><p>${mine ? '我的预约' : '已预约'}</p><p class="muted">${mine ? `入场后将优先为您引导至该车位（保留至 ${until}）` : '其他车主已预约，暂不可选'}</p>`;
    if(mine && logged) btn = `<button class="pop-btn warn" type="button" data-pop="cancel-reserve" data-spot="${sp.id}">取消预约</button>`;
  } else if(sp.status === 'occupied'){
    const sess = state.sessions.find(x => x.spotId === sp.id);
    const mine = !!(sess && sess.mine);
    const plateTxt = sp.plate === '未识别' ? '未识别车辆' : dispPlate(sp.plate, mine);
    body = `<b class="pop-title">${sp.id} 车位</b><p>占用中 · ${plateTxt}${mine ? '（我的车）' : ''}</p>`;
    if(priv || mine) body += `<p class="muted">入场时间 ${fmtHM(sp.since)} · 已停 ${fmtDur((state.now - sp.since) / 60000)}</p>`;
    else body += `<p class="muted">其他车辆：车牌已脱敏，入场与计时信息仅管理员 / 运维可见</p>`;
    if(priv) btn = sp.plate === '未识别'
      ? `<p class="muted">异常占用：请到「管理员后台 → 告警中心」现场核实</p>`
      : `<p class="muted">车辆占用中，暂不可停用</p>`;
  } else if(sp.status === 'fault'){
    body = `<b class="pop-title">${sp.id} 车位</b><p>停用 / 设备离线</p><p class="muted">该车位暂不对外开放分配</p>`;
    if(priv) btn = `<button class="pop-btn" type="button" data-pop="restore" data-spot="${sp.id}">恢复使用</button>`;
  }
  const sen = sensorDetail(sp);
  const sensorHtml = `<div class="pop-sensors">${sen.list.map(([n, v, t]) => `<span class="pop-sensor t-${t}"><span>${n}</span><b>${v}</b></span>`).join('')}</div><p class="pop-concl">${sen.concl}</p>`;
  return body + sensorHtml + btn;
}
function closePopoverDom(){
  state.popId = null;
  els.popover.hidden = true;
  els.popover.innerHTML = '';
}
function closePopover(){
  if(state.popId == null && els.popover.hidden) return;
  closePopoverDom();
  refreshMap();
}
function openPopover(id){
  const sp = spotById(id);
  if(!sp) return;
  state.popId = id;
  els.spotsLayer.querySelectorAll('.spot.st-selected').forEach(el => el.classList.remove('st-selected'));
  const selEl = els.spotsLayer.querySelector(`.spot[data-id="${id}"]`);
  if(selEl) selEl.classList.add('st-selected');
  els.popover.innerHTML = popoverHtml(sp);
  els.popover.hidden = false;
  const leftPct = sp.cx / 1000 * 100, topPct = sp.cy / 640 * 100;
  els.popover.style.left = `clamp(122px, ${leftPct.toFixed(2)}%, calc(100% - 122px))`;
  els.popover.style.top = `${topPct.toFixed(2)}%`;
  els.popover.classList.toggle('above', topPct > 58);
}
function onMapClick(e){
  const spotEl = e.target.closest('.spot');
  if(spotEl){
    if(state.demoRunning) return;
    openPopover(spotEl.dataset.id);
    return;
  }
  if(!e.target.closest('.popover')) closePopover();
}
function onMapKey(e){
  if(e.key === 'Enter' || e.key === ' '){
    const spotEl = e.target.closest && e.target.closest('.spot');
    if(spotEl){ e.preventDefault(); if(!state.demoRunning) openPopover(spotEl.dataset.id); }
  }
}
function onPopClick(e){
  const btn = e.target.closest('[data-pop]');
  if(!btn || state.demoRunning) return;
  const act = btn.dataset.pop, id = btn.dataset.spot;
  closePopoverDom();
  if(act === 'reserve') reserveSpot(id);
  else if(act === 'cancel-reserve') cancelReservation();
  else if(act === 'disable') disableSpot(id);
  else if(act === 'restore') restoreSpot(id);
}

/* ---------- 登录弹窗 ---------- */
function renderLoginAccounts(){
  if(!els.loginAccounts) return;
  const perms = {
    owner: '预约 · 入场引导 · 寻车 · 缴费 · 无感支付',
    admin: '统计报表 · 收费规则 · 告警 · 用户管理 · 备份',
    ops: '设备自检 · 故障模拟 · 恢复',
  };
  const list = state.accounts.filter(a => a.username === 'owner' || a.role !== 'owner');
  els.loginAccounts.innerHTML = list.map(a => `<button type="button" class="login-acc ${a.enabled ? '' : 'disabled'}" data-login-acc="${esc(a.username)}">
      <span class="login-acc-top"><b>${esc(a.name)}</b><em class="role-chip">${roleLabel(a.role)}${a.role === 'ops' ? ' · 设备运维' : ''}</em></span>
      <span class="login-acc-sub">账号 ${esc(a.username)}${a.plate ? ' · ' + fmtPlate(a.plate) : ''}</span>
      <span class="login-acc-perm">${perms[a.role] || ''}</span>
      ${a.enabled ? '' : '<span class="login-acc-off">已停用</span>'}
    </button>`).join('');
  els.loginAccounts.querySelectorAll('.login-acc').forEach(b => b.addEventListener('click', () => {
    const acc = state.accounts.find(a => a.username === b.dataset.loginAcc);
    if(!acc) return;
    els.loginAccounts.querySelectorAll('.login-acc').forEach(x => x.classList.toggle('active', x === b));
    els.loginUser.value = acc.username;
    els.loginPw.value = acc.enabled ? DEFAULT_PW : '';
    els.loginErr.hidden = true;
    (acc.enabled ? els.loginPw : els.loginUser).focus();
  }));
}
function openLogin(role){
  if(state.demoRunning) return;
  state._loginTargetRole = role || null;
  renderLoginAccounts();
  const t = document.getElementById('loginTitle');
  if(t) t.textContent = role ? `${ROLE_VIEW[role] || ''}登录 · 身份核验` : '用户登录 · 身份核验';
  els.loginErr.hidden = true;
  els.loginUser.value = '';
  els.loginPw.value = '';
  els.loginModal.hidden = false;
  const pre = role ? accountByRole(role) : null;
  if(pre){
    els.loginUser.value = pre.username;
    els.loginPw.value = pre.enabled ? DEFAULT_PW : '';
    const b = els.loginAccounts.querySelector(`[data-login-acc="${pre.username}"]`);
    if(b) b.classList.add('active');
  }
  setTimeout(() => { (els.loginUser.value ? els.loginPw : els.loginUser).focus(); }, 30);
}
function closeLogin(){ if(els.loginModal) els.loginModal.hidden = true; }
function attemptLogin(){
  const username = (els.loginUser.value || '').trim().toLowerCase();
  const pw = els.loginPw.value || '';
  const err = msg => { els.loginErr.textContent = msg; els.loginErr.hidden = false; };
  if(!username || !pw){ err('请输入账号和密码（演示密码 123456）'); return; }
  const acc = state.accounts.find(a => a.username.toLowerCase() === username);
  if(!acc){ err('账号不存在，请使用演示账号 owner / admin / ops'); return; }
  if(!acc.enabled){ err('该账号已被管理员停用，请联系管理员在「用户管理」中启用'); addLog(`登录失败：账号 ${acc.username} 已停用，拒绝登录`, 'warn'); return; }
  if(acc.lockedUntil && Date.now() < acc.lockedUntil){
    const sec = Math.ceil((acc.lockedUntil - Date.now()) / 1000);
    err(`连续失败次数过多，账号已锁定，请 ${sec} 秒后重试`);
    return;
  }
  if(hashPw(pw) !== acc.hash){
    acc.fails = (acc.fails || 0) + 1;
    if(acc.fails >= LOGIN_MAX_FAILS){
      acc.fails = 0; acc.lockedUntil = Date.now() + LOGIN_LOCK_MS;
      addLog(`登录失败：账号 ${acc.username} 连续 ${LOGIN_MAX_FAILS} 次密码错误，已锁定 ${LOGIN_LOCK_MS / 1000} 秒`, 'warn');
      err(`连续 ${LOGIN_MAX_FAILS} 次失败，账号已锁定 ${LOGIN_LOCK_MS / 1000} 秒`);
    } else {
      addLog(`登录失败：账号 ${acc.username} 密码错误（第 ${acc.fails} 次）`, 'warn');
      err(`密码错误（已失败 ${acc.fails} 次，${LOGIN_MAX_FAILS} 次将锁定）`);
    }
    saveState();
    return;
  }
  acc.fails = 0; acc.lockedUntil = 0;
  setSession(acc);
  closeLogin();
  addLog(`登录成功：${acc.name}（${roleLabel(acc.role)}）已签发访问令牌 ${state.session.token.slice(0, 11)}…`, 'ok');
  refreshAll();
  updateLive();
  toast(`登录成功，欢迎 ${acc.name}`);
}
function handleCommonAction(act){
  if(act === 'open-login'){ openLogin(null); return; }
  if(act === 'logout'){
    if(state.demoRunning){ toast('自动演示进行中，请先停止'); return; }
    if(['entering', 'driving', 'exiting'].includes(state.flowSub)){ toast('车辆通行处理中，请稍候再退出登录'); return; }
    const nm = state.session ? state.session.name : '';
    clearSession();
    resetFlow();
    addLog(`退出登录：${nm}，访问令牌已失效`, 'info');
    toast('已退出登录');
  }
}

/* ---------- 事件处理 ---------- */
function switchRole(role){
  if(state.demoRunning) return;
  if(state.session && state.session.role === role){ state.role = role; updateRoleTabs(); return; }
  if(state.session){
    addLog(`访问控制：${roleLabel(state.session.role)}账号「${state.session.name}」尝试访问${ROLE_VIEW[role] || role}，已拦截并转登录验证`, 'warn');
  }
  openLogin(role);
}

function onPanelClick(e){
  const c = e.target.closest('[data-common-action]');
  if(c){ handleCommonAction(c.dataset.commonAction); return; }
  if(state.demoRunning || !state.session) return;
  const o = e.target.closest('[data-owner-action]');
  if(o){ handleOwnerAction(o.dataset.ownerAction); return; }
  const a = e.target.closest('[data-admin-action]');
  if(a){ handleAdminAction(a.dataset.adminAction, a); return; }
  const p = e.target.closest('[data-ops-action]');
  if(p){ handleOpsAction(p.dataset.opsAction, p); return; }
}
function onPanelChange(e){
  if(e.target.id === 'backupFile'){ handleBackupFile(e.target.files && e.target.files[0]); e.target.value = ''; return; }
  if(state.demoRunning) return;
  if(e.target.name === 'paymethod'){ state.payMethod = e.target.value; return; }
  if(e.target.id === 'findPlate'){ onFindPlateChange(e.target.value); }
}
function onPanelInput(e){
  if(e.target.id === 'plateInput'){
    state.plateDraft = e.target.value;
    const fe = document.getElementById('flowError');
    if(fe) fe.hidden = true;
  }
}

function handleOwnerAction(act){
  switch(act){
    case 'random-plate': state.plateDraft = fmtPlate(genPlate()); renderPanel(); break;
    case 'enter': doEnter(); break;
    case 'next-spot': nextSpot(); break;
    case 'confirm-guide': confirmGuide(); break;
    case 'find': openReverseFind(); break;
    case 'go-pay': goPayView(); break;
    case 'back-park': state.walkSpotId = null; state.flowSub = 'parked'; refreshAll(); break;
    case 'pay': doPay(state.payMethod); break;
    case 'pay-fail': simulatePayFail(); break;
    case 'autopay': doAutopay(true); break;
    case 'sign-autopay': signAutopay(); break;
    case 'unsign-autopay': unsignAutopay(); break;
    case 'exit': doExit(); break;
    case 'new-flow': resetFlow(); break;
    case 'cancel-reserve': cancelReservation(); break;
  }
}

function handleAdminAction(act, btn){
  if(act === 'save-rule'){
    const first = parseFloat(document.getElementById('ruleFirst').value);
    const per = parseFloat(document.getElementById('rulePer').value);
    const free = parseFloat(document.getElementById('ruleFree').value);
    const cap = parseFloat(document.getElementById('ruleCap').value);
    if(!(first > 0) || !(per >= 0) || !(free >= 0) || !(cap >= 0)){
      toast('请输入有效的收费参数：首小时需大于 0，其余为非负数');
      return;
    }
    state.rule = { firstHour: first, perHour: per, freeMin: Math.floor(free), cap };
    addLog(`收费规则已更新：${ruleSummary(state.rule)}`, 'ok');
    refreshAll();
    updateLive();
    toast('收费规则已保存并生效');
  } else if(act === 'export-csv'){
    exportCsv();
  } else if(act === 'handle-alert'){
    handleAlert(+btn.dataset.id);
  } else if(act === 'inspect-alert'){
    state.fixingAlertId = +btn.dataset.id;
    renderPanel();
    requestAnimationFrame(() => { const inp = document.getElementById('fixPlateInput'); if(inp) inp.focus(); });
  } else if(act === 'cancel-fix'){
    state.fixingAlertId = null;
    renderPanel();
  } else if(act === 'fix-plate'){
    confirmFixPlate(+btn.dataset.id);
  } else if(act === 'release-spot'){
    releaseAbnormalSpot(+btn.dataset.id);
  } else if(act === 'toggle-recs'){
    state.showAllRecords = !state.showAllRecords;
    renderPanel();
  } else if(act === 'toggle-user'){
    toggleUser(btn.dataset.id);
  } else if(act === 'reset-pw'){
    resetUserPw(btn.dataset.id);
  } else if(act === 'backup-export'){
    exportBackup();
  } else if(act === 'backup-import'){
    const f = document.getElementById('backupFile');
    if(f) f.click();
  }
}

function handleOpsAction(act, btn){
  if(act === 'self-check') selfCheck();
  else if(act === 'sim-fault') simulateFault();
  else if(act === 'restore') restoreSpot(btn.dataset.spot);
}

/* ---------- 本地持久化与数据备份（数据访问层仿真） ---------- */
function serializeState(){
  return {
    version: 1,
    savedAt: Date.now(),
    now: state.now, seq: state.seq, seqAlert: state.seqAlert,
    spots: state.spots.map(s => ({ ...s })),
    sessions: state.sessions.map(s => ({ ...s })),
    history: state.history.map(r => ({ ...r })),
    alerts: state.alerts.map(a => ({ ...a })),
    log: state.log.map(l => ({ ...l })),
    rule: { ...state.rule },
    userReserve: state.userReserve,
    autopayPlate: state.autopayPlate,
    accounts: state.accounts.map(a => ({ ...a })),
  };
}
function saveState(){
  if(state._suspendSave) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(serializeState()));
    state.lastSavedAt = Date.now();
    state._lastPersist = Date.now();
  } catch(e){ /* 隐私模式或存储配额不足时仅保留内存态 */ }
}
function loadState(){
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if(!raw) return null;
    const snap = JSON.parse(raw);
    if(!snap || snap.version !== 1 || !Array.isArray(snap.spots) || snap.spots.length !== 40 || !Array.isArray(snap.sessions)) return null;
    return snap;
  } catch(e){ return null; }
}
function applySnapshot(snap){
  state.now = snap.now || baseTime();
  state.seq = snap.seq || 0;
  state.seqAlert = snap.seqAlert || 100;
  state.spots = snap.spots.map(s => ({ ...s }));
  state.sessions = (snap.sessions || []).map(s => ({ ...s }));
  state.history = (snap.history || []).map(r => ({ ...r }));
  state.alerts = (snap.alerts || []).map(a => ({ ...a }));
  state.log = (snap.log || []).map(l => ({ ...l }));
  state.rule = { ...DEFAULT_RULE, ...(snap.rule || {}) };
  state.userReserve = snap.userReserve || null;
  state.autopayPlate = snap.autopayPlate || null;
  state.accounts = (Array.isArray(snap.accounts) && snap.accounts.length) ? snap.accounts.map(a => ({ ...a })) : defaultAccounts();
  state.lastSavedAt = snap.savedAt || 0;
  state.plateDraft = '';
  state.myPlate = '';
  state.mySessionId = null;
  state.flowSub = 'idle';
  state.targetSpotId = null;
  state.guideCandidates = [];
  state.guideIdx = 0;
  state.guideRoutePts = null;
  state._guideDistMs = 0;
  state.walkSpotId = null;
  state.findPlate = null;
  state.payMethod = '微信支付';
  state.paying = false;
  state.lastReceipt = null;
  state._lastPayMin = -1;
  state.carPos = null;
  state.popId = null;
  state.fixingAlertId = null;
  state.showAllRecords = false;
  closePopoverDom();
  setCarVisible(false);
  openGate('in', false);
  openGate('out', false);
}
function exportBackup(){
  const payload = { app: 'smart-parking-demo', version: 1, exportedAt: new Date().toISOString(), data: serializeState() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const d = new Date(state.now);
  a.download = `智慧停车场数据备份_${ymd(d)}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  addLog('数据备份：已导出 JSON 备份文件（含车位、订单、收费规则、账号与日志）', 'ok');
  toast('备份文件已开始下载');
  refreshAll();
}
function importBackupText(text){
  let obj;
  try { obj = JSON.parse(text); } catch(e){ toast('导入失败：不是有效的 JSON 文件'); return false; }
  const snap = obj && obj.app === 'smart-parking-demo' && obj.data ? obj.data : obj;
  if(!snap || snap.version !== 1 || !Array.isArray(snap.spots) || snap.spots.length !== 40 || !Array.isArray(snap.sessions)){
    toast('导入失败：备份文件格式或版本不匹配');
    return false;
  }
  applySnapshot(snap);
  if(state.session){
    const acc = state.accounts.find(a => a.id === state.session.accountId && a.enabled);
    if(acc){ state.session.role = acc.role; state.session.name = acc.name; state.session.username = acc.username; state.role = acc.role; }
    else clearSession();
  }
  updateRoleTabs();
  saveState();
  addLog(`数据恢复：已从备份文件恢复（${state.spots.length} 个车位 / ${state.history.length + state.sessions.length} 条进出记录 / ${state.accounts.length} 个账号）`, 'ok');
  refreshAll();
  updateLive();
  toast('备份已恢复');
  return true;
}
function handleBackupFile(file){
  if(!file) return;
  const fr = new FileReader();
  fr.onload = () => {
    const text = String(fr.result || '');
    let obj;
    try { obj = JSON.parse(text); } catch(e){ toast('导入失败：不是有效的 JSON 文件'); return; }
    if(!window.confirm('导入备份将覆盖当前演示数据，是否继续？')) return;
    importBackupText(text);
  };
  fr.onerror = () => toast('导入失败：无法读取文件');
  fr.readAsText(file, 'utf-8');
}

/* ---------- 一键自动演示 ---------- */
async function runAutoDemo(){
  if(state.demoRunning) return;
  closeLogin();
  resetAll(true);
  const acc = state.accounts.find(a => a.username === 'owner');
  if(acc){ setSession(acc); state.role = 'owner'; updateRoleTabs(); }
  state.demoRunning = true;
  state.demoCancel = false;
  addLog(`自动演示：以演示车主账号登录（${acc ? acc.username : 'owner'}），开始全流程演示`, 'info');
  state.autopayPlate = DEMO_PLATE;
  addLog(`无感支付签约成功：${fmtPlate(DEMO_PLATE)} 已绑定自动扣费，离场可自动扣费`, 'ok');
  refreshAll();
  const cp = () => { if(state.demoCancel) throw new Error('cancel'); };
  try{
    showBanner('① 入场识别：入口相机抓拍并识别车牌 川A·9D666');
    await sleep(1000); cp();
    state.plateDraft = '川A·9D666';
    renderPanel();
    await sleep(600); cp();
    await doEnter(); cp();
    await sleep(1100); cp();

    showBanner(`② 车位引导：推荐最近空位 ${state.targetSpotId}，车辆沿引导路线前往`);
    await sleep(1000); cp();
    await confirmGuide(); cp();
    await sleep(1200); cp();

    showBanner('③ 停放监测：地感、超声波、视频三源确认车位占用');
    await sleep(1400); cp();

    showBanner('④ 反向寻车：从中央电梯厅步行前往车位');
    openReverseFind();
    await sleep(1900); cp();

    showBanner('⑤ 无感支付：模拟已停 1 小时 35 分，出场自动扣费并回调确认');
    state.now += 95 * 60000;
    goPayView();
    await sleep(1100); cp();
    await doAutopay(false); cp();
    await sleep(1300); cp();

    showBanner('⑥ 出场放行：出口道闸开启，车辆离场，车位自动释放');
    await sleep(800); cp();
    await doExit(); cp();
    await sleep(1600); cp();

    showBanner('全流程自动演示完成', true);
    await sleep(2200);
  }catch(err){
    if(err.message !== 'cancel') console.error(err);
  }finally{
    const cancelled = state.demoCancel;
    hideBanner();
    state.demoRunning = false;
    state.demoCancel = false;
    if(cancelled) addLog('已停止自动演示', 'info');
  }
}

/* ---------- 重置 ---------- */
function resetAll(silent){
  if(state.demoRunning) state.demoCancel = true;
  state._suspendSave = true;
  state.now = baseTime();
  state.speed = 1;
  state.rule = { ...DEFAULT_RULE };
  state.seq = 0;
  state.seqAlert = 100;
  state.sessions = [];
  state.history = [];
  state.alerts = [];
  state.log = [];
  state.userReserve = null;
  state.plateDraft = '';
  state.myPlate = '';
  state.mySessionId = null;
  state.flowSub = 'idle';
  state.targetSpotId = null;
  state.guideCandidates = [];
  state.guideIdx = 0;
  state.guideRoutePts = null;
  state._guideDistMs = 0;
  state.walkSpotId = null;
  state.findPlate = null;
  state.payMethod = '微信支付';
  state.paying = false;
  state.lastReceipt = null;
  state._lastPayMin = -1;
  state.carPos = null;
  state.popId = null;
  state.autopayPlate = null;
  state.accounts = defaultAccounts();
  state.fixingAlertId = null;
  state.showAllRecords = false;
  state.lastSavedAt = 0;
  state._lastPersist = 0;
  if(state.session){
    const acc = state.accounts.find(a => a.id === state.session.accountId && a.enabled);
    if(acc){ state.session.role = acc.role; state.session.name = acc.name; state.session.username = acc.username; state.role = acc.role; }
    else { state.session = null; state.role = 'guest'; try { sessionStorage.removeItem(SESSION_KEY); } catch(e){} }
  } else {
    state.role = 'guest';
  }
  updateRoleTabs();
  closePopoverDom();
  setCarVisible(false);
  openGate('in', false);
  openGate('out', false);
  buildSpots();
  seedData();
  setSpeed(1);
  state._suspendSave = false;
  refreshAll();
  updateLive();
  if(!silent) addLog('系统已重置为初始演示数据（40 车位 · 4 个演示账号 · 收费规则恢复默认）', 'info');
  saveState();
}

/* ---------- 绑定与启动 ---------- */
function bindEvents(){
  els.rolePanel.addEventListener('click', onPanelClick);
  els.rolePanel.addEventListener('change', onPanelChange);
  els.rolePanel.addEventListener('input', onPanelInput);
  els.rolePanel.addEventListener('keydown', e => {
    if(e.key !== 'Enter' || !e.target || state.demoRunning) return;
    if(e.target.id === 'plateInput'){ e.preventDefault(); doEnter(); }
    else if(e.target.id === 'fixPlateInput'){
      e.preventDefault();
      const fb = e.target.closest('.fix-box');
      if(fb && fb.dataset.fix) confirmFixPlate(+fb.dataset.fix);
    }
  });
  document.querySelectorAll('.speed-btn').forEach(b => b.addEventListener('click', () => setSpeed(+b.dataset.speed)));
  document.querySelectorAll('.role-tab').forEach(b => b.addEventListener('click', () => switchRole(b.dataset.role)));

  els.btnSkip.addEventListener('click', () => {
    if(state.demoRunning) return;
    if(!state.session){ openLogin(null); return; }
    state.now += 30 * 60000;
    checkReservationExpiry();
    updateLive();
    toast('模拟时间 +30 分钟');
  });
  els.btnReset.addEventListener('click', () => {
    if(state.demoRunning) return;
    if(!state.session){ openLogin(null); return; }
    resetAll();
    toast('已重置为初始演示数据');
  });
  els.btnAuto.addEventListener('click', runAutoDemo);
  els.btnCancelDemo.addEventListener('click', () => {
    state.demoCancel = true;
    els.narrationText.textContent = '正在停止自动演示…';
  });

  els.btnAbout.addEventListener('click', () => { els.aboutModal.hidden = false; });
  els.aboutModal.addEventListener('click', e => {
    if(e.target === els.aboutModal || e.target.closest('[data-about-close]')) els.aboutModal.hidden = true;
  });
  els.loginModal.addEventListener('click', e => {
    if(e.target === els.loginModal || e.target.closest('[data-login-action="close"]')) closeLogin();
    else if(e.target.closest('[data-login-action="guest"]')){
      closeLogin();
      if(!state.session){ state.role = 'guest'; addLog('访客访问：仅查看实时车位（未登录，车牌已脱敏）', 'info'); }
      refreshAll();
    }
  });
  els.loginForm.addEventListener('submit', e => { e.preventDefault(); attemptLogin(); });

  els.mapWrap.addEventListener('click', onMapClick);
  els.mapWrap.addEventListener('keydown', onMapKey);
  els.popover.addEventListener('click', onPopClick);
  document.addEventListener('click', e => {
    if(state.popId == null) return;
    const path = e.composedPath ? e.composedPath() : [];
    if(!path.includes(els.mapWrap)) closePopover();
  });
  document.addEventListener('keydown', e => {
    if(e.key !== 'Escape') return;
    if(els.aboutModal && !els.aboutModal.hidden){ els.aboutModal.hidden = true; return; }
    if(els.loginModal && !els.loginModal.hidden){ closeLogin(); return; }
    if(state.popId != null) closePopover();
  });
  window.addEventListener('beforeunload', () => { saveState(); });
}

function cacheEls(){
  ['clockTime', 'badgeAdmin', 'badgeOps', 'btnSkip', 'btnReset', 'btnAuto', 'mapWrap', 'mapBox',
    'narration', 'narrationText', 'btnCancelDemo', 'popover', 'chipGateIn', 'chipGateOut', 'rolePanel', 'logList', 'toasts',
    'btnAbout', 'aboutModal', 'loginModal', 'loginAccounts', 'loginUser', 'loginPw', 'loginErr', 'loginForm']
    .forEach(id => { els[id] = document.getElementById(id); });
}

function init(){
  cacheEls();
  buildMap();
  bindEvents();
  const snap = loadState();
  if(snap) applySnapshot(snap);
  else resetAll(true);
  restoreSession();
  refreshAll();
  renderLog();
  updateLive();
  setInterval(onTick, 250);
  if(!state.session) openLogin(null);
}

init();
