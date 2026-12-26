# Physics Playground

A silly 1v1 contraption game. Build a machine, strap in your egg, and crack your rival's egg before they crack yours. First to 3 rounds wins.

## Play

**On one keyboard:** open `index.html` in a browser and press Space. There is nothing to install.

| | Player 1 (red) | Player 2 (blue) |
|---|---|---|
| Move cursor | W A S D | Arrow keys |
| Change part | Q | , |
| Place / remove | E | . |
| Rotate | R | / |
| Test / fire | F | Enter |

Space holds to finish building early, or skips a replay. P pauses, M mutes, Esc leaves, and R starts a rematch when the match is over.

**Over the internet:** both players open the game. One presses O and shares the room code; the other presses J and types it. The browsers connect to each other directly. The free public PeerJS server introduces them, so you need no account. Some strict networks block direct connections. `?broker=host:port/path` uses your own PeerJS server instead.

**On a local network:** start `PhysicsPlayground.exe` on both Windows computers and press L on each. The copies find each other, with nothing to type or install. If Windows asks about its firewall, choose Allow. If only one computer has the app, open the address it shows in a browser on the other one. On Mac or Linux, `npm run lan` does the same job with [Node.js](https://nodejs.org). None of this uses the internet.

Online, each player can use either set of keys. The host is red and the guest is blue.

## Rules

1. **Build, 60s.** Up to 12 parts. Fire starts a test drive, fires, then resets.
2. **Clash, 20s.** Machines drive themselves. Your fire key works once and sets off every spring glove and rocket you have. The first egg to crack loses; if both survive, the less damaged egg wins. Equal damage replays the round.
3. **Rework, 20s.** Swap up to 3 parts, then clash again.

## Tinker

Physics and rules values are in [js/constants.js](js/constants.js). How the code fits together is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Run the tests with `npm test`.

`npm run build:exe` builds `dist/PhysicsPlayground.exe` on any system. The exe is Node.js with the game packed inside, and it opens the game in an Edge window.
