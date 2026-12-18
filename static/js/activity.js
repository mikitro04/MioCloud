// Registro attività (solo admin): accessi, credenziali e operazioni sui file

const ACTIVITY_EVENTS = {
    login_ok:            { icon: '🔓', label: 'Accesso',               group: 'access' },
    login_fail:          { icon: '⛔', label: 'Accesso fallito',       group: 'access' },
    ip_blocked:          { icon: '🚫', label: 'IP bloccato',           group: 'access' },
    logout:              { icon: iconImg('logout.webp', 'w-5 h-5'),          label: 'Uscita',                group: 'access' },
    note_create:         { icon: '📝', label: 'Nota creata',           group: 'files' },
    note_save:           { icon: '📝', label: 'Nota modificata',       group: 'files' },
    calendar_event_create: { icon: iconImg('calendar.webp', 'w-5 h-5'), label: 'Evento creato',       group: 'files' },
    calendar_event_update: { icon: iconImg('calendar.webp', 'w-5 h-5'), label: 'Evento modificato',   group: 'files' },
    calendar_event_delete: { icon: iconImg('calendar.webp', 'w-5 h-5'), label: 'Evento eliminato',    group: 'files' },
    calendar_event_type:   { icon: iconImg('calendar.webp', 'w-5 h-5'), label: 'Tipo evento cambiato', group: 'files' },
    calendar_types:        { icon: iconImg('calendar.webp', 'w-5 h-5'), label: 'Tipi del calendario', group: 'files' },
    todo_task_create: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Attività creata', group: 'files' },
    todo_task_update: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Attività modificata', group: 'files' },
    todo_task_done: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Attività completata', group: 'files' },
    todo_task_reopen: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Attività riaperta', group: 'files' },
    todo_task_delete: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Attività eliminata', group: 'files' },
    todo_list_create: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Lista creata', group: 'files' },
    todo_list_update: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Lista modificata', group: 'files' },
    todo_list_delete: { icon: iconImg('todo.svg', 'w-5 h-5'), label: 'Lista eliminata', group: 'files' },
    wallet_tx_create:      { icon: iconImg('wallet.svg', 'w-5 h-5'), label: 'Movimento aggiunto',   group: 'files' },
    wallet_tx_update:      { icon: iconImg('wallet.svg', 'w-5 h-5'), label: 'Movimento modificato', group: 'files' },
    wallet_tx_delete:      { icon: iconImg('wallet.svg', 'w-5 h-5'), label: 'Movimento eliminato',  group: 'files' },
    wallet_export:         { icon: iconImg('wallet.svg', 'w-5 h-5'), label: 'CSV esportato',        group: 'files' },
    wallet_account_create: { icon: iconImg('wallet.svg', 'w-5 h-5'), label: 'Saldo creato',         group: 'files' },
    wallet_account_update: { icon: iconImg('wallet.svg', 'w-5 h-5'), label: 'Saldo modificato',     group: 'files' },
    wallet_account_delete: { icon: iconImg('wallet.svg', 'w-5 h-5'), label: 'Saldo eliminato',      group: 'files' },
    media_add:             { icon: iconImg('media.svg', 'w-5 h-5'), label: 'Titolo aggiunto',      group: 'files' },
    media_update:          { icon: iconImg('media.svg', 'w-5 h-5'), label: 'Titolo modificato',    group: 'files' },
    media_delete:          { icon: iconImg('media.svg', 'w-5 h-5'), label: 'Titolo rimosso',       group: 'files' },
    media_episodes:        { icon: iconImg('media.svg', 'w-5 h-5'), label: 'Episodi visti',        group: 'files' },
    media_episodes_undo:   { icon: iconImg('media.svg', 'w-5 h-5'), label: 'Episodi tolti',        group: 'files' },
    media_watch:           { icon: iconImg('media.svg', 'w-5 h-5'), label: 'Film visto',           group: 'files' },
    media_watch_undo:      { icon: iconImg('media.svg', 'w-5 h-5'), label: 'Visione tolta',        group: 'files' },
    vault_setup:         { icon: iconImg('cassaforte.webp', 'w-5 h-5'), label: 'Cassaforte creata',     group: 'access' },
    vault_unlock:        { icon: iconImg('lucchettoAperto.webp', 'w-5 h-5'), label: 'Cassaforte aperta',     group: 'access' },
    vault_unlock_fail:   { icon: '⛔', label: 'Password cassaforte errata', group: 'access' },
    vault_lock:          { icon: iconImg('lucchetto.webp', 'w-5 h-5'),      label: 'Cassaforte chiusa',     group: 'access' },
    credentials_created: { icon: iconImg('temporaryAccess.webp', 'w-5 h-5'), label: 'Credenziali create',    group: 'credentials' },
    credentials_revoked: { icon: '🗝️', label: 'Credenziali revocate',  group: 'credentials' },
    upload:              { icon: iconImg('upload.webp', 'w-5 h-5'),          label: 'File caricato',         group: 'files' },
    upload_overwrite:    { icon: '♻️', label: 'File sovrascritto',     group: 'files' },
    mkdir:               { icon: iconImg('folder.webp', 'w-5 h-5'),          label: 'Cartella creata',       group: 'files' },
    rename:              { icon: iconImg('rename.webp', 'w-5 h-5'),          label: 'Rinominato',            group: 'files' },
    move:                { icon: iconImg('Box.webp', 'w-5 h-5'),             label: 'Spostato',              group: 'files' },
    delete:              { icon: iconImg('Cestino viola neon lucido.webp', 'w-5 h-5'), label: 'Eliminato', group: 'files' },
};

