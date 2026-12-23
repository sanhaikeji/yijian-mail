/* 设置 · 外观：可拖拽的日夜天象，驱动浅色 / 深色主题 */
(function (global) {
  'use strict';

  const VERT = 'attribute vec2 a_pos;void main(){gl_Position=vec4(a_pos,0.0,1.0);}';

  const FRAG = [
    'precision highp float;',
    'uniform vec2 u_res;',
    'uniform float u_time;',
    'uniform float u_t;',
    'uniform vec2 u_body;',
    'uniform float u_motion;',
    'float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}',
    'float noise(vec2 p){',
    '  vec2 i=floor(p);vec2 f=fract(p);',
    '  float a=hash(i);float b=hash(i+vec2(1.0,0.0));',
    '  float c=hash(i+vec2(0.0,1.0));float d=hash(i+vec2(1.0,1.0));',
    '  vec2 u=f*f*(3.0-2.0*f);',
    '  return mix(mix(a,b,u.x),mix(c,d,u.x),u.y);',
    '}',
    'float fbm(vec2 p){',
    '  float v=0.0;float a=0.5;',
    '  for(int i=0;i<5;i++){v+=a*noise(p);p=p*2.03+vec2(1.7,9.2);a*=0.5;}',
    '  return v;',
    '}',
    'vec3 skyAt(float h,float t){',
    '  h=clamp(h,0.0,1.0);',
    '  vec3 dayTop=vec3(0.38,0.58,0.80);',
    '  vec3 dayHor=vec3(0.86,0.91,0.95);',
    '  vec3 goldTop=vec3(0.42,0.18,0.16);',
    '  vec3 goldMid=vec3(0.92,0.48,0.18);',
    '  vec3 goldHor=vec3(0.99,0.78,0.38);',
    '  vec3 eclTop=vec3(0.02,0.015,0.03);',
    '  vec3 eclHor=vec3(0.48,0.12,0.06);',
    '  vec3 nightTop=vec3(0.012,0.016,0.04);',
    '  vec3 nightHor=vec3(0.04,0.05,0.09);',
    '  vec3 col;',
    '  if(t<0.36){',
    '    float k=smoothstep(0.08,0.36,t);',
    '    vec3 top=mix(dayTop,goldTop,k);',
    '    vec3 hor=mix(dayHor,goldHor,k);',
    '    col=mix(hor,top,pow(h,0.68));',
    '    col=mix(col,mix(goldHor,goldMid,h),k*0.35);',
    '  } else if(t<0.58){',
    '    float k=smoothstep(0.36,0.58,t);',
    '    vec3 top=mix(goldTop,eclTop,k);',
    '    vec3 hor=mix(goldHor,eclHor,k);',
    '    col=mix(hor,top,pow(h,0.55));',
    '    col+=vec3(0.55,0.12,0.04)*exp(-h*7.0)*(1.0-k*0.2);',
    '  } else {',
    '    float k=smoothstep(0.58,0.88,t);',
    '    vec3 top=mix(eclTop,nightTop,k);',
    '    vec3 hor=mix(eclHor,nightHor,k);',
    '    col=mix(hor,top,pow(h,0.62));',
    '  }',
    '  float haze=exp(-h*5.0)*(0.16+0.18*(1.0-smoothstep(0.4,0.75,t)));',
    '  col+=mix(vec3(1.0,0.94,0.82),vec3(0.7,0.25,0.12),smoothstep(0.4,0.6,t))*haze;',
    '  return col;',
    '}',
    'float waveH(vec2 p,float time,float persp){',
    '  float freq=mix(0.085,0.22,persp);',
    '  float w=0.0;',
    '  w+=sin(p.y*freq+sin(p.x*0.018+time*0.4)*1.6+time*1.3);',
    '  w+=sin(p.y*freq*1.7-p.x*0.012-time*1.05)*0.45;',
    '  w+=sin(p.x*0.03+p.y*freq*0.55+time*0.7)*0.22;',
    '  return w;',
    '}',
    'void main(){',
    '  vec2 frag=gl_FragCoord.xy;',
    '  vec2 uv=frag/u_res;',
    '  float horizon=0.42;',
    '  float t=clamp(u_t,0.0,1.0);',
    '  float time=u_time*max(u_motion,0.0);',
    '  vec2 bp=u_body*u_res;',
    '  float sunR=u_res.y*0.105;',
    '  float moonAmt=smoothstep(0.72,0.92,t);',
    '  float cover=smoothstep(0.30,0.50,t)*(1.0-smoothstep(0.66,0.84,t));',
    '  float eclipse=smoothstep(0.48,0.55,t)*(1.0-smoothstep(0.62,0.70,t));',
    '  vec3 col;',
    '  if(uv.y>=horizon){',
    '    float h=(uv.y-horizon)/(1.0-horizon);',
    '    col=skyAt(h,t);',
    '    float night=smoothstep(0.55,0.80,t);',
    '    if(night>0.01){',
    '      vec2 cell=floor(frag*0.11);',
    '      float n=hash(cell);',
    '      vec2 local=fract(frag*0.11)-0.5;',
    '      float star=(1.0-smoothstep(0.0,0.08,length(local)))*step(0.968,n);',
    '      float tw=0.6+0.4*sin(time*2.2+n*30.0);',
    '      col+=vec3(0.86,0.91,1.0)*star*tw*night;',
    '      float n2=hash(cell+19.0);',
      '      col+=vec3(0.75,0.82,1.0)*(1.0-smoothstep(0.0,0.05,length(fract(frag*0.19)-0.5)))*step(0.988,n2)*night;',
    '      float band=exp(-pow((h-0.55-uv.x*0.10)*4.8,2.0));',
    '      col+=vec3(0.16,0.18,0.30)*band*fbm(uv*vec2(4.0,7.0))*night;',
    '    }',
    '    vec2 d=frag-bp;',
    '    float dist=length(d);',
    '    vec3 sunCol=mix(vec3(1.0,0.99,0.95),vec3(1.0,0.84,0.48),smoothstep(0.18,0.42,t));',
    '    float bloom=exp(-dist/(sunR*1.55));',
    '    float glow=exp(-dist/(sunR*3.4));',
    '    col+=sunCol*glow*(0.38+0.22*(1.0-t))*(1.0-moonAmt*0.75);',
    '    col+=sunCol*bloom*(0.85-moonAmt*0.7);',
    '    float disk=1.0-smoothstep(sunR*0.72,sunR*1.02,dist);',
    '    col=mix(col,vec3(1.0),disk*(1.0-moonAmt)*0.92);',
    '    col=mix(col,sunCol,disk*(1.0-moonAmt)*0.35);',
    '    vec2 coverOff=vec2(mix(-sunR*1.45, sunR*1.25, smoothstep(0.30,0.84,t)), sunR*0.02);',
    '    float coverDist=length(frag-(bp+coverOff));',
    '    float coverMask=1.0-smoothstep(sunR*0.94,sunR*1.03,coverDist);',
    '    col=mix(col,vec3(0.012,0.012,0.016),coverMask*cover*(1.0-moonAmt));',
    '    float rim=exp(-abs(dist-sunR*1.01)*48.0)*eclipse;',
    '    float ang=atan(d.y,d.x);',
    '    float rays=pow(abs(sin(ang*14.0)),22.0);',
    '    float rayFall=exp(-max(dist-sunR,0.0)/(sunR*1.8))*(1.0-smoothstep(sunR*2.6,sunR*4.2,dist));',
    '    float outside=smoothstep(sunR*0.98,sunR*1.10,dist);',
    '    col+=vec3(1.0,0.98,0.94)*rim*1.35;',
    '    col+=vec3(0.95,0.96,1.0)*rays*rayFall*outside*eclipse*0.34;',
    '    col=mix(col,vec3(0.01,0.01,0.014),coverMask*eclipse);',
    '    float diamond=exp(-length(d-vec2(-sunR*0.98,sunR*0.04))*42.0)*eclipse;',
    '    col+=vec3(1.0)*diamond*1.8;',
    '    col+=vec3(1.0,0.32,0.18)*exp(-length(d-vec2(sunR*0.12,-sunR*0.98))*36.0)*eclipse*0.9;',
    '    float moonR=sunR*0.98;',
    '    float moonDisk=1.0-smoothstep(moonR*0.90,moonR*1.02,dist);',
    '    float bite=1.0-smoothstep(moonR*0.90,moonR*1.04,length(frag-(bp+vec2(moonR*0.50,-moonR*0.02))));',
    '    float crescent=moonDisk*(1.0-bite);',
    '    float crater=fbm((frag-bp)*0.22);',
    '    vec3 moonCol=mix(vec3(0.72,0.80,0.90),vec3(0.96,0.97,0.99),crater);',
    '    col=mix(col,moonCol,crescent*moonAmt);',
    '    col+=vec3(0.55,0.70,1.0)*exp(-dist/(moonR*2.4))*moonAmt*0.5;',
    '  } else {',
    '    float depth=(horizon-uv.y)/horizon;',
    '    float persp=pow(clamp(depth,0.0,1.0),0.65);',
    '    float wh=waveH(frag,time,persp);',
    '    float hx=waveH(frag+vec2(1.6,0.0),time,persp)-wh;',
    '    float hy=waveH(frag+vec2(0.0,1.6),time,persp)-wh;',
    '    float wx=frag.x+hx*(2.0+persp*7.0);',
    '    float mirrorY=horizon*u_res.y+(horizon*u_res.y-frag.y);',
    '    float skyH=clamp((mirrorY/u_res.y-horizon)/(1.0-horizon)+hy*0.01,0.0,1.0);',
    '    vec3 refl=skyAt(skyH,t);',
    '    vec3 deep=mix(vec3(0.22,0.34,0.42),vec3(0.015,0.02,0.035),smoothstep(0.35,0.85,t));',
    '    vec3 lit=mix(vec3(0.62,0.74,0.82),vec3(0.06,0.07,0.10),smoothstep(0.30,0.80,t));',
    '    col=mix(lit,deep,persp*0.85);',
    '    col=mix(col,refl,0.38+0.22*(1.0-persp));',
    '    float ridge=smoothstep(-0.2,0.9,wh);',
    '    col*=0.94+ridge*0.10;',
    '    float streak=exp(-abs(wx-bp.x)/(7.0+persp*26.0));',
    '    float chop=0.55+0.45*pow(max(0.0,sin(frag.y*0.28+wh*2.0+time*2.2)),4.0);',
    '    vec3 spec=mix(vec3(1.0,0.95,0.78),vec3(0.78,0.86,1.0),moonAmt);',
    '    float fade=exp(-depth*1.6);',
    '    col+=spec*streak*chop*fade*(0.55+0.35*(1.0-moonAmt));',
    '    vec2 rbp=vec2(bp.x, horizon*u_res.y-(bp.y-horizon*u_res.y));',
    '    col+=spec*exp(-length(vec2(wx,frag.y)-rbp)/(sunR*1.8))*0.22*fade;',
    '    col=mix(col,skyAt(0.0,t),smoothstep(0.0,0.035,depth)*0.0);',
    '    float horizonGlow=exp(-depth*18.0);',
    '    col=mix(col,skyAt(0.02,t),horizonGlow*0.55);',
    '  }',
    '  float vig=smoothstep(1.28,0.42,length(uv-vec2(0.52,0.50)));',
    '  col*=mix(0.82,1.0,vig);',
    '  col+=(hash(frag+time)-0.5)*0.028;',
    '  gl_FragColor=vec4(clamp(col,0.0,1.0),1.0);',
    '}'
  ].join('\n');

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

  const CITY = [
    [0.46, 0.018, 0.028], [0.482, 0.014, 0.04], [0.50, 0.02, 0.034],
    [0.524, 0.016, 0.052], [0.544, 0.012, 0.03], [0.56, 0.022, 0.062],
    [0.586, 0.015, 0.044], [0.605, 0.018, 0.078], [0.628, 0.014, 0.05],
    [0.646, 0.02, 0.09], [0.67, 0.016, 0.058], [0.69, 0.012, 0.11],
    [0.706, 0.01, 0.07], [0.72, 0.018, 0.048], [0.742, 0.014, 0.036],
    [0.76, 0.02, 0.028], [0.784, 0.016, 0.022], [0.804, 0.024, 0.018]
  ];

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
      gl = glCanvas.getContext('webgl', { alpha: false, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
      if (gl) {
        const vs = compile(gl, gl.VERTEX_SHADER, VERT);
        const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
        prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
        buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        loc.pos = gl.getAttribLocation(prog, 'a_pos');
        loc.res = gl.getUniformLocation(prog, 'u_res');
        loc.time = gl.getUniformLocation(prog, 'u_time');
        loc.t = gl.getUniformLocation(prog, 'u_t');
        loc.body = gl.getUniformLocation(prog, 'u_body');
        loc.motion = gl.getUniformLocation(prog, 'u_motion');
        useGl = true;
      }
    } catch (err) {
      useGl = false;
      gl = null;
    }

    const fx = fxCanvas.getContext('2d');
    const fallback = useGl ? null : glCanvas.getContext('2d');

    let t = (opts && opts.getTheme && opts.getTheme() === 'dark') ? 1 : 0;
    let target = t;
    let dragging = false;
    let active = false;
    let raf = 0;
    let last = performance.now();
    let shoot = null;
    let lastNightCross = t > 0.72;
    let previewTheme = t >= 0.5 ? 'dark' : 'light';
    let cssW = 1;
    let cssH = 1;
    let dpr = 1;

    function bodyUv(tt) {
      return {
        x: lerp(0.20, 0.74, tt),
        y: lerp(0.74, 0.62, smoothstep(0, 1, tt))
      };
    }

    function captionFor(tt) {
      if (tt < 0.28) return '白昼';
      if (tt < 0.46) return '黄昏';
      if (tt < 0.66) return '日食';
      return '夜晚';
    }

    function syncAria() {
      const pct = Math.round(t * 100);
      frame.setAttribute('aria-valuenow', String(pct));
      frame.setAttribute('aria-valuetext', captionFor(t) + (t >= 0.5 ? ' · 深色' : ' · 浅色'));
      if (caption) caption.textContent = captionFor(t);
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
    }

    function drawCity(ctx, w, h, tt, time) {
      const horizon = h * 0.58;
      const night = smoothstep(0.48, 0.72, tt);
      const haze = 1 - night * 0.35;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, horizon + 1);
      ctx.clip();
      CITY.forEach((b, i) => {
        const x = b[0] * w;
        const bw = b[1] * w;
        const bh = b[2] * h;
        const y = horizon - bh;
        ctx.fillStyle = night > 0.5
          ? 'rgba(8,10,16,' + (0.82 + haze * 0.1) + ')'
          : 'rgba(92,108,122,' + (0.38 + (1 - tt) * 0.18) + ')';
        ctx.fillRect(x, y, bw, bh + 2);
        if (night > 0.05) {
          ctx.fillStyle = 'rgba(255,206,120,' + (0.15 + night * 0.7) + ')';
          const cols = Math.max(1, Math.floor(bw / 4));
          const rows = Math.max(1, Math.floor(bh / 5));
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              const seed = Math.sin(i * 12.3 + r * 3.1 + c * 7.7) * 43758.5;
              if ((seed - Math.floor(seed)) > 0.55) {
                ctx.fillRect(x + 1.4 + c * 4, y + 2 + r * 5, 1.4, 1.8);
              }
            }
          }
        }
      });
      const tx = 0.698 * w;
      ctx.fillStyle = night > 0.5 ? 'rgba(10,12,18,0.92)' : 'rgba(88,104,118,0.5)';
      ctx.fillRect(tx, horizon - h * 0.20, 2.2, h * 0.20);
      ctx.beginPath();
      ctx.moveTo(tx - 3.2, horizon - h * 0.145);
      ctx.lineTo(tx + 5.4, horizon - h * 0.145);
      ctx.lineTo(tx + 1.1, horizon - h * 0.20);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(tx + 0.6, horizon - h * 0.225, 1.1, h * 0.03);
      if (night > 0.2) {
        ctx.fillStyle = 'rgba(255,220,140,' + night + ')';
        ctx.fillRect(tx + 0.4, horizon - h * 0.148, 1.6, 1.6);
      }
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.22 + night * 0.12;
      ctx.translate(0, horizon * 2);
      ctx.scale(1, -1);
      ctx.beginPath();
      ctx.rect(0, horizon - 2, w, h * 0.22);
      ctx.clip();
      CITY.forEach((b) => {
        const x = b[0] * w;
        const bw = b[1] * w;
        const bh = b[2] * h * 0.72;
        ctx.fillStyle = night > 0.5 ? 'rgba(20,24,36,0.7)' : 'rgba(90,110,124,0.35)';
        ctx.fillRect(x, horizon - bh, bw, bh);
      });
      ctx.restore();

      if (shoot) {
        const age = (time - shoot.t0) / 0.55;
        if (age >= 0 && age <= 1) {
          const x = lerp(shoot.x0, shoot.x1, age) * w;
          const y = lerp(shoot.y0, shoot.y1, age) * h;
          const grd = ctx.createLinearGradient(x, y, x - 46, y - 18);
          grd.addColorStop(0, 'rgba(255,255,255,' + (1 - age) + ')');
          grd.addColorStop(1, 'rgba(180,200,255,0)');
          ctx.strokeStyle = grd;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - 46, y - 18);
          ctx.stroke();
        } else if (age > 1) {
          shoot = null;
        }
      }
    }

    function drawFallback(tt, time) {
      if (!fallback) return;
      const w = glCanvas.width;
      const h = glCanvas.height;
      const g = fallback.createLinearGradient(0, 0, 0, h);
      if (tt < 0.4) {
        g.addColorStop(0, '#6f97bb');
        g.addColorStop(0.55, '#e7eef4');
        g.addColorStop(1, '#8aa0ae');
      } else if (tt < 0.62) {
        g.addColorStop(0, '#2a1a18');
        g.addColorStop(0.5, '#e08a32');
        g.addColorStop(1, '#3a2418');
      } else {
        g.addColorStop(0, '#070814');
        g.addColorStop(0.55, '#12182a');
        g.addColorStop(1, '#05060a');
      }
      fallback.setTransform(1, 0, 0, 1, 0, 0);
      fallback.fillStyle = g;
      fallback.fillRect(0, 0, w, h);
      const body = bodyUv(tt);
      const bx = body.x * w;
      const by = (1 - body.y) * h;
      const r = h * 0.08;
      fallback.beginPath();
      fallback.fillStyle = tt > 0.78 ? '#e8eef8' : '#fff8e8';
      fallback.arc(bx, by, r, 0, Math.PI * 2);
      fallback.fill();
      if (tt > 0.45 && tt < 0.7) {
        fallback.fillStyle = '#07070a';
        fallback.beginPath();
        fallback.arc(bx, by, r * 0.98, 0, Math.PI * 2);
        fallback.fill();
        fallback.strokeStyle = 'rgba(255,255,255,0.85)';
        fallback.lineWidth = 3;
        fallback.beginPath();
        fallback.arc(bx, by, r * 1.05, 0, Math.PI * 2);
        fallback.stroke();
      }
    }

    function render(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const motion = motionScale();
      if (!dragging) {
        const speed = reduce() ? 1 : 1 - Math.pow(0.0008, dt);
        t = lerp(t, target, speed);
        if (Math.abs(t - target) < 0.001) t = target;
      }
      const time = now / 1000;
      const body = bodyUv(t);
      if (useGl && gl) {
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc.pos);
        gl.vertexAttribPointer(loc.pos, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(loc.res, glCanvas.width, glCanvas.height);
        gl.uniform1f(loc.time, time);
        gl.uniform1f(loc.t, t);
        gl.uniform2f(loc.body, body.x, body.y);
        gl.uniform1f(loc.motion, motion);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        drawFallback(t, time);
      }
      fx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fx.clearRect(0, 0, cssW, cssH);
      drawCity(fx, cssW, cssH, t, time);
      if (t > 0.72 && !lastNightCross && motion > 0) {
        shoot = { t0: time, x0: 0.62, y0: 0.18, x1: 0.78, y1: 0.30 };
        lastNightCross = true;
      }
      if (t < 0.6) lastNightCross = false;
      syncAria();
      maybePreview();
    }

    function maybePreview() {
      if (!dragging) return;
      const next = t >= 0.5 ? 'dark' : 'light';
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
      if (active) {
        resize();
        start();
      } else {
        stop();
      }
    }

    function commitFromT() {
      target = t >= 0.5 ? 1 : 0;
      const theme = target >= 0.5 ? 'dark' : 'light';
      previewTheme = theme;
      if (opts && opts.onCommit) opts.onCommit(theme);
    }

    function pointerT(ev) {
      const rect = frame.getBoundingClientRect();
      const x = clamp((ev.clientX - rect.left) / rect.width, 0.12, 0.88);
      return clamp((x - 0.20) / (0.74 - 0.20), 0, 1);
    }

    function onPointerDown(ev) {
      if (ev.button != null && ev.button !== 0) return;
      dragging = true;
      frame.classList.add('is-drag');
      frame.setPointerCapture(ev.pointerId);
      t = pointerT(ev);
      target = t;
      maybePreview();
      ev.preventDefault();
    }

    function onPointerMove(ev) {
      const rect = frame.getBoundingClientRect();
      const body = bodyUv(t);
      const bx = rect.left + body.x * rect.width;
      const by = rect.top + (1 - body.y) * rect.height;
      const hot = Math.hypot(ev.clientX - bx, ev.clientY - by) < Math.max(36, rect.height * 0.16);
      frame.classList.toggle('is-hot', hot || dragging);
      if (!dragging) return;
      t = pointerT(ev);
      target = t;
      maybePreview();
    }

    function onPointerUp(ev) {
      if (!dragging) return;
      dragging = false;
      frame.classList.remove('is-drag');
      try { frame.releasePointerCapture(ev.pointerId); } catch (err) { /* already released */ }
      commitFromT();
    }

    function onKey(ev) {
      let next = null;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') next = Math.min(1, target + 0.08);
      else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') next = Math.max(0, target - 0.08);
      else if (ev.key === 'Home') next = 0;
      else if (ev.key === 'End') next = 1;
      else if (ev.key === ' ' || ev.key === 'Enter') next = target >= 0.5 ? 0 : 1;
      if (next == null) return;
      ev.preventDefault();
      t = next;
      target = next >= 0.5 && (ev.key === ' ' || ev.key === 'Enter' || ev.key === 'Home' || ev.key === 'End')
        ? (next >= 0.5 ? 1 : 0)
        : next;
      if (ev.key === 'Home') target = 0;
      if (ev.key === 'End') target = 1;
      if (ev.key === ' ' || ev.key === 'Enter') target = next;
      commitFromT();
    }

    frame.addEventListener('pointerdown', onPointerDown);
    frame.addEventListener('pointermove', onPointerMove);
    frame.addEventListener('pointerup', onPointerUp);
    frame.addEventListener('pointercancel', onPointerUp);
    frame.addEventListener('keydown', onKey);
    window.addEventListener('resize', () => { if (active) resize(); });
    if (window.ResizeObserver) {
      new ResizeObserver(() => { if (active) resize(); }).observe(frame);
    }

    function sync(theme, animate) {
      const next = theme === 'dark' ? 1 : 0;
      previewTheme = theme === 'dark' ? 'dark' : 'light';
      target = next;
      if (!animate || reduce()) t = next;
      syncAria();
    }

    resize();
    syncAria();

    function isBusy() { return dragging; }

    return { setActive, sync, resize, isBusy };
  }

  global.YijianSkyTheme = { mount };
})(window);
