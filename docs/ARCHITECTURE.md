# How the code fits together

No build step and no server: `index.html` loads plain scripts in order, so double-clicking it works from `file://`.
Every script is `(function (PP) { 'use strict'; ... })(globalThis.PP = globalThis.PP || {});`.
All files except the drawing and sound ones also load in Node (`require`) for tests.

Load order: `vendor/planck.min.js`, `js/constants.js`, `js/blueprint.js`, `js/sim.js`, `js/art.js`, `js/fx.js`, `js/ui.js`, `js/audio.js`, `js/net.js`, `js/game.js`.

## Conventions
- World: metres, +x right, +y up, ground at y = 0, angles counter-clockwise in radians.
- Blueprints always face right (forward = +x). Player 2 is mirrored (`facing = -1`) when simulated or drawn.
- Part `rot`: glove and rocket turn 90 degrees per step (0 = punches / pushes forward, 1 = up, 2 = back, 3 = down). A rocket's nozzle is opposite its push. Plank turns 45 degrees per step (0 = flat, 1 = "/", 2 = upright, 3 = "\"). See `Blueprint.angle`.
- Canvas is 1600x900 logical pixels (`PP.VIEW`). A `view` is `{ ox, oy, ppu, clip: {x,y,w,h} }`; `px = ox + x*ppu`, `py = oy - y*ppu`.

## sim.js
`PP.createSim({ machines: [{ owner, blueprint, x, facing }], halfW, dummy })` returns:
- `step()` one fixed `PHYS.DT`; `drive` (bool, wheels powered); `armed` (bool, damage counts)
- `fire(owner)` true the first time only; `fired[owner]`
- `time`, `eggs[owner] = { damage (0..100 float), cracked, crackTime, bestHit: { t, amount, x, y } | null }`
- `drainEvents()` array of events since the last call
- `snapshot()` plain data, safe to keep: `{ t, ents: [ent], eggs: [egg] }`

`ent = { id, type, owner, facing, rot, x, y, a, hurt, loose, thrust, ext, glow }`
- type: `base` (3 cells wide, centred), `plank`, `plankHalf` (`side` -1|1: which end of the plank), `wheel`, `glove` (housing), `fist`, `rocket`, `dummy` (1.2 x 2.2 practice sandbag, owner -1)
- `a` is body rotation from its upright pose. Draw: translate, rotate(-a), scale(facing, 1), then rotate by `-Blueprint.angle(type, rot)`.
- For `fist`, x/y is the fist centre and `ax, ay` is the housing centre it is tethered to (draw the spring between); `cut` = tether broken.
- `hurt` 0..1 cracks showing, `thrust` 0..1 rocket burning, `spent` rocket used, `loose` no longer attached to the base.

`egg = { owner, facing, x, y, a, damage, cracked, seated, fear (0..1), vx, vy }`

Events all have `t, x, y`: `hit {strength 0..1, a, b (types)}`, `snap {owner}` (plank broke), `detach {owner, part}`, `punch {owner, dx, dy}`, `rocket {owner}` (ignition), `rocketEnd {owner}`, `eggHit {owner, amount, damage}`, `eggLoose {owner}`, `eggCrack {owner}`.

## art.js - world drawing
- `PP.Art.part(ctx, ent)` draws a part at the origin in unit space (1 unit = 1 cell, canvas y down, forward = +x, before its own `rot`, which this function applies). Used by both the world and the build grid.
- `PP.Art.egg(ctx, egg, time)` same space; face shows `fear`, damage and cracks.
- `PP.Art.arena(ctx, view, halfW, time)` sky, playground backdrop, floor, walls (works for the arena and the small test yards)
- `PP.Art.world(ctx, view, snap, time)` all ents and eggs of a snapshot

## fx.js - particles and shake
- `const fx = PP.createFX()`; `fx.events(list)`, `fx.update(dt, snap)`, `fx.draw(ctx, view)`, `fx.shake` -> `{ x, y, a }` in pixels/radians, `fx.clear()`

## ui.js - everything drawn over the world, reads the game state `G`
- `PP.UI.title(ctx, G)`, `PP.UI.build(ctx, G)` (build and rework, whole screen; for a player who is testing it draws the panel frame around `PP.UI.yardView(owner)` after game.js has drawn the yard), `PP.UI.hud(ctx, G)`, `PP.UI.ready(ctx, G)`, `PP.UI.replay(ctx, G)`, `PP.UI.result(ctx, G)`, `PP.UI.over(ctx, G)`, `PP.UI.pause(ctx, G)`
- `PP.UI.yardView(owner)` returns the `view` for that player's half-screen test yard

