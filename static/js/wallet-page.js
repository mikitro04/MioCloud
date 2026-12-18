// Wallet: saldi, entrate e uscite (solo admin). I grafici sono SVG disegnati qui, senza librerie.
// Gli importi arrivano in centesimi (interi): +1250 = entrata di 12,50 €, -830 = uscita di 8,30 €.

let wallet = { accounts: [], transactions: [], today: '' };
let period = 'all';

const PERIODS = [
    { id: '1m', label: '1M', months: 1 },
    { id: '3m', label: '3M', months: 3 },
    { id: '6m', label: '6M', months: 6 },
    { id: '1y', label: '1A', months: 12 },
    { id: 'all', label: 'Tutto', months: null },
];
const RECENT_COUNT = 5;
const SVG_NS = 'http://www.w3.org/2000/svg';

// --- Formati ---
const eurFmt = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const eurAxisFmt = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' });
const eur = (cents) => eurFmt.format(cents / 100);
const eurSigned = (cents) => (cents > 0 ? '+' : cents < 0 ? '−' : '') + eurFmt.format(Math.abs(cents) / 100);
const cssVar = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

// --- Date (stringhe 'YYYY-MM-DD', sempre nel giorno locale) ---
const pad2 = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dateOf = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const addDaysKey = (key, n) => { const d = dateOf(key); d.setDate(d.getDate() + n); return keyOf(d); };
const monthKey = (key) => key.slice(0, 7);
const fmtDate = (key, opts) => dateOf(key).toLocaleDateString('it-IT', opts);
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function shiftMonthKey(key, months) {
    const d = dateOf(key.slice(0, 7) + '-01');
    d.setMonth(d.getMonth() + months);
    return keyOf(d).slice(0, 7);
}

// --- Calcoli ---
function accountBalance(acc) {
    return wallet.transactions.reduce((sum, t) => sum + (t.account === acc.id ? t.amount : 0), acc.initial);
}

function monthTotals(month) {
    let income = 0, expense = 0;
    for (const t of wallet.transactions) {
        if (monthKey(t.date) !== month) continue;
        if (t.amount > 0) income += t.amount; else expense -= t.amount;
    }
    return { income, expense };
}

// Saldo totale a fine giornata, dal primo giorno registrato a oggi
function balanceSeries() {
    const starts = wallet.accounts.map(a => a.start).concat(wallet.transactions.map(t => t.date));
    if (!starts.length) return [];
    const first = starts.reduce((a, b) => (a < b ? a : b));
    const deltas = new Map();
    const add = (day, v) => deltas.set(day, (deltas.get(day) || 0) + v);
    wallet.accounts.forEach(a => add(a.start, a.initial));
    wallet.transactions.forEach(t => add(t.date, t.amount));
    const series = [];
    let running = 0;
    for (let day = first; day <= wallet.today; day = addDaysKey(day, 1)) {
        const change = deltas.get(day) || 0;
        running += change;
        series.push({ day, value: running, change });
    }
    return series;
}

// Valori "tondi" per l'asse: 0, 50, 100... oppure 0, 2.000, 4.000...
function niceTicks(min, max, count = 4) {
    if (min === max) { min -= 1000; max += 1000; }
    const raw = (max - min) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v));
    return ticks;
}

// --- SVG ---
function svgEl(tag, attrs = {}, parent = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (parent) parent.appendChild(el);
    return el;
}

