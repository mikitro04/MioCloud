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

const systemFiles = ['index.html', 'cloud.py', 'vault.py', 'start.sh', 'requirements.txt', '__pycache__', '.temp_tokens.json', '.session_secret'];
const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'];
const vidExts = ['mp4', 'webm', 'ogg', 'mov'];
const docExts = ['pdf', 'txt', 'md', 'json', 'csv', 'xml', 'py', 'js', 'sh'];

// Rende sicuro un testo prima di inserirlo nell'HTML (nomi file scelti da altri)
function escapeHtml(str) {
    return String(str).replace(/[&<>"'`]/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'
    }[c]));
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
