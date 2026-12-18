import os
import hmac
import json
import mimetypes
import time
import datetime
import shutil
import hashlib
import socket
import secrets
import threading
import unicodedata
import urllib.parse
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

from cryptography.exceptions import InvalidTag

from vault import Vault, VaultError, MIN_PASSWORD_LEN
from calendar_store import CalendarStore, CalendarError
from wallet_store import WalletStore, WalletError
from media_store import MediaStore, MediaError
from todo_store import TodoStore, TodoError

try:
    from PIL import Image, ImageOps  # facoltativo: senza, la griglia usa le foto originali
except ImportError:
    Image = None

# Tempo massimo di attesa su una connessione. Il server ascolta solo su 127.0.0.1 (ci si collega solo il tunnel),
# quindi può essere largo: con 20 secondi le immagini grandi su connessioni lente venivano troncate.
socket.setdefaulttimeout(60)

# Cartella del cloud = cartella del programma, qualunque sia la cartella da cui lo si avvia
# (con os.getcwd() un avvio dalla home avrebbe esposto l'intera home all'admin)
BASE_DIR = os.path.dirname(os.path.realpath(__file__))
SHARED_FOLDER_NAME = "File Condivisi"
SHARED_DIR = os.path.realpath(os.path.join(BASE_DIR, SHARED_FOLDER_NAME))
os.makedirs(SHARED_DIR, exist_ok=True)

# FILE DELICATI (credenziali, chiave dei cookie, accessi ospite): FUORI dalla cartella servita dal sito,
# così nessun bug nei controlli dei percorsi può renderli scaricabili. Default: ../segreti
SECRETS_DIR = os.path.realpath(os.environ.get("CLOUD_SECRETS_DIR") or os.path.join(BASE_DIR, os.pardir, "segreti"))
if SECRETS_DIR == BASE_DIR or SECRETS_DIR.startswith(BASE_DIR + os.sep):
    raise SystemExit(f"ERRORE: la cartella dei segreti ({SECRETS_DIR}) non può stare dentro la cartella del cloud.")
os.makedirs(SECRETS_DIR, mode=0o700, exist_ok=True)
try:
    os.chmod(SECRETS_DIR, 0o700)
except OSError:
    pass

TOKENS_FILE = os.path.join(SECRETS_DIR, ".temp_tokens.json")
SECRET_FILE = os.path.join(SECRETS_DIR, ".session_secret")

for _old in (".env", ".session_secret", ".temp_tokens.json"):
    if os.path.exists(os.path.join(BASE_DIR, _old)):
        print(f"[AVVISO] Trovato '{_old}' nella cartella del cloud: spostalo in {SECRETS_DIR}")


def write_private_file(path, data):
    """Scrive un file leggibile solo dal proprietario (0600), in modo atomico."""
    tmp = f"{path}.{secrets.token_hex(4)}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise

# Interfaccia web (HTML, CSS, JS, immagini): cartella nascosta dall'elenco dei file del cloud
STATIC_DIR = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "static"))
STATIC_URL_PREFIX = "/_static/"

SYSTEM_FILES = {"index.html", "cloud.py", "vault.py", "calendar_store.py", "todo_store.py", "wallet_store.py", "media_store.py", "start.sh", "requirements.txt", "__pycache__",
                ".temp_tokens.json", ".session_secret", ".env"}

# CREDENZIALI ADMIN
AUTH_USER = os.environ.get("CLOUD_USER", "admin")
AUTH_PASS = os.environ.get("CLOUD_PASS", "")
if not AUTH_PASS:
    raise SystemExit("ERRORE: variabile CLOUD_PASS non impostata (vedi il file .env / start.sh).")

# CHIAVE SEGRETA PERSISTENTE PER FIRMARE I COOKIE DI SESSIONE
if os.path.exists(SECRET_FILE):
    with open(SECRET_FILE, "rb") as f:
        SESSION_SECRET = f.read()
else:
    SESSION_SECRET = secrets.token_bytes(32)
    write_private_file(SECRET_FILE, SESSION_SECRET)
if len(SESSION_SECRET) < 32:
    raise SystemExit(f"ERRORE: {SECRET_FILE} è troppo corto; cancellalo per generarne uno nuovo.")

ADMIN_SESSION_TTL = 86400 * 7  # 7 giorni
TEMP_TTL = 3600  # 1 ora

# CONFIGURAZIONE ANTI BRUTE-FORCE
MAX_ATTEMPTS = 5
BLOCK_DURATION = 900
FAILED_ATTEMPTS = {}
AUTH_LOCK = threading.Lock()


