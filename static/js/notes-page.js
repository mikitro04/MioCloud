// Pagina delle note: elenco a sinistra, editor (con anteprima del Markdown) a destra

let notes = [];          // { path, name, folder, modified, size, snippet, content_match }
let folders = [];        // percorsi delle sottocartelle ("/.notes/Università", ...)
let current = null;      // { path, name, mtime, saved, isMarkdown }
let mode = 'edit';       // edit | split | preview
let searchQuery = '';
let searchTimer = null;
let collapsed = new Set(JSON.parse(localStorage.getItem('notesCollapsed') || '[]'));

const els = (id) => document.getElementById(id);
const baseName = (name) => name.replace(/\.(md|txt)$/i, '');
const folderLabel = (folder) => folder === NOTES_ROOT ? 'Note' : folder.slice(NOTES_ROOT.length + 1);

// --- Date ---

function relativeTime(sec) {
    const d = new Date(sec * 1000);
    const now = new Date();
    const time = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86400000);
    if (diff === 0) return `oggi ${time}`;
    if (diff === 1) return `ieri ${time}`;
    if (diff < 7) return d.toLocaleDateString('it-IT', { weekday: 'long' });
    return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

// --- Elenco ---

async function loadList(selectPath = null) {
    const q = searchQuery ? `?q=${encodeURIComponent(searchQuery)}` : '';
    const res = await apiFetch('/_notes/list' + q);
    if (!res.ok) {
        els('noteList').innerHTML = '<p class="text-sm text-rose-300 p-3">Impossibile leggere le note.</p>';
        return;
    }
    const data = await res.json();
    notes = data.notes;
    folders = data.folders;
    renderList();
    if (selectPath) openNote(selectPath, { skipSave: true });
}

function highlightText(text, q) {
    const safe = escapeHtml(text);
    if (!q) return safe;
    const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const idx = plain(text).indexOf(plain(q));
    if (idx < 0 || plain(text).length !== text.length) return safe;
    return escapeHtml(text.slice(0, idx)) + `<mark class="cal-mark">${escapeHtml(text.slice(idx, idx + q.length))}</mark>` + escapeHtml(text.slice(idx + q.length));
}

// Anteprima nell'elenco: testo semplice, senza i simboli del Markdown (#, **, - [x], tabelle...)
function plainSnippet(text) {
    return text
        .replace(/```|~~~/g, ' ')
        .replace(/(^|\s)#{1,6}\s+/g, '$1')
        .replace(/(^|\s)>\s?/g, '$1')
        .replace(/(^|\s)[-*+]\s+\[[ xX]\]\s+/g, '$1• ')
        .replace(/(^|\s)[-*+]\s+/g, '$1• ')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|~~|`)/g, '')
        .replace(/\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?/g, ' ')
        .replace(/\s*\|\s*/g, ' · ')
        .replace(/\s+/g, ' ')
        .replace(/(\s*·\s*)+/g, ' · ')
        .replace(/^ ?· |  ?·$/g, '')
        .trim();
}

function noteItem(n) {
    const active = current && current.path === n.path;
    const ext = n.name.split('.').pop().toLowerCase();
    return `
        <button data-path="${escapeHtml(n.path)}" class="note-item w-full text-left rounded-lg px-3 py-2 transition border ${active
            ? 'bg-violet-600/25 border-violet-500/50' : 'border-transparent hover:bg-purple-900/40'}">
            <span class="flex items-center gap-2">
                <span class="flex-1 truncate text-sm font-medium text-purple-50">${highlightText(baseName(n.name), searchQuery)}</span>
                <span class="text-[9px] font-bold uppercase px-1 py-px rounded ${ext === 'md' ? 'bg-violet-600/60 text-white' : 'bg-purple-900/80 text-purple-200'}">${escapeHtml(ext)}</span>
            </span>
            <span class="block text-[11px] text-purple-400/70 mt-0.5">${escapeHtml(relativeTime(n.modified))}</span>
            <span class="note-snippet text-xs text-purple-300/60 mt-0.5">${n.snippet ? highlightText(plainSnippet(n.snippet), searchQuery) : '<em>Nota vuota</em>'}</span>
        </button>`;
}

