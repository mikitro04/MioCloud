// Film & Serie: registro personale di film e serie visti (anche episodio per episodio),
// liste, uscite, cronologia e statistiche. Dati dei titoli da TMDB (tramite il server).

const SECTIONS = [
    { id: 'watching', label: 'In corso', icon: '📺' },
    { id: 'watchlist', label: 'Da vedere', icon: '🔖' },
    { id: 'watched', label: 'Visti', icon: '✅' },
    { id: 'upcoming', label: 'In uscita', icon: '📅' },
    { id: 'history', label: 'Cronologia', icon: '🕘' },
    { id: 'stats', label: 'Statistiche', icon: '📊' },
];
const STATUS = {
    tv: { watching: 'In corso', watchlist: 'Da vedere', paused: 'In pausa', dropped: 'Abbandonata', completed: 'Completata' },
    movie: { watchlist: 'Da vedere', watched: 'Visto' },
};
const SHOW_STATUS = { 'Returning Series': 'In corso', 'Ended': 'Conclusa', 'Canceled': 'Cancellata', 'In Production': 'In produzione', 'Planned': 'Annunciata', 'Pilot': 'Pilota' };
const ENDED = ['Ended', 'Canceled'];

let items = [];
let byKey = new Map();
let tmdbOk = true;
let today = '';
// Ogni sezione ha il suo indirizzo (/_media/watching, /_media/stats...); /_media apre l'ultima usata
const isSection = (id) => SECTIONS.some(s => s.id === id);
const sectionFromPath = () => location.pathname.replace(/^\/_media\/?/, '').replace(/\/$/, '');
let section = isSection(sectionFromPath()) ? sectionFromPath()
    : isSection(localStorage.getItem('mediaSection')) ? localStorage.getItem('mediaSection') : 'watching';
history.replaceState(null, '', `/_media/${section}${location.hash}`);
let kindFilter = localStorage.getItem('mediaKind') || 'all';
let searchResults = null;           // risultati della ricerca (null = nessuna ricerca in corso)
let searchTimer = null;
let searchSeq = 0;
let detail = null;                  // scheda aperta: { type, id, data, seasons: {n: dati}, open: Set }
let upcomingData = null;            // { mine, discover } della sezione "In uscita"
let historyLimit = 150;

// --- Utilità ---

const keyOf = (type, id) => `${type}:${id}`;
const pad = (n) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (k) => { const [y, m, d] = k.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };

function fmtDay(iso, withYear = false) {
    if (!iso) return '';
    const d = parseDay(iso);
    const opts = { weekday: 'short', day: 'numeric', month: 'short' };
    if (withYear || d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('it-IT', opts);
}

function relDay(iso) {
    const diff = Math.round((parseDay(iso) - parseDay(localDay())) / 86400000);
    if (diff === 0) return 'Oggi';
    if (diff === 1) return 'Domani';
    if (diff === -1) return 'Ieri';
    return fmtDay(iso);
}

function fmtHours(minutes) {
    const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
    if (!h) return `${m} min`;
    return m ? `${h} h ${m} min` : `${h} h`;
}

const epLabel = (s, e) => `S${s} E${e}`;

function posterImg(path, size, cls) {
    if (!path) return `<div class="${cls} bg-[#1f1033] flex items-center justify-center text-2xl text-purple-300/50">🎬</div>`;
    return `<img src="/_media/img/${size}/${encodeURIComponent(path.replace(/^\//, ''))}" loading="lazy" alt="" class="${cls} object-cover bg-[#1f1033]" onerror="this.style.visibility='hidden'">`;
}

function stars(n, cls = 'text-amber-300') {
    return n ? `<span class="${cls}" title="${n} su 5">${'★'.repeat(n)}<span class="opacity-30">${'★'.repeat(5 - n)}</span></span>` : '';
}

function toast(msg, ok = false) {
    let el = document.getElementById('toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'toast';
        el.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] text-white text-sm px-4 py-2.5 rounded-lg shadow-2xl transition-opacity max-w-[90vw]';
        document.body.appendChild(el);
    }
    el.classList.toggle('bg-rose-600', !ok);
    el.classList.toggle('bg-violet-600', ok);
    el.innerText = msg;
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; }, 3200);
}

// --- Episodi e avanzamento (come aired_episodes in media_store.py) ---

function airedEpisodes(meta) {
    const last = (meta && meta.last_aired) || {};
    if (!Number.isInteger(last.s) || !Number.isInteger(last.e)) return [];
    const out = [];
    (meta.seasons || []).filter(s => s.n >= 1).sort((a, b) => a.n - b.n).forEach(season => {
        const upTo = season.n < last.s ? season.count : season.n === last.s ? last.e : 0;
        for (let e = 1; e <= upTo; e++) out.push([season.n, e]);
    });
    return out;
}

function progressOf(item) {
    const seen = item.episodes || {};
    const aired = airedEpisodes(item.meta);
    const watchedAired = aired.filter(([s, e]) => seen[`${s}:${e}`]).length;
    const next = aired.find(([s, e]) => !seen[`${s}:${e}`]) || null;
    return { aired: aired.length, seen: watchedAired, total: Object.keys(seen).length, next };
}

// Ultima attività su un titolo (per ordinare: i più recenti prima)
function lastActivity(item) {
    let last = item.added || '';
    Object.values(item.episodes || {}).forEach(v => { if (v.at > last) last = v.at; });
    (item.watches || []).forEach(d => { if (d > last) last = d; });
    return last;
}

// --- Dati ---

async function getJSON(url) {
    const res = await apiFetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Operazione non riuscita.');
    return data;
}

function setLibrary(data) {
    items = data.items || [];
    tmdbOk = data.tmdb !== false;
    today = data.today || localDay();
    byKey = new Map(items.map(i => [keyOf(i.type, i.id), i]));
    document.getElementById('tokenWarning').classList.toggle('hidden', tmdbOk);
    renderNav();
    renderSection();
    if (detail) renderDetail();
}

async function post(url, body) {
    try {
        const res = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Operazione non riuscita.');
        setLibrary(data);
        return data;
    } catch (err) {
        toast(err.message);
        return null;
    }
}

async function loadLibrary() {
    try {
        setLibrary(await getJSON('/_media/data'));
    } catch (err) {
        document.getElementById('sectionBody').innerHTML = `<p class="text-rose-300 text-sm">${escapeHtml(err.message)}</p>`;
    }
}

// --- Navigazione tra le sezioni ---

function counts() {
    const c = { watching: 0, watchlist: 0, watched: 0 };
    items.forEach(i => {
        if (i.status === 'watching') c.watching++;
        else if (i.status === 'watchlist') c.watchlist++;
        else if (i.status === 'completed' || i.status === 'watched') c.watched++;
    });
    return c;
}

