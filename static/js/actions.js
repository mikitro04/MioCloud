// Operazioni sui file: rinomina, nuova cartella, elimina

async function renameSelected() {
    if (selectedIndices.size !== 1) return;
    const idx = Array.from(selectedIndices)[0];
    const card = cardElements[idx];
    if (card.dataset.sharedRoot === 'true') {
        alert("La cartella 'File Condivisi' non può essere rinominata.");
        return;
    }
    const oldName = card.dataset.name;
    const oldPath = card.dataset.path;

    const newName = prompt("Nuovo nome:", oldName);
    if (!newName || !newName.trim() || newName.trim() === oldName) return;

    const res = await apiFetch('/_rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_path: oldPath, new_name: newName.trim() })
    });

    if (res.ok) {
        const query = document.getElementById('searchInput').value.trim();
        if (query.length > 0) applySearchFilter();
        else loadDir(currentPath);
    } else if (res.status === 409) {
        alert("Esiste già un file o una cartella con questo nome.");
    } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Errore durante la rinomina.");
    }
}

async function createFolder() {
    const name = prompt("Nome della nuova cartella:");
    if (!name || !name.trim()) return;

    const res = await apiFetch('/_mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: currentPath, name: name.trim() })
    });

    if (res.ok) {
        loadDir(currentPath);
    } else {
        alert("Errore durante la creazione della cartella.");
    }
}

async function deleteSelected() {
    if (selectedIndices.size === 0) return;

    const pathsToDelete = Array.from(selectedIndices)
        .filter(idx => cardElements[idx].dataset.sharedRoot !== 'true')
        .map(idx => cardElements[idx].dataset.path);

    if (pathsToDelete.length === 0) {
        alert("La cartella 'File Condivisi' non può essere eliminata.");
        return;
    }

    const count = pathsToDelete.length;
    if (!confirm(`Sei sicuro di voler eliminare definitivamente ${count} element${count === 1 ? 'o' : 'i'}?`)) return;

    const res = await apiFetch('/_delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: pathsToDelete })
    });

    if (res.ok) {
        const query = document.getElementById('searchInput').value.trim();
        if (query.length > 0) applySearchFilter();
        else loadDir(currentPath);
    } else {
        alert("Errore durante l'eliminazione.");
    }
}
