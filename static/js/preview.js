// Visualizzatore integrato (anteprima file)

function openPreview(name, url, type) {
    const modal = document.getElementById('modal');
    const body = document.getElementById('modalBody');
    document.getElementById('modalTitle').innerText = name;
    document.getElementById('downloadLink').href = url;

    if (type === 'image') {
        body.innerHTML = `<img src="${url}" class="max-h-[75vh] max-w-full rounded">`;
    } else if (type === 'video') {
        body.innerHTML = `<video src="${url}" controls autoplay class="max-h-[75vh] max-w-full rounded"></video>`;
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
    document.getElementById('modalBody').innerHTML = "";
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}
