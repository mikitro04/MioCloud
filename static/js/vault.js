// Cassaforte cifrata (solo admin): richiesta della password, apertura e chiusura.
// Si richiude uscendo dalla cassaforte, con il pulsante "Chiudi", al logout e chiudendo/ricaricando la scheda.

let vaultPending = null;   // { path, historyMode, fallbackPath }: dove andare dopo la password (o se si annulla)
let vaultSetupMode = false;

function isVaultModalOpen() {
    return !document.getElementById('vaultModal').classList.contains('hidden');
}

async function openVaultPrompt(path, historyMode = 'push', fallbackPath = '/') {
    if (userRole !== 'admin') return;
    vaultPending = { path, historyMode, fallbackPath: isVaultPath(fallbackPath) ? '/' : fallbackPath };

    const res = await apiFetch('/_vault/status');
    if (!res.ok || !vaultPending) return;
    const status = await res.json();

    // Già aperta nel frattempo (es. da un'altra scheda): niente password
    if (status.unlocked) {
        const pending = vaultPending;
        vaultPending = null;
        loadDir(pending.path, pending.historyMode);
        return;
    }

    vaultSetupMode = !status.initialized;
    document.getElementById('vaultTitle').innerText = vaultSetupMode ? 'Crea la cassaforte' : 'Cassaforte chiusa';
    document.getElementById('vaultDescription').innerHTML = vaultSetupMode
        ? `Scegli la password della cassaforte (almeno ${status.min_password_len} caratteri), diversa da quella di accesso.
           I file verranno cifrati con questa password: <strong class="text-rose-300">se la dimentichi non potranno più essere recuperati.</strong>`
        : 'Inserisci la password della cassaforte per aprirla.';
    document.getElementById('vaultSubmitBtn').innerText = vaultSetupMode ? 'Crea e apri' : 'Apri';

    const pass = document.getElementById('vaultPassword');
    const confirmInput = document.getElementById('vaultPasswordConfirm');
    pass.value = '';
    confirmInput.value = '';
    pass.autocomplete = vaultSetupMode ? 'new-password' : 'current-password';
    confirmInput.closest('.pw-wrap').classList.toggle('hidden', !vaultSetupMode);
    hideAllPasswords(document.getElementById('vaultModal'));
    showVaultError('');

    const modal = document.getElementById('vaultModal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    toggleSidebar(false);
    pass.focus();
}

function hideVaultModal() {
    const modal = document.getElementById('vaultModal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    document.getElementById('vaultPassword').value = '';
    document.getElementById('vaultPasswordConfirm').value = '';
    hideAllPasswords(modal);
}

function cancelVaultPrompt() {
    hideVaultModal();
    const pending = vaultPending;
    vaultPending = null;
    if (pending) loadDir(pending.fallbackPath, 'replace');
}

function showVaultError(message) {
    const el = document.getElementById('vaultError');
    el.innerText = message;
    el.classList.toggle('hidden', !message);
}

async function submitVaultPassword(e) {
    e.preventDefault();
    const password = document.getElementById('vaultPassword').value;
    if (!password) return;
    if (vaultSetupMode && password !== document.getElementById('vaultPasswordConfirm').value) {
        showVaultError('Le due password non coincidono.');
        return;
    }

    const btn = document.getElementById('vaultSubmitBtn');
    const label = btn.innerText;
    btn.disabled = true;
    btn.innerText = 'Verifica...';
    try {
        const res = await apiFetch(vaultSetupMode ? '/_vault/setup' : '/_vault/unlock', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });
        if (res.ok) {
            hideVaultModal();
            const pending = vaultPending || { path: VAULT_ROOT, historyMode: 'push' };
            vaultPending = null;
            loadDir(pending.path, pending.historyMode);
        } else {
            const data = await res.json().catch(() => ({}));
            showVaultError(data.error || 'Impossibile aprire la cassaforte.');
            document.getElementById('vaultPassword').select();
        }
    } finally {
        btn.disabled = false;
        btn.innerText = label;
    }
}

// Chiude la cassaforte sul server (la chiave viene dimenticata)
function lockVault() {
    if (userRole !== 'admin') return Promise.resolve();
    return fetch('/_vault/lock', { method: 'POST', keepalive: true }).catch(() => {});
}

// Pulsante "Chiudi cassaforte": uscendo dalla cassaforte loadDir la richiude
function closeVault() {
    loadDir('/');
}

// Chiusura o ricarica della scheda: la cassaforte si richiude sempre
window.addEventListener('pagehide', () => {
    if (userRole === 'admin') navigator.sendBeacon('/_vault/lock');
});
