'use strict';
/* 機電主任每日巡查 — 個人離線工具 */
const APP_VERSION = '1.1.0';
const WORK_ITEMS = ['臨時水電', '版配管', '牆柱配管', '給水配管', '排水配管', '糞管/通氣管', '消防配管', '弱電配管', '穿線', '開關插座安裝', '燈具安裝', '配電盤/電箱', '衛浴器具安裝', '設備安裝', '試水/試壓', '絕緣/接地測試', '台電/外管線', '接地系統'];
const DEFECT_CATS = ['電力', '給水', '排水', '消防', '弱電', '空調', '衛浴設備', '臨時水電', '工安', '其他'];
const SEVERITIES = ['一般', '重要', '緊急'];
const WX_PRESETS = ['晴', '晴時多雲', '多雲', '陰', '陣雨', '雨', '大雨', '雷雨', '颱風'];
const DEFAULT_SITES = ['東唐莊園', '東唐境', '東唐漾', '東唐蒔光'];

/* ---------- 小工具 ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeStr = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const rocDate = s => { const [y, m, d] = s.split('-'); return `${y - 1911}.${m}.${d}`; };
const weekday = s => '日一二三四五六'[new Date(s + 'T00:00').getDay()];
const dtStr = ts => { const d = new Date(ts); return `${rocDate(todayStr(d))} ${timeStr(d)}`; };
const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB';
const safeName = s => String(s).replace(/[\\/:*?"<>|\s]+/g, '_');

function toast(msg, ms = 2200) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function openModal(html) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  document.body.appendChild(bg);
  document.body.style.overflow = 'hidden';
  const close = () => { bg.remove(); document.body.style.overflow = ''; };
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  return { el: bg.firstChild, close };
}
function confirmBox(msg, okText = '確定', danger = false) {
  return new Promise(res => {
    const m = openModal(`<h3>${esc(msg)}</h3><div class="btn-row"><button class="btn" data-x="0">取消</button><button class="btn ${danger ? 'danger' : 'primary'}" data-x="1">${esc(okText)}</button></div>`);
    m.el.addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) { m.close(); res(b.dataset.x === '1'); } });
  });
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  download(blob, name);
}

/* ---------- 狀態 ---------- */
const S = {
  view: 'today',
  sites: [],
  siteId: localStorage.getItem('lastSiteId') || '',
  date: todayStr(),
  rec: null, recIsNew: true, photos: [],
  reportSiteId: '', reportDate: '',
  historySite: '',
  urls: [],
  logo: null,
  settings: (() => {
    try { return Object.assign({ signerName: '', signerTitle: '機電主任' }, JSON.parse(localStorage.getItem('settings') || '{}')); }
    catch { return { signerName: '', signerTitle: '機電主任' }; }
  })(),
};
const saveSettings = () => localStorage.setItem('settings', JSON.stringify(S.settings));
const getSite = id => S.sites.find(s => s.id === id);
const siteOptions = (sel, withAll) => (withAll ? `<option value="">全部工地</option>` : '')
  + S.sites.map(s => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
function revokeUrls() { S.urls.forEach(u => URL.revokeObjectURL(u)); S.urls = []; }
function photoUrl(p) { const u = URL.createObjectURL(new Blob([p.data], { type: p.type })); S.urls.push(u); return u; }

async function loadSites() {
  S.sites = (await DB.all('sites')).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/* ---------- 紀錄 ---------- */
function newRecord(siteId, date) {
  return {
    id: uid(), siteId, date, startTime: '', endTime: '',
    weather: { desc: '', tMin: '', tMax: '', tNow: '', rainProb: '', humidity: '', source: '', fetchedAt: '' },
    crews: [{ label: '水電', count: 0 }],
    workItems: [], workNote: '', defects: [], notes: '',
    signature: null, modifiedAfterSign: false,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}
async function loadRecord() {
  S.rec = null; S.photos = [];
  if (!S.siteId) return;
  const r = await DB.oneByIndex('records', 'siteDate', [S.siteId, S.date]);
  S.rec = r || newRecord(S.siteId, S.date);
  S.recIsNew = !r;
  if (r) S.photos = (await DB.byIndex('photos', 'recordId', r.id)).sort((a, b) => a.addedAt - b.addedAt);
}
async function saveRec() {
  clearTimeout(saveTimer);
  S.dirty = false;
  S.rec.updatedAt = Date.now();
  await DB.put('records', S.rec);
  S.recIsNew = false;
  const el = $('#savedFlag'); if (el) { el.textContent = `✓ 已自動存檔 ${timeStr()}`; }
}
let saveTimer;
function touch() {
  if (S.rec.signature && !S.rec.modifiedAfterSign) { S.rec.modifiedAfterSign = true; }
  S.dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveRec, 400);
}
const crewTotal = r => r.crews.reduce((a, c) => a + (parseInt(c.count) || 0), 0);
const crewText = r => r.crews.filter(c => c.label || c.count).map(c => `${c.label || '工班'} ${c.count || 0} 人`).join('、') + `（合計 ${crewTotal(r)} 人）`;
function durationText(r) {
  if (!r.startTime || !r.endTime) return '';
  const [a, b] = [r.startTime, r.endTime].map(t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; });
  let m = b - a; if (m < 0) m += 1440;
  return `${Math.floor(m / 60) ? Math.floor(m / 60) + ' 小時 ' : ''}${m % 60} 分鐘`;
}
function wxText(w) {
  const parts = [];
  if (w.desc) parts.push(w.desc);
  if (w.tMin !== '' || w.tMax !== '') parts.push(`${w.tMin}～${w.tMax}°C`);
  if (w.rainProb !== '' && w.rainProb != null) parts.push(`降雨機率 ${w.rainProb}%`);
  return parts.join('，');
}

/* ---------- 天氣（有網路時自動取得，離線可手動） ---------- */
const WMO = c => ({ 0: '晴', 1: '晴時多雲', 2: '多雲', 3: '陰', 45: '霧', 48: '霧', 51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 56: '凍雨', 57: '凍雨', 61: '小雨', 63: '雨', 65: '大雨', 66: '凍雨', 67: '凍雨', 71: '雪', 73: '雪', 75: '大雪', 77: '雪', 80: '陣雨', 81: '陣雨', 82: '強陣雨', 85: '陣雪', 86: '陣雪', 95: '雷雨', 96: '雷雨', 99: '雷雨' }[c] ?? '');
function getPos() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('no geo'));
    navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
  });
}
async function fetchWeather() {
  if (!navigator.onLine) { toast('目前離線，請直接點選天氣或手動輸入'); return; }
  const site = getSite(S.siteId);
  let { lat, lon } = site;
  if (!(lat && lon)) {
    try {
      toast('取得目前位置中…');
      const p = await getPos();
      lat = +p.coords.latitude.toFixed(4); lon = +p.coords.longitude.toFixed(4);
      site.lat = lat; site.lon = lon; await DB.put('sites', site);
      toast('已將目前位置存為此工地座標');
    } catch { toast('無法定位，請到「設定」輸入工地座標'); return; }
  }
  const isToday = S.date === todayStr();
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum&timezone=Asia%2FTaipei&start_date=${S.date}&end_date=${S.date}${isToday ? '&current=temperature_2m,relative_humidity_2m,weather_code' : ''}`;
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
    const res = await fetch(url, { signal: ctl.signal }); clearTimeout(tm);
    if (!res.ok) throw new Error(res.status);
    const j = await res.json(); const d = j.daily;
    const rd = v => (v == null ? '' : Math.round(v));
    S.rec.weather = {
      desc: WMO(d.weather_code[0]), tMin: rd(d.temperature_2m_min[0]), tMax: rd(d.temperature_2m_max[0]),
      rainProb: rd(d.precipitation_probability_max?.[0]), rain: d.precipitation_sum?.[0] ?? '',
      tNow: rd(j.current?.temperature_2m), humidity: rd(j.current?.relative_humidity_2m),
      source: 'Open-Meteo', fetchedAt: timeStr(),
    };
    touch(); await saveRec(); drawToday(); toast('已更新天氣');
  } catch { toast('天氣取得失敗，請手動輸入'); }
}

/* ---------- 照片（原檔保存，另產生縮圖僅供畫面顯示） ---------- */
function loadImg(url) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }); }
async function probeImage(blob) {
  let src, w = 0, h = 0, url;
  try { src = await createImageBitmap(blob, { imageOrientation: 'from-image' }); w = src.width; h = src.height; }
  catch {
    try { url = URL.createObjectURL(blob); src = await loadImg(url); w = src.naturalWidth; h = src.naturalHeight; }
    catch { if (url) URL.revokeObjectURL(url); return { w: 0, h: 0, thumb: '' }; }
  }
  const max = 480, sc = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * sc)); c.height = Math.max(1, Math.round(h * sc));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  if (url) URL.revokeObjectURL(url);
  return { w, h, thumb: c.toDataURL('image/jpeg', 0.8) };
}
async function addPhotos(files, defectId) {
  files = [...files]; if (!files.length) return;
  if (S.recIsNew) await saveRec();
  toast(`保存 ${files.length} 張照片（原檔）…`, 1500);
  for (const f of files) {
    const data = await f.arrayBuffer();
    const info = await probeImage(f);
    const p = {
      id: uid(), recordId: S.rec.id, defectId: defectId || '', name: f.name || `IMG_${Date.now()}.jpg`,
      type: f.type || 'image/jpeg', size: f.size, width: info.w, height: info.h, data, thumb: info.thumb,
      caption: '', addedAt: Date.now(), lastModified: f.lastModified || Date.now(),
    };
    await DB.put('photos', p);
    S.photos.push(p);
    if (defectId) S.rec.defects.find(x => x.id === defectId)?.photoIds.push(p.id);
  }
  touch(); await saveRec(); drawToday();
  requestPersist();
}
const sitePhotos = () => S.photos.filter(p => !p.defectId);
function photoGrid(list) {
  if (!list.length) return '';
  return `<div class="photos">${list.map(p => `<button class="thumb" data-photo="${p.id}">${p.thumb ? `<img src="${p.thumb}" alt="">` : `<span class="noimg">${esc(p.name)}</span>`}${p.caption ? `<span class="cap">${esc(p.caption)}</span>` : ''}</button>`).join('')}</div>`;
}
function uploadButtons(defectId = '') {
  return `<div class="upload-row">
    <label class="btn soft">📷 拍照<input type="file" accept="image/*" capture="environment" hidden data-upload="${defectId}"></label>
    <label class="btn">🖼 相簿選取<input type="file" accept="image/*" multiple hidden data-upload="${defectId}"></label></div>`;
}
function openPhoto(id) {
  const p = S.photos.find(x => x.id === id); if (!p) return;
  const url = URL.createObjectURL(new Blob([p.data], { type: p.type }));
  const m = openModal(`<div class="viewer"><img src="${url}" alt=""><div class="meta">${esc(p.name)}｜${p.width}×${p.height}｜${fmtSize(p.size)}（原始檔案）</div>
    <label class="field"><span>照片說明</span><input id="capIn" value="${esc(p.caption)}" placeholder="例：B5 戶 1FL 版配管"></label>
    <div class="btn-row"><button class="btn danger" id="phDel">刪除</button><button class="btn" id="phDl">下載原檔</button><button class="btn primary" id="phOk">完成</button></div></div>`);
  const done = async () => { URL.revokeObjectURL(url); m.close(); };
  $('#phOk', m.el).onclick = async () => { p.caption = $('#capIn', m.el).value.trim(); await DB.put('photos', p); touch(); await saveRec(); done(); drawToday(); };
  $('#phDl', m.el).onclick = () => download(new Blob([p.data], { type: p.type }), p.name);
  $('#phDel', m.el).onclick = async () => {
    if (!await confirmBox('確定刪除這張照片？', '刪除', true)) return;
    await DB.del('photos', p.id);
    S.photos = S.photos.filter(x => x.id !== p.id);
    S.rec.defects.forEach(d => { d.photoIds = d.photoIds.filter(x => x !== p.id); });
    touch(); await saveRec(); done(); drawToday();
  };
}

/* ---------- 電子簽名 ---------- */
function openSignature() {
  const m = openModal(`<h3>電子簽名｜${esc(getSite(S.siteId)?.name)} ${rocDate(S.date)}</h3>
    <div class="row2"><label class="field"><span>職稱</span><input id="sgTitle" value="${esc(S.settings.signerTitle)}"></label>
    <label class="field"><span>姓名</span><input id="sgName" value="${esc(S.settings.signerName)}" placeholder="請輸入姓名"></label></div>
    <div class="sig-wrap"><canvas id="sgCanvas"></canvas><div class="sig-line"></div><div class="sig-tip">請在框內簽名</div></div>
    <div class="btn-row"><button class="btn" id="sgCancel">取消</button><button class="btn" id="sgClear">清除重簽</button><button class="btn primary" id="sgOk">確認簽名</button></div>`);
  const c = $('#sgCanvas', m.el);
  const dpr = Math.max(2, window.devicePixelRatio || 1);
  const rect = c.getBoundingClientRect();
  c.width = Math.round(rect.width * dpr); c.height = Math.round(rect.height * dpr);
  const ctx = c.getContext('2d');
  ctx.scale(dpr, dpr); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'; ctx.lineWidth = 2.6;
  let drawing = false, last = null, drawn = false;
  const pt = e => { const b = c.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  c.addEventListener('pointerdown', e => { drawing = true; c.setPointerCapture(e.pointerId); last = pt(e); ctx.beginPath(); ctx.arc(last.x, last.y, 1.2, 0, 7); ctx.fillStyle = '#111'; ctx.fill(); drawn = true; });
  c.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pt(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p;
  });
  const end = () => { drawing = false; };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  $('#sgClear', m.el).onclick = () => { ctx.clearRect(0, 0, c.width, c.height); drawn = false; };
  $('#sgCancel', m.el).onclick = m.close;
  $('#sgOk', m.el).onclick = async () => {
    const name = $('#sgName', m.el).value.trim();
    const title = $('#sgTitle', m.el).value.trim();
    if (!name) { toast('請輸入姓名'); return; }
    if (!drawn) { toast('請先簽名'); return; }
    const trimmed = trimCanvas(c);
    S.settings.signerName = name; S.settings.signerTitle = title || '機電主任'; saveSettings();
    if (S.recIsNew) await saveRec();
    S.rec.signature = { dataUrl: trimmed.url, w: trimmed.w, h: trimmed.h, name, title: S.settings.signerTitle, at: Date.now() };
    S.rec.modifiedAfterSign = false;
    await saveRec(); m.close(); toast('已完成電子簽名');
    if (S.view === 'today') drawToday(); else renderReport();
  };
}
function trimCanvas(c) {
  const ctx = c.getContext('2d');
  const { width: w, height: h } = c;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const padPx = 16; x0 = Math.max(0, x0 - padPx); y0 = Math.max(0, y0 - padPx); x1 = Math.min(w, x1 + padPx); y1 = Math.min(h, y1 + padPx);
  const o = document.createElement('canvas'); o.width = x1 - x0; o.height = y1 - y0;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return { url: o.toDataURL('image/png'), w: o.width, h: o.height };
}
function sigBlock(r) {
  if (!r.signature) return `<p class="hint" style="margin-bottom:10px">完成當日巡查後，在此簽名，簽名會帶入日報與 Word 文件。</p><button class="btn primary full" data-act="sign">✍ 電子簽名</button>`;
  return `<div class="sig-show"><img src="${r.signature.dataUrl}" alt="簽名"><div class="hint">${esc(r.signature.title || '')} ${esc(r.signature.name)}｜簽名時間 ${dtStr(r.signature.at)}</div></div>
    ${r.modifiedAfterSign ? '<p class="hint" style="color:#b45309">⚠ 簽名後資料有修改，建議重新簽名。</p>' : ''}
    <div class="btn-row" style="margin-top:8px"><button class="btn sm" data-act="sign">重新簽名</button><button class="btn sm danger" data-act="unsign">清除簽名</button></div>`;
}

/* ---------- 前次未改善缺失 ---------- */
async function openDefectsBefore(siteId, date) {
  const recs = await DB.byIndex('records', 'siteId', siteId);
  const out = [];
  recs.filter(r => r.date < date).forEach(r => r.defects.forEach((d, i) => {
    if (d.status !== '已改善') out.push({ recId: r.id, date: r.date, no: i + 1, d });
  }));
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* ---------- 今日巡查 ---------- */
async function renderToday() { await loadRecord(); await drawToday(); }
async function drawToday() {
  const v = $('#view');
  const y = window.scrollY;
  if (!S.sites.length) {
    v.innerHTML = `<section class="card accent"><h2>尚未建立工地</h2><p class="hint">請先到「設定」新增工地。</p><button class="btn primary full" data-go="settings" style="margin-top:10px">前往設定</button></section>`;
    return;
  }
  const r = S.rec;
  const carry = await openDefectsBefore(S.siteId, S.date);
  const w = r.weather;
  v.innerHTML = `
  <section class="card accent">
    <label class="field"><span>工地</span><select id="siteSel" class="site-select">${siteOptions(S.siteId)}</select></label>
    <div class="row2" style="align-items:end">
      <label class="field"><span>巡查日期</span><input type="date" id="dateSel" value="${S.date}"></label>
      <div class="field"><span>星期${weekday(S.date)}｜民國 ${rocDate(S.date)}</span>
        <div class="status-line">${S.recIsNew ? '<span class="badge">新的一天</span>' : '<span class="badge brand">已建立</span>'}${r.signature ? '<span class="badge ok">已簽名</span>' : '<span class="badge warn">未簽名</span>'}</div></div>
    </div>
    <div id="savedFlag" class="saved"></div>
  </section>

  <section class="card"><h2>巡查時間<span class="right" id="duration">${durationText(r)}</span></h2>
    <div class="time-grid">
      <div class="time-box"><span>開始時間</span><input type="time" data-f="startTime" value="${r.startTime}"><button class="btn primary" data-act="start">▶ 開始巡查</button></div>
      <div class="time-box"><span>完成時間</span><input type="time" data-f="endTime" value="${r.endTime}"><button class="btn soft" data-act="end">■ 完成巡查</button></div>
    </div>
  </section>

  <section class="card"><h2>當日天氣<span class="right"><button class="btn sm soft" data-act="weather">⟳ 自動取得</button></span></h2>
    <div class="chips">${WX_PRESETS.map(x => `<button class="chip ${w.desc === x ? 'on' : ''}" data-wx="${x}">${x}</button>`).join('')}</div>
    <div class="row4">
      <label class="field"><span>天氣</span><input data-w="desc" value="${esc(w.desc)}"></label>
      <label class="field"><span>最低 °C</span><input inputmode="decimal" data-w="tMin" value="${esc(w.tMin)}"></label>
      <label class="field"><span>最高 °C</span><input inputmode="decimal" data-w="tMax" value="${esc(w.tMax)}"></label>
      <label class="field"><span>降雨 %</span><input inputmode="numeric" data-w="rainProb" value="${esc(w.rainProb)}"></label>
    </div>
    <p class="hint">${w.source ? `來源 ${esc(w.source)}，${esc(w.fetchedAt)} 更新${w.tNow !== '' && w.tNow != null ? `；當時氣溫 ${w.tNow}°C、濕度 ${w.humidity}%` : ''}` : '有網路時可自動取得；離線時直接點選或手動輸入。'}</p>
  </section>

  <section class="card"><h2>水電出工人數<span class="right">合計 <b id="crewTotal">${crewTotal(r)}</b> 人</span></h2>
    <div id="crews">${r.crews.map((c, i) => `
      <div class="crew"><input data-crew="${i}:label" value="${esc(c.label)}" placeholder="工班／廠商（例：廣誠水電）">
        <div class="stepper"><button data-act="dec" data-i="${i}">−</button><input inputmode="numeric" data-crew="${i}:count" value="${c.count}"><button data-act="inc" data-i="${i}">＋</button></div>
        <button class="icon-btn" data-act="delCrew" data-i="${i}" title="刪除">✕</button></div>`).join('')}</div>
    <button class="btn sm" data-act="addCrew">＋ 新增工班／廠商</button>
  </section>

  <section class="card"><h2>當日水電主要施工項目</h2>
    <div class="chips">${WORK_ITEMS.concat(r.workItems.filter(x => !WORK_ITEMS.includes(x))).map(x => `<button class="chip ${r.workItems.includes(x) ? 'on' : ''}" data-wi="${esc(x)}">${esc(x)}</button>`).join('')}<button class="chip" data-act="addWi">＋ 自訂</button></div>
    <label class="field"><span>施工位置／說明</span><textarea data-f="workNote" rows="3" placeholder="例：A區 B5 戶 1FL 版配管；C區給水立管試壓">${esc(r.workNote)}</textarea></label>
  </section>

  ${carry.length ? `<section class="card"><h2>前次未改善缺失<span class="right">${carry.length} 項</span></h2>
    ${carry.map(c => `<div class="carry"><div class="txt"><b>${esc(c.d.location || '未填位置')}</b>｜${esc(c.d.category)}｜${esc(c.d.desc || '')}<small>${rocDate(c.date)} 第 ${c.no} 項${c.d.dueDate ? `，期限 ${rocDate(c.d.dueDate)}` : ''}</small></div>
    <button class="btn sm soft" data-carry="${c.recId}:${c.d.id}">已改善</button></div>`).join('')}
  </section>` : ''}

  <section class="card"><h2>巡檢缺失紀錄<span class="right"><b>${r.defects.length}</b> 項</span></h2>
    <div id="defects">${r.defects.map((d, i) => defectCard(d, i)).join('') || '<p class="empty">今日尚無缺失</p>'}</div>
    <button class="btn primary full" data-act="addDefect">＋ 新增缺失</button>
  </section>

  <section class="card"><h2>現場照片<span class="right">${sitePhotos().length} 張</span></h2>
    ${photoGrid(sitePhotos())}${uploadButtons('')}
    <p class="hint">照片以原始檔案保存，不壓縮、不降低解析度。</p>
  </section>

  <section class="card"><h2>備註</h2><textarea data-f="notes" rows="3" placeholder="其他交辦、協調事項">${esc(r.notes)}</textarea></section>

  <section class="card accent"><h2>電子簽名</h2>${sigBlock(r)}</section>
  <button class="btn primary full" data-act="toReport" style="min-height:52px;font-size:17px">📄 產生本日日報</button>`;
  window.scrollTo(0, y);
}
function defectCard(d, i) {
  const ph = S.photos.filter(p => d.photoIds.includes(p.id));
  return `<div class="defect ${d.status === '已改善' ? 'done' : ''}" id="df-${d.id}">
    <div class="defect-head"><span class="defect-no">缺失 ${i + 1}</span>
      <span class="badge ${d.severity === '緊急' ? 'bad' : d.severity === '重要' ? 'warn' : ''}">${esc(d.severity)}</span>
      <span class="badge ${d.status === '已改善' ? 'ok' : 'brand'}">${esc(d.status)}</span>
      <button class="icon-btn" data-act="delDefect" data-id="${d.id}" title="刪除">🗑</button></div>
    <div class="row2">
      <label class="field"><span>位置</span><input data-def="${d.id}:location" value="${esc(d.location)}" placeholder="例：A區 B5 戶 2F"></label>
      <label class="field"><span>類別</span><select data-def="${d.id}:category">${DEFECT_CATS.map(c => `<option ${c === d.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    </div>
    <label class="field"><span>缺失說明</span><textarea rows="2" data-def="${d.id}:desc" placeholder="缺失內容與改善要求">${esc(d.desc)}</textarea></label>
    <div class="row3">
      <label class="field"><span>等級</span><select data-def="${d.id}:severity">${SEVERITIES.map(c => `<option ${c === d.severity ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="field"><span>狀態</span><select data-def="${d.id}:status">${['待改善', '已改善'].map(c => `<option ${c === d.status ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="field"><span>改善期限</span><input type="date" data-def="${d.id}:dueDate" value="${d.dueDate || ''}"></label>
    </div>
    ${photoGrid(ph)}${uploadButtons(d.id)}
  </div>`;
}
function bindView() {
  const v = $('#view');
  v.addEventListener('input', e => {
    if (S.view !== 'today' || !S.rec) return;
    const t = e.target, r = S.rec;
    if (t.dataset.f) {
      r[t.dataset.f] = t.value;
      if (t.dataset.f.endsWith('Time')) $('#duration').textContent = durationText(r);
      touch();
    } else if (t.dataset.w) {
      r.weather[t.dataset.w] = t.value; touch();
    } else if (t.dataset.crew) {
      const [i, k] = t.dataset.crew.split(':');
      r.crews[i][k] = k === 'count' ? Math.max(0, parseInt(t.value) || 0) : t.value;
      $('#crewTotal').textContent = crewTotal(r); touch();
    } else if (t.dataset.def) {
      const [id, k] = t.dataset.def.split(':');
      const d = r.defects.find(x => x.id === id); if (!d) return;
      d[k] = t.value;
      if (k === 'status') { d.improvedDate = t.value === '已改善' ? (d.improvedDate || S.date) : ''; touch(); saveRec().then(drawToday); return; }
      if (k === 'severity') { touch(); saveRec().then(drawToday); return; }
      touch();
    }
  });
  v.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'siteSel') { await flush(); S.siteId = t.value; localStorage.setItem('lastSiteId', S.siteId); renderToday(); }
    else if (t.id === 'dateSel') { if (!t.value) return; await flush(); S.date = t.value; renderToday(); }
    else if (t.dataset.upload !== undefined && t.files) { await addPhotos(t.files, t.dataset.upload); t.value = ''; }
    else if (t.id === 'rSite') { S.reportSiteId = t.value; S.reportDate = ''; renderReport(); }
    else if (t.id === 'rDate') { S.reportDate = t.value; renderReport(); }
    else if (t.id === 'hSite') { S.historySite = t.value; renderHistory(); }
  });
  v.addEventListener('click', async e => {
    const go = e.target.closest('[data-go]'); if (go) { navigate(go.dataset.go); return; }
    if (S.view === 'today') return clickToday(e);
    if (S.view === 'report') return clickReport(e);
    if (S.view === 'history') return clickHistory(e);
    if (S.view === 'settings') return clickSettings(e);
  });
}
async function flush() { if (S.rec && S.dirty) await saveRec(); }
async function clickToday(e) {
  const r = S.rec;
  const ph = e.target.closest('[data-photo]'); if (ph) { openPhoto(ph.dataset.photo); return; }
  const wx = e.target.closest('[data-wx]');
  if (wx) { r.weather.desc = wx.dataset.wx; if (!r.weather.source) r.weather.source = ''; touch(); drawToday(); return; }
  const wi = e.target.closest('[data-wi]');
  if (wi) { const k = wi.dataset.wi; r.workItems = r.workItems.includes(k) ? r.workItems.filter(x => x !== k) : [...r.workItems, k]; wi.classList.toggle('on'); touch(); return; }
  const cr = e.target.closest('[data-carry]');
  if (cr) {
    const [recId, defId] = cr.dataset.carry.split(':');
    const old = await DB.get('records', recId); const d = old?.defects.find(x => x.id === defId);
    if (d) { d.status = '已改善'; d.improvedDate = S.date; old.updatedAt = Date.now(); await DB.put('records', old); toast(`已標記改善（${rocDate(S.date)}）`); drawToday(); }
    return;
  }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, i = +b.dataset.i;
  switch (act) {
    case 'start': r.startTime = timeStr(); touch(); await saveRec(); drawToday(); toast(`開始巡查 ${r.startTime}`); break;
    case 'end': if (!r.startTime) { toast('尚未記錄開始時間'); } r.endTime = timeStr(); touch(); await saveRec(); drawToday(); toast(`完成巡查 ${r.endTime}`); break;
    case 'weather': fetchWeather(); break;
    case 'inc': case 'dec':
      r.crews[i].count = Math.max(0, (parseInt(r.crews[i].count) || 0) + (act === 'inc' ? 1 : -1));
      b.parentElement.querySelector('input').value = r.crews[i].count; $('#crewTotal').textContent = crewTotal(r); touch(); break;
    case 'addCrew': r.crews.push({ label: '', count: 0 }); touch(); drawToday(); break;
    case 'delCrew': r.crews.splice(i, 1); if (!r.crews.length) r.crews.push({ label: '水電', count: 0 }); touch(); drawToday(); break;
    case 'addWi': {
      const m = openModal(`<h3>自訂施工項目</h3><label class="field"><input id="wiIn" placeholder="例：電梯機房配線"></label><div class="btn-row"><button class="btn" id="wiNo">取消</button><button class="btn primary" id="wiOk">加入</button></div>`);
      $('#wiIn', m.el).focus();
      $('#wiNo', m.el).onclick = m.close;
      $('#wiOk', m.el).onclick = () => { const val = $('#wiIn', m.el).value.trim(); if (val && !r.workItems.includes(val)) r.workItems.push(val); m.close(); touch(); drawToday(); };
      break;
    }
    case 'addDefect': {
      const d = { id: uid(), location: '', category: DEFECT_CATS[0], desc: '', severity: '一般', status: '待改善', dueDate: '', improvedDate: '', photoIds: [] };
      r.defects.push(d); touch(); await saveRec(); await drawToday();
      const el = $(`#df-${d.id}`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.querySelector('input')?.focus({ preventScroll: true });
      break;
    }
    case 'delDefect': {
      if (!await confirmBox('確定刪除這項缺失與其照片？', '刪除', true)) return;
      const d = r.defects.find(x => x.id === b.dataset.id);
      for (const pid of d.photoIds) await DB.del('photos', pid);
      S.photos = S.photos.filter(p => !d.photoIds.includes(p.id));
      r.defects = r.defects.filter(x => x !== d); touch(); await saveRec(); drawToday(); break;
    }
    case 'sign': await flush(); openSignature(); break;
    case 'unsign': if (await confirmBox('確定清除簽名？', '清除', true)) { r.signature = null; r.modifiedAfterSign = false; await saveRec(); drawToday(); } break;
    case 'toReport': if (S.recIsNew) await saveRec(); else await flush(); S.reportSiteId = S.siteId; S.reportDate = S.date; navigate('report'); break;
  }
}

/* ---------- 日報 ---------- */
async function reportData(rec) {
  const site = getSite(rec.siteId);
  const photos = (await DB.byIndex('photos', 'recordId', rec.id)).sort((a, b) => a.addedAt - b.addedAt);
  const defectPhotos = [];
  rec.defects.forEach((d, i) => d.photoIds.forEach((pid, k) => {
    const p = photos.find(x => x.id === pid);
    if (p) defectPhotos.push(Object.assign({}, p, { label: `缺失 ${i + 1}${d.location ? '｜' + d.location : ''}${d.photoIds.length > 1 ? `（${k + 1}）` : ''}${p.caption ? '：' + p.caption : ''}`, fileLabel: `缺失${pad(i + 1)}_${d.location || ''}_${k + 1}` }));
  }));
  const sitePh = photos.filter(p => !p.defectId).map((p, i) => Object.assign({}, p, { label: `照片 ${i + 1}${p.caption ? '：' + p.caption : ''}`, fileLabel: `現場${pad(i + 1)}_${p.caption || ''}` }));
  return {
    site, rec, rocDate: rocDate(rec.date), weekday: weekday(rec.date),
    signerTitle: rec.signature?.title || S.settings.signerTitle, signerName: S.settings.signerName,
    crewText: crewText(rec), wxText: wxText(rec.weather), duration: durationText(rec),
    defectRows: rec.defects.map((d, i) => ({ no: i + 1, loc: d.location, cat: d.category, sev: d.severity, desc: d.desc, status: d.status === '已改善' ? `已改善${d.improvedDate ? '\n' + rocDate(d.improvedDate) : ''}` : '待改善', due: d.dueDate ? rocDate(d.dueDate) : '' })),
    defectPhotos, sitePhotos: sitePh,
    signedAt: rec.signature ? dtStr(rec.signature.at) : '', generatedAt: dtStr(Date.now()),
  };
}
async function renderReport() {
  revokeUrls();
  const v = $('#view');
  if (!S.sites.length) { v.innerHTML = '<section class="card"><p class="empty">尚未建立工地</p></section>'; return; }
  if (!getSite(S.reportSiteId)) S.reportSiteId = S.siteId || S.sites[0].id;
  const recs = (await DB.byIndex('records', 'siteId', S.reportSiteId)).sort((a, b) => b.date.localeCompare(a.date));
  if (!recs.find(r => r.date === S.reportDate)) S.reportDate = recs[0]?.date || '';
  const rec = recs.find(r => r.date === S.reportDate);
  const ctrl = `<section class="card accent no-print">
    <label class="field"><span>工地</span><select id="rSite" class="site-select">${siteOptions(S.reportSiteId)}</select></label>
    <label class="field"><span>日期</span><select id="rDate">${recs.map(r => `<option value="${r.date}" ${r.date === S.reportDate ? 'selected' : ''}>${rocDate(r.date)}（${weekday(r.date)}）${r.signature ? '　✓已簽' : ''}　缺失 ${r.defects.length}</option>`).join('') || '<option>此工地尚無巡查紀錄</option>'}</select></label>
    ${rec ? `<div class="btn-row">
      <button class="btn primary" data-act="docx">📝 匯出 Word</button>
      <button class="btn" data-act="print">🖨 列印／存 PDF</button>
      <button class="btn" data-act="zip">🗂 原始照片 ZIP</button>
      ${rec.signature ? '' : '<button class="btn soft" data-act="sign">✍ 電子簽名</button>'}
      <button class="btn" data-act="edit">✎ 編輯此日</button></div>
      <p class="hint">Word 與 ZIP 內照片皆為原始檔，不壓縮。手機上會跳出分享選單，可存到檔案或傳到 LINE。</p>` : ''}
  </section>`;
  if (!rec) { v.innerHTML = ctrl + '<section class="card"><p class="empty">此工地尚無巡查紀錄，請先到「巡查」建立。</p></section>'; return; }
  const d = await reportData(rec);
  const img = p => `<div class="pphoto"><img src="${photoUrl(p)}" alt=""><div class="cap">${esc(p.label)}</div></div>`;
  const logo = S.logo ? `<img class="brand-logo" src="icons/logo.png" alt="東唐建設機構">` : `<div class="brand">${BRAND_SVG}<div class="brand-text"><b>東唐建設機構</b><small>DONG TANG CONSTRUCTION GROUP</small></div></div>`;
  v.innerHTML = ctrl + `<article class="paper" id="paper">
    <div class="paper-head">${logo}<div class="ttl"><b>機電主任每日巡查日報</b><small>${d.rocDate}（${d.weekday}）</small></div></div>
    ${rec.modifiedAfterSign ? '<p class="no-print" style="color:#b45309;font-size:13px">⚠ 簽名後資料有修改，建議重新簽名。</p>' : ''}
    <table class="ptable"><colgroup><col style="width:16%"><col style="width:34%"><col style="width:16%"><col style="width:34%"></colgroup>
      <tr><th>工地名稱</th><td>${esc(d.site.name)}</td><th>巡查日期</th><td>${d.rocDate}（${d.weekday}）</td></tr>
      <tr><th>巡查時間</th><td>${esc(rec.startTime || '—')} ～ ${esc(rec.endTime || '—')}${d.duration ? `<br><small>${d.duration}</small>` : ''}</td><th>當日天氣</th><td>${esc(d.wxText || '—')}</td></tr>
      <tr><th>水電出工</th><td>${esc(d.crewText)}</td><th>巡查人員</th><td>${esc(`${d.signerTitle} ${rec.signature?.name || d.signerName}`)}</td></tr>
      <tr><th>工地地址</th><td colspan="3">${esc(d.site.address || '—')}</td></tr>
    </table>
    <h4>一、當日水電主要施工項目</h4>
    <p>${esc(rec.workItems.join('、') || '（未填寫）')}</p>${rec.workNote ? `<p>${esc(rec.workNote)}</p>` : ''}
    <h4>二、巡檢缺失紀錄（共 ${d.defectRows.length} 項）</h4>
    ${d.defectRows.length ? `<table class="ptable defects"><colgroup><col style="width:7%"><col style="width:17%"><col style="width:11%"><col><col style="width:9%"><col style="width:13%"></colgroup>
      <tr><th>項次</th><th>位置</th><th>類別</th><th>缺失說明</th><th>等級</th><th>改善狀態</th></tr>
      ${d.defectRows.map(f => `<tr><td class="c">${f.no}</td><td>${esc(f.loc)}</td><td class="c">${esc(f.cat)}</td><td>${esc(f.desc)}${f.due ? `<br><small>改善期限：${f.due}</small>` : ''}</td><td class="c">${esc(f.sev)}</td><td class="c">${esc(f.status).replace('\n', '<br>')}</td></tr>`).join('')}
    </table>` : '<p>本日巡查無缺失。</p>'}
    <h4>三、缺失照片</h4>${d.defectPhotos.length ? `<div class="pphotos">${d.defectPhotos.map(img).join('')}</div>` : '<p>（無）</p>'}
    <h4>四、現場照片</h4>${d.sitePhotos.length ? `<div class="pphotos">${d.sitePhotos.map(img).join('')}</div>` : '<p>（無）</p>'}
    <h4>五、備註</h4><p>${esc(rec.notes || '（無）')}</p>
    <div class="psign">
      <div class="box"><div class="lbl">巡查人簽名（${esc(d.signerTitle)}）</div>${rec.signature ? `<img src="${rec.signature.dataUrl}" alt=""><div class="when">${esc(rec.signature.name)}　${d.signedAt}</div>` : '<div class="when">日期：　　年　　月　　日</div>'}</div>
      <div class="box"><div class="lbl">主管核閱</div><div class="when">日期：　　年　　月　　日</div></div>
    </div>
    <div class="pfoot">本日報由「機電每日巡查」個人工具產生　${d.generatedAt}</div>
  </article>`;
}
async function clickReport(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const rec = await DB.oneByIndex('records', 'siteDate', [S.reportSiteId, S.reportDate]);
  if (!rec) return;
  const site = getSite(rec.siteId);
  const base = `${rocDate(rec.date)}_${safeName(site.name)}_機電巡查日報`;
  switch (b.dataset.act) {
    case 'print': window.print(); break;
    case 'docx': {
      b.disabled = true; toast('產生 Word 中…');
      try {
        const d = await reportData(rec);
        d.logo = S.logo;
        const blob = await Docx.build(d);
        await shareOrDownload(blob, `${base}.docx`);
      } catch (err) { console.error(err); toast('Word 產生失敗：' + err.message); }
      b.disabled = false; break;
    }
    case 'zip': {
      b.disabled = true; toast('打包原始照片中…');
      const d = await reportData(rec);
      const files = [...d.defectPhotos, ...d.sitePhotos].map(p => {
        const ext = (p.name.match(/\.[^.]+$/) || ['.jpg'])[0];
        return { name: `${safeName(p.fileLabel)}_${safeName(p.name.replace(/\.[^.]+$/, ''))}${ext}`, data: p.data };
      });
      if (!files.length) { toast('這天沒有照片'); b.disabled = false; return; }
      await shareOrDownload(await Zip.build(files), `${base}_原始照片.zip`);
      b.disabled = false; break;
    }
    case 'sign': S.siteId = rec.siteId; S.date = rec.date; await loadRecord(); openSignature(); break;
    case 'edit': S.siteId = rec.siteId; S.date = rec.date; localStorage.setItem('lastSiteId', S.siteId); navigate('today'); break;
  }
}

/* ---------- 歷史紀錄 ---------- */
async function renderHistory() {
  const v = $('#view');
  let recs = await DB.all('records');
  if (S.historySite) recs = recs.filter(r => r.siteId === S.historySite);
  recs.sort((a, b) => b.date.localeCompare(a.date) || (getSite(a.siteId)?.name || '').localeCompare(getSite(b.siteId)?.name || ''));
  const counts = {};
  (await DB.all('photos')).forEach(p => { counts[p.recordId] = (counts[p.recordId] || 0) + 1; });
  let month = '';
  const items = recs.map(r => {
    const m = r.date.slice(0, 7);
    const head = m !== month ? `<div class="month-label">${m.slice(0, 4) - 1911} 年 ${+m.slice(5)} 月</div>` : '';
    month = m;
    const open = r.defects.filter(d => d.status !== '已改善').length;
    return head + `<div class="rec-item" data-rec="${r.id}">
      <div class="rec-date"><b>${+r.date.slice(8)}</b><small>週${weekday(r.date)}</small></div>
      <div class="rec-body"><div class="t">${esc(getSite(r.siteId)?.name || '（已刪除工地）')}</div>
        <div class="s">${r.startTime || '--:--'}～${r.endTime || '--:--'}｜出工 ${crewTotal(r)} 人｜照片 ${counts[r.id] || 0}</div>
        <div class="status-line" style="margin-top:4px">${r.defects.length ? `<span class="badge ${open ? 'warn' : 'ok'}">缺失 ${r.defects.length}${open ? `（待改善 ${open}）` : ''}</span>` : '<span class="badge ok">無缺失</span>'}${r.signature ? '<span class="badge ok">已簽名</span>' : '<span class="badge">未簽名</span>'}</div></div>
      <button class="btn sm" data-report="${r.id}">日報</button></div>`;
  }).join('');
  v.innerHTML = `<section class="card accent"><label class="field"><span>工地</span><select id="hSite" class="site-select">${siteOptions(S.historySite, true)}</select></label>
    <p class="hint">共 ${recs.length} 筆巡查紀錄</p></section>${items || '<section class="card"><p class="empty">尚無紀錄</p></section>'}`;
}
async function clickHistory(e) {
  const rp = e.target.closest('[data-report]');
  if (rp) { const r = await DB.get('records', rp.dataset.report); S.reportSiteId = r.siteId; S.reportDate = r.date; navigate('report'); return; }
  const it = e.target.closest('[data-rec]');
  if (it) { const r = await DB.get('records', it.dataset.rec); S.siteId = r.siteId; S.date = r.date; localStorage.setItem('lastSiteId', S.siteId); navigate('today'); }
}

/* ---------- 設定 ---------- */
async function renderSettings() {
  const v = $('#view');
  let usage = '';
  try { const est = await navigator.storage?.estimate?.(); if (est) usage = `已使用 ${fmtSize(est.usage || 0)}／可用約 ${fmtSize(est.quota || 0)}`; } catch { /* ignore */ }
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  v.innerHTML = `
  <section class="card accent"><h2>巡查人員</h2>
    <div class="row2"><label class="field"><span>職稱</span><input id="stTitle" value="${esc(S.settings.signerTitle)}"></label>
    <label class="field"><span>姓名</span><input id="stName" value="${esc(S.settings.signerName)}" placeholder="簽名與日報使用"></label></div>
  </section>
  <section class="card"><h2>工地管理<span class="right">${S.sites.length} 個</span></h2>
    ${S.sites.map(s => `<div class="site-edit" data-site="${s.id}">
      <div class="head"><b>${esc(s.name)}</b><button class="icon-btn" data-act="delSite" data-id="${s.id}" title="刪除">🗑</button></div>
      <label class="field"><span>工地名稱</span><input data-s="name" value="${esc(s.name)}"></label>
      <label class="field"><span>地址</span><input data-s="address" value="${esc(s.address || '')}" placeholder="選填，會印在日報上"></label>
      <div class="row3" style="align-items:end"><label class="field"><span>緯度</span><input inputmode="decimal" data-s="lat" value="${s.lat ?? ''}"></label>
      <label class="field"><span>經度</span><input inputmode="decimal" data-s="lon" value="${s.lon ?? ''}"></label>
      <div class="field"><button class="btn sm soft" data-act="locate" data-id="${s.id}" style="min-height:44px">📍 用目前位置</button></div></div>
    </div>`).join('')}
    <button class="btn primary full" data-act="addSite">＋ 新增工地</button>
    <p class="hint">座標用於自動取得天氣；在工地現場按「📍 用目前位置」最準確。</p>
  </section>
  <section class="card"><h2>資料備份</h2>
    <p class="hint" style="margin-bottom:10px">所有資料只存在這支手機的瀏覽器裡。建議定期匯出備份（ZIP 內含原始照片），換手機時再匯入。</p>
    <div class="btn-row"><button class="btn primary" data-act="backup">⬇ 匯出完整備份</button>
    <label class="btn">⬆ 匯入備份<input type="file" accept=".zip,application/zip" hidden id="restoreIn"></label></div>
    <p class="hint">${usage}${persisted ? '｜✓ 已啟用永久保存' : '｜尚未啟用永久保存'}</p>
  </section>
  <section class="card"><h2>關於</h2>
    <p class="hint">機電主任每日巡查 v${APP_VERSION}｜個人離線工具，不連結自主檢查系統。<br>可離線使用：第一次開啟後，加入主畫面即可在無網路時使用。</p>
  </section>`;
  $('#restoreIn').onchange = e => restoreBackup(e.target.files[0]);
}
let siteTimer;
function bindSettingsInputs() {
  $('#view').addEventListener('input', e => {
    if (S.view !== 'settings') return;
    const t = e.target;
    if (t.id === 'stTitle' || t.id === 'stName') {
      S.settings[t.id === 'stTitle' ? 'signerTitle' : 'signerName'] = t.value.trim(); saveSettings(); return;
    }
    const box = t.closest('[data-site]');
    if (box && t.dataset.s) {
      const s = getSite(box.dataset.site);
      const k = t.dataset.s;
      s[k] = (k === 'lat' || k === 'lon') ? (t.value.trim() === '' ? null : parseFloat(t.value)) : t.value;
      if (k === 'name') box.querySelector('.head b').textContent = t.value;
      clearTimeout(siteTimer); siteTimer = setTimeout(() => DB.put('sites', s), 300);
    }
  });
}
async function clickSettings(e) {
  const b = e.target.closest('[data-act]'); if (!b) return;
  switch (b.dataset.act) {
    case 'addSite': {
      const s = { id: uid(), name: `新工地 ${S.sites.length + 1}`, address: '', lat: null, lon: null, order: S.sites.length };
      await DB.put('sites', s); S.sites.push(s); await renderSettings();
      const el = $(`[data-site="${s.id}"] input`); el?.focus(); el?.select(); break;
    }
    case 'delSite': {
      const s = getSite(b.dataset.id);
      const n = (await DB.byIndex('records', 'siteId', s.id)).length;
      if (n) { toast(`「${s.name}」已有 ${n} 筆紀錄，無法刪除（可改名）`, 3000); return; }
      if (!await confirmBox(`確定刪除工地「${s.name}」？`, '刪除', true)) return;
      await DB.del('sites', s.id); S.sites = S.sites.filter(x => x !== s);
      if (S.siteId === s.id) S.siteId = S.sites[0]?.id || '';
      renderSettings(); break;
    }
    case 'locate': {
      const s = getSite(b.dataset.id);
      try {
        toast('定位中…'); const p = await getPos();
        s.lat = +p.coords.latitude.toFixed(4); s.lon = +p.coords.longitude.toFixed(4);
        await DB.put('sites', s); renderSettings(); toast('已更新工地座標');
      } catch { toast('無法取得定位，請確認已允許定位權限'); }
      break;
    }
    case 'backup': await exportBackup(); break;
  }
}

/* ---------- 備份／還原 ---------- */
async function exportBackup() {
  toast('打包備份中…');
  const sites = await DB.all('sites'), records = await DB.all('records'), photos = await DB.all('photos');
  const meta = photos.map(p => { const { data, ...rest } = p; return Object.assign(rest, { file: `photos/${p.id}_${safeName(p.name)}` }); });
  const files = [{ name: 'data.json', data: JSON.stringify({ app: 'mep-daily-inspection', version: APP_VERSION, exportedAt: new Date().toISOString(), settings: S.settings, sites, records, photos: meta }) }];
  photos.forEach((p, i) => files.push({ name: meta[i].file, data: p.data }));
  const blob = await Zip.build(files);
  download(blob, `機電巡查備份_${rocDate(todayStr())}.zip`);
  toast(`已匯出：${records.length} 筆紀錄、${photos.length} 張照片`);
}
async function restoreBackup(file) {
  if (!file) return;
  try {
    const entries = await Zip.read(file);
    if (!entries['data.json']) throw new Error('找不到 data.json');
    const j = JSON.parse(new TextDecoder().decode(entries['data.json']));
    if (j.app !== 'mep-daily-inspection') throw new Error('不是本 APP 的備份檔');
    if (!await confirmBox(`匯入 ${j.records.length} 筆紀錄、${j.photos.length} 張照片？相同工地同一天以備份檔為準。`, '匯入')) return;
    for (const s of j.sites) await DB.put('sites', s);
    for (const r of j.records) {
      const ex = await DB.oneByIndex('records', 'siteDate', [r.siteId, r.date]);
      if (ex && ex.id !== r.id) {
        for (const p of await DB.byIndex('photos', 'recordId', ex.id)) await DB.del('photos', p.id);
        await DB.del('records', ex.id);
      }
      await DB.put('records', r);
    }
    for (const p of j.photos) {
      const bin = entries[p.file]; if (!bin) continue;
      const { file: _f, ...rest } = p;
      await DB.put('photos', Object.assign(rest, { data: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) }));
    }
    if (j.settings) { S.settings = Object.assign(S.settings, j.settings); saveSettings(); }
    await loadSites();
    toast('匯入完成'); renderSettings();
  } catch (err) { toast('匯入失敗：' + err.message, 3500); }
}
function requestPersist() { navigator.storage?.persist?.().catch(() => {}); }

/* ---------- 導覽 ---------- */
const BRAND_SVG = `<svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17" fill="none" stroke="#f07800" stroke-width="4"/><circle cx="20" cy="20" r="9" fill="none" stroke="#d96a00" stroke-width="3"/><circle cx="20" cy="20" r="3.5" fill="#f07800"/></svg>`;
async function navigate(view) {
  if (S.view === 'today') await flush();
  S.view = view;
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === view));
  window.scrollTo(0, 0);
  if (view !== 'report') revokeUrls();
  if (view === 'today') await renderToday();
  else if (view === 'report') await renderReport();
  else if (view === 'history') await renderHistory();
  else if (view === 'settings') await renderSettings();
}
function updateNet() {
  const el = $('#net'); if (!el) return;
  el.className = 'net ' + (navigator.onLine ? 'on' : 'off');
  el.textContent = navigator.onLine ? '連線中' : '離線作業';
}
async function loadLogo() {
  try {
    const res = await fetch('icons/logo.png');
    if (!res.ok) return;
    const data = new Uint8Array(await res.arrayBuffer());
    const bmp = await createImageBitmap(new Blob([data], { type: 'image/png' }));
    S.logo = { data, w: bmp.width, h: bmp.height }; bmp.close();
    $('#brand').innerHTML = `<img class="brand-logo" src="icons/logo.png" alt="東唐建設機構">`;
  } catch { /* 沒有 logo 檔時使用文字標誌 */ }
}

