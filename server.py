import json
import math
import os
import sqlite3
import threading
import time
import uuid
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DEADSHOT_DB", os.path.join(ROOT, "deadshot.db"))
LOCK = threading.RLock()
HOST = os.environ.get("DEADSHOT_HOST", "127.0.0.1")
PORT = int(os.environ.get("DEADSHOT_PORT", "4173"))
MAX_MATCH_CAPACITY = 8
LAST_ACTION = {}
LAST_UPDATE = {}


def database():
    connection = sqlite3.connect(DB_PATH, timeout=5)
    connection.row_factory = sqlite3.Row
    return connection


with database() as db:
    db.execute("""
        CREATE TABLE IF NOT EXISTS players (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            region TEXT NOT NULL,
            match_id TEXT,
            x REAL DEFAULT 0,
            y REAL DEFAULT 1.68,
            z REAL DEFAULT 15.4,
            yaw REAL DEFAULT 0,
            pitch REAL DEFAULT 0,
            health INTEGER DEFAULT 100,
            armor INTEGER DEFAULT 50,
            kills INTEGER DEFAULT 0,
            deaths INTEGER DEFAULT 0,
            last_seen REAL DEFAULT 0
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS matches (
            id TEXT PRIMARY KEY,
            region TEXT NOT NULL,
            mode TEXT NOT NULL,
            map_name TEXT NOT NULL,
            capacity INTEGER NOT NULL,
            status TEXT NOT NULL,
            created_at REAL NOT NULL,
            ends_at REAL NOT NULL
        )
    """)
    db.commit()


def ensure_match():
    now = time.time()
    with database() as db:
        row = db.execute("""
            SELECT * FROM matches
            WHERE status='live' AND ends_at>? AND capacity=? AND
                  (SELECT COUNT(*) FROM players WHERE match_id=matches.id AND last_seen>?) < capacity
            ORDER BY created_at DESC LIMIT 1
        """, (now, MAX_MATCH_CAPACITY, now - 20)).fetchone()
        if row:
            return dict(row)
        match_id = str(uuid.uuid4())
        db.execute("""
            INSERT INTO matches(id, region, mode, map_name, capacity, status, created_at, ends_at)
            VALUES (?, 'local', 'FFA', 'Neon District', ?, 'live', ?, ?)
        """, (match_id, MAX_MATCH_CAPACITY, now, now + 600))
        db.commit()
        return {
            "id": match_id, "region": "local", "mode": "FFA", "map_name": "Neon District",
            "capacity": MAX_MATCH_CAPACITY, "status": "live", "created_at": now, "ends_at": now + 600
        }


def active_matches():
    now = time.time()
    with database() as db:
        matches = db.execute("SELECT * FROM matches WHERE status='live' AND ends_at>?", (now,)).fetchall()
        result = []
        for match in matches:
            players = db.execute(
                "SELECT COUNT(*) FROM players WHERE match_id=? AND last_seen>? ",
                (match["id"], now - 20)
            ).fetchone()[0]
            result.append({
                "id": match["id"],
                "region": match["region"],
                "mode": match["mode"],
                "map": match["map_name"],
                "capacity": match["capacity"],
                "players": players
            })
        return [match for match in result if match["players"] > 0]


class DeadshotHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, format, *args):
        if "/api/" not in format:
            super().log_message(format, *args)

    def json_response(self, data, status=200):
        body = json.dumps(data, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        if length > 65536:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return {}

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/status":
            matches = active_matches()
            now = time.time()
            with database() as db:
                online = db.execute("SELECT COUNT(*) FROM players WHERE last_seen>?", (now - 20,)).fetchone()[0]
            self.json_response({
                "onlinePlayers": online,
                "activeMatches": len(matches),
                "availableServers": 1,
                "region": "local",
                "matches": matches,
                "matchSizes": [MAX_MATCH_CAPACITY]
            })
            return
        if path.startswith("/api/match/state"):
            query = urlparse(self.path).query
            player_id = dict(part.split("=", 1) for part in query.split("&") if "=" in part).get("player")
            if not player_id:
                self.json_response({"error": "player is required"}, 400)
                return
            now = time.time()
            with database() as db:
                me = db.execute("SELECT * FROM players WHERE id=?", (player_id,)).fetchone()
                if not me:
                    self.json_response({"error": "unknown player"}, 404)
                    return
                db.execute("UPDATE players SET last_seen=? WHERE id=?", (now, player_id))
                db.commit()
                match = db.execute("SELECT * FROM matches WHERE id=?", (me["match_id"],)).fetchone()
                rows = db.execute("""
                    SELECT * FROM players WHERE match_id=? AND last_seen>? ORDER BY kills DESC, name ASC
                """, (me["match_id"], now - 20)).fetchall()
            self.json_response({
                "match": dict(match) if match else None,
                "serverTime": now,
                "players": [dict(row) for row in rows],
                "you": dict(me)
            })
            return
        super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        body = self.read_json()
        if path == "/api/match/join":
            with LOCK:
                match = ensure_match()
                now = time.time()
                player_id = str(uuid.uuid4())
                name = str(body.get("name", "GUEST")).strip().upper()[:14] or "GUEST"
                spawn = [
                    (-5, 14.7), (5, -14.7), (-14.7, -5), (14.7, 5),
                    (-11.5, 11.5), (11.5, -11.5), (-11.5, -11.5), (11.5, 11.5)
                ]
                with database() as db:
                    count = db.execute("SELECT COUNT(*) FROM players WHERE match_id=?", (match["id"],)).fetchone()[0]
                    sx, sz = spawn[min(count, len(spawn) - 1)]
                    yaw = math.atan2(sx, sz)
                    db.execute("""
                        INSERT INTO players(id, name, region, match_id, x, y, z, yaw, pitch, health, armor, kills, deaths, last_seen)
                        VALUES (?, ?, 'local', ?, ?, 1.68, ?, ?, 0, 100, 50, 0, 0, ?)
                    """, (player_id, name, match["id"], sx, sz, yaw, now))
                    db.commit()
                self.json_response({
                    "playerId": player_id,
                    "matchId": match["id"],
                    "region": "local",
                    "spawn": {"x": sx, "y": 1.68, "z": sz, "yaw": yaw},
                    "capacity": match["capacity"]
                })
            return
        if path == "/api/match/leave":
            player_id = str(body.get("playerId", "")).strip()
            if not player_id:
                self.json_response({"error": "playerId is required"}, 400)
                return
            with LOCK, database() as db:
                row = db.execute("SELECT match_id FROM players WHERE id=?", (player_id,)).fetchone()
                db.execute("DELETE FROM players WHERE id=?", (player_id,))
                if row and row["match_id"]:
                    remaining = db.execute(
                        "SELECT COUNT(*) FROM players WHERE match_id=? AND last_seen>?",
                        (row["match_id"], time.time() - 20)
                    ).fetchone()[0]
                    if remaining == 0:
                        db.execute("UPDATE matches SET status='ended' WHERE id=?", (row["match_id"],))
                db.commit()
            self.json_response({"ok": True})
            return
        if path == "/api/match/update":
            player_id = str(body.get("playerId", "")).strip()
            if not player_id:
                self.json_response({"error": "playerId is required"}, 400)
                return
            now = time.time()
            try:
                x, y, z = (float(body[key]) for key in ("x", "y", "z"))
                yaw, pitch = float(body["yaw"]), float(body["pitch"])
                if not all(math.isfinite(value) for value in (x, y, z, yaw, pitch)):
                    raise ValueError()
            except (KeyError, ValueError, TypeError):
                self.json_response({"error": "finite position and rotation values are required"}, 400)
                return
            x = max(-18.5, min(18.5, x))
            y = max(1.68, min(5, y))
            z = max(-18.5, min(18.5, z))
            yaw %= math.tau
            pitch = max(-1.32, min(1.32, pitch))
            with LOCK, database() as db:
                row = db.execute("SELECT * FROM players WHERE id=?", (player_id,)).fetchone()
                if not row or row["last_seen"] < now - 20:
                    self.json_response({"error": "unknown or expired player"}, 404)
                    return
                monotonic = time.monotonic()
                if monotonic - LAST_UPDATE.get(player_id, 0) < .02:
                    self.json_response({"error": "position update rate exceeded"}, 429)
                    return
                elapsed = max(.01, now - row["last_seen"])
                distance = math.sqrt((x - row["x"]) ** 2 + (z - row["z"]) ** 2)
                if distance > min(22, elapsed * 13 + .65):
                    self.json_response({"error": "movement speed exceeded"}, 400)
                    return
                LAST_UPDATE[player_id] = monotonic
                db.execute("""
                    UPDATE players SET x=?, y=?, z=?, yaw=?, pitch=?, last_seen=? WHERE id=?
                """, (x, y, z, yaw, pitch, now, player_id))
                db.commit()
            self.json_response({"ok": True})
            return
        if path == "/api/match/action":
            player_id = str(body.get("playerId", "")).strip()
            target_id = str(body.get("targetId", "")).strip()
            kind = str(body.get("kind", "shot")).strip()
            if not player_id or kind not in ("rifle", "shotgun"):
                self.json_response({"error": "playerId and a valid weapon kind are required"}, 400)
                return
            try:
                yaw = float(body["yaw"])
                pitch = float(body["pitch"])
                if not math.isfinite(yaw) or not math.isfinite(pitch):
                    raise ValueError()
            except (KeyError, ValueError, TypeError):
                self.json_response({"error": "finite yaw and pitch are required"}, 400)
                return
            now = time.time()
            monotonic = time.monotonic()
            result = {"kind": kind, "hit": False}
            with LOCK:
                with database() as db:
                    shooter = db.execute("SELECT * FROM players WHERE id=?", (player_id,)).fetchone()
                    if not shooter or shooter["last_seen"] < now - 20:
                        self.json_response({"error": "unknown or expired player"}, 404)
                        return
                    if monotonic - LAST_ACTION.get(player_id, 0) < .075:
                        self.json_response({"error": "weapon fire rate exceeded"}, 429)
                        return
                    LAST_ACTION[player_id] = monotonic
                    if target_id:
                        target = db.execute(
                            "SELECT * FROM players WHERE id=? AND match_id=? AND last_seen>?",
                            (target_id, shooter["match_id"], now - 20)
                        ).fetchone()
                        if target:
                            dx = target["x"] - shooter["x"]
                            dz = target["z"] - shooter["z"]
                            distance = math.hypot(dx, dz)
                            wanted_yaw = math.atan2(-dx, -dz)
                            yaw_error = abs(math.atan2(math.sin(yaw - wanted_yaw), math.cos(yaw - wanted_yaw)))
                            wanted_pitch = math.atan2(target["y"] - shooter["y"], max(distance, .01))
                            pitch_error = abs(pitch - wanted_pitch)
                            yaw_tolerance = math.atan2(.72, max(distance, .01)) + .025
                            pitch_tolerance = math.atan2(.82, max(distance, .01)) + .035
                            if distance < 35 and yaw_error <= yaw_tolerance and pitch_error <= pitch_tolerance:
                                damage = 24 if kind == "rifle" else 12
                                health = max(0, target["health"] - damage)
                                if health == 0:
                                    db.execute("UPDATE players SET health=100, deaths=deaths+1, x=?, z=? WHERE id=?",
                                               ((-15.4 if target["x"] > 0 else 15.4),
                                                (-15.4 if target["z"] > 0 else 15.4),
                                                target["id"]))
                                    db.execute("UPDATE players SET kills=kills+1, last_seen=? WHERE id=?",
                                               (now, player_id))
                                else:
                                    db.execute("UPDATE players SET health=? WHERE id=?", (health, target["id"]))
                                db.execute("UPDATE players SET last_seen=? WHERE id=?", (now, player_id))
                                db.commit()
                                result.update({"hit": True, "targetId": target_id, "health": health})
            self.json_response(result)
            return
        self.json_response({"error": "unknown endpoint"}, 404)


def cleanup_loop():
    while True:
        time.sleep(15)
        now = time.time()
        with database() as db:
            db.execute("DELETE FROM players WHERE last_seen<?", (now - 45,))
            db.execute("UPDATE matches SET status='ended' WHERE ends_at<?", (now,))
            db.commit()


if __name__ == "__main__":
    threading.Thread(target=cleanup_loop, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), DeadshotHandler)
    print(f"DEADSHOT 2 server: http://{HOST}:{PORT}", flush=True)
    server.serve_forever()
