"""Film & Serie: registro personale di film e serie TV visti (anche episodio per episodio).

- I dati dei titoli (nomi, trame, locandine, stagioni, uscite) vengono da TMDB (themoviedb.org), con il token
  in ../segreti/.env (TMDB_TOKEN). Il token resta sul server: il browser parla solo con il cloud.
- Il registro personale (stato, voto, note, episodi e film visti con la data) sta in ".media/data.json";
  le locandine scaricate in ".media/img/" (copia locale: si caricano veloci e non si chiedono di nuovo a TMDB).
- Per ogni titolo in libreria si tiene anche un riassunto dei dati TMDB ("meta"), aggiornato in sottofondo,
  così le pagine si aprono senza aspettare TMDB.
"""

import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta

API = "https://api.themoviedb.org/3"
IMG = "https://image.tmdb.org/t/p"
LANG = "it-IT"
REGION = "IT"
TIMEOUT = 8
IMG_SIZES = {"w92", "w154", "w185", "w300", "w342", "w500", "w780"}
IMG_FILE_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$")
IMG_MAX_BYTES = 5 * 1024 * 1024
META_TTL = 12 * 3600          # dopo 12 ore il riassunto di un titolo si aggiorna (in sottofondo)
MAX_ITEMS = 5000
NOTE_MAX = 2000

TV_STATUSES = {"watchlist", "watching", "paused", "dropped", "completed"}
MOVIE_STATUSES = {"watchlist", "watched"}
ENDED = {"Ended", "Canceled"}
MEDIA_TYPE = "__media"        # "tipo" con cui le uscite compaiono nel calendario


class MediaError(ValueError):
    pass


def _now():
    return datetime.now().isoformat(timespec="seconds")


def _key(kind, tmdb_id):
    return f"{kind}:{int(tmdb_id)}"


def _clean_kind(kind):
    if kind not in ("movie", "tv"):
        raise MediaError("Tipo non valido.")
    return kind


def _clean_id(value):
    try:
        value = int(value)
    except (TypeError, ValueError):
        raise MediaError("Titolo non valido.")
    if not 0 < value < 10**9:
        raise MediaError("Titolo non valido.")
    return value


# --- TMDB ---

class Tmdb:
    def __init__(self, token):
        self.token = (token or "").strip()
        self.cache = {}            # url -> (scadenza, dati)
        self.lock = threading.Lock()

    @property
    def ok(self):
        return bool(self.token)

    def _request(self, path, params):
        params = dict(params)
        params.setdefault("language", LANG)
        headers = {"Accept": "application/json"}
        if self.token.startswith("eyJ"):
            headers["Authorization"] = f"Bearer {self.token}"   # "API Read Access Token"
        else:
            params["api_key"] = self.token                       # vecchia "API Key" corta
        return f"{API}{path}?{urllib.parse.urlencode(sorted(params.items()))}", headers

    def cached(self, path, **params):
        """Dati già in cache (anche scaduti), senza chiamare TMDB. None se mancano."""
        url, _ = self._request(path, params)
        with self.lock:
            hit = self.cache.get(url)
        return hit[1] if hit else None

    def get(self, path, ttl=3600, **params):
        if not self.ok:
            raise MediaError("Manca TMDB_TOKEN in ../segreti/.env.")
        url, headers = self._request(path, params)
        now = time.time()
        with self.lock:
            hit = self.cache.get(url)
            if hit and hit[0] > now:
                return hit[1]
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=TIMEOUT) as res:
                data = json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise MediaError("Titolo non trovato su TMDB.")
            if e.code == 401:
                raise MediaError("Token TMDB non valido.")
            raise MediaError("TMDB non risponde, riprova tra poco.")
        except (urllib.error.URLError, TimeoutError, OSError, ValueError):
            raise MediaError("TMDB non raggiungibile, controlla la connessione.")
        with self.lock:
            if len(self.cache) > 2000:
                self.cache = {k: v for k, v in self.cache.items() if v[0] > now}
            self.cache[url] = (now + ttl, data)
        return data


# --- Conversione dei dati TMDB ---

def _year(value):
    return str(value or "")[:4]


