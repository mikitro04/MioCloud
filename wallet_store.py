"""Registro di contabilità (Wallet) del cloud.

- Più saldi con un nome (es. "Portafoglio", "Borsa di studio"): nessun dato bancario, solo nome e importi.
- Ogni saldo ha un importo di partenza e una data di partenza; i movimenti (entrate e uscite)
  sono transazioni con importo, conto, giorno, categoria e sottocategoria (da CATEGORIES), da chi vengono
  o a chi vanno i soldi e note. Obbligatori: importo, conto, giorno e categoria. Non ci sono trasferimenti tra saldi.
- Gli importi sono in centesimi (interi), così le somme sono sempre esatte: +1250 = entrata di 12,50 €,
  -830 = uscita di 8,30 €.
- Tutto sta in ".wallet/data.json" (cartella nascosta, non scaricabile dal sito).
"""

import csv
import io
import json
import os
import re
import secrets
import threading
from datetime import date

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
MAX_ACCOUNTS = 50
MAX_TRANSACTIONS = 50000
MAX_AMOUNT = 100_000_000_00   # 100 milioni di euro, in centesimi: oltre è sicuramente un errore di battitura
NAME_MAX, CATEGORY_MAX, PARTY_MAX, NOTE_MAX = 60, 40, 80, 1000

# Categorie (macrocategorie, solo indicative) e sottocategorie, separate per uscite ("out") ed entrate ("in").
# (nome, sottocategorie, generica): con generica=True si può scegliere anche la sola macrocategoria, la voce
# con lo stesso nome (es. "Cibo/Bevande" dentro Cibo/Bevande), salvata con sottocategoria vuota.
# Senza sottocategorie (es. Proventi finanziari) si sceglie direttamente la macrocategoria.
CATEGORIES = {
    "out": [
        ("Cibo/Bevande", ["Pranzi/Cene", "Bar"], True),
        ("Spesa", ["Abbigliamento", "Scarpe", "Tecnologia", "Regali", "Lavoro", "Temu"], True),
        ("Trasporti", ["Automobile", "Carburanti", "Assicurazioni"], True),
        ("Divertimento", ["Libri/Giornali", "Cinema"], True),
        ("Casa", ["Affitto", "Bolletta Enel", "Bolletta dell'acqua", "Bolletta rifiuti", "Internet"], True),
        ("Famiglia", ["Bambini", "Istruzione"], True),
        ("Salute/Sport", ["Salute", "Sport"], False),
        ("Animali", ["Cibo - Animali"], True),
        ("Viaggi", ["Alloggio/Hotel", "Trasporti - Viaggi"], True),
        ("Altro (Spese)", ["Tasse", "Tabacchi", "IA"], True),
    ],
    "in": [
        ("Proventi finanziari", [], True),
        ("Guadagni", ["Salario", "Altri lavori", "Pensione"], False),
        ("Altro (Guadagni)", ["Risparmi personali"], True),
    ],
}


class WalletError(ValueError):
    pass


