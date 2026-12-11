// Avvio dell'applicazione

async function initApp() {
    const res = await apiFetch('/_whoami');
    if (res.ok) {
        const info = await res.json();
        userRole = info.role;
        if (userRole === 'guest') {
            document.getElementById('hamburgerBtn').classList.add('hidden');
            document.getElementById('guestBadge').classList.remove('hidden');
            document.getElementById('guestLogoutBtn').classList.remove('hidden');
        } else {
            document.getElementById('appsLauncher').classList.remove('hidden');
        }
    }
    if (window.location.hash === '#logs') {
        history.replaceState(null, '', window.location.pathname);
        loadDir('/', 'replace');
        if (userRole === 'admin') openActivityModal();
        return;
    }
    loadDir(pathFromHash(), "replace");
}

initApp();
