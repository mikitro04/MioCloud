"""Liste di cose da fare (TODO) del cloud.

- Più liste (es. "ToDoList", "Carrello", "Uni"), ognuna con nome e colore.
- Ogni attività può avere descrizione, scadenza (giorno, con ora facoltativa), stella (preferiti)
  e sotto-attività annidate (1 → 1.1 → 1.1.1 ...), fino a MAX_DEPTH livelli.
- Le attività con scadenza compaiono anche nel calendario.
- Tutto sta in ".todo/data.json" (cartella nascosta, non scaricabile dal sito).
"""

import json
import os
import re
import secrets
import threading
import unicodedata
from datetime import date, datetime, timedelta

MAX_DEPTH = 5            # livelli di sotto-attività (1, 1.1, 1.1.1, 1.1.1.1, 1.1.1.1.1)
MAX_LISTS = 50
MAX_TASKS = 5000
TITLE_MAX = 300
DESCRIPTION_MAX = 4000

DEFAULT_LISTS = [
    {"id": "todolist", "name": "ToDoList", "color": "#8b5cf6"},
    {"id": "carrello", "name": "Carrello", "color": "#22c55e"},
    {"id": "uni", "name": "Uni", "color": "#ef4444"},
]

COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
ID_RE = re.compile(r"^[a-z0-9_-]{1,40}$")
DUE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$")

TODO_TYPE = "__todo"     # "tipo" con cui le attività compaiono nel calendario


class TodoError(ValueError):
    pass


def _normalize(text):
    decomposed = unicodedata.normalize("NFKD", str(text).casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).strip()


def _clean_due(value):
    """'' oppure 'YYYY-MM-DD' oppure 'YYYY-MM-DDTHH:MM' (data valida)."""
    value = str(value or "").strip()[:16]
    if not value:
        return ""
    if not DUE_RE.match(value):
        raise TodoError("Scadenza non valida.")
    try:
        (datetime.fromisoformat(value) if "T" in value else date.fromisoformat(value))
    except ValueError:
        raise TodoError("Scadenza non valida.")
    return value


