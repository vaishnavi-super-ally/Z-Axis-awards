# DEADSHOT 2 — Competitive Arena

**DEADSHOT 2** is an original first-person 3D arena-shooter with a red/blue competitive presentation. Drop into Neon District for an offline training run or join a real eight-player local Free For All.

## Play

Run `python server.py`, then open `http://127.0.0.1:4173/` in a WebGL-capable modern desktop browser. Press **Join Local Match** to connect multiple browser tabs or computers on the same host. The server provides guest identities, separate capacity-limited match instances, player-presence heartbeats, position snapshots, basic movement/fire-rate bounds, and server-checked hits. No build step or package installation is required; the pinned Three.js engine is included under `vendor/`.

Run the API integration tests with `python -m unittest discover -s tests -v`.

- **WASD / arrow keys** — move
- **Mouse** — aim
- **Left click** — fire
- **R** — reload
- **1 / 2** — switch between the automatic rifle and shotgun
- **Shift** — sprint
- **Space** — jump
- **Tab** — show the local training scoreboard
- **Escape** — release the mouse and pause

The WebGL arena uses real perspective 3D geometry, original weapon models, first-person controls, hitscan gunplay, a reactive HUD, lighting, fog, and shadows. Offline practice drones are clearly identified and absent from live multiplayer matches. Counts and ping are read from the running local service; they are not simulated. SQLite match allocation and 500 ms HTTP snapshots are for development and local network testing, not a production or globally hosted game service. There are no accounts, regional servers, Redis/PostgreSQL deployment, or large-scale load-test results. Weapon sound effects are synthesized locally and can be muted. The vendored Three.js engine is distributed under the MIT license; see `vendor/THREE-LICENSE.txt`.