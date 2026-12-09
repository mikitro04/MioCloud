// Pagina di accesso: invia le credenziali e, se corrette, entra nel cloud

document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('submitBtn');
    const errBox = document.getElementById('errorBox');
    errBox.classList.add('hidden');
    btn.disabled = true;
    btn.innerText = 'Accesso in corso...';

    try {
        const res = await fetch('/_login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: document.getElementById('username').value.trim(),
                password: document.getElementById('password').value
            })
        });

        if (res.ok) {
            // Se si era aperta la pagina del calendario o delle note, si torna lì
            window.location.href = ['/_calendar', '/_notes'].includes(window.location.pathname) ? window.location.pathname : '/';
        } else {
            const data = await res.json().catch(() => ({}));
            errBox.innerText = data.error || 'Credenziali non valide.';
            errBox.classList.remove('hidden');
        }
    } catch (err) {
        errBox.innerText = 'Errore di connessione al server.';
        errBox.classList.remove('hidden');
    } finally {
        btn.disabled = false;
        btn.innerText = 'Accedi';
    }
});