## audio.js
- `PP.Audio.unlock()`, `.muted`, `.toggleMute()`, `.events(list, rate)` (rate < 1 in slow motion), `.ui(name)` with `move, pick, place, remove, rotate, deny, test, reset, tick, go, win, draw, match, start`, `.thrust(level 0..1)` continuous rocket noise

## game.js - input, phases, loop
`G = { phase, time, phaseT, timeLeft, round, score: [0,0], players: [P, P], sim, snap, result, paused, hold, lobby, net }`
- phase: `title` > `build` > `ready` > `clash` > `aftermath` > `replay` > `result` > (`rework` | `ready` on a draw | `over`)
- `P = { owner, cursor: {c, r} (blueprint space), part (index in PP.PARTS), rot, blueprint, baseline (blueprint at start of rework), test: { sim, snap, fx, fired } | null, msg: { text, t } | null, wins }`
- `result = { winner: 0 | 1 | -1, reason: 'crack' | 'damage' | 'draw' | 'double', damage: [int, int] }`
- `hold` 0..1: Space held to end building early
- `PP.game = { G, start(), advance(seconds), press(code), release(code) }` lets tests drive the game without real time
- On the title: Space plays on one keyboard, O hosts online, J joins with a code, L plays over LAN.
- `sim` in `test` and in `G` is missing or a stub `{ fired }` on an online guest; draw from the snapshots.
- Common keys: Space start / skip replay / hold to finish building, R rematch when the match is over, Esc title, P pause, M mute.
- In build: fire key starts a test, again fires, again resets; the place key also resets.

## Online play: net.js and lan-server.js
The host runs the whole game and is always red. The guest is always blue: it sends key actions and draws what it is sent. There is no lockstep, because browsers round trigonometry differently and the two physics worlds would drift apart.

| Message | From | Channel | Contents |
| --- | --- | --- | --- |
| `hi`, `ok`, `no` | both | reliable | handshake with `N.VERSION`; bump it whenever a message changes |
| `s` | host | may be dropped | a complete picture, about 30 per second: phase, timers, players, snapshots, replay camera |
| `e` | host | reliable | sim events and interface sounds, each sent once |
| `i` | guest | reliable | `{ a: action, d: 1 or 0 }`; the host always applies it to player 2 |
| `p`, `bye` | both | reliable | ping (says if the tab is hidden) and leaving; a second `p` without that goes on the channel that may drop |

- The guest draws `N.DELAY` seconds behind and blends between two pictures only when their `ep` (phase counter) matches. `f` tells it when to start fresh effects. Cursors and parts come from the newest picture so building feels quick.
- **A new snapshot field needs adding to `packEnt` / `readEnt`** (or the egg versions), otherwise online guests never see it.
- Decoders rebuild every message field by field and return `null` for anything odd. Never use a received object directly.
- Online, both key sets control your own machine, and finishing the build early or skipping a replay takes both players.
- 1.5 s of silence, or a hidden tab, freezes the match and shows "Rival is away". 8 s of silence ends it.
- **Internet:** `vendor/peerjs.min.js`, loaded only when needed. The public server `0.peerjs.com` introduces the browsers, then they talk directly over WebRTC. Use `?broker=host:port/path` for your own PeerServer, and `?join=CODE` as an invite link.
- **LAN:** `npm run lan` (Node 18 or newer, nothing to install) serves the game and relays messages over a WebSocket. The first player to press L hosts; the second joins them. It serves only `index.html`, `js/*.js` and `vendor/*.js`, and play works only from an IP address or a local name (`localhost`, `my-pc`, `my-pc.local`), so other web sites can't reach it.

## The Windows app and finding each other on a LAN
- `app.js` runs `lan-server.js` with the game's files packed inside the exe, then opens `http://localhost:<port>` in an Edge (or Chrome) app window with its own profile. Closing that window stops the exe. `tools/build-exe.js` packs it into the official Windows Node.js build.
- `lan-find.js`: a copy with a waiting player asks "anyone waiting?" by UDP broadcast on port 47810, and copies with a waiting player answer with their game port.
- The copy with the larger random id then connects to `/play?join=<id>` on the other and passes its browser's WebSocket bytes straight through. If that fails (a firewall, say), the other copy tries the opposite way. The page doesn't notice any of this: it only sees `!host`, `!guest`, `!open` as usual, though `!guest` can now follow `!host`.
- `test/exe.smoke.js` checks the built exe on a real Windows machine, through `.github/workflows/windows.yml`.
