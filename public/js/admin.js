// STAYCAMPRV LLC — admin back office.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const root = $('#root');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const money2 = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pad2 = n => String(n).padStart(2, '0');
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const fmtDate = s => s ? new Date(s.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  const pill = s => `<span class="status-pill st-${esc(s)}">${esc(String(s ?? '').replace('_', ' '))}</span>`;
  const formData = form => Object.fromEntries(new FormData(form).entries());
  // "Site A-01 · STAYCAMPRV Resort", or a standalone site's own listing name.
  const siteLabel = i => i.campground_name ? `Site ${i.code} · ${i.campground_name}` : (i.name || `Site ${i.code}${i.location ? ' · ' + i.location : ''}`);
  const BOOKING_STATUSES = ['pending', 'confirmed', 'checked_in', 'completed', 'cancelled'];
  // The kinds of account you can list for guests to pay to (the server keeps the same list).
  const PAY_ACCOUNT_METHODS = ['Zelle', 'Cash App', 'Chime', 'Apple Pay', 'Venmo', 'PayPal', 'Bank transfer', 'Check', 'Cash', 'Other'];
  let SCHEMA = null, USER = null, counts = {};

  async function api(path, { method = 'GET', body, raw = false } = {}) {
    const res = await fetch((raw ? '/api' : '/api/admin') + path, {
      method, headers: { 'X-RF-Admin': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/auth/login') { showLogin(); throw new Error('Please sign in.'); }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }
  function toast(msg, error = false) {
    const t = document.createElement('div');
    t.className = 'toast' + (error ? ' error' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }
  function modal(title, bodyHtml, footHtml = '') {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h3>${esc(title)}</h3><button type="button" aria-label="Close" data-close>×</button></div>
      <div class="modal-body">${bodyHtml}</div>${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ''}</div>`;
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    // Pressing the dimmed area closes the window. Its scrollbar sits past clientWidth; dragging that must not close it.
    wrap.addEventListener('mousedown', e => { if (e.target === wrap && e.clientX < wrap.clientWidth) close(); });
    $$('[data-close]', wrap).forEach(b => b.onclick = close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    return { el: wrap, close };
  }

  // ---------------- auth ----------------
  function showLogin() {
    clearInterval(CHAT.timer);
    document.title = 'Admin · STAYCAMPRV';
    root.innerHTML = `<div class="login-wrap">
      <div class="login-art">${window.RFArt.photo('resort-palms', '', { large: true, eager: true })}
        <h2>Run the fleet, the park and the sales lot from one place.</h2><p>Bookings, occupancy, inventory and inquiries.</p></div>
      <div class="login-side"><form class="login-card" id="login">
      <div class="brand" style="margin-bottom:2rem">${window.RFArt.lockup()}</div>
      <h1>Welcome back</h1><p class="muted" style="margin-bottom:1.5rem">Sign in to the back office.</p>
      <div id="lErr"></div>
      <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="username"></div>
      <div class="field"><label>Password</label><input name="password" type="password" required autocomplete="current-password"></div>
      <button class="btn btn-primary btn-block">Sign in</button>
      <p class="small muted center" style="margin:1rem 0 0"><a href="/">← Back to website</a></p>
    </form></div></div>`;
    $('#login').onsubmit = async ev => {
      ev.preventDefault();
      try {
        USER = await api('/auth/login', { method: 'POST', body: formData(ev.target), raw: true });
        start();
      } catch (e) { $('#lErr').innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; }
    };
  }

  // ---------------- shell ----------------
  const VIEWS = [
    ['dashboard', 'Dashboard'], ['chat', 'Live Chat'], ['bookings', 'Bookings'], ['calendar', 'Calendar'], ['rvs', 'RV Fleet'], ['campgrounds', 'Campgrounds'], ['lots', 'RV Sites / Pads'],
    ['sales', 'Sales Listings'], ['inquiries', 'Sales Inquiries'], ['messages', 'Messages'], ['testimonials', 'Testimonials'], ['settings', 'Settings']
  ];
  function shell() {
    root.innerHTML = `<div class="admin-shell">
      <aside class="admin-side" id="side">
        <a class="brand" href="#dashboard">${window.RFArt.lockup(true)}</a><div class="side-label">Back office</div>
        <nav class="admin-nav" id="anav">${VIEWS.map(([k, l]) => `<a href="#${k}" data-v="${k}">${l}<span class="count hidden" data-count="${k}"></span></a>`).join('')}</nav>
        <div class="side-foot"><div>${esc(USER.email)}</div><div style="margin-top:.4rem"><a href="/" target="_blank">View website</a> · <button id="logout">Sign out</button></div></div>
      </aside>
      <main class="admin-main"><div class="admin-top"><div style="display:flex;gap:.75rem;align-items:center"><button class="btn btn-ghost btn-sm admin-menu-btn" id="menuBtn">☰</button><h1 id="vTitle"></h1></div><div id="vActions" style="display:flex;gap:.5rem;flex-wrap:wrap"></div></div><div id="view"></div></main>
    </div>`;
    $('#logout').onclick = async () => { await api('/auth/logout', { method: 'POST', raw: true }).catch(() => {}); showLogin(); };
    $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
  }
  function setCounts() {
    const map = { testimonials: counts.pending_reviews, chat: counts.unread_chats, bookings: counts.pending_bookings, inquiries: counts.new_inquiries, messages: counts.new_messages };
    for (const [k, v] of Object.entries(map)) {
      const el = $(`[data-count="${k}"]`);
      if (el) { el.textContent = v; el.classList.toggle('hidden', !v); }
    }
  }
  async function refreshCounts() { try { counts = await api('/stats'); setCounts(); } catch {} }

  async function route() {
    if (!USER) return;
    const v = location.hash.replace('#', '') || 'dashboard';
    const view = VIEWS.find(x => x[0] === v) ? v : 'dashboard';
    $$('#anav a').forEach(a => a.classList.toggle('active', a.dataset.v === view));
    $('#side').classList.remove('open');
    $('#vTitle').textContent = VIEWS.find(x => x[0] === view)[1];
    $('#vActions').innerHTML = '';
    CHAT.active = view === 'chat';
    $('#view').innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    try {
      if (view === 'dashboard') await dashboard();
      else if (view === 'chat') await chatView();
      else if (view === 'bookings') await bookings();
      else if (view === 'calendar') await calendarView();
      else if (['rvs', 'campgrounds', 'lots', 'sales', 'testimonials'].includes(view)) await resource(view);
      else if (view === 'inquiries' || view === 'messages') await inbox(view);
      else if (view === 'settings') await settings();
    } catch (e) { $('#view').innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; }
  }
  window.addEventListener('hashchange', route);

  // ---------------- dashboard ----------------
  async function dashboard() {
    const s = counts = await api('/stats');
    setCounts();
    const occ = s.lot_occupancy.total ? Math.round(s.lot_occupancy.occupied / s.lot_occupancy.total * 100) : 0;
    const fleet = s.fleet_out.total ? Math.round(s.fleet_out.out / s.fleet_out.total * 100) : 0;
    const max = Math.max(1, ...s.revenue.map(r => r.rentals + r.sales));
    const listItem = (b, dateKey) => `<li data-bid="${b.id}" style="cursor:pointer"><span><strong>${esc(b.customer_name)}</strong><br><span class="small muted">${esc(b.item_name)} · ${esc(b.code)}</span></span><span class="small" style="text-align:right">${fmtDate(b[dateKey])}<br>${pill(b.status)}</span></li>`;
    $('#vActions').innerHTML = '<a class="btn btn-primary btn-sm" href="#bookings" id="newBk">+ New booking</a>';
    $('#newBk').onclick = e => { e.preventDefault(); newBookingModal(); };
    $('#view').innerHTML = `
      <div class="kpis">
        <div class="kpi"><span>Rental revenue · this month</span><strong>${money(s.month_rental_revenue)}</strong><em>${money(s.collected_this_month)} collected</em></div>
        <div class="kpi"><span>Site occupancy · tonight</span><strong>${occ}%</strong><em>${s.lot_occupancy.occupied} of ${s.lot_occupancy.total} sites</em><div class="meter"><i style="width:${occ}%"></i></div></div>
        <div class="kpi"><span>Fleet out · today</span><strong>${s.fleet_out.out}/${s.fleet_out.total}</strong><em>${fleet}% utilization</em><div class="meter"><i style="width:${fleet}%"></i></div></div>
        <div class="kpi"><span>Needs attention</span><strong>${s.pending_bookings + s.new_inquiries + s.new_messages + (s.unread_chats || 0)}</strong><em>${s.pending_bookings} pending · ${s.new_inquiries} inquiries · ${s.new_messages} messages · ${s.unread_chats || 0} chats</em></div>
        <div class="kpi"><span>Sales closed · YTD</span><strong>${money(s.ytd_sales)}</strong><em>${s.active_listings} active listings</em></div>
      </div>
      <div class="admin-grid">
        <div class="panel"><h3>Revenue · last 6 months</h3>
          <div class="legend"><span><i style="background:var(--sun)"></i>Rentals & sites</span><span><i style="background:var(--palm-2)"></i>RV & lot sales</span></div>
          <div class="chart">${s.revenue.map(r => `<div class="col" title="${esc(r.month)}: rentals ${money(r.rentals)}, sales ${money(r.sales)}">
            <span class="val">${money(r.rentals + r.sales)}</span>
            ${r.sales ? `<div class="bar s" style="height:${r.sales / max * 85}%"></div>` : ''}
            <div class="bar r" style="height:${Math.max(r.rentals ? 1 : 0, r.rentals / max * 85)}%"></div></div>`).join('')}</div>
          <div class="chart-labels">${s.revenue.map(r => `<span>${new Date(r.month + '-01T00:00:00').toLocaleDateString('en-US', { month: 'short' })}</span>`).join('')}</div>
        </div>
        <div class="panel"><h3>Arrivals · next 7 days</h3>${s.arrivals.length ? `<ul class="mini-list">${s.arrivals.map(b => listItem(b, 'start_date')).join('')}</ul>` : '<p class="muted">No arrivals scheduled.</p>'}</div>
        <div class="panel"><h3>Departures · next 7 days</h3>${s.departures.length ? `<ul class="mini-list">${s.departures.map(b => listItem(b, 'end_date')).join('')}</ul>` : '<p class="muted">No departures scheduled.</p>'}</div>
      </div>`;
    const all = [...s.arrivals, ...s.departures];
    $$('[data-bid]').forEach(li => li.onclick = () => bookingModal(all.find(b => b.id === Number(li.dataset.bid)), dashboard));
  }

  // ---------------- bookings ----------------
  let bookingFilter = { q: '', status: '', kind: '', when: 'upcoming' };
  async function bookings() {
    const list = await api('/bookings');
    $('#vActions').innerHTML = '<a class="btn btn-ghost btn-sm" href="/api/admin/export/bookings.csv">Export CSV</a><button class="btn btn-ghost btn-sm" id="writeEmail">✎ Write an email</button><button class="btn btn-primary btn-sm" id="newBk">+ New booking</button>';
    $('#newBk').onclick = () => newBookingModal();
    $('#writeEmail').onclick = () => emailModal();
    $('#view').innerHTML = `<div class="toolbar">
        <input class="grow" id="fq" placeholder="Search name, email, code, RV or site…" value="${esc(bookingFilter.q)}">
        <select id="fwhen">${[['upcoming', 'Upcoming & current'], ['past', 'Past'], ['all', 'All dates']].map(([v, l]) => `<option value="${v}" ${v === bookingFilter.when ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select id="fstatus"><option value="">All statuses</option>${BOOKING_STATUSES.map(s => `<option value="${s}" ${s === bookingFilter.status ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}</select>
        <select id="fkind"><option value="">RVs & sites</option><option value="rv" ${bookingFilter.kind === 'rv' ? 'selected' : ''}>RV rentals</option><option value="lot" ${bookingFilter.kind === 'lot' ? 'selected' : ''}>RV sites</option></select>
      </div><div class="table-wrap" id="bt"></div>`;
    const draw = () => {
      const t = todayStr(), q = bookingFilter.q.toLowerCase();
      let rows = list.filter(b => (!bookingFilter.status || b.status === bookingFilter.status) && (!bookingFilter.kind || b.kind === bookingFilter.kind)
        && (bookingFilter.when === 'all' || (bookingFilter.when === 'upcoming' ? b.end_date >= t : b.end_date < t))
        && (!q || [b.code, b.customer_name, b.customer_email, b.item_name, b.customer_phone].join(' ').toLowerCase().includes(q)));
      if (bookingFilter.when === 'upcoming') rows = rows.sort((a, b) => a.start_date.localeCompare(b.start_date));
      $('#bt').innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Code</th><th>Guest</th><th>RV / Site</th><th>Dates</th><th>Nights</th><th>Total</th><th>Paid</th><th>Status</th><th>Payment</th></tr></thead><tbody>
        ${rows.map(b => `<tr class="clickable" data-id="${b.id}"><td><strong>${esc(b.code)}</strong></td><td>${esc(b.customer_name)}<br><span class="small muted">${esc(b.customer_email)}</span></td>
          <td>${esc(b.item_name)}<br><span class="small muted">${b.kind === 'rv' ? 'RV rental' : 'RV site'}</span></td><td style="white-space:nowrap">${fmtDate(b.start_date)} →<br>${fmtDate(b.end_date)}</td><td>${b.nights}</td>
          <td>${money2(b.total)}</td><td>${money2(b.amount_paid)}</td><td>${pill(b.status)}</td><td>${pill(b.payment_status)}${b.paid_claimed_at && b.payment_status !== 'paid' && b.status !== 'cancelled' ? '<br><span class="small" style="color:var(--sun-deep);font-weight:700">says paid</span>' : ''}</td></tr>`).join('')}
        </tbody></table>` : '<div class="empty" style="border:0">No bookings match these filters.</div>';
      $$('#bt tr[data-id]').forEach(tr => tr.onclick = () => bookingModal(list.find(b => b.id === Number(tr.dataset.id)), bookings));
    };
    $('#fq').oninput = e => { bookingFilter.q = e.target.value; draw(); };
    $('#fwhen').onchange = e => { bookingFilter.when = e.target.value; draw(); };
    $('#fstatus').onchange = e => { bookingFilter.status = e.target.value; draw(); };
    $('#fkind').onchange = e => { bookingFilter.kind = e.target.value; draw(); };
    draw();
  }

  function bookingModal(b, after) {
    if (!b) return;
    const balance = Math.max(0, b.total - b.amount_paid);
    // What the guest owes right now: the first month of a monthly stay (then a month at a time), otherwise the balance.
    const monthlyDue = b.due_now > 0 && b.due_now < b.total;
    const dueNow = !monthlyDue ? balance : Math.min(balance, b.amount_paid + 0.005 >= b.due_now ? b.due_now : Math.round((b.due_now - b.amount_paid) * 100) / 100);
    const m = modal(`Booking ${b.code}`, `
      <div class="row bk-top">
        <dl class="dl">
          <dt>${b.kind === 'rv' ? 'RV' : 'Site'}</dt><dd>${esc(b.item_name)}</dd>
          <dt>Dates</dt><dd>${fmtDate(b.start_date)} → ${fmtDate(b.end_date)} (${b.nights} nights)</dd>
          <dt>Guests</dt><dd>${b.guests}</dd>${b.rig_info ? `<dt>Rig</dt><dd>${esc(b.rig_info)}</dd>` : ''}
          <dt>Guest</dt><dd>${esc(b.customer_name)}</dd>
          <dt>Email</dt><dd><a href="mailto:${esc(b.customer_email)}?subject=${encodeURIComponent('Your STAYCAMPRV booking ' + b.code)}">${esc(b.customer_email)}</a></dd>
          <dt>Phone</dt><dd>${b.customer_phone ? `<a href="tel:${esc(b.customer_phone)}">${esc(b.customer_phone)}</a>` : '—'}</dd>
          <dt>Source</dt><dd>${esc(b.source)} · ${fmtDate(b.created_at)}</dd>
          ${b.notes ? `<dt>Guest notes</dt><dd>${esc(b.notes)}</dd>` : ''}
        </dl>
        <div>
          <div class="quote-line"><span>Base</span><span>${money2(b.base)}</span></div>
          ${(b.addons || []).map(a => `<div class="quote-line"><span>${esc(a.name)}</span><span>${money2(a.amount)}</span></div>`).join('')}
          ${b.fees ? `<div class="quote-line"><span>Cleaning fee</span><span>${money2(b.fees)}</span></div>` : ''}
          <div class="quote-line"><span>Tax</span><span>${money2(b.tax)}</span></div>
          <div class="quote-line total"><span>Total</span><span>${money2(b.total)}</span></div>
          <div class="quote-line"><span>Paid</span><span>${money2(b.amount_paid)}</span></div>
          <div class="quote-line" style="font-weight:700"><span>Balance due</span><span>${money2(balance)}</span></div>
          ${b.due_now > 0 ? `<div class="quote-line small"><span>Monthly stay: first month up front</span><span>${money2(b.due_now)}${b.amount_paid + 0.005 >= b.due_now ? ' · paid' : ''}</span></div>` : ''}
          ${b.deposit ? `<div class="quote-line small muted"><span>Security deposit</span><span>${money2(b.deposit)}</span></div>` : ''}
          <p style="margin:.6rem 0 0">${pill(b.payment_status)}</p>
        </div>
      </div>
      ${b.paid_claimed_at && b.payment_status !== 'paid' && b.status !== 'cancelled' ? `<div class="alert alert-warn" style="margin:1rem 0 0"><strong>${esc(b.customer_name.split(' ')[0])} says they’ve sent the payment</strong> (${fmtDate(b.paid_claimed_at)}).${b.paid_claim_note ? ` Their note: “${esc(b.paid_claim_note)}”.` : ''} Check your account, then record it below. Recording it sends their receipt.</div>` : ''}
      <div class="pay-box" id="payBox"><div class="small muted">Loading payments…</div></div>
      ${b.status === 'cancelled' ? '' : `<div class="pay-box" id="payDetails" style="margin-top:.85rem">
        <strong>Payment details for this guest</strong>
        <p class="small muted" style="margin:.2rem 0 .7rem">How ${esc(b.customer_name.split(' ')[0])} should pay you. It shows on their booking page and in their emails, and you can email it to them. Leave it empty to use your standard instructions.</p>
        <div class="alert ${b.pay_preference ? 'alert-ok' : 'alert-warn'}" style="margin:0 0 .7rem;display:flex;gap:.6rem;align-items:center;flex-wrap:wrap">
          <span style="flex:1;min-width:200px">${b.pay_preference ? `This guest wants to pay by <strong>${esc(b.pay_preference)}</strong>.` : `This guest hasn’t said how they’d like to pay.${b.pay_asked_at ? ` You asked on ${fmtDate(b.pay_asked_at)}.` : ''}`}</span>
          ${b.payment_status === 'paid' ? '' : `<button type="button" class="btn btn-ghost btn-sm" id="pdAsk">${b.pay_asked_at || b.pay_preference ? 'Ask again' : '✉ Ask how they’d like to pay'}</button>`}
        </div>
        <div id="pdErr"></div>
        <div class="field" style="margin-bottom:.6rem"><label for="pd_details">How to pay</label>
          <textarea id="pd_details" maxlength="3000" style="min-height:120px" placeholder="e.g. Zelle to payments@yourbusiness.com (STAYCAMPRV LLC), or bank transfer to: Bank name, account name, routing and account number.">${esc(b.pay_details || '')}</textarea>
          <div class="small muted" style="margin:.5rem 0 .3rem">Give this guest one of your payment accounts:</div>
          <div id="pdAccounts" style="display:flex;gap:.4rem;flex-wrap:wrap"><span class="small muted">Loading your accounts…</span></div>
          <button type="button" class="btn btn-ghost btn-sm" id="pdStd" style="margin-top:.6rem">Use my standard instructions</button></div>
        <div class="row" style="margin-bottom:.6rem">
          <div class="field" style="margin:0"><label for="pd_amount">Amount to ask for ($)</label><input id="pd_amount" type="number" min="0" step="0.01" placeholder="${dueNow.toFixed(2)} (due now)" value="${b.pay_request_amount ? Number(b.pay_request_amount).toFixed(2) : ''}"></div>
          <div class="field" style="margin:0"><label for="pd_due">Pay by (optional)</label><input id="pd_due" type="date" value="${esc(b.pay_due_date || '')}"></div>
        </div>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn btn-ghost btn-sm" id="pdSave">Save details</button>
          <button type="button" class="btn btn-dark btn-sm" id="pdSend">✉ Email payment details to guest</button>
          <span class="small muted">${b.pay_sent_at ? `Last emailed ${fmtDate(b.pay_sent_at)}.` : 'Not emailed yet.'}</span>
        </div></div>`}
      ${b.status === 'cancelled' ? '' : `<p class="small muted" style="margin:.85rem 0 0"><strong>${b.kind === 'rv' ? 'Rental agreement' : 'Lease agreement'}:</strong>
        ${b.lease_sent_at ? `emailed to the guest on ${fmtDate(b.lease_sent_at)}.` : ['confirmed', 'checked_in'].includes(b.status) && (b.payment_status === 'paid' || (b.due_now > 0 && b.amount_paid + 0.005 >= b.due_now)) ? 'ready. It goes out with the next confirmation you send.' : 'emailed to the guest as a PDF once this booking is confirmed and paid in full.'}
        <a href="/api/admin/bookings/${b.id}/lease.pdf" target="_blank" rel="noopener">${b.lease_sent_at ? 'View the PDF' : 'Preview the PDF'}</a></p>`}
      <form id="bkForm" style="margin-top:1.25rem">
        <div class="row">
          <div class="field"><label>Status</label><select name="status">${BOOKING_STATUSES.map(s => `<option value="${s}" ${s === b.status ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>Internal notes</label><textarea name="admin_notes">${esc(b.admin_notes || '')}</textarea></div>
        <label class="check"><input type="checkbox" name="notify" checked> <span>Email ${esc(b.customer_email)} when I confirm or cancel this booking</span></label>
      </form>`,
      `<div class="left" style="display:flex;gap:.4rem;flex-wrap:wrap">
        ${b.status === 'pending' ? '<button class="btn btn-ghost btn-sm" data-quick="confirmed">Confirm</button>' : ''}
        ${['pending', 'confirmed'].includes(b.status) ? '<button class="btn btn-ghost btn-sm" data-quick="checked_in">Check in</button>' : ''}
        ${b.status === 'checked_in' ? '<button class="btn btn-ghost btn-sm" data-quick="completed">Check out</button>' : ''}
        ${['cancelled', 'completed'].includes(b.status) ? '' : '<button class="btn btn-danger btn-sm" data-cancel-booking>Cancel booking</button>'}
        <button class="btn btn-danger btn-sm" data-delete-booking>Delete</button>
        <button class="btn btn-ghost btn-sm" data-resend>✉ Resend ${b.status === 'cancelled' ? 'cancellation' : 'confirmation'}</button>
        <button class="btn btn-ghost btn-sm" data-compose>✎ Write an email</button>
      </div><button class="btn btn-ghost" data-close>Close</button><button class="btn btn-primary" id="bkSave">Save</button>`);
    const f = $('#bkForm', m.el);
    const save = async () => {
      const d = formData(f);
      try {
        await api('/bookings/' + b.id, { method: 'PATCH', body: { ...d, notify: Boolean(d.notify) } });
        m.close(); toast('Booking updated'); refreshCounts(); after?.();
      } catch (e) { toast(e.message, true); }
    };
    $('#bkSave', m.el).onclick = save;
    $$('[data-quick]', m.el).forEach(btn => btn.onclick = () => { f.status.value = btn.dataset.quick; save(); });
    // Cancel keeps the booking on record and frees its dates; the guest is emailed if the box below is ticked.
    const cancelBtn = $('[data-cancel-booking]', m.el);
    if (cancelBtn) cancelBtn.onclick = () => {
      const tell = f.notify.checked;
      if (!confirm(`Cancel booking ${b.code} for ${b.customer_name}?\n\nThe dates become available again and the booking stays on record as cancelled.\n${tell ? `${b.customer_email} will be emailed that it is cancelled.` : 'The guest will NOT be emailed (the email box is unticked).'}${b.amount_paid > 0 ? `\n\nThey have paid ${money2(b.amount_paid)}. Cancelling does not refund it; record any refund under Payments.` : ''}`)) return;
      f.status.value = 'cancelled'; save();
    };
    // Delete removes the booking and its payment history completely. For test bookings and mistakes.
    $('[data-delete-booking]', m.el).onclick = async e => {
      const live = !['cancelled', 'completed'].includes(b.status);
      if (!confirm(`Delete booking ${b.code} for ${b.customer_name} permanently?\n\nThis removes the booking${b.amount_paid > 0 ? ` and its ${money2(b.amount_paid)} of recorded payments` : ''} completely and cannot be undone. The guest is not emailed${live ? ', and their dates become available again' : ''}.\n\nTo keep a record instead, use Cancel booking.`)) return;
      if (b.amount_paid > 0 && !confirm(`This booking has ${money2(b.amount_paid)} of recorded payments. Deleting it removes them from your revenue figures too.\n\nDelete anyway?`)) return;
      const btn = e.currentTarget; btn.disabled = true;
      try { await api('/bookings/' + b.id, { method: 'DELETE' }); m.close(); toast(`Booking ${b.code} deleted`); refreshCounts(); after?.(); }
      catch (er) { toast(er.message, true); btn.disabled = false; }
    };
    paymentsPanel($('#payBox', m.el), b, updated => { m.close(); after?.(); bookingModal(updated, after); });
    // Payment details for this guest: save them, or save and email them.
    if ($('#payDetails', m.el)) {
      const pd = { details: $('#pd_details', m.el), amount: $('#pd_amount', m.el), due: $('#pd_due', m.el), err: $('#pdErr', m.el) };
      $('#pdStd', m.el).onclick = async () => {
        try { const st = await api('/settings'); pd.details.value = (st.payment_instructions || '').trim(); if (!pd.details.value) toast('You have no standard instructions yet. Add them under Settings → Payments.', true); }
        catch (e) { toast(e.message, true); }
      };
      // Your saved payment accounts, as buttons: tap one to give this guest that way to pay. Tapping another adds it.
      api('/settings').then(st => {
        const accounts = (st.pay_accounts || []).filter(a => a.handle), box = $('#pdAccounts', m.el);
        if (!box) return;
        if (!accounts.length) { box.innerHTML = '<span class="small muted">No payment accounts saved yet. Add Zelle, Cash App, Chime and others under Settings → Payments.</span>'; return; }
        const line = a => `${a.method}: ${a.handle}${a.name ? ` (${a.name})` : ''}${a.note ? `. ${a.note}` : ''}`;
        // The account matching what the guest asked for stands out.
        box.innerHTML = accounts.map((a, i) => `<button type="button" class="btn ${a.method === b.pay_preference ? 'btn-dark' : 'btn-ghost'} btn-sm" data-acc="${i}" title="${esc(line(a))}">${esc(a.method)}${a.method === b.pay_preference ? ' · their choice' : ''}</button>`).join('');
        box.onclick = e => {
          const btn = e.target.closest('[data-acc]');
          if (!btn) return;
          const text = line(accounts[Number(btn.dataset.acc)]), now = pd.details.value.trim();
          if (now.split('\n').some(l => l.trim() === text)) return toast('That account is already in the details.');
          pd.details.value = now ? `${now}\n${text}` : text;
          pd.details.focus();
        };
      }).catch(() => {});
      const submit = async (send, btn) => {
        if (send && !confirm(`Email these payment details to ${b.customer_email}?\n\nCheck the account details carefully first: the guest will pay to exactly what is written.`)) return;
        const label = btn.textContent;
        btn.disabled = true; btn.textContent = send ? 'Sending…' : 'Saving…'; pd.err.innerHTML = '';
        try {
          const r = await api(`/bookings/${b.id}/payment-details`, { method: 'PUT', body: { details: pd.details.value, amount: pd.amount.value, due_date: pd.due.value, send } });
          toast(r.sent ? `Payment details emailed to ${r.to}` : 'Payment details saved');
          m.close(); after?.(); bookingModal(r.booking, after);
        } catch (e) { pd.err.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; btn.disabled = false; btn.textContent = label; }
      };
      // Email the guest asking which way they'd like to pay; they choose on their booking page.
      const ask = $('#pdAsk', m.el);
      if (ask) ask.onclick = async () => {
        if (!confirm(`Email ${b.customer_email} asking how they’d like to pay?\n\nThey’ll see the names of your payment options (not the account details) and pick one.`)) return;
        ask.disabled = true; pd.err.innerHTML = '';
        try { const r = await api(`/bookings/${b.id}/ask-payment`, { method: 'POST', body: {} }); toast(`Asked ${r.to} how they’d like to pay`); m.close(); after?.(); bookingModal(r.booking, after); }
        catch (e) { pd.err.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; ask.disabled = false; }
      };
      $('#pdSave', m.el).onclick = e => submit(false, e.currentTarget);
      $('#pdSend', m.el).onclick = e => submit(true, e.currentTarget);
    }
    $('[data-compose]', m.el).onclick = () => { m.close(); emailModal({ to: b.customer_email, name: b.customer_name, subject: `About your booking ${b.code}`, booking: b }); };
    $('[data-resend]', m.el).onclick = async e => {
      const btn = e.currentTarget; btn.disabled = true;
      try { const r = await api(`/bookings/${b.id}/email`, { method: 'POST', body: {} }); toast(`Email sent to ${r.to}${r.lease ? ' with the agreement attached' : ''}`); }
      catch (er) { toast(er.message, true); }
      btn.disabled = false;
    };
  }

  // Payment history for one booking: staff record each payment (or refund) as they collect it.
  async function paymentsPanel(el, b, onChange) {
    let data;
    try { data = await api(`/bookings/${b.id}/payments`); } catch (e) { el.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; return; }
    const balance = Math.max(0, Math.round((b.total - b.amount_paid) * 100) / 100);
    const done = b.status === 'cancelled';
    el.innerHTML = `<h4>Payments</h4>
      ${data.payments.length ? `<table class="tbl pay-tbl"><tbody>${data.payments.map(p => `<tr>
          <td style="white-space:nowrap">${fmtDate(p.paid_on)}</td>
          <td>${esc(p.method || '')}${p.note ? `<br><span class="small muted">${esc(p.note)}</span>` : ''}</td>
          <td style="text-align:right;white-space:nowrap;font-weight:700;${p.amount < 0 ? 'color:var(--danger)' : ''}">${p.amount < 0 ? '−' + money2(-p.amount) : money2(p.amount)}</td>
          <td style="width:1%"><button type="button" class="icon-btn" data-del="${p.id}" title="Delete this entry" aria-label="Delete payment">×</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="small muted" style="margin:.25rem 0 .75rem">No payments recorded yet.</p>'}
      <form class="pay-form" novalidate>
        <select name="type" aria-label="Type"><option value="payment">Payment</option><option value="refund">Refund</option></select>
        <input name="amount" type="number" step="0.01" min="0.01" placeholder="Amount" value="${balance > 0 && !done ? balance.toFixed(2) : ''}" aria-label="Amount ($)">
        <select name="method" aria-label="Method">${data.methods.map(x => `<option>${esc(x)}</option>`).join('')}</select>
        <input name="paid_on" type="date" value="${todayStr()}" aria-label="Date">
        <input name="note" placeholder="Note (optional)" aria-label="Note">
        <button class="btn btn-dark btn-sm">Record</button>
        <label class="check small"><input type="checkbox" name="receipt" checked> Email a receipt to the guest</label>
      </form>`;
    const form = $('.pay-form', el);
    form.type.onchange = () => { form.receipt.closest('label').classList.toggle('hidden', form.type.value === 'refund'); if (form.type.value === 'refund') form.amount.value = ''; };
    form.onsubmit = async ev => {
      ev.preventDefault();
      const d = formData(form);
      // Paying more than is owed is allowed (extra charges), but easy to do by mistake, so ask first.
      if (d.type === 'payment' && Number(d.amount) > balance + 0.005
        && !confirm(`${money2(Number(d.amount))} is more than the balance due (${money2(balance)}). Record it anyway?`)) return;
      const btn = $('button', form); btn.disabled = true;
      try {
        const r = await api(`/bookings/${b.id}/payments`, { method: 'POST', body: { ...d, amount: Number(d.amount), receipt: Boolean(d.receipt) } });
        toast(d.type === 'refund' ? 'Refund recorded' : `Payment recorded${d.receipt ? ' · receipt emailed' : ''}`); refreshCounts(); onChange(r.booking);
      } catch (e) { toast(e.message, true); btn.disabled = false; }
    };
    $$('[data-del]', el).forEach(x => x.onclick = async () => {
      if (!confirm('Delete this payment entry? The balance will be recalculated.')) return;
      try { const r = await api(`/payments/${x.dataset.del}`, { method: 'DELETE' }); toast('Payment deleted'); onChange(r.booking); }
      catch (e) { toast(e.message, true); }
    });
  }

  async function newBookingModal(preset = {}) {
    const [rvs, lots, cfg] = await Promise.all([api('/rvs'), api('/lots'), api('/settings')]);
    const t = todayStr();
    const m = modal('New booking', `<form id="nb">
      <div id="nbErr"></div>
      <div class="form-grid">
        <div class="field"><label>Booking type</label><select name="kind"><option value="rv">RV rental</option><option value="lot">RV site</option></select></div>
        <div class="field"><label>RV / Site</label><select name="item_id"></select></div>
        <div class="field"><label>Start</label><input type="date" name="start" value="${preset.start || t}" required></div>
        <div class="field"><label>End</label><input type="date" name="end" value="${preset.end || addDays(t, 3)}" required></div>
        <div class="field"><label>Guest name</label><input name="name" required></div>
        <div class="field"><label>Email</label><input name="email" type="email" required></div>
        <div class="field"><label>Phone</label><input name="phone" type="tel"></div>
        <div class="field"><label>Guests</label><input name="guests" type="number" min="1" value="2"></div>
        <div class="field" data-lot><label>Rig type</label><input name="rig_type" placeholder="e.g. Fifth wheel"></div>
        <div class="field" data-lot><label>Rig length (ft)</label><input name="rig_length" type="number" min="0"></div>
        <div class="field"><label>Initial status</label><select name="status"><option value="confirmed">Confirmed</option><option value="pending">Pending</option></select></div>
        <div class="field full"><label>Add-ons</label><div id="nbAddons"></div></div>
        <div class="field full"><label>Notes</label><textarea name="notes" style="min-height:70px"></textarea></div>
      </div>
      <div id="nbQuote" class="panel" style="box-shadow:none;background:var(--sand)"></div>
    </form>`, '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="nbSave">Create booking</button>');
    const f = $('#nb', m.el);
    const fillItems = () => {
      const kind = f.kind.value;
      const items = kind === 'rv' ? rvs.filter(r => r.status === 'active') : lots.filter(l => l.status === 'active');
      f.item_id.innerHTML = items.map(i => `<option value="${i.id}" ${String(i.id) === String(preset.item_id) ? 'selected' : ''}>${esc(kind === 'rv' ? `${i.name} (${i.type})` : siteLabel(i))}</option>`).join('');
      $$('[data-lot]', f).forEach(x => x.classList.toggle('hidden', kind !== 'lot'));
      const addons = (kind === 'rv' ? cfg.rv_addons : cfg.lot_addons) || [];
      $('#nbAddons', f).innerHTML = addons.map(a => `<label class="check" style="margin-bottom:.3rem"><input type="checkbox" name="addon" value="${esc(a.id)}"> ${esc(a.name)} <span class="muted">(${money(a.price)}${a.per === 'night' ? '/night' : ''})</span></label>`).join('') || '<span class="muted small">None configured</span>';
    };
    const quote = async () => {
      const d = formData(f);
      const addons = $$('input[name=addon]:checked', f).map(x => x.value);
      try {
        const q = await api('/quote', { method: 'POST', body: { kind: d.kind, item_id: d.item_id, start: d.start, end: d.end, addons } });
        $('#nbQuote', m.el).innerHTML = q.lines.map(l => `<div class="quote-line"><span>${esc(l.label)}</span><span>${money2(l.amount)}</span></div>`).join('')
          + `<div class="quote-line total"><span>Total</span><span>${money2(q.total)}</span></div>` + (q.available ? '' : '<div class="alert alert-error" style="margin:.5rem 0 0">Not available for these dates.</div>');
      } catch (e) { $('#nbQuote', m.el).innerHTML = `<span class="small" style="color:var(--danger)">${esc(e.message)}</span>`; }
    };
    if (preset.kind) f.kind.value = preset.kind;
    fillItems(); quote();
    f.onchange = ev => { if (ev.target.name === 'kind') fillItems(); quote(); };
    $('#nbSave', m.el).onclick = async () => {
      const d = formData(f);
      d.addons = $$('input[name=addon]:checked', f).map(x => x.value);
      try {
        const b = await api('/bookings', { method: 'POST', body: d });
        m.close(); toast(`Booking ${b.code} created`); refreshCounts(); route();
      } catch (e) { $('#nbErr', m.el).innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; }
    };
  }

  // ---------------- occupancy calendar ----------------
  let calState = { kind: 'lot', start: null };
  async function calendarView() {
    if (!calState.start) calState.start = addDays(todayStr(), -3);
    const [list, items, allBlocks] = await Promise.all([api('/bookings'), api(calState.kind === 'rv' ? '/rvs' : '/lots'), api('/blocks')]);
    const blocks = allBlocks.filter(x => x.kind === calState.kind);
    const days = Array.from({ length: 28 }, (_, i) => addDays(calState.start, i));
    const t = todayStr();
    const live = list.filter(b => b.kind === calState.kind && b.status !== 'cancelled' && b.end_date > days[0] && b.start_date <= days[27]);
    $('#vActions').innerHTML = `<div class="tabs" style="margin:0"><button data-k="lot" class="${calState.kind === 'lot' ? 'active' : ''}">RV sites</button><button data-k="rv" class="${calState.kind === 'rv' ? 'active' : ''}">RV fleet</button></div>
      <button class="btn btn-ghost btn-sm" data-shift="-14">‹ 2 weeks</button><button class="btn btn-ghost btn-sm" data-shift="0">Today</button><button class="btn btn-ghost btn-sm" data-shift="14">2 weeks ›</button><button class="btn btn-dark btn-sm" id="blockBtn">Block dates</button>`;
    $$('#vActions [data-k]').forEach(b => b.onclick = () => { calState.kind = b.dataset.k; calendarView(); });
    $$('#vActions [data-shift]').forEach(b => b.onclick = () => { const n = Number(b.dataset.shift); calState.start = n ? addDays(calState.start, n) : addDays(t, -3); calendarView(); });
    $('#blockBtn').onclick = () => blockModal(items);
    $('#view').innerHTML = `<p class="muted small">Click a booked cell to open the booking, a grey striped cell to remove a block, or an empty cell to create a booking starting that day.
      <span style="margin-left:1rem"><span class="status-pill" style="background:var(--sun);color:#fff">confirmed</span> <span class="status-pill" style="background:#f7b98f">pending</span> <span class="status-pill" style="background:#42a5f5;color:#fff">checked in</span> <span class="status-pill" style="background:#b0bec5">completed</span> <span class="status-pill blk-key">blocked</span></span></p>
      <div class="timeline"><table><thead><tr><th class="name">${calState.kind === 'rv' ? 'RV' : 'Site'}</th>${days.map(d => { const dt = new Date(d + 'T00:00:00'); const w = dt.getDay() % 6 === 0; return `<th class="${w ? 'wknd' : ''} ${d === t ? 'today' : ''}">${dt.toLocaleDateString('en-US', { weekday: 'narrow' })}<br>${dt.getDate()}</th>`; }).join('')}</tr></thead>
      <tbody>${items.filter(i => i.status !== 'retired' && i.status !== 'closed').map(i => `<tr><td class="name">${esc(calState.kind === 'rv' ? i.name : i.campground_name ? i.code : (i.name || i.code))}${calState.kind !== 'rv' ? ` <span class="small muted">${esc(i.campground_name || 'Standalone')}</span>` : ''}${i.status !== 'active' ? ' <span class="small muted">(' + esc(i.status) + ')</span>' : ''}</td>${days.map(d => {
        const b = live.find(x => x.item_id === i.id && x.start_date <= d && x.end_date > d);
        const bl = !b && blocks.find(x => x.item_id === i.id && x.start_date <= d && x.end_date > d);
        if (bl) return `<td class="blk" data-block="${bl.id}" title="Blocked ${esc(bl.start_date)} → ${esc(bl.end_date)}${bl.reason ? ' · ' + esc(bl.reason) : ''}"></td>`;
        return b ? `<td class="b ${b.status}" data-bid="${b.id}" title="${esc(b.customer_name)} · ${esc(b.code)} · ${b.start_date} → ${b.end_date}"></td>` : `<td class="${d === t ? 'today' : ''}" data-new="${i.id}" data-d="${d}" style="cursor:copy"></td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div>`;
    $$('#view [data-bid]').forEach(td => td.onclick = () => bookingModal(list.find(b => b.id === Number(td.dataset.bid)), calendarView));
    $$('#view [data-block]').forEach(td => td.onclick = async () => {
      const bl = blocks.find(x => x.id === Number(td.dataset.block));
      if (!confirm(`Remove this block (${bl.item_name}, ${fmtDate(bl.start_date)} → ${fmtDate(bl.end_date)}${bl.reason ? ', ' + bl.reason : ''})? The dates become bookable again.`)) return;
      try { await api('/blocks/' + bl.id, { method: 'DELETE' }); toast('Block removed'); calendarView(); } catch (e) { toast(e.message, true); }
    });
    $$('#view [data-new]').forEach(td => td.onclick = () => { if (td.dataset.d >= t) newBookingModal({ kind: calState.kind, item_id: td.dataset.new, start: td.dataset.d, end: addDays(td.dataset.d, calState.kind === 'rv' ? 3 : 2) }); });
  }

  // Block dates for maintenance or owner use: they show as unavailable on the website and can't be booked.
  function blockModal(items) {
    const t = todayStr(), isRv = calState.kind === 'rv';
    const units = items.filter(i => i.status !== 'retired' && i.status !== 'closed');
    const m = modal('Block dates', `<form id="blkForm" class="form-grid" novalidate>
      <div class="full" id="blkErr"></div>
      <div class="field full"><label>${isRv ? 'RV' : 'RV site'}</label><select name="item_id">${units.map(i => `<option value="${i.id}">${esc(isRv ? i.name : siteLabel(i))}</option>`).join('')}</select></div>
      <div class="field"><label>From</label><input type="date" name="start" value="${t}" required></div>
      <div class="field"><label>Until (first open day)</label><input type="date" name="end" value="${addDays(t, 3)}" required></div>
      <div class="field full"><label>Reason (staff only)</label><input name="reason" placeholder="e.g. Maintenance, owner use, repairs"></div>
    </form>`, '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="blkSave">Block these dates</button>');
    $('#blkSave', m.el).onclick = async () => {
      const d = formData($('#blkForm', m.el));
      try { await api('/blocks', { method: 'POST', body: { ...d, kind: calState.kind } }); m.close(); toast('Dates blocked'); calendarView(); }
      catch (e) { $('#blkErr', m.el).innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; }
    };
  }

  // ---------------- inventory CRUD ----------------
  const COLUMNS = {
    rvs: [['Name', r => `<strong>${esc(r.name)}</strong><br><span class="small muted">${esc([r.year, r.make, r.model].filter(Boolean).join(' '))}</span>`], ['Type', r => esc(r.type)], ['Sleeps', r => r.sleeps], ['Nightly', r => money(r.nightly_rate)], ['Weekly', r => r.weekly_rate ? money(r.weekly_rate) : '—'], ['Status', r => pill(r.status)]],
    testimonials: [['Guest', r => `<strong>${esc(r.name)}</strong>${r.location ? `<br><span class="small muted">${esc(r.location)}</span>` : ''}`],
      ['Rating', r => `<span class="stars" aria-label="${r.rating} out of 5">${'★'.repeat(r.rating || 0)}<span class="off">${'★'.repeat(5 - (r.rating || 0))}</span></span>`],
      ['Testimonial', r => `<span class="small">${esc(String(r.quote || '').slice(0, 110))}${String(r.quote || '').length > 110 ? '…' : ''}</span>${r.stay ? `<br><span class="small muted">${esc(r.stay)}</span>` : ''}`],
      ['Source', r => r.source === 'guest' ? `<span class="small">Guest review<br><span class="muted">${esc(r.booking_code || '')}</span></span>` : '<span class="small muted">Added by staff</span>'],
      ['Status', r => pill(r.status) + (r.featured ? ' <span class="small muted">· featured</span>' : '')]],
    campgrounds: [['Campground', r => `<strong>${esc(r.name)}</strong><br><span class="small muted">${esc(r.location || '')}</span>`], ['Pads', r => `<a href="#lots" data-camp-filter="${r.id}">${r.pad_count} site${r.pad_count === 1 ? '' : 's'}</a>`], ['From', r => r.from_rate != null ? money(r.from_rate) + '/night' : '—'], ['Order', r => r.sort_order ?? '—'], ['Status', r => pill(r.status === 'hidden' ? 'closed' : r.status).replace('>closed<', '>hidden<') + (r.featured ? ' <span class="small muted">· featured</span>' : '')]],
    lots: [['Site', r => `<strong>${esc(r.campground_name ? r.code : (r.name || r.code))}</strong>`], ['Campground', r => r.campground_name ? esc(r.campground_name) : '<span class="muted">Standalone</span>'], ['Section', r => esc(r.section)], ['Type', r => esc(r.site_type)], ['Max length', r => r.max_length + ' ft'], ['Nightly', r => money(r.nightly_rate)], ['Monthly', r => r.monthly_rate ? money(r.monthly_rate) : '—'], ['Status', r => pill(r.status) + (r.featured ? ' <span class="small muted">· featured</span>' : '')]],
    sales: [['Listing', r => `<strong>${esc(r.title)}</strong><br><span class="small muted">${esc(r.type || '')}</span>`], ['Category', r => r.category === 'lot' ? 'RV lot' : 'RV'], ['Price', r => money(r.price)], ['Condition', r => esc(r.condition)], ['Status', r => pill(r.status) + (r.status === 'sold' ? `<br><span class="small muted">${money(r.sold_price || r.price)} · ${fmtDate(r.sold_at)}</span>` : '')]]
  };
  const KIND = { rvs: 'rv', lots: 'lot', sales: 'sale', campgrounds: 'camp' };
  let campFilter = '';
  let resFilter = '';
  async function resource(name) {
    SCHEMA = await api('/schema');
    const schema = SCHEMA[name];
    const rows = await api('/' + name);
    const camps = name === 'lots' ? (schema.fields.find(f => f.key === 'campground_id')?.options || []) : [];
    $('#vActions').innerHTML = `${IMPORTABLE[name] ? '<button class="btn btn-ghost btn-sm" id="importBtn">Import from a link</button>' : ''}<button class="btn btn-primary btn-sm" id="addBtn">+ Add ${{ rvs: 'RV', lots: 'site / pad', campgrounds: 'campground', sales: 'listing', testimonials: 'testimonial' }[name]}</button>`;
    $('#addBtn').onclick = () => editModal(name, null);
    if ($('#importBtn')) $('#importBtn').onclick = () => importModal(name);
    $('#view').innerHTML = `${name === 'testimonials' ? '<p class="small muted" style="margin:-.5rem 0 1rem">Guests are invited to review their stay when you check them out, and can also review from their booking page. New reviews arrive here as <strong>pending</strong>; set one to <strong>published</strong> to show it on the website. Only publish genuine reviews from real guests, and you can add ones you received by email, phone or in person.</p>' : ''}${name === 'campgrounds' ? '<p class="small muted" style="margin:-.5rem 0 1rem">Each campground gets its own page on the website. Add its RV sites (pads) under <a href="#lots">RV Sites / Pads</a>, each with its own price.</p>' : ''}
      <div class="toolbar"><input class="grow" id="rq" placeholder="Search…" value="${esc(resFilter)}">
      ${camps.length > 1 ? `<select id="campSel"><option value="">All campgrounds</option>${camps.map(([v, l]) => `<option value="${v}" ${String(v) === campFilter ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}
      <span class="muted small" id="rCount">${rows.length} total</span></div><div class="table-wrap" id="rt"></div>`;
    const draw = () => {
      const q = resFilter.toLowerCase();
      const list = rows.filter(r => (!q || JSON.stringify(r).toLowerCase().includes(q)) && (name !== 'lots' || !campFilter || String(r.campground_id) === campFilter));
      $('#rCount').textContent = `${list.length} of ${rows.length}`;
      const thumbs = Boolean(KIND[name]);
      $('#rt').innerHTML = list.length ? `<table class="tbl"><thead><tr>${thumbs ? '<th></th>' : ''}${COLUMNS[name].map(c => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>
        ${list.map(r => `<tr class="clickable" data-id="${r.id}">${thumbs ? `<td><div class="thumb">${window.RFArt.forItem(KIND[name], r)}</div></td>` : ''}${COLUMNS[name].map(c => `<td>${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
        : `<div class="empty" style="border:0">Nothing here yet.</div>`;
      $$('#rt tr[data-id]').forEach(tr => tr.onclick = e => { if (e.target.closest('[data-camp-filter]')) return; editModal(name, rows.find(r => r.id === Number(tr.dataset.id))); });
      $$('#rt [data-camp-filter]').forEach(a => a.onclick = () => { campFilter = a.dataset.campFilter; resFilter = ''; });
    };
    $('#rq').oninput = e => { resFilter = e.target.value; draw(); };
    if ($('#campSel')) $('#campSel').onchange = e => { campFilter = e.target.value; draw(); };
    draw();
    void schema;
  }

  // ---------------- import a listing ----------------
  // Which sites each list imports from. Sites that block automatic access (like RVezy) use "Paste text".
  const IMPORTABLE = {
    rvs: { label: 'RV', from: 'an RV n’ GO listing', example: 'https://www.rvngo.com/rv-rentals/…' },
    lots: { label: 'RV site', from: 'a RentScout listing or an RVProperty ad', example: 'https://scout.automateedge.tech/homes/…/listing.html' },
    sales: { label: 'listing', from: 'an RVProperty ad', example: 'https://rvproperty.com/ad/…' }
  };
  function importModal(name) {
    const info = IMPORTABLE[name];
    const m = modal(`Import ${info.label === 'RV' ? 'an RV' : 'a ' + info.label}`, `<form id="impForm" novalidate>
      <div id="impErr"></div>
      <div class="tabs" style="margin:0 0 1rem"><button type="button" class="active" data-mode="link">From a link</button><button type="button" data-mode="text">Paste text</button></div>
      <div data-pane="link">
        <div class="field"><label>Link to ${info.from} (or another listing page)</label><input name="url" type="url" placeholder="${info.example}"></div>
      </div>
      <div data-pane="text" class="hidden">
        <p class="small muted" style="margin-top:0">For sites that block automatic imports, such as RVezy: open the listing in your browser, press <strong>Ctrl+A</strong> then <strong>Ctrl+C</strong>, and paste it here.${name === 'lots' ? ' From <strong>RVLot Scraper</strong>: open the listing, click <strong>Copy for StayCamp</strong>, and paste it here. All its photos come with it.' : ''}</p>
        <div class="field"><label>Listing text</label><textarea name="text" style="min-height:160px" placeholder="Paste the listing here"></textarea></div>
        <div class="field"><label>Photo link (optional)</label><input name="photo_url" type="url" placeholder="Right-click the main photo → Copy image address"></div>
      </div>
      <label class="check"><input type="checkbox" name="ok"> <span>I own this listing, or have the owner’s permission to advertise it on our website.</span></label>
      <p class="small muted" style="margin:.75rem 0 0">The details open in the normal form for you to check. Nothing is published until you click Create. Seller phone numbers and emails are never copied.</p>
    </form>`, '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="impGo">Import</button>');
    const form = $('#impForm', m.el);
    let mode = 'link';
    $$('[data-mode]', m.el).forEach(b => b.onclick = () => {
      mode = b.dataset.mode;
      $$('[data-mode]', m.el).forEach(x => x.classList.toggle('active', x === b));
      $$('[data-pane]', m.el).forEach(p => p.classList.toggle('hidden', p.dataset.pane !== mode));
    });
    $('#impGo', m.el).onclick = async () => {
      const d = formData(form), err = $('#impErr', m.el);
      if (!d.ok) { err.innerHTML = '<div class="alert alert-error">Please confirm you own this listing or have permission to advertise it.</div>'; return; }
      const btn = $('#impGo', m.el); btn.disabled = true; btn.textContent = 'Reading the listing…'; err.innerHTML = '';
      try {
        const r = await api('/import', { method: 'POST', body: mode === 'link' ? { target: name, url: d.url } : { target: name, text: d.text, photo_url: d.photo_url } });
        m.close(); editModal(name, null, r);
      } catch (e) { err.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; btn.disabled = false; btn.textContent = 'Import'; }
    };
  }

  function fieldHtml(f, v) {
    const id = 'f_' + f.key;
    const val = v ?? '';
    const req = f.required ? 'required' : '';
    const full = ['textarea', 'list', 'images'].includes(f.type) ? 'full' : '';
    let input;
    switch (f.type) {
      case 'select': input = `<select id="${id}" name="${f.key}" ${req}>${f.options.map(o => `<option ${String(o) === String(val) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`; break;
      case 'ref': input = f.options.length || f.none
        ? `<select id="${id}" name="${f.key}" ${req}>${f.none ? `<option value="" ${val === '' || val === null ? 'selected' : ''}>${esc(f.none)}</option>` : ''}${f.options.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : `<div class="alert alert-warn" style="margin:0">Add a campground first under <a href="#campgrounds" data-close>Campgrounds</a>.</div>`; break;
      case 'int': case 'real': input = `<input id="${id}" name="${f.key}" type="number" min="0" step="${f.type === 'int' ? 1 : 0.01}" value="${esc(val)}" ${req}>`; break;
      case 'bool': return `<div class="field"><label class="check" style="margin-top:1.6rem"><input type="checkbox" name="${f.key}" ${v ? 'checked' : ''}> ${esc(f.label)}</label></div>`;
      case 'color': input = `<input id="${id}" name="${f.key}" type="color" value="${esc(val || '#F26B3A')}" style="height:46px;padding:4px">`; break;
      case 'textarea': input = `<textarea id="${id}" name="${f.key}">${esc(val)}</textarea>`; break;
      case 'list': input = `<textarea id="${id}" name="${f.key}" placeholder="One per line">${esc((Array.isArray(v) ? v : []).join('\n'))}</textarea>`; break;
      case 'images': input = `<input type="hidden" id="${id}" name="${f.key}" value="${esc(JSON.stringify(Array.isArray(v) ? v : []))}">
        <div class="photo-grid" data-photo-grid></div>
        <div class="photo-actions"><label class="btn btn-ghost btn-sm" style="margin:0">Upload photos<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden data-upload></label>
          <input type="url" data-photo-link placeholder="…or paste a photo link"><button type="button" class="btn btn-ghost btn-sm" data-photo-add>Add link</button></div>
        <p class="small muted" style="margin:.5rem 0 0" data-photo-hint></p>`; break;
      default: input = `<input id="${id}" name="${f.key}" value="${esc(val)}" ${req}>`;
    }
    return `<div class="field ${full}${f.standalone ? ' standalone-only' : ''}${f.campOnly ? ' campground-only' : ''}"><label for="${id}">${esc(f.label)}${f.required ? ' *' : ''}</label>${input}</div>`;
  }
  function collect(form, fields) {
    const out = {};
    for (const f of fields) {
      const el = form.elements[f.key];
      if (!el) continue;
      if (f.type === 'bool') out[f.key] = el.checked;
      else if (f.type === 'list') out[f.key] = el.value.split('\n').map(s => s.trim()).filter(Boolean);
      else if (f.type === 'images') out[f.key] = JSON.parse(el.value || '[]');
      else out[f.key] = el.value;
    }
    return out;
  }
  // Resize photos in the browser (max 2000 px, JPEG) so uploads stay well under the server's request size limit.
  // Small GIFs are sent as-is to keep their animation.
  const readAsDataURL = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Could not read that file.'));
    r.readAsDataURL(blob);
  });
  async function shrinkImage(file) {
    if (file.type === 'image/gif' && file.size < 2.5 * 1024 * 1024) return readAsDataURL(file);
    let img;
    try { img = await createImageBitmap(file); } catch { throw new Error('Please upload a PNG, JPG, WebP or GIF image.'); }
    const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.85, 0.7, 0.55]) {
      const data = canvas.toDataURL('image/jpeg', q);
      if (data.length < 3.5 * 1024 * 1024) return data;
    }
    throw new Error('That photo is too large. Please choose a smaller one.');
  }
  // ---------------- write an email ----------------
  // A custom email in the brand's design, to a booking's guest or to any address.
  // `about` says which inquiry or contact message a reply answers ({ inquiry_id } or { message_id }), so the AI knows.
  function emailModal({ to = '', name = '', subject = '', booking = null, about = {} } = {}) {
    const canLease = booking && ['confirmed', 'checked_in'].includes(booking.status) && (booking.payment_status === 'paid' || (booking.due_now > 0 && booking.amount_paid + 0.005 >= booking.due_now));
    const m = modal(booking ? `Email ${booking.customer_name}` : 'Write an email', `<form id="emForm" class="form-grid" novalidate>
      <div class="full" id="emErr"></div>
      <div class="field"><label for="em_to">To *</label><input id="em_to" name="to" type="email" autocomplete="off" value="${esc(to)}" required></div>
      <div class="field"><label for="em_name">Their name (for the greeting)</label><input id="em_name" name="name" autocomplete="off" value="${esc(name)}"></div>
      <div class="full ai-box">
        <label for="em_ai">Write it with AI</label>
        <div class="ai-row"><input id="em_ai" autocomplete="off" maxlength="1500" placeholder="e.g. Remind them the balance is due Friday and thank them for booking"><button type="button" class="btn btn-dark btn-sm" id="emAi">Write with AI</button></div>
        <p class="small muted" style="margin:.4rem 0 0" id="emAiNote">Say what the email should cover. The AI fills in the subject and message for you to check and edit before sending. ${booking ? `It knows where this booking stands: <strong>${esc(booking.status.replace('_', ' '))}</strong>, <strong>${esc(booking.payment_status)}</strong>, its dates, payments and balance.` : about.inquiry_id || about.message_id ? 'It knows what this person wrote to you and whether anyone has replied yet.' : 'It looks up any bookings under the address you enter, so it knows where that client stands.'}</p>
      </div>
      <div class="field full"><label for="em_subject">Subject *</label><input id="em_subject" name="subject" maxlength="150" value="${esc(subject)}" required></div>
      <div class="field full"><label for="em_msg">Message *</label><textarea id="em_msg" name="message" maxlength="5000" style="min-height:190px" placeholder="Write your message. Leave a blank line between paragraphs."></textarea></div>
      ${booking ? `<p class="full small muted" style="margin:0">Booking ${esc(booking.code)}’s details and a link to it are added under your message.</p>` : ''}
      ${canLease ? `<label class="check full"><input type="checkbox" name="attach_lease"> <span>Attach the ${booking.kind === 'rv' ? 'rental agreement' : 'lease agreement'} (PDF)</span></label>` : ''}
      <p class="full small muted" style="margin:0">It is sent in your branded email design, starting “Hi ${esc(name.split(' ')[0] || 'their first name')},”. Replies come to your business email.</p>
    </form>`, '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="emGo">Send email</button>');
    const form = $('#emForm', m.el), btn = $('#emGo', m.el);
    // AI draft: fills the subject and message from a short instruction. With a message already written, it rewrites that.
    const aiBtn = $('#emAi', m.el), aiIn = $('#em_ai', m.el), aiNote = $('#emAiNote', m.el);
    const draft = async () => {
      if (aiIn.value.trim().length < 3) { aiIn.focus(); return toast('Tell the AI what the email should say.', true); }
      aiBtn.disabled = true; aiBtn.textContent = 'Writing…'; $('#emErr', m.el).innerHTML = '';
      try {
        const r = await api('/email/draft', { method: 'POST', body: { prompt: aiIn.value, to: form.to.value, name: form.name.value, subject: form.subject.value, message: form.message.value, booking_id: booking?.id, ...about } });
        if (r.subject && (!form.subject.value.trim() || form.subject.value === subject || form.dataset.aiSubject === form.subject.value)) { form.subject.value = r.subject; form.dataset.aiSubject = r.subject; }
        form.message.value = r.message;
        aiNote.textContent = 'Draft written. Read it carefully and edit anything that isn’t right before you send. To change it, say what to change and tap the button again.';
        aiBtn.textContent = 'Rewrite with AI';
      } catch (e) { $('#emErr', m.el).innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; m.el.scrollTop = 0; aiBtn.textContent = form.message.value.trim() ? 'Rewrite with AI' : 'Write with AI'; }
      aiBtn.disabled = false;
    };
    aiBtn.onclick = draft;
    aiIn.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); draft(); } };
    btn.onclick = async () => {
      const d = formData(form);
      btn.disabled = true; btn.textContent = 'Sending…'; $('#emErr', m.el).innerHTML = '';
      try {
        const r = await api('/email/send', { method: 'POST', body: { ...d, attach_lease: Boolean(d.attach_lease), booking_id: booking?.id } });
        m.close(); toast(`Email sent to ${r.to}${r.lease ? ' with the agreement attached' : ''}`);
      } catch (e) { $('#emErr', m.el).innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; btn.disabled = false; btn.textContent = 'Send email'; m.el.scrollTop = 0; }
    };
    setTimeout(() => $(to ? (subject ? '#em_msg' : '#em_subject') : '#em_to', m.el)?.focus(), 50);
  }

  // ---------------- invite a guest ----------------
  // Emails a guest a link to view a listing and book it online.
  const INVITE = { rvs: ['Pickup', 'Return'], lots: ['Check-in', 'Check-out'], campgrounds: ['Check-in', 'Check-out'] };
  function inviteModal(name, row) {
    const label = name === 'lots' ? siteLabel(row) : row.name;
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const m = modal('Invite a guest', `<form id="invForm" class="form-grid" novalidate>
      <div class="full" id="invErr"></div>
      <p class="full small muted" style="margin:0">We’ll email the guest the photo and details of <strong>${esc(label)}</strong> with a button to view it and book online.</p>
      ${row.status !== 'active' ? '<div class="full alert alert-warn" style="margin:0">This listing isn’t active, so guests can’t open it. Set its status to active before inviting anyone.</div>' : ''}
      <div class="field"><label for="inv_name">Guest name *</label><input id="inv_name" name="name" autocomplete="off" required></div>
      <div class="field"><label for="inv_email">Guest email *</label><input id="inv_email" name="email" type="email" autocomplete="off" required></div>
      <div class="field"><label for="inv_start">${INVITE[name][0]} (optional)</label><input id="inv_start" name="start" type="date" min="${today}"></div>
      <div class="field"><label for="inv_end">${INVITE[name][1]} (optional)</label><input id="inv_end" name="end" type="date" min="${today}"></div>
      <div class="field full"><label for="inv_msg">Personal note (optional)</label><textarea id="inv_msg" name="message" maxlength="1500" placeholder="e.g. Hi Maria, this is the site we talked about. It’s open for your dates."></textarea></div>
    </form>`, '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="invGo">Send invitation</button>');
    const form = $('#invForm', m.el), btn = $('#invGo', m.el);
    btn.onclick = async () => {
      const d = formData(form);
      btn.disabled = true; btn.textContent = 'Sending…'; $('#invErr', m.el).innerHTML = '';
      try {
        const r = await api('/invite', { method: 'POST', body: { target: name, id: row.id, ...d } });
        m.close(); toast(`Invitation sent to ${r.to}`);
      } catch (e) { $('#invErr', m.el).innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; btn.disabled = false; btn.textContent = 'Send invitation'; }
    };
  }

  function editModal(name, row, imported) {
    const schema = SCHEMA[name];
    const defaults = { rvs: { status: 'active', min_nights: 2, miles_per_night: 100, color: '#F26B3A', type: 'Class C Motorhome' }, lots: { status: 'active', min_nights: 1, water: 1, sewer: 1, wifi: 1, amps: '30/50', max_length: 40, site_type: 'Back-in', campground_id: campFilter || schema.fields.find(f => f.key === 'campground_id')?.options[0]?.[0] }, testimonials: { status: 'published', rating: 5 }, campgrounds: { status: 'active', amenities: ['Full hookups', 'Free Wi-Fi', 'Bathhouse & laundry', 'Pet friendly'] }, sales: { status: 'available', category: 'rv', condition: 'Used', color: '#1F6F5C' } }[name];
    // Imported drafts fill the form; empty values keep the defaults.
    const draft = imported ? Object.fromEntries(Object.entries(imported.draft).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length))) : {};
    const data = { ...(row || { ...defaults, ...draft }) };
    if (!row && imported?.draft.standalone) data.campground_id = '';
    // An imported listing arrives with just its main photo.
    if (!data.photos?.length && data.image_url) data.photos = [data.image_url];
    const title = row ? `Edit ${row[schema.title]}` : `Add ${schema.label.replace(/s$/, '').replace('Fleet', 'RV')}${imported ? ` · imported from ${imported.source}` : ''}`;
    const notes = imported ? `<div class="full alert alert-warn import-notes"><strong>Check before saving:</strong><ul>${imported.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>` : '';
    const m = modal(title, `<form id="edit" class="form-grid" novalidate><div class="full" id="eErr"></div>${notes}${schema.fields.map(f => fieldHtml(f, data[f.key])).join('')}</form>`,
      `${row ? '<button class="btn btn-danger left" id="delBtn">Delete</button>' : ''}${row && KIND[name] ? '<button class="btn btn-ghost" id="tiktokBtn">TikTok / Facebook kit</button>' : ''}${row && INVITE[name] ? '<button class="btn btn-ghost" id="inviteBtn">Invite a guest</button>' : ''}<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="saveBtn">${row ? 'Save changes' : 'Create'}</button>`);
    const form = $('#edit', m.el);
    // RV sites: name, location, address and amenities only matter for standalone sites (no campground).
    const campSel = name === 'lots' && form.elements.campground_id;
    if (campSel) {
      const sync = () => {
        const standalone = !campSel.value;
        $$('.standalone-only', form).forEach(el => el.classList.toggle('hidden', !standalone));
        $$('.campground-only', form).forEach(el => el.classList.toggle('hidden', standalone));
        // A single private site still needs a site number and section behind the scenes.
        if (standalone && !form.elements.code.value) form.elements.code.value = '1';
        if (standalone && !form.elements.section.value) form.elements.section.value = 'Private site';
      };
      campSel.addEventListener('change', sync); sync();
    }
    // Photos: the first one is the main photo. Staff can upload several at once, reorder and remove them.
    const photosEl = form.elements.photos;
    if (photosEl) {
      const MAX_PHOTOS = 20;
      let photos = JSON.parse(photosEl.value || '[]');
      const grid = $('[data-photo-grid]', form), hint = $('[data-photo-hint]', form), up = $('[data-upload]', form), link = $('[data-photo-link]', form);
      const idle = () => photos.length > 1 ? 'The main photo is shown on listing cards. Tap ★ on another photo to make it the main one.' : `You can add up to ${MAX_PHOTOS} photos. Select several at once to upload them together.`;
      const draw = () => {
        photosEl.value = JSON.stringify(photos);
        grid.innerHTML = photos.length ? photos.map((u, i) => `<div class="photo-tile${i ? '' : ' main'}"><img src="${esc(u)}" alt="">${i ? '' : '<span class="tag">Main</span>'}
          <div class="photo-btns">${i ? `<button type="button" data-main="${i}" title="Use as the main photo" aria-label="Use as the main photo">★</button>` : ''}<button type="button" data-rm="${i}" title="Remove photo" aria-label="Remove photo">×</button></div></div>`).join('')
          : '<div class="photo-empty small muted" style="grid-column:1/-1">No photos yet. A stock photo is shown until you add one.</div>';
        hint.textContent = idle();
      };
      grid.onclick = e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.rm) photos.splice(Number(b.dataset.rm), 1);
        else if (b.dataset.main) photos.unshift(photos.splice(Number(b.dataset.main), 1)[0]);
        draw();
      };
      const addLink = () => {
        const u = link.value.trim();
        if (!u) return;
        if (!/^https?:\/\//i.test(u)) return toast('Photo links must start with http:// or https://', true);
        if (photos.length >= MAX_PHOTOS) return toast(`A listing can have up to ${MAX_PHOTOS} photos.`, true);
        if (!photos.includes(u)) photos.push(u);
        link.value = ''; draw();
      };
      $('[data-photo-add]', form).onclick = addLink;
      link.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } };
      up.onchange = async () => {
        let files = [...up.files];
        up.value = '';
        if (!files.length) return;
        const room = MAX_PHOTOS - photos.length;
        if (files.length > room) { toast(`A listing can have up to ${MAX_PHOTOS} photos.${room > 0 ? ` Uploading the first ${room}.` : ''}`, true); files = files.slice(0, Math.max(room, 0)); }
        if (!files.length) return;
        const save = $('#saveBtn', m.el);
        save.disabled = true;
        let done = 0; const failed = [];
        // One photo per request, so each stays under the server's request size limit.
        for (const [i, file] of files.entries()) {
          hint.textContent = `Uploading photo ${i + 1} of ${files.length}…`;
          try {
            if (file.size > 25 * 1024 * 1024) throw new Error('Images must be under 25 MB.');
            const r = await api('/upload', { method: 'POST', body: { data: await shrinkImage(file) } });
            photos.push(r.url); done++; draw();
          } catch (e) { failed.push(`${file.name}: ${e.message}`); }
        }
        save.disabled = false;
        draw();
        if (failed.length) toast(`${failed.length} photo${failed.length > 1 ? 's' : ''} couldn’t be uploaded. ${failed[0]}`, true);
        else toast(done > 1 ? `${done} photos uploaded` : 'Photo uploaded');
      };
      draw();
    }
    $('#saveBtn', m.el).onclick = async () => {
      const body = collect(form, schema.fields);
      try {
        await api(`/${name}${row ? '/' + row.id : ''}`, { method: row ? 'PUT' : 'POST', body });
        m.close(); toast(row ? 'Saved' : 'Created'); resource(name);
      } catch (e) { $('#eErr', m.el).innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; m.el.scrollTop = 0; }
    };
    const tt = $('#tiktokBtn', m.el);
    if (tt) tt.onclick = () => { m.close(); window.RFTikTok.open(name, row, { modal, esc, toast }); };
    const inv = $('#inviteBtn', m.el);
    if (inv) inv.onclick = () => { m.close(); inviteModal(name, row); };
    const del = $('#delBtn', m.el);
    if (del) del.onclick = async () => {
      if (!confirm(`Delete "${row[schema.title]}"? This cannot be undone.`)) return;
      try { await api(`/${name}/${row.id}`, { method: 'DELETE' }); m.close(); toast('Deleted'); resource(name); }
      catch (e) { $('#eErr', m.el).innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; }
    };
  }

  // ---------------- inquiries & messages ----------------
  async function inbox(name) {
    const rows = await api('/' + name);
    const isInq = name === 'inquiries';
    const KIND_LABEL = { info: 'Question', tour: 'Tour request', offer: 'Offer', financing: 'Financing' };
    $('#view').innerHTML = rows.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Received</th>${isInq ? '<th>Listing</th><th>Type</th>' : '<th>Subject</th>'}<th>From</th><th>Message</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr data-id="${r.id}">
        <td style="white-space:nowrap">${fmtDate(r.created_at)}</td>
        ${isInq ? `<td>${r.listing_title ? `<a href="/sales/${r.listing_id}" target="_blank">${esc(r.listing_title)}</a><br><span class="small muted">${money(r.listing_price)}</span>` : '<span class="muted">Removed listing</span>'}</td>
          <td>${esc(KIND_LABEL[r.kind] || r.kind)}${r.offer_amount ? `<br><strong>${money(r.offer_amount)}</strong>` : ''}${r.preferred_date ? `<br><span class="small muted">${fmtDate(r.preferred_date)}</span>` : ''}</td>` : `<td>${esc(r.subject || '—')}</td>`}
        <td><strong>${esc(r.name)}</strong><br><a class="small" href="mailto:${esc(r.email)}?subject=${encodeURIComponent('STAYCAMPRV LLC — ' + (isInq ? r.listing_title || 'your inquiry' : r.subject || 'your message'))}">${esc(r.email)}</a>${r.phone ? `<br><a class="small" href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : ''}</td>
        <td style="max-width:360px;white-space:pre-wrap">${esc(r.message || '')}</td>
        <td><select data-status style="width:auto;padding:.4rem .6rem">${['new', 'contacted', 'closed'].map(s => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
        <td style="white-space:nowrap"><button class="btn btn-ghost btn-sm" data-reply>Reply</button> <button class="btn btn-danger btn-sm" data-del>Delete</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">Inbox zero. Nothing here yet.</div>';
    $('#vActions').innerHTML = '<button class="btn btn-ghost btn-sm" id="writeEmail">✎ Write an email</button>';
    $('#writeEmail').onclick = () => emailModal();
    $$('#view tr[data-id]').forEach(tr => {
      const id = tr.dataset.id, row = rows.find(r => String(r.id) === id);
      $('[data-reply]', tr).onclick = () => emailModal({ to: row.email, name: row.name, subject: `Re: ${isInq ? row.listing_title || 'your inquiry' : row.subject || 'your message'}`, about: { [isInq ? 'inquiry_id' : 'message_id']: row.id } });
      $('[data-status]', tr).onchange = async e => { try { await api(`/${name}/${id}`, { method: 'PATCH', body: { status: e.target.value } }); toast('Updated'); refreshCounts(); } catch (er) { toast(er.message, true); } };
      $('[data-del]', tr).onclick = async () => { if (!confirm('Delete this entry?')) return; try { await api(`/${name}/${id}`, { method: 'DELETE' }); tr.remove(); refreshCounts(); } catch (er) { toast(er.message, true); } };
    });
  }

  // ---------------- settings ----------------
  function repeater(el, cols, rows) {
    const tpl = cols.map(c => `minmax(0, ${c.width || '1fr'})`).join(' ') + ' 36px';
    const rowHtml = r => `<div class="repeater-row" style="grid-template-columns:${tpl}">${cols.map(c => c.type === 'select'
      ? `<select data-k="${c.key}">${c.options.map(([v, l]) => `<option value="${v}" ${v === r[c.key] ? 'selected' : ''}>${l}</option>`).join('')}</select>`
      : c.type === 'textarea' ? `<textarea data-k="${c.key}" placeholder="${esc(c.label)}" style="min-height:60px">${esc(r[c.key] ?? '')}</textarea>`
      : `<input data-k="${c.key}" type="${c.type || 'text'}" ${c.type === 'number' ? 'step="0.01" min="0"' : ''} placeholder="${esc(c.label)}" value="${esc(r[c.key] ?? '')}">`).join('')}<button type="button" title="Remove" data-rm>×</button></div>`;
    el.innerHTML = `<div data-rows>${rows.map(rowHtml).join('')}</div><button type="button" class="btn btn-ghost btn-sm" data-add>+ Add</button>`;
    el.onclick = e => {
      if (e.target.matches('[data-rm]')) e.target.closest('.repeater-row').remove();
      if (e.target.matches('[data-add]')) $('[data-rows]', el).insertAdjacentHTML('beforeend', rowHtml(Object.fromEntries(cols.map(c => [c.key, c.type === 'select' ? c.options[0][0] : '']))));
    };
    return () => $$('.repeater-row', el).map((row, i) => {
      const o = Object.fromEntries($$('[data-k]', row).map(x => [x.dataset.k, x.type === 'number' ? Number(x.value) : x.value]));
      if ('id' in (rows[i] || {}) && rows[i]?.name === o.name) o.id = rows[i].id;
      return o;
    });
  }
  async function settings() {
    const s = await api('/settings');
    const text = (k, l, type = 'text') => `<div class="field"><label>${l}</label><input name="${k}" type="${type}" value="${esc(s[k])}"></div>`;
    const area = (k, l) => `<div class="field full"><label>${l}</label><textarea name="${k}">${esc(s[k])}</textarea></div>`;
    $('#view').innerHTML = `<form id="sForm" class="admin-grid" style="grid-template-columns:minmax(0, 1fr)">
      <div class="panel"><h3>Business</h3><div class="form-grid">
        ${text('business_name', 'Business name')}${text('tagline', 'Tagline')}${text('email', 'Bookings email', 'email')}${text('support_email', 'Support email', 'email')}
        ${text('address', 'Address')}${text('hours', 'Office hours')}${text('hero_title', 'Home page headline')}${text('hero_subtitle', 'Home page subheadline')}
      </div></div>
      <div class="panel"><h3>Locations</h3>
        <p class="small muted" style="margin-top:-.25rem">The states you operate in. Each one gets its own page on the website (e.g. /locations/arizona) and appears on the home page. Mark your main office as <strong>Headquarters</strong>. An RV's pickup location and a campground's city decide which state page they appear on.</p>
        <div id="locRep"></div></div>
      <div class="panel"><h3>Operations & pricing</h3><div class="form-grid">
        <div class="field"><label>Sales tax rate (%)</label><input name="tax_pct" type="number" step="0.01" min="0" max="49" value="${(Number(s.tax_rate) * 100).toFixed(2)}"></div>
        ${text('max_site_guests', 'Max guests per RV site', 'number')}
        ${text('check_in_time', 'Site check-in time')}${text('check_out_time', 'Site check-out time')}
        ${text('rv_pickup_time', 'RV pickup time')}${text('rv_return_time', 'RV return time')}
      </div></div>
      <div class="panel"><h3>Payments</h3>
        <p class="small muted" style="margin-top:-.25rem">You collect payment yourselves. Record each payment on the booking (Bookings → open a booking → Payments) and the guest gets a receipt.</p>
        <div class="form-grid">
          <div class="field full"><label>How guests pay (shown in booking emails and on the guest’s booking page)</label><textarea name="payment_instructions" style="min-height:110px" placeholder="e.g. Pay by Zelle to bookings@… or cash or card at pickup. The balance is due 7 days before arrival.">${esc(s.payment_instructions || '')}</textarea></div>
          <div class="field full"><label>Your payment accounts</label>
            <p class="small muted" style="margin:0 0 .5rem">Save the accounts you take payment on: Zelle, Cash App, Chime, Apple Pay, Venmo and so on. They are options for you to pick from, not a list guests see. On each booking you choose which one to give that guest, and only that one is sent to them.</p>
            <div id="payAcc"></div></div>
          <div class="field"><label>Release unpaid website requests after (days)</label><input name="hold_days" type="number" min="0" max="30" value="${esc(s.hold_days ?? 3)}">
            <p class="small muted" style="margin:.35rem 0 0">Requests still <em>pending</em> with no payment are cancelled after this many days, freeing the dates. The guest is emailed a reminder the day before. Confirming a booking or recording any payment keeps it. 0 turns this off.</p></div>
        </div></div>
      <div class="panel"><h3>RV rental add-ons</h3><div id="rvAdd"></div></div>
      <div class="panel"><h3>RV site add-ons</h3><div id="lotAdd"></div></div>
      <div class="panel" id="emailPanel"><h3>Email</h3><div class="form-grid">
        <div class="field full"><label>Staff notification email</label><input name="notify_email" type="email" placeholder="${esc(s.email)}" value="${esc(s.notify_email || '')}">
          <p class="small muted" style="margin:.35rem 0 0">New bookings, guest cancellations, inquiries, contact messages and chats that arrive while you’re away are sent here. Leave blank to send them to your reply inbox below, or to the business email if that is blank too.</p></div>
        <div class="field full"><label for="reply_email">Reply inbox</label><input id="reply_email" name="reply_email" type="email" autocomplete="off" placeholder="${esc(s.email)}" value="${esc(s.reply_email || '')}">
          <p class="small muted" style="margin:.35rem 0 0">When a client replies to any email the site sends (confirmations, receipts, leases, invitations, your own emails), the reply lands here. Leave blank to use the business email.</p></div>
      </div><div id="emailStatus"><p class="small muted">Loading email status…</p></div></div>
      <div class="panel" id="scoutPanel"><h3>RentScout import</h3>
        <p class="small muted" style="margin-top:-.25rem">The login for your RentScout library (scout.automateedge.tech). With it saved, you can import RV lots under <strong>RV Sites → Import from a link</strong>. It is only ever sent to RentScout.</p>
        <div class="form-grid">
          <div class="field"><label for="scout_user">RentScout username</label><input id="scout_user" name="scout_user" autocomplete="off" value="${esc(s.scout_user || '')}"></div>
          <div class="field"><label for="scout_password">RentScout password</label><input id="scout_password" name="scout_password" type="password" autocomplete="new-password" placeholder="${s.scout_password_set ? 'Saved. Leave blank to keep it' : 'Enter the password'}">
            <p class="small muted" style="margin:.35rem 0 0">${s.scout_password_set ? 'A password is saved. Type a new one to replace it, or clear the username to remove the login.' : 'No password saved yet.'}</p></div>
        </div></div>
      <div class="panel" id="paygatePanel"><h3>Online payments (PayGate.to)</h3>
        <p class="small muted" style="margin-top:-.25rem">Lets guests pay online by card, Apple Pay, Google Pay, PayPal and more when they book or from their booking page. The money arrives as USDC in your own wallet. Online payments switch on once all three fields are filled in; clear any of them to switch it off.</p>
        <label class="check" style="margin:0 0 1rem"><input type="checkbox" name="paygate_enabled" ${s.paygate_enabled ? 'checked' : ''}> <span><strong>Take payments online</strong>. Leave this off to collect payment yourself: guests then see your “How guests pay” instructions, and you record each payment on the booking.</span></label>
        <div class="form-grid">
          <div class="field full"><label for="paygate_endpoint">Your dedicated PayGate address</label><input id="paygate_endpoint" name="paygate_endpoint" type="url" autocomplete="off" placeholder="https://api-….paygate.to" value="${esc(s.paygate_endpoint || '')}">
            <p class="small muted" style="margin:.35rem 0 0">From PayGate’s “Get my dedicated endpoint” form. Keep it private: guests never see it.</p></div>
          <div class="field full"><label for="paygate_wallet">Wallet that gets paid (USDC on Polygon)</label><input id="paygate_wallet" name="paygate_wallet" autocomplete="off" placeholder="0x…" value="${esc(s.paygate_wallet || '')}">
            <p class="small muted" style="margin:.35rem 0 0">Must be a USDC address on the <strong>Polygon</strong> network that you control. Check every character: money sent to a wrong address can’t be recovered.</p></div>
          <div class="field full"><label for="paygate_checkout_domain">Checkout domain guests see</label><input id="paygate_checkout_domain" name="paygate_checkout_domain" autocomplete="off" placeholder="pay.${esc(location.hostname.replace(/^www\./, ''))}" value="${esc(s.paygate_checkout_domain || '')}">
            <p class="small muted" style="margin:.35rem 0 0">A separate address for the payment page. Add it to this site’s domains in Vercel and point it there in your DNS first.</p></div>
          <div class="field full"><label>Payment buttons on your checkout page</label>
            <div class="pay-methods" id="payMethods" data-saved="${esc(JSON.stringify(s.paygate_methods || []))}"><span class="small muted">Loading the payment methods PayGate offers…</span></div>
            <p class="small muted" style="margin:.45rem 0 0">Guests pick one of these on your own checkout page. A method only shows when the amount meets its minimum, and every method is run by an outside payment company that may ask a first-time payer for their details. A “More ways to pay” link to PayGate’s full list is always shown underneath.</p></div>
        </div><div id="paygateStatus"><p class="small muted">Checking online payments…</p></div></div>
      <div class="panel" id="aiPanel"><h3>AI writing</h3>
        <p class="small muted" style="margin-top:-.25rem">The AI service that drafts emails for you under <strong>Write an email</strong>. It must accept the standard “chat completions” format, which most AI services do. Your key is only ever sent to that service.</p>
        <div class="form-grid">
          <div class="field full"><label for="ai_api_url">AI service address</label><input id="ai_api_url" name="ai_api_url" type="url" autocomplete="off" placeholder="https://…/v1" value="${esc(s.ai_api_url || '')}">
            <p class="small muted" style="margin:.35rem 0 0">The service’s API base address, usually ending in <code>/v1</code>.</p></div>
          <div class="field"><label for="ai_model">Model name</label><input id="ai_model" name="ai_model" autocomplete="off" placeholder="The model name from your AI service" value="${esc(s.ai_model || '')}"></div>
          <div class="field"><label for="ai_api_key">API key</label><input id="ai_api_key" name="ai_api_key" type="password" autocomplete="new-password" placeholder="${s.ai_api_key_set ? 'Saved. Leave blank to keep it' : 'Paste the key'}">
            <p class="small muted" style="margin:.35rem 0 0">${s.ai_api_key_set ? 'A key is saved. Paste a new one to replace it, or clear the address to remove it.' : 'No key saved yet.'}</p></div>
        </div></div>
      <div class="panel" id="seoPanel"><h3>Search engines (SEO)</h3>
        <p class="small muted" style="margin-top:-.25rem">Every rental, campground, RV site and listing automatically gets its own Google title, description and structured data. Here you can fine-tune the home page and connect Google Search Console.</p>
        <div class="form-grid">
          <div class="field full"><label>Home page title in Google <span class="muted" data-count-for="seo_title"></span></label><input name="seo_title" maxlength="70" value="${esc(s.seo_title || '')}" placeholder="${esc((s.business_name || '').replace(/,?\s+LLC$/i, ''))} — Monthly RV Lots & RV Sites for Rent, RV Rentals"></div>
          <div class="field full"><label>Home page description in Google <span class="muted" data-count-for="seo_description"></span></label><textarea name="seo_description" maxlength="300" style="min-height:80px" placeholder="Private RV lots and full-hookup RV sites for rent by the month, week or night. RV rentals and RVs for sale too. Book online.">${esc(s.seo_description || '')}</textarea></div>
          <div class="field full"><label>Google Search Console verification code</label><input name="google_site_verification" value="${esc(s.google_site_verification || '')}" placeholder="Paste the code, or the whole &lt;meta name=&quot;google-site-verification&quot; …&gt; tag">
            <p class="small muted" style="margin:.35rem 0 0">In Search Console choose <em>URL prefix</em> → <em>HTML tag</em>, paste it here, save, then click Verify in Google.</p></div>
        </div>
        <div class="serp" aria-label="Google preview"><span class="serp-url">${esc(location.host)}</span><span class="serp-title" id="serpTitle"></span><span class="serp-desc" id="serpDesc"></span></div>
        <p class="small muted" style="margin:.75rem 0 0">Sitemap for Google: <a href="/sitemap.xml" target="_blank">${esc(location.origin)}/sitemap.xml</a> · <a href="/robots.txt" target="_blank">robots.txt</a></p>
      </div>
      <div class="panel"><h3>Policies</h3><div class="form-grid">${area('rental_policy', 'RV rental terms')}${area('site_policy', 'RV site rules')}${area('cancellation_policy', 'Cancellation policy')}</div></div>
      <div class="panel"><h3>Resort amenities</h3><div class="field"><label>One per line</label><textarea name="amenities_text" style="min-height:180px">${esc((s.amenities || []).join('\n'))}</textarea></div></div>
      <div class="panel"><h3>FAQ</h3><div id="faqRep"></div></div>
      <div><button class="btn btn-primary">Save settings</button></div>
    </form>
    <form id="pwForm" class="panel" style="margin-top:1.25rem;max-width:520px"><h3>Change your password</h3>
      <div class="field"><label>Current password</label><input type="password" name="current" required autocomplete="current-password"></div>
      <div class="field"><label>New password (10+ characters)</label><input type="password" name="next" required minlength="10" autocomplete="new-password"></div>
      <button class="btn btn-dark">Update password</button></form>`;
    const addonCols = [{ key: 'name', label: 'Name', width: '2fr' }, { key: 'price', label: 'Price', type: 'number', width: '110px' }, { key: 'per', type: 'select', options: [['stay', 'per stay'], ['night', 'per night']], width: '130px' }];
    const getPayAcc = repeater($('#payAcc'), [
      { key: 'method', type: 'select', options: PAY_ACCOUNT_METHODS.map(x => [x, x]), width: '150px' },
      { key: 'handle', label: 'Where to send it: $cashtag, email, phone or account number', width: '2fr' },
      { key: 'name', label: 'Name on the account' },
      { key: 'note', label: 'Note (optional)' }], s.pay_accounts || []);
    const getRv = repeater($('#rvAdd'), addonCols, s.rv_addons || []);
    const getLot = repeater($('#lotAdd'), addonCols, s.lot_addons || []);
    const RG = window.RFRegions;
    const getLoc = repeater($('#locRep'), [
      { key: 'state', type: 'select', options: Object.keys(RG.STATES).map(c => [c, RG.STATES[c]]), width: '150px' },
      { key: 'role', type: 'select', options: RG.ROLES.map(r => [r, r]), width: '140px' },
      { key: 'city', label: 'City (optional)' },
      { key: 'blurb', label: 'Short description for the website', type: 'textarea', width: '2fr' }], s.locations || []);
    const getFaq = repeater($('#faqRep'), [{ key: 'q', label: 'Question' }, { key: 'a', label: 'Answer', type: 'textarea', width: '2fr' }], s.faq || []);
    $('#sForm').onsubmit = async ev => {
      ev.preventDefault();
      const d = formData(ev.target);
      const body = { ...d, tax_rate: Number(d.tax_pct) / 100, amenities: d.amenities_text.split('\n').map(x => x.trim()).filter(Boolean), rv_addons: getRv(), lot_addons: getLot(), faq: getFaq(), locations: getLoc(), pay_accounts: getPayAcc() };
      delete body.tax_pct; delete body.amenities_text;
      // The ticked payment buttons, sent only once the list has loaded so a list that didn't load never wipes them.
      // An unticked box isn't sent by the form at all, so say so explicitly.
      body.paygate_enabled = Boolean(d.paygate_enabled);
      const payTicks = $$('#payMethods [data-pay-method]');
      if (payTicks.length) body.paygate_methods = payTicks.filter(x => x.checked).map(x => x.value);
      try { await api('/settings', { method: 'PUT', body }); toast('Settings saved'); settings(); }
      catch (e) { toast(e.message, true); }
    };
    emailStatus();
    paygateStatus();
    const sf = $('#sForm');
    const serp = () => {
      const title = sf.seo_title.value.trim() || sf.seo_title.placeholder, desc = sf.seo_description.value.trim() || sf.seo_description.placeholder;
      $('#serpTitle').textContent = title.length > 60 ? title.slice(0, 59) + '…' : title;
      $('#serpDesc').textContent = desc.length > 160 ? desc.slice(0, 159) + '…' : desc;
      for (const [k, ideal] of [['seo_title', 60], ['seo_description', 160]]) {
        const n = sf[k].value.trim().length, el = $(`[data-count-for="${k}"]`);
        el.textContent = n ? `· ${n}/${ideal} characters${n > ideal ? ' (may be cut off)' : ''}` : '· using the default';
      }
    };
    sf.seo_title.oninput = sf.seo_description.oninput = serp; serp();
    $('#pwForm').onsubmit = async ev => {
      ev.preventDefault();
      try { await api('/password', { method: 'POST', body: formData(ev.target) }); ev.target.reset(); toast('Password updated'); }
      catch (e) { toast(e.message, true); }
    };
  }

  // Says whether online payments are on, and which part still needs attention.
  async function paygateStatus() {
    const box = $('#paygateStatus');
    if (!box) return;
    let p;
    try { p = await api('/paygate/status'); } catch (e) { box.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`; return; }
    // Fill the tick list with what PayGate offers right now, with each method's fee and minimum. Ticked ones come first.
    const ticks = $('#payMethods');
    if (ticks && p.list?.length) {
      let saved = [];
      try { saved = JSON.parse(ticks.dataset.saved || '[]'); } catch {}
      const order = id => { const i = saved.indexOf(id); return i === -1 ? 999 : i; };
      ticks.innerHTML = [...p.list].sort((a, b) => order(a.id) - order(b.id)).map(x => `<label class="check" style="margin:0"><input type="checkbox" data-pay-method value="${esc(x.id)}" ${saved.includes(x.id) ? 'checked' : ''}>
        <span>${esc(x.name)} <span class="small muted">· fee ${esc(x.fees)} · min ${esc(x.min)}${x.status !== 'active' ? ' · ' + esc(x.status) : ''}</span></span></label>`).join('');
    } else if (ticks) ticks.innerHTML = '<span class="small muted">Enter your PayGate address and save, then choose the payment methods here.</span>';
    const lines = [];
    if (p.endpoint_ok === false) lines.push(`Your PayGate address isn’t answering (${esc(p.endpoint_error || 'no reply')}). Check it was copied in full.`);
    if (p.domain_ok === false) lines.push(`The checkout domain <strong>${esc(p.domain)}</strong> isn’t passing requests to PayGate yet. Add it to this site’s domains in Vercel, point it there in your DNS, and wait a few minutes.`);
    box.innerHTML = !p.enabled
      ? `<div class="alert alert-ok">Online payments are switched off, so you collect payment yourself. Guests see your “How guests pay” instructions, and you record each payment on the booking.${p.ready ? ' Your PayGate details are saved, ready if you switch it on.' : ''}</div>`
      : p.ready && p.endpoint_ok && p.domain_ok
      ? `<div class="alert alert-ok">Online payments are on. Guests pay on <strong>${esc(p.domain)}</strong>, and ${p.providers} payment methods are available right now.</div>`
      : p.ready ? `<div class="alert alert-warn">Online payments are switched on, but something isn’t working yet:<ul style="margin:.4rem 0 0;padding-left:1.2rem">${lines.map(l => `<li>${l}</li>`).join('')}</ul></div>`
      : `<div class="alert alert-warn">Online payments are off${p.active === 'stripe' ? ' through PayGate (Stripe is being used instead)' : ''}. Still needed: ${p.missing.map(esc).join(', ')}.${p.endpoint_ok ? ` Your PayGate address is answering (${p.providers} payment methods available).` : ''}${lines.length ? ' ' + lines.join(' ') : ''}</div>`;
  }

  async function emailStatus() {
    const box = $('#emailStatus');
    if (!box) return;
    let e;
    try { e = await api('/email'); } catch (er) { box.innerHTML = `<div class="alert alert-error">${esc(er.message)}</div>`; return; }
    const when = ts => { const d = new Date(String(ts).replace(' ', 'T') + 'Z'); return isNaN(d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
    box.innerHTML = `
      ${e.enabled ? `<div class="alert alert-ok">Email is on. Guests receive messages from <strong>${esc(e.from)}</strong>.${e.reply_to ? ` When guests reply, it goes to <strong>${esc(e.reply_to)}</strong>.` : ''} Staff alerts go to <strong>${esc(e.staff_to || 'nobody yet')}</strong>.</div>
        ${!e.reply_to || !e.staff_to ? `<div class="alert alert-warn">${!e.reply_to ? 'Your business email (Business → Email) is still the placeholder, so guest replies have nowhere to go. ' : ''}${!e.staff_to ? 'Add a staff notification email above to receive alerts for new bookings, cancellations, inquiries and chats.' : ''}</div>` : ''}`
        : '<div class="alert alert-warn">Email is off. Add <code>RESEND_API_KEY</code> to the <code>.env</code> file and restart the server.</div>'}
      <div class="row" style="grid-template-columns:minmax(0,1fr) auto;align-items:end;margin-bottom:1.25rem">
        <div class="field" style="margin:0"><label>Send a test email to</label><input id="testTo" type="email" value="${esc(e.staff_to || e.user_email)}"></div>
        <button class="btn btn-dark" type="button" id="testBtn" ${e.enabled ? '' : 'disabled'}>Send test</button>
      </div>
      <h4 style="font-family:var(--font);font-size:.85rem;margin:0 0 .5rem">Recent emails</h4>
      ${e.log.length ? `<div class="table-wrap" style="box-shadow:none"><table class="tbl"><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th></tr></thead><tbody>
        ${e.log.map(l => `<tr><td class="small" style="white-space:nowrap">${when(l.created_at)}</td><td class="small">${esc(l.recipient)}</td><td class="small">${esc(l.subject)}</td>
          <td>${l.status === 'sent' ? pill('confirmed').replace('>confirmed<', '>sent<') : `<span class="status-pill st-cancelled" title="${esc(l.error || '')}">${esc(l.status)}</span>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="small muted">No emails sent yet.</p>'}`;
    $('#testBtn').onclick = async ev => {
      ev.currentTarget.disabled = true;
      try { await api('/email/test', { method: 'POST', body: { to: $('#testTo').value } }); toast('Test email sent — check your inbox'); emailStatus(); }
      catch (er) { toast(er.message, true); $('#testBtn').disabled = false; }
    };
  }

  // ---------------- live chat ----------------
  const CHAT = { active: false, id: null, lastId: 0, latest: null, unread: 0, list: [], refresh: null, away: false };
  const chatTime = ts => { const d = new Date(String(ts).replace(' ', 'T') + 'Z'); if (isNaN(d)) return ''; const today = new Date().toDateString() === d.toDateString(); return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
  const chatText = s => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>');
  const chatMsg = m => m.sender === 'system'
    ? `<div class="chat-msg system"><div class="bubble">${chatText(m.body)}</div></div>`
    : `<div class="chat-msg ${m.sender === 'guest' ? 'guest' : 'staff'}"><div class="bubble">${chatText(m.body)}</div><time>${m.sender === 'staff' ? 'You · ' : ''}${chatTime(m.created_at)}</time></div>`;
  function ding() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(), o = ctx.createOscillator(), g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination); o.frequency.value = 880; g.gain.setValueAtTime(.08, ctx.currentTime); g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + .35);
      o.start(); o.stop(ctx.currentTime + .36);
    } catch {}
  }
  const baseTitle = document.title;
  async function pulse() {
    try {
      const p = await api('/chats/pulse');
      CHAT.away = p.away;
      if (CHAT.latest !== null && p.latest > CHAT.latest && p.unread > CHAT.unread) {
        ding();
        if (!CHAT.active) toast('New live chat message — open Live Chat to reply');
      }
      CHAT.unread = p.unread; CHAT.latest = p.latest;
      counts.unread_chats = p.waiting; setCounts();
      document.title = p.unread ? `(${p.unread}) New chat · ${baseTitle}` : baseTitle;
      if (CHAT.active && CHAT.refresh) await CHAT.refresh();
      const pres = $('#presence');
      if (pres) { pres.classList.toggle('on', p.online); pres.querySelector('span').textContent = p.away ? 'Away' : 'Online for chat'; pres.querySelector('button').textContent = p.away ? 'Go online' : 'Set away'; }
    } catch {}
  }

  async function chatView() {
    $('#vActions').innerHTML = `<div class="presence ${CHAT.away ? '' : 'on'}" id="presence"><i></i><span>${CHAT.away ? 'Away' : 'Online for chat'}</span><button class="btn btn-ghost btn-sm" type="button">${CHAT.away ? 'Go online' : 'Set away'}</button></div>`;
    $('#presence button').onclick = async () => { try { const r = await api('/chats/presence', { method: 'POST', body: { away: !CHAT.away } }); CHAT.away = r.away; toast(r.away ? 'You are away — guests will be asked to leave a message.' : 'You are online for live chat.'); pulse(); } catch (e) { toast(e.message, true); } };
    $('#view').innerHTML = `<p class="small muted" style="margin:-.5rem 0 1rem">Guests see you as <strong>online</strong> while this back office is open (and you aren’t set to away). New messages play a sound and show a badge.</p>
      <div class="inbox" id="inboxEl"><div class="inbox-list" id="chatList"></div><div class="inbox-thread" id="chatThread"><div class="inbox-empty"><div><h3>No conversation selected</h3><p>Pick a chat on the left to read and reply.</p></div></div></div></div>`;
    const drawList = () => {
      $('#chatList').innerHTML = CHAT.list.length ? CHAT.list.map(c => `<button type="button" class="inbox-item ${c.id === CHAT.id ? 'active' : ''} ${c.unread_staff ? 'unread' : ''}" data-id="${c.id}">
          <div class="top"><strong>${esc(c.name)}</strong><time>${chatTime(c.updated_at)}</time></div>
          <p>${c.last_sender === 'staff' ? 'You: ' : ''}${esc(c.last_body || '')}</p>
          <div class="tags">${c.topic ? `<span class="tag">${esc(c.topic)}</span>` : ''}${c.callback ? '<span class="tag cb">Call back</span>' : ''}${c.status === 'closed' ? '<span class="tag">Resolved</span>' : ''}${c.unread_staff ? `<span class="tag cb">${c.unread_staff} new</span>` : ''}</div>
        </button>`).join('') : '<div class="inbox-empty"><div><h3>No chats yet</h3><p>Conversations from the website chat bubble appear here.</p></div></div>';
      $$('#chatList [data-id]').forEach(b => b.onclick = () => openThread(Number(b.dataset.id)));
    };
    const loadList = async () => { CHAT.list = await api('/chats'); drawList(); };

    async function openThread(id) {
      CHAT.id = id; CHAT.lastId = 0;
      $('#inboxEl').classList.add('has-thread');
      const c = await api(`/chats/${id}`);
      CHAT.lastId = c.messages.at(-1)?.id || 0;
      const transcript = c.messages.filter(m => m.sender !== 'system').map(m => `${m.sender === 'guest' ? c.name : 'STAYCAMPRV'}: ${m.body}`).join('\n');
      const mailto = `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent('Re: your chat with STAYCAMPRV LLC')}&body=${encodeURIComponent(`Hi ${c.name.split(' ')[0]},\n\n\n\n— Your conversation —\n${transcript}`)}`;
      $('#chatThread').innerHTML = `
        <div class="inbox-thread-head">
          <div><button type="button" class="back-link" id="chatBack">← All chats</button>
            <h3>${esc(c.name)} ${c.status === 'closed' ? pill('closed') : ''}</h3>
            <div class="meta"><a href="${mailto}">${esc(c.email)}</a>${c.phone ? ` · <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : ''}${c.topic ? ` · ${esc(c.topic)}` : ''}${c.callback ? ' · <strong style="color:var(--warn)">Call back requested</strong>' : ''}<br>Started ${fmtDate(c.created_at)} ${chatTime(c.created_at)}${c.page ? ` from <code>${esc(c.page)}</code>` : ''}</div></div>
          <div class="actions">
            <a class="btn btn-ghost btn-sm" href="${mailto}">Reply by email</a>
            <button class="btn btn-ghost btn-sm" id="chatStatus">${c.status === 'closed' ? 'Reopen' : 'Mark resolved'}</button>
            <button class="btn btn-danger btn-sm" id="chatDel">Delete</button>
          </div>
        </div>
        <div class="inbox-messages" id="chatMsgs">${c.messages.map(chatMsg).join('')}</div>
        <div class="inbox-reply">
          <div class="quick-replies">${['Thanks for reaching out! Let me check that for you.', 'Could you share your booking confirmation code?', `You can see live availability and book here: ${location.origin}/rentals`, 'I’ll give you a call in a few minutes.', 'Is there anything else I can help with?'].map(q => `<button type="button">${esc(q)}</button>`).join('')}</div>
          <form class="chat-compose" id="chatForm"><textarea rows="1" placeholder="Reply to ${esc(c.name.split(' ')[0])}…" title="Enter to send · Shift+Enter for a new line" aria-label="Reply"></textarea><button class="chat-send" type="submit" aria-label="Send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg></button></form>
        </div>`;
      const msgs = $('#chatMsgs'); msgs.scrollTop = msgs.scrollHeight;
      const form = $('#chatForm'), ta = $('textarea', form);
      const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
      ta.oninput = grow;
      ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } };
      $$('.quick-replies button').forEach(b => b.onclick = () => { ta.value = ta.value ? ta.value + ' ' + b.textContent : b.textContent; grow(); ta.focus(); });
      form.onsubmit = async e => {
        e.preventDefault();
        const text = ta.value.trim(); if (!text) return;
        ta.value = ''; grow();
        try { const m = await api(`/chats/${id}/messages`, { method: 'POST', body: { body: text } }); if (m.id > CHAT.lastId) { CHAT.lastId = m.id; msgs.insertAdjacentHTML('beforeend', chatMsg(m)); msgs.scrollTop = msgs.scrollHeight; } loadList(); }
        catch (er) { ta.value = text; toast(er.message, true); }
      };
      $('#chatBack').onclick = () => { CHAT.id = null; $('#inboxEl').classList.remove('has-thread'); drawList(); };
      $('#chatStatus').onclick = async () => { try { await api(`/chats/${id}`, { method: 'PATCH', body: { status: c.status === 'closed' ? 'open' : 'closed' } }); await loadList(); openThread(id); } catch (er) { toast(er.message, true); } };
      $('#chatDel').onclick = async () => { if (!confirm(`Delete the chat with ${c.name}? This can’t be undone.`)) return; try { await api(`/chats/${id}`, { method: 'DELETE' }); CHAT.id = null; $('#inboxEl').classList.remove('has-thread'); $('#chatThread').innerHTML = '<div class="inbox-empty"><div><h3>Chat deleted</h3></div></div>'; loadList(); } catch (er) { toast(er.message, true); } };
      drawList();
      ta.focus();
    }

    CHAT.refresh = async () => {
      if (!$('#chatList')) return;
      await loadList();
      if (CHAT.id && $('#chatMsgs')) {
        const c = await api(`/chats/${CHAT.id}?after=${CHAT.lastId}`);
        const msgs = $('#chatMsgs');
        if (c.messages.length && msgs) { msgs.insertAdjacentHTML('beforeend', c.messages.map(chatMsg).join('')); CHAT.lastId = c.messages.at(-1).id; msgs.scrollTop = msgs.scrollHeight; }
      }
    };
    await loadList();
    const first = CHAT.id && CHAT.list.find(c => c.id === CHAT.id) ? CHAT.id : (window.innerWidth > 900 ? CHAT.list.find(c => c.status !== 'closed')?.id : null);
    if (first) await openThread(first);
  }

  // ---------------- boot ----------------
  async function start() {
    try { SCHEMA = await api('/schema'); } catch { return; }
    shell();
    await refreshCounts();
    route();
    pulse();
    clearInterval(CHAT.timer);
    CHAT.timer = setInterval(pulse, 4000);
  }
  (async () => {
    try { USER = await api('/auth/me', { raw: true }); start(); }
    catch { showLogin(); }
  })();
})();
