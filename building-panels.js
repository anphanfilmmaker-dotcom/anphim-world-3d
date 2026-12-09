/**
 * building-panels.js
 * Inside a building (approved sketches 2-8): the left panel shows what needs the owner
 * (key numbers, pending work, agents working there), the right panel is for looking things up
 * (lists, the selected item, buttons that open the matching Workspace dashboard page).
 * View only. Every value comes from dataConnector.getBuildingView(); the 3D room is built from
 * the same view model. Mounted inside the cockpit frame so both share one look.
 */

import { approvedFloorsFor } from './approved-floor-plans.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

const PRIORITY = {
  high: {label: 'CAO', tone: 'alert'},
  medium: {label: 'T.BÌNH', tone: 'warn'},
  low: {label: 'THẤP', tone: 'info'}
};
const STATUS_TONE = {'Đang làm': 'ok', 'Chờ feedback': 'warn', 'Cần revise': 'alert', 'Tạm dừng': 'alert', 'Hoàn thành': 'done'};
const POST_STATUS = {
  pending: {label: 'CHỜ DUYỆT', tone: 'warn', filter: 'Chờ duyệt'},
  approved: {label: 'ĐÃ DUYỆT', tone: 'info', filter: 'Đã duyệt'},
  published: {label: 'ĐÃ ĐĂNG', tone: 'ok', filter: 'Đã đăng'}
};
const NONE = '<span class="bp-none">Chưa kết nối</span>';

const STYLE = `
#cockpit-frame-root{
.bp-side{opacity:0;pointer-events:none}
.bp-left{left:var(--cf-pad);transform:translateX(-24px)}
.bp-right{right:var(--cf-pad);transform:translateX(24px)}
&.bp-open .bp-side{opacity:1;pointer-events:auto;transform:none}
&.bp-open{--cf-side:clamp(min(182px, 25vw), 19vw, 308px)}
&.bp-open>.cf-left,&.bp-open>.cf-right,&.cf-building .bp-side{opacity:0;pointer-events:none}
&.bp-open>.cf-left *{pointer-events:none}
&:not(.bp-open) .bp-side *{pointer-events:none}
.bp-side .cf-panel{flex:0 1 auto;overflow:hidden}
.bp-title{margin:0;font-size:17px;font-weight:900;line-height:1.2;text-transform:uppercase;letter-spacing:.02em}
.bp-subtitle{color:var(--cf-mute);font-size:11px;margin:2px 0 4px}
.bp-sec{margin:12px 0 7px;display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:10.5px;font-weight:900;letter-spacing:.14em;text-transform:uppercase;color:var(--cf-teal)}
.bp-sec small{font-size:10.5px;letter-spacing:0;text-transform:none;color:var(--cf-mute);font-weight:700}
.bp-tiles{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.bp-tiles.bp-3{grid-template-columns:1fr 1fr 1fr}
.bp-tile{padding:8px 10px;border-radius:12px;background:rgba(255,255,255,.065);border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 1px 0 rgba(255,255,255,.10);min-width:0;container-type:inline-size}
.bp-tile small{display:block;font-size:8.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--cf-mute)}
.bp-tile b{display:block;font-size:min(15px,calc(100cqw / var(--bp-len,1)));font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums;margin-top:2px}
.bp-tile[data-tone=warn] small,.bp-tile[data-tone=warn] b{color:var(--cf-warn)}
.bp-tile[data-tone=alert] small,.bp-tile[data-tone=alert] b{color:var(--cf-alert)}
.bp-none{color:var(--cf-mute);font-weight:700;font-size:11px}
.bp-box{padding:9px 11px;border-radius:12px;background:rgba(255,255,255,.065);border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 1px 0 rgba(255,255,255,.09);font-size:12px;line-height:1.38}
.bp-box[data-tone=warn]{border-color:rgba(255,179,71,.65);background:rgba(247,148,29,.10)}
.bp-rowbtn{display:block;width:100%;padding:8px 10px;margin-bottom:6px;border-radius:12px;background:rgba(255,255,255,.065);border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 1px 0 rgba(255,255,255,.09);font-size:12px;transition:background .14s ease,border-color .14s ease,transform .14s ease}
button.bp-rowbtn:hover{background:rgba(255,255,255,.13);border-color:rgba(255,179,71,.62);transform:translateX(2px)}
.bp-rowbtn[aria-pressed=true]{border-color:rgba(255,179,71,.78);background:rgba(247,148,29,.14)}
.bp-rowbtn small{display:block;color:var(--cf-mute);font-size:10.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.bp-amt{font-weight:900;white-space:nowrap;font-variant-numeric:tabular-nums}
.bp-amt[data-tone=out]{color:var(--cf-accent-hi)}
.bp-amt[data-tone=in]{color:var(--cf-ok)}
.bp-chips{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px}
.bp-chip,.bp-chips select{height:27px;padding:0 10px;border-radius:99px;background:rgba(255,255,255,.075);border:1px solid rgba(255,255,255,.14);font:inherit;font-size:11px;font-weight:800;color:var(--cf-text);max-width:100%;transition:background .14s ease,border-color .14s ease,color .14s ease}
.bp-chip:hover,.bp-chips select:hover{background:rgba(255,255,255,.15);border-color:rgba(255,255,255,.26)}
.bp-chips select option{color:#111}
/* Floating Spatial Glass Segmented Floor Switcher */
.bp-storeys{position:absolute;z-index:5;top:72px;left:50%;transform:translateX(-50%);justify-content:center;max-width:calc(100% - 32px);gap:4px;padding:4px;border-radius:99px;background:rgba(16,25,32,.84);background-image:linear-gradient(168deg,rgba(31,47,58,.80) 0%,rgba(14,22,29,.90) 100%);border:1px solid rgba(255,255,255,.18);box-shadow:inset 0 1px 0 rgba(255,255,255,.26),0 12px 30px rgba(0,0,0,.36);backdrop-filter:blur(12px) saturate(160%);-webkit-backdrop-filter:blur(12px) saturate(160%);pointer-events:auto}
.bp-storeys:empty{display:none}
.bp-storeys button{pointer-events:auto;height:30px;padding:0 14px;border-radius:99px;background:transparent;border:1px solid transparent;box-shadow:none;font-size:11.5px;font-weight:800;letter-spacing:.02em;color:var(--cf-text)}
.bp-storeys button:hover:not([aria-pressed=true]){background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.14)}
#cockpit-frame-root.cf-building .bp-storeys{display:none}
.bp-chip[aria-pressed=true]{background:linear-gradient(155deg,#ffae42 0%,#f08214 100%);color:#172125;border-color:rgba(255,255,255,.38);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 4px 14px rgba(247,148,29,.34);text-shadow:none}
.bp-table{width:100%;border-collapse:collapse;font-size:11px}
.bp-table th{font-size:9px;color:var(--cf-mute);font-weight:800;padding:2px 0;text-align:center}
.bp-table th:first-child,.bp-table td:first-child{text-align:left;max-width:128px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:800}
.bp-table td{text-align:center;padding:3px 0;border-top:1px solid rgba(255,255,255,.06)}
.bp-table tr{cursor:pointer}
.bp-table tr[aria-selected=true] td{background:rgba(247,148,29,.16)}
.bp-yes{color:var(--cf-ok)}.bp-no{color:var(--cf-alert)}.bp-unk{color:var(--cf-mute)}
.bp-ms{display:flex;align-items:center;gap:7px;padding:3px 0;font-size:12px}
.bp-ms i{width:9px;height:9px;border-radius:50%;border:2px solid var(--cf-mute);flex:none}
.bp-ms[data-state=done]{color:var(--cf-mute);text-decoration:line-through}
.bp-ms[data-state=done] i{background:var(--cf-ok);border-color:var(--cf-ok)}
.bp-ms[data-state=current]{color:var(--cf-warn);font-weight:800}
.bp-ms[data-state=current] i{border-color:var(--cf-warn)}
.bp-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:3px;text-align:center;font-size:10.5px}
.bp-cal span{color:var(--cf-mute);font-size:9px;font-weight:800}
.bp-cal button{padding:3px 0 2px;border-radius:7px;background:var(--cf-bg2);border:1px solid transparent;text-align:center;min-height:30px}
.bp-cal button[data-today=true]{border-color:var(--cf-accent);color:var(--cf-accent);font-weight:900}
.bp-cal button[aria-pressed=true]{background:rgba(247,148,29,.25)}
.bp-cal em{display:flex;justify-content:center;gap:2px;height:5px;margin-top:2px}
.bp-cal em i{width:5px;height:5px;border-radius:50%;background:var(--cf-info)}
.bp-cal em i[data-tone=alert]{background:var(--cf-alert)}.bp-cal em i[data-tone=warn]{background:var(--cf-warn)}.bp-cal em i[data-tone=idle]{background:var(--cf-mute)}
.bp-posts{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.bp-post{padding:8px;border-radius:10px;background:var(--cf-bg2);border:1px solid var(--cf-line);font-size:11px;min-width:0}
.bp-post b{display:block;font-size:10.5px;margin-bottom:4px}
.bp-post .bp-img{height:54px;border-radius:7px;margin:6px 0;background:rgba(255,255,255,.08) center/cover;display:grid;place-items:center;color:var(--cf-mute);font-size:9.5px}
.bp-post p{margin:0 0 6px;font-weight:600;line-height:1.3}
.bp-post .cf-btn{height:26px;padding:0 8px;border-radius:8px;background:rgba(255,255,255,.08);border:1px solid var(--cf-line);font-size:10.5px;white-space:normal;justify-content:center}
.bp-search{width:100%;height:28px;padding:0 10px;margin-bottom:7px;border-radius:99px;background:var(--cf-bg2);border:1px solid var(--cf-line);font:inherit;font-size:11.5px;color:var(--cf-text)}
.bp-rowbtn[data-tone=alert]{border-color:var(--cf-alert)}
.bp-rowbtn[data-tone=warn]{border-color:rgba(247,148,29,.7)}
.bp-kv{display:flex;justify-content:space-between;gap:10px;padding:3px 0;font-size:12px}
.bp-kv b{text-align:right}
.bp-flash{animation:bp-flash 1.4s ease-out}
}
@keyframes bp-flash{0%,40%{box-shadow:0 0 0 2px var(--cf-accent);background:rgba(247,148,29,.22)}100%{box-shadow:0 0 0 2px transparent}}
body.cf-tools #cockpit-frame-root .bp-storeys{top:var(--cf-tools-top,166px)}
body.bp-open #cockpit-hud-root{display:none!important}
`;

