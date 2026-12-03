"""Cassaforte cifrata (solo admin).

Come funziona:
- La password della cassaforte non viene mai salvata. Con scrypt se ne ricava una chiave (KEK)
  che serve solo a "sbloccare" la chiave principale della cassaforte (salvata cifrata in meta.json).
- L'indice (nomi di file e cartelle, struttura, chiavi dei singoli file) è un JSON cifrato: su disco
  non compare nessun nome in chiaro.
- Ogni file ha una propria chiave casuale ed è cifrato con AES-256-GCM a blocchi da 1 MB, così anche
  i file grandi vengono cifrati/decifrati in streaming senza caricarli tutti in memoria. Ogni blocco è
  autenticato (numero del blocco nel nonce + flag "ultimo blocco"), quindi un file manomesso, troncato
  o con blocchi riordinati viene rifiutato.

Struttura su disco (cartella .vault/):
    meta.json        parametri scrypt + chiave principale cifrata
    index.bin        indice cifrato
    blobs/<id>       contenuto cifrato dei file
"""
import os
import json
import secrets
import hashlib
import threading

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

CHUNK_SIZE = 1024 * 1024
TAG_SIZE = 16
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2 ** 17, 8, 1   # ~128 MB di RAM e ~0,5 s per tentativo: rallenta il brute force
SCRYPT_MAXMEM = 2 ** 28
MIN_PASSWORD_LEN = 8


class VaultError(Exception):
    """Operazione non valida (percorso inesistente, nome già usato, ...)."""


def _derive_kek(password, salt, n, r, p):
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, maxmem=SCRYPT_MAXMEM, dklen=32)


def _atomic_write(path, data):
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def _chunk_nonce(index):
    return index.to_bytes(12, "big")


def _chunk_aad(is_last):
    return b"\x01" if is_last else b"\x00"


