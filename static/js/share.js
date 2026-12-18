// Credenziali temporanee di 1 ora per gli ospiti

async function openShareModal() {
    toggleSidebar(false);
    const modal = document.getElementById('shareModal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    await generateNewShareToken();
}

function closeShareModal() {
    const modal = document.getElementById('shareModal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

async function generateNewShareToken() {
    document.getElementById('shareUrlText').innerText = window.location.origin;
    document.getElementById('shareUserText').innerText = "Generazione...";
    document.getElementById('sharePassText').innerText = "Generazione...";

    const res = await apiFetch('/_share_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
    });
    if (res.ok) {
        const data = await res.json();
        document.getElementById('shareUserText').innerText = data.username;
        document.getElementById('sharePassText').innerText = data.password;
    } else {
        alert("Errore nella generazione delle credenziali temporanee.");
    }
}

function copyShareCredentials() {
    const url = document.getElementById('shareUrlText').innerText;
    const user = document.getElementById('shareUserText').innerText;
    const pass = document.getElementById('sharePassText').innerText;
    const text = `Accesso temporaneo (1 ora) a File Condivisi:\nLink: ${url}\nUsername: ${user}\nPassword: ${pass}`;

    navigator.clipboard.writeText(text).then(() => {
        const btn = document.getElementById('copyShareBtn');
        const orig = btn.innerText;
        btn.innerText = "✅ Copiato negli appunti!";
        setTimeout(() => { btn.innerText = orig; }, 2000);
    });
}

async function revokeAllTokens() {
    if (!confirm("Vuoi revocare immediatamente tutte le credenziali temporanee attive?")) return;
    const res = await apiFetch('/_revoke_tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
    });
    if (res.ok) {
        alert("Tutti gli accessi temporanei sono stati revocati.");
        closeShareModal();
    }
}
