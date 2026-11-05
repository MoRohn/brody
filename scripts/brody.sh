#!/usr/bin/env bash
# Brody launcher.   brody start | stop | restart | status | logs | open   local (Node): builds when needed, runs in the background
#                   brody up | down                                      Docker: starts Docker itself if needed, builds the image, runs
# Either way it waits until Brody is healthy and opens it in your browser (add --no-open to skip).

set -uo pipefail

# Resolve the repository even when this script is run through a symlink on PATH.
SOURCE="${BASH_SOURCE[0]}"
while [ -L "$SOURCE" ]; do
  DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  [[ "$SOURCE" != /* ]] && SOURCE="$DIR/$SOURCE"
done
ROOT="$(cd -P "$(dirname "$SOURCE")/.." && pwd)"
cd "$ROOT" || exit 1

# Settings come from the shell first, then .env.local, then .env (the same order the app uses).
env_value() {
  local f line
  for f in .env.local .env; do
    [ -f "$f" ] || continue
    line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$f" | tail -1)"
    [ -n "$line" ] && { line="${line#*=}"; line="${line%\"}"; line="${line#\"}"; line="${line%\'}"; line="${line#\'}"; printf '%s' "$line"; return 0; }
  done
  return 1
}
PORT="${PORT:-$(env_value PORT)}"
PORT="${PORT:-3003}"
HOST_NAME="${BRODY_HOST:-brody.localhost}"
mkdir -p data
PID_FILE="data/brody.pid"
LOG_FILE="data/brody.log"

say() { printf '%s\n' "$*"; }
fail() { printf 'brody: %s\n' "$*" >&2; exit 1; }

# The process listening on $PORT: lsof where it exists (macOS, most desktops), else ss or fuser (minimal Linux images
# often have no lsof), else the PID file if that process is still alive.
port_listener() {
  local pid=""
  if command -v lsof >/dev/null 2>&1; then pid="$(lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1)"
  elif command -v ss >/dev/null 2>&1; then pid="$(ss -ltnpH "sport = :$1" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1)"
  elif command -v fuser >/dev/null 2>&1; then pid="$(fuser "$1/tcp" 2>/dev/null | tr -s ' ' '\n' | grep -E '^[0-9]+$' | head -1)"
  fi
  printf '%s' "$pid"
}
listener_pid() {
  local pid; pid="$(port_listener "$PORT")"
  if [ -z "$pid" ] && [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then pid="$(cat "$PID_FILE")"; fi
  printf '%s' "$pid"
}

healthy() {
  # Loopback addresses always pass the host check, so this works before /etc/hosts is set up.
  curl -fsS -m 3 "http://127.0.0.1:$PORT/api/status" >/dev/null 2>&1
}

needs_build() {
  [ ! -f .next/BUILD_ID ] && return 0
  [ -n "$(find src drizzle public package.json package-lock.json next.config.ts -newer .next/BUILD_ID -print -quit 2>/dev/null)" ] && return 0
  return 1
}

# Opens Brody in the default browser once it is ready. Skipped with --no-open or BRODY_OPEN=0; BRODY_BROWSER overrides the opener.
open_browser() {
  [ "${BRODY_OPEN:-1}" = "0" ] && return 0
  local opener="${BRODY_BROWSER:-}"
  if [ -z "$opener" ]; then
    if command -v open >/dev/null 2>&1; then opener="open"
    elif command -v xdg-open >/dev/null 2>&1; then opener="xdg-open"
    elif command -v wslview >/dev/null 2>&1; then opener="wslview"
    else say "Open $URL in your browser."; return 0; fi
  fi
  # Load the home page once so the browser opens on a page that is already warm.
  curl -fsS -m 10 "http://127.0.0.1:$PORT/" >/dev/null 2>&1
  "$opener" "$URL" >/dev/null 2>&1 || say "Could not open a browser automatically. Open $URL yourself."
}

# Names under .localhost always reach this machine (browsers and the OS resolve them without DNS); others, such as a
# BRODY_HOST of "brody", need an /etc/hosts entry.
name_resolves() {
  case "$HOST_NAME" in localhost|*.localhost) return 0 ;; esac
  dscacheutil -q host -a name "$HOST_NAME" 2>/dev/null | grep -q "127.0.0.1" || grep -qE "^[^#]*\b$HOST_NAME\b" /etc/hosts 2>/dev/null
}

# http://brody.localhost:PORT by default; with another BRODY_HOST, that name once it resolves, http://localhost:PORT until then.
URL="http://localhost:$PORT"
name_resolves && URL="http://$HOST_NAME:$PORT"

cmd_start() {
  start_server || return $?
  open_browser
}

start_server() {
  if healthy; then say "Brody is already running at $URL"; return 0; fi
  if [ -n "$(listener_pid)" ]; then fail "port $PORT is in use by another program (pid $(listener_pid)). Stop it or set PORT=<other port>."; fi
  command -v node >/dev/null || fail "Node.js is not installed (version 24 or newer is required)."

  if [ ! -d node_modules ]; then say "Installing dependencies (first run)…"; npm install --no-audit --no-fund || fail "npm install failed"; fi
  if needs_build; then say "Building Brody…"; npm run build >"$LOG_FILE" 2>&1 || { tail -20 "$LOG_FILE" >&2; fail "build failed (full log: $LOG_FILE)"; }; fi

  say "Starting Brody…"
  PORT="$PORT" nohup npm start >>"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"

  for _ in $(seq 1 60); do
    healthy && break
    kill -0 "$(cat "$PID_FILE")" 2>/dev/null || { tail -15 "$LOG_FILE" >&2; fail "Brody stopped during startup (see $LOG_FILE)"; }
    sleep 0.5
  done
  healthy || fail "Brody did not become ready in 30 seconds (see $LOG_FILE)"

  say "Brody is running: $URL"
  name_resolves || say "Tip: to use http://$HOST_NAME:$PORT instead, run once:  echo \"127.0.0.1 $HOST_NAME\" | sudo tee -a /etc/hosts"
}

cmd_stop() {
  local pid; pid="$(listener_pid)"
  if [ -z "$pid" ]; then say "Brody is not running."; rm -f "$PID_FILE"; return 0; fi
  # Stop the whole process group of the server, then make sure the port is free.
  kill "$pid" 2>/dev/null
  [ -f "$PID_FILE" ] && kill "$(cat "$PID_FILE")" 2>/dev/null
  for _ in $(seq 1 20); do [ -z "$(listener_pid)" ] && break; sleep 0.25; done
  [ -n "$(listener_pid)" ] && kill -9 "$(listener_pid)" 2>/dev/null
  rm -f "$PID_FILE"
  say "Brody stopped."
}

cmd_status() {
  if healthy; then
    if docker_running; then say "Brody is running in Docker: $(docker_url) (container $(docker compose ps -q app 2>/dev/null | cut -c1-12))"
    else say "Brody is running: $URL (pid $(listener_pid))"; fi
  else say "Brody is not running."; return 1; fi
}

cmd_logs() {
  if [ -z "$(listener_pid)" ] && docker_running; then docker compose logs -f --tail "${1:-50}" app
  else tail -n "${1:-50}" -f "$LOG_FILE"; fi
}

# ---- Docker -------------------------------------------------------------------------------------------------------------
# `brody up` is `docker compose up --build` that fixes what usually goes wrong first: Docker not running (it starts Docker
# Desktop, OrbStack, Colima or the docker service and waits for the engine), port 80 taken (it publishes on 8080 instead),
# and a local `start brody` still holding port 3003 (it stops it). Then it waits for the container's health check and opens
# the browser. The database lives in the brody-data volume, so rebuilding never loses data.

docker_ready() { docker info >/dev/null 2>&1; }
docker_running() { docker_ready && [ -n "$(docker compose ps -q --status running app 2>/dev/null)" ]; }

# BRODY_HTTP_PORT from the shell or the .env files; empty means the default, port 80.
http_port() { local p="${BRODY_HTTP_PORT:-$(env_value BRODY_HTTP_PORT)}"; [ "$p" = 80 ] && p=""; printf '%s' "$p"; }
docker_url() { local p; p="$(http_port)"; printf 'http://%s%s' "$HOST_NAME" "${p:+:$p}"; }

# True when something other than Docker itself listens on port $1 (Docker's own listener is an earlier Brody container,
# which compose replaces). On macOS the listener is com.docker.backend or OrbStack; on Linux docker-proxy.
port_taken_by_other() {
  local pid; pid="$(port_listener "$1")"
  [ -z "$pid" ] && return 1
  ps -o comm= -p "$pid" 2>/dev/null | grep -qiE 'docker|orb|colima|lima|qemu|vpnkit' && return 1
  return 0
}

# Starts the Docker engine when it is installed but not running, and waits until `docker info` answers (cold starts of
# Docker Desktop take 20 to 60 seconds; the first ever launch may show a licence or sign-in dialog, so the window is
# brought forward if the engine is still silent after a while).
start_docker() {
  local ctx name="" bring_forward=""
  ctx="$(docker context show 2>/dev/null)"
  if [ "$(uname)" = Darwin ]; then
    case "$ctx" in
      orbstack) open -Ra OrbStack 2>/dev/null && name="OrbStack" ;;
      colima*) command -v colima >/dev/null 2>&1 && name="Colima" ;;
      *) open -Ra Docker 2>/dev/null && name="Docker Desktop" ;;
    esac
    if [ -z "$name" ]; then
      if open -Ra Docker 2>/dev/null; then name="Docker Desktop"
      elif open -Ra OrbStack 2>/dev/null; then name="OrbStack"
      elif command -v colima >/dev/null 2>&1; then name="Colima"; fi
    fi
    case "$name" in
      "Docker Desktop") open -ga Docker; bring_forward="Docker" ;;
      OrbStack) open -ga OrbStack; bring_forward="OrbStack" ;;
      Colima) colima start >/dev/null 2>&1 & ;;
    esac
  elif command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files docker.service >/dev/null 2>&1; then
    name="the Docker service"
    say "Starting the Docker service (sudo may ask for your password)…"
    sudo systemctl start docker || name=""
  fi
  [ -n "$name" ] || fail "Docker is installed but not running, and it could not be started from here. Start Docker and run this again."

  printf 'Starting %s' "$name"
  local i
  for i in $(seq 1 180); do
    if docker_ready; then printf ' ready.\n'; return 0; fi
    # Still nothing after 45 seconds: Docker Desktop is probably waiting on a dialog. Show it.
    if [ "$i" -eq 45 ] && [ -n "$bring_forward" ]; then open -a "$bring_forward" 2>/dev/null; fi
    printf '.'; sleep 1
  done
  printf '\n'
  fail "$name did not become ready in 3 minutes. Open it, finish any sign-in or licence prompt, and run this again."
}

cmd_up() {
  command -v docker >/dev/null 2>&1 || fail "Docker is not installed. Install Docker Desktop (https://docs.docker.com/get-docker/ or 'brew install --cask docker'), or run Brody without Docker with 'start brody'."
  docker_ready || start_docker
  docker compose version >/dev/null 2>&1 || fail "'docker compose' is missing. Update Docker Desktop, or install the docker-compose-plugin package on Linux."

  # Port 80: fall back to 8080 when another program (a local web server, for example) has it.
  if [ -z "$(http_port)" ] && port_taken_by_other 80; then
    if port_taken_by_other 8080; then fail "ports 80 and 8080 are both in use by other programs. Set BRODY_HTTP_PORT=<free port> and run again."; fi
    export BRODY_HTTP_PORT=8080
    say "Port 80 is used by another program (pid $(port_listener 80)); Brody will answer on $(docker_url) instead. Set BRODY_HTTP_PORT to choose a port."
  fi
  # Port 3003: a local `start brody` and the container cannot both have it.
  if port_taken_by_other "$PORT"; then
    if healthy && ps -o comm= -p "$(port_listener "$PORT")" 2>/dev/null | grep -q node; then
      say "Stopping the local Brody on port $PORT so the Docker one can use it…"; cmd_stop
    else fail "port $PORT is in use by another program (pid $(port_listener "$PORT")). Stop it or set PORT=<other port>."; fi
  fi

  if docker image inspect brody:latest >/dev/null 2>&1; then say "Building the Brody image (only changed layers) and starting it…"
  else say "Building the Brody image for the first time (this takes a few minutes: it compiles the app and fetches Lean)…"; fi
  if ! docker compose up --build -d --wait --remove-orphans; then
    docker compose logs --tail 30 app >&2 2>/dev/null
    fail "Brody did not start in Docker. The last log lines are above; 'brody logs' shows more."
  fi

  URL="$(docker_url)"
  say "Brody is running in Docker: $URL"
  open_browser
}

cmd_down() {
  command -v docker >/dev/null 2>&1 && docker_ready || { say "Docker is not running, so no Brody container is either."; return 0; }
  if [ -z "$(docker compose ps -q app 2>/dev/null)" ]; then say "Brody is not running in Docker."; return 0; fi
  docker compose down --remove-orphans && say "Brody (Docker) stopped. Its data is kept in the brody-data volume."
}

for arg in "$@"; do [ "$arg" = "--no-open" ] && BRODY_OPEN=0; done

case "${1:-start}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  restart) cmd_stop; cmd_start ;;
  status) cmd_status ;;
  logs) cmd_logs "${2:-}" ;;
  open) BRODY_OPEN=1; if docker_running; then URL="$(docker_url)"; say "Brody is running in Docker: $URL"; open_browser; else cmd_start; fi ;;
  up|docker) cmd_up ;;
  down) cmd_down ;;
  -h|--help|help) sed -n '2,4p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) fail "unknown command '$1'. Use: start | stop | restart | status | logs | open | up | down  (add --no-open to skip the browser)" ;;
esac
