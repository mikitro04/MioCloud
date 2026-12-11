# MioCloud

Il tuo cloud personale, ospitato sul tuo PC: carichi, organizzi e visualizzi i tuoi file da qualsiasi
dispositivo tramite browser, oppure installandolo come app sul telefono.

- **Gestione file**: caricamento (anche trascinando), cartelle, rinomina, spostamento, eliminazione, ricerca, anteprima di immagini, video e documenti.
- **Accesso ospite temporaneo**: generi credenziali valide 1 ora che vedono **solo** la cartella `File Condivisi`.
- **Cassaforte cifrata** (solo admin): file e nomi cifrati su disco (AES-256), con una password separata.
- **Note** (solo admin): pagina dedicata con l'elenco delle note (anche in cartelle) e l'editor dei file `.txt` e `.md`, con anteprima formattata, vista affiancata e ricerca anche nel testo.
- **Calendario** (solo admin): pagina dedicata con vista del mese e agenda dei prossimi impegni. Legge gli eventi esportati da Google Calendar (file `.ics` nella cartella nascosta `.calendar/`; per aggiornarli basta sostituirli con una nuova esportazione), permette di creare eventi dal sito e di organizzarli per tipo con colori personalizzati.
- **Cose da fare** (solo admin): liste separate (es. ToDoList, Carrello, Uni) con caselle di spunta, sotto-attività annidate (1 → 1.1 → 1.1.1, fino a 5 livelli), descrizioni, scadenze con ora facoltativa e preferiti (★). Le attività con scadenza compaiono anche nel calendario, da cui si possono creare, completare e modificare.
- **Preferiti** e **registro attività** (accessi, credenziali, operazioni sui file) visibili solo all'admin.
- **Accesso da internet** tramite tunnel Cloudflare, senza aprire porte sul router.
- **App per telefono** (PWA): installabile dalla schermata Home.

---

## 1. Requisiti

| Cosa | Perché | Come installarlo (Ubuntu/Debian) |
|---|---|---|
| **Python 3.10+** | esegue il server | di solito è già presente: `python3 --version` |
| **cryptography** (libreria Python) | cifratura della cassaforte | `sudo apt install python3-cryptography` oppure `pip install -r requirements.txt` |
| **Pillow** (libreria Python, facoltativa) | miniature leggere delle foto nella griglia | `sudo apt install python3-pil` oppure `pip install -r requirements.txt` |
| **cloudflared** | rende il cloud raggiungibile da internet | vedi sotto |

Installazione di `cloudflared` (pacchetto ufficiale Cloudflare):

```bash
curl -L -o cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared.deb
cloudflared --version
```

Per altri sistemi: <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/>

Non servono altre dipendenze: l'interfaccia usa solo file già presenti nel progetto (e Tailwind caricato da CDN).

---

## 2. Installazione

```bash
git clone https://github.com/mikitro04/MioCloud.git
cd MioCloud

# Dipendenza Python (se non l'hai installata con apt)
pip install -r requirements.txt

# File con le credenziali dell'admin: OBBLIGATORIO, in una cartella FUORI dal progetto
mkdir -m 700 ../segreti
cp .env.example ../segreti/.env
chmod 600 ../segreti/.env
```

### File da aggiungere: `.env`

È l'**unico file che devi creare tu**. Contiene username e password dell'amministratore e va messo nella
cartella `segreti` **accanto** al progetto (non dentro), così il sito non può servirlo in nessun caso:

```
CartellaQualsiasi/
├── MioCloud/     # il progetto (la cartella visibile dal sito)
└── segreti/      # .env, .session_secret, .temp_tokens.json (permessi 700/600)
```

Per usare un'altra cartella imposta la variabile `CLOUD_SECRETS_DIR` prima di avviare `start.sh`; il server
si rifiuta di partire se la cartella dei segreti è dentro quella del cloud. Il modo più semplice è copiare
l'esempio come sopra, poi modificarlo:

```bash
CLOUD_USER="admin"
CLOUD_PASS="passwordTemp"
```

