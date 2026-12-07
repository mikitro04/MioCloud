// Pagina del calendario: vista del mese, agenda dei prossimi impegni, eventi e tipi con colori

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const AGENDA_DAYS = 365;          // quanto avanti guarda l'agenda
const MAX_CHIPS = 3;              // eventi mostrati per giorno nella griglia (gli altri: "+N")

let viewMonth = null;             // primo giorno del mese mostrato
let types = [];
let monthEvents = [];
let currentEvent = null;          // evento aperto nel dettaglio
let editingUid = null;            // evento in modifica nel modulo (null = nuovo)
let typesDraft = [];

// --- Date ---

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => { const [y, m, d] = k.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const todayKey = () => dateKey(new Date());
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmt = (d, opts) => d.toLocaleDateString('it-IT', opts);

// Giorni (chiavi YYYY-MM-DD) occupati da un evento
function eventDays(ev) {
    const first = parseKey(ev.start);
    let last;
    if (ev.all_day) {
        last = addDays(parseKey(ev.end), -1);          // la fine è esclusa
    } else {
        last = parseKey(ev.end);
        if (ev.end.slice(11) === '00:00' && ev.end > ev.start) last = addDays(last, -1);  // finisce a mezzanotte
    }
    if (last < first) last = first;
    const days = [];
    for (let d = first; d <= last && days.length < 400; d = addDays(d, 1)) days.push(dateKey(d));
    return days;
}

function timeLabel(ev) {
    if (ev.all_day) return 'Tutto il giorno';
    const s = ev.start.slice(11), e = ev.end.slice(11);
    return ev.end > ev.start ? `${s} – ${e}` : s;
}

// --- Colori ---

function typeOf(ev) {
    return types.find(t => t.id === ev.type) || types[0] || { name: '', color: '#c4b5fd' };
}

// Testo scuro sui colori chiari, chiaro su quelli scuri
function textOn(hex) {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#1a0b2e' : '#ffffff';
}

// --- Dati ---

async function fetchEvents(startDate, endDate) {
    const res = await apiFetch(`/_calendar/events?start=${dateKey(startDate)}&end=${dateKey(endDate)}`);
    if (!res.ok) throw new Error('Impossibile leggere il calendario');
    const data = await res.json();
    types = data.types;
    return data.events;
}

async function refresh() {
    await Promise.all([renderMonth(), renderAgenda()]);
}

// --- Vista del mese ---

function shiftMonth(n) {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + n, 1);
    renderMonth();
}

function goToday() {
    const t = new Date();
    viewMonth = new Date(t.getFullYear(), t.getMonth(), 1);
    renderMonth();
}

// Posizione verticale (corsia) di ogni evento in una settimana: un evento di più giorni
// tiene la stessa corsia per tutta la settimana, così diventa un'unica barra
function layoutWeek(weekKeys, byDay) {
    const seen = new Map();
    weekKeys.forEach((k, col) => (byDay[k] || []).forEach(ev => {
        if (!seen.has(ev.id)) seen.set(ev.id, { ev, from: col, to: col });
        else seen.get(ev.id).to = col;
    }));
    const items = [...seen.values()].map(it => ({ ...it, days: eventDays(it.ev) }));
    // Prima gli eventi di più giorni (i più lunghi in alto), poi quelli di tutto il giorno, poi quelli con orario
    items.sort((a, b) =>
        ((b.days.length > 1) - (a.days.length > 1)) || (a.from - b.from) || ((b.to - b.from) - (a.to - a.from)) ||
        (b.ev.all_day - a.ev.all_day) || a.ev.start.localeCompare(b.ev.start));

    const used = weekKeys.map(() => new Set());
    items.forEach(it => {
        let lane = 0;
        while (true) {
            let free = true;
            for (let c = it.from; c <= it.to; c++) if (used[c].has(lane)) { free = false; break; }
            if (free) break;
            lane++;
        }
        it.lane = lane;
        for (let c = it.from; c <= it.to; c++) used[c].add(lane);
    });
    return items;
}

