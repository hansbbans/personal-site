import * as THREE from 'three';
import { Track, laneOffset, buildCourse } from './track.js';
import { TRACKS, THEMES, trackById } from './tracks.js';
import { bakeLighting, lightScenery, prepareShadows, releaseLighting } from './lighting.js';
import { bindTrack, themeSamples, warmScene } from './warmup.js';
import { Minimap } from './minimap.js';
import { buildSky, buildWorld } from './world.js';
import { FoamWall, PitBox, GoldRing, FallingBranch, PIT_LAT, PAVING } from './props.js';
import { LANE_FROM, LANE_TO, BOX_GAP, PitLane } from './pitlane.js';
import { portraits } from './portraits.js';
import { raceField } from './field.js';
import { LANE_COUNT, ROAD_HALF, LAT_MAX } from './course.js';
import { Car, CAR_SPECS, CAR_SHADOW, RAINBOW, batchWheels } from './car.js';
import { Race, PLAYER_VMAX, BOOST_V, START_S, MUD_SLIP_TIME, lapStatus } from './race.js';
import { AudioSys, musicLevel } from './audio.js';
import { Announcer } from './announcer.js';
import { Commentator, allLines, linesFor, cupWinLines } from './commentary.js';
import { Circuit, placesFrom, standingsFrom, cleanCupTracks, toggleCupTrack } from './circuit.js';
import { Ceremony } from './trophy.js';
import { Particles, Confetti, Snowfall } from './effects.js';
import { clamp, lerp, damp, smoothstep, ordinalSuffix } from './util.js';
import { Governor } from './governor.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const N = LANE_COUNT;
// remembered between visits; ?track=heart&laps=3&view=eyes in the address wins
const saved = (() => { try { return JSON.parse(localStorage.getItem('vroom.options')) || {}; } catch { return {}; } })();
const saveOptions = () => { try { localStorage.setItem('vroom.options', JSON.stringify({ track: G.trackId, laps: G.laps, view: G.view, mode: G.mode, cupTracks: G.cupTracks })); } catch {} };

// ------------------------------------------------------------------ renderer
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping; // keeps the candy paint colours rich
renderer.toneMappingExposure = 0.9;

const isTouch = matchMedia('(pointer: coarse)').matches;
let dpr = Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2);

const scene = new THREE.Scene();
scene.matrixAutoUpdate = false; // the world origin never moves
const camera = new THREE.PerspectiveCamera(60, 1, 0.4, 14000);
const frustum = new THREE.Frustum(), viewProjection = new THREE.Matrix4();

// Render directly into the browser's multisampled drawing buffer. Tone mapping
// and sRGB conversion happen in the materials. Keep the console benchmark API.
const composer = { render: () => renderer.render(scene, camera) };
const bloom = { enabled: false };
const grade = { uniforms: { uSpeed: { value: 0 } } };
const vignette = $('vignette');

function resize() {
  const w = Math.max(2, window.innerWidth), h = Math.max(2, window.innerHeight);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ------------------------------------------------------------------ world
const sky = buildSky(scene, renderer);
// Three replaces its GL caches on restoration. Release their dispose listeners
// while the old context is still lost. Otherwise the next track switch tries
// to delete that context's vertex arrays, textures and framebuffers in the new
// one. The CPU scene, wheel state and animation clocks stay in place.
canvas.addEventListener('webglcontextlost', () => {
  disposeTree(scene);
  disposeTree(samples);
  if (!G.ceremony) disposeTree(podium.group);
  level.pitBox?.disposeSigns();
  level.lighting.dispose();
  sky.releaseBuffers();
  releaseLighting();
});
canvas.addEventListener('webglcontextrestored', () => {
  sky.refreshReflections();
  if (level) {
    bakeLighting(renderer, scene, level.lighting);
    prewarmScene();
  }
});
const aniso = renderer.capabilities.getMaxAnisotropy();
// Everything that belongs to the chosen track. Swapped out whole on the pick screen.
let level = null, track = null, world = null, course = null, minimap = null;

function disposeTree(root) {
  const resources = new Set();
  root.traverse((o) => {
    if (o.geometry) resources.add(o.geometry);
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const k of ['map', 'emissiveMap', 'alphaMap', 'normalMap', 'roughnessMap']) if (m[k]) resources.add(m[k]);
      resources.add(m);
    }
    if (o.isInstancedMesh) o.dispose();
  });
  for (const item of resources) item.dispose();
}

function loadLevel(id) {
  const def = trackById(id);
  const previous = level;
  const group = new THREE.Group();
  group.name = 'track';
  const t = new Track(def.points);
  const theme = THEMES[def.theme];
  group.add(t.buildMeshes(aniso, theme));
  const pitBox = def.course.pit ? new PitBox(t, def.course.pit, N) : null;
  pitBox?.batch.reserve(fleet.flatMap(car => car.wheels));
  const branches = (def.course.branches || []).map((b) => new FallingBranch(t, b));
  // keep cacti, trees and rocks out of the pit garage and hero branch trees
  const keepOut = [];
  let lane = null; // the pit lane, as [from, to] along the lap
  if (pitBox) {
    const ps = def.course.pit.s, f = Track.frame();
    // the row of garages, one a car
    for (let k = -1; k <= N; k++) {
      t.sample(ps + PitLane.boxOffset(k, N), f);
      const c = f.pos.clone().addScaledVector(f.side, PIT_LAT - 11);
      keepOut.push({ x: c.x, z: c.z, r: BOX_GAP });
    }
    lane = [ps - LANE_FROM, ps + LANE_TO];
  }
  for (const b of branches) {
    b.group.updateMatrixWorld(true);
    const p = b.treePos(new THREE.Vector3());
    keepOut.push({ x: p.x, z: p.z, r: 10 });
  }
  const w = buildWorld(group, t, theme, { keepOut, lane, pitS: def.course.pit?.s ?? null });
  w.batchFixtures();
  sky.setTheme(theme);
  sky.update(t.pts[0]);
  const lighting = bakeLighting(renderer, scene);
  const c = buildCourse(t, def.course, aniso);
  group.add(c.group);
  const walls = def.course.walls.map((wl) => new FoamWall(t, wl));
  for (const x of walls) group.add(x.group);
  for (const b of branches) group.add(b.group);
  // Crew pieces must keep their original materials for dynamic batching.
  lightScenery(group, lighting.texture);
  if (pitBox) {
    // Tinted batches own their materials. Leave the original kit and wheels
    // untouched so that the crew can still pick up and replace each wheel.
    for (const { mesh, tint } of pitBox.batch.kinds.values()) {
      if (tint) lightScenery(mesh, lighting.texture);
    }
    group.add(pitBox.group);
  }
  const ring = def.course.ring ? new GoldRing(t, def.course.ring) : null;
  if (ring) group.add(ring.group);
  const snow = theme.snow ? new Snowfall() : null;
  if (snow) group.add(snow.mesh);
  prepareShadows(group);
  scene.add(group);
  if (previous) {
    bindTrack(renderer, group, camera, scene);
    previous.pitBox?.dispose();
    previous.lighting.dispose();
    scene.remove(previous.group);
    disposeTree(previous.group);
  }
  level = { def, lighting, group, walls, branches, pitBox, ring, snow };
  track = t; world = w; course = c;
  if (minimap) minimap.setTrack(t, def.course);
  else minimap = new Minimap($('minimap'), t, def.course, cars.map(c => c.spec));
  G.trackId = def.id;
  markOptions();
}

// The garage owns all the models. Only the eight visible lanes drive the
// simulation, sound, map and standings. Car.index stays its garage number.
const fleet = CAR_SPECS.map((s, i) => new Car(s, i));
for (const car of fleet) car.bakeShadow();
const wheels = batchWheels(fleet);
const photos = portraits(renderer, scene.environment, fleet, wheels);
resize();
const cars = fleet.slice(0, N);
const firstPick = clamp(parseInt(params.get('car') ?? '2', 10) || 0, 0, fleet.length - 1);
sky.sun.shadow.camera.layers.enable(CAR_SHADOW);
for (const car of fleet) scene.add(car.root);
scene.add(wheels.group);
const dust = new Particles(900);
const sparks = new Particles(260, true);
const confetti = new Confetti();
const fireworks = new Particles(2400, true); // over the podium at the Johan Cup
scene.add(dust.mesh, sparks.mesh, confetti.mesh, fireworks.mesh);
const audio = new AudioSys();
const announcer = new Announcer(audio);
const ALL_LINES = allLines(CAR_SPECS.map((c) => c.name), TRACKS.map((t) => t.name));
// Called from every tap and key press: browsers only allow sound (and iPads
// only allow speech) once the player has touched something.
function wake() {
  audio.ensure(N);
  announcer.unlock();
}
document.addEventListener('touchend', wake, { capture: true, passive: true });
// Another tab or app in front: no announcer, no soundtrack, no engines until we're back.
function onPageAway(away) {
  if (away) announcer.stop();
  audio.setHidden(away);
}
document.addEventListener('visibilitychange', () => onPageAway(document.hidden));
window.addEventListener('pagehide', () => onPageAway(true));
window.addEventListener('pageshow', () => onPageAway(document.hidden));

// ------------------------------------------------------------------ state
const G = {
  state: 'loading',
  // the title with its PLAY button is up (a tap there turns the sound on); booted: PLAY is showing
  title: true,
  booted: false,
  t: 0, // seconds in the current state
  time: 0,
  sel: Math.min(firstPick, N - 1),
  race: null,
  com: null, // the announcer's script for this race
  input: { up: false, down: false, left: false, right: false },
  pitch: new Float32Array(N),
  weave: new Float32Array(N).fill(1), // how much of its gentle side to side each rival is doing (none in the pit lane)
  camLat: 0,
  camY: 0,
  shake: 0,
  steered: false,
  rev: new Float32Array(N),
  revKick: new Float32Array(N),
  dustAcc: new Float32Array(N),
  flameAcc: new Float32Array(N),
  countStep: -1,
  placeShown: 0,
  mphShown: -1,
  lapShown: 0,
  idle: 0,
  orbit: 0,
  finishPanel: false,
  confettiAt: 0,
  autopilot: params.has('auto'),
  selLat: 0,
  trackId: params.get('track') || saved.track || TRACKS[0].id,
  laps: [2, 3].includes(+params.get('laps')) ? +params.get('laps') : saved.laps === 3 ? 3 : 2,
  view: (params.get('view') || saved.view) === 'eyes' ? 'eyes' : 'chase', // 'eyes' = race from inside the car
  mud: new Float32Array(N), // how muddy each car is, 0..1
  pit: null, // the player's pit stop while it is on (pitlane.js), or null
  pitStage: '',
  ringLap: 0, // the lap the player last flew through the golden ring
  ringAt: -1, // race time of the first ring, for the "press space" tip
  usedBank: false,
  bankShown: -1,
  cockpitCar: null, // the car whose cabin is hidden because the camera is in it
  // 'single' = one race on the chosen track; 'cup' = the Johan Cup, the picked tracks in a row
  mode: (params.get('mode') || saved.mode) === 'cup' ? 'cup' : 'single',
  cupTracks: cleanCupTracks(saved.cupTracks, TRACKS.map((t) => t.id)), // the tracks in the cup, in race order
  cup: null, // the Johan Cup under way (a Circuit), or null
  ceremony: null, // the podium (single-race finish or the prize-giving at the end of the cup)
  finishOrder: null, // car indices in finishing order (1st to last) for a single race
  finishFade: false, // brief fade into the single-race podium
  board: null, // the points table on the finish screen, while it animates
  fireworkAt: 0,
};
const TRACK_IDS = TRACKS.map((t) => t.id);
if (G.mode === 'cup' && !params.get('track')) G.trackId = G.cupTracks[0];
G.selLat = laneOffset(G.sel);

const F = Track.frame(), FA = Track.frame(), FB = Track.frame();
const V = new THREE.Vector3(), V2 = new THREE.Vector3(), FWD = new THREE.Vector3(), CAM_DIR = new THREE.Vector3();

// ------------------------------------------------------------------ camera
const cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 40 };
const want = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 40 };
const from = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 40 };
let blendT = 1, blendDur = 1, blendArc = 0;
function camBlend(dur, arc = 0) {
  from.pos.copy(cam.pos);
  from.look.copy(cam.look);
  from.fov = cam.fov;
  blendT = 0;
  blendDur = dur;
  blendArc = arc;
}
const portraitWiden = () => clamp(1.25 / camera.aspect, 1, 2.2) || 1;

function chasePose(out, s, lat, v, y = 0) {
  const bus = cars[G.sel].spec.body === 'bus';
  track.sample(s - (bus ? 8.6 : 7.3), FA);
  // on the road the camera follows the steering only part way; off it (the
  // pit lane) all the way, or a tall narrow screen loses the car off its edge
  const off = smoothstep(LAT_MAX, LAT_MAX + 3, Math.abs(lat));
  out.pos.copy(FA.pos).addScaledVector(FA.side, lat * lerp(0.86, 1, off));
  out.pos.y += (bus ? 3.65 : 2.75) + y * 0.4; // follow the jump only part way, so you see the car fly
  track.sample(s + 9, FB);
  out.look.copy(FB.pos).addScaledVector(FB.side, lat * lerp(0.78, 1, off));
  out.look.y += 1.0 + y * 0.55;
  out.fov = speedFov(v, 54, 72);
}

// wider with speed, a kick more on a boost
function speedFov(v, slow, fast) {
  const boost = clamp((v - PLAYER_VMAX) / (BOOST_V - PLAYER_VMAX), 0, 1);
  return (lerp(slow, fast, Math.pow(clamp(v / PLAYER_VMAX, 0, 1), 1.6)) + boost * 10) * Math.min(1.25, portraitWiden());
}

// Through the player's eyes: sit in the windshield, look down the hood. The
// camera rides the car's frame, so it turns with the nose and tips on jumps,
// but not the body's cartoon wobble (revving, bumps, squash), which judders.
// The camera sits where the eyes are, a little different for each body.
function eyePoint(out) {
  const car = cars[G.sel], [, sy, sz] = car.spec.scale;
  // ride the body's big hops (a bump over the branch), or the bonnet comes up through the camera
  return car.worldPoint(0, car.eye.y * sy + (car.lift || 0), car.eye.z * sz, out);
}
function eyesPose(out, v) {
  eyePoint(out.pos);
  const car = cars[G.sel], [, sy, sz] = car.spec.scale;
  car.worldPoint(0, car.eye.y * sy + (car.lift || 0) - 1.1, car.eye.z * sz + 30, out.look);
  out.fov = speedFov(v, 62, 76);
}
const eyesOn = () => G.view === 'eyes';
// true while the camera is following the player in the race (chase or eyes)
const racingCam = () => G.state === 'race' || (G.state === 'grid' && G.t >= T_DOLLY);
function racePose(out, s, lat, v, y) {
  // a pit stop is watched from outside, whichever view you race in
  if (eyesOn() && !G.pit) eyesPose(out, v);
  else chasePose(out, s, lat, v, y);
}
function toggleView() {
  G.view = eyesOn() ? 'chase' : 'eyes';
  saveOptions();
  syncView();
  // glide to the new spot; a swoop already under way just lands there instead
  if (racingCam() && blendT >= 1) camBlend(0.45);
}
function syncView() {
  const b = $('view');
  b.textContent = eyesOn() ? '👀' : '🚗';
  b.setAttribute('aria-pressed', String(eyesOn()));
  b.setAttribute('aria-label', eyesOn() ? 'Watch from behind the car' : 'Race through the car’s eyes');
}
// hide the cabin of the car the camera is sitting in (null = none)
function setCockpit(car) {
  if (car === G.cockpitCar) return;
  if (G.cockpitCar) G.cockpitCar.setCockpit(false);
  if (car) car.setCockpit(true);
  G.cockpitCar = car;
  // At speed the bottom of the wide-angle view meets Rosie's hood just
  // 23 cm ahead. Keep more distant depth precision for the outside cameras.
  camera.near = car ? 0.12 : 0.4;
  camera.updateProjectionMatrix();
}

function updateCamera(dt) {
  const p = G.race ? G.race.player : null;
  const playerCar = cars[G.sel];
  const lat = laneOffset(G.sel);
  if (G.freeCam) {
    setCockpit(null);
    camera.updateProjectionMatrix();
    return;
  }
  if (G.state === 'select' || G.state === 'loading') {
    G.selLat = damp(G.selLat, lat, 6, dt);
    // Keep the light bar below the logo and the grille above the name.
    const clearance = !playerCar.eyeTex ? smoothstep(0.9, 1.35, camera.aspect) : 0;
    const bus = playerCar.spec.body === 'bus';
    const dist = (10.2 + (bus ? 6.7 : 4.1) * clearance) * portraitWiden();
    track.sample(START_S + dist, FA);
    want.pos.copy(FA.pos).addScaledVector(FA.side, G.selLat + 2.3 + Math.sin(G.time * 0.4) * 0.4);
    want.pos.y += 1.9;
    track.sample(START_S + 0.6, FB);
    want.look.copy(FB.pos).addScaledVector(FB.side, G.selLat);
    want.look.y += 0.1 - (bus ? 0.68 : 0.55) * clearance;
    want.fov = 33;
  } else if (G.state === 'grid') {
    if (G.t < T_DOLLY) {
      // slide along the row of faces
      const k = smoothstep(0, 1, G.t / T_DOLLY);
      const x = lerp(laneOffset(0) + 0.5, laneOffset(N - 1) - 0.5, k);
      track.sample(START_S + 7.2 * portraitWiden(), FA);
      want.pos.copy(FA.pos).addScaledVector(FA.side, x);
      want.pos.y += 0.95;
      track.sample(START_S, FB);
      want.look.copy(FB.pos).addScaledVector(FB.side, x * 0.82);
      want.look.y += 0.72;
      want.fov = 44;
    } else {
      racePose(want, START_S, lat, 0, 0);
    }
  } else if (G.state === 'race') {
    // the camera follows the player's steering and jumps, a touch behind
    G.camLat = damp(G.camLat, p.lat, G.pit ? 12 : 5, dt); // quicker in the pit lane: the car goes a long way sideways
    G.camY = damp(G.camY, G.pit ? 0 : p.y, 9, dt);
    racePose(want, p.s, G.camLat, p.v, G.camY);
    // a pit stop swings it round to watch the crew, and back, in the same shot
    // a screen between square and 16:9 (an iPad on its side, a folding phone
    // opened out) is not upright, but it is narrower than the 16:9 the pit
    // camera was set up for: stand back for it too
    if (G.pit) level.pitBox.crews[G.pit.slot].cameraPose(want, G.time, Math.max(portraitWiden(), clamp(1.68 / camera.aspect, 1, 1.5)));
  } else if (G.state === 'cup') {
    ceremonyPose(want, dt);
  } else if (G.state === 'finish') {
    if (G.ceremony) {
      racePodiumPose(want, dt);
    } else {
      G.orbit += dt * 0.42;
      const a = G.orbit, r = 7.4 * portraitWiden();
      playerCar.worldPoint(Math.sin(a) * r, 2.1 + Math.sin(a * 0.5) * 0.7, -Math.cos(a) * r, want.pos);
      playerCar.worldPoint(0, 0.8, 0.2, want.look);
      want.fov = 46;
    }
  }
  if (blendT < 1) {
    blendT = Math.min(1, blendT + dt / blendDur);
    const k = smoothstep(0, 1, blendT);
    cam.pos.lerpVectors(from.pos, want.pos, k);
    cam.pos.y += Math.sin(k * Math.PI) * blendArc;
    cam.look.lerpVectors(from.look, want.look, k);
    cam.fov = lerp(from.fov, want.fov, k);
  } else {
    cam.pos.copy(want.pos);
    cam.look.copy(want.look);
    cam.fov = want.fov;
  }
  camera.position.copy(cam.pos);
  if (G.state === 'race' && p) {
    G.shake = Math.max(0, G.shake - dt * 2.5);
    const sh = (Math.pow(clamp(shownV() / PLAYER_VMAX, 0, 1.3), 3) * 0.035 + G.shake * 0.25) * (eyesOn() ? 0.5 : 1);
    camera.position.x += (Math.random() - 0.5) * sh;
    camera.position.y += (Math.random() - 0.5) * sh;
  }
  camera.lookAt(cam.look);
  // in eyes view, hide the player's cabin once the camera has flown into it
  const inside = eyesOn() && racingCam() && cam.pos.distanceToSquared(eyePoint(V2)) < 2.5 * 2.5;
  setCockpit(inside ? playerCar : null);
  if (Math.abs(camera.fov - cam.fov) > 0.01) {
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
  }
}

// The prize-giving: start wide to watch the cup fly down, push in on the
// champion as it lands, then drift round the front of the podium.
function ceremonyPose(out, dt) {
  const c = G.ceremony, t = G.t, f = c.frame;
  G.orbit += dt;
  const push = smoothstep(Ceremony.T_LAND - 0.6, Ceremony.T_LAND + 1.2, t) * (1 - smoothstep(7.5, 10, t));
  const az = Math.sin(Math.max(0, t - 4) * 0.22) * 0.7;
  const dist = lerp(17.5, 13.5, push);
  // in front of the podium (the cars face the camera), swinging side to side.
  // A tall screen stands further back, but swings no further out: that way
  // lie the catch fence, the stands and the hills. It swings a little less far
  // and keeps its distance all the way round the swing, or the cars beside
  // the podium leave the narrow picture at each end of it. (That takes it back
  // past the start gantry, which is put away for the prize-giving.)
  const wide = portraitWiden();
  const across = Math.sin(az) * dist * lerp(1, 0.8, clamp((wide - 1) / 0.15, 0, 1));
  out.pos.copy(f.pos).addScaledVector(f.tan, Math.sqrt((dist * wide) ** 2 - across * across)).addScaledVector(f.side, across);
  out.pos.y += 4.4;
  // look a little above the middle of cup and podium: the words sit top and bottom
  const before = 1 - smoothstep(0, Ceremony.T_LAND, t);
  out.look.copy(f.pos);
  out.look.y += lerp(3.9, 4.4, push) + before * 3;
  out.fov = 46;
}

// Single-race podium camera: frame all three podium steps clearly alongside the
// full standings card (shifted slightly left on wide screens, lifted into the
// upper half on upright screens).
function racePodiumPose(out, dt) {
  const c = G.ceremony, f = c.frame;
  G.orbit += dt;
  const wide = portraitWiden();
  const fov = 44;
  if (camera.aspect >= 1.1) {
    const dist = 15.2;
    const az = Math.sin(G.orbit * 0.25) * 0.26;
    const shift = clamp((camera.aspect - 1.05) * 3.8, 0, 2.6);
    const across = Math.sin(az) * dist * 0.8 + shift * 0.65;
    const ahead = Math.sqrt(Math.max(1, dist * dist - (Math.sin(az) * dist * 0.8) ** 2));
    out.pos.copy(f.pos).addScaledVector(f.tan, ahead).addScaledVector(f.side, across);
    out.pos.y += 3.5;
    out.look.copy(f.pos).addScaledVector(f.side, shift);
    out.look.y += 1.9;
  } else {
    const dist = 15.6 * wide;
    const az = Math.sin(G.orbit * 0.22) * 0.24;
    const across = Math.sin(az) * dist * 0.45;
    const ahead = Math.sqrt(Math.max(1, dist * dist - across * across));
    out.pos.copy(f.pos).addScaledVector(f.tan, ahead).addScaledVector(f.side, across);
    out.pos.y += 4.0;
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const liftFrac = clamp((1.1 - camera.aspect) * 0.52, 0, 0.28);
    out.look.copy(f.pos);
    out.look.y += 1.9 - liftFrac * halfH;
  }
  out.fov = fov;
}

