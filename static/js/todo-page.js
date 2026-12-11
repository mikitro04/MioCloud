// Pagina "Cose da fare": liste, attività con sotto-attività, preferiti e scadenze (visibili anche nel calendario)

const MAX_DEPTH = 5;   // come in todo_store.py

let lists = [];
let tasks = [];
let byId = new Map();
let kids = new Map();               // id madre (o '' per le attività principali) -> figlie ordinate
let view = loadView();              // { kind: 'list', id } | { kind: 'starred' } | { kind: 'scheduled' }
let detailId = null;                // attività aperta nel pannello di dettaglio
let addingUnder = null;             // attività sotto cui è aperto il campo "nuova sotto-attività"
let editingListId = null;
let showDone = localStorage.getItem('todoShowDone') === '1';
let collapsed = new Set(JSON.parse(localStorage.getItem('todoCollapsed') || '[]'));

// --- Date ---

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = (k) => { const [y, m, d] = k.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const todayKey = () => dateKey(new Date());

// Testo e colore della scadenza: "Oggi", "Domani 15:00", "Ieri", "lun 3 feb"...
function dueInfo(due, done) {
    if (!due) return null;
    const day = due.slice(0, 10), time = due.slice(11, 16);
    const today = todayKey();
    const diff = Math.round((parseKey(day) - parseKey(today)) / 86400000);
    let text;
    if (diff === 0) text = 'Oggi';
    else if (diff === 1) text = 'Domani';
    else if (diff === -1) text = 'Ieri';
    else {
        const d = parseKey(day);
        text = d.toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
    }
    if (time) text += ` ${time}`;
    const overdue = !done && (day < today || (day === today && time && time < new Date().toTimeString().slice(0, 5)));
    const cls = done ? 'text-purple-400/50' : overdue ? 'text-rose-300' : diff === 0 ? 'text-amber-300' : 'text-purple-300/80';
    return { text, cls, overdue };
}

// --- Dati ---

function setData(data) {
    lists = data.lists || [];
    tasks = data.tasks || [];
    byId = new Map(tasks.map(t => [t.id, t]));
    kids = new Map();
    tasks.forEach(t => {
        const key = t.parent && byId.has(t.parent) ? t.parent : '';
        if (!kids.has(key)) kids.set(key, []);
        kids.get(key).push(t);
    });
    kids.forEach(arr => arr.sort((a, b) => (a.done - b.done) || (a.order - b.order)));
    if (view.kind === 'list' && !lists.some(l => l.id === view.id)) view = { kind: 'list', id: lists[0] && lists[0].id };
    if (detailId && !byId.has(detailId)) detailId = null;
    render();
}

async function load() {
    const res = await apiFetch('/_todo/data');
    if (!res.ok) {
        toast('Impossibile leggere le liste.');
        return;
    }
    setData(await res.json());
}

// Invia una modifica al server; la risposta contiene tutte le liste aggiornate
async function api(path, body) {
    const res = await apiFetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        toast(data.error || 'Operazione non riuscita.');
        return null;
    }
    setData(data);
    return data;
}

const childrenOf = (id) => kids.get(id) || [];
const listOf = (t) => lists.find(l => l.id === t.list) || { name: '', color: '#a78bfa' };
const visible = (t) => showDone || !t.done;

function depthOf(t) {
    let d = 1, seen = new Set();
    while (t.parent && byId.has(t.parent) && !seen.has(t.id)) { seen.add(t.id); t = byId.get(t.parent); d++; }
    return d;
}

function ancestors(t) {
    const out = [], seen = new Set();
    let p = byId.get(t.parent);
    while (p && !seen.has(p.id)) { seen.add(p.id); out.unshift(p); p = byId.get(p.parent); }
    return out;
}

function descendants(t) {
    const out = [];
    const stack = [...childrenOf(t.id)];
    while (stack.length) { const c = stack.pop(); out.push(c); stack.push(...childrenOf(c.id)); }
    return out;
}

const currentList = () => view.kind === 'list' ? lists.find(l => l.id === view.id) : null;