// Barra con gli angoli in alto arrotondati (4px) e la base piatta, appoggiata sull'asse
function topRoundedBar(x, y, w, h, r = 4) {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

// --- Tooltip condiviso ---
const tip = document.getElementById('wTooltip');
function showTip(html, clientX, clientY) {
    tip.innerHTML = html;
    tip.classList.add('show');
    const { width, height } = tip.getBoundingClientRect();
    let x = clientX + 14, y = clientY - height - 12;
    if (x + width > window.innerWidth - 8) x = clientX - width - 14;
    if (y < 8) y = clientY + 16;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${y}px`;
}
function hideTip() { tip.classList.remove('show'); }

const tipRow = (color, label, value) =>
    `<div class="flex items-center gap-2"><span class="w-swatch" style="background:${color}"></span><span class="text-purple-200/80">${label}</span><span class="ml-auto pl-3 font-semibold tabular-nums">${value}</span></div>`;

// --- Riquadro: saldi ---
function renderAccounts() {
    const list = document.getElementById('accountsList');
    const total = wallet.accounts.reduce((s, a) => s + accountBalance(a), 0);
    document.getElementById('totalBalance').innerText = wallet.accounts.length ? eur(total) : '–';
    if (!wallet.accounts.length) {
        list.innerHTML = '<li class="text-sm text-purple-300/60 py-2">Nessun saldo ancora.</li>';
        return;
    }
    list.innerHTML = wallet.accounts.map(a => {
        const bal = accountBalance(a);
        return `
            <li class="w-account-row flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[#0d0714]/70 border border-purple-900/50 hover:border-violet-500/60 cursor-pointer transition" data-id="${escapeHtml(a.id)}" title="Modifica saldo">
                <span class="text-sm text-purple-100 truncate">${escapeHtml(a.name)}</span>
                <span class="text-sm font-semibold tabular-nums ${bal < 0 ? 'text-rose-300' : 'text-purple-50'}">${eur(bal)}</span>
            </li>`;
    }).join('');
    list.querySelectorAll('.w-account-row').forEach(li => {
        li.onclick = () => openAccountForm(wallet.accounts.find(a => a.id === li.dataset.id));
    });
}

// --- Riquadri: entrate e uscite del mese (ciambella) ---
function renderDonut(containerId, labelId, month) {
    const box = document.getElementById(containerId);
    document.getElementById(labelId).innerText = capitalize(fmtDate(month + '-01', { month: 'long', year: 'numeric' }));
    const { income, expense } = monthTotals(month);
    const total = income + expense;
    const size = 148, stroke = 20, r = (size - stroke) / 2, c = size / 2, circ = 2 * Math.PI * r;

    box.innerHTML = '';
    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'w-chart shrink-0', role: 'img',
        'aria-label': `Entrate ${eur(income)}, uscite ${eur(expense)}` }, box);
    const ring = svgEl('g', { transform: `rotate(-90 ${c} ${c})` }, svg);

    if (!total) {
        svgEl('circle', { cx: c, cy: c, r, fill: 'none', stroke: cssVar('--w-empty'), 'stroke-width': stroke }, ring);
    } else {
        // 2px di stacco tra i due archi quando ci sono entrambi
        const gap = income && expense ? 2 : 0;
        let offset = 0;
        [
            { value: income, color: cssVar('--w-income'), label: 'Entrate' },
            { value: expense, color: cssVar('--w-expense'), label: 'Uscite' },
        ].forEach(seg => {
            if (!seg.value) return;
            const len = circ * seg.value / total;
            const arc = svgEl('circle', {
                cx: c, cy: c, r, fill: 'none', stroke: seg.color, 'stroke-width': stroke,
                'stroke-dasharray': `${Math.max(len - gap, 0.5)} ${circ}`, 'stroke-dashoffset': -offset,
                style: 'cursor: default; transition: stroke-width .15s',
            }, ring);
            const pct = Math.round(seg.value / total * 100);
            arc.addEventListener('pointermove', (e) => {
                arc.setAttribute('stroke-width', stroke + 4);
                showTip(tipRow(seg.color, seg.label, eur(seg.value)) + `<div class="text-purple-300/70 mt-0.5">${pct}% dei movimenti del mese</div>`, e.clientX, e.clientY);
            });
            arc.addEventListener('pointerleave', () => { arc.setAttribute('stroke-width', stroke); hideTip(); });
            offset += len;
        });
    }

    // Al centro: quanto è rimasto (entrate meno uscite)
    const net = income - expense;
    svgEl('text', { x: c, y: c + 1, 'text-anchor': 'middle', style: 'fill:#f3e8ff; font-size:17px; font-weight:700' }, svg)
        .textContent = total ? eurSigned(net) : '0 €';
    svgEl('text', { x: c, y: c + 19, 'text-anchor': 'middle', style: 'font-size:10px' }, svg)
        .textContent = total ? 'netto del mese' : 'nessun movimento';

    const legend = document.createElement('div');
    legend.className = 'flex-1 min-w-0 space-y-2.5';
    legend.innerHTML = [
        ['Entrate', income, '--w-income'],
        ['Uscite', expense, '--w-expense'],
    ].map(([label, value, v]) => `
        <div>
            <div class="flex items-center gap-1.5 text-xs text-purple-300/75"><span class="w-swatch" style="background:var(${v})"></span>${label}</div>
            <div class="text-lg font-semibold tabular-nums text-purple-50">${eur(value)}</div>
        </div>`).join('');
    box.appendChild(legend);
}

// --- Riquadro: andamento del saldo (linea) ---
function renderPeriodChips() {
    document.getElementById('periodChips').innerHTML = PERIODS.map(p =>
        `<button class="w-chip" aria-pressed="${p.id === period}" onclick="setPeriod('${p.id}')">${p.label}</button>`).join('');
}

function setPeriod(id) {
    period = id;
    renderPeriodChips();
    renderLine();
}

function renderLine() {
    const box = document.getElementById('lineChart');
    box.innerHTML = '';
    let series = balanceSeries();
    const p = PERIODS.find(x => x.id === period);
    if (p.months && series.length) {
        const from = shiftMonthKey(wallet.today, -p.months) + wallet.today.slice(7);
        // Il primo punto del periodo parte dal saldo di quel giorno (non da zero)
        series = series.filter(s => s.day >= from);
    }
    if (series.length < 2) {
        box.innerHTML = `<div class="absolute inset-0 flex items-center justify-center text-sm text-purple-300/60">${series.length ? 'Serve almeno un altro giorno di dati.' : 'Nessun dato ancora.'}</div>`;
        return;
    }

    const W = box.clientWidth, H = box.clientHeight;
    const m = { top: 10, right: 12, bottom: 26, left: 62 };
    const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    const values = series.map(s => s.value);
    const ticks = niceTicks(Math.min(...values), Math.max(...values));
    const yMin = ticks[0], yMax = ticks[ticks.length - 1];
    const x = (i) => m.left + (series.length === 1 ? iw / 2 : i * iw / (series.length - 1));
    const y = (v) => m.top + ih - (v - yMin) / (yMax - yMin) * ih;

    const svg = svgEl('svg', { width: W, height: H, class: 'w-chart', role: 'img',
        'aria-label': `Saldo totale da ${eur(series[0].value)} a ${eur(series[series.length - 1].value)}` }, box);

    // Griglia e asse dei valori (recessivi)
    ticks.forEach(t => {
        svgEl('line', { x1: m.left, x2: W - m.right, y1: y(t), y2: y(t), stroke: cssVar('--w-grid') }, svg);
        svgEl('text', { x: m.left - 8, y: y(t) + 4, 'text-anchor': 'end' }, svg).textContent = eurAxisFmt.format(t / 100);
    });
    // Date sull'asse orizzontale: al massimo 5, sempre la prima e l'ultima
    const labelCount = Math.min(5, Math.max(2, Math.floor(iw / 110)));
    const long = series.length > 300;
    for (let k = 0; k < labelCount; k++) {
        const i = Math.round(k * (series.length - 1) / (labelCount - 1));
        const anchor = k === 0 ? 'start' : k === labelCount - 1 ? 'end' : 'middle';
        svgEl('text', { x: x(i), y: H - 6, 'text-anchor': anchor }, svg).textContent =
            fmtDate(series[i].day, long ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
    }

    // Area sotto la linea (leggera) e linea da 2px, a gradini: il saldo cambia di colpo nel giorno del movimento
    const lineColor = cssVar('--w-line');
    const defs = svgEl('defs', {}, svg);
    const grad = svgEl('linearGradient', { id: 'wLineFill', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': lineColor, 'stop-opacity': 0.28 }, grad);
    svgEl('stop', { offset: '100%', 'stop-color': lineColor, 'stop-opacity': 0 }, grad);
    const steps = `M${x(0).toFixed(1)},${y(series[0].value).toFixed(1)}` +
        series.slice(1).map((s, k) => ` H${x(k + 1).toFixed(1)} V${y(s.value).toFixed(1)}`).join('');
    svgEl('path', { d: `${steps} V${m.top + ih} H${m.left} Z`, fill: 'url(#wLineFill)' }, svg);
    svgEl('path', { d: steps, fill: 'none', stroke: lineColor, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);

    // Ultimo valore: punto con anello del colore dello sfondo
    const last = series.length - 1;
    svgEl('circle', { cx: x(last), cy: y(series[last].value), r: 4.5, fill: lineColor, stroke: cssVar('--w-surface'), 'stroke-width': 2 }, svg);

    // Mirino al passaggio del mouse/dito
    const cross = svgEl('line', { y1: m.top, y2: m.top + ih, stroke: cssVar('--w-axis'), 'stroke-dasharray': '3 3', visibility: 'hidden' }, svg);
    const dot = svgEl('circle', { r: 5, fill: lineColor, stroke: cssVar('--w-surface'), 'stroke-width': 2, visibility: 'hidden' }, svg);
    const hit = svgEl('rect', { x: m.left, y: 0, width: iw, height: H, fill: 'transparent' }, svg);
    hit.addEventListener('pointermove', (e) => {
        const rect = svg.getBoundingClientRect();
        const i = Math.max(0, Math.min(last, Math.round((e.clientX - rect.left - m.left) / iw * last)));
        const s = series[i];
        cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
        dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(s.value)); dot.setAttribute('visibility', 'visible');
        showTip(`<div class="text-purple-300/80 mb-0.5">${capitalize(fmtDate(s.day, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }))}</div>` +
            tipRow(lineColor, 'Saldo', eur(s.value)) +
            (s.change ? `<div class="text-purple-300/70 mt-0.5">Nel giorno: ${eurSigned(s.change)}</div>` : ''), e.clientX, e.clientY);
    });
    hit.addEventListener('pointerleave', () => {
        cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hideTip();
    });
}

// --- Riquadro: ultimi 7 giorni (istogramma entrate/uscite per giorno) ---
function renderBars() {
    const box = document.getElementById('barChart');
    box.innerHTML = '';
    const days = [];
    for (let k = 6; k >= 0; k--) {
        const day = addDaysKey(wallet.today, -k);
        let income = 0, expense = 0;
        wallet.transactions.forEach(t => {
            if (t.date !== day) return;
            if (t.amount > 0) income += t.amount; else expense -= t.amount;
        });
        days.push({ day, income, expense });
    }

    const W = box.clientWidth, H = box.clientHeight;
    const m = { top: 10, right: 6, bottom: 34, left: 54 };
    const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    const maxVal = Math.max(...days.map(d => Math.max(d.income, d.expense)));
    const ticks = maxVal ? niceTicks(0, maxVal, 4) : [0, 1000, 2000, 3000, 4000];
    const yMax = ticks[ticks.length - 1];
    const y = (v) => m.top + ih - v / yMax * ih;
    const band = iw / days.length;
    const barW = Math.min(18, (band - 10) / 2);

    const svg = svgEl('svg', { width: W, height: H, class: 'w-chart', role: 'img', 'aria-label': 'Entrate e uscite degli ultimi 7 giorni' }, box);
    ticks.forEach(t => {
        svgEl('line', { x1: m.left, x2: W - m.right, y1: y(t), y2: y(t), stroke: cssVar('--w-grid') }, svg);
        svgEl('text', { x: m.left - 8, y: y(t) + 4, 'text-anchor': 'end' }, svg).textContent = eurAxisFmt.format(t / 100);
    });

    const incomeColor = cssVar('--w-income'), expenseColor = cssVar('--w-expense');
    days.forEach((d, i) => {
        const cx = m.left + band * (i + 0.5);
        const g = svgEl('g', {}, svg);
        const hover = svgEl('rect', { x: m.left + band * i + 2, y: m.top, width: band - 4, height: ih, rx: 6, fill: 'rgba(139,92,246,0.12)', visibility: 'hidden' }, g);
        // Due barre affiancate, con 2px di stacco
        [[d.income, incomeColor, cx - barW - 1], [d.expense, expenseColor, cx + 1]].forEach(([v, color, bx]) => {
            if (!v) return;
            // Almeno 2px: anche una spesa piccola accanto a una grande resta visibile
            const h = Math.max(2, m.top + ih - y(v));
            svgEl('path', { d: topRoundedBar(bx, m.top + ih - h, barW, h), fill: color }, g);
        });
        const isToday = d.day === wallet.today;
        svgEl('text', { x: cx, y: H - 19, 'text-anchor': 'middle', style: isToday ? 'fill:#f3e8ff; font-weight:600' : '' }, g)
            .textContent = fmtDate(d.day, { weekday: 'short' }).replace('.', '');
        svgEl('text', { x: cx, y: H - 5, 'text-anchor': 'middle', style: isToday ? 'fill:#f3e8ff; font-weight:600' : '' }, g)
            .textContent = isToday ? 'oggi' : fmtDate(d.day, { day: 'numeric' });
        // Area sensibile: tutta la colonna del giorno, più grande delle barre
        const hit = svgEl('rect', { x: m.left + band * i, y: 0, width: band, height: H, fill: 'transparent' }, g);
        hit.addEventListener('pointermove', (e) => {
            hover.setAttribute('visibility', 'visible');
            showTip(`<div class="text-purple-300/80 mb-0.5">${capitalize(fmtDate(d.day, { weekday: 'long', day: 'numeric', month: 'long' }))}</div>` +
                tipRow(incomeColor, 'Entrate', eur(d.income)) + tipRow(expenseColor, 'Uscite', eur(d.expense)), e.clientX, e.clientY);
        });
        hit.addEventListener('pointerleave', () => { hover.setAttribute('visibility', 'hidden'); hideTip(); });
    });
    svgEl('line', { x1: m.left, x2: W - m.right, y1: m.top + ih, y2: m.top + ih, stroke: cssVar('--w-axis'), 'stroke-opacity': 0.5 }, svg);
}

// --- Transazioni ---
const accountName = (id) => (wallet.accounts.find(a => a.id === id) || {}).name || '';

function txRow(t, showDate = true, withNote = false) {
    const inc = t.amount > 0;
    const arrow = inc
        ? '<path stroke-linecap="round" stroke-linejoin="round" d="M12 19V5m0 0l-6 6m6-6l6 6"/>'
        : '<path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14m0 0l-6-6m6 6l6-6"/>';
    // Titolo: da chi / a chi; se manca, la sottocategoria o la categoria, poi la nota.
    // Sotto: "Categoria › Sottocategoria" (se non è già il titolo), saldo e data
    const catLabel = [t.category, t.subcategory].filter(Boolean).join(' › ');
    const title = t.party || t.subcategory || t.category || t.description || (inc ? 'Entrata' : 'Uscita');
    const catMeta = t.party ? catLabel : (t.subcategory ? t.category : '');
    const meta = [catMeta, accountName(t.account), showDate ? fmtDate(t.date, { day: 'numeric', month: 'short', year: 'numeric' }) : '']
        .filter(Boolean).map(escapeHtml).join(' · ');
    const note = withNote && t.description && title !== t.description
        ? `<div class="text-[11px] text-purple-200/60 truncate">${escapeHtml(t.description)}</div>` : '';
    // A sinistra: linea verde acqua (entrata) o arancione (uscita), poi l'icona della categoria
    // (senza categoria: la freccia su/giù). Il segno + / − dell'importo dice comunque il tipo.
    const icon = t.category
        ? categoryIcon(t.subcategory || t.category, 'row')
        : `<span class="w-cat-icon w-row" style="color: var(${inc ? '--w-income' : '--w-expense'})"><svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">${arrow}</svg></span>`;
    return `
        <li class="w-tx-row flex items-center gap-3 py-2.5 pr-1.5" data-id="${escapeHtml(t.id)}" title="Modifica">
            <span class="w-tx-bar ${inc ? 'w-in' : 'w-out'}" aria-hidden="true"></span>
            <span class="sr-only">${inc ? 'Entrata' : 'Uscita'}</span>
            ${icon}
            <div class="min-w-0 flex-1">
                <div class="text-sm text-purple-50 truncate">${escapeHtml(title)}</div>
                <div class="text-[11px] text-purple-300/60 truncate">${meta}</div>
                ${note}
            </div>
            <span class="text-sm font-semibold tabular-nums text-purple-50 shrink-0">${eurSigned(t.amount)}</span>
        </li>`;
}

