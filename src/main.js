import * as THREE from 'three';

/* ============================================================
   3D Maze — Windows NT 4.0 screensaver, playable. Three.js.
   Authentic bits (from the original / reference video):
   red-brick walls (4 courses, 128px), gold wood-grain floor,
   acoustic-tile ceiling, walls RISE from the floor at start and
   sink at the goal, right-hand-rule autopilot, floating grey
   polyhedra that flip the camera 180°, billboard sprites
   (OpenGL text, START, smiley goal, rat), some walls textured
   with the OpenGL-manual photo instead of brick, flat unlit
   rendering, pixelated low-res look.
   ============================================================ */

const CELL = 2, WALL_H = 2, EYE = 1.0, RADIUS = 0.32;
// Polyhedron hit radius (XZ). Larger than the 0.55 visual radius + player
// radius, so hugging a wall in the polyhedron's own cell (closest point
// 0.68 from the centre) still triggers; wallBetween() keeps it from
// reaching through a wall into the neighbouring cell.
const POLY_HIT_R = 1.15;
const DIRS = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] }; // [dx,dz]; N = -z
const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };
const $ = id => document.getElementById(id);

/* ---------- renderer / scene ---------- */
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 200);
camera.rotation.order = 'YXZ';

let lowRes = false;
function applyResolution() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  let iw, ih;
  if (lowRes) { iw = 480; ih = Math.round(iw / camera.aspect); if (ih < 240) { ih = 240; iw = Math.round(ih * camera.aspect); } }
  else { const dpr = Math.min(window.devicePixelRatio || 1, 2); iw = Math.round(w * dpr); ih = Math.round(h * dpr); }
  renderer.setPixelRatio(1);
  renderer.setSize(iw, ih, false); // CSS keeps canvas at 100% x 100%
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', applyResolution);

/* ---------- textures (original bitmaps, Nearest = chunky) ---------- */
function loadTex(path, repeat = false) {
  const t = new THREE.TextureLoader().load(path);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const wallTex = loadTex('textures/wall.png');
const floorTex = loadTex('textures/floor.png', true);
const ceilTex = loadTex('textures/ceiling2.png', true);
const picTex = loadTex('textures/pic.png');
const brickMat = new THREE.MeshBasicMaterial({ map: wallTex, side: THREE.DoubleSide });
const picMat = new THREE.MeshBasicMaterial({ map: picTex, side: THREE.DoubleSide });

/* ---------- maze generation: recursive backtracker ---------- */
let N = 15, grid = null, startCell = null, goalCell = null;
function genMaze(n) {
  N = n;
  grid = Array.from({ length: n }, () => Array.from({ length: n }, () => ({ N: 1, E: 1, S: 1, W: 1, seen: 0 })));
  const stack = [[0, 0]]; grid[0][0].seen = 1;
  while (stack.length) {
    const [x, z] = stack[stack.length - 1];
    const opts = Object.entries(DIRS).filter(([d, [dx, dz]]) => {
      const nx = x + dx, nz = z + dz;
      return nx >= 0 && nz >= 0 && nx < n && nz < n && !grid[nz][nx].seen;
    });
    if (!opts.length) { stack.pop(); continue; }
    const [d, [dx, dz]] = opts[(Math.random() * opts.length) | 0];
    grid[z][x][d] = 0; grid[z + dz][x + dx][OPP[d]] = 0;
    grid[z + dz][x + dx].seen = 1; stack.push([x + dx, z + dz]);
  }
  // goal = farthest cell from start by BFS
  const dist = Array.from({ length: n }, () => Array(n).fill(-1));
  const q = [[0, 0]]; dist[0][0] = 0;
  while (q.length) { const [x, z] = q.shift();
    for (const [d, [dx, dz]] of Object.entries(DIRS))
      if (!grid[z][x][d] && dist[z + dz]?.[x + dx] < 0) { dist[z + dz][x + dx] = dist[z][x] + 1; q.push([x + dx, z + dz]); } }
  let best = [0, 0];
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) if (dist[z][x] > dist[best[1]][best[0]]) best = [x, z];
  startCell = [0, 0]; goalCell = best;
}
const OX = () => -(N - 1) * CELL / 2;                       // world x of cell 0 centre
const cellX = cx => OX() + cx * CELL, cellZ = cz => OX() + cz * CELL;
const posToCell = x => Math.max(0, Math.min(N - 1, Math.round((x - OX()) / CELL)));
const isOpen = (cx, cz, d) => cx >= 0 && cz >= 0 && cx < N && cz < N && !grid[cz][cx][d];

/* ---------- world building ---------- */
const world = new THREE.Group(); scene.add(world);
let wallMeshes = [], polyhedra = [], sprites = {}, rat = null, floorMesh = null, ceilMesh = null;
const basePlane = new THREE.PlaneGeometry(CELL, WALL_H); basePlane.translate(0, WALL_H / 2, 0);

