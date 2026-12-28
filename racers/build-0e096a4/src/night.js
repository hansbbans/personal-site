import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROAD_HALF, LANE_COUNT } from './course.js';
import { smoothstep } from './util.js';

// Wiggle Canyon's opening straight runs north (+Z). Keep the moon fixed
// above the left bank so it comes back into view on the way home.
export function nightSkyMaterial(vertexShader) {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, flight: { value: -1 } },
    depthWrite: false, side: THREE.BackSide, vertexShader,
    fragmentShader: `
      varying vec3 dir;
      uniform float time, flight;
      // Project the hemisphere onto a disk without a seam at the start line.
      float stars(vec2 p, float density) {
        vec3 h = fract(floor(p).xyx * vec3(.1031, .1030, .0973));
        h += dot(h, h.yzx + 33.33);
        h = fract((h.xxy + h.yzz) * h.zyx);
        vec2 q = fract(p) - .15 - .7 * h.xy;
        float bright = smoothstep(1.0 - density, 1., h.z);
        float r = length(q);
        return bright * (.78 + .22 * sin(time * 1.8 + h.x * 80.)) *
          (1. - smoothstep(.015, .12, r) + .28 * exp(-12. * r));
      }
      float crater(vec2 p, vec2 c, float r) {
        return 1. - smoothstep(.8*r, r, length(p-c));
      }
      vec3 meteor(vec2 p) {
        vec2 start = vec2(.42, .49), path = vec2(-.98, -.29);
        vec2 q = p - start - flight * path;
        float behind = -dot(q, normalize(path));
        float across = length(q + behind * normalize(path));
        float tail = smoothstep(-.004, .012, behind) * (1. - smoothstep(0., .5, behind));
        float head = length(q);
        float flare = exp(-120. * min(abs(q.x), abs(q.y))) * exp(-40. * head);
        vec3 streak = vec3(.3,.72,1.) * (exp(-60.*across) + 1.3*exp(-280.*across)) * tail;
        vec3 spark = vec3(1.,.87,.54) * (2.5*exp(-54.*head) + flare);
        return (streak + spark) * smoothstep(0.,.12,flight) * (1. - smoothstep(.8,1.,flight));
      }
      void main() {
        vec3 d = normalize(dir);
        float h = max(d.y, 0.);
        vec3 sky = mix(vec3(.045,.036,.16), vec3(.11,.26,.61), exp(-4.*h));
        sky += vec3(.59,.185,.14) * exp(-14.*h);
        vec2 disk = d.xz / (1. + h);
        float field = stars(disk * 44., .15) + .46 * stars(disk * 86., .22);
        sky += vec3(.86,.94,1.) * field * smoothstep(.02,.18,h);
        if (d.z > 0.) {
          vec2 p = d.xy / d.z;
          vec2 m = (p - vec2(.34,.285)) / .078;
          float r = length(m);
          sky += vec3(.32,.62,1.) * (.39 * exp(-.57*r) + .38 * exp(-4.*abs(r-1.)));
          if (r < 1.04) {
            float spots = crater(m,vec2(-.55,.3),.23) + crater(m,vec2(-.2,.49),.1)
              + crater(m,vec2(.34,-.35),.27) + crater(m,vec2(.6,-.05),.11)
              + crater(m,vec2(-.41,-.56),.14);
            vec3 moon = vec3(1.,.99,.87) - vec3(.11,.065,.015) * (spots + .55*r*r);
            sky = mix(moon, sky, smoothstep(.98,1.02,r));
          }
          if (flight >= 0.) sky += meteor(p);
        }
        gl_FragColor = vec4(sky,1.);
      }`,
  });
}

// Start once the camera clears the gantry. Use elapsed game time so the
// star keeps moving if the driver lets go of FAST under the bridge.
export function nightClock(uniforms) {
  let lastRace, start;
  return (time, race) => {
    if (race !== lastRace) {
      start = null;
      lastRace = race;
    }
    if (race && start == null && race.player.s >= (race.laps - 1) * race.L + 32) start = time;
    uniforms.time.value = time;
    const progress = start == null ? -1 : (time - start) / 2.4;
    uniforms.flight.value = progress < 1 ? progress : -1;
  };
}

export const BRIDGE_START = 90, BRIDGE_END = 330;

// The bridge and the colored light spilling onto the road use the same
// wave. Evaluate it at vertices, not for every pixel of road.
export function bridgeUniforms() {
  const cars = Array.from({ length: LANE_COUNT }, () => new THREE.Vector2(0, 0));
  return { time: { value: 0 }, cars: { value: cars } };
}

export function bridgeMaterial(spill, uniforms) {
  return new THREE.ShaderMaterial({
    uniforms, transparent: spill, depthWrite: !spill, side: THREE.DoubleSide, forceSinglePass: true,
    blending: spill ? THREE.AdditiveBlending : THREE.NormalBlending,
    defines: { RACERS: LANE_COUNT },
    vertexShader: `
      uniform float time;
      uniform vec2 cars[RACERS];
      attribute vec3 lamp; // hue offset, brightness, white light
      varying vec3 light;
      void main() {
        float s = position.z;
        float pulse = 0.;
        for (int i = 0; i < RACERS; ++i) {
          float distance = abs(s - cars[i].x - 16.);
          pulse = max(pulse, cars[i].y * (1. - smoothstep(0., 46., distance)));
        }
        float hue = .62 + lamp.x + time * .11 - (s-90.) * .0026 + .29 * pulse;
        vec3 rgb = .5 + .5 * cos(6.283185 * (hue + vec3(0.,-.333,.333)));
        light = (.055 + .945 * rgb * rgb) * lamp.y * (1. + .42 * pulse) + lamp.z;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 light;
      void main() { gl_FragColor = vec4(light, 1.); }`,
  });
}

