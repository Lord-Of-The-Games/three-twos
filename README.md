# Three Twos

A fully playable build of **Three Twos** — the shedding card game derived from Big Two,
by Eric Hautemont — for 3–4 players, in two modes off one shared rules engine.

This is a **public, self-contained** repo whose only job is to *host the game*. (It was
lifted out of the private `bgl-ux` design repo so the game can be served publicly on its
own, without exposing unrelated design work.)

## Play

- **Online (play with friends):** https://lord-of-the-games.github.io/three-twos/online.html
  Peer-to-peer over WebRTC. Host a table, share the 4-letter room code, friends open the
  same link and enter the code. Empty seats fill with AI.
- **vs-AI (solo):** https://lord-of-the-games.github.io/three-twos/

## Files

- `online.html` — peer-to-peer networked human play (host-authoritative, per-seat redacted
  views, lobby + room codes, live connection status, TURN relay fallback so it works through
  strict/office wifi).
- `index.html` — single-file vs-AI build.
- `lib/three-twos-engine.js` — the pure, no-DOM rules engine both modes consume: deck, combo
  classification, `beats()` / `legalPlays()`, AI, and scoring.

Both pages load PeerJS from a CDN and reference the engine at `lib/three-twos-engine.js`.
No build step — open a page in a browser and it works.