// --- Vista scelta (ricordata dal browser) ---

function loadView() {
    try {
        const v = JSON.parse(localStorage.getItem('todoView') || 'null');
        if (v && ['list', 'starred', 'scheduled'].includes(v.kind)) return v;
    } catch { /* valore rovinato: si ricomincia */ }
    return { kind: 'list', id: null };
}

function setView(v) {
    view = v;
    localStorage.setItem('todoView', JSON.stringify(v));
    addingUnder = null;
    document.getElementById('searchInput').value = '';
    render();
}

// --- Disegno ---

function render() {
    renderNav();
    renderMain();
    renderDetail();
}

function navButton({ active, onclick, icon, label, count, alert }) {
    return `<button onclick="${onclick}" class="shrink-0 lg:w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-left transition ${active
        ? 'bg-violet-600/25 text-white border border-violet-500/40'
        : 'text-purple-100 hover:bg-purple-900/40 border border-transparent'}">
            ${icon}<span class="flex-1 truncate">${escapeHtml(label)}</span>
            ${alert ? `<span class="text-[11px] font-semibold text-rose-300 tabular-nums">${alert}</span>` : ''}
            <span class="text-[11px] text-purple-400/60 tabular-nums">${count || ''}</span>
        </button>`;
}

function renderNav() {
    const open = tasks.filter(t => !t.done);
    const starredCount = open.filter(t => t.starred).length;
    const scheduled = open.filter(t => t.due);
    const overdue = scheduled.filter(t => dueInfo(t.due, false).overdue).length;
    const html = [
        `<div class="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">`,
        navButton({ active: view.kind === 'starred', onclick: "setView({kind:'starred'})", icon: '<span class="w-4 text-center text-amber-300">★</span>', label: 'Preferiti', count: starredCount }),
        navButton({ active: view.kind === 'scheduled', onclick: "setView({kind:'scheduled'})", icon: '<span class="w-4 text-center">📅</span>', label: 'In programma', count: scheduled.length, alert: overdue ? `${overdue} scadut${overdue === 1 ? 'a' : 'e'}` : '' }),
        `<div class="hidden lg:block px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-purple-400/60">Liste</div>`,
        `<div class="lg:hidden w-px bg-purple-800/60 mx-1 shrink-0"></div>`,
        ...lists.map(l => navButton({
            active: view.kind === 'list' && view.id === l.id,
            onclick: `setView({kind:'list',id:'${escapeHtml(l.id)}'})`,
            icon: `<span class="w-3 h-3 rounded-full shrink-0 mx-0.5" style="background:${l.color}"></span>`,
            label: l.name, count: open.filter(t => t.list === l.id).length,
        })),
        `<button onclick="openListForm()" class="shrink-0 lg:w-full mt-0 lg:mt-1 flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-purple-300/80 hover:text-white border border-dashed border-purple-800/70 hover:border-violet-400 transition">+ <span>Nuova lista</span></button>`,
        `</div>`,
    ];
    document.getElementById('viewNav').innerHTML = html.join('');
}

function checkbox(t, extra = '') {
    return `<button data-check="${escapeHtml(t.id)}" title="${t.done ? 'Segna da fare' : 'Segna come fatta'}" style="--c:${listOf(t).color}" class="todo-check ${t.done ? 'done' : ''} ${extra}"></button>`;
}

function metaLine(t, opts) {
    const parts = [];
    const due = dueInfo(t.due, t.done);
    if (due) parts.push(`<span class="${due.cls}">📅 ${escapeHtml(due.text)}</span>`);
    const subs = childrenOf(t.id);
    if (subs.length) parts.push(`<span>☑ ${subs.filter(s => s.done).length}/${subs.length}</span>`);
    if (t.description) parts.push('<span title="Ha una descrizione">📝</span>');
    if (opts.showList) {
        const l = listOf(t);
        parts.push(`<span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-full" style="background:${l.color}"></span>${escapeHtml(l.name)}</span>`);
    }
    if (opts.showPath) {
        const path = ancestors(t).map(a => a.title).join(' › ');
        if (path) parts.push(`<span class="truncate">in ${escapeHtml(path)}</span>`);
    }
    return parts.length ? `<div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-purple-300/70 mt-0.5 min-w-0">${parts.join('')}</div>` : '';
}

