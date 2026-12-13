import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class MultiplayerServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        self.base = f"http://127.0.0.1:{self.port}"
        env = os.environ.copy()
        env["DEADSHOT_HOST"] = "127.0.0.1"
        env["DEADSHOT_PORT"] = str(self.port)
        env["DEADSHOT_DB"] = os.path.join(self.temp.name, "test.db")
        self.process = subprocess.Popen(
            [sys.executable, os.path.join(ROOT, "server.py")],
            cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        for _ in range(100):
            try:
                self.request("/api/status")
                break
            except (ConnectionError, OSError, URLError):
                if self.process.poll() is not None:
                    self.fail("The multiplayer server exited during startup.")
                time.sleep(.05)
        else:
            self.fail("The multiplayer server did not start.")

    def tearDown(self):
        self.process.terminate()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=5)
        self.temp.cleanup()

    def request(self, path, body=None):
        headers = {}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = Request(self.base + path, data=data, headers=headers)
        try:
            with urlopen(request, timeout=3) as response:
                return response.status, json.loads(response.read())
        except HTTPError as error:
            with error:
                return error.code, json.loads(error.read())

    def join(self, name):
        status, result = self.request("/api/match/join", {"name": name})
        self.assertEqual(status, 200)
        return result

    def test_match_status_reports_connected_players_and_capacity(self):
        self.assertEqual(self.request("/api/status")[1]["onlinePlayers"], 0)
        guests = [self.join(f"guest-{i}") for i in range(9)]
        self.assertEqual(len({guest["matchId"] for guest in guests[:8]}), 1)
        self.assertNotEqual(guests[0]["matchId"], guests[8]["matchId"])
        status, snapshot = self.request("/api/status")
        self.assertEqual(status, 200)
        self.assertEqual(snapshot["onlinePlayers"], 9)
        self.assertEqual(snapshot["activeMatches"], 2)
        self.assertEqual([match["players"] for match in snapshot["matches"]], [8, 1])

    def test_position_updates_are_visible_and_checked(self):
        guest = self.join("MOVER")
        status, _ = self.request("/api/match/update", {
            "playerId": guest["playerId"], "x": -4.7, "y": 1.68, "z": 14.7, "yaw": .25, "pitch": 0
        })
        self.assertEqual(status, 200)
        status, snapshot = self.request(f"/api/match/state?player={guest['playerId']}")
        self.assertEqual(status, 200)
        self.assertEqual(snapshot["players"][0]["x"], -4.7)
        self.assertEqual(snapshot["players"][0]["yaw"], .25)
        status, _ = self.request("/api/match/update", {
            "playerId": guest["playerId"], "x": 1e100, "y": 1.68, "z": 15.4, "yaw": 0, "pitch": 0
        })
        self.assertEqual(status, 400)

    def test_hits_require_another_player_in_the_same_match_and_correct_aim(self):
        shooter = self.join("SHOOTER")
        target = self.join("TARGET")
        aim = shooter["spawn"]["yaw"]
        body = {"playerId": shooter["playerId"], "targetId": target["playerId"], "kind": "rifle", "yaw": aim + 3.14, "pitch": 0}
        status, result = self.request("/api/match/action", body)
        self.assertEqual(status, 200)
        self.assertFalse(result["hit"])
        status, _ = self.request("/api/match/action", body)
        self.assertEqual(status, 429)
        time.sleep(.085)
        body["yaw"] = aim
        status, result = self.request("/api/match/action", body)
        self.assertEqual(status, 200)
        self.assertTrue(result["hit"])
        self.assertEqual(result["health"], 76)
        status, _ = self.request("/api/match/leave", {"playerId": target["playerId"]})
        self.assertEqual(status, 200)
        time.sleep(.085)
        status, result = self.request("/api/match/action", body)
        self.assertEqual(status, 200)
        self.assertFalse(result["hit"])

    def test_leaving_removes_presence_and_closes_empty_matches(self):
        guest = self.join("LEAVING")
        status, result = self.request("/api/match/leave", {"playerId": guest["playerId"]})
        self.assertEqual(status, 200)
        self.assertTrue(result["ok"])
        _, snapshot = self.request("/api/status")
        self.assertEqual(snapshot["onlinePlayers"], 0)
        self.assertEqual(snapshot["activeMatches"], 0)


if __name__ == "__main__":
    unittest.main()
