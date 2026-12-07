// Selezione elementi: click, tocco prolungato, rettangolo col mouse

function clearSelection() {
    selectedIndices.clear();
    lastSelectedIndex = null;
    touchSelectionMode = false;
    updateSelectionUI();
}

function updateSelectionUI() {
    if (selectedIndices.size === 0) {
        touchSelectionMode = false;
    }

    cardElements.forEach((card, idx) => {
        const isSharedRoot = card.dataset.sharedRoot === 'true';
        const checkbox = card.querySelector('.mobile-checkbox');
        const isSelected = selectedIndices.has(idx);

        if (isSelected) {
            card.classList.remove('border-purple-900/50', 'bg-[#170d26]', 'border-fuchsia-500/60', 'bg-gradient-to-b', 'from-fuchsia-950/60', 'to-[#1b0d2b]');
            card.classList.add('border-violet-400', 'bg-purple-900/50', 'shadow-md', 'shadow-violet-950/60');
        } else {
            card.classList.remove('border-violet-400', 'bg-purple-900/50', 'shadow-md', 'shadow-violet-950/60');
            if (isSharedRoot) {
                card.classList.add('border-fuchsia-500/60', 'bg-gradient-to-b', 'from-fuchsia-950/60', 'to-[#1b0d2b]');
            } else {
                card.classList.add('border-purple-900/50', 'bg-[#170d26]');
            }
        }

        if (checkbox) {
            if (touchSelectionMode && !isSharedRoot) {
                checkbox.classList.remove('hidden');
                checkbox.classList.add('flex');
                if (isSelected) {
                    checkbox.classList.remove('bg-[#0d0714]/80', 'border-purple-400/60');
                    checkbox.classList.add('bg-violet-500', 'border-violet-300', 'text-white');
                    checkbox.innerHTML = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"></path></svg>`;
                } else {
                    checkbox.classList.remove('bg-violet-500', 'border-violet-300', 'text-white');
                    checkbox.classList.add('bg-[#0d0714]/80', 'border-purple-400/60');
                    checkbox.innerHTML = "";
                }
            } else {
                checkbox.classList.add('hidden');
                checkbox.classList.remove('flex');
            }
        }
    });

    const actionBar = document.getElementById('actionBar');
    const defaultActions = document.getElementById('defaultActions');
    const countLabel = document.getElementById('selectedCount');
    const renameBtn = document.getElementById('renameBtn');

    if (selectedIndices.size > 0) {
        defaultActions.classList.add('hidden');
        actionBar.classList.remove('hidden');
        actionBar.classList.add('flex');
        countLabel.innerText = `${selectedIndices.size}`;

        if (selectedIndices.size === 1) {
            renameBtn.classList.remove('hidden');
            renameBtn.classList.add('flex');
        } else {
            renameBtn.classList.add('hidden');
            renameBtn.classList.remove('flex');
        }
        updateFavoriteButton();
    } else {
        actionBar.classList.add('hidden');
        actionBar.classList.remove('flex');
        defaultActions.classList.remove('hidden');
    }
}

function toggleIndexSelection(index) {
    if (selectedIndices.has(index)) {
        selectedIndices.delete(index);
    } else {
        selectedIndices.add(index);
    }
    lastSelectedIndex = index;
    updateSelectionUI();
}

function handleCardClick(e, index, openAction) {
    e.stopPropagation();

    if (longPressTriggered) {
        longPressTriggered = false;
        return;
    }

    if (isTouchDevice()) {
        if (touchSelectionMode) {
            if (cardElements[index].dataset.sharedRoot === 'true') return;
            toggleIndexSelection(index);
        } else {
            openAction();
        }
        return;
    }

    if (e.shiftKey && lastSelectedIndex !== null) {
        if (!e.ctrlKey && !e.metaKey) selectedIndices.clear();
        const start = Math.min(lastSelectedIndex, index);
        const end = Math.max(lastSelectedIndex, index);
        for (let i = start; i <= end; i++) {
            selectedIndices.add(i);
        }
    } else if (e.ctrlKey || e.metaKey) {
        if (selectedIndices.has(index)) {
            selectedIndices.delete(index);
        } else {
            selectedIndices.add(index);
        }
        lastSelectedIndex = index;
    } else {
        selectedIndices.clear();
        selectedIndices.add(index);
        lastSelectedIndex = index;
    }

    updateSelectionUI();
}

let isDragging = false;
let startX = 0, startY = 0;
let initialSelection = new Set();
const selectionBox = document.getElementById('selectionBox');

document.addEventListener('mousedown', (e) => {
    if (isTouchDevice() || e.button !== 0) return;
    if (e.target.closest('.file-card') || 
        e.target.closest('header') || 
        e.target.closest('#sidebar') ||
        e.target.closest('#shareModal') ||
        e.target.closest('#moveModal') ||
        e.target.closest('#modal') ||
        e.target.closest('#activityModal') ||
        e.target.closest('#vaultModal') ||
        e.target.closest('#noteModal') ||
        e.target.closest('#appsLauncher') ||
        e.target.closest('button') ||
        e.target.closest('input') ||
        e.target.closest('label') ||
        e.target.closest('a')) {
        return;
    }

    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;

    if (e.ctrlKey || e.metaKey) {
        initialSelection = new Set(selectedIndices);
    } else {
        initialSelection.clear();
        clearSelection();
    }

    selectionBox.style.left = `${startX}px`;
    selectionBox.style.top = `${startY}px`;
    selectionBox.style.width = '0px';
    selectionBox.style.height = '0px';
    selectionBox.classList.remove('hidden');
});

window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const currentX = e.clientX;
    const currentY = e.clientY;

    const left = Math.min(startX, currentX);
    const top = Math.min(startY, currentY);
    const width = Math.abs(currentX - startX);
    const height = Math.abs(currentY - startY);

    selectionBox.style.left = `${left}px`;
    selectionBox.style.top = `${top}px`;
    selectionBox.style.width = `${width}px`;
    selectionBox.style.height = `${height}px`;

    const boxRect = { left, top, right: left + width, bottom: top + height };
    selectedIndices = new Set(initialSelection);

    cardElements.forEach((card, idx) => {
        const rect = card.getBoundingClientRect();
        const intersects = !(
            rect.right < boxRect.left ||
            rect.left > boxRect.right ||
            rect.bottom < boxRect.top ||
            rect.top > boxRect.bottom
        );
        if (intersects) {
            selectedIndices.add(idx);
            lastSelectedIndex = idx;
        }
    });

    updateSelectionUI();
});

window.addEventListener('mouseup', () => {
    if (isDragging) {
        isDragging = false;
        selectionBox.classList.add('hidden');
    }
});

document.getElementById('workspace').addEventListener('click', (e) => {
    if (isTouchDevice() && touchSelectionMode && !e.target.closest('.file-card')) {
        clearSelection();
    }
});
