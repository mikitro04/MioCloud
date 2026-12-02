// Pulsante "occhio" accanto a ogni campo password: mostra/nasconde quello che si è scritto.
// Si applica da solo a tutti gli <input type="password"> della pagina.

const EYE_OPEN = `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_CLOSED = `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M3 3l18 18M10.6 5.1A9.7 9.7 0 0112 5c6 0 9.5 7 9.5 7a16.6 16.6 0 01-3 3.9M6.6 6.6C3.9 8.4 2.5 12 2.5 12s3.5 7 9.5 7a9.4 9.4 0 004.4-1.1M9.9 9.9a3 3 0 004.2 4.2"/></svg>`;

function setPasswordVisible(input, visible) {
    input.type = visible ? 'text' : 'password';
    const btn = input.parentElement.querySelector('.pw-toggle');
    if (!btn) return;
    btn.innerHTML = visible ? EYE_CLOSED : EYE_OPEN;
    btn.title = visible ? 'Nascondi password' : 'Mostra password';
    btn.setAttribute('aria-label', btn.title);
}

// Rimette tutti i campi in modalità nascosta (es. quando si chiude una finestra)
function hideAllPasswords(root = document) {
    root.querySelectorAll('input.pw-input').forEach(input => setPasswordVisible(input, false));
}

function enhancePasswordInputs() {
    document.querySelectorAll('input[type="password"]:not(.pw-input)').forEach(input => {
        input.classList.add('pw-input', 'pr-10');
        const wrap = document.createElement('div');
        wrap.className = 'pw-wrap relative';
        // La visibilità del campo (classe "hidden") passa al contenitore, insieme all'occhio
        if (input.classList.contains('hidden')) {
            input.classList.remove('hidden');
            wrap.classList.add('hidden');
        }
        input.parentNode.insertBefore(wrap, input);
        wrap.appendChild(input);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.tabIndex = -1;
        btn.className = 'pw-toggle absolute inset-y-0 right-0 px-3 flex items-center text-purple-400/70 hover:text-purple-100 transition';
        btn.onclick = () => {
            setPasswordVisible(input, input.type === 'password');
            input.focus();
        };
        wrap.appendChild(btn);
        setPasswordVisible(input, false);
    });
}

enhancePasswordInputs();
