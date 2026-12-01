// Navigazione cartelle: elenco, ricerca, breadcrumb, griglia

async function loadDir(path = "/") {
    currentPath = path;
    clearSelection();
    clearTimeout(searchTimeout);
    
    const searchInput = document.getElementById('searchInput');
    searchInput.value = "";
    document.getElementById('clearSearchBtn').classList.add('hidden');

    const res = await apiFetch(`/_list?path=${encodeURIComponent(path)}`);
    const items = await res.json();

    allCurrentItems = items.filter(i => !systemFiles.includes(i.name));
    
    renderBreadcrumbs(path);
    renderGrid(allCurrentItems, false);
    loadRootSidebar();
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
    const parts = path.split('/').filter(Boolean);

    const createCrumb = (label, targetPath, isBold = false) => {
        const btn = document.createElement('button');
        btn.innerText = label;
        btn.className = `px-2 py-1 rounded transition hover:text-purple-100 hover:bg-purple-900/40 ${isBold ? 'font-semibold text-purple-200' : ''}`;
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

    const rootLabel = userRole === 'guest' ? 'File Condivisi' : 'Root';
    nav.appendChild(createCrumb(rootLabel, '/', true));
    let acc = "";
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
                            <p class="text-sm mt-1">${isSearchResult ? 'Prova con un altro termine di ricerca' : 'Carica o trascina qui dei file'}</p>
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
                         <div class="h-24 sm:h-28 w-full flex items-center justify-center text-5xl group-hover:scale-105 transition pointer-events-none">🌐</div>`;
            } else {
                thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center text-5xl group-hover:scale-105 transition pointer-events-none">📁</div>`;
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
                        <img src="${cleanUrl}" loading="lazy" class="object-cover h-full w-full group-hover:scale-105 transition">
                     </div>`;
        } else if (vidExts.includes(ext)) {
            openAction = () => openPreview(item.name, cleanUrl, 'video');
            thumb = `<div class="h-24 sm:h-28 w-full rounded-lg bg-[#0d0714] border border-purple-900/30 flex items-center justify-center relative pointer-events-none">
                        <span class="text-4xl">🎬</span>
                     </div>`;
        } else if (docExts.includes(ext)) {
            openAction = () => openPreview(item.name, cleanUrl, 'doc');
            thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center text-5xl pointer-events-none">📄</div>`;
        } else {
            openAction = () => openPreview(item.name, cleanUrl, 'other');
            thumb = `<div class="h-24 sm:h-28 w-full flex items-center justify-center text-5xl pointer-events-none">📦</div>`;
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