function monthBar(it, weekKeys, monthIndex) {
    const ev = it.ev;
    const t = typeOf(ev);
    const firstKey = it.days[0], lastKey = it.days[it.days.length - 1];
    const startsHere = weekKeys[it.from] === firstKey;     // inizia in questa settimana
    const endsHere = weekKeys[it.to] === lastKey;          // finisce in questa settimana
    const multi = it.days.length > 1;
    const place = `grid-column:${it.from + 1} / ${it.to + 2};grid-row:${it.lane + 1}`;
    const outside = parseKey(weekKeys[it.from]).getMonth() !== monthIndex && parseKey(weekKeys[it.to]).getMonth() !== monthIndex;
    const fade = outside ? 'opacity-45' : '';

    if (ev.all_day || multi) {
        // Barra piena; i lati che continuano nella settimana precedente/successiva restano dritti, con una freccia
        const round = `${startsHere ? 'rounded-l-md ml-1' : 'rounded-l-none'} ${endsHere ? 'rounded-r-md mr-1' : 'rounded-r-none'}`;
        const color = textOn(t.color);
        const time = !ev.all_day && startsHere ? `<span class="opacity-75 mr-1">${ev.start.slice(11)}</span>` : '';
        const tip = `${ev.title} · ${multi ? fmt(parseKey(firstKey), { day: 'numeric', month: 'short' }) + ' → ' + fmt(parseKey(lastKey), { day: 'numeric', month: 'short' }) : timeLabel(ev)}`;
        return `<button data-id="${escapeHtml(ev.id)}" style="${place};background:${t.color};color:${color}"
                    class="cal-bar ${round} ${fade} pointer-events-auto flex items-center min-w-0 text-[11px] font-medium px-1.5 hover:brightness-110 transition"
                    title="${escapeHtml(tip)}">
                    ${startsHere ? '' : '<span class="mr-1 opacity-70">‹</span>'}${time}<span class="truncate">${escapeHtml(ev.title)}</span>
                    ${endsHere ? '' : '<span class="ml-auto pl-1 opacity-70">›</span>'}
                </button>`;
    }
    return `<button data-id="${escapeHtml(ev.id)}" style="${place}"
                class="cal-bar ${fade} pointer-events-auto mx-1 flex items-center gap-1 min-w-0 text-[11px] px-1 rounded hover:bg-purple-900/60 text-purple-100 transition"
                title="${escapeHtml(timeLabel(ev) + ' · ' + ev.title)}">
                <span class="w-2 h-2 rounded-full shrink-0" style="background:${t.color}"></span>
                <span class="text-purple-300/80 shrink-0 tabular-nums">${ev.start.slice(11)}</span>
                <span class="truncate">${escapeHtml(ev.title)}</span>
            </button>`;
}

async function renderMonth() {
    const month = viewMonth;
    const gridStart = addDays(month, -((month.getDay() + 6) % 7));   // lunedì della prima settimana
    const gridEnd = addDays(gridStart, 42);
    document.getElementById('monthTitle').innerText = capitalize(fmt(month, { month: 'long', year: 'numeric' }));

    let events;
    try {
        events = await fetchEvents(gridStart, gridEnd);
    } catch {
        document.getElementById('monthGrid').innerHTML =
            '<div class="flex-1 bg-[#120a1c] flex items-center justify-center text-rose-300 text-sm">Impossibile leggere il calendario.</div>';
        return;
    }
    if (month !== viewMonth) return;   // nel frattempo si è cambiato mese
    monthEvents = events;
    renderLegend();

    const byDay = {};
    events.forEach(ev => eventDays(ev).forEach(k => (byDay[k] = byDay[k] || []).push(ev)));

    const today = todayKey();
    const weeks = [];
    for (let w = 0; w < 6; w++) {
        const weekKeys = Array.from({ length: 7 }, (_, c) => dateKey(addDays(gridStart, w * 7 + c)));
        const items = layoutWeek(weekKeys, byDay);
        const visible = items.filter(it => it.lane < MAX_CHIPS);

        const cells = weekKeys.map((key, c) => {
            const d = parseKey(key);
            const inMonth = d.getMonth() === month.getMonth();
            const list = byDay[key] || [];
            const hidden = items.filter(it => it.lane >= MAX_CHIPS && it.from <= c && it.to >= c).length;
            // Giorno festivo (Natale, Pasqua, ...): numero rosso, come la domenica
            const publicHoliday = list.find(ev => ev.public_holiday);
            const more = hidden ? `<span class="hidden sm:block mt-auto text-[11px] text-purple-300/70 px-1 pb-0.5">+${hidden} altr${hidden === 1 ? 'o' : 'i'}</span>` : '';
            // Sul telefono, al posto dei nomi, un pallino colorato per evento
            const dots = list.length
                ? `<div class="sm:hidden flex flex-wrap justify-center gap-0.5 mt-1">${list.slice(0, 6).map(ev => `<span class="w-1.5 h-1.5 rounded-full" style="background:${typeOf(ev).color}"></span>`).join('')}</div>` : '';
            return `
                <div data-day="${key}" class="cal-day bg-[#120a1c] hover:bg-[#1a0f29] p-1 sm:p-1.5 flex flex-col min-h-0 cursor-pointer transition overflow-hidden">
                    <div class="flex justify-center sm:justify-start ${inMonth ? '' : 'opacity-40'}">
                        <span ${publicHoliday ? `title="${escapeHtml(publicHoliday.title)} · giorno festivo"` : ''} class="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full text-xs sm:text-sm ${key === today
                            ? 'bg-violet-600 text-white font-bold ring-2 ring-violet-300/50'
                            : publicHoliday ? 'text-rose-400 font-bold'
                            : (c === 6 ? 'text-rose-300/80' : c === 5 ? 'text-fuchsia-200/80' : 'text-purple-100')}">${d.getDate()}</span>
                    </div>
                    ${dots}${more}
                </div>`;
        }).join('');

        weeks.push(`
            <div class="cal-week relative grid grid-cols-7 gap-px flex-1 min-h-0">
                ${cells}
                <div class="cal-bars hidden sm:grid absolute inset-x-0 grid-cols-7 gap-x-px gap-y-0.5 pointer-events-none">
                    ${visible.map(it => monthBar(it, weekKeys, month.getMonth())).join('')}
                </div>
            </div>`);
    }

    const grid = document.getElementById('monthGrid');
    grid.innerHTML = weeks.join('');
    grid.querySelectorAll('.cal-day').forEach(cell => {
        cell.onclick = () => openDay(cell.dataset.day, byDay[cell.dataset.day] || []);
    });
    grid.querySelectorAll('.cal-bar').forEach(bar => {
        bar.onclick = (e) => {
            e.stopPropagation();
            openEvent(monthEvents.find(ev => ev.id === bar.dataset.id));
        };
    });
}