// ------------------------------------------------------------------ flow
const T_DOLLY = 3.2; // camera slides along the grid
const T_SWOOP = 1.7; // camera flies round behind the player
const T_COUNT = 0.95; // seconds per countdown number
const T_PANEL = 1.4; // the finish screen comes up this long after the flag
const ui = {
  select: $('select'), hud: $('hud'), count: $('count'), touch: $('touch'), finish: $('finish'), cupScreen: $('cupScreen'),
  board: $('board'), standings: $('standings'), finWinner: $('finWinner'), finPts: $('finPts'), cupChip: $('cupChip'), again: $('again'),
  carName: $('carName'), placeNum: $('placeNum'), placeSuf: $('placeSuf'), place: $('place'),
  lap: $('lap'), lapNum: $('lapNum'), lapTotal: $('lapTotal'), speedFill: $('speedFill'), speedNum: $('speedNum'), hint: $('hint'), banner: $('banner'),
  finPlace: $('finPlace'), finMedal: $('finMedal'), fade: $('fade'), speedo: $('speedo'),
};
const show = (el, on) => el.classList.toggle('hidden', !on);
// A tap on a menu button. A lone finger is answered by its click, as it always
// was. But a browser only makes a click out of a lone finger: with a thumb
// resting on the edge of the screen, or another finger holding FAST, a second
// finger's tap makes none and the button was dead. So a finger that is not the
// first one down is answered when it lifts on the button.
function onTap(el, fn) {
  let down = null, answered = -1e9;
  const act = (e) => { e.preventDefault(); wake(); fn(); el.blur(); };
  el.addEventListener('pointerdown', (e) => {
    answered = -1e9; // a new finger: whatever it does is its own tap, not the click of the last one
    if (e.pointerType === 'touch' && !e.isPrimary) down = e.pointerId;
  });
  el.addEventListener('pointercancel', () => { down = null; });
  el.addEventListener('pointerup', (e) => {
    if (down === null || e.pointerId !== down) return;
    down = null;
    const r = el.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.left + r.width || e.clientY < r.top || e.clientY > r.top + r.height) return; // slid off: not a tap
    act(e);
    answered = performance.now(); // after the work: a click, if one comes, is not sent until this is done
  });
  el.addEventListener('click', (e) => {
    // should a browser make a click of that finger after all, it has been answered
    if (performance.now() - answered < 1000) { answered = -1e9; e.preventDefault(); return; }
    act(e);
  });
}

// The camera faces the lineup. Match its left-to-right order and the
// arrow keys, even for cars outside the eight lanes in the preview.
const racerBtns = fleet.map((car, index) => {
  const button = document.createElement('button');
  button.className = 'racer';
  button.title = car.spec.name;
  button.setAttribute('aria-label', car.spec.name);
  button.append(photos[index]);
  onTap(button, () => {
    if (G.state === 'select') pick(index);
  });
  return button;
});
$('racers').append(...racerBtns.slice().reverse());

// --- track and lap choice on the pick screen
const trackBtns = TRACKS.map((def) => {
  const b = document.createElement('button');
  b.className = 'trk';
  b.setAttribute('aria-label', def.name);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 132;
  drawThumb(cv, new Track(def.points));
  const name = document.createElement('span');
  name.textContent = def.name;
  b.append(cv, name);
  onTap(b, () => tapTrack(def.id));
  $('tracks').append(b);
  return b;
});
// the Johan Cup: the picked tracks in a row
const cupBtn = (() => {
  const b = document.createElement('button');
  b.className = 'trk cup';
  b.setAttribute('aria-label', 'Johan Cup: race the tracks you pick');
  const cv = document.createElement('canvas');
  cv.width = cv.height = 132;
  const g = cv.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '96px "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
  g.fillText('🏆', 66, 72);
  const name = document.createElement('span');
  name.textContent = 'Johan Cup';
  b.count = document.createElement('span'); // how many races, shown in cup mode
  b.count.className = 'cupcount';
  b.append(cv, name, b.count);
  onTap(b, chooseCup);
  $('tracks').append(b);
  return b;
})();
// the track's shape, like the map in the race (screen-up = +z, +x to the left)
function drawThumb(cv, t) {
  const g = cv.getContext('2d'), W = cv.width;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of t.pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  const k = (W * 0.76) / Math.max(x1 - x0, z1 - z0);
  const r = Math.min(1, (t.closestApproach() * k * 0.72) / 15); // keep a hairpin's legs apart
  const X = (x) => W / 2 - (x - (x0 + x1) / 2) * k, Y = (z) => W / 2 - (z - (z0 + z1) / 2) * k;
  g.beginPath();
  for (let i = 0; i <= t.n; i += 6) { const p = t.pts[i % t.n]; i ? g.lineTo(X(p.x), Y(p.z)) : g.moveTo(X(p.x), Y(p.z)); }
  g.closePath();
  g.lineJoin = 'round';
  g.strokeStyle = '#1a1220'; g.lineWidth = 15 * r; g.stroke();
  g.strokeStyle = '#ffffff'; g.lineWidth = 8 * r; g.stroke();
  const p = t.pts[0];
  g.fillStyle = '#ef3b2d';
  g.beginPath(); g.arc(X(p.x), Y(p.z), 9, 0, Math.PI * 2); g.fill();
  g.lineWidth = 3; g.strokeStyle = '#1a1220'; g.stroke();
}
function markOptions() {
  const cup = G.mode === 'cup';
  TRACKS.forEach((def, i) => {
    const b = trackBtns[i], race = G.cupTracks.indexOf(def.id) + 1; // 0 = not in the cup
    b.classList.toggle('on', !cup && def.id === G.trackId);
    b.classList.toggle('incup', cup && race > 0);
    if (cup && race) b.dataset.race = race;
    else delete b.dataset.race;
  });
  cupBtn.classList.toggle('on', cup);
  const n = G.cupTracks.length;
  cupBtn.count.textContent = `${n} race${n > 1 ? 's' : ''}`;
  $('tracks').classList.toggle('cupmode', cup);
  show($('cupHint'), cup);
  $('laps2').classList.toggle('on', G.laps === 2);
  $('laps3').classList.toggle('on', G.laps === 3);
}
function chooseTrack(id) {
  if (G.state !== 'select' || G.switching) return;
  audio.blip();
  G.mode = 'single';
  markOptions();
  saveOptions();
  if (id === G.trackId) return;
  G.trackId = id;
  markOptions();
  saveOptions();
  G.switching = true;
  fadeThen(() => { loadLevel(id); G.switching = false; });
}
// The Johan Cup on and off. Off again, the pick screen stays on the track it shows.
function chooseCup() {
  if (G.state !== 'select' || G.switching) return;
  audio.blip();
  G.mode = G.mode === 'cup' ? 'single' : 'cup';
  markOptions();
  saveOptions();
  if (G.mode === 'cup') showCupStart();
}
// The cup starts on its first track, so show that one behind the cars. Taps
// during the fade still count: afterwards it catches up with the first track.
function showCupStart() {
  if (G.switching || G.mode !== 'cup' || G.trackId === G.cupTracks[0]) return;
  G.switching = true;
  fadeThen(() => { loadLevel(G.cupTracks[0]); G.switching = false; saveOptions(); showCupStart(); });
}
// A track tile: in the cup, tap to put it in or take it out (the last one
// stays); otherwise race on it.
function tapTrack(id) {
  if (G.mode !== 'cup') return chooseTrack(id);
  if (G.state !== 'select' || !TRACK_IDS.includes(id)) return;
  if (G.cupTracks.length === 1 && G.cupTracks[0] === id) {
    // the only track left in the cup: say no with a wiggle
    const b = trackBtns[TRACK_IDS.indexOf(id)];
    b.classList.remove('nope');
    void b.offsetWidth;
    b.classList.add('nope');
    audio.tone(160, 0.12, 0.25);
    return;
  }
  audio.blip();
  G.cupTracks = toggleCupTrack(G.cupTracks, id, TRACK_IDS);
  markOptions();
  saveOptions();
  showCupStart();
}
function chooseLaps(n) {
  if (G.state !== 'select') return;
  audio.blip();
  G.laps = n;
  markOptions();
  saveOptions();
}

function paintName(el, spec) {
  if (spec.livery === 'rainbow') {
    el.replaceChildren(...[...spec.name].map((ch, i) => {
      const span = document.createElement('span');
      span.textContent = ch;
      span.style.color = RAINBOW[i % RAINBOW.length];
      return span;
    }));
  } else {
    el.textContent = spec.name;
    el.style.color = spec.textColor ?? spec.color;
  }
}

function setName() {
  const spec = cars[G.sel].spec;
  paintName(ui.carName, spec);
  $('pickLabel').textContent = spec.label ?? 'Pick your racer!';
  ui.carName.classList.toggle('long', spec.name.length > 8);
  ui.carName.classList.remove('pop');
  void ui.carName.offsetWidth;
  ui.carName.classList.add('pop');
}

function lineUp(starters) {
  cars.splice(0, N, ...starters);
  for (const car of fleet) car.root.visible = cars.includes(car);
  minimap.specs = cars.map(c => c.spec);
}

function pick(i, fromUser = true) {
  // Slide the garage along when the selection reaches the last lane.
  const index = (i + fleet.length) % fleet.length;
  const start = Math.max(0, index - N + 1);
  lineUp(fleet.slice(start, start + N));
  G.sel = index - start;
  racerBtns.forEach((button, i) => {
    button.classList.toggle('on', i === index);
    button.setAttribute('aria-pressed', String(i === index));
  });
  setName();
  if (fromUser) {
    cars[G.sel].hop();
    G.revKick[G.sel] = 1;
    audio.blip();
  }
}

function showSelect() {
  const selected = G.state === 'loading' ? firstPick : cars[G.sel].index;
  G.state = 'select';
  G.t = 0;
  G.race = null;
  G.cup = null;
  G.finishOrder = null;
  G.finishFade = false;
  if (!G.switching) ui.fade.classList.remove('on');
  endCeremony();
  ui.finish.classList.remove('cup');
  ui.finish.classList.remove('single');
  markOptions();
  if (!audio.musicOn) audio.startMusic(); // the song plays on the pick screen; one already playing carries on
  G.com = null;
  announcer.stop();
  abortPit();
  pick(selected, false);
  G.selLat = laneOffset(G.sel);
  G.mud.fill(0); // washed for the line-up (mud only wears off while racing)
  if (level.pitBox) level.pitBox.clear();
  document.body.classList.remove('racing');
  document.body.classList.remove('podium');
  show(ui.select, true); show(ui.hud, false); show(ui.count, false); show(ui.touch, false); show(ui.finish, false); show(ui.cupScreen, false);
  world.setLights('off');
  blendT = 1;
}

