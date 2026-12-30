/* 设置 · 外观：实时绘制的日夜海景。按住太阳或月亮拖动。 */
(function (global) {
  'use strict';

  const VERT = 'attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}';

  const FRAG = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_phase;
uniform float u_night;
uniform vec2 u_sun;
uniform vec2 u_moon;
uniform float u_sunA;
uniform float u_moonDisk;
uniform float u_moonLit;
uniform float u_corona;
uniform float u_cover;
uniform float u_motion;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.7);
    a *= 0.5;
  }
  return v;
}

vec3 skyAt(float h, float x, float phase, float night){
  h = clamp(h, 0.0, 1.0);
  vec3 dayTop = vec3(0.42, 0.56, 0.74);
  vec3 dayMid = vec3(0.66, 0.76, 0.86);
  vec3 dayHor = vec3(0.93, 0.94, 0.92);
  vec3 paleTop = vec3(0.62, 0.60, 0.64);
  vec3 paleHor = vec3(0.95, 0.90, 0.74);
  vec3 goldTop = vec3(0.42, 0.32, 0.34);
  vec3 goldMid = vec3(0.78, 0.58, 0.40);
  vec3 goldHor = vec3(0.96, 0.78, 0.38);
  vec3 fireTop = vec3(0.28, 0.12, 0.10);
  vec3 fireHor = vec3(0.92, 0.46, 0.12);
  vec3 eclTop = vec3(0.025, 0.022, 0.028);
  vec3 eclHor = vec3(0.55, 0.16, 0.05);
  vec3 nightTop = vec3(0.018, 0.022, 0.045);
  vec3 nightHor = vec3(0.03, 0.034, 0.055);

  vec3 top;
  vec3 mid;
  vec3 hor;
  if (phase < 0.34) {
    float k = smoothstep(0.06, 0.34, phase);
    top = mix(dayTop, paleTop, k);
    mid = mix(dayMid, vec3(0.86, 0.82, 0.74), k);
    hor = mix(dayHor, paleHor, k);
  } else if (phase < 0.58) {
    float k = smoothstep(0.34, 0.58, phase);
    top = mix(paleTop, goldTop, k);
    mid = mix(vec3(0.86, 0.82, 0.74), goldMid, k);
    hor = mix(paleHor, goldHor, k);
  } else if (phase < 0.74) {
    float k = smoothstep(0.58, 0.74, phase);
    top = mix(goldTop, fireTop, k);
    mid = mix(goldMid, vec3(0.62, 0.28, 0.12), k);
    hor = mix(goldHor, fireHor, k);
  } else if (phase < 0.88) {
    float k = smoothstep(0.74, 0.88, phase);
    top = mix(fireTop, eclTop, k);
    mid = mix(vec3(0.62, 0.28, 0.12), vec3(0.16, 0.06, 0.04), k);
    hor = mix(fireHor, eclHor, k);
  } else {
    float k = smoothstep(0.88, 1.0, phase);
    top = mix(eclTop, nightTop, k);
    mid = mix(vec3(0.16, 0.06, 0.04), nightHor, k);
    hor = mix(eclHor, nightHor, k);
  }
  top = mix(top, nightTop, night);
  mid = mix(mid, nightHor, night);
  hor = mix(hor, nightHor, night);

  vec3 col = mix(hor, mid, smoothstep(0.0, 0.34, h));
  col = mix(col, top, smoothstep(0.28, 1.0, h));
  float haze = exp(-h * 4.6) * (0.34 * (1.0 - smoothstep(0.42, 0.70, phase))) * (1.0 - night);
  col = mix(col, mix(vec3(0.96, 0.96, 0.94), vec3(0.98, 0.86, 0.58), smoothstep(0.32, 0.58, phase)), haze);
  float red = exp(-h * 7.5) * smoothstep(0.70, 0.84, phase) * (1.0 - night);
  col += vec3(0.62, 0.12, 0.03) * red;
  col += (hash(vec2(x * 40.0, h * 20.0)) - 0.5) * 0.008;
  return col;
}

float starField(vec2 frag, float scale, float cut, float rad){
  vec2 gv = frag * scale;
  vec2 cell = floor(gv);
  float n = hash(cell);
  vec2 f = fract(gv) - 0.5;
  vec2 j = vec2(hash(cell + 2.1), hash(cell + 5.7)) - 0.5;
  float d = length(f - j * 0.62);
  float star = (1.0 - smoothstep(0.0, rad, d)) * step(cut, n);
  float core = (1.0 - smoothstep(0.0, rad * 0.32, d)) * step(cut + 0.015, n);
  float spike = 0.0;
  if (n > 0.985) {
    spike = exp(-abs(f.x - j.x * 0.62) * 28.0) * exp(-abs(f.y - j.y * 0.62) * 7.0);
    spike += exp(-abs(f.y - j.y * 0.62) * 28.0) * exp(-abs(f.x - j.x * 0.62) * 7.0);
  }
  return star * 0.55 + core * 0.85 + spike * 0.35;
}