function renderLegend() {
    document.getElementById('typeLegend').innerHTML = types.map(t =>
        `<span class="flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full" style="background:${t.color}"></span>${escapeHtml(t.name)}</span>`
    ).join('') + `<span class="ml-auto hidden sm:flex items-center gap-3 text-purple-400/60">
        <span class="flex items-center gap-1"><span class="w-4 h-2.5 rounded-sm bg-purple-300/70"></span>tutto il giorno</span>
        <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-purple-300/70"></span>con orario</span></span>`;
}

// --- Agenda (colonna a sinistra) ---

function agendaItem(ev, dayKey) {
    const t = typeOf(ev);
    const days = eventDays(ev);
    let when = ev.public_holiday ? 'Giorno festivo' : timeLabel(ev);
    if (days.length > 1) {
        const last = parseKey(days[days.length - 1]);
        when = (ev.all_day ? 'Tutto il giorno' : timeLabel(ev)) + ` · fino a ${fmt(last, { day: 'numeric', month: 'short' })}`;
        if (dayKey !== days[0]) when = `In corso · fino a ${fmt(last, { day: 'numeric', month: 'short' })}`;
    }
    const badge = ev.all_day
        ? `<span class="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded" style="background:${t.color};color:${textOn(t.color)}">${ev.public_holiday ? 'Festivo' : 'Giornata'}</span>`
        : `<span class="text-xs font-semibold text-purple-100 tabular-nums">${ev.start.slice(11)}</span>`;
    return `
        <button data-id="${escapeHtml(ev.id)}" class="agenda-item w-full text-left flex items-stretch gap-3 rounded-lg px-2.5 py-2 hover:bg-purple-900/40 transition">
            <span class="w-1 rounded-full shrink-0" style="background:${t.color}"></span>
            <span class="min-w-0 flex-1">
                <span class="flex items-center gap-2">${badge}<span class="truncate text-sm font-medium text-purple-50">${escapeHtml(ev.title)}</span></span>
                <span class="block text-xs text-purple-300/70 truncate mt-0.5">${escapeHtml(when)}${ev.location ? ' · ' + escapeHtml(ev.location.split('\n')[0]) : ''}</span>
            </span>
        </button>`;
}

// Filtro per tipo dell'agenda: insieme dei tipi da mostrare (vuoto = tutti), ricordato dal browser
let agendaFilter = new Set(JSON.parse(localStorage.getItem('calAgendaFilter') || '[]'));
let agendaEvents = [];

async function renderAgenda() {
    const start = parseKey(todayKey());
    try {
        agendaEvents = await fetchEvents(start, addDays(start, AGENDA_DAYS));
    } catch {
        document.getElementById('agenda').innerHTML = '<p class="text-sm text-rose-300 px-2">Impossibile leggere il calendario.</p>';
        return;
    }
    // Tipi eliminati nel frattempo: non restano nel filtro
    agendaFilter = new Set([...agendaFilter].filter(id => types.some(t => t.id === id)));
    drawAgenda();
}

