// Pulsante "App" in basso a destra (solo admin): apre una nuvoletta con le applicazioni del cloud

const PROJECT_URL = 'https://github.com/mikitro04/MioCloud';

// Siamo nella pagina principale (file)? Lì Cassaforte e Logs si aprono subito; dalle altre app si torna alla home
const onHomePage = () => typeof loadDir === 'function';
const goTo = (url) => () => { window.location.href = url; };
const onPage = (path) => () => window.location.pathname === path;

const APPS = [
    {
        label: 'Cassaforte', icon: iconImg('cassaforte.png', 'w-8 h-8'),
        open: () => onHomePage() ? loadDir(VAULT_ROOT) : goTo('/#' + VAULT_ROOT)(),
        active: () => onHomePage() && isVaultPath(currentPath),
    },
    { label: 'Logs', icon: iconImg('log.png', 'w-8 h-8'), open: () => onHomePage() ? openActivityModal() : goTo('/#logs')() },
    { label: 'Note', icon: iconImg('notes.png', 'w-8 h-8'), open: goTo('/_notes'), active: onPage('/_notes') },
    { label: 'Calendario', icon: () => calendarIcon('w-9 h-9'), open: goTo('/_calendar'), active: onPage('/_calendar') },
    { label: 'ToDo', icon: iconImg('todo.svg', 'w-8 h-8'), open: goTo('/_todo'), active: onPage('/_todo') },
    {
        label: 'More...',
        icon: '<span class="text-3xl leading-none font-light text-purple-200">+</span>',
        open: () => window.open(PROJECT_URL, '_blank', 'noopener,noreferrer'),
    },
];

function isAppsMenuOpen() {
    return document.getElementById('appsMenu').classList.contains('open');
}

function renderAppsGrid() {
    const grid = document.getElementById('appsGrid');
    grid.innerHTML = '';
    APPS.forEach(app => {
        const isActive = app.active ? app.active() : false;
        const btn = document.createElement('button');
        btn.setAttribute('role', 'menuitem');
        btn.className = `flex flex-col items-center justify-start rounded-xl px-1 py-2.5 transition border ${isActive
            ? 'bg-violet-600/25 border-violet-500/50'
            : 'border-transparent hover:bg-purple-900/50 hover:border-purple-700/50'}`;
        btn.innerHTML = `
            <span class="w-12 h-12 rounded-xl bg-[#0d0714] border border-purple-800/60 flex items-center justify-center">${typeof app.icon === 'function' ? app.icon() : app.icon}</span>
            <span class="mt-1.5 text-xs font-medium text-purple-100 truncate max-w-full">${escapeHtml(app.label)}</span>`;
        btn.onclick = () => {
            toggleAppsMenu(false);
            if (typeof toggleSidebar === 'function') toggleSidebar(false);
            if (!isActive || onHomePage()) app.open();
        };
        grid.appendChild(btn);
    });
}

function toggleAppsMenu(forceState) {
    if (userRole !== 'admin') return;
    const menu = document.getElementById('appsMenu');
    const open = typeof forceState === 'boolean' ? forceState : !isAppsMenuOpen();
    if (open) renderAppsGrid();
    menu.classList.toggle('open', open);
    document.getElementById('appsBtn').setAttribute('aria-expanded', String(open));
}

// Nelle altre app (Note, Calendario, ToDo) il pulsante sta nell'intestazione, nel segnaposto #appsSlot,
// con la nuvoletta che si apre verso il basso
(function mountHeaderLauncher() {
    const slot = document.getElementById('appsSlot');
    if (!slot || document.getElementById('appsLauncher')) return;
    slot.outerHTML = `
        <div id="appsLauncher" class="relative shrink-0">
            <button id="appsBtn" onclick="toggleAppsMenu()" title="Applicazioni" aria-haspopup="true" aria-expanded="false" aria-controls="appsMenu"
                    class="w-9 h-9 rounded-lg bg-purple-950/80 hover:bg-purple-900/70 border border-purple-800/60 hover:border-violet-400 flex items-center justify-center transition">
                <img src="/_static/img/apps.png" alt="Applicazioni" class="w-5 h-5 object-contain pointer-events-none" draggable="false">
            </button>
            <div id="appsMenu" role="menu" aria-label="Applicazioni" class="apps-menu apps-menu-down absolute top-full right-0 mt-3 w-64 bg-[#1a0e2b]/95 backdrop-blur-md border border-purple-700/60 rounded-2xl p-3 shadow-2xl shadow-black/70 z-40">
                <div class="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wider text-purple-400/60">Applicazioni</div>
                <div id="appsGrid" class="grid grid-cols-3 gap-1.5"></div>
            </div>
        </div>`;
})();

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isAppsMenuOpen()) toggleAppsMenu(false);
});

// Clic fuori dalla nuvoletta: si chiude
document.addEventListener('click', (e) => {
    if (isAppsMenuOpen() && !e.target.closest('#appsLauncher')) toggleAppsMenu(false);
});