function renderNav() {
    const c = counts();
    document.getElementById('sectionNav').innerHTML = SECTIONS.map(s => {
        const active = !searchResults && section === s.id;
        return `<a href="/_media/${s.id}" onclick="if (!event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) { event.preventDefault(); setSection('${s.id}'); }" class="shrink-0 lg:w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-left transition border ${active
            ? 'bg-violet-600/25 text-white border-violet-500/40' : 'text-purple-100 hover:bg-purple-900/40 border-transparent'}">
                    <span class="w-5 text-center">${s.icon}</span><span class="flex-1 whitespace-nowrap">${s.label}</span>
                    <span class="text-[11px] text-purple-400/60 tabular-nums">${c[s.id] || ''}</span>
                </a>`;
    }).join('');
}

function setSection(id, push = true) {
    if (push && id !== section) history.pushState(null, '', `/_media/${id}`);
    section = id;
    localStorage.setItem('mediaSection', id);
    clearSearch();
    renderNav();
    renderSection();
    document.getElementById('mainPane').scrollTo?.(0, 0);
}

function kindChips() {
    const opts = [['all', 'Tutti'], ['movie', 'Film'], ['tv', 'Serie']];
    return `<div class="flex items-center gap-1" role="group" aria-label="Tipo">${opts.map(([id, label]) =>
        `<button onclick="setKind('${id}')" aria-pressed="${kindFilter === id}" class="w-chip">${label}</button>`).join('')}</div>`;
}

function setKind(id) {
    kindFilter = id;
    localStorage.setItem('mediaKind', id);
    renderSection();
}

const kindOk = (type) => kindFilter === 'all' || kindFilter === type;

function sectionHead(title, right = '') {
    return `<div class="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 class="text-lg sm:text-xl font-bold text-purple-50">${title}</h2>${right}
            </div>`;
}

function emptyState(text, cta = true) {
    return `<div class="flex flex-col items-center text-center py-14 text-purple-300/60">
                <img src="/_static/img/media.svg" alt="" class="w-16 h-16 opacity-70 mb-3">
                <p class="text-sm max-w-sm">${text}</p>
                ${cta ? `<button onclick="document.getElementById('searchInput').focus()" class="mt-4 bg-violet-600 hover:bg-violet-500 text-white text-sm px-4 py-2 rounded-lg font-medium transition">🔍 Cerca un titolo</button>` : ''}
            </div>`;
}

function renderSection() {
    const box = document.getElementById('sectionBody');
    if (searchResults) { box.innerHTML = renderSearch(); bindOpen(box); return; }
    const render = { watching: renderWatching, watchlist: renderWatchlist, watched: renderWatched, upcoming: renderUpcoming, history: renderHistory, stats: renderStats }[section];
    box.innerHTML = render();
    bindOpen(box);
    if (section === 'stats') drawMonthChart();
}

// Clic su una locandina o su un titolo: si apre la scheda
function bindOpen(root) {
    root.querySelectorAll('[data-open]').forEach(el => {
        el.onclick = (e) => {
            if (e.target.closest('[data-action]')) return;
            const [type, id] = el.dataset.open.split(':');
            openDetail(type, Number(id));
        };
    });
    root.querySelectorAll('[data-action]').forEach(el => {
        el.onclick = (e) => {
            e.stopPropagation();
            const [action, type, id, s, ep] = el.dataset.action.split(':');
            if (action === 'next') markEpisodes(Number(id), [[Number(s), Number(ep)]], true, el);
            else if (action === 'add') addToList(type, Number(id), 'watchlist', el);
        };
    });
}

// --- Locandine in griglia ---

function posterCard(c, extra = '') {
    const inLib = byKey.get(keyOf(c.type, c.id));
    return `
        <div data-open="${c.type}:${c.id}" role="button" tabindex="0" class="m-card group cursor-pointer min-w-0">
            <div class="relative aspect-[2/3] rounded-xl overflow-hidden border border-purple-900/60 group-hover:border-violet-500/70 transition">
                ${posterImg(c.poster, 'w342', 'w-full h-full')}
                <span class="absolute top-1.5 left-1.5 text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-black/70 text-purple-100">${c.type === 'tv' ? 'Serie' : 'Film'}</span>
                ${inLib ? `<span class="absolute top-1.5 right-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-violet-600/90 text-white">${escapeHtml(STATUS[c.type][inLib.status] || '')}</span>`
                    : (c.add ? `<button data-action="add:${c.type}:${c.id}" title="Aggiungi a Da vedere" class="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-black/70 hover:bg-violet-600 text-white text-base leading-none transition">+</button>` : '')}
                ${extra}
            </div>
            <div class="mt-1.5 text-sm font-medium text-purple-50 truncate" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
            <div class="text-[11px] text-purple-300/60 truncate">${escapeHtml(c.sub || c.year || '')}</div>
        </div>`;
}

const posterGrid = (cards) => `<div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">${cards.join('')}</div>`;

function itemCard(item, sub = '', extra = '') {
    const m = item.meta || {};
    return posterCard({ type: item.type, id: item.id, title: m.title || '', poster: m.poster, year: m.year, sub: sub || m.year }, extra);
}

// --- In corso ---

function watchingRow(item) {
    const m = item.meta || {};
    const p = progressOf(item);
    const pct = p.aired ? Math.round(p.seen / p.aired * 100) : 0;
    let status, action = '';
    if (p.next) {
        const behind = p.aired - p.seen;
        status = `Prossimo: <b class="text-purple-50">${epLabel(...p.next)}</b>${behind > 1 ? ` · ${behind} da vedere` : ''}`;
        action = `<button data-action="next:tv:${item.id}:${p.next[0]}:${p.next[1]}" title="Segna ${epLabel(...p.next)} come visto"
                     class="shrink-0 self-center bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold px-3 py-2 rounded-lg transition whitespace-nowrap">✓ ${epLabel(...p.next)}</button>`;
    } else if (m.next_air && m.next_air.date) {
        status = `<span class="text-emerald-300">In pari</span> · nuovo episodio ${escapeHtml(relDay(m.next_air.date).toLowerCase())}`;
    } else if (ENDED.includes(m.show_status)) {
        status = '<span class="text-emerald-300">Vista tutta</span>';
    } else {
        status = '<span class="text-emerald-300">In pari</span> · in attesa di nuovi episodi';
    }
    return `
        <div data-open="tv:${item.id}" role="button" tabindex="0" class="flex items-stretch gap-3 p-2.5 rounded-xl bg-[#160c24] border border-purple-900/60 hover:border-violet-600/60 cursor-pointer transition">
            ${posterImg(m.poster, 'w154', 'w-14 sm:w-16 aspect-[2/3] rounded-lg shrink-0')}
            <div class="flex-1 min-w-0 flex flex-col justify-center gap-1">
                <div class="font-semibold text-purple-50 truncate">${escapeHtml(m.title || '')}</div>
                <div class="text-xs text-purple-300/80 truncate">${status}</div>
                <div class="flex items-center gap-2">
                    <div class="flex-1 h-1.5 rounded-full bg-purple-950 overflow-hidden"><div class="h-full rounded-full bg-violet-500" style="width:${pct}%"></div></div>
                    <span class="text-[11px] text-purple-400/70 tabular-nums whitespace-nowrap">${p.seen}/${p.aired}</span>
                </div>
            </div>
            ${action}
        </div>`;
}