> ⚠️ `passwordTemp` è la password di prova, pubblica in questo repository. Se il cloud è raggiungibile
> da internet, **cambiala** con una tua.

Senza `../segreti/.env` lo script di avvio si ferma con un messaggio di errore; il server rifiuta comunque di partire
senza una password.

---

## 3. Avvio

```bash
./start.sh
```

Lo script:
1. legge le credenziali da `../segreti/.env`;
2. avvia il server su `http://127.0.0.1:8081`;
3. apre un tunnel Cloudflare e stampa nel terminale un indirizzo del tipo
   `https://qualcosa-a-caso.trycloudflare.com`: è il link da usare fuori casa o dal telefono.

Premi **Ctrl+C** per fermare tutto (server e tunnel).

- **Dal PC**: apri <http://127.0.0.1:8081>
- **Da internet/telefono**: apri il link `https://….trycloudflare.com` stampato nel terminale

> L'indirizzo `trycloudflare.com` **cambia a ogni avvio**. Per averne uno fisso serve un
> [tunnel Cloudflare con nome](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/get-started/)
> e un dominio tuo.

---

## 4. Utilizzo

### Admin
Accedi con le credenziali di `../segreti/.env`. Vedi tutti i file della cartella del progetto (esclusi quelli del
programma) e il **menù laterale** (☰) con: cartelle principali, `File Condivisi`, preferiti,
registro attività, cassaforte e il pulsante **Genera Accesso 1h**.

### Ospiti
Dal menù laterale → **Genera Accesso 1h**: ottieni link, username e password da mandare a chi vuoi.
L'ospite vede e gestisce **solo** la cartella `File Condivisi`; le credenziali scadono dopo 60 minuti
e si possono revocare in qualsiasi momento.

### Cassaforte
Menù laterale → **🔒 Cassaforte**. Al primo accesso scegli una password (almeno 8 caratteri, diversa da
quella di login).

- I file e i loro nomi vengono **cifrati sul disco** nella cartella `.vault/`.
- **La password non viene salvata da nessuna parte**: se la dimentichi, i file non sono recuperabili.
- Si richiude (e richiede di nuovo la password) uscendo dalla cassaforte, con il pulsante
  **Chiudi cassaforte**, al logout, chiudendo o ricaricando la scheda, al riavvio del server e,
  per sicurezza, dopo 30 minuti senza attività.
- Dopo 5 password sbagliate l'IP viene bloccato per 15 minuti.
- I file non si possono spostare dentro/fuori dalla cassaforte: per aggiungerli, aprila e caricali da lì.

### App sul telefono (PWA)
Apri il link `https://….trycloudflare.com` dal telefono, poi:
- **Android (Chrome)**: menù ⋮ → *Installa app*
- **iPhone (Safari)**: Condividi → *Aggiungi a Home*

L'app salva in memoria solo l'interfaccia, mai i file. Poiché l'indirizzo `trycloudflare.com` cambia a
ogni avvio, con un indirizzo non fisso l'app va reinstallata dopo ogni riavvio.

### Scorciatoie (PC)
`Canc` elimina · `F2` rinomina · `Esc` chiude finestre/annulla la selezione · `Ctrl`/`Shift`+clic
selezione multipla · trascina con il mouse per selezionare un'area.

---

## 5. Dove modificare le cose