function drawAgenda() {
    const box = document.getElementById('agenda');
    const start = parseKey(todayKey());
    const filtering = agendaFilter.size > 0;
    const events = filtering ? agendaEvents.filter(ev => agendaFilter.has(typeOf(ev).id)) : agendaEvents;
    renderFilterMenu();

    // Oggi: tutti gli eventi in corso; giorni successivi: gli eventi che iniziano quel giorno
    const today = todayKey();
    const byDay = {};
    events.forEach(ev => {
        const days = eventDays(ev);
        const key = days.includes(today) ? today : days[0];
        if (key >= today) (byDay[key] = byDay[key] || []).push(ev);
    });
    const order = (list) => list.sort((a, b) => (b.all_day - a.all_day) || a.start.localeCompare(b.start));

    const html = [];
    if (filtering) {
        const names = types.filter(t => agendaFilter.has(t.id)).map(t =>
            `<span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-full" style="background:${t.color}"></span>${escapeHtml(t.name)}</span>`).join(', ');
        html.push(`<div class="flex items-center justify-between gap-2 text-xs text-purple-300/80 bg-purple-950/50 border border-purple-800/50 rounded-lg px-2.5 py-1.5">
                       <span class="min-w-0">Filtro: ${names}</span>
                       <button onclick="clearAgendaFilter()" class="shrink-0 text-violet-300 hover:text-white">Rimuovi</button>
                   </div>`);
    }

    const todayList = order(byDay[today] || []);
    html.push(`
        <section>
            <div class="flex items-baseline justify-between px-1 pb-1.5">
                <h3 class="text-sm font-bold text-violet-300">Oggi</h3>
                <span class="text-xs text-purple-300/80">${escapeHtml(capitalize(fmt(start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })))}</span>
            </div>
            <div class="bg-violet-950/30 border border-violet-800/40 rounded-xl p-1 space-y-0.5">
                ${todayList.length ? todayList.map(ev => agendaItem(ev, today)).join('')
                    : `<p class="text-sm text-purple-300/60 px-3 py-3 text-center">${filtering ? 'Nessun impegno di questo tipo per oggi' : 'Nessun impegno per oggi'}</p>`}
            </div>
        </section>`);

    let lastMonth = `${start.getFullYear()}-${start.getMonth()}`;
    const nextDays = Object.keys(byDay).filter(k => k > today).sort();
    nextDays.forEach(key => {
        const d = parseKey(key);
        const monthId = `${d.getFullYear()}-${d.getMonth()}`;
        if (monthId !== lastMonth) {
            lastMonth = monthId;
            html.push(`<div class="pt-1 px-1 text-[11px] font-semibold uppercase tracking-wider text-purple-400/50 border-t border-purple-900/50">${escapeHtml(capitalize(fmt(d, { month: 'long', year: 'numeric' })))}</div>`);
        }
        const tomorrow = key === dateKey(addDays(start, 1));
        html.push(`
            <section>
                <h3 class="px-1 pb-1 text-xs font-semibold text-purple-200">${tomorrow ? 'Domani · ' : ''}${escapeHtml(capitalize(fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })))}</h3>
                <div class="space-y-0.5">${order(byDay[key]).map(ev => agendaItem(ev, key)).join('')}</div>
            </section>`);
    });
    if (nextDays.length === 0) {
        html.push(`<p class="text-xs text-purple-400/50 px-1">Nessun altro impegno${filtering ? ' di questo tipo' : ''} nei prossimi 12 mesi.</p>`);
    }

    box.innerHTML = html.join('');
    box.querySelectorAll('.agenda-item').forEach(btn => {
        btn.onclick = () => openEvent(events.find(ev => ev.id === btn.dataset.id));
    });
}

// --- Filtri ---

function isFilterMenuOpen() {
    return document.getElementById('filterMenu').classList.contains('open');
}

function toggleFilterMenu(force) {
    const open = typeof force === 'boolean' ? force : !isFilterMenuOpen();
    if (open) { renderFilterMenu(); toggleSearchResults(false); }
    document.getElementById('filterMenu').classList.toggle('open', open);
    document.getElementById('filterBtn').setAttribute('aria-expanded', String(open));
}

