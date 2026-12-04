// Note (solo admin): editor dei file .txt/.md nella cartella "Note" e visualizzazione formattata del Markdown.

let noteState = null;   // { path, name, mtime, saved: testo salvato, isMarkdown }

function isNoteEditorOpen() {
    return !document.getElementById('noteModal').classList.contains('hidden');
}

async function fetchNote(rawPath) {
    const res = await apiFetch(`/_note?path=${encodeURIComponent(rawPath)}`);
    if (!res.ok) return null;
    return res.json();
}

// --- Editor ---

async function openNoteEditor(rawPath, { startInEdit = false } = {}) {
    const note = await fetchNote(rawPath);
    if (!note) {
        alert("Impossibile aprire la nota.");
        return;
    }
    const name = rawPath.split('/').pop();
    const isMarkdown = name.toLowerCase().endsWith('.md');
    noteState = { path: rawPath, name, mtime: note.mtime, saved: note.content, isMarkdown };

    document.getElementById('noteTitle').innerText = name;
    document.getElementById('noteText').value = note.content;
    document.getElementById('noteModeSwitch').classList.toggle('hidden', !isMarkdown);
    document.getElementById('noteModeSwitch').classList.toggle('flex', isMarkdown);

    const modal = document.getElementById('noteModal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    // I .md già scritti si aprono formattati; quelli vuoti (o i .txt) direttamente in modifica
    setNoteMode(isMarkdown && !startInEdit && note.content.trim() ? 'preview' : 'edit');
    updateNoteStatus();
}

function setNoteMode(mode) {
    if (!noteState) return;
    const preview = mode === 'preview' && noteState.isMarkdown;
    const text = document.getElementById('noteText');
    const view = document.getElementById('notePreview');

    if (preview) view.firstElementChild.innerHTML = renderMarkdown(text.value);
    text.classList.toggle('hidden', preview);
    view.classList.toggle('hidden', !preview);

    const active = 'bg-violet-600 text-white';
    const idle = 'text-purple-300 hover:text-white';
    document.getElementById('noteEditTab').className = `px-2.5 py-1 rounded-md text-xs font-medium transition ${preview ? idle : active}`;
    document.getElementById('notePreviewTab').className = `px-2.5 py-1 rounded-md text-xs font-medium transition ${preview ? active : idle}`;
    if (!preview && !isTouchDevice()) text.focus();
}

function noteIsDirty() {
    return noteState && document.getElementById('noteText').value !== noteState.saved;
}

function updateNoteStatus(message) {
    const status = document.getElementById('noteStatus');
    if (message) status.innerText = message;
    else status.innerText = noteIsDirty() ? '● Modifiche non salvate' : '';
}

async function saveNote(force = false) {
    if (!noteState) return;
    const content = document.getElementById('noteText').value;
    const btn = document.getElementById('noteSaveBtn');
    btn.disabled = true;
    updateNoteStatus('Salvataggio...');
    try {
        const res = await apiFetch('/_note/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: noteState.path, content, mtime: noteState.mtime, force })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            noteState.saved = content;
            noteState.mtime = data.mtime;
            updateNoteStatus('✓ Salvato');
            setTimeout(() => { if (noteState && !noteIsDirty()) updateNoteStatus(); }, 1500);
            return true;
        }
        if (res.status === 409 && !force &&
            confirm("La nota è stata modificata da un'altra parte (es. un altro dispositivo).\nVuoi sovrascriverla con la tua versione?")) {
            return saveNote(true);
        }
        updateNoteStatus();
        alert(data.error || "Errore durante il salvataggio.");
        return false;
    } finally {
        btn.disabled = false;
    }
}

function closeNoteEditor() {
    if (noteIsDirty() && !confirm("Ci sono modifiche non salvate. Chiudere comunque?")) return;
    noteState = null;
    const modal = document.getElementById('noteModal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    document.getElementById('noteText').value = '';
    document.getElementById('notePreview').firstElementChild.innerHTML = '';
}

async function createNote() {
    if (!isNotesPath(currentPath)) return;
    let name = prompt("Nome della nuova nota (.md o .txt; senza estensione diventa .md):");
    if (!name || !name.trim()) return;
    name = name.trim();
    if (!isNoteName(name)) name += '.md';

    const path = currentPath + '/' + name;
    const res = await apiFetch('/_note/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, content: '', create: true })
    });
    if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Errore durante la creazione della nota.");
        return;
    }
    await loadDir(currentPath);
    openNoteEditor(path, { startInEdit: true });
}

document.getElementById('noteText').addEventListener('input', () => updateNoteStatus());

// Tab nell'editor: inserisce un rientro invece di spostare il focus
document.getElementById('noteText').addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    document.execCommand('insertText', false, '    ');
});

window.addEventListener('beforeunload', (e) => {
    if (noteIsDirty()) {
        e.preventDefault();
        e.returnValue = '';
    }
});

// --- Markdown -> HTML ---
// Il testo viene sempre "escapato": l'HTML scritto nella nota non viene eseguito, solo mostrato.

function unescapeHtml(str) {
    return str.replace(/&(amp|lt|gt|quot|#39|#96);/g, (_, e) => ({
        amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#96': '`'
    }[e]));
}

function safeUrl(url) {
    const u = unescapeHtml(url).trim();
    return /^(https?:|mailto:)/i.test(u) ? escapeHtml(u) : null;
}

