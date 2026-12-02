// Preferiti (solo admin): stellina sulle card, pulsante nella barra di selezione e sezione nel menù laterale

// Icona stella; il colore (#8e2fa1) è definito in style.css
function starSvg(className) {
    return `<svg class="${className}" viewBox="0 0 24 24" fill="currentColor" aria-label="Preferito"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/></svg>`;
}

// Tipo di anteprima in base all'estensione del file
function previewTypeFor(name) {
    const ext = name.split('.').pop().toLowerCase();
    if (imgExts.includes(ext)) return 'image';
    if (vidExts.includes(ext)) return 'video';
    if (docExts.includes(ext)) return 'doc';
    return 'other';
}

async function fetchFavorites() {
    if (userRole !== 'admin') return [];
    const res = await apiFetch('/_favorites');
    return res.ok ? res.json() : [];
}

// Elementi selezionati che possono diventare preferiti (la cartella condivisa è esclusa)
function selectedFavoriteCandidates() {
    return Array.from(selectedIndices)
        .map(idx => cardElements[idx])
        .filter(card => card && card.dataset.sharedRoot !== 'true');
}

// Aggiorna il pulsante ⭐ della barra di selezione: "Aggiungi" o "Rimuovi"
function updateFavoriteButton() {
    const btn = document.getElementById('favoriteBtn');
    const cards = selectedFavoriteCandidates();
    // Nella cassaforte niente preferiti: i nomi finirebbero in chiaro nel file dei preferiti
    if (userRole !== 'admin' || cards.length === 0 || isVaultPath(currentPath)) {
        btn.classList.add('hidden');
        btn.classList.remove('flex');
        return;
    }
    const allFav = cards.every(c => c.dataset.favorite === 'true');
    btn.title = allFav ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti';
    document.getElementById('favoriteBtnLabel').innerText = allFav ? 'Rimuovi preferito' : 'Preferito';
    btn.classList.remove('hidden');
    btn.classList.add('flex');
}

async function toggleFavoriteSelected() {
    const cards = selectedFavoriteCandidates();
    if (cards.length === 0) return;
    const allFav = cards.every(c => c.dataset.favorite === 'true');

    const res = await apiFetch('/_favorite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: cards.map(c => c.dataset.path), favorite: !allFav })
    });

    if (res.ok) {
        const query = document.getElementById('searchInput').value.trim();
        if (query.length > 0) {
            applySearchFilter();
            loadRootSidebar();
        } else {
            loadDir(currentPath);
        }
    } else {
        alert("Errore durante l'aggiornamento dei preferiti.");
    }
}

// Voce del menù laterale per un file preferito: apre l'anteprima
function createFavoriteFileItem(fav) {
    const btn = document.createElement('button');
    btn.className = "w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition text-left text-purple-200/80 hover:bg-purple-900/40 hover:text-white border border-transparent";
    btn.title = fav.path;
    btn.innerHTML = `
        <div class="flex items-center space-x-3 truncate">
            <span class="text-lg shrink-0">📄</span>
            <span class="truncate">${escapeHtml(fav.name)}</span>
        </div>
        ${starSvg('fav-star-inline')}
    `;
    btn.onclick = () => {
        toggleSidebar(false);
        openPreview(fav.name, encodeWebPath(fav.path), previewTypeFor(fav.name));
    };
    return btn;
}