// A clicked object whose own entry is not listed (filtered out, past the cap) focuses the list it belongs to.
const FOCUS_LIST = {project: 'projects', mission: 'missions', entry: 'ledger', post: 'posts', event: 'month'};

export class BuildingPanels {
  /**
   * @param {object} o
   * @param {object} o.dataConnector  the shared dataConnector
   * @param {object} o.frame          the CockpitFrame (shared look, money masking, dashboard links, building jumps)
   */
  constructor({dataConnector, frame}) {
    this.data = dataConnector;
    this.frame = frame;
    this.building = null;
    this.state = {};
    this.onStorey = null;
    this.currentFloor = 0;
    this.onCalendarDay = null;
    this.onCalendarWindow = null;
    this.storeys = document.createElement('div');
    this.storeys.className = 'bp-chips bp-storeys';
    this.storeys.setAttribute('role', 'group');
    this.storeys.setAttribute('aria-label', 'Tầng đang xem');
    this.storeys.addEventListener('click', e => this.onClick(e));
    frame.root.appendChild(this.storeys);
    const style = document.createElement('style');
    style.id = 'building-panels-style';
    style.textContent = STYLE;
    document.head.appendChild(style);
    const side = (cls, label) => {
      const el = document.createElement('div');
      el.className = `cf-side bp-side ${cls}`;
      el.setAttribute('role', 'complementary');
      el.setAttribute('aria-label', label);
      el.innerHTML = '<div class="cf-panel"><div class="cf-scroll"></div></div>';
      frame.root.appendChild(el);
      return el.querySelector('.cf-scroll');
    };
    this.left = side('bp-left', 'Tình trạng và việc cần anh');
    this.right = side('bp-right', 'Chi tiết để tra cứu');
    for (const el of [this.left, this.right]) {
      el.addEventListener('click', e => this.onClick(e));
      el.addEventListener('change', e => this.onChange(e));
      el.addEventListener('input', e => this.onInput(e));
      el.addEventListener('compositionstart', () => clearTimeout(this.typing));
      el.addEventListener('compositionend', e => this.onInput(e));
    }
    this.setOpen(false);
  }

  /** Opens the panels for a building; returns false (panels closed) when it has no approved interior. */
  show(building) {
    if (building?.id !== this.building?.id) this.state = {};
    this.building = building;
    return this.render();
  }

  /** The storeys the open building offers, and the one on screen; more than one shows the storey buttons. */
  setStoreys(indices, current) {
    if (current !== this.currentFloor) delete this.state.workstationAgent;
    this.currentFloor = current;
    if (this.building?.id === 'bld:facility:bank') {
      this.state.tab = current === 0 ? 'expenses' : 'incomes';
    }
    const focused = this.storeys.contains(document.activeElement);
    this.storeys.innerHTML = indices.length > 1 ? indices.map(i =>
      `<button class="bp-chip" data-storey="${i}" aria-pressed="${i === current}">Tầng ${i + 1}</button>`).join('') : '';
    if (focused) this.storeys.querySelector('[aria-pressed="true"]')?.focus({preventScroll: true});
    if (this.building) this.render();
  }

  hide() {
    this.building = null;
    this.setOpen(false);
  }

  cameraAspect() {
    const {root} = this.frame;
    if (!root.classList.contains('bp-open')) return root.clientWidth / root.clientHeight;
    const left = this.left.closest('.bp-side'), right = this.right.closest('.bp-side');
    // Use the settled layout, not the panels' current positions during the slide-in.
    return Math.max(1, right.offsetLeft - left.offsetLeft - left.offsetWidth - 24) / root.clientHeight;
  }

  /** Closed panels stay in the page for the slide animation, so they must not take clicks or focus. */
  setOpen(open) {
    this.frame.root.classList.toggle('bp-open', open);
    document.body.classList.toggle('bp-open', open);
    for (const el of [this.left, this.right]) el.closest('.bp-side').inert = !open;
  }