function renderWatching() {
    const shows = items.filter(i => i.type === 'tv' && ['watching', 'paused', 'dropped'].includes(i.status));
    const active = shows.filter(i => i.status === 'watching');
    const toWatch = active.filter(i => progressOf(i).next).sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
    const upToDate = active.filter(i => !progressOf(i).next)
        .sort((a, b) => ((a.meta.next_air || {}).date || '9999').localeCompare((b.meta.next_air || {}).date || '9999'));
    const others = shows.filter(i => i.status !== 'watching');
    if (!shows.length) return sectionHead('In corso') + emptyState('Nessuna serie in corso. Cerca una serie e segna il primo episodio visto: comparirà qui con il prossimo da guardare.');

    const block = (title, list, note = '') => list.length ? `
        <section class="mb-6">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-purple-400/70 mb-2">${title} <span class="text-purple-400/40 font-normal">${list.length}</span>${note}</h3>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">${list.map(watchingRow).join('')}</div>
        </section>` : '';
    return sectionHead('In corso') +
        block('Da guardare', toWatch) +
        block('In pari', upToDate) +
        (others.length ? `<details class="mb-6"><summary class="cursor-pointer text-xs font-semibold uppercase tracking-wider text-purple-400/70 mb-2">In pausa o abbandonate <span class="text-purple-400/40 font-normal">${others.length}</span></summary>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5 mt-2">${others.map(watchingRow).join('')}</div></details>` : '');
}

// --- Da vedere / Visti ---

function renderWatchlist() {
    const list = items.filter(i => i.status === 'watchlist' && kindOk(i.type)).sort((a, b) => b.added.localeCompare(a.added));
    const head = sectionHead('Da vedere', kindChips());
    if (!list.length) return head + emptyState('La lista è vuota. Cerca un titolo e tocca "+ Da vedere".');
    return head + posterGrid(list.map(i => {
        const rel = i.type === 'movie' ? i.meta.release : '';
        const sub = rel && rel > today ? `Esce ${relDay(rel).toLowerCase()}` : i.meta.year;
        return itemCard(i, sub);
    }));
}

function renderWatched() {
    const list = items.filter(i => (i.status === 'completed' || i.status === 'watched') && kindOk(i.type))
        .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
    const head = sectionHead('Visti', kindChips());
    if (!list.length) return head + emptyState('Qui finiscono i film visti e le serie completate.');
    return head + posterGrid(list.map(i => {
        const when = i.type === 'movie' ? (i.watches || []).slice(-1)[0] : lastActivity(i).slice(0, 10);
        const extra = i.rating ? `<span class="absolute bottom-1.5 left-1.5 text-xs px-1.5 py-0.5 rounded bg-black/70">${stars(i.rating)}</span>` : '';
        return itemCard(i, when ? `Visto ${fmtDay(when, true)}` : i.meta.year, extra);
    }));
}

// --- Ricerca ---

function onSearchInput() {
    clearTimeout(searchTimer);
    const q = document.getElementById('searchInput').value.trim();
    if (q.length < 2) {
        if (searchResults) { searchResults = null; renderNav(); renderSection(); }
        return;
    }
    searchTimer = setTimeout(async () => {
        const seq = ++searchSeq;
        try {
            const data = await getJSON(`/_media/search?q=${encodeURIComponent(q)}`);
            if (seq !== searchSeq) return;
            searchResults = { q, results: data.results };
        } catch (err) {
            if (seq !== searchSeq) return;
            searchResults = { q, results: [], error: err.message };
        }
        renderNav();
        renderSection();
    }, 300);
}

function clearSearch() {
    searchResults = null;
    document.getElementById('searchInput').value = '';
}

function renderSearch() {
    const { q, results, error } = searchResults;
    const head = sectionHead(`Risultati per “${escapeHtml(q)}”`, `<button onclick="clearSearch(); renderNav(); renderSection()" class="text-sm text-violet-300 hover:text-white">Chiudi ricerca</button>`);
    if (error) return head + `<p class="text-sm text-rose-300">${escapeHtml(error)}</p>`;
    if (!results.length) return head + emptyState('Nessun titolo trovato.', false);
    return head + posterGrid(results.map(r => posterCard({ ...r, add: true })));
}

// --- In uscita ---

function renderUpcoming() {
    if (!upcomingData) {
        loadUpcoming();
        return sectionHead('In uscita') + '<p class="text-sm text-purple-300/60">Caricamento...</p>';
    }
    const { mine, discover } = upcomingData;
    const html = [sectionHead('In uscita', `<button onclick="upcomingData = null; renderSection()" class="text-xs text-purple-200 hover:text-white bg-purple-950/70 border border-purple-800/60 rounded-lg px-2.5 py-1">Aggiorna</button>`)];

    // Le mie uscite: episodi delle serie seguite e film da vedere, raggruppati per giorno
    html.push('<section class="mb-8"><h3 class="text-xs font-semibold uppercase tracking-wider text-purple-400/70 mb-2">Le tue serie e i tuoi film · prossimi 90 giorni</h3>');
    if (!mine.length) {
        html.push('<p class="text-sm text-purple-300/60 bg-[#160c24] border border-purple-900/60 rounded-xl px-4 py-3">Nessuna uscita in programma per i titoli che segui (o i dati sono ancora in aggiornamento: riprova tra poco).</p>');
    } else {
        const byDay = {};
        mine.forEach(u => {
            const k = `${u.date}|${u.type}:${u.id}`;
            (byDay[k] = byDay[k] || { ...u, eps: [] }).eps.push(u);
        });
        let lastDate = '';
        html.push('<div class="space-y-1.5">');
        Object.values(byDay).forEach(g => {
            if (g.date !== lastDate) {
                html.push(`<div class="pt-2 px-1 text-xs font-semibold text-purple-200">${escapeHtml(relDay(g.date))}${relDay(g.date) === fmtDay(g.date) ? '' : ` · ${escapeHtml(fmtDay(g.date))}`}</div>`);
                lastDate = g.date;
            }
            const what = g.type === 'tv'
                ? (g.eps.length === 1 ? `${epLabel(g.s, g.e)}${g.name ? ' · ' + escapeHtml(g.name) : ''}` : `${epLabel(g.eps[0].s, g.eps[0].e)} – ${epLabel(g.eps[g.eps.length - 1].s, g.eps[g.eps.length - 1].e)} · ${g.eps.length} episodi`)
                : escapeHtml(g.label || 'Uscita');
            html.push(`
                <div data-open="${g.type}:${g.id}" role="button" tabindex="0" class="flex items-center gap-3 p-2 rounded-xl hover:bg-purple-900/30 cursor-pointer transition">
                    ${posterImg(g.poster, 'w92', 'w-9 aspect-[2/3] rounded-md shrink-0')}
                    <div class="min-w-0">
                        <div class="text-sm font-medium text-purple-50 truncate">${escapeHtml(g.title)}</div>
                        <div class="text-xs text-purple-300/70 truncate">${g.type === 'tv' ? '📺' : '🎬'} ${what}</div>
                    </div>
                </div>`);
        });
        html.push('</div>');
    }
    html.push('</section>');

    if (discover.error) html.push(`<p class="text-sm text-rose-300 mb-4">${escapeHtml(discover.error)}</p>`);
    if ((discover.upcoming_movies || []).length) {
        html.push('<section class="mb-8"><h3 class="text-xs font-semibold uppercase tracking-wider text-purple-400/70 mb-2">Al cinema in Italia</h3>');
        html.push(posterGrid(discover.upcoming_movies.slice(0, 18).map(c => posterCard({ ...c, add: true, sub: relDay(c.date) }))));
        html.push('</section>');
    }
    if ((discover.trending || []).length) {
        html.push('<section class="mb-8"><h3 class="text-xs font-semibold uppercase tracking-wider text-purple-400/70 mb-2">Di tendenza questa settimana</h3>');
        html.push(posterGrid(discover.trending.slice(0, 18).map(c => posterCard({ ...c, add: true }))));
        html.push('</section>');
    }
    return html.join('');
}

async function loadUpcoming() {
    try {
        const [mine, discover] = await Promise.all([getJSON('/_media/my-upcoming'), getJSON('/_media/discover')]);
        upcomingData = { mine: mine.upcoming || [], discover };
    } catch (err) {
        upcomingData = { mine: [], discover: { error: err.message } };
    }
    if (section === 'upcoming' && !searchResults) renderSection();
}

// --- Cronologia ---

function historyEntries() {
    const out = [];
    items.forEach(i => {
        if (i.type === 'tv') {
            Object.entries(i.episodes || {}).forEach(([k, v]) => {
                const [s, e] = k.split(':').map(Number);
                out.push({ item: i, at: v.at || '', s, e });
            });
        } else {
            (i.watches || []).forEach(d => out.push({ item: i, at: d }));
        }
    });
    // A parità di orario (più episodi segnati insieme) restano vicini quelli della stessa serie
    const key = (x) => keyOf(x.item.type, x.item.id);
    return out.sort((a, b) => b.at.localeCompare(a.at) || key(a).localeCompare(key(b)) || (b.s - a.s) || (b.e - a.e));
}

function renderHistory() {
    const all = historyEntries();
    if (!all.length) return sectionHead('Cronologia') + emptyState('Qui comparirà tutto quello che segni come visto, giorno per giorno.');
    const list = all.slice(0, historyLimit);
    const html = [sectionHead('Cronologia', `<span class="text-xs text-purple-300/60">${all.length} visioni</span>`)];
    let lastDay = '';
    let i = 0;
    // Episodi della stessa serie visti di seguito nello stesso giorno: una sola riga
    while (i < list.length) {
        const first = list[i];
        const day = first.at.slice(0, 10);
        let j = i + 1;
        if (first.item.type === 'tv') {
            while (j < list.length && list[j].item === first.item && list[j].at.slice(0, 10) === day) j++;
        }
        const group = list.slice(i, j);
        if (day !== lastDay) {
            html.push(`<div class="pt-3 pb-1 px-1 text-xs font-semibold text-purple-200 border-t border-purple-900/40 first:border-0">${escapeHtml(relDay(day))}${relDay(day) === fmtDay(day) ? '' : ` · ${escapeHtml(fmtDay(day))}`}</div>`);
            lastDay = day;
        }
        const m = first.item.meta || {};
        let what;
        if (first.item.type === 'movie') what = '🎬 Film';
        else if (group.length === 1) what = `📺 ${epLabel(first.s, first.e)}`;
        else {
            const sorted = [...group].sort((a, b) => a.s - b.s || a.e - b.e);
            what = `📺 ${group.length} episodi · ${epLabel(sorted[0].s, sorted[0].e)} → ${epLabel(sorted[sorted.length - 1].s, sorted[sorted.length - 1].e)}`;
        }
        const time = first.at.length > 10 ? first.at.slice(11, 16) : '';
        html.push(`
            <div data-open="${first.item.type}:${first.item.id}" role="button" tabindex="0" class="flex items-center gap-3 p-2 rounded-xl hover:bg-purple-900/30 cursor-pointer transition">
                ${posterImg(m.poster, 'w92', 'w-9 aspect-[2/3] rounded-md shrink-0')}
                <div class="min-w-0 flex-1">
                    <div class="text-sm font-medium text-purple-50 truncate">${escapeHtml(m.title || '')}</div>
                    <div class="text-xs text-purple-300/70 truncate">${what}</div>
                </div>
                <span class="text-[11px] text-purple-400/60 tabular-nums">${time}</span>
            </div>`);
        i = j;
    }
    if (all.length > historyLimit) {
        html.push(`<button onclick="historyLimit += 300; renderSection()" class="mt-3 w-full text-sm text-purple-200 hover:text-white bg-purple-950/70 border border-purple-800/60 rounded-lg py-2">Mostra altre</button>`);
    }
    return html.join('');
}

// --- Statistiche ---

function statsData() {
    const year = String(new Date().getFullYear());
    const s = { movies: 0, moviesYear: 0, episodes: 0, episodesYear: 0, minutes: 0, minutesYear: 0, completed: 0, months: {}, genres: {}, topShows: [] };
    const addMonth = (iso, minutes, kind) => {
        const k = iso.slice(0, 7);
        const m = s.months[k] = s.months[k] || { minutes: 0, movies: 0, episodes: 0 };
        m.minutes += minutes;
        m[kind]++;
    };
    items.forEach(i => {
        const meta = i.meta || {};
        let counted = false;
        if (i.type === 'movie') {
            (i.watches || []).forEach(d => {
                const rt = meta.runtime || 0;
                s.movies++; s.minutes += rt;
                if (d.startsWith(year)) { s.moviesYear++; s.minutesYear += rt; }
                addMonth(d, rt, 'movies');
                counted = true;
            });
        } else {
            const eps = Object.values(i.episodes || {});
            eps.forEach(v => {
                const rt = v.rt || meta.runtime || 0;
                s.episodes++; s.minutes += rt;
                if ((v.at || '').startsWith(year)) { s.episodesYear++; s.minutesYear += rt; }
                if (v.at) addMonth(v.at, rt, 'episodes');
            });
            if (eps.length) { counted = true; s.topShows.push({ item: i, count: eps.length }); }
            if (i.status === 'completed') s.completed++;
        }
        if (counted) (meta.genres || []).forEach(g => { s.genres[g] = (s.genres[g] || 0) + 1; });
    });
    s.topShows.sort((a, b) => b.count - a.count);
    return s;
}

function statTile(label, value, sub = '') {
    return `<div class="w-card !p-3.5">
                <div class="text-[11px] text-purple-300/60">${label}</div>
                <div class="text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-purple-50 mt-0.5">${value}</div>
                ${sub ? `<div class="text-[11px] text-purple-400/60 mt-0.5">${sub}</div>` : ''}
            </div>`;
}

let monthChartData = [];

function renderStats() {
    const s = statsData();
    if (!s.movies && !s.episodes) return sectionHead('Statistiche') + emptyState('Le statistiche compaiono dopo aver segnato qualche film o episodio come visto.');
    const year = new Date().getFullYear();
    // Ultimi 12 mesi, anche quelli vuoti
    monthChartData = [];
    const now = new Date();
    for (let k = 11; k >= 0; k--) {
        const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
        const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
        monthChartData.push({ key, date: d, ...(s.months[key] || { minutes: 0, movies: 0, episodes: 0 }) });
    }
    const genres = Object.entries(s.genres).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const gMax = genres.length ? genres[0][1] : 1;

    return sectionHead('Statistiche') + `
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
            ${statTile('Tempo davanti allo schermo', fmtHours(s.minutes), `${fmtHours(s.minutesYear)} nel ${year}`)}
            ${statTile('Episodi visti', s.episodes.toLocaleString('it-IT'), `${s.episodesYear.toLocaleString('it-IT')} nel ${year}`)}
            ${statTile('Film visti', s.movies.toLocaleString('it-IT'), `${s.moviesYear.toLocaleString('it-IT')} nel ${year}`)}
            ${statTile('Serie completate', s.completed.toLocaleString('it-IT'))}
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <section class="w-card lg:col-span-2">
                <div class="w-card-head"><h3 class="w-card-title">Ore viste per mese</h3><span class="text-xs text-purple-300/60">ultimi 12 mesi</span></div>
                <div id="monthChart" class="w-chart" role="img" aria-label="Ore viste per mese negli ultimi 12 mesi"></div>
                <details class="mt-2 text-xs text-purple-300/70"><summary class="cursor-pointer">Mostra come tabella</summary>
                    <table class="mt-2 w-full tabular-nums"><thead><tr class="text-purple-400/70"><th class="text-left font-medium">Mese</th><th class="text-right font-medium">Ore</th><th class="text-right font-medium">Episodi</th><th class="text-right font-medium">Film</th></tr></thead>
                    <tbody>${monthChartData.map(m => `<tr><td>${escapeHtml(m.date.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }))}</td><td class="text-right">${fmtHours(m.minutes)}</td><td class="text-right">${m.episodes}</td><td class="text-right">${m.movies}</td></tr>`).join('')}</tbody></table>
                </details>
            </section>
            <section class="w-card">
                <div class="w-card-head"><h3 class="w-card-title">Generi preferiti</h3><span class="text-xs text-purple-300/60">titoli</span></div>
                <div class="space-y-2">${genres.map(([g, n]) => `
                    <div class="text-xs">
                        <div class="flex justify-between text-purple-100 mb-0.5"><span class="truncate">${escapeHtml(g)}</span><span class="tabular-nums text-purple-300/80">${n}</span></div>
                        <div class="h-2 rounded bg-purple-950/70"><div class="h-full rounded" style="width:${Math.max(4, n / gMax * 100)}%;background:var(--m-bar)"></div></div>
                    </div>`).join('') || '<p class="text-sm text-purple-300/60">Nessun dato.</p>'}</div>
            </section>
            <section class="w-card lg:col-span-3">
                <div class="w-card-head"><h3 class="w-card-title">Serie più viste</h3><span class="text-xs text-purple-300/60">episodi</span></div>
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">${s.topShows.slice(0, 5).map(({ item, count }, idx) => `
                    <div data-open="tv:${item.id}" role="button" tabindex="0" class="flex items-center gap-2.5 p-2 rounded-xl hover:bg-purple-900/30 cursor-pointer">
                        <span class="text-sm font-bold text-purple-400/60 w-4">${idx + 1}</span>
                        ${posterImg(item.meta.poster, 'w92', 'w-9 aspect-[2/3] rounded-md shrink-0')}
                        <div class="min-w-0"><div class="text-sm text-purple-50 truncate">${escapeHtml(item.meta.title || '')}</div>
                        <div class="text-xs text-purple-300/70 tabular-nums">${count} episodi</div></div>
                    </div>`).join('')}</div>
            </section>
        </div>`;
}

// Grafico a barre delle ore per mese: una sola serie, barre sottili con angoli arrotondati in alto, tooltip al passaggio
function drawMonthChart() {
    const box = document.getElementById('monthChart');
    if (!box) return;
    const W = Math.max(280, Math.floor(box.getBoundingClientRect().width)), H = 190;
    box.dataset.w = W;
    const pad = { l: 34, r: 6, t: 10, b: 22 };
    const hours = monthChartData.map(m => m.minutes / 60);
    const rawMax = Math.max(1, ...hours);
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(st => rawMax / st <= 4) || 1000;
    const max = Math.ceil(rawMax / step) * step;
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const slot = iw / monthChartData.length;
    const bw = Math.max(6, Math.min(28, slot - 6));
    const y = (v) => pad.t + ih - (v / max) * ih;
    const parts = [`<svg width="100%" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">`];
    for (let v = 0; v <= max; v += step) {
        parts.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--w-grid)" stroke-width="1"/>`);
        parts.push(`<text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${v} h</text>`);
    }
    monthChartData.forEach((m, i) => {
        const cx = pad.l + slot * i + slot / 2;
        const h = (m.minutes / 60 / max) * ih;
        if (h > 0) {
            const x = cx - bw / 2, top = pad.t + ih - h, r = Math.min(4, bw / 2, h);
            parts.push(`<path d="M${x},${pad.t + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${pad.t + ih} Z" fill="var(--m-bar)"/>`);
        }
        const label = m.date.toLocaleDateString('it-IT', { month: 'short' }).replace('.', '');
        parts.push(`<text x="${cx}" y="${H - 6}" text-anchor="middle">${escapeHtml(label)}</text>`);
        // Zona sensibile più larga della barra (tutta la colonna)
        parts.push(`<rect data-i="${i}" x="${pad.l + slot * i}" y="${pad.t}" width="${slot}" height="${ih}" fill="transparent" class="m-hit"/>`);
    });
    parts.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ih}" y2="${pad.t + ih}" stroke="var(--w-axis)" stroke-opacity=".5"/>`);
    parts.push('</svg>');
    box.innerHTML = parts.join('');

    const tip = document.getElementById('mTooltip');
    box.querySelectorAll('.m-hit').forEach(r => {
        const show = (e) => {
            const m = monthChartData[Number(r.dataset.i)];
            tip.innerHTML = `<b>${escapeHtml(m.date.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }))}</b><br>${fmtHours(m.minutes)} · ${m.episodes} episodi · ${m.movies} film`;
            tip.style.left = `${Math.min(window.innerWidth - 220, e.clientX + 12)}px`;
            tip.style.top = `${e.clientY - 48}px`;
            tip.classList.add('show');
        };
        r.addEventListener('mousemove', show);
        r.addEventListener('click', show);
        r.addEventListener('mouseleave', () => tip.classList.remove('show'));
    });
}

