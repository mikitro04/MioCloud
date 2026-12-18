"""Calendario del cloud: legge i file .ics esportati (es. da Google Calendar) e gli eventi creati dal sito.

- I file .ics nella cartella ".calendar" non vengono mai modificati: per aggiornarli basta sostituirli
  con una nuova esportazione. Un evento importato modificato dal sito diventa un evento del sito
  (stesso uid) e l'originale viene nascosto; uno eliminato viene solo nascosto (anche nelle esportazioni
  successive). Le festività si possono rinominare (le date restano calcolate) o nascondere.
- Tipi, colori, tipo assegnato agli eventi importati, eventi del sito, eventi nascosti e modifiche
  alle festività stanno in ".calendar/data.json".
- Tutti gli orari vengono mostrati nel fuso orario locale (Europe/Rome).
"""

import json
import os
import re
import secrets
import threading
import unicodedata
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

LOCAL_TZ = ZoneInfo("Europe/Rome")
MAX_RANGE_DAYS = 800          # ampiezza massima di una richiesta di eventi
MAX_OCCURRENCES_SCAN = 20000  # rete di sicurezza per le regole di ripetizione

DEFAULT_TYPES = [
    {"id": "compleanni", "name": "Compleanni", "color": "#22c55e"},
    {"id": "generici", "name": "Eventi generici", "color": "#c4b5fd"},
    {"id": "universita", "name": "Università", "color": "#ef4444"},
    {"id": "festivita", "name": "Festività", "color": "#f59e0b"},
]
HOLIDAY_TYPE = "festivita"
FALLBACK_TYPE = "generici"

# Parole che fanno classificare un evento importato come universitario (si può sempre cambiare dal sito)
UNIVERSITY_WORDS = re.compile(
    r"\b(esam\w*|parzial\w*|appell\w*|lezion\w*|prova (scritta|orale)|seminari\w*|laborator\w*|"
    r"tesi|homework|ricevimento|universit\w*|unica|aula|tirocini\w*|corso)\b", re.IGNORECASE)

COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
REPEAT_RULES = {"": None, "daily": "FREQ=DAILY", "weekly": "FREQ=WEEKLY",
                "monthly": "FREQ=MONTHLY", "yearly": "FREQ=YEARLY"}
WEEKDAYS = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}
WEEKDAY_CODES = {v: k for k, v in WEEKDAYS.items()}
CUSTOM_REPEAT = "custom"   # regola importata che il modulo del sito non sa rappresentare: si tiene così com'è
MAX_REPEAT_COUNT = 1000


class CalendarError(ValueError):
    pass


# --- Lettura dei file .ics ---

def _unfold(text):
    lines = []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        elif raw:
            lines.append(raw)
    return lines


def _split_property(line):
    """'DTSTART;TZID=Europe/Rome:2024...' -> ('DTSTART', {'TZID': 'Europe/Rome'}, '2024...')"""
    in_quotes = False
    for i, c in enumerate(line):
        if c == '"':
            in_quotes = not in_quotes
        elif c == ":" and not in_quotes:
            head, value = line[:i], line[i + 1:]
            break
    else:
        return None
    parts = head.split(";")
    params = {}
    for p in parts[1:]:
        if "=" in p:
            k, v = p.split("=", 1)
            params[k.upper()] = v.strip('"')
    return parts[0].upper(), params, value


def _unescape(value):
    return re.sub(r"\\([\\;,nN])", lambda m: "\n" if m.group(1) in "nN" else m.group(1), value)


def _parse_dt(value, params):
    """Restituisce una date (evento di tutto il giorno) o un datetime locale senza fuso (Europe/Rome)."""
    value = value.strip()
    if params.get("VALUE") == "DATE" or re.fullmatch(r"\d{8}", value):
        return datetime.strptime(value[:8], "%Y%m%d").date()
    utc = value.endswith("Z")
    dt = datetime.strptime(value.rstrip("Z")[:15], "%Y%m%dT%H%M%S")
    if utc:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        try:
            dt = dt.replace(tzinfo=ZoneInfo(params["TZID"])) if "TZID" in params else dt.replace(tzinfo=LOCAL_TZ)
        except (ZoneInfoNotFoundError, ValueError):
            dt = dt.replace(tzinfo=LOCAL_TZ)
    return dt.astimezone(LOCAL_TZ).replace(tzinfo=None)


