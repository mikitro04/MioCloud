// Navigazione cartelle: elenco, ricerca, breadcrumb, griglia

// --- Cronologia del browser ---
// Ogni cartella aperta diventa una voce della cronologia (URL tipo "/#/Documenti/Foto"),
// così le frecce avanti/indietro del browser navigano tra le cartelle
// e ricaricando la pagina si resta nella cartella corrente.

function pathFromHash() {
    try {
        const p = decodeURIComponent(window.location.hash.slice(1));
        return p.startsWith('/') ? p : '/';
    } catch {
        return '/';
    }
}

function updateHistory(path, mode) {
    if (mode === 'none') return;
    // Nella cassaforte l'indirizzo non contiene i nomi delle cartelle (resterebbero in chiaro nella cronologia)
    const url = path === '/' ? window.location.pathname
        : '#' + (isVaultPath(path) ? VAULT_ROOT : encodeWebPath(path));
    if (mode === 'replace') {
        history.replaceState({ path }, '', url);
    } else if (history.state?.path !== path) {
        history.pushState({ path }, '', url);
    }
}

window.addEventListener('popstate', (e) => {
    // Se è aperta l'anteprima di un file, la chiude prima di cambiare cartella
    if (!document.getElementById('modal').classList.contains('hidden')) closeModal();
    loadDir(e.state?.path ?? pathFromHash(), 'none');
});

let loadDirRequestId = 0;

// historyMode: 'push' (nuova voce), 'replace' (sostituisce la voce attuale), 'none' (da avanti/indietro)
async function loadDir(path = "/", historyMode = "push") {
    // Le note hanno la loro pagina (es. vecchi link "/#/.notes/...")
    if (isNotesPath(path)) {
        window.location.href = '/_notes';
        return;
    }
    const requestId = ++loadDirRequestId;
    const previousPath = currentPath;
    currentPath = path;

    // Uscendo dalla cassaforte, si richiude
    if (isVaultPath(previousPath) && !isVaultPath(path)) lockVault();
    clearSelection();
    clearTimeout(searchTimeout);
    
    const searchInput = document.getElementById('searchInput');
    searchInput.value = "";
    document.getElementById('clearSearchBtn').classList.add('hidden');

    const res = await apiFetch(`/_list?path=${encodeURIComponent(path)}`, {}, { handleLocked: false });
    // Se nel frattempo è partita un'altra navigazione (es. più "indietro" di fila), ignora questa risposta
    if (requestId !== loadDirRequestId) return;
    if (res.status === 423) {
        // Cassaforte chiusa: chiede la password e poi riprova; se si annulla torna alla cartella precedente
        currentPath = isVaultPath(previousPath) ? '/' : previousPath;
        if (isVaultPath(previousPath)) document.getElementById('grid').innerHTML = "";
        openVaultPrompt(path, historyMode, currentPath);
        return;
    }
    if (!res.ok) {
        // Cartella inesistente o non accessibile (es. link vecchio): torna alla radice
        if (path !== "/") loadDir("/", "replace");
        return;
    }
    const items = await res.json();
    if (requestId !== loadDirRequestId) return;
    updateHistory(path, historyMode);

    allCurrentItems = items.filter(i => !systemFiles.includes(i.name));
    
    renderBreadcrumbs(path);
    renderGrid(allCurrentItems, false);
    loadRootSidebar();
    updateVaultUI();
}

// Dentro la cassaforte la pagina diventa un'"app" a sé (come il calendario): intestazione dedicata,
// pulsante per tornare al cloud, stato del lucchetto; spariscono logo, menù laterale e pulsante delle app
function updateVaultUI() {
    const inVault = isVaultPath(currentPath);
    document.body.classList.toggle('app-vault', inVault);
    const lockBtn = document.getElementById('vaultLockBtn');
    lockBtn.classList.toggle('hidden', !inVault);
    lockBtn.classList.toggle('flex', inVault);
    document.title = inVault ? 'Cassaforte · My Personal Cloud' : 'My Personal Cloud';
    document.getElementById('searchInput').placeholder = inVault ? 'Cerca nella cassaforte...' : 'Cerca nelle cartelle...';
    if (inVault && isSidebarOpen) toggleSidebar(false);
}

