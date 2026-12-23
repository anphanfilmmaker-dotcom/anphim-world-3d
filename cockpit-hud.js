/**
 * cockpit-hud.js
 * Renders the 3-Zone Symmetrical Cockpit HUD Overlay (Top Macro Bar, Left Wing, Right Wing)
 * for AN PHIM World Command Dashboard.
 */

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const COCKPIT_HUD_CSS = `
#cockpit-hud-root{position:fixed;inset:0;pointer-events:none;z-index:40;display:flex;flex-direction:column;padding:16px;user-select:none;font-family:system-ui,-apple-system,sans-serif;color:#e5e7eb}
#cockpit-hud-root *{box-sizing:border-box}
#cockpit-hud-root .ch-glass{background:rgba(19,31,39,.88);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.15);border-radius:16px;box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 14px 34px rgba(0,0,0,.34)}
#cockpit-hud-root .ch-hdr{pointer-events:auto;padding:12px 20px;margin-bottom:12px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px}
#cockpit-hud-root .ch-grid{flex:1;display:grid;grid-template-columns:1fr;gap:16px;pointer-events:none;overflow:hidden}
@media(min-width:1024px){#cockpit-hud-root .ch-grid{grid-template-columns:repeat(12,minmax(0,1fr))}#cockpit-hud-root .ch-left{grid-column:span 3/span 3}#cockpit-hud-root .ch-mid{grid-column:span 5/span 5}#cockpit-hud-root .ch-right{grid-column:span 4/span 4}}
#cockpit-hud-root .ch-col{pointer-events:auto;display:flex;flex-direction:column;gap:12px;overflow-y:auto;padding-right:4px}
#cockpit-hud-root .ch-card{padding:14px;display:flex;flex-direction:column;gap:10px;font-size:12px}
#cockpit-hud-root .ch-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
#cockpit-hud-root .ch-head{padding-bottom:6px;border-bottom:1px solid #262626}
#cockpit-hud-root .ch-label{font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;text-transform:uppercase;letter-spacing:.06em;color:#a3a3a3}
#cockpit-hud-root .ch-kpi-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
#cockpit-hud-root .ch-box{background:rgba(23,23,23,.65);padding:8px;border-radius:8px;border:1px solid #262626}
#cockpit-hud-root .ch-btn{width:100%;padding:6px 10px;background:rgba(23,23,23,.82);border:1px solid #262626;border-radius:8px;color:#d4d4d4;text-align:left;display:flex;align-items:center;justify-content:space-between;cursor:pointer;transition:.15s;font-size:12px}
#cockpit-hud-root .ch-btn:hover{background:rgba(16,185,129,.1);border-color:rgba(16,185,129,.4)}
#cockpit-hud-root .ch-btn.is-active{border-color:#10b981;color:#34d399;font-weight:700}
#cockpit-hud-root .ch-btn.is-active-cyan{border-color:#06b6d4;color:#22d3ee;font-weight:700}
#cockpit-hud-root .ch-btn.is-active-amber{border-color:#f59e0b;color:#fbbf24;font-weight:700}
#cockpit-hud-root .ch-exit{padding:4px 10px;background:rgba(38,38,38,.85);color:#d4d4d4;border:1px solid rgba(255,255,255,.12);border-radius:6px;font-size:12px;cursor:pointer}
#cockpit-hud-root .ch-exit:hover{background:#404040}
#cockpit-hud-root .ch-tab{padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;border:1px solid transparent;background:#171717;color:#a3a3a3}
#cockpit-hud-root .ch-tab.is-amber{background:rgba(245,158,11,.2);color:#fbbf24;border-color:rgba(245,158,11,.35)}
#cockpit-hud-root .ch-tab.is-emerald{background:rgba(16,185,129,.2);color:#34d399;border-color:rgba(16,185,129,.35)}
#cockpit-hud-root .ch-tab.is-cyan{background:rgba(6,182,212,.2);color:#22d3ee;border-color:rgba(6,182,212,.35)}
#cockpit-hud-root .ch-select{background:#171717;border:1px solid #262626;color:#d4d4d4;border-radius:6px;padding:4px 6px;font-size:10px;width:100%}
#cockpit-hud-root .ch-list{display:flex;flex-direction:column;gap:6px;overflow-y:auto;max-height:380px;padding-right:4px}
#cockpit-hud-root .ch-tag{padding:1px 5px;border-radius:4px;font-size:9px;font-family:ui-monospace,monospace}
#cockpit-hud-root .ch-cta{width:100%;padding:8px 12px;border:0;border-radius:8px;background:linear-gradient(90deg,#ea580c,#d97706);color:#fff;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer;box-shadow:0 8px 20px rgba(67,20,7,.45)}
#cockpit-hud-root .ch-link{width:100%;padding:8px;border-radius:8px;background:rgba(5,150,105,.2);border:1px solid rgba(16,185,129,.4);color:#34d399;text-align:center;font-weight:700;font-size:12px;text-decoration:none;display:flex;align-items:center;justify-content:center;gap:6px}
#cockpit-hud-root .ch-dot{width:8px;height:8px;border-radius:999px;background:#10b981;display:inline-block;animation:ch-pulse 1.5s ease-in-out infinite}
@keyframes ch-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(1.25)}}
#cockpit-hud-root .font-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
#cockpit-hud-root .font-bold{font-weight:700}
#cockpit-hud-root .truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

export class CockpitHUD {
  constructor(dataConnector, onJumpDepartment, onExit) {
    this.dataConnector = dataConnector;
    this.onJumpDepartment = onJumpDepartment;
    this.onExit = onExit;

    this.currentDept = 'hq';
    this.activeFinanceTab = 'expenses';
    this.activeBriefingTab = 'tramanh';
    this.financeFilter = {
      month: 'all',
      project: 'all',
      category: 'all',
      method: 'all'
    };

    this.container = null;
    this.initDOM();
  }

  initDOM() {
    if (!document.getElementById('cockpit-hud-style')) {
      const st = document.createElement('style');
      st.id = 'cockpit-hud-style';
      st.textContent = COCKPIT_HUD_CSS;
      document.head.appendChild(st);
    }
    let hud = document.getElementById('cockpit-hud-root');
    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'cockpit-hud-root';
      document.body.appendChild(hud);
    }
    this.container = hud;
  }

  render(buildingId = 'bld:facility:hq') {
    const kpi = this.dataConnector.getKPI();
    const recentExp = this.dataConnector.getRecentExpenses();
    const allExp = this.dataConnector.getAllExpenses();
    const allInc = this.dataConnector.getAllIncomes();
    const briefing = this.dataConnector.getDailyBriefing();

    // Map building ID to view
    let viewType = 'hq';
    if (buildingId.includes('bank') || buildingId.includes('reserve')) viewType = 'bank';
    else if (buildingId.includes('ai') || buildingId.includes('hermes')) viewType = 'ai';
    else if (buildingId.includes('doc') || buildingId.includes('drive')) viewType = 'docs';
    else if (buildingId.includes('sched')) viewType = 'schedule';
    else if (buildingId.includes('project')) viewType = 'project';
    this.currentDept = viewType;

    this.container.innerHTML = `
      <!-- TOP MACRO BAR -->
      <header class="ch-glass ch-hdr">
        <div style="display:flex;align-items:center;gap:12px">
          <div style="width:32px;height:32px;border-radius:8px;background:rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.35);display:flex;align-items:center;justify-content:center;font-weight:700;color:#34d399;font-size:13px">
            AP
          </div>
          <div>
            <h1 style="margin:0;font-size:13px;font-weight:700;color:#fff;letter-spacing:.04em;text-transform:uppercase;display:flex;align-items:center;gap:8px">
              AN PHIM World <span style="font-size:10px;padding:2px 8px;border-radius:4px;background:rgba(16,185,129,.2);color:#34d399;border:1px solid rgba(16,185,129,.3)" class="font-mono">Cockpit v2.5</span>
            </h1>
            <p style="margin:2px 0 0;font-size:11px;color:#a3a3a3">Command Center · Three.js Diorama</p>
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:14px;font-size:12px" class="font-mono">
          <div style="text-align:right">
            <span style="color:#a3a3a3;font-size:11px">Tiền mặt sẵn có:</span>
            <span style="color:#34d399;margin-left:4px" class="font-mono font-bold">${esc(kpi.cashAvailableFormatted)}</span>
          </div>
          <div style="height:20px;width:1px;background:#262626"></div>
          <div style="text-align:right">
            <span style="color:#a3a3a3;font-size:11px">Dự án đang chạy:</span>
            <span style="color:#22d3ee;margin-left:4px" class="font-mono font-bold">${esc(kpi.activeProjectsCount)} Jobs</span>
          </div>
          <div style="height:20px;width:1px;background:#262626"></div>
          <button id="btn-hud-exit" class="ch-exit">✕ Thoát Inspect</button>
        </div>
      </header>

      <!-- 3-ZONE COCKPIT SPREAD -->
      <div class="ch-grid">
        <aside class="ch-col ch-left">
          <div class="ch-glass ch-card">
            <div class="ch-row ch-head">
              <span class="ch-label">Chỉ Số Vĩ Mô (CEO)</span>
              <span class="ch-dot"></span>
            </div>
            <div class="ch-kpi-grid">
              <div class="ch-box">
                <span style="font-size:10px;color:#a3a3a3;display:block">Tiền mặt khả dụng</span>
                <span style="color:#34d399;font-size:12px" class="font-mono font-bold">${esc(kpi.cashAvailableFormatted)}</span>
                <span style="font-size:9px;color:#10b981;display:block">↑ Khớp sao kê</span>
              </div>
              <div class="ch-box">
                <span style="font-size:10px;color:#a3a3a3;display:block">Khoản phải thu</span>
                <span style="color:#22d3ee;font-size:12px" class="font-mono font-bold">${esc(kpi.receivableFormatted)}</span>
                <span style="font-size:9px;color:#a3a3a3;display:block">Wincity, Nexius</span>
              </div>
              <div class="ch-box">
                <span style="font-size:10px;color:#a3a3a3;display:block">Dự án đang chạy</span>
                <span style="color:#fbbf24;font-size:12px" class="font-mono font-bold">${esc(kpi.activeProjectsCount)} Jobs</span>
                <span style="font-size:9px;color:#fb7185;display:block">1 Cần revise</span>
              </div>
              <div class="ch-box">
                <span style="font-size:10px;color:#a3a3a3;display:block">Thiếu giấy tờ</span>
                <span style="color:#fb923c;font-size:12px" class="font-mono font-bold">${esc(kpi.missingDocumentsCount)} Jobs</span>
                <span style="font-size:9px;color:#fb923c;display:block">Chờ biên bản TL</span>
              </div>
            </div>
          </div>

          <div class="ch-glass ch-card" style="gap:6px">
            <span class="ch-label" style="margin-bottom:4px">Điều Hướng Nhanh (Jump)</span>
            <button data-jump="bld:facility:hq" class="ch-btn ${viewType === 'hq' ? 'is-active' : ''}">
              <span>🏛️ Trụ Sở Chính (HQ)</span><span style="color:#737373;font-size:10px">→</span>
            </button>
            <button data-jump="bld:facility:bank" class="ch-btn ${viewType === 'bank' ? 'is-active' : ''}">
              <span>🏦 Ban Tài Chính &amp; Két Sắt</span><span style="color:#737373;font-size:10px">→</span>
            </button>
            <button data-jump="bld:facility:ai" class="ch-btn ${viewType === 'ai' ? 'is-active-cyan' : ''}">
              <span>🤖 AI Studio (5 Agents)</span><span style="color:#737373;font-size:10px">→</span>
            </button>
            <button data-jump="bld:facility:documents" class="ch-btn ${viewType === 'docs' ? 'is-active-amber' : ''}">
              <span>📂 Nhà Giấy Tờ &amp; Pháp Lý</span><span style="color:#737373;font-size:10px">→</span>
            </button>
            <button data-jump="bld:facility:schedule" class="ch-btn ${viewType === 'schedule' ? 'is-active' : ''}">
              <span>📅 Kiosk Lịch Trình (Schedule)</span><span style="color:#737373;font-size:10px">→</span>
            </button>
          </div>
        </aside>

        <div class="ch-mid" style="pointer-events:none"></div>

        <aside class="ch-col ch-right">
          ${this._renderRightWing(viewType, kpi, recentExp, allExp, allInc, briefing, buildingId)}
        </aside>
      </div>
    `;

    this._bindEvents();
  }

  _renderRightWing(viewType, kpi, recentExp, allExp, allInc, briefing, buildingId) {
    if (viewType === 'bank') {
      return this._renderBankLedger(allExp, allInc);
    }

    if (viewType === 'project') {
      const proj = this.dataConnector.getProject(buildingId);
      return this._renderProjectCard(proj);
    }

    // Default: HQ Executive View
    return this._renderHQView(kpi, recentExp, briefing);
  }

  _renderHQView(kpi, recentExp, briefing) {
    return `
      <div class="ch-glass ch-card">
        <div class="ch-row ch-head">
          <span class="ch-label">Chi Phí 3 Ngày Gần Nhất</span>
          <span style="font-size:10px;color:#34d399" class="font-mono">Đã đối soát</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px">
          ${recentExp.map(e => `
            <div class="ch-box ch-row">
              <div style="overflow:hidden;padding-right:8px">
                <span class="font-bold truncate" style="color:#fff;display:block;font-size:11px">${esc(e.payee || e.description || '')}</span>
                <span style="font-size:10px;color:#a3a3a3">${esc(e.date)} · ${esc(e.category)}</span>
              </div>
              <span class="font-mono font-bold" style="color:#fb7185;font-size:12px;flex-shrink:0">${esc(e.amountFormatted)}</span>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="ch-glass ch-card">
        <div class="ch-row ch-head">
          <span class="ch-label">Báo Cáo Hàng Ngày</span>
          <div style="display:flex;gap:4px">
            <button id="tab-brief-tramanh" class="ch-tab ${this.activeBriefingTab === 'tramanh' ? 'is-emerald' : ''}">Trâm Anh PM</button>
            <button id="tab-brief-hermes" class="ch-tab ${this.activeBriefingTab === 'hermes' ? 'is-cyan' : ''}">Hermes Lab</button>
          </div>
        </div>

        ${this.activeBriefingTab === 'tramanh' ? `
          <div style="display:flex;flex-direction:column;gap:8px">
            <div class="ch-box" style="font-size:11px;line-height:1.5">
              <span style="color:#34d399;font-weight:700;display:block;margin-bottom:4px">🎯 Tiến độ Dự án Hôm Nay:</span>
              <p style="margin:0;color:#d4d4d4">
                ${esc(briefing.tramanh.activeProjectsSummary)}<br>
                ${briefing.tramanh.highlights.map(h => `• ${esc(h)}`).join('<br>')}
              </p>
            </div>
            <div class="ch-row" style="padding:8px;border-radius:6px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.25);font-size:11px;color:#fcd34d">
              <span>⚠️ ${esc(briefing.tramanh.pendingActionsSummary)}</span>
              <span style="font-weight:700;text-decoration:underline;cursor:pointer">Xem ngay</span>
            </div>
          </div>
        ` : `
          <div class="ch-box" style="font-size:11px;line-height:1.5">
            <span style="color:#22d3ee;font-weight:700;display:block;margin-bottom:4px">🤖 Cronjobs &amp; Tự Động Hóa:</span>
            <p style="margin:0;color:#d4d4d4">
              • Trạng thái: ${esc(briefing.hermes.systemStatus)}<br>
              • Quét mail: ${esc(briefing.hermes.mailScanStatus)}<br>
              • Supabase DB: ${esc(briefing.hermes.dbLatency)}<br>
              • Backup: ${esc(briefing.hermes.backupStatus)}
            </p>
          </div>
        `}

        <button class="ch-cta">
          <span class="ch-dot" style="background:#fff"></span>
          <span>DUYỆT ${esc(kpi.pendingActionsCount)} QUYẾT ĐỊNH CHỜ SẾP</span>
        </button>
      </div>
    `;
  }

  _renderBankLedger(allExp, allInc) {
    const isExpenses = this.activeFinanceTab === 'expenses';
    const list = isExpenses ? allExp : allInc;
    const totalSum = list.reduce((sum, item) => sum + (item.amount || 0), 0);
    const formattedSum = totalSum.toLocaleString('vi-VN') + ' đ';

    return `
      <div class="ch-glass ch-card" style="max-height:calc(100vh - 6rem)">
        <div class="ch-row ch-head">
          <div style="display:flex;gap:6px">
            <button id="btn-tab-exp" class="ch-tab ${isExpenses ? 'is-amber' : ''}">↘ KHOẢN CHI (${allExp.length})</button>
            <button id="btn-tab-inc" class="ch-tab ${!isExpenses ? 'is-emerald' : ''}">↗ KHOẢN THU (${allInc.length})</button>
          </div>
          <div style="text-align:right">
            <span style="font-size:9px;color:#a3a3a3;display:block" class="font-mono">TỔNG LỌC</span>
            <span style="font-size:13px;color:#fbbf24" class="font-mono font-bold">${esc(formattedSum)}</span>
          </div>
        </div>

        <div class="ch-kpi-grid" style="gap:6px">
          <select class="ch-select"><option>Tất cả tháng ▾</option></select>
          <select class="ch-select"><option>Tất cả dự án ▾</option></select>
          <select class="ch-select"><option>Tất cả danh mục ▾</option></select>
          <select class="ch-select"><option>PT thanh toán ▾</option></select>
        </div>

        <div class="ch-list custom-scroll">
          ${list.slice(0, 30).map(t => `
            <div class="ch-box">
              <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;flex-wrap:wrap">
                <span style="font-size:9px;color:#a3a3a3" class="font-mono">${esc(t.date)}</span>
                ${t.paymentmethod ? `<span class="ch-tag" style="background:#262626;color:#d4d4d4">${esc(t.paymentmethod.toUpperCase())}</span>` : ''}
                <span class="ch-tag" style="background:rgba(59,130,246,.2);color:#60a5fa">${esc(t.projectname || 'CÔNG TY')}</span>
                ${t.category ? `<span class="ch-tag" style="background:rgba(245,158,11,.2);color:#fbbf24">${esc(t.category)}</span>` : ''}
              </div>
              <div class="ch-row">
                <div style="overflow:hidden;padding-right:8px">
                  <span class="font-bold truncate" style="color:#fff;display:block;font-size:11px">${esc(t.payee || t.client || t.description || 'Giao dịch')}</span>
                  <span class="truncate" style="font-size:10px;color:#a3a3a3;display:block">${esc(t.notes || '')}</span>
                </div>
                <span class="font-mono font-bold" style="font-size:12px;flex-shrink:0;color:${isExpenses ? '#fff' : '#34d399'}">${esc(t.amountFormatted)}</span>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  _renderProjectCard(proj) {
    if (!proj) {
      return `<div class="ch-glass ch-card" style="color:#a3a3a3">Chọn một dự án để xem chi tiết.</div>`;
    }

    return `
      <div class="ch-glass ch-card">
        <div class="ch-row ch-head">
          <div>
            <h2 style="margin:0;font-size:14px;color:#fff" class="font-bold">${esc(proj.name)}</h2>
            <span style="font-size:10px;color:#a3a3a3" class="font-mono">${esc(proj.client)} · Hạn: ${esc(proj.duedate || 'N/A')}</span>
          </div>
          <span class="ch-tag" style="padding:2px 8px;font-size:10px;font-weight:700;background:rgba(59,130,246,.2);color:#60a5fa;border:1px solid rgba(59,130,246,.3)">
            ${esc(proj.status)}
          </span>
        </div>

        <div class="ch-kpi-grid">
          <div class="ch-box">
            <span style="font-size:10px;color:#a3a3a3;display:block">Tổng ngân sách</span>
            <span style="color:#34d399" class="font-mono font-bold">${esc(proj.budgetFormatted)}</span>
          </div>
          <div class="ch-box">
            <span style="font-size:10px;color:#a3a3a3;display:block">Đã thanh toán</span>
            <span style="color:#22d3ee" class="font-mono font-bold">${esc(proj.receivedFormatted)}</span>
          </div>
        </div>

        <div>
          <span class="ch-label" style="display:block;margin-bottom:6px">Tiến Độ Milestones:</span>
          <div style="display:flex;flex-direction:column;gap:4px">
            ${(proj.milestones || []).map(m => `
              <div class="ch-box ch-row" style="padding:6px 8px;font-size:11px">
                <span style="color:${m.completed ? '#a3a3a3;text-decoration:line-through' : '#e5e5e5'}">
                  ${m.completed ? '✓' : '○'} ${esc(m.name)}
                </span>
                <span style="font-size:10px;color:#737373" class="font-mono">${esc(m.date || '')}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <a href="https://drive.google.com/drive/search?q=${encodeURIComponent(proj.name || '')}" target="_blank" rel="noopener noreferrer" class="ch-link">
          <span>📂</span> <span>Mở Thư Mục Google Drive (HTTPS)</span>
        </a>
      </div>
    `;
  }

  _bindEvents() {
    // Exit button
    const exitBtn = document.getElementById('btn-hud-exit');
    if (exitBtn) exitBtn.onclick = () => this.onExit && this.onExit();

    // Jump department buttons
    this.container.querySelectorAll('[data-jump]').forEach(btn => {
      btn.onclick = () => {
        const targetId = btn.dataset.jump;
        this.onJumpDepartment && this.onJumpDepartment(targetId);
      };
    });

    // Briefing tabs
    const tabTrâmAnh = document.getElementById('tab-brief-tramanh');
    const tabHermes = document.getElementById('tab-brief-hermes');
    if (tabTrâmAnh) tabTrâmAnh.onclick = () => { this.activeBriefingTab = 'tramanh'; this.render('bld:facility:hq'); };
    if (tabHermes) tabHermes.onclick = () => { this.activeBriefingTab = 'hermes'; this.render('bld:facility:hq'); };

    // Bank tabs
    const tabExp = document.getElementById('btn-tab-exp');
    const tabInc = document.getElementById('btn-tab-inc');
    if (tabExp) tabExp.onclick = () => { this.activeFinanceTab = 'expenses'; this.render('bld:facility:bank'); };
    if (tabInc) tabInc.onclick = () => { this.activeFinanceTab = 'incomes'; this.render('bld:facility:bank'); };
  }
}