function buildWorld() {
  while (world.children.length) { const c = world.children.pop(); c.geometry?.dispose?.(); world.remove(c); }
  wallMeshes = []; polyhedra = []; sprites = {};
  const seg = []; // unique wall segments
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    if (grid[z][x].N) seg.push({ horiz: true,  ax: cellX(x) - CELL / 2, az: cellZ(z) - CELL / 2, bx: cellX(x) + CELL / 2, bz: cellZ(z) - CELL / 2 });
    if (grid[z][x].W) seg.push({ horiz: false, ax: cellX(x) - CELL / 2, az: cellZ(z) - CELL / 2, bx: cellX(x) - CELL / 2, bz: cellZ(z) + CELL / 2 });
    if (z === N - 1 && grid[z][x].S) seg.push({ horiz: true,  ax: cellX(x) - CELL / 2, az: cellZ(z) + CELL / 2, bx: cellX(x) + CELL / 2, bz: cellZ(z) + CELL / 2 });
    if (x === N - 1 && grid[z][x].E) seg.push({ horiz: false, ax: cellX(x) + CELL / 2, az: cellZ(z) - CELL / 2, bx: cellX(x) + CELL / 2, bz: cellZ(z) + CELL / 2 });
  }
  // a few walls carry the OpenGL-manual photo instead of brick (as in the original)
  const picWalls = new Set();
  while (picWalls.size < Math.min(6, seg.length / 8)) picWalls.add((Math.random() * seg.length) | 0);
  seg.forEach((s, i) => {
    const geo = basePlane.clone();
    const m = new THREE.Mesh(geo, picWalls.has(i) ? picMat : brickMat);
    m.position.set((s.ax + s.bx) / 2, 0, (s.az + s.bz) / 2);
    if (!s.horiz) m.rotation.y = Math.PI / 2;
    world.add(m);
    wallMeshes.push({ mesh: m, geo, seg: s, origUV: Array.from(geo.attributes.uv.array) });
  });
  floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(N * CELL, N * CELL),
    new THREE.MeshBasicMaterial({ map: floorTex }));
  floorMesh.rotation.x = -Math.PI / 2; floorMesh.position.set(OX() + (N - 1) * CELL / 2, 0, OX() + (N - 1) * CELL / 2);
  floorTex.repeat.set(N, N); world.add(floorMesh);
  ceilMesh = floorMesh.clone();
  ceilMesh.rotation.x = Math.PI / 2; ceilMesh.position.y = WALL_H;
  ceilMesh.material = new THREE.MeshBasicMaterial({ map: ceilTex }); ceilTex.repeat.set(N, N);
  world.add(ceilMesh);
  placePolyhedra(); placeSprites(); buildRat();
  setWallFrac(0);
}

/* walls rise / sink: scale + clip UV so bricks keep their size */
function setWallFrac(f) {
  const frac = Math.max(0.001, Math.min(1, f));
  for (const w of wallMeshes) {
    w.mesh.scale.y = frac;
    const uv = w.geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, w.origUV[i * 2 + 1] * frac);
    uv.needsUpdate = true;
  }
}

/* ---------- polyhedra: grey faces, darker per face (original trick) ---------- */
function greyPoly(geo) {
  const g = geo.toNonIndexed();
  const pos = g.attributes.position, cols = [];
  const c = new THREE.Color();
  for (let f = 0; f < pos.count / 3; f++) {
    c.setScalar(0.82 - (f % 7) * 0.055); // stepped grey, like the original
    for (let v = 0; v < 3; v++) cols.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return g;
}
function placePolyhedra() {
  const kinds = [() => greyPoly(new THREE.TetrahedronGeometry(0.55)),
    () => greyPoly(new THREE.OctahedronGeometry(0.55)),
    () => greyPoly(new THREE.IcosahedronGeometry(0.5)),
    () => greyPoly(new THREE.DodecahedronGeometry(0.5))];
  const cells = [];
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++)
    if (!(x === startCell[0] && z === startCell[1]) && !(x === goalCell[0] && z === goalCell[1])) cells.push([x, z]);
  const count = Math.min(12, Math.max(5, (N * N) / 18 | 0));
  for (let i = 0; i < count; i++) {
    const [cx, cz] = cells.splice((Math.random() * cells.length) | 0, 1)[0];
    const m = new THREE.Mesh(kinds[i % kinds.length](), new THREE.MeshBasicMaterial({ vertexColors: true }));
    m.position.set(cellX(cx), 1.05, cellZ(cz)); m.userData = { hit: false, phase: Math.random() * 6.28 };
    world.add(m); polyhedra.push(m);
  }
}