// Eventi da evidenziare in rosso
const ACTIVITY_ALERTS = ['login_fail', 'ip_blocked', 'delete', 'vault_unlock_fail'];

let activityEntries = [];

// La finestra del registro viene aggiunta a qualsiasi pagina che carica questo file (home, Note, Calendario, ToDo):
// così Logs si apre sopra l'app in cui ci si trova, senza tornare alla home
(function mountActivityModal() {
    if (document.getElementById('activityModal')) return;
    document.body.insertAdjacentHTML('beforeend', `
        <div id="activityModal" role="dialog" aria-modal="true" aria-label="Registro attività" class="fixed inset-0 bg-black/85 backdrop-blur-xs hidden items-center justify-center z-50 p-2 sm:p-4">
            <div class="bg-[#160c24] border border-purple-700/70 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
                <div class="flex flex-wrap justify-between items-center gap-2 px-4 sm:px-5 py-3.5 border-b border-purple-900/60">
                    <div class="flex items-center space-x-2">
                        <img src="/_static/img/log.webp" alt="" class="w-6 h-6 object-contain shrink-0">
                        <h3 class="font-bold text-purple-100">Registro attività</h3>
                    </div>
                    <div class="flex items-center space-x-2">
                        <select id="activityFilter" onchange="renderActivity()" class="bg-[#0a0510] border border-purple-800/70 focus:border-violet-500 focus:outline-none rounded-lg px-2 py-1 text-xs text-purple-100">
                            <option value="all">Tutto</option>
                            <option value="access">Accessi</option>
                            <option value="credentials">Credenziali</option>
                            <option value="files">File</option>
                        </select>
                        <button onclick="loadActivity()" title="Aggiorna" class="bg-purple-950 hover:bg-purple-900 border border-purple-800/60 text-purple-200 text-xs py-1.5 px-2.5 rounded-lg transition flex items-center justify-center"><img src="/_static/img/reload.webp" alt="Aggiorna" class="w-4 h-4 object-contain"></button>
                        <button id="activityCloseBtn" onclick="closeActivityModal()" title="Chiudi" class="text-purple-400 hover:text-white text-2xl leading-none pl-1">&times;</button>
                    </div>
                </div>
                <div id="activityList" class="p-3 overflow-y-auto space-y-1.5 flex-1"></div>
            </div>
        </div>`);
    const modal = document.getElementById('activityModal');
    // Lo sfondo copre l'app: un clic lì chiude soltanto il registro. Nessun clic (né sullo sfondo né nella
    // finestra) arriva alla pagina sotto, che così non reagisce (selezione, menu, popup...)
    ['mousedown', 'pointerdown', 'touchstart', 'click', 'dblclick', 'contextmenu'].forEach(type => {
        modal.addEventListener(type, (e) => {
            e.stopPropagation();
            if (type === 'click' && e.target === modal) closeActivityModal();
        });
    });
})();

