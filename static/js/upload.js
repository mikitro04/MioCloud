// Caricamento file: pulsante e trascinamento dal computer

async function handleFilesUpload(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (isNotesPath(currentPath)) {
        const rejected = Array.from(fileList).filter(f => !isNoteName(f.name));
        if (rejected.length > 0) {
            alert(`Nelle note si possono caricare solo file .txt e .md.\nScartati: ${rejected.map(f => f.name).join(', ')}`);
            fileList = Array.from(fileList).filter(f => isNoteName(f.name));
            if (fileList.length === 0) return;
        }
    }
    const status = document.getElementById('uploadStatus');
    status.classList.remove('hidden');

    for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        status.innerText = `Caricamento (${i + 1}/${fileList.length}): ${file.name}...`;

        await apiFetch(`/_upload?path=${encodeURIComponent(currentPath)}`, {
            method: 'POST',
            headers: {
                'X-File-Name': encodeURIComponent(file.name),
                'Content-Type': 'application/octet-stream'
            },
            body: file
        });
    }

    status.classList.add('hidden');
    status.innerText = "";
    loadDir(currentPath);
}

let dragCounter = 0;
const dropOverlay = document.getElementById('dropOverlay');

window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (internalDragPaths.length === 0 && e.dataTransfer.types.includes('Files')) {
        dragCounter++;
        dropOverlay.classList.remove('hidden');
        dropOverlay.classList.add('flex');
    }
});

window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    if (internalDragPaths.length === 0) {
        dragCounter--;
        if (dragCounter <= 0) {
            dragCounter = 0;
            dropOverlay.classList.add('hidden');
            dropOverlay.classList.remove('flex');
        }
    }
});

window.addEventListener('dragover', (e) => {
    e.preventDefault();
});

window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    dropOverlay.classList.add('hidden');
    dropOverlay.classList.remove('flex');

    if (internalDragPaths.length === 0 && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFilesUpload(e.dataTransfer.files);
    }
});