/* ---------- billboard sprites ---------- */
function makeSprite(path, x, y, z, sx, sy) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: loadTex(path), alphaTest: 0.08, transparent: true }));
  s.position.set(x, y, z); s.scale.set(sx, sy, 1); world.add(s); return s;
}
function placeSprites() {
  sprites.goal = makeSprite('textures/fin.png', cellX(goalCell[0]), 1.0, cellZ(goalCell[1]), 1.3, 1.3);
  // START sprite in the open cell ahead of the player (original behaviour)
  const ahead = Object.entries(DIRS).find(([d, [dx, dz]]) => isOpen(startCell[0], startCell[1], d));
  if (ahead) sprites.start = makeSprite('textures/start2.png', cellX(startCell[0] + ahead[1][0]), 0.95, cellZ(startCell[1] + ahead[1][1]), 1.5, 1.5);
  const cells = [];
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++)
    if (!(x === startCell[0] && z === startCell[1]) && !(x === goalCell[0] && z === goalCell[1])) cells.push([x, z]);
  const [gx, gz] = cells.splice((Math.random() * cells.length) | 0, 1)[0];
  sprites.gl = makeSprite('textures/gl.png', cellX(gx), 1.05, cellZ(gz), 1.7, 1.7);
}
function buildRat() {
  // spawn away from the player (a rat on the camera looks like a black quad)
  const cells = [];
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++)
    if (Math.abs(x - startCell[0]) + Math.abs(z - startCell[1]) >= 4) cells.push([x, z]);
  const [rx, rz] = cells[(Math.random() * cells.length) | 0] || startCell;
  rat = makeSprite('textures/rat.png', cellX(rx), 0.32, cellZ(rz), 0.95, 0.95);
  rat.userData = { tx: rat.position.x, tz: rat.position.z, fromX: rat.position.x, fromZ: rat.position.z, t: 1, dur: 1 };
}

/* ---------- game state ---------- */
let state = 'menu'; // menu | rising | playing | sinking | won
let player, yaw = 0, pitch = 0, roll = 0, rollTarget = 0;
// A polyhedron hit flips the world 180°. While upside down, strafe and
// look stay screen-relative; W/S stay forward/back.
const isFlipped = () => Math.cos(roll) < 0;
let elapsed = 0, mapElapsed = 0, spins = 0, auto = false, freeze = 0, animT = 0, visited = new Set(), pendingWin = false;
let input = { x: 0, y: 0, sprint: false };       // -1..1, y: +1 = forward
let keys = {}, joyVec = { x: 0, y: 0 };
// Sprint latch (L3 toggle): cleared when movement stops or R2/Shift is released.
let padSprintLatch = false, padRtPrev = false, wasMoving = false;
// Auto-win countdown: 5s after finishing with auto-play, unless input arrives.
let winCountdown = null;
const keyState = () => {
  const f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  const s = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.KeyQ ? 1 : 0);
  return { x: s, y: f, sprint: !!(keys.ShiftLeft || keys.ShiftRight) };
};
function resetPlayer() {
  player = new THREE.Vector3(cellX(startCell[0]), EYE, cellZ(startCell[1]));
  const ahead = Object.entries(DIRS).find(([d, [dx, dz]]) => isOpen(startCell[0], startCell[1], d));
  yaw = ahead ? Math.atan2(-ahead[1][0], -ahead[1][1]) : 0; pitch = 0; roll = rollTarget = 0;
  visited = new Set([startCell[0] + ',' + startCell[1]]);
}
function newMaze(autoStart, size) {
  genMaze(size !== undefined ? parseInt(size, 10) || 15 : parseInt($('optSize').value, 10) || 15);
  buildWorld(); resetPlayer();
  elapsed = 0; mapElapsed = 0; spins = 0; freeze = 0; animT = 0;
  padSprintLatch = false; wasMoving = false; cancelWinCountdown();
  setAuto(!!autoStart);
  state = 'rising'; $('startDialog').classList.add('hidden'); $('winDialog').classList.add('hidden');
  updateHUD();
}
function setAuto(on, silent) {
  auto = on;
  if (on && player) { pitch = 0; roll = rollTarget = 0; autoReset(); } // level the camera again
  $('autoBtn').classList.toggle('pressed', on);
  $('autoBtn').textContent = on ? '⏸ Auto' : '▶ Auto';
  const el = $('autoState'); el.textContent = on ? 'ON' : 'OFF'; el.className = on ? 'on' : 'off';
}
function cancelAuto() { if (auto && state === 'playing') setAuto(false); }

/* ---------- collision: circle vs nearby wall segments ---------- */
function blocked(nx, nz) {
  const cx = posToCell(nx), cz = posToCell(nz);
  for (let z = cz - 1; z <= cz + 1; z++) for (let x = cx - 1; x <= cx + 1; x++) {
    if (x < 0 || z < 0 || x >= N || z >= N) continue;
    for (const w of wallMeshes) {
      const s = w.seg;
      if (Math.abs(s.ax - nx) > CELL * 1.5 && Math.abs(s.bx - nx) > CELL * 1.5) continue; // cheap reject
      const dx = s.bx - s.ax, dz = s.bz - s.az, len2 = dx * dx + dz * dz || 1;
      let t = ((nx - s.ax) * dx + (nz - s.az) * dz) / len2; t = Math.max(0, Math.min(1, t));
      const px = s.ax + dx * t - nx, pz = s.az + dz * t - nz;
      if (px * px + pz * pz < RADIUS * RADIUS) return true;
    }
  }
  return false;
}
function movePlayer(dx, dz) {
  if (!blocked(player.x + dx, player.z)) player.x += dx;
  if (!blocked(player.x, player.z + dz)) player.z += dz;
}

/* Is a wall segment strictly between (ax,az) and (bx,bz)? Segment-segment
   intersection only — grazing a wall end/corner does not count, and a
   line through an opening crosses no wall segment at all. */
