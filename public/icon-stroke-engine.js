/**
 * 驿简 Mail · SVG 描边动画引擎（主页与 showcase 共用）
 */
(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const TIMELINE = 1.15;
  const LOOP_PERIOD = 1.32;

  const CATALOG = [
    { id: 'mail', delays: [0, 0.42] },
    { id: 'inbox', delays: [0, 0.38] },
    { id: 'star', delays: [0], kind: 'star' },
    { id: 'send', delays: [0, 0.35] },
    { id: 'draft', delays: [0, 0.32, 0.58] },
    { id: 'archive', delays: [0, 0.36, 0.62] },
    { id: 'spam', delays: [0, 0.45, 0.62], dots: [2] },
    { id: 'trash', delays: [0, 0.28, 0.52, 0.68] },
    { id: 'tag', delays: [0, 0.48], dots: [1] },
    { id: 'plus', delays: [0, 0.22], splitPath: true },
    { id: 'search', delays: [0, 0.44] },
    { id: 'refresh', delays: [0, 0.55], kind: 'refresh' },
    { id: 'panel', delays: [0, 0.4] },
    { id: 'chevron-left', delays: [0], kind: 'chevron-left', nudge: [-3, 0] },
    { id: 'chevron-down', delays: [0], kind: 'chevron-down', nudge: [0, 3] },
    { id: 'chevron-right', delays: [0], kind: 'chevron-right', nudge: [3, 0] },
    { id: 'more', delays: [0, 0.12, 0.24], dots: [0, 1, 2] },
    { id: 'reply', delays: [0, 0.4] },
    { id: 'forward', delays: [0, 0.42] },
    { id: 'paperclip', delays: [0], slow: 1.35 },
    { id: 'bold', delays: [0, 0.38] },
    { id: 'italic', delays: [0, 0.25, 0.45], splitPath: true },
    { id: 'link', delays: [0, 0.42] },
    { id: 'close', delays: [0, 0.28], splitPath: true },
    { id: 'check', delays: [0] },
    { id: 'settings', delays: [0, 0.35] },
    { id: 'sun', delays: [0, 0.22] },
    { id: 'moon', delays: [0], slow: 1.2 },
    { id: 'download', delays: [0, 0.32, 0.55] },
    { id: 'sliders', delays: [0, 0.18, 0.42, 0.58] },
    { id: 'alert', delays: [0, 0.45, 0.62], dots: [2] },
    { id: 'clock', delays: [0, 0.4] },
    { id: 'shield', delays: [0, 0.48] },
    { id: 'users', delays: [0, 0.35, 0.55] },
    { id: 'file', delays: [0, 0.4] },
    { id: 'arrow-left', delays: [0, 0.32] },
    { id: 'check-circle', delays: [0, 0.42] },
    { id: 'filter', delays: [0.1, 0.22, 0.34], splitPath: true },
    { id: 'menu', delays: [0, 0.12, 0.24], splitPath: true },
  ];

  const CFG = Object.fromEntries(CATALOG.map((c) => [c.id, c]));

  const EMPTY_ART_CFG = {
    id: 'empty-art',
    delays: [0, 0.22, 0.44],
    dots: [2],
  };

  function cfgFor(id) {
    return CFG[id] || { id, delays: [0] };
  }

  function reducedMotion() {
    return global.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function splitMultiSubpaths(svg) {
    [...svg.querySelectorAll('path')].forEach((path) => {
      const d = path.getAttribute('d') || '';
      const chunks = d.match(/[Mm][^Mm]*/g);
      if (!chunks || chunks.length <= 1) return;
      const frag = document.createDocumentFragment();
      chunks.forEach((chunk) => {
        const seg = document.createElementNS(SVG_NS, 'path');
        [...path.attributes].forEach((attr) => {
          if (attr.name !== 'd') seg.setAttribute(attr.name, attr.value);
        });
        seg.setAttribute('d', chunk);
        frag.appendChild(seg);
      });
      path.replaceWith(frag);
    });
  }

  function iconIdFromSvg(svg) {
    if (svg.dataset.strokeIcon) return svg.dataset.strokeIcon;
    const use = svg.querySelector('use');
    if (!use) return null;
    const href = use.getAttribute('href') || use.getAttribute('xlink:href') || '';
    const m = href.match(/#i-(.+)/);
    return m ? m[1] : null;
  }

  function upgradeSvg(svg) {
    if (!svg || svg.dataset.strokeMounted === '1') return svg;
    const id = iconIdFromSvg(svg);
    if (!id) return svg;
    const sym = document.getElementById('i-' + id);
    if (!sym) return svg;
    const cls = svg.getAttribute('class') || '';
    svg.innerHTML = sym.innerHTML;
    svg.setAttribute('viewBox', '0 0 24 24');
    if (cls) svg.setAttribute('class', cls);
    splitMultiSubpaths(svg);
    svg.dataset.strokeIcon = id;
    svg.dataset.strokeMounted = '1';
    svg.classList.add('ic-stroke');
    return svg;
  }

  function smoothstep(t) {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  }

  function stopTimeline(svg) {
    if (svg._anim) {
      cancelAnimationFrame(svg._anim.raf);
      svg._anim = null;
    }
  }

  function unwrapPivots(svg) {
    svg.querySelectorAll('g.loop-pivot').forEach((g) => {
      const parent = g.parentNode;
      while (g.firstChild) parent.insertBefore(g.firstChild, g);
      g.remove();
    });
  }

  function haltDrawing(svg) {
    stopTimeline(svg);
    unwrapPivots(svg);
    svg.style.animation = 'none';
    svg.style.transform = 'none';
    svg.querySelectorAll('path, rect, circle').forEach((el) => {
      el.style.animation = 'none';
      el.style.transition = 'none';
      el.style.transform = 'none';
      el.style.transformOrigin = '';
    });
  }

  function settleDashFor(el) {
    if (el.classList.contains('art-dash')) return '4 5';
    return null;
  }

  function commitComplete(slots) {
    slots.forEach((slot) => {
      const el = slot.el;
      el.style.animation = 'none';
      el.style.transition = 'none';
      el.style.opacity = '1';
      el.style.transform = 'none';
      const dashed = settleDashFor(el);
      if (dashed && !slot.dot) {
        el.style.strokeDasharray = dashed;
        el.style.strokeDashoffset = '0';
        return;
      }
      el.style.strokeDasharray = 'none';
      el.style.strokeDashoffset = '0';
    });
  }

  function measureLen(el) {
    if (typeof el.getTotalLength === 'function') {
      try {
        const n = el.getTotalLength();
        if (n > 0.2) return n;
      } catch { /* rect/circle fallback */ }
    }
    if (el.tagName === 'circle') return 2 * Math.PI * Number(el.getAttribute('r') || 4);
    if (el.tagName === 'rect') {
      const w = Number(el.getAttribute('width') || 0);
      const h = Number(el.getAttribute('height') || 0);
      return 2 * (w + h);
    }
    return 8;
  }

  function primeDraw(slot) {
    const el = slot.el;
    el.style.animation = 'none';
    el.style.transition = 'none';
    el.style.transform = 'none';
    el.removeAttribute('pathLength');
    if (slot.dot) {
      el.style.strokeDasharray = 'none';
      el.style.strokeDashoffset = '0';
      el.style.opacity = '0';
      el.style.transformBox = 'fill-box';
      el.style.transformOrigin = 'center';
      slot.len = 1;
      return;
    }
    slot.len = measureLen(el);
    const span = slot.len + 1.5;
    el.style.strokeDasharray = String(span);
    el.style.strokeDashoffset = String(span);
    el.style.opacity = '1';
  }

  function paintProgress(slot, p) {
    const el = slot.el;
    if (slot.dot) {
      el.style.opacity = String(p);
      el.style.transform = `scale(${0.72 + 0.28 * p})`;
      return;
    }
    const span = slot.len + 1.5;
    el.style.strokeDasharray = String(span);
    el.style.strokeDashoffset = String(span * (1 - p));
    el.style.opacity = '1';
  }

  function runStrokeTimeline(svg, cfg) {
    haltDrawing(svg);
    svg.dataset.strokeMode = 'once';
    const shapes = [...svg.querySelectorAll('path, rect, circle')];
    const slots = shapes.map((el, i) => ({
      el,
      dot: !!(cfg.dots && cfg.dots.includes(i)),
    }));
    if (!slots.length) return;

    const slow = cfg.slow || 1;
    slots.forEach(primeDraw);
    const weights = slots.map((slot) => Math.max(slot.dot ? 6 : slot.len, 4));
    const weightSum = weights.reduce((sum, n) => sum + n, 0);
    const drawMs = Math.min(3200, Math.max(1500, 1100 + slots.length * 90)) * slow;
    let cursor = 0;
    slots.forEach((slot, i) => {
      slot.start = cursor;
      slot.dur = drawMs * (weights[i] / weightSum);
      cursor += slot.dur;
    });
    const state = { raf: 0 };
    svg._anim = state;
    const t0 = performance.now();

    function drawAt(local) {
      slots.forEach((slot) => {
        paintProgress(slot, smoothstep((local - slot.start) / slot.dur));
      });
    }

    function finishOnce() {
      if (svg._anim !== state) return;
      svg._anim = null;
      commitComplete(slots);
      svg.dataset.strokeMode = 'idle';
    }

    function frame(now) {
      if (svg._anim !== state) return;
      const elapsed = now - t0;
      if (elapsed >= drawMs) {
        finishOnce();
        return;
      }
      drawAt(elapsed);
      state.raf = requestAnimationFrame(frame);
    }

    state.raf = requestAnimationFrame(frame);
  }

  function loopDelay(cfg, index, period) {
    const delays = cfg.delays || [0];
    const frac = delays[index] ?? delays[delays.length - 1] ?? index * 0.1;
    return frac * 0.32 * period;
  }

  function applyLoopAccent(svg, cfg, period) {
    svg.style.animation = 'none';
    svg.style.transform = 'none';
    if (cfg.kind === 'refresh') {
      svg.style.transformOrigin = '50% 50%';
      svg.style.animation = `ic-loop-spin ${period * 2.4}s linear infinite`;
    } else if (cfg.kind === 'star') {
      svg.style.transformOrigin = '50% 50%';
      svg.style.animation = `ic-star-pop ${period * 1.25}s ease-in-out infinite`;
    } else if (cfg.kind && cfg.kind.startsWith('chevron') && cfg.nudge) {
      const [x, y] = cfg.nudge;
      svg.style.setProperty('--nudge-x', `${x}px`);
      svg.style.setProperty('--nudge-y', `${y}px`);
      svg.style.transformOrigin = '50% 55%';
      svg.style.animation = `ic-chevron-nudge ${period * 1.1}s ease-in-out infinite`;
    }
  }

  function settle(svg, id) {
    const cfg = cfgFor(id || svg.dataset.strokeIcon);
    const slots = [...svg.querySelectorAll('path, rect, circle')].map((el, i) => ({
      el,
      dot: !!(cfg.dots && cfg.dots.includes(i)),
    }));
    haltDrawing(svg);
    commitComplete(slots);
    svg.style.animation = 'none';
    svg.style.transform = 'none';
    svg.dataset.strokeMode = 'idle';
  }

  function loop(svg, id) {
    if (reducedMotion()) return;
    const cfg = cfgFor(id || svg.dataset.strokeIcon);
    const slots = [...svg.querySelectorAll('path, rect, circle')].map((el, i) => ({
      el,
      dot: !!(cfg.dots && cfg.dots.includes(i)),
    }));
    haltDrawing(svg);
    svg.dataset.strokeMode = 'loop';
    const slow = cfg.slow || 1;
    const period = LOOP_PERIOD * slow;
    slots.forEach((slot, i) => {
      const el = slot.el;
      el.style.transition = 'none';
      el.style.transform = 'none';
      if (slot.dot) {
        el.style.strokeDasharray = 'none';
        el.style.strokeDashoffset = '0';
        el.style.opacity = '1';
        el.style.transformBox = 'fill-box';
        el.style.transformOrigin = 'center';
        el.style.animation = `ic-dot-pulse 1.1s ease-in-out ${loopDelay(cfg, i, period)}s infinite`;
        return;
      }
      const len = measureLen(el);
      el.style.setProperty('--len', String(len + 1));
      el.style.strokeDasharray = String(len + 1);
      el.style.strokeDashoffset = String(len + 1);
      el.style.opacity = '1';
      el.style.animation =
        `ic-loop-stroke-short ${period}s ease-in-out ${loopDelay(cfg, i, period)}s infinite`;
    });
    applyLoopAccent(svg, cfg, period);
  }

  function once(svg, id) {
    upgradeSvg(svg);
    const cfg = cfgFor(id || svg.dataset.strokeIcon);
    if (reducedMotion()) {
      settle(svg, cfg.id);
      return;
    }
    runStrokeTimeline(svg, cfg);
  }

  function onceEmpty(svg) {
    if (!svg || reducedMotion() || svg.dataset.emptyStrokeDone === '1') return;
    svg.dataset.emptyStrokeDone = '1';
    haltDrawing(svg);
    svg.classList.add('ic-stroke');
    svg.dataset.strokeMounted = '1';
    runStrokeTimeline(svg, EMPTY_ART_CFG);
  }

  global.IconStroke = {
    CFG,
    upgradeSvg,
    once,
    loop,
    settle,
    onceEmpty,
    splitMultiSubpaths,
  };
})(typeof window !== 'undefined' ? window : globalThis);