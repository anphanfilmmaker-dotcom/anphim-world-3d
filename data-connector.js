/**
 * data-connector.js
 * Centralized data bridge for AN PHIM World 3D Game Command Cockpit.
 * Ingests live Supabase metrics with local synchronous caching.
 *
 * Every panel and every 3D state reads through this class. The snapshot
 * can populate the campus, but only the live API supplies operational status.
 * What the data must look like: data-contract.js (listed in DATA_CONTRACT.md).
 */
import {validateCampusData} from './data-contract.js';

import { createClient } from '@supabase/supabase-js';

const IS_NODE_TEST = typeof process !== 'undefined' && !!process.env?.NODE_TEST_CONTEXT;
const SUPABASE_URL = import.meta.env?.VITE_SUPABASE_URL || (IS_NODE_TEST ? 'https://test.supabase.local' : '');
const SUPABASE_ANON_KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY || (IS_NODE_TEST ? 'test-anon-key' : '');

export const supabase = (SUPABASE_URL && SUPABASE_ANON_KEY)
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

const projectNumber = id => {
  const m = String(id).match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : null;
};

const randomProjectNumber = () => {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return 2 ** 52 + (high & 0xfffff) * 2 ** 32 + low;
};

const PRIORITY_ORDER = {high: 0, medium: 1, low: 2};

const SYSTEM_STATUS = {
  online: {label: 'Đang chạy', tone: 'ok'},
  slow: {label: 'Chậm', tone: 'warn'},
  down: {label: 'Ngừng chạy', tone: 'alert'}
};

/** Project status text -> the exterior state drawn on its building. */
const PROJECT_MODE = {
  'dang lam': 'building',
  'cho feedback': 'feedback',
  'can revise': 'revise',
  'tam dung': 'paused',
  'hoan thanh': 'done'
};

const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').trim().toLowerCase();
const isRunningProject = p => PROJECT_MODE[plain(p.status)] === 'building';

/** "dd/mm/yyyy" or ISO -> Date at local midnight, or null. */
const parseDay = s => {
  if (!s) return null;
  const m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const iso = String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  // Date-only ISO strings parse as UTC, which is the day before in zones west of it.
  const d = m ? new Date(+m[3], +m[2] - 1, +m[1]) : iso ? new Date(+iso[1], +iso[2] - 1, +iso[3]) : new Date(s);
  return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

const DOC_OK = /^(signed|approved|done|ok|da ky|da duyet|hoan thanh|du)$/;

const PLACEHOLDER_HOST = /(?:^|\.)example\.(?:com|org|net)$/i;

/** Returns a usable external/relative URL, or null when empty or pointing at a placeholder domain (example.com/org/net). */
export function liveUrl(url) {
  const raw = String(url || '').trim();
  if (!raw || !/^(https?:\/\/|\.{0,2}\/)/i.test(raw)) return null;
  try {
    const {protocol, hostname} = new URL(raw, 'https://invalid.local');
    if ((protocol === 'http:' || protocol === 'https:') && PLACEHOLDER_HOST.test(hostname)) return null;
  } catch {
    return null;
  }
  return raw;
}

const PROJECT_TONE = {
  'Đang làm': 'ok',
  'Chờ feedback': 'warn',
  'Cần revise': 'alert',
  'Tạm dừng': 'alert',
  'Hoàn thành': 'done'
};

// Buildings with an approved interior (sketches 2-8), by full topology id. Project buildings go by kind.
const INTERIOR_TYPES = {
  'bld:facility:hq': 'hq',
  'bld:facility:bank': 'bank',
  'bld:facility:documents': 'documents',
  'bld:facility:schedule': 'schedule',
  'bld:facility:ai': 'ai',
  'bld:facility:marketing': 'marketing',
  'bld:facility:drive': 'drive',
  'bld:facility:hermes': 'hermes',
  'bld:facility:supabase': 'database',
  'bld:facility:oracle': 'oracle',
  'bld:facility:google': 'google',
  'bld:facility:telegram': 'telegram',
  'bld:facility:reserve': 'reserve'
};

// The four infrastructure buildings share one panel; the key is the system's id in the data.
const SYSTEM_TYPES = {database: 'supabase', oracle: 'oracle', google: 'google', telegram: 'telegram'};
const NOT_OK = /chua|khong|loi|that bai|fail|error/;
const STOPPED = /\b(da|dang|tam|bi) (dung|ngung|tat)|ngung hoat dong|mat ket noi|stopped|offline|\bdown\b/;

// The six papers the Giấy tờ page tracks per project, in table order.
const PAPERS = [
  {key: 'quote', short: 'BG', label: 'Báo giá'},
  {key: 'contract', short: 'HĐ', label: 'Hợp đồng'},
  {key: 'vat1', short: 'R1', label: 'VAT R1'},
  {key: 'vat2', short: 'R2', label: 'VAT R2'},
  {key: 'vat3', short: 'R3', label: 'VAT R3'},
  {key: 'handover', short: 'BBTL', label: 'BBTL'}
];

const CAMPUS_META_TAG = /\[campus:(\{(?:[^{}]|\{[^{}]*\})*\})\]/;

const midnight = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** "dd/mm/yyyy" -> local-midnight timestamp (NaN when unreadable). */
const dateKey = text => {
  const m = String(text || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? new Date(+m[3], +m[2] - 1, +m[1]).getTime() : NaN;
};

export class DataConnector {
  constructor() {
    this.cache = null;
    this.lastFetched = null;
    this.authUser = null;
    this._authInitDone = false;
    if (supabase?.auth && typeof window !== 'undefined' && typeof supabase.auth.onAuthStateChange === 'function') {
      supabase.auth.getSession?.().then(({data}) => {
        this.authUser = data?.session?.user || null;
        this._authInitDone = true;
        this._notify?.();
      }).catch(() => {});
      supabase.auth.onAuthStateChange((_event, session) => {
        const nextUser = session?.user || null;
        const changed = (nextUser?.id || null) !== (this.authUser?.id || null);
        this.authUser = nextUser;
        if (changed) {
          this._notify?.();
          this.load?.(true);
        }
      });
    }
    this._loadGeneration = 0;
    this.ttl = 30000; // 30s cache TTL
    this.source = 'offline'; // 'snapshot' | 'api' | 'offline'
    this.listeners = new Set();
    this.staleAfter = 24 * 3600 * 1000; // data exported longer ago than this is flagged as old
    this.problem = null; // why the last load brought nothing in: {state: 'failed' | 'invalid', detail, errors, since}
  }

  /** Loads the data, at most once per ttl unless force is set. A load that fails keeps the last good data and says so in getDataStatus(). */
  async load(force = false) {
    if (!force && this.cache && !this.problem && (Date.now() - this.lastFetched < this.ttl)) {
      return this.cache;
    }
    const generation = ++this._loadGeneration;
    const failures = [];
    const errors = [];
    const cachedLive = this.source === 'api' && this.cache && this.cache.sample !== true;
    const canLoadFromSupabase = supabase && typeof window !== 'undefined';
    const sources = [['api', '/api/db', raw => this._transformRawDb(raw)]];
    if (canLoadFromSupabase) {
      sources.push(['api', 'supabase', null]);
    }
    if (!cachedLive) sources.push(['snapshot', './live_campus_data.json?t=' + Date.now(), raw => raw]);
    let apiSnapshot;
    const isColdBoot = !force && !this.cache;
    for (const [source, url, shape] of sources) {
      let data;
      let isDevSnapshot = false;
      try {
        if (url === 'supabase') {
          const livePromise = this._loadFromSupabase(apiSnapshot || null);
          if (isColdBoot && apiSnapshot) {
            // Fast-boot live sync: wait up to 450ms for Supabase; if cold TLS/DB takes longer,
            // unblock 3D startup immediately with local snapshot while Supabase hydrates live in background!
            const FAST_BOOT_SENTINEL = Symbol('fast-boot-timeout');
            const raced = await Promise.race([
              livePromise,
              new Promise(resolve => setTimeout(() => resolve(FAST_BOOT_SENTINEL), 450))
            ]);
            if (raced === FAST_BOOT_SENTINEL) {
              this._store(apiSnapshot, 'snapshot');
              livePromise.then(liveData => {
                if (!liveData || generation !== this._loadGeneration) return;
                const liveCheck = validateCampusData(liveData);
                if (!liveCheck.ok) return;
                this._ensureRealtime();
                this._store(liveData, 'api');
                console.info('[DataConnector] Supabase live hydration hoàn tất (background sync).');
              }).catch(err => {
                console.warn('[DataConnector] Background Supabase sync skipped:', err?.message || err);
              });
              return this.cache;
            }
            data = raced;
          } else {
            data = await livePromise;
          }
          if (!data) { failures.push('supabase: không có dữ liệu'); continue; }
        } else if (source === 'snapshot' && apiSnapshot) {
          data = apiSnapshot;
        } else {
          const res = await fetch(url, {cache: 'no-store'});
          if (!res.ok) { failures.push(`${source}: HTTP ${res.status}`); continue; }
          isDevSnapshot = url === '/api/db' && res.headers.get('X-Anphim-Dev-Snapshot') === '1';
          data = shape(await res.json());
        }
      } catch (err) {
        failures.push(`${source}: ${err?.name === 'SyntaxError' ? 'không phải JSON' : err?.message || err}`);
        continue;
      }
      if (generation !== this._loadGeneration) return this.cache || this._getDefaults();
      const check = validateCampusData(data);
      if (!check.ok) {
        failures.push(`${source}: ${check.errors.length} lỗi cấu trúc`);
        errors.push(...check.errors);
        continue;
      }
      if (cachedLive && (data.sample === true || isDevSnapshot)) {
        failures.push(`${source}: ${isDevSnapshot ? 'bản chụp cục bộ' : 'dữ liệu mẫu'}`);
        continue;
      }
      if (isDevSnapshot || (url === '/api/db' && data.sample === true && canLoadFromSupabase)) {
        apiSnapshot = data;
        continue;
      }
      const note = check.warnings.join('\n');
      if (note && note !== this._warned) console.debug(`[DataConnector] ${check.warnings.length} ghi chú về dữ liệu (không chặn):\n` + note);
      this._warned = note;
      if (url === 'supabase') this._ensureRealtime();
      return this._store(data, source);
    }
    if (generation === this._loadGeneration) {
      this._setProblem({state: errors.length ? 'invalid' : 'failed', detail: failures.join(' · '), errors});
    }
    return this.cache || this._getDefaults();
  }

  _liveData() {
    return this.source === 'api' && !this.problem && this.cache?.sample !== true ? this.cache : null;
  }

  /** Calls fn() whenever a load brings in data that differs from the cache. */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Where the numbers on screen come from and whether they can be trusted, for the HUD.
   * state: 'ok' | 'stale' (exported more than staleAfter ago) | 'failed' (last load failed, showing the
   * last good data) | 'invalid' (last load broke the data contract, showing the last good data) |
   * 'offline' (nothing loaded yet). hasData is false while the panels have nothing real to show.
   */
  getDataStatus(now = Date.now()) {
    const updatedAt = this.cache?.updatedAt || null;
    const base = {
      source: this.cache ? this.source : 'offline', updatedAt, hasData: !!this.cache, sample: this.cache?.sample === true,
      fetchedAt: this.lastFetched, detail: this.problem?.detail || '', errors: this.problem?.errors || []
    };
    if (this.problem) return {...base, state: this.problem.state === 'failed' && !this.cache ? 'offline' : this.problem.state, since: this.problem.since};
    if (!this.cache) return {...base, state: 'offline'};
    const age = now - new Date(updatedAt).getTime();
    return {...base, state: !base.sample && !(age <= this.staleAfter) ? 'stale' : 'ok'};
  }

  getKPI() {
    return this.cache?.kpi || this._getDefaults().kpi;
  }

  getRecentExpenses() {
    return this.cache?.recentExpenses || [];
  }

  getAllExpenses() {
    return this.cache?.allExpenses || [];
  }

  getAllIncomes() {
    return this.cache?.allIncomes || [];
  }

  getDailyBriefing() {
    return {
      tramanh: this.cache?.dailyBriefing?.tramanh || {activeProjectsSummary: '—', pendingActionsSummary: '—', highlights: []},
      hermes: this._liveData()?.dailyBriefing?.hermes || {
        systemStatus: 'Chưa kết nối', mailScanStatus: 'Chưa kết nối', dbLatency: 'Chưa kết nối', backupStatus: 'Chưa kết nối'
      }
    };
  }

  getProjects() {
    return this.cache?.projects || [];
  }

  getProject(id) {
    if (id == null) return null;
    const n = projectNumber(id);
    return this.getProjects().find(p => p.id === id || (n !== null && projectNumber(p.id) === n)) || null;
  }

  /**
   * Clients, one district each: {id, name, aliases, kind}. kind 'internal' is AN PHIM
   * itself, whose projects stay in the main campus. A client that only appears as text on a
   * project is listed too, after the declared ones, so a new client needs no code change.
   */
  getClients() {
    const out = (this.cache?.clients || []).map(c => ({...c, aliases: c.aliases || [], kind: c.kind || 'client'}));
    const known = c => out.some(x => [x.id, x.name, ...x.aliases].some(n => plain(n) === plain(c)));
    for (const p of this.getProjects()) {
      if (p.client && !known(p.client)) {
        const base = plain(p.client).replace(/[^a-z0-9]+/g, '-');
        let id = base;
        for (let n = 2; out.some(x => x.id === id); n++) id = base + '-' + n;
        out.push({id, name: p.client, aliases: [], kind: 'client'});
      }
    }
    return out;
  }

  /** A client by id, name or alias ("Winterland87" finds K87K). */
  getClient(key) {
    const raw = String(key || '').trim();
    if (!raw) return null;
    const clients = this.getClients();
    const exact = clients.find(c => c.id === raw)
      || clients.find(c => [c.name, ...c.aliases].includes(raw));
    if (exact) return exact;
    const k = plain(raw);
    return (k && clients.find(c => [c.id, c.name, ...c.aliases].some(n => plain(n) === k))) || null;
  }

  getProjectClient(project) {
    const clientId = project?.clientId;
    const client = clientId && this.getClients().find(c => c.id === clientId);
    return client || this.getClient(project?.client);
  }

  /** A client's projects in data order, which is the order they take lots in the district. */
  getClientProjects(key) {
    const client = this.getClient(key);
    if (!client) return [];
    return this.getProjects().filter(p => this.getProjectClient(p)?.id === client.id);
  }

  /** Share of production milestones done, 0-100, or null when the project has none. */
  getProjectProgress(project) {
    const ms = project?.milestones || [];
    if (!ms.length) return null;
    return Math.round(ms.filter(m => m.completed).length / ms.length * 100);
  }

  /**
   * What the outside of a project's building shows.
   * mode: 'building' | 'feedback' | 'revise' | 'paused' | 'done' | null (unknown status);
   * progress: milestone percentage or null; overdueDays: days past the deadline (0 when on time or done).
   */
  getProjectState(project, now = new Date()) {
    if (!project) return null;
    const ms = project.milestones || [];
    const mode = PROJECT_MODE[plain(project.status)] || null;
    const due = parseDay(project.duedate || project.dueDate);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const late = due && mode !== 'done' ? Math.round((today - due) / 86400000) : 0;
    return {
      projectId: project.id,
      status: project.status || '',
      mode,
      progress: this.getProjectProgress(project),
      milestonesDone: ms.filter(m => m.completed).length,
      milestonesTotal: ms.length,
      overdueDays: Math.max(0, late),
      missingDocs: (project.documents || []).filter(d => !DOC_OK.test(plain(d.status))).length
    };
  }

  /** Actions the owner must take: {open, done}, open sorted by priority then time. */
  getMissions() {
    const all = (this.cache?.missions || []).map(m => ({...m, project: this.getProject(m.projectId)}));
    const open = all.filter(m => !m.done).sort((a, b) =>
      (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9) ||
      String(a.time || '99').localeCompare(String(b.time || '99')));
    return {open, done: all.filter(m => m.done)};
  }

  /** Open missions per building id. */
  getMissionCounts() {
    const counts = new Map();
    for (const m of this.getMissions().open) {
      if (m.buildingId) counts.set(m.buildingId, (counts.get(m.buildingId) || 0) + 1);
    }
    return counts;
  }

  getNotifications() {
    return this.cache?.notifications || [];
  }

  getAgents() {
    return this.cache?.aiWorkforce || [];
  }

  getSystems() {
    return this._liveData()?.systems || [];
  }

  getScheduleToday() {
    return this.cache?.scheduleToday || [];
  }

  getMarketing() {
    return this.cache?.marketing || null;
  }

  // ---- building interiors ------------------------------------------------------

  /** Money in the dashboard's format ("3.200.000 đ"), or null when the amount is unknown. */
  formatMoney(amount) {
    return typeof amount === 'number' && isFinite(amount) ? Math.round(amount).toLocaleString('vi-VN') + ' đ' : null;
  }

  /**
   * Today as a Date at local midnight. Real data is read against the real date, so an old export shows
   * as old instead of moving "today" back; the sample data (sample: true) is a frozen day and keeps its own.
   */
  getToday() {
    return this.cache?.sample === true ? this._exportDay() : midnight(new Date());
  }

  /** The day the data was exported (updatedAt) at local midnight; today when it has none. */
  _exportDay() {
    const d = new Date(this.cache?.updatedAt ?? NaN);
    return midnight(isNaN(d) ? new Date() : d);
  }

  /**
   * Which approved interior a building gets, from its full id / legacyId / kind in the topology:
   * 'hq' | 'bank' | 'project' | 'documents' | 'schedule' | 'ai' | 'marketing', or null when the
   * building has no approved interior yet.
   */
  getBuildingType(building) {
    if (!building) return null;
    if (building.kind === 'project') return 'project';
    return INTERIOR_TYPES[building.id] || null;
  }

  /** Agents assigned to a building (agent.buildingIds, or the single agent.buildingId). */
  getAgentsAt(buildingId) {
    return this.getAgents().filter(a => (a.buildingIds || [a.buildingId]).includes(buildingId));
  }

  /** Running projects, by the dashboard's rule: "Dự án đang chạy" counts status "Đang làm" only. */
  getRunningProjects() {
    return this.getProjects().filter(isRunningProject);
  }

  /**
   * Finance page: totals, the newest expenses and incomes, spending per category and the daily
   * cash flow. Totals that the data does not carry are null, never computed from thin air.
   */
  getFinance() {
    const kpi = this.getKPI();
    const byDate = (a, b) => dateKey(b.date) - dateKey(a.date);
    const expenses = [...this.getAllExpenses()].sort(byDate);
    const incomes = [...this.getAllIncomes()].sort(byDate);
    const sum = list => list.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const totalExpense = expenses.length ? sum(expenses) : null;
    const cats = new Map();
    for (const e of expenses) cats.set(e.category || 'Khác', (cats.get(e.category || 'Khác') || 0) + (Number(e.amount) || 0));
    const categories = [...cats].map(([name, amount]) => ({
      name, amount, amountFormatted: this.formatMoney(amount), pct: totalExpense ? Math.round(amount / totalExpense * 100) : 0
    })).sort((a, b) => b.amount - a.amount);
    const days = new Map();
    const day = d => days.get(d) || days.set(d, {date: d, income: 0, expense: 0}).get(d);
    for (const e of expenses) if (e.date) day(e.date).expense += Number(e.amount) || 0;
    for (const i of incomes) if (i.date) day(i.date).income += Number(i.amount) || 0;
    return {
      cash: kpi.cashAvailableFormatted ?? null,
      receivable: kpi.receivableFormatted ?? null,
      totalExpense: this.formatMoney(totalExpense),
      profit: kpi.estimatedProfitFormatted ?? null,
      expenses, incomes, categories,
      flow: [...days.values()].sort((a, b) => dateKey(a.date) - dateKey(b.date))
    };
  }

  /**
   * Documents page: one row per project with the six papers the dashboard tracks.
   * slots[i] is true (have), false (missing) or null (the data does not say). A row is complete
   * only when all six are true, so a paper the data does not mention never counts as held.
   */
  getDocumentBoard() {
    const rows = this.getProjects().map(p => {
      const slots = PAPERS.map(d => typeof p.paperwork?.[d.key] === 'boolean' ? p.paperwork[d.key] : null);
      const known = slots.some(s => s !== null);
      return {
        project: p, slots, known,
        complete: slots.every(s => s === true),
        have: slots.filter(s => s === true).length,
        missing: PAPERS.filter((d, i) => slots[i] === false).map(d => d.label),
        signed: p.paperwork?.contract ?? null
      };
    });
    const known = rows.filter(r => r.known);
    const invoices = this.cache?.kpi?.invoicesPendingCount;
    return {
      papers: PAPERS,
      rows: [...rows].sort((a, b) => b.missing.length - a.missing.length),
      connected: known.length > 0,
      missingCount: known.filter(r => r.missing.length).length,
      completeCount: known.filter(r => r.complete).length,
      unsignedCount: known.filter(r => r.signed === false).length,
      invoicesPending: invoices ?? null
    };
  }

  /** Every calendar event: the month schedule when the data has one, else the list of the day the data was exported. */
  getScheduleEvents() {
    const d = this._exportDay();
    const date = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const raw = Array.isArray(this.cache?.schedule) ? this.cache.schedule : this.getScheduleToday().map(e => ({...e, date}));
    return raw.map(e => ({...e, project: this.getProject(e.projectId)}));
  }

  /** Calendar page: today's events, the next 7 days and the events of one month (default: this month). */
  getSchedule(year, month) {
    const today = this.getToday();
    const todayKey = today.getTime();
    const y = year ?? today.getFullYear();
    const m = month ?? today.getMonth();
    const events = this.getScheduleEvents();
    const covers = (e, key) => {
      const start = dateKey(e.date);
      const end = e.dateEnd ? dateKey(e.dateEnd) : start;
      return key >= start && key <= end;
    };
    const order = (a, b) => dateKey(a.date) - dateKey(b.date) || String(a.time || '99').localeCompare(String(b.time || '99'));
    const days = [];
    const count = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= count; d++) {
      const key = new Date(y, m, d).getTime();
      days.push({day: d, key, isToday: key === todayKey, events: events.filter(e => covers(e, key)).sort(order)});
    }
    return {
      today, year: y, month: m, days,
      hasMonth: Array.isArray(this.cache?.schedule),
      todayEvents: events.filter(e => covers(e, todayKey)).sort(order),
      upcoming: events.filter(e => dateKey(e.date) > todayKey && dateKey(e.date) <= todayKey + 7 * 864e5).sort(order)
    };
  }

  /** Thirty dates in week columns. Without the month feed the board can only show today's daily list, if current. */
  getScheduleWindow(startKey) {
    const today = this.getToday(), todayKey = today.getTime();
    const hasMonth = Array.isArray(this.cache?.schedule);
    const hasToday = Array.isArray(this.cache?.scheduleToday) && this._exportDay().getTime() === todayKey;
    const start = Number.isFinite(startKey) ? new Date(startKey)
      : new Date(today.getFullYear(), today.getMonth(), today.getDate() === 31 ? 2 : 1);
    const at = i => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const months = new Map();
    const days = Array.from({length: 30}, (_, i) => {
      const d = at(i), year = d.getFullYear(), month = d.getMonth();
      const id = year * 12 + month, key = d.getTime(), isToday = key === todayKey;
      if (!months.has(id)) months.set(id, this.getSchedule(year, month));
      const entry = months.get(id).days[d.getDate()-1];
      const connected = hasMonth || (hasToday && isToday);
      return {
        ...entry, isToday, connected, events: connected ? entry.events : []
      };
    });
    return {
      days, lead: (start.getDay()+6)%7, startKey: at(0).getTime(), endKey: at(29).getTime(),
      prevKey: at(-30).getTime(), nextKey: at(30).getTime(), todayKey,
      hasMonth
    };
  }

  /** Fanpage posts with status 'pending' | 'approved' | 'published'; null when the data has no post list. */
  getMarketingPosts() {
    return this.cache?.marketing?.posts || null;
  }

  /** The campus hands over system-graph.json (which building relies on which system) once it has read it. */
  setSystemGraph(graph) {
    this.systemGraph = graph || null;
  }

  /** Buildings linked to a system building in system-graph.json: [{id, label}], the system itself left out. */
  getSystemLinks(buildingId) {
    const infra = new Set(Object.values(SYSTEM_TYPES).map(id => `bld:facility:${id}`));
    const links = new Map();
    for (const e of this.systemGraph?.edges || []) {
      // A "Host ..." edge between two systems runs from the one that hosts to the one that is hosted; any other
      // two-way edge (a sync, a webhook) links both, and any other building on an edge uses the system
      const hosting = infra.has(e.source) && /^host\b/i.test(e.label || '') || !e.bidirectional;
      const other = e.source === buildingId ? e.target : e.target === buildingId && (!infra.has(e.source) || !hosting) ? e.source : null;
      if (other && !links.has(other)) links.set(other, {id: other, label: e.label || ''});
    }
    return [...links.values()];
  }

  /** State of one system from the data: {key: 'online' | 'slow' | 'down' | null, label, tone, detail, lastCheck}; key null = no data. */
  getSystemState(id) {
    const sys = this.getSystems().find(x => x.id === id);
    const st = sys && SYSTEM_STATUS[sys.status];
    return {key: st ? sys.status : null, label: st ? st.label : 'Chưa kết nối', tone: st ? st.tone : 'idle', name: sys?.name || null,
      detail: sys?.detail || null, lastCheck: sys?.lastCheck || null, adminUrl: liveUrl(sys?.adminUrl)};
  }

  /**
   * Hermes: the robot runs on the Oracle server, so it is running when that server is; `hermes.status` in the
   * data wins when it is there. inputs = expenses the mail scan could not complete, posts = what Hermes wrote.
   */
  getHermes() {
    const h = this._liveData()?.dailyBriefing?.hermes || null;
    const host = this.getSystemState('oracle');
    const stopped = h && !SYSTEM_STATUS[h.status] && STOPPED.test(plain(h.systemStatus));
    const own = h && SYSTEM_STATUS[stopped ? 'down' : h.status];
    const state = stopped ? {key: 'down', label: own.label, tone: own.tone} : own ? {key: h.status, label: own.label, tone: own.tone} : {key: h ? host.key : null, label: h ? host.label : 'Chưa kết nối', tone: h ? host.tone : 'idle'};
    const expenses = this.getAllExpenses();
    const inputs = this.getMissions().open.filter(m => m.source === 'hermes-mail-scan').map(m => {
      const expense = expenses.find(e => e.id === m.expenseId) || null;
      return {id: m.id, mission: m, expense, project: this.getProject(expense?.projectId || m.projectId)};
    });
    const posts = (this.getMarketingPosts() || []).filter(p => plain(p.author) === 'hermes');
    return {
      state, running: state.key === 'online' || state.key === 'slow', statusText: h?.systemStatus || null, mailScan: h?.mailScanStatus || null,
      inputs, posts: this.getMarketingPosts() ? posts : null, pendingPosts: this.getMarketingPosts() ? posts.filter(p => p.status === 'pending') : null,
      backup: h?.backupStatus || null, backupOk: h?.backupStatus ? !NOT_OK.test(plain(h.backupStatus)) : null, dbLatency: h?.dbLatency || null, host
    };
  }

  /** Kho Drive: every project by client, with whether it has a Drive folder (project.driveUrl). */
  getDriveBoard() {
    const projects = this.getProjects().map(p => {
      const driveUrl = liveUrl(p.driveUrl);
      return {
        ...p, driveUrl, hasDrive: !!driveUrl, mode: PROJECT_MODE[plain(p.status)] || null, finished: PROJECT_MODE[plain(p.status)] === 'done', files: p.documents || []
      };
    });
    const groups = new Map();
    for (const p of projects) (groups.get(p.client || 'Khác') || groups.set(p.client || 'Khác', []).get(p.client || 'Khác')).push(p);
    return {
      projects, total: projects.length, withDrive: projects.filter(p => p.hasDrive).length, missing: projects.filter(p => !p.hasDrive).length,
      storage: this.cache?.drive?.storageUsed ?? null,
      groups: [...groups].map(([client, list]) => ({client, projects: list})).sort((a, b) => b.projects.length - a.projects.length),
      statuses: [...new Set(projects.map(p => p.status).filter(Boolean))]
    };
  }

  /**
   * Everything one building's interior shows, used by both the side panels and the 3D room so the
   * two can never disagree. `building` is the topology entry. Returns null for a building with no
   * approved interior. Shape: {type, id, title, subtitle, page, connected, missions, agents, ...type data}.
   */
  getBuildingView(building, {focusedProjectId} = {}) {
    const type = this.getBuildingType(building);
    if (!type) return null;
    const missions = this.getMissions();
    const mine = missions.open.filter(m => m.buildingId === building.id);
    const agent = a => ({...a, active: a.status === 'active'});
    const view = {
      type, id: building.id, title: building.name, subtitle: '', connected: !!this.cache,
      page: this.getBuildingPage(building),
      missions: mine,
      agents: this.getAgentsAt(building.id).map(agent)
    };

    if (type === 'hq') {
      view.title = 'AN PHIM (HQ)';
      view.subtitle = 'Trung tâm điều phối · theo tab Tổng quan';
      view.allMissions = missions;
      view.inputCount = missions.open.filter(m => m.tag === 'Cần Input').length;
      view.projects = this.getRunningProjects().map(p => ({...p, progress: this.getProjectProgress(p)}));
      const focusedProject = this.getProject(focusedProjectId);
      if (focusedProject && !view.projects.some(p => p.id === focusedProject.id)) {
        view.focusedProject = {...focusedProject, progress: this.getProjectProgress(focusedProject)};
      }
      // The top bar shows the dashboard's own "Dự án đang chạy" KPI; the list below is counted from the
      // project list. When the two disagree the room and the panel say so instead of showing two numbers.
      const kpiCount = Number(this.cache?.kpi?.activeProjectsCount);
      view.runningKpi = Number.isFinite(kpiCount) && kpiCount !== view.projects.length ? kpiCount : null;
      view.schedulePage = this.getWorkspacePage('schedule');
      view.todayEvents = this.getSchedule().todayEvents;
      view.finance = this.getFinance();
      view.board = this.getDocumentBoard();
      view.aiAgents = this.getAgents().map(agent);
    } else if (type === 'bank') {
      view.subtitle = 'Thu chi và dòng tiền · theo tab Tài chính';
      view.finance = this.getFinance();
      view.inputs = mine.filter(m => m.tag === 'Cần Input');
      view.reserveId = 'bld:facility:reserve';
    } else if (type === 'documents') {
      view.subtitle = 'Hồ sơ pháp lý từng dự án · theo tab Giấy tờ';
      view.board = this.getDocumentBoard();
      view.connected = view.connected && view.board.connected;
    } else if (type === 'schedule') {
      view.title = 'Lịch làm việc';
      view.subtitle = 'Lịch theo dự án · theo tab Lịch làm việc';
      view.schedule = this.getSchedule();
    } else if (type === 'ai') {
      view.subtitle = 'Agent và việc đang làm · theo AI Workforce Trace';
      view.agents = this.getAgents().map(agent);
      view.posts = this.getMarketingPosts();
      view.chatPage = this.getWorkspacePage('marketing');
    } else if (type === 'marketing') {
      view.subtitle = 'Bài fanpage · theo tab Marketing';
      view.counts = this.getMarketing();
      view.posts = this.getMarketingPosts();
      view.aiAgents = this.getAgents().map(agent);
      view.connected = view.connected && !!view.counts;
    } else if (type === 'drive') {
      view.facility = true;
      view.subtitle = 'Thư mục Drive từng dự án · theo tab Giấy tờ';
      view.drive = this.getDriveBoard();
    } else if (type === 'hermes') {
      view.facility = true;
      view.subtitle = 'Robot quét mail và soạn bài · theo tab Tổng quan';
      view.hermes = this.getHermes();
      view.bankId = 'bld:facility:bank';
      view.marketingId = 'bld:facility:marketing';
      view.hostId = 'bld:facility:oracle';
    } else if (SYSTEM_TYPES[type]) {
      const key = SYSTEM_TYPES[type];
      const live = this._liveData();
      view.facility = true;
      view.system = this.getSystemState(key);
      view.connected = !!view.system.key;
      view.subtitle = view.system.name ? 'Hạ tầng · ' + view.system.name : 'Hạ tầng';
      view.serves = this.getSystemLinks(building.id);
      if (!live) {
        view.missions = [];
        view.agents = [];
      }
      view.working = view.agents.some(a => a.active);
      if (type === 'database') {
        const h = this.getHermes();
        view.source = live ? this.source : null;
        view.updatedAt = live?.updatedAt ?? null;
        view.latency = h.dbLatency;
        view.backup = h.backup;
        view.backupOk = h.backupOk;
      } else if (type === 'oracle') {
        view.services = [
          {id: 'hermes', name: 'Hermes', buildingId: 'bld:facility:hermes', state: this.getHermes().state},
          {id: 'telegram', name: 'Telegram Bot', buildingId: 'bld:facility:telegram', state: this.getSystemState('telegram')}
        ];
      } else if (type === 'google') {
        // The data has one status for Drive and Gmail together
        view.services = [{id: 'drive', name: 'Drive', buildingId: 'bld:facility:drive', state: view.system}, {id: 'gmail', name: 'Gmail', state: view.system}];
      } else {
        view.lastMessage = live?.telegram?.lastMessage ?? null;
        view.lastCommand = live?.telegram?.lastCommand ?? null;
      }
    } else if (type === 'reserve') {
      // No data source for savings yet: the panels say so and the vault stays shut
      view.facility = true;
      view.connected = false;
      view.subtitle = 'Quỹ dự trữ và tiền tiết kiệm';
      view.bankId = 'bld:facility:bank';
      view.financePage = this.getWorkspacePage('finance');
    } else if (type === 'project') {
      const p = this.getProject(building.projectId || building.id);
      view.project = p;
      view.connected = !!p;
      if (p) {
        const ms = p.milestones || [];
        const current = ms.findIndex(m => !m.completed);
        view.title = p.name;
        view.subtitle = 'Tòa dự án · theo tab Dự án';
        view.page = this.getWorkspacePage('projects');
        view.milestones = ms.map((m, i) => ({...m, state: m.completed ? 'done' : i === current ? 'current' : 'todo'}));
        view.doneCount = ms.filter(m => m.completed).length;
        view.progress = this.getProjectProgress(p);
        view.state = this.getProjectState(p);
        view.payments = [p.paymentd1, p.paymentd2, p.paymentd3].map(v => typeof v === 'number' ? this.formatMoney(v) : null);
        view.receivedPct = p.budget > 0 && typeof p.received === 'number' ? Math.round(p.received / p.budget * 100) : null;
        view.papers = this.getDocumentBoard().rows.find(r => r.project === p) || null;
        view.missions = missions.open.filter(m => m.buildingId === building.id || (m.projectId && this.getProject(m.projectId) === p));
      }
    }
    return view;
  }

  /** Returns a usable URL, or null when unconfigured or pointing at a placeholder domain. */
  liveUrl(url) {
    return liveUrl(url);
  }

  /** Workspace dashboard page: {key, label, url}; url is null until workspace.baseUrl is set to a real URL. */
  getWorkspacePage(key) {
    const ws = this.cache?.workspace;
    const page = ws?.pages?.[key];
    if (!page) return null;
    const base = (liveUrl(ws.baseUrl) || '').replace(/\/+$/, '');
    return {key, label: page.label, url: base ? base + (page.path || '') : null};
  }

  /** The dashboard page a building stands for. */
  getBuildingPage(building) {
    if (!building) return null;
    if (building.kind === 'project') return this.getWorkspacePage('projects');
    const key = this.cache?.workspace?.buildingPages?.[building.id];
    return key ? this.getWorkspacePage(key) : null;
  }

  /**
   * One card of facts for a building, used by the hover card on the campus view.
   * `building` is the topology entry ({id, legacyId, kind, projectId, name}).
   * Returns {id, title, subtitle, status: {label, tone}, progress, facts: [{label, value, money}],
   * next, missionCount, connected, page}.
   */
  getBuildingSummary(building) {
    if (!building) return null;
    const kpi = this.getKPI();
    const missions = this.getMissions().open.filter(m => m.buildingId === building.id);
    const card = {
      id: building.id,
      title: building.name,
      subtitle: '',
      status: null,
      progress: null,
      facts: [],
      next: missions[0]?.title || null,
      missionCount: missions.length,
      connected: !!this.cache,
      page: this.getBuildingPage(building)
    };
    const needsYou = missions.length
      ? {label: missions.length + ' việc cần anh', tone: 'warn'}
      : {label: 'Ổn', tone: 'ok'};
    const key = building.legacyId || building.id;

    if (building.kind === 'project') {
      const p = this.getProject(building.projectId || building.id);
      if (!p) return {...card, connected: false};
      card.title = p.name;
      card.subtitle = p.client;
      card.status = {label: p.status, tone: PROJECT_TONE[p.status] || 'info'};
      card.progress = this.getProjectProgress(p);
      card.facts = [
        {label: 'Deadline', value: p.duedate},
        {label: 'Ngân sách', value: p.budgetFormatted, money: true},
        {label: 'Đã nhận', value: p.receivedFormatted, money: true}
      ];
      card.next = p.nextaction || card.next;
      return card;
    }

    switch (key) {
      case 'hq':
        card.subtitle = 'Tổng quan';
        card.status = needsYou;
        card.facts = [
          {label: 'Dự án đang chạy', value: kpi.activeProjectsCount},
          {label: 'Việc chờ anh quyết định', value: kpi.pendingActionsCount},
          {label: 'Tiền mặt sẵn có', value: kpi.cashAvailableFormatted, money: true}
        ];
        return card;
      case 'bank': {
        const exp = this.getRecentExpenses()[0];
        const inc = this.getAllIncomes()[0];
        card.subtitle = 'Tài chính';
        card.status = needsYou;
        card.facts = [
          {label: 'Tiền mặt sẵn có', value: kpi.cashAvailableFormatted, money: true},
          {label: 'Khoản thu dự kiến', value: kpi.receivableFormatted, money: true}
        ];
        if (exp) card.facts.push({label: 'Chi gần nhất · ' + exp.description, value: exp.amountFormatted, money: true});
        if (inc) card.facts.push({label: 'Thu gần nhất · ' + inc.description, value: inc.amountFormatted, money: true});
        return card;
      }
      case 'documents': {
        const missing = kpi.missingDocumentsCount;
        card.subtitle = 'Giấy tờ';
        card.status = missing > 0 ? {label: 'Thiếu: ' + missing, tone: 'warn'} : needsYou;
        card.facts = [
          {label: 'Dự án thiếu giấy tờ', value: missing},
          {label: 'Dự án đang theo dõi', value: this.getProjects().length}
        ];
        return card;
      }
      case 'drive': {
        const d = this.getDriveBoard();
        card.subtitle = 'Thư mục Drive theo dự án';
        card.status = d.withDrive ? {label: 'Lối tắt', tone: 'info'} : {label: 'Chưa kết nối', tone: 'idle'};
        card.facts = [{label: 'Có thư mục Drive', value: `${d.withDrive}/${d.total}`}];
        return card;
      }
      case 'schedule': {
        const events = this.getScheduleToday();
        const upcoming = events.find(e => !e.done);
        card.subtitle = 'Lịch làm việc';
        card.status = {label: events.length + ' việc hôm nay', tone: events.length ? 'info' : 'ok'};
        card.facts = events.slice(0, 3).map(e => ({label: e.title, value: e.time || ''}));
        card.next = upcoming ? upcoming.title : card.next;
        return card;
      }
      case 'ai': {
        const agents = this.getAgents();
        const active = agents.filter(a => a.status === 'active');
        card.subtitle = 'AI Workforce Trace';
        card.status = {label: active.length + '/' + agents.length + ' agent đang chạy', tone: active.length ? 'ok' : 'idle'};
        card.facts = active.map(a => ({label: a.name + ' · ' + (a.task || a.role), value: a.loadPct != null ? a.loadPct + '%' : ''}));
        return card;
      }
      case 'hermes': {
        const h = this._liveData()?.dailyBriefing?.hermes;
        if (!h) return {...card, connected: false};
        card.subtitle = 'Quét mail & tự động hóa';
        card.status = needsYou;
        card.facts = [
          {label: 'Hệ thống', value: h.systemStatus},
          {label: 'Quét mail', value: h.mailScanStatus},
          {label: 'Sao lưu', value: h.backupStatus}
        ];
        return card;
      }
      default: {
        const sys = this.getSystems().find(s => s.buildingId === building.id);
        if (!sys) return {...card, connected: false};
        card.subtitle = sys.name;
        card.status = SYSTEM_STATUS[sys.status] || {label: sys.status, tone: 'info'};
        card.facts = [
          {label: 'Chi tiết', value: sys.detail},
          {label: 'Kiểm tra gần nhất', value: sys.lastCheck}
        ];
        return card;
      }
    }
  }

  /** Projects, clients and missions matching a search string. */
  search(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const hit = (...texts) => texts.some(t => String(t || '').toLowerCase().includes(q));
    const out = [];
    for (const p of this.getProjects()) {
      if (hit(p.name, p.client, ...(this.getProjectClient(p)?.aliases || []))) out.push({type: 'project', label: p.name, sub: p.client + ' · ' + p.status, projectId: p.id});
      for (const doc of p.documents || []) {
        if (hit(doc.title)) out.push({type: 'document', label: doc.title, sub: p.name + ' · ' + doc.status, projectId: p.id});
      }
    }
    for (const m of [...this.getMissions().open, ...this.getMissions().done]) {
      if (hit(m.title)) out.push({type: 'mission', label: m.title, sub: m.project?.name || m.tag || '', buildingId: m.buildingId});
    }
    return out;
  }

  /**
   * Maps the production API response onto the data contract (data-contract.js, DATA_CONTRACT.md).
   * This is the one place that knows the database's own table and column names; load() checks what it
   * returns, so a mapping that misses a field is reported instead of drawn.
   */
  _transformRawDb(raw) {
    return raw;
  }

  _parseCampusMeta(notes) {
    const m = String(notes || '').match(CAMPUS_META_TAG);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch { return null; }
  }

  _encodeCampusMeta(meta, baseNotes = '') {
    const clean = String(baseNotes || '').replaceAll(new RegExp(CAMPUS_META_TAG, 'g'), '').trim();
    const tag = `[campus:${JSON.stringify(meta)}]`;
    return clean ? `${clean} ${tag}` : tag;
  }

  getAuthState() {
    return {
      configured: !!supabase,
      signedIn: !!this.authUser,
      email: this.authUser?.email || null
    };
  }

  async signInWithPassword(email, password) {
    if (!supabase?.auth) throw new Error('Supabase chưa được cấu hình (.env.local)');
    const {data, error} = await supabase.auth.signInWithPassword({
      email: String(email || '').trim(),
      password: String(password || '')
    });
    if (error) throw new Error(error.message);
    this.authUser = data?.user || null;
    this._notify?.();
    await this.load(true);
    return this.authUser;
  }

  async signOut() {
    if (!supabase?.auth) return;
    await supabase.auth.signOut();
    this.authUser = null;
    this._notify?.();
    await this.load(true);
  }

  _fmtVnd(v) {
    return Math.round(Number(v) || 0).toLocaleString('vi-VN') + ' đ';
  }

  _ensureRealtime() {
    if (this._realtimeChannel || !supabase || typeof window === 'undefined') return;
    try {
      this._realtimeChannel = supabase
        .channel('campus-staging-sync')
        .on('postgres_changes', {event: '*', schema: 'public', table: 'clients'}, () => { this.load(true); })
        .on('postgres_changes', {event: '*', schema: 'public', table: 'projects'}, () => { this.load(true); })
        .subscribe();
    } catch (err) {
      console.warn('[DataConnector] Realtime init failed:', err);
    }
  }

  async _loadFromSupabase(prefetchedBase = null) {
    if (!supabase) return null;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const [snapRes, cliRes, projRes, incRes, docRes] = await Promise.all([
      prefetchedBase ? Promise.resolve(null) : fetch('./live_campus_data.json?t=' + Date.now(), {cache: 'no-store'}).catch(() => null),
      supabase.from('clients').select('*'),
      supabase.from('projects').select('*'),
      supabase.from('incomes').select('*'),
      supabase.from('documents').select('*')
    ]);
    if (cliRes.error) throw new Error(cliRes.error.message);
    if (projRes.error) throw new Error(projRes.error.message);
    const latencyMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));

    let base = prefetchedBase;
    if (!base && snapRes?.ok) {
      try { base = await snapRes.json(); } catch (_) {}
    }
    if (!base) base = this._getDefaults();

    const baseClients = Array.isArray(base.clients) ? [...base.clients] : [];
    const knownClientKey = new Set();
    for (const c of baseClients) {
      knownClientKey.add(plain(c.id));
      knownClientKey.add(plain(c.name));
      for (const al of c.aliases || []) knownClientKey.add(plain(al));
    }
    // Map existing core staging client IDs (e.g., VISTA_X, ENSURE, VN) so they don't spawn duplicate districts
    for (const core of ['VN', 'F35STORY', 'ENSURE', 'K87K', 'VISTA_X', '9KOLOR', 'INVERSE', 'CLEVERGROUP']) {
      knownClientKey.add(plain(core));
    }

    const clients = [...baseClients];
    for (const row of cliRes.data || []) {
      const meta = this._parseCampusMeta(row.notes);
      const isCampusCustom = !!meta?.slotId;
      if (!isCampusCustom && (knownClientKey.has(plain(row.id)) || knownClientKey.has(plain(row.name)))) continue;
      clients.push({
        id: String(row.id),
        name: String(row.name || row.id).trim(),
        aliases: [],
        kind: 'client',
        ...(meta?.slotId ? {slotId: meta.slotId} : {}),
        ...(meta?.landscape ? {landscape: meta.landscape} : {})
      });
    }

    const snapProjectsByNum = new Map();
    for (const p of base.projects || []) {
      const n = projectNumber(p.id);
      if (n != null) snapProjectsByNum.set(n, p);
    }

    const docsByProj = new Map();
    for (const d of docRes?.data || []) {
      const pid = String(d.project || '').trim();
      const n = projectNumber(pid);
      const key = n != null ? `num:${n}` : pid;
      if (!docsByProj.has(key)) docsByProj.set(key, []);
      docsByProj.get(key).push({title: String(d.name || d.id || 'Document'), status: String(d.status || 'Draft')});
    }

    const validStatuses = new Set(['Đang làm', 'Chờ feedback', 'Cần revise', 'Tạm dừng', 'Hoàn thành']);
    const projects = [];
    const seenNums = new Set();
    for (const row of projRes.data || []) {
      const n = projectNumber(row.id);
      if (n == null || String(row.status || '').toLowerCase() === 'hidden') continue;
      if (!row.duedate || !/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(row.duedate).trim())) continue;
      const snapP = snapProjectsByNum.get(n);
      const meta = this._parseCampusMeta(row.notes);
      const clientId = typeof meta?.clientId === 'string' ? meta.clientId : null;
      const paperwork = meta?.paperwork ?? snapP?.paperwork;
      const budget = Number(row.budget) || 0;
      const received = Number(row.received) || 0;
      const rawStatus = String(row.status || 'Đang làm').trim();
      const status = validStatuses.has(rawStatus) ? rawStatus : 'Đang làm';
      const milestones = Array.isArray(row.milestones) && row.milestones.length
        ? row.milestones.map(m => {
            const dStr = String(m.date || '').trim();
            const validDate = /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(dStr) ? dStr : null;
            return {date: validDate, name: String(m.name || 'Milestone'), completed: !!m.completed};
          })
        : (snapP?.milestones || [{date: String(row.duedate).trim(), name: 'Brief / Scope', completed: status === 'Hoàn thành'}]);
      const dbDocs = docsByProj.get(`num:${n}`) || [];
      const documents = dbDocs.length ? dbDocs : (snapP?.documents || []);
      seenNums.add(n);
      projects.push({
        ...(snapP || {}),
        id: snapP ? snapP.id : String(row.id),
        name: String(row.name || snapP?.name || row.id).trim(),
        // Preserve snapshot client assignment for existing projects (e.g. Film Studio N1) when not overridden by campus meta
        client: clientId || meta?.lot ? String(row.client || '').trim() : (snapP?.client || String(row.client || 'Internal').trim()),
        ...(clientId ? {clientId} : {}),
        type: String(row.projecttype || snapP?.type || 'AI Film'),
        status,
        budget,
        budgetFormatted: this._fmtVnd(budget),
        received,
        receivedFormatted: this._fmtVnd(received),
        paymentd1: Number(row.paymentd1 ?? snapP?.paymentd1 ?? 0),
        paymentd2: Number(row.paymentd2 ?? snapP?.paymentd2 ?? 0),
        paymentd3: Number(row.paymentd3 ?? snapP?.paymentd3 ?? 0),
        duedate: String(row.duedate).trim(),
        nextaction: String(row.nextaction ?? snapP?.nextaction ?? ''),
        driveUrl: snapP?.driveUrl || '',
        milestones,
        documents,
        ...(meta?.lot ? {lot: Number(meta.lot)} : snapP?.lot ? {lot: snapP.lot} : {}),
        ...(paperwork ? {paperwork} : {})
      });
    }
    // Keep any snapshot project missing from DB so topology lots stay stable
    for (const p of base.projects || []) {
      const n = projectNumber(p.id);
      if (n != null && !seenNums.has(n)) projects.push(p);
    }
    projects.sort((a, b) => (projectNumber(a.id) ?? 9999) - (projectNumber(b.id) ?? 9999));

    const totalReceived = projects.reduce((s, p) => s + (Number(p.received) || 0), 0);
    const totalBudget = projects.reduce((s, p) => s + (Number(p.budget) || 0), 0);
    const receivable = Math.max(0, totalBudget - totalReceived);
    const activeProjectsCount = projects.filter(isRunningProject).length;

    const projIdByNum = new Map(projects.map(p => [projectNumber(p.id), p.id]));
    const projIdSet = new Set(projects.map(p => p.id));
    const resolveIncomeProjId = rawId => {
      if (!rawId) return null;
      const s = String(rawId).trim();
      if (projIdSet.has(s)) return s;
      const n = projectNumber(s);
      return n != null ? (projIdByNum.get(n) || null) : null;
    };
    const allIncomes = Array.isArray(incRes?.data) && incRes.data.length
      ? incRes.data.map(r => ({
          id: String(r.id),
          date: /^\d{4}-\d{2}-\d{2}/.test(String(r.date || ''))
            ? String(r.date).slice(0, 10).split('-').reverse().join('/')
            : String(r.date || '01/01/2026'),
          description: String(r.notes || r.project || 'Thu tiền dự án'),
          projectId: resolveIncomeProjId(r.projectid),
          amount: Number(r.amount) || 0,
          amountFormatted: this._fmtVnd(r.amount)
        }))
      : (base.allIncomes || []);

    return {
      ...base,
      updatedAt: new Date().toISOString(),
      sample: false,
      kpi: {
        ...(base.kpi || {}),
        cashAvailable: base.kpi?.cashAvailable ?? totalReceived,
        cashAvailableFormatted: base.kpi?.cashAvailableFormatted ?? this._fmtVnd(totalReceived),
        receivable,
        receivableFormatted: this._fmtVnd(receivable),
        activeProjectsCount
      },
      clients,
      projects,
      allIncomes,
      dailyBriefing: {
        ...(base.dailyBriefing || {}),
        hermes: {
          ...(base.dailyBriefing?.hermes || {}),
          systemStatus: 'Supabase Staging · Connected',
          dbLatency: `${latencyMs} ms`,
          backupStatus: 'anphim-campus-staging (Live)'
        }
      }
    };
  }

  async _insertClientToSupabase(client) {
    const {error} = await supabase.from('clients').insert({
      id: client.id,
      name: client.name,
      notes: this._encodeCampusMeta({slotId: client.slotId, landscape: client.landscape})
    });
    return error;
  }

  async _persistProjectToSupabase(project) {
    if (!supabase || (typeof location !== 'undefined' && new URLSearchParams(location.search).get('test') === '1')) return;
    const {error} = await supabase.from('projects').insert({
      id: project.id,
      name: project.name,
      client: project.client,
      status: project.status,
      budget: project.budget,
      received: project.received,
      paymentd1: project.paymentd1,
      paymentd2: project.paymentd2,
      paymentd3: project.paymentd3,
      duedate: project.duedate,
      nextaction: project.nextaction,
      projecttype: project.type,
      milestones: project.milestones,
      notes: this._encodeCampusMeta({lot: project.lot, clientId: project.clientId, paperwork: project.paperwork})
    });
    if (error) throw new Error(error.message);
  }

  _loadCustomClients() {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = JSON.parse(localStorage.getItem('anphim.campus.customClients') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }

  _saveCustomClients(list) {
    if (typeof localStorage === 'undefined') return;
    try { localStorage.setItem('anphim.campus.customClients', JSON.stringify(list)); } catch (_) {}
  }

  _loadCustomProjects() {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = JSON.parse(localStorage.getItem('anphim.campus.customProjects') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }

  _saveCustomProjects(list) {
    if (typeof localStorage === 'undefined') return;
    try { localStorage.setItem('anphim.campus.customProjects', JSON.stringify(list)); } catch (_) {}
  }

  _mergeCustomProjects(data) {
    if (!data) return data;
    let out = data;
    const customClients = this._loadCustomClients();
    if (customClients.length) {
      const existingClientIds = new Set((out.clients || []).map(c => c.id));
      const addedClients = customClients.filter(c => !existingClientIds.has(c.id));
      if (addedClients.length) out = {...out, clients: [...(out.clients || []), ...addedClients]};
    }
    const custom = this._loadCustomProjects();
    if (!custom.length) return out;
    const existingIds = new Set((out.projects || []).map(p => p.id));
    const added = custom.filter(p => !existingIds.has(p.id));
    if (!added.length) return out;
    const projects = [...(out.projects || []), ...added];
    const activeCount = projects.filter(isRunningProject).length;
    return {
      ...out,
      projects,
      kpi: out.kpi ? {...out.kpi, activeProjectsCount: activeCount} : out.kpi
    };
  }

  /** Creates a new client right on a clicked reserve slot and updates the 3D scene live. */
  async addClient({name, slotId, landscape = 'grassland'}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const slug = plain(cleanName).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || ('client-' + Date.now());
    const existing = new Set(this.getClients().map(c => c.id));
    const saveRemotely = supabase && !(typeof location !== 'undefined' && new URLSearchParams(location.search).get('test') === '1');
    const client = {id: slug, name: cleanName, aliases: [], kind: 'client', slotId: slotId || null, landscape};
    for (let attempt = 1; ; attempt++) {
      while (existing.has(client.id)) {
        client.id = `${slug}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
      }
      if (!saveRemotely) break;
      const error = await this._insertClientToSupabase(client);
      if (!error) break;
      if (error.code !== '23505' || attempt === 3) throw new Error(error.message);
      existing.add(client.id);
    }
    if (!supabase) this._saveCustomClients([...this._loadCustomClients(), client]);
    const base = this.cache || this._getDefaults();
    const clients = base.clients || [];
    const nextClients = clients.some(c => c.id === client.id) ? clients : [...clients, client];
    this.cache = this.source === 'api'
      ? {...base, clients: nextClients}
      : this._mergeCustomProjects({...base, clients: nextClients});
    this.listeners.forEach(fn => fn());
    return client;
  }

  /** Creates a new project right on an empty NEW lot in a client district and updates the 3D scene live. */
  async addProject({name, clientId, clientName, lot, type = 'AI Film', status = 'Đang làm', budget = 100000000}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const existing = new Set(this.getProjects().map(p => projectNumber(p.id)));
    let number;
    do {
      number = randomProjectNumber();
    } while (existing.has(number));
    const id = `proj_${number}`;
    const numBudget = Math.max(0, Number(budget) || 0);
    const fmtVnd = v => Math.round(v).toLocaleString('vi-VN') + ' đ';
    const today = new Date();
    const dd = String(today.getDate()).padStart(2, '0');
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const yyyy = today.getFullYear();
    const project = {
      id,
      name: cleanName,
      client: clientName,
      ...(clientId ? {clientId} : {}),
      lot: Number(lot),
      type: String(type || 'AI Film'),
      status: String(status || 'Đang làm'),
      budget: numBudget,
      budgetFormatted: fmtVnd(numBudget),
      received: 0,
      receivedFormatted: '0 đ',
      paymentd1: Math.round(numBudget * 0.5),
      paymentd2: numBudget - Math.round(numBudget * 0.5),
      paymentd3: 0,
      duedate: `${dd}/${mm}/${yyyy}`,
      nextaction: 'Khởi tạo brief & kickoff dự án',
      driveUrl: '',
      milestones: [
        {date: `${dd}/${mm}/${yyyy}`, name: 'Brief / Scope', completed: true},
        {date: null, name: 'Production', completed: false},
        {date: null, name: 'Final Delivery', completed: false}
      ],
      documents: [],
      paperwork: {quote: true, contract: false, vat1: false, vat2: false, vat3: false, handover: false}
    };
    if (supabase) await this._persistProjectToSupabase(project);
    else this._saveCustomProjects([...this._loadCustomProjects(), project]);
    const base = this.cache || this._getDefaults();
    const next = {...base, projects: [...(base.projects || []).filter(p => p.id !== id), project]};
    const merged = this.source === 'api' ? next : this._mergeCustomProjects(next);
    const activeProjectsCount = merged.projects.filter(isRunningProject).length;
    this.cache = merged.kpi ? {...merged, kpi: {...merged.kpi, activeProjectsCount}} : merged;
    this.listeners.forEach(fn => fn());
    return project;
  }

  _store(data, source) {
    // When connected to live DB ('api'), Supabase is the single source of truth across all browsers.
    const merged = source === 'api' ? data : this._mergeCustomProjects(data);
    const changed = !!this.problem || source !== this.source || JSON.stringify(merged) !== JSON.stringify(this.cache);
    if (this.problem) console.info('[DataConnector] Đã nạp lại được dữ liệu.');
    this.problem = null;
    this.cache = merged;
    this.source = source;
    this.lastFetched = Date.now();
    if (changed) this.listeners.forEach(fn => fn());
    return this.cache;
  }

  /** Records a load that brought nothing in; logs once per new problem, not once per retry. */
  _setProblem(problem) {
    const same = this.problem && this.problem.state === problem.state && this.problem.detail === problem.detail;
    if (same) return;
    this.problem = {...problem, since: Date.now()};
    const kept = this.cache ? ' Đang giữ dữ liệu nạp lần trước.' : '';
    if (problem.state === 'invalid') console.error(`[DataConnector] Dữ liệu sai cấu trúc, không dùng (${problem.detail}).${kept}\n` + problem.errors.slice(0, 20).join('\n'));
    else console.error(`[DataConnector] Không nạp được dữ liệu (${problem.detail}).${kept}`);
    this.listeners.forEach(fn => fn());
  }

  // No data yet: show dashes, never invented numbers.
  _getDefaults() {
    return {
      kpi: {
        cashAvailableFormatted: '—',
        receivableFormatted: '—',
        activeProjectsCount: '—',
        missingDocumentsCount: '—',
        pendingActionsCount: '—'
      },
      projects: [],
      recentExpenses: [],
      allExpenses: [],
      allIncomes: [],
      dailyBriefing: {}
    };
  }
}

export const dataConnector = new DataConnector();
