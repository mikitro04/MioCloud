import os
import hmac
import json
import time
import shutil
import hashlib
import socket
import secrets
import threading
import urllib.parse
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

socket.setdefaulttimeout(20)

BASE_DIR = os.getcwd()
SHARED_FOLDER_NAME = "File Condivisi"
SHARED_DIR = os.path.realpath(os.path.join(BASE_DIR, SHARED_FOLDER_NAME))
os.makedirs(SHARED_DIR, exist_ok=True)

TOKENS_FILE = os.path.join(BASE_DIR, ".temp_tokens.json")
SECRET_FILE = os.path.join(BASE_DIR, ".session_secret")

SYSTEM_FILES = {"index.html", "cloud.py", "start.sh", "MyPersonalLogo.png", ".temp_tokens.json", ".session_secret"}

# CREDENZIALI ADMIN
AUTH_USER = os.environ.get("CLOUD_USER", "admin")
AUTH_PASS = os.environ.get("CLOUD_PASS", "passwordTemp")

# CHIAVE SEGRETA PERSISTENTE PER FIRMARE I COOKIE DI SESSIONE
if os.path.exists(SECRET_FILE):
    with open(SECRET_FILE, "rb") as f:
        SESSION_SECRET = f.read()
else:
    SESSION_SECRET = secrets.token_bytes(32)
    with open(SECRET_FILE, "wb") as f:
        f.write(SESSION_SECRET)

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
        return {u: info for u, info in data.items() if info.get("expires_at", 0) > now}
    except Exception:
        return {}


def save_temp_tokens(tokens):
    try:
        with open(TOKENS_FILE, "w", encoding="utf-8") as f:
            json.dump(tokens, f)
    except Exception as e:
        print(f"[AVVISO] Impossibile salvare i token temporanei: {e}")


TEMP_TOKENS = load_temp_tokens()


