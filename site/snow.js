// Snow in CSS pixels and seconds. No DOM access in the integrator.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UTGTSnow = factory();
})(typeof window === 'object' ? window : null, function () {
  'use strict';
  const maxDepth = 9;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ease = x => x * x * (3 - 2 * x);

  function budget(width, height, dpr, memory, cores, compact = false) {
    const mobile = width < 700 || (memory && memory <= 4) || (cores && cores <= 4);
    return {
      scale: Math.min(compact ? .78 : mobile ? 1 : Math.min(1.5, dpr || 1),
        Math.sqrt((compact ? 420000 : 1100000) / Math.max(1, width * height))),
      // Cadence for painting settled snow and other effects, not falling flakes.
      count: compact ? 16 : mobile ? 30 : 60, debris: compact ? 6 : mobile ? 10 : 24,
      frameMs: mobile || compact ? 1000 / 24 : 1000 / 30
    };
  }
  // Use slightly larger flakes on wide displays to keep coverage stable,
  // without scaling the number of draws with the entire area of a 4K monitor.
  function powderBudget(width, height, compact = false) {
    const area = Math.max(1, width * height);
    const size = Math.max(1, Math.sqrt(area / 950000));
    if (compact) return { area: .4 * area / (size * size), size: size * 1.29 };
    return { area: area / (size * size), size };
  }
  function stormBudget(width, height, compact) {
    const area = width * height;
    return compact
      ? { count: Math.round(Math.min(320, 52 + area / 2600)), radius: 1.62 }
      : { count: Math.round(Math.min(1800, 260 + area / 530)), radius: 1 };
  }
  // Only reduce detail if this viewport consistently misses
  // refreshes. Ignore a single layout hiccup, startup and background pauses.
  function scaleGuard() {
    let score = 0, samples = 0, late = 0;
    return seconds => {
      if (score === 6) return false;
      if (!seconds || seconds > .35) {
        score = samples = late = 0;
        return false;
      }
      score = clamp(score + (seconds > .08 ? 2 : seconds > .024 ? 1 : -1), 0, 6);
      // Regular stutter (e.g. losing every sixth frame while scrolling)
      // never builds up a streak of consecutive slow frames.
      if (seconds > .024) late++;
      if (++samples === 48) {
        if (late >= 8) score = 6;
        samples = late = 0;
      }
      return score === 6;
    };
  }
  // Reserve frames for input and scrolling only when reduced detail didn't help.
  // Integrate all elapsed time on the next paint, with 1 ms timestamp tolerance.
  function motionDue(last, now) {
    return !last || now - last >= 1000 / 30 - 1;
  }
  // Keep the expensive contact simulation bounded. Wind-borne powder is a
  // separate depth layer, drawn from reusable textures, in front of the cards.
  function snowfall(percent) {
    const t = clamp(percent / 100, 0, 1);
    const gust = ease(clamp((t - .55) / .45, 0, 1));
    return {
      amount: t ** .68, size: .93 + .48 * t + .34 * gust,
      speed: .85 + .38 * t + .8 * gust,
      wind: 5 * t + 85 * gust,
      powder: [t * .83, t * t * .94, t ** 4, t ** 9]
    };
  }
  function createField(width) {
    return new Float32Array(width ? clamp(Math.round(width / 2.4) + 1, 21, 257) : 49);
  }
  function maxHeight(field) {
    let peak = 0;
    for (const h of field) if (h > peak) peak = h;
    return peak;
  }
  function sample(field, u) {
    if (!field) return 0;
    const pos = clamp(u, 0, 1) * (field.length - 1), left = Math.floor(pos);
    return field[left] + (field[Math.min(left + 1, field.length - 1)] - field[left]) * (pos - left);
  }
  // The actual upper arc of the CSS border, with the same radius normalization as a pill.
  function arc(x, width, left, right) {
    const r = x < left ? left : x > width - right ? right : 0;
    if (!r) return 0;
    const dx = x < left ? left - x : x - width + right;
    return r - Math.sqrt(Math.max(0, r * r - dx * dx));
  }
  // Snow slips off the steep part of a corner. No material hangs outside the edge.
  function grip(x, edge) {
    const p = Math.min(x / Math.max(2, edge.left), (edge.width - x) / Math.max(2, edge.right));
    return ease(clamp((p - 0.26) / 0.72, 0, 1));
  }
  function top(x, edge) {
    return arc(x, edge.width, edge.left, edge.right) - sample(edge.field, x / edge.width) * grip(x, edge);
  }
  // Sweep the *bottom* of the flake. Walk short sections so a fast diagonal
  // trajectory cannot skip a narrow summit. Use the same profile when painting.
  function contact(x0, y0, x1, y1, edge) {
    if (y1 <= y0 || Math.max(x0, x1) < 0 || Math.min(x0, x1) > edge.width ||
        y1 < -maxDepth || y0 > Math.max(edge.left, edge.right)) return null;
    const dx = x1 - x0, dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.abs(dx) / 1.5));
    let last = x0 >= 0 && x0 <= edge.width ? y0 - top(x0, edge) : null;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, x = x0 + t * dx;
      if (x < 0 || x > edge.width) { last = null; continue; }
      const next = y0 + dy * t - top(x, edge);
      if (last !== null && last <= 0 && next >= 0 && next > last) {
        const f = (i - 1 - last / (next - last)) / steps;
        return { x: x0 + dx * f, t: f };
      }
      last = next;
    }
    return null;
  }
  function collision(x, prevY, y, rect, radius) {
    if (rect.top < -6 || rect.top > rect.viewportHeight + 6) return false;
    const r = typeof radius === 'object' ? radius : {left: radius, right: radius};
    return contact(x - rect.left, prevY - rect.top, x - rect.left, y - rect.top,
      { width: rect.width, left: r.left, right: r.right }) !== null;
  }

  // Local deposition, followed by short slides along slopes above the angle of repose.
  // Distances are physical CSS pixels, not a constant fraction of the card.
  function impact(field, normalizedX, amount, limit = maxDepth, width = 144, drift = 0) {
    const n = field.length - 1, step = width / n;
    const centre = clamp(normalizedX, 0, 1) * n;
    const sigma = Math.min(width * .105, 2.8 + amount * 1.22);
    const reach = 3.1 * sigma / step;
    const lo = Math.max(0, Math.floor(centre - reach)), hi = Math.min(n, Math.ceil(centre + reach));
    for (let i = lo; i <= hi; i++) {
      const x = (i - centre) * step / sigma;
      const wind = 1 + clamp(drift, -.22, .22) * Math.sign(x);
      const dose = amount * Math.exp(-.5 * (x / wind) ** 2);
      const snow = field[i];
      field[i] = Math.min(limit, snow + dose * Math.max(0, 1 - (snow / limit) ** 2));
    }
    for (let i = Math.max(lo - 1, 0); i <= Math.min(hi, n - 1); i++) {
      const diff = field[i] - field[i + 1];
      const slide = .5 * Math.sign(diff) * Math.max(0, Math.abs(diff) - .55 * step);
      field[i] -= slide;
      field[i + 1] += slide;
    }
    return field;
  }
  function melt(field, dt, rate = .36) {
    for (let i = 0; i < field.length; i++) field[i] = Math.max(0, field[i] - rate * dt);
    return maxHeight(field);
  }
  function shake(field, u, width) {
    const removed = [];
    const radius = clamp(width * .25, 30, 95);
    for (let i = 0; i < field.length; i++) {
      const dx = (i / (field.length - 1) - u) * width;
      if (Math.abs(dx) >= radius || field[i] < .05) continue;
      const loss = field[i] * .92 * ease(1 - Math.abs(dx) / radius);
      if (loss > .12) removed.push({x: u * width + dx, height: field[i], amount: loss});
      field[i] -= loss;
    }
    return removed;
  }

  // Relax velocity toward terminal speed. Wind is shared over space; individual
  // flutter, phase and inertia differ. Gravity always wins in the vertical axis.
  function advance(p, seconds, time, wind, weather) {
    const gust = Math.sin(time * .62 + p.y * .004) * 11 +
      Math.sin(time * 1.09 + p.x * .002 - p.y * .007) * 6 + clamp(wind * 2, -22, 22);
    const flutter = Math.sin(p.phase) * (5 + p.r * 2.8);
    const rate = 1 - Math.exp(-seconds / (.14 + .085 * p.r));
    const flow = weather ? weather.wind * (.72 + .42 * Math.sin(time * .84 + p.y * .001)) : 0;
    p.vx += ((gust + flutter + flow) * p.parallax - p.vx) * rate;
    p.vy += (p.speed * (weather ? weather.speed : 1) * (1 + .1 * Math.cos(p.phase * 1.7)) - p.vy) * rate;
    p.phase += seconds * p.frequency;
    p.angle += seconds * (p.spin + p.vx * .013);
    p.x += p.vx * seconds;
    p.y += p.vy * seconds;
    p.age += seconds;
  }
  return { maxDepth, budget, createField, maxHeight, sample, arc, grip, top, contact, collision, impact,
    melt, shake, advance, clamp, snowfall, powderBudget, stormBudget, scaleGuard, motionDue };
});