async function init() {
  $('#brand').innerHTML = `${BRAND_SVG}<div class="brand-text"><b>東唐建設機構</b><small>DONG TANG CONSTRUCTION GROUP</small></div>`;
  await loadSites();
  // 預設工地：每個名稱只自動加入一次（使用者刪除後不會再冒出來）
  let seeded = [];
  try { seeded = JSON.parse(localStorage.getItem('seededSites') || '[]'); } catch { /* ignore */ }
  if (!seeded.length && S.sites.length) seeded = DEFAULT_SITES.slice(0, 3); // v1.0.0 已建立的預設工地
  let added = false;
  for (const name of DEFAULT_SITES) {
    if (seeded.includes(name)) continue;
    seeded.push(name);
    if (S.sites.some(s => s.name === name)) continue;
    await DB.put('sites', { id: uid(), name, address: '', lat: null, lon: null, order: S.sites.length + DEFAULT_SITES.indexOf(name) });
    added = true;
  }
  localStorage.setItem('seededSites', JSON.stringify(seeded));
  if (added) await loadSites();
  if (!getSite(S.siteId)) S.siteId = S.sites[0]?.id || '';
  bindView(); bindSettingsInputs();
  document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => navigate(b.dataset.tab)));
  window.addEventListener('online', updateNet); window.addEventListener('offline', updateNet); updateNet();
  document.addEventListener('visibilitychange', () => { if (document.hidden && S.view === 'today') flush(); });
  window.addEventListener('pagehide', () => { if (S.view === 'today') flush(); });
  loadLogo();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  await navigate('today');
}
init();