function applySearchFilter() {
    const query = document.getElementById('searchInput').value.trim();
    const clearBtn = document.getElementById('clearSearchBtn');

    clearTimeout(searchTimeout);

    if (query.length > 0) {
        clearBtn.classList.remove('hidden');
        clearBtn.classList.add('flex');

        searchTimeout = setTimeout(async () => {
            clearSelection();
            const res = await apiFetch(`/_search?path=${encodeURIComponent(currentPath)}&q=${encodeURIComponent(query)}`);
            if (res.ok) {
                const results = await res.json();
                const filteredResults = results.filter(i => !systemFiles.includes(i.name));
                renderGrid(filteredResults, true);
            }
        }, 250);
    } else {
        clearBtn.classList.add('hidden');
        clearBtn.classList.remove('flex');
        clearSelection();
        renderGrid(allCurrentItems, false);
    }
}

function clearSearch() {
    document.getElementById('searchInput').value = "";
    applySearchFilter();
}

function renderBreadcrumbs(path) {
    const nav = document.getElementById('breadcrumbs');
    nav.innerHTML = "";
    const inVault = isVaultPath(path);
    const base = inVault ? VAULT_ROOT : '';
    const parts = path.slice(base.length).split('/').filter(Boolean);

    const createCrumb = (label, targetPath, isBold = false, iconHtml = '') => {
        const btn = document.createElement('button');
        btn.className = `px-2 py-1 rounded transition hover:text-purple-100 hover:bg-purple-900/40 flex items-center space-x-1.5 ${isBold ? 'font-semibold text-purple-200' : ''}`;
        if (iconHtml) {
            btn.innerHTML = `${iconHtml}<span>${escapeHtml(label)}</span>`;
        } else {
            btn.innerText = label;
        }
        btn.onclick = () => loadDir(targetPath);

        if (targetPath !== currentPath) {
            btn.ondragover = (e) => {
                if (internalDragPaths.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    btn.classList.add('bg-fuchsia-500/20', 'text-fuchsia-300', 'ring-1', 'ring-fuchsia-400');
                }
            };
            btn.ondragleave = () => {
                btn.classList.remove('bg-fuchsia-500/20', 'text-fuchsia-300', 'ring-1', 'ring-fuchsia-400');
            };
            btn.ondrop = async (e) => {
                e.preventDefault();
                e.stopPropagation();
                btn.classList.remove('bg-fuchsia-500/20', 'text-fuchsia-300', 'ring-1', 'ring-fuchsia-400');
                if (internalDragPaths.length > 0) {
                    await moveItems(internalDragPaths, targetPath);
                }
            };
        }
        return btn;
    };

    // Nella cassaforte il nome è già nell'intestazione: il primo passo del percorso è "Tutti i file"
    const rootLabel = inVault ? 'Tutti i file' : (userRole === 'guest' ? 'File Condivisi' : 'Root');
    const rootIcon = inVault ? ''
        : (userRole === 'guest' ? iconImg('sharedFiles.webp', 'w-4 h-4') : iconImg('homePage.webp', 'w-4 h-4'));
    nav.appendChild(createCrumb(rootLabel, inVault ? VAULT_ROOT : '/', true, rootIcon));
    let acc = base;
    parts.forEach(p => {
        acc += "/" + p;
        const sep = document.createElement('span');
        sep.innerText = "/";
        sep.className = "text-purple-700";
        nav.appendChild(sep);
        nav.appendChild(createCrumb(p, acc));
    });
}