function wallBetween(ax, az, bx, bz) {
  const cross = (ox, oy, ax, ay, bx, by) => (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
  for (const w of wallMeshes) {
    const s = w.seg;
    if (Math.max(ax, bx) < Math.min(s.ax, s.bx) - 1e-9 || Math.min(ax, bx) > Math.max(s.ax, s.bx) + 1e-9 ||
        Math.max(az, bz) < Math.min(s.az, s.bz) - 1e-9 || Math.min(az, bz) > Math.max(s.az, s.bz) + 1e-9) continue;
    const d1 = cross(s.ax, s.az, s.bx, s.bz, ax, az), d2 = cross(s.ax, s.az, s.bx, s.bz, bx, bz);
    const d3 = cross(ax, az, bx, bz, s.ax, s.az), d4 = cross(ax, az, bx, bz, s.bx, s.bz);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  }
  return false;
}

/* ---------- autopilot: right-hand wall follower (original AI) ----------
   Commits to one target cell at a time; the right-hand rule uses the
   direction of travel, not the camera yaw, so it can't dither. */
const AUTO_TURN = 2.0; // rad/s — autopilot turning only; movement & free-look speeds unchanged
let autoTarget = null, autoFacing = 'E';
function autoReset() {
  autoTarget = null;
  const cx = posToCell(player.x), cz = posToCell(player.z);
  autoFacing = Object.entries(DIRS).find(([d]) => isOpen(cx, cz, d))?.[0] || 'E';
}
function autoStep(dt) {
  const cx = posToCell(player.x), cz = posToCell(player.z);
  if (!autoTarget || Math.hypot(autoTarget.x - player.x, autoTarget.z - player.z) < 0.18) {
    const order = { N: ['E', 'N', 'W', 'S'], E: ['S', 'E', 'N', 'W'], S: ['W', 'S', 'E', 'N'], W: ['N', 'W', 'S', 'E'] }[autoFacing];
    const d = order.find(dd => isOpen(cx, cz, dd)) || autoFacing;
    autoFacing = d;
    autoTarget = { x: cellX(cx + DIRS[d][0]), z: cellZ(cz + DIRS[d][1]) };
  }
  const dx = autoTarget.x - player.x, dz = autoTarget.z - player.z, dist = Math.hypot(dx, dz);
  if (dist < 0.1) return;
  const wantYaw = Math.atan2(-dx, -dz);
  let diff = wantYaw - yaw; while (diff > Math.PI) diff -= 2 * Math.PI; while (diff < -Math.PI) diff += 2 * Math.PI;
  yaw += Math.max(-AUTO_TURN * dt, Math.min(AUTO_TURN * dt, diff));
  if (Math.abs(diff) < 0.6) movePlayer(dx / dist * 3.4 * dt, dz / dist * 3.4 * dt);
}

/* ---------- input: keyboard ---------- */
window.addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
  if (winCountdown !== null) cancelWinCountdown(); // any input cancels the auto-next countdown
  keys[e.code] = true;
  if (e.repeat) return;
  if (e.code === 'KeyP' && state !== 'menu') setAuto(!auto); // P = play/auto (A is strafe)
  if (e.code === 'KeyR') newMaze(auto);
  if (e.code === 'KeyM' || e.code === 'Tab') toggleMap();
  if (e.code === 'KeyL') setLowRes(!lowRes);
  if (e.code === 'KeyF') toggleFullscreen();
  if (e.code === 'Space' && state === 'playing') pitch = 0;
  if (e.code === 'Enter' && !$('startDialog').classList.contains('hidden')) $('startBtn').click();
  if (e.code === 'Enter' && !$('winDialog').classList.contains('hidden')) $('againBtn').click();
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') padSprintLatch = false; // releasing hold-sprint resets sprint
});
function anyMoveKey() { return keys.KeyW || keys.KeyS || keys.ArrowUp || keys.ArrowDown || keys.KeyD || keys.ArrowRight || keys.KeyQ; }

/* ---------- input: mouse (pointer lock + drag fallback) ---------- */
let dragging = false, lastMX = 0, lastMY = 0;
canvas.addEventListener('mousedown', e => {
  dragging = true; lastMX = e.clientX; lastMY = e.clientY;
  if (state === 'playing' && !isTouchPrimary()) canvas.requestPointerLock?.();
});
window.addEventListener('mouseup', () => dragging = false);
window.addEventListener('mousemove', e => {
  if (state !== 'playing' || freeze > 0) return;
  const locked = document.pointerLockElement === canvas;
  if (!locked && !dragging) return;
  let dx = locked ? e.movementX : e.clientX - lastMX, dy = locked ? e.movementY : e.clientY - lastMY;
  lastMX = e.clientX; lastMY = e.clientY;
  if (isFlipped()) { dx = -dx; dy = -dy; } // upside down: look follows the screen, not the world
  yaw -= dx * 0.0022; pitch = Math.max(-1.48, Math.min(1.48, pitch - dy * 0.0022));
  cancelAuto();
});
function isTouchPrimary() { return matchMedia('(pointer: coarse)').matches && 'ontouchstart' in window; }