// glide: fly the camera over from where it is (the pick screen on the same track)
function startGrid(glide = G.state === 'select') {
  audio.ensure(N);
  audio.stopMusic();
  // Replays draw new opponents. A cup keeps each driver's points in one slot.
  if (!G.cup || G.cup.raceNo === 1) lineUp(raceField(fleet, cars[G.sel], G.sel));
  const names = cars.map(c => c.spec.name);
  G.race = new Race({
    trackLength: track.length, laps: G.laps, pitLap: G.laps >= 3 ? 2 : 0, playerIndex: G.sel, count: N,
    lengths: cars.map(c => c.length),
    seed: (Math.random() * 1e9) | 0, course: level.def.course,
  });
  syncLap(1, G.race.laps, false);
  announcer.stop();
  const cup = G.cup ? { race: G.cup.raceNo, races: G.cup.races } : null;
  G.com = new Commentator({ names, playerIndex: G.sel, laps: G.laps, trackName: level.def.name, cup });
  show(ui.cupChip, !!cup);
  if (cup) { $('cupNo').textContent = cup.race; $('cupOf').textContent = cup.races; }
  announcer.prefetch(linesFor(ALL_LINES, names[G.sel], level.def.name, names).map((l) => l.text));
  abortPit(); // the crews wait in their garages
  show(ui.speedo, true);
  G.mud.fill(0);
  cars.forEach((c) => c.setMud(0));
  if (level.ring) level.ring.reset(false);
  G.ringLap = 0;
  G.ringAt = -1;
  G.usedBank = false;
  syncBank();
  G.state = 'grid';
  G.t = 0;
  G.countStep = -1;
  G.placeShown = 0;
  G.lapShown = 1;
  G.idle = 0;
  G.finishPanel = false;
  G.finishOrder = null;
  G.finishFade = false;
  if (!G.switching) ui.fade.classList.remove('on');
  ui.finish.classList.remove('cup');
  ui.finish.classList.remove('single');
  G.camLat = laneOffset(G.sel);
  G.camY = 0;
  G.shake = 0;
  G.steered = false;
  G.pitch.fill(0);
  G.weave.fill(1);
  document.body.classList.add('racing');
  document.body.classList.remove('podium');
  show(ui.select, false); show(ui.hud, false); show(ui.finish, false); show(ui.touch, false); show(ui.count, false); show(ui.cupScreen, false);
  endCeremony();
  ui.hint.classList.remove('on');
  bannerAnimation?.cancel();
  world.setLights('off');
  // From the pick screen the camera glides over; after a race it is somewhere
  // far round the track, so cut straight to the grid instead.
  if (glide) camBlend(0.7);
  else blendT = 1;
  G.swooped = false;
}

function syncLap(lap, total, pop = false) {
  const st = lapStatus(lap, total);
  G.lapShown = st.current;
  ui.lapNum.textContent = String(st.current);
  ui.lapTotal.textContent = String(st.total);
  ui.lap.classList.toggle('final', st.isFinal && st.total > 1);
  if (pop) bounce(ui.lap, 'scale(1.32) rotate(4deg)', 420);
}

function go() {
  G.race.start();
  G.state = 'race';
  G.t = 0;
  show(ui.hud, true);
  syncLap(1, G.race.laps, false);
  audio.cheer(2.6, 0.3);
  audio.startMusic();
}

const scoreText = n => `${n} ${n === 1 ? 'point' : 'points'}!`;

function finishRace() {
  const place = G.race.player.place;
  const standings = standingsFrom(G.race.cars);
  syncLap(G.race.lapOf(G.race.player), G.race.laps, false);
  abortPit();
  endCeremony();
  G.state = 'finish';
  G.t = 0;
  G.orbit = 0;
  G.confettiAt = 0;
  G.finishFade = false;
  G.finishOrder = standings.map((r) => r.index);
  letGoAll();
  show(ui.hud, false);
  show(ui.touch, false);
  ui.hint.classList.remove('on');
  ui.finPlace.textContent = `${place}${ordinalSuffix(place)}!`;
  ui.finMedal.textContent = ['🏆', '🥈', '🥉'][place - 1] || '⭐';
  ui.finish.classList.toggle('cup', !!G.cup);
  ui.finish.classList.toggle('single', !G.cup);
  show(ui.board, !!G.cup);
  show(ui.standings, !G.cup);
  show(ui.finWinner, !G.cup);
  show(ui.finPts, !!G.cup);
  show(ui.cupChip, false);
  G.board = null; // a table left half way through its show (a quick tap on the last cup screen) is done with
  if (G.cup) {
    // everybody's place as the player crosses the line, into the cup table
    const gained = G.cup.record(placesFrom(G.race.cars));
    ui.finPts.textContent = '+' + scoreText(gained[G.sel]);
    buildBoard(gained);
    ui.again.textContent = G.cup.done ? '🏆 The Johan Cup!' : 'Next Race ▶';
  } else {
    const winnerSpec = cars[G.finishOrder[0]].spec;
    setWinnerHeading(winnerSpec);
    buildStandings(standings);
    ui.again.textContent = 'Race Again';
  }
  audio.fanfare();
  audio.cheer(4.5, place <= 3 ? 0.5 : 0.35);
  camBlend(1.4);
}

function setWinnerHeading(spec) {
  const nameEl = document.createElement('span');
  nameEl.className = 'win-name';
  paintName(nameEl, spec);
  const verb = document.createElement('span');
  verb.className = 'win-verb';
  verb.textContent = ' wins!';
  ui.finWinner.replaceChildren('🏆 ', nameEl, verb);
  ui.finWinner.classList.toggle('long', spec.name.length > 10);
}

// Full final standings (1st to last) for a single race, with each car's
// 3D portrait so even a pre-reader can spot their pick and who won.
function buildStandings(standings) {
  ui.standings.replaceChildren();
  const head = document.createElement('div');
  head.className = 'shead';
  head.textContent = 'Final Standings';
  ui.standings.append(head);
  const medals = ['🥇', '🥈', '🥉'];
  for (const { index, place } of standings) {
    const car = cars[index], spec = car.spec;
    const row = document.createElement('div');
    row.className = 'srow' + (place <= 3 ? ` p${place}` : '') + (index === G.sel ? ' me' : '');
    row.dataset.place = String(place);
    const rk = document.createElement('span');
    rk.className = 'srk';
    rk.textContent = medals[place - 1] || String(place);
    const pic = document.createElement('canvas');
    pic.className = 'spic';
    pic.width = 64;
    pic.height = 48;
    const photo = photos[car.index];
    if (photo) pic.getContext('2d').drawImage(photo, 0, 0, pic.width, pic.height);
    const nm = document.createElement('span');
    nm.className = 'snm';
    paintName(nm, spec);
    row.append(rk, pic, nm);
    if (index === G.sel) {
      const tag = document.createElement('span');
      tag.className = 'syou';
      tag.textContent = 'YOU';
      row.append(tag);
    }
    ui.standings.append(row);
  }
}

// Put all eight racers onto the 3D podium at the end of a single race
// (top three on the gold/silver/bronze steps, the rest beside them).
function showRacePodium(order) {
  const champ = order[0], spec = cars[champ].spec;
  endCeremony();
  G.orbit = 0;
  podium.reset(track, START_S, order, spec, cars.map(c => c.spec.color), cars[champ].height, { trophy: false });
  G.ceremony = podium;
  G.ceremony.champ = champ;
  scene.add(G.ceremony.group);
  document.body.classList.add('podium');
  cars.forEach((c) => { c.root.visible = true; });
  cars[champ].hop();
  G.revKick[champ] = 1;
  world.setLights('off');
  blendT = 1;
}

// Lap 2 of 3: every car makes a pit stop (pitlane.js). Yours is one take:
// the camera swings round to watch your crew, and back for the launch.
// the speed on the screen
const shownV = () => G.race.player.v;

// You have been called in.
function startPit() {
  G.pit = G.race.pitRun;
  G.pitStage = 'in';
  if (eyesOn()) camBlend(0.7); // out through the windshield to watch
  show(ui.touch, false);
  ui.hint.classList.remove('on');
  banner('PIT STOP!');
  audio.blip();
}

// You are back on the road: back to the player.
function endPit() {
  G.pit = null;
  G.pitStage = '';
  if (eyesOn() && G.state === 'race') camBlend(0.6); // and back in behind the wheel
  show(ui.touch, G.state === 'race');
}

// Leaving the race part way through a stop (a new race, the pick screen).
function abortPit() {
  if (G.pit) endPit();
  if (level && level.pitBox) level.pitBox.stop();
}


// ------------------------------------------------------------------ the Johan Cup
function startCup() {
  G.cup = new Circuit(G.cupTracks, N);
  cupRace();
}
// The cup's next race: load its track if we aren't on it, then to the grid.
function cupRace() {
  const id = G.cup.trackId;
  if (G.state === 'select' && level.def.id === id) return startGrid();
  G.switching = true;
  fadeThen(() => {
    if (level.def.id !== id) loadLevel(id);
    G.switching = false;
    startGrid(false);
  });
}
function nextFromFinish() {
  if (!G.cup) {
    G.switching = true; // one tap only, however fast the second comes
    fadeThen(() => { G.switching = false; startGrid(); });
  } else if (G.cup.done) {
    G.switching = true; // one tap only, however fast the second comes
    fadeThen(() => { G.switching = false; startCeremony(); });
  }
  else cupRace();
}

// The points table on the finish screen: rows start in the order before this
// race, the points just won pop up and count in, then the rows slide into the
// new order.
function buildBoard(gained) {
  const cup = G.cup, done = cup.results.length;
  const before = cup.table(done - 1), after = cup.table();
  const rankBefore = [], ptsBefore = [];
  before.forEach((r) => { rankBefore[r.index] = r.rank; ptsBefore[r.index] = r.points; });
  ui.board.style.setProperty('--rows', N);
  ui.board.replaceChildren();
  const rows = [];
  for (let i = 0; i < N; i++) {
    const spec = cars[i].spec;
    const row = document.createElement('div');
    row.className = 'brow' + (i === G.sel ? ' me' : '');
    row.style.setProperty('--r', rankBefore[i] - 1);
    row.innerHTML = '<span class="rk"></span><span class="dot"></span><span class="nm"></span><span class="gain"></span><b class="pts"></b>';
    row.querySelector('.rk').textContent = rankBefore[i];
    row.querySelector('.dot').style.background = spec.color;
    const nm = row.querySelector('.nm');
    nm.textContent = spec.name;
    nm.style.color = spec.textColor ?? spec.color;
    row.querySelector('.gain').textContent = `+${gained[i]}`;
    row.querySelector('.pts').textContent = ptsBefore[i];
    ui.board.append(row);
    rows.push(row);
  }
  G.board = { rows, from: ptsBefore, to: cup.points.slice(), rank: after, step: 0 };
}
const BOARD_GAIN = 2.2, BOARD_COUNT = 0.9, BOARD_SORT = 3.4; // seconds after the finish
function updateBoard() {
  const b = G.board;
  if (!b || G.state !== 'finish') return;
  const t = G.t;
  if (b.step === 0 && t > BOARD_GAIN) {
    b.step = 1;
    b.rows.forEach((r) => r.querySelector('.gain').classList.add('on'));
    audio.ding();
  }
  if (b.step >= 1) {
    const k = clamp((t - BOARD_GAIN - 0.2) / BOARD_COUNT, 0, 1);
    b.rows.forEach((r, i) => {
      const el = r.querySelector('.pts'), v = String(Math.round(lerp(b.from[i], b.to[i], k)));
      if (el.textContent !== v) el.textContent = v;
    });
  }
  if (b.step === 1 && t > BOARD_SORT) {
    b.step = 2;
    for (const r of b.rank) {
      const row = b.rows[r.index];
      row.style.setProperty('--r', r.rank - 1);
      row.querySelector('.rk').textContent = r.rank;
    }
    audio.whoosh();
    G.board = null;
  }
}