class Vault:
    def __init__(self, directory):
        self.dir = directory
        self.meta_path = os.path.join(directory, "meta.json")
        self.index_path = os.path.join(directory, "index.bin")
        self.blobs_dir = os.path.join(directory, "blobs")
        # Un solo lock per tutte le modifiche all'indice (lettura-modifica-scrittura)
        self.lock = threading.RLock()

    # --- Creazione e sblocco ---

    def is_initialized(self):
        return os.path.isfile(self.meta_path)

    def setup(self, password):
        """Crea la cassaforte e restituisce la chiave principale."""
        with self.lock:
            if self.is_initialized():
                raise VaultError("La cassaforte esiste già")
            os.makedirs(self.blobs_dir, mode=0o700, exist_ok=True)
            os.chmod(self.dir, 0o700)
            salt = secrets.token_bytes(16)
            master_key = AESGCM.generate_key(bit_length=256)
            kek = _derive_kek(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P)
            nonce = secrets.token_bytes(12)
            wrapped = AESGCM(kek).encrypt(nonce, master_key, b"vault-master-key")
            meta = {
                "version": 1,
                "kdf": {"name": "scrypt", "n": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P, "salt": salt.hex()},
                "key_nonce": nonce.hex(),
                "wrapped_key": wrapped.hex(),
            }
            self._save_index(master_key, self._empty_dir())
            _atomic_write(self.meta_path, json.dumps(meta).encode("utf-8"))
            return master_key

    def unlock(self, password):
        """Restituisce la chiave principale, oppure None se la password è sbagliata."""
        with open(self.meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
        kdf = meta["kdf"]
        kek = _derive_kek(password, bytes.fromhex(kdf["salt"]), kdf["n"], kdf["r"], kdf["p"])
        try:
            return AESGCM(kek).decrypt(bytes.fromhex(meta["key_nonce"]),
                                       bytes.fromhex(meta["wrapped_key"]), b"vault-master-key")
        except InvalidTag:
            return None

    # --- Indice cifrato ---

    @staticmethod
    def _empty_dir():
        return {"type": "dir", "children": {}}

    def _load_index(self, key):
        with open(self.index_path, "rb") as f:
            raw = f.read()
        data = AESGCM(key).decrypt(raw[:12], raw[12:], b"vault-index")
        return json.loads(data.decode("utf-8"))

    def _save_index(self, key, index):
        nonce = secrets.token_bytes(12)
        data = json.dumps(index, ensure_ascii=False).encode("utf-8")
        _atomic_write(self.index_path, nonce + AESGCM(key).encrypt(nonce, data, b"vault-index"))

    @staticmethod
    def _get(index, parts):
        node = index
        for p in parts:
            if node["type"] != "dir" or p not in node["children"]:
                return None
            node = node["children"][p]
        return node

    def _get_dir(self, index, parts):
        node = self._get(index, parts)
        if node is None or node["type"] != "dir":
            raise VaultError("Cartella inesistente")
        return node

    @staticmethod
    def _collect_blobs(node, out):
        if node["type"] == "file":
            out.append(node["blob"])
        else:
            for child in node["children"].values():
                Vault._collect_blobs(child, out)

    def _remove_blobs(self, blob_ids):
        for blob_id in blob_ids:
            try:
                os.remove(os.path.join(self.blobs_dir, blob_id))
            except OSError:
                pass

    # --- Operazioni ---

    def is_dir(self, key, parts):
        node = self._get(self._load_index(key), parts)
        return node is not None and node["type"] == "dir"

    def list_dir(self, key, parts):
        node = self._get_dir(self._load_index(key), parts)
        return [{
            "name": name,
            "is_dir": child["type"] == "dir",
            "is_empty": (child["type"] == "dir" and len(child["children"]) == 0),
        } for name, child in node["children"].items()]

    def search(self, key, parts, query):
        """Cerca nei nomi sotto la cartella indicata; restituisce (percorso relativo, nome, è_cartella, è_vuota)."""
        start = self._get_dir(self._load_index(key), parts)
        results = []

        def walk(node, path):
            for name, child in node["children"].items():
                child_path = path + [name]
                is_dir = child["type"] == "dir"
                if query in name.lower():
                    results.append((child_path, name, is_dir, is_dir and len(child["children"]) == 0))
                if is_dir:
                    walk(child, child_path)

        walk(start, list(parts))
        return results

    def mkdir(self, key, parts, name):
        with self.lock:
            index = self._load_index(key)
            parent = self._get_dir(index, parts)
            if name in parent["children"]:
                return False
            parent["children"][name] = self._empty_dir()
            self._save_index(key, index)
            return True

    def rename(self, key, parts, new_name):
        with self.lock:
            index = self._load_index(key)
            if not parts:
                raise VaultError("Percorso non valido")
            parent = self._get_dir(index, parts[:-1])
            if parts[-1] not in parent["children"]:
                raise VaultError("Elemento inesistente")
            if new_name in parent["children"]:
                return False
            parent["children"][new_name] = parent["children"].pop(parts[-1])
            self._save_index(key, index)
            return True

    def move(self, key, sources, dest_parts):
        """sources: lista di percorsi (liste di nomi). Restituisce (spostati, errori)."""
        with self.lock:
            index = self._load_index(key)
            dest = self._get_dir(index, dest_parts)
            moved, errors = [], []
            for src in sources:
                if not src:
                    continue
                parent = self._get(index, src[:-1])
                if parent is None or parent["type"] != "dir" or src[-1] not in parent["children"]:
                    continue
                name = src[-1]
                # Una cartella non può finire dentro se stessa
                if dest_parts[:len(src)] == src:
                    errors.append(name)
                    continue
                if parent is dest:
                    continue
                if name in dest["children"]:
                    errors.append(name)
                    continue
                dest["children"][name] = parent["children"].pop(name)
                moved.append(src)
            if moved:
                self._save_index(key, index)
            return moved, errors

    def delete(self, key, paths):
        with self.lock:
            index = self._load_index(key)
            deleted, blobs = [], []
            for parts in paths:
                if not parts:
                    continue
                parent = self._get(index, parts[:-1])
                if parent is None or parent["type"] != "dir" or parts[-1] not in parent["children"]:
                    continue
                self._collect_blobs(parent["children"].pop(parts[-1]), blobs)
                deleted.append(parts)
            if deleted:
                self._save_index(key, index)
            self._remove_blobs(blobs)
            return deleted

    def write_file(self, key, dir_parts, name, data_iter):
        """Cifra in streaming i dati ricevuti e li salva come nuovo file. Restituisce True se ne ha sovrascritto uno."""
        with self.lock:
            self._get_dir(self._load_index(key), dir_parts)  # verifica subito che la cartella esista

        file_key = AESGCM.generate_key(bit_length=256)
        aes = AESGCM(file_key)
        blob_id = secrets.token_hex(16)
        blob_path = os.path.join(self.blobs_dir, blob_id)
        tmp_path = blob_path + ".part"
        size = 0
        chunk_index = 0
        try:
            fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as out:
                buf = bytearray()
                for data in data_iter:
                    size += len(data)
                    buf += data
                    while len(buf) > CHUNK_SIZE:
                        out.write(aes.encrypt(_chunk_nonce(chunk_index), bytes(buf[:CHUNK_SIZE]), _chunk_aad(False)))
                        del buf[:CHUNK_SIZE]
                        chunk_index += 1
                # L'ultimo blocco (anche vuoto) è marcato: un file troncato non si decifra
                out.write(aes.encrypt(_chunk_nonce(chunk_index), bytes(buf), _chunk_aad(True)))
            os.replace(tmp_path, blob_path)
        except BaseException:
            try:
                os.remove(tmp_path)
            except OSError:
                pass
            raise

        with self.lock:
            index = self._load_index(key)
            try:
                parent = self._get_dir(index, dir_parts)
            except VaultError:
                self._remove_blobs([blob_id])  # la cartella è stata eliminata durante il caricamento
                raise
            old = parent["children"].get(name)
            if old is not None and old["type"] == "dir":
                self._remove_blobs([blob_id])
                raise VaultError("Esiste già una cartella con questo nome")
            parent["children"][name] = {"type": "file", "blob": blob_id, "key": file_key.hex(), "size": size}
            self._save_index(key, index)
            if old is not None:
                self._remove_blobs([old["blob"]])
            return old is not None

    def open_file(self, key, parts):
        """Restituisce (dimensione, generatore dei dati in chiaro) oppure None se il file non esiste."""
        node = self._get(self._load_index(key), parts)
        if node is None or node["type"] != "file":
            return None
        blob_path = os.path.join(self.blobs_dir, node["blob"])
        aes = AESGCM(bytes.fromhex(node["key"]))
        f = open(blob_path, "rb")
        total = os.fstat(f.fileno()).st_size

        def generate():
            with f:
                chunk_index = 0
                while True:
                    enc = f.read(CHUNK_SIZE + TAG_SIZE)
                    is_last = f.tell() >= total
                    yield aes.decrypt(_chunk_nonce(chunk_index), enc, _chunk_aad(is_last))
                    if is_last:
                        return
                    chunk_index += 1

        return node["size"], generate()
