// Preferiti (solo admin): stellina sulle card, pulsante nella barra di selezione e sezione nel menù laterale

// Icona stella dei preferiti
function starSvg(className) {
    return `<img src="/_static/img/Star.webp" alt="Preferito" class="${className}" draggable="false">`;
}

// Tipo di anteprima in base all'estensione del file
function previewTypeFor(name) {
    const ext = name.split('.').pop().toLowerCase();
    if (imgExts.includes(ext)) return 'image';
    if (vidExts.includes(ext)) return 'video';
    if (ext === 'md') return 'markdown';
    if (model3dExts.includes(ext)) return '3d';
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
    const type = previewTypeFor(fav.name);
    let iconHtml;
    if (type === 'image') {
        iconHtml = `<img src="${thumbUrl(fav.path, encodeWebPath(fav.path))}" data-full="${encodeWebPath(fav.path)}" onerror="thumbFallback(this)" alt="" loading="lazy" class="w-5 h-5 object-cover rounded shrink-0 pointer-events-none">`;
    } else if (type === 'video') {
        iconHtml = `<span class="w-5 h-5 flex items-center justify-center text-base shrink-0">🎬</span>`;
    } else if (type === 'doc') {
        iconHtml = iconImg('documentFile.webp', 'w-5 h-5');
    } else {
        iconHtml = iconImg('unknownFile.webp', 'w-5 h-5');
    }
    btn.innerHTML = `
        <div class="flex items-center space-x-3 truncate">
            ${iconHtml}
            <span class="truncate">${escapeHtml(fav.name)}</span>
        </div>
        ${starSvg('fav-star-inline')}
    `;
    btn.onclick = () => {
        toggleSidebar(false);
        openPreview(fav.name, encodeWebPath(fav.path), type, fav.path);
    };
    return btn;
}