  render() {
    const v = this.building && this.data.getBuildingView(this.building, {focusedProjectId: this.state.focusedProjectId});
    this.setOpen(!!v);
    if (!v) return false;
    this.view = v;
    const keep = [this.left.scrollTop, this.right.scrollTop];
    const rooms = approvedFloorsFor(v.id)?.[this.currentFloor]?.rooms;
    const marketing = v.type === 'ai' && this.frame.buildings.find(b => b.id === 'bld:facility:marketing');
    const floorRooms = rooms?.length ? this.sec(`Mặt bằng · Tầng ${this.currentFloor+1}`) + rooms.map(room =>
      `<div class="bp-rowbtn" data-focus="room:${esc(room.key)}"><b>${esc(room.title)}</b>
        ${room.missing || !v.connected || (room.key === 'marketing' && !v.posts) ? `<small>${esc(room.missing || 'Chưa kết nối')}</small>` : ''}
        ${room.key === 'marketing' && marketing ? `<button class="cf-btn" data-enter="${esc(marketing.id)}">Xem bài Marketing →</button>` : ''}</div>`
    ).join('') : '';
    const typing = document.activeElement?.matches?.('.bp-side [data-filter]') && document.activeElement;
    const head = `<h2 class="bp-title">${esc(v.title)}</h2><div class="bp-subtitle">${esc(v.subtitle)}</div>`;
    const workstation = this.workstationAgent(v);
    if (!v.connected && v.type !== 'schedule' && !v.facility) {
      this.left.innerHTML = head + workstation + `<div class="cf-empty">Chưa kết nối.</div>` + floorRooms;
      this.right.innerHTML = this.sec('Chi tiết') + `<div class="cf-empty">Chưa kết nối.</div>` + this.actions(this.open(v.page, 'Mở dashboard'));
      return true;
    }
    const [l, r] = this[v.type](v);
    this.left.innerHTML = head + workstation + l + floorRooms;
    this.right.innerHTML = `<div class="cf-h"><span>Chi tiết</span><small>bấm một dòng để mở đúng chỗ</small></div>` + r;
    this.left.scrollTop = keep[0];
    this.right.scrollTop = keep[1];
    if (typing) {
      const box = this.frame.root.querySelector(`.bp-side [data-filter="${typing.dataset.filter}"]`);
      box?.focus({preventScroll: true});
      if (box?.matches('input')) box.setSelectionRange(typing.selectionStart, typing.selectionEnd);
    }
    return true;
  }

  /** Scrolls to and flashes the panel section an object clicked in the 3D room stands for. */
  focus(f) {
    if (!f) return;
    if (f.section === 'calendar-day') return this.selectCalendarDay(f.id);
    if (this.view?.type === 'hq' && f.section === 'project' && f.id != null && f.id !== this.state.focusedProjectId) {
      this.state.focusedProjectId = f.id;
      this.render();
    }
    const root = this.frame.root;
    const findItem = () => f.id != null && root.querySelector(`.bp-side [data-focus="${f.section}:${CSS.escape(String(f.id))}"]`);
    if (!findItem() && (this.state.q || this.state.only)) {
      // the row is filtered out of the list: drop the filter so the click still lands on it
      this.state.q = this.state.only = null;
      this.render();
    }
    if (f.section === 'agent' && f.id != null) {
      const id = String(f.id);
      if (this.state.workstationAgent !== id) {
        const selected = findItem() ? undefined : id;
        if (selected !== this.state.workstationAgent) {
          this.state.workstationAgent = selected;
          this.render();
        }
      }
    }
    const find = () => findItem()
      || root.querySelector(`.bp-side [data-focus="${f.section}"]`)
      || (FOCUS_LIST[f.section] && root.querySelector(`.bp-side [data-focus="${FOCUS_LIST[f.section]}"]`));
    let el = find();
    if (!el) return;
    // picking re-renders the panel, so scroll to and flash the row drawn after it
    if (el.matches('tr[data-set]') || (el.matches('.bp-pick') && el.getAttribute('aria-pressed') !== 'true')) {
      el.click();
      el = find();
      if (!el) return;
    }
    el.scrollIntoView({block: 'nearest'});
    el.classList.remove('bp-flash');
    void el.offsetWidth;
    el.classList.add('bp-flash');
  }

  // ---- pieces --------------------------------------------------------------------

  calendar() {
    return this.data.getScheduleWindow(this.state.calendarStart);
  }

  selectedCalendarDay(calendar) {
    return calendar.days.find(d => d.key === this.state.day)
      || calendar.days.find(d => d.isToday) || calendar.days[0];
  }

  selectCalendarDay(key) {
    if (this.view?.type !== 'schedule' || !this.calendar().days.some(d => d.key === key)) return;
    const focused = document.activeElement?.dataset?.calendarDay != null;
    this.state.day = key;
    this.render();
    this.onCalendarDay?.(key);
    if (focused) this.right.querySelector(`[data-calendar-day="${key}"]`)?.focus({preventScroll:true});
  }

  sec(title, note, focus) {
    return `<div class="bp-sec"${focus ? ` data-focus="${focus}"` : ''}><span>${esc(title)}</span>${note != null ? `<small>${esc(note)}</small>` : ''}</div>`;
  }

  tiles(items, cols = 2) {
    return `<div class="bp-tiles${cols === 3 ? ' bp-3' : ''}" data-focus="kpi">${items.map(t =>
      // --bp-len: text length in ems (bold digits are about 0.7em wide), so a long amount shrinks to fit instead of being cut off
      `<div class="bp-tile" data-tone="${t.tone || ''}"><small>${esc(t.label)}</small><b style="--bp-len:${(String(t.value ?? '').length * 0.7).toFixed(1)}">${t.value == null ? NONE : t.money ? esc(this.frame.money(t.value)) : esc(t.value)}</b></div>`).join('')}</div>`;
  }

  open(page, text, primary) {
    return page ? this.frame.link(page, text, 'cf-btn' + (primary ? ' cf-primary' : '')) : '';
  }

  extLink(url, text, primary, disabledTitle) {
    const live = this.data.liveUrl(url);
    return this.frame.link({url: live}, text, 'cf-btn' + (primary ? ' cf-primary' : ''), disabledTitle);
  }

  actions(...buttons) {
    return `<div class="cf-actions">${buttons.join('')}</div>`;
  }

  mission(m, here) {
    const pr = PRIORITY[m.priority] || PRIORITY.low;
    const b = this.frame.target(m);
    const away = b && b.id !== this.building.id;
    const go = away ? '→ Đến tòa ' + esc(this.frame.label(b)) : here || '';
    return `<button class="cf-mission" data-tone="${pr.tone}" ${away ? `data-enter="${esc(b.id)}"` : 'disabled'} data-focus="mission:${esc(m.id)}">
      <span class="cf-row"><span class="cf-tag" data-tone="${pr.tone}">${pr.label}</span><span class="cf-proj cf-fill">${esc(m.project?.name || '')}</span>
        ${m.tag ? `<span class="cf-tag" data-tone="${m.tag === 'Cần Input' ? 'warn' : 'done'}">${esc(m.tag)}</span>` : ''}${m.time ? `<span class="cf-time">${esc(m.time)}</span>` : ''}</span>
      <span class="cf-title">${this.frame.text(m.title)}</span>${go ? `<span class="cf-go">${go}</span>` : ''}</button>`;
  }

  missions(list, title, empty, here) {
    return this.sec(title, list.length + ' việc', 'missions') + (list.map(m => this.mission(m, here)).join('') || `<div class="cf-empty">${empty}</div>`);
  }