// Una riga (e, se richiesto, tutte le sue sotto-attività sotto, rientrate)
function taskRow(t, opts = {}) {
    const subs = childrenOf(t.id).filter(visible);
    const hasKids = opts.tree && subs.length > 0;
    const isCollapsed = collapsed.has(t.id);
    const canAddSub = depthOf(t) < MAX_DEPTH;
    const touch = isTouchDevice();
    const row = `
        <div data-row="${escapeHtml(t.id)}" class="todo-row group flex items-start gap-2 rounded-lg px-1.5 py-1.5 transition ${detailId === t.id ? 'bg-violet-900/35' : 'hover:bg-purple-900/30'}">
            ${opts.tree ? `<button data-fold="${escapeHtml(t.id)}" class="w-5 h-5 mt-0.5 shrink-0 text-purple-400/70 hover:text-white text-xs ${hasKids ? '' : 'invisible'}">${isCollapsed ? '▸' : '▾'}</button>` : ''}
            ${checkbox(t, 'mt-0.5')}
            <div data-open="${escapeHtml(t.id)}" class="flex-1 min-w-0 cursor-pointer">
                <div class="text-sm leading-snug break-words ${t.done ? 'line-through text-purple-400/50' : 'text-purple-50'}">${escapeHtml(t.title)}</div>
                ${metaLine(t, opts)}
            </div>
            ${opts.tree && canAddSub ? `<button data-addsub="${escapeHtml(t.id)}" title="Aggiungi sotto-attività" class="w-6 h-6 shrink-0 rounded-md text-purple-300 hover:text-white hover:bg-purple-800/60 text-base leading-none ${touch ? '' : 'opacity-0 group-hover:opacity-100'}">+</button>` : ''}
            <button data-star="${escapeHtml(t.id)}" title="${t.starred ? 'Togli dai preferiti' : 'Aggiungi ai preferiti'}" class="w-6 h-6 shrink-0 text-base leading-none ${t.starred ? 'text-amber-300' : `text-purple-400/60 hover:text-amber-200 ${touch ? '' : 'opacity-0 group-hover:opacity-100'}`}">${t.starred ? '★' : '☆'}</button>
        </div>`;
    if (!opts.tree) return row;
    const inner = [];
    if (!isCollapsed) subs.forEach(s => inner.push(taskRow(s, { ...opts, showList: false, showPath: false })));
    if (addingUnder === t.id) {
        inner.push(`<form data-subform="${escapeHtml(t.id)}" class="flex items-center gap-2 py-1 pl-7">
                        <input maxlength="300" autocomplete="off" placeholder="Nuova sotto-attività, Invio per aggiungere (Esc per chiudere)" class="cal-input !py-1.5 flex-1">
                    </form>`);
    }
    return row + (inner.length ? `<div class="todo-children">${inner.join('')}</div>` : '');
}

function emptyState(text) {
    return `<div class="flex flex-col items-center text-center py-14 text-purple-300/60">
                <img src="/_static/img/todo.svg" alt="" class="w-16 h-16 opacity-70 mb-3">
                <p class="text-sm">${text}</p>
            </div>`;
}

