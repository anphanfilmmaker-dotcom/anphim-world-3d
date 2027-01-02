/**
 * cockpit-frame.js
 * Strategy-game frame around the campus view (approved sketch 1, cleaned up from An's reference):
 * brand and resource icons on top, an icon dock on the left (home, missions, search,
 * dashboard, settings), small icons on the right for the hovered building and the AI
 * workforce, the place menu bottom-left and the main buildings as tiles bottom-right.
 * Panels open only from their icon.
 * View only. Every value comes from dataConnector; buildings come from the topology.
 */

const HIDE_MONEY_KEY = 'anphim.cockpit.hideMoney';
const MISSIONS_KEY = 'anphim.cockpit.missionsOpen';
const CLEAN_SHOWCASE_KEY = 'anphim.cockpit.cleanShowcase';
const BUILDING_CLICK_KEY = 'anphim.cockpit.buildingClick';

// Top resource icons: KPI field (raw number, formatted text) -> icon, tooltip label and the building a click flies to.
const RESOURCES = [
  {key: 'cashAvailable', text: 'cashAvailableFormatted', label: 'Tiền mặt sẵn có', icon: 'coin', color: '#f5c242', money: true, jump: 'bld:facility:bank'},
  {key: 'receivable', text: 'receivableFormatted', label: 'Khoản thu dự kiến', icon: 'incoming', color: '#5fd68a', money: true, jump: 'bld:facility:bank'},
  {key: 'activeProjectsCount', label: 'Dự án đang chạy', icon: 'crane', color: '#f7941d', jump: 'bld:facility:hq'},
  {key: 'missingDocumentsCount', label: 'Thiếu giấy tờ', icon: 'doc', color: '#7cc4f5', warn: true, jump: 'bld:facility:documents'}
];

/** 348520000 -> "348,5tr", 32400000 -> "32,4tr": ultra-compact Vietnamese currency formatting. */
const compact = n => {
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n ?? '');
  const a = Math.abs(num);
  const f = (v, unit) => v.toLocaleString('vi-VN', {maximumFractionDigits: 1}) + unit;
  if (a >= 1e9) return f(num / 1e9, 'tỷ');
  if (a >= 1e6) return f(num / 1e6, 'tr');
  if (a >= 1e3) return Math.round(num / 1e3).toLocaleString('vi-VN') + 'k';
  return num.toLocaleString('vi-VN') + 'đ';
};

/** Parses formatted VND text like "32.400.000 đ" or raw numbers into compact "32,4tr". */
function compactMoneyValue(val) {
  if (val == null || val === '') return '—';
  if (typeof val === 'number') return compact(val);
  const s = String(val).trim();
  // Already compact?
  if (/^\-?\d+(?:[.,]\d+)?\s*(?:tr|tỷ|k)$/i.test(s)) return s.replace(/\s+/g, '');
  // Parse Vietnamese thousand-dot formatted VND ("32.400.000 đ" -> 32400000)
  const cleaned = s.replace(/\s*(?:đ|vnd|vnđ)\s*$/i, '').replace(/\./g, '').replace(/,/g, '.').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? compact(n) : s;
}

function factIconName(label = '', isMoney = false) {
  const l = String(label || '').toLowerCase();
  if (l.includes('deadline') || l.includes('hạn') || l.includes('lịch')) return 'calendar';
  if (l.includes('đã nhận') || l.includes('khoản thu') || l.includes('thu gần')) return 'incoming';
  if (isMoney || l.includes('ngân sách') || l.includes('tiền') || l.includes('chi gần')) return 'coin';
  if (l.includes('dự án') && !l.includes('giấy')) return 'crane';
  if (l.includes('giấy tờ') || l.includes('hợp đồng')) return 'doc';
  if (l.includes('drive') || l.includes('thư mục')) return 'folder';
  if (l.includes('việc chờ') || l.includes('thiếu') || l.includes('cảnh báo')) return 'alert';
  if (l.includes('agent') || l.includes('ai')) return 'robot';
  if (l.includes('kiểm tra') || l.includes('quét') || l.includes('sao lưu')) return 'clock';
  return 'spark';
}

// Buildings with their own quick-jump button; other facilities go under "Hạ tầng".
const MAIN_JUMPS = ['bld:facility:hq', 'bld:facility:bank', 'bld:facility:documents', 'bld:facility:schedule', 'bld:facility:ai', 'bld:facility:marketing'];
const TILES = {
  'bld:facility:hq': {icon: 'building'},
  'bld:facility:bank': {icon: 'bank'},
  'bld:facility:documents': {icon: 'doc'},
  'bld:facility:schedule': {icon: 'calendar', short: 'Lịch'},
  'bld:facility:ai': {icon: 'robot', short: 'AI Team'},
  'bld:facility:marketing': {icon: 'megaphone'}
};

const PRIORITY = {
  high: {label: 'CAO', tone: 'alert'},
  medium: {label: 'T.BÌNH', tone: 'warn'},
  low: {label: 'THẤP', tone: 'info'}
};

const DATA_SOURCE = {
  api: {label: 'DB: Real-time', title: 'Đang đọc trực tiếp từ database'},
  snapshot: {label: 'DB: Snapshot', title: 'Đang đọc bản chụp dữ liệu live_campus_data.json'},
  offline: {label: 'DB: Chưa có dữ liệu', title: 'Chưa nạp được dữ liệu'}
};