function renderRecent() {
    const list = document.getElementById('recentList');
    const recent = wallet.transactions.slice(0, RECENT_COUNT);
    list.innerHTML = recent.length ? recent.map(t => txRow(t)).join('')
        : '<li class="text-sm text-purple-300/60 py-3">Nessuna transazione ancora.</li>';
    document.getElementById('allTxBtn').classList.toggle('hidden', wallet.transactions.length <= RECENT_COUNT);
    bindTxRows(list);
}

// Un clic su una transazione la apre in modifica
function bindTxRows(root) {
    root.querySelectorAll('.w-tx-row').forEach(li => {
        li.onclick = () => openTxForm(null, wallet.transactions.find(t => t.id === li.dataset.id));
    });
}

function openAllTransactions() {
    const sel = document.getElementById('txAccountFilter');
    const current = sel.value;
    sel.innerHTML = '<option value="">Tutti i saldi</option>' +
        wallet.accounts.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join('');
    sel.value = wallet.accounts.some(a => a.id === current) ? current : '';
    renderAllTransactions();
    openWModal('allTxModal');
}

function closeAllTransactions() {
    closeWModal('allTxModal');
}

// --- Finestre ---
function openWModal(id) {
    const modal = document.getElementById(id);
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

function closeWModal(id) {
    const modal = document.getElementById(id);
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

// La finestra aperta più in alto (le ultime nella pagina stanno sopra)
function topWModal() {
    const open = [...document.querySelectorAll('.w-modal')].filter(m => !m.classList.contains('hidden'));
    return open[open.length - 1] || null;
}

// --- Importi scritti a mano: "12", "12,5", "12,50", "1.234,56", "1234.56" -> centesimi ---
function parseEuro(text, { allowNegative = false } = {}) {
    let v = String(text).replace(/[€\s]/g, '');
    const negative = /^[-−]/.test(v);
    v = v.replace(/^[-−+]/, '');
    if (!v) return null;
    if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
    else if ((v.match(/\./g) || []).length > 1 || /\.\d{3}$/.test(v)) v = v.replace(/\./g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
    const cents = Math.round(parseFloat(v) * 100);
    if (negative && !allowNegative) return null;
    return negative ? -cents : cents;
}

const centsToInput = (cents) => (cents / 100).toFixed(2).replace('.', ',');

async function walletPost(path, body) {
    const res = await apiFetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Impossibile salvare.');
    wallet = data;
    renderAll();
    if (!document.getElementById('allTxModal').classList.contains('hidden')) openAllTransactions();
    return data;
}

function showFormError(id, message) {
    const el = document.getElementById(id);
    el.innerText = message;
    el.classList.toggle('hidden', !message);
}

// --- Modulo entrata / uscita ---
let editingTx = null;
let txKind = 'in';
const LAST_ACCOUNT_KEY = 'wallet.lastAccount';

function setTxKind(kind) {
    txKind = kind;
    document.getElementById('txKindIn').setAttribute('aria-checked', String(kind === 'in'));
    document.getElementById('txKindOut').setAttribute('aria-checked', String(kind === 'out'));
    document.getElementById('txPartyLabel').innerText = kind === 'in' ? 'Da chi' : 'A chi';
    document.getElementById('txParty').placeholder = kind === 'in' ? 'es. Mamma, Università' : 'es. Supermercato, Netflix';
    document.getElementById('txFormTitle').innerText = editingTx
        ? (kind === 'in' ? 'Modifica entrata' : 'Modifica uscita')
        : (kind === 'in' ? 'Nuova entrata' : 'Nuova uscita');
    // Cambiando tra entrata e uscita la categoria scelta non vale più (gli elenchi sono diversi)
    if (txCat && !isValidCat(kind, txCat)) txCat = null;
    renderCategoryButton();
}

// --- Categorie: selettore con macrocategorie a fisarmonica e sottocategorie a riquadri ---
let txCat = null;   // { category, subcategory } scelta nel modulo ('' = voce generica della macrocategoria)

const categoriesFor = (kind) => (wallet.categories || {})[kind] || [];
const isValidCat = (kind, c) => !!c && categoriesFor(kind).some(m => m.name === c.category &&
    (c.subcategory ? m.subs.includes(c.subcategory) : (m.generic || !m.subs.length)));

// Nome del file immagine di una (sotto)categoria: minuscolo, senza accenti, spazi e simboli -> "-"
// es. "Bolletta dell'acqua" -> bolletta-dell-acqua.png, "Cibo/Bevande" -> cibo-bevande.png
function categorySlug(name) {
    return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// size: false = riquadro del selettore, true = piccola (pulsante del modulo), 'row' = righe delle transazioni
function categoryIcon(name, small = false) {
    const slug = categorySlug(name);
    const file = (wallet.category_images || []).find(f => f.slice(0, f.lastIndexOf('.')) === slug);
    const inner = file
        ? `<img src="/_static/img/categorie/${encodeURIComponent(file)}" alt="" draggable="false">`
        : escapeHtml(name.replace(/[^\p{L}\p{N}]/gu, '').charAt(0).toUpperCase() || '?');
    return `<span class="w-cat-icon ${small === 'row' ? 'w-row' : small ? 'w-small' : ''}" title="${escapeHtml(name)}">${inner}</span>`;
}

function renderCategoryButton() {
    const btn = document.getElementById('txCategoryBtn');
    if (!txCat) {
        btn.innerHTML = '<span class="text-purple-400/50">Scegli una categoria...</span>' +
            '<svg class="w-4 h-4 ml-auto text-purple-300/60" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>';
        return;
    }
    const label = txCat.subcategory || txCat.category;
    btn.innerHTML = categoryIcon(label, true) +
        `<span class="min-w-0"><span class="block text-sm text-purple-50 truncate">${escapeHtml(label)}</span>` +
        (txCat.subcategory ? `<span class="block text-[11px] text-purple-300/60 truncate">${escapeHtml(txCat.category)}</span>` : '') + '</span>' +
        '<svg class="w-4 h-4 ml-auto shrink-0 text-purple-300/60" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>';
}

let pickerOpen = null;   // macrocategoria aperta nel selettore

function openCategoryPicker() {
    pickerOpen = txCat ? txCat.category : null;
    document.getElementById('categoryPickerTitle').innerText = txKind === 'in' ? 'Categoria dell\'entrata' : 'Categoria dell\'uscita';
    renderCategoryPicker();
    openWModal('categoryModal');
    const open = document.querySelector('#categoryPicker .w-macro[aria-expanded="true"]');
    if (open) open.scrollIntoView({ block: 'nearest' });
}

function renderCategoryPicker() {
    const box = document.getElementById('categoryPicker');
    box.innerHTML = categoriesFor(txKind).map((m, i) => {
        const chosen = txCat && txCat.category === m.name;
        const direct = !m.subs.length;   // senza sottocategorie: si sceglie subito
        const expanded = !direct && pickerOpen === m.name;
        const hint = chosen && txCat.subcategory ? txCat.subcategory : (direct ? '' : `${m.subs.length + (m.generic ? 1 : 0)}`);
        const tiles = !expanded ? '' : `<div class="w-subs" role="radiogroup" aria-label="${escapeHtml(m.name)}">` +
            (m.generic ? [''] : []).concat(m.subs).map(sub => {
                const label = sub || m.name;
                const checked = chosen && txCat.subcategory === sub;
                return `<button type="button" class="w-sub" role="radio" aria-checked="${checked}" data-macro="${i}" data-sub="${escapeHtml(sub)}">
                    ${categoryIcon(label)}<span>${escapeHtml(label)}</span></button>`;
            }).join('') + '</div>';
        return `
            <div>
                <button type="button" class="w-macro ${chosen ? 'w-has-choice' : ''}" data-macro="${i}" ${direct ? `role="radio" aria-checked="${chosen}"` : `aria-expanded="${expanded}"`}>
                    ${categoryIcon(m.name, true)}
                    <span class="text-sm font-medium">${escapeHtml(m.name)}</span>
                    ${hint ? `<span class="text-[11px] ${chosen ? 'text-violet-300' : 'text-purple-400/60'} ml-auto">${escapeHtml(hint)}</span>` : ''}
                    ${direct ? (chosen ? '<span class="ml-auto text-violet-300">✓</span>' : '') :
                        `<svg class="w-chevron w-4 h-4 ${hint ? '!ml-1.5' : ''}" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7"/></svg>`}
                </button>${tiles}
            </div>`;
    }).join('');

    const list = categoriesFor(txKind);
    box.querySelectorAll('.w-macro').forEach(btn => {
        btn.onclick = () => {
            const m = list[Number(btn.dataset.macro)];
            if (!m.subs.length) return pickCategory(m.name, '');
            // Una macrocategoria aperta alla volta; le altre restano visibili
            pickerOpen = pickerOpen === m.name ? null : m.name;
            renderCategoryPicker();
        };
    });
    box.querySelectorAll('.w-sub').forEach(btn => {
        btn.onclick = () => pickCategory(list[Number(btn.dataset.macro)].name, btn.dataset.sub);
    });
}

function pickCategory(category, subcategory) {
    txCat = { category, subcategory };
    renderCategoryButton();
    showFormError('txError', '');
    closeWModal('categoryModal');
}

// Suggerimenti presi da quanto già scritto (categorie e persone/negozi più usati per primi)
function fillSuggestions(listId, field) {
    const counts = new Map();
    wallet.transactions.forEach(t => { if (t[field]) counts.set(t[field], (counts.get(t[field]) || 0) + 1); });
    document.getElementById(listId).innerHTML = [...counts.entries()].sort((a, b) => b[1] - a[1])
        .map(([v]) => `<option value="${escapeHtml(v)}"></option>`).join('');
}

function openTxForm(kind, tx = null) {
    if (!wallet.accounts.length) {
        openAccountForm(null, true);
        return;
    }
    editingTx = tx;
    txCat = tx && tx.category ? { category: tx.category, subcategory: tx.subcategory || '' } : null;
    setTxKind(tx ? (tx.amount > 0 ? 'in' : 'out') : kind);
    const sel = document.getElementById('txAccount');
    sel.innerHTML = wallet.accounts.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join('');
    const last = localStorage.getItem(LAST_ACCOUNT_KEY);
    sel.value = tx ? tx.account : (wallet.accounts.some(a => a.id === last) ? last : wallet.accounts[0].id);
    document.getElementById('txAmount').value = tx ? centsToInput(Math.abs(tx.amount)) : '';
    document.getElementById('txDate').value = tx ? tx.date : wallet.today;
    document.getElementById('txParty').value = tx ? tx.party : '';
    document.getElementById('txNote').value = tx ? tx.description : '';
    fillSuggestions('txPartyList', 'party');
    document.getElementById('txDeleteBtn').classList.toggle('hidden', !tx);
    showFormError('txError', '');
    openWModal('txModal');
    if (!isTouchDevice()) document.getElementById('txAmount').focus();
}

async function submitTxForm(e) {
    e.preventDefault();
    const amountInput = document.getElementById('txAmount');
    const amount = parseEuro(amountInput.value);
    if (!amount || amount <= 0) {
        amountInput.setCustomValidity('Scrivi un importo maggiore di zero, es. 12,50');
        amountInput.reportValidity();
        return;
    }
    if (!isValidCat(txKind, txCat)) {
        showFormError('txError', 'Scegli una categoria.');
        openCategoryPicker();
        return;
    }
    const body = {
        id: editingTx ? editingTx.id : '',
        kind: txKind,
        amount,
        account: document.getElementById('txAccount').value,
        date: document.getElementById('txDate').value,
        category: txCat.category,
        subcategory: txCat.subcategory,
        party: document.getElementById('txParty').value.trim(),
        description: document.getElementById('txNote').value.trim(),
    };
    const btn = document.getElementById('txSubmit');
    btn.disabled = true;
    try {
        await walletPost('/_wallet/tx', body);
        localStorage.setItem(LAST_ACCOUNT_KEY, body.account);
        closeWModal('txModal');
    } catch (err) {
        showFormError('txError', err.message);
    } finally {
        btn.disabled = false;
    }
}

async function deleteTx() {
    if (!editingTx) return;
    const t = editingTx;
    if (!confirm(`Eliminare ${t.amount > 0 ? "l'entrata" : "l'uscita"} di ${eur(Math.abs(t.amount))}${t.party ? ` (${t.party})` : ''}?`)) return;
    try {
        await walletPost('/_wallet/tx/delete', { id: t.id });
        closeWModal('txModal');
    } catch (err) {
        showFormError('txError', err.message);
    }
}

// --- Modulo saldo ---
let editingAccount = null;
let accountThenTx = false;   // aperto da Entrata/Uscita senza saldi: dopo il salvataggio si passa al movimento

function openAccountForm(acc = null, fromTx = false) {
    editingAccount = acc;
    accountThenTx = fromTx;
    document.getElementById('accountFormTitle').innerText = acc ? 'Modifica saldo' : 'Nuovo saldo';
    document.getElementById('accountHint').classList.toggle('hidden', !fromTx);
    document.getElementById('accName').value = acc ? acc.name : '';
    document.getElementById('accInitial').value = acc ? centsToInput(acc.initial) : '';
    document.getElementById('accStart').value = acc ? acc.start : wallet.today;
    document.getElementById('accDeleteBtn').classList.toggle('hidden', !acc);
    showFormError('accountError', '');
    openWModal('accountModal');
    if (!isTouchDevice()) document.getElementById('accName').focus();
}

async function submitAccountForm(e) {
    e.preventDefault();
    const initialInput = document.getElementById('accInitial');
    const initial = initialInput.value.trim() ? parseEuro(initialInput.value, { allowNegative: true }) : 0;
    if (initial === null) {
        initialInput.setCustomValidity('Importo non valido, es. 250,00');
        initialInput.reportValidity();
        return;
    }
    const btn = document.getElementById('accSubmit');
    btn.disabled = true;
    try {
        await walletPost('/_wallet/account', {
            id: editingAccount ? editingAccount.id : '',
            name: document.getElementById('accName').value.trim(),
            initial,
            start: document.getElementById('accStart').value,
        });
        closeWModal('accountModal');
        if (accountThenTx) openTxForm('in');
    } catch (err) {
        showFormError('accountError', err.message);
    } finally {
        btn.disabled = false;
    }
}

async function deleteAccount() {
    if (!editingAccount) return;
    const n = wallet.transactions.filter(t => t.account === editingAccount.id).length;
    const msg = n
        ? `Eliminare "${editingAccount.name}" e le sue ${n} transazioni? Non si può annullare.`
        : `Eliminare "${editingAccount.name}"?`;
    if (!confirm(msg)) return;
    try {
        await walletPost('/_wallet/account/delete', { id: editingAccount.id });
        closeWModal('accountModal');
    } catch (err) {
        showFormError('accountError', err.message);
    }
}

// Tutte le transazioni, divise per mese con il totale netto di ogni mese
function renderAllTransactions() {
    const account = document.getElementById('txAccountFilter').value;
    const list = wallet.transactions.filter(t => !account || t.account === account);
    // L'esportazione segue il filtro: tutti i saldi o solo quello scelto
    document.getElementById('txExportLink').href = '/_wallet/export.csv' + (account ? `?account=${encodeURIComponent(account)}` : '');
    const box = document.getElementById('allTxList');
    if (!list.length) {
        box.innerHTML = '<p class="text-sm text-purple-300/60 text-center py-6">Nessuna transazione.</p>';
        return;
    }
    const groups = [];
    list.forEach(t => {
        const mk = monthKey(t.date);
        if (!groups.length || groups[groups.length - 1].month !== mk) groups.push({ month: mk, items: [] });
        groups[groups.length - 1].items.push(t);
    });
    box.innerHTML = groups.map(g => {
        const net = g.items.reduce((s, t) => s + t.amount, 0);
        return `
            <section class="mb-3">
                <div class="flex items-center justify-between px-1 py-1.5 text-xs border-b border-purple-900/60">
                    <span class="font-semibold uppercase tracking-wider text-purple-300/70">${capitalize(fmtDate(g.month + '-01', { month: 'long', year: 'numeric' }))}</span>
                    <span class="tabular-nums text-purple-200/80">netto ${eurSigned(net)}</span>
                </div>
                <ul class="divide-y divide-purple-900/40">${g.items.map(t => txRow(t, true, true)).join('')}</ul>
            </section>`;
    }).join('');
    bindTxRows(box);
}

// --- Avvio ---
function renderAll() {
    renderAccounts();
    renderDonut('donutNow', 'monthNowLabel', monthKey(wallet.today));
    renderDonut('donutPrev', 'monthPrevLabel', shiftMonthKey(wallet.today, -1));
    renderPeriodChips();
    renderLine();
    renderBars();
    renderRecent();
}

async function loadWallet() {
    const res = await apiFetch('/_wallet/data');
    if (!res.ok) {
        document.querySelector('main').innerHTML = '<p class="text-sm text-rose-300 p-6 text-center col-span-full">Impossibile caricare il wallet.</p>';
        return;
    }
    wallet = await res.json();
    renderAll();
}

// I grafici si ridisegnano quando cambia la larghezza (rotazione del telefono, finestra ridimensionata)
let resizeTimer = null;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (wallet.today) { renderLine(); renderBars(); } }, 120);
});

// Esc chiude la finestra più in alto
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const top = topWModal();
    if (top) closeWModal(top.id);
});

loadWallet();