| Cosa vuoi cambiare | Dove |
|---|---|
| Username / password admin | `../segreti/.env` |
| Cartella dei file delicati | variabile `CLOUD_SECRETS_DIR` (default `../segreti`) |
| Porta del server (default `8081`) | `cloud.py` (in fondo, `port = 8081`) **e** `start.sh` (`PORT=8081`): devono coincidere |
| Durata sessione admin (7 giorni) e accesso ospite (1 ora) | `cloud.py`: `ADMIN_SESSION_TTL`, `TEMP_TTL` |
| Tentativi di login prima del blocco e durata del blocco | `cloud.py`: `MAX_ATTEMPTS`, `BLOCK_DURATION` |
| Nome della cartella condivisa con gli ospiti | `cloud.py`: `SHARED_FOLDER_NAME` |
| Chiusura automatica della cassaforte (30 min) | `cloud.py`: `VAULT_IDLE_TIMEOUT` |
| Lunghezza minima della password della cassaforte | `vault.py`: `MIN_PASSWORD_LEN` |
| Dimensione massima del registro attività | `cloud.py`: `ACTIVITY_MAX_BYTES`, `ACTIVITY_KEEP_LINES` |
| Aspetto del sito (colori, layout) | `static/index.html`, `static/login.html`, `static/css/style.css` |
| Logo | `static/img/MyPersonalLogo.png` (+ le icone `static/img/icon-*.png` per l'app) |
| Nome e colori dell'app per telefono | `static/manifest.webmanifest` |

---

## 6. Struttura del progetto

```
MioCloud/
├── start.sh               # avvio di server + tunnel Cloudflare
├── cloud.py               # server web: login, file, ospiti, preferiti, registro, cassaforte
├── vault.py               # cifratura della cassaforte
├── calendar_store.py      # calendario (file .ics + eventi creati dal sito)
├── todo_store.py          # liste di cose da fare
├── requirements.txt       # dipendenze Python
├── .env.example           # modello delle credenziali → da copiare in ../segreti/.env
├── static/                # interfaccia web
│   ├── index.html         # pagina principale
│   ├── login.html         # pagina di accesso
│   ├── offline.html       # pagina mostrata dall'app se il server non risponde
│   ├── manifest.webmanifest, sw.js   # app per telefono (PWA)
│   ├── css/style.css
│   ├── img/               # logo e icone
│   └── js/                # un file per funzione (navigazione, upload, cassaforte, ...)
└── File Condivisi/        # cartella visibile agli ospiti (creata in automatico)
```

### File creati automaticamente (non vanno su GitHub)

Sono già in `.gitignore`; non devi crearli tu.

| File | Contenuto |
|---|---|
| `../segreti/.env` | credenziali admin (lo crei tu da `.env.example`) |
| `../segreti/.session_secret` | chiave che firma i cookie di accesso. Se la cancelli, tutti devono rifare il login |
| `../segreti/.temp_tokens.json` | accessi ospite attivi (le password sono salvate solo come hash) |
| `.activity_log.jsonl` | registro attività |
| `.favorites.json` | preferiti |
| `.todo/` | liste e attività della pagina "Cose da fare" |
| `.vault/` | contenuto cifrato della cassaforte. **Fanne un backup**: senza, i file sono persi |
| `File Condivisi/`, `tmp/` | dati degli utenti |

I file che iniziano con `.` e quelli del programma (`cloud.py`, `vault.py`, `start.sh`, ...) non sono
visibili né scaricabili dal sito.

---

## 7. Problemi comuni

**Il link `trycloudflare.com` non si apre (es. "server non trovato" in Firefox) ma dal PC funziona.**
Il DNS del router non conosce ancora il nuovo indirizzo e ricorda per un po' che "non esiste".
Soluzioni: in Firefox *Impostazioni → Privacy e sicurezza → DNS over HTTPS* (protezione aumentata,
provider Cloudflare) e riavvia il browser; oppure imposta il DNS `1.1.1.1` sul PC o sul router;
oppure attendi qualche minuto.

**Errore Cloudflare 1033.** Il tunnel non è collegato: controlla l'output di `start.sh`, verifica la
connessione e riavvia lo script.

**`ModuleNotFoundError: No module named 'cryptography'`.** Installa la dipendenza:
`pip install -r requirements.txt` (o `sudo apt install python3-cryptography`).

**`ERRORE: variabile CLOUD_PASS non impostata`.** Manca il file `../segreti/.env`: vedi la sezione 2.

**Porta già in uso.** Un'altra istanza è ancora attiva: chiudila (Ctrl+C nel suo terminale) o cambia la porta (vedi sezione 5).

---

## Licenza

MIT — vedi [LICENSE](LICENSE).