/* ---------- input: touch — left half move, right half look ---------- */
const touches = new Map(); let joyId = null;
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return;
  e.preventDefault(); canvas.setPointerCapture(e.pointerId);
  if (e.clientX < window.innerWidth / 2 && joyId === null) {
    joyId = e.pointerId;
    touches.set(e.pointerId, { ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY, side: 'move' });
    const j = $('joy'); j.style.display = 'block'; j.style.left = (e.clientX - 55) + 'px'; j.style.top = (e.clientY - 55) + 'px';
    $('joyKnob').style.left = '35px'; $('joyKnob').style.top = '35px';
  } else {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, side: 'look' });
  }
  if (state === 'playing') cancelAuto();
});
canvas.addEventListener('pointermove', e => {
  const t = touches.get(e.pointerId); if (!t) return;
  if (t.side === 'move') {
    t.x = e.clientX; t.y = e.clientY;
    let dx = (t.x - t.ox) / 55, dy = (t.y - t.oy) / 55;
    const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    joyVec = { x: dx, y: -dy };
    $('joyKnob').style.left = (35 + dx * 32) + 'px'; $('joyKnob').style.top = (35 + dy * 32) + 'px';
  } else if (state === 'playing') {
    let dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (isFlipped()) { dx = -dx; dy = -dy; }
    yaw -= dx * 0.005; pitch = Math.max(-1.48, Math.min(1.48, pitch - dy * 0.005));
    t.x = e.clientX; t.y = e.clientY;
  }
});
const endTouch = e => {
  const t = touches.get(e.pointerId); touches.delete(e.pointerId);
  if (t?.side === 'move') { joyId = null; joyVec = { x: 0, y: 0 }; $('joy').style.display = 'none'; }
};
canvas.addEventListener('pointerup', endTouch); canvas.addEventListener('pointercancel', endTouch);

/* ---------- input: gamepad ---------- */
let padPrev = [], padSeen = false, padAxisPrev = { x: 0, y: 0 }, padFocusEl = null;
window.addEventListener('gamepadconnected', e => { padSeen = true; $('padInd').textContent = '🎮 ' + (e.gamepad.id.slice(0, 18)); $('padInd').classList.add('on'); });
window.addEventListener('gamepaddisconnected', () => { padSeen = false; padPrev = []; $('padInd').textContent = '🎮 no pad'; $('padInd').classList.remove('on'); });
function dz(v) { return Math.abs(v) < 0.18 ? 0 : v; }

/* Menu navigation (pseudo-select): while a dialog is open, the D-pad / left
   stick moves a focus ring over its controls and A activates it. Up/down
   moves between controls; left/right changes a select, toggles a checkbox,
   or moves between buttons. */
function menuControls() {
  if (!$('startDialog').classList.contains('hidden')) return [$('optAuto'), $('optSize'), $('startBtn')];
  if (!$('winDialog').classList.contains('hidden')) return [$('winAuto'), $('winSize'), $('againBtn')];
  return null;
}
function setPadFocus(el) {
  document.querySelectorAll('.padfocus').forEach(e => e.classList.remove('padfocus'));
  padFocusEl = el || null;
  if (el) el.classList.add('padfocus');
}
function padMenuNavigate(dir) {
  const controls = menuControls(); if (!controls?.length) return;
  let i = controls.indexOf(padFocusEl);
  i = i < 0 ? 0 : (i + dir + controls.length) % controls.length;
  setPadFocus(controls[i]);
}
function padMenuSide(dir) {
  const el = padFocusEl;
  if (!el) { padMenuNavigate(1); return; }
  if (el.tagName === 'SELECT') { el.selectedIndex = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + dir)); return; }
  if (el.type === 'checkbox') { el.checked = !el.checked; return; }
  const controls = menuControls();
  let i = controls.indexOf(el);
  i = i < 0 ? 0 : (i + dir + controls.length) % controls.length;
  setPadFocus(controls[i]);
}
function padMenuActivate() {
  const el = padFocusEl || menuControls()?.[0]; if (!el) return;
  setPadFocus(el);
  if (el.tagName !== 'SELECT') el.click(); // select: change it with L/R
}
document.addEventListener('pointerdown', () => { setPadFocus(null); if (winCountdown !== null) cancelWinCountdown(); }, true); // mouse/touch takes over

