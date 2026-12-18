#!/bin/bash

# Spostati nella directory in cui si trova lo script (così BASE_DIR è sempre corretta)
cd "$(dirname "$0")" || exit 1

# File delicati (.env, chiave dei cookie, accessi ospite): in una cartella FUORI da quella del cloud,
# così non possono mai essere serviti dal sito. Default: la cartella "segreti" accanto al progetto.
export CLOUD_SECRETS_DIR="${CLOUD_SECRETS_DIR:-$(cd .. && pwd)/segreti}"
ENV_FILE="$CLOUD_SECRETS_DIR/.env"

if [ -f .env ]; then
    echo "ATTENZIONE: c'è un file .env dentro la cartella del cloud. Spostalo in $CLOUD_SECRETS_DIR:"
    echo "    mkdir -p \"$CLOUD_SECRETS_DIR\" && mv .env \"$ENV_FILE\""
    exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
    echo "ERRORE: file $ENV_FILE mancante. Crealo copiando l'esempio:"
    echo "    mkdir -p \"$CLOUD_SECRETS_DIR\" && cp .env.example \"$ENV_FILE\" && chmod 600 \"$ENV_FILE\""
    exit 1
fi
mkdir -p "$CLOUD_SECRETS_DIR" && chmod 700 "$CLOUD_SECRETS_DIR"
chmod 600 "$ENV_FILE"
set -a
source "$ENV_FILE"
set +a

PORT=8081

# Funzione di pulizia alla chiusura (Ctrl+C)
cleanup() {
    echo ""
    echo "Arresto del server e del tunnel Cloudflare..."
    kill "$SERVER_PID" 2>/dev/null
    exit 0
}
trap cleanup SIGINT SIGTERM

# 1. Avvia il server Python in background
PYTHONDONTWRITEBYTECODE=1 python3 cloud.py &
SERVER_PID=$!

# Attendi un secondo per assicurarti che il server sia in ascolto
sleep 1

echo "=================================================="
echo "Server locale attivo su http://127.0.0.1:$PORT"
if [ -n "$CLOUD_TUNNEL" ]; then
    echo "Tunnel Cloudflare con nome: $CLOUD_TUNNEL${CLOUD_URL:+  →  $CLOUD_URL}"
else
    echo "Tunnel Cloudflare temporaneo: l'indirizzo https://...trycloudflare.com compare qui sotto"
fi
echo "Premi Ctrl+C per fermare tutto."
echo "=================================================="

# 2. Avvia cloudflared in primo piano
if [ -n "$CLOUD_TUNNEL" ]; then
    # Tunnel con nome (indirizzo fisso, es. https://mypersonalcloud.stream): impostato in ../segreti/.env
    # con CLOUD_TUNNEL="nome-del-tunnel". Credenziali in ~/.cloudflared (create con "cloudflared tunnel create").
    # Da avviare su UN SOLO PC: lo stesso tunnel su due PC divide le richieste a caso tra i due.
    cloudflared tunnel --protocol http2 --heartbeat-interval 5s run --url "http://127.0.0.1:$PORT" "$CLOUD_TUNNEL"
else
    # Tunnel temporaneo: indirizzo casuale https://...trycloudflare.com, diverso a ogni avvio
    cloudflared tunnel --protocol http2 --heartbeat-interval 5s --url "http://127.0.0.1:$PORT"
fi

# Se cloudflared termina per qualsiasi motivo, chiudi anche Python
cleanup
