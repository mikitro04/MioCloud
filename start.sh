#!/bin/bash

# Spostati nella directory in cui si trova lo script (così BASE_DIR è sempre corretta)
cd "$(dirname "$0")" || exit 1

# Credenziali di accesso: lette dal file locale .env (escluso da git)
if [ ! -f .env ]; then
    echo "ERRORE: file .env mancante. Crealo copiando l'esempio:  cp .env.example .env"
    exit 1
fi
set -a
source .env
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
echo "Avvio tunnel Cloudflare (premi Ctrl+C per fermare tutto)..."
echo "=================================================="

# 2. Avvia cloudflared in primo piano (così vedi subito l'URL https://...trycloudflare.com)
cloudflared tunnel --protocol http2 --heartbeat-interval 5s --url "http://127.0.0.1:$PORT"

# Se cloudflared termina per qualsiasi motivo, chiudi anche Python
cleanup