function renderMain() {
    const q = document.getElementById('searchInput').value.trim();
    const box = document.getElementById('taskTree');
    const title = document.getElementById('viewTitle');
    const dot = document.getElementById('viewDot');
    const count = document.getElementById('viewCount');
    const addInput = document.getElementById('addInput');
    document.getElementById('showDone').checked = showDone;
    const list = currentList();
    document.getElementById('listMenuBtn').classList.toggle('invisible', !list || !!q);
    document.getElementById('addForm').classList.toggle('hidden', !!q);
    let html = '', shown = [];

    if (q) {
        const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
        shown = tasks.filter(t => visible(t) && (plain(t.title).includes(plain(q)) || plain(t.description || '').includes(plain(q))));
        title.innerText = `Risultati per “${q}”`;
        dot.style.background = 'transparent';
        html = shown.map(t => taskRow(t, { showList: true, showPath: true })).join('') || emptyState('Nessuna attività trovata');
    } else if (view.kind === 'starred') {
        title.innerText = 'Preferiti';
        dot.style.background = '#fcd34d';
        addInput.placeholder = `Aggiungi un preferito in "${(lists[0] || {}).name || ''}"...`;
        // Le attività con la stella (se una madre ha già la stella, la figlia compare dentro di lei)
        shown = tasks.filter(t => t.starred && visible(t) && !ancestors(t).some(a => a.starred))
            .sort((a, b) => (a.done - b.done) || (a.due || '9999').localeCompare(b.due || '9999') || a.order - b.order);
        html = shown.map(t => taskRow(t, { tree: true, showList: true, showPath: true })).join('')
            || emptyState('Nessun preferito: tocca ☆ accanto a un\'attività per vederla qui');
    } else if (view.kind === 'scheduled') {
        title.innerText = 'In programma';
        dot.style.background = '#a78bfa';
        addInput.placeholder = `Aggiungi un'attività con scadenza in "${(lists[0] || {}).name || ''}"...`;
        shown = tasks.filter(t => t.due && visible(t)).sort((a, b) => a.due.localeCompare(b.due));
        const today = todayKey(), tomorrow = dateKey(addDays(new Date(), 1)), week = dateKey(addDays(new Date(), 7));
        const groups = [
            ['Scadute', t => !t.done && t.due.slice(0, 10) < today],
            ['Oggi', t => t.due.slice(0, 10) === today],
            ['Domani', t => t.due.slice(0, 10) === tomorrow],
            ['Prossimi 7 giorni', t => t.due.slice(0, 10) > tomorrow && t.due.slice(0, 10) <= week],
            ['Più avanti', t => t.due.slice(0, 10) > week],
            ['Passate (completate)', t => t.done && t.due.slice(0, 10) < today],
        ];
        html = groups.map(([name, test]) => {
            const items = shown.filter(test);
            if (!items.length) return '';
            return `<section class="mb-4">
                        <h3 class="px-1.5 pb-1 text-xs font-semibold ${name === 'Scadute' ? 'text-rose-300' : 'text-purple-300'}">${name} <span class="text-purple-400/50 font-normal">${items.length}</span></h3>
                        ${items.map(t => taskRow(t, { showList: true, showPath: true })).join('')}
                    </section>`;
        }).join('') || emptyState('Nessuna attività con scadenza');
    } else if (list) {
        title.innerText = list.name;
        dot.style.background = list.color;
        addInput.placeholder = `Aggiungi un'attività in "${list.name}" e premi Invio...`;
        shown = childrenOf('').filter(t => t.list === list.id && visible(t));
        html = shown.map(t => taskRow(t, { tree: true })).join('') || emptyState('Lista vuota: aggiungi la prima attività qui sopra');
    } else {
        title.innerText = '';
        html = emptyState('Crea una lista per iniziare');
    }

    // Conteggio: da fare / completate (nascoste)
    const scope = q ? tasks : view.kind === 'list' ? tasks.filter(t => list && t.list === list.id)
        : view.kind === 'starred' ? tasks.filter(t => t.starred) : tasks.filter(t => t.due);
    const todo = scope.filter(t => !t.done).length, done = scope.length - todo;
    count.innerText = `${todo} da fare${done ? ` · ${done} completat${done === 1 ? 'a' : 'e'}${showDone ? '' : ' (nascoste)'}` : ''}`;

    box.innerHTML = html;
    bindTree(box);
    const sub = box.querySelector('[data-subform] input');
    if (sub) sub.focus();
}