function mdInline(text) {
    // Codice e link vengono messi da parte, così la formattazione (*, _, ~) non li tocca
    const tokens = [];
    const keep = (html) => `\u0000${tokens.push(html) - 1}\u0000`;

    let s = text.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${escapeHtml(c)}</code>`));
    s = escapeHtml(s);

    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
        const u = safeUrl(url);
        return u ? keep(`<img src="${u}" alt="${alt}">`) : alt;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
        const u = safeUrl(url);
        return u ? keep(`<a href="${u}" target="_blank" rel="noopener noreferrer">`) + label + keep('</a>') : label;
    });
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<\u0000]+[^\s<\u0000.,:;)!?])/g, (m, pre, url) =>
        pre + keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`));

    s = s.replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
         .replace(/(^|[^\w])__(?=\S)(.+?)__(?=[^\w]|$)/g, '$1<strong>$2</strong>')
         .replace(/\*(?=\S)(.+?)\*/g, '<em>$1</em>')
         .replace(/(^|[^\w])_(?=\S)(.+?)_(?=[^\w]|$)/g, '$1<em>$2</em>')
         .replace(/~~(?=\S)(.+?)~~/g, '<del>$1</del>');

    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[i]);
}

const MD_LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const MD_HR_RE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const MD_HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const MD_FENCE_RE = /^\s*(```|~~~)/;
const MD_TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function mdIsBlockStart(line, next) {
    return MD_FENCE_RE.test(line) || MD_HEADING_RE.test(line) || MD_HR_RE.test(line) ||
        /^\s*>/.test(line) || MD_LIST_RE.test(line) ||
        (line.includes('|') && next !== undefined && MD_TABLE_SEP_RE.test(next));
}

function mdListItem(text) {
    const task = text.match(/^\[([ xX])\]\s+(.*)$/);
    if (task) {
        const checked = task[1] !== ' ';
        return `<li class="task"><input type="checkbox" disabled ${checked ? 'checked' : ''}> ${mdInline(task[2])}`;
    }
    return `<li>${mdInline(text)}`;
}

function mdParseList(lines, i) {
    const first = lines[i].match(MD_LIST_RE);
    const indent = first[1].length;
    const ordered = /\d/.test(first[2]);
    const start = ordered ? parseInt(first[2], 10) : 1;
    const items = [];

    while (i < lines.length) {
        // Riga vuota tra due voci della stessa lista: la lista continua
        if (!lines[i].trim()) {
            const nextM = lines[i + 1] && lines[i + 1].match(MD_LIST_RE);
            if (nextM && nextM[1].length >= indent && items.length) { i++; continue; }
            break;
        }
        const m = lines[i].match(MD_LIST_RE);
        if (!m) {
            // Riga che continua la voce precedente
            if (items.length && /^\s+\S/.test(lines[i]) && !mdIsBlockStart(lines[i], lines[i + 1])) {
                items[items.length - 1].text += ' ' + lines[i].trim();
                i++;
                continue;
            }
            break;
        }
        if (m[1].length < indent) break;
        if (m[1].length > indent && items.length) {
            const [html, next] = mdParseList(lines, i);
            items[items.length - 1].children += html;
            i = next;
            continue;
        }
        if (/\d/.test(m[2]) !== ordered) break;
        items.push({ text: m[3], children: '' });
        i++;
    }

    const tag = ordered ? 'ol' : 'ul';
    const startAttr = ordered && start !== 1 ? ` start="${start}"` : '';
    const body = items.map(it => `${mdListItem(it.text)}${it.children}</li>`).join('');
    return [`<${tag}${startAttr}>${body}</${tag}>`, i];
}

function mdSplitRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

function renderMarkdown(src) {
    const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        let m;

        if (!line.trim()) { i++; continue; }

        if ((m = line.match(MD_FENCE_RE))) {
            const fence = m[1];
            const buf = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith(fence)) buf.push(lines[i++]);
            i++;
            out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
            continue;
        }

        if ((m = line.match(MD_HEADING_RE))) {
            const level = m[1].length;
            out.push(`<h${level}>${mdInline(m[2])}</h${level}>`);
            i++;
            continue;
        }

        if (MD_HR_RE.test(line)) {
            out.push('<hr>');
            i++;
            continue;
        }

        if (/^\s*>/.test(line)) {
            const buf = [];
            while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*> ?/, ''));
            out.push(`<blockquote>${renderMarkdown(buf.join('\n'))}</blockquote>`);
            continue;
        }

        if (line.includes('|') && lines[i + 1] !== undefined && MD_TABLE_SEP_RE.test(lines[i + 1])) {
            const head = mdSplitRow(line);
            const aligns = mdSplitRow(lines[i + 1]).map(c =>
                c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '');
            const cell = (tag, text, idx) =>
                `<${tag}${aligns[idx] ? ` style="text-align:${aligns[idx]}"` : ''}>${mdInline(text)}</${tag}>`;
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
                rows.push(`<tr>${mdSplitRow(lines[i]).map((c, idx) => cell('td', c, idx)).join('')}</tr>`);
                i++;
            }
            out.push(`<div class="md-table"><table><thead><tr>${head.map((c, idx) => cell('th', c, idx)).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
            continue;
        }

        if (MD_LIST_RE.test(line)) {
            const [html, next] = mdParseList(lines, i);
            out.push(html);
            i = next;
            continue;
        }

        // Paragrafo: gli a capo scritti nella nota vengono mantenuti
        const buf = [];
        while (i < lines.length && lines[i].trim() && (buf.length === 0 || !mdIsBlockStart(lines[i], lines[i + 1]))) {
            buf.push(mdInline(lines[i].trim()));
            i++;
        }
        out.push(`<p>${buf.join('<br>')}</p>`);
    }
    return out.join('\n');
}
