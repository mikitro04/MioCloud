// Barra laterale con le cartelle root (solo admin)

function toggleSidebar(forceState) {
    if (userRole !== 'admin') return;
    isSidebarOpen = typeof forceState === 'boolean' ? forceState : !isSidebarOpen;
    const sidebar = document.getElementById('sidebar');
    const backdrop = document.getElementById('sidebarBackdrop');

    if (isSidebarOpen) {
        sidebar.classList.remove('-translate-x-full');
        backdrop.classList.remove('hidden');
    } else {
        sidebar.classList.add('-translate-x-full');
        backdrop.classList.add('hidden');
    }
}

async function loadRootSidebar() {
    if (userRole !== 'admin') return;
    const [items, favorites] = await Promise.all([
        apiFetch(`/_list?path=${encodeURIComponent("/")}`).then(res => res.json()),
        fetchFavorites()
    ]);
    const rootFolders = items.filter(i => i.is_dir && !systemFiles.includes(i.name));

    const list = document.getElementById('sidebarList');
    list.innerHTML = "";

    const createNavItem = (label, icon, targetPath, isShared = false) => {
        const btn = document.createElement('button');
        const isActive = currentPath === targetPath || (targetPath !== "/" && currentPath.startsWith(targetPath + "/"));
        
        let styleClasses = "";
        if (isShared) {
            styleClasses = isActive
                ? 'bg-fuchsia-600/30 text-fuchsia-100 border border-fuchsia-400/60'
                : 'bg-fuchsia-950/30 text-fuchsia-200 hover:bg-fuchsia-900/40 border border-fuchsia-800/50';
        } else {
            styleClasses = isActive
                ? 'bg-violet-600/30 text-purple-50 border border-violet-500/50'
                : 'text-purple-200/80 hover:bg-purple-900/40 hover:text-white border border-transparent';
        }

        btn.className = `w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition text-left ${styleClasses}`;
        btn.innerHTML = `
            <div class="flex items-center space-x-3 truncate">
                <span class="w-5 h-5 flex items-center justify-center text-lg shrink-0">${icon}</span>
                <span class="truncate">${escapeHtml(label)}</span>
            </div>
            ${isShared ? '<span class="text-[10px] uppercase tracking-wider bg-fuchsia-500/20 text-fuchsia-300 px-1.5 py-0.5 rounded shrink-0">1h</span>' : ''}
        `;
        btn.onclick = () => {
            loadDir(targetPath);
            toggleSidebar(false);
        };

        if (targetPath !== currentPath) {
            btn.ondragover = (e) => {
                if (internalDragPaths.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    btn.classList.add('border-fuchsia-400', 'bg-fuchsia-950/60', 'border-dashed');
                }
            };
            btn.ondragleave = () => {
                btn.classList.remove('border-fuchsia-400', 'bg-fuchsia-950/60', 'border-dashed');
            };
            btn.ondrop = async (e) => {
                e.preventDefault();
                e.stopPropagation();
                btn.classList.remove('border-fuchsia-400', 'bg-fuchsia-950/60', 'border-dashed');
                if (internalDragPaths.length > 0) {
                    await moveItems(internalDragPaths, targetPath);
                    toggleSidebar(false);
                }
            };
        }

        return btn;
    };

    list.appendChild(createNavItem('Root (Home)', iconImg('homePage.png', 'w-5 h-5'), '/'));

    const sharedFolder = rootFolders.find(f => f.is_shared_root);
    const normalFolders = rootFolders.filter(f => !f.is_shared_root);

    if (sharedFolder) {
        list.appendChild(createNavItem(sharedFolder.name, iconImg('sharedFiles.png', 'w-5 h-5'), '/' + sharedFolder.name, true));
    }

    list.appendChild(createActivityNavItem());

    // Cassaforte: raggiungibile solo da qui. Niente trascinamento: i file non si spostano dentro/fuori
    const vaultBtn = createNavItem('Cassaforte', iconImg('cassaforte.png', 'w-5 h-5'), VAULT_ROOT);
    vaultBtn.ondragover = vaultBtn.ondragleave = vaultBtn.ondrop = null;
    list.appendChild(vaultBtn);

    // Note: anche loro solo da qui, senza trascinamento dentro/fuori
    const notesBtn = createNavItem('Note', iconImg('documentFile.png', 'w-5 h-5'), NOTES_ROOT);
    notesBtn.ondragover = notesBtn.ondragleave = notesBtn.ondrop = null;
    list.appendChild(notesBtn);

    if (favorites.length > 0) {
        const favDivider = document.createElement('div');
        favDivider.className = "pt-2 pb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-purple-400/50";
        favDivider.innerText = "Preferiti";
        list.appendChild(favDivider);

        favorites.forEach(fav => {
            if (fav.is_dir) {
                // Le cartelle preferite si comportano come le altre: si aprono e accettano il trascinamento
                const btn = createNavItem(fav.name, iconImg(folderIconName(fav), 'w-5 h-5'), fav.path);
                btn.title = fav.path;
                btn.insertAdjacentHTML('beforeend', starSvg('fav-star-inline'));
                list.appendChild(btn);
            } else {
                list.appendChild(createFavoriteFileItem(fav));
            }
        });
    }

    if (normalFolders.length > 0) {
        const divider = document.createElement('div');
        divider.className = "pt-2 pb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-purple-400/50";
        divider.innerText = "Cartelle principali";
        list.appendChild(divider);

        normalFolders.forEach(folder => {
            list.appendChild(createNavItem(folder.name, iconImg(folderIconName(folder), 'w-5 h-5'), '/' + folder.name, false));
        });
    }
}