  agents(list, empty) {
    return this.sec('Đang làm việc tại đây', null, 'agents') + (list.map(a => this.agent(a)).join('') || `<div class="cf-empty">${empty}</div>`);
  }

  workstationAgent(v) {
    const id = this.state.workstationAgent;
    if (id == null) return '';
    const matches = a => String(a.id) === id;
    const agent = v.aiAgents?.find(matches) ?? v.agents?.find(matches);
    return this.sec('Agent tại bàn làm việc') + (agent ? this.agent(agent) :
      `<div class="cf-empty" data-focus="agent:${esc(id)}">Chưa có thông tin chi tiết về agent này.</div>`);
  }

  agent(a) {
    return `<div class="cf-agent" data-focus="agent:${esc(a.id)}">
      <div class="cf-row"><b>${esc(a.name)}</b>${a.active ? '<span class="cf-tag" data-tone="ok">ACTIVE</span>' : ''}<span class="cf-fill"></span><span class="cf-time">${a.loadPct != null ? esc(a.loadPct) + '%' : 'chưa có dữ liệu'}</span></div>
      <p>${esc([a.role, a.task].filter(Boolean).join(' · '))}</p>
      <div class="cf-bar" data-tone="ok"><i style="width:${Math.max(0, Math.min(100, Number(a.loadPct) || 0))}%"></i></div></div>`;
  }

  // ---- one method per building type: returns [leftHtml, rightHtml] ------------------

  hq(v) {
    const {open, done} = v.allMissions;
    const left = this.sec('Tình trạng & việc cần anh') +
      this.tiles([{label: 'Việc cần hoàn thành', value: open.length, tone: open.length ? 'warn' : ''}, {label: 'Đã xong hôm nay', value: done.length}]) +
      this.missions(open, 'Nhiệm vụ', 'Không còn việc nào chờ anh.') +
      done.map(m => `<div class="cf-done">${this.frame.text(m.title)}${m.project ? ' (' + esc(m.project.name) + ')' : ''}</div>`).join('') +
      this.agents(v.agents, 'Chưa có agent nào được gán cho tòa AN PHIM.');
    const mismatch = v.runningKpi == null ? '' : `<div class="bp-box" data-tone="warn" style="margin-bottom:6px">Số liệu lệch nhau: chỉ số dashboard báo <b>${esc(v.runningKpi)}</b> dự án đang chạy, danh sách dự án có <b>${v.projects.length}</b> dự án ở trạng thái Đang làm.</div>`;
    const projects = v.focusedProject ? [...v.projects, v.focusedProject] : v.projects;
    const right = this.sec('Tổng quan dự án', v.projects.length + (v.runningKpi == null ? ' đang chạy' : ' trong danh sách'), 'projects') + mismatch + projects.map(p => {
      const b = this.frame.buildings.find(x => x.kind === 'project' && this.data.getProject(x.projectId)?.id === p.id);
      return `<button class="bp-rowbtn" data-focus="project:${esc(p.id)}" ${b ? `data-enter="${esc(b.id)}" title="→ Đến tòa ${esc(p.name)}"` : 'disabled title="Dự án này chưa có tòa trên campus"'}>
        <span class="cf-row"><b class="cf-fill">${esc(p.name)}</b><span class="bp-amt">${esc(this.frame.money(p.budgetFormatted))}</span></span>
        ${p.progress != null ? `<div class="cf-bar" data-tone="ok" style="margin:5px 0"><i style="width:${p.progress}%"></i></div>` : ''}
        <small>${esc(p.client)} · ${this.frame.text(p.nextaction || p.status)}</small></button>`;
    }).join('') + this.actions(this.open(v.page, 'Mở Tổng quan bên dashboard', true), this.open(v.schedulePage, 'Mở Lịch'));
    return [left, right];
  }