function renderFilterMenu() {
    const counts = {};
    agendaEvents.forEach(ev => { const id = typeOf(ev).id; counts[id] = (counts[id] || 0) + 1; });
    document.getElementById('filterList').innerHTML = types.map(t => {
        const on = agendaFilter.has(t.id);
        return `<button data-type="${escapeHtml(t.id)}" class="filter-opt w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-sm text-left transition ${on ? 'bg-violet-600/25' : 'hover:bg-purple-900/50'}">
                    <span class="w-4 h-4 rounded flex items-center justify-center shrink-0 border" style="border-color:${t.color};background:${on ? t.color : 'transparent'}">
                        ${on ? `<svg class="w-3 h-3" fill="none" stroke="${textOn(t.color)}" stroke-width="3" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"></path></svg>` : ''}
                    </span>
                    <span class="flex-1 truncate text-purple-100">${escapeHtml(t.name)}</span>
                    <span class="text-[11px] text-purple-400/60 tabular-nums">${counts[t.id] || 0}</span>
                </button>`;
    }).join('');
    document.querySelectorAll('.filter-opt').forEach(btn => {
        btn.onclick = () => {
            const id = btn.dataset.type;
            agendaFilter.has(id) ? agendaFilter.delete(id) : agendaFilter.add(id);
            saveAgendaFilter();
        };
    });

    // Sul pulsante: i colori dei tipi scelti
    const badge = document.getElementById('filterBadge');
    const chosen = types.filter(t => agendaFilter.has(t.id));
    badge.innerHTML = chosen.slice(0, 4).map(t => `<span class="w-2.5 h-2.5 rounded-full ring-1 ring-[#130a1f]" style="background:${t.color}"></span>`).join('');
    badge.classList.toggle('hidden', chosen.length === 0);
    badge.classList.toggle('flex', chosen.length > 0);
}

function saveAgendaFilter() {
    localStorage.setItem('calAgendaFilter', JSON.stringify([...agendaFilter]));
    drawAgenda();
}

function clearAgendaFilter() {
    agendaFilter.clear();
    saveAgendaFilter();
}

// --- Ricerca per nome ---

let searchTimer = null;
let searchRequest = 0;
let searchResults = [];

function toggleSearchResults(open) {
    document.getElementById('searchResults').classList.toggle('open', open);
}

function onSearchInput() {
    clearTimeout(searchTimer);
    const q = document.getElementById('searchInput').value.trim();
    if (q.length < 2) {
        toggleSearchResults(false);
        return;
    }
    searchTimer = setTimeout(() => runSearch(q), 200);
}

// Evidenzia la parola cercata nel titolo (anche se scritta con o senza accenti)
function highlight(title, q) {
    const plain = (str) => str.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const idx = plain(title).indexOf(plain(q));
    if (idx < 0 || plain(title).length !== title.length) return escapeHtml(title);
    return escapeHtml(title.slice(0, idx)) + `<mark class="cal-mark">${escapeHtml(title.slice(idx, idx + q.length))}</mark>` + escapeHtml(title.slice(idx + q.length));
}

async function runSearch(q) {
    const id = ++searchRequest;
    const res = await apiFetch(`/_calendar/search?q=${encodeURIComponent(q)}&today=${todayKey()}`);
    if (id !== searchRequest || !res.ok) return;
    searchResults = (await res.json()).results;
    const box = document.getElementById('searchResults');
    toggleFilterMenu(false);

    if (searchResults.length === 0) {
        box.innerHTML = `<p class="text-sm text-purple-300/60 text-center py-4">Nessun evento trovato per “${escapeHtml(q)}”</p>`;
    } else {
        let lastGroup = null;
        box.innerHTML = searchResults.map(ev => {
            const t = typeOf(ev);
            const first = parseKey(ev.start);
            const group = ev.when === 'past' ? 'Passati' : 'In arrivo';
            const header = group !== lastGroup
                ? `<div class="px-2 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-purple-400/60">${group}</div>` : '';
            lastGroup = group;
            const date = capitalize(fmt(first, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
            return `${header}
                <button data-id="${escapeHtml(ev.id)}" class="search-item w-full text-left flex items-stretch gap-2.5 rounded-lg px-2 py-1.5 hover:bg-purple-900/50 transition ${ev.when === 'past' ? 'opacity-70' : ''}">
                    <span class="w-1 rounded-full shrink-0" style="background:${t.color}"></span>
                    <span class="min-w-0 flex-1">
                        <span class="block truncate text-sm text-purple-50">${highlight(ev.title, q)}</span>
                        <span class="block text-xs text-purple-300/70 truncate">${escapeHtml(date)} · ${escapeHtml(timeLabel(ev))}${ev.recurring ? ' · si ripete' : ''}</span>
                    </span>
                </button>`;
        }).join('');
        box.querySelectorAll('.search-item').forEach(btn => {
            btn.onclick = () => showSearchResult(searchResults.find(ev => ev.id === btn.dataset.id));
        });
    }
    toggleSearchResults(true);
}

// Porta il calendario al mese dell'evento e ne apre il dettaglio
async function showSearchResult(ev) {
    if (!ev) return;
    toggleSearchResults(false);
    document.getElementById('searchInput').blur();
    const d = parseKey(ev.start);
    viewMonth = new Date(d.getFullYear(), d.getMonth(), 1);
    await renderMonth();
    openEvent(monthEvents.find(m => m.id === ev.id) || ev);
}

document.getElementById('searchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && searchResults.length && document.getElementById('searchResults').classList.contains('open')) {
        e.preventDefault();
        showSearchResult(searchResults[0]);
    }
});

// Clic fuori dalle tendine: si chiudono
document.addEventListener('click', (e) => {
    if (!e.target.closest('#searchBox')) toggleSearchResults(false);
    if (isFilterMenuOpen() && !e.target.closest('#filterMenu') && !e.target.closest('#filterBtn')) toggleFilterMenu(false);
});

// --- Finestre ---

function openModal(id) {
    const m = document.getElementById(id);
    m.classList.remove('hidden');
    m.classList.add('flex');
}

function closeModal(id) {
    const m = document.getElementById(id);
    m.classList.add('hidden');
    m.classList.remove('flex');
}

function topModal() {
    // L'ultima finestra aperta nell'ordine della pagina (le più "alte" sono dichiarate dopo)
    const open = [...document.querySelectorAll('.cal-modal')].filter(m => !m.classList.contains('hidden'));
    return open.sort((a, b) => getComputedStyle(b).zIndex - getComputedStyle(a).zIndex)[0];
}

window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const results = document.getElementById('searchResults');
    if (results.classList.contains('open')) {
        toggleSearchResults(false);
        return;
    }
    if (document.activeElement === document.getElementById('searchInput')) {
        document.getElementById('searchInput').value = '';
        document.activeElement.blur();
        return;
    }
    if (isFilterMenuOpen()) {
        toggleFilterMenu(false);
        return;
    }
    const m = topModal();
    if (m) closeModal(m.id);
});

function typeOptions(selected) {
    return types.map(t => `<option value="${escapeHtml(t.id)}" ${t.id === selected ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('');
}

function linkify(text) {
    return escapeHtml(text).replace(/https?:\/\/[^\s<]+/g, url =>
        `<a href="${url}" target="_blank" rel="noopener noreferrer" class="text-violet-300 underline break-all">${url}</a>`);
}

// Dettaglio di un evento
function openEvent(ev) {
    if (!ev) return;
    currentEvent = ev;
    const t = typeOf(ev);
    document.getElementById('eventColor').style.background = t.color;
    document.getElementById('eventTitle').innerText = ev.title;

    const days = eventDays(ev);
    const first = parseKey(days[0]);
    const last = parseKey(days[days.length - 1]);
    const long = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
    let when = capitalize(fmt(first, long));
    if (days.length > 1) when += ` → ${fmt(last, long)}`;
    when += ev.all_day ? ' · Tutto il giorno' : ` · ${timeLabel(ev)}`;
    if (ev.holiday) {
        when += ev.public_holiday ? ' · giorno festivo' : '';
    } else if (ev.recurring) {
        const rep = { daily: 'ogni giorno', weekly: 'ogni settimana', monthly: 'ogni mese', yearly: 'ogni anno' }[ev.repeat];
        when += rep ? ` · si ripete ${rep}` : ' · evento ricorrente';
    }
    document.getElementById('eventWhen').innerText = when;

    const loc = document.getElementById('eventLocation');
    loc.innerHTML = ev.location ? '📍 ' + linkify(ev.location) : '';
    loc.classList.toggle('hidden', !ev.location);
    const desc = document.getElementById('eventDescription');
    desc.innerHTML = ev.description ? linkify(ev.description) : '';
    desc.classList.toggle('hidden', !ev.description);

    document.getElementById('eventType').innerHTML = typeOptions(ev.type);
    document.getElementById('eventSource').innerText = ev.local
        ? 'Creato dal sito'
        : ev.holiday
            ? `${ev.public_holiday ? 'Giorno festivo nazionale' : 'Ricorrenza'} · calcolata automaticamente ogni anno · si può cambiare solo il tipo`
            : `Importato da Google Calendar (${ev.source}) · si può cambiare solo il tipo`;
    const actions = document.getElementById('eventActions');
    actions.classList.toggle('hidden', !ev.local);
    actions.classList.toggle('flex', ev.local);
    openModal('eventModal');
}

async function changeEventType() {
    if (!currentEvent) return;
    const type = document.getElementById('eventType').value;
    const body = currentEvent.local ? localEventBody(currentEvent, type) : { uid: currentEvent.uid, type };
    const res = await apiFetch('/_calendar/event', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error || 'Impossibile cambiare il tipo.');
        return;
    }
    currentEvent.type = type;
    document.getElementById('eventColor').style.background = typeOf(currentEvent).color;
    refresh();
}

// Dati di un evento del sito nel formato richiesto dal server (fine dei giorni interi inclusa)
// Per gli eventi ripetuti vale per tutta la serie: date e orari sono quelli della prima occorrenza
function localEventBody(ev, type = ev.type) {
    const s = ev.series || ev;
    const end = ev.all_day ? dateKey(addDays(parseKey(s.end), -1)) : s.end;
    return {
        uid: ev.uid, title: ev.title, type, all_day: ev.all_day, start: s.start, end,
        location: ev.location, description: ev.description, repeat: ev.repeat
    };
}

async function deleteCurrentEvent() {
    if (!currentEvent || !currentEvent.local) return;
    const msg = currentEvent.recurring
        ? `Eliminare "${currentEvent.title}" e tutte le sue ripetizioni?`
        : `Eliminare "${currentEvent.title}"?`;
    if (!confirm(msg)) return;
    const res = await apiFetch('/_calendar/event/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uid: currentEvent.uid })
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Impossibile eliminare l'evento.");
        return;
    }
    closeModal('eventModal');
    refresh();
}

// Tutti gli eventi di un giorno
function openDay(key, list) {
    document.getElementById('dayTitle').innerText = capitalize(fmt(parseKey(key), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
    const box = document.getElementById('dayList');
    const sorted = [...list].sort((a, b) => (b.all_day - a.all_day) || a.start.localeCompare(b.start));
    box.innerHTML = sorted.length ? sorted.map(ev => agendaItem(ev, key)).join('')
        : '<p class="text-sm text-purple-300/60 text-center py-4">Nessun impegno</p>';
    box.querySelectorAll('.agenda-item').forEach(btn => {
        btn.onclick = () => openEvent(list.find(ev => ev.id === btn.dataset.id));
    });
    document.getElementById('dayAddBtn').onclick = () => { closeModal('dayModal'); openEventForm(null, key); };
    openModal('dayModal');
}

// --- Modulo nuovo / modifica evento ---

function updateFormTimes() {
    const allDay = document.getElementById('fAllDay').checked;
    document.querySelectorAll('.cal-time').forEach(el => el.classList.toggle('invisible', allDay));
    document.getElementById('fStartTime').required = !allDay;
    document.getElementById('fEndTime').required = !allDay;
}

function syncEndDate() {
    const s = document.getElementById('fStartDate').value;
    const e = document.getElementById('fEndDate');
    if (s && (!e.value || e.value < s)) e.value = s;
}

function openEventForm(ev = null, dayKey = null) {
    editingUid = ev ? ev.uid : null;
    document.getElementById('formTitle').innerText = ev ? 'Modifica evento' : 'Nuovo evento';
    document.getElementById('formError').classList.add('hidden');
    document.getElementById('fType').innerHTML = typeOptions(ev ? ev.type : (types.find(t => t.id === 'generici') || types[0] || {}).id);

    const day = dayKey || todayKey();
    const now = new Date();
    const nextHour = `${pad(Math.min(now.getHours() + 1, 22))}:00`;
    const afterThat = `${pad(Math.min(now.getHours() + 2, 23))}:00`;

    document.getElementById('fTitle').value = ev ? ev.title : '';
    document.getElementById('fAllDay').checked = ev ? ev.all_day : false;
    document.getElementById('fStartDate').value = ev ? ev.start.slice(0, 10) : day;
    document.getElementById('fStartTime').value = ev && !ev.all_day ? ev.start.slice(11) : nextHour;
    document.getElementById('fEndDate').value = ev
        ? (ev.all_day ? dateKey(addDays(parseKey(ev.end), -1)) : ev.end.slice(0, 10)) : day;
    document.getElementById('fEndTime').value = ev && !ev.all_day ? ev.end.slice(11) : afterThat;
    document.getElementById('fRepeat').value = ev ? (ev.repeat || '') : '';
    document.getElementById('fLocation').value = ev ? ev.location : '';
    document.getElementById('fDescription').value = ev ? ev.description : '';
    updateFormTimes();
    openModal('formModal');
    if (!isTouchDevice()) document.getElementById('fTitle').focus();
}

function editCurrentEvent() {
    if (!currentEvent || !currentEvent.local) return;
    const ev = currentEvent;
    closeModal('eventModal');
    // Gli eventi ripetuti si modificano a partire dalla prima occorrenza della serie
    openEventForm(ev.series ? { ...ev, ...ev.series } : ev);
}

async function submitEventForm(e) {
    e.preventDefault();
    const allDay = document.getElementById('fAllDay').checked;
    const sd = document.getElementById('fStartDate').value, ed = document.getElementById('fEndDate').value;
    const body = {
        uid: editingUid || '',
        title: document.getElementById('fTitle').value.trim(),
        type: document.getElementById('fType').value,
        all_day: allDay,
        start: allDay ? sd : `${sd}T${document.getElementById('fStartTime').value}`,
        end: allDay ? ed : `${ed}T${document.getElementById('fEndTime').value}`,
        repeat: document.getElementById('fRepeat').value,
        location: document.getElementById('fLocation').value.trim(),
        description: document.getElementById('fDescription').value.trim(),
    };
    const err = document.getElementById('formError');
    if (body.end < body.start) {
        err.innerText = "La fine deve essere dopo l'inizio.";
        err.classList.remove('hidden');
        return;
    }
    const btn = document.getElementById('formSubmit');
    btn.disabled = true;
    try {
        const res = await apiFetch('/_calendar/event', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            err.innerText = data.error || 'Impossibile salvare.';
            err.classList.remove('hidden');
            return;
        }
        closeModal('formModal');
        viewMonth = new Date(parseKey(sd).getFullYear(), parseKey(sd).getMonth(), 1);
        refresh();
    } finally {
        btn.disabled = false;
    }
}

// --- Tipi ---

function openTypesModal() {
    typesDraft = types.map(t => ({ ...t }));
    document.getElementById('typesError').classList.add('hidden');
    renderTypesList();
    openModal('typesModal');
}

function renderTypesList() {
    const box = document.getElementById('typesList');
    box.innerHTML = typesDraft.map((t, i) => `
        <div class="flex items-center gap-2">
            <input type="color" value="${escapeHtml(t.color)}" data-i="${i}" data-f="color" class="type-field w-10 h-9 rounded-lg bg-transparent border border-purple-800/70 cursor-pointer shrink-0 p-0.5">
            <input value="${escapeHtml(t.name)}" maxlength="40" data-i="${i}" data-f="name" placeholder="Nome del tipo" class="type-field cal-input flex-1">
            <button data-del="${i}" title="Elimina tipo" class="w-9 h-9 shrink-0 rounded-lg text-rose-300 hover:bg-rose-950/50 border border-transparent hover:border-rose-700/50 text-lg leading-none" ${typesDraft.length <= 1 ? 'disabled style="opacity:.3"' : ''}>&times;</button>
        </div>`).join('');
    box.querySelectorAll('.type-field').forEach(inp => {
        inp.oninput = () => { typesDraft[inp.dataset.i][inp.dataset.f] = inp.value; };
    });
    box.querySelectorAll('[data-del]').forEach(btn => {
        btn.onclick = () => {
            if (typesDraft.length <= 1) return;
            typesDraft.splice(Number(btn.dataset.del), 1);
            renderTypesList();
        };
    });
}

function addTypeRow() {
    const palette = ['#f59e0b', '#38bdf8', '#f472b6', '#2dd4bf', '#a3e635', '#fb923c'];
    typesDraft.push({ id: '', name: '', color: palette[typesDraft.length % palette.length] });
    renderTypesList();
    const inputs = document.querySelectorAll('#typesList input[data-f="name"]');
    inputs[inputs.length - 1].focus();
}

async function saveTypes() {
    const err = document.getElementById('typesError');
    if (typesDraft.some(t => !t.name.trim())) {
        err.innerText = 'Ogni tipo deve avere un nome.';
        err.classList.remove('hidden');
        return;
    }
    const res = await apiFetch('/_calendar/types', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ types: typesDraft.map(t => ({ ...t, name: t.name.trim() })) })
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        err.innerText = data.error || 'Impossibile salvare i tipi.';
        err.classList.remove('hidden');
        return;
    }
    closeModal('typesModal');
    refresh();
}

// --- Avvio ---

document.getElementById('weekdayRow').innerHTML = WEEKDAYS.map((d, i) =>
    `<div class="${i >= 5 ? 'text-fuchsia-300/70' : 'text-purple-400/70'}">${d}</div>`).join('');
document.getElementById('headerIcon').innerHTML = calendarIcon('w-8 h-8');
goToday();
renderAgenda();

// Se la pagina resta aperta oltre la mezzanotte, l'agenda e l'icona passano al nuovo giorno
let lastDay = todayKey();
setInterval(() => {
    if (todayKey() !== lastDay) {
        lastDay = todayKey();
        document.getElementById('headerIcon').innerHTML = calendarIcon('w-8 h-8');
        refresh();
    }
}, 60 * 1000);