function pollPad(dt) {
  const pads = navigator.getGamepads?.() || []; const gp = [...pads].find(Boolean); if (!gp) return;
  const ax = [dz(gp.axes[0] || 0), dz(gp.axes[1] || 0)], look = [dz(gp.axes[2] || 0), dz(gp.axes[3] || 0)];
  const pressed = i => gp.buttons[i]?.pressed;
  const prev = padPrev; // snapshot: edges must be judged against the previous frame
  const edge = i => pressed(i) && !prev[i];
  padPrev = gp.buttons.map(b => b.pressed);
  if (winCountdown !== null && state === 'won' &&
      (gp.buttons.some((b, i) => b.pressed && !prev[i]) || ax[0] || ax[1] || look[0] || look[1])) cancelWinCountdown();
  if (edge(9)) toggleHud();                                       // Start: HUD
  if (edge(2)) toggleHelp();                                      // X: help
  if ((edge(4) || edge(8)) && state === 'playing') toggleMap();   // L1 / Select: map
  if (edge(3) && state === 'playing') setAuto(!auto);             // Y: auto-play
  if (edge(10)) padSprintLatch = !padSprintLatch;                 // L3: toggle sprint
  const rtHeld = (gp.buttons[7]?.value || 0) > 0.3;               // R2: sprint on hold
  if (padRtPrev && !rtHeld) padSprintLatch = false;               // releasing R2 resets sprint
  padRtPrev = rtHeld;
  if (menuControls()) {
    if (edge(13)) padMenuNavigate(1); else if (edge(12)) padMenuNavigate(-1);
    else if (edge(15)) padMenuSide(1); else if (edge(14)) padMenuSide(-1);
    const sx = Math.abs(ax[0]) > 0.6 ? Math.sign(ax[0]) : 0;
    const sy = Math.abs(ax[1]) > 0.6 ? Math.sign(ax[1]) : 0;
    if (sy && sy !== padAxisPrev.y) padMenuNavigate(sy);
    if (sx && sx !== padAxisPrev.x) padMenuSide(sx);
    padAxisPrev = { x: sx, y: sy };
    if (edge(0)) padMenuActivate();                               // A: activate
    return;
  }
  padAxisPrev = { x: 0, y: 0 };
  if (edge(1) && state === 'playing') pitch = 0;                  // B: level horizon
  if (state !== 'playing' || freeze > 0) return;
  if (look[0] || look[1]) { const f = isFlipped() ? -1 : 1; yaw -= look[0] * f * 2.4 * dt; pitch = Math.max(-1.48, Math.min(1.48, pitch - look[1] * f * 2.4 * dt)); cancelAuto(); }
  let mx = ax[0], my = -ax[1];
  if (pressed(12)) my += 1; if (pressed(13)) my -= 1; if (pressed(14)) mx -= 1; if (pressed(15)) mx += 1;
  if (mx || my) { input.x = mx; input.y = my; input.sprint = rtHeld; cancelAuto(); } // R2 hold; L3 toggles padSprintLatch
  else if (!anyMoveKey() && !joyVec.x && !joyVec.y) input = { x: 0, y: 0, sprint: false };
}

/* ---------- UI ---------- */
function fmt(t) { const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + String(s).padStart(2, '0'); }
// Score drains 15/s normally; while the map is shown it drains twice as fast
// (the extra 15/s is charged on mapElapsed only).
function score() { return Math.max(0, 10000 - Math.floor(elapsed) * 15 - Math.floor(mapElapsed) * 15 - spins * 250); }
function updateHUD() {
  $('hudTime').textContent = fmt(elapsed); $('hudSpins').textContent = spins; $('hudScore').textContent = score();
  $('miniTime').textContent = fmt(elapsed); $('miniSpins').textContent = spins; $('miniScore').textContent = score();
}
function toggleHud() {
  const hidden = $('hud').style.display === 'none';
  $('hud').style.display = hidden ? '' : 'none';
  $('hint').style.display = hidden ? '' : 'none';
  $('hudHidden').style.display = hidden ? 'none' : 'block';
}
function showStartDialog() {
  $('optSize').value = String(N);
  $('optAuto').checked = auto;
  $('startDialog').classList.remove('hidden');
  $('winDialog').classList.add('hidden');
  state = 'menu'; // pause behind the dialog; Start resets everything
  setPadFocus($('startBtn'));
}
let mapOpen = false;
function toggleMap() {
  mapOpen = !mapOpen;
  $('mapOverlay').classList.toggle('open', mapOpen);
  $('mapBtn').classList.toggle('pressed', mapOpen);
}
function setLowRes(on) { lowRes = on; $('resBtn').textContent = on ? '📺 Low-res' : '📺 Full-res'; $('resBtn').classList.toggle('pressed', on); applyResolution(); }
function toggleFullscreen() { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); }
$('autoBtn').onclick = () => state !== 'menu' && setAuto(!auto);
$('newBtn').onclick = showStartDialog;
$('mapBtn').onclick = toggleMap;
$('resBtn').onclick = () => setLowRes(!lowRes);
$('fullBtn').onclick = toggleFullscreen;
function toggleHelp() { $('helpPanel').classList.toggle('open'); }
$('helpBtn').onclick = toggleHelp;
$('helpX').onclick = () => $('helpPanel').classList.remove('open');
$('hudMin').onclick = toggleHud;
$('hudShow').onclick = toggleHud;
$('startBtn').onclick = () => newMaze($('optAuto').checked);
$('againBtn').onclick = () => newMaze($('winAuto').checked, $('winSize').value);

/* ---------- map overlay (original screensaver style) ----------
   Large, transparent, centred on the player. The maze is drawn as thin
   white vector lines, rotated so the player's facing is always up.
   Objects are triangles, as in the original: player blue, start red,
   smiley green, polyhedra rotating white, OpenGL logo stationary white,
   rat orange. */