function startCeremony() {
  const table = G.cup.table();
  const order = table.map((r) => r.index), champ = order[0], spec = cars[champ].spec;
  endCeremony();
  G.state = 'cup';
  G.t = 0;
  G.orbit = 0;
  G.race = null;
  G.com = null;
  G.fireworkAt = Ceremony.T_LAND + 0.3;
  announcer.stop();
  podium.reset(track, START_S, order, spec, cars.map(c => c.spec.color), cars[champ].height);
  G.ceremony = podium;
  G.ceremony.champ = champ;
  scene.add(G.ceremony.group);
  document.body.classList.add('podium');
  G.mud.fill(0);
  cars.forEach((c) => { c.setMud(0); c.root.visible = true; });
  show(ui.hud, false); show(ui.touch, false); show(ui.finish, false); show(ui.count, false);
  show(ui.cupScreen, true);
  ui.finish.classList.remove('cup');
  ui.finish.classList.remove('single');
  $('cupSub').textContent = 'AND THE WINNER IS…';
  const w = $('cupWinner');
  w.textContent = `${spec.name}!`;
  w.classList.toggle('long', spec.name.length > 8);
  w.style.color = spec.textColor ?? spec.color;
  w.classList.remove('on');
  const place = table.findIndex((r) => r.index === G.sel) + 1;
  $('cupYou').textContent = champ === G.sel ? `${scoreText(G.cup.points[G.sel])} You are the champion!` : `You came ${place}${ordinalSuffix(place)} with ${scoreText(G.cup.points[G.sel])}`;
  $('cupYou').classList.remove('on');
  $('cupBtns').classList.remove('on');
  world.setLights('off');
  blendT = 1;
  // "And the winner of the Johan Cup is..." lands with the cup
  const lines = cupWinLines(ALL_LINES, spec.name);
  const line = lines[Math.floor(Math.random() * lines.length)];
  G.ceremony.line = line ? line.text : null;
  audio.cheer(3, 0.3);
}
function endCeremony() {
  document.body.classList.remove('podium');
  if (!G.ceremony) return;
  scene.remove(G.ceremony.group);
  G.ceremony = null;
}
function updateCeremony(dt) {
  const c = G.ceremony;
  if (!c) return;
  // "And the winner of the Johan Cup is..." builds up to the cup landing; a line
  // that opens with the winner's name would give it away, so it waits for the cup
  const lineAt = c.line && c.line.startsWith(cars[c.champ].spec.name) ? Ceremony.T_LAND : 0.4;
  if (c.line && G.t > lineAt) { announcer.say(c.line); c.line = null; }
  if (c.update(dt, G.time)) {
    // the cup lands on the champion
    audio.fanfare();
    audio.cheer(6, 0.6);
    cars[c.champ].hop();
    G.revKick[c.champ] = 1;
    confetti.burst(cars[c.champ].root.position, 220, 7);
    $('cupSub').textContent = 'CHAMPION';
    $('cupWinner').classList.add('on');
    $('cupYou').classList.add('on');
    c.cupCentre(V);
    for (let k = 0; k < 120; k++) {
      const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * 2, u = 4 + Math.random() * 6;
      sparks.spawn(V.x, V.y, V.z, Math.cos(a) * u, e * u * 0.6, Math.sin(a) * u, 0.7 + Math.random() * 0.5, 0.4, 0.05, 3.2, 2.5, 0.8, 1, -5);
    }
  }
  if (!c.landed) return;
  const a = G.t - Ceremony.T_LAND;
  if (a > 2 && !$('cupBtns').classList.contains('on')) $('cupBtns').classList.add('on');
  // twinkles round the cup
  if (Math.random() < dt * 14) {
    c.cupCentre(V);
    const r = 1.1 + Math.random() * 0.8, th = Math.random() * Math.PI * 2;
    sparks.spawn(V.x + Math.cos(th) * r, V.y + (Math.random() - 0.4) * 2.2, V.z + Math.sin(th) * r, 0, 0.4, 0, 0.5, 0.2, 0.02, 4, 3.4, 1.6, 1, 0);
  }
  // the podium cars bounce for joy
  if (Math.random() < dt * 1.6) cars[c.order[Math.floor(Math.random() * 3)]].hop();
  if (a < 10) {
    G.confettiAt -= dt;
    if (G.confettiAt <= 0) { G.confettiAt = 0.7; confetti.burst(cars[c.champ].root.position, 60, 6); }
  }
  // fireworks behind the podium
  if (G.t > G.fireworkAt) {
    G.fireworkAt = G.t + 0.45 + Math.random() * 0.7;
    firework();
  }
}
const FIREWORK_COLORS = [[3, 0.6, 0.6], [3, 2.4, 0.5], [0.6, 1.6, 3], [0.7, 3, 1.2], [2.6, 0.8, 3], [3, 3, 3], [3, 1.4, 0.3]];
function firework() {
  const f = G.ceremony.frame;
  track.sample(START_S - 18 - Math.random() * 22, FA);
  V.copy(FA.pos).addScaledVector(FA.side, (Math.random() - 0.5) * 34);
  V.y = f.pos.y + 15 + Math.random() * 12;
  const [r, g, b] = FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];
  const n = 110, u = 7 + Math.random() * 4;
  for (let k = 0; k < n; k++) {
    // even-ish directions over a sphere
    const y = 1 - (2 * (k + 0.5)) / n, rr = Math.sqrt(1 - y * y), th = k * 2.39996;
    const s = u * (0.85 + Math.random() * 0.3);
    fireworks.spawn(V.x, V.y, V.z, Math.cos(th) * rr * s, y * s, Math.sin(th) * rr * s, 1.3 + Math.random() * 0.6, 0.75, 0.12, r, g, b, 1, -4);
  }
  // a bright flash in the middle
  fireworks.spawn(V.x, V.y, V.z, 0, 0, 0, 0.35, 5, 1, r, g, b, 1, 0);
  audio.noiseBurst({ dur: 0.5, vol: 0.16, f0: 160, f1: 900, f2: 120, q: 0.7, attack: 0.002 });
}

function fadeThen(fn) {
  ui.fade.classList.add('on');
  setTimeout(() => {
    fn();
    requestAnimationFrame(() => ui.fade.classList.remove('on'));
  }, 220);
}

// ------------------------------------------------------------------ input
function press(what) {
  if (G.state === 'select') {
    // The camera faces the cars, so screen-right is the cars' left (lower lane numbers).
    if (what === 'left') pick(cars[G.sel].index + 1);
    else if (what === 'right') pick(cars[G.sel].index - 1);
    else if ((what === 'ok' || what === 'up') && !G.switching) {
      if (G.mode === 'cup') startCup();
      else startGrid();
    } else if (what === 'down') {
      // Down on the pick screen: next track, then the Johan Cup, then round again
      const i = G.mode === 'cup' ? TRACKS.length : TRACKS.findIndex((d) => d.id === G.trackId);
      if (i === TRACKS.length - 1) chooseCup();
      else chooseTrack(TRACKS[(i + 1) % (TRACKS.length + 1)].id);
    } else if (what === 'laps') chooseLaps(G.laps === 2 ? 3 : 2);
  } else if (G.state === 'finish' && G.finishPanel && G.t > 3) {
    if ((what === 'ok' || what === 'up') && !G.switching) nextFromFinish();
  } else if (G.state === 'cup' && G.t > Ceremony.T_LAND + 2.5) {
    if ((what === 'ok' || what === 'up') && !G.switching) startCup();
  }
}
// Who is holding each pedal: fingers (by pointer id) and keys. A pedal is down
// while anybody holds it, so a second finger lifting (or a finger patting the
// button while the key is held) does not let go of it.
const holders = { up: new Set(), down: new Set(), left: new Set(), right: new Set() };
function hold(key, who, on) {
  if (on) holders[key].add(who);
  else holders[key].delete(who);
  G.input[key] = holders[key].size > 0;
}
function letGoAll() {
  for (const key in holders) { holders[key].clear(); G.input[key] = false; }
  syncPedals();
}
// Belt and braces: a finger's lift reaches its pedal even while the pedals are
// hidden for the pit stop, but should one ever go missing the pedal would stay
// down until the flag. The browser keeps its own count of fingers on the
// screen: when that says none, no pedal is held by a finger (keys are not
// fingers and stay as they are).
const notFingers = new Set(); // pointer ids of a mouse or a pen holding a pedal: the count of fingers says nothing about them
function fingersGone(e) {
  if (!e.touches || e.touches.length) return;
  for (const key in holders) {
    for (const who of holders[key]) if (typeof who === 'number' && !notFingers.has(who)) holders[key].delete(who);
    G.input[key] = holders[key].size > 0;
  }
  syncPedals();
}
document.addEventListener('touchend', fingersGone, { capture: true, passive: true });
document.addEventListener('touchcancel', fingersGone, { capture: true, passive: true });
function syncPedals() {
  $('btnUp').classList.toggle('on', G.input.up);
  $('btnDown').classList.toggle('on', G.input.down);
  $('btnLeft').classList.toggle('on', G.input.left);
  $('btnRight').classList.toggle('on', G.input.right);
}
window.addEventListener('keydown', (e) => {
  const k = e.key;
  // On the title any key is PLAY, and goes no further (Up would start a race).
  if (G.title || G.titleFade) { // still fading: a second press is not GO
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!e.repeat) G.booted ? leaveTitle() : wake(); // still warming up: at least turn the sound on
    return;
  }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Enter'].includes(k)) e.preventDefault();
  if (e.repeat) return;
  wake();
  const who = `key:${k.toLowerCase()}`;
  if (k === 'ArrowUp' || k === 'w' || k === 'W') { hold('up', who, true); press('up'); }
  else if (k === 'ArrowDown' || k === 's' || k === 'S') { hold('down', who, true); press('down'); }
  else if (k === 'l' || k === 'L') press('laps');
  else if (k >= '1' && k <= String(TRACKS.length)) tapTrack(TRACKS[+k - 1].id);
  else if (k === String(TRACKS.length + 1) || k === 'c' || k === 'C') chooseCup();
  else if (k === 'ArrowLeft' || k === 'a' || k === 'A') { hold('left', who, true); press('left'); }
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') { hold('right', who, true); press('right'); }
  else if (k === ' ' && G.state === 'race') useBank();
  else if (k === 'Enter' || k === ' ') press('ok');
  else if (k === 'm' || k === 'M') toggleMute();
  else if (k === 'v' || k === 'V') toggleView();
  syncPedals();
});
window.addEventListener('keyup', (e) => {
  const k = e.key, who = `key:${k.toLowerCase()}`;
  if (k === 'ArrowUp' || k === 'w' || k === 'W') hold('up', who, false);
  else if (k === 'ArrowDown' || k === 's' || k === 'S') hold('down', who, false);
  else if (k === 'ArrowLeft' || k === 'a' || k === 'A') hold('left', who, false);
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') hold('right', who, false);
  syncPedals();
});
window.addEventListener('blur', letGoAll);
for (const [id, key] of [['btnUp', 'up'], ['btnDown', 'down'], ['btnLeft', 'left'], ['btnRight', 'right']]) {
  const el = $(id);
  const set = (on) => (e) => {
    e.preventDefault();
    wake();
    if (on && el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch {} }
    if (on && (e.pointerType === 'mouse' || e.pointerType === 'pen')) notFingers.add(e.pointerId);
    else notFingers.delete(e.pointerId); // let go, or a finger now has this id
    hold(key, e.pointerId, on);
    syncPedals();
  };
  el.addEventListener('pointerdown', set(true));
  el.addEventListener('pointerup', set(false));
  el.addEventListener('pointercancel', set(false));
  el.addEventListener('lostpointercapture', set(false));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
// the golden boost button: spend a boost saved from the ring
$('btnBoost').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  wake();
  useBank();
});
$('btnBoost').addEventListener('contextmenu', (e) => e.preventDefault());
function useBank() {
  if (G.state !== 'race' || G.pit || !G.race.useBoost()) return;
  G.usedBank = true;
  syncBank();
}
// the count on the boost button; pops when it changes
function syncBank(pop = false) {
  const n = G.race ? G.race.player.banked : 0;
  if (n === G.bankShown && !pop) return;
  G.bankShown = n;
  const b = $('btnBoost');
  $('bankNum').textContent = n;
  b.classList.toggle('empty', n === 0);
  if (pop) bounce(b, 'scale(1.6) rotate(-10deg)', 500);
}