function renderList() {
    const box = els('noteList');
    const groups = {};
    notes.forEach(n => (groups[n.folder] = groups[n.folder] || []).push(n));
    els('listCount').innerText = searchQuery
        ? `${notes.length} risultat${notes.length === 1 ? 'o' : 'i'}`
        : `${notes.length} not${notes.length === 1 ? 'a' : 'e'}`;
    els('listTitle').innerText = searchQuery ? `Risultati per “${searchQuery}”` : 'Le tue note';

    if (notes.length === 0 && (searchQuery || folders.length === 0)) {
        box.innerHTML = `<p class="text-sm text-purple-300/60 text-center px-4 py-10">${searchQuery
            ? 'Nessuna nota contiene questo testo.'
            : 'Non hai ancora nessuna nota.<br>Creane una con <b>+ Nuova nota</b>.'}</p>`;
        return;
    }

    const html = [];
    // Note fuori dalle cartelle, poi una sezione per cartella (anche vuota, se non si sta cercando)
    if (groups[NOTES_ROOT]) html.push(`<div class="space-y-0.5">${groups[NOTES_ROOT].map(noteItem).join('')}</div>`);
    const shown = searchQuery ? folders.filter(f => groups[f]) : folders;
    shown.forEach(f => {
        const list = groups[f] || [];
        const isCollapsed = collapsed.has(f) && !searchQuery;
        const depth = f.split('/').length - 3;
        html.push(`
            <section style="margin-left:${depth * 0.75}rem">
                <div class="group flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-purple-900/30">
                    <button data-toggle="${escapeHtml(f)}" class="flex-1 min-w-0 flex items-center gap-2 text-left">
                        <svg class="w-3 h-3 shrink-0 text-purple-400/70 transition-transform ${isCollapsed ? '' : 'rotate-90'}" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"></path></svg>
                        <img src="/_static/img/${list.length ? 'folder.webp' : 'emptyFolder.webp'}" alt="" class="w-4 h-4 object-contain">
                        <span class="truncate text-xs font-semibold text-purple-200">${escapeHtml(f.split('/').pop())}</span>
                        <span class="text-[11px] text-purple-400/50">${list.length}</span>
                    </button>
                    <button data-new-in="${escapeHtml(f)}" title="Nuova nota in questa cartella" class="opacity-60 group-hover:opacity-100 w-6 h-6 rounded text-purple-200 hover:bg-purple-800/60">+</button>
                    <button data-del-folder="${escapeHtml(f)}" title="Elimina cartella" class="opacity-0 group-hover:opacity-100 w-6 h-6 rounded text-rose-300 hover:bg-rose-950/60 text-sm">&times;</button>
                </div>
                <div class="${isCollapsed ? 'hidden' : ''} mt-0.5 space-y-0.5 pl-3 border-l border-purple-900/60 ml-2.5">
                    ${list.length ? list.map(noteItem).join('') : '<p class="text-[11px] text-purple-400/50 px-3 py-1.5">Cartella vuota</p>'}
                </div>
            </section>`);
    });
    box.innerHTML = html.join('');

    box.querySelectorAll('.note-item').forEach(b => b.onclick = () => openNote(b.dataset.path));
    box.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => {
        const f = b.dataset.toggle;
        collapsed.has(f) ? collapsed.delete(f) : collapsed.add(f);
        localStorage.setItem('notesCollapsed', JSON.stringify([...collapsed]));
        renderList();
    });
    box.querySelectorAll('[data-new-in]').forEach(b => b.onclick = () => createNote(b.dataset.newIn));
    box.querySelectorAll('[data-del-folder]').forEach(b => b.onclick = () => deleteFolder(b.dataset.delFolder));
}