const mapCtx = $('mapCanvas').getContext('2d');
// A world-space displacement -> [right, forward] in view space.
function mapVec(dx, dz) {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  return [dx * rx + dz * rz, dx * fx + dz * fz];
}
function mapPoint(x, z, scale, C) {
  // Relative to the player, so the player is always at the canvas centre;
  // facing becomes "up" (forward = -y in canvas space).
  const [r, f] = mapVec(x - player.x, z - player.z);
  return [C + r * scale, C - f * scale];
}
function mapTri(x, y, size, angle, fill) {
  const ctx = mapCtx;
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = angle - Math.PI / 2 + i * 2 * Math.PI / 3;
    const px = x + Math.cos(a) * size, py = y + Math.sin(a) * size;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 1.5; ctx.stroke();
}
function drawMap() {
  if (!mapOpen || !grid || !player) return;
  const c = $('mapCanvas'), ctx = mapCtx, C = c.width / 2;
  const scale = (c.width * 0.94) / (N * CELL); // whole maze fits, small margin
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, c.width, c.height); ctx.clip();
  // walls
  ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, scale * 0.12);
  ctx.lineJoin = 'round'; ctx.beginPath();
  for (const w of wallMeshes) {
    const [ax, ay] = mapPoint(w.seg.ax, w.seg.az, scale, C);
    const [bx, by] = mapPoint(w.seg.bx, w.seg.bz, scale, C);
    ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
  }
  ctx.stroke();
  const size = Math.max(7, scale * 0.42), t = performance.now() / 1000;
  // objects
  if (sprites.start) { const [x, y] = mapPoint(sprites.start.position.x, sprites.start.position.z, scale, C); mapTri(x, y, size, 0, '#f00'); }
  if (sprites.goal) { const [x, y] = mapPoint(sprites.goal.position.x, sprites.goal.position.z, scale, C); mapTri(x, y, size, 0, '#0c0'); }
  if (sprites.gl) { const [x, y] = mapPoint(sprites.gl.position.x, sprites.gl.position.z, scale, C); mapTri(x, y, size, 0, '#fff'); }
  for (const p of polyhedra) {
    if (p.userData.hit) continue;
    const [x, y] = mapPoint(p.position.x, p.position.z, scale, C);
    mapTri(x, y, size, p.rotation.y, '#fff'); // rotating white triangle
  }
  if (rat) {
    const [x, y] = mapPoint(rat.position.x, rat.position.z, scale, C);
    const u = rat.userData, hx = u.tx - u.fromX, hz = u.tz - u.fromZ;
    const [mx, mf] = mapVec(hx, hz); // heading in view space (right, forward)
    mapTri(x, y, size * 0.9, Math.atan2(-mf, mx), '#f80');
  }
  // player: blue triangle, always at the rotated facing (up)
  const [px, py] = mapPoint(player.x, player.z, scale, C);
  mapTri(px, py, size * 1.15, 0, '#00f');
  ctx.restore();
}

/* ---------- win ---------- */
function cancelWinCountdown() {
  if (winCountdown === null) return;
  winCountdown = null;
  $('winCountdown').style.display = 'none';
}
function win() {
  state = 'won'; animT = 0; document.exitPointerLock?.();
  const key = 'winmaze-best-' + N, prev = +(localStorage.getItem(key) || 0);
  const isBest = !prev || elapsed < prev;
  if (isBest) localStorage.setItem(key, elapsed.toFixed(1));
  $('winSize').value = String(N); $('winAuto').checked = auto; // pre-select the just-finished size / mode
  $('winStats').innerHTML = `Time <b>${fmt(elapsed)}</b> · Spins <b>${spins}</b> · Score <b>${score()}</b> · Maze <b>${N}×${N}</b>`;
  $('winBest').textContent = isBest ? '🏆 New best time for this size!' : `Best: ${fmt(prev)}`;
  $('winDialog').classList.remove('hidden');
  setPadFocus($('againBtn'));
  updateHUD();
  if (auto) { // auto-play finished: next maze in 5s, unless the player intervenes
    winCountdown = 5;
    $('winCountdown').style.display = '';
    $('winCountdown').textContent = '⏱ Next maze in 5…';
  } else $('winCountdown').style.display = 'none';
}