  bank(v) {
    const f = v.finance, st = this.state;
    const tab = st.tab || (this.currentFloor === 0 ? 'expenses' : 'incomes');
    const left = this.sec('Tình trạng & việc cần anh') + this.tiles([
      {label: 'Tiền mặt sẵn có', value: f.cash, money: true}, {label: 'Khoản thu dự kiến', value: f.receivable, money: true},
      {label: 'Tổng chi tiêu', value: f.totalExpense, money: true, tone: 'warn'}, {label: 'Ước tính lợi nhuận', value: f.profit, money: true}]) +
      this.missions(v.missions, 'Cần anh xử lý', 'Không có khoản nào chờ anh.', 'Bổ sung bên trang Tài chính của dashboard') +
      this.agents(v.agents, 'Chưa có agent nào được gán cho Ngân hàng.') +
      this.sec('Phân bổ chi phí', 'theo danh mục', 'flow') + (f.categories.map(c => `<div class="cf-agent">
        <div class="cf-row"><b class="cf-fill">${esc(c.name)}</b><span class="cf-time">${esc(this.frame.money(c.amountFormatted))} · ${c.pct}%</span></div>
        <div class="cf-bar"><i style="width:${c.pct}%"></i></div></div>`).join('') || '<div class="cf-empty">Chưa có khoản chi nào.</div>');
    const all = tab === 'expenses' ? f.expenses : f.incomes;
    const filters = [['month', 'Tất cả tháng', e => String(e.date || '').slice(3)], ['project', 'Tất cả dự án', e => this.data.getProject(e.projectId)?.name],
      ['category', 'Tất cả danh mục', e => e.category], ['method', 'PT thanh toán', e => e.method]];
    const rows = all.filter(e => filters.every(([k, , get]) => !st[k] || get(e) === st[k]));
    const total = this.data.formatMoney(rows.reduce((s, e) => s + (Number(e.amount) || 0), 0));
    const right = `<div class="bp-chips" data-focus="ledger">
        <button class="bp-chip" data-set="tab" data-val="expenses" aria-pressed="${tab === 'expenses'}">Khoản chi (${f.expenses.length})</button>
        <button class="bp-chip" data-set="tab" data-val="incomes" aria-pressed="${tab === 'incomes'}">Khoản thu (${f.incomes.length})</button></div>
      <div class="bp-chips">${filters.map(([k, label, get]) => {
        const values = [...new Set(all.map(get).filter(Boolean))];
        return values.length ? `<select data-filter="${k}" aria-label="${label}"><option value="">${label}</option>${values.map(x => `<option${st[k] === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>` : '';
      }).join('')}</div>
      <div class="bp-subtitle">${tab === 'expenses' ? 'Tổng chi lọc' : 'Tổng thu lọc'}: <b>${esc(this.frame.money(total))}</b></div>
      ${rows.map(e => `<div class="bp-rowbtn" data-focus="entry:${esc(e.id)}"><span class="cf-row"><b class="cf-fill">${esc(e.description)}</b><span class="bp-amt" data-tone="${tab === 'expenses' ? 'out' : 'in'}">${esc(this.frame.money(e.amountFormatted))}</span></span>
        <small>${esc([e.date, e.category, e.method, this.data.getProject(e.projectId)?.name].filter(Boolean).join(' · '))}</small></div>`).join('') || '<div class="cf-empty">Không có khoản nào khớp bộ lọc.</div>'}
      ${this.sec('Theo dõi dòng tiền', 'Ngày · Tháng · Năm')}<div class="bp-subtitle">${v.page?.url ? 'Xem biểu đồ thu chi bên dashboard.' : 'Chưa kết nối dashboard Tài chính.'}</div>
      ${this.jump(v.reserveId, 'Kho dự trữ · Quỹ Saving')}
      ${this.actions(this.open(v.page, 'Mở Tài chính bên dashboard', true))}`;
    return [left, right];
  }

  documents(v) {
    const b = v.board;
    const sel = b.rows.find(r => r.project.id === this.state.project) || b.rows[0];
    const left = this.sec('Tình trạng & việc cần anh') + this.tiles([
      {label: 'Dự án thiếu giấy tờ', value: b.missingCount, tone: b.missingCount ? 'warn' : ''}, {label: 'Đầy đủ giấy tờ', value: b.completeCount},
      {label: 'Dự án chưa ký', value: b.unsignedCount, tone: b.unsignedCount ? 'alert' : ''}, {label: 'Hóa đơn chờ duyệt', value: b.invoicesPending}]) +
      this.missions(v.missions, 'Cần anh xử lý', 'Không có hồ sơ nào chờ anh.', 'Duyệt bên trang Giấy tờ của dashboard') +
      this.agents(v.agents, 'Chưa có agent nào được gán cho tòa Giấy tờ.');
    const mark = s => s === true ? '<span class="bp-yes">✓</span>' : s === false ? '<span class="bp-no">✗</span>' : '<span class="bp-unk">–</span>';
    const own = sel && this.frame.buildings.find(x => x.kind === 'project' && this.data.getProject(x.projectId) === sel.project);
    const right = this.sec('Bảng theo dõi hồ sơ', `${b.missingCount} thiếu · ${b.completeCount} đầy đủ`, 'board') +
      `<table class="bp-table" data-focus="missing"><tr><th>DỰ ÁN</th>${b.papers.map(p => `<th title="${esc(p.label)}">${esc(p.short)}</th>`).join('')}</tr>
        ${b.rows.map(r => `<tr data-set="project" data-val="${esc(r.project.id)}" data-focus="project:${esc(r.project.id)}" aria-selected="${r === sel}" title="${esc(r.project.name)}"><td>${esc(r.project.name)}</td>${r.slots.map(s => `<td>${mark(s)}</td>`).join('')}</tr>`).join('')}</table>
      <div class="bp-subtitle">BG = Báo giá · HĐ = Hợp đồng · R1–R3 = VAT R1–R3 · ✗ = còn thiếu</div>` +
      (sel ? this.sec('Đang chọn: ' + sel.project.name, `${sel.project.client} · ${sel.known ? sel.have + '/' + b.papers.length + ' giấy tờ' : 'chưa kết nối'}`) +
        `<div class="bp-box" data-tone="${sel.missing.length ? 'warn' : ''}">${sel.missing.length ? 'Thiếu: ' + esc(sel.missing.join(', ')) : sel.complete ? 'Đầy đủ giấy tờ' : sel.known ? `Có ${sel.have}/${b.papers.length} giấy tờ, phần còn lại chưa có dữ liệu` : 'Chưa có dữ liệu giấy tờ của dự án này'}</div>
        <div class="bp-box" style="margin-top:6px">${sel.project.note ? this.frame.text(sel.project.note) : '<span class="bp-none">Chưa có ghi chú</span>'}</div>` : '') +
      this.actions(this.open(v.page, 'Mở Giấy tờ bên dashboard', true),
        this.extLink(sel?.project.driveUrl, 'Mở Drive của dự án', false, 'Dự án chưa có link Drive trong dữ liệu'),
        own ? `<button class="cf-btn" data-enter="${esc(own.id)}">→ Đến tòa ${esc(sel.project.name)}</button>` : '');
    return [left, right];
  }

  project(v) {
    const p = v.project, ms = v.milestones;
    const docs = this.frame.byId.get('bld:facility:documents');
    const left = `<div class="bp-chips">${[p.client, p.type].filter(Boolean).map(x => `<span class="cf-tag" data-tone="done">${esc(String(x).toUpperCase())}</span>`).join('')}
        <span class="cf-tag" data-tone="${STATUS_TONE[p.status] || 'info'}">${esc(String(p.status || '').toUpperCase())}</span></div>` +
      this.tiles([{label: 'Tổng ngân sách', value: p.budgetFormatted, money: true}, {label: 'Đã nhận', value: p.receivedFormatted, money: true, tone: 'warn'},
        {label: 'Deadline', value: p.duedate}, {label: 'Mốc đã xong', value: ms.length ? `${v.doneCount}/${ms.length} · ${v.progress}%` : null}]) +
      this.sec('Việc cần làm tiếp theo', null, 'next') + `<div class="bp-box" data-tone="warn">${p.nextaction ? this.frame.text(p.nextaction) : '<span class="bp-none">Chưa có việc tiếp theo</span>'}</div>` +
      (v.missions.length ? this.missions(v.missions, 'Cần anh xử lý', '') : '') +
      this.sec('Giấy tờ', !v.papers?.known ? 'chưa kết nối' : v.papers.missing.length ? 'Thiếu ' + v.papers.missing.length : v.papers.complete ? 'Đầy đủ' : 'chưa đủ dữ liệu', 'papers') +
      `<button class="bp-rowbtn" ${docs ? `data-enter="${esc(docs.id)}"` : 'disabled'}><span class="cf-row"><span class="cf-fill">${v.papers?.missing.length ? 'Thiếu: ' + esc(v.papers.missing.join(', ')) : 'Báo giá · Hợp đồng · VAT R1–R3 · BBTL'}</span><span class="cf-go">→ Giấy tờ</span></span></button>` +
      this.sec('Ghi chú') + `<div class="bp-subtitle">${p.note ? this.frame.text(p.note) : 'Chưa có ghi chú.'}</div>`;
    const right = this.sec('Thanh toán', `đã nhận ${this.frame.money(p.receivedFormatted ?? '—')} / ${this.frame.money(p.budgetFormatted ?? '—')}`, 'payments') +
      `<div class="bp-box">${v.payments.map((x, i) => `<span class="cf-row"><span class="cf-fill">Đợt ${i + 1}</span><b class="bp-amt">${x == null ? NONE : esc(this.frame.money(x))}</b></span>`).join('')}</div>` +
      this.sec('Production milestones', ms.length ? `${v.doneCount}/${ms.length} mốc · ${v.progress}%` : 'chưa có mốc') +
      (ms.length ? `<div class="cf-bar" data-tone="ok" style="margin:0 0 6px"><i style="width:${v.progress}%"></i></div>` : '') +
      ms.map((m, i) => `<div class="bp-ms" data-state="${m.state}" data-focus="milestone:${i}"><i></i><span class="cf-fill">${esc(m.name)}</span><span class="cf-time">${esc(m.date || '')}</span></div>`).join('') +
      this.actions(this.open(v.page, 'Mở dự án bên dashboard', true),
        this.extLink(p.driveUrl, 'Mở Drive', false, 'Dự án chưa có link Drive trong dữ liệu'));
    return [left, right];
  }

  schedule(v) {
    const calendar = this.calendar(), day = this.selectedCalendarDay(calendar);
    const fmt = key => new Date(key).toLocaleDateString('vi-VN');
    const event = e => {
      const pr = PRIORITY[e.priority];
      const b = e.project && this.frame.buildings.find(x => x.kind === 'project' && this.data.getProject(x.projectId) === e.project);
      const when = [e.dateEnd ? [e.date, e.dateEnd].filter(Boolean).join(' – ') : null, e.time].filter(Boolean).join(' · ');
      return `<div class="bp-rowbtn" data-focus="event:${esc(e.id)}">
        <span class="cf-row">${pr ? `<span class="cf-tag" data-tone="${pr.tone}">${pr.label}</span>` : ''}
          <span class="cf-proj cf-fill">${esc(e.project?.name || '')}</span>
          ${typeof e.done === 'boolean' ? `<span class="cf-tag" data-tone="${e.done ? 'done' : 'info'}">${e.done ? 'Đã xong' : 'Chưa xong'}</span>` : ''}</span>
        <b>${esc(e.title)}</b>${when ? `<small>${esc(when)}</small>` : ''}
        ${b ? `<button class="cf-btn" data-enter="${esc(b.id)}">Đến tòa dự án →</button>` : ''}</div>`;
    };
    const done = day.events.filter(e => e.done === true).length;
    const knownDone = day.connected && day.events.every(e => typeof e.done === 'boolean');
    const dayTitle = `Ngày ${fmt(day.key)}`;
    const empty = day.connected ? 'Không có lịch' : 'Chưa kết nối';
    const left = this.sec(dayTitle + (day.isToday ? ' · Hôm nay' : ''), null, 'selected-day') +
      this.tiles([{label: 'Số việc', value: day.connected ? day.events.length : null}, {label: 'Đã xong', value: knownDone ? done : null}]) +
      (!day.events.length ? `<div class="cf-empty">${empty}</div>` : '');
    const right = `<div class="bp-chips" data-focus="month">
        <button class="bp-chip" data-calendar-window="${calendar.prevKey}" aria-label="30 ngày trước">‹</button>
        <span class="bp-chip" style="display:grid;place-items:center">${fmt(calendar.startKey)} – ${fmt(calendar.endKey)}</span>
        <button class="bp-chip" data-calendar-window="${calendar.nextKey}" aria-label="30 ngày sau">›</button><button class="bp-chip" data-calendar-window="today">Hôm nay</button></div>
      ${calendar.hasMonth ? '' : '<div class="bp-subtitle">Chưa kết nối lịch cả tháng.</div>'}
      <div class="bp-cal">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(n => `<span>${n}</span>`).join('')}${'<i></i>'.repeat(calendar.lead)}${calendar.days.map(d =>
        `<button data-calendar-day="${d.key}" aria-label="Ngày ${fmt(d.key)}" data-today="${d.isToday}" aria-pressed="${day.key === d.key}">${d.day}<em>${d.events.slice(0, 4).map(e => `<i data-tone="${e.done ? 'idle' : (PRIORITY[e.priority]?.tone || 'info')}"></i>`).join('')}</em></button>`).join('')}</div>` +
      this.sec(dayTitle, day.connected ? day.events.length + ' việc' : null, 'selected-day') +
      (day.events.map(event).join('') || `<div class="cf-empty">${empty}</div>`) +
      this.actions(this.open(v.page, 'Mở Lịch làm việc bên dashboard', true), this.open(v.page, 'Tạo lịch mới'));
    return [left, right];
  }

  ai(v) {
    const active = v.agents.filter(a => a.active).sort((a, b) => (b.loadPct || 0) - (a.loadPct || 0));
    const idle = v.agents.filter(a => !a.active);
    const left = this.sec('Tình trạng & việc cần anh') + this.tiles([{label: 'Agent', value: v.agents.length}, {label: 'Đang hoạt động', value: active.length},
      {label: 'Chưa có dữ liệu', value: idle.length, tone: idle.length ? 'warn' : ''}], 3) +
      this.sec('Đang hoạt động', 'xếp theo mức tải', 'agents') + (active.map(a => this.agent(a)).join('') || '<div class="cf-empty">Không có agent nào đang chạy.</div>');
    const right = this.sec('Chưa có dữ liệu tải', idle.length + ' agent') +
      (idle.map(a => `<div class="cf-agent" data-focus="agent:${esc(a.id)}"><div class="cf-row"><b class="cf-fill">${esc(a.name)}</b><span class="cf-time">Chưa có dữ liệu</span></div>
        <p>${esc(a.role)}</p><p>Việc đang làm hiện ở đây khi có dữ liệu</p><div class="cf-bar"><i style="width:0"></i></div></div>`).join('') || '<div class="cf-empty">Mọi agent đều có dữ liệu.</div>') +
      this.sec('Kênh chat với đội ngũ agent', null, 'chat') + '<div class="bp-subtitle">Bấm một agent ở bàn hoặc trong danh sách, rồi mở kênh chat với agent đó bên dashboard.</div>' +
      this.actions(this.open(v.chatPage, 'Mở kênh chat bên dashboard', true));
    return [left, right];
  }

  marketing(v) {
    const c = v.counts, posts = v.posts, f = this.state.status || 'pending';
    const left = this.sec('Tình trạng & việc cần anh') + this.tiles([{label: 'Tổng số bài', value: c.totalPosts}, {label: 'Chờ sếp duyệt', value: c.pendingApproval, tone: c.pendingApproval ? 'warn' : ''},
      {label: 'Đã duyệt (chờ đăng)', value: c.approvedQueued}, {label: 'Đã lên fanpage', value: c.published}]) +
      this.sec('Cần anh xử lý', (c.pendingApproval ?? 0) + ' bài', 'missions') + (c.pendingApproval ? `<div class="bp-box" data-tone="warn"><div class="cf-row"><span class="cf-tag" data-tone="warn">CHỜ DUYỆT</span><span class="cf-proj cf-fill">Fanpage AN PHIM</span><span class="cf-tag" data-tone="warn">Cần Input</span></div>
        <div class="cf-title">${esc(c.pendingApproval)} bài đang chờ sếp duyệt</div><span class="cf-go">Duyệt bên trang Marketing của dashboard</span></div>` : '<div class="cf-empty">Không có bài nào chờ duyệt.</div>') +
      this.agents(v.agents, 'Chưa có agent nào được gán cho Marketing.') +
      this.sec('Nguồn') + [['Chờ duyệt', c.pendingApproval], ['Đã duyệt, chờ đăng', c.approvedQueued], ['Đã lên fanpage', c.published]].map(([k, n]) =>
        `<div class="bp-rowbtn"><span class="cf-row"><span class="cf-fill">${k}</span><b>${esc(n ?? '—')}</b></span></div>`).join('');
    const right = this.sec('Bài viết fanpage (AN PHIM)', posts ? posts.length + ' bài' : 'chưa kết nối', 'posts') + (!posts ? '<div class="cf-empty">Chưa kết nối danh sách bài viết.</div>' :
      `<div class="bp-chips">${Object.entries(POST_STATUS).map(([k, s]) => `<button class="bp-chip" data-set="status" data-val="${k}" aria-pressed="${f === k}">${s.filter} (${posts.filter(p => p.status === k).length})</button>`).join('')}</div>
      <div class="bp-posts">${posts.filter(p => p.status === f).map(p => {
        const s = POST_STATUS[p.status];
        return `<div class="bp-post" data-focus="post:${esc(p.id)}"><b>${esc(p.page || '')}</b><span class="cf-tag" data-tone="${s.tone}">${s.label}</span>
          <div class="bp-img" ${p.image ? `style="background-image:url('${esc(p.image)}')"` : ''}>${p.image ? '' : 'Chưa có ảnh'}</div><p>${esc(p.title)}</p>
          ${p.status === 'pending' ? this.open(v.page, 'Duyệt bên dashboard') : p.status === 'approved' ? '<span class="cf-time">Chờ đăng</span>' : p.url ? `<a class="cf-btn" href="${esc(p.url)}" target="_blank" rel="noopener">Xem trên Facebook ↗</a>` : `<span class="cf-time">Đã đăng ${esc(p.date || '')}</span>`}</div>`;
      }).join('') || '<div class="cf-empty">Không có bài nào.</div>'}</div>`) + this.actions(this.open(v.page, 'Mở Marketing bên dashboard', true));
    return [left, right];
  }

  // ---- events --------------------------------------------------------------------

  /** A fact line: label on the left, value (or "Chưa kết nối") on the right. `html` is trusted markup. */
  kv(label, value, html) {
    return `<div class="bp-kv"><span>${esc(label)}</span><b>${value == null || value === '' ? NONE : html ? value : esc(value)}</b></div>`;
  }

  /** A row that jumps to another building; `tag` is trusted markup shown before the arrow. */
  jump(id, sub, tag = '', tone = '', focus = '') {
    const b = this.frame.byId.get(id);
    if (!b) return '';
    return `<button class="bp-rowbtn" data-enter="${esc(b.id)}" data-tone="${tone}"${focus ? ` data-focus="${esc(focus)}"` : ''}><span class="cf-row"><b class="cf-fill">${esc(this.frame.label(b))}</b>${tag}<span class="cf-go">→ Đến tòa</span></span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
  }

  stateTag(st) {
    return `<span class="cf-tag" data-tone="${st.tone}">${esc(st.label.toUpperCase())}</span>`;
  }

  drive(v) {
    const d = v.drive, q = (this.state.q || '').trim().toLowerCase(), only = this.state.only;
    const left = this.sec('Tình trạng & việc cần anh') + this.tiles([
      {label: 'Có thư mục Drive', value: `${d.withDrive}/${d.total}`}, {label: 'Chưa có link Drive', value: d.missing, tone: d.missing ? 'warn' : ''}]) +
      `<div class="bp-box" style="margin-top:6px">${this.kv('Dung lượng đã dùng', d.storage)}</div>` +
      this.missions(v.missions, 'Cần anh xử lý', 'Không có việc nào ở Kho Drive.');
    const show = p => (!only || p.status === only) && (!q || [p.name, p.client].some(x => String(x || '').toLowerCase().includes(q)));
    const groups = d.groups.map(g => ({...g, projects: g.projects.filter(show)})).filter(g => g.projects.length);
    const row = p => {
      const on = p.id === this.state.project;
      const own = on && this.frame.buildings.find(x => x.kind === 'project' && this.data.getProject(x.projectId)?.id === p.id);
      return `<button class="bp-rowbtn bp-pick" data-set="project" data-val="${esc(p.id)}" data-focus="project:${esc(p.id)}" aria-pressed="${on}" data-tone="${p.hasDrive ? '' : 'warn'}">
        <span class="cf-row"><b class="cf-fill">${esc(p.name)}</b><span class="cf-tag" data-tone="${STATUS_TONE[p.status] || 'info'}">${esc(String(p.status || '').toUpperCase())}</span></span>
        <small>${p.hasDrive ? 'Đã có thư mục Drive' : 'Chưa có link Drive'}</small></button>` + (on ? `<div class="bp-box" style="margin:-2px 0 7px">
        ${p.files.map(f => this.kv(f.title, f.status)).join('') || '<span class="bp-none">Chưa có file giấy tờ trong dữ liệu</span>'}
        ${this.actions(this.extLink(p.driveUrl, 'Mở Drive', false, 'Dự án chưa có link Drive trong dữ liệu'),
          own ? `<button class="cf-btn" data-enter="${esc(own.id)}">→ Đến tòa dự án</button>` : '')}</div>` : '');
    };
    const right = this.sec('Dự án theo khách hàng', `${d.withDrive}/${d.total} có thư mục`, 'projects') +
      `<input class="bp-search" type="search" data-filter="q" value="${esc(this.state.q || '')}" placeholder="Tìm dự án hoặc khách hàng" aria-label="Tìm dự án">
      <div class="bp-chips"><select data-filter="only" aria-label="Trạng thái"><option value="">Mọi trạng thái</option>${d.statuses.map(x => `<option${only === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></div>` +
      (groups.map(g => this.sec(g.client, g.projects.length + ' dự án') + g.projects.map(row).join('')).join('') || '<div class="cf-empty">Không có dự án nào khớp.</div>') +
      this.actions(this.open(v.page, 'Mở Giấy tờ bên dashboard', true));
    return [left, right];
  }

  hermes(v) {
    const h = v.hermes, posts = h.posts, wait = h.pendingPosts;
    const expense = i => {
      const e = i.expense;
      return `<div class="bp-rowbtn" data-tone="warn" data-focus="expense:${esc(i.id)}"><span class="cf-row"><b class="cf-fill">${esc(e?.description || i.mission.title)}</b><b class="bp-amt" data-tone="out">${e?.amountFormatted ? esc(this.frame.money(e.amountFormatted)) : NONE}</b></span>
        <small>${esc([e?.date || i.mission.date, i.project?.name || 'Chưa gắn dự án'].filter(Boolean).join(' · '))}</small></div>`;
    };
    const left = this.sec('Tình trạng & việc cần anh') + this.tiles([
      {label: 'Hermes', value: h.state.label, tone: h.state.tone === 'ok' ? '' : h.state.tone === 'idle' ? '' : h.state.tone},
      {label: 'Khoản chi thiếu thông tin', value: h.inputs.length, tone: h.inputs.length ? 'warn' : ''},
      {label: 'Bài chờ anh duyệt', value: wait ? wait.length : null, tone: wait?.length ? 'warn' : ''}], 3) +
      this.sec('Lần quét mail gần nhất', null, 'scan') + `<div class="bp-box">${h.mailScan ? esc(h.mailScan) : NONE}</div>` +
      this.sec('Cần anh bổ sung', h.inputs.length + ' khoản', 'missions') + (h.inputs.map(i => this.mission(i.mission)).join('') || '<div class="cf-empty">Không có khoản chi nào thiếu thông tin.</div>');
    const right = this.sec('Kết quả quét mail', h.inputs.length + ' khoản thiếu thông tin', 'expenses') + `<div class="bp-box" style="margin-bottom:6px">${h.mailScan ? esc(h.mailScan) : NONE}</div>` +
      (h.inputs.map(expense).join('') || '<div class="cf-empty">Không có khoản chi nào thiếu thông tin.</div>') + this.jump(v.bankId, 'Bổ sung khoản chi ở đây') +
      this.sec('Bài Hermes soạn', posts ? posts.length + ' bài' : 'chưa kết nối', 'posts') + (!posts ? '<div class="cf-empty">Chưa kết nối danh sách bài viết.</div>' :
        posts.map(p => `<div class="bp-rowbtn" data-focus="post:${esc(p.id)}"><span class="cf-row"><span class="cf-fill">${esc(p.title)}</span><span class="cf-tag" data-tone="${(POST_STATUS[p.status] || POST_STATUS.pending).tone}">${(POST_STATUS[p.status] || POST_STATUS.pending).label}</span></span>
          <small>${esc([p.page, p.date].filter(Boolean).join(' · '))}</small></div>`).join('') || '<div class="cf-empty">Hermes chưa soạn bài nào.</div>') + this.jump(v.marketingId, 'Duyệt bài ở đây') +
      this.sec('Hệ thống', null, 'system') + `<div class="bp-box" style="margin-bottom:6px">${this.kv('Sao lưu', h.backup)}${this.kv('Độ trễ database', h.dbLatency)}</div>` +
      this.jump(v.hostId, 'Máy chủ đang chạy Hermes', this.stateTag(h.host), h.host.key === 'down' ? 'alert' : '') +
      this.actions(this.open(v.page, 'Mở Tổng quan bên dashboard', true));
    return [left, right];
  }

  /** Database, Oracle Cloud, Google Cloud and Telegram share one panel; `extra` is the part of its own each adds on the right. */
  system(v, extra) {
    const s = v.system, down = s.key === 'down';
    const left = this.sec('Tình trạng & việc cần anh') + this.tiles([
      {label: 'Trạng thái', value: s.label, tone: s.tone === 'warn' || s.tone === 'alert' ? s.tone : ''}, {label: 'Kiểm tra gần nhất', value: s.lastCheck}]) +
      `<div class="bp-box" style="margin-top:6px">${s.detail ? esc(s.detail) : NONE}</div>` +
      (v.connected || v.missions.length ? this.missions(v.missions, 'Cần anh xử lý', 'Không có việc nào ở tòa này.') :
        this.sec('Cần anh xử lý', null, 'missions') + `<div class="cf-empty">${NONE}</div>`) +
      this.sec('Phụ trách', null, 'agents') + (v.agents.map(a => this.agent(a)).join('') ||
        `<div class="cf-empty">${v.connected ? 'Chưa có agent nào được gán cho tòa này.' : NONE}</div>`);
    const right = this.sec('Phục vụ cho', v.serves.length + ' tòa' + (down ? ' · đang bị ảnh hưởng' : ''), 'serves') +
      (v.serves.map(x => this.jump(x.id, x.label, down ? '<span class="cf-tag" data-tone="alert">BỊ ẢNH HƯỞNG</span>' : '', down ? 'alert' : '', 'serve:' + x.id)).join('') || '<div class="cf-empty">Chưa có tòa nào dựa vào hệ thống này.</div>') +
      extra + this.actions(this.extLink(s.adminUrl, 'Mở trang quản trị', true, 'Chưa có địa chỉ trang quản trị'));
    return [left, right];
  }

  services(v, title) {
    return this.sec(title, null, 'services') + v.services.map(x => x.buildingId && this.frame.byId.get(x.buildingId) ?
      this.jump(x.buildingId, x.name === this.frame.label(this.frame.byId.get(x.buildingId)) ? '' : x.name, this.stateTag(x.state), x.state.key === 'down' ? 'alert' : '', 'service:' + x.id) :
      `<div class="bp-rowbtn" data-focus="service:${esc(x.id)}"><span class="cf-row"><b class="cf-fill">${esc(x.name)}</b>${this.stateTag(x.state)}</span></div>`).join('');
  }

  database(v) {
    return this.system(v, this.sec('Dữ liệu', null, 'data') + `<div class="bp-box">${this.kv('Nguồn dữ liệu', v.source === 'api' ? 'Trực tiếp từ dashboard' : null)}${this.kv('Cập nhật gần nhất', v.updatedAt && new Date(v.updatedAt).toLocaleString('vi-VN'))}
      ${this.kv('Độ trễ', v.latency)}</div>` + this.sec('Sao lưu', null, 'backup') + `<div class="bp-box" data-tone="${v.backupOk === false ? 'warn' : ''}">${v.backup ? esc(v.backup) : NONE}</div>`);
  }

  oracle(v) {
    return this.system(v, this.services(v, 'Dịch vụ chạy trên Oracle'));
  }

  google(v) {
    return this.system(v, this.services(v, 'Drive và Gmail'));
  }

  telegram(v) {
    const s = v.system;
    return this.system(v, this.sec('Bot', null, 'bot') + `<div class="bp-box">${this.kv('Nhận lệnh', s.key === 'down' ? 'Không nhận lệnh' : s.key ? 'Đang nhận lệnh' : null)}
      ${this.kv('Tin nhắn gần nhất', v.lastMessage)}${this.kv('Lệnh gần nhất', v.lastCommand)}</div>`);
  }

  reserve(v) {
    const left = this.sec('Quỹ dự trữ · Saving Ngân hàng') + `<div class="bp-box">${NONE}</div>
      <div class="bp-subtitle" style="margin-top:8px">Kho dự trữ là khoản Saving / tiền tiết kiệm dự phòng thuộc Ngân hàng AN PHIM. Khi kết nối nguồn dữ liệu, tòa này sẽ hiện tổng dự trữ, từng tài khoản tiết kiệm và ngày đáo hạn.</div>`;
    const right = this.sec('Liên quan', null, 'vault') + this.jump(v.bankId, 'Ngân hàng · Tầng 1 Chi · Tầng 2 Thu') + this.actions(this.open(v.financePage, 'Mở Tài chính bên dashboard', true));
    return [left, right];
  }

  onClick(e) {
    const storey = e.target.closest('[data-storey]');
    if (storey) return this.onStorey?.(+storey.dataset.storey);
    const day = e.target.closest('[data-calendar-day]');
    if (day) return this.selectCalendarDay(+day.dataset.calendarDay);
    const windowButton = e.target.closest('[data-calendar-window]');
    if (windowButton) {
      const value = windowButton.dataset.calendarWindow;
      this.state.calendarStart = value === 'today' ? undefined : +value;
      this.state.day = null;
      const direction = windowButton.getAttribute('aria-label');
      this.render();
      this.right.querySelector(direction ? `[data-calendar-window][aria-label="${direction}"]` : '[data-calendar-window="today"]')?.focus({preventScroll:true});
      this.onCalendarWindow?.();
      return;
    }
    const set = e.target.closest('[data-set]');
    if (!set) return;
    const {set: key, val} = set.dataset;
    this.state[key] = set.matches('.bp-pick') && this.state[key] === val ? null : val;
    if (key === 'tab') for (const k of ['month', 'project', 'category', 'method']) delete this.state[k];
    this.render();
  }

  onChange(e) {
    const key = e.target.dataset?.filter;
    if (!key || e.target.matches('input') || (this.state[key] || null) === (e.target.value || null)) return;
    this.state[key] = e.target.value || null;
    this.render();
  }

  // Search applies while typing, so leaving the field for another control does not redraw that control under the pointer.
  // A word still being composed (Vietnamese/IME input) is applied when the composition ends, since a redraw would drop it.
  onInput(e) {
    if (!e.target.matches('input[data-filter]')) return;
    clearTimeout(this.typing);
    if (e.isComposing) return;
    const key = e.target.dataset.filter, value = e.target.value || null;
    this.typing = setTimeout(() => {
      if ((this.state[key] || null) === value) return;
      this.state[key] = value;
      this.render();
    }, 250);
  }
}
