// Avvio dell'applicazione

async function initApp() {
    const res = await apiFetch('/_whoami');
    if (res.ok) {
        const info = await res.json();
        userRole = info.role;
        if (userRole === 'guest') {
            document.getElementById('hamburgerBtn').classList.add('hidden');
            document.getElementById('guestBadge').classList.remove('hidden');
        } else {
            document.getElementById('appsLauncher').classList.remove('hidden');
        }
    }
    loadDir(pathFromHash(), "replace");
}

initApp();