def _parse_rrule(value):
    rule = {}
    for part in value.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            rule[k.upper()] = v
    return rule


def parse_ics(text, source):
    events = []
    current = None
    depth = 0  # componenti annidati dentro VEVENT (es. VALARM) da ignorare
    for line in _unfold(text):
        upper = line.upper()
        if upper == "BEGIN:VEVENT":
            current, depth = {"source": source, "exdates": set()}, 0
            continue
        if current is None:
            continue
        if upper.startswith("BEGIN:"):
            depth += 1
            continue
        if upper.startswith("END:"):
            if upper == "END:VEVENT" and depth == 0:
                if "start" in current and current.get("uid"):
                    events.append(current)
                current = None
            else:
                depth = max(0, depth - 1)
            continue
        if depth:
            continue
        prop = _split_property(line)
        if not prop:
            continue
        name, params, value = prop
        try:
            if name == "UID":
                current["uid"] = value.strip()
            elif name == "SUMMARY":
                current["title"] = _unescape(value).strip()
            elif name == "LOCATION":
                current["location"] = _unescape(value).strip()
            elif name == "DESCRIPTION":
                current["description"] = _unescape(value).strip()
            elif name == "STATUS":
                current["status"] = value.strip().upper()
            elif name == "DTSTART":
                current["start"] = _parse_dt(value, params)
            elif name == "DTEND":
                current["end"] = _parse_dt(value, params)
            elif name == "RRULE":
                current["rrule"] = _parse_rrule(value)
            elif name == "EXDATE":
                for v in value.split(","):
                    current["exdates"].add(_parse_dt(v, params))
            elif name == "RECURRENCE-ID":
                current["recurrence_id"] = _parse_dt(value, params)
        except ValueError:
            continue  # data scritta male: si ignora solo quella proprietà
    return events


# --- Ripetizioni (sottoinsieme di RRULE usato da Google Calendar) ---

def _add_months(d, months):
    """Stesso giorno 'months' mesi dopo, oppure None se il giorno non esiste (es. 31 o 29 febbraio)."""
    total = d.month - 1 + months
    year, month = d.year + total // 12, total % 12 + 1
    try:
        return d.replace(year=year, month=month)
    except ValueError:
        return None


def _occurrence_starts(ev, until_limit):
    """Genera gli inizi delle occorrenze in ordine, fino a until_limit (date o datetime, escluso)."""
    start = ev["start"]
    rule = ev.get("rrule")
    if not rule:
        yield start
        return

    freq = rule.get("FREQ", "").upper()
    interval = max(1, int(rule.get("INTERVAL", "1") or 1))
    count = int(rule["COUNT"]) if rule.get("COUNT", "").isdigit() else None
    until = None
    if rule.get("UNTIL"):
        try:
            until = _parse_dt(rule["UNTIL"], {})
        except ValueError:
            until = None
    if until is not None:
        # Confronto omogeneo: per gli eventi di tutto il giorno conta solo la data
        if isinstance(start, datetime) and not isinstance(until, datetime):
            until = datetime.combine(until, time(23, 59, 59))
        elif not isinstance(start, datetime) and isinstance(until, datetime):
            until = until.date()

    byday = [WEEKDAYS[d[-2:]] for d in rule.get("BYDAY", "").split(",") if d[-2:] in WEEKDAYS and not d[:-2]]

    def candidates():
        if freq == "DAILY":
            k = 0
            while True:
                yield start + timedelta(days=k * interval)
                k += 1
        elif freq == "WEEKLY":
            days = sorted(set(byday)) or [start.weekday()]
            week0 = start - timedelta(days=start.weekday())
            k = 0
            while True:
                week = week0 + timedelta(weeks=k * interval)
                for wd in days:
                    occ = week + timedelta(days=wd)
                    if occ >= start:
                        yield occ
                k += 1
        elif freq == "MONTHLY":
            k = 0
            while True:
                occ = _add_months(start, k * interval)
                if occ is not None:
                    yield occ
                k += 1
        elif freq == "YEARLY":
            k = 0
            while True:
                occ = _add_months(start, 12 * k * interval)
                if occ is not None:
                    yield occ
                k += 1
        else:
            yield start

    produced = 0
    for scanned, occ in enumerate(candidates()):
        if scanned > MAX_OCCURRENCES_SCAN or occ >= until_limit:
            return
        if until is not None and occ > until:
            return
        if count is not None and produced >= count:
            return
        produced += 1
        yield occ