function isActivityModalOpen() {
    return !document.getElementById('activityModal').classList.contains('hidden');
}

async function openActivityModal() {
    if (typeof toggleSidebar === 'function') toggleSidebar(false);
    const modal = document.getElementById('activityModal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    // Il fuoco passa al registro: la tastiera non deve più agire sull'app sotto (es. scrivere in una nota)
    if (document.activeElement) document.activeElement.blur();
    document.getElementById('activityCloseBtn').focus({ preventScroll: true });
    await loadActivity();
}

function closeActivityModal() {
    const modal = document.getElementById('activityModal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

// Con il registro aperto i tasti non arrivano all'app sotto (Canc, F2, scorciatoie...): Esc chiude solo il registro
window.addEventListener('keydown', (e) => {
    if (!isActivityModalOpen()) return;
    const inside = document.getElementById('activityModal').contains(e.target);
    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeActivityModal();
        return;
    }
    e.stopImmediatePropagation();
    if (!inside) e.preventDefault();
}, true);

async function loadActivity() {
    const list = document.getElementById('activityList');
    list.innerHTML = `<div class="text-xs text-purple-400/60 p-4 text-center">Caricamento registro...</div>`;
    const res = await apiFetch('/_activity?limit=500');
    if (!res.ok) {
        list.innerHTML = `<div class="text-sm text-rose-300 p-4 text-center">Impossibile caricare il registro.</div>`;
        return;
    }
    activityEntries = await res.json();
    renderActivity();
}

function formatActivityTime(ts) {
    return new Date(ts * 1000).toLocaleString('it-IT', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
}

function renderActivity() {
    const list = document.getElementById('activityList');
    const filter = document.getElementById('activityFilter').value;
    const entries = activityEntries.filter(e => {
        const info = ACTIVITY_EVENTS[e.event];
        return filter === 'all' || (info && info.group === filter);
    });

    if (entries.length === 0) {
        list.innerHTML = `<div class="text-sm text-purple-400/60 p-6 text-center">Nessuna attività registrata.</div>`;
        return;
    }

    list.innerHTML = entries.map(e => {
        const info = ACTIVITY_EVENTS[e.event] || { icon: '•', label: e.event };
        const isAlert = ACTIVITY_ALERTS.includes(e.event);
        const who = e.user
            ? `${escapeHtml(e.user)}${e.role === 'guest' ? ' <span class="text-fuchsia-300/80">(ospite)</span>' : ''}`
            : '<span class="text-purple-400/50">sconosciuto</span>';
        return `
            <div class="flex items-start space-x-3 px-3 py-2.5 rounded-lg border ${isAlert ? 'border-rose-500/30 bg-rose-950/20' : 'border-purple-900/40 bg-[#0a0510]/60'}">
                <span class="w-5 h-6 flex items-center justify-center text-lg shrink-0 leading-6">${info.icon}</span>
                <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span class="text-sm font-medium ${isAlert ? 'text-rose-200' : 'text-purple-100'}">${escapeHtml(info.label)}</span>
                        <span class="text-[11px] text-purple-400/60 tabular-nums">${formatActivityTime(e.ts)}</span>
                    </div>
                    ${e.details ? `<div class="text-xs text-purple-200/80 break-all mt-0.5">${escapeHtml(e.details)}</div>` : ''}
                    <div class="text-[11px] text-purple-400/60 mt-0.5">👤 ${who} · 🌐 ${escapeHtml(e.ip || '-')}</div>
                </div>
            </div>`;
    }).join('');
}