/** "3 ngày", "5 giờ", "12 phút": how long ago, for the data-state chip. */
const ago = ms => {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${Math.max(1, min)} phút`;
  if (min < 48 * 60) return `${Math.round(min / 60)} giờ`;
  return `${Math.round(min / 1440)} ngày`;
};

/**
 * What the HUD says about the data, from dataConnector.getDataStatus(). chip is the warning shown in the
 * top bar (null while the data is fresh, so a normal day shows nothing extra); row is the line in Settings.
 */
function dataState(status, now = Date.now()) {
  const src = DATA_SOURCE[status.source] || DATA_SOURCE.offline;
  const two = n => String(n).padStart(2, '0');
  const at = t => { const d = new Date(t); return t ? `${two(d.getHours())}:${two(d.getMinutes())} ${two(d.getDate())}/${two(d.getMonth() + 1)}` : ''; };
  const exported = status.updatedAt ? new Date(status.updatedAt).toLocaleString('vi-VN') : '';
  const kept = status.hasData ? `Đang giữ số liệu nạp lúc ${at(status.fetchedAt)}.` : 'Chưa có số liệu nào để hiện.';
  const retry = 'Tự thử lại khoảng mỗi 30 giây; bấm để thử ngay.';
  switch (status.state) {
    case 'stale': {
      const age = ago(now - new Date(status.updatedAt).getTime());
      return {tone: 'warn', label: 'DB: Dữ liệu cũ', when: exported,
        chip: {text: `Dữ liệu cũ · ${age}`, title: `Bản dữ liệu xuất lúc ${exported}, cách đây ${age}. Số liệu trên màn hình có thể không còn đúng. ${retry}`}};
    }
    case 'failed':
      return {tone: 'alert', label: 'DB: Mất kết nối', when: `số liệu ${at(status.fetchedAt)}`,
        chip: {text: `Mất kết nối · số liệu lúc ${at(status.fetchedAt)}`, title: `Không nạp lại được dữ liệu (${status.detail}). ${kept} ${retry}`}};
    case 'invalid':
      return {tone: 'alert', label: 'DB: Sai cấu trúc', when: status.hasData ? `số liệu ${at(status.fetchedAt)}` : '',
        chip: {text: status.hasData ? `Dữ liệu mới sai cấu trúc · giữ số liệu lúc ${at(status.fetchedAt)}` : 'Dữ liệu sai cấu trúc · không hiện',
          title: `Dữ liệu vừa nạp không đúng contract nên không được dùng (${status.detail}):\n${status.errors.slice(0, 6).join('\n')}${status.errors.length > 6 ? `\n… và ${status.errors.length - 6} lỗi nữa (xem Console, hoặc chạy npm run check:data)` : ''}\n${kept} ${retry}`}};
    case 'offline':
      return {tone: 'alert', label: 'DB: Mất kết nối', when: '',
        chip: {text: 'Chưa nạp được dữ liệu', title: `Không nạp được dữ liệu${status.detail ? ` (${status.detail})` : ''}. Các bảng đang trống vì chưa có số liệu, không phải vì không có việc. ${retry}`}};
    default:
      return status.sample
        ? {tone: 'info', label: 'DB: Dữ liệu mẫu', when: exported, title: 'Đang đọc dữ liệu mẫu (sample: true trong live_campus_data.json), chưa phải database thật', chip: null}
        : {tone: status.source === 'api' ? 'ok' : 'warn', label: src.label, when: exported, title: src.title, chip: null};
  }
}

const NO_DATA = 'Chưa nạp được dữ liệu nên chưa có gì để hiện.';

const ICONS = {
  coin: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.5c-.6-1-1.7-1.5-3-1.5-1.7 0-3 .9-3 2.2 0 3 6 1.4 6 4.3 0 1.3-1.3 2.2-3 2.2-1.4 0-2.5-.5-3.1-1.5"/>',
  incoming: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
  crane: '<path d="M6 21V4l12 4H6M6 8l-3 3M18 8v5M16 13h4v3h-4zM3 21h9"/>',
  doc: '<path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 6.2A10 10 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3.2 3.9M6.3 7.6A17 17 0 0 0 2 12s3.6 6.5 10 6.5a9.7 9.7 0 0 0 4-.8"/>',
  tools: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L3 18l3 3 6.2-6.2a4 4 0 0 0 5.3-5.3L15 12l-3-3z"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  building: '<path d="M4 21V6l8-3v18M12 9l8 2v10M2 21h20M7.5 9h1M7.5 13h1M7.5 17h1M15.5 14h1M15.5 17.5h1"/>',
  home: '<path d="M3 11l9-7 9 7M5 9.5V20h14V9.5M10 20v-6h4v6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  chart: '<path d="M3 21h18M6 17v-5M11 17V7M16 17v-8M21 17V4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  cube: '<path d="M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5z"/><path d="M3.5 7.25L12 12l8.5-4.75M12 12v9.5"/>',
  bank: '<path d="M12 3l9 5H3zM3 10h18M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  megaphone: '<path d="M3 10v4h3l7 4V6l-7 4zM16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.6 6.6 0 0 0 10.5 10.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  alert: '<path d="M12 3.5 2.5 20h19zM12 10v4.5M12 17.4v.2"/>',
  robot: '<rect x="4.5" y="8" width="15" height="11" rx="3.5"/><path d="M12 8V4.5M9 13v1.5M15 13v1.5M2 12.5v3M22 12.5v3"/><circle cx="12" cy="3.5" r="1"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9.5 9.5 0 0 1 0 14"/>',
  volumeOff: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M22 9l-6 6M16 9l6 6"/>',
  pin: '<path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/>',
  check: '<path d="M5 13l4 4L19 7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  spark: '<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>',
  explorer: '<circle cx="12" cy="7.5" r="3.5"/><path d="M5.5 20.5v-1.2A5.3 5.3 0 0 1 10.8 14h2.4a5.3 5.3 0 0 1 5.3 5.3v1.2"/>'
};

const icon = (name, size = 16) =>
  `<svg class="cf-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

const paneClose = pane => `<button data-pane="${pane}" aria-label="Thu gọn">${icon('close', 13)}</button>`;

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

const CSS = `
#cockpit-frame-root{
  --cf-bg:rgba(16,25,32,.84);
  --cf-glass:linear-gradient(168deg,rgba(31,47,58,.78) 0%,rgba(14,22,29,.88) 100%);
  --cf-glass-hover:linear-gradient(168deg,rgba(40,60,73,.84) 0%,rgba(19,30,39,.92) 100%);
  --cf-bg2:rgba(255,255,255,.075);
  --cf-bg2-hover:rgba(255,255,255,.14);
  --cf-line:rgba(255,255,255,.17);
  --cf-line-hi:rgba(255,255,255,.26);
  --cf-text:#f7fbf9;
  --cf-mute:#b8ccc5;
  --cf-accent:#f7941d;
  --cf-accent-hi:#ffb347;
  --cf-teal:#56d6c7;
  --cf-ok:#62de90;
  --cf-warn:#ffcb47;
  --cf-alert:#ff6f61;
  --cf-info:#82cbff;
  --cf-pad:14px;--cf-top:48px;--cf-side:312px;
  position:fixed;inset:0;z-index:45;pointer-events:none;color:var(--cf-text);
  font:600 12px/1.38 ui-rounded,"SF Pro Rounded","Nunito","Segoe UI",system-ui,sans-serif;
  -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;user-select:none}
#cockpit-frame-root{
*{box-sizing:border-box}
button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;padding:0;text-align:left}
button:disabled,[aria-disabled=true]{cursor:not-allowed;opacity:.42}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{
  outline:2px solid var(--cf-accent-hi);outline-offset:2px;
  box-shadow:0 0 0 4px rgba(247,148,29,.28)!important}
.cf-chip,.cf-panel{
  background:rgba(18,26,32,.93);background-image:var(--cf-glass);
  border:1px solid var(--cf-line);border-radius:18px;
  box-shadow:inset 0 1px 0 var(--cf-line-hi),inset 0 -1px 0 rgba(255,255,255,.05),0 14px 36px rgba(0,0,0,.34),0 2px 8px rgba(0,0,0,.18);
  pointer-events:auto;text-shadow:0 1px 1px rgba(0,0,0,.28)}
.cf-ico{flex:none}
.cf-top{z-index:2;position:absolute;top:var(--cf-pad);left:var(--cf-pad);right:calc(var(--cf-pad) + var(--cf-aside,0px));height:var(--cf-top);display:flex;gap:8px;align-items:center}
.cf-brand{display:flex;align-items:center;gap:10px;height:100%;padding:0 18px 0 6px;border-radius:99px;flex:none}
.cf-brand-mark{width:36px;height:36px;border-radius:50%;background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#192226;display:grid;place-items:center;font-weight:900;font-size:14.5px;letter-spacing:-.5px;box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 3px 10px rgba(247,148,29,.35);text-shadow:none}
.cf-brand b{display:block;font-size:14px;font-weight:900;letter-spacing:.07em;line-height:1.1}
.cf-brand span{display:block;font-size:8.5px;letter-spacing:.42em;color:var(--cf-mute)}
.cf-gap{flex:1}
.cf-data{display:flex;align-items:center;gap:7px;height:34px;padding:0 14px 0 10px;border-radius:99px;min-width:0;font-size:12px;font-weight:800;white-space:nowrap;color:var(--cf-warn);border-color:rgba(255,203,71,.48)}
.cf-data[data-tone=alert]{color:var(--cf-alert);border-color:rgba(255,111,97,.58)}
.cf-data>span{overflow:hidden;text-overflow:ellipsis}
.cf-data[aria-busy=true]{opacity:.6}
.cf-res{display:flex;align-items:center;gap:8px;height:40px;padding:0 15px 0 5px;border-radius:99px;flex:none;transition:transform .16s cubic-bezier(.22,1,.36,1),border-color .16s ease,box-shadow .16s ease}
.cf-res:hover{transform:translateY(-1px);border-color:rgba(255,179,71,.58);box-shadow:inset 0 1px 0 var(--cf-line-hi),0 10px 24px rgba(0,0,0,.32),0 0 0 1px rgba(247,148,29,.18)}
.cf-res-ico{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;color:#172125;background:var(--cf-res-c,var(--cf-accent));box-shadow:inset 0 1px 0 rgba(255,255,255,.4),inset 0 -2px 0 rgba(0,0,0,.18);flex:none;text-shadow:none}
.cf-res strong{font-size:14.5px;font-weight:900;white-space:nowrap;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.cf-res[data-tone=warn] strong{color:var(--cf-warn)}
.cf-dock{position:absolute;z-index:3;left:var(--cf-pad);top:calc(var(--cf-pad) + var(--cf-top) + 12px);display:flex;flex-direction:column;gap:5px;padding:6px;border-radius:20px;transition:opacity .25s ease,transform .35s cubic-bezier(.22,1,.36,1)}
.cf-dock-sep{height:1px;margin:2px 6px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.18),transparent)}
.cf-ib{position:relative;width:42px;height:42px;border-radius:13px;display:grid;place-items:center;color:var(--cf-text);background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.06);text-align:center;text-decoration:none;transition:background .15s ease,color .15s ease,border-color .15s ease,transform .15s ease,box-shadow .15s ease}
.cf-ib:hover:not([aria-disabled=true]){background:rgba(255,255,255,.15);border-color:rgba(255,255,255,.20);transform:translateY(-1px)}
.cf-ib[aria-pressed=true],.cf-menu.cf-open>.cf-ib{background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#172125;border-color:rgba(255,255,255,.35);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 6px 18px rgba(247,148,29,.36);text-shadow:none}
.cf-ib[aria-disabled=true]{opacity:.38;cursor:not-allowed}
.cf-ib .cf-badge{position:absolute;top:-5px;right:-5px}
.cf-dock .cf-menu-list{bottom:auto;top:0;left:calc(100% + 14px);right:auto}
.cf-pop-search{width:360px;max-width:calc(100vw - 88px)}
.cf-search{display:flex;align-items:center;gap:8px;padding:6px 8px;color:var(--cf-mute)}
.cf-search input{flex:1;min-width:0;background:none;border:0;outline:0;color:var(--cf-text);font:inherit;font-size:13px;user-select:text;border-radius:8px;padding:2px 4px}
.cf-search input::placeholder{color:var(--cf-mute)}
.cf-pop-search .cf-results{position:static;min-width:0;max-height:320px;padding:4px 0 0;border:0;border-top:1px solid var(--cf-line);border-radius:0;background:none;background-image:none;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}
.cf-pop-search .cf-results:empty{display:none}
.cf-set{width:636px;max-width:min(646px,calc(100vw - 90px))!important;padding:13px 15px 12px!important;border-radius:24px!important;background:#fffaf0!important;background-image:linear-gradient(180deg,#fffdf7 0%,#faf1de 100%)!important;border:3px solid #fffdf8!important;box-shadow:inset 0 0 0 2px #e8d7b7,0 20px 48px rgba(42,27,10,.36),0 4px 12px rgba(42,27,10,.18)!important;color:#78552e!important;text-shadow:none!important;scrollbar-width:thin;scrollbar-color:#d8c19a transparent}
.cf-set.cf-set-single{width:326px;max-width:min(334px,calc(100vw - 88px))!important}
.cf-set-cols{display:grid;grid-template-columns:1fr 1.07fr;gap:11px;align-items:start}
.cf-set.cf-set-single .cf-set-cols{grid-template-columns:1fr}
.cf-set-col{display:flex;flex-direction:column;gap:9px;min-width:0}
.cf-set-head{position:relative;display:flex;align-items:center;justify-content:center;min-height:32px;padding:0 36px 9px;margin-bottom:10px;border-bottom:2px dashed #dbc59e}
.cf-set .cf-set-title{font-size:21px!important;font-weight:900!important;letter-spacing:.01em;color:#866037!important;text-shadow:0 1.5px 0 #fff;line-height:1.15}
.cf-menu-list button.cf-set-close{position:absolute;top:-2px;right:0;width:30px!important;min-width:30px!important;height:30px!important;border-radius:50%!important;display:flex!important;align-items:center!important;justify-content:center!important;padding:0!important;gap:0!important;background:linear-gradient(180deg,#ff6161 0%,#e6292f 65%,#bd161b 100%)!important;border:2px solid #9d1216!important;box-shadow:inset 0 2px 0 rgba(255,255,255,.45),0 3px 6px rgba(130,18,22,.32);color:#fff!important;transition:transform .14s cubic-bezier(.22,1,.36,1),filter .14s ease}
.cf-menu-list button.cf-set-close::before{content:"";position:absolute;top:3px;left:5px;width:9px;height:5px;border-radius:99px;background:rgba(255,255,255,.48);transform:rotate(-26deg);pointer-events:none}
.cf-menu-list button.cf-set-close:hover{transform:scale(1.07);filter:brightness(1.06);background:linear-gradient(180deg,#ff6161 0%,#e6292f 65%,#bd161b 100%)!important}
.cf-menu-list button.cf-set-close:active{transform:scale(.95)}
.cf-set-box{background:#f4ead6;border:1.5px solid #e6d5b5;border-radius:16px;padding:6px 10px;box-shadow:inset 0 2px 5px rgba(128,94,48,.07);margin-bottom:0}
.cf-set .cf-row-btn{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:5px 4px;border-radius:10px;font-size:12.5px;font-weight:800;color:#78552e!important;text-decoration:none;transition:background .14s ease}
.cf-set button.cf-row-btn:hover{background:rgba(138,99,56,.08)}
.cf-set .cf-set-lbl{display:flex;align-items:center;gap:8px;min-width:0;color:#78552e!important;font-size:12.5px!important;font-weight:800!important}
.cf-set .cf-set-lbl span{color:#78552e!important;font-size:12.5px!important;font-weight:800!important}
.cf-set .cf-set-lbl .cf-ico{color:#9a7142;stroke-width:2.3}
.cf-set .cf-pill{position:relative;flex:none;width:58px;height:26px;border-radius:99px;background:#977348;border:1.5px solid #7d5d38;box-shadow:inset 0 2px 4px rgba(56,37,16,.28);display:flex;align-items:center;justify-content:space-between;padding:0 7px;transition:background .18s ease,border-color .18s ease}
.cf-set .cf-pill b{font-size:9.5px;font-weight:900;letter-spacing:.02em;text-transform:lowercase;line-height:1;z-index:1;pointer-events:none}
.cf-set .cf-pill .p-off{color:#7b5832}
.cf-set .cf-pill .p-on{color:#fff4de}
.cf-set .cf-pill i{position:absolute;top:2px;left:2px;width:28px;height:19px;border-radius:99px;background:linear-gradient(180deg,#fffdf8 0%,#f0e2c6 100%);box-shadow:0 1.5px 3px rgba(62,40,15,.32),inset 0 1px 0 #fff;transition:transform .18s cubic-bezier(.22,1.2,.36,1)}
.cf-set .cf-row-btn[aria-pressed=true] .cf-pill{background:linear-gradient(180deg,#7ed33c 0%,#53ad22 100%);border-color:#3f8a16}
.cf-set .cf-row-btn[aria-pressed=true] .cf-pill i{transform:translateX(23px)}
.cf-set .cf-row-btn[aria-pressed=true] .cf-pill .p-off{color:#f0ffe0}
.cf-set .cf-row-btn[aria-pressed=true] .cf-pill .p-on{color:#356912}
.cf-candy-stack{display:flex;flex-direction:column;gap:7px;margin-top:0}
.cf-menu-list button.cf-candy{position:relative;display:flex!important;align-items:center;justify-content:center!important;gap:7px;width:100%!important;height:36px;padding:0 12px!important;border-radius:12px!important;font-size:12.5px!important;font-weight:900!important;color:#fff!important;letter-spacing:.01em;text-shadow:0 1.5px 0 rgba(0,0,0,.28)!important;transition:transform .14s cubic-bezier(.22,1,.36,1),filter .14s ease!important}
.cf-menu-list button.cf-candy span{color:#fff!important;font-size:12.5px!important;font-weight:900!important}
.cf-menu-list button.cf-candy .cf-candy-sub{font-size:10px!important;font-weight:800!important;padding:1px 7px;border-radius:99px;background:rgba(0,0,0,.2);color:#fff!important}
.cf-menu-list button.cf-candy::before{content:"";position:absolute;top:3px;left:8px;width:22px;height:7px;border-radius:99px;background:rgba(255,255,255,.38);pointer-events:none}
.cf-menu-list button.cf-candy:hover{transform:translateY(-1px);filter:brightness(1.05)}
.cf-menu-list button.cf-candy:active{transform:translateY(1px)}
.cf-candy-orange{background:linear-gradient(180deg,#ffb82e 0%,#f08c0e 58%,#d56d02 100%)!important;border:2px solid #b55900!important;box-shadow:inset 0 2px 0 rgba(255,255,255,.38),inset 0 -3px 0 rgba(128,58,0,.28),0 4px 10px rgba(213,109,2,.28)}
.cf-candy-blue{background:linear-gradient(180deg,#3ab8ff 0%,#1085e8 60%,#0a68c4 100%)!important;border:2px solid #0753a0!important;box-shadow:inset 0 2px 0 rgba(255,255,255,.36),inset 0 -3px 0 rgba(4,48,104,.28),0 4px 10px rgba(16,133,232,.26)}
.cf-candy-green{background:linear-gradient(180deg,#8be02c 0%,#5ac418 60%,#429e0b 100%)!important;border:2px solid #337e07!important;box-shadow:inset 0 2px 0 rgba(255,255,255,.38),inset 0 -3px 0 rgba(30,84,4,.28),0 4px 10px rgba(90,196,24,.26)}
.cf-set-foot{display:flex;align-items:center;gap:7px;margin-top:2px;padding:2px 6px 0;font-size:10.5px;font-weight:700;color:#8e6d44!important}
.cf-set-foot span{color:#8e6d44!important;font-size:10.5px!important;font-weight:800!important}
.cf-set-foot em{margin-left:auto;font-style:normal;font-variant-numeric:tabular-nums;color:#a8875d}
.cf-results{z-index:3;position:absolute;top:calc(100% + 8px);left:0;right:0;min-width:300px;max-height:320px;overflow:auto;padding:6px}
.cf-results button{display:block;width:100%;padding:8px 10px;border-radius:10px;transition:background .14s ease}
.cf-results button:hover{background:var(--cf-bg2-hover)}
.cf-results b{display:block;color:var(--cf-text);font-size:12.5px}
.cf-results span{display:block;font-size:11px;color:var(--cf-mute)}
.cf-results em{font-style:normal;color:var(--cf-teal)}
.cf-empty{padding:9px 10px;color:var(--cf-mute);font-size:11.5px;line-height:1.45}
.cf-btn{display:flex;align-items:center;gap:7px;padding:0 14px;white-space:nowrap;font-weight:800;font-size:12px;text-decoration:none;color:var(--cf-text);transition:transform .15s ease,background .15s ease,border-color .15s ease,box-shadow .15s ease}
.cf-btn:hover:not(:disabled):not([aria-disabled=true]){transform:translateY(-1px);background-image:var(--cf-glass-hover);border-color:rgba(255,255,255,.26)}
.cf-btn[aria-pressed=true]{background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#172125;border-color:rgba(255,255,255,.35);text-shadow:none}
.cf-btn[aria-pressed=true]:hover:not(:disabled):not([aria-disabled=true]){filter:brightness(1.06)}
.cf-btn[aria-disabled=true]{opacity:.45;cursor:not-allowed}
.cf-dot{width:8px;height:8px;border-radius:50%;background:var(--cf-mute);flex:none}
[data-tone=ok]>.cf-dot,.cf-dot[data-tone=ok]{background:var(--cf-ok);box-shadow:0 0 0 3px rgba(98,222,144,.22)}
[data-tone=warn]>.cf-dot,.cf-dot[data-tone=warn]{background:var(--cf-warn);box-shadow:0 0 0 3px rgba(255,203,71,.18)}
[data-tone=alert]>.cf-dot,.cf-dot[data-tone=alert]{background:var(--cf-alert);box-shadow:0 0 0 3px rgba(255,111,97,.22)}
[data-tone=info]>.cf-dot,.cf-dot[data-tone=info]{background:var(--cf-info)}
.cf-side{position:absolute;top:calc(var(--cf-pad) + var(--cf-top) + 12px);width:var(--cf-side);max-height:calc(100vh - var(--cf-top) - var(--cf-bh,72px) - 58px);display:flex;flex-direction:column;gap:10px;transition:transform .32s cubic-bezier(.22,1,.36,1),opacity .22s ease}
.cf-left{left:calc(var(--cf-pad) + 68px)}
.cf-left:not(.cf-open){opacity:0;transform:translateX(-12px);pointer-events:none}
.cf-left:not(.cf-open) *{pointer-events:none}
.cf-right{right:calc(var(--cf-pad) + var(--cf-aside,0px));width:auto;flex-direction:row;align-items:flex-start}
.cf-panes{display:flex;flex-direction:column;gap:10px;min-height:0;max-height:calc(100vh - var(--cf-top) - var(--cf-bh,72px) - 58px)}
.cf-right .cf-panel{width:var(--cf-side)}
.cf-right [data-slot=building]{flex:none}
.cf-right .cf-panel:not(.cf-open){display:none}
.cf-rail{display:flex;flex-direction:column;gap:5px;padding:6px;border-radius:20px;flex:none}
.cf-panel{padding:13px;min-height:0;display:flex;flex-direction:column}
.cf-panel.cf-grow{flex:0 1 auto;overflow:hidden}
.cf-scroll{overflow-y:auto;min-height:0;margin-right:-6px;padding-right:6px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.22) transparent}
.cf-h{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10.5px;font-weight:900;letter-spacing:.15em;text-transform:uppercase;color:var(--cf-teal);margin-bottom:9px;padding-bottom:7px;border-bottom:1px solid rgba(255,255,255,.09)}
.cf-h small{font-size:10.5px;letter-spacing:0;text-transform:none;color:var(--cf-mute);font-weight:700}
.cf-h button{color:var(--cf-mute);display:grid;place-items:center;width:24px;height:24px;border-radius:8px;transition:background .15s ease,color .15s ease}
.cf-h button:hover{background:var(--cf-bg2-hover);color:var(--cf-text)}
.cf-sub{margin:12px 0 6px;font-size:10px;font-weight:900;letter-spacing:.15em;text-transform:uppercase;color:var(--cf-mute)}
.cf-mission{display:block;width:100%;padding:9px 11px;margin-bottom:7px;border-radius:13px;background:var(--cf-bg2);border:1px solid rgba(255,255,255,.11);box-shadow:inset 0 1px 0 rgba(255,255,255,.08);transition:transform .15s ease,border-color .15s ease,background .15s ease}
.cf-mission:hover:not(:disabled){transform:translateX(2px);background:var(--cf-bg2-hover);border-color:rgba(255,179,71,.62)}
.cf-mission[data-tone=alert]{border-left:3px solid var(--cf-alert)}
.cf-mission[data-tone=warn]{border-left:3px solid var(--cf-warn)}
.cf-mission[data-tone=info]{border-left:3px solid var(--cf-info)}
.cf-row{display:flex;align-items:center;gap:6px;min-width:0}
.cf-row .cf-fill{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-tag{font-size:9.5px;font-weight:900;padding:2px 7px;border-radius:99px;border:1px solid currentColor;background:rgba(255,255,255,.05);white-space:nowrap;letter-spacing:.04em}
.cf-tag[data-tone=alert]{color:var(--cf-alert);background:rgba(255,111,97,.12)}
.cf-tag[data-tone=warn]{color:var(--cf-warn);background:rgba(255,203,71,.12)}
.cf-tag[data-tone=ok]{color:var(--cf-ok);background:rgba(98,222,144,.12)}
.cf-tag[data-tone=info]{color:var(--cf-info);background:rgba(130,203,255,.12)}
.cf-tag[data-tone=done]{color:var(--cf-teal);background:rgba(86,214,199,.12)}
.cf-tag[data-tone=idle]{color:var(--cf-mute)}
.cf-proj{color:var(--cf-teal);font-size:11px}
.cf-time{color:var(--cf-mute);font-size:10.5px;white-space:nowrap;font-variant-numeric:tabular-nums}
.cf-title{display:block;margin:5px 0 4px;font-size:12.5px;font-weight:700;line-height:1.35;white-space:normal}
.cf-go{display:block;font-size:11px;font-weight:800;color:var(--cf-accent-hi)}
.cf-done{padding:6px 10px;border-radius:10px;border:1px dashed var(--cf-line);color:var(--cf-mute);text-decoration:line-through;font-size:11.5px;margin-bottom:5px}
.cf-note{display:flex;gap:8px;align-items:flex-start;width:100%;padding:6px 7px;border-radius:10px;font-size:11.5px;color:#dbe6e2;font-weight:600;transition:background .14s ease}
.cf-note .cf-dot{margin-top:4px}
button.cf-note:hover{background:var(--cf-bg2-hover)}
.cf-card{border-radius:14px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 1px 0 rgba(255,255,255,.10);padding:12px}
.cf-card h3{margin:0;font-size:15px;font-weight:900;line-height:1.22}
.cf-card-sub{color:var(--cf-mute);font-size:11px;margin-top:3px}
.cf-bar{height:6px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden;margin-top:8px}
.cf-bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,var(--cf-accent),var(--cf-accent-hi));transition:width .45s cubic-bezier(.22,1,.36,1)}
.cf-bar[data-tone=ok] i{background:linear-gradient(90deg,#48c978,var(--cf-ok))}
.cf-facts{margin:9px 0 0;padding:0;list-style:none}
.cf-facts li{display:flex;justify-content:space-between;gap:10px;padding:4px 0;font-size:11.5px;border-top:1px solid rgba(255,255,255,.08)}
.cf-facts span{color:var(--cf-mute);min-width:0;overflow:hidden;text-overflow:ellipsis}
.cf-facts b{font-weight:800;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.cf-next{margin-top:8px;font-size:11.5px;color:#dce7e3}
.cf-next b{color:var(--cf-mute);font-weight:700}
.cf-actions{display:flex;gap:7px;margin-top:11px;flex-wrap:wrap}
.cf-actions .cf-btn{height:32px;border-radius:10px;background:rgba(255,255,255,.09);border:1px solid var(--cf-line);font-size:11.5px}
.cf-actions .cf-btn[aria-disabled=true]{height:auto;min-height:32px;padding:5px 11px;white-space:normal;flex-wrap:wrap;row-gap:3px;line-height:1.25}
.cf-unlinked{padding:1px 6px;border-radius:99px;border:1px solid var(--cf-line);font-size:9.5px;font-weight:800;color:var(--cf-mute);white-space:nowrap}
.cf-actions .cf-primary{background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#172125;border-color:rgba(255,255,255,.35);box-shadow:inset 0 1px 0 rgba(255,255,255,.42),0 4px 14px rgba(247,148,29,.28);text-shadow:none}
.cf-actions .cf-primary:hover:not(:disabled):not([aria-disabled=true]){filter:brightness(1.06)}
.cf-agent{padding:7px 0;border-top:1px solid rgba(255,255,255,.08)}
.cf-agent:first-child{border-top:0;padding-top:0}
.cf-agent b{font-size:12.5px;font-weight:800}
.cf-agent p{margin:2px 0 0;font-size:11px;color:var(--cf-mute)}
.cf-agent .cf-bar{height:4px;margin-top:6px}
.cf-place{position:absolute;z-index:4;left:var(--cf-pad);bottom:var(--cf-pad);display:flex;gap:8px;align-items:flex-end;transition:opacity .25s ease}
.cf-place .cf-btn{height:48px;border-radius:99px;padding:0 16px 0 13px;gap:9px;font-size:12.5px;letter-spacing:.08em;text-transform:uppercase}
.cf-place .cf-lbl{max-width:220px;overflow:hidden;text-overflow:ellipsis}
.cf-place .cf-menu-list{left:0;right:auto}
.cf-tiles{position:absolute;z-index:4;right:calc(var(--cf-pad) + var(--cf-aside,0px));bottom:var(--cf-pad);display:flex;gap:6px;padding:6px;border-radius:20px;transition:opacity .25s ease}
.cf-tile{position:relative;width:70px;height:56px;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.10);box-shadow:inset 0 1px 0 rgba(255,255,255,.12);font-size:9px;font-weight:900;letter-spacing:.05em;text-transform:uppercase;color:var(--cf-text);text-decoration:none;text-align:center;transition:transform .16s cubic-bezier(.22,1,.36,1),background .15s ease,border-color .15s ease,box-shadow .16s ease}
.cf-tile:hover:not([aria-disabled=true]){transform:translateY(-2px);background:rgba(255,255,255,.15);border-color:rgba(255,255,255,.26);box-shadow:inset 0 1px 0 rgba(255,255,255,.24),0 8px 18px rgba(0,0,0,.24)}
.cf-tile[aria-pressed=true],.cf-menu.cf-open>.cf-tile{background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#172125;border-color:rgba(255,255,255,.38);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 6px 18px rgba(247,148,29,.35);text-shadow:none}
.cf-tile[aria-disabled=true]{opacity:.38;cursor:not-allowed}
.cf-tile>span{max-width:66px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-tile .cf-badge{position:absolute;top:-5px;right:-5px}
.cf-badge{min-width:18px;height:18px;padding:0 5px;border-radius:99px;background:var(--cf-alert);color:#fff;font-size:10px;font-weight:900;display:inline-grid;place-items:center;box-shadow:0 0 0 2px rgba(15,24,31,.9),0 2px 6px rgba(255,111,97,.45);text-shadow:none}
.cf-menu{position:relative}
.cf-menu-list{position:absolute;bottom:calc(100% + 12px);right:0;min-width:236px;max-width:min(320px,calc(100vw - 28px));max-height:min(62vh,560px);overflow-y:auto;padding:7px;display:none}
.cf-menu-list small{display:block;padding:8px 10px 3px;color:var(--cf-teal);font-size:9.5px;font-weight:900;letter-spacing:.12em;text-transform:uppercase}
.cf-menu.cf-open .cf-menu-list{display:block}
.cf-menu-list button{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:7px 10px;border-radius:10px;font-size:12px;font-weight:700;transition:background .14s ease}
.cf-menu-list button:hover{background:var(--cf-bg2-hover)}
.cf-menu-list span{color:var(--cf-mute);font-size:10.5px;white-space:nowrap;font-variant-numeric:tabular-nums}
/* World-Anchored 2D Flat-Vector Editorial Building Hover Card (matches AN PHIM 2D car speech bubbles!) */
.cf-anchor{position:fixed;z-index:46;pointer-events:none;min-width:214px;max-width:min(286px,calc(100vw - 32px));opacity:0;transform:translate3d(0,8px,0) scale(.92);transition:opacity .15s ease,transform .2s cubic-bezier(.22,1.32,.36,1);will-change:left,top,opacity,transform;--cf2d-accent:#1F6E65}
.cf-anchor.cf-show{opacity:1;transform:translate3d(0,0,0) scale(1)}
.cf-anchor[data-tone=ok],.cf-anchor[data-tone=done]{--cf2d-accent:#1F6E65}
.cf-anchor[data-tone=warn]{--cf2d-accent:#E0911E}
.cf-anchor[data-tone=alert]{--cf2d-accent:#D95338}
.cf-anchor[data-tone=info]{--cf2d-accent:#D96B27}
.cf-anchor[data-tone=idle]{--cf2d-accent:#4B5E6F}
.cf-anchor-offset{position:absolute;inset:0;transform:translate(5px,5px);border-radius:15px;background:var(--cf2d-accent);border:2.2px solid #18222D;z-index:0}
.cf-anchor-body{position:relative;z-index:1;padding:10px 13px 10px;border-radius:15px;background:#FAF6EE;border:2.4px solid #18222D;color:#18222D}
.cf-anchor-tail{position:absolute;left:var(--cf-arrow,50%);bottom:-13px;transform:translateX(-50%);width:26px;height:16px;z-index:2;overflow:visible}
.cf-anchor[data-flip=below] .cf-anchor-tail{bottom:auto;top:-13px;transform:translateX(-50%) scaleY(-1)}
.cf-anchor-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.cf-anchor-head b{font-size:13px;font-weight:900;color:#18222D;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-anchor-pill{flex:none;display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border-radius:7px;background:var(--cf2d-accent);color:#FAF6EE;border:1.6px solid #18222D;font-size:9.5px;font-weight:900;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap}
.cf-anchor-pill .cf-ico{width:11px;height:11px;stroke-width:2.6}
.cf-anchor-sub{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;font-weight:700;color:#475569;margin-top:4px}
.cf-anchor-sub-l{display:inline-flex;align-items:center;gap:4px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-anchor-sub-l .cf-ico{width:12px;height:12px;color:var(--cf2d-accent);flex:none}
.cf-anchor-pct{flex:none;font-size:10.5px;font-weight:900;color:#18222D;font-variant-numeric:tabular-nums}
.cf-anchor-bar{height:7px;border-radius:99px;background:#E8DFCE;border:1.6px solid #18222D;overflow:hidden;margin-top:6px}
.cf-anchor-bar i{display:block;height:100%;background:var(--cf2d-accent);border-radius:99px}
.cf-anchor-facts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;padding-top:7px;border-top:1.5px dashed rgba(24,34,45,.2)}
.cf-anchor-fact{display:inline-flex;align-items:center;gap:4px;padding:2.5px 7px;border-radius:8px;background:#EFE8D8;border:1.5px solid #18222D;font-size:11px;font-weight:800;color:#18222D;font-variant-numeric:tabular-nums;max-width:100%}
.cf-anchor-fact .cf-ico{width:12px;height:12px;color:var(--cf2d-accent);flex:none;stroke-width:2.3}
.cf-anchor-fact span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-anchor-cta{margin-top:7px;font-size:10.5px;font-weight:800;color:#C95516;display:inline-flex;align-items:center;gap:4px}
.cf-anchor-cta.is-locked{color:#64748b}
.cf-anchor-cta .cf-ico{width:12px;height:12px;stroke-width:2.5}
/* Spatial Glass Modal for adding a new project on a NEW lot */
.cf-modal-bg{position:fixed;inset:0;z-index:60;display:none;place-items:center;padding:16px;background:rgba(7,12,16,.56);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);pointer-events:auto}
.cf-modal-bg.cf-open{display:grid}
.cf-modal{width:min(420px,calc(100vw - 28px));padding:18px 20px;border-radius:20px}
.cf-modal h3{margin:0;font-size:16px;font-weight:900;letter-spacing:.01em}
.cf-modal-sub{margin:3px 0 14px;font-size:11.5px;color:var(--cf-mute)}
.cf-field{margin-bottom:11px}
.cf-field label{display:block;margin-bottom:5px;font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--cf-teal)}
.cf-field input,.cf-field select{width:100%;height:38px;padding:0 12px;border-radius:11px;background:rgba(255,255,255,.08);border:1px solid var(--cf-line);color:var(--cf-text);font:inherit;font-size:13px;user-select:text}
.cf-field select option{color:#111}
.cf-modal-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cf-modal-error{margin:0;color:#ffb3a6;font-size:12px}
.cf-modal-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.cf-modal-foot .cf-btn{height:38px;padding:0 16px;border-radius:12px;background:rgba(255,255,255,.09);border:1px solid var(--cf-line)}
.cf-modal-foot .cf-primary{background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#172125;border-color:rgba(255,255,255,.35);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 6px 18px rgba(247,148,29,.34);text-shadow:none}
.cf-modal button:disabled{opacity:.6;cursor:wait}
/* Clean Showcase Mode (toggled in Settings): hides technical Load, FPS & Walk-hint pills for clean demos/recordings */
body.cf-clean-showcase #ap-debug-pill-dock,
body.cf-clean-showcase #ap-load-timer-wrap,
body.cf-clean-showcase #ap-perf-hud-wrap,
body.cf-clean-showcase #ap-walk-hint{display:none!important}
/* Construction progress pill (top-center during 3D build assembly) */
.cf-build-toast{position:fixed;z-index:52;top:14px;left:50%;transform:translate3d(-50%,-10px,0) scale(.96);min-width:290px;max-width:min(420px,calc(100vw - 32px));padding:10px 14px;border-radius:16px;pointer-events:none;opacity:0;transition:opacity .2s ease,transform .24s cubic-bezier(.22,1,.36,1)}
.cf-build-toast.cf-show{opacity:1;transform:translate3d(-50%,0,0) scale(1)}
.cf-build-row{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px}
.cf-build-row b{font-weight:900;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-build-pct{font-size:11px;font-weight:900;font-variant-numeric:tabular-nums;color:var(--cf-accent-hi)}
.cf-build-toast[data-tone=ok] .cf-build-pct{color:var(--cf-ok)}
.cf-build-stage{margin-top:2px;font-size:10.5px;color:var(--cf-mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-build-toast .cf-bar{margin-top:6px;height:5px}
&.cf-inside .cf-right,&.cf-building .cf-side,&.cf-building .cf-dock,&.cf-building .cf-place,&.cf-building .cf-tiles,&.cf-building .cf-anchor,&.bp-open>.cf-dock{opacity:0;pointer-events:none}
&.cf-inside .cf-right,&.cf-building .cf-right{transform:translateX(24px)}
&.cf-building .cf-left,&.cf-building .cf-dock,&.bp-open>.cf-dock{transform:translateX(-24px)}
&.cf-inside .cf-right *,&.cf-building .cf-side *,&.cf-building .cf-dock *,&.cf-building .cf-place *,&.cf-building .cf-tiles *,&.bp-open>.cf-dock *{pointer-events:none}
/* Open menus and modals lift the frame above the Hollywood character picker (#ap-lobby, z-index 60). */
&:has(.cf-menu.cf-open,.cf-modal-bg.cf-open){z-index:61}
@media (max-width:1280px){--cf-side:276px}
@media (max-width:1100px){.cf-brand>div:last-child{display:none}.cf-brand{padding:0 5px}.cf-res{padding-right:11px;height:36px}.cf-res strong{font-size:13px}}
@media (max-width:900px){.cf-tile{width:46px;height:46px}.cf-tile>span{display:none}.cf-place .cf-lbl{max-width:110px}}
@media (max-width:768px){
  --cf-pad:10px;--cf-top:40px;
  .cf-top{
    top:calc(var(--cf-pad) + env(safe-area-inset-top,0px));
    left:var(--cf-pad);right:var(--cf-pad);
    gap:5px;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;
  }
  .cf-top::-webkit-scrollbar{display:none}
  .cf-brand{padding:0 3px;height:38px}
  .cf-brand-mark{width:32px;height:32px;font-size:13px}
  .cf-gap{min-width:4px}
  .cf-res{height:34px;padding:0 9px 0 4px;gap:5px;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
  .cf-res-ico{width:24px;height:24px}
  .cf-res-ico .cf-ico{width:13px;height:13px}
  .cf-res strong{font-size:12px}
  .cf-data{height:30px;padding:0 9px 0 7px;font-size:10.5px}

  /* Slim frosted glass side rails tucked cleanly below the camera bar */
  .cf-dock{
    top:calc(env(safe-area-inset-top,0px) + 100px);
    left:var(--cf-pad);padding:4px;gap:4px;border-radius:16px;
    backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
  }
  .cf-right{
    top:calc(env(safe-area-inset-top,0px) + 100px);
    right:var(--cf-pad);
  }
  .cf-rail{padding:4px;gap:4px;border-radius:16px;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
  .cf-ib{width:38px;height:38px;border-radius:11px}
  .cf-ib .cf-ico{width:17px;height:17px}

  /* Bottom-sheet drawers for Left/Right panels & popout menus (keeps upper 3D campus open!) */
  .cf-side.cf-left{
    position:fixed;top:auto;left:10px;right:10px;width:auto;
    bottom:calc(env(safe-area-inset-bottom,0px) + 124px);
    max-height:48dvh;z-index:92;
    transform:translateY(16px);
  }
  .cf-side.cf-left.cf-open{transform:translateY(0)}
  .cf-right .cf-panes{
    position:fixed;top:auto;left:10px;right:10px;width:auto;
    bottom:calc(env(safe-area-inset-bottom,0px) + 124px);
    max-height:48dvh;z-index:92;
  }
  .cf-right .cf-panel{width:100%}
  .cf-dock .cf-menu-list{
    position:fixed;top:auto;left:10px;right:10px;
    bottom:calc(env(safe-area-inset-bottom,0px) + 124px);
    min-width:0;max-width:none;width:auto;max-height:54dvh;z-index:94;
  }
  .cf-set-cols{grid-template-columns:1fr!important}
  .cf-pop-search{width:auto;max-width:none}
  .cf-place .cf-menu-list{
    position:fixed;left:10px;right:10px;
    bottom:calc(env(safe-area-inset-bottom,0px) + 124px);
    min-width:0;max-width:none;width:auto;max-height:52dvh;
  }

  /* Unified 2-Row Collision-Free Mobile Bottom Navigation */
  .cf-place{
    left:10px;right:10px;
    bottom:calc(var(--cf-pad) + env(safe-area-inset-bottom,0px) + 64px);
    justify-content:center;gap:6px;
  }
  .cf-place .cf-btn{height:40px;padding:0 13px 0 11px;font-size:11.5px;gap:6px;letter-spacing:.05em}
  .cf-place .cf-lbl{display:inline;max-width:116px}
  .cf-tiles{
    left:10px;right:10px;
    bottom:calc(var(--cf-pad) + env(safe-area-inset-bottom,0px));
    padding:5px;gap:5px;border-radius:16px;
    justify-content:flex-start;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;
    backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  }
  .cf-tiles::-webkit-scrollbar{display:none}
  .cf-tile{width:62px;height:46px;flex:none;border-radius:12px;gap:2px}
  .cf-tile>span{display:block;font-size:7.5px;max-width:58px}
  .cf-tile .cf-ico{width:16px;height:16px}

  /* World-anchored hover card compact on mobile */
  .cf-anchor{min-width:188px;max-width:calc(100vw - 24px)}
}
}

/* Builder tools (old top nav) only show in "Công cụ" mode; Graphics TSL v3 dock now lives inside Settings (⚙️). */
body.cf-frame:not(.cf-tools) #clean-top-nav{display:none!important}
body.cf-frame.cf-tools #clean-top-nav{top:80px!important}
/* Cozy 2D Game Graphics Sliders & Toggles embedded inside Settings (⚙️) 2-panel card */
#cockpit-frame-root .cf-set .cf-time-slot,
#cockpit-frame-root .cf-set .cf-gfx-slot{margin-bottom:0}
#cockpit-frame-root .cf-set .ap2d-panel{display:block!important;width:100%!important;padding:8px 10px 9px!important;border-radius:16px!important;background:#f4ead6!important;border:1.5px solid #e6d5b5!important;box-shadow:inset 0 2px 5px rgba(128,94,48,.07)!important;color:#78552e!important;font-size:11.5px;user-select:none}
#cockpit-frame-root .cf-set .ap2d-sec-head{display:flex;align-items:center;justify-content:space-between;font-weight:900;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:#9d6f3b!important;margin-bottom:6px;padding-bottom:4px;border-bottom:1.5px dashed #dec8a2}
#cockpit-frame-root .cf-set .ap2d-sec-head span{color:#9d6f3b!important;font-size:11px!important;font-weight:900!important}
#cockpit-frame-root .cf-set .ap2d-trow{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 2px 6px}
#cockpit-frame-root .cf-set .ap2d-tlabel{display:flex;align-items:center;gap:6px;font-weight:800!important;font-size:12px!important;color:#78552e!important}
#cockpit-frame-root .cf-set .ap2d-tlabel i,#cockpit-frame-root .cf-set .ap2d-slabel i{font-style:normal;font-size:13px}
#cockpit-frame-root .cf-set .ap2d-pill{position:relative;display:inline-block;cursor:pointer;flex:none}
#cockpit-frame-root .cf-set .ap2d-pill input{position:absolute;opacity:0;width:0;height:0}
#cockpit-frame-root .cf-set .ap2d-pill-ui{position:relative;width:58px;height:25px;border-radius:99px;background:#977348;border:1.5px solid #7d5d38;box-shadow:inset 0 2px 4px rgba(56,37,16,.28);display:flex;align-items:center;justify-content:space-between;padding:0 7px;transition:background .18s ease,border-color .18s ease}
#cockpit-frame-root .cf-set .ap2d-pill-ui b{font-size:9.5px;font-weight:900;z-index:1;line-height:1}
#cockpit-frame-root .cf-set .ap2d-pill-ui .p-off{color:#7b5832}
#cockpit-frame-root .cf-set .ap2d-pill-ui .p-on{color:#fff4de}
#cockpit-frame-root .cf-set .ap2d-pill-ui .p-knob{position:absolute;top:2px;left:2px;width:28px;height:18px;border-radius:99px;background:linear-gradient(180deg,#fffdf8 0%,#f0e2c6 100%);box-shadow:0 1.5px 3px rgba(62,40,15,.32),inset 0 1px 0 #fff;transition:transform .18s cubic-bezier(.22,1.2,.36,1)}
#cockpit-frame-root .cf-set .ap2d-pill input:checked + .ap2d-pill-ui{background:linear-gradient(180deg,#7ed33c 0%,#53ad22 100%);border-color:#3f8a16}
#cockpit-frame-root .cf-set .ap2d-pill input:checked + .ap2d-pill-ui .p-knob{transform:translateX(23px)}
#cockpit-frame-root .cf-set .ap2d-pill input:checked + .ap2d-pill-ui .p-off{color:#e9ffd6}
#cockpit-frame-root .cf-set .ap2d-pill input:checked + .ap2d-pill-ui .p-on{color:#356912}
#cockpit-frame-root .cf-set .ap2d-sel-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:7px}
#cockpit-frame-root .cf-set .ap2d-sel{width:100%;background:#fffaf0;color:#78552e;border:1.5px solid #dcc7a1;border-radius:10px;padding:4px 7px;font-size:11px;font-weight:800;cursor:pointer;box-shadow:0 1.5px 0 #e4d3b3}
#cockpit-frame-root .cf-set .ap2d-sliders{display:flex;flex-direction:column;gap:5px}
#cockpit-frame-root .cf-set .ap2d-srow{background:#fbf4e4;border:1.5px solid #eadbc0;border-radius:11px;padding:4.5px 8px 5.5px;--ap-c1:#ffb830;--ap-c2:#eb820c;--ap-b:#b55b00}
#cockpit-frame-root .cf-set .ap2d-srow[data-tone=green]{--ap-c1:#8be02c;--ap-c2:#52b817;--ap-b:#37830b}
#cockpit-frame-root .cf-set .ap2d-srow[data-tone=sky]{--ap-c1:#4cc2ff;--ap-c2:#148be8;--ap-b:#0962b0}
#cockpit-frame-root .cf-set .ap2d-srow[data-tone=rose]{--ap-c1:#ff7b9c;--ap-c2:#e2436c;--ap-b:#a82447}
#cockpit-frame-root .cf-set .ap2d-srow[data-tone=night]{--ap-c1:#5b73d8;--ap-c2:#293a8c;--ap-b:#1a2663}
#cockpit-frame-root .cf-set .ap2d-range-sky{background:linear-gradient(90deg,#7bd3ff 0%,#3fa8f8 40%,#ffae42 62%,#f06848 72%,#2f3c86 84%,#131c44 100%)!important;border-color:#c9b186!important}
#cockpit-frame-root .cf-set .ap2d-presets{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin-top:6px}
#cockpit-frame-root .cf-set .ap2d-preset-btn{display:flex!important;align-items:center;justify-content:center!important;gap:3px;width:100%!important;padding:5px 4px!important;border-radius:9px!important;font-size:10.5px!important;font-weight:900!important;color:#78552e!important;background:#fffaf0!important;border:1.5px solid #dec8a2!important;box-shadow:0 1.5px 0 #e3d0ae;cursor:pointer;white-space:nowrap;transition:transform .12s ease,background .14s ease,border-color .14s ease,color .14s ease}
#cockpit-frame-root .cf-set .ap2d-preset-btn:hover{background:#fff3da!important;transform:translateY(-1px)}
#cockpit-frame-root .cf-set .ap2d-preset-btn.is-active[data-tod-preset=day]{background:linear-gradient(180deg,#52c4ff 0%,#148be8 100%)!important;border-color:#0b66b8!important;color:#fff!important;text-shadow:0 1px 0 rgba(0,0,0,.24);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 2px 6px rgba(20,139,232,.28)}
#cockpit-frame-root .cf-set .ap2d-preset-btn.is-active[data-tod-preset=sunset]{background:linear-gradient(180deg,#ffb83c 0%,#ec6b24 100%)!important;border-color:#b4470c!important;color:#fff!important;text-shadow:0 1px 0 rgba(0,0,0,.26);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 2px 6px rgba(236,107,36,.30)}
#cockpit-frame-root .cf-set .ap2d-preset-btn.is-active[data-tod-preset=night]{background:linear-gradient(180deg,#5970d6 0%,#263786 100%)!important;border-color:#192561!important;color:#fff!important;text-shadow:0 1px 0 rgba(0,0,0,.28);box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 2px 6px rgba(38,55,134,.32)}
#cockpit-frame-root .cf-set .ap2d-shead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px}
#cockpit-frame-root .cf-set .ap2d-slabel{display:flex;align-items:center;gap:5px;font-size:11.5px!important;font-weight:800!important;color:#76532c!important}
#cockpit-frame-root .cf-set .ap2d-sval{font-size:10.5px!important;font-weight:900!important;font-variant-numeric:tabular-nums;padding:1px 7px;border-radius:99px;background:linear-gradient(180deg,var(--ap-c1),var(--ap-c2));color:#fff!important;text-shadow:0 1px 0 rgba(0,0,0,.22);min-width:40px;text-align:center}
#cockpit-frame-root .cf-set .ap2d-sval.is-off{background:#d9c6a4;color:#7d5e37!important;text-shadow:none}
#cockpit-frame-root .cf-set .ap2d-strack-wrap{display:flex;align-items:center;height:18px}
#cockpit-frame-root .cf-set .ap2d-range{-webkit-appearance:none;appearance:none;width:100%;height:10px;border-radius:99px;outline:none;cursor:pointer;border:1.5px solid #d5be97;box-shadow:inset 0 2px 3px rgba(92,62,25,.18);background:linear-gradient(90deg,var(--ap-c2) 0%,var(--ap-c1) var(--ap-fill,0%),#e5d5b7 var(--ap-fill,0%),#e5d5b7 100%)}
#cockpit-frame-root .cf-set .ap2d-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:19px;height:19px;border-radius:50%;background:linear-gradient(180deg,#fffef9 0%,#f0e1c4 100%);border:2.5px solid var(--ap-b);box-shadow:0 2px 5px rgba(56,37,16,.34),inset 0 1.5px 0 #fff;cursor:grab;transition:transform .12s ease}
#cockpit-frame-root .cf-set .ap2d-range::-webkit-slider-thumb:hover{transform:scale(1.12)}
#cockpit-frame-root .cf-set .ap2d-range::-webkit-slider-thumb:active{cursor:grabbing;transform:scale(1.04)}
#cockpit-frame-root .cf-set .ap2d-range::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:linear-gradient(180deg,#fffef9 0%,#f0e1c4 100%);border:2.5px solid var(--ap-b);box-shadow:0 2px 5px rgba(56,37,16,.34);cursor:grab}
#cockpit-frame-root .cf-place .cf-explorer-btn[aria-pressed=true]{background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#172125;border-color:rgba(255,255,255,.4);text-shadow:none}
/* The old Details panel (opened from the builder toolbar) sits below the bars, beside the right column. */
body.cf-frame #main-aside-panel{top:var(--cf-tools-top,126px);right:14px;z-index:46;max-height:calc(100vh - var(--cf-tools-top,126px) - var(--cf-bh,49px) - 35px)}
body.cf-frame:not(.cf-tools) #main-aside-panel{visibility:hidden}
body.cf-frame:not(.cf-tools) .footer{display:none}
body.cf-frame.cf-tools #cockpit-frame-root .cf-side,body.cf-frame.cf-tools #cockpit-frame-root .cf-dock{top:var(--cf-tools-top,126px);max-height:calc(100vh - var(--cf-tools-top,126px) - var(--cf-bh,49px) - 35px)}
/* The character picker starts below the builder toolbar when tools mode is active. */
body.cf-frame.cf-tools #ap-lobby{top:var(--cf-tools-top,126px);max-height:calc(100vh - var(--cf-tools-top,126px) - var(--cf-bh,49px) - 35px);overflow-y:auto}
body.cf-frame.cf-tools #ap-lobby .ap-lb-list{min-height:96px}
/* Inside a building the existing detail wing takes the right side; its KPI header and left wing are replaced by this frame. */
body.cf-frame #cockpit-hud-root{inset:82px 0 70px auto!important;width:392px!important;padding:0 14px 0 0!important;z-index:44!important}
body.cf-frame #cockpit-hud-root>header,body.cf-frame #cockpit-hud-root aside:first-of-type{display:none!important}
body.cf-frame #cockpit-hud-root>div{display:block!important;height:100%;overflow:visible!important}
body.cf-hide-money #cockpit-hud-root .font-mono.font-bold{filter:blur(7px)}
body.cf-frame #cockpit-hud-root aside{position:static;width:auto;padding:0;max-height:100%}
/* Mobile global overrides: clean Explorer takeover + bottom-sheet inside-building HUD + hide debug pills on phone */
@media (max-width:768px){
  #ap-debug-pill-dock{display:none!important}
  body.ap-exploring #cockpit-frame-root .cf-dock,
  body.ap-exploring #cockpit-frame-root .cf-right,
  body.ap-exploring #cockpit-frame-root .cf-left,
  body.ap-exploring #cockpit-frame-root .cf-place,
  body.ap-exploring #cockpit-frame-root .cf-tiles,
  body.ap-exploring #cockpit-frame-root .cf-top{
    opacity:0!important;pointer-events:none!important;
  }
  body.ap-exploring #cockpit-frame-root .cf-dock *,
  body.ap-exploring #cockpit-frame-root .cf-right *,
  body.ap-exploring #cockpit-frame-root .cf-place *,
  body.ap-exploring #cockpit-frame-root .cf-tiles *,
  body.ap-exploring #cockpit-frame-root .cf-top *{
    pointer-events:none!important;
  }
  body.cf-frame #cockpit-hud-root{
    inset:auto 10px calc(env(safe-area-inset-bottom,0px) + 10px) 10px!important;
    width:auto!important;max-height:46dvh!important;padding:0!important;overflow-y:auto!important;
  }
}
`;

export class CockpitFrame {
  /**
   * @param {object} o
   * @param {object} o.dataConnector  the shared dataConnector
   * @param {object[]} o.buildings    topology entries ({id, legacyId, kind, projectId, name})
   * @param {(b: object) => void} o.onEnterBuilding  fly inside a building
   * @param {() => void} o.onOverview  back to the whole-campus view
   * @param {() => void} [o.onMoneyToggle]  the "hide money" switch changed
   * @param {object} [o.dayNight]  day-night.js controller ({night, auto, setNight, setAuto})
   * @param {() => object[]} [o.getDistricts]  client districts ({id, client, landscape, projects, lots})
   * @param {(d: object) => void} [o.onEnterDistrict]  fly to a client district
   */
  constructor({dataConnector, buildings, onEnterBuilding, onOverview, onExplorer, onPinView, onMoneyToggle, getDistricts, onEnterDistrict, dayNight, audio, projectAnchor, onCreateProject, onCreateClient}) {
    this.dayNight = dayNight;
    this.audio = audio;
    this.projectAnchor = projectAnchor || null;
    this.onCreateProject = onCreateProject || null;
    this.onCreateClient = onCreateClient || null;
    this.onExplorer = onExplorer || null;
    this.onPinView = onPinView || null;
    this.explorerActive = false;
    this.onMoneyToggle = onMoneyToggle;
    this.getDistricts = getDistricts || (() => []);
    this.onEnterDistrict = onEnterDistrict;
    this.data = dataConnector;
    this.buildings = buildings;
    this.byId = new Map(buildings.map(b => [b.id, b]));
    this.onEnterBuilding = onEnterBuilding;
    this.onOverview = onOverview;

    this.hovered = null;
    this.inside = null;
    this.hideMoney = localStorage.getItem(HIDE_MONEY_KEY) === '1';
    document.body.classList.toggle('cf-hide-money', this.hideMoney);
    this.cleanShowcase = localStorage.getItem(CLEAN_SHOWCASE_KEY) === '1';
    document.body.classList.toggle('cf-clean-showcase', this.cleanShowcase);
    this.missionsOpen = localStorage.getItem(MISSIONS_KEY) === '1';
    this.query = '';

    this.initDOM();
    this.render();
    this.data.subscribe(() => this.render());
    // A load that changes nothing notifies nobody, but data can turn old just by time passing.
    // Skip polling while tab is backgrounded to avoid wasted network/CPU work.
    setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      this.data.load().then(() => { this.renderDataState(); this.renderControls(); });
    }, this.data.ttl + 1000);
  }

  initDOM() {
    if (!document.getElementById('cockpit-frame-style')) {
      const style = document.createElement('style');
      style.id = 'cockpit-frame-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    document.body.classList.add('cf-frame');

    const root = document.createElement('div');
    root.id = 'cockpit-frame-root';
    root.innerHTML = `
      <div class="cf-top" role="banner" aria-label="Thanh tài nguyên" data-slot="top">
        <div class="cf-chip cf-brand"><div class="cf-brand-mark">AP</div><div><b>AN PHIM</b><span>WORLD</span></div></div>
        <div data-slot="datastate" style="display:contents"></div>
        <span class="cf-gap"></span>
        <div data-slot="resources" style="display:contents"></div>
      </div>
      <div class="cf-chip cf-dock" role="toolbar" aria-label="Điều hướng">
        <div data-slot="dock" style="display:contents"></div>
        <div class="cf-menu" data-menu="search">
          <button class="cf-ib" data-act="menu" aria-haspopup="true" title="Tìm kiếm" aria-label="Tìm kiếm">${icon('search', 20)}</button>
          <div class="cf-chip cf-menu-list cf-pop-search">
            <div class="cf-search">${icon('search')}<input type="search" data-search placeholder="Tìm dự án, khách hàng, giấy tờ, tòa nhà…" aria-label="Tìm kiếm" autocomplete="off"></div>
            <div data-slot="results"></div>
          </div>
        </div>
        <div data-slot="dashboard" style="display:contents"></div>
        <div class="cf-dock-sep" aria-hidden="true"></div>
        <div data-slot="daynight" style="display:contents"></div>
        <div data-slot="sound" style="display:contents"></div>
        <div class="cf-menu" data-menu="settings">
          <button class="cf-ib" data-act="menu" aria-haspopup="true" title="Cài đặt" aria-label="Cài đặt">${icon('gear', 20)}</button>
          <div class="cf-chip cf-menu-list cf-set" data-slot="controls"></div>
        </div>
      </div>
      <div class="cf-side cf-left" role="complementary" aria-label="Mission và thông báo"><div class="cf-panel cf-grow" data-slot="missions"></div></div>
      <div class="cf-side cf-right" role="complementary" aria-label="Tòa đang trỏ và đội AI">
        <div class="cf-panes">
          <div class="cf-panel" data-slot="building"></div>
          <div class="cf-panel cf-grow" data-slot="agents"></div>
        </div>
        <div class="cf-chip cf-rail" role="toolbar" aria-label="Mở bảng bên phải" data-slot="rail"></div>
      </div>
      <div class="cf-place" role="navigation" aria-label="Khu vực" data-slot="place"></div>
      <div class="cf-chip cf-tiles" role="navigation" aria-label="Đi nhanh" data-slot="jump"></div>
      <div class="cf-anchor" data-slot="tip" aria-live="polite"></div>
      <div class="cf-chip cf-build-toast" data-slot="buildToast" aria-live="polite"></div>
      <div class="cf-modal-bg" data-slot="newModal" role="dialog" aria-modal="true" aria-label="Thêm dự án mới"></div>`;
    document.body.appendChild(root);
    this.root = root;
    this.slot = Object.fromEntries([...root.querySelectorAll('[data-slot]')].map(el => [el.dataset.slot, el]));
    this.builderToolbar = document.getElementById('clean-top-nav');

    root.addEventListener('click', e => this.onClick(e));
    const input = root.querySelector('[data-search]');
    input.addEventListener('input', () => { this.query = input.value; this.renderResults(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { this.closeMenus(); this.closeNewProjectModal(); }
    });
    input.addEventListener('keydown', e => {
      e.stopPropagation(); // typing must not trigger camera or editor shortcuts
      if (e.key === 'Enter') this.slot.results.querySelector('button')?.click();
      if (e.key === 'Escape') { input.value = this.query = ''; this.renderResults(); input.blur(); this.closeMenus(); }
    });
    document.addEventListener('pointerdown', e => {
      if (!e.target.closest?.('.cf-menu')) this.closeMenus();
      if (!e.target.closest?.('.cf-pop-search') && this.query) { input.value = this.query = ''; this.renderResults(); }
    });
    new ResizeObserver(() => document.body.style.setProperty('--cf-bh', this.slot.jump.offsetHeight + 'px')).observe(this.slot.jump);
    const settingsObserver = new ResizeObserver(() => this.layoutSettings());
    settingsObserver.observe(this.slot.controls);
    settingsObserver.observe(this.slot.top);
    settingsObserver.observe(this.slot.place);
    settingsObserver.observe(this.slot.jump);
    if (this.builderToolbar) settingsObserver.observe(this.builderToolbar);
    const details = document.getElementById('main-aside-panel');
    if (details) new MutationObserver(() => this.layoutTools()).observe(details, {attributes: true, attributeFilter: ['style']});
    addEventListener('resize', () => { this.layoutTools(); this.fitPanes(); this.updateAnchor(); });
    addEventListener('pointermove', e => {
      this._pointer = {x: e.clientX, y: e.clientY};
      if (this.tipId && !this.projectAnchor) this.updateAnchor();
    }, {passive: true});
  }

  // ---- state coming from the 3D scene ---------------------------------------

  /** Project hovered building or NEW empty plot's 3D anchor into CSS viewport coords, clamp & flip below near top. */
  updateAnchor() {
    const tip = this.slot.tip;
    if (!this.tipId || this.inside || this.root.classList.contains('cf-building')) {
      tip.classList.remove('cf-show');
      return;
    }
    const pt = this.projectAnchor?.(this.tipTarget || this.tipId) || (this._pointer ? {...this._pointer, visible: true} : null);
    if (!pt || !pt.visible) {
      tip.classList.remove('cf-show');
      return;
    }
    const w = tip.offsetWidth || 248;
    const h = tip.offsetHeight || 96;
    const pad = 16;
    const topSafe = 74;
    const left = Math.max(pad, Math.min(innerWidth - w - pad, pt.x - w / 2));
    const flipBelow = pt.y - h - 16 < topSafe;
    const top = flipBelow
      ? Math.min(innerHeight - h - pad, pt.y + 18)
      : Math.max(topSafe, pt.y - h - 14);
    const arrowX = Math.max(18, Math.min(w - 18, pt.x - left));
    tip.dataset.flip = flipBelow ? 'below' : 'above';
    tip.style.setProperty('--cf-arrow', arrowX.toFixed(0) + 'px');
    tip.style.left = left.toFixed(1) + 'px';
    tip.style.top = top.toFixed(1) + 'px';
    tip.classList.add('cf-show');
  }

  /** Building or clickable NEW lot under the pointer, or null (2D Flat-Vector Icon-First Card!). */
  setHovered(target) {
    const id = target?.id || null;
    if (id === (this.tipId || null)) return;
    this.tipId = id;
    this.tipTarget = target || null;
    const tip = this.slot.tip;
    if (!id || this.inside) {
      tip.classList.remove('cf-show');
      return;
    }
    const wrap2D = (tone, bodyHtml) => {
      tip.dataset.tone = tone || 'info';
      tip.innerHTML = `
        <div class="cf-anchor-offset"></div>
        <div class="cf-anchor-body">${bodyHtml}</div>
        <svg class="cf-anchor-tail" viewBox="0 0 28 18" fill="none">
          <path d="M8 2 L19 15 L25 2 Z" fill="var(--cf2d-accent)" stroke="#18222D" stroke-width="2" stroke-linejoin="round"/>
          <path d="M3 0 L14 13 L21 0 Z" fill="#FAF6EE"/>
          <path d="M3 1 L14 13 L21 1" stroke="#18222D" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>`;
      this.updateAnchor();
    };
    if (target.kind === 'new-client') {
      wrap2D('ok', `
        <div class="cf-anchor-head">
          <b>Khách hàng mới</b>
          <span class="cf-anchor-pill">${icon('plus', 11)} NEW</span>
        </div>
        <div class="cf-anchor-sub"><span class="cf-anchor-sub-l">${icon('pin', 12)}${esc(target.slotLabel)}</span></div>
        <div class="cf-anchor-cta">${icon('arrowRight', 12)} Mở quận mới</div>`);
      return;
    }
    if (target.lotNumber != null && target.clientName) {
      const lotStr = String(target.lotNumber).padStart(2, '0');
      wrap2D('warn', `
        <div class="cf-anchor-head">
          <b>Dự án mới</b>
          <span class="cf-anchor-pill">${icon('plus', 11)} LÔ ${lotStr}</span>
        </div>
        <div class="cf-anchor-sub"><span class="cf-anchor-sub-l">${icon('building', 12)}${esc(target.clientName)}</span></div>
        <div class="cf-anchor-cta">${icon('arrowRight', 12)} Tạo &amp; xây</div>`);
      return;
    }
    this.hovered = this.byId.get(id) || target;
    const c = this.data.getBuildingSummary(this.hovered);
    const title = c?.title || this.label(this.hovered);
    const tone = c?.status?.tone || 'info';
    const statusIco = (tone === 'ok' || tone === 'done') ? 'check' : (tone === 'alert' || tone === 'warn' ? 'alert' : 'clock');
    const facts = (c?.facts || []).slice(0, 3);
    const canClick = window.buildingClickEnabled !== false;
    const fmtFact = f => {
      const ico = factIconName(f.label, f.money);
      const valHtml = f.money
        ? esc(this.hideMoney ? '•••' : compactMoneyValue(f.value))
        : this.text(f.value);
      const displayHtml = (valHtml === '' || valHtml == null) ? this.text(f.label) : valHtml;
      return `<span class="cf-anchor-fact" title="${esc(f.label)}: ${esc(f.money && this.hideMoney ? '•••' : f.value)}">${icon(ico, 12)}<span>${displayHtml}</span></span>`;
    };
    wrap2D(tone, `
      <div class="cf-anchor-head">
        <b>${esc(title)}</b>
        ${c?.status ? `<span class="cf-anchor-pill">${icon(statusIco, 11)} ${esc(String(c.status.label))}</span>` : ''}
      </div>
      ${(c?.subtitle || c?.progress != null) ? `<div class="cf-anchor-sub">
        <span class="cf-anchor-sub-l">${icon(this.hovered.kind === 'project' ? 'crane' : 'building', 12)}${esc(c.subtitle || '')}</span>
        ${c.progress != null ? `<span class="cf-anchor-pct">${c.progress}%</span>` : ''}
      </div>` : ''}
      ${c?.progress != null ? `<div class="cf-anchor-bar"><i style="width:${c.progress}%"></i></div>` : ''}
      ${facts.length ? `<div class="cf-anchor-facts">${facts.map(fmtFact).join('')}</div>` : ''}
      <div class="cf-anchor-cta${canClick ? '' : ' is-locked'}">${icon(canClick ? 'arrowRight' : 'lock', 12)} ${canClick ? 'Vào xem' : 'Click tòa đang tắt'}</div>`);
    this.renderBuilding();
  }

  openNewProjectModal(slotInfo) {
    if (!slotInfo || !this.slot.newModal || this.savingNewRecord) return;
    this.audio?.playClick();
    this.slot.tip.classList.remove('cf-show');
    const lotStr = String(slotInfo.lotNumber).padStart(2, '0');
    const bg = this.slot.newModal;
    bg.innerHTML = `
      <form class="cf-panel cf-modal" data-new-project-form>
        <div class="cf-h"><span>+ Thêm dự án mới</span><small>Lô ${lotStr}</small><button type="button" data-close-modal aria-label="Đóng">${icon('close', 14)}</button></div>
        <h3>Quận ${esc(slotInfo.clientName)}</h3>
        <div class="cf-modal-sub">Xây dựng dự án mới ngay tại Lô ${lotStr} (${esc(slotInfo.lotId)})</div>
        <div class="cf-field">
          <label for="cf-np-name">Tên dự án</label>
          <input id="cf-np-name" name="name" type="text" required placeholder="VD: Phim Tết 2027, TVC Ra mắt..." autocomplete="off">
        </div>
        <div class="cf-modal-grid">
          <div class="cf-field">
            <label for="cf-np-type">Loại dự án</label>
            <select id="cf-np-type" name="type">
              <option value="AI Film">AI Film</option>
              <option value="TVC">TVC / Commercial</option>
              <option value="Trailer">Trailer / Motion</option>
              <option value="3D Animation">3D Animation</option>
              <option value="Graphic">Graphic / Interactive</option>
            </select>
          </div>
          <div class="cf-field">
            <label for="cf-np-status">Trạng thái</label>
            <select id="cf-np-status" name="status">
              <option value="Đang làm">Đang làm</option>
              <option value="Chờ feedback">Chờ feedback</option>
              <option value="Tạm dừng">Tạm dừng</option>
            </select>
          </div>
        </div>
        <div class="cf-field">
          <label for="cf-np-budget">Ngân sách dự kiến (VNĐ)</label>
          <input id="cf-np-budget" name="budget" type="number" min="0" step="1000000" value="100000000">
        </div>
        <p class="cf-modal-error" role="alert"></p>
        <div class="cf-modal-foot">
          <button type="button" class="cf-btn" data-close-modal>Hủy</button>
          <button type="submit" class="cf-btn cf-primary">✓ Xây dự án tại Lô ${lotStr}</button>
        </div>
      </form>`;
    bg.classList.add('cf-open');
    const form = bg.querySelector('form');
    const nameInput = bg.querySelector('#cf-np-name');
    bg.onclick = e => { if (e.target === bg || e.target.closest('[data-close-modal]')) this.closeNewProjectModal(); };
    form.addEventListener('keydown', e => e.stopPropagation());
    form.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(form);
      const name = String(fd.get('name') || '').trim();
      if (!name) return;
      return this.saveNewRecord(form, () => this.onCreateProject?.({
        name,
        clientId: slotInfo.clientId,
        clientName: slotInfo.clientName,
        lot: slotInfo.lotNumber,
        type: String(fd.get('type') || 'AI Film'),
        status: String(fd.get('status') || 'Đang làm'),
        budget: Number(fd.get('budget') || 0)
      }));
    };
    setTimeout(() => nameInput?.focus(), 30);
  }

  openNewClientModal(slotInfo) {
    if (!slotInfo || !this.slot.newModal || this.savingNewRecord) return;
    this.audio?.playClick();
    this.slot.tip.classList.remove('cf-show');
    const bg = this.slot.newModal;
    bg.innerHTML = `
      <form class="cf-panel cf-modal" data-new-client-form>
        <div class="cf-h"><span>+ Thêm khách hàng mới</span><small>Khu ${esc(slotInfo.slotLabel)}</small><button type="button" data-close-modal aria-label="Đóng">${icon('close', 14)}</button></div>
        <h3>Mở quận mới · ${esc(slotInfo.slotLabel)}</h3>
        <div class="cf-modal-sub">Khởi tạo phân khu khách hàng ngay trên khu đất dự trữ ${esc(slotInfo.slotLabel)}</div>
        <div class="cf-field">
          <label for="cf-nc-name">Tên khách hàng / Thương hiệu</label>
          <input id="cf-nc-name" name="name" type="text" required placeholder="VD: Vinamilk, Sun Group, VNG..." autocomplete="off">
        </div>
        <div class="cf-field">
          <label for="cf-nc-land">Phong cách cảnh quan</label>
          <select id="cf-nc-land" name="landscape">
            <option value="grassland">Đồng cỏ xanh</option>
            <option value="tropical-beach">Bãi biển nhiệt đới</option>
            <option value="flower-hills">Đồi hoa</option>
            <option value="pine-forest">Rừng thông</option>
            <option value="film-set">Phim trường</option>
            <option value="snow-mountain">Núi tuyết</option>
            <option value="red-canyon">Hẻm núi đỏ</option>
          </select>
        </div>
        <p class="cf-modal-error" role="alert"></p>
        <div class="cf-modal-foot">
          <button type="button" class="cf-btn" data-close-modal>Hủy</button>
          <button type="submit" class="cf-btn cf-primary">✓ Mở quận tại khu ${esc(slotInfo.slotLabel)}</button>
        </div>
      </form>`;
    bg.classList.add('cf-open');
    const form = bg.querySelector('form');
    const nameInput = bg.querySelector('#cf-nc-name');
    bg.onclick = e => { if (e.target === bg || e.target.closest('[data-close-modal]')) this.closeNewProjectModal(); };
    form.addEventListener('keydown', e => e.stopPropagation());
    form.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(form);
      const name = String(fd.get('name') || '').trim();
      if (!name) return;
      return this.saveNewRecord(form, () => this.onCreateClient?.({
        name,
        slotId: slotInfo.slotId,
        slotLabel: slotInfo.slotLabel,
        landscape: String(fd.get('landscape') || 'grassland')
      }));
    };
    setTimeout(() => nameInput?.focus(), 30);
  }

  async saveNewRecord(form, save) {
    if (this.savingNewRecord) return;
    const error = form.querySelector('[role="alert"]');
    const buttons = form.querySelectorAll('button');
    this.savingNewRecord = true;
    error.textContent = '';
    for (const button of buttons) button.disabled = true;
    try {
      await save();
    } catch {
      error.textContent = 'Không thể lưu. Vui lòng thử lại.';
      return;
    } finally {
      this.savingNewRecord = false;
      for (const button of buttons) button.disabled = false;
    }
    this.closeNewProjectModal();
  }

  openAuthModal() {
    const bg = this.slot?.newModal;
    if (!bg) return;
    bg.innerHTML = `<div class="cf-modal" role="document">
      <div class="cf-h"><span>🔐 Đăng nhập Supabase AN PHIM</span><button data-act="close-modal" aria-label="Đóng">${icon('close', 13)}</button></div>
      <form class="cf-modal-body" data-auth-form>
        <div class="cf-modal-sub">Đăng nhập tài khoản nội bộ để đọc/ghi dữ liệu thật qua Row Level Security (RLS).</div>
        <div class="cf-field"><label for="cf-auth-email">Email</label><input id="cf-auth-email" name="email" type="email" required autocomplete="username" placeholder="ten@anphim.vn"></div>
        <div class="cf-field"><label for="cf-auth-pass">Mật khẩu</label><input id="cf-auth-pass" name="password" type="password" required autocomplete="current-password" placeholder="••••••••"></div>
        <div class="cf-form-err" data-auth-err style="display:none;color:#f87171;font-size:11.5px;font-weight:700;"></div>
        <div class="cf-modal-actions">
          <button type="button" class="cf-btn" data-act="close-modal">Hủy</button>
          <button type="submit" class="cf-btn cf-primary" data-auth-submit>Đăng nhập</button>
        </div>
      </form>
    </div>`;
    bg.classList.add('cf-open');
    const form = bg.querySelector('[data-auth-form]');
    const errEl = bg.querySelector('[data-auth-err]');
    const submitBtn = bg.querySelector('[data-auth-submit]');
    bg.querySelector('#cf-auth-email')?.focus();
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const email = form.email.value.trim();
      const password = form.password.value;
      errEl.style.display = 'none';
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang xác thực…';
      try {
        await this.data.signInWithPassword(email, password);
        this.closeNewProjectModal();
        this.renderControls();
      } catch (err) {
        errEl.textContent = err?.message || 'Đăng nhập thất bại.';
        errEl.style.display = 'block';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Đăng nhập';
      }
    });
  }

  closeNewProjectModal() {
    if (!this.slot?.newModal || this.savingNewRecord) return;
    this.slot.newModal.classList.remove('cf-open');
    this.slot.newModal.innerHTML = '';
  }

  /** Building the camera is inside (topology entry) or null for the campus view. */
  /** Replace the building list, when project buildings were added or removed. */
  setBuildings(buildings) {
    this.buildings = buildings;
    this.byId = new Map(buildings.map(b => [b.id, b]));
    this.render();
  }

  setInside(building) {
    this.inside = building ? (this.byId.get(building.id) || building) : null;
    this.root.classList.toggle('cf-inside', !!this.inside);
    this.slot.tip.classList.remove('cf-show');
    this.renderDock();
    this.renderJump();
  }

  /** Builder mode: the frame steps aside for the campus editor. */
  setBuilding(active) {
    if (!!active === this.root.classList.contains('cf-building')) return;
    this.root.classList.toggle('cf-building', !!active);
  }

  /** In tools mode the old builder toolbar and shader dock stack under the resource bar; the panels start below them. */
  layoutTools() {
    const tools = document.body.classList.contains('cf-tools');
    const details = document.getElementById('main-aside-panel');
    const detailsWidth = tools && details ? details.offsetWidth : 0;
    document.body.style.setProperty('--cf-aside', (detailsWidth ? detailsWidth + 10 : 0) + 'px');
    this.root.classList.toggle('cf-details', detailsWidth > 0);
    if (tools) {
      const toolsTop = 80 + (this.builderToolbar?.offsetHeight || 0) + 8;
      document.body.style.setProperty('--cf-tools-top', toolsTop + 'px');
    }
    this.layoutSettings();
  }

  layoutSettings() {
    const popup = this.slot.controls;
    const menu = popup.parentElement;
    if (!menu.classList.contains('cf-open')) return;
    const gap = 12;
    const {left, right} = popup.getBoundingClientRect();
    const overlaps = rect => rect.left < right && rect.right > left;
    const toolbar = this.builderToolbar?.getBoundingClientRect();
    const shortcuts = this.slot.jump.getBoundingClientRect();
    const dbgDock = document.getElementById('ap-debug-pill-dock');
    const dbgRect = (dbgDock && getComputedStyle(dbgDock).display !== 'none') ? dbgDock.getBoundingClientRect() : null;
    const topEdge = Math.max(this.slot.top.getBoundingClientRect().bottom, toolbar && overlaps(toolbar) ? toolbar.bottom : 0) + gap;
    const bottomEdge = Math.min(
      this.slot.place.getBoundingClientRect().top,
      overlaps(shortcuts) ? shortcuts.top : Infinity,
      dbgRect && dbgRect.height > 0 && overlaps(dbgRect) ? dbgRect.top : Infinity
    ) - gap;
    popup.style.maxHeight = Math.max(240, bottomEdge - topEdge) + 'px';
    const anchorTop = menu.getBoundingClientRect().top;
    const top = Math.max(topEdge, Math.min(anchorTop, bottomEdge - popup.offsetHeight));
    popup.style.top = (top - anchorTop) + 'px';
  }

  /** When the window is too short for both right panels, only the one opened last stays. */
  fitPanes() {
    const {building, agents} = this.slot;
    const list = agents.querySelector('.cf-scroll');
    const squeezed = agents.offsetHeight < 150 && list && list.scrollHeight > list.clientHeight;
    if (building.classList.contains('cf-open') && agents.classList.contains('cf-open') && squeezed) {
      (this.lastPane === 'building' ? agents : building).classList.remove('cf-open');
    }
    this.renderRail();
  }

  // ---- helpers ----------------------------------------------------------------

  money(text) {
    return this.hideMoney ? '•••••• đ' : text;
  }

  /** Free text from data can carry amounts ("khoản chi 3.2.0 đ"). */
  text(text) {
    const safe = esc(text);
    return this.hideMoney ? safe.replace(/\d[\d.,]*\s?(đ|VND|vnđ)/g, '•••••• đ') : safe;
  }

  label(building) {
    if (!building) return '';
    if (building.kind === 'project') return this.data.getProject(building.projectId)?.name || building.name;
    return building.name;
  }

  /** The building a search hit or mission points at; projects without a building go to HQ. */
  target({buildingId, projectId, type}) {
    if (buildingId) return this.byId.get(buildingId) || null;
    if (type === 'document') return this.byId.get('bld:facility:documents') || null;
    if (projectId) {
      const p = this.data.getProject(projectId);
      const own = this.buildings.find(b => b.kind === 'project' && this.data.getProject(b.projectId) === p);
      return own || this.byId.get('bld:facility:hq') || null;
    }
    return null;
  }

  // ---- rendering ----------------------------------------------------------------

  render() {
    this.renderDataState();
    this.renderResources();
    this.renderDock();
    this.renderDayNight();
    this.renderSound();
    this.renderControls();
    this.renderMissions();
    this.renderBuilding();
    this.renderAgents();
    this.renderRail();
    this.renderJump(true);
    this.renderResults();
  }

  /** Top bar warning, only while the numbers on screen are old, kept from an earlier load, or missing. A click retries. */
  renderDataState() {
    const {tone, chip} = dataState(this.data.getDataStatus());
    this.slot.datastate.innerHTML = chip
      ? `<button class="cf-chip cf-data" data-act="reload" data-tone="${tone}" role="status" title="${esc(chip.title)}">${icon('alert', 15)}<span>${esc(chip.text)}</span></button>`
      : '';
  }

  renderResources() {
    const kpi = this.data.getKPI();
    this.slot.resources.innerHTML = RESOURCES.map(r => {
      const raw = Number(kpi[r.key]);
      const full = r.text ? kpi[r.text] : kpi[r.key];
      const shown = r.money && this.hideMoney
        ? '•••'
        : (Number.isFinite(raw) && kpi[r.key] !== null && kpi[r.key] !== ''
          ? (r.money ? compact(raw) : raw.toLocaleString('vi-VN'))
          : (full ?? '—'));
      const warn = r.warn && raw > 0;
      const b = this.byId.get(r.jump);
      const tip = `${r.label}: ${r.money ? this.money(full ?? '—') : (full ?? '—')}${b ? ' → ' + this.label(b) : ''}`;
      return `<button class="cf-chip cf-res" data-tone="${warn ? 'warn' : ''}" data-enter="${esc(r.jump)}" style="--cf-res-c:${warn ? 'var(--cf-alert)' : r.color}" title="${esc(tip)}" aria-label="${esc(tip)}">
        <span class="cf-res-ico">${icon(r.icon, 17)}</span><strong>${esc(shown)}</strong>
      </button>`;
    }).join('');
  }

  /** Left dock: home and missions (badge = open missions); search and settings are static menus around them. */
  renderDock() {
    const open = this.data.getMissions().open.length;
    this.slot.dock.innerHTML = `
      <button class="cf-ib" data-act="overview" aria-pressed="${!this.inside}" title="Toàn cảnh" aria-label="Toàn cảnh">${icon('home', 20)}</button>
      <button class="cf-ib" data-act="missions" aria-pressed="${this.missionsOpen}" title="Mission hôm nay · ${open} việc" aria-label="Mission hôm nay">${icon('list', 20)}${open ? `<i class="cf-badge">${open}</i>` : ''}</button>`;
    const page = this.data.getWorkspacePage('overview');
    this.slot.dashboard.innerHTML = page?.url
      ? `<a class="cf-ib" href="${esc(page.url)}" target="_blank" rel="noopener" title="Mở dashboard" aria-label="Mở dashboard">${icon('chart', 20)}</a>`
      : `<span class="cf-ib" aria-disabled="true" title="Mở dashboard · Chưa kết nối">${icon('chart', 20)}</span>`;
    this.slot.missions.parentElement.classList.toggle('cf-open', this.missionsOpen);
    this.slot.missions.parentElement.inert = !this.missionsOpen;
  }

  /** Day/night switch in the dock (one icon: what a click changes to) and its "follow the clock" row in settings. */
  renderDayNight() {
    const dn = this.dayNight;
    if (!dn) return;
    const label = dn.night ? 'Chuyển sang ban ngày' : 'Chuyển sang ban đêm';
    this.slot.daynight.innerHTML = `<button class="cf-ib" data-act="night" aria-pressed="${dn.night}" title="${label}${dn.auto ? ' (đang tự đổi theo giờ)' : ''}" aria-label="${label}">${icon(dn.night ? 'sun' : 'moon', 20)}</button>`;
    this.renderControls();
  }

  renderSound() {
    if (!this.audio || !this.slot.sound) return;
    const on = this.audio.enabled;
    const label = on ? 'Tắt âm thanh & nhạc nền' : 'Bật âm thanh & nhạc nền';
    this.slot.sound.innerHTML = `<button class="cf-ib" data-act="sound" aria-pressed="${on}" title="${label}" aria-label="${label}">${icon(on ? 'volume' : 'volumeOff', 20)}</button>`;
  }

  renderControls() {
    const s = dataState(this.data.getDataStatus());
    // Preserve live 2D Time & WebGPU Graphics panels (keeps all live slider/preset/select handlers!)
    const existingTimePanel = document.getElementById('ap2d-time-panel');
    const existingGfxPanel = document.getElementById('ap2d-gfx-panel');
    const hasGfx = !!existingGfxPanel;
    this.slot.controls.classList.toggle('cf-set-single', !hasGfx);
    const tools = document.body.classList.contains('cf-tools');
    const bClick = window.buildingClickEnabled !== false;
    const auth = this.data?.getAuthState?.();
    const toggleRow = (act, pressed, icoName, label, title = '') => `
      <button class="cf-row-btn" data-act="${act}" aria-pressed="${pressed}" ${title ? `title="${esc(title)}"` : ''}>
        <span class="cf-set-lbl">${icon(icoName, 16)}<span>${label}</span></span>
        <span class="cf-pill" aria-hidden="true"><b class="p-off">off</b><b class="p-on">on</b><i></i></span>
      </button>`;
    this.slot.controls.innerHTML = `
      <div class="cf-set-head">
        <span class="cf-set-title">Cài đặt</span>
        <button class="cf-set-close" data-act="close-settings" aria-label="Đóng Cài đặt" title="Đóng">${icon('close', 14)}</button>
      </div>
      <div class="cf-set-cols">
        <div class="cf-set-col cf-set-col-left">
          <div class="cf-set-box">
            ${toggleRow('building-click', bClick, bClick ? 'unlock' : 'lock', 'Click vào tòa nhà', 'Bật/tắt click vào tòa nhà để bay vào xem bên trong')}
            ${toggleRow('money', this.hideMoney, this.hideMoney ? 'eyeOff' : 'eye', 'Ẩn số tiền', 'Che mờ số tiền trên màn hình khi trình chiếu')}
            ${toggleRow('showcase', this.cleanShowcase, this.cleanShowcase ? 'eyeOff' : 'eye', 'Trình chiếu sạch', 'Ẩn thanh Load, FPS và gợi ý phím WASD khi quay màn hình')}
            ${this.dayNight ? toggleRow('night-auto', this.dayNight.auto, 'clock', 'Ngày đêm giờ thật', 'Ban đêm từ 18:00 đến 06:00 theo giờ máy') : ''}
          </div>
          ${existingTimePanel ? '<div class="cf-time-slot" data-time-slot></div>' : ''}
          <div class="cf-candy-stack">
            <button class="cf-candy cf-candy-orange" data-act="tools" aria-pressed="${tools}" title="Mở thanh công cụ dựng & sửa cảnh Campus">
              ${icon('tools', 15)}<span>Công cụ dựng Campus</span>${tools ? '<span class="cf-candy-sub">ON</span>' : ''}
            </button>
            ${auth?.configured ? `<button class="cf-candy cf-candy-blue" data-act="supabase-auth" title="${auth.signedIn ? 'Đang đăng nhập Supabase · Bấm để đăng xuất' : 'Đăng nhập tài khoản Supabase AN PHIM để kết nối dữ liệu bảo mật RLS'}">
              ${icon(auth.signedIn ? 'unlock' : 'lock', 15)}<span>${auth.signedIn ? `Đăng xuất (${esc(auth.email || 'RLS')})` : 'Đăng nhập Supabase'}</span>${!auth.signedIn ? '<span class="cf-candy-sub">RLS</span>' : ''}
            </button>` : ''}
            ${hasGfx ? `<button class="cf-candy cf-candy-green" data-act="gfx-reset" title="Đặt lại toàn bộ thanh kéo đồ họa & giờ bầu trời về mặc định">
              <span>↺ Khôi phục đồ họa mặc định</span>
            </button>` : ''}
          </div>
          <div class="cf-set-foot" data-tone="${s.tone}" title="${esc(s.title || s.chip.title)}"><i class="cf-dot"></i><span>${esc(s.label)}</span><em>${esc(s.when)}</em></div>
        </div>
        ${hasGfx ? '<div class="cf-set-col cf-set-col-right"><div class="cf-gfx-slot" data-gfx-slot></div></div>' : ''}
      </div>`;
    if (existingTimePanel) {
      const timeSlot = this.slot.controls.querySelector('[data-time-slot]');
      if (timeSlot) timeSlot.appendChild(existingTimePanel);
    }
    if (existingGfxPanel) {
      const gfxSlot = this.slot.controls.querySelector('[data-gfx-slot]');
      if (gfxSlot) gfxSlot.appendChild(existingGfxPanel);
    }
  }

  /** Link to a Workspace dashboard page; greyed out and marked "Chưa kết nối" until a real workspace.baseUrl is set. */
  link(page, text, cls, disabledTitle = 'Chưa kết nối AN PHIM Workspace') {
    if (page?.url) return `<a class="${cls}" href="${esc(page.url)}" target="_blank" rel="noopener" title="${esc(text)}"><span class="cf-lbl">${esc(text)}</span> ${icon('external', 13)}</a>`;
    const disabledCls = String(cls || '').replace(/\bcf-primary\b/g, '').trim();
    return `<span class="${disabledCls}" aria-disabled="true" title="${esc(disabledTitle)}"><span class="cf-lbl">${esc(text)}</span><span class="cf-unlinked">Chưa kết nối</span></span>`;
  }

  renderMissions() {
    const {open, done} = this.data.getMissions();
    const notes = this.data.getNotifications();
    const loaded = this.data.getDataStatus().hasData;
    const mission = m => {
      const pr = PRIORITY[m.priority] || PRIORITY.low;
      const b = this.target(m);
      return `<button class="cf-mission" data-tone="${pr.tone}" ${b ? `data-enter="${esc(b.id)}"` : 'disabled'}>
        <span class="cf-row">
          <span class="cf-tag" data-tone="${pr.tone}">${pr.label}</span>
          <span class="cf-proj cf-fill">${esc(m.project?.name || '')}</span>
          ${m.tag ? `<span class="cf-tag" data-tone="${m.tag === 'Cần Input' ? 'warn' : 'done'}">${esc(m.tag)}</span>` : ''}
          ${m.time ? `<span class="cf-time">${esc(m.time)}</span>` : ''}
        </span>
        <span class="cf-title">${this.text(m.title)}</span>
        <span class="cf-go">${b ? '→ Đến tòa ' + esc(this.label(b)) : 'Chưa có tòa trên campus'}</span>
      </button>`;
    };
    const note = n => {
      const b = this.target(n);
      const inner = `<i class="cf-dot" data-tone="${esc(n.level === 'alert' ? 'alert' : n.level === 'warn' ? 'warn' : 'info')}"></i><span>${this.text(n.text)}</span>`;
      return b ? `<button class="cf-note" data-enter="${esc(b.id)}" title="→ Đến tòa ${esc(this.label(b))}">${inner}</button>` : `<div class="cf-note">${inner}</div>`;
    };
    this.slot.missions.innerHTML = `
      <div class="cf-h"><span>Mission hôm nay</span><small>${loaded ? open.length + ' việc' : '—'}</small><button data-act="missions" aria-label="Đóng Mission">${icon('close', 13)}</button></div>
      <div class="cf-body cf-scroll">
        ${open.map(mission).join('') || `<div class="cf-empty">${loaded ? 'Không còn việc nào chờ anh.' : NO_DATA}</div>`}
        ${done.length ? `<div class="cf-sub">Đã hoàn thành (${done.length})</div>${done.map(m => `<div class="cf-done">${this.text(m.title)}${m.project ? ' (' + esc(m.project.name) + ')' : ''}</div>`).join('')}` : ''}
        ${notes.length ? `<div class="cf-sub">Thông báo</div>${notes.map(note).join('')}` : ''}
      </div>`;
  }

  /** The right side stays a row of small icons; a panel opens only when its icon is pressed. */
  renderRail() {
    const btn = (pane, name, label) => {
      const open = this.slot[pane].classList.contains('cf-open');
      return `<button class="cf-ib" data-pane="${pane}" aria-pressed="${open}" title="${label}" aria-label="${label}">${icon(name, 20)}</button>`;
    };
    this.slot.rail.innerHTML = btn('building', 'building', 'Tòa đang trỏ') + btn('agents', 'robot', 'AI Workforce Trace');
    this.root.classList.toggle('cf-pane-open', !!this.root.querySelector('.cf-right .cf-panel.cf-open'));
  }

  renderBuilding() {
    const b = this.hovered;
    const head = `<div class="cf-h"><span>Tòa đang trỏ</span><small>rê chuột</small>${paneClose('building')}</div>`;
    if (!b) {
      this.slot.building.innerHTML = head + `<div class="cf-empty">Rê chuột lên một tòa nhà để xem tóm tắt. Bấm vào tòa để vào bên trong.</div>`;
      return;
    }
    const c = this.data.getBuildingSummary(b);
    const enter = `<button class="cf-btn cf-primary" data-enter="${esc(b.id)}">→ Vào bên trong</button>`;
    if (!c || !c.connected) {
      this.slot.building.innerHTML = head + `<div class="cf-card">
        <div class="cf-row"><h3 class="cf-fill">${esc(b.name)}</h3><span class="cf-tag" data-tone="idle">CHƯA KẾT NỐI</span></div>
        <div class="cf-card-sub">Tòa này chưa có dữ liệu từ dashboard.</div>
        <div class="cf-actions">${enter}</div></div>`;
      return;
    }
    const tone = c.status?.tone || 'info';
    this.slot.building.innerHTML = head + `<div class="cf-card">
      <div class="cf-row"><h3 class="cf-fill" title="${esc(c.title)}">${esc(c.title)}</h3>${c.status ? `<span class="cf-tag" data-tone="${esc(tone)}">${esc(String(c.status.label).toUpperCase())}</span>` : ''}</div>
      <div class="cf-card-sub">${esc(c.subtitle)}${c.progress != null ? ` · ${c.progress}% mốc` : ''}</div>
      ${c.progress != null ? `<div class="cf-bar" data-tone="${tone === 'done' ? 'ok' : ''}"><i style="width:${c.progress}%"></i></div>` : ''}
      <ul class="cf-facts">${c.facts.map(f => `<li><span>${this.text(f.label)}</span><b title="${esc(f.money && !this.hideMoney ? f.value : '')}">${f.money ? (this.hideMoney ? '•••' : esc(compactMoneyValue(f.value))) : this.text(f.value)}</b></li>`).join('')}</ul>
      ${c.next ? `<div class="cf-next"><b>Việc tiếp theo:</b> ${this.text(c.next)}</div>` : ''}
      <div class="cf-actions">${enter}${c.page ? this.link(c.page, 'Mở ' + c.page.label, 'cf-btn') : ''}</div>
    </div>`;
  }

  renderAgents() {
    const agents = this.data.getAgents();
    this.slot.agents.innerHTML = `
      <div class="cf-h"><span>AI Workforce Trace</span><small>${agents.filter(a => a.status === 'active').length}/${agents.length} đang chạy</small>${paneClose('agents')}</div>
      <div class="cf-body cf-scroll">${agents.map(a => {
        const active = a.status === 'active';
        return `<div class="cf-agent">
          <div class="cf-row"><b>${esc(a.name)}</b>${active ? '<span class="cf-tag" data-tone="ok">ACTIVE</span>' : ''}<span class="cf-fill"></span><span class="cf-time">${a.loadPct != null ? esc(a.loadPct) + '%' : 'đang rảnh'}</span></div>
          <p>${esc(a.task || a.role)}</p>
          ${a.loadPct != null ? `<div class="cf-bar" data-tone="ok"><i style="width:${Math.max(0, Math.min(100, Number(a.loadPct)))}%"></i></div>` : ''}
        </div>`;
      }).join('') || `<div class="cf-empty">${this.data.getDataStatus().hasData ? 'Chưa có dữ liệu agent.' : NO_DATA}</div>`}</div>`;
  }

  /** Bottom-left: where the camera is, with the menu of districts and infrastructure. Bottom-right: main buildings as tiles. */
  renderJump(keepMenuOpen = false) {
    const counts = this.data.getMissionCounts();
    const badge = id => counts.get(id) ? `<i class="cf-badge" title="${counts.get(id)} việc chờ anh">${counts.get(id)}</i>` : '';
    const main = MAIN_JUMPS.map(id => this.byId.get(id)).filter(Boolean);
    const districts = this.getDistricts().filter(d => d.client);
    // Projects are listed under their client, in the order of the client list.
    const clientOf = b => this.data.getProjectClient(this.data.getProject(b.projectId));
    const order = this.data.getClients().map(c => c.id);
    const projects = this.buildings.filter(b => b.kind === 'project')
      .map((b, i) => ({b, i, c: clientOf(b)}))
      .sort((x, y) => (order.indexOf(x.c?.id) - order.indexOf(y.c?.id)) || x.i - y.i);
    const projectRows = projects.map(({b, c}, i) => `${c && c.id !== projects[i - 1]?.c?.id ? `<small>${esc(c.name)}</small>` : ''}<button data-enter="${esc(b.id)}">${esc(this.label(b))}<span>${esc(this.data.getProject(b.projectId)?.status || '')}${badge(b.id)}</span></button>`).join('');
    const infra = this.buildings.filter(b => b.kind !== 'project' && !MAIN_JUMPS.includes(b.id));
    const marketing = this.data.getWorkspacePage('marketing');

    const place = `<div class="cf-menu" data-menu="place">
        <button class="cf-chip cf-btn" data-act="menu" aria-haspopup="true" title="Khu vực: toàn cảnh, quận, hạ tầng">${icon('cube', 20)}<span class="cf-lbl">${esc(this.inside ? this.label(this.inside) : 'Campus')}</span>${icon('up', 14)}</button>
        <div class="cf-chip cf-menu-list">
          <button data-act="overview">Toàn cảnh campus</button>
          ${districts.length ? `<small>Quận</small>${districts.map(d => `<button data-district="${esc(d.id)}">${esc(d.client.name)}<span>${esc(d.landscape || '')} · ${d.projects}/${d.lots} lô</span></button>`).join('')}` : ''}
          ${infra.length ? `<small>Hạ tầng</small>${infra.map(b => `<button data-enter="${esc(b.id)}">${esc(this.label(b))}<span>${esc(this.data.getBuildingSummary(b)?.status?.label || 'Chưa kết nối')}${badge(b.id)}</span></button>`).join('')}` : ''}
        </div>
      </div>
      ${!this.inside && this.onExplorer ? `<button class="cf-chip cf-btn cf-explorer-btn" data-act="explorer" aria-pressed="${this.explorerActive}" title="Chọn nhân vật để dạo & khám phá AN PHIM World">${icon('explorer', 18)}<span class="cf-lbl">${this.explorerActive ? 'Thoát Explorer' : 'Explorer'}</span></button>` : ''}
      ${!this.inside && this.onPinView ? `<button class="cf-chip cf-btn" data-act="pinview" title="Đánh dấu & copy tọa độ góc nhìn hiện tại (phím P)">${icon('pin', 17)}</button>` : ''}
      ${this.inside ? `<button class="cf-chip cf-btn" data-act="overview" title="Esc">${icon('close', 13)} Thoát</button>` : ''}`;

    const tile = (b, t) => `<button class="cf-tile" data-enter="${esc(b.id)}" aria-pressed="${String(this.inside?.id === b.id)}" title="${esc(b.name)}">${icon(t.icon, 22)}<span>${esc(t.short || b.name)}</span>${badge(b.id)}</button>`;
    const jump = `
      ${main.map(b => tile(b, TILES[b.id])).join('')}
      ${marketing && !this.byId.has('bld:facility:marketing') ? (marketing.url
        ? `<a class="cf-tile" href="${esc(marketing.url)}" target="_blank" rel="noopener" title="Marketing (mở dashboard)">${icon('megaphone', 22)}<span>Marketing</span></a>`
        : `<span class="cf-tile" aria-disabled="true" title="Marketing: chưa có địa chỉ AN PHIM Workspace">${icon('megaphone', 22)}<span>Marketing</span></span>`) : ''}
      ${!projects.length ? '' : `<div class="cf-menu" data-menu="projects">
        <button class="cf-tile" data-act="menu" aria-haspopup="true" aria-pressed="${projects.some(({b}) => b.id === this.inside?.id)}" title="Dự án">${icon('crane', 22)}<span>Dự án</span></button>
        <div class="cf-chip cf-menu-list">${projectRows}</div>
      </div>`}`;

    for (const [slot, html] of [[this.slot.place, place], [this.slot.jump, jump]]) {
      const previous = keepMenuOpen ? slot.querySelector('.cf-menu.cf-open > .cf-menu-list') : null;
      const scrollTop = previous?.scrollTop;
      slot.innerHTML = html;
      if (scrollTop === undefined) continue;
      const list = slot.querySelector('.cf-menu > .cf-menu-list');
      if (!list) continue;
      list.parentElement.classList.add('cf-open');
      list.scrollTop = scrollTop;
    }
  }

  renderResults() {
    const q = this.query.trim().toLowerCase();
    if (!q) { this.slot.results.innerHTML = ''; return; }
    const hits = [
      ...this.buildings.filter(b => b.kind !== 'project' && b.name.toLowerCase().includes(q)).map(b => ({label: b.name, sub: 'Tòa nhà', buildingId: b.id})),
      ...this.data.search(q)
    ].slice(0, 12);
    this.slot.results.innerHTML = `<div class="cf-chip cf-results">${hits.map(h => {
      const b = this.target(h);
      return `<button ${b ? `data-enter="${esc(b.id)}"` : 'disabled'}><b>${this.text(h.label)}</b><span>${this.text(h.sub)}${b ? ` · <em>→ ${esc(this.label(b))}</em>` : ''}</span></button>`;
    }).join('') || '<div class="cf-empty">Không tìm thấy.</div>'}</div>`;
  }

  // ---- events -------------------------------------------------------------------

  renderExplorerState(active) {
    const next = !!active;
    if (next === this.explorerActive) return;
    this.explorerActive = next;
    const btn = this.slot?.place?.querySelector('.cf-explorer-btn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(next));
      const lbl = btn.querySelector('.cf-lbl');
      if (lbl) lbl.textContent = next ? 'Thoát Explorer' : 'Explorer';
    }
  }

  closeMenus() {
    this.root.querySelectorAll('.cf-menu.cf-open').forEach(m => m.classList.remove('cf-open'));
  }

  /** Spatial Glass progress pill while a newly created client district or project building is assembling. */
  showBuildProgress({label = '', stageLabel = '', progress = 0, kind = 'project', done = false} = {}) {
    const el = this.slot?.buildToast;
    if (!el) return;
    if (this._buildHideTimer) { clearTimeout(this._buildHideTimer); this._buildHideTimer = null; }
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    const prefix = kind === 'district' ? 'Khởi tạo quận' : 'Thi công dự án';
    el.dataset.tone = done ? 'ok' : (kind === 'district' ? 'teal' : 'warn');
    el.innerHTML = `<div class="cf-build-row"><b>${done ? '✓ Hoàn tất · ' : prefix + ' · '}${esc(label)}</b><span class="cf-build-pct">${pct}%</span></div>
      <div class="cf-build-stage">${esc(done ? 'Đã bàn giao vào bản đồ campus' : stageLabel)}</div>
      <div class="cf-bar" data-tone="${done ? 'ok' : ''}"><i style="width:${pct}%"></i></div>`;
    el.classList.add('cf-show');
    if (done) {
      this._buildHideTimer = setTimeout(() => { el.classList.remove('cf-show'); this._buildHideTimer = null; }, 1800);
    }
  }

  onClick(e) {
    const enter = e.target.closest('[data-enter]');
    if (enter) {
      const b = this.byId.get(enter.dataset.enter);
      this.closeMenus();
      if (this.query) { this.root.querySelector('[data-search]').value = this.query = ''; this.renderResults(); }
      if (b) this.onEnterBuilding(b);
      return;
    }
    const district = e.target.closest('[data-district]');
    if (district) {
      const d = this.getDistricts().find(x => x.id === district.dataset.district);
      this.closeMenus();
      if (d) this.onEnterDistrict?.(d);
      return;
    }
    const pane = e.target.closest('[data-pane]')?.dataset.pane;
    if (pane) {
      this.slot[pane].classList.toggle('cf-open');
      this.lastPane = pane;
      this.fitPanes();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'overview') {
      this.closeMenus();
      this.onOverview();
    } else if (act === 'explorer') {
      this.closeMenus();
      this.onExplorer?.();
    } else if (act === 'pinview') {
      this.onPinView?.();
    } else if (act === 'missions') {
      this.missionsOpen = !this.missionsOpen;
      localStorage.setItem(MISSIONS_KEY, this.missionsOpen ? '1' : '0');
      this.renderDock();
    } else if (act === 'reload') {
      const chip = e.target.closest('[data-act]');
      chip.setAttribute('aria-busy', 'true');
      this.data.load(true).finally(() => this.renderDataState());
    } else if (act === 'money') {
      this.hideMoney = !this.hideMoney;
      localStorage.setItem(HIDE_MONEY_KEY, this.hideMoney ? '1' : '0');
      document.body.classList.toggle('cf-hide-money', this.hideMoney);
      this.render();
      this.onMoneyToggle?.();
    } else if (act === 'supabase-auth') {
      const st = this.data?.getAuthState?.();
      if (!st?.configured) return;
      if (st.signedIn) {
        this.data.signOut().then(() => this.renderControls()).catch(() => {});
      } else {
        this.openAuthModal();
      }
      this.closeMenus();
    } else if (act === 'close-modal') {
      this.closeNewProjectModal();
    } else if (act === 'building-click') {
      const next = !(window.buildingClickEnabled !== false);
      if (window.setBuildingClickEnabled) window.setBuildingClickEnabled(next);
      else {
        window.buildingClickEnabled = next;
        try { localStorage.setItem(BUILDING_CLICK_KEY, next ? '1' : '0'); } catch {}
        this.renderControls();
      }
    } else if (act === 'showcase') {
      this.cleanShowcase = !this.cleanShowcase;
      localStorage.setItem(CLEAN_SHOWCASE_KEY, this.cleanShowcase ? '1' : '0');
      document.body.classList.toggle('cf-clean-showcase', this.cleanShowcase);
      this.renderControls();
    } else if (act === 'night') {
      this.audio?.playClick();
      this.dayNight.setNight(!this.dayNight.night);
    } else if (act === 'sound') {
      this.audio?.toggle();
      this.renderSound();
    } else if (act === 'night-auto') {
      this.dayNight.setAuto(!this.dayNight.auto);
    } else if (act === 'close-settings') {
      this.closeMenus();
    } else if (act === 'gfx-reset') {
      window.__postPipeline?.resetDefaults?.();
    } else if (act === 'tools') {
      document.body.classList.toggle('cf-tools');
      this.renderControls();
      this.layoutTools();
      this.fitPanes();
    } else if (act === 'menu') {
      const menu = e.target.closest('.cf-menu');
      const open = menu.classList.contains('cf-open');
      this.closeMenus();
      menu.classList.toggle('cf-open', !open);
      if (!open && menu.dataset.menu === 'search') menu.querySelector('[data-search]').focus();
      if (!open && menu.dataset.menu === 'settings') this.layoutSettings();
    }
  }
}