def _simple_repeat(rule, start):
    """Traduce una RRULE nelle opzioni del modulo del sito: (ripetizione, numero di volte, fino al giorno).
    Se la regola ha altro (es. più giorni della settimana o un intervallo), restituisce CUSTOM_REPEAT."""
    if not rule:
        return "", None, None
    freq = rule.get("FREQ", "").upper()
    key = {"DAILY": "daily", "WEEKLY": "weekly", "MONTHLY": "monthly", "YEARLY": "yearly"}.get(freq)
    day = start.date() if isinstance(start, datetime) else start
    allowed = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST"}
    if freq == "WEEKLY":
        allowed.add("BYDAY")
    if freq in ("MONTHLY", "YEARLY"):
        allowed.add("BYMONTHDAY")
    if freq == "YEARLY":
        allowed.add("BYMONTH")
    simple = (
        key and set(rule) <= allowed and rule.get("INTERVAL", "1") in ("", "1")
        and rule.get("BYDAY", WEEKDAY_CODES[day.weekday()]) == WEEKDAY_CODES[day.weekday()]
        and rule.get("BYMONTHDAY", str(day.day)) == str(day.day)
        and rule.get("BYMONTH", str(day.month)) == str(day.month)
        and not (rule.get("COUNT") and rule.get("UNTIL"))
        and (not rule.get("COUNT") or rule["COUNT"].isdigit())
    )
    if not simple:
        return CUSTOM_REPEAT, None, None
    until = None
    if rule.get("UNTIL"):
        try:
            u = _parse_dt(rule["UNTIL"], {})
        except ValueError:
            return CUSTOM_REPEAT, None, None
        until = (u.date() if isinstance(u, datetime) else u).isoformat()
    return key, int(rule["COUNT"]) if rule.get("COUNT") else None, until


def _event_duration(ev):
    start, end = ev["start"], ev.get("end")
    if end is None or type(end) is not type(start) or end < start:
        return timedelta(days=1) if not isinstance(start, datetime) else timedelta(0)
    return end - start


def _iso(v):
    return v.strftime("%Y-%m-%dT%H:%M") if isinstance(v, datetime) else v.isoformat()


# --- Festività italiane (calcolate per qualsiasi anno, niente da aggiornare a mano) ---

def easter_sunday(year):
    """Domenica di Pasqua (calendario gregoriano, algoritmo 'anonimo' di Meeus/Jones/Butcher)."""
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = (h + l - 7 * m + 114) % 31 + 1
    return date(year, month, day)


def _nth_weekday(year, month, weekday, n):
    """n-esimo giorno della settimana del mese (n=-1: l'ultimo). weekday: 0 = lunedì."""
    if n > 0:
        first = date(year, month, 1)
        return first + timedelta(days=(weekday - first.weekday()) % 7 + 7 * (n - 1))
    last = date(year, month + 1, 1) - timedelta(days=1) if month < 12 else date(year, 12, 31)
    return last - timedelta(days=(last.weekday() - weekday) % 7)