/* ---------- main loop ---------- */
let last = performance.now(), mapTick = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const t = now / 1000;
  pollPad(dt);

  if (state === 'won' && winCountdown !== null) {
    winCountdown -= dt;
    $('winCountdown').textContent = '⏱ Next maze in ' + Math.max(0, Math.ceil(winCountdown)) + '…';
    if (winCountdown <= 0) { winCountdown = null; newMaze($('winAuto').checked, $('winSize').value); }
  }
  if (state === 'rising' || state === 'sinking') {
    animT += dt / 1.6;
    setWallFrac(state === 'rising' ? animT : 1 - animT);
    if (animT >= 1) {
      if (state === 'rising') state = 'playing';
      else { state = 'won'; if (pendingWin) { pendingWin = false; win(); } }
    }
  }
  if (state === 'playing') {
    elapsed += dt;
    if (mapOpen) mapElapsed += dt; // map shown: score drains twice as fast
    if (freeze > 0) freeze -= dt;
    else {
      if (auto && (anyMoveKey() || joyVec.x || joyVec.y)) cancelAuto(); // grab the wheel
      if (auto) autoStep(dt);
      else {
      const k = keyState();
      const moving = !!(k.x || k.y || joyVec.x || joyVec.y || input.x || input.y);
      if (wasMoving && !moving) padSprintLatch = false; // releasing movement resets sprint
      wasMoving = moving;
      if (k.x || k.y || joyVec.x || joyVec.y) {
        if (anyMoveKey()) cancelAuto();
        let mx = k.x + joyVec.x, my = k.y + joyVec.y;
        if (isFlipped()) mx = -mx; // upside down: strafe follows the screen; W/S stay forward/back
        const m = Math.hypot(mx, my) || 1, fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const sp = (k.sprint || input.sprint || padSprintLatch ? 5.2 : 3.2) * dt;
        movePlayer((fx * my + rx * mx) / m * sp, (fz * my + rz * mx) / m * sp);
      } else if (input.x || input.y) { // gamepad move (set in pollPad)
        const gx = isFlipped() ? -input.x : input.x, gy = input.y; // strafe flips, forward/back don't
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const sp = (input.sprint || padSprintLatch ? 5.2 : 3.2) * dt;
        movePlayer((fx * gy + rx * gx) * sp, (fz * gy + rz * gx) * sp);
      }
      } // end manual branch
    } // end not-frozen branch
    const cx = posToCell(player.x), cz = posToCell(player.z);
    visited.add(cx + ',' + cz);
    if (cx === goalCell[0] && cz === goalCell[1]) { state = 'sinking'; animT = 0; pendingWin = true; }
    // polyhedra: float + spin; touching one flips the world 180° (upside down)
    for (const p of polyhedra) {
      if (p.userData.hit) continue;
      p.rotation.x += dt * 0.7; p.rotation.y += dt * 0.9;
      p.position.y = 1.05 + Math.sin(t * 1.4 + p.userData.phase) * 0.14;
      if (freeze <= 0 && Math.hypot(p.position.x - player.x, p.position.z - player.z) < POLY_HIT_R &&
          !wallBetween(player.x, player.z, p.position.x, p.position.z)) {
        p.userData.hit = true; world.remove(p); spins++; rollTarget += Math.PI; freeze = 0.45;
        updateHUD();
      }
    }
  } else {
    for (const p of polyhedra) { p.rotation.x += dt * 0.7; p.rotation.y += dt * 0.9; p.position.y = 1.05 + Math.sin(t * 1.4 + p.userData.phase) * 0.14; }
  }
  // rat: wander cell to cell, keep its own pace
  if (rat && grid) {
    rat.userData.t += dt / rat.userData.dur;
    const u = rat.userData;
    if (u.t >= 1) {
      const cx = posToCell(rat.position.x), cz = posToCell(rat.position.z);
      const opts = Object.entries(DIRS).filter(([d, [dx, dz]]) => isOpen(cx, cz, d))
        .map(([d, [dx, dz]]) => ({ d, nx: cx + dx, nz: cz + dz }));
      const away = opts.filter(o => Math.hypot(cellX(o.nx) - player.x, cellZ(o.nz) - player.z) > Math.hypot(cellX(cx) - player.x, cellZ(cz) - player.z));
      const pool = (Math.random() < 0.6 && away.length) ? away : opts;
      const pick = pool[(Math.random() * pool.length) | 0];
      u.fromX = rat.position.x; u.fromZ = rat.position.z; u.tx = cellX(pick.nx); u.tz = cellZ(pick.nz);
      u.t = 0; u.dur = 0.8 + Math.random() * 0.5;
      rat.material.rotation = (cellX(pick.nx) < rat.position.x) ? Math.PI : 0;
    }
    rat.position.x = u.fromX + (u.tx - u.fromX) * u.t;
    rat.position.z = u.fromZ + (u.tz - u.fromZ) * u.t;
  }
  // camera: free look + roll eased toward target
  roll += (rollTarget - roll) * Math.min(1, dt * 7);
  camera.position.copy(player);
  camera.rotation.set(pitch, yaw, roll);
  if (mapOpen) drawMap();
  if (state === 'playing' && (now - mapTick > 120)) { mapTick = now; updateHUD(); }
  renderer.render(scene, camera);
}

/* ---------- boot: maze ready behind the start dialog (timer not running) ---------- */
genMaze(15); buildWorld(); resetPlayer();
setWallFrac(1); state = 'menu';
applyResolution(); setLowRes(false);
requestAnimationFrame(tick);

// debug / test handle (also handy in the console)
window.__maze = { get state() { return state; }, get player() { return player; },
  get yaw() { return yaw; }, get auto() { return auto; }, get elapsed() { return elapsed; },
  get spins() { return spins; }, get N() { return N; }, get goal() { return goalCell; },
  get start() { return startCell; }, get rat() { return rat; },
  get sprites() { return sprites; }, get polyhedra() { return polyhedra; },
  setAuto, newMaze, posToCell, cellX, cellZ, world, wallBetween,
  get padFocus() { return padFocusEl?.id || null; }, get padPrev() { return padPrev; },
  get padSprintLatch() { return padSprintLatch; }, get winCountdown() { return winCountdown; },
  get polyHitR() { return POLY_HIT_R; },
  setYaw(v) { yaw = v; }, setPitch(v) { pitch = v; },
  get wallMeshes() { return wallMeshes; }, get floorMesh() { return floorMesh; },
  get ceilMesh() { return ceilMesh; }, get camera() { return camera; },
  get renderer() { return renderer; }, get scene() { return scene; } };
