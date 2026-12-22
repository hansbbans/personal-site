import * as THREE from 'three';

// A track has one sun and one painted environment. Store their lighting by
// surface orientation in a small octahedral map. The left half holds diffuse
// light, the right the view-dependent road reflection. RGB holds sky light, alpha
// is the unoccluded sun term so moving objects can still cast live shadows.
export function bakeLighting(renderer, scene, target = new THREE.WebGLRenderTarget(256, 128, {
  type: THREE.HalfFloatType, depthBuffer: false,
})) {
  const probe = new THREE.Scene();
  probe.environment = scene.environment;
  probe.environmentIntensity = scene.environmentIntensity;
  for (const light of scene.children) {
    if (light.isHemisphereLight) probe.add(light.clone());
    if (light.isDirectionalLight) {
      const key = new THREE.DirectionalLight(0xffffff, 1);
      key.position.subVectors(light.position, light.target.position).normalize();
      probe.add(key);
    }
  }
  const material = new THREE.MeshStandardMaterial({ roughness: 0.72 });
  material.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_begin>', `
        bool reflection = gl_FragCoord.x > 128.0;
        vec2 p = mod(gl_FragCoord.xy, 128.0) / 64.0 - 1.0;
        vec3 n = vec3(p, 1.0 - abs(p.x) - abs(p.y));
        if (n.z < 0.0) n.xy = (1.0 - abs(p.yx)) * sign(p);
        vec3 dir = normalize(n);
        vec3 normal = reflection ? vec3(0., 1., 0.) : dir;
        vec3 nonPerturbedNormal = normal;
      `)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin
        .replace(/vec3 geometryViewDir = .*?;/, 'vec3 geometryViewDir = reflection ? vec3(dir.x, abs(dir.y), dir.z) : normal;'))
      .replace('#include <opaque_fragment>', `
        if (reflection) {
          gl_FragColor = vec4(reflectedLight.indirectSpecular, reflectedLight.directSpecular.r);
        } else {
          gl_FragColor = vec4(reflectedLight.indirectDiffuse, reflectedLight.directDiffuse.r);
        }
      `);
  };
  const plane = new THREE.PlaneGeometry(2, 2);
  probe.add(new THREE.Mesh(plane, material));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;
  const previous = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(target);
    renderer.render(probe, camera);
  } finally {
    renderer.setRenderTarget(previous);
    material.dispose();
    plane.dispose();
  }
  return target;
}

export function lightScenery(group, texture) {
  group.traverse(o => {
    const m = o.material;
    if (!m?.isMeshStandardMaterial || m.isMeshPhysicalMaterial || m.transparent ||
        m.roughness < 0.6 || m.metalness || m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return;
    // Skip the second texture fetch entirely for rough ground and walls.
    if (m.roughness < 1) m.defines.ROAD_SHEEN = 1;
    m.onBeforeCompile = sh => {
      sh.uniforms.uLighting = { value: texture };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>
          #include <shadowmask_pars_fragment>
          uniform sampler2D uLighting;
          vec2 lightUV(vec3 n) {
            vec2 p = n.xy / dot(abs(n), vec3(1.0));
            if (n.z < 0.0) p = (1.0 - abs(p.yx)) * mix(vec2(-1.), vec2(1.), step(vec2(0.), p));
            return clamp(p * 0.5 + 0.5, 0.5 / 128.0, 127.5 / 128.0) * vec2(0.5, 1.);
          }`)
        .replace(/#include <lights_physical_fragment>[\s\S]*?#include <opaque_fragment>/, `
          vec3 n = transformNormalByInverseViewMatrix(normal, viewMatrix);
          vec4 light = texture2D(uLighting, lightUV(n));
          vec3 sun = directionalLights[0].color * getShadowMask();
          vec3 highlight = light.rgb * 0.025;
          #ifdef ROAD_SHEEN
          vec3 viewDir = transformDirectionByInverseViewMatrix(normalize(vViewPosition), viewMatrix);
          // Rotate the view into the local slope before looking up the road's sheen.
          vec3 axis = cross(n, vec3(0., 1., 0.));
          vec3 localView = normalize(viewDir + cross(axis, viewDir));
          vec4 sheen = texture2D(uLighting, lightUV(localView) + vec2(0.5, 0.));
          highlight = mix(highlight, sheen.rgb + sheen.a * sun,
            smoothstep(0.85, 1.0, n.y) * (1.0 - smoothstep(0.72, 1.0, roughness)));
          #endif
          vec3 outgoingLight = (light.rgb + light.a * sun) * diffuseColor.rgb + highlight + totalEmissiveRadiance;
          #include <opaque_fragment>
        `);
    };
  });
}

// Three reuses its depth material across meshes and tracks. An opaque sign
// only needs its shape here. Otherwise a stale sampler can upload the old
// sign again after the track has already disposed its textures.
function opaqueShadow(renderer, object, camera, shadowCamera, geometry, depth) {
  if (!depth.alphaTest && !depth.alphaHash) depth.map = null;
}

export function prepareShadows(group) {
  group.traverse(o => {
    if (!o.castShadow || !o.isMesh || o.customDepthMaterial) return;
    const m = o.material;
    if (Array.isArray(m) ? m.some(part => part.map) : m.map) o.onBeforeShadow = opaqueShadow;
  });
}