def italian_holidays(year):
    """[(slug, data, titolo, giorno festivo?)] per l'anno indicato."""
    easter = easter_sunday(year)
    days = [
        # Giorni festivi nazionali (scuole e uffici chiusi)
        ("capodanno", date(year, 1, 1), "Capodanno", True),
        ("epifania", date(year, 1, 6), "Epifania", True),
        ("pasqua", easter, "Pasqua", True),
        ("pasquetta", easter + timedelta(days=1), "Lunedì dell'Angelo (Pasquetta)", True),
        ("liberazione", date(year, 4, 25), "Festa della Liberazione", True),
        ("lavoratori", date(year, 5, 1), "Festa dei Lavoratori", True),
        ("repubblica", date(year, 6, 2), "Festa della Repubblica", True),
        ("ferragosto", date(year, 8, 15), "Ferragosto", True),
        ("ognissanti", date(year, 11, 1), "Ognissanti", True),
        ("immacolata", date(year, 12, 8), "Immacolata Concezione", True),
        ("natale", date(year, 12, 25), "Natale", True),
        ("santo-stefano", date(year, 12, 26), "Santo Stefano", True),
        # Ricorrenze (giorni lavorativi)
        ("san-valentino", date(year, 2, 14), "San Valentino", False),
        ("giovedi-grasso", easter - timedelta(days=52), "Giovedì grasso", False),
        ("martedi-grasso", easter - timedelta(days=47), "Martedì grasso (Carnevale)", False),
        ("ceneri", easter - timedelta(days=46), "Mercoledì delle Ceneri", False),
        ("festa-donna", date(year, 3, 8), "Festa della Donna", False),
        ("festa-papa", date(year, 3, 19), "Festa del Papà", False),
        ("ora-legale", _nth_weekday(year, 3, 6, -1), "Inizia l'ora legale (+1 ora)", False),
        ("palme", easter - timedelta(days=7), "Domenica delle Palme", False),
        ("venerdi-santo", easter - timedelta(days=2), "Venerdì Santo", False),
        ("festa-mamma", _nth_weekday(year, 5, 6, 2), "Festa della Mamma", False),
        ("festa-nonni", date(year, 10, 2), "Festa dei Nonni", False),
        ("ora-solare", _nth_weekday(year, 10, 6, -1), "Torna l'ora solare (−1 ora)", False),
        ("halloween", date(year, 10, 31), "Halloween", False),
        ("defunti", date(year, 11, 2), "Commemorazione dei defunti", False),
        ("vigilia-natale", date(year, 12, 24), "Vigilia di Natale", False),
        ("san-silvestro", date(year, 12, 31), "San Silvestro", False),
    ]
    # San Francesco d'Assisi, patrono d'Italia: di nuovo festa nazionale dal 2026
    days.append(("san-francesco", date(year, 10, 4), "San Francesco d'Assisi, patrono d'Italia", year >= 2026))
    return days


HOLIDAY_SLUGS = {slug for slug, *_ in italian_holidays(2026)}


def holiday_uid(slug):
    return f"festa-{slug}@miocloud"


# --- Archivio ---