// Il grafico si ridisegna quando cambia la larghezza del suo riquadro (finestra ridimensionata, stili caricati dopo)
let resizeTimer = null;
const chartObserver = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        const box = document.getElementById('monthChart');
        if (box && Math.abs(Math.floor(box.getBoundingClientRect().width) - Number(box.dataset.w || 0)) > 2) drawMonthChart();
    }, 100);
});
chartObserver.observe(document.getElementById('sectionBody'));

// --- Azioni ---

async function addToList(type, id, status, btn) {
    if (btn) btn.disabled = true;
    const ok = await post('/_media/item', { type, id, status });
    if (ok) toast(status === 'watchlist' ? 'Aggiunto a "Da vedere"' : 'Salvato', true);
}

async function markEpisodes(id, episodes, watched, btn) {
    if (btn) { btn.disabled = true; btn.classList.add('opacity-60'); }
    const runtimes = {};
    if (detail && detail.type === 'tv' && detail.id === id) {
        episodes.forEach(([s, e]) => {
            const ep = ((detail.seasons[s] || {}).episodes || []).find(x => x.e === e);
            if (ep && ep.runtime) runtimes[`${s}:${e}`] = ep.runtime;
        });
    }
    return post('/_media/episodes', { id, episodes, watched, runtimes });
}

// --- Scheda di un titolo ---