function renderGrid(items, isSearchResult = false) {
    const grid = document.getElementById('grid');
    grid.innerHTML = "";
    cardElements = [];

    if (items.length === 0) {
        grid.innerHTML = `<div class="col-span-full text-center py-20 text-purple-400/50">
                            <p class="text-lg">${isSearchResult ? 'Nessun risultato trovato' : 'Cartella vuota'}</p>
                            <p class="text-sm mt-1">${isSearchResult ? 'Prova con un altro termine di ricerca'
                                : (isVaultPath(currentPath) ? 'Carica o trascina qui dei file: verranno cifrati' : 'Carica o trascina qui dei file')}</p>
                          </div>`;
        return;
    }

    items.forEach((item, index) => {
        const ext = item.name.split('.').pop().toLowerCase();
        const rawPath = item.path || ((currentPath === "/" ? "" : currentPath) + "/" + item.name);
        const cleanUrl = encodeWebPath(rawPath);
        const parentFolder = rawPath.substring(0, rawPath.lastIndexOf('/')) || '/';
        const isSharedRoot = Boolean(item.is_shared_root);

        const card = document.createElement('div');
        card.dataset.path = rawPath;
        card.dataset.name = item.name;
        card.dataset.sharedRoot = isSharedRoot ? 'true' : 'false';
        card.dataset.favorite = item.is_favorite ? 'true' : 'false';
        card.draggable = !isSharedRoot && !isTouchDevice();

        if (isSharedRoot) {
            card.className = "file-card bg-gradient-to-b from-fuchsia-950/60 to-[#1b0d2b] hover:from-fuchsia-900/50 hover:to-purple-900/40 border border-fuchsia-500/60 rounded-xl p-3 cursor-pointer transition flex flex-col items-center text-center group relative shadow-md shadow-fuchsia-950/30";
        } else {
            card.className = "file-card bg-[#170d26] hover:bg-purple-900/35 border border-purple-900/50 rounded-xl p-3 cursor-pointer transition flex flex-col items-center text-center group relative";
        }

        let openAction = () => {};
        let thumb = "";

        if (item.is_dir) {
            openAction = () => loadDir(rawPath);
            if (isSharedRoot) {
                thumb = `<span class="absolute top-2 right-2 text-[10px] font-semibold uppercase tracking-wider bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/40 px-1.5 py-0.5 rounded-md pointer-events-none">Condivisa</span>
                         <div class="h-24 sm:h-28 w-full flex items-center justify-center group-hover:scale-105 transition pointer-events-none">${iconImg('sharedFiles.webp', 'w-16 h-16 sm:w-20 sm:h-20')}</div>`;
            } else {
                thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center group-hover:scale-105 transition pointer-events-none">${iconImg(folderIconName(item), 'w-16 h-16 sm:w-20 sm:h-20')}</div>`;
            }

            card.ondragover = (e) => {
                if (internalDragPaths.length > 0 && !internalDragPaths.includes(rawPath)) {
                    e.preventDefault();
                    e.stopPropagation();
                    card.classList.add('border-fuchsia-400', 'bg-fuchsia-950/50', 'border-dashed');
                }
            };
            card.ondragleave = (e) => {
                e.stopPropagation();
                card.classList.remove('border-fuchsia-400', 'bg-fuchsia-950/50', 'border-dashed');
            };
            card.ondrop = async (e) => {
                e.preventDefault();
                e.stopPropagation();
                card.classList.remove('border-fuchsia-400', 'bg-fuchsia-950/50', 'border-dashed');
                if (internalDragPaths.length > 0 && !internalDragPaths.includes(rawPath)) {
                    await moveItems(internalDragPaths, rawPath);
                }
            };
        } else if (imgExts.includes(ext)) {
            openAction = () => openPreview(item.name, cleanUrl, 'image');
            thumb = `<div class="h-24 sm:h-28 w-full rounded-lg overflow-hidden bg-[#08040d] flex items-center justify-center pointer-events-none">
                        <img src="${thumbUrl(rawPath, cleanUrl)}" data-full="${cleanUrl}" onerror="thumbFallback(this)" loading="lazy" decoding="async" class="object-cover h-full w-full group-hover:scale-105 transition">
                     </div>`;
        } else if (vidExts.includes(ext)) {
            openAction = () => openPreview(item.name, cleanUrl, 'video');
            thumb = `<div class="h-24 sm:h-28 w-full rounded-lg bg-[#0d0714] border border-purple-900/30 flex items-center justify-center relative pointer-events-none">
                        <span class="text-4xl">🎬</span>
                     </div>`;
        } else if (ext === 'md' && !isVaultPath(rawPath)) {
            // I .md si vedono formattati (sola lettura; si modificano dalla pagina delle note)
            openAction = () => openPreview(item.name, cleanUrl, 'markdown', rawPath);
            thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center group-hover:scale-105 transition pointer-events-none relative">
                        ${iconImg('documentFile.webp', 'w-16 h-16 sm:w-20 sm:h-20')}
                        <span class="absolute bottom-1 right-1 text-[10px] font-bold uppercase bg-violet-600/80 text-white px-1.5 py-0.5 rounded">${escapeHtml(ext)}</span>
                     </div>`;
        } else if (model3dExts.includes(ext)) {
            openAction = () => openPreview(item.name, cleanUrl, '3d');
            thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center group-hover:scale-105 transition pointer-events-none relative">
                        ${iconImg('file3d.svg', 'w-16 h-16 sm:w-20 sm:h-20')}
                        <span class="absolute bottom-1 right-1 text-[10px] font-bold uppercase bg-violet-600/80 text-white px-1.5 py-0.5 rounded">${escapeHtml(ext)}</span>
                     </div>`;
        } else if (docExts.includes(ext)) {
            openAction = () => openPreview(item.name, cleanUrl, 'doc');
            thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center group-hover:scale-105 transition pointer-events-none">${iconImg('documentFile.webp', 'w-16 h-16 sm:w-20 sm:h-20')}</div>`;
        } else {
            openAction = () => openPreview(item.name, cleanUrl, 'other');
            thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center group-hover:scale-105 transition pointer-events-none">${iconImg('unknownFile.webp', 'w-16 h-16 sm:w-20 sm:h-20')}</div>`;
        }

        card.onclick = (e) => handleCardClick(e, index, openAction);
        card.ondblclick = () => {
            if (!isTouchDevice()) openAction();
        };

        card.addEventListener('touchstart', (e) => {
            if (isSharedRoot) return;
            if (e.touches.length !== 1) return;
            longPressTriggered = false;
            touchStartPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };

            longPressTimer = setTimeout(() => {
                longPressTriggered = true;
                touchSelectionMode = true;
                selectedIndices.add(index);
                lastSelectedIndex = index;
                if (navigator.vibrate) navigator.vibrate(35);
                updateSelectionUI();
            }, 450);
        }, { passive: true });

        card.addEventListener('touchmove', (e) => {
            if (!longPressTimer) return;
            const dx = Math.abs(e.touches[0].clientX - touchStartPos.x);
            const dy = Math.abs(e.touches[0].clientY - touchStartPos.y);
            if (dx > 10 || dy > 10) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        }, { passive: true });

        card.addEventListener('touchend', () => {
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        });

        card.addEventListener('touchcancel', () => {
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        });

        card.ondragstart = (e) => {
            if (isSharedRoot || isTouchDevice()) {
                e.preventDefault();
                return;
            }
            if (!selectedIndices.has(index)) {
                selectedIndices.clear();
                selectedIndices.add(index);
                lastSelectedIndex = index;
                updateSelectionUI();
            }
            internalDragPaths = Array.from(selectedIndices)
                .filter(idx => cardElements[idx].dataset.sharedRoot !== 'true')
                .map(idx => cardElements[idx].dataset.path);

            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', JSON.stringify(internalDragPaths));
            
            selectedIndices.forEach(idx => {
                if (cardElements[idx].dataset.sharedRoot !== 'true') {
                    cardElements[idx].classList.add('opacity-40');
                }
            });
        };

        card.ondragend = () => {
            internalDragPaths = [];
            cardElements.forEach(c => {
                c.classList.remove('opacity-40', 'border-fuchsia-400', 'bg-fuchsia-950/50', 'border-dashed');
            });
        };

        const checkboxHtml = !isSharedRoot 
            ? `<div class="mobile-checkbox hidden absolute top-2 right-2 w-6 h-6 rounded-full border-2 border-purple-400/60 bg-[#0d0714]/80 items-center justify-center z-10 pointer-events-none shadow-md"></div>` 
            : '';

        const locationBadge = isSearchResult 
            ? `<span class="mt-1 text-[11px] text-violet-300/60 truncate w-full pointer-events-none" title="${escapeHtml(parentFolder)}">📍 ${escapeHtml(parentFolder)}</span>` 
            : '';

        const favoriteStar = item.is_favorite && !isSharedRoot ? starSvg('fav-star') : '';

        card.innerHTML = `
            ${checkboxHtml}
            ${favoriteStar}
            ${thumb}
            <p class="mt-2.5 text-sm font-medium ${isSharedRoot ? 'text-fuchsia-100' : 'text-purple-100'} truncate w-full pointer-events-none" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</p>
            ${locationBadge}
        `;
        grid.appendChild(card);
        cardElements.push(card);
    });
}