class CalendarStore:
    def __init__(self, directory):
        self.dir = directory
        self.data_file = os.path.join(directory, "data.json")
        self.lock = threading.Lock()
        self._ics_cache = {}   # nome file -> (mtime, eventi)
        os.makedirs(directory, exist_ok=True)

    # -- dati locali --
    def _load_data(self):
        try:
            with open(self.data_file, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        data.setdefault("types", [dict(t) for t in DEFAULT_TYPES])
        data.setdefault("assign", {})
        data.setdefault("events", [])
        data.setdefault("hidden", [])         # uid di eventi importati e festività eliminati o sostituiti dal sito
        data.setdefault("holiday_edits", {})  # uid festività -> {"title", "location", "description"}
        # Archivi creati prima delle festività: il tipo "Festività" viene aggiunto una volta sola
        # (se poi lo si elimina, resta eliminato e le festività usano un altro tipo)
        if not data.get("holiday_type_added"):
            if not any(t["id"] == HOLIDAY_TYPE for t in data["types"]):
                data["types"].append(dict(DEFAULT_TYPES[-1]))
            data["holiday_type_added"] = True
            data["_dirty"] = True
        return data

    def _save_data(self, data):
        data.pop("_dirty", None)
        # File temporaneo con nome casuale, creato già leggibile solo dal proprietario (0600),
        # poi sostituito in un colpo solo: nessun istante in cui i dati sono leggibili da altri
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

    # -- file .ics --
    def _imported_events(self):
        events = []
        try:
            names = sorted(n for n in os.listdir(self.dir) if n.lower().endswith(".ics"))
        except OSError:
            names = []
        for name in names:
            path = os.path.join(self.dir, name)
            try:
                mtime = os.stat(path).st_mtime_ns
                cached = self._ics_cache.get(name)
                if not cached or cached[0] != mtime:
                    with open(path, "r", encoding="utf-8", errors="replace") as f:
                        cached = (mtime, parse_ics(f.read(), os.path.splitext(name)[0]))
                    self._ics_cache[name] = cached
                events.extend(cached[1])
            except OSError:
                continue
        return events

    @staticmethod
    def _default_type(ev):
        source = ev.get("source", "").lower()
        if "compleann" in source or "birthday" in source:
            return "compleanni"
        text = f"{ev.get('title', '')} {ev.get('location', '')}"
        return "universita" if UNIVERSITY_WORDS.search(text) else FALLBACK_TYPE

    # -- richiesta eventi --
    def _prepare(self):
        """Eventi importati + eventi del sito, pronti da espandere, e funzione che ne risolve il tipo."""
        with self.lock:
            data = self._load_data()
            if data.get("_dirty"):
                try:
                    self._save_data(data)
                except OSError:
                    data.pop("_dirty", None)
            imported = self._imported_events()

        type_ids = {t["id"] for t in data["types"]}
        first_type = data["types"][0]["id"] if data["types"] else FALLBACK_TYPE

        def type_for(ev):
            if ev.get("local"):
                wanted, fallback = ev.get("type"), FALLBACK_TYPE
            elif ev.get("holiday"):
                wanted, fallback = data["assign"].get(ev["uid"]), HOLIDAY_TYPE
            else:
                wanted, fallback = data["assign"].get(ev["uid"]), self._default_type(ev)
            for t in (wanted, fallback, FALLBACK_TYPE):
                if t in type_ids:
                    return t
            return first_type

        local = []
        for e in data["events"]:
            try:
                ev = {
                    "uid": e["uid"], "title": e.get("title", ""), "location": e.get("location", ""),
                    "description": e.get("description", ""), "local": True, "type": e.get("type"),
                    "start": _parse_local(e["start"]), "end": _parse_local(e["end"]),
                    "exdates": {_parse_local(x) for x in e.get("exdates", [])},
                    "repeat": e.get("repeat", ""),
                }
            except (KeyError, ValueError):
                continue
            rrule = self._local_rrule(e)
            if rrule:
                ev["rrule"] = rrule
            local.append(ev)

        # Eventi importati eliminati o sostituiti da un evento del sito
        hidden = set(data["hidden"])
        imported = [e for e in imported if e["uid"] not in hidden]
        # Occorrenze modificate o annullate singolarmente (RECURRENCE-ID): tolte dalla serie
        overridden = {(e["uid"], e["recurrence_id"]) for e in imported if "recurrence_id" in e}
        events = [ev for ev in imported + local if ev.get("status") != "CANCELLED"]
        return data, events, overridden, type_for

    @staticmethod
    def _local_rrule(e):
        """Regola di ripetizione di un evento del sito (con l'eventuale fine: numero di volte o giorno)."""
        repeat = e.get("repeat", "")
        if repeat == CUSTOM_REPEAT:
            return dict(e["rrule"]) if isinstance(e.get("rrule"), dict) else None
        if not REPEAT_RULES.get(repeat):
            return None
        rule = _parse_rrule(REPEAT_RULES[repeat])
        if e.get("count"):
            rule["COUNT"] = str(e["count"])
        elif e.get("until"):
            rule["UNTIL"] = str(e["until"]).replace("-", "")
        return rule

    @staticmethod
    def _holiday_events(data, first_year, last_year):
        hidden, edits = set(data["hidden"]), data["holiday_edits"]
        events = []
        for year in range(first_year, last_year + 1):
            for slug, day, title, public in italian_holidays(year):
                uid = holiday_uid(slug)
                if uid in hidden:
                    continue
                edit = edits.get(uid, {})
                events.append({
                    "uid": uid, "title": edit.get("title") or title, "start": day, "end": day + timedelta(days=1),
                    "location": edit.get("location", ""), "description": edit.get("description", ""),
                    "exdates": set(), "holiday": True, "public_holiday": public, "source": "festività",
                })
        return events

    @staticmethod
    def _skipped(ev, occ, overridden):
        return occ in ev["exdates"] or ("recurrence_id" not in ev and (ev["uid"], occ) in overridden)

    @staticmethod
    def _occurrence(ev, occ, type_id):
        all_day = not isinstance(ev["start"], datetime)
        if ev.get("local"):
            repeat = ev.get("repeat", "")
            _, count, until = _simple_repeat(ev.get("rrule"), ev["start"]) if repeat != CUSTOM_REPEAT else ("", None, None)
        elif ev.get("holiday"):
            repeat, count, until = "", None, None
        else:
            repeat, count, until = _simple_repeat(ev.get("rrule"), ev["start"])
        return {
            "id": f"{ev['uid']}|{_iso(occ)}",
            "uid": ev["uid"],
            "title": ev.get("title") or "(senza titolo)",
            "location": ev.get("location", ""),
            "description": ev.get("description", "")[:2000],
            "all_day": all_day,
            "start": _iso(occ),
            "end": _iso(occ + _event_duration(ev)),
            "type": type_id,
            "local": bool(ev.get("local")),
            "recurring": bool(ev.get("rrule")),
            "repeat": repeat,
            "repeat_count": count,
            "repeat_until": until,
            "source": "sito" if ev.get("local") else ev.get("source", ""),
            "holiday": bool(ev.get("holiday")),
            "public_holiday": bool(ev.get("public_holiday")),
            # Date originali della serie: servono per modificare un evento che si ripete
            "series": None if ev.get("holiday") else {
                "start": _iso(ev["start"]), "end": _iso(ev["start"] + _event_duration(ev))},
        }

    @staticmethod
    def _bounds(ev, day_lo, day_hi):
        if isinstance(ev["start"], datetime):
            return datetime.combine(day_lo, time()), datetime.combine(day_hi, time())
        return day_lo, day_hi

    # -- richiesta eventi --
    def list_events(self, range_start, range_end):
        if range_end <= range_start or (range_end - range_start).days > MAX_RANGE_DAYS:
            raise CalendarError("Intervallo non valido")
        data, events, overridden, type_for = self._prepare()
        events = events + self._holiday_events(data, range_start.year, range_end.year)

        out = []
        for ev in events:
            lo, hi = self._bounds(ev, range_start, range_end)
            duration = _event_duration(ev)
            # Gli eventi con orario senza durata contano comunque per un minuto
            min_len = timedelta(minutes=1) if isinstance(ev["start"], datetime) and not duration else timedelta(0)
            for occ in _occurrence_starts(ev, hi):
                if occ >= hi:
                    break
                if occ + duration + min_len <= lo or self._skipped(ev, occ, overridden):
                    continue
                out.append(self._occurrence(ev, occ, type_for(ev)))
        out.sort(key=lambda e: (e["start"][:10], not e["all_day"], e["start"], e["title"].lower()))
        return {"types": data["types"], "events": out}

    def search(self, query, today, limit=60):
        """Eventi il cui titolo contiene 'query' (senza badare a maiuscole e accenti).
        Per ogni evento: la prossima occorrenza da oggi in poi, altrimenti l'ultima passata."""
        q = _normalize(query)
        if not q:
            return {"results": []}
        data, events, overridden, type_for = self._prepare()
        horizon = today + timedelta(days=366 * 5)
        events = events + self._holiday_events(data, today.year - 1, today.year + 1)

        upcoming, past = [], []
        for ev in events:
            if q not in _normalize(ev.get("title", "")):
                continue
            lo, hi = self._bounds(ev, today, horizon)
            last_past = next_occ = None
            for occ in _occurrence_starts(ev, hi):
                if occ >= hi:
                    break
                if self._skipped(ev, occ, overridden):
                    continue
                if occ + _event_duration(ev) > lo or occ >= lo:
                    next_occ = occ
                    break
                last_past = occ
            if next_occ is not None:
                upcoming.append(self._occurrence(ev, next_occ, type_for(ev)))
            elif last_past is not None:
                past.append(self._occurrence(ev, last_past, type_for(ev)))

        # Festività: un evento per anno con lo stesso uid, si tiene solo il più vicino
        upcoming.sort(key=lambda e: e["start"])
        seen = set()
        upcoming = [e for e in upcoming if not (e["uid"] in seen or seen.add(e["uid"]))]
        past = [e for e in past if e["uid"] not in seen]
        past.sort(key=lambda e: e["start"], reverse=True)
        past = [e for e in past if not (e["uid"] in seen or seen.add(e["uid"]))]
        for e in upcoming:
            e["when"] = "upcoming"
        for e in past:
            e["when"] = "past"
        return {"results": (upcoming + past)[:limit]}

    # -- modifiche --
    def save_types(self, types):
        if not isinstance(types, list) or not 1 <= len(types) <= 30:
            raise CalendarError("Serve almeno un tipo (massimo 30).")
        clean, seen = [], set()
        for t in types:
            name = str(t.get("name", "")).strip()[:40]
            color = str(t.get("color", ""))
            tid = str(t.get("id", "")).strip() or "t" + secrets.token_hex(4)
            if not name or not COLOR_RE.match(color) or not re.fullmatch(r"[a-z0-9_-]{1,40}", tid) or tid in seen:
                raise CalendarError(f"Tipo non valido: {name or '(senza nome)'}")
            seen.add(tid)
            clean.append({"id": tid, "name": name, "color": color.lower()})
        with self.lock:
            data = self._load_data()
            data["types"] = clean
            self._save_data(data)
        return clean

    def _imported_by_uid(self, uid):
        """(evento principale, occorrenze modificate singolarmente) di un evento importato con questo uid."""
        master, instances = None, []
        for e in self._imported_events():
            if e["uid"] != uid:
                continue
            if "recurrence_id" in e:
                instances.append(e)
            elif master is None:
                master = e
        return master, instances

    @staticmethod
    def _imported_to_record(e, type_id):
        """Copia di un evento importato come evento del sito (le date restano quelle del file)."""
        start = e["start"]
        return {
            "uid": e["uid"], "title": e.get("title", "") or "(senza titolo)", "type": type_id,
            "start": _iso(start), "end": _iso(start + _event_duration(e)),
            "location": e.get("location", ""), "description": e.get("description", ""), "repeat": "",
        }

    def save_event(self, body):
        """Crea o modifica un evento (del sito, importato o festività). Restituisce (azione, titolo)."""
        uid = str(body.get("uid", "")).strip()
        type_id = str(body.get("type", ""))
        title = str(body.get("title", "")).strip()[:200]
        location = str(body.get("location", "")).strip()[:300]
        description = str(body.get("description", "")).strip()[:4000]
        if not title:
            raise CalendarError("Il titolo è obbligatorio.")
        with self.lock:
            data = self._load_data()
            if type_id not in {t["id"] for t in data["types"]}:
                raise CalendarError("Tipo di evento non valido.")
            local = next((e for e in data["events"] if e["uid"] == uid), None) if uid else None

            # Festività: le date restano calcolate, si cambiano solo titolo, tipo, luogo e descrizione
            if uid and local is None and uid in {holiday_uid(slug) for slug in HOLIDAY_SLUGS}:
                data["holiday_edits"][uid] = {"title": title, "location": location, "description": description}
                data["assign"][uid] = type_id
                self._save_data(data)
                return "calendar_event_update", title

            # Evento importato: diventa un evento del sito con lo stesso uid, l'originale viene nascosto
            converted = None
            if uid and local is None:
                master, instances = self._imported_by_uid(uid)
                if master is None or uid in data["hidden"]:
                    raise CalendarError("Evento non trovato.")
                converted = {
                    "rrule": master.get("rrule"),
                    "exdates": {_iso(x) for x in master["exdates"]} | {_iso(i["recurrence_id"]) for i in instances},
                    # Le occorrenze modificate singolarmente nel file diventano eventi a sé
                    "instances": [
                        dict(self._imported_to_record(i, type_id), uid=f"mc-{secrets.token_hex(8)}@miocloud")
                        for i in instances if i.get("status") != "CANCELLED"
                    ],
                }

            all_day = bool(body.get("all_day"))
            try:
                if all_day:
                    start = date.fromisoformat(str(body.get("start", ""))[:10])
                    last = date.fromisoformat(str(body.get("end", ""))[:10] or start.isoformat())
                    end = last + timedelta(days=1)  # nel file la fine è esclusa
                else:
                    start = datetime.fromisoformat(str(body.get("start", ""))[:16])
                    end = datetime.fromisoformat(str(body.get("end", ""))[:16])
            except ValueError:
                raise CalendarError("Data o ora non valida.")
            if end < start or (all_day and end <= start):
                raise CalendarError("La fine deve essere dopo l'inizio.")

            repeat = str(body.get("repeat", ""))
            old_rrule = converted["rrule"] if converted else (local or {}).get("rrule")
            if repeat not in REPEAT_RULES and not (repeat == CUSTOM_REPEAT and isinstance(old_rrule, dict)):
                raise CalendarError("Ripetizione non valida.")

            record = {
                "uid": uid or f"mc-{secrets.token_hex(8)}@miocloud",
                "title": title,
                "start": _iso(start), "end": _iso(end),
                "type": type_id,
                "location": location,
                "description": description,
                "repeat": repeat,
            }
            if repeat == CUSTOM_REPEAT:
                record["rrule"] = old_rrule
            elif repeat:
                # Fine della ripetizione: dopo un certo numero di volte oppure in un certo giorno (incluso)
                end_mode = str(body.get("repeat_end", ""))
                if end_mode == "count":
                    try:
                        count = int(body.get("repeat_count"))
                    except (TypeError, ValueError):
                        raise CalendarError("Numero di ripetizioni non valido.")
                    if not 1 <= count <= MAX_REPEAT_COUNT:
                        raise CalendarError(f"Le ripetizioni vanno da 1 a {MAX_REPEAT_COUNT}.")
                    record["count"] = count
                elif end_mode == "until":
                    try:
                        until = date.fromisoformat(str(body.get("repeat_until", ""))[:10])
                    except ValueError:
                        raise CalendarError("Data di fine ripetizione non valida.")
                    first_day = start.date() if isinstance(start, datetime) else start
                    if until < first_day:
                        raise CalendarError("La ripetizione deve finire dopo l'inizio dell'evento.")
                    record["until"] = until.isoformat()
                elif end_mode:
                    raise CalendarError("Fine della ripetizione non valida.")
            if repeat:
                # Occorrenze annullate (anche quelle del file importato) restano annullate
                exdates = converted["exdates"] if converted else set((local or {}).get("exdates", []))
                if exdates:
                    record["exdates"] = sorted(exdates)

            if converted:
                data["hidden"].append(uid)
                data["assign"].pop(uid, None)
                data["events"].append(record)
                data["events"].extend(converted["instances"])
                action = "calendar_event_update"
            elif local is None:
                data["events"].append(record)
                action = "calendar_event_create"
            else:
                local.clear()
                local.update(record)
                action = "calendar_event_update"
            self._save_data(data)
            return action, title

    def delete_event(self, uid):
        """Elimina un evento del sito; un evento importato o una festività vengono nascosti."""
        with self.lock:
            data = self._load_data()
            ev = next((e for e in data["events"] if e["uid"] == uid), None)
            if ev is not None:
                data["events"].remove(ev)
                self._save_data(data)
                return ev.get("title", "")
            if uid in data["hidden"]:
                raise CalendarError("Evento non trovato.")
            if uid in {holiday_uid(slug) for slug in HOLIDAY_SLUGS}:
                title = data["holiday_edits"].get(uid, {}).get("title") or next(
                    t for slug, _, t, _ in italian_holidays(date.today().year) if holiday_uid(slug) == uid)
            else:
                master, _ = self._imported_by_uid(uid)
                if master is None:
                    raise CalendarError("Evento non trovato.")
                title = master.get("title", "")
            data["hidden"].append(uid)
            self._save_data(data)
            return title


def _normalize(text):
    """Minuscolo e senza accenti, per la ricerca ("università" = "universita")."""
    decomposed = unicodedata.normalize("NFKD", str(text).casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).strip()


def _parse_local(value):
    value = str(value)
    return datetime.fromisoformat(value[:16]) if "T" in value else date.fromisoformat(value[:10])