function onSearchInput() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
        searchQuery = els('searchInput').value.trim();
        loadList();
    }, 220);
}

// --- Nota aperta ---

function isDirty() {
    return current && els('noteText').value !== current.saved;
}

async function openNote(path, { skipSave = false } = {}) {
    if (current && current.path === path && !skipSave) {
        document.body.classList.add('note-open');
        return;
    }
    // Passando a un'altra nota, quella aperta viene salvata
    if (!skipSave && isDirty() && !(await saveNote())) return;

    const note = await fetchNote(path);
    if (!note) {
        alert('Impossibile aprire la nota.');
        return;
    }
    const name = path.split('/').pop();
    current = { path, name, mtime: note.mtime, saved: note.content, isMarkdown: name.toLowerCase().endsWith('.md') };
    els('noteText').value = note.content;
    els('noteTitle').innerText = baseName(name);
    const folder = path.slice(0, path.lastIndexOf('/'));
    els('noteFolder').innerText = '📁 ' + folderLabel(folder) + ' · ' + name;
    els('downloadLink').href = encodeWebPath(path);
    els('downloadLink').setAttribute('download', name);
    els('modeSwitch').classList.toggle('hidden', !current.isMarkdown);
    els('modeSwitch').classList.toggle('flex', current.isMarkdown);
    els('emptyState').classList.add('hidden');
    els('editorWrap').classList.remove('hidden');
    els('editorWrap').classList.add('flex');
    document.body.classList.add('note-open');
    history.replaceState(null, '', '#' + encodeWebPath(path.slice(NOTES_ROOT.length)));

    // Le note Markdown già scritte si aprono formattate (affiancate sugli schermi larghi)
    const wide = window.matchMedia('(min-width: 1280px)').matches;
    setMode(!current.isMarkdown || !note.content.trim() ? 'edit' : (wide ? 'split' : 'preview'));
    updateStatus();
    renderList();
}

function closeNote() {
    current = null;
    els('editorWrap').classList.add('hidden');
    els('editorWrap').classList.remove('flex');
    els('emptyState').classList.remove('hidden');
    document.body.classList.remove('note-open');
    history.replaceState(null, '', window.location.pathname);
    renderList();
}

async function backToList() {
    if (isDirty() && !(await saveNote())) return;
    document.body.classList.remove('note-open');
}

function setMode(m) {
    if (!current) return;
    mode = current.isMarkdown ? m : 'edit';
    const text = els('noteText');
    const view = els('notePreview');
    text.classList.toggle('hidden', mode === 'preview');
    view.classList.toggle('hidden', mode === 'edit');
    view.classList.toggle('border-l', mode === 'split');
    view.classList.toggle('border-purple-900/60', mode === 'split');
    if (mode !== 'edit') renderPreview();
    document.querySelectorAll('#modeSwitch [data-mode]').forEach(b => {
        const on = b.dataset.mode === mode;
        b.classList.remove('bg-violet-600', 'text-white', 'text-purple-300', 'hover:text-white');
        b.classList.add('px-2.5', 'py-1', 'rounded-md', 'text-xs', 'font-medium', 'transition', ...(on ? ['bg-violet-600', 'text-white'] : ['text-purple-300', 'hover:text-white']));
    });
    if (mode !== 'preview' && !isTouchDevice()) text.focus();
}

let previewTimer = null;
function renderPreview() {
    els('notePreview').firstElementChild.innerHTML = renderMarkdown(els('noteText').value);
}

function updateStatus(message) {
    const status = els('noteStatus');
    if (message) {
        status.innerText = message;
        status.className = 'whitespace-nowrap text-purple-300';
    } else if (isDirty()) {
        status.innerText = '● Modifiche non salvate';
        status.className = 'whitespace-nowrap text-amber-300';
    } else {
        status.innerText = '';
    }
    els('saveBtn').disabled = !isDirty();
    const text = els('noteText').value;
    const words = (text.match(/\S+/g) || []).length;
    els('noteCounts').innerText = `${words} parol${words === 1 ? 'a' : 'e'} · ${text.length} caratteri`;
}