function bindTree(box) {
    box.querySelectorAll('[data-check]').forEach(b => b.onclick = (e) => { e.stopPropagation(); toggleDone(b.dataset.check); });
    box.querySelectorAll('[data-star]').forEach(b => b.onclick = (e) => { e.stopPropagation(); toggleStar(b.dataset.star); });
    box.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openDetail(b.dataset.open));
    box.querySelectorAll('[data-fold]').forEach(b => b.onclick = () => {
        const id = b.dataset.fold;
        collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
        localStorage.setItem('todoCollapsed', JSON.stringify([...collapsed].filter(x => byId.has(x))));
        renderMain();
    });
    box.querySelectorAll('[data-addsub]').forEach(b => b.onclick = (e) => {
        e.stopPropagation();
        addingUnder = addingUnder === b.dataset.addsub ? null : b.dataset.addsub;
        collapsed.delete(b.dataset.addsub);
        renderMain();
    });
    box.querySelectorAll('[data-subform]').forEach(f => {
        const input = f.querySelector('input');
        f.onsubmit = async (e) => {
            e.preventDefault();
            const title = input.value.trim();
            if (!title) return;
            input.disabled = true;
            await api('/_todo/task', { title, parent: f.dataset.subform });
            // il campo resta aperto: si possono aggiungere più sotto-attività di fila
        };
        input.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); addingUnder = null; renderMain(); } };
    });
}

// --- Azioni sulle attività ---

async function addRootTask(e) {
    e.preventDefault();
    const input = document.getElementById('addInput');
    const title = input.value.trim();
    if (!title) return;
    const dueInput = document.getElementById('addDue');
    const body = { title, due: dueInput.value || '' };
    if (view.kind === 'list') body.list = view.id;
    else {
        body.list = lists[0] && lists[0].id;
        if (view.kind === 'starred') body.starred = true;
        if (view.kind === 'scheduled' && !body.due) body.due = todayKey();
    }
    input.value = '';
    if (await api('/_todo/task', body)) dueInput.value = '';
    else input.value = title;
    input.focus();
}

async function toggleDone(id) {
    const t = byId.get(id);
    if (!t) return;
    // Risposta immediata sulla casella, poi il server conferma (e completa/riapre anche madri e figlie)
    document.querySelectorAll(`[data-check="${CSS.escape(id)}"]`).forEach(b => b.classList.toggle('done', !t.done));
    await api('/_todo/task', { id, done: !t.done });
}

async function toggleStar(id) {
    const t = byId.get(id);
    if (t) await api('/_todo/task', { id, starred: !t.starred });
}

async function deleteTask(id) {
    const t = byId.get(id);
    if (!t) return;
    const n = descendants(t).length;
    if (!confirm(`Eliminare "${t.title}"${n ? ` e ${n === 1 ? 'la sua sotto-attività' : `le sue ${n} sotto-attività`}` : ''}?`)) return;
    if (detailId === id) detailId = t.parent || null;
    await api('/_todo/task/delete', { id });
}

// --- Pannello di dettaglio ---

function openDetail(id) {
    detailId = id;
    const t = byId.get(id);
    // Se l'attività non si vede nella vista attuale (es. da un link del calendario), si apre la sua lista
    if (t && view.kind === 'list' && view.id !== t.list) view = { kind: 'list', id: t.list };
    if (t) ancestors(t).forEach(a => collapsed.delete(a.id));
    document.getElementById('dError').classList.add('hidden');
    render();
    if (!isTouchDevice()) document.getElementById('dTitle').focus();
}

function closeDetail() {
    detailId = null;
    history.replaceState(null, '', location.pathname);
    render();
}

function setIfIdle(el, value) {
    if (document.activeElement !== el) el.value = value;
}

function autoGrow(el) {
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
}

