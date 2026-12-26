import * as THREE from 'three';

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Directional motion blur along the camera's view velocity, mixed with the previous frame for trails.
const BLUR_FRAG = /* glsl */ `
  uniform sampler2D tCurrent;
  uniform sampler2D tPrev;
  uniform vec2 uVel;
  uniform float uPrev;
  varying vec2 vUv;
  void main() {
    float len = length(uVel);
    if (len < 0.0004) {
      gl_FragColor = vec4(texture2D(tCurrent, vUv).rgb, 1.0);
      return;
    }
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float t = float(i) / 7.0 - 0.5;
      sum += texture2D(tCurrent, vUv + uVel * t).rgb;
    }
    vec3 cur = sum / 8.0;
    vec3 prev = texture2D(tPrev, vUv).rgb;
    gl_FragColor = vec4(mix(cur, prev, uPrev), 1.0);
  }
`;

// ACES tone mapping + film style colour grading (cool shadows, warm highlights), vignette and grain.
const GRADE_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform vec2 uRes;
  uniform float uVignette;
  uniform float uGrain;
  uniform float uExposure;
  varying vec2 vUv;

  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb * uExposure;
    c = aces(c);
    c = pow(c, vec3(1.0 / 2.2));
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // saturation boost
    c = mix(vec3(l), c, 1.14);
    // cool, slightly teal shadows
    float shadowW = 1.0 - smoothstep(0.0, 0.5, l);
    c += vec3(-0.014, 0.004, 0.024) * shadowW;
    // warm highlights
    float hiW = smoothstep(0.42, 1.0, l);
    c *= mix(vec3(1.0), vec3(1.075, 1.0, 0.9), hiW);
    // filmic S-curve contrast
    c = (c - 0.5) * 1.09 + 0.5;
    // tiny green/teal lift in the darkest tones
    c = max(c, vec3(0.012, 0.02, 0.03));
    // vignette
    vec2 q = vUv - 0.5;
    q.x *= uRes.x / max(1.0, uRes.y) * 0.82;
    float vig = smoothstep(0.88, 0.26, length(q));
    c *= mix(1.0, vig, uVignette);
    // film grain
    float g = hash(vUv * uRes + fract(uTime) * 371.0) - 0.5;
    c += g * uGrain;
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  }
`;

export interface PostOptions {
  grade: boolean;
  blur: boolean;
  blurStrength?: number; // 0..1
}

/**
 * Lightweight post pipeline:
 *   scene -> rtScene (HDR, MSAA) -> [motion blur ping-pong] -> grade (tone map, colour grade, vignette, grain) -> screen
 */
export class PostFX {
  private renderer: THREE.WebGLRenderer;
  private rtScene: THREE.WebGLRenderTarget;
  private rtA: THREE.WebGLRenderTarget;
  private rtB: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private blurMat: THREE.ShaderMaterial;
  private gradeMat: THREE.ShaderMaterial;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private samples = 4;
  private pingA = true;
  private prevValid = false;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    const opts = { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false };
    this.rtScene = new THREE.WebGLRenderTarget(2, 2, { ...opts, samples: 4 });
    this.rtA = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false });
    this.rtB = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false });
    for (const rt of [this.rtScene, this.rtA, this.rtB]) {
      rt.texture.minFilter = THREE.LinearFilter;
      rt.texture.magFilter = THREE.LinearFilter;
      rt.texture.generateMipmaps = false;
    }
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tCurrent: { value: null },
        tPrev: { value: null },
        uVel: { value: new THREE.Vector2() },
        uPrev: { value: 0 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.gradeMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uVignette: { value: 0.55 },
        uGrain: { value: 0.035 },
        uExposure: { value: 1.22 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: GRADE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.gradeMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  resize(w: number, h: number, dpr: number, samples: number): void {
    w = Math.max(2, Math.floor(w));
    h = Math.max(2, Math.floor(h));
    if (this.w === w && this.h === h && this.dpr === dpr && this.samples === samples) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.samples = samples;
    const pw = Math.max(2, Math.floor(w * dpr));
    const ph = Math.max(2, Math.floor(h * dpr));
    this.rtScene.setSize(pw, ph);
    this.rtScene.samples = samples;
    this.rtA.setSize(pw, ph);
    this.rtB.setSize(pw, ph);
    this.gradeMat.uniforms.uRes.value.set(pw, ph);
    this.prevValid = false;
  }

  resetHistory(): void {
    this.prevValid = false;
  }

  /** Renders the scene through the post chain. Falls back to a direct render when post is disabled. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number, velX: number, velY: number, opts: PostOptions): void {
    const r = this.renderer;
    const usePost = opts.grade || opts.blur;
    if (!usePost) {
      r.setRenderTarget(null);
      r.render(scene, camera);
      this.prevValid = false;
      return;
    }
    // 1) scene into HDR target
    r.setRenderTarget(this.rtScene);
    r.clear();
    r.render(scene, camera);

    let srcTex: THREE.Texture = this.rtScene.texture;

    // 2) optional motion blur ping-pong
    if (opts.blur) {
      const dst = this.pingA ? this.rtA : this.rtB;
      const prev = this.pingA ? this.rtB : this.rtA;
      this.blurMat.uniforms.tCurrent.value = srcTex;
      this.blurMat.uniforms.tPrev.value = prev.texture;
      this.blurMat.uniforms.uVel.value.set(velX, velY);
      const strength = opts.blurStrength ?? 1;
      this.blurMat.uniforms.uPrev.value = this.prevValid ? 0.32 * strength : 0.0;
      this.quad.material = this.blurMat;
      r.setRenderTarget(dst);
      r.render(this.quadScene, this.quadCam);
      srcTex = dst.texture;
      this.pingA = !this.pingA;
      this.prevValid = true;
    } else {
      this.prevValid = false;
    }

    // 3) grade to screen
    this.gradeMat.uniforms.tDiffuse.value = srcTex;
    this.gradeMat.uniforms.uTime.value = time;
    this.quad.material = this.gradeMat;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
