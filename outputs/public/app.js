(function () {
  'use strict';

  var state = {
    ipos: [], quotes: [], quotePayload: null, ipoPayload: null,
    statusFilter: 'current', segmentFilter: 'all', calendarSegment: 'all', listedSegment: 'all',
    selected: null, range: '30', history: [], remoteHistory: false, loading: null,
    sourceSeenAt: null
  };
  var byKey = new Map();
  var pageNames = ['overview', 'ipos', 'gmp', 'calendar', 'listed', 'guide'];
  var indiaDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
  var indiaShort = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });
  var indiaMonth = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', month: 'short' });
  var indiaClock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
  var dateClock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

  function el(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }
  function safeUrl(value) {
    try { var url = new URL(value, location.origin); return /^https?:$/.test(url.protocol) ? url.href : ''; }
    catch (_) { return ''; }
  }
  function norm(value) {
    return String(value || '').toLowerCase().replace(/\b(private|limited|ltd|pvt|ipo|company|co)\b/g, ' ').replace(/[^a-z0-9]/g, '');
  }
  function keyFor(ipo) { return String(ipo.slug || ipo.symbol || ipo.id || norm(ipo.name || ipo.display_name)); }
  function number(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (value == null || value === '') return null;
    var match = String(value).replace(/,/g, '').match(/[-+]?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : null;
  }
  function first(ipo, fields) {
    for (var i = 0; i < fields.length; i++) {
      var candidate = ipo && ipo[fields[i]];
      if (candidate !== undefined && candidate !== null && candidate !== '') return candidate;
    }
    return null;
  }
  function dateValue(value) {
    if (!value || /tba|n\/a|unknown/i.test(String(value))) return null;
    var date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  function displayDate(value) {
    var date = dateValue(value);
    return date ? indiaDate.format(date) : (value ? String(value) : '—');
  }
  function shortDate(value) {
    var date = dateValue(value);
    return date ? indiaShort.format(date) : (value ? String(value) : '—');
  }
  function formatMoney(value) {
    var amount = number(value);
    return amount == null ? '—' : '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(amount);
  }
  function formatPercent(value, signed) {
    var amount = number(value);
    if (amount == null) return '—';
    return (signed && amount > 0 ? '+' : '') + amount.toFixed(2) + '%';
  }
  function formatIssueSize(ipo) {
    var raw = first(ipo, ['issue_size', 'issue_size_cr', 'issue_size_crore', 'issue_size_in_cr']);
    if (raw == null) return '—';
    if (typeof raw === 'string' && /\b(cr|crore|crores)\b/i.test(raw)) return raw.replace(/crores?/i, 'Cr');
    var amount = number(raw);
    if (amount == null) return String(raw);
    if (Math.abs(amount) >= 10000000) return '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(amount / 10000000) + ' Cr';
    return '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(amount) + ' Cr';
  }
  function priceBand(ipo) {
    var raw = first(ipo, ['price_band', 'price_range']);
    if (raw && String(raw).trim() && !/^[-—]+$/.test(String(raw).trim())) {
      var band = String(raw).replace(/\s+/g, ' ');
      return /₹/.test(band) ? band : '₹' + band;
    }
    var low = number(first(ipo, ['price_min', 'min_price']));
    var high = number(first(ipo, ['price_max', 'max_price']));
    if (low != null && high != null) return '₹' + low + ' – ₹' + high;
    var issue = number(first(ipo, ['issue_price', 'price']));
    return issue == null ? '—' : '₹' + issue;
  }
  function ipoName(ipo) { return first(ipo, ['display_name', 'name', 'company_name']) || 'IPO'; }
  function ipoStatus(ipo) {
    var status = String(first(ipo, ['status', 'stage']) || '').toLowerCase();
    if (ipo.is_listed === true || status.indexOf('list') >= 0) return 'listed';
    if (status.indexOf('open') >= 0 || status.indexOf('live') >= 0) return 'open';
    if (status.indexOf('upcoming') >= 0 || status.indexOf('coming') >= 0) return 'upcoming';
    if (status.indexOf('close') >= 0 || status.indexOf('allot') >= 0) return 'closed';
    var today = new Date();
    var open = dateValue(first(ipo, ['open_date', 'opening_date']));
    var close = dateValue(first(ipo, ['close_date', 'closing_date']));
    if (ipo.is_listed) return 'listed';
    if (open && open > today) return 'upcoming';
    if (open && close && open <= today && close >= today) return 'open';
    if (close && close < today) return 'closed';
    return 'upcoming';
  }
  function segment(ipo) {
    var text = [ipo.type, ipo.sub_type, ipo.segment, ipo.category, ipo.board].filter(Boolean).join(' ').toLowerCase();
    return /sme|small and medium|emerge|emerge platform/.test(text) ? 'SME' : 'Mainboard';
  }
  function statusLabel(status) { return status.charAt(0).toUpperCase() + status.slice(1); }
  function statusClass(ipo) { return ipoStatus(ipo); }
  function gmpFor(ipo) { return ipo && ipo._quote ? number(ipo._quote.price) : null; }
  function gmpPercentFor(ipo) { return ipo && ipo._quote ? number(ipo._quote.percentage) : null; }
  function quoteStatus(ipo) { return ipo ? statusLabel(ipoStatus(ipo)) : 'Quote only'; }
  function buttonForIpo(ipo) {
    var key = keyFor(ipo);
    return '<button type="button" data-open-key="' + esc(key) + '">' + esc(ipoName(ipo)) + '</button>';
  }
  function issueCell(ipo) {
    var name = ipoName(ipo);
    var initials = name.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).slice(0, 2).map(function (word) { return word[0] || ''; }).join('').toUpperCase();
    return '<div class="issue-name"><span class="company-avatar">' + esc(initials || 'IPO') + '</span><span class="company-main">' + buttonForIpo(ipo) + '<small>' + esc(ipo.sector || ipo.industry || 'IPO issue') + '</small></span></div>';
  }
  function gmpCell(ipo, percent) {
    var amount = gmpFor(ipo);
    var shown = amount == null ? '<span class="muted-value">Not reported</span>' : '<span class="gmp-value">' + esc(formatMoney(amount)) + '</span>';
    if (percent) {
      var reported = gmpPercentFor(ipo);
      shown = reported == null ? '<span class="muted-value">—</span>' : '<span class="gmp-percent ' + (reported < 0 ? 'negative' : '') + '">' + esc(formatPercent(reported, true)) + '</span>';
    }
    return shown;
  }
  function statusPill(ipo) {
    var status = ipoStatus(ipo);
    return '<span class="status-pill ' + status + '">' + statusLabel(status) + '</span>';
  }
  function issueValue(ipo, field) { return first(ipo, field); }
  function renderOverview() {
    var open = state.ipos.filter(function (ipo) { return ipoStatus(ipo) === 'open'; });
    var upcoming = state.ipos.filter(function (ipo) { return ipoStatus(ipo) === 'upcoming'; });
    var listed = state.ipos.filter(function (ipo) { return ipoStatus(ipo) === 'listed'; });
    var mainboard = state.ipos.filter(function (ipo) { return segment(ipo) === 'Mainboard'; }).length;
    var sme = state.ipos.length - mainboard;
    setText('openCount', open.length);
    setText('upcomingCount', upcoming.length);
    setText('quoteCount', state.quotes.length);
    setText('segmentCount', mainboard + ' / ' + sme);
    setText('todayLabel', dateClock.format(new Date()));
    setText('ipoUpdateLabel', whenChecked(state.ipoPayload && (state.ipoPayload.checked_at || state.ipoPayload.cached_at)));
    setText('gmpUpdateLabel', whenChecked(state.quotePayload && state.quotePayload.checked_at));
    setText('heroUpdated', state.ipos.length ? 'Connected feed status · ' + (state.quotes.length ? 'quotes available' : 'GMP quotes unavailable') : 'Waiting for feed updates');
    setText('heroStatus', state.ipos.length && state.quotes.length ? 'Feeds online' : state.ipos.length ? 'IPO feed online' : 'Feed issue');
    setDot(state.ipos.length ? 'live' : 'error');

    var current = open.concat(upcoming).sort(function (a, b) { return dateSort(first(a, ['open_date']), first(b, ['open_date'])); });
    var rows = current.slice(0, 7).map(function (ipo) {
      return '<tr><td>' + issueCell(ipo) + '</td><td><span class="segment-label">' + segment(ipo) + '</span></td><td>' + esc(shortDate(ipo.open_date)) + '</td><td class="money">' + esc(priceBand(ipo)) + '</td><td>' + gmpCell(ipo, false) + '</td></tr>';
    });
    setHtml('overviewRows', rows.length ? rows.join('') : emptyRow(5, 'No open or upcoming issues found in the current feed.'));
    setText('overviewListCount', current.length + ' open or upcoming issues in the feed');

    var recent = listed.filter(function (ipo) { return first(ipo, ['listing_date']) || number(first(ipo, ['listing_price'])); })
      .sort(function (a, b) { return dateSort(b.listing_date, a.listing_date); }).slice(0, 6);
    var listedRows = recent.map(function (ipo) {
      return '<tr><td>' + issueCell(ipo) + '</td><td>' + segment(ipo) + '</td><td>' + esc(shortDate(ipo.listing_date)) + '</td><td class="money">' + esc(formatMoney(first(ipo, ['issue_price', 'price_max']))) + '</td><td class="money">' + esc(formatMoney(ipo.listing_price)) + '</td><td>' + percentCell(ipo.listing_gain_percent) + '</td><td class="money">' + esc(formatMoney(ipo.cmp)) + '</td></tr>';
    });
    setHtml('recentListingRows', listedRows.length ? listedRows.join('') : emptyRow(7, 'Listing performance is not available in the current feed.'));
    renderMilestones();
    renderQuoteCards();
  }
  function renderQuoteCards() {
    var quotes = state.quotes.slice().sort(function (a, b) { return Math.abs(number(b.percentage) || 0) - Math.abs(number(a.percentage) || 0); }).slice(0, 4);
    if (!quotes.length) { setHtml('quoteCards', '<div class="panel" style="padding:20px;color:#849198;font-size:11px">No current GMP quotes were returned by the source. Refresh later to check for an update.</div>'); return; }
    setHtml('quoteCards', quotes.map(function (quote) {
      var ipo = quote._ipo;
      return '<article class="quote-card" ' + (ipo ? 'data-open-key="' + esc(keyFor(ipo)) + '"' : '') + '><div class="quote-card-top"><b class="quote-company">' + esc(quote.name) + '</b><span class="quote-status ' + (ipo ? statusClass(ipo) : '') + '">' + esc(quoteStatus(ipo)) + '</span></div><div class="quote-amount"><strong>' + esc(formatMoney(quote.price)) + '</strong><span>GMP</span></div><div class="quote-meta"><span>Reported quote</span><b>' + esc(formatPercent(quote.percentage, true)) + '</b></div></article>';
    }).join(''));
  }
  function renderMilestones() {
    var today = new Date();
    var all = [];
    state.ipos.forEach(function (ipo) {
      var status = ipoStatus(ipo);
      [['Open', 'open_date'], ['Close', 'close_date'], ['Allotment', 'allotment_date'], ['Listing', 'listing_date']].forEach(function (item) {
        if (status === 'listed' || (status === 'closed' && item[0] !== 'Listing')) return;
        var date = dateValue(ipo[item[1]]);
        if (date && date >= new Date(today.getFullYear(), today.getMonth(), today.getDate())) all.push({ ipo: ipo, kind: item[0], date: date });
      });
    });
    all.sort(function (a, b) { return a.date - b.date; });
    var next = all.slice(0, 6);
    setText('milestonePeriod', next.length ? next.length + ' next' : 'No dates');
    setHtml('milestoneList', next.length ? next.map(function (entry) {
      return '<div class="milestone-item"><div class="milestone-date"><b>' + entry.date.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit' }) + '</b><span>' + esc(indiaMonth.format(entry.date)) + '</span></div><div class="milestone-copy"><b>' + esc(ipoName(entry.ipo)) + '</b><span>' + esc(segment(entry.ipo)) + ' · ' + esc(statusLabel(ipoStatus(entry.ipo))) + '</span></div><span class="milestone-kind">' + entry.kind + '</span></div>';
    }).join('') : '<div class="empty-cell">No upcoming milestones are available in the feed.</div>');
  }
  function renderDirectory() {
    var search = (el('ipoSearch') && el('ipoSearch').value || '').trim().toLowerCase();
    var list = state.ipos.filter(function (ipo) {
      var status = ipoStatus(ipo);
      var matchesStatus = state.statusFilter === 'all' || (state.statusFilter === 'current' ? status === 'open' || status === 'upcoming' : status === state.statusFilter);
      var matchesSegment = state.segmentFilter === 'all' || (state.segmentFilter === 'sme' ? segment(ipo) === 'SME' : segment(ipo) === 'Mainboard');
      var searchText = [ipoName(ipo), ipo.sector, ipo.industry, ipo.type, ipo.sub_type].join(' ').toLowerCase();
      return matchesStatus && matchesSegment && (!search || searchText.indexOf(search) >= 0);
    });
    list.sort(function (a, b) { return dateSort(first(a, ['open_date']), first(b, ['open_date'])); });
    setText('ipoResultCount', list.length + ' issue' + (list.length === 1 ? '' : 's'));
    setText('ipoPageUpdated', 'IPO feed checked ' + whenChecked(state.ipoPayload && (state.ipoPayload.checked_at || state.ipoPayload.cached_at)));
    var rows = list.map(function (ipo) {
      return '<tr><td>' + issueCell(ipo) + '</td><td><span class="segment-label">' + segment(ipo) + '</span></td><td>' + esc(displayDate(ipo.open_date)) + '</td><td class="money">' + esc(priceBand(ipo)) + '</td><td>' + esc(formatIssueSize(ipo)) + '</td><td>' + esc(formatSubscription(first(ipo, ['subscription_total', 'subscription', 'subscription_multiple']))) + '</td><td>' + gmpCell(ipo, false) + '</td><td>' + gmpCell(ipo, true) + '</td><td>' + statusPill(ipo) + '</td></tr>';
    });
    setHtml('ipoRows', rows.length ? rows.join('') : emptyRow(9, search ? 'No IPOs match your search and filters.' : 'No IPOs are available for this filter.'));
  }
  function renderGmp() {
    setText('gmpSourceCount', state.quotes.length + ' source quote' + (state.quotes.length === 1 ? '' : 's'));
    setText('gmpPageUpdated', 'Source checked ' + whenChecked(state.quotePayload && state.quotePayload.checked_at));
    var rows = state.quotes.slice().map(function (quote) {
      var ipo = quote._ipo;
      return '<tr><td>' + (ipo ? issueCell(ipo) : '<div class="issue-name"><span class="company-avatar">' + esc(String(quote.name || 'IPO').slice(0, 2).toUpperCase()) + '</span><span class="company-main"><b>' + esc(quote.name) + '</b><small>Listed on GMP source</small></span></div>') + '</td><td>' + esc(ipo ? segment(ipo) : '—') + '</td><td class="money">' + esc(ipo ? priceBand(ipo) : '—') + '</td><td><span class="gmp-value">' + esc(formatMoney(quote.price)) + '</span></td><td>' + (number(quote.percentage) == null ? '<span class="muted-value">Not reported</span>' : '<span class="gmp-percent ' + (number(quote.percentage) < 0 ? 'negative' : '') + '">' + esc(formatPercent(quote.percentage, true)) + '</span>') + '</td><td>' + (ipo ? statusPill(ipo) : '<span class="muted-value">Not in IPO feed</span>') + '</td><td>' + esc(whenChecked(state.quotePayload && state.quotePayload.checked_at)) + '</td><td>' + (ipo ? '<button class="subtle-link" data-open-key="' + esc(keyFor(ipo)) + '" type="button">Details →</button>' : '') + '</td></tr>';
    });
    setHtml('gmpRows', rows.length ? rows.join('') : emptyRow(8, 'No GMP quotes are currently available from the public source.'));
  }
  function renderCalendar() {
    var open = state.ipos.filter(function (ipo) { return ipoStatus(ipo) === 'open'; }).sort(function (a, b) { return dateSort(a.close_date, b.close_date); });
    var upcoming = state.ipos.filter(function (ipo) { return ipoStatus(ipo) === 'upcoming'; }).sort(function (a, b) { return dateSort(a.open_date, b.open_date); });
    setText('calendarOpenCount', open.length);
    setText('calendarUpcomingCount', upcoming.length);
    setHtml('openCalendar', calendarCards(open, 'Applications are not open for any issues in the current feed.'));
    setHtml('upcomingCalendar', calendarCards(upcoming, 'No future opening dates are available in the current feed.'));
    var rows = state.ipos.filter(function (ipo) { return state.calendarSegment === 'all' || (state.calendarSegment === 'sme' ? segment(ipo) === 'SME' : segment(ipo) === 'Mainboard'); })
      .filter(function (ipo) { return ipoStatus(ipo) === 'open' || ipoStatus(ipo) === 'upcoming' || ipoStatus(ipo) === 'closed'; })
      .sort(function (a, b) { return dateSort(a.open_date, b.open_date); });
    setHtml('calendarRows', rows.length ? rows.map(function (ipo) {
      return '<tr><td>' + issueCell(ipo) + '</td><td>' + segment(ipo) + '</td><td>' + esc(shortDate(ipo.open_date)) + '</td><td>' + esc(shortDate(ipo.close_date)) + '</td><td>' + esc(shortDate(ipo.allotment_date)) + '</td><td>' + esc(shortDate(ipo.listing_date)) + '</td><td>' + gmpCell(ipo, false) + '</td></tr>';
    }).join('') : emptyRow(7, 'No milestone dates are available for this segment.'));
  }
  function calendarCards(list, empty) {
    if (!list.length) return '<div class="empty-cell">' + esc(empty) + '</div>';
    return list.slice(0, 8).map(function (ipo) {
      var date = ipoStatus(ipo) === 'open' ? ipo.close_date : ipo.open_date;
      var label = ipoStatus(ipo) === 'open' ? 'Closes' : 'Opens';
      return '<div class="calendar-card"><div class="calendar-date"><b>' + esc(shortDate(date).split(' ')[0] || '—') + '</b><span>' + esc(shortDate(date).split(' ').slice(1).join(' ') || '') + '</span></div><div class="calendar-card-main">' + buttonForIpo(ipo) + '<span>' + esc(segment(ipo)) + ' · ' + esc(priceBand(ipo)) + '</span></div><div class="calendar-card-side"><b>' + esc(formatMoney(gmpFor(ipo))) + '</b><span>' + label + '</span></div></div>';
    }).join('');
  }
  function renderListed() {
    var listed = state.ipos.filter(function (ipo) { return ipoStatus(ipo) === 'listed'; });
    setText('listedCount', listed.length);
    setText('listingGainCount', listed.filter(function (ipo) { return number(ipo.listing_gain_percent) != null; }).length);
    setText('currentPriceCount', listed.filter(function (ipo) { return number(ipo.cmp) != null; }).length);
    setText('listedPageUpdated', 'IPO feed checked ' + whenChecked(state.ipoPayload && (state.ipoPayload.checked_at || state.ipoPayload.cached_at)));
    listed = listed.filter(function (ipo) { return state.listedSegment === 'all' || (state.listedSegment === 'sme' ? segment(ipo) === 'SME' : segment(ipo) === 'Mainboard'); })
      .sort(function (a, b) { return dateSort(b.listing_date, a.listing_date); });
    var rows = listed.map(function (ipo) {
      return '<tr><td>' + issueCell(ipo) + '</td><td>' + segment(ipo) + '</td><td>' + esc(displayDate(ipo.listing_date)) + '</td><td class="money">' + esc(formatMoney(first(ipo, ['issue_price', 'price_max']))) + '</td><td class="money">' + esc(formatMoney(ipo.listing_price)) + '</td><td>' + percentCell(ipo.listing_gain_percent) + '</td><td class="money">' + esc(formatMoney(ipo.cmp)) + '</td><td>' + percentCell(ipo.current_gain_percent) + '</td></tr>';
    });
    setHtml('listedRows', rows.length ? rows.join('') : emptyRow(8, 'No listed issue records match this segment.'));
  }
  function percentCell(value) {
    var amount = number(value);
    if (amount == null) return '<span class="muted-value">—</span>';
    return '<span class="gmp-percent ' + (amount < 0 ? 'negative' : '') + '">' + esc(formatPercent(amount, true)) + '</span>';
  }
  function formatSubscription(value) {
    var amount = number(value);
    if (amount == null) return value == null ? '—' : String(value);
    return amount.toFixed(2).replace(/\.00$/, '') + '×';
  }
  function emptyRow(colspan, message) { return '<tr><td colspan="' + colspan + '" class="empty-cell">' + esc(message) + '</td></tr>'; }
  function dateSort(a, b) {
    var left = dateValue(a), right = dateValue(b);
    if (!left && !right) return 0;
    if (!left) return 1;
    if (!right) return -1;
    return left - right;
  }
  function setText(id, value) { var node = el(id); if (node) node.textContent = value == null ? '' : String(value); }
  function setHtml(id, value) { var node = el(id); if (node) node.innerHTML = value; }
  function whenChecked(value) {
    if (!value) return 'just now';
    var date = dateValue(value);
    return date ? indiaClock.format(date) : 'just now';
  }
  function setDot(status) {
    var dot = el('feedDot');
    if (dot) dot.className = 'feed-dot ' + status;
    var text = el('feedText');
    if (text) text.textContent = status === 'live' ? 'Feed connected' : status === 'error' ? 'Feed unavailable' : 'Updating';
  }
  function rebuildMap() {
    byKey.clear();
    state.ipos.forEach(function (ipo) { byKey.set(keyFor(ipo), ipo); });
    state.quotes.forEach(function (quote) {
      var quoteName = norm(quote.name);
      var match = state.ipos.find(function (ipo) {
        var ipoN = norm(ipoName(ipo));
        return ipoN === quoteName || (ipoN.length > 7 && quoteName.length > 7 && (ipoN.indexOf(quoteName) >= 0 || quoteName.indexOf(ipoN) >= 0));
      });
      if (match) {
        match._quote = quote;
        quote._ipo = match;
        byKey.set(keyFor(match), match);
      }
    });
  }
  function recordLocalQuotes() {
    try {
      var key = 'ipo-lens-gmp-observations-v1';
      var records = JSON.parse(localStorage.getItem(key) || '{}');
      var now = Date.now();
      state.quotes.forEach(function (quote) {
        var symbol = String(quote.symbol || norm(quote.name));
        var points = Array.isArray(records[symbol]) ? records[symbol] : [];
        var last = points[points.length - 1];
        if (!last || now - Date.parse(last.timestamp) >= 14 * 60 * 1000 || Number(last.price) !== Number(quote.price)) {
          points.push({ timestamp: new Date(now).toISOString(), price: number(quote.price) });
        }
        records[symbol] = points.filter(function (point) { return Date.now() - Date.parse(point.timestamp) < 180 * 24 * 60 * 60 * 1000; }).slice(-1000);
      });
      localStorage.setItem(key, JSON.stringify(records));
    } catch (_) { /* Local observation history is optional. */ }
  }
  function readLocalHistory(ipo) {
    try {
      var records = JSON.parse(localStorage.getItem('ipo-lens-gmp-observations-v1') || '{}');
      var quote = ipo._quote;
      var key = String((quote && quote.symbol) || norm(ipoName(ipo)));
      return Array.isArray(records[key]) ? records[key] : [];
    } catch (_) { return []; }
  }
  async function refreshData() {
    if (state.loading) return state.loading;
    var buttons = [el('headerRefresh'), el('directoryRefresh'), el('gmpRefresh')].filter(Boolean);
    buttons.forEach(function (button) { button.disabled = true; button.classList.add('is-loading'); });
    setDot('');
    state.loading = Promise.allSettled([
      fetch('/api/ipos', { cache: 'no-store' }).then(readJson),
      fetch('/api/gmp-quotes', { cache: 'no-store' }).then(readJson)
    ]).then(function (results) {
      var ipoResult = results[0], quoteResult = results[1];
      if (ipoResult.status === 'fulfilled' && Array.isArray(ipoResult.value.data)) {
        state.ipoPayload = ipoResult.value;
        state.ipos = ipoResult.value.data;
      }
      if (quoteResult.status === 'fulfilled' && Array.isArray(quoteResult.value.data)) {
        state.quotePayload = quoteResult.value;
        state.quotes = quoteResult.value.data;
      }
      rebuildMap();
      recordLocalQuotes();
      renderAll();
      var hasSomeData = state.ipos.length || state.quotes.length;
      if (hasSomeData) setDot('live');
      else setDot('error');
      if (ipoResult.status === 'rejected' && quoteResult.status === 'rejected') {
        setText('heroUpdated', 'Live feeds could not be reached. Try refresh again.');
      } else if (ipoResult.status === 'rejected') {
        setText('heroUpdated', 'IPO feed unavailable. GMP source may still be available.');
      } else if (quoteResult.status === 'rejected') {
        setText('heroUpdated', 'GMP feed unavailable. IPO details are still available.');
      }
      return hasSomeData;
    }).catch(function () {
      setDot('error');
      setText('heroStatus', 'Feed unavailable');
      setText('heroUpdated', 'Could not load live data. Try refresh again.');
      return false;
    }).finally(function () {
      buttons.forEach(function (button) { button.disabled = false; button.classList.remove('is-loading'); });
      state.loading = null;
    });
    return state.loading;
  }
  async function readJson(response) {
    var payload = await response.json();
    if (!response.ok || payload.error || payload.success === false) throw new Error(payload.error || 'Feed response failed');
    return payload;
  }
  function renderAll() {
    renderOverview();
    renderDirectory();
    renderGmp();
    renderCalendar();
    renderListed();
  }
  function changePage(name) {
    if (pageNames.indexOf(name) < 0) name = 'overview';
    document.querySelectorAll('.page').forEach(function (page) { page.classList.toggle('active', page.id === 'page-' + name); });
    document.querySelectorAll('.nav-link').forEach(function (button) { button.classList.toggle('active', button.dataset.page === name); });
    var nav = document.querySelector('.main-nav');
    if (nav) nav.classList.remove('open');
    var menu = el('menuToggle');
    if (menu) menu.setAttribute('aria-expanded', 'false');
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function field(label, value) {
    return '<div class="detail-field"><span>' + esc(label) + '</span><b>' + esc(value == null || value === '' ? 'Not reported' : value) + '</b></div>';
  }
  function openDetails(ipo) {
    if (!ipo) return;
    state.selected = ipo;
    state.history = readLocalHistory(ipo).slice();
    state.remoteHistory = false;
    setText('detailName', ipoName(ipo));
    setHtml('detailTags', '<span>' + esc(segment(ipo)) + '</span><span class="status-pill ' + statusClass(ipo) + '">' + esc(statusLabel(ipoStatus(ipo))) + '</span>' + (ipo.sector ? '<span>' + esc(ipo.sector) + '</span>' : ''));
    var gmp = gmpFor(ipo), gmpPercent = gmpPercentFor(ipo);
    setText('detailGmp', gmp == null ? 'Not reported' : formatMoney(gmp));
    setText('detailGmpPercent', formatPercent(gmpPercent, true));
    setText('detailGmpTime', gmp == null ? 'No quote reported for this issue' : 'From the connected public quote source');
    var gmpLink = el('detailGmpSource');
    if (gmpLink) gmpLink.href = safeUrl((ipo._quote && ipo._quote.source_url) || 'https://greymarketipo.com/ipo-gmp-today');
    var source = safeUrl(ipo.web_url || ipo.source_url || ipo.url || '');
    if (source) {
      try { if (/\bipoguru\.in$/i.test(new URL(source).hostname)) source = ''; } catch (_) { source = ''; }
    }
    var sourceLink = el('detailSource');
    if (sourceLink) {
      sourceLink.hidden = !source;
      if (source) {
        sourceLink.href = source;
        sourceLink.textContent = 'Open issue details ↗';
      }
    }
    setHtml('detailOverview', [
      field('IPO segment', segment(ipo)), field('Sector', ipo.sector || ipo.industry), field('Current status', statusLabel(ipoStatus(ipo))),
      field('Price band', priceBand(ipo)), field('Issue size', formatIssueSize(ipo)), field('Total subscription', formatSubscription(first(ipo, ['subscription_total', 'subscription', 'subscription_multiple'])))
    ].join(''));
    setHtml('detailTimeline', [
      ['Issue opens', ipo.open_date], ['Issue closes', ipo.close_date], ['Allotment', ipo.allotment_date], ['Listing', ipo.listing_date]
    ].map(function (pair) { return '<div class="timeline-item"><span>' + esc(pair[0]) + '</span><b>' + esc(displayDate(pair[1])) + '</b></div>'; }).join(''));
    setHtml('detailTerms', [
      field('Price band', priceBand(ipo)), field('Issue price', formatMoney(first(ipo, ['issue_price', 'price_max']))),
      field('Issue size', formatIssueSize(ipo)), field('Lot size', first(ipo, ['lot_size', 'minimum_lot_size'])),
      field('Minimum investment', formatMoney(first(ipo, ['min_investment', 'minimum_investment']))), field('Issue category', ipo.sub_type || ipo.type)
    ].join(''));
    var subscription = number(first(ipo, ['subscription_total', 'subscription', 'subscription_multiple']));
    setHtml('subscriptionFeature', subscription == null ? '<div class="chart-empty">Subscription information is not available in the current feed.</div>' : '<div class="subscription-label">Total reported subscription</div><div class="subscription-big">' + esc(subscription.toFixed(2).replace(/\.00$/, '')) + '<small>×</small></div><div class="subscription-track"><i style="width:' + Math.min(100, Math.max(4, Math.log10(subscription + 1) * 30)) + '%"></i></div><div class="subscription-scale"><span>Source reported</span><span>Category breakdown may vary</span></div>');
    var valuation = [];
    [['P/E', ['pe_ratio', 'pe', 'p_e']], ['EPS', ['eps', 'earnings_per_share']], ['ROE', ['roe']], ['ROCE', ['roce']], ['Book value', ['book_value']], ['Face value', ['face_value']]].forEach(function (pair) {
      var value = first(ipo, pair[1]); if (value != null) valuation.push(field(pair[0], value));
    });
    setHtml('detailValuation', valuation.length ? valuation.join('') : '<div class="chart-empty" style="grid-column:1/-1">No company valuation metrics are included in the connected IPO feed for this issue.</div>');
    var risk = first(ipo, ['risk_factors', 'risks', 'risk_notes']);
    setText('riskText', risk ? (Array.isArray(risk) ? risk.join(' · ') : risk) : 'Company-specific risk factors are not included in the connected data feed. Review the risk section in the official offer document before investing.');
    document.querySelectorAll('[data-detail-tab]').forEach(function (button) { button.classList.toggle('active', button.dataset.detailTab === 'overview'); });
    document.querySelectorAll('[data-detail-panel]').forEach(function (panel) { panel.classList.toggle('active', panel.dataset.detailPanel === 'overview'); });
    var dialog = el('ipoDetails');
    if (dialog && !dialog.open) dialog.showModal();
    drawChart();
    loadRemoteHistory(ipo);
  }
  async function loadRemoteHistory(ipo) {
    if (!ipo || !state.selected || keyFor(state.selected) !== keyFor(ipo)) return;
    var status = ipoStatus(ipo);
    if (status !== 'open' && status !== 'upcoming') { drawChart(); return; }
    var identifier = encodeURIComponent(ipo.slug || ipo.symbol || ipo.id || norm(ipoName(ipo)));
    var query = new URLSearchParams({ name: ipoName(ipo), status: status });
    try {
      var response = await fetch('/api/gmp-history/' + identifier + '?' + query.toString(), { cache: 'no-store' });
      if (!response.ok) throw new Error('No remote history');
      var payload = await response.json();
      if (!Array.isArray(payload.data) || !payload.data.length) throw new Error('Empty history');
      var combined = state.history.concat(payload.data).filter(function (point) { return number(point.price) != null && dateValue(point.timestamp); });
      var byTime = new Map();
      combined.forEach(function (point) { byTime.set(new Date(point.timestamp).toISOString().slice(0, 10), { timestamp: point.timestamp, price: number(point.price) }); });
      state.history = Array.from(byTime.values()).sort(function (a, b) { return Date.parse(a.timestamp) - Date.parse(b.timestamp); });
      state.remoteHistory = true;
      drawChart();
    } catch (_) { drawChart(); }
  }
  function drawChart() {
    var target = el('gmpChart');
    if (!target || !state.selected) return;
    var points = state.history.slice().sort(function (a, b) { return Date.parse(a.timestamp) - Date.parse(b.timestamp); });
    if (state.range !== 'all') {
      var cutoff = Date.now() - Number(state.range) * 24 * 60 * 60 * 1000;
      points = points.filter(function (point) { return Date.parse(point.timestamp) >= cutoff; });
    }
    setText('chartCaption', state.remoteHistory ? 'Provider history with browser-observed updates where available.' : points.length > 1 ? 'Observed GMP quotes saved by this browser over time.' : points.length === 1 ? 'One GMP observation is available so far; new points appear as the source updates.' : 'No GMP history is available for this issue yet.');
    if (!points.length) { target.innerHTML = '<div class="chart-empty">No GMP observations for this time range.<br>When the source reports a quote, this chart can begin recording it.</div>'; return; }
    var W = 720, H = 220, left = 52, right = 18, top = 17, bottom = 34;
    var values = points.map(function (point) { return number(point.price); });
    var min = Math.min.apply(Math, values), max = Math.max.apply(Math, values);
    if (min === max) { min -= 5; max += 5; } else { var spread = max - min; min -= spread * .13; max += spread * .13; }
    var plotW = W - left - right, plotH = H - top - bottom;
    var coords = points.map(function (point, index) {
      return { x: points.length === 1 ? left + plotW / 2 : left + (index / (points.length - 1)) * plotW, y: top + (max - number(point.price)) / (max - min) * plotH, point: point };
    });
    var grid = '';
    for (var tick = 0; tick < 4; tick++) {
      var y = top + (plotH / 3) * tick, value = max - ((max - min) / 3) * tick;
      grid += '<line x1="' + left + '" y1="' + y + '" x2="' + (W - right) + '" y2="' + y + '" stroke="#e9efeb" stroke-width="1"/><text x="' + (left - 9) + '" y="' + (y + 3) + '" text-anchor="end" fill="#83928b" font-size="9">₹' + value.toFixed(0) + '</text>';
    }
    var line = coords.length > 1 ? '<polyline fill="none" stroke="#168261" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="' + coords.map(function (point) { return point.x.toFixed(1) + ',' + point.y.toFixed(1); }).join(' ') + '"/>' : '';
    var dots = coords.map(function (point, index) { return '<circle cx="' + point.x.toFixed(1) + '" cy="' + point.y.toFixed(1) + '" r="' + (coords.length === 1 ? 5 : 3.5) + '" fill="#168261" stroke="#fff" stroke-width="2"><title>' + esc(displayDate(point.point.timestamp)) + ': ' + esc(formatMoney(point.point.price)) + '</title></circle>'; }).join('');
    var labels = '';
    [0, Math.floor((points.length - 1) / 2), points.length - 1].forEach(function (index, order) {
      if (order > 0 && index === 0) return;
      if (order === 2 && index === Math.floor((points.length - 1) / 2)) return;
      var x = points.length === 1 ? left + plotW / 2 : left + (index / (points.length - 1)) * plotW;
      labels += '<text x="' + x + '" y="' + (H - 8) + '" text-anchor="' + (index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle') + '" fill="#83928b" font-size="9">' + esc(shortDate(points[index].timestamp)) + '</text>';
    });
    target.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Reported GMP over time">' + grid + line + dots + labels + '</svg>';
  }
  function initEvents() {
    document.addEventListener('click', function (event) {
      var pageButton = event.target.closest('[data-page]');
      if (pageButton) { changePage(pageButton.dataset.page); return; }
      var openButton = event.target.closest('[data-open-key]');
      if (openButton) { openDetails(byKey.get(openButton.dataset.openKey)); return; }
      var statusButton = event.target.closest('[data-status-filter]');
      if (statusButton) {
        state.statusFilter = statusButton.dataset.statusFilter;
        document.querySelectorAll('[data-status-filter]').forEach(function (button) { button.classList.toggle('active', button === statusButton); });
        renderDirectory(); return;
      }
      var segmentButton = event.target.closest('[data-segment-filter]');
      if (segmentButton) {
        state.segmentFilter = segmentButton.dataset.segmentFilter;
        document.querySelectorAll('[data-segment-filter]').forEach(function (button) { button.classList.toggle('active', button === segmentButton); });
        renderDirectory(); return;
      }
      var calButton = event.target.closest('[data-calendar-segment]');
      if (calButton) {
        state.calendarSegment = calButton.dataset.calendarSegment;
        document.querySelectorAll('[data-calendar-segment]').forEach(function (button) { button.classList.toggle('active', button === calButton); });
        renderCalendar(); return;
      }
      var listedButton = event.target.closest('[data-listed-segment]');
      if (listedButton) {
        state.listedSegment = listedButton.dataset.listedSegment;
        document.querySelectorAll('[data-listed-segment]').forEach(function (button) { button.classList.toggle('active', button === listedButton); });
        renderListed(); return;
      }
      var tab = event.target.closest('[data-detail-tab]');
      if (tab) {
        document.querySelectorAll('[data-detail-tab]').forEach(function (button) { button.classList.toggle('active', button === tab); });
        document.querySelectorAll('[data-detail-panel]').forEach(function (panel) { panel.classList.toggle('active', panel.dataset.detailPanel === tab.dataset.detailTab); });
        return;
      }
      var range = event.target.closest('[data-range]');
      if (range) {
        state.range = range.dataset.range;
        document.querySelectorAll('[data-range]').forEach(function (button) { button.classList.toggle('active', button === range); });
        drawChart(); return;
      }
      if (event.target.closest('#headerRefresh, #directoryRefresh, #gmpRefresh')) refreshData();
      if (event.target.closest('#closeDetails')) el('ipoDetails').close();
      if (event.target.closest('#menuToggle')) {
        var nav = document.querySelector('.main-nav'); var menu = el('menuToggle');
        nav.classList.toggle('open'); menu.setAttribute('aria-expanded', nav.classList.contains('open') ? 'true' : 'false');
      }
      if (event.target.closest('#focusSearch')) { changePage('ipos'); setTimeout(function () { if (el('ipoSearch')) el('ipoSearch').focus(); }, 10); }
    });
    if (el('ipoSearch')) el('ipoSearch').addEventListener('input', renderDirectory);
    window.addEventListener('hashchange', function () { changePage(location.hash.slice(1) || 'overview'); });
    document.querySelectorAll('th').forEach(function (th) { th.setAttribute('scope', 'col'); });
  }
  initEvents();
  changePage(location.hash.slice(1) || 'overview');
  refreshData();
  window.setInterval(refreshData, 15 * 60 * 1000);
}());