function renderDetail() {
    const pane = document.getElementById('detailPane');
    const t = detailId && byId.get(detailId);
    pane.classList.toggle('hidden', !t);
    pane.classList.toggle('flex', !!t);
    document.body.classList.toggle('todo-detail-open', !!t);
    if (!t) return;

    const l = listOf(t);
    const path = ancestors(t);
    document.getElementById('dPath').innerHTML =
        `<span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-full" style="background:${l.color}"></span>${escapeHtml(l.name)}</span>` +
        path.map(a => ` <span class="opacity-50">›</span> <button data-goto="${escapeHtml(a.id)}" class="hover:text-white underline-offset-2 hover:underline truncate max-w-[10rem]">${escapeHtml(a.title)}</button>`).join('');
    document.querySelectorAll('#dPath [data-goto]').forEach(b => b.onclick = () => openDetail(b.dataset.goto));

    const check = document.getElementById('dCheck');
    check.className = `todo-check mt-1 ${t.done ? 'done' : ''}`;
    check.style.setProperty('--c', l.color);
    const star = document.getElementById('dStar');
    star.innerText = t.starred ? '★' : '☆';
    star.className = `ml-auto text-xl leading-none px-1 ${t.starred ? 'text-amber-300' : 'text-purple-400 hover:text-amber-200'}`;

    const titleEl = document.getElementById('dTitle');
    setIfIdle(titleEl, t.title);
    titleEl.classList.toggle('line-through', t.done);
    autoGrow(titleEl);
    setIfIdle(document.getElementById('dDescription'), t.description || '');

    document.getElementById('dList').innerHTML = lists.map(x =>
        `<option value="${escapeHtml(x.id)}" ${x.id === t.list ? 'selected' : ''}>${escapeHtml(x.name)}</option>`).join('');
    setIfIdle(document.getElementById('dDueDate'), t.due ? t.due.slice(0, 10) : '');
    setIfIdle(document.getElementById('dDueTime'), t.due ? t.due.slice(11, 16) : '');
    document.getElementById('dDueClear').disabled = !t.due;
    document.getElementById('dDueClear').classList.toggle('opacity-40', !t.due);
    const cal = document.getElementById('dCalLink');
    cal.classList.toggle('hidden', !t.due);
    if (t.due) cal.href = `/_calendar#date=${t.due.slice(0, 10)}`;

    const subs = childrenOf(t.id);
    document.getElementById('dSubCount').innerText = subs.length ? `(${subs.filter(s => s.done).length}/${subs.length})` : '';
    const subBox = document.getElementById('dSubtasks');
    subBox.innerHTML = subs.map(s => `
        <div class="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-purple-900/30">
            ${checkbox(s)}
            <button data-open="${escapeHtml(s.id)}" class="flex-1 min-w-0 text-left text-sm truncate ${s.done ? 'line-through text-purple-400/50' : 'text-purple-100'}">${escapeHtml(s.title)}</button>
            ${childrenOf(s.id).length ? `<span class="text-[11px] text-purple-400/60">☑ ${childrenOf(s.id).filter(x => x.done).length}/${childrenOf(s.id).length}</span>` : ''}
        </div>`).join('');
    subBox.querySelectorAll('[data-check]').forEach(b => b.onclick = () => toggleDone(b.dataset.check));
    subBox.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openDetail(b.dataset.open));
    const canAdd = depthOf(t) < MAX_DEPTH;
    document.getElementById('dSubForm').classList.toggle('hidden', !canAdd);
    document.getElementById('dSubLimit').classList.toggle('hidden', canAdd);

    const fmtStamp = (s) => new Date(s).toLocaleString('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    document.getElementById('dInfo').innerText = [
        t.created ? `Creata il ${fmtStamp(t.created)}` : '',
        t.done && t.done_at ? `completata il ${fmtStamp(t.done_at)}` : '',
    ].filter(Boolean).join(' · ');
}

async function saveField(field, value) {
    const t = byId.get(detailId);
    if (!t) return;
    value = value.trim();
    if (field === 'title' && !value) {
        document.getElementById('dTitle').value = t.title;
        return;
    }
    if ((t[field] || '') === value) return;
    await api('/_todo/task', { id: t.id, [field]: value });
}

async function saveDue() {
    const t = byId.get(detailId);
    if (!t) return;
    const d = document.getElementById('dDueDate').value;
    const time = document.getElementById('dDueTime').value;
    if (!d && time) return;   // ora senza giorno: si aspetta che venga scelto il giorno
    const due = d ? (time ? `${d}T${time}` : d) : '';
    if (due !== (t.due || '')) await api('/_todo/task', { id: t.id, due });
}

