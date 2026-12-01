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

const systemFiles = ['index.html', 'cloud.py', 'start.sh', '.temp_tokens.json', '.session_secret'];
const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'];
const vidExts = ['mp4', 'webm', 'ogg', 'mov'];
const docExts = ['pdf', 'txt', 'md', 'json', 'csv', 'xml', 'py', 'js', 'sh'];

// Rende sicuro un testo prima di inserirlo nell'HTML (nomi file scelti da altri)
function escapeHtml(str) {
    return String(str).replace(/[&<>"'`]/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'
    }[c]));
}

async function apiFetch(url, options = {}) {
    const res = await fetch(url, options);
    if (res.status === 401) {
        // Query string unica per scavalcare eventuali copie in cache della pagina
        window.location.replace('/?t=' + Date.now());
        throw new Error('Sessione scaduta');
    }
    return res;
}

function encodeWebPath(rawPath) {
    return rawPath.split('/').map(segment => encodeURIComponent(segment)).join('/');
}
