# 🟡 3D Maze — the NT 4.0 / 98 Screensaver, as a game

A playable remake of the **Windows NT 4.0 3D Maze screensaver**
(later shipped with Windows 98, 2000 and Me — never with Windows 95),
built with Three.js. Find the smiley face in the farthest cell of a
randomly generated brick maze — before the floating polyhedra flip the
world upside down under your feet.

▶ **Play it: https://k-olya.github.io/winmaze/**

![3D Maze gameplay](screenshot.png)

## Run it locally

No build step. Serve the folder and open it in a browser (textures and
the Three.js CDN need HTTP, not `file://`):

```sh
python3 -m http.server 8000
# → http://localhost:8000
```

## How faithful is it?

Checked against the reference video
`Windows 3D Maze Screensaver [oRL5durPleI]` frame by frame, and the
original bitmaps were recovered from the web:

- **Textures** — the original extracted screensaver bitmaps: 128px red
  brick (4 courses, running bond), 64px gold wood-grain floor, 33px
  acoustic-tile ceiling, plus the OpenGL-manual photo that replaces
  some wall segments. Sprites: the Windows **Start** button, rainbow
  **OpenGL** text, the yellow smiley goal, and the rat. Sources in
  `textures/` (converted from `assets/original/` BMPs, originally from
  [ibid-11962/Windows-95-3D-Maze-Screensaver](https://github.com/ibid-11962/Windows-95-3D-Maze-Screensaver)).
- **Walls rise** out of the floor when a maze starts and **sink** when
  you find the smiley — bricks keep their size as the wall grows.
- **Polyhedra** (tetrahedron, octahedron, icosahedron, dodecahedron)
  float and spin with stepped-grey faces; touching one flips the
  camera 180° about your facing direction (floor on top, ceiling on
  the bottom). While upside down, strafing and look stay
  screen-relative, and W/S stay forward/back. A second
  hit rights the world again.
- **The rat** wanders the maze on its own and is completely harmless.
- **Auto-play** is the original screensaver AI: a right-hand wall
  follower, cell by cell with smooth turns.
- Flat, unlit rendering, nearest-neighbour filtering. Full-res by
  default; toggle (**L**) to a chunky 480-wide internal buffer for the
  90s look.

## Controls

| Input | Action |
|---|---|
| **WASD / arrows** | Move (relative to view) |
| **Mouse** | Click the maze, then move — free look (pointer lock) |
| **Shift** | Run |
| **P** | Toggle auto-play |
| **Space** | Level the horizon |
| **R / Tab / L / F** | New maze / map overlay / low-res / fullscreen |
| **Touch — left half** | Virtual joystick: move |
| **Touch — right half** | Drag: look around |
| **Gamepad** | Left stick move · right stick look · **L3** toggle run · **R2** hold run · **Y** auto-play · **L1/Select** map · **Start** HUD · **X** help · **A** activate in menus · **B** level horizon |

Any manual input (keys, mouse drag, touch, stick) switches auto-play
off. Auto-play can be turned on or off at any time, including mid-maze.

## The game

- Reach the 😊 in the farthest cell to win. Walls sink, a new maze rises.
- Score starts at 10,000: −15 per second, −250 per polyhedron spin.
  While the map is shown, the time drain doubles (−30/sec).
- Best time per maze size is kept in `localStorage`.
- Sizes: 11×11 (quick), 15×15 (classic), 21×21 (marathon).

## Files

- `index.html` — Windows 95-styled HUD, start/win dialogs, help, minimap
- `src/main.js` — maze generation, rendering, all input, autopilot, game loop
- `textures/` — PNG textures/sprites used by the game
- `assets/original/` — the original BMP/PNG sources as downloaded
