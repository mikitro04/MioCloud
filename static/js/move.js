// Spostamento elementi: modale 'Sposta in...' e chiamata al server

async function openMoveModal() {
    if (selectedIndices.size === 0) return;
    const modal = document.getElementById('moveModal');
    const list = document.getElementById('moveDestList');
    list.innerHTML = `<div class="text-xs text-purple-400/60 p-3 text-center">Caricamento cartelle...</div>`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const selectedPaths = new Set(Array.from(selectedIndices).map(idx => cardElements[idx].dataset.path));
    const destinations = [];

    // Nella cassaforte le destinazioni restano dentro la cassaforte
    const inVault = isVaultPath(currentPath);
    const inNotes = isNotesPath(currentPath);
    const home = inVault ? VAULT_ROOT : (inNotes ? NOTES_ROOT : '/');
    if (currentPath !== home) {
        const homeLabel = inVault ? 'Cassaforte' : (inNotes ? 'Note' : (userRole === 'guest' ? 'File Condivisi (Home)' : 'Root (Home)'));
        const homeIcon = inVault
            ? iconImg('cassaforte.png', 'w-5 h-5')
            : inNotes ? iconImg('documentFile.png', 'w-5 h-5')
            : (userRole === 'guest' ? iconImg('sharedFiles.png', 'w-5 h-5') : iconImg('homePage.png', 'w-5 h-5'));
        destinations.push({ label: homeLabel, icon: homeIcon, path: home });
        const parent = currentPath.substring(0, currentPath.lastIndexOf('/')) || '/';
        if (parent !== home) {
            destinations.push({ label: `Cartella superiore (${parent})`, icon: '⬆️', path: parent });
        }
    }

    allCurrentItems.filter(i => i.is_dir).forEach(dir => {
        const fullP = (currentPath === "/" ? "" : currentPath) + "/" + dir.name;
        if (!selectedPaths.has(fullP)) {
            destinations.push({
                label: dir.name,
                icon: iconImg(folderIconName(dir), 'w-5 h-5'),
                path: fullP
            });
        }
    });

    if (currentPath !== "/" && userRole === "admin" && !inVault && !inNotes) {
        const res = await apiFetch(`/_list?path=${encodeURIComponent("/")}`);
        if (res.ok) {
            const rootItems = await res.json();
            rootItems.filter(i => i.is_dir && !systemFiles.includes(i.name)).forEach(dir => {
                const fullP = "/" + dir.name;
                if (fullP !== currentPath && !selectedPaths.has(fullP) && !destinations.some(d => d.path === fullP)) {
                    destinations.push({
                        label: `${dir.name} (Root)`,
                        icon: iconImg(folderIconName(dir), 'w-5 h-5'),
                        path: fullP
                    });
                }
            });
        }
    }

    list.innerHTML = "";
    if (destinations.length === 0) {
        list.innerHTML = `<div class="text-sm text-purple-400/60 p-4 text-center">Nessun'altra cartella disponibile.</div>`;
        return;
    }

    destinations.forEach(dest => {
        const btn = document.createElement('button');
        btn.className = "w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-purple-100 hover:bg-purple-900/50 border border-transparent hover:border-purple-700/50 transition text-left";
        btn.innerHTML = `<span class="w-5 h-5 flex items-center justify-center text-lg shrink-0">${dest.icon}</span><span class="truncate">${escapeHtml(dest.label)}</span>`;
        btn.onclick = async () => {
            const sources = Array.from(selectedPaths);
            closeMoveModal();
            await moveItems(sources, dest.path);
        };
        list.appendChild(btn);
    });
}

function closeMoveModal() {
    const modal = document.getElementById('moveModal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

async function moveItems(sources, destination) {
    if (sources.some(s => isVaultPath(s) !== isVaultPath(destination))) {
        internalDragPaths = [];
        alert("Non è possibile spostare file dentro o fuori dalla cassaforte.\nPer aggiungere file alla cassaforte, aprila e caricali da lì.");
        return;
    }
    if (sources.some(s => isNotesPath(s) !== isNotesPath(destination))) {
        internalDragPaths = [];
        alert("Non è possibile spostare file dentro o fuori dalle note.\nPer aggiungere una nota, aprila dal menù laterale e creala o caricala da lì.");
        return;
    }
    const res = await apiFetch('/_move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources, destination })
    });

    internalDragPaths = [];
    if (res.ok) {
        const data = await res.json();
        if (data.errors && data.errors.length > 0) {
            alert(`Impossibile spostare alcuni elementi (nome già esistente nella destinazione): ${data.errors.join(', ')}`);
        }
        const query = document.getElementById('searchInput').value.trim();
        if (query.length > 0) applySearchFilter();
        else loadDir(currentPath);
    } else {
        alert("Errore durante lo spostamento.");
    }
}