async function openDetail(type, id) {
    detail = { type, id, data: null, seasons: {}, open: new Set(), loading: true };
    history.replaceState(null, '', `#${type}:${id}`);
    const modal = document.getElementById('detailModal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.classList.add('overflow-hidden');
    renderDetail();
    try {
        const data = await getJSON(`/_media/title?type=${type}&id=${id}`);
        if (!detail || detail.id !== id || detail.type !== type) return;
        detail.data = data;
        detail.loading = false;
        if (type === 'tv') {
            // Si apre la stagione del prossimo episodio da vedere (o la prima)
            const item = byKey.get(keyOf(type, id));
            const next = item ? progressOf({ ...item, meta: data.meta }).next : null;
            const first = (data.meta.seasons || []).find(s => s.n >= 1);
            const open = next ? next[0] : first ? first.n : null;
            if (open !== null) toggleSeason(open);
        }
        renderDetail();
    } catch (err) {
        if (!detail) return;
        detail.loading = false;
        detail.error = err.message;
        renderDetail();
    }
}

function closeDetail() {
    detail = null;
    const modal = document.getElementById('detailModal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    document.body.classList.remove('overflow-hidden');
    history.replaceState(null, '', location.pathname);
}

async function toggleSeason(n) {
    if (!detail) return;
    if (detail.open.has(n)) { detail.open.delete(n); renderDetail(); return; }
    detail.open.add(n);
    renderDetail();
    if (!detail.seasons[n]) {
        try {
            const data = await getJSON(`/_media/season?id=${detail.id}&n=${n}`);
            if (detail) { detail.seasons[n] = data; renderDetail(); }
        } catch (err) {
            toast(err.message);
        }
    }
}

const providerKinds = [['flatrate', 'Abbonamento'], ['free', 'Gratis'], ['ads', 'Con pubblicità'], ['rent', 'Noleggio'], ['buy', 'Acquisto']];

function renderDetail() {
    const body = document.getElementById('detailBody');
    if (!detail) return;
    const closeBtn = `<button onclick="closeDetail()" title="Chiudi" class="absolute top-3 right-3 z-10 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white text-xl leading-none">&times;</button>`;
    if (detail.loading || detail.error) {
        body.innerHTML = `<div class="relative p-10 text-center text-sm ${detail.error ? 'text-rose-300' : 'text-purple-300/60'}">${closeBtn}${escapeHtml(detail.error || 'Caricamento...')}</div>`;
        return;
    }
    const { type, id } = detail;
    const d = detail.data;
    const m = d.meta;
    const item = byKey.get(keyOf(type, id));
    const scrollTop = body.scrollTop;

    const info = [type === 'tv' ? 'Serie TV' : 'Film', m.year, (m.genres || []).slice(0, 3).join(', '),
        m.runtime ? (type === 'tv' ? `${m.runtime} min a episodio` : fmtHours(m.runtime)) : '',
        type === 'tv' ? (SHOW_STATUS[m.show_status] || m.show_status) : (m.release && m.release > today ? `esce ${fmtDay(m.release, true)}` : ''),
    ].filter(Boolean).map(escapeHtml).join(' · ');

    // Stato nella libreria
    let statusHtml;
    if (!item) {
        statusHtml = `<div class="flex flex-wrap gap-2">
            <button onclick="addToList('${type}', ${id}, 'watchlist')" class="bg-violet-600 hover:bg-violet-500 text-white text-sm px-3.5 py-2 rounded-lg font-medium">+ Da vedere</button>
            ${type === 'movie'
                ? `<button onclick="post('/_media/movie/watch', { id: ${id}, date: localDay() })" class="bg-purple-950 hover:bg-purple-900 border border-purple-700/70 text-purple-100 text-sm px-3.5 py-2 rounded-lg">✓ Visto oggi</button>`
                : `<button onclick="addToList('tv', ${id}, 'watching')" class="bg-purple-950 hover:bg-purple-900 border border-purple-700/70 text-purple-100 text-sm px-3.5 py-2 rounded-lg">▶ Sto guardando</button>`}
        </div>`;
    } else {
        statusHtml = `<div class="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Stato">
            ${Object.entries(STATUS[type]).map(([k, label]) => `<button role="radio" aria-checked="${item.status === k}" onclick="setStatus('${k}')" class="w-chip">${label}</button>`).join('')}
            <button onclick="removeItem()" class="ml-auto text-xs text-rose-300/80 hover:text-rose-200 px-2 py-1">Rimuovi</button>
        </div>
        <div class="flex items-center gap-2 mt-2.5">
            <span class="text-xs text-purple-400/70">Il tuo voto</span>
            <div class="flex text-xl leading-none" role="radiogroup" aria-label="Voto">${[1, 2, 3, 4, 5].map(n =>
                `<button role="radio" aria-checked="${item.rating === n}" title="${n} su 5" onclick="setRating(${item.rating === n ? 0 : n})" class="px-0.5 ${n <= item.rating ? 'text-amber-300' : 'text-purple-700 hover:text-amber-200'}">★</button>`).join('')}</div>
        </div>`;
    }

    // Dove vederlo
    const prov = d.providers || {};
    const provHtml = providerKinds.filter(([k]) => prov[k]).map(([k, label]) => `
        <div class="flex items-center gap-2 flex-wrap"><span class="text-[11px] text-purple-400/70 w-24 shrink-0">${label}</span>
            ${prov[k].map(p => `<span title="${escapeHtml(p.name)}" class="inline-flex items-center gap-1.5 text-xs bg-purple-950/70 border border-purple-800/60 rounded-lg pr-2 overflow-hidden">${p.logo ? posterImg(p.logo, 'w92', 'w-6 h-6') : ''}${escapeHtml(p.name)}</span>`).join('')}
        </div>`).join('');

    const html = [`
        <div class="relative">
            ${closeBtn}
            ${m.backdrop ? `<div class="h-36 sm:h-52 overflow-hidden">${posterImg(m.backdrop, 'w780', 'w-full h-full opacity-60')}</div>
                <div class="absolute inset-x-0 top-0 h-36 sm:h-52 bg-gradient-to-t from-[#160c24] to-transparent"></div>` : '<div class="h-14"></div>'}
            <div class="relative px-4 sm:px-6 ${m.backdrop ? '-mt-20 sm:-mt-24' : ''} flex gap-4">
                ${posterImg(m.poster, 'w342', 'w-24 sm:w-32 aspect-[2/3] rounded-xl border border-purple-800/70 shadow-2xl shrink-0')}
                <div class="min-w-0 self-end pb-1">
                    <h2 class="text-xl sm:text-2xl font-bold text-white leading-tight break-words">${escapeHtml(m.title)}</h2>
                    ${m.original && m.original !== m.title ? `<div class="text-xs text-purple-300/60 truncate">${escapeHtml(m.original)}</div>` : ''}
                    <div class="text-xs text-purple-200/80 mt-1">${info}</div>
                    ${d.vote ? `<div class="text-xs text-purple-300/70 mt-0.5">TMDB ★ ${d.vote.toLocaleString('it-IT')}/10</div>` : ''}
                </div>
            </div>
        </div>
        <div class="px-4 sm:px-6 py-4 space-y-5 text-sm">
            <div>${statusHtml}</div>
            ${d.tagline ? `<p class="italic text-purple-200/80">${escapeHtml(d.tagline)}</p>` : ''}
            ${d.overview ? `<p class="text-purple-100/90 leading-relaxed select-text">${escapeHtml(d.overview)}</p>` : ''}
            ${provHtml ? `<div class="space-y-1.5"><h3 class="text-xs font-semibold uppercase tracking-wider text-purple-400/70">Dove vederlo in Italia</h3>${provHtml}
                <p class="text-[10px] text-purple-400/50">Fonte: <a href="https://www.justwatch.com/" target="_blank" rel="noopener noreferrer" class="underline">JustWatch</a></p></div>` : ''}
    `];

    if (type === 'movie') html.push(movieWatchesHtml(item));
    else html.push(seasonsHtml(item, m));

    if (item) {
        html.push(`<label class="block text-xs text-purple-400/70">Note personali
            <textarea id="dNotes" rows="2" maxlength="2000" placeholder="Cosa ne pensi, con chi l'hai visto..." onchange="saveNotes(this.value)" class="cal-input mt-1 resize-y select-text">${escapeHtml(item.notes || '')}</textarea>
        </label>`);
    }
    html.push('</div>');
    const notesFocused = document.activeElement && document.activeElement.id === 'dNotes';
    if (notesFocused) return;   // non si ridisegna mentre si scrivono le note
    body.innerHTML = html.join('');
    body.scrollTop = scrollTop;
    bindDetail(body);
}

function movieWatchesHtml(item) {
    const watches = item ? item.watches || [] : [];
    return `<div>
        <h3 class="text-xs font-semibold uppercase tracking-wider text-purple-400/70 mb-2">Visioni</h3>
        <div class="flex flex-wrap items-center gap-1.5">
            ${watches.map(w => `<span class="inline-flex items-center gap-1 text-xs bg-violet-900/40 border border-violet-700/50 rounded-lg pl-2 pr-1 py-1">✓ ${escapeHtml(fmtDay(w, true))}
                <button data-unwatch="${w}" title="Togli questa visione" class="w-5 h-5 rounded hover:bg-rose-900/60 text-purple-300 hover:text-white">&times;</button></span>`).join('')
                || '<span class="text-xs text-purple-300/60">Non ancora visto.</span>'}
        </div>
        <div class="flex items-center gap-2 mt-2">
            <input id="watchDate" type="date" value="${localDay()}" max="${localDay()}" class="cal-input !w-auto !py-1.5">
            <button onclick="addWatch()" class="bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium px-3 py-2 rounded-lg">✓ Segna come visto</button>
        </div>
    </div>`;
}

function seasonsHtml(item, meta) {
    const seen = item ? item.episodes || {} : {};
    const p = progressOf({ episodes: seen, meta });
    const pct = p.aired ? Math.round(p.seen / p.aired * 100) : 0;
    const seasons = [...(meta.seasons || [])].sort((a, b) => (a.n === 0) - (b.n === 0) || a.n - b.n);
    const aired = airedEpisodes(meta);
    const airedIn = (n) => aired.filter(([s]) => s === n);
    const out = [`<div>
        <div class="flex items-center justify-between mb-1.5">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-purple-400/70">Episodi</h3>
            <span class="text-xs text-purple-300/70 tabular-nums">${p.seen}/${p.aired} visti${p.aired ? ` · ${pct}%` : ''}</span>
        </div>
        <div class="h-1.5 rounded-full bg-purple-950 overflow-hidden mb-2"><div class="h-full rounded-full bg-violet-500" style="width:${pct}%"></div></div>
        ${p.next ? `<button data-next="${p.next[0]}:${p.next[1]}" class="mb-3 w-full sm:w-auto bg-violet-600 hover:bg-violet-500 text-white text-sm font-medium px-4 py-2 rounded-lg">✓ Segna ${epLabel(...p.next)} come visto</button>` : ''}
        ${meta.next_air && meta.next_air.date ? `<p class="text-xs text-purple-300/70 mb-3">Prossimo episodio: ${epLabel(meta.next_air.s, meta.next_air.e)} · ${escapeHtml(fmtDay(meta.next_air.date, true))}</p>` : ''}
        <div class="space-y-1.5">`];
    seasons.forEach(season => {
        const n = season.n;
        const open = detail.open.has(n);
        const inSeason = Object.keys(seen).filter(k => Number(k.split(':')[0]) === n).length;
        const airedHere = n === 0 ? [] : airedIn(n);
        const allSeen = airedHere.length > 0 && airedHere.every(([s, e]) => seen[`${s}:${e}`]);
        out.push(`
            <div class="rounded-xl border border-purple-900/60 bg-[#120a1c] overflow-hidden">
                <div class="flex items-center gap-2 px-3 py-2.5">
                    <button data-season="${n}" aria-expanded="${open}" class="flex-1 flex items-center gap-2 text-left min-w-0">
                        <span class="text-purple-400 text-xs w-3">${open ? '▾' : '▸'}</span>
                        <span class="font-medium text-purple-50 truncate">${n === 0 ? 'Speciali' : `Stagione ${n}`}</span>
                        <span class="text-xs text-purple-300/60 tabular-nums">${inSeason}/${season.count}</span>
                        ${allSeen ? '<span class="text-xs text-emerald-300">✓</span>' : ''}
                    </button>
                    ${airedHere.length ? `<button data-seasonall="${n}" title="${allSeen ? 'Togli tutta la stagione' : 'Segna tutta la stagione come vista'}" class="text-xs px-2.5 py-1 rounded-lg border ${allSeen ? 'border-purple-700/60 text-purple-300 hover:text-white' : 'border-violet-600/60 text-violet-200 hover:bg-violet-600 hover:text-white'}">${allSeen ? 'Togli tutti' : '✓ Tutta'}</button>` : ''}
                </div>
                ${open ? episodesHtml(n, seen) : ''}
            </div>`);
    });
    out.push('</div></div>');
    return out.join('');
}

function episodesHtml(n, seen) {
    const data = detail.seasons[n];
    if (!data) return '<div class="px-3 pb-3 text-xs text-purple-300/60">Caricamento episodi...</div>';
    if (!data.episodes.length) return '<div class="px-3 pb-3 text-xs text-purple-300/60">Nessun episodio.</div>';
    return `<div class="border-t border-purple-900/50 divide-y divide-purple-900/30">${data.episodes.map(ep => {
        const k = `${n}:${ep.e}`;
        const isSeen = !!seen[k];
        const aired = ep.date && ep.date <= localDay();
        return `
            <div class="group flex items-start gap-2.5 px-3 py-2 ${aired || isSeen ? '' : 'opacity-50'}">
                <button data-ep="${n}:${ep.e}" ${aired || isSeen ? '' : 'disabled'} title="${isSeen ? 'Segna come non visto (solo questo)' : aired ? (n >= 1 ? 'Segna come visto (anche i precedenti)' : 'Segna come visto') : 'Non ancora uscito'}"
                        style="--c:#8b5cf6" class="todo-check mt-0.5 ${isSeen ? 'done' : ''}"></button>
                <div class="flex-1 min-w-0">
                    <div class="text-sm ${isSeen ? 'text-purple-300/70' : 'text-purple-50'}"><span class="text-purple-400/70 tabular-nums">${ep.e}.</span> ${escapeHtml(ep.name || `Episodio ${ep.e}`)}</div>
                    <div class="text-[11px] text-purple-400/60">${ep.date ? escapeHtml(fmtDay(ep.date, true)) : 'Data da annunciare'}${ep.runtime ? ` · ${ep.runtime} min` : ''}${isSeen && seen[k].at ? ` · visto ${escapeHtml(fmtDay(seen[k].at.slice(0, 10), true))}` : ''}</div>
                </div>
            </div>`;
    }).join('')}</div>`;
}

function bindDetail(root) {
    const id = detail.id;
    root.querySelectorAll('[data-season]').forEach(b => b.onclick = () => toggleSeason(Number(b.dataset.season)));
    // Spuntare un episodio segna come visti anche tutti quelli usciti prima (speciali esclusi);
    // togliere la spunta toglie solo quell'episodio
    root.querySelectorAll('[data-ep]').forEach(b => b.onclick = () => {
        const [s, e] = b.dataset.ep.split(':').map(Number);
        const item = byKey.get(keyOf('tv', id));
        const seen = (item && item.episodes) || {};
        if (seen[`${s}:${e}`]) {
            b.classList.remove('done');
            markEpisodes(id, [[s, e]], false);
            return;
        }
        const before = s >= 1 ? airedEpisodes(detail.data.meta)
            .filter(([ss, ee]) => (ss < s || (ss === s && ee < e)) && !seen[`${ss}:${ee}`]) : [];
        const list = [...before, [s, e]];
        root.querySelectorAll('[data-ep]').forEach(x => {
            if (list.some(([ss, ee]) => x.dataset.ep === `${ss}:${ee}`)) x.classList.add('done');
        });
        markEpisodes(id, list, true).then((ok) => {
            if (ok && before.length) toast(`Segnati ${list.length} episodi, fino a ${epLabel(s, e)}`, true);
        });
    });
    root.querySelectorAll('[data-seasonall]').forEach(b => b.onclick = () => {
        const n = Number(b.dataset.seasonall);
        const item = byKey.get(keyOf('tv', id));
        const seen = (item && item.episodes) || {};
        const aired = airedEpisodes(detail.data.meta).filter(([s]) => s === n);
        const allSeen = aired.every(([s, e]) => seen[`${s}:${e}`]);
        if (allSeen) {
            if (!confirm(`Togliere tutti gli episodi della stagione ${n} dai visti?`)) return;
            markEpisodes(id, aired, false, b);
        } else {
            markEpisodes(id, aired.filter(([s, e]) => !seen[`${s}:${e}`]), true, b);
        }
    });
    root.querySelectorAll('[data-unwatch]').forEach(b => b.onclick = () => post('/_media/movie/watch', { id, date: b.dataset.unwatch, remove: true }));
}

function setStatus(status) {
    if (detail) post('/_media/item', { type: detail.type, id: detail.id, status });
}

function setRating(rating) {
    if (detail) post('/_media/item', { type: detail.type, id: detail.id, rating });
}

function saveNotes(notes) {
    if (detail) post('/_media/item', { type: detail.type, id: detail.id, notes });
}

function addWatch() {
    const date = document.getElementById('watchDate').value;
    if (detail && date) post('/_media/movie/watch', { id: detail.id, date });
}

async function removeItem() {
    const item = detail && byKey.get(keyOf(detail.type, detail.id));
    if (!item) return;
    const n = item.type === 'tv' ? Object.keys(item.episodes || {}).length : (item.watches || []).length;
    if (!confirm(`Togliere "${item.meta.title}" dalla libreria?${n ? ` Si perdono anche ${n} ${item.type === 'tv' ? 'episodi segnati' : 'visioni'}.` : ''}`)) return;
    const res = await apiFetch('/_media/item/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: item.type, id: item.id }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast(data.error || 'Impossibile rimuovere.'); return; }
    setLibrary(data);
}

// --- Tastiera ---

window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (detail) closeDetail();
        else if (searchResults) { clearSearch(); renderNav(); renderSection(); }
    }
    if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-open]')) e.target.click();
});

// --- Avvio ---

// Indietro / avanti del browser tra le sezioni
window.addEventListener('popstate', () => {
    const id = sectionFromPath();
    if (isSection(id) && id !== section) setSection(id, false);
});

loadLibrary().then(() => {
    // Link diretto a un titolo (es. dal calendario): /_media#tv:1396
    const m = location.hash.match(/^#(tv|movie):(\d+)$/);
    if (m) openDetail(m[1], Number(m[2]));
});
