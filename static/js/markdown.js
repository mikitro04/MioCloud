// Markdown -> HTML (note e anteprima dei file .md) e lettura del testo di una nota dal server.
// Il testo viene sempre "escapato": l'HTML scritto nella nota non viene eseguito, solo mostrato.

async function fetchNote(rawPath) {
    const res = await apiFetch(`/_note?path=${encodeURIComponent(rawPath)}`);
    if (!res.ok) return null;
    return res.json();
}

function unescapeHtml(str) {
    return str.replace(/&(amp|lt|gt|quot|#39|#96);/g, (_, e) => ({
        amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#96': '`'
    }[e]));
}

function safeUrl(url) {
    const u = unescapeHtml(url).trim();
    return /^(https?:|mailto:)/i.test(u) ? escapeHtml(u) : null;
}

// Formule LaTeX con KaTeX (caricato da CDN). Se KaTeX non è disponibile si mostra il sorgente.
// 'trust: false' impedisce a \href, \url e simili di inserire link o HTML arbitrario.
function renderMath(tex, display) {
    if (window.katex) {
        try {
            return katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, strict: 'ignore' });
        } catch (_) { /* errore inatteso: mostra il sorgente */ }
    }
    const src = escapeHtml(display ? `$$${tex}$$` : `$${tex}$`);
    return display ? `<pre><code>${src}</code></pre>` : `<code>${src}</code>`;
}

// $$...$$ e \[...\] (formula centrata), $...$ e \(...\) (nel testo).
// Per $...$ vale la regola di Pandoc: niente spazio subito dopo l'apertura o prima della chiusura,
// e nessuna cifra subito dopo la chiusura (così "costa $5 o $10" resta testo normale).
const MD_MATH_RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?![\s$])((?:\\.|[^$\\])*?(?:\\.|[^\s\\]))\$(?!\d)/g;

function mdInline(text) {
    // Codice, formule e link vengono messi da parte, così la formattazione (*, _, ~) non li tocca
    const tokens = [];
    const keep = (html) => `\u0000${tokens.push(html) - 1}\u0000`;

    let s = text.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${escapeHtml(c)}</code>`));
    s = s.replace(MD_MATH_RE, (m, dd, br, pa, d) =>
        keep(dd !== undefined ? renderMath(dd, true)
           : br !== undefined ? renderMath(br, true)
           : pa !== undefined ? renderMath(pa, false)
           : renderMath(d, false)));
    s = s.replace(/\\\$/g, '$');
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
const MD_MATH_BLOCK_RE = /^\s*(\$\$|\\\[)/;
const MD_TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function mdIsBlockStart(line, next) {
    return MD_FENCE_RE.test(line) || MD_MATH_BLOCK_RE.test(line) || MD_HEADING_RE.test(line) || MD_HR_RE.test(line) ||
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

        // Formula centrata: $$ ... $$ (o \[ ... \]) su una o più righe
        if ((m = line.match(MD_MATH_BLOCK_RE))) {
            const close = m[1] === '$$' ? '$$' : '\\]';
            const first = line.trim().slice(2);
            const buf = [];
            let j = i, rest = first, end = -1;
            while (true) {
                end = rest.indexOf(close);
                if (end !== -1) { buf.push(rest.slice(0, end)); break; }
                buf.push(rest);
                if (++j >= lines.length) break;
                rest = lines[j];
            }
            // Solo se la formula si chiude e dopo la chiusura non c'è altro testo
            if (end !== -1 && !rest.slice(end + 2).trim()) {
                out.push(`<div class="md-math">${renderMath(buf.join('\n'), true)}</div>`);
                i = j + 1;
                continue;
            }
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
