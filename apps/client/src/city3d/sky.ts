import * as THREE from 'three';

/**
 * The sky: a dome round the camera, shaded from the horizon (the fog colour, so the far ground
 * fades into it) to the zenith, with the sun's disc and glow by day, a warm glow at dusk, and
 * the moon and twinkling stars at night. Drawn first, behind everything.
 */
export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    uZenith: { value: new THREE.Color(0x4f9be0) },
    uHorizon: { value: new THREE.Color(0xa9d6f5) },
    uSunColor: { value: new THREE.Color(0xfff4e0) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uNight: { value: 0 },
    uTime: { value: 0 },
  };

  constructor(sunDirection: THREE.Vector3) {
    this.uniforms.uSunDir.value.copy(sunDirection).normalize();
    // The moon rises on the other side of the sky, a little lower.
    this.uniforms.uMoonDir.value
      .set(-sunDirection.x, sunDirection.y * 0.7, -sunDirection.z)
      .normalize();
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      vertexShader: `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
      fragmentShader: `
#include <common>
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uNight;
uniform float uTime;
varying vec3 vDir;

float starHash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

void main() {
  vec3 dir = normalize(vDir);
  float h = clamp(dir.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
  float day = 1.0 - uNight;
  // Sun: a bright disc and a wide glow (warm and low-lying at dusk).
  float s = max(dot(dir, uSunDir), 0.0);
  col += uSunColor * (smoothstep(0.9993, 0.9996, s) * 2.0 + pow(s, 24.0) * 0.35) * day;
  col += uSunColor * pow(1.0 - h, 6.0) * 0.18 * clamp(uNight * 2.0, 0.0, 1.0) * day;
  // Night: the moon (with a soft halo) and stars that fade out near the horizon.
  float m = max(dot(dir, uMoonDir), 0.0);
  col += vec3(0.92, 0.94, 1.0) * (smoothstep(0.9990, 0.9993, m) * 1.6 + pow(m, 60.0) * 0.12) * uNight;
  vec3 cell = floor(dir * 220.0);
  float star = starHash(cell);
  float bright = step(0.9965, star) * smoothstep(0.42, 0.0, length(fract(dir * 220.0) - 0.5));
  float twinkle = 0.65 + 0.35 * sin(uTime * (1.5 + star * 3.0) + star * 40.0);
  col += vec3(bright * twinkle) * uNight * smoothstep(0.04, 0.3, h);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  /** Eases the sky towards a time of day's colours (`k`: share of the way this frame). */
  update(
    camera: THREE.PerspectiveCamera,
    want: { zenith: number; horizon: number; sun: number; night: number },
    k: number,
    time: number,
  ): void {
    const u = this.uniforms;
    u.uZenith.value.lerp(new THREE.Color(want.zenith), k);
    u.uHorizon.value.lerp(new THREE.Color(want.horizon), k);
    u.uSunColor.value.lerp(new THREE.Color(want.sun), k);
    u.uNight.value += (want.night - u.uNight.value) * k;
    u.uTime.value = time;
    this.mesh.position.copy(camera.position);
    this.mesh.scale.setScalar(camera.far * 0.9);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
