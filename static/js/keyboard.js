// Scorciatoie da tastiera (Esc, Canc, F2)

window.addEventListener('keydown', (e) => {
    const isSearchFocused = document.activeElement === document.getElementById('searchInput');
    const isModalOpen = !document.getElementById('modal').classList.contains('hidden');
    const isShareOpen = !document.getElementById('shareModal').classList.contains('hidden');
    const isMoveOpen = !document.getElementById('moveModal').classList.contains('hidden');
    const isActivityOpen = !document.getElementById('activityModal').classList.contains('hidden');
    const isVaultOpen = isVaultModalOpen();
    const isNoteOpen = isNoteEditorOpen();
    const isAppsOpen = isAppsMenuOpen();

    if (isNoteOpen) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            saveNote();
        } else if (e.key === 'Escape') {
            closeNoteEditor();
        }
        return;
    }

    if (e.key === 'Escape') {
        if (isVaultOpen) cancelVaultPrompt();
        else if (isAppsOpen) toggleAppsMenu(false);
        else if (isModalOpen) closeModal();
        else if (isActivityOpen) closeActivityModal();
        else if (isShareOpen) closeShareModal();
        else if (isMoveOpen) closeMoveModal();
        else if (isSidebarOpen) toggleSidebar(false);
        else if (selectedIndices.size > 0) clearSelection();
        else if (isSearchFocused) {
            clearSearch();
            document.activeElement.blur();
        }
        return;
    }

    if (isSearchFocused || isModalOpen || isShareOpen || isMoveOpen || isActivityOpen || isVaultOpen || isSidebarOpen || isAppsOpen) return;

    if (e.key === 'Delete' && selectedIndices.size > 0) {
        deleteSelected();
    } else if (e.key === 'F2' && selectedIndices.size === 1) {
        e.preventDefault();
        renameSelected();
    }
});