def load_temp_tokens():
    if not os.path.exists(TOKENS_FILE):
        return {}
    try:
        with open(TOKENS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        now = time.time()
        tokens = {}
        for u, info in data.items():
            if info.get("expires_at", 0) <= now:
                continue
            if "password" in info:  # formato vecchio, con la password in chiaro
                info = {"password_hash": hash_guest_password(info["password"]), "expires_at": info["expires_at"]}
            tokens[u] = info
        return tokens
    except Exception:
        return {}


def hash_guest_password(password):
    # Le password ospite sono casuali e lunghe: basta un hash veloce, l'importante è non salvarle in chiaro
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def save_temp_tokens(tokens):
    try:
        write_private_file(TOKENS_FILE, json.dumps(tokens).encode("utf-8"))
    except Exception as e:
        print(f"[AVVISO] Impossibile salvare i token temporanei: {e}")


TEMP_TOKENS = load_temp_tokens()


# --- REGISTRO ATTIVITÀ (consultabile solo dall'admin) ---
# Una riga JSON per evento; il file inizia con "." quindi è nascosto e non scaricabile
ACTIVITY_FILE = os.path.join(BASE_DIR, ".activity_log.jsonl")
ACTIVITY_LOCK = threading.Lock()
ACTIVITY_MAX_BYTES = 2 * 1024 * 1024  # oltre 2 MB il registro viene accorciato...
ACTIVITY_KEEP_LINES = 5000            # ...tenendo gli ultimi 5000 eventi


def log_activity(event, username, role, ip, details=""):
    entry = {
        "ts": int(time.time()),
        "event": event,
        "user": str(username or "")[:64],
        "role": role or "",
        "ip": ip or "",
        "details": details,
    }
    line = json.dumps(entry, ensure_ascii=False) + "\n"
    with ACTIVITY_LOCK:
        try:
            with open(ACTIVITY_FILE, "a", encoding="utf-8") as f:
                f.write(line)
            if os.path.getsize(ACTIVITY_FILE) > ACTIVITY_MAX_BYTES:
                with open(ACTIVITY_FILE, "r", encoding="utf-8") as f:
                    lines = f.readlines()[-ACTIVITY_KEEP_LINES:]
                with open(ACTIVITY_FILE, "w", encoding="utf-8") as f:
                    f.writelines(lines)
        except OSError as e:
            print(f"[AVVISO] Impossibile scrivere il registro attività: {e}")


def is_hidden_entry(name, full_path=None):
    """True per i file di sistema o nascosti che non devono comparire nel cloud."""
    if name.startswith(".") or name in SYSTEM_FILES:
        return True
    if full_path is not None and os.path.realpath(full_path) == STATIC_DIR:
        return True
    return False


def is_dir_empty(dir_path):
    """True se la cartella non contiene file o sottocartelle visibili nel cloud."""
    try:
        with os.scandir(dir_path) as entries:
            for entry in entries:
                if not is_hidden_entry(entry.name, entry.path):
                    return False
        return True
    except OSError:
        return True


def read_activity(limit):
    """Ultimi `limit` eventi, dal più recente."""
    with ACTIVITY_LOCK:
        try:
            with open(ACTIVITY_FILE, "r", encoding="utf-8") as f:
                lines = f.readlines()[-limit:]
        except OSError:
            return []
    entries = []
    for line in reversed(lines):
        try:
            entries.append(json.loads(line))
        except ValueError:
            continue
    return entries


# --- PREFERITI (solo admin) ---
# Salvati come percorsi relativi alla root dell'admin, es. "/Documenti/foto.jpg"
FAVORITES_FILE = os.path.join(BASE_DIR, ".favorites.json")
FAV_LOCK = threading.Lock()


def load_favorites():
    try:
        with open(FAVORITES_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        return [p for p in data if isinstance(p, str)]
    except Exception:
        return []


def save_favorites():
    """Da chiamare tenendo FAV_LOCK."""
    try:
        with open(FAVORITES_FILE, "w", encoding="utf-8") as f:
            json.dump(FAVORITES, f)
    except Exception as e:
        print(f"[AVVISO] Impossibile salvare i preferiti: {e}")


FAVORITES = load_favorites()


def admin_rel(target):
    """Percorso reale su disco -> percorso web relativo alla root dell'admin."""
    return "/" + os.path.relpath(target, BASE_DIR).replace(os.sep, "/")


def favorites_snapshot():
    with FAV_LOCK:
        return set(FAVORITES)


def favorites_rename(old_target, new_target):
    """Aggiorna i preferiti quando un elemento (o una cartella che li contiene) viene spostato o rinominato."""
    old, new = admin_rel(old_target), admin_rel(new_target)
    with FAV_LOCK:
        changed = False
        for i, p in enumerate(FAVORITES):
            if p == old or p.startswith(old + "/"):
                FAVORITES[i] = new + p[len(old):]
                changed = True
        if changed:
            save_favorites()


def favorites_remove(target):
    """Toglie dai preferiti un elemento eliminato (e tutto ciò che conteneva)."""
    old = admin_rel(target)
    with FAV_LOCK:
        kept = [p for p in FAVORITES if p != old and not p.startswith(old + "/")]
        if len(kept) != len(FAVORITES):
            FAVORITES[:] = kept
            save_favorites()


# --- CASSAFORTE CIFRATA (solo admin) ---
# Nel sito compare come percorso virtuale "/.vault/...": i nomi che iniziano con "." non possono
# esistere tra i file normali (sono nascosti e non creabili), quindi non c'è rischio di confusione.
VAULT_DIR = os.path.realpath(os.path.join(BASE_DIR, ".vault"))
VAULT = Vault(VAULT_DIR)
VAULT_WEB_ROOT = ".vault"
VAULT_IDLE_TIMEOUT = 30 * 60  # rete di sicurezza: si richiude comunque dopo 30 minuti senza richieste
VAULT_SESSIONS = {}           # token -> {"key": chiave, "last_used": timestamp}; solo in memoria
VAULT_SESSIONS_LOCK = threading.Lock()


def is_vault_path(rel_path):
    parts = [p for p in str(rel_path).split("/") if p]
    return bool(parts) and parts[0] == VAULT_WEB_ROOT


def vault_parts(rel_path):
    """'/.vault/a/b' -> ['a', 'b']. Solleva ValueError se il percorso non è valido."""
    parts = [p for p in str(rel_path).split("/") if p]
    if not parts or parts[0] != VAULT_WEB_ROOT or not all(is_safe_name(p) for p in parts[1:]):
        raise ValueError("Percorso della cassaforte non valido")
    return parts[1:]


def vault_web_path(parts):
    return "/" + "/".join([VAULT_WEB_ROOT] + list(parts))


# --- NOTE (solo admin) ---
# Cartella nascosta ".notes": non compare tra i file normali, si apre solo dalla barra laterale
# come percorso "/.notes/...". Contiene file di testo (.txt, .md) modificabili dal sito.
NOTES_WEB_ROOT = ".notes"
NOTES_DIR = os.path.realpath(os.path.join(BASE_DIR, NOTES_WEB_ROOT))
os.makedirs(NOTES_DIR, exist_ok=True)
NOTE_EXTS = {".txt", ".md"}
NOTE_MAX_BYTES = 2 * 1024 * 1024  # 2 MB: oltre non è più una nota


# --- CALENDARIO (solo admin) ---
# Cartella nascosta ".calendar": file .ics esportati (sola lettura) + data.json con tipi ed eventi del sito
CALENDAR_DIR = os.path.realpath(os.path.join(BASE_DIR, ".calendar"))
CALENDAR = CalendarStore(CALENDAR_DIR)

# --- LISTE DI COSE DA FARE (solo admin) ---
# Cartella nascosta ".todo": data.json con liste e attività; quelle con scadenza compaiono nel calendario
TODO_DIR = os.path.realpath(os.path.join(BASE_DIR, ".todo"))
TODO = TodoStore(TODO_DIR)

# --- CONTABILITÀ / WALLET (solo admin) ---
# Cartella nascosta ".wallet": data.json con i saldi (solo un nome, nessun dato bancario) e i movimenti
WALLET_DIR = os.path.realpath(os.path.join(BASE_DIR, ".wallet"))
WALLET = WalletStore(WALLET_DIR)
CATEGORY_IMG_DIR = os.path.join(STATIC_DIR, "img", "categorie")
CATEGORY_IMG_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg"}
# Sezioni di Film & Serie con un indirizzo proprio (es. /_media/watching): servono tutte la stessa pagina
MEDIA_PAGES = {"/_media"} | {f"/_media/{s}" for s in ("watching", "watchlist", "watched", "upcoming", "history", "stats")}

# --- FILM & SERIE (solo admin) ---
# Cartella nascosta ".media": data.json con il registro personale + copia locale delle locandine.
# I dati dei titoli vengono da TMDB con il token TMDB_TOKEN di ../segreti/.env (mai inviato al browser)
MEDIA_DIR = os.path.realpath(os.path.join(BASE_DIR, ".media"))
MEDIA = MediaStore(MEDIA_DIR, os.environ.get("TMDB_TOKEN", ""))
MEDIA_IMG_PREFIX = "/_media/img/"


# --- MINIATURE DELLE FOTO ---
# La griglia mostra le foto a ~200 px: invece dell'originale (spesso diversi MB) si invia una miniatura,
# creata una volta e salvata nella cartella nascosta ".thumbs" (mai per i file della cassaforte).
THUMBS_DIR = os.path.realpath(os.path.join(BASE_DIR, ".thumbs"))
THUMB_SIZE = 400
THUMB_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
THUMB_SLOTS = threading.Semaphore(2)  # al massimo 2 miniature create insieme, per non bloccare il PC


def get_thumbnail(target):
    """Percorso della miniatura di 'target' (creandola se serve), oppure None se non si può fare."""
    if Image is None or os.path.splitext(target)[1].lower() not in THUMB_EXTS:
        return None
    try:
        st = os.stat(target)
    except OSError:
        return None
    key = hashlib.sha256(f"{target}|{st.st_mtime_ns}|{st.st_size}".encode("utf-8")).hexdigest()[:32]
    thumb = os.path.join(THUMBS_DIR, key + ".webp")
    if os.path.exists(thumb):
        return thumb
    with THUMB_SLOTS:
        if os.path.exists(thumb):
            return thumb
        try:
            os.makedirs(THUMBS_DIR, exist_ok=True)
            with Image.open(target) as im:
                im.draft("RGB", (THUMB_SIZE, THUMB_SIZE))  # JPEG: decodifica già ridotta, molto più veloce
                im = ImageOps.exif_transpose(im)             # foto del telefono: orientamento giusto
                im.thumbnail((THUMB_SIZE, THUMB_SIZE))
                if im.mode not in ("RGB", "RGBA"):
                    im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
                tmp = thumb + f".{secrets.token_hex(4)}.tmp"
                im.save(tmp, "WEBP", quality=75, method=4)
            os.replace(tmp, thumb)
            return thumb
        except Exception as e:  # file non valido, troppo grande, formato particolare...
            print(f"[MINIATURE] Impossibile creare la miniatura di {os.path.basename(target)}: {e}")
            return None


def is_notes_path(rel_path):
    parts = [p for p in str(rel_path).split("/") if p]
    return bool(parts) and parts[0] == NOTES_WEB_ROOT


def is_note_name(name):
    return os.path.splitext(name)[1].lower() in NOTE_EXTS


def _fold(text):
    """Minuscolo e senza accenti, per cercare "perche" e trovare "perché"."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def list_notes(query=""):
    """{'folders': [...], 'notes': [...]} di tutta la cartella delle note, per la pagina delle note.
    Con 'query' restituisce solo le note che la contengono nel nome o nel testo, con il pezzo di testo trovato."""
    q = _fold(query.strip())
    folders, notes = [], []
    for root, dirs, files in os.walk(NOTES_DIR):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for d in dirs:
            folders.append(web_path_for(os.path.join(root, d), NOTES_DIR))
        for name in files:
            if name.startswith(".") or not is_note_name(name):
                continue
            full = os.path.join(root, name)
            try:
                st = os.stat(full)
                with open(full, "rb") as f:
                    text = f.read(NOTE_MAX_BYTES if q else 600).decode("utf-8", errors="ignore")
            except OSError:
                continue
            head = text[:600]
            match = None
            if q:
                in_name = q in _fold(name)
                pos = _fold(text).find(q)
                if not in_name and pos < 0:
                    continue
                if pos >= 0:
                    # Pezzo di testo intorno alla parola trovata (gli accenti non cambiano le posizioni)
                    start = max(0, pos - 60)
                    head = ("…" if start else "") + text[start:pos + len(q) + 160]
                    match = True
            notes.append({
                "path": web_path_for(full, NOTES_DIR),
                "name": name,
                "folder": web_path_for(root, NOTES_DIR),
                "modified": int(st.st_mtime),
                "size": st.st_size,
                "snippet": " ".join(head.split())[:220],
                "content_match": bool(match),
            })
    notes.sort(key=lambda n: n["modified"], reverse=True)
    return {"folders": folders, "notes": notes}


def web_path_for(full_path, root_dir):
    """Percorso nel sito di un file su disco ('/.notes/...' per le note)."""
    rel = os.path.relpath(full_path, root_dir).replace(os.sep, "/")
    rel = "" if rel == "." else "/" + rel
    if root_dir == NOTES_DIR:
        return "/" + NOTES_WEB_ROOT + rel
    return rel or "/"


def create_vault_session(key):
    token = secrets.token_urlsafe(32)
    with VAULT_SESSIONS_LOCK:
        VAULT_SESSIONS[token] = {"key": key, "last_used": time.time()}
    return token


def get_vault_key(token):
    now = time.time()
    with VAULT_SESSIONS_LOCK:
        info = VAULT_SESSIONS.get(token)
        if not info:
            return None
        if now - info["last_used"] > VAULT_IDLE_TIMEOUT:
            del VAULT_SESSIONS[token]
            return None
        info["last_used"] = now
        return info["key"]


def drop_vault_session(token):
    with VAULT_SESSIONS_LOCK:
        return VAULT_SESSIONS.pop(token, None) is not None


VAULT_COOKIE_CLEAR = "vault_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"


def create_session_cookie(role, username, expires_at):
    payload = f"{role}|{username}|{int(expires_at)}"
    sig = hmac.new(SESSION_SECRET, payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}|{sig}"


def verify_session_cookie(cookie_val):
    try:
        parts = cookie_val.split("|")
        if len(parts) != 4:
            return None
        role, username, exp_str, sig = parts
        payload = f"{role}|{username}|{exp_str}"
        expected_sig = hmac.new(SESSION_SECRET, payload.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        exp = int(exp_str)
        if time.time() > exp:
            return None
        if role == "guest":
            with AUTH_LOCK:
                if username not in TEMP_TOKENS:
                    return None
        return {"role": role, "username": username, "expires_at": exp}
    except Exception:
        return None


class FastThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def is_safe_name(name):
    """Rifiuta nomi di file/cartelle con caratteri usabili per iniettare codice nella pagina."""
    if not name or name in {".", ".."} or name.startswith("."):
        return False
    if any(c in name for c in '<>"`\\') or any(ord(c) < 32 for c in name):
        return False
    return name not in SYSTEM_FILES


class CloudHandler(SimpleHTTPRequestHandler):
    serving_user_file = False

    def end_headers(self):
        # I file caricati dagli utenti non devono mai poter eseguire codice nel sito:
        # 'sandbox' li isola (HTML/SVG malevoli restano innocui), 'nosniff' impedisce
        # al browser di reinterpretarne il tipo. I PDF sono esclusi perché il visualizzatore
        # del browser non li apre in sandbox (e non possono accedere al sito).
        if self.serving_user_file:
            self.send_header("X-Content-Type-Options", "nosniff")
            if not urllib.parse.urlparse(self.path).path.lower().endswith(".pdf"):
                self.send_header("Content-Security-Policy", "sandbox")
        super().end_headers()

    def get_client_ip(self):
        cf_ip = self.headers.get("CF-Connecting-IP")
        if cf_ip:
            return cf_ip.strip()
        xff = self.headers.get("X-Forwarded-For")
        if xff:
            return xff.split(",")[0].strip()
        return self.client_address[0]

    def audit(self, event, session=None, details="", username=None, role=None):
        """Registra un evento nel registro attività."""
        if session:
            username, role = session["username"], session["role"]
        log_activity(event, username, role, self.get_client_ip(), details)

    def is_ip_blocked(self, ip):
        now = time.time()
        with AUTH_LOCK:
            record = FAILED_ATTEMPTS.get(ip)
            if not record:
                return False, 0
            if record["blocked_until"] > now:
                remaining = int(record["blocked_until"] - now)
                return True, remaining
            if record["blocked_until"] > 0:
                del FAILED_ATTEMPTS[ip]
            return False, 0

    def register_failed_attempt(self, ip):
        now = time.time()
        with AUTH_LOCK:
            record = FAILED_ATTEMPTS.get(ip, {"count": 0, "blocked_until": 0})
            record["count"] += 1
            if record["count"] >= MAX_ATTEMPTS:
                record["blocked_until"] = now + BLOCK_DURATION
                print(f"[SICUREZZA] IP {ip} bloccato per {BLOCK_DURATION // 60} minuti.")
            FAILED_ATTEMPTS[ip] = record

    def reset_attempts(self, ip):
        with AUTH_LOCK:
            if ip in FAILED_ATTEMPTS:
                del FAILED_ATTEMPTS[ip]

    def get_cookie(self, name):
        cookie_header = self.headers.get("Cookie")
        if not cookie_header:
            return None
        cookie = SimpleCookie()
        try:
            cookie.load(cookie_header)
        except Exception:
            return None
        return cookie[name].value if name in cookie else None

    def get_session(self):
        value = self.get_cookie("cloud_session")
        return verify_session_cookie(value) if value else None

    # --- Cassaforte ---

    def require_vault(self, role):
        """Chiave della cassaforte aperta; se manca invia già l'errore (403/423) e restituisce None."""
        if role != "admin":
            self.send_error(403)
            return None
        token = self.get_cookie("vault_session")
        key = get_vault_key(token) if token else None
        if key is None:
            # Il corpo della richiesta (es. un upload) non viene letto: la connessione va chiusa
            self.close_connection = True
            self.send_json({"error": "Cassaforte chiusa"}, status=423)
        return key

    def vault_list(self, role, rel_path):
        key = self.require_vault(role)
        if key is None:
            return
        try:
            items = VAULT.list_dir(key, vault_parts(rel_path))
        except (ValueError, VaultError):
            self.send_error(403)
            return
        for item in items:
            item.update(is_shared_root=False, is_favorite=False)
        items.sort(key=lambda x: (not x["is_dir"], x["name"].lower()))
        self.send_json(items)

    def vault_search(self, role, rel_path, query):
        key = self.require_vault(role)
        if key is None:
            return
        try:
            found = VAULT.search(key, vault_parts(rel_path), query) if query else []
        except (ValueError, VaultError):
            self.send_error(403)
            return
        results = [{"name": name, "is_dir": is_dir, "is_empty": is_empty, "path": vault_web_path(parts),
                    "is_shared_root": False, "is_favorite": False}
                   for parts, name, is_dir, is_empty in found]
        results.sort(key=lambda x: (not x["is_dir"], x["name"].lower()))
        self.send_json(results)

    def vault_serve_file(self, role, rel_path):
        key = self.require_vault(role)
        if key is None:
            return
        try:
            parts = vault_parts(rel_path)
            opened = VAULT.open_file(key, parts) if parts else None
        except (ValueError, VaultError, OSError):
            opened = None
        if not opened:
            self.send_error(404)
            return
        size, chunks = opened
        name = parts[-1]
        self.serving_user_file = True
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", "inline; filename*=UTF-8''" + urllib.parse.quote(name))
        # Il contenuto decifrato non deve finire nella cache del browser
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            for chunk in chunks:
                self.wfile.write(chunk)
        except InvalidTag:
            print(f"[CASSAFORTE] File danneggiato o manomesso, invio interrotto.")
            self.close_connection = True
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True

    def iter_request_body(self):
        """Legge il corpo della richiesta a pezzi (normale o 'chunked'), senza tenerlo tutto in memoria."""
        transfer_encoding = self.headers.get("Transfer-Encoding", "").lower()
        if "chunked" in transfer_encoding:
            while True:
                line = self.rfile.readline()
                if not line:
                    break
                chunk_size_str = line.strip().split(b";")[0]
                if not chunk_size_str:
                    continue
                chunk_size = int(chunk_size_str, 16)
                if chunk_size == 0:
                    while True:
                        trailer = self.rfile.readline()
                        if not trailer or trailer in (b"\r\n", b"\n"):
                            break
                    break
                remaining_chunk = chunk_size
                while remaining_chunk > 0:
                    data = self.rfile.read(min(65536, remaining_chunk))
                    if not data:
                        break
                    yield data
                    remaining_chunk -= len(data)
                self.rfile.readline()
        else:
            remaining = int(self.headers.get("Content-Length", 0))
            while remaining > 0:
                chunk = self.rfile.read(min(65536, remaining))
                if not chunk:
                    break
                yield chunk
                remaining -= len(chunk)

    def read_request_body(self):
        return b"".join(self.iter_request_body())

    def read_json_body(self):
        raw = self.read_request_body()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8"))

    def send_json(self, data, status=200, extra_headers=None):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_html(self, html_str, status=200):
        body = html_str.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_static(self, rel_path):
        """Serve un file dell'interfaccia (cartella static/), senza bisogno di login."""
        target = os.path.realpath(os.path.join(STATIC_DIR, rel_path))
        if not target.startswith(STATIC_DIR + os.sep) or not os.path.isfile(target):
            self.send_error(404)
            return
        try:
            st = os.stat(target)
        except OSError:
            self.send_error(500)
            return
        # Versione del file: se il browser ha già questa versione, basta rispondere "non cambiato" (304)
        etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
        # Immagini: riusate per un'ora senza nemmeno chiedere; il resto (HTML, JS, CSS) ricontrollato ogni volta
        cache = "public, max-age=3600" if rel_path.startswith("img/") else "no-cache"
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache)
            self.end_headers()
            return
        try:
            with open(target, "rb") as f:
                body = f.read()
        except OSError:
            self.send_error(500)
            return
        if target.endswith(".webmanifest"):
            ctype = "application/manifest+json"
        else:
            ctype = mimetypes.guess_type(target)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def send_page(self, filename):
        try:
            with open(os.path.join(STATIC_DIR, filename), "r", encoding="utf-8") as f:
                self.send_html(f.read())
        except OSError:
            self.send_error(500)

    def get_root_for_role(self, role):
        return BASE_DIR if role == "admin" else SHARED_DIR

    def resolve_user_path(self, rel_path, role):
        root_dir = self.get_root_for_role(role)
        clean_rel = rel_path.lstrip("/")
        if is_notes_path(rel_path):
            if role != "admin":
                return None, root_dir
            root_dir = NOTES_DIR
            clean_rel = clean_rel[len(NOTES_WEB_ROOT):].lstrip("/")
        target = os.path.realpath(os.path.join(root_dir, clean_rel))
        if target != root_dir and not target.startswith(root_dir + os.sep):
            return None, root_dir
        # I file cifrati della cassaforte non si toccano mai come file normali
        if target == VAULT_DIR or target.startswith(VAULT_DIR + os.sep):
            return None, root_dir
        return target, root_dir

    def is_protected_item(self, target, root_dir, role):
        name = os.path.basename(target)
        if target == root_dir or name in SYSTEM_FILES or target == STATIC_DIR:
            return True
        if role == "admin" and target == SHARED_DIR:
            return True
        return False

    def handle_media_get(self, parsed):
        """Pagina e dati di Film & Serie (già verificato che l'utente è l'admin)."""
        path = parsed.path
        params = urllib.parse.parse_qs(parsed.query)
        arg = lambda name: params.get(name, [""])[0]

        if path in MEDIA_PAGES:
            self.send_page("media.html")
            return

        if path.startswith(MEDIA_IMG_PREFIX):
            # Locandine: /_media/img/<misura>/<file>, scaricate da TMDB la prima volta e poi servite dalla copia locale
            parts = path[len(MEDIA_IMG_PREFIX):].split("/")
            local = MEDIA.image(parts[0], parts[1]) if len(parts) == 2 else None
            if not local:
                self.send_error(404)
                return
            try:
                with open(local, "rb") as f:
                    body = f.read()
            except OSError:
                self.send_error(404)
                return
            ext = os.path.splitext(local)[1].lower()
            self.send_response(200)
            self.send_header("Content-Type", {".png": "image/png", ".webp": "image/webp"}.get(ext, "image/jpeg"))
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "private, max-age=2592000, immutable")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)
            return

        try:
            if path == "/_media/data":
                self.send_json(MEDIA.library())
            elif path == "/_media/search":
                self.send_json(MEDIA.search(arg("q"), arg("page") or 1))
            elif path == "/_media/title":
                self.send_json(MEDIA.title(arg("type"), arg("id")))
            elif path == "/_media/season":
                self.send_json(MEDIA.season(arg("id"), arg("n")))
            elif path == "/_media/discover":
                self.send_json(MEDIA.discover())
            elif path == "/_media/my-upcoming":
                self.send_json({"upcoming": MEDIA.my_upcoming()})
            else:
                self.send_error(404)
        except MediaError as e:
            self.send_json({"error": str(e)}, status=400)
        except (ValueError, TypeError):
            self.send_json({"error": "Richiesta non valida"}, status=400)

    def do_HEAD(self):
        # Il gestore standard risponderebbe senza controllare il login (rivelando esistenza e dimensione dei file)
        self.send_error(405)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        req_rel = urllib.parse.unquote(parsed.path).lstrip("/")
        req_base = os.path.basename(req_rel)

        # Logout rapido via GET con redirect 302
        if parsed.path == "/_logout":
            logout_session = self.get_session()
            if logout_session:
                self.audit("logout", logout_session)
            vault_token = self.get_cookie("vault_session")
            if vault_token and drop_vault_session(vault_token) and logout_session:
                self.audit("vault_lock", logout_session)
            self.send_response(302)
            self.send_header("Set-Cookie", "cloud_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
            self.send_header("Set-Cookie", VAULT_COOKIE_CLEAR)
            self.send_header("Location", "/")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return

        # Service worker della PWA: deve stare nella radice del sito per gestire tutte le pagine
        if parsed.path == "/sw.js":
            self.send_static("sw.js")
            return

        # File dell'interfaccia (CSS, JS, logo): pubblici, servono anche alla pagina di login
        if parsed.path.startswith(STATIC_URL_PREFIX):
            self.send_static(urllib.parse.unquote(parsed.path[len(STATIC_URL_PREFIX):]))
            return

        # File del programma (anche dentro __pycache__) e file nascosti: mai scaricabili
        req_first = req_rel.split("/")[0]
        if (req_first in SYSTEM_FILES and req_first != "index.html") or req_base.startswith("."):
            self.send_error(403)
            return
        # Cartelle nascoste (calendario, .git, ...): mai scaricabili direttamente.
        # Fanno eccezione le note (file normali) e la cassaforte (gestita più avanti, con la sua chiave)
        if req_first.startswith(".") and req_first not in {NOTES_WEB_ROOT, VAULT_WEB_ROOT}:
            self.send_error(403)
            return

        session = self.get_session()

        if not session:
            if parsed.path in {"/", "/index.html", "/login", "/_calendar", "/_notes", "/_todo", "/_wallet"} or parsed.path in MEDIA_PAGES:
                self.send_page("login.html")
            else:
                self.send_json({"error": "Non autenticato"}, status=401)
            return

        role = session["role"]

        if parsed.path == "/_whoami":
            expires_in = max(0, int(session["expires_at"] - time.time()))
            self.send_json({
                "role": role,
                "username": session["username"],
                "shared_folder": SHARED_FOLDER_NAME,
                "expires_in": expires_in
            })
            return

        if parsed.path == "/_vault/status":
            if role != "admin":
                self.send_error(403)
                return
            token = self.get_cookie("vault_session")
            self.send_json({
                "initialized": VAULT.is_initialized(),
                "unlocked": bool(token and get_vault_key(token)),
                "min_password_len": MIN_PASSWORD_LEN,
            })
            return

        if parsed.path == "/_list":
            params = urllib.parse.parse_qs(parsed.query)
            rel_path = params.get("path", ["/"])[0]
            if is_vault_path(rel_path):
                self.vault_list(role, rel_path)
                return
            target, _ = self.resolve_user_path(rel_path, role)

            if not target or not os.path.isdir(target):
                self.send_error(403)
                return

            items = []
            favs = favorites_snapshot() if role == "admin" else set()
            try:
                with os.scandir(target) as entries:
                    for entry in entries:
                        name = entry.name
                        if is_hidden_entry(name, entry.path):
                            continue
                        is_dir = entry.is_dir()
                        items.append({
                            "name": name,
                            "is_dir": is_dir,
                            "is_empty": is_dir_empty(entry.path) if is_dir else False,
                            "is_shared_root": (role == "admin" and is_dir and name == SHARED_FOLDER_NAME and target == BASE_DIR),
                            "is_favorite": admin_rel(os.path.join(target, name)) in favs
                        })
            except OSError:
                self.send_error(500)
                return

            items.sort(key=lambda x: (not x["is_shared_root"], not x["is_dir"], x["name"].lower()))
            self.send_json(items)
            return

        if parsed.path == "/_search":
            params = urllib.parse.parse_qs(parsed.query)
            rel_path = params.get("path", ["/"])[0]
            query = params.get("q", [""])[0].strip().lower()
            if is_vault_path(rel_path):
                self.vault_search(role, rel_path, query)
                return
            target, root_dir = self.resolve_user_path(rel_path, role)

            if not target or not os.path.isdir(target):
                self.send_error(403)
                return

            results = []
            favs = favorites_snapshot() if role == "admin" else set()
            if query:
                for root, dirs, files in os.walk(target):
                    dirs[:] = [d for d in dirs if not d.startswith(".") and d not in SYSTEM_FILES
                               and os.path.realpath(os.path.join(root, d)) != STATIC_DIR]

                    for d in dirs:
                        if query in d.lower():
                            full_p = os.path.join(root, d)
                            web_p = web_path_for(full_p, root_dir)
                            results.append({
                                "name": d,
                                "is_dir": True,
                                "is_empty": is_dir_empty(full_p),
                                "path": web_p,
                                "is_shared_root": (role == "admin" and os.path.realpath(full_p) == SHARED_DIR),
                                "is_favorite": admin_rel(full_p) in favs
                            })

                    for f in files:
                        if f.startswith(".") or f in SYSTEM_FILES:
                            continue
                        if query in f.lower():
                            full_p = os.path.join(root, f)
                            web_p = web_path_for(full_p, root_dir)
                            results.append({
                                "name": f,
                                "is_dir": False,
                                "path": web_p,
                                "is_shared_root": False,
                                "is_favorite": admin_rel(full_p) in favs
                            })

            results.sort(key=lambda x: (not x["is_shared_root"], not x["is_dir"], x["name"].lower()))
            self.send_json(results)
            return

        if parsed.path == "/_notes":
            if role != "admin":
                self.send_response(302)
                self.send_header("Location", "/")
                self.end_headers()
                return
            self.send_page("notes.html")
            return

        if parsed.path == "/_notes/list":
            # Tutte le note (anche nelle sottocartelle) con data di modifica e inizio del testo
            if role != "admin":
                self.send_error(403)
                return
            query = urllib.parse.parse_qs(parsed.query).get("q", [""])[0][:100]
            self.send_json(list_notes(query))
            return

        if parsed.path == "/_calendar":
            if role != "admin":
                self.send_response(302)
                self.send_header("Location", "/")
                self.end_headers()
                return
            self.send_page("calendar.html")
            return

        if parsed.path == "/_calendar/events":
            if role != "admin":
                self.send_error(403)
                return
            params = urllib.parse.parse_qs(parsed.query)
            try:
                start = datetime.date.fromisoformat(params.get("start", [""])[0])
                end = datetime.date.fromisoformat(params.get("end", [""])[0])
                result = CALENDAR.list_events(start, end)
            except (ValueError, CalendarError):
                self.send_json({"error": "Intervallo non valido"}, status=400)
                return
            # Attività con scadenza (dalle liste TODO) mescolate agli eventi;
            # con overdue=1 anche quelle non completate già scadute (per l'agenda)
            tasks, overdue = TODO.calendar_items(start, end, start if params.get("overdue") == ["1"] else None)
            # Uscite di film e serie seguiti (solo dati già in cache: non rallenta il calendario)
            releases = MEDIA.calendar_items(start, end)
            result["events"] = sorted(result["events"] + tasks + releases,
                                      key=lambda e: (e["start"][:10], not e["all_day"], e["start"], e["title"].lower()))
            result["overdue"] = overdue
            self.send_json(result)
            return

        if parsed.path == "/_todo":
            if role != "admin":
                self.send_response(302)
                self.send_header("Location", "/")
                self.end_headers()
                return
            self.send_page("todo.html")
            return

        if parsed.path == "/_media" or parsed.path.startswith("/_media/"):
            if role != "admin":
                if parsed.path in MEDIA_PAGES:
                    self.send_response(302)
                    self.send_header("Location", "/")
                    self.end_headers()
                else:
                    self.send_error(403)
                return
            self.handle_media_get(parsed)
            return

        if parsed.path == "/_wallet":
            if role != "admin":
                self.send_response(302)
                self.send_header("Location", "/")
                self.end_headers()
                return
            self.send_page("wallet.html")
            return

        if parsed.path == "/_wallet/export.csv":
            if role != "admin":
                self.send_error(403)
                return
            account = urllib.parse.parse_qs(parsed.query).get("account", [""])[0]
            try:
                body, count = WALLET.export_csv(account)
            except WalletError as e:
                self.send_json({"error": str(e)}, status=400)
                return
            name = f"wallet_{datetime.date.today().isoformat()}.csv"
            self.audit("wallet_export", session, f"{count} movimenti" + (" (un saldo)" if account else ""))
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{name}"')
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/_wallet/data":
            if role != "admin":
                self.send_error(403)
                return
            data = WALLET.snapshot()
            # Immagini delle categorie disponibili (static/img/categorie/<nome>.png ...): la pagina mostra
            # l'immagine solo se c'è, altrimenti l'iniziale, senza richieste a vuoto
            try:
                data["category_images"] = sorted(n for n in os.listdir(CATEGORY_IMG_DIR)
                                                 if os.path.splitext(n)[1].lower() in CATEGORY_IMG_EXTS)
            except OSError:
                data["category_images"] = []
            self.send_json(data)
            return

        if parsed.path == "/_todo/data":
            if role != "admin":
                self.send_error(403)
                return
            self.send_json(TODO.snapshot())
            return

        if parsed.path == "/_thumb":
            params = urllib.parse.parse_qs(parsed.query)
            target, _ = self.resolve_user_path(params.get("path", [""])[0], role)
            thumb = get_thumbnail(target) if target and os.path.isfile(target) else None
            if not thumb:
                self.send_error(404)
                return
            etag = '"' + os.path.splitext(os.path.basename(thumb))[0] + '"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "private, no-cache")
                self.end_headers()
                return
            try:
                with open(thumb, "rb") as f:
                    body = f.read()
            except OSError:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/webp")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "private, no-cache")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/_calendar/search":
            if role != "admin":
                self.send_error(403)
                return
            params = urllib.parse.parse_qs(parsed.query)
            query = params.get("q", [""])[0][:100]
            try:
                today = datetime.date.fromisoformat(params.get("today", [""])[0])
            except ValueError:
                today = datetime.date.today()
            result = CALENDAR.search(query, today)
            for task in TODO.search(query):
                task["when"] = "past" if task["start"][:10] < today.isoformat() else "upcoming"
                result["results"].append(task)
            self.send_json(result)
            return

        if parsed.path == "/_note":
            # Contenuto di un file di testo (note, oppure .md/.txt da visualizzare), mai dalla cache
            params = urllib.parse.parse_qs(parsed.query)
            target, _ = self.resolve_user_path(params.get("path", [""])[0], role)
            if not target or not os.path.isfile(target) or not is_note_name(target):
                self.send_error(404)
                return
            try:
                if os.path.getsize(target) > NOTE_MAX_BYTES:
                    self.send_json({"error": "File troppo grande per l'editor."}, status=413)
                    return
                with open(target, "rb") as f:
                    content = f.read().decode("utf-8", errors="replace")
                mtime = str(os.stat(target).st_mtime_ns)
            except OSError:
                self.send_error(500)
                return
            self.send_json({"content": content, "mtime": mtime})
            return

        if parsed.path == "/_activity":
            if role != "admin":
                self.send_error(403)
                return
            params = urllib.parse.parse_qs(parsed.query)
            try:
                limit = max(1, min(2000, int(params.get("limit", ["500"])[0])))
            except ValueError:
                limit = 500
            self.send_json(read_activity(limit))
            return

        if parsed.path == "/_favorites":
            if role != "admin":
                self.send_error(403)
                return
            result = []
            with FAV_LOCK:
                existing = []
                for p in FAVORITES:
                    full_p = os.path.join(BASE_DIR, p.lstrip("/"))
                    if os.path.exists(full_p):
                        existing.append(p)
                        is_dir = os.path.isdir(full_p)
                        result.append({
                            "name": os.path.basename(p),
                            "path": p,
                            "is_dir": is_dir,
                            "is_empty": is_dir_empty(full_p) if is_dir else False,
                        })
                # Ripulisce i preferiti di elementi spariti (es. cancellati fuori dal cloud)
                if len(existing) != len(FAVORITES):
                    FAVORITES[:] = existing
                    save_favorites()
            result.sort(key=lambda x: (not x["is_dir"], x["name"].lower()))
            self.send_json(result)
            return

        # La pagina principale non deve mai finire in cache: altrimenti dopo il logout
        # il browser mostra la vecchia index.html invece del login (loop di refresh)
        if req_rel in {"", "index.html"}:
            self.send_page("index.html")
            return

        if is_vault_path(req_rel):
            self.vault_serve_file(role, req_rel)
            return

        if role == "guest" and req_rel not in {"", "index.html"}:
            guest_file, _ = self.resolve_user_path(req_rel, "guest")
            if not guest_file or not os.path.isfile(guest_file):
                self.send_error(403)
                return
            self.path = "/" + urllib.parse.quote(SHARED_FOLDER_NAME) + "/" + urllib.parse.quote(req_rel)

        self.serving_user_file = True
        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)

        # --- Endpoint Login ---
        if parsed.path == "/_login":
            client_ip = self.get_client_ip()
            blocked, remaining = self.is_ip_blocked(client_ip)
            if blocked:
                self.send_json(
                    {"error": f"Troppi tentativi errati. Riprova tra {remaining} secondi."},
                    status=429
                )
                return

            try:
                body = self.read_json_body()
                username = body.get("username", "").strip()
                password = body.get("password", "")
            except Exception:
                self.send_json({"error": "Richiesta non valida"}, status=400)
                return

            # 1. Verifica Admin
            if (secrets.compare_digest(username.encode("utf-8"), AUTH_USER.encode("utf-8")) and
                secrets.compare_digest(password.encode("utf-8"), AUTH_PASS.encode("utf-8"))):
                self.reset_attempts(client_ip)
                self.audit("login_ok", username=username, role="admin")
                exp = time.time() + ADMIN_SESSION_TTL
                token = create_session_cookie("admin", username, exp)
                self.send_json(
                    {"status": "ok", "role": "admin"},
                    extra_headers={"Set-Cookie": f"cloud_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={ADMIN_SESSION_TTL}"}
                )
                return

            # 2. Verifica Ospite 1h
            now = time.time()
            with AUTH_LOCK:
                expired = [u for u, data in TEMP_TOKENS.items() if data["expires_at"] <= now]
                if expired:
                    for u in expired:
                        del TEMP_TOKENS[u]
                    save_temp_tokens(TEMP_TOKENS)

                guest_data = TEMP_TOKENS.get(username)
                guest_ok = bool(guest_data) and secrets.compare_digest(
                    hash_guest_password(password), guest_data.get("password_hash", ""))

            # Fuori dal lock: reset_attempts() riacquisisce AUTH_LOCK (Lock non rientrante)
            if guest_ok:
                self.reset_attempts(client_ip)
                self.audit("login_ok", username=username, role="guest")
                exp = guest_data["expires_at"]
                ttl = max(1, int(exp - now))
                token = create_session_cookie("guest", username, exp)
                self.send_json(
                    {"status": "ok", "role": "guest"},
                    extra_headers={"Set-Cookie": f"cloud_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={ttl}"}
                )
                return

            self.register_failed_attempt(client_ip)
            self.audit("login_fail", username=username)
            blocked, remaining = self.is_ip_blocked(client_ip)
            if blocked:
                self.audit("ip_blocked", details=f"Bloccato per {BLOCK_DURATION // 60} minuti dopo {MAX_ATTEMPTS} tentativi")
                self.send_json(
                    {"error": f"Troppi tentativi errati. Bloccato per {BLOCK_DURATION // 60} minuti."},
                    status=429
                )
            else:
                self.send_json({"error": "Username o password errati."}, status=401)
            return

        # Chiusura della cassaforte: funziona anche a sessione scaduta (usata alla chiusura della scheda)
        if parsed.path == "/_vault/lock":
            vault_token = self.get_cookie("vault_session")
            if vault_token and drop_vault_session(vault_token):
                lock_session = self.get_session()
                if lock_session:
                    self.audit("vault_lock", lock_session)
            self.send_json({"status": "locked"}, extra_headers={"Set-Cookie": VAULT_COOKIE_CLEAR})
            return

        session = self.get_session()
        if not session:
            self.send_json({"error": "Sessione scaduta"}, status=401)
            return

        role = session["role"]

        if parsed.path in {"/_vault/setup", "/_vault/unlock"}:
            if role != "admin":
                self.send_error(403)
                return
            # Tentativi errati contati a parte rispetto al login, con le stesse regole di blocco
            attempts_key = "vault|" + self.get_client_ip()
            blocked, remaining = self.is_ip_blocked(attempts_key)
            if blocked:
                self.send_json({"error": f"Troppi tentativi errati. Riprova tra {remaining} secondi."}, status=429)
                return
            try:
                password = str(self.read_json_body().get("password", ""))
            except Exception:
                self.send_json({"error": "Richiesta non valida"}, status=400)
                return

            if parsed.path == "/_vault/setup":
                if VAULT.is_initialized():
                    self.send_json({"error": "La cassaforte esiste già."}, status=409)
                    return
                if len(password) < MIN_PASSWORD_LEN:
                    self.send_json({"error": f"La password deve avere almeno {MIN_PASSWORD_LEN} caratteri."}, status=400)
                    return
                key = VAULT.setup(password)
                self.audit("vault_setup", session)
            else:
                if not VAULT.is_initialized():
                    self.send_json({"error": "La cassaforte non è ancora stata creata."}, status=409)
                    return
                key = VAULT.unlock(password)
                if key is None:
                    self.register_failed_attempt(attempts_key)
                    self.audit("vault_unlock_fail", session)
                    blocked, _ = self.is_ip_blocked(attempts_key)
                    if blocked:
                        self.send_json({"error": f"Troppi tentativi errati. Bloccato per {BLOCK_DURATION // 60} minuti."}, status=429)
                    else:
                        self.send_json({"error": "Password errata."}, status=401)
                    return
                self.reset_attempts(attempts_key)
                self.audit("vault_unlock", session)

            token = create_vault_session(key)
            # Cookie di sessione (senza Max-Age): sparisce alla chiusura del browser
            self.send_json({"status": "ok"},
                           extra_headers={"Set-Cookie": f"vault_session={token}; Path=/; HttpOnly; SameSite=Strict"})
            return

        if parsed.path in {"/_calendar/types", "/_calendar/event", "/_calendar/event/delete"}:
            if role != "admin":
                self.send_error(403)
                return
            try:
                body = self.read_json_body()
                if parsed.path == "/_calendar/types":
                    types = CALENDAR.save_types(body.get("types"))
                    self.audit("calendar_types", session, ", ".join(t["name"] for t in types))
                    self.send_json({"status": "ok", "types": types})
                elif parsed.path == "/_calendar/event":
                    action, title = CALENDAR.save_event(body)
                    self.audit(action, session, title)
                    self.send_json({"status": "ok"})
                else:
                    title = CALENDAR.delete_event(str(body.get("uid", "")))
                    self.audit("calendar_event_delete", session, title)
                    self.send_json({"status": "ok"})
            except CalendarError as e:
                self.send_json({"error": str(e)}, status=400)
            except (ValueError, AttributeError):
                self.send_json({"error": "Richiesta non valida"}, status=400)
            except OSError:
                self.send_json({"error": "Impossibile salvare il calendario."}, status=500)
            return

        if parsed.path in {"/_wallet/account", "/_wallet/account/delete", "/_wallet/tx", "/_wallet/tx/delete"}:
            if role != "admin":
                self.send_error(403)
                return
            try:
                body = self.read_json_body()
                if parsed.path == "/_wallet/account":
                    action, label, data = WALLET.save_account(body)
                elif parsed.path == "/_wallet/account/delete":
                    action, label, data = WALLET.delete_account(str(body.get("id", "")))
                elif parsed.path == "/_wallet/tx":
                    action, label, data = WALLET.save_transaction(body)
                else:
                    action, label, data = WALLET.delete_transaction(str(body.get("id", "")))
                self.audit(action, session, label)
                self.send_json(data)
            except WalletError as e:
                self.send_json({"error": str(e)}, status=400)
            except (ValueError, AttributeError):
                self.send_json({"error": "Richiesta non valida"}, status=400)
            except OSError:
                self.send_json({"error": "Impossibile salvare il wallet."}, status=500)
            return

        if parsed.path in {"/_media/item", "/_media/item/delete", "/_media/episodes", "/_media/movie/watch"}:
            if role != "admin":
                self.send_error(403)
                return
            try:
                body = self.read_json_body()
                if not isinstance(body, dict):
                    raise ValueError
                if parsed.path == "/_media/item":
                    action, label, data = MEDIA.save_item(body)
                elif parsed.path == "/_media/item/delete":
                    label, data = MEDIA.delete_item(body)
                    action = "media_delete"
                elif parsed.path == "/_media/episodes":
                    action, label, data = MEDIA.mark_episodes(body)
                else:
                    action, label, data = MEDIA.movie_watch(body)
                self.audit(action, session, label)
                self.send_json(data)
            except MediaError as e:
                self.send_json({"error": str(e)}, status=400)
            except (ValueError, AttributeError, TypeError):
                self.send_json({"error": "Richiesta non valida"}, status=400)
            except OSError:
                self.send_json({"error": "Impossibile salvare il registro."}, status=500)
            return

        if parsed.path in {"/_todo/list", "/_todo/list/delete", "/_todo/task", "/_todo/task/delete"}:
            if role != "admin":
                self.send_error(403)
                return
            try:
                body = self.read_json_body()
                if not isinstance(body, dict):
                    raise ValueError
                if parsed.path == "/_todo/list":
                    action, name, data = TODO.save_list(body)
                    self.audit(action, session, name)
                elif parsed.path == "/_todo/list/delete":
                    name, data = TODO.delete_list(str(body.get("id", "")))
                    self.audit("todo_list_delete", session, name)
                elif parsed.path == "/_todo/task":
                    action, title, task_id, data = TODO.save_task(body)
                    self.audit(action, session, title)
                    data["saved"] = task_id
                else:
                    title, data = TODO.delete_task(str(body.get("id", "")))
                    self.audit("todo_task_delete", session, title)
                self.send_json(data)
            except TodoError as e:
                self.send_json({"error": str(e)}, status=400)
            except (ValueError, AttributeError, TypeError):
                self.send_json({"error": "Richiesta non valida"}, status=400)
            except OSError:
                self.send_json({"error": "Impossibile salvare le liste."}, status=500)
            return

        if parsed.path == "/_note/save":
            if role != "admin":
                self.send_error(403)
                return
            try:
                if int(self.headers.get("Content-Length", 0)) > NOTE_MAX_BYTES * 3:
                    self.close_connection = True
                    self.send_json({"error": "Nota troppo grande (massimo 2 MB)."}, status=413)
                    return
                body = self.read_json_body()
                rel_path = str(body.get("path", ""))
                content = str(body.get("content", ""))
            except Exception:
                self.send_json({"error": "Richiesta non valida"}, status=400)
                return
            data = content.encode("utf-8")
            name = rel_path.rstrip("/").split("/")[-1]
            if not is_notes_path(rel_path) or not is_safe_name(name) or not is_note_name(name):
                self.send_json({"error": "Nome non valido: usa l'estensione .txt o .md"}, status=400)
                return
            if len(data) > NOTE_MAX_BYTES:
                self.send_json({"error": "Nota troppo grande (massimo 2 MB)."}, status=413)
                return
            target, root_dir = self.resolve_user_path(rel_path, role)
            if not target or target == root_dir or not os.path.isdir(os.path.dirname(target)):
                self.send_error(403)
                return
            exists = os.path.exists(target)
            if body.get("create") and exists:
                self.send_json({"error": "Esiste già una nota con questo nome."}, status=409)
                return
            if exists and not os.path.isfile(target):
                self.send_error(409)
                return
            # Se il file è cambiato da quando è stato aperto (es. da un altro dispositivo), non lo sovrascrive
            expected = body.get("mtime")
            if exists and expected and not body.get("force") and str(os.stat(target).st_mtime_ns) != str(expected):
                self.send_json({"error": "La nota è stata modificata altrove."}, status=409)
                return
            tmp_path = os.path.join(os.path.dirname(target), f".{name}.{secrets.token_hex(4)}.tmp")
            try:
                with open(tmp_path, "wb") as f:
                    f.write(data)
                os.replace(tmp_path, target)
            except OSError:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
                self.send_error(500)
                return
            self.audit("note_save" if exists else "note_create", session, admin_rel(target))
            self.send_json({"status": "ok", "mtime": str(os.stat(target).st_mtime_ns)})
            return

        if parsed.path == "/_share_token":
            if role != "admin":
                self.send_error(403)
                return

            now = time.time()
            guest_user = "ospite_" + secrets.token_hex(3)
            guest_pass = secrets.token_urlsafe(10)
            expires_at = now + TEMP_TTL

            with AUTH_LOCK:
                expired = [u for u, data in TEMP_TOKENS.items() if data["expires_at"] <= now]
                for u in expired:
                    del TEMP_TOKENS[u]
                TEMP_TOKENS[guest_user] = {
                    "password_hash": hash_guest_password(guest_pass),
                    "expires_at": expires_at
                }
                save_temp_tokens(TEMP_TOKENS)

            print(f"[CONDIVISIONE] Create credenziali temporanee '{guest_user}' valide per 1 ora.")
            self.audit("credentials_created", session, f"{guest_user} (valide 1 ora)")
            self.send_json({
                "username": guest_user,
                "password": guest_pass,
                "expires_in": TEMP_TTL,
                "folder": SHARED_FOLDER_NAME
            })
            return

        if parsed.path == "/_favorite":
            if role != "admin":
                self.send_error(403)
                return
            body = self.read_json_body()
            make_fav = bool(body.get("favorite", True))
            with FAV_LOCK:
                for rel_path in body.get("paths", []):
                    target, root_dir = self.resolve_user_path(rel_path, role)
                    if not target or self.is_protected_item(target, root_dir, role) or not os.path.exists(target):
                        continue
                    p = admin_rel(target)
                    if make_fav and p not in FAVORITES:
                        FAVORITES.append(p)
                    elif not make_fav and p in FAVORITES:
                        FAVORITES.remove(p)
                save_favorites()
            self.send_json({"status": "ok"})
            return

        if parsed.path == "/_revoke_tokens":
            if role != "admin":
                self.send_error(403)
                return
            with AUTH_LOCK:
                TEMP_TOKENS.clear()
                save_temp_tokens(TEMP_TOKENS)
            print("[CONDIVISIONE] Tutte le credenziali temporanee sono state revocate.")
            self.audit("credentials_revoked", session, "Tutte le credenziali temporanee")
            self.send_json({"status": "revoked"})
            return

        if parsed.path == "/_delete":
            body = self.read_json_body()
            paths = body.get("paths", [])

            deleted = []
            vault_paths = [p for p in paths if is_vault_path(p)]
            if vault_paths:
                key = self.require_vault(role)
                if key is None:
                    return
                try:
                    parsed_paths = [vault_parts(p) for p in vault_paths]
                except ValueError:
                    self.send_error(400)
                    return
                deleted += [vault_web_path(p) for p in VAULT.delete(key, parsed_paths)]
                paths = [p for p in paths if not is_vault_path(p)]

            for rel_path in paths:
                target, root_dir = self.resolve_user_path(rel_path, role)
                if not target or self.is_protected_item(target, root_dir, role):
                    continue

                if os.path.exists(target):
                    if os.path.isdir(target):
                        shutil.rmtree(target)
                    else:
                        os.remove(target)
                    favorites_remove(target)
                    self.audit("delete", session, admin_rel(target))
                    deleted.append(rel_path)

            self.send_json({"deleted": deleted})

        elif parsed.path == "/_move":
            body = self.read_json_body()
            sources = body.get("sources", [])
            dest_rel = body.get("destination", "/")

            if is_vault_path(dest_rel) or any(is_vault_path(s) for s in sources):
                if not is_vault_path(dest_rel) or not all(is_vault_path(s) for s in sources):
                    self.send_json({"error": "Non si può spostare dentro o fuori dalla cassaforte."}, status=400)
                    return
                key = self.require_vault(role)
                if key is None:
                    return
                try:
                    moved, errors = VAULT.move(key, [vault_parts(s) for s in sources], vault_parts(dest_rel))
                except ValueError:
                    self.send_error(400)
                    return
                except VaultError:
                    self.send_error(403)
                    return
                self.send_json({"moved": [vault_web_path(p) for p in moved], "errors": errors})
                return

            if any(is_notes_path(s) != is_notes_path(dest_rel) for s in sources):
                self.send_json({"error": "Non si può spostare dentro o fuori dalle note."}, status=400)
                return

            dest_dir, root_dir = self.resolve_user_path(dest_rel, role)
            if not dest_dir or not os.path.isdir(dest_dir):
                self.send_error(403)
                return

            moved = []
            errors = []
            for src_rel in sources:
                src_target, _ = self.resolve_user_path(src_rel, role)
                if not src_target or self.is_protected_item(src_target, root_dir, role) or not os.path.exists(src_target):
                    continue

                if os.path.isdir(src_target) and (dest_dir == src_target or dest_dir.startswith(src_target + os.sep)):
                    errors.append(os.path.basename(src_target))
                    continue

                final_dest = os.path.join(dest_dir, os.path.basename(src_target))
                if final_dest == src_target:
                    continue

                if os.path.exists(final_dest):
                    errors.append(os.path.basename(src_target))
                    continue

                shutil.move(src_target, final_dest)
                favorites_rename(src_target, final_dest)
                self.audit("move", session, f"{admin_rel(src_target)} → {admin_rel(dest_dir)}")
                moved.append(src_rel)

            self.send_json({"moved": moved, "errors": errors})

        elif parsed.path == "/_rename":
            body = self.read_json_body()
            old_rel = body.get("old_path", "")
            new_name = os.path.basename(body.get("new_name", "").strip())

            if not old_rel or not is_safe_name(new_name):
                self.send_error(400)
                return

            if is_vault_path(old_rel):
                key = self.require_vault(role)
                if key is None:
                    return
                try:
                    renamed = VAULT.rename(key, vault_parts(old_rel), new_name)
                except ValueError:
                    self.send_error(400)
                    return
                except VaultError:
                    self.send_error(403)
                    return
                if renamed:
                    self.send_json({"status": "ok"})
                else:
                    self.send_error(409)
                return

            old_target, root_dir = self.resolve_user_path(old_rel, role)
            if not old_target or self.is_protected_item(old_target, root_dir, role) or not os.path.exists(old_target):
                self.send_error(403)
                return

            if root_dir == NOTES_DIR and os.path.isfile(old_target) and not is_note_name(new_name):
                self.send_json({"error": "Le note devono avere estensione .txt o .md"}, status=400)
                return

            new_target = os.path.realpath(os.path.join(os.path.dirname(old_target), new_name))
            if not new_target.startswith(root_dir + os.sep) or os.path.exists(new_target):
                self.send_error(409)
                return

            os.rename(old_target, new_target)
            favorites_rename(old_target, new_target)
            self.audit("rename", session, f"{admin_rel(old_target)} → {new_name}")
            self.send_json({"status": "ok"})

        elif parsed.path == "/_mkdir":
            body = self.read_json_body()
            rel_path = body.get("path", "/")
            folder_name = os.path.basename(body.get("name", "").strip())

            if not is_safe_name(folder_name):
                self.send_error(400)
                return

            if is_vault_path(rel_path):
                key = self.require_vault(role)
                if key is None:
                    return
                try:
                    VAULT.mkdir(key, vault_parts(rel_path), folder_name)
                except ValueError:
                    self.send_error(400)
                    return
                except VaultError:
                    self.send_error(403)
                    return
                self.send_json({"status": "ok"})
                return

            parent_dir, root_dir = self.resolve_user_path(rel_path, role)
            if not parent_dir or not os.path.isdir(parent_dir):
                self.send_error(403)
                return

            target_dir = os.path.realpath(os.path.join(parent_dir, folder_name))
            if not target_dir.startswith(root_dir + os.sep):
                self.send_error(403)
                return

            if not os.path.exists(target_dir):
                os.makedirs(target_dir)
                self.audit("mkdir", session, admin_rel(target_dir))
            self.send_json({"status": "ok"})

        elif parsed.path == "/_upload":
            params = urllib.parse.parse_qs(parsed.query)
            rel_path = params.get("path", ["/"])[0]
            filename = os.path.basename(urllib.parse.unquote(self.headers.get("X-File-Name", "")))

            if not is_safe_name(filename):
                self.send_error(400)
                return

            if is_vault_path(rel_path):
                key = self.require_vault(role)
                if key is None:
                    return
                try:
                    VAULT.write_file(key, vault_parts(rel_path), filename, self.iter_request_body())
                except ValueError:
                    self.send_error(400)
                    return
                except VaultError:
                    self.send_error(409)
                    return
                self.send_json({"status": "ok"})
                return

            if is_notes_path(rel_path) and not is_note_name(filename):
                self.close_connection = True
                self.send_json({"error": "Nelle note si possono caricare solo file .txt e .md"}, status=400)
                return

            target_dir, _ = self.resolve_user_path(rel_path, role)
            if not target_dir or not os.path.isdir(target_dir):
                self.send_error(403)
                return

            dest_file = os.path.join(target_dir, filename)
            overwritten = os.path.exists(dest_file)
            with open(dest_file, "wb") as f:
                for data in self.iter_request_body():
                    f.write(data)

            self.audit("upload_overwrite" if overwritten else "upload", session, admin_rel(dest_file))
            self.send_json({"status": "ok"})

        else:
            self.send_error(404)


if __name__ == "__main__":
    port = 8081
    print(f"My Personal Cloud attivo su http://127.0.0.1:{port} nella cartella: {BASE_DIR}")
    FastThreadingHTTPServer(("127.0.0.1", port), CloudHandler).serve_forever()
