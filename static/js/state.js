// Stato globale, costanti e utility condivise

let currentPath = "/";
let userRole = "admin";
let allCurrentItems = [];
let selectedIndices = new Set();
let lastSelectedIndex = null;
let cardElements = [];
let internalDragPaths = [];
let isSidebarOpen = false;
let searchTimeout = null;

const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window);
let touchSelectionMode = false;
let longPressTimer = null;
let longPressTriggered = false;
let touchStartPos = { x: 0, y: 0 };

// Cassaforte cifrata: percorso virtuale gestito dal server (i nomi con "." non esistono tra i file normali)
const VAULT_ROOT = '/.vault';
const isVaultPath = (p) => p === VAULT_ROOT || String(p).startsWith(VAULT_ROOT + '/');

// Note: cartella nascosta raggiungibile solo dalla barra laterale, con file .txt/.md modificabili
const NOTES_ROOT = '/.notes';
const isNotesPath = (p) => p === NOTES_ROOT || String(p).startsWith(NOTES_ROOT + '/');
const noteExts = ['txt', 'md'];
const isNoteName = (name) => noteExts.includes(String(name).split('.').pop().toLowerCase());

const systemFiles = ['index.html', 'cloud.py', 'vault.py', 'calendar_store.py', 'todo_store.py', 'wallet_store.py', 'media_store.py', 'start.sh', 'requirements.txt', '__pycache__', '.temp_tokens.json', '.session_secret'];
const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'];
const vidExts = ['mp4', 'webm', 'ogg', 'mov'];
const docExts = ['pdf', 'txt', 'md', 'json', 'csv', 'xml', 'py', 'js', 'sh'];
const model3dExts = ['stl', 'obj', '3mf', 'gcode', 'gco'];   // modelli 3D e file per stampanti 3D (js/viewer3d.js)

// Rende sicuro un testo prima di inserirlo nell'HTML (nomi file scelti da altri)
function escapeHtml(str) {
    return String(str).replace(/[&<>"'`]/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'
    }[c]));
}

// Icone personalizzate in /_static/img/
function iconImg(filename, sizeClass = 'w-5 h-5', alt = '') {
    return `<img src="/_static/img/${encodeURIComponent(filename)}" alt="${escapeHtml(alt)}" class="${sizeClass} object-contain shrink-0 pointer-events-none select-none" draggable="false">`;
}

function folderIconName(item) {
    if (item && item.is_shared_root) return 'sharedFiles.webp';
    return item && item.is_empty ? 'emptyFolder.webp' : 'folder.webp';
}

async function apiFetch(url, options = {}, { handleLocked = true } = {}) {
    const res = await fetch(url, options);
    if (res.status === 401) {
        // Query string unica per scavalcare eventuali copie in cache della pagina
        window.location.replace('/?t=' + Date.now());
        throw new Error('Sessione scaduta');
    }
    if (res.status === 423 && handleLocked) {
        // La cassaforte si è richiusa (es. dopo 30 minuti di inattività): chiede di nuovo la password
        openVaultPrompt(currentPath, 'replace', '/');
        throw new Error('Cassaforte chiusa');
    }
    return res;
}

function encodeWebPath(rawPath) {
    return rawPath.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

// Miniatura di una foto (molto più leggera dell'originale). Nella cassaforte e per GIF/SVG si usa l'originale
function thumbUrl(rawPath, fullUrl) {
    const ext = rawPath.split('.').pop().toLowerCase();
    if (isVaultPath(rawPath) || ext === 'gif' || ext === 'svg') return fullUrl;
    return '/_thumb?path=' + encodeURIComponent(rawPath);
}

// Se la miniatura non si può creare, si mostra la foto originale
function thumbFallback(img) {
    img.onerror = null;
    if (img.dataset.full && img.src !== img.dataset.full) img.src = img.dataset.full;
}