class WalletStore:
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
        if not isinstance(data.get("accounts"), list):
            data["accounts"] = []
        if not isinstance(data.get("transactions"), list):
            data["transactions"] = []
        data.setdefault("seq", len(data["transactions"]))
        return data

    def _save(self, data):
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

    @staticmethod
    def _clean_date(value, fallback):
        try:
            return date.fromisoformat(str(value)[:10]).isoformat()
        except ValueError:
            return fallback

    @classmethod
    def _public(cls, data):
        """Solo i campi attesi e validi: un file modificato a mano non rompe la pagina."""
        today = date.today().isoformat()
        accounts, ids = [], set()
        for a in data["accounts"]:
            if not isinstance(a, dict) or not ID_RE.match(str(a.get("id", ""))) or a["id"] in ids:
                continue
            ids.add(a["id"])
            accounts.append({
                "id": a["id"],
                "name": str(a.get("name", "")).strip()[:NAME_MAX] or "(senza nome)",
                "initial": int(a.get("initial", 0)) if str(a.get("initial", 0)).lstrip("-").isdigit() else 0,
                "start": cls._clean_date(a.get("start", ""), today),
            })
        transactions = []
        for t in data["transactions"]:
            if not isinstance(t, dict) or t.get("account") not in ids:
                continue
            amount = t.get("amount")
            if not isinstance(amount, int) or isinstance(amount, bool) or amount == 0:
                continue
            transactions.append({
                "id": str(t.get("id", ""))[:40],
                "account": t["account"],
                "amount": amount,
                "date": cls._clean_date(t.get("date", ""), today),
                "category": str(t.get("category", "")).strip()[:CATEGORY_MAX],
                "subcategory": str(t.get("subcategory", "")).strip()[:CATEGORY_MAX],
                "party": str(t.get("party", "")).strip()[:PARTY_MAX],
                "description": str(t.get("description", "")).strip()[:NOTE_MAX],
            })
        transactions.sort(key=lambda t: (t["date"], t["id"]), reverse=True)
        categories = {kind: [{"name": n, "subs": subs, "generic": generic} for n, subs, generic in items]
                      for kind, items in CATEGORIES.items()}
        return {"accounts": accounts, "transactions": transactions, "today": today, "categories": categories}

    def snapshot(self):
        with self.lock:
            return self._public(self._load())

    # -- esportazione --
    CSV_HEADER = ["Data", "Tipo", "Categoria", "Sottocategoria", "Conto", "Importo (EUR)", "Da chi / A chi", "Note"]

    @staticmethod
    def _csv_text(value):
        """Testo sicuro per i fogli di calcolo: un valore che inizia con = + - @ verrebbe preso come formula."""
        value = str(value or "").replace("\r", " ").replace("\n", " ")
        return "'" + value if value[:1] in ("=", "+", "-", "@", "\t") else value

    def export_csv(self, account_id=""):
        """CSV come l'esportazione di partenza (separatore ;, date gg/mm/aaaa, importi con la virgola),
        con in più sottocategoria e "da chi / a chi". Prima i saldi iniziali, poi i movimenti dal più vecchio.
        Con account_id solo quel saldo. Restituisce (byte del file, numero di movimenti)."""
        data = self.snapshot()
        accounts = [a for a in data["accounts"] if not account_id or a["id"] == account_id]
        if account_id and not accounts:
            raise WalletError("Saldo non trovato.")
        ids = {a["id"] for a in accounts}
        names = {a["id"]: a["name"] for a in accounts}
        fmt_date = lambda iso: f"{iso[8:10]}/{iso[5:7]}/{iso[0:4]}"
        fmt_amount = lambda c: ("-" if c < 0 else "") + f"{abs(c) // 100},{abs(c) % 100:02d}"
        txt = self._csv_text

        out = io.StringIO()
        out.write("\ufeff")   # BOM: Excel riconosce le lettere accentate
        w = csv.writer(out, delimiter=";", lineterminator="\r\n")
        w.writerow(self.CSV_HEADER)
        for a in sorted(accounts, key=lambda a: a["start"]):
            w.writerow([fmt_date(a["start"]), "Saldo iniziale", "", "", txt(a["name"]), fmt_amount(a["initial"]), "", "Saldo di partenza"])
        txs = sorted((t for t in data["transactions"] if t["account"] in ids), key=lambda t: (t["date"], t["id"]))
        for t in txs:
            w.writerow([fmt_date(t["date"]), "Entrata" if t["amount"] > 0 else "Uscita", txt(t["category"]), txt(t["subcategory"]),
                        txt(names[t["account"]]), fmt_amount(t["amount"]), txt(t["party"]), txt(t["description"])])
        return out.getvalue().encode("utf-8"), len(txs)

    # -- modifiche (ognuna restituisce (azione per il registro, testo per il registro, nuovo snapshot)) --
    @staticmethod
    def _amount(value, allow_zero=False, allow_negative=False):
        """Importo in centesimi (intero) inviato dalla pagina."""
        if isinstance(value, bool) or not isinstance(value, int):
            raise WalletError("Importo non valido.")
        if abs(value) > MAX_AMOUNT or (value == 0 and not allow_zero) or (value < 0 and not allow_negative):
            raise WalletError("Importo non valido.")
        return value

    @staticmethod
    def _date(value):
        try:
            return date.fromisoformat(str(value)[:10]).isoformat()
        except ValueError:
            raise WalletError("Data non valida.")

    @staticmethod
    def _euro(cents):
        sign = "-" if cents < 0 else ""
        return f"{sign}{abs(cents) // 100},{abs(cents) % 100:02d} €"

    def save_account(self, body):
        """Crea o modifica un saldo: nome, importo di partenza (anche negativo, es. un debito) e data di partenza."""
        name = str(body.get("name", "")).strip()[:NAME_MAX]
        if not name:
            raise WalletError("Il nome è obbligatorio.")
        initial = self._amount(body.get("initial", 0), allow_zero=True, allow_negative=True)
        start = self._date(body.get("start", ""))
        acc_id = str(body.get("id", "")).strip()
        with self.lock:
            data = self._load()
            others = [a for a in data["accounts"] if a.get("id") != acc_id]
            if any(str(a.get("name", "")).strip().casefold() == name.casefold() for a in others):
                raise WalletError("Esiste già un saldo con questo nome.")
            if acc_id:
                acc = next((a for a in data["accounts"] if a.get("id") == acc_id), None)
                if acc is None:
                    raise WalletError("Saldo non trovato.")
                acc.update({"name": name, "initial": initial, "start": start})
                action = "wallet_account_update"
            else:
                if len(data["accounts"]) >= MAX_ACCOUNTS:
                    raise WalletError(f"Al massimo {MAX_ACCOUNTS} saldi.")
                data["accounts"].append({"id": "a" + secrets.token_hex(5), "name": name, "initial": initial, "start": start})
                action = "wallet_account_create"
            self._save(data)
            return action, name, self._public(data)

    def delete_account(self, acc_id):
        """Elimina un saldo e tutte le sue transazioni."""
        with self.lock:
            data = self._load()
            acc = next((a for a in data["accounts"] if a.get("id") == acc_id), None)
            if acc is None:
                raise WalletError("Saldo non trovato.")
            data["accounts"].remove(acc)
            before = len(data["transactions"])
            data["transactions"] = [t for t in data["transactions"] if t.get("account") != acc_id]
            removed = before - len(data["transactions"])
            self._save(data)
            return "wallet_account_delete", f"{acc.get('name', '')} ({removed} transazioni)", self._public(data)

    def save_transaction(self, body):
        """Crea o modifica un movimento. kind = "in" (entrata) oppure "out" (uscita); amount = centesimi, positivo."""
        kind = str(body.get("kind", ""))
        if kind not in ("in", "out"):
            raise WalletError("Scegli se è un'entrata o un'uscita.")
        amount = self._amount(body.get("amount"))
        category = str(body.get("category", "")).strip()
        subcategory = str(body.get("subcategory", "")).strip()
        found = next((c for c in CATEGORIES[kind] if c[0] == category), None)
        if found is None:
            raise WalletError("Scegli una categoria.")
        _, subs, generic = found
        if subcategory and subcategory not in subs:
            raise WalletError("Sottocategoria non valida.")
        if not subcategory and not generic:
            raise WalletError(f"Scegli una sottocategoria di {category}.")
        record = {
            "account": str(body.get("account", "")),
            "amount": amount if kind == "in" else -amount,
            "date": self._date(body.get("date", "")),
            "category": category,
            "subcategory": subcategory,
            "party": str(body.get("party", "")).strip()[:PARTY_MAX],
            "description": str(body.get("description", "")).strip()[:NOTE_MAX],
        }
        tx_id = str(body.get("id", "")).strip()
        with self.lock:
            data = self._load()
            acc = next((a for a in data["accounts"] if a.get("id") == record["account"]), None)
            if acc is None:
                raise WalletError("Scegli un saldo.")
            if tx_id:
                tx = next((t for t in data["transactions"] if t.get("id") == tx_id), None)
                if tx is None:
                    raise WalletError("Transazione non trovata.")
                tx.update(record)
                action = "wallet_tx_update"
            else:
                if len(data["transactions"]) >= MAX_TRANSACTIONS:
                    raise WalletError("Troppe transazioni.")
                # Id crescente: a parità di giorno, la più recente viene mostrata per prima
                data["seq"] = int(data.get("seq", 0)) + 1
                data["transactions"].append(dict(record, id=f"t{data['seq']:07d}"))
                action = "wallet_tx_create"
            self._save(data)
            label = " · ".join(x for x in (self._euro(record["amount"]), record["party"] or record["subcategory"] or record["category"], acc.get("name", "")) if x)
            return action, label, self._public(data)

    def delete_transaction(self, tx_id):
        with self.lock:
            data = self._load()
            tx = next((t for t in data["transactions"] if t.get("id") == tx_id), None)
            if tx is None:
                raise WalletError("Transazione non trovata.")
            data["transactions"].remove(tx)
            self._save(data)
            amount = tx.get("amount") if isinstance(tx.get("amount"), int) else 0
            label = " · ".join(x for x in (self._euro(amount), tx.get("party") or tx.get("subcategory") or tx.get("category", "")) if x)
            return "wallet_tx_delete", label, self._public(data)
