// Many copies of the same small piece, drawn together.
//
// A pit crew is six jointed figures of 25 pieces each, with wheel guns, a jack,
// a lollipop and four wheels to change. Drawn piece by piece, seven busy boxes
// come to well over two thousand draw calls a frame, shadows included: far too
// many for a tablet. A Batch draws for everything under its roots that it can.
// Each kind of piece (the same shape, and the same material, or for a plain
// material the same but for its colour) is one InstancedMesh, and every frame
// each copy is put where its real piece is, in that piece's colour. The real
// pieces stay just where they are, moved, posed, shown and hidden as before;
// they are only put on a layer that no camera draws.
import * as THREE from 'three';

export const OFF = 30; // the layer the real pieces go on
const OFF_MASK = 1 << OFF;

// A piece can be drawn with others if its material is an ordinary solid one
// (not see-through, no shader of its own).
function solid(m) {
  return !!m && !Array.isArray(m) && m.isMeshStandardMaterial && !m.transparent && !m.wireframe &&
    m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile;
}
// Pieces of a kind share a shape and a material. A plain material (nothing
// painted on it, nothing but its colour to set it apart) is shared whatever
// its colour: each copy brings its own.
const MAPS = ['map', 'emissiveMap', 'alphaMap', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'lightMap', 'envMap', 'displacementMap'];
function plain(m) {
  return !m.isMeshPhysicalMaterial && !m.vertexColors && !m.alphaTest && MAPS.every((k) => !m[k]);
}

// The kind of a piece (its colour may change at any time; the rest is read once).
function kindKey(o, tint) {
  const m = o.material, sh = [o.castShadow, o.receiveShadow];
  if (!tint) return [o.geometry.uuid, m.uuid, ...sh].join('|');
  return [o.geometry.uuid, m.roughness, m.metalness, m.emissive.getHexString(), m.emissiveIntensity, m.side, m.flatShading,
    m.polygonOffset, m.polygonOffsetFactor, m.polygonOffsetUnits, m.depthWrite, m.envMapIntensity, ...sh].join('|');
}

const _inv = new THREE.Matrix4(), _m = new THREE.Matrix4();

export class Batch {
  constructor() {
    this.group = new THREE.Group(); // holds the drawn copies: put it in the scene
    this.roots = [];
    this.kinds = new Map(); // key -> { mesh, cap, n, i, geo, mat, tint, cast, receive }
    this.seen = new WeakMap(); // piece -> { mat, geo, kind, mask }
    this.list = []; // this frame's pieces, each followed by its kind
  }

  add(root) {
    this.roots.push(root);
  }

  // Reserve the real instanced materials while the crews are still hidden.
  // Both the old and new wheels can be in the crew's hands at the same time.
  reserve(wheels) {
    const count = (root, copies) => root.traverse(o => {
      if (o.isMesh && solid(o.material)) this._kindFor(o).n += copies;
    });
    for (const root of this.roots) count(root, 1);
    for (const wheel of wheels) count(wheel.pivot, 2);
    for (const k of this.kinds.values()) {
      if (k.n > k.cap) this._grow(k);
      k.n = 0;
    }
  }

  // Once a frame, after the pieces have moved (and before drawing).
  update() {
    const list = this.list;
    list.length = 0;
    for (const k of this.kinds.values()) k.n = 0;
    for (const root of this.roots) {
      if (!shown(root)) continue;
      root.updateWorldMatrix(true, false);
      this._visit(root);
    }
    for (const k of this.kinds.values()) {
      if (k.n > k.cap) this._grow(k);
      k.i = 0;
      k.repaint = false;
    }
    this.group.updateWorldMatrix(true, false);
    _inv.copy(this.group.matrixWorld).invert();
    for (let j = 0; j < list.length; j += 2) {
      const o = list[j], k = list[j + 1];
      k.mesh.setMatrixAt(k.i, _m.multiplyMatrices(_inv, o.matrixWorld));
      // Most kit moves for several seconds without changing its colour.
      // Match the buffer precision so unchanged paint never triggers an upload.
      if (k.tint) {
        const c = o.material.color, a = k.mesh.instanceColor.array, i = k.i * 3;
        if (a[i] !== Math.fround(c.r) || a[i + 1] !== Math.fround(c.g) || a[i + 2] !== Math.fround(c.b)) {
          k.mesh.setColorAt(k.i, c);
          k.repaint = true;
        }
      }
      k.i++;
    }
    for (const k of this.kinds.values()) {
      const mesh = k.mesh;
      mesh.count = k.n;
      mesh.visible = k.n > 0;
      if (!k.n) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (k.repaint) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  // Everything shown under o, its world matrix brought up to date on the way
  // (the hidden is skipped, so an idle crew costs next to nothing).
  _visit(o) {
    if (!o.visible) return;
    o.updateWorldMatrix(false, false);
    if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh) {
      const kind = this._kind(o);
      if (kind) {
        kind.n++;
        this.list.push(o, kind);
      }
    }
    const ch = o.children;
    for (let i = 0; i < ch.length; i++) this._visit(ch[i]);
  }

  // The kind a piece is drawn with, or null to leave it to draw itself.
  _kind(o) {
    let s = this.seen.get(o);
    if (s && s.mat === o.material && s.geo === o.geometry) return s.kind;
    if (!s) this.seen.set(o, (s = { mask: o.layers.mask }));
    s.mat = o.material;
    s.geo = o.geometry;
    // a mirrored piece would be drawn inside out among the others
    s.kind = solid(o.material) && o.matrixWorld.determinant() > 0 ? this._kindFor(o) : null;
    o.layers.mask = s.kind ? OFF_MASK : s.mask;
    return s.kind;
  }

  _kindFor(o) {
    const tint = plain(o.material), key = kindKey(o, tint);
    let k = this.kinds.get(key);
    if (!k) {
      let mat = o.material;
      if (tint) {
        mat = mat.clone();
        mat.color.setRGB(1, 1, 1); // the colour comes with each copy
      }
      k = { mesh: null, cap: 0, n: 0, i: 0, geo: o.geometry, mat, tint, cast: o.castShadow, receive: o.receiveShadow };
      this._grow(k, 8);
      this.kinds.set(key, k);
    }
    return k;
  }

  _grow(k, at = 0) {
    const cap = Math.max(at, k.cap * 2, k.n);
    if (k.mesh) {
      this.group.remove(k.mesh);
      k.mesh.dispose();
    }
    const mesh = new THREE.InstancedMesh(k.geo, k.mat, cap);
    mesh.castShadow = k.cast;
    mesh.receiveShadow = k.receive;
    mesh.count = 0;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (k.tint) mesh.setColorAt(0, new THREE.Color()); // reserve the full tint buffer before compilation
    this.group.add(mesh);
    k.mesh = mesh;
    k.cap = cap;
  }

  // Let go of the copies. Their shapes, and the materials they share, belong to
  // the pieces (some to the cars, which outlive the track): the copies are
  // taken out of the scene so that nothing tidying it up frees those as well.
  dispose() {
    for (const k of this.kinds.values()) {
      this.group.remove(k.mesh);
      k.mesh.dispose();
      if (k.tint) k.mat.dispose(); // made here; the others are not ours
    }
    this.kinds.clear();
  }
}

// Is o, and everything it hangs from, shown?
function shown(o) {
  for (let p = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}
