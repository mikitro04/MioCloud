# MioCloud

Il tuo cloud personale, ospitato sul tuo PC: carichi, organizzi e visualizzi i tuoi file da qualsiasi
dispositivo tramite browser, oppure installandolo come app sul telefono.

- **Gestione file**: caricamento (anche trascinando), cartelle, rinomina, spostamento, eliminazione, ricerca, anteprima di immagini, video e documenti.
- **Accesso ospite temporaneo**: generi credenziali valide 1 ora che vedono **solo** la cartella `File Condivisi`.
- **Cassaforte cifrata** (solo admin): file e nomi cifrati su disco (AES-256), con una password separata.
- **Note** (solo admin): pagina dedicata con l'elenco delle note (anche in cartelle) e l'editor dei file `.txt` e `.md`, con anteprima formattata, vista affiancata e ricerca anche nel testo.
- **Calendario** (solo admin): pagina dedicata con vista del mese e agenda dei prossimi impegni. Legge gli eventi esportati da Google Calendar (file `.ics` nella cartella nascosta `.calendar/`; per aggiornarli basta sostituirli con una nuova esportazione), permette di creare eventi dal sito e di organizzarli per tipo con colori personalizzati.
- **Cose da fare** (solo admin): liste separate (es. ToDoList, Carrello, Uni) con caselle di spunta, sotto-attività annidate (1 → 1.1 → 1.1.1, fino a 5 livelli), descrizioni, scadenze con ora facoltativa e preferiti (★). Le attività con scadenza compaiono anche nel calendario, da cui si possono creare, completare e modificare.
- **Wallet** (solo admin): registro di contabilità con saldi identificati solo da un nome (es. Portafoglio, Borsa di studio, nessun dato bancario). Entrate e uscite si aggiungono con due pulsanti, ognuna con categoria e sottocategoria (elenco in `wallet_store.py`, `CATEGORIES`), da chi / a chi e note. Mostra il totale e i singoli saldi, entrate e uscite di questo mese e del mese scorso, l'andamento del saldo nel tempo, gli ultimi 7 giorni e lo storico delle transazioni. Tutto si può scaricare in CSV (pulsante **Esporta CSV**, anche per un solo saldo), apribile con Excel o LibreOffice.
- **Film & Serie** (solo admin): registro di film e serie visti, anche episodio per episodio, con i dati di [TMDB](https://www.themoviedb.org/) (titoli, trame, locandine, stagioni, uscite, dove vederli in Italia). Sezioni: *In corso* (prossimo episodio da vedere con un tocco), *Da vedere*, *Visti*, *In uscita* (episodi delle serie seguite, film al cinema, tendenze), *Cronologia* e *Statistiche*. Gli episodi in uscita delle serie seguite compaiono anche nel calendario. Serve un token gratuito di TMDB in `../segreti/.env` (`TMDB_TOKEN`, vedi sotto).
- **Visualizzatore 3D**: anteprima di STL, OBJ, 3MF e G-code (solo le linee stampate) direttamente nel browser, con rotazione, zoom e dimensioni in mm. Usa three.js (gratuito, MIT) da CDN, caricato solo quando apri un modello: i file non vanno a servizi esterni.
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
CLOUD_USER=admin
CLOUD_PASS=scegli-una-password-lunga
```

> ⚠️ Usa una password lunga e solo tua (non quella dell'esempio). Se il cloud è raggiungibile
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
> e un dominio tuo (vedi sotto).

### Indirizzo fisso (tunnel con nome)

Serve un dominio gestito da Cloudflare (piano Free) e `cloudflared` installato. Funziona anche se il
router non permette di aprire porte. Una volta sola, sul PC che deve essere raggiungibile da internet:

```bash
cloudflared tunnel login                     # si apre il browser: scegli il tuo dominio
cloudflared tunnel create mypersonalcloud    # crea il tunnel e le sue credenziali in ~/.cloudflared
cloudflared tunnel route dns mypersonalcloud mypersonalcloud.stream   # collega il dominio al tunnel
```

Poi aggiungi a `../segreti/.env`:

```bash
CLOUD_TUNNEL="mypersonalcloud"
CLOUD_URL="https://mypersonalcloud.stream"
```

Da quel momento `./start.sh` usa sempre `https://mypersonalcloud.stream`. Senza `CLOUD_TUNNEL` torna al
link temporaneo `trycloudflare.com`.

> ⚠️ Avvia il tunnel con nome su **un solo PC**: se lo stesso tunnel gira su due PC, Cloudflare divide le
> richieste a caso tra i due. Le credenziali in `~/.cloudflared` (`cert.pem` e il file `.json` del tunnel)
> sono segrete come la password: non condividerle e non metterle nel progetto.

### Film & Serie (token TMDB)

L'app Film & Serie prende titoli, locandine e uscite da [TMDB](https://www.themoviedb.org/), gratis per uso personale:

1. crea un account su themoviedb.org e apri *Impostazioni → API*, chiedi una chiave per uso personale;
2. copia l'**API Read Access Token** (la stringa lunga che inizia con `eyJ`) e aggiungi a `../segreti/.env`:

```bash
TMDB_TOKEN="eyJ..."
```

3. riavvia `./start.sh`. Il token resta sul server: il browser non lo vede mai. Senza token il registro
   si apre lo stesso, ma ricerca, schede e uscite non funzionano.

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
| Categorie e sottocategorie del Wallet | `wallet_store.py`: `CATEGORIES` |
| Immagini delle categorie del Wallet | `static/img/categorie/`: un file per (sotto)categoria, col nome in minuscolo senza accenti e con `-` al posto di spazi e simboli (es. `bolletta-dell-acqua.svg`, `cibo-bevande.webp`; vanno bene SVG, WebP, PNG o JPG); senza immagine si vede l'iniziale |
| Formati del visualizzatore 3D | `static/js/state.js`: `model3dExts` |
| Versione di three.js e dimensione massima di un modello in anteprima (200 MB) | `static/index.html` (blocco `importmap`) e `static/js/viewer3d.js`: `MAX_BYTES` |
| Dimensione massima del registro attività | `cloud.py`: `ACTIVITY_MAX_BYTES`, `ACTIVITY_KEEP_LINES` |
| Aspetto del sito (colori, layout) | `static/index.html`, `static/login.html`, `static/css/style.css` |
| Logo e icone | `static/img/`: logo (`MyPersonalLogo.webp`) e icone del sito in **WebP** (molto più leggero del PNG a parità di aspetto); le icone dell'app per telefono (`icon-*.png`, `apple-touch-icon.png`) restano **PNG** perché Android e iPhone le vogliono così. Per un'icona nuova: salvala in WebP (es. `cwebp -q 90 icona.png -o icona.webp`) oppure in SVG se è un disegno semplice. Se cambi le immagini usate dall'app offline, alza la versione `CACHE` in `static/sw.js` |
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
├── wallet_store.py        # wallet: saldi e transazioni
├── media_store.py         # film & serie: registro + dati da TMDB
├── requirements.txt       # dipendenze Python
├── .env.example           # modello delle credenziali → da copiare in ../segreti/.env
├── static/                # interfaccia web
│   ├── index.html         # pagina principale
│   ├── login.html         # pagina di accesso
│   ├── offline.html       # pagina mostrata dall'app se il server non risponde
│   ├── manifest.webmanifest, sw.js   # app per telefono (PWA)
│   ├── css/style.css
│   ├── img/               # logo e icone (WebP/SVG; PNG solo per le icone dell'app)
│   └── js/                # un file per funzione (navigazione, upload, cassaforte, visualizzatore 3D, ...)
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
| `.wallet/` | saldi e transazioni del Wallet (importi in centesimi) |
| `.media/` | registro di Film & Serie e copia locale delle locandine |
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