LOGIN_HTML = """<!DOCTYPE html>
<html lang="it" class="dark">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Accedi - My Personal Cloud</title>
    <link rel="icon" type="image/png" href="/MyPersonalLogo.png">
    <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-[#0d0714] text-purple-50 min-h-screen flex items-center justify-center p-4 font-sans">
    <div class="w-full max-w-sm bg-[#160c24] border border-purple-800/60 rounded-2xl p-6 sm:p-8 shadow-2xl shadow-purple-950/60">
        <div class="flex flex-col items-center text-center mb-6">
            <img src="/MyPersonalLogo.png" alt="Logo" class="w-14 h-14 object-contain rounded-xl mb-3">
            <h1 class="text-xl font-bold text-purple-100 tracking-tight">My Personal Cloud</h1>
            <p class="text-xs text-purple-300/60 mt-1">Inserisci le tue credenziali per continuare</p>
        </div>

        <form id="loginForm" class="space-y-4">
            <div>
                <label class="block text-xs font-medium text-purple-300/80 mb-1">Username</label>
                <input type="text" id="username" required autocomplete="username"
                       class="w-full bg-[#0a0510] border border-purple-800/70 focus:border-violet-500 focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-purple-100">
            </div>
            <div>
                <label class="block text-xs font-medium text-purple-300/80 mb-1">Password</label>
                <input type="password" id="password" required autocomplete="current-password"
                       class="w-full bg-[#0a0510] border border-purple-800/70 focus:border-violet-500 focus:outline-none rounded-lg px-3.5 py-2.5 text-sm text-purple-100">
            </div>

            <div id="errorBox" class="hidden text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded-lg p-2.5 text-center"></div>

            <button type="submit" id="submitBtn"
                    class="w-full bg-violet-600 hover:bg-violet-500 text-white font-medium text-sm py-2.5 rounded-lg transition shadow-md shadow-violet-950">
                Accedi
            </button>
        </form>
    </div>

    <script>
        document.getElementById('loginForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = document.getElementById('submitBtn');
            const errBox = document.getElementById('errorBox');
            errBox.classList.add('hidden');
            btn.disabled = true;
            btn.innerText = 'Accesso in corso...';

            try {
                const res = await fetch('/_login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        username: document.getElementById('username').value.trim(),
                        password: document.getElementById('password').value
                    })
                });

                if (res.ok) {
                    window.location.href = '/';
                } else {
                    const data = await res.json().catch(() => ({}));
                    errBox.innerText = data.error || 'Credenziali non valide.';
                    errBox.classList.remove('hidden');
                }
            } catch (err) {
                errBox.innerText = 'Errore di connessione al server.';
                errBox.classList.remove('hidden');
            } finally {
                btn.disabled = false;
                btn.innerText = 'Accedi';
            }
        });
    </script>
</body>
</html>
"""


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

    def get_session(self):
        cookie_header = self.headers.get("Cookie")
        if not cookie_header:
            return None
        cookie = SimpleCookie()
        try:
            cookie.load(cookie_header)
        except Exception:
            return None
        if "cloud_session" not in cookie:
            return None
        return verify_session_cookie(cookie["cloud_session"].value)

    def read_request_body(self):
        transfer_encoding = self.headers.get("Transfer-Encoding", "").lower()
        if "chunked" in transfer_encoding:
            chunks = []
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
                chunks.append(self.rfile.read(chunk_size))
                self.rfile.readline()
            return b"".join(chunks)

        content_length = int(self.headers.get("Content-Length", 0))
        if content_length > 0:
            return self.rfile.read(content_length)
        return b""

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

    def get_root_for_role(self, role):
        return BASE_DIR if role == "admin" else SHARED_DIR

    def resolve_user_path(self, rel_path, role):
        root_dir = self.get_root_for_role(role)
        clean_rel = rel_path.lstrip("/")
        target = os.path.realpath(os.path.join(root_dir, clean_rel))
        if target != root_dir and not target.startswith(root_dir + os.sep):
            return None, root_dir
        return target, root_dir

    def is_protected_item(self, target, root_dir, role):
        name = os.path.basename(target)
        if target == root_dir or name in SYSTEM_FILES:
            return True
        if role == "admin" and target == SHARED_DIR:
            return True
        return False

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        req_rel = urllib.parse.unquote(parsed.path).lstrip("/")
        req_base = os.path.basename(req_rel)

        # Logout rapido via GET con redirect 302
        if parsed.path == "/_logout":
            self.send_response(302)
            self.send_header("Set-Cookie", "cloud_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
            self.send_header("Location", "/")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return

        # Logo pubblico per la schermata di login
        if req_rel == "MyPersonalLogo.png":
            super().do_GET()
            return

        if req_base in {"cloud.py", "start.sh"} or req_base.startswith("."):
            self.send_error(403)
            return

        session = self.get_session()

        if not session:
            if parsed.path in {"/", "/index.html", "/login"}:
                self.send_html(LOGIN_HTML)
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

        if parsed.path == "/_list":
            params = urllib.parse.parse_qs(parsed.query)
            rel_path = params.get("path", ["/"])[0]
            target, _ = self.resolve_user_path(rel_path, role)

            if not target or not os.path.isdir(target):
                self.send_error(403)
                return

            items = []
            try:
                with os.scandir(target) as entries:
                    for entry in entries:
                        name = entry.name
                        if name.startswith(".") or name in SYSTEM_FILES:
                            continue
                        is_dir = entry.is_dir()
                        items.append({
                            "name": name,
                            "is_dir": is_dir,
                            "is_shared_root": (role == "admin" and is_dir and name == SHARED_FOLDER_NAME and target == BASE_DIR)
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
            target, root_dir = self.resolve_user_path(rel_path, role)

            if not target or not os.path.isdir(target):
                self.send_error(403)
                return

            results = []
            if query:
                for root, dirs, files in os.walk(target):
                    dirs[:] = [d for d in dirs if not d.startswith(".")]

                    for d in dirs:
                        if query in d.lower():
                            full_p = os.path.join(root, d)
                            web_p = "/" + os.path.relpath(full_p, root_dir).replace(os.sep, "/")
                            results.append({
                                "name": d,
                                "is_dir": True,
                                "path": web_p,
                                "is_shared_root": (role == "admin" and os.path.realpath(full_p) == SHARED_DIR)
                            })

                    for f in files:
                        if f.startswith(".") or f in SYSTEM_FILES:
                            continue
                        if query in f.lower():
                            full_p = os.path.join(root, f)
                            web_p = "/" + os.path.relpath(full_p, root_dir).replace(os.sep, "/")
                            results.append({
                                "name": f,
                                "is_dir": False,
                                "path": web_p,
                                "is_shared_root": False
                            })

            results.sort(key=lambda x: (not x["is_shared_root"], not x["is_dir"], x["name"].lower()))
            self.send_json(results)
            return

        # La pagina principale non deve mai finire in cache: altrimenti dopo il logout
        # il browser mostra la vecchia index.html invece del login (loop di refresh)
        if req_rel in {"", "index.html"}:
            try:
                with open(os.path.join(BASE_DIR, "index.html"), "r", encoding="utf-8") as f:
                    self.send_html(f.read())
            except OSError:
                self.send_error(500)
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
                    password.encode("utf-8"), guest_data["password"].encode("utf-8"))

            # Fuori dal lock: reset_attempts() riacquisisce AUTH_LOCK (Lock non rientrante)
            if guest_ok:
                self.reset_attempts(client_ip)
                exp = guest_data["expires_at"]
                ttl = max(1, int(exp - now))
                token = create_session_cookie("guest", username, exp)
                self.send_json(
                    {"status": "ok", "role": "guest"},
                    extra_headers={"Set-Cookie": f"cloud_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={ttl}"}
                )
                return

            self.register_failed_attempt(client_ip)
            blocked, remaining = self.is_ip_blocked(client_ip)
            if blocked:
                self.send_json(
                    {"error": f"Troppi tentativi errati. Bloccato per {BLOCK_DURATION // 60} minuti."},
                    status=429
                )
            else:
                self.send_json({"error": "Username o password errati."}, status=401)
            return

        session = self.get_session()
        if not session:
            self.send_json({"error": "Sessione scaduta"}, status=401)
            return

        role = session["role"]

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
                    "password": guest_pass,
                    "expires_at": expires_at
                }
                save_temp_tokens(TEMP_TOKENS)

            print(f"[CONDIVISIONE] Create credenziali temporanee '{guest_user}' valide per 1 ora.")
            self.send_json({
                "username": guest_user,
                "password": guest_pass,
                "expires_in": TEMP_TTL,
                "folder": SHARED_FOLDER_NAME
            })
            return

        if parsed.path == "/_revoke_tokens":
            if role != "admin":
                self.send_error(403)
                return
            with AUTH_LOCK:
                TEMP_TOKENS.clear()
                save_temp_tokens(TEMP_TOKENS)
            print("[CONDIVISIONE] Tutte le credenziali temporanee sono state revocate.")
            self.send_json({"status": "revoked"})
            return

        if parsed.path == "/_delete":
            body = self.read_json_body()
            paths = body.get("paths", [])

            deleted = []
            for rel_path in paths:
                target, root_dir = self.resolve_user_path(rel_path, role)
                if not target or self.is_protected_item(target, root_dir, role):
                    continue

                if os.path.exists(target):
                    if os.path.isdir(target):
                        shutil.rmtree(target)
                    else:
                        os.remove(target)
                    deleted.append(rel_path)

            self.send_json({"deleted": deleted})

        elif parsed.path == "/_move":
            body = self.read_json_body()
            sources = body.get("sources", [])
            dest_rel = body.get("destination", "/")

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
                moved.append(src_rel)

            self.send_json({"moved": moved, "errors": errors})

        elif parsed.path == "/_rename":
            body = self.read_json_body()
            old_rel = body.get("old_path", "")
            new_name = os.path.basename(body.get("new_name", "").strip())

            if not old_rel or not is_safe_name(new_name):
                self.send_error(400)
                return

            old_target, root_dir = self.resolve_user_path(old_rel, role)
            if not old_target or self.is_protected_item(old_target, root_dir, role) or not os.path.exists(old_target):
                self.send_error(403)
                return

            new_target = os.path.realpath(os.path.join(os.path.dirname(old_target), new_name))
            if not new_target.startswith(root_dir + os.sep) or os.path.exists(new_target):
                self.send_error(409)
                return

            os.rename(old_target, new_target)
            self.send_json({"status": "ok"})

        elif parsed.path == "/_mkdir":
            body = self.read_json_body()
            rel_path = body.get("path", "/")
            folder_name = os.path.basename(body.get("name", "").strip())

            if not is_safe_name(folder_name):
                self.send_error(400)
                return

            parent_dir, root_dir = self.resolve_user_path(rel_path, role)
            if not parent_dir or not os.path.isdir(parent_dir):
                self.send_error(403)
                return

            target_dir = os.path.realpath(os.path.join(parent_dir, folder_name))
            if not target_dir.startswith(root_dir + os.sep):
                self.send_error(403)
                return

            os.makedirs(target_dir, exist_ok=True)
            self.send_json({"status": "ok"})

        elif parsed.path == "/_upload":
            params = urllib.parse.parse_qs(parsed.query)
            rel_path = params.get("path", ["/"])[0]
            filename = os.path.basename(urllib.parse.unquote(self.headers.get("X-File-Name", "")))

            if not is_safe_name(filename):
                self.send_error(400)
                return

            target_dir, _ = self.resolve_user_path(rel_path, role)
            if not target_dir or not os.path.isdir(target_dir):
                self.send_error(403)
                return

            dest_file = os.path.join(target_dir, filename)
            transfer_encoding = self.headers.get("Transfer-Encoding", "").lower()

            with open(dest_file, "wb") as f:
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
                            f.write(data)
                            remaining_chunk -= len(data)
                        self.rfile.readline()
                else:
                    content_length = int(self.headers.get("Content-Length", 0))
                    remaining = content_length
                    while remaining > 0:
                        chunk_size = min(65536, remaining)
                        chunk = self.rfile.read(chunk_size)
                        if not chunk:
                            break
                        f.write(chunk)
                        remaining -= len(chunk)

            self.send_json({"status": "ok"})

        else:
            self.send_error(404)


if __name__ == "__main__":
    port = 8081
    print(f"My Personal Cloud attivo su http://127.0.0.1:{port} nella cartella: {BASE_DIR}")
    FastThreadingHTTPServer(("127.0.0.1", port), CloudHandler).serve_forever()