def _italian_release(movie):
    """Uscita al cinema in Italia (se nota), altrimenti la data di uscita principale."""
    for country in (movie.get("release_dates") or {}).get("results", []):
        if country.get("iso_3166_1") != REGION:
            continue
        dates = sorted(d.get("release_date", "")[:10] for d in country.get("release_dates", [])
                       if d.get("type") in (2, 3) and d.get("release_date"))
        if dates:
            return dates[0]
    return str(movie.get("release_date") or "")[:10]


def _providers(data):
    """Dove vederlo in Italia (dati JustWatch tramite TMDB)."""
    it = ((data.get("watch/providers") or {}).get("results") or {}).get(REGION) or {}
    out = {}
    for kind in ("flatrate", "free", "ads", "rent", "buy"):
        names = [{"name": p.get("provider_name", ""), "logo": p.get("logo_path") or ""} for p in it.get(kind, [])][:8]
        if names:
            out[kind] = names
    if out:
        out["link"] = it.get("link", "")
    return out


def _ep_ref(ep):
    if not ep:
        return None
    return {"s": ep.get("season_number"), "e": ep.get("episode_number"),
            "date": str(ep.get("air_date") or "")[:10], "name": ep.get("name", ""), "runtime": ep.get("runtime") or 0}


def summarize(kind, data):
    """Riassunto di un titolo, salvato insieme al registro personale."""
    if kind == "movie":
        return {
            "title": data.get("title") or data.get("original_title") or "",
            "original": data.get("original_title", ""),
            "year": _year(data.get("release_date")),
            "release": _italian_release(data),
            "poster": data.get("poster_path") or "",
            "backdrop": data.get("backdrop_path") or "",
            "genres": [g.get("name", "") for g in data.get("genres", [])],
            "runtime": data.get("runtime") or 0,
            "updated": _now(),
        }
    runtimes = data.get("episode_run_time") or []
    last = _ep_ref(data.get("last_episode_to_air"))
    return {
        "title": data.get("name") or data.get("original_name") or "",
        "original": data.get("original_name", ""),
        "year": _year(data.get("first_air_date")),
        "poster": data.get("poster_path") or "",
        "backdrop": data.get("backdrop_path") or "",
        "genres": [g.get("name", "") for g in data.get("genres", [])],
        "runtime": (sum(runtimes) // len(runtimes)) if runtimes else ((last or {}).get("runtime") or 0),
        "show_status": data.get("status", ""),
        "networks": [n.get("name", "") for n in data.get("networks", [])][:3],
        "seasons": [{"n": s.get("season_number"), "count": s.get("episode_count") or 0, "date": str(s.get("air_date") or "")[:10]}
                    for s in data.get("seasons", []) if isinstance(s.get("season_number"), int)],
        "last_aired": last,
        "next_air": _ep_ref(data.get("next_episode_to_air")),
        "updated": _now(),
    }


def aired_episodes(meta):
    """Episodi già usciti (stagione, episodio) in ordine, senza gli speciali (stagione 0)."""
    last = meta.get("last_aired") or {}
    ls, le = last.get("s"), last.get("e")
    if not isinstance(ls, int) or not isinstance(le, int):
        return []
    out = []
    for season in sorted((s for s in meta.get("seasons", []) if s["n"] >= 1), key=lambda s: s["n"]):
        if season["n"] < ls:
            out.extend((season["n"], e) for e in range(1, season["count"] + 1))
        elif season["n"] == ls:
            out.extend((season["n"], e) for e in range(1, le + 1))
    return out


def card(kind, tmdb_id, data):
    """Risultato di ricerca / elenco TMDB in forma compatta."""
    return {
        "type": kind, "id": tmdb_id,
        "title": data.get("title") or data.get("name") or data.get("original_title") or data.get("original_name") or "",
        "year": _year(data.get("release_date") or data.get("first_air_date")),
        "date": str(data.get("release_date") or data.get("first_air_date") or "")[:10],
        "poster": data.get("poster_path") or "",
        "overview": (data.get("overview") or "")[:400],
        "vote": round(data.get("vote_average") or 0, 1),
    }


# --- Archivio ---

class MediaStore:
    def __init__(self, directory, token):
        self.dir = directory
        self.img_dir = os.path.join(directory, "img")
        self.data_file = os.path.join(directory, "data.json")
        self.lock = threading.Lock()
        self.tmdb = Tmdb(token)
        self.refreshing = set()
        os.makedirs(self.img_dir, mode=0o700, exist_ok=True)

    # -- file --
    def _load(self):
        try:
            with open(self.data_file, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        if not isinstance(data.get("items"), dict):
            data["items"] = {}
        return data

    def _save(self, data):
        tmp = f"{self.data_file}.{secrets.token_hex(4)}.tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
            os.replace(tmp, self.data_file)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise

    def library(self):
        with self.lock:
            data = self._load()
        self._refresh_stale(data)
        return {"items": list(data["items"].values()), "tmdb": self.tmdb.ok, "today": date.today().isoformat()}

    # -- dati TMDB --
    def fetch_details(self, kind, tmdb_id, ttl=META_TTL):
        extra = "watch/providers,external_ids" + (",release_dates" if kind == "movie" else "")
        data = self.tmdb.get(f"/{kind}/{tmdb_id}", ttl=ttl, append_to_response=extra)
        if not data.get("overview"):
            # Trama non tradotta in italiano: si prende quella in inglese
            try:
                data = dict(data, overview=self.tmdb.get(f"/{kind}/{tmdb_id}", ttl=ttl, language="en-US").get("overview", ""))
            except MediaError:
                pass
        return data

    def title(self, kind, tmdb_id):
        """Scheda completa di un titolo: dati TMDB + eventuale voce del registro personale."""
        kind, tmdb_id = _clean_kind(kind), _clean_id(tmdb_id)
        data = self.fetch_details(kind, tmdb_id)
        meta = summarize(kind, data)
        with self.lock:
            store = self._load()
            item = store["items"].get(_key(kind, tmdb_id))
            if item is not None:
                item["meta"] = meta   # già che ci siamo, il riassunto si aggiorna
                self._save(store)
        return {
            "type": kind, "id": tmdb_id, "meta": meta, "item": item,
            "overview": data.get("overview", ""),
            "tagline": data.get("tagline", ""),
            "vote": round(data.get("vote_average") or 0, 1),
            "providers": _providers(data),
            "homepage": data.get("homepage") or "",
        }

    def season(self, tmdb_id, number):
        tmdb_id = _clean_id(tmdb_id)
        try:
            number = int(number)
        except (TypeError, ValueError):
            raise MediaError("Stagione non valida.")
        if not 0 <= number < 1000:
            raise MediaError("Stagione non valida.")
        data = self.tmdb.get(f"/tv/{tmdb_id}/season/{number}", ttl=META_TTL)
        return {
            "n": number, "name": data.get("name", ""), "overview": data.get("overview", ""),
            "episodes": [{
                "e": ep.get("episode_number"), "name": ep.get("name", ""), "date": str(ep.get("air_date") or "")[:10],
                "runtime": ep.get("runtime") or 0, "overview": (ep.get("overview") or "")[:600], "still": ep.get("still_path") or "",
            } for ep in data.get("episodes", []) if isinstance(ep.get("episode_number"), int)],
        }

    def search(self, query, page=1):
        query = str(query).strip()[:100]
        if len(query) < 2:
            return {"results": []}
        data = self.tmdb.get("/search/multi", ttl=600, query=query, page=max(1, min(int(page), 20)), include_adult="false")
        results = [card(r["media_type"], r["id"], r) for r in data.get("results", [])
                   if r.get("media_type") in ("movie", "tv") and isinstance(r.get("id"), int)]
        return {"results": results, "total_pages": data.get("total_pages", 1)}

    def discover(self):
        """Film in uscita in Italia e titoli di tendenza della settimana."""
        out = {}
        try:
            upcoming = self.tmdb.get("/movie/upcoming", ttl=6 * 3600, region=REGION)
            today = date.today().isoformat()
            out["upcoming_movies"] = sorted(
                (card("movie", r["id"], r) for r in upcoming.get("results", []) if (r.get("release_date") or "") >= today),
                key=lambda c: c["date"])
        except MediaError as e:
            out["upcoming_movies"], out["error"] = [], str(e)
        try:
            trending = self.tmdb.get("/trending/all/week", ttl=6 * 3600)
            out["trending"] = [card(r["media_type"], r["id"], r) for r in trending.get("results", [])
                               if r.get("media_type") in ("movie", "tv")]
        except MediaError as e:
            out["trending"], out["error"] = [], str(e)
        return out

    # -- aggiornamento in sottofondo --
    def _refresh_stale(self, data, keys=None):
        """Aggiorna (in un thread) i riassunti più vecchi di META_TTL: serie seguite, film da vedere non ancora usciti."""
        if not self.tmdb.ok:
            return
        cutoff = (datetime.now() - timedelta(seconds=META_TTL)).isoformat(timespec="seconds")
        stale = []
        for k, item in data["items"].items():
            if keys is not None and k not in keys:
                continue
            followed = item["status"] in ("watching", "watchlist", "paused") or (
                item["type"] == "tv" and item["status"] != "dropped"
                and (item.get("meta") or {}).get("show_status") not in ENDED)
            if followed and (item.get("meta") or {}).get("updated", "") < cutoff and k not in self.refreshing:
                stale.append(k)
        if not stale:
            return
        self.refreshing.update(stale)

        def work():
            try:
                for k in stale:
                    kind, tmdb_id = k.split(":")
                    try:
                        meta = summarize(kind, self.fetch_details(kind, int(tmdb_id)))
                        if kind == "tv" and meta.get("next_air"):
                            self.season(int(tmdb_id), meta["next_air"]["s"])   # per il calendario: episodi della stagione in corso
                    except MediaError:
                        continue
                    with self.lock:
                        store = self._load()
                        if k in store["items"]:
                            store["items"][k]["meta"] = meta
                            self._save(store)
            finally:
                self.refreshing.difference_update(stale)

        threading.Thread(target=work, daemon=True).start()

    def _warm_season(self, tmdb_id, number):
        """Scarica in sottofondo gli episodi di una stagione (per uscite e calendario)."""
        k = f"season:{tmdb_id}:{number}"
        if not self.tmdb.ok or k in self.refreshing:
            return
        self.refreshing.add(k)

        def work():
            try:
                self.season(tmdb_id, number)
            except MediaError:
                pass
            finally:
                self.refreshing.discard(k)

        threading.Thread(target=work, daemon=True).start()

    # -- modifiche --
    def _meta_if_new(self, kind, tmdb_id):
        """Riassunto TMDB di un titolo non ancora in libreria (scaricato fuori dal lock: TMDB può essere lento)."""
        with self.lock:
            exists = _key(kind, tmdb_id) in self._load()["items"]
        return None if exists else summarize(kind, self.fetch_details(kind, tmdb_id))

    def _get_or_create(self, store, kind, tmdb_id, status, meta):
        k = _key(kind, tmdb_id)
        item = store["items"].get(k)
        if item is None:
            if len(store["items"]) >= MAX_ITEMS:
                raise MediaError("Troppi titoli in libreria.")
            if meta is None:   # rimosso da un'altra scheda nel frattempo
                meta = summarize(kind, self.fetch_details(kind, tmdb_id))
            item = {
                "type": kind, "id": tmdb_id, "status": status or "watchlist",
                "rating": 0, "notes": "", "added": _now(), "updated": _now(), "meta": meta,
            }
            if kind == "tv":
                item["episodes"] = {}
            else:
                item["watches"] = []
            store["items"][k] = item
        return item

    @staticmethod
    def _auto_status(item):
        """Serie finita e vista tutta: completata. Episodio tolto da una serie completata: di nuovo in corso."""
        if item["type"] != "tv":
            return
        meta = item.get("meta") or {}
        aired = aired_episodes(meta)
        seen = item.get("episodes", {})
        all_seen = bool(aired) and all(f"{s}:{e}" in seen for s, e in aired)
        if all_seen and meta.get("show_status") in ENDED:
            item["status"] = "completed"
        elif item["status"] == "completed" and not all_seen:
            item["status"] = "watching"
        elif item["status"] == "watchlist" and seen:
            item["status"] = "watching"

    def save_item(self, body):
        """Aggiunge un titolo alla libreria o ne cambia stato, voto, note. Restituisce (azione, titolo, libreria)."""
        kind, tmdb_id = _clean_kind(str(body.get("type", ""))), _clean_id(body.get("id"))
        status = body.get("status")
        if status is not None and status not in (TV_STATUSES if kind == "tv" else MOVIE_STATUSES):
            raise MediaError("Stato non valido.")
        meta = self._meta_if_new(kind, tmdb_id)
        with self.lock:
            store = self._load()
            existed = _key(kind, tmdb_id) in store["items"]
            item = self._get_or_create(store, kind, tmdb_id, status, meta)
            if status is not None:
                item["status"] = status
                if kind == "movie" and status == "watched" and not item["watches"]:
                    item["watches"].append(date.today().isoformat())
            if "rating" in body:
                try:
                    rating = int(body.get("rating") or 0)
                except (TypeError, ValueError):
                    raise MediaError("Voto non valido.")
                if not 0 <= rating <= 5:
                    raise MediaError("Voto non valido.")
                item["rating"] = rating
            if "notes" in body:
                item["notes"] = str(body.get("notes") or "").strip()[:NOTE_MAX]
            item["updated"] = _now()
            self._save(store)
            action = "media_update" if existed else "media_add"
            return action, item["meta"].get("title", ""), self._public(store)

    def delete_item(self, body):
        kind, tmdb_id = _clean_kind(str(body.get("type", ""))), _clean_id(body.get("id"))
        with self.lock:
            store = self._load()
            item = store["items"].pop(_key(kind, tmdb_id), None)
            if item is None:
                raise MediaError("Titolo non presente in libreria.")
            self._save(store)
            return item["meta"].get("title", ""), self._public(store)

    def mark_episodes(self, body):
        """Segna (o toglie) episodi visti: body = {id, episodes: [[stagione, episodio], ...], watched: bool, runtimes?}."""
        tmdb_id = _clean_id(body.get("id"))
        watched = bool(body.get("watched", True))
        marks = body.get("episodes")
        if not isinstance(marks, list) or not 1 <= len(marks) <= 2000:
            raise MediaError("Episodi non validi.")
        clean = []
        for m in marks:
            if not (isinstance(m, list) and len(m) == 2 and all(isinstance(x, int) and 0 <= x < 10000 for x in m)):
                raise MediaError("Episodi non validi.")
            clean.append(f"{m[0]}:{m[1]}")
        runtimes = body.get("runtimes") if isinstance(body.get("runtimes"), dict) else {}
        meta = self._meta_if_new("tv", tmdb_id)
        with self.lock:
            store = self._load()
            item = self._get_or_create(store, "tv", tmdb_id, "watching", meta)
            seen = item.setdefault("episodes", {})
            stamp = _now()
            for k in clean:
                if watched:
                    if k not in seen:
                        rt = runtimes.get(k)
                        seen[k] = {"at": stamp, "rt": rt if isinstance(rt, int) and 0 < rt < 1000 else item["meta"].get("runtime", 0)}
                else:
                    seen.pop(k, None)
            self._auto_status(item)
            item["updated"] = stamp
            self._save(store)
            label = f"{item['meta'].get('title', '')} · {len(clean)} episod{'io' if len(clean) == 1 else 'i'}"
            return ("media_episodes" if watched else "media_episodes_undo"), label, self._public(store)

    def movie_watch(self, body):
        """Aggiunge o toglie una visione di un film (data)."""
        tmdb_id = _clean_id(body.get("id"))
        try:
            day = date.fromisoformat(str(body.get("date", ""))[:10]).isoformat()
        except ValueError:
            raise MediaError("Data non valida.")
        remove = bool(body.get("remove"))
        meta = self._meta_if_new("movie", tmdb_id)
        with self.lock:
            store = self._load()
            item = self._get_or_create(store, "movie", tmdb_id, "watched", meta)
            if remove:
                if day in item["watches"]:
                    item["watches"].remove(day)
            else:
                if len(item["watches"]) >= 100:
                    raise MediaError("Troppe visioni per questo film.")
                item["watches"].append(day)
                item["watches"].sort()
                item["status"] = "watched"
            if not item["watches"] and item["status"] == "watched":
                item["status"] = "watchlist"
            item["updated"] = _now()
            self._save(store)
            return ("media_watch_undo" if remove else "media_watch"), item["meta"].get("title", ""), self._public(store)

    def _public(self, store):
        return {"items": list(store["items"].values()), "tmdb": self.tmdb.ok, "today": date.today().isoformat()}

    # -- uscite (pagina e calendario) --
    def _upcoming_for(self, item, lo, hi):
        """Episodi (serie seguite) o uscite (film da vedere) tra lo e hi (stringhe YYYY-MM-DD, hi esclusa).
        Usa solo dati già in cache: non blocca la pagina in attesa di TMDB."""
        meta = item.get("meta") or {}
        if item["type"] == "movie":
            rel = meta.get("release", "")
            if item["status"] == "watchlist" and lo <= rel < hi:
                return [{"type": "movie", "id": item["id"], "title": meta.get("title", ""), "date": rel,
                         "poster": meta.get("poster", ""), "label": "Uscita al cinema"}]
            return []
        if item["status"] not in ("watching", "watchlist", "paused"):
            return []
        out, seasons = [], set()
        nxt = meta.get("next_air") or {}
        if isinstance(nxt.get("s"), int):
            seasons.add(nxt["s"])
        for s in sorted(seasons):
            hit = self.tmdb.cached(f"/tv/{item['id']}/season/{s}")
            if hit is None:
                self._warm_season(item["id"], s)   # la prossima volta ci saranno tutti gli episodi della stagione
            episodes = hit.get("episodes", []) if hit else []
            if not episodes and nxt.get("s") == s:
                episodes = [{"episode_number": nxt.get("e"), "air_date": nxt.get("date"), "name": nxt.get("name", "")}]
            for ep in episodes:
                day = str(ep.get("air_date") or "")[:10]
                if day and lo <= day < hi:
                    out.append({"type": "tv", "id": item["id"], "title": meta.get("title", ""), "date": day,
                                "poster": meta.get("poster", ""), "s": s, "e": ep.get("episode_number"),
                                "name": ep.get("name", ""),
                                "seen": f"{s}:{ep.get('episode_number')}" in item.get("episodes", {})})
        return out

    def my_upcoming(self, days=90):
        with self.lock:
            store = self._load()
        self._refresh_stale(store)
        lo = date.today().isoformat()
        hi = (date.today() + timedelta(days=days)).isoformat()
        out = []
        for item in store["items"].values():
            out.extend(self._upcoming_for(item, lo, hi))
        out.sort(key=lambda u: (u["date"], u["title"]))
        return out

    def calendar_items(self, range_start, range_end):
        with self.lock:
            store = self._load()
        self._refresh_stale(store)
        lo, hi = range_start.isoformat(), range_end.isoformat()
        # Più episodi della stessa serie nello stesso giorno (uscita "tutta insieme"): un solo evento
        groups = {}
        for item in store["items"].values():
            for u in self._upcoming_for(item, lo, hi):
                groups.setdefault((u["type"], u["id"], u["date"]), []).append(u)
        items = []
        for (kind, tmdb_id, day), eps in groups.items():
            u = eps[0]
            if kind == "tv":
                eps.sort(key=lambda x: (x["s"], x["e"]))
                first, last = eps[0], eps[-1]
                label = f"S{first['s']}E{first['e']}" + (
                    "" if len(eps) == 1 else (f"–{last['e']}" if first["s"] == last["s"] else f" – S{last['s']}E{last['e']}"))
                title = f"{u['title']} · {label}"
                description = first.get("name", "") if len(eps) == 1 else f"{len(eps)} episodi"
            else:
                title, description = u["title"], u.get("label", "")
            items.append({
                "id": f"media|{kind}:{tmdb_id}|{day}",
                "uid": f"media-{kind}-{tmdb_id}",
                "title": title, "location": "", "description": description,
                "all_day": True, "start": day, "end": (date.fromisoformat(day) + timedelta(days=1)).isoformat(),
                "type": MEDIA_TYPE, "local": False, "recurring": False, "repeat": "", "source": "media",
                "holiday": False, "public_holiday": False, "series": None,
                "media": {"type": kind, "id": tmdb_id, "count": len(eps), "seen": all(e.get("seen") for e in eps)},
            })
        return items

    # -- locandine --
    def image(self, size, filename):
        """Percorso locale di una locandina (scaricata da TMDB la prima volta). None se non valida."""
        if size not in IMG_SIZES or not IMG_FILE_RE.match(filename):
            return None
        folder = os.path.join(self.img_dir, size)
        path = os.path.join(folder, filename)
        if os.path.isfile(path):
            return path
        try:
            req = urllib.request.Request(f"{IMG}/{size}/{filename}", headers={"Accept": "image/*"})
            with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
                if not res.headers.get("Content-Type", "").startswith("image/"):
                    return None
                body = res.read(IMG_MAX_BYTES + 1)
        except (urllib.error.URLError, TimeoutError, OSError, ValueError):
            return None
        if len(body) > IMG_MAX_BYTES:
            return None
        os.makedirs(folder, mode=0o700, exist_ok=True)
        tmp = f"{path}.{secrets.token_hex(4)}.tmp"
        with open(tmp, "wb") as f:
            f.write(body)
        os.replace(tmp, path)
        return path