const tap = (id, fn) => onTap($(id), fn);
tap('prev', () => press('left'));
tap('next', () => press('right'));
tap('go', () => press('ok'));
// The finish screen's buttons are on the page from T_PANEL but only fade in
// 0.9 s later (.fin-btns in style.css): until they can be seen, a tap there is
// a child still steering (on an upright screen the pedals sat right on top).
const finishButtonsUp = () => G.state === 'finish' && G.finishPanel && G.t > T_PANEL + 0.9;
tap('again', () => { if (!G.switching && finishButtonsUp()) nextFromFinish(); });
// back to the pick screen: like every other button, one tap at a time, so a
// second tap during the fade (on this or on the big button) does nothing
const toPick = () => {
  if (G.switching) return;
  G.switching = true;
  fadeThen(() => {
    G.switching = false;
    showSelect();
    // a cup ends on its last track; the next one starts on its first, so wait there
    if (G.mode === 'cup' && G.trackId !== G.cupTracks[0]) { loadLevel(G.cupTracks[0]); saveOptions(); }
  });
};
tap('pick', () => { if (finishButtonsUp()) toPick(); });
tap('cupAgain', () => { if (!G.switching) startCup(); });
tap('cupPick', toPick);
function toggleMute() {
  audio.setMuted(!audio.muted);
  announcer.setMuted(audio.muted);
  $('mute').textContent = audio.muted ? '🔇' : '🔊';
}
tap('mute', toggleMute);
tap('view', toggleView);
syncView();
tap('laps2', () => chooseLaps(2));
tap('laps3', () => chooseLaps(3));
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

