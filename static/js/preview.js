// Visualizzatore integrato (anteprima file)

let viewer3d = null;   // modulo del visualizzatore 3D, caricato alla prima apertura di un modello

function openPreview(name, url, type, rawPath = '') {
    const modal = document.getElementById('modal');
    const body = document.getElementById('modalBody');
    document.getElementById('modalTitle').innerText = name;
    document.getElementById('downloadLink').href = url;

    if (type === 'image') {
        body.innerHTML = `<img src="${url}" class="max-h-[75vh] max-w-full rounded">`;
    } else if (type === 'video') {
        body.innerHTML = `<video src="${url}" controls autoplay class="max-h-[75vh] max-w-full rounded"></video>`;
    } else if (type === 'markdown') {
        body.innerHTML = `<div class="text-purple-300/60 text-sm">Caricamento...</div>`;
        fetchNote(rawPath).then(note => {
            if (document.getElementById('modalTitle').innerText !== name) return;
            body.innerHTML = note
                ? `<article class="md-body w-full self-start max-w-3xl mx-auto select-text">${renderMarkdown(note.content)}</article>`
                : `<div class="text-rose-300 text-sm">Impossibile aprire il file.</div>`;
        });
    } else if (type === '3d') {
        // Modelli 3D: three.js viene scaricato solo la prima volta che serve
        body.innerHTML = `<div class="text-purple-300/60 text-sm">Caricamento del visualizzatore 3D...</div>`;
        const ext = name.split('.').pop().toLowerCase();
        import('/_static/js/viewer3d.js')
            .then(v => {
                viewer3d = v;
                if (document.getElementById('modalTitle').innerText !== name) return;
                return v.open3D(body, url, ext === 'gco' ? 'gcode' : ext);
            })
            .catch(() => {
                body.innerHTML = `<div class="text-center text-sm"><p class="text-rose-300 mb-2">Visualizzatore 3D non disponibile.</p>
                    <p class="text-purple-300/60">Serve la connessione a internet per caricarlo la prima volta.</p></div>`;
            });
    } else if (type === 'doc') {
        body.innerHTML = `<iframe src="${url}" class="w-full h-[75vh] bg-white rounded"></iframe>`;
    } else {
        body.innerHTML = `<div class="text-purple-300/70 text-center">
                            <p class="mb-3">Nessuna anteprima integrata per questo formato.</p>
                            <a href="${url}" download class="bg-violet-600 hover:bg-violet-500 text-white px-4 py-2 rounded transition">Scarica file</a>
                          </div>`;
    }
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

function closeModal() {
    const modal = document.getElementById('modal');
    // Il visualizzatore 3D libera la scheda grafica (solo se è stato caricato)
    if (viewer3d) viewer3d.dispose3D();
    document.getElementById('modalBody').innerHTML = "";
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}