async function saveNote(force = false) {
    if (!current || (!isDirty() && !force)) return true;
    const content = els('noteText').value;
    const btn = els('saveBtn');
    btn.disabled = true;
    updateStatus('Salvataggio...');
    const res = await apiFetch('/_note/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: current.path, content, mtime: current.mtime, force })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
        current.saved = content;
        current.mtime = data.mtime;
        updateStatus('✓ Salvato');
        setTimeout(() => { if (current && !isDirty()) updateStatus(); }, 1500);
        // Aggiorna data e anteprima nell'elenco senza ricaricare tutto
        const n = notes.find(x => x.path === current.path);
        if (n) {
            n.modified = Math.floor(Date.now() / 1000);
            n.snippet = content.split(/\s+/).join(' ').trim().slice(0, 220);
            notes.sort((a, b) => b.modified - a.modified);
            renderList();
        }
        return true;
    }
    if (res.status === 409 && !force &&
        confirm("La nota è stata modificata da un'altra parte (es. un altro dispositivo).\nVuoi sovrascriverla con la tua versione?")) {
        return saveNote(true);
    }
    updateStatus();
    alert(data.error || 'Errore durante il salvataggio.');
    return false;
}

// --- Creare, rinominare, spostare, eliminare ---

async function createNote(folder = NOTES_ROOT) {
    if (isDirty() && !(await saveNote())) return;
    let name = prompt(`Nome della nuova nota${folder !== NOTES_ROOT ? ` (in “${folderLabel(folder)}”)` : ''}:\n.md (formattata) o .txt; senza estensione diventa .md`, 'Nuova nota');
    if (!name || !name.trim()) return;
    name = name.trim();
    if (!isNoteName(name)) name += '.md';
    const path = folder + '/' + name;
    const res = await apiFetch('/_note/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, content: '', create: true })
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error || 'Errore durante la creazione della nota.');
        return;
    }
    if (searchQuery) { els('searchInput').value = ''; searchQuery = ''; }
    collapsed.delete(folder);
    await loadList(path);
}

async function createFolder() {
    const name = prompt('Nome della nuova cartella:');
    if (!name || !name.trim()) return;
    const res = await apiFetch('/_mkdir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: NOTES_ROOT, name: name.trim() })
    });
    if (!res.ok) {
        alert('Impossibile creare la cartella (nome non valido o già esistente?).');
        return;
    }
    loadList();
}

async function renameNote() {
    toggleMoreMenu(false);
    if (!current) return;
    if (isDirty() && !(await saveNote())) return;
    const ext = current.name.split('.').pop();
    let name = prompt('Nuovo nome della nota:', baseName(current.name));
    if (!name || !name.trim()) return;
    name = name.trim();
    if (!isNoteName(name)) name += '.' + ext;
    if (name === current.name) return;
    const res = await apiFetch('/_rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_path: current.path, new_name: name })
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(res.status === 409 ? 'Esiste già una nota con questo nome.' : (data.error || 'Errore durante la rinomina.'));
        return;
    }
    const newPath = current.path.slice(0, current.path.lastIndexOf('/') + 1) + name;
    current = null;
    await loadList(newPath);
}

async function deleteNote() {
    toggleMoreMenu(false);
    if (!current) return;
    if (!confirm(`Eliminare definitivamente la nota “${baseName(current.name)}”?`)) return;
    const res = await apiFetch('/_delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: [current.path] })
    });
    if (!res.ok) {
        alert("Errore durante l'eliminazione.");
        return;
    }
    current.saved = els('noteText').value;   // niente avviso "modifiche non salvate"
    closeNote();
    loadList();
}

