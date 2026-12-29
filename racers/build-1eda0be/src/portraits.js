import * as THREE from 'three';

// Photograph the garage once using the same body and wheel batches as
// the race. The picker keeps only the little 2D canvases.
export function portraits(renderer, environment, fleet, wheels) {
  const w = 192, h = 144, cols = 4, rows = Math.ceil(fleet.length / cols);
  const pad = 24; // keep the edges of soft shadows out of neighboring portraits
  const studio = new THREE.Scene();
  studio.environment = environment;
  studio.environmentIntensity = .36;
  studio.background = new THREE.Color(0x364363);
  const key = new THREE.DirectionalLight(0xfff6e4, 2.25);
  key.position.set(-4, 5, 6);
  studio.add(key, new THREE.HemisphereLight(0xe8f4ff, 0xffcc99, 1.2));
  const lens = new THREE.OrthographicCamera(0, cols * 5, rows * 4, 0, .1, 30);
  lens.position.z = 12;
  const canvases = fleet.map((car, i) => {
    const frame = new THREE.Group();
    frame.rotation.set(.18, .38, 0);
    frame.add(car.root);
    frame.updateMatrixWorld(true);
    // Fit the roof, driver and spoiler, leaving room below for the wheels.
    const { min, max } = new THREE.Box3().setFromObject(car.chassis, true);
    const scale = Math.min(3.45 / (max.x - min.x), 2.65 / (max.y + .45));
    frame.scale.setScalar(scale);
    frame.position.set((i % cols) * 5 + 2.5,
      (rows - 1 - Math.floor(i / cols)) * 4 + 2 - (max.y - .45) * scale / 2, 0);
    studio.add(frame);
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    return cv;
  });
  const cellW = w + 2 * pad, cellH = h + 2 * pad;
  renderer.setSize(cols * cellW, rows * cellH, false);
  studio.add(wheels.group);
  lens.updateMatrixWorld();
  wheels.update(new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse)));
  renderer.render(studio, lens);
  wheels.group.removeFromParent();
  canvases.forEach((cv, i) => {
    const x = (i % cols) * cellW + pad, y = Math.floor(i / cols) * cellH + pad;
    cv.getContext('2d').drawImage(renderer.domElement, x, y, w, h, 0, 0, w, h);
    fleet[i].root.removeFromParent();
  });
  return canvases;
}