// tap a car to choose it
const ray = new THREE.Raycaster();
const sphere = new THREE.Sphere();
canvas.addEventListener('pointerdown', (e) => {
  wake();
  if (G.state !== 'select') return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  let best = -1, bestD = Infinity;
  for (let i = 0; i < N; i++) {
    sphere.center.copy(cars[i].root.position);
    sphere.center.y += 0.7;
    sphere.radius = 1.25;
    if (ray.ray.intersectSphere(sphere, V)) {
      const d = V.distanceTo(camera.position);
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  if (best >= 0 && best !== G.sel) pick(cars[best].index);
  else if (best === G.sel) cars[best].hop();
});

// Restart HUD animations without asking the browser to flush layout on GO.
function bounce(el, from, duration) {
  el.animate?.({ transform: [from, 'scale(1) rotate(0)'] }, { duration, easing: 'cubic-bezier(.2, 1.7, .4, 1)' });
}

let bannerAnimation;
function banner(text) {
  ui.banner.textContent = text;
  bannerAnimation?.cancel();
  bannerAnimation = ui.banner.animate?.([
    { opacity: 0, transform: 'translate(-50%, -50%) scale(.4) rotate(-6deg)' },
    { offset: 0.15, opacity: 1, transform: 'translate(-50%, -50%) scale(1.1) rotate(-3deg)' },
    { offset: 0.25, transform: 'translate(-50%, -50%) scale(1) rotate(-3deg)' },
    { offset: 0.8, opacity: 1 },
    { opacity: 0, transform: 'translate(-50%, -60%) scale(1) rotate(-3deg)' },
  ], { duration: 1800, easing: 'ease', fill: 'both' });
}

// Boosts, jumps, landings and bumps reported by the race rules.
function handleEvents() {
  const race = G.race;
  for (const e of race.events) {
    const i = e.car.index, car = cars[i];
    const isP = e.car.isPlayer;
    if (G.com) G.com.event(e, race);
    const near = car.root.position.distanceToSquared(camera.position) < 120 * 120;
    if (e.type === 'boost' && isP) {
      audio.whoosh();
      audio.blip();
      G.shake = Math.max(G.shake, e.banked ? 0.7 : 0.5);
      if (G.state === 'race') banner(e.banked ? 'SUPER BOOST!' : 'BOOST!');
    } else if (e.type === 'ring' && isP) {
      level.ring.collect();
      G.ringLap = race.lapOf(e.car);
      if (G.ringAt < 0) G.ringAt = race.time;
      // gold sparkles fly off the rim, carried along with the car
      level.ring.centre(V);
      const q = level.ring.group.quaternion, r = level.def.course.ring.r;
      for (let k = 0; k < 70; k++) {
        const a = Math.random() * Math.PI * 2, u = 3 + Math.random() * 6;
        V2.set(Math.cos(a) * r, Math.sin(a) * r, 0).applyQuaternion(q).add(V);
        FWD.set(Math.cos(a) * u, Math.sin(a) * u, e.car.v * 0.6).applyQuaternion(q);
        sparks.spawn(V2.x, V2.y, V2.z, FWD.x, FWD.y, FWD.z, 0.6 + Math.random() * 0.4, 0.35, 0.05, 3.0, 2.3, 0.6, 1, -6);
      }
      audio.ding();
      audio.ding(0.12);
      audio.cheer(1.5, 0.3);
      if (G.state === 'race') banner('GOLD RING!');
      syncBank(true);
    } else if (e.type === 'jump' && isP) {
      audio.cheer(1.8, 0.35);
      if (G.state === 'race') banner('WHEEE!');
    } else if (e.type === 'land' && near) {
      if (e.impact < 3) continue; // a little drop off the ramp's edge
      car.land();
      if (isP) {
        G.shake = Math.max(G.shake, clamp(e.impact / 10, 0.3, 1));
        audio.noiseBurst({ dur: 0.35, vol: 0.35, f0: 120, f1: 380, f2: 90, q: 0.8, attack: 0.005 });
      }
      FWD.set(0, 0, 1).applyQuaternion(car.root.quaternion);
      for (let k = 0; k < 40; k++) {
        const side = Math.random() < 0.5 ? -1 : 1;
        car.worldPoint(side * (0.6 + Math.random() * 0.5), 0.1, (Math.random() - 0.5) * 3.2, V);
        dust.spawn(
          V.x, V.y, V.z,
          side * FWD.z * (2 + Math.random() * 4), 0.6 + Math.random() * 2, -side * FWD.x * (2 + Math.random() * 4),
          0.7 + Math.random() * 0.6, 0.6, 3.2, 0.9, 0.74, 0.55, 0.32, 1
        );
      }
    } else if (e.type === 'bump' && isP) {
      G.shake = Math.max(G.shake, 0.6);
      cars[e.rival.index].hop();
      audio.noiseBurst({ dur: 0.18, vol: 0.3, f0: 220, f1: 700, f2: 160, q: 1, attack: 0.003 });
    } else if (e.type === 'wall') {
      // the wall nearest this car's spot on the lap
      const sl = race.lapS(e.car.s);
      const wall = level.walls.reduce((best, w, k) => {
        const d = Math.abs(level.def.course.walls[k].s - sl);
        return !best || d < best.d ? { w, d } : best;
      }, null);
      if (wall && wall.w.hit(e.lat, e.v) && isP) {
        audio.crash();
        G.shake = Math.max(G.shake, 0.7);
        if (G.state === 'race') banner('CRASH!');
      } else if (near) audio.noiseBurst({ dur: 0.3, vol: 0.12, f0: 300, f1: 800, f2: 160, q: 0.7, attack: 0.004 });
    } else if (e.type === 'mud') {
      G.mud[i] = 1;
      if (near) mudBurst(car, 45);
      if (isP) {
        audio.splat();
        G.shake = Math.max(G.shake, 0.45);
        if (G.state === 'race') { banner('MUD SLIP!'); mudOnScreen(); }
      }
    } else if (e.type === 'branchFall') {
      const bp = level.branches[e.branch.index];
      audio.branchSnap();
      if (bp) snowBurst(bp.treeTopWorld(V), 32, 2.2, 1.8);
    } else if (e.type === 'branchLand') {
      const bp = level.branches[e.branch.index];
      audio.branchThud();
      G.shake = Math.max(G.shake, 0.22);
      if (bp) snowBurst(bp.roadMidWorld(V), 55, 3.6, 3.2);
    } else if (e.type === 'branchBump') {
      const bp = level.branches[e.branch.index];
      car.bump();
      if (bp) bp.bump();
      if (near) snowBurst(car.worldPoint(0, 0.35, 0, V), 36, 1.8, 3.6);
      if (isP) {
        audio.speedBump();
        G.shake = Math.max(G.shake, 0.45);
        if (G.state === 'race') banner('BUMP!');
      }
    } else if (e.type === 'pit') {
      // called in: the crew of the box it is given come out for it
      if (level.pitBox) level.pitBox.call(e.slot, car, e.car.pit, audio);
      if (isP && G.state === 'race') startPit();
    } else if (e.type === 'pitGo' && isP && G.state === 'race') {
      G.pitStage = 'out';
      banner('GO GO GO!');
      audio.countBeep(true);
      audio.cheer(2, 0.3);
    }
  }
  race.events.length = 0;
}

// snow powder and pine needles thrown up when a branch snaps, lands, or gets bumped
function snowBurst(centre, n, spread = 2, speed = 2.5) {
  for (let k = 0; k < n; k++) {
    const pine = Math.random() < 0.22;
    const x = centre.x + (Math.random() - 0.5) * spread * 2;
    const y = centre.y + Math.random() * 0.8;
    const z = centre.z + (Math.random() - 0.5) * spread * 2;
    const vx = (Math.random() - 0.5) * speed * 2.2;
    const vy = (0.8 + Math.random() * 2.6) * (speed * 0.65);
    const vz = (Math.random() - 0.5) * speed * 2.2;
    if (pine) {
      dust.spawn(x, y, z, vx, vy, vz, 0.55 + Math.random() * 0.4, 0.22, 0.32, 0.16, 0.38, 0.22, 0.95, -11);
    } else {
      dust.spawn(x, y, z, vx, vy, vz, 0.65 + Math.random() * 0.55, 0.45, 2.2, 0.94, 0.97, 1.0, 0.72, -3.5);
    }
  }
}

// brown gloop thrown up round a car
function mudBurst(car, n, speed = 1) {
  FWD.set(0, 0, 1).applyQuaternion(car.root.quaternion);
  for (let k = 0; k < n; k++) {
    const side = Math.random() < 0.5 ? -1 : 1;
    car.worldPoint(side * (0.7 + Math.random() * 0.4), 0.15, (Math.random() - 0.5) * 3.2, V);
    const out = (1.5 + Math.random() * 4) * speed;
    const sh = 0.75 + Math.random() * 0.35;
    dust.spawn(
      V.x, V.y, V.z,
      side * FWD.z * out + (Math.random() - 0.5) * 2, (2 + Math.random() * 5) * speed, -side * FWD.x * out + (Math.random() - 0.5) * 2,
      0.5 + Math.random() * 0.5, 0.35, 0.7, 0.36 * sh, 0.23 * sh, 0.11 * sh, 1, -16
    );
  }
}

// a few blobs of mud on the screen that slide off
function mudOnScreen() {
  const box = $('mudscreen');
  box.textContent = '';
  const n = 4 + Math.floor(Math.random() * 3);
  for (let k = 0; k < n; k++) {
    const el = document.createElement('i');
    const size = 8 + Math.random() * 12; // vmin
    el.style.width = `${size}vmin`;
    el.style.height = `${size * (0.75 + Math.random() * 0.4)}vmin`;
    el.style.left = `${4 + Math.random() * 82}%`;
    el.style.top = `${8 + Math.random() * 60}%`;
    el.style.animationDelay = `${k * 0.04}s`;
    box.append(el);
  }
}

// ------------------------------------------------------------------ per-frame
function rpmFor(v) {
  const f = clamp(v / PLAYER_VMAX, 0, 1.05);
  const gears = [0, 0.2, 0.38, 0.57, 0.78, 1.08];
  for (let g = 0; g < gears.length - 1; g++) {
    if (f < gears[g + 1]) {
      const k = (f - gears[g]) / (gears[g + 1] - gears[g]);
      return g === 0 ? lerp(0.2, 1, k) : lerp(0.56, 1, k);
    }
  }
  return 1;
}

function updateGrid() {
  const t = G.t;
  if (!G.swooped && t >= T_DOLLY) {
    G.swooped = true;
    camBlend(T_SWOOP, 3.2);
    show(ui.touch, true);
  }
  const t0 = T_DOLLY + T_SWOOP;
  const step = Math.floor((t - t0) / T_COUNT);
  if (step >= 0 && step !== G.countStep) {
    G.countStep = step;
    if (step < 3) {
      ui.count.innerHTML = `<span>${3 - step}</span>`;
      // Paint the track and all eight dots on 2, before GO has to show them.
      if (step === 1) minimap.draw(G.race, G.sel);
      show(ui.count, true);
      world.setLights([1, 3, 5][step]);
      audio.countBeep(false);
    } else if (step === 3) {
      ui.count.innerHTML = '<span class="go">GO!</span>';
      world.setLights('green');
      audio.countBeep(true);
      go();
      setTimeout(() => show(ui.count, false), 1200);
      setTimeout(() => { if (G.state === 'race') world.setLights('off'); }, 3500);
    }
  }
}

function updateCars(dt) {
  const race = G.race;
  camera.getWorldDirection(CAM_DIR); // so cars behind the camera can skip repainting their faces
  const pre = G.state === 'grid';
  for (let i = 0; i < N; i++) {
    const car = cars[i];
    const rc = race ? race.cars[i] : null;
    const spot = G.ceremony ? G.ceremony.spot(i) : null; // on the podium
    const live = spot ? null : rc;
    // a car in the pit lane, with its stop (pitlane.js): from the call until it is back on the road
    const stop = live && race.inLane(live) ? live.pit : null;
    const s = spot ? spot.s : live ? live.s : START_S;
    const v = live ? live.v : 0;
    // rivals weave a little; not in the pit lane, and easing out of it and back in, not in one frame
    G.weave[i] = damp(G.weave[i], stop ? 0 : 1, 3, dt);
    const wander = !live || live.isPlayer ? 0 : Math.sin(G.time * 0.55 + i * 1.7) * 0.13 * clamp(v / 25, 0, 1) * G.weave[i];
    track.sample(s, F);
    const curv = track.curvatureAt(s);
    G.pitch[i] = damp(G.pitch[i], live ? live.pitch : 0, 14, dt);
    if (spot) car.place(F, spot.lat, spot.y, 0, 0, spot.y);
    else {
      const lat = (live ? live.lat : laneOffset(i)) + wander;
      // off the road it is on the pit lane's paving, and on its marks, up on the jack
      const paving = PAVING * smoothstep(ROAD_HALF + 0.2, ROAD_HALF + 1.2, -lat);
      const lift = stop && level.pitBox ? level.pitBox.crews[stop.slot].lift : 0;
      const y = live ? live.y : 0, ground = live ? live.ground : 0;
      car.place(F, lat, y + paving + lift, live ? live.yaw : 0, G.pitch[i], ground + paving);
    }
    // mud wears off as you drive, and the crew wipe it off
    if (stop && stop.phase === 'service') G.mud[i] = Math.max(0, G.mud[i] - dt * 0.4);
    else if (live && (live.inMud || live.slipT > 0)) G.mud[i] = 1;
    else if (!spot && (G.state === 'race' || G.state === 'finish')) G.mud[i] = Math.max(0, G.mud[i] - dt * 0.11);
    car.setMud(Math.min(1, G.mud[i] * 1.4));

    // engine revving on the grid
    let revT = 0;
    if (pre) {
      const isP = i === G.sel;
      const blip = Math.pow(Math.max(0, Math.sin(G.time * (2.3 + i * 0.37) + i * 2.1)), 4);
      const last = G.countStep >= 2 ? 0.55 : 0;
      revT = isP ? (G.input.up || G.autopilot ? 1 : 0.1 + blip * 0.45) : Math.max(last, blip * 0.9);
    } else if (G.state === 'select' || G.ceremony) {
      G.revKick[i] = Math.max(0, G.revKick[i] - dt * 1.6);
      revT = G.revKick[i];
    } else if (stop && stop.phase === 'service') {
      // ready to go: the engine blips as the last wheels go on
      revT = smoothstep(stop.tLaunch - 1.1, stop.tLaunch - 0.1, stop.t) * (0.35 + 0.3 * Math.sin(G.time * 16 + i));
    }
    G.rev[i] = damp(G.rev[i], revT, revT > G.rev[i] ? 14 : 5, dt);

    let mood = 'calm';
    if (G.state === 'select') mood = i === G.sel ? 'grin' : 'calm';
    else if (spot) mood = i === G.ceremony.champ && G.ceremony.landed ? 'grin' : 'happy';
    else if (pre) mood = 'rev';
    else if (stop) mood = stop.phase === 'service' ? 'happy' : stop.phase === 'out' ? 'fast' : live.a < -4 ? 'brake' : 'race';
    else if (live) {
      if (live.finished) mood = 'happy';
      else if (live.braking || live.slipT > 0) mood = 'brake';
      else mood = v > PLAYER_VMAX * 0.86 || live.air ? 'fast' : 'race';
    }
    car.setMood(mood);
    if (stop) {
      car.update(dt, G.time, {
        v, a: stop.phase === 'service' ? 0 : live.a, latAcc: live.latV * v * 0.03, curv: 0, steer: live.yaw * 1.6,
        rev: G.rev[i], braking: stop.phase !== 'out' && (live.a < -2 || v < 1), camPos: camera.position, camDir: CAM_DIR,
      });
    } else {
      car.update(dt, G.time, {
        v,
        a: live ? live.a : 0,
        latAcc: v * v * curv + (live ? live.latV * v * 0.025 + live.slipYaw * v * 0.85 : 0),
        curv,
        steer: live ? live.yaw * 1.6 : 0,
        rev: G.rev[i],
        braking: live ? live.braking : false,
        camPos: camera.position,
        camDir: CAM_DIR,
      });
    }
  }
}

function updateFx(dt) {
  const race = G.race;
  if (race && (G.state === 'race' || (G.state === 'finish' && !G.ceremony))) {
    for (let i = 0; i < N; i++) {
      const rc = race.cars[i], car = cars[i];
      if (car.root.position.distanceToSquared(camera.position) > 170 * 170) continue;
      const stop = race.inLane(rc) ? rc.pit : null; // in the pit lane
      const v = rc.v;
      if (rc.air) continue;
      if (rc.inMud && v > 3) {
        G.mudAcc = (G.mudAcc || 0) + dt * 90;
        const n = Math.floor(G.mudAcc);
        G.mudAcc -= n;
        mudBurst(car, n, 0.8);
      } else if (rc.slipT > 0 && v > 3) {
        G.mudAcc = (G.mudAcc || 0) + dt * 40 * (rc.slipT / MUD_SLIP_TIME);
        const n = Math.floor(G.mudAcc);
        G.mudAcc -= n;
        mudBurst(car, n, 0.65);
      }
      // wheelspin off the line, and again out of the pit box
      const launch = stop ? stop.phase === 'out' && stop.t - stop.tLaunch < 1.2 && v > 0.5 : race.time < 1.9 && v > 0.5;
      const braking = stop ? stop.phase === 'in' && rc.a < -11 : rc.braking;
      const smoke = launch || (braking && v > 8) || (rc.slipT > 0 && v > 10);
      let rate = v > 6 ? 8 + v * 0.34 : 0;
      if (launch) rate += 95;
      else if (smoke) rate += 70;
      G.dustAcc[i] += rate * dt;
      FWD.set(0, 0, 1).applyQuaternion(car.root.quaternion);
      while (G.dustAcc[i] >= 1) {
        G.dustAcc[i] -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        car.worldPoint(side * 0.86, 0.14, -1.4, V);
        const back = -(1 + Math.random() * 2);
        const c = smoke ? [0.95, 0.95, 0.97] : [0.86, 0.68, 0.48];
        dust.spawn(
          V.x, V.y, V.z,
          FWD.x * back + (Math.random() - 0.5) * 1.6, 0.5 + Math.random() * 1.2, FWD.z * back + (Math.random() - 0.5) * 1.6,
          0.6 + Math.random() * 0.7, 0.45, smoke ? 3.4 : 2.3,
          c[0], c[1], c[2], smoke ? 0.3 : 0.15, 1.2
        );
      }
      // exhaust flames at full chat
      const boosting = rc.boostT > 0;
      const flatOut = stop ? stop.phase === 'out' : rc.throttle > 0.8;
      // So many a second on any screen: 60 for a boost, as a 60-frames-a-second
      // screen has always shown (a dice roll a frame gave one flame a frame at
      // most, so on a slower screen the boost flame was no thicker than the plain one).
      const flaming = !rc.finished && (launch || boosting || (v > PLAYER_VMAX * 0.9 && flatOut));
      G.flameAcc[i] = flaming ? G.flameAcc[i] + dt * (boosting ? 60 : 40) : 0;
      while (G.flameAcc[i] >= 1) {
        G.flameAcc[i] -= 1;
        const side = Math.random() < 0.5 ? -0.42 : 0.42;
        car.worldPoint(side, 0.36, -2.08, V);
        const k = v - 5 - Math.random() * 4;
        sparks.spawn(V.x, V.y, V.z, FWD.x * k, 0.15, FWD.z * k, 0.07 + Math.random() * 0.07, 0.3, 0.05, 3.0, 1.1 + Math.random() * 0.8, 0.25, 0.85, 0);
      }
    }
  }
  const px = (window.innerHeight * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  dust.update(dt, px);
  sparks.update(dt, px);
  fireworks.update(dt, px);
  if (level.snow) level.snow.update(G.time, camera.position, px);

  if (G.state === 'finish') {
    G.confettiAt -= dt;
    if (G.confettiAt <= 0 && G.t < 9) {
      G.confettiAt = 0.55;
      const origin = G.ceremony ? cars[G.ceremony.champ].root.position : cars[G.sel].root.position;
      confetti.burst(origin, 70, G.ceremony ? 6 : 5);
    }
  }
  if (G.race && G.state === 'finish' && !G.ceremony) {
    FWD.set(0, 0, 1).applyQuaternion(cars[G.sel].root.quaternion).multiplyScalar(G.race.player.v);
    confetti.update(dt, G.time, FWD);
  } else confetti.update(dt, G.time, null);
}

function updateAudio() {
  // A stalled audio clock queues all engine changes at the same instant.
  // Resume with the current mix. One-shot sounds have their own startup rule.
  if (audio.ctx?.state !== 'running') return;
  const race = G.race;
  const pIdx = G.sel;
  const p = race ? race.player : null;
  for (let i = 0; i < N; i++) {
    const e = audio.engines[i];
    const rc = race ? race.cars[i] : null;
    const isP = i === pIdx;
    V.copy(cars[i].root.position).applyMatrix4(camera.matrixWorldInverse);
    const dist = V.length();
    const pan = clamp(V.x / 10, -1, 1) * (isP && G.state !== 'select' && G.state !== 'grid' ? 0.15 : 1);
    let rpm, throttle, vol, pitch = 1;
    if (G.freeCam) {
    camera.updateProjectionMatrix();
    return;
  }
  if (G.state === 'select' || G.state === 'loading' || G.state === 'cup' || G.ceremony) {
      rpm = 0.16 + G.rev[i] * 0.6;
      throttle = G.rev[i];
      vol = (isP ? 0.2 : 0.07) + G.rev[i] * 0.25;
    } else if (G.state === 'grid') {
      rpm = 0.18 + G.rev[i] * 0.78;
      throttle = G.rev[i];
      vol = isP ? 0.3 + G.rev[i] * 0.3 : (0.16 + G.rev[i] * 0.22) / (1 + (dist / 14) ** 2) + 0.05;
    } else if (G.race.inLane(rc)) {
      // in the pit lane: off the throttle on the way in, ticking over (and
      // blipping) on the marks, flat out on the way back
      const ph = rc.pit.phase;
      rpm = ph === 'service' ? 0.18 + G.rev[i] * 0.6 : rpmFor(rc.v);
      throttle = ph === 'out' ? 1 : ph === 'service' ? G.rev[i] : 0.05;
      const loud = ph === 'service' ? 0.2 + G.rev[i] * 0.2 : 0.4 + 0.14 * throttle;
      vol = isP ? loud : loud * 1.2 / (1 + (dist / 11) ** 2);
    } else {
      rpm = rpmFor(rc.v);
      throttle = rc.throttle;
      if (isP) vol = G.state === 'finish' ? 0.22 : 0.42 + 0.14 * throttle;
      else {
        vol = 0.55 / (1 + (dist / 11) ** 2);
        // exaggerated Doppler as cars close and pull away (and whoosh past the pit box)
        const closing = (p.v - rc.v) * Math.sign(rc.s - p.s);
        pitch = 1 + clamp(closing / 110, -0.2, 0.2);
      }
    }
    e.set(rpm, throttle, vol, pan, pitch);
  }
  const dStand = camera.position.distanceTo(world.standPos);
  // on the speedway there are people all the way round
  const nearStand = world.crowdEverywhere ? 0.7 : 1 / (1 + (dStand / 90) ** 2);
  const pitting = !!G.pit && G.pit.phase === 'service'; // the song drops back so you hear the wheel guns
  audio.setMusicLevel(musicLevel(pitting ? 'pit' : G.state));
  audio.setCrowd((G.state === 'finish' || G.state === 'cup' ? 0.2 : G.state === 'grid' || pitting ? 0.14 : 0.03) + nearStand * 0.16);
}

function updateHud(dt) {
  const race = G.race;
  if (G.state !== 'race' || !race) return;
  const p = race.player;
  const place = race.placeOf(p);
  if (place !== G.placeShown) {
    if (G.placeShown && race.time > 2.5) audio.whoosh();
    G.placeShown = place;
    ui.placeNum.textContent = place;
    ui.placeSuf.textContent = ordinalSuffix(place);
    bounce(ui.place, 'scale(1.7) rotate(-8deg)', 450);
  }
  const lap = race.lapOf(p);
  if (lap !== G.lapShown) {
    syncLap(lap, race.laps, true);
    if (lap === race.laps) {
      banner('FINAL LAP!');
      audio.blip();
      audio.cheer(2.2, 0.3);
    } else {
      banner(`LAP ${lap}!`);
      audio.blip();
    }
  }
  minimap.draw(race, G.sel, null);
  const v = shownV();
  ui.speedFill.style.transform = `scaleX(${clamp(v / PLAYER_VMAX, 0, 1).toFixed(3)})`;
  // the number changes a few times a second, not sixty: only then is the page touched
  const mph = Math.round(v * 2.23694);
  if (mph !== G.mphShown) ui.speedNum.textContent = G.mphShown = mph;
  ui.speedo.classList.toggle('boost', p.boostT > 0 && !G.pit);
  syncBank();
  // the ring comes back for the next lap
  if (level.ring && level.ring.state === 'off' && race.lapOf(p) > G.ringLap) level.ring.reset();
  // nudge a child who has let go of everything; early on, show how to steer
  if (G.input.left || G.input.right) G.steered = true;
  G.idle = !G.input.up && p.v < 32 && !G.pit ? G.idle + dt : 0;
  const steerTip = !G.steered && race.time > 2.5 && race.time < 9;
  const ringTip = p.banked > 0 && !G.usedBank && G.ringAt >= 0 && race.time - G.ringAt > 1.6 && race.time - G.ringAt < 7;
  const tip = G.pit ? '' : G.idle > 2.2 ? 'fast' : ringTip ? 'ring' : steerTip ? 'steer' : '';
  if (tip && tip !== G.tip) {
    ui.hint.innerHTML = tip === 'fast' ? 'Hold <kbd>▲</kbd> to go fast!'
      : tip === 'ring' ? (isTouch ? 'Tap <kbd class="gold">BOOST</kbd> to zoom!' : 'Press <kbd class="gold">SPACE</kbd> to boost!')
        : '<kbd>◀</kbd> <kbd>▶</kbd> to steer!';
  }
  G.tip = tip || G.tip;
  ui.hint.classList.toggle('on', !!tip);
}

// The announcer: the commentator picks the words, the voice says them, and
// the engines dip a little while he talks.
function commentate(dt) {
  if (G.com && G.race) {
    G.com.tick(dt, G.race, announcer.speaking);
    const line = G.com.next(announcer.speaking);
    if (line) announcer.say(line.text);
  }
  audio.setDucked(announcer.speaking);
}

function update(dt) {
  G.time += dt;
  G.t += dt;
  if (G.autopilot) {
    if (G.state === 'select' && G.t > 0.5) press('ok');
    if (G.state === 'finish' && G.cup && G.t > 4.5 && !G.switching) nextFromFinish();
    G.input.up = G.state === 'race' || G.state === 'grid';
    if (G.state === 'race' && G.race.player.banked && G.race.player.boostT <= 0) useBank();
  }
  if (G.state === 'grid') updateGrid();
  if (G.race && (G.state === 'race' || (G.state === 'finish' && !G.ceremony))) {
    // fixed small steps keep the race identical at any frame rate (in the pit
    // lane the race drives for you: the keys do nothing there)
    let left = dt;
    while (left > 1e-6) {
      const h = Math.min(left, 1 / 90);
      G.race.update(h, G.input);
      left -= h;
    }
    handleEvents();
    if (G.pit && !G.race.pitRun) endPit(); // back on the road
    if (G.state === 'race' && G.race.player.finished) finishRace();
  }
  if (level.pitBox) {
    // the crews' work is loud near the camera, quieter further off; yours is always heard
    for (const crew of level.pitBox.crews) {
      if (!crew.show) continue;
      const d = crew.root.position.distanceTo(camera.position);
      crew.gain = crew.show.car === cars[G.sel] ? 1 : 0.6 / (1 + (d / 18) ** 2);
    }
    level.pitBox.update(dt, G.time);
    // a twinkle when each new wheel goes on
    for (const at of level.pitBox.sparkles) {
      for (let k = 0; k < 26; k++) {
        const a = Math.random() * Math.PI * 2, u = 2 + Math.random() * 3;
        sparks.spawn(at.x, at.y, at.z, Math.cos(a) * u, 1 + Math.random() * 3, Math.sin(a) * u, 0.5, 0.25, 0.05, 2.6, 2.2, 0.9, 1, -4);
      }
    }
    level.pitBox.sparkles.length = 0;
  }
  course.tick(dt);
  for (const w of level.walls) w.update(dt);
  level.branches.forEach((b, k) => b.update(dt, G.time, G.race ? G.race.branches[k] : null));
  if (level.ring) level.ring.update(dt, G.time);
  if (G.state === 'finish' && !G.cup && !G.finishPanel && !G.finishFade && G.t > T_PANEL - 0.22) {
    G.finishFade = true;
    ui.fade.classList.add('on');
  }
  if (G.state === 'finish' && !G.finishPanel && G.t > T_PANEL) {
    G.finishPanel = true;
    if (!G.cup && G.finishOrder) {
      showRacePodium(G.finishOrder);
      if (G.finishFade) {
        G.finishFade = false;
        requestAnimationFrame(() => { if (!G.switching) ui.fade.classList.remove('on'); });
      }
    }
    show(ui.finish, true);
  }
  updateBoard();
  if (G.state === 'cup') updateCeremony(dt);
  else if (G.state === 'finish' && G.ceremony) {
    G.ceremony.update(dt, G.time);
    if (Math.random() < dt * 1.4) cars[G.ceremony.order[Math.floor(Math.random() * 3)]].hop();
  }
  updateCars(dt);
  if (G.ceremony) G.ceremony.liftCup(cars[G.ceremony.champ].lift);
  updateCamera(dt);
  camera.updateMatrixWorld();
  updateFx(dt);
  updateAudio();
  commentate(dt);
  updateHud(dt);
  const focus = cars[G.sel].root.position;
  const excite = G.state === 'grid' || G.state === 'finish' || G.pit || G.state === 'cup' ? 1 : G.state === 'race' ? 0.55 : 0.2;
  sky.update(focus);
  if (world.updateBridge) {
    sky.updateNight(G.time, G.race);
    world.updateBridge(G.time, G.race);
  }
  // The podium stands 17 m short of the start gantry. A wide screen's camera
  // stays this side of it; an upright screen's stands further back and would
  // look back through it, the banner and the lights across the title and the
  // cup as it flies down. So the gantry is put away whenever the podium is up.
  world.gantry.visible = !G.ceremony;
  frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  wheels.update(frustum);
  world.update(dt, G.time, excite, camera.position, frustum);
  const sp = G.state === 'race' ? Math.pow(clamp(shownV() / PLAYER_VMAX, 0, 1), 2.2) : 0;
  grade.uniforms.uSpeed.value = damp(grade.uniforms.uSpeed.value, sp, 6, dt);
  vignette.classList.toggle('boost', G.state === 'race' && G.race.player.boostT > 0 && !G.pit);
}

// keep it smooth on slower machines by trading sharpness (see governor.js)
const governor = new Governor(dpr);
function adapt(dt) {
  const next = governor.step(dt);
  if (!next) return;
  dpr = next;
  resize();
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000;
  last = now;
  const dt = clamp(raw, 0, 0.1);
  if (dt <= 0) return;
  update(dt);
  composer.render(dt);
  if (raw < 0.5) adapt(raw);
}

// ------------------------------------------------------------------ boot
loadLevel(G.trackId);
const podium = new Ceremony({
  track, s: START_S, order: cars.map((_, i) => i), colors: cars.map(c => c.spec.color),
});

const samples = themeSamples();
function prewarmScene() {
  const extras = G.ceremony ? [samples] : [samples, podium.group];
  // Upload the two off-screen models before their first appearance.
  for (const car of fleet) car.root.visible = true;
  try {
    warmScene(renderer, scene, camera, ...extras);
  } finally {
    for (const car of fleet) car.root.visible = cars.includes(car);
  }
}

showSelect();
update(1 / 60);
cam.pos.copy(want.pos); cam.look.copy(want.look); cam.fov = want.fov;
prewarmScene();
composer.render(0.016);
requestAnimationFrame((t) => {
  last = t;
  frame(t);
  G.booted = true;
  show($('warming'), false);
  show($('play'), true);
  if (G.autopilot) leaveTitle(false);
});

// The title. Browsers keep a page silent until its first tap, so the game
// opens on PLAY: that tap (anywhere on the title, or any key) turns the sound
// on and starts the song on the pick screen.
function leaveTitle(sound = true) {
  if (!G.title || !G.booted) return;
  G.title = false;
  G.titleFade = true;
  if (sound) {
    wake();
    if (G.state === 'select' && !audio.musicOn) audio.startMusic();
  }
  const loading = $('loading');
  loading.classList.add('gone');
  setTimeout(() => { loading.remove(); G.titleFade = false; }, 700);
}
onTap($('loading'), leaveTitle);

// handy for testing from the console
window.__game = {
  G, cars, camera, renderer, scene, audio, announcer, bloom, grade, composer, startGrid, showSelect, pick, press, loadLevel, chooseTrack, chooseLaps,
  chooseCup, startCup, startCeremony, nextFromFinish, tapTrack, leaveTitle,
  get track() { return track; },
  get world() { return world; },
  get level() { return level; },
  // advance the game by hand (the browser pauses animation in hidden tabs)
  // look at car i from a given angle (degrees) and distance, for checking the models
  view(i, az = 30, el = 12, dist = 7, fov = 35) {
    G.freeCam = true;
    const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
    cars[i].worldPoint(Math.sin(a) * Math.cos(e) * dist, 0.7 + Math.sin(e) * dist, Math.cos(a) * Math.cos(e) * dist, camera.position);
    camera.fov = fov;
    camera.lookAt(cars[i].worldPoint(0, 0.7, 0, new THREE.Vector3()));
    update(1 / 60);
    composer.render(1 / 60);
  },
  step(n = 1, dt = 1 / 60) {
    for (let i = 0; i < n; i++) update(dt);
    composer.render(dt);
  },
};