async function deleteFolder(folder) {
    const inside = notes.filter(n => n.folder === folder || n.folder.startsWith(folder + '/')).length;
    const msg = inside
        ? `La cartella “${folderLabel(folder)}” contiene ${inside} not${inside === 1 ? 'a' : 'e'}.\nEliminarla insieme alle note? L'operazione non si può annullare.`
        : `Eliminare la cartella vuota “${folderLabel(folder)}”?`;
    if (!confirm(msg)) return;
    const res = await apiFetch('/_delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: [folder] })
    });
    if (!res.ok) {
        alert("Errore durante l'eliminazione.");
        return;
    }
    if (current && current.path.startsWith(folder + '/')) {
        current.saved = els('noteText').value;
        closeNote();
    }
    loadList();
}

function openMoveModal() {
    toggleMoreMenu(false);
    if (!current) return;
    const here = current.path.slice(0, current.path.lastIndexOf('/'));
    const targets = [NOTES_ROOT, ...folders].filter(f => f !== here);
    const list = els('moveList');
    list.innerHTML = targets.length ? targets.map(f => `
        <button data-dest="${escapeHtml(f)}" class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-purple-100 hover:bg-purple-900/50 text-left">
            <img src="/_static/img/${f === NOTES_ROOT ? 'notes.webp' : 'folder.webp'}" alt="" class="w-5 h-5 object-contain">
            <span class="truncate">${escapeHtml(f === NOTES_ROOT ? 'Note (fuori dalle cartelle)' : folderLabel(f))}</span>
        </button>`).join('')
        : '<p class="text-sm text-purple-300/60 text-center p-4">Non ci sono altre cartelle.<br>Creane una con “Nuova cartella”.</p>';
    list.querySelectorAll('[data-dest]').forEach(b => b.onclick = () => moveNote(b.dataset.dest));
    els('moveModal').classList.remove('hidden');
    els('moveModal').classList.add('flex');
}

function closeMoveModal() {
    els('moveModal').classList.add('hidden');
    els('moveModal').classList.remove('flex');
}

async function moveNote(dest) {
    closeMoveModal();
    if (isDirty() && !(await saveNote())) return;
    const res = await apiFetch('/_move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources: [current.path], destination: dest })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || (data.errors && data.errors.length)) {
        alert(data.error || 'Impossibile spostare: nella cartella c’è già una nota con lo stesso nome.');
        return;
    }
    const newPath = dest + '/' + current.name;
    collapsed.delete(dest);
    current = null;
    await loadList(newPath);
}

// --- Menù e tastiera ---

function toggleMoreMenu(force) {
    const menu = els('moreMenu');
    menu.classList.toggle('open', typeof force === 'boolean' ? force : !menu.classList.contains('open'));
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('#moreMenu') && !e.target.closest('#moreBtn')) toggleMoreMenu(false);
});

window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveNote();
    } else if (e.key === 'Escape') {
        if (!els('moveModal').classList.contains('hidden')) closeMoveModal();
        else if (els('moreMenu').classList.contains('open')) toggleMoreMenu(false);
        else if (document.activeElement === els('searchInput') && els('searchInput').value) {
            els('searchInput').value = '';
            onSearchInput();
        }
    }
});

els('noteText').addEventListener('input', () => {
    updateStatus();
    if (mode === 'split') {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(renderPreview, 150);
    }
});

// Tab nell'editor: inserisce un rientro invece di spostare il focus
els('noteText').addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    document.execCommand('insertText', false, '    ');
});

window.addEventListener('beforeunload', (e) => {
    if (isDirty()) {
        e.preventDefault();
        e.returnValue = '';
    }
});

// --- Avvio: se l'indirizzo contiene una nota (es. /_notes#/Università/esami.md), la riapre ---
(function start() {
    let initial = null;
    try {
        const h = decodeURIComponent(window.location.hash.slice(1));
        if (h.startsWith('/') && isNoteName(h)) initial = NOTES_ROOT + h;
    } catch { /* indirizzo non valido: si parte dall'elenco */ }
    loadList(initial);
})();
