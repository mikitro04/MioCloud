// Pulsante "App" in basso a destra (solo admin): apre una nuvoletta con le applicazioni del cloud

const PROJECT_URL = 'https://github.com/mikitro04/MioCloud';

const APPS = [
    { label: 'Cassaforte', icon: iconImg('cassaforte.png', 'w-8 h-8'), open: () => loadDir(VAULT_ROOT), active: () => isVaultPath(currentPath) },
    { label: 'Logs', icon: iconImg('log.png', 'w-8 h-8'), open: openActivityModal },
    { label: 'Note', icon: iconImg('notes.png', 'w-8 h-8'), open: () => loadDir(NOTES_ROOT), active: () => isNotesPath(currentPath) },
    { label: 'Calendario', icon: () => calendarIcon('w-9 h-9'), open: () => { window.location.href = '/_calendar'; } },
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
            toggleSidebar(false);
            app.open();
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

// Clic fuori dalla nuvoletta: si chiude
document.addEventListener('click', (e) => {
    if (isAppsMenuOpen() && !e.target.closest('#appsLauncher')) toggleAppsMenu(false);
});