export function buildBridge(scene, track) {
  const uniforms = bridgeUniforms();
  const cars = uniforms.cars.value;
  const frame = track.constructor.frame();
  function anchor(s, offset, height) {
    track.sample(s, frame);
    const p = frame.pos.clone().addScaledVector(frame.side, offset);
    p.y += height;
    return p;
  }
  const structure = [], spill = [];
  function paint(g, hue, brightness, white = 0, wash = false) {
    const p = g.attributes.position;
    const lamp = new THREE.BufferAttribute(new Float32Array(3 * p.count), 3);
    for (let i = 0; i < p.count; i++) {
      const fade = wash ? 1 - g.attributes.uv.getX(i) : 1;
      const face = wash ? 1 : .68 + .32 * Math.abs(g.attributes.normal.getZ(i));
      lamp.setXYZ(i, hue, brightness * fade * face, white * fade);
    }
    g.setAttribute('lamp', lamp);
    (wash ? spill : structure).push(g);
  }
  function beam(a, b, width, depth, hue, brightness, white = 0) {
    const g = new THREE.BoxGeometry(width, a.distanceTo(b), depth);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    const mid = a.clone().lerp(b, .5);
    paint(g.translate(mid.x, mid.y, mid.z), hue, brightness, white);
  }
  // Feather both sides of a light with a pair of fading strips. They
  // share the road wash draw, so the glow needs no full-screen bloom.
  function glow(a, b, offset, hue, power, white = 0) {
    for (const sign of [-1, 1]) {
      const g = new THREE.PlaneGeometry(1, 1);
      const pos = g.attributes.position;
      for (let i = 0; i < 4; i++) {
        const v = (i < 2 ? a : b).clone().addScaledVector(offset, sign * (i % 2));
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      paint(g, hue, power, white, true);
    }
  }
  const span = { s0: BRIDGE_START, s1: BRIDGE_END, step: 3 };
  for (const side of [-1, 1]) {
    const edge = side * (ROAD_HALF + 1.15);
    const rail = (y1, y2, hue, power, white) =>
      paint(track.strip(edge, edge, y1, y2, span), hue, power, white);
    rail(-2, .23, 0, .16, .08);
    rail(.38, .91, 0, .16, .08);
    rail(.23, .38, .3, .84, .14);
    rail(.91, 1.12, 0, 1, .37);
    paint(track.strip(edge + side * .8, edge, 1.12, 1.12, span), 0, .75, .22);
    // Two overlapping washes give the road a bright rim and a soft falloff.
    for (const width of [2, 10]) {
      paint(track.strip(edge, edge - side * width, .028, .028, span), 0, .19, 0, true);
    }
    for (const s of [150, 270]) {
      const base = edge + side * 1.65;
      const tower = (x, y) => anchor(s, base + side * x, y);
      // Broad colored faces and a contrasting illuminated inner edge, with
      // the stays radiating from the upper half to individual deck anchors.
      beam(tower(0, -41), tower(-.75, 38), 2.35, 3.3, 0, .72, .035);
      beam(tower(-1.1, 0), tower(-1.85, 38), .46, 3.45, .32, 1, .09);
      glow(tower(-1.1, 0), tower(-1.85, 38), new THREE.Vector3(1.25, 0, 0), .32, .35);
      beam(tower(.88, 0), tower(.13, 38), .13, 3.42, -.06, 1, .29);
      beam(tower(-.75, 38), tower(-.75, 38.3), 2.38, 3.35, .3, 1, .55);
      for (const direction of [-1, 1]) {
        for (let i = 0; i < 12; i++) {
          const foot = s + direction * (7 + i * 4.6);
          const top = tower(-.8, 12 + 2.2 * i);
          top.addScaledVector(frame.tan, direction * 1.54);
          const end = anchor(foot, edge + side * .42, 1);
          beam(top, end, .12, .12, .29, .96, .26);
          glow(top, end, new THREE.Vector3(.42, 0, 0), .29, .22, .018);
          beam(end, anchor(foot, edge + side * .42, 1.5),
            .45, .54, .27, 1, .45);
        }
      }
    }
    for (let s = BRIDGE_START; s <= BRIDGE_END; s += 24) {
      const foot = anchor(s, edge, 1), top = anchor(s, edge, 6.3);
      const tip = anchor(s, edge - side * 1.15, 6.75);
      beam(foot, top, .12, .12, 0, .21, .21);
      beam(top, tip, .12, .12, 0, .24, .25);
      const bulb = anchor(s, edge - side * 1.54, 6.75);
      glow(bulb.clone().setY(bulb.y - .25), bulb.clone().setY(bulb.y + .25),
        new THREE.Vector3(1.05, 0, 0), 0, .05, .32);
      beam(tip, anchor(s, edge - side * 1.92, 6.75), .23, .46, 0, 0, 1);
    }
  }
  for (const parts of [structure, spill]) {
    const mat = bridgeMaterial(parts === spill, uniforms);
    scene.add(new THREE.Mesh(mergeGeometries(parts), mat));
  }
  return (time, race) => {
    uniforms.time.value = time;
    for (let i = 0; i < cars.length; i++) {
      const car = race?.cars[i];
      const s = car ? race.lapS(car.s) : 0;
      cars[i].set(s, smoothstep(BRIDGE_START - 12, BRIDGE_START + 12, s)
        * (1 - smoothstep(BRIDGE_END - 12, BRIDGE_END + 12, s)));
    }
  };
}
