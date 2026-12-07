// Token Radar dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, filters, a per-protocol detail view and the methodology. No network, no fetch:
// every figure on the page comes from data.js. Extra fields the model may add (category multiple,
// calibration table, per-row farm steps, watchlist flags) are used when present and ignored when not.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var board = document.getElementById('board');
  if (!DATA || !Array.isArray(DATA.rows)) {
    if (board) board.textContent = 'No radar data loaded. data.js was not found or window.RADAR is missing.';
    return;
  }

  // Model constants, with the radar-2 values as fallback so the page still scores if a field is absent.
  var M = {};
  var FALLBACK = { base_multiple: 0.25, growth_weight: 0.6, growth_floor: -60, growth_cap: 120,
    growth_decline_weight: 0.4, young_growth_weight: 0.35, young_growth_days: 365,
    growth_mult_floor: 0.3, growth_mult_cap: 2.2,
    maturity_floor: 0.75, maturity_range: 0.5, maturity_days: 1460, unknown_age_days: 730,
    chain_bonus_per_chain: 0.02, chain_bonus_cap: 0.1 };
  Object.keys(FALLBACK).forEach(function (k) {
    var v = DATA.model && DATA.model[k];
    M[k] = typeof v === 'number' && isFinite(v) ? v : FALLBACK[k];
  });
  var FLOOR = typeof DATA.floor_usd === 'number' ? DATA.floor_usd : 0;
  var ROWS = DATA.rows;
  var LIVE = Array.isArray(DATA.live) ? DATA.live : [];

  var state = { q: '', cat: 'all', chain: 'all', scope: 'all', sort: 'implied', dir: -1, selected: null };

  /* ---------- formatting ---------- */
  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtNum(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return Number(n).toFixed(digits === undefined ? 4 : digits);
  }

  /* ---------- model: recompute a row from the snapshot figures ----------
     Mirrors lib/model.ts exactly: base = TVL x category multiple (the calibrated
     multiple IS the base multiple, never multiplied twice); growth with the
     young-momentum term and the decline penalty, clamped; maturity; chain breadth. */
  function growthMultOf(row) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var clamped = Math.min(M.growth_cap, Math.max(M.growth_floor, g));
    var scaled = clamped / 100;
    var mult = 1 + scaled * M.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? null : row.age_days;
    if (clamped > 0 && age !== null && age < M.young_growth_days) {
      mult += scaled * M.young_growth_weight * (1 - age / M.young_growth_days);
    }
    if (clamped < 0) mult -= Math.abs(scaled) * M.growth_decline_weight;
    mult = Math.min(M.growth_mult_cap, Math.max(M.growth_mult_floor, mult));
    return { pct: clamped, mult: mult };
  }
  function maturityMultOf(row) {
    var age = row.age_days === null || row.age_days === undefined ? M.unknown_age_days : row.age_days;
    return M.maturity_floor + (Math.min(Math.max(age, 0), M.maturity_days) / M.maturity_days) * M.maturity_range;
  }
  function chainMultOf(row) {
    var n = Array.isArray(row.chains) ? row.chains.length : 0;
    return 1 + Math.min(Math.max(0, n - 1) * M.chain_bonus_per_chain, M.chain_bonus_cap);
  }
  function baseMultipleOf(row) {
    var cat = categoryMultiple(row);
    return typeof cat === 'number' ? cat : M.base_multiple;
  }
  function impliedOf(row) {
    var base = row.tvl_usd * baseMultipleOf(row);
    return Math.max(1, Math.round(base * growthMultOf(row).mult * maturityMultOf(row) * chainMultOf(row)));
  }
  // One recompute, the same formula the board was built with: it must match the stored value.
  function reconcile(row) {
    var value = impliedOf(row);
    return { value: value, mismatch: value !== row.implied_value_usd };
  }
  function multOf(row, key) {
    if (typeof row[key] === 'number') return row[key];
    if (row.model && typeof row.model[key] === 'number') return row.model[key];
    return null;
  }
  // Optional extra: a per-row category multiple the model agent may attach. The calibration
  // table (if supplied) is context only — it documents how the base multiple was chosen, it is
  // never multiplied into a row, or the recompute would stop matching the board.
  function categoryMultiple(row) {
    if (typeof row.category_multiple === 'number') return row.category_multiple;
    if (row.model && typeof row.model.category_multiple === 'number') return row.model.category_multiple;
    return null;
  }
  function calibrationTable() {
    var c = DATA.calibration || (DATA.model && (DATA.model.calibration || DATA.model.category_multiples || DATA.model.category_multiple));
    if (!c) return null;
    if (Array.isArray(c)) {
      var out = {};
      c.forEach(function (e) {
        if (e && e.category && typeof e.multiple === 'number') out[e.category] = e.multiple;
        else if (e && e.category && typeof e.value === 'number') out[e.category] = e.value;
      });
      return out;
    }
    if (typeof c === 'object') return c;
    return null;
  }

  /* ---------- watchlist vs early find ---------- */
  function isWatchlist(row) {
    if (typeof row.is_watchlist === 'boolean') return row.is_watchlist;
    if (typeof row.watchlist === 'boolean') return row.watchlist;
    if (row.early === true || row.is_early === true) return false;
    if (typeof row.badge === 'string') return row.badge.toLowerCase().indexOf('watch') >= 0;
    if (typeof row.source === 'string') return row.source.toLowerCase().indexOf('watch') >= 0;
    return row.tvl_usd >= FLOOR; // fallback: the watchlist is the floor, early finds sit below it
  }

  /* ---------- farm plan: the same derivation lib/model.ts writes to board.json ---------- */
  function chainOf(p) { return p.chains && p.chains.length ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s main pool on " + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + capital + " of the chain's staking asset through " + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('rwa') >= 0) return "Mint $" + capital + " of the protocol's yield asset on " + chain + ' and hold it.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(p, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepText);
  }
  // If the data file ever carries farm_steps, use them; otherwise generate them in-page (same logic).
  function planSteps(row) {
    if (Array.isArray(row.farm_steps) && row.farm_steps.length >= 3) return row.farm_steps.slice();
    return farmSteps(row);
  }
  function planTotals(row) {
    var capital = capitalFor(row);
    var hold = holdDaysFor(row.age_days);
    var weeks = Math.ceil(hold / 7);
    var gas = 3 + (capital >= 150 ? 8 : 4) + 2 * weeks;
    return { capital: capital, hold: hold, gas: gas, weeks: weeks };
  }

  /* ---------- filtering + sorting (pure, tested in node) ---------- */
  function filterRows(list) {
    var q = state.q.trim().toLowerCase();
    return list.filter(function (r) {
      if (state.scope === 'watchlist' && !isWatchlist(r)) return false;
      if (state.scope === 'early' && isWatchlist(r)) return false;
      if (state.cat !== 'all' && (r.category || 'Other') !== state.cat) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortRows(list) {
    var key = state.sort, dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = (a.name || '').toLowerCase(); bv = (b.name || '').toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null || a.change_7d === undefined ? -Infinity : a.change_7d; bv = b.change_7d === null || b.change_7d === undefined ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null || a.age_days === undefined ? -Infinity : a.age_days; bv = b.age_days === null || b.age_days === undefined ? -Infinity : b.age_days; }
      else if (key === 'rank') { av = a.rank; bv = b.rank; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  /* ---------- small DOM helpers ---------- */
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else node.appendChild(c);
    }
    return node;
  }
  function chainsText(r, n) {
    if (!r.chains || !r.chains.length) return '—';
    return n ? r.chains.slice(0, n).join(', ') : r.chains.join(', ');
  }

  /* ---------- hash state (deep-linkable filters + selection) ---------- */
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var p = new URLSearchParams(hash);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('cat')) state.cat = p.get('cat');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('scope')) state.scope = p.get('scope');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('dir')) state.dir = p.get('dir') === '1' ? 1 : -1;
    if (p.get('p')) state.selected = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.cat !== 'all') p.set('cat', state.cat);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.scope !== 'all') p.set('scope', state.scope);
    if (state.sort !== 'implied' || state.dir !== -1) { p.set('sort', state.sort); p.set('dir', String(state.dir)); }
    if (state.selected) p.set('p', state.selected);
    var next = p.toString();
    var url = next ? '#' + next : window.location.pathname + window.location.search;
    window.history.replaceState(null, '', url);
  }

  /* ---------- render: header, stats, controls ---------- */
  function renderHead() {
    var floorM = FLOOR >= 1e6 ? '$' + Math.round(FLOOR / 1e6) + 'M' : fmtUsd(FLOOR);
    document.getElementById('model-ver').textContent = DATA.model_version ? '· ' + DATA.model_version : '';
    document.getElementById('lede').textContent =
      'The watchlist is the floor: every protocol with at least ' + floorM + ' of TVL and no token on record, ' +
      'excluding bridges, wrapped and staked products of tokens that already trade. ' +
      'The early radar adds ' + (DATA.early_size || 0) + ' pre-token protocols below that floor. ' +
      'Implied value is a model, not a promise.';
    var meta = document.getElementById('meta');
    meta.textContent = '';
    [['Snapshot', DATA.as_of || 'n/a'], ['Source', DATA.source || 'n/a'],
     ['Watchlist floor', floorM + ' TVL'], ['Model', DATA.model_version || 'n/a']].forEach(function (kv) {
      meta.appendChild(el('div', null, el('dt', { text: kv[0] }), el('dd', { text: kv[1] })));
    });
    var watchRows = ROWS.filter(isWatchlist).length;
    var earlyRows = ROWS.length - watchRows;
    var stats = document.getElementById('stats');
    stats.textContent = '';
    [
      [String(DATA.watchlist_size || watchRows), 'watchlist protocols', watchRows + ' of them on the board'],
      [String(DATA.board_size || ROWS.length), 'pre-token rows scored', 'ranked by implied value'],
      [String(DATA.early_size || earlyRows), 'early finds below the floor', 'the radar\'s extra catch'],
      [String(DATA.live_size || LIVE.length), 'live-token protocols set aside', 'shown at market value']
    ].forEach(function (s) {
      stats.appendChild(el('div', { class: 'stat' }, el('b', { text: s[0] }), el('span', { text: s[1] }), el('em', { text: s[2] })));
    });
    document.getElementById('board-note').textContent =
      'Pre-token protocols, strongest implied value first. Rank ' + (ROWS.length ? '1–' + ROWS.length : '—') +
      ' of ' + (DATA.board_size || ROWS.length) + '. Select a row for its model breakdown and farm plan.';
  }

  function fillSelect(select, values, current, allLabel) {
    select.textContent = '';
    select.appendChild(el('option', { value: 'all', text: allLabel }));
    values.forEach(function (v) {
      select.appendChild(el('option', { value: v, text: v, selected: v === current ? 'selected' : null }));
    });
  }
  function renderControls() {
    var cats = Array.from(new Set(ROWS.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(ROWS.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    fillSelect(document.getElementById('cat'), cats, state.cat, 'All categories');
    fillSelect(document.getElementById('chain'), chains, state.chain, 'All chains');
    var q = document.getElementById('q');
    if (q.value !== state.q) q.value = state.q;
    document.querySelectorAll('.seg button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-scope') === state.scope ? 'true' : 'false');
    });
    document.querySelectorAll('th button[data-sort]').forEach(function (b) {
      var old = b.querySelector('.arrow');
      if (old) old.remove();
      if (b.getAttribute('data-sort') === state.sort) {
        b.appendChild(el('span', { class: 'arrow', 'aria-hidden': 'true', text: state.dir < 0 ? '↓' : '↑' }));
        b.setAttribute('aria-sort', state.dir < 0 ? 'descending' : 'ascending');
      } else b.removeAttribute('aria-sort');
    });
  }

  /* ---------- render: board + live tables ---------- */
  function renderBoard() {
    var list = sortRows(filterRows(ROWS));
    var tbody = document.getElementById('rows');
    tbody.textContent = '';
    var max = list.length ? (list.reduce(function (m, r) { return Math.max(m, r.implied_value_usd || 0); }, 0) || 1) : 1;
    list.forEach(function (r) {
      var growth = r.change_7d === null || r.change_7d === undefined ? 'n/a' : fmtPct(r.change_7d);
      var gClass = r.change_7d === null || r.change_7d === undefined ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var watch = isWatchlist(r);
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: r.slug }))),
        el('td', { text: r.category || 'Other' }),
        el('td', { class: 'sub', text: chainsText(r, 2) }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + gClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null,
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' }))
        ),
        el('td', null, el('span', { class: 'badge ' + (watch ? 'watch' : 'early'), text: watch ? 'WATCHLIST' : 'EARLY FIND' }))
      );
      tbody.appendChild(tr);
    });
    document.getElementById('empty').hidden = list.length !== 0;
    document.getElementById('board-table').style.display = list.length ? '' : 'none';
    var watchN = list.filter(isWatchlist).length;
    document.getElementById('count').textContent =
      list.length + ' rows shown · ' + watchN + ' watchlist · ' + (list.length - watchN) + ' early finds';
  }

  function renderLive() {
    var tbody = document.getElementById('live-rows');
    tbody.textContent = '';
    LIVE.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: r.slug }))),
        el('td', { text: r.category || 'Other' }),
        el('td', { class: 'sub', text: chainsText(r, 2) }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d !== undefined && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) })
      ));
    });
    if (!LIVE.length) document.querySelector('.panel.live').style.display = 'none';
  }

  /* ---------- render: methodology ---------- */
  function renderMethod() {
    var body = document.getElementById('method-body');
    body.textContent = '';
    body.appendChild(el('h3', { text: 'The formula' }));
    body.appendChild(el('div', { class: 'formula', text:
      'implied = round( tvl_usd × category_multiple' +
      ' × growth × maturity × chain )' +
      '\ncategory_multiple: the median market-cap-to-TVL ratio of live-token protocols in the same category (at least 3 comparables); ' +
      'categories without enough comparables use the global median' +
      (typeof DATA.global_multiple === 'number' ? ' (' + fmtNum(DATA.global_multiple, 3) + ')' : '') + '.' +
      '\ngrowth = 1 + clamp(change_7d, ' + M.growth_floor + ', ' + M.growth_cap + ') / 100 × ' + M.growth_weight +
      ', plus a young-momentum term for growers under ' + M.young_growth_days + ' days old, minus a decline penalty when change is negative' +
      ', clamped to [' + M.growth_mult_floor + ', ' + M.growth_mult_cap + '].' +
      '\nmaturity = ' + M.maturity_floor + ' + min(age_days, ' + M.maturity_days + ') / ' + M.maturity_days + ' × ' + M.maturity_range +
      '; an unknown age is neutral (1.00).' +
      '\nchain = 1 + min((chains − 1) × ' + M.chain_bonus_per_chain + ', ' + M.chain_bonus_cap + ').' +
      '\nage_days is the time since first listing; an unlisted age uses ' + M.unknown_age_days + ' days.' }));
    body.appendChild(el('p', { text:
      'Every row is scored by this one function of the snapshot figures. No protocol name is special-cased and no row is hand-picked. ' +
      'The detail view recomputes each protocol the same way and shows whether the page\'s number matches the board\'s.' }));
    var table = calibrationTable();
    body.appendChild(el('h3', { text: 'Calibration' }));
    body.appendChild(el('p', { text:
      'Each category multiple is the median market-cap-to-TVL ratio of that category\'s live-token protocols, so implied values sit in the same range as real market caps instead of ' +
      'floating free. Growth rewards protocols whose TVL is rising this week; maturity rewards protocols that have run longer with no token, ' +
      'on the view that a longer un-tokenised run means a larger built-up claim on a future launch.' }));
    if (table && Object.keys(table).length) {
      var rows = Object.keys(table).sort().map(function (c) {
        return el('tr', null, el('td', { text: c }), el('td', { class: 'num', text: fmtNum(table[c], 2) }));
      });
      body.appendChild(el('table', { class: 'calib' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Multiple' }))),
        el('tbody', null, rows)));
      body.appendChild(el('p', { text: 'Each category multiple above IS the base multiple for its category: base = TVL × that multiple. Categories absent from the table use the global median.' }));
    }
    body.appendChild(el('h3', { text: 'Snapshot and coverage' }));
    body.appendChild(el('ul', null, [
      'Source: ' + (DATA.source || 'n/a') + '; snapshot date ' + (DATA.as_of || 'n/a') + '.',
      'Watchlist floor: ' + fmtUsd(FLOOR) + ' of TVL. Every watchlist protocol is on the board; the early radar adds ' +
        (DATA.early_size || 0) + ' pre-token protocols below the floor, all of them ranked, not only the largest.',
      'Live-token protocols (' + (DATA.live_size || LIVE.length) + ') are shown separately at market value and never ranked.',
      'A protocol counts as pre-token when the snapshot records no market cap, no CoinGecko id and no symbol.'
    ].map(function (t) { return el('li', { text: t }); })));
    body.appendChild(el('h3', { text: 'What implied value is not' }));
    body.appendChild(el('p', { text:
      'Implied value is this entry\'s own estimate of what a token could be worth if one launched, from one snapshot of TVL, growth and age. ' +
      'It is not a prediction that a token will launch, not a price, and not investment advice. Many pre-token protocols never launch a token.' }));
  }

  /* ---------- detail view ---------- */
  var dialog = document.getElementById('detail');
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); renderBoard(); });

  function kvRow(label, value, cls) {
    return el('div', { class: cls || '' }, el('span', { text: label }), el('b', { text: value }));
  }
  function openDetail(slug) {
    var row = ROWS.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var inner = el('div', { class: 'detail-inner' });
    var watch = isWatchlist(row);
    var g = growthMultOf(row);
    var mat = maturityMultOf(row);
    var base = row.tvl_usd * baseMultipleOf(row);
    var rec = reconcile(row);
    var storedG = multOf(row, 'growth_multiplier');
    var storedM = multOf(row, 'maturity_multiplier');
    var totals = planTotals(row);
    var steps = planSteps(row);

    inner.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + (DATA.board_size || ROWS.length) }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + chainsText(row) }),
        el('span', { class: 'badge ' + (watch ? 'watch' : 'early'), text: watch ? 'WATCHLIST' : 'EARLY FIND' })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));

    var fig = el('section', { class: 'detail-section' },
      el('h3', { text: 'Snapshot figures' }),
      el('div', { class: 'kv' },
        kvRow('TVL', fmtUsd(row.tvl_usd)),
        kvRow('Seven-day change', fmtPct(row.change_7d)),
        kvRow('Age with no token', fmtAge(row.age_days)),
        kvRow('First listed', row.listed_at || 'unknown'),
        kvRow('Market cap', row.mcap_usd ? fmtUsd(row.mcap_usd) : 'none — pre-token'),
        kvRow('Implied value', fmtUsd(row.implied_value_usd), 'total')
      ));
    inner.appendChild(fig);

    var breakdown = el('div', { class: 'kv' },
      kvRow('Base — TVL × ' + fmtNum(baseMultipleOf(row), 3) + ' (' + (row.category || 'Other') + ' multiple)', fmtUsd(base)),
      kvRow('Growth — ' + g.pct.toFixed(2) + '% clamped × ' + M.growth_weight, '× ' + fmtNum(storedG !== null ? storedG : g.mult)),
      kvRow('Maturity — ' + fmtAge(row.age_days) + ' of ' + M.maturity_days + 'd', '× ' + fmtNum(storedM !== null ? storedM : mat)),
      kvRow('Chain breadth — ' + (Array.isArray(row.chains) ? row.chains.length : 0) + ' chain' + ((Array.isArray(row.chains) ? row.chains.length : 0) === 1 ? '' : 's'), '× ' + fmtNum(chainMultOf(row)))
    );
    var modelSec = el('section', { class: 'detail-section' },
      el('h3', { text: 'Model breakdown' }), breakdown,
      el('p', { class: 'note', text:
        'Model ' + (DATA.model_version || 'n/a') + ': the page recomputes this row as ' + fmtUsd(rec.value) +
        (rec.mismatch
          ? ' — which differs from the board value ' + fmtUsd(row.implied_value_usd) + '; the data would be stale.'
          : ' — the same number the board carries.') +
        ' This is an estimate, not a price.' }));
    inner.appendChild(modelSec);

    var planSec = el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      })),
      el('p', { class: 'plan-total', text: '' })
    );
    var totalEl = planSec.querySelector('.plan-total');
    totalEl.appendChild(el('b', { text: 'Capital $' + totals.capital + ' · gas ≈ $' + totals.gas + ' · hold ' + totals.hold + ' days' }));
    totalEl.appendChild(document.createTextNode(' — about 50 minutes of active time spread over ' + totals.weeks + ' weeks. Plans match the derivation in board.json; gas varies by chain.'));
    inner.appendChild(planSec);

    dialog.appendChild(inner);
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
    renderBoard();
  }

  /* ---------- wiring + boot ---------- */
  function render() {
    renderHead();
    renderControls();
    renderBoard();
    renderLive();
    renderMethod();
    if (state.selected) openDetail(state.selected);
  }
  function resetFilters() {
    state.q = ''; state.cat = 'all'; state.chain = 'all'; state.scope = 'all';
    writeHash(); render();
  }
  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderBoard(); renderControls(); });
  document.getElementById('cat').addEventListener('change', function (e) { state.cat = e.target.value; writeHash(); renderBoard(); renderControls(); });
  document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderBoard(); renderControls(); });
  document.querySelectorAll('.seg button').forEach(function (b) {
    b.addEventListener('click', function () { state.scope = b.getAttribute('data-scope'); writeHash(); renderBoard(); renderControls(); });
  });
  document.getElementById('reset').addEventListener('click', resetFilters);
  document.getElementById('clear-filters').addEventListener('click', resetFilters);
  document.querySelectorAll('th button[data-sort]').forEach(function (b) {
    b.addEventListener('click', function () {
      var key = b.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      writeHash(); renderBoard(); renderControls();
    });
  });
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });

  readHash();
  render();

  // Test hooks for the node verification script (harmless in the browser).
  window.__radarTest = { fmtUsd: fmtUsd, fmtPct: fmtPct, fmtAge: fmtAge, impliedOf: impliedOf, reconcile: reconcile,
    farmSteps: farmSteps, planSteps: planSteps, stepText: stepText, filterRows: filterRows, sortRows: sortRows,
    isWatchlist: isWatchlist, capitalFor: capitalFor, holdDaysFor: holdDaysFor, state: state };
})();