async function clearDue() {
    document.getElementById('dDueDate').value = '';
    document.getElementById('dDueTime').value = '';
    await saveDue();
}

async function moveToList(listId) {
    const t = byId.get(detailId);
    if (!t || listId === t.list) return;
    if (t.parent && !confirm('Spostandola in un\'altra lista diventerà un\'attività principale (non più sotto-attività). Continuare?')) {
        renderDetail();
        return;
    }
    if (await api('/_todo/task', { id: t.id, parent: null, list: listId }) && view.kind === 'list') {
        view = { kind: 'list', id: listId };
        localStorage.setItem('todoView', JSON.stringify(view));
        render();
    }
}

async function addSubtaskFromDetail(e) {
    e.preventDefault();
    const input = document.getElementById('dSubInput');
    const title = input.value.trim();
    if (!title || !detailId) return;
    input.value = '';
    collapsed.delete(detailId);
    if (!await api('/_todo/task', { title, parent: detailId })) input.value = title;
    input.focus();
}

// --- Liste ---

function openListForm(list = null) {
    editingListId = list ? list.id : null;
    const palette = ['#8b5cf6', '#22c55e', '#ef4444', '#f59e0b', '#38bdf8', '#f472b6', '#2dd4bf', '#a3e635'];
    document.getElementById('listFormTitle').innerText = list ? 'Modifica lista' : 'Nuova lista';
    document.getElementById('lName').value = list ? list.name : '';
    document.getElementById('lColor').value = list ? list.color : palette[lists.length % palette.length];
    document.getElementById('listDelete').classList.toggle('hidden', !list);
    document.getElementById('listError').classList.add('hidden');
    const m = document.getElementById('listModal');
    m.classList.remove('hidden');
    m.classList.add('flex');
    document.getElementById('lName').focus();
}

function closeListForm() {
    const m = document.getElementById('listModal');
    m.classList.add('hidden');
    m.classList.remove('flex');
}

async function submitListForm(e) {
    e.preventDefault();
    const name = document.getElementById('lName').value.trim();
    if (!name) return;
    const before = new Set(lists.map(l => l.id));
    const data = await api('/_todo/list', { id: editingListId || '', name, color: document.getElementById('lColor').value });
    if (!data) return;
    closeListForm();
    if (!editingListId) {
        const created = data.lists.find(l => !before.has(l.id));
        if (created) setView({ kind: 'list', id: created.id });
    }
}

async function deleteList() {
    const list = lists.find(l => l.id === editingListId);
    if (!list) return;
    const n = tasks.filter(t => t.list === list.id).length;
    if (!confirm(`Eliminare la lista "${list.name}"${n ? ` e le sue ${n} attività` : ''}? Non si può annullare.`)) return;
    if (await api('/_todo/list/delete', { id: list.id })) closeListForm();
}

function toggleShowDone() {
    showDone = document.getElementById('showDone').checked;
    localStorage.setItem('todoShowDone', showDone ? '1' : '0');
    renderMain();
}

// --- Avvisi ---

function toast(msg) {
    let el = document.getElementById('toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'toast';
        el.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] bg-rose-600 text-white text-sm px-4 py-2.5 rounded-lg shadow-2xl transition-opacity';
        document.body.appendChild(el);
    }
    el.innerText = msg;
    el.style.opacity = '1';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0'; }, 3500);
}

// --- Tastiera ---

window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.getElementById('listModal').classList.contains('hidden')) closeListForm();
    else if (addingUnder) { addingUnder = null; renderMain(); }
    else if (detailId) closeDetail();
});

// --- Avvio ---

load().then(() => {
    // Link diretto a un'attività (es. dal calendario): /_todo#task=ID
    const m = location.hash.match(/task=([\w-]+)/);
    if (m && byId.has(m[1])) openDetail(m[1]);
});

// A mezzanotte le scadenze "Oggi"/"Domani" cambiano
let lastDay = todayKey();
setInterval(() => {
    if (todayKey() !== lastDay) { lastDay = todayKey(); render(); }
}, 60 * 1000);