float waveHeight(vec2 p, float t){
  float h = 0.0;
  h += sin(p.y * 1.55 + p.x * 0.35 + t * 0.85) * 0.52;
  h += sin(p.y * 3.10 - p.x * 0.70 - t * 1.15) * 0.27;
  h += sin(p.y * 5.80 + p.x * 1.45 + t * 0.62) * 0.13;
  h += sin(p.y * 10.4 - p.x * 2.20 - t * 1.55) * 0.055;
  h += sin(p.y * 17.5 + p.x * 3.40 + t * 0.40) * 0.025;
  h += (fbm(p * vec2(0.85, 0.28) + t * 0.04) - 0.5) * 0.22;
  return h;
}

void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / u_res;
  float aspect = u_res.x / max(u_res.y, 1.0);
  float horizon = 0.344;
  float phase = clamp(u_phase, 0.0, 1.0);
  float night = clamp(u_night, 0.0, 1.0);
  float time = u_time * max(u_motion, 0.0);
  float sunR = u_res.y * 0.090;
  float moonR = u_res.y * 0.100;
  vec2 sp = u_sun * u_res;
  vec2 mp = u_moon * u_res;

  vec3 col;
  if (uv.y >= horizon) {
    float h = (uv.y - horizon) / (1.0 - horizon);
    col = skyAt(h, uv.x, phase, night);

    float stars = smoothstep(0.15, 0.85, night) * smoothstep(0.78, 0.96, phase);
    if (stars > 0.01) {
      float s = 0.0;
      s += starField(frag, 0.070, 0.80, 0.055) * 1.15;
      s += starField(frag, 0.13, 0.86, 0.046) * 0.85;
      s += starField(frag, 0.24, 0.90, 0.038) * 0.62;
      s += starField(frag, 0.42, 0.935, 0.032) * 0.42;
      s += starField(frag, 0.70, 0.955, 0.026) * 0.28;
      float tw = 0.78 + 0.22 * sin(time * 1.7 + hash(floor(frag * 0.08)) * 20.0);
      col += vec3(0.86, 0.90, 1.0) * s * stars * tw;

      float axis = (uv.y - 0.80) - (uv.x - 0.12) * 0.38;
      float band = exp(-axis * axis * 16.0);
      float neb = fbm(uv * vec2(2.4, 3.8) + 1.4);
      float neb2 = fbm(uv * vec2(6.0, 8.2) + 3.6);
      float dust = fbm(uv * vec2(13.0, 17.0));
      col += vec3(0.10, 0.12, 0.24) * band * neb * stars * 1.45;
      col += vec3(0.24, 0.18, 0.32) * band * pow(neb2, 1.6) * stars * 0.50;
      col += vec3(0.62, 0.66, 0.88) * band * pow(dust, 2.8) * stars * 0.30;
      col += vec3(0.82, 0.86, 1.0) * starField(frag, 0.52, 0.78, 0.03) * band * stars * 0.7;
    }

    vec2 sd = frag - sp;
    float sdist = length(sd);
    vec3 sunTint = mix(vec3(1.0, 0.99, 0.96), vec3(1.0, 0.90, 0.62), smoothstep(0.28, 0.62, phase));
    sunTint = mix(sunTint, vec3(1.0, 0.78, 0.42), smoothstep(0.60, 0.78, phase));

    float core = 1.0 - smoothstep(sunR * 0.86, sunR * 1.00, sdist);
    float glow = exp(-sdist / (sunR * 0.72));
    float halo = exp(-sdist / (sunR * 1.8));
    float wide = exp(-sdist / (sunR * 3.6));
    float wash = exp(-sdist / (sunR * 7.0));
    float sunVis = u_sunA * (1.0 - night);

    float md = length(frag - mp);
    float occ = (1.0 - smoothstep(moonR * 0.978, moonR * 1.018, md)) * u_moonDisk;
    float visibleCore = core * (1.0 - occ);

    col += sunTint * wash * 0.10 * sunVis;
    col += sunTint * wide * 0.16 * sunVis;
    col += sunTint * halo * 0.28 * sunVis;
    col += sunTint * glow * 0.34 * sunVis * (1.0 - occ * 0.85);
    col = mix(col, vec3(1.0, 0.96, 0.82), visibleCore * sunVis);
    col += vec3(1.0, 0.94, 0.72) * glow * visibleCore * sunVis * 0.18;

    float limb = length(mp - sp);
    float crescent = smoothstep(moonR - sunR * 0.15, moonR + sunR * 0.55, limb) * (1.0 - smoothstep(moonR + sunR * 0.7, moonR + sunR * 1.6, limb));
    float diamondGate = crescent * u_moonDisk * u_sunA * (1.0 - night) * (1.0 - smoothstep(0.35, 0.9, u_corona));
    vec2 away = normalize(sp - mp + vec2(0.0008, 0.0));
    vec2 bead = mp + away * moonR;
    float diamond = exp(-length(frag - bead) / (sunR * 0.11));
    float diamondWide = exp(-length(frag - bead) / (sunR * 0.42));
    col += vec3(1.0, 0.98, 0.92) * diamond * diamondGate * 2.8;
    col += sunTint * diamondWide * diamondGate * 0.85;

    float corona = u_corona * (1.0 - night * 0.15);
    vec2 cd = frag - mp;
    float cdist = length(cd);
    float cang = atan(cd.y, cd.x);
    float radial = max(cdist - moonR, 0.0);
    float fall = exp(-radial / (moonR * 0.62));
    float fall2 = exp(-radial / (moonR * 1.7));
    float fall3 = exp(-radial / (moonR * 3.4));
    float nray = fbm(vec2(cang * 1.6, 0.35));
    float rays = pow(max(0.0, sin(cang * 14.0 + nray * 5.0)), 8.0);
    float rays2 = pow(max(0.0, sin(cang * 27.0 - nray * 3.4)), 12.0);
    float rays3 = pow(max(0.0, sin(cang * 46.0 + nray * 2.2)), 16.0);
    float wisps = pow(fbm(vec2(cang * 2.4, cdist / max(moonR, 1.0))), 1.2);
    float rim = exp(-abs(cdist - moonR) / (moonR * 0.028));
    col += vec3(1.0, 0.99, 0.96) * rim * corona * 1.55;
    col += vec3(1.0, 0.55, 0.62) * rim * corona * 0.42;
    col += vec3(0.96, 0.97, 1.0) * (rays * 0.85 + rays2 * 0.42 + rays3 * 0.22 + wisps * 0.48) * fall * corona;
    col += vec3(0.78, 0.84, 1.0) * wisps * fall2 * corona * 0.38;
    col += vec3(0.70, 0.76, 0.95) * fall3 * corona * 0.16;

    float disk = (1.0 - smoothstep(moonR * 0.972, moonR * 1.012, cdist)) * u_moonDisk;
    col = mix(col, vec3(0.006, 0.006, 0.010), disk * (1.0 - u_moonLit));

    vec2 muv = (frag - mp) / moonR;
    float mr = length(muv);
    if (mr < 1.05 && u_moonLit > 0.001) {
      float z = sqrt(max(0.0, 1.0 - mr * mr));
      vec3 nrm = normalize(vec3(muv.x, muv.y, z));
      vec3 light = normalize(vec3(-0.86, 0.08, 0.28));
      float ndl = dot(nrm, light);
      float lit = smoothstep(-0.02, 0.16, ndl);
      float cr = fbm(muv * 3.6 + 1.3);
      float cr2 = fbm(muv * 9.5 + 2.8);
      float cr3 = fbm(muv * 18.0 + 4.4);
      float pits = smoothstep(0.58, 0.76, fbm(muv * 7.4 + 2.2));
      float maria = smoothstep(0.42, 0.66, fbm(muv * 1.8 + 6.1));
      vec3 alb = mix(vec3(0.42, 0.46, 0.54), vec3(0.93, 0.94, 0.92), cr);
      alb = mix(alb, vec3(0.78, 0.80, 0.82), cr2 * 0.45);
      alb *= 0.86 + 0.14 * cr3;
      alb *= 1.0 - pits * 0.34;
      alb *= 1.0 - maria * 0.22;
      float shade = 0.04 + 0.96 * lit * (0.55 + 0.45 * z);
      vec3 moonCol = alb * shade;
      moonCol += alb * 0.025;
      float edge = 1.0 - smoothstep(0.965, 1.02, mr);
      float limbDark = mix(0.72, 1.0, z);
      col = mix(col, moonCol * limbDark, edge * u_moonLit);
      col += vec3(0.55, 0.68, 0.95) * exp(-abs(mr - 1.0) / 0.04) * u_moonLit * lit * 0.18;
    }
  } else {
    float depth = (horizon - uv.y) / horizon;
    float wy = max(horizon - uv.y, 0.0015);
    float persp = 1.0 / wy;
    vec2 wp = vec2(uv.x * aspect * 3.2, persp * 0.16);
    float h0 = waveHeight(wp, time);
    float hx = waveHeight(wp + vec2(0.05, 0.0), time) - h0;
    float hy = waveHeight(wp + vec2(0.0, 0.05), time) - h0;
    float slope = 0.8 + depth * 2.4;
    vec3 nrm = normalize(vec3(-hx * slope * 14.0, 1.0, -hy * slope * 16.0));

    float skyH = clamp(0.015 + (1.0 - depth) * 0.05, 0.0, 1.0);
    vec3 refl = skyAt(skyH, uv.x, phase, night);
    vec3 dayNear = vec3(0.42, 0.52, 0.60);
    vec3 dayFar = vec3(0.78, 0.84, 0.88);
    vec3 goldNear = vec3(0.46, 0.32, 0.12);
    vec3 goldFar = vec3(0.82, 0.62, 0.28);
    vec3 eclNear = vec3(0.08, 0.03, 0.02);
    vec3 eclFar = vec3(0.28, 0.08, 0.03);
    vec3 nightNear = vec3(0.012, 0.016, 0.030);
    vec3 nightFar = vec3(0.025, 0.030, 0.050);
    vec3 nearC = mix(dayNear, goldNear, smoothstep(0.30, 0.58, phase));
    nearC = mix(nearC, eclNear, smoothstep(0.62, 0.84, phase));
    nearC = mix(nearC, nightNear, night);
    vec3 farC = mix(dayFar, goldFar, smoothstep(0.30, 0.58, phase));
    farC = mix(farC, eclFar, smoothstep(0.62, 0.84, phase));
    farC = mix(farC, nightFar, night);
    col = mix(farC, nearC, pow(depth, 0.78));
    float fres = pow(1.0 - clamp(nrm.y, 0.0, 1.0), 2.4);
    col = mix(col, refl, 0.22 + fres * 0.38 + (1.0 - depth) * 0.18);

    float crest = smoothstep(-0.02, 0.48, h0);
    float trough = smoothstep(0.02, -0.50, h0);
    col *= 0.72 + crest * 0.42;
    col *= 1.0 - trough * 0.28;
    float ridge = pow(max(h0, 0.0), 3.2);
    col += vec3(0.95, 0.97, 1.0) * ridge * 0.10 * (1.0 - depth * 0.25) * (1.0 - night);

    float bodyX = mix(u_sun.x, u_moon.x, step(0.35, night) );
    float dx = (uv.x - bodyX) * aspect;
    float pathW = 0.018 + depth * 0.055;
    float path = exp(-dx * dx / (pathW * pathW));
    float glitter = pow(max(0.0, 0.45 + 0.55 * h0), 3.0) * (0.25 + 0.75 * crest);
    vec3 spec = mix(vec3(1.0, 0.99, 0.94), vec3(1.0, 0.84, 0.42), smoothstep(0.32, 0.62, phase));
    spec = mix(spec, vec3(0.78, 0.86, 1.0), night);
    float bright = u_sunA * (1.0 - night) * (1.0 - u_cover * 0.55) + u_corona * 0.9 + night * u_moonLit * 0.72;
    col += spec * path * (0.08 + glitter * 1.15) * exp(-depth * 0.12) * bright;
    col += spec * path * path * 0.28 * bright * (1.0 - depth * 0.15);
    float spark = step(0.82, hash(floor(vec2(uv.x * 180.0, persp * 0.4 + time * 2.0))));
    col += spec * path * spark * glitter * 0.35 * bright;

    col = mix(skyAt(0.01, uv.x, phase, night), col, smoothstep(0.0, 0.03, depth));
  }

  float vig = smoothstep(1.45, 0.55, length((uv - vec2(0.5, 0.48)) * vec2(1.02, 1.0)));
  col *= mix(0.96, 1.0, vig);
  col += (hash(frag + floor(time * 12.0)) - 0.5) * 0.012;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(e0, e1, x) {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const msg = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(msg || 'shader');
    }
    return sh;
  }

  const HORIZON = 0.344;
  const DAY_X = 0.168;
  const DAY_Y = 0.792;
  const MOON_X = 0.698;
  const X_MIN = 0.08;
  const X_MAX = 0.90;
  const Y_MIN = 0.48;
  const Y_MAX = 0.90;
  const NIGHT_AT = 0.64;

  function mount(opts) {
    const frame = document.getElementById('skyFrame');
    const glCanvas = document.getElementById('skyGl');
    const fxCanvas = document.getElementById('skyFx');
    const caption = document.getElementById('skyCaption');
    if (!frame || !glCanvas || !fxCanvas) return null;

    const reduce = () => !!(opts && opts.reduceMotion && opts.reduceMotion());
    const motionScale = () => {
      if (reduce()) return 0;
      const raw = opts && opts.motionScale ? Number(opts.motionScale()) : 1;
      return Number.isFinite(raw) ? clamp(raw, 0, 1.4) : 1;
    };

    let gl = null;
    let prog = null;
    let buf = null;
    let loc = {};
    let useGl = false;
    try {
      gl = glCanvas.getContext('webgl', { alpha: false, antialias: true, preserveDrawingBuffer: true });
      if (gl) {
        const vs = compile(gl, gl.VERTEX_SHADER, VERT);
        const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
        prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
        buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        loc.pos = gl.getAttribLocation(prog, 'a_pos');
        loc.res = gl.getUniformLocation(prog, 'u_res');
        loc.time = gl.getUniformLocation(prog, 'u_time');
        loc.phase = gl.getUniformLocation(prog, 'u_phase');
        loc.night = gl.getUniformLocation(prog, 'u_night');
        loc.sun = gl.getUniformLocation(prog, 'u_sun');
        loc.moon = gl.getUniformLocation(prog, 'u_moon');
        loc.sunA = gl.getUniformLocation(prog, 'u_sunA');
        loc.moonDisk = gl.getUniformLocation(prog, 'u_moonDisk');
        loc.moonLit = gl.getUniformLocation(prog, 'u_moonLit');
        loc.corona = gl.getUniformLocation(prog, 'u_corona');
        loc.cover = gl.getUniformLocation(prog, 'u_cover');
        loc.motion = gl.getUniformLocation(prog, 'u_motion');
        useGl = true;
      }
    } catch (err) {
      useGl = false;
      gl = null;
      if (typeof console !== 'undefined') console.warn('sky theme shader', err);
    }

    const fx = fxCanvas.getContext('2d');
    const cityImg = new Image();
    cityImg.src = './sky-city.png';
    const cityLayer = document.createElement('canvas');
    const cityCtx = cityLayer.getContext('2d');
    const lightLayer = document.createElement('canvas');
    const lightCtx = lightLayer.getContext('2d');
    let lightsReady = false;

    const startDark = opts && opts.getTheme && opts.getTheme() === 'dark';
    let sunX = startDark ? MOON_X : DAY_X;
    let sunY = startDark ? 0.575 : DAY_Y;
    let moonX = MOON_X;
    let moonY = startDark ? 0.575 : DAY_Y;
    let night = startDark ? 1 : 0;
    let nightTarget = night;
    let dragging = false;
    let dragFromNight = false;
    let grabDX = 0;
    let grabDY = 0;
    let hold = false;
    let ptrX = 0;
    let ptrY = 0;
    let active = false;
    let raf = 0;
    let last = performance.now();
    let shoot = null;
    let shotNight = startDark;
    let previewTheme = startDark ? 'dark' : 'light';
    let cssW = 1;
    let cssH = 1;
    let dpr = 1;

    function phaseFromSun() {
      return clamp((sunX - DAY_X) / (MOON_X - DAY_X), 0, 1);
    }

    function coverAmount() {
      const dx = (sunX - moonX) * (cssW / Math.max(cssH, 1));
      const dy = sunY - moonY;
      const dist = Math.hypot(dx, dy);
      return 1 - smoothstep(0.01, 0.16, dist);
    }

    function scene() {
      const phase = night > 0.02 ? Math.max(phaseFromSun(), 0.86 + night * 0.14) : phaseFromSun();
      const approach = smoothstep(0.70, 0.84, phaseFromSun());
      const cov = coverAmount();
      const moonDisk = night > 0.55 ? 1 : (phaseFromSun() > 0.62 ? Math.max(approach, cov) : 0);
      const corona = night > 0.72
        ? 0
        : smoothstep(0.55, 0.92, cov) * Math.max(approach, 1 - night);
      const sunA = night > 0.45 ? 0 : 1;
      const moonLit = smoothstep(0.28, 0.92, night);
      return {
        phase: clamp(phase, 0, 1),
        night,
        sunX,
        sunY,
        moonX,
        moonY,
        sunA,
        moonDisk: clamp(moonDisk, 0, 1),
        moonLit,
        corona: clamp(corona, 0, 1),
        cover: cov,
        hitX: night > 0.4 ? moonX : sunX,
        hitY: night > 0.4 ? moonY : sunY
      };
    }

    function captionFor() {
      const p = phaseFromSun();
      if (night > 0.55) return '夜晚';
      if (coverAmount() > 0.42 && p > 0.55) return '日食';
      if (p < 0.38) return '白昼';
      return '黄昏';
    }

    function wantsNight() {
      if (dragFromNight) return phaseFromSun() >= 0.52;
      return phaseFromSun() >= 0.72;
    }

    function darkEnough() {
      if (dragging) return wantsNight();
      return nightTarget > 0.5;
    }

    function syncAria() {
      const tt = night > 0.5 ? 1 : phaseFromSun();
      frame.setAttribute('aria-valuenow', String(Math.round(tt * 100)));
      frame.setAttribute('aria-valuetext', captionFor() + (darkEnough() ? ' · 深色' : ' · 浅色'));
      if (caption) caption.textContent = captionFor();
      frame.classList.toggle('is-night', night > 0.45 || phaseFromSun() > 0.7);
    }

    function resize() {
      const rect = frame.getBoundingClientRect();
      cssW = Math.max(1, Math.round(rect.width));
      cssH = Math.max(1, Math.round(rect.height));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      [glCanvas, fxCanvas].forEach((c) => {
        c.width = Math.round(cssW * dpr);
        c.height = Math.round(cssH * dpr);
        c.style.width = cssW + 'px';
        c.style.height = cssH + 'px';
      });
      if (useGl && gl) gl.viewport(0, 0, glCanvas.width, glCanvas.height);
      lightsReady = false;
    }

    function bodyScreen() {
      const rect = frame.getBoundingClientRect();
      const b = scene();
      return {
        x: rect.left + b.hitX * rect.width,
        y: rect.top + (1 - b.hitY) * rect.height,
        r: Math.max(28, rect.height * 0.13)
      };
    }

    function cityMetrics() {
      const horizon = cssH * (1 - HORIZON);
      const cityH = cssW * (cityImg.naturalHeight / Math.max(1, cityImg.naturalWidth));
      return { horizon, cityH, top: horizon - cityH };
    }

    function buildLights() {
      if (!cityImg.complete || !cityImg.naturalWidth) return;
      const w = cssW;
      const h = cssH;
      lightLayer.width = Math.round(w * dpr);
      lightLayer.height = Math.round(h * dpr);
      lightCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lightCtx.clearRect(0, 0, w, h);
      const m = cityMetrics();
      const probe = document.createElement('canvas');
      probe.width = Math.max(1, Math.round(w));
      probe.height = Math.max(1, Math.round(h));
      const pctx = probe.getContext('2d');
      pctx.drawImage(cityImg, 0, m.top, w, m.cityH);
      const data = pctx.getImageData(0, 0, probe.width, probe.height).data;
      let tallX = 0;
      let tallH = 0;
      for (let x = 0; x < probe.width; x += 1) {
        let top = -1;
        for (let y = 0; y < probe.height; y += 1) {
          if (data[(y * probe.width + x) * 4 + 3] > 40) { top = y; break; }
        }
        if (top < 0) continue;
        const colH = m.horizon - top;
        if (colH > tallH) { tallH = colH; tallX = x; }
        if (colH < 5) continue;
        for (let y = top + 2; y < m.horizon - 1; y += 2) {
          if (data[(y * probe.width + x) * 4 + 3] < 80) continue;
          const seed = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
          const r = seed - Math.floor(seed);
          if (r < 0.58) continue;
          const warm = r > 0.9 ? '255, 214, 140' : '255, 196, 110';
          lightCtx.fillStyle = 'rgba(' + warm + ',' + (0.35 + r * 0.6) + ')';
          lightCtx.fillRect(x, y, 1.15, 1.35);
        }
      }
      if (tallH > 10) {
        lightCtx.fillStyle = 'rgba(255, 236, 190, 0.95)';
        lightCtx.fillRect(tallX - 1.2, m.horizon - tallH * 0.58, 2.6, 1.4);
        lightCtx.fillRect(tallX - 0.6, m.horizon - tallH * 0.74, 1.8, 1.2);
        lightCtx.fillStyle = 'rgba(255, 72, 64, 0.95)';
        lightCtx.fillRect(tallX, m.top + 1, 1.4, 1.4);
      }
      lightsReady = true;
    }

    function paintCityLayer(b) {
      const w = cssW;
      const h = cssH;
      cityLayer.width = Math.round(w * dpr);
      cityLayer.height = Math.round(h * dpr);
      cityCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cityCtx.clearRect(0, 0, w, h);
      if (!cityImg.complete || !cityImg.naturalWidth) return;
      const m = cityMetrics();
      const dusk = smoothstep(0.34, 0.62, b.phase) * (1 - b.night);
      const ecl = smoothstep(0.62, 0.82, b.phase) * (1 - b.night);

      cityCtx.save();
      cityCtx.globalAlpha = b.night > 0.35 ? 0.98 : (0.70 + dusk * 0.22 + ecl * 0.08);
      cityCtx.drawImage(cityImg, 0, m.top, w, m.cityH);
      cityCtx.globalCompositeOperation = 'source-in';
      if (b.night > 0.4) cityCtx.fillStyle = '#06080d';
      else if (ecl > 0.35) cityCtx.fillStyle = 'rgba(18, 10, 8, 0.96)';
      else if (dusk > 0.4) cityCtx.fillStyle = 'rgba(62, 36, 18, 0.94)';
      else cityCtx.fillStyle = 'rgba(108, 122, 134, 0.92)';
      cityCtx.fillRect(0, 0, w, h);
      cityCtx.restore();

      const lights = Math.max(b.night, smoothstep(0.78, 0.92, b.phase) * 0.55);
      if (lights > 0.05) {
        if (!lightsReady) buildLights();
        cityCtx.save();
        cityCtx.globalAlpha = lights;
        cityCtx.drawImage(lightLayer, 0, 0, w, h);
        cityCtx.restore();
      }

      if (b.night < 0.7 && ecl < 0.8) {
        const haze = cityCtx.createLinearGradient(0, m.top, 0, m.horizon + 1);
        const a = 0.16 * (1 - b.night) * (1 - dusk * 0.45) * (1 - ecl);
        haze.addColorStop(0, 'rgba(236, 240, 242, 0)');
        haze.addColorStop(1, 'rgba(226, 230, 228,' + a + ')');
        cityCtx.fillStyle = haze;
        cityCtx.fillRect(0, m.top - 2, w, m.cityH + 4);
      }
    }

    function drawCity(b, time) {
      paintCityLayer(b);
      const w = cssW;
      const h = cssH;
      const m = cityMetrics();
      fx.drawImage(cityLayer, 0, 0, w, h);

      fx.save();
      fx.beginPath();
      fx.rect(0, m.horizon, w, h - m.horizon);
      fx.clip();
      fx.globalAlpha = 0.14 + b.night * 0.22 + smoothstep(0.6, 0.85, b.phase) * 0.08;
      const slices = 22;
      const reflH = Math.min(h - m.horizon, m.cityH * 1.15);
      for (let i = 0; i < slices; i += 1) {
        const y = m.horizon + (i / slices) * reflH;
        const sh = reflH / slices + 1;
        const wobble = Math.sin(time * 1.15 + i * 0.55) * (0.35 + i * 0.07) * Math.max(motionScale(), 0.15);
        fx.save();
        fx.beginPath();
        fx.rect(0, y, w, sh);
        fx.clip();
        fx.translate(wobble, m.horizon);
        fx.scale(1, -1);
        fx.drawImage(cityLayer, 0, -m.horizon, w, h);
        fx.restore();
      }
      fx.restore();

      if (shoot) {
        const age = (time - shoot.t0) / 0.72;
        if (age >= 0 && age <= 1) {
          const x = lerp(shoot.x0, shoot.x1, age) * w;
          const y = lerp(shoot.y0, shoot.y1, age) * h;
          const grd = fx.createLinearGradient(x, y, x - shoot.dx, y - shoot.dy);
          grd.addColorStop(0, 'rgba(255,255,255,' + (0.95 * (1 - age)) + ')');
          grd.addColorStop(1, 'rgba(190,210,255,0)');
          fx.strokeStyle = grd;
          fx.lineWidth = 1.35;
          fx.beginPath();
          fx.moveTo(x, y);
          fx.lineTo(x - shoot.dx, y - shoot.dy);
          fx.stroke();
        } else if (age > 1) shoot = null;
      }

      if (hold) {
        const ink = (b.night > 0.4 || b.phase > 0.72) ? '255,255,255' : '22,26,32';
        fx.strokeStyle = 'rgba(' + ink + ',0.88)';
        fx.lineWidth = 1.35;
        fx.beginPath();
        fx.arc(ptrX * w, (1 - ptrY) * h, Math.max(16, h * 0.038), 0, Math.PI * 2);
        fx.stroke();
      }
    }

    function render(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!dragging) {
        const speed = reduce() ? 1 : 1 - Math.pow(0.045, dt);
        night += (nightTarget - night) * speed;
        if (Math.abs(night - nightTarget) < 0.002) night = nightTarget;
        const restX = nightTarget > 0.5 ? MOON_X : DAY_X;
        const restY = nightTarget > 0.5 ? 0.575 : DAY_Y;
        sunX += (restX - sunX) * speed;
        sunY += (restY - sunY) * speed;
        moonX += (MOON_X - moonX) * speed;
        moonY += ((nightTarget > 0.5 ? 0.575 : sunY) - moonY) * speed;
        if (Math.abs(sunX - restX) < 0.001) sunX = restX;
        if (Math.abs(sunY - restY) < 0.001) sunY = restY;
      } else if (dragFromNight) {
        const p = phaseFromSun();
        night = smoothstep(0.46, 0.80, p);
        nightTarget = night;
        sunX = moonX;
        sunY = moonY;
      } else if (night < 0.2) {
        moonX = MOON_X;
        moonY = lerp(moonY, sunY, 1 - Math.pow(0.0008, dt));
      }
      const time = now / 1000;
      const b = scene();
      if (useGl && gl) {
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc.pos);
        gl.vertexAttribPointer(loc.pos, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(loc.res, glCanvas.width, glCanvas.height);
        gl.uniform1f(loc.time, time);
        gl.uniform1f(loc.phase, b.phase);
        gl.uniform1f(loc.night, b.night);
        gl.uniform2f(loc.sun, b.sunX, b.sunY);
        gl.uniform2f(loc.moon, b.moonX, b.moonY);
        gl.uniform1f(loc.sunA, b.sunA);
        gl.uniform1f(loc.moonDisk, b.moonDisk);
        gl.uniform1f(loc.moonLit, b.moonLit);
        gl.uniform1f(loc.corona, b.corona);
        gl.uniform1f(loc.cover, b.cover);
        gl.uniform1f(loc.motion, motionScale());
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else if (fx) {
        fx.fillStyle = b.night > 0.5 ? '#0b1220' : '#d5dde4';
        fx.fillRect(0, 0, cssW, cssH);
      }
      fx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fx.clearRect(0, 0, cssW, cssH);
      drawCity(b, time);
      if (night > 0.62 && !shotNight && motionScale() > 0) {
        shoot = { t0: time, x0: 0.58, y0: 0.14, x1: 0.34, y1: 0.26, dx: 86, dy: 28 };
        shotNight = true;
      }
      if (night < 0.3) shotNight = false;
      syncAria();
      maybePreview();
    }

    function maybePreview() {
      if (!dragging) return;
      const next = darkEnough() ? 'dark' : 'light';
      if (next !== previewTheme) {
        previewTheme = next;
        if (opts && opts.onPreview) opts.onPreview(next);
      }
    }

    function loop(now) {
      raf = 0;
      if (!active) return;
      render(now);
      raf = requestAnimationFrame(loop);
    }
    function start() {
      if (raf || !active) return;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
    function stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }
    function setActive(on) {
      active = !!on;
      if (active) { resize(); start(); }
      else stop();
    }

    function commitFromPhase() {
      const theme = darkEnough() ? 'dark' : 'light';
      previewTheme = theme;
      if (opts && opts.onCommit) opts.onCommit(theme);
    }

    function pointerPos(ev) {
      const rect = frame.getBoundingClientRect();
      return {
        x: (ev.clientX - rect.left) / rect.width,
        y: 1 - (ev.clientY - rect.top) / rect.height
      };
    }

    function onPointerDown(ev) {
      if (ev.button != null && ev.button !== 0) return;
      const body = bodyScreen();
      if (Math.hypot(ev.clientX - body.x, ev.clientY - body.y) > body.r) return;
      const p = pointerPos(ev);
      dragging = true;
      hold = true;
      ptrX = p.x;
      ptrY = p.y;
      dragFromNight = night > 0.45 || nightTarget > 0.5;
      if (dragFromNight) {
        sunX = moonX;
        sunY = moonY;
      }
      grabDX = p.x - (dragFromNight ? moonX : sunX);
      grabDY = p.y - (dragFromNight ? moonY : sunY);
      frame.classList.add('is-drag');
      frame.classList.add('is-hot');
      frame.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    }

    function onPointerMove(ev) {
      const p = pointerPos(ev);
      ptrX = p.x;
      ptrY = p.y;
      const body = bodyScreen();
      const hot = Math.hypot(ev.clientX - body.x, ev.clientY - body.y) <= body.r;
      frame.classList.toggle('is-hot', hot || dragging);
      if (!dragging) return;
      const nextX = clamp(p.x - grabDX, X_MIN, X_MAX);
      const nextY = clamp(p.y - grabDY, Y_MIN, Y_MAX);
      if (dragFromNight) {
        moonX = nextX;
        moonY = nextY;
        sunX = nextX;
        sunY = nextY;
      } else {
        sunX = nextX;
        sunY = nextY;
      }
    }

    function onPointerUp(ev) {
      if (!dragging) return;
      dragging = false;
      hold = false;
      frame.classList.remove('is-drag');
      try { frame.releasePointerCapture(ev.pointerId); } catch (err) { /* released */ }
      if (wantsNight()) {
        nightTarget = 1;
      } else {
        nightTarget = 0;
      }
      dragFromNight = false;
      commitFromPhase();
    }

    function onPointerLeave() {
      if (!dragging) frame.classList.remove('is-hot');
    }

    function onKey(ev) {
      let next = null;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = Math.min(X_MAX, sunX + 0.035);
      else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = Math.max(X_MIN, sunX - 0.035);
      else if (ev.key === 'Home') next = DAY_X;
      else if (ev.key === 'End') next = MOON_X;
      else if (ev.key === ' ' || ev.key === 'Enter') next = darkEnough() ? DAY_X : MOON_X;
      if (next == null) return;
      ev.preventDefault();
      if (next >= 0.72 * (MOON_X - DAY_X) + DAY_X) {
        sunX = MOON_X;
        sunY = 0.575;
        moonX = MOON_X;
        moonY = 0.575;
        nightTarget = 1;
        night = reduce() ? 1 : night;
      } else {
        sunX = next === DAY_X ? DAY_X : next;
        sunY = next === DAY_X ? DAY_Y : sunY;
        nightTarget = 0;
        if (reduce()) night = 0;
      }
      commitFromPhase();
    }

    frame.addEventListener('pointerdown', onPointerDown);
    frame.addEventListener('pointermove', onPointerMove);
    frame.addEventListener('pointerup', onPointerUp);
    frame.addEventListener('pointercancel', onPointerUp);
    frame.addEventListener('pointerleave', onPointerLeave);
    frame.addEventListener('keydown', onKey);
    window.addEventListener('resize', () => { if (active) resize(); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (active) resize(); }).observe(frame);
    cityImg.addEventListener('load', () => { lightsReady = false; if (active) render(performance.now()); });

    function sync(theme, animate) {
      const dark = theme === 'dark';
      previewTheme = dark ? 'dark' : 'light';
      if (dark) {
        moonX = MOON_X;
        moonY = 0.575;
        sunX = MOON_X;
        sunY = 0.575;
        nightTarget = 1;
        if (!animate || reduce()) night = 1;
      } else {
        sunX = DAY_X;
        sunY = DAY_Y;
        moonY = DAY_Y;
        nightTarget = 0;
        if (!animate || reduce()) night = 0;
      }
      syncAria();
    }

    resize();
    syncAria();
    return { setActive, sync, resize, isBusy: () => dragging };
  }

  global.YijianSkyTheme = { mount };
})(window);