class TodoStore:
    def __init__(self, directory):
        self.dir = directory
        self.data_file = os.path.join(directory, "data.json")
        self.lock = threading.Lock()
        os.makedirs(directory, mode=0o700, exist_ok=True)

    # -- archivio --
    def _load(self):
        try:
            with open(self.data_file, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        if not isinstance(data.get("lists"), list) or not data["lists"]:
            data["lists"] = [dict(l) for l in DEFAULT_LISTS]
        if not isinstance(data.get("tasks"), list):
            data["tasks"] = []
        data.setdefault("seq", 0)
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

    @staticmethod
    def _public(data):
        return {"lists": data["lists"], "tasks": data["tasks"]}

    def snapshot(self):
        with self.lock:
            return self._public(self._load())

    # -- aiuti sull'albero --
    @staticmethod
    def _index(data):
        return {t["id"]: t for t in data["tasks"]}

    @staticmethod
    def _children_map(data):
        children = {}
        for t in data["tasks"]:
            children.setdefault(t.get("parent"), []).append(t)
        return children

    def _subtree(self, data, task_id):
        """Id dell'attività e di tutte le sue sotto-attività."""
        children = self._children_map(data)
        out, stack = [], [task_id]
        while stack:
            tid = stack.pop()
            out.append(tid)
            stack.extend(c["id"] for c in children.get(tid, []))
        return out

    @staticmethod
    def _depth(index, task):
        depth, seen = 1, set()
        while task.get("parent") and task["parent"] in index and task["id"] not in seen:
            seen.add(task["id"])
            task = index[task["parent"]]
            depth += 1
        return depth

    def _subtree_height(self, data, task_id):
        children = self._children_map(data)

        def height(tid):
            return 1 + max((height(c["id"]) for c in children.get(tid, [])), default=0)
        return height(task_id)

    # -- liste --
    def save_list(self, body):
        name = str(body.get("name", "")).strip()[:60]
        color = str(body.get("color", "")).lower()
        list_id = str(body.get("id", "")).strip()
        if not name:
            raise TodoError("La lista deve avere un nome.")
        if not COLOR_RE.match(color):
            raise TodoError("Colore non valido.")
        with self.lock:
            data = self._load()
            existing = next((l for l in data["lists"] if l["id"] == list_id), None) if list_id else None
            if list_id and existing is None:
                raise TodoError("Lista non trovata.")
            if existing:
                existing.update(name=name, color=color)
                action = "todo_list_update"
            else:
                if len(data["lists"]) >= MAX_LISTS:
                    raise TodoError(f"Massimo {MAX_LISTS} liste.")
                data["lists"].append({"id": "l" + secrets.token_hex(5), "name": name, "color": color})
                action = "todo_list_create"
            self._save(data)
            return action, name, self._public(data)

    def delete_list(self, list_id):
        with self.lock:
            data = self._load()
            lst = next((l for l in data["lists"] if l["id"] == list_id), None)
            if lst is None:
                raise TodoError("Lista non trovata.")
            if len(data["lists"]) <= 1:
                raise TodoError("Deve restare almeno una lista.")
            data["lists"].remove(lst)
            data["tasks"] = [t for t in data["tasks"] if t["list"] != list_id]
            self._save(data)
            return lst["name"], self._public(data)

    # -- attività --
    def save_task(self, body):
        """Crea un'attività (senza 'id') o ne modifica solo i campi presenti in 'body'."""
        task_id = str(body.get("id", "")).strip()
        with self.lock:
            data = self._load()
            index = self._index(data)
            list_ids = {l["id"] for l in data["lists"]}

            if task_id:
                task = index.get(task_id)
                if task is None:
                    raise TodoError("Attività non trovata.")
                action = "todo_task_update"
            else:
                if len(data["tasks"]) >= MAX_TASKS:
                    raise TodoError(f"Massimo {MAX_TASKS} attività.")
                data["seq"] += 1
                task = {
                    "id": "t" + secrets.token_hex(6), "list": "", "parent": None, "title": "",
                    "description": "", "due": "", "starred": False, "done": False, "done_at": "",
                    "created": datetime.now().isoformat(timespec="seconds"), "order": data["seq"],
                }
                action = "todo_task_create"

            if "title" in body or not task_id:
                title = str(body.get("title", "")).strip()[:TITLE_MAX]
                if not title:
                    raise TodoError("Il titolo è obbligatorio.")
                task["title"] = title
            if "description" in body:
                task["description"] = str(body.get("description") or "").strip()[:DESCRIPTION_MAX]
            if "due" in body:
                task["due"] = _clean_due(body.get("due"))
            if "starred" in body:
                task["starred"] = bool(body.get("starred"))

            # Posizione: lista e attività "madre"
            if "parent" in body or not task_id:
                parent_id = body.get("parent") or None
                if parent_id is not None:
                    parent = index.get(str(parent_id))
                    if parent is None:
                        raise TodoError("Attività principale non trovata.")
                    if task_id and parent["id"] in self._subtree(data, task_id):
                        raise TodoError("Un'attività non può stare dentro sé stessa.")
                    task["parent"] = parent["id"]
                    task["list"] = parent["list"]
                else:
                    task["parent"] = None
            if task["parent"] is None and ("list" in body or not task_id):
                list_id = str(body.get("list", ""))
                if list_id not in list_ids:
                    raise TodoError("Lista non valida.")
                task["list"] = list_id

            if not task_id:
                data["tasks"].append(task)
                index[task["id"]] = task
            height = self._subtree_height(data, task["id"]) if task_id else 1
            if self._depth(index, task) + height - 1 > MAX_DEPTH:
                raise TodoError(f"Massimo {MAX_DEPTH} livelli di sotto-attività.")

            # Le sotto-attività seguono la lista della madre
            for tid in self._subtree(data, task["id"]):
                index[tid]["list"] = task["list"]

            if "done" in body:
                self._set_done(data, index, task, bool(body.get("done")))
                if task_id and set(body) <= {"id", "done"}:
                    action = "todo_task_done" if task["done"] else "todo_task_reopen"

            self._save(data)
            return action, task["title"], task["id"], self._public(data)

    def _set_done(self, data, index, task, done):
        stamp = datetime.now().isoformat(timespec="seconds") if done else ""
        if done:
            # Completare un'attività completa anche tutte le sue sotto-attività
            for tid in self._subtree(data, task["id"]):
                t = index[tid]
                if not t["done"]:
                    t["done"], t["done_at"] = True, stamp
        else:
            # Riaprire una sotto-attività riapre anche le attività che la contengono
            t, seen = task, set()
            while t and t["id"] not in seen:
                seen.add(t["id"])
                t["done"], t["done_at"] = False, ""
                t = index.get(t.get("parent"))

    def delete_task(self, task_id):
        with self.lock:
            data = self._load()
            index = self._index(data)
            task = index.get(task_id)
            if task is None:
                raise TodoError("Attività non trovata.")
            remove = set(self._subtree(data, task_id))
            data["tasks"] = [t for t in data["tasks"] if t["id"] not in remove]
            self._save(data)
            return task["title"], self._public(data)

    # -- calendario --
    def _calendar_item(self, task, lists, index, children):
        due = task["due"]
        all_day = "T" not in due
        if all_day:
            start = date.fromisoformat(due)
            end = (start + timedelta(days=1)).isoformat()
        else:
            end = due
        lst = lists.get(task["list"], {"name": "", "color": "#c4b5fd"})
        path, p, seen = [], index.get(task.get("parent")), set()
        while p and p["id"] not in seen:
            seen.add(p["id"])
            path.insert(0, p["title"])
            p = index.get(p.get("parent"))
        subs = children.get(task["id"], [])
        return {
            "id": f"todo|{task['id']}", "uid": f"todo-{task['id']}",
            "title": task["title"], "location": "", "description": task["description"][:2000],
            "all_day": all_day, "start": due, "end": end, "type": TODO_TYPE,
            "local": False, "recurring": False, "repeat": "", "source": "todo",
            "holiday": False, "public_holiday": False, "series": None,
            "task": {
                "id": task["id"], "done": task["done"], "starred": task["starred"],
                "list": task["list"], "list_name": lst["name"], "color": lst["color"], "path": path,
                "subtasks": [sum(1 for s in subs if s["done"]), len(subs)],
            },
        }

    def calendar_items(self, range_start, range_end, overdue_before=None):
        """Attività con scadenza nell'intervallo [range_start, range_end); con 'overdue_before'
        anche quelle non completate scadute prima di quel giorno."""
        with self.lock:
            data = self._load()
        lists = {l["id"]: l for l in data["lists"]}
        index = self._index(data)
        children = self._children_map(data)
        items, overdue = [], []
        lo, hi = range_start.isoformat(), range_end.isoformat()
        for t in data["tasks"]:
            if not t.get("due") or t["list"] not in lists:
                continue
            day = t["due"][:10]
            if lo <= day < hi:
                items.append(self._calendar_item(t, lists, index, children))
            elif overdue_before and not t["done"] and day < overdue_before.isoformat():
                overdue.append(self._calendar_item(t, lists, index, children))
        overdue.sort(key=lambda e: e["start"])
        return items, overdue

    def search(self, query, limit=30):
        q = _normalize(query)
        if not q:
            return []
        with self.lock:
            data = self._load()
        lists = {l["id"]: l for l in data["lists"]}
        index = self._index(data)
        children = self._children_map(data)
        found = [t for t in data["tasks"] if t.get("due") and t["list"] in lists and q in _normalize(t["title"])]
        found.sort(key=lambda t: (t["done"], t["due"]))
        return [self._calendar_item(t, lists, index, children) for t in found[:limit]]
