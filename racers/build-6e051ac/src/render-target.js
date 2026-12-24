import * as THREE from 'three';

// Glow and grading sample RGB only. Packed HDR halves the colour traffic
// on GPUs that can render to it with the full four antialiasing samples.
export function sceneBuffer(gl) {
  const packed = gl?.getExtension('EXT_color_buffer_float') &&
    gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES)?.includes(4);
  return new THREE.WebGLRenderTarget(4, 4, {
    samples: 4,
    type: packed ? THREE.UnsignedInt101111Type : THREE.HalfFloatType,
    format: packed ? THREE.RGBFormat : THREE.RGBAFormat,
    resolveDepthBuffer: false, // the scene tests depth, later passes only read colour
  });
}
