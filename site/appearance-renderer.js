// Drifts are local to the cards. Only the falling flakes are viewport-fixed.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./snow.js'));
  else root.UTGTAppearanceRenderer = factory(root.UTGTSnow);
})(typeof window === 'object' ? window : null, function (S) {
  'use strict';
  const { maxDepth, budget, createField, impact, melt, maxHeight, collision, clamp } = S;
  const snowTargets = '.lesson, .tabs button, .group-chip, .theme-btn, .tile, details.news > summary';
  const shapes = {
    snow: true,
    rain: true,
    leaves: [24, 28, 26, ['#bf6128', '#a54731', '#d7973f']],
    petals: [25, 17, 22, ['#dc81a0', '#eaa1b9', '#c590cd']],
    lights: [16, 4, 8, ['#d2a044', '#8dace8']]
  };
  const random = (a, b) => a + Math.random() * (b - a);


  function depth(previous, snowfall, intensity, seconds) {
    const limit = maxDepth * intensity / 100;
    return clamp(previous + (snowfall ? .17 * intensity / 100 : -.42) * seconds, 0, limit);
  }
  function shed(previous) { return Math.max(0, previous - Math.max(.7, previous * .48)); }
  function create(win, doc) {
    const layer = doc.createElement('canvas');
    layer.className = 'appearance-layer';
    layer.setAttribute('aria-hidden', 'true');
    let ctx;
    try { ctx = layer.getContext('2d'); } catch (_) { /* Canvas optional */ }
    if (!ctx) return { configure() {}, visibility() {} };

    let prefs = { mode: 'off', intensity: 0 }, visual = { effect: 'none' }, reduced = false;
    let width = 0, height = 0, limits = null, resizePending = true;
    let particles = [], debris = [], raf = 0, last = 0, next = 0, clock = 0, lastMelt = 0;
    const fields = new Map(), attached = new Map(), sprites = new Map();
    let observer, resizeObserver, scanPending = true, dirty = true, scrolled = false, targets = [], visible = [];
    let dark = true, movingUntil = 0, weather = S.snowfall(0);
    // On a slow connection the game may have opened before this script loaded.
    let covered = doc.documentElement.classList.contains('snake-on');
    let density, slowScale, compact = false, paced = false, scrollUntil = 0;
    const powder = [];
    // Drops per megapixel, ordered from distant drizzle to the nearest streaks.
    const rain = [
      { count:370, speed:490, width:.85, alpha:.20, drops:[] },
      { count:230, speed:790, width:1.04, alpha:.31, drops:[] },
      { count:110, speed:1180, width:1.34, alpha:.43, drops:[] }
    ];
    const collecting = () => visual.effect === 'snow' && prefs.accumulation && !reduced;
    const allowed = () => !reduced && prefs.mode !== 'off' && prefs.intensity > 0 && prefs.accumulation &&
      !(prefs.mode === 'manual' && prefs.manual === 'none');

    function keyFor(el) {
      if (el.matches('.lesson')) {
        const name = el.dataset.snowId || el.dataset.key || el.textContent.trim().slice(0, 100);
        return 'lesson:' + (el.parentElement.id || '') + ':' + name;
      }
      if (el.id) return 'id:' + el.id;
      if (el.matches('.tabs button')) return 'tab:' +
        (el.dataset.date || el.textContent.trim().replace(/\s+/g, ' '));
      if (el.matches('.tile')) return 'tile:' + (el.dataset.kind || el.textContent.trim().slice(0, 25));
      return 'other:' + el.tagName + ':' + el.className;
    }

    // Only create a small canvas after the first real impact. It scrolls, scales and
    // moves with its own card, independently of repainting the full-screen layer.
    function drawCap(e) {
      const field = e.field, w = e.width, peak = maxHeight(field);
      if (peak < .1) {
        if (e.canvas) { e.canvas.remove(); e.canvas = null; }
        return;
      }
      const baseline = maxDepth + 2, h = baseline + Math.ceil(Math.max(e.left, e.right)) + 2;
      if (!e.canvas) {
        const canvas = doc.createElement('canvas');
        canvas.className = 'utgt-snow-drift';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'display:block;position:absolute;pointer-events:none;user-select:none;z-index:1;';
        if (e.relative) e.el.style.position = 'relative';
        e.el.appendChild(canvas);
        e.canvas = canvas;
      }
      const canvas = e.canvas;
      const scale = Math.min(win.devicePixelRatio || 1, 2);
      const pixelW = Math.ceil(w * scale), pixelH = Math.ceil(h * scale);
      if (canvas.width !== pixelW || canvas.height !== pixelH || e.resized) {
        canvas.width = pixelW;
        canvas.height = pixelH;
        Object.assign(canvas.style, {
          width: w + 'px', height: h + 'px', top: -(baseline + e.borderY) + 'px', left: -e.borderX + 'px'
        });
      }
      const c = canvas.getContext('2d');
      if (!c) return;
      c.setTransform(pixelW / w, 0, 0, pixelH / h, 0, baseline * pixelH / h);
      c.clearRect(0, -baseline, w, h);
      const ice = c.createLinearGradient(0, -Math.max(1.6, peak), 0, 1.15);
      ice.addColorStop(0, '#ffffff');
      ice.addColorStop(.58, '#edf8ff');
      ice.addColorStop(.93, dark ? '#b9dbf2' : '#9fc6e5');
      ice.addColorStop(1, dark ? '#88b4d7' : '#76a6cc');
      c.fillStyle = ice;
      c.strokeStyle = dark ? 'rgba(255,255,255,.9)' : 'rgba(115,167,207,.75)';
      c.lineWidth = dark ? .65 : .8;
      // Separate paths at bare patches. Never stroke a line across untouched snow.
      const base = x => S.arc(x, w, e.left, e.right);
      const step = w / (field.length - 1);
      let start = -1;
      for (let i = 0; i <= field.length; i++) {
        const x = step * i;
        if (i < field.length && field[i] * S.grip(x, e) >= .1) {
          if (start < 0) start = Math.max(0, i - 1);
          continue;
        }
        if (start < 0) continue;
        const end = Math.min(i, field.length - 1);
        const a = step * start, b = step * end;
        c.beginPath();
        c.moveTo(a, base(a));
        for (let k = start + 1; k < end; k++) {
          const u = k * step, y = S.top(u, e);
          c.quadraticCurveTo(u, y, u + step * .5, (y + S.top(u + step, e)) * .5);
        }
        c.lineTo(b, base(b));
        c.stroke();
        for (let k = end; k >= start; k--) c.lineTo(k * step, base(k * step) + .36);
        c.closePath();
        c.fill();
        start = -1;
      }
      e.resized = false;
    }

    function release(e) {
      if (resizeObserver) resizeObserver.unobserve(e.el);
      if (e.canvas) e.canvas.remove();
      if (e.relative && e.el.style.position === 'relative') e.el.style.position = e.oldPosition;
      attached.delete(e.el);
    }
    function clearCaps() {
      if (observer) observer.disconnect();
      if (resizeObserver) resizeObserver.disconnect();
      observer = resizeObserver = null;
      for (const e of attached.values()) release(e);
      fields.clear();
      targets = []; visible = []; scanPending = dirty = true;
    }
    function observe() {
      if (observer || !win.MutationObserver) return;
      observer = new win.MutationObserver(changes => {
        for (const r of changes) {
          if (r.type === 'attributes') {
            if (r.attributeName === 'hidden' || r.target.matches(snowTargets)) scanPending = true;
            dirty = true;
          } else {
            const relevant = node => node.nodeType === 1 && !node.classList.contains('utgt-snow-drift');
            if (Array.from(r.addedNodes).some(relevant) || Array.from(r.removedNodes).some(relevant)) {
              scanPending = dirty = true;
              break;
            }
          }
        }
      });
      observer.observe(doc.body, {subtree:true, childList:true, attributes:true,
        attributeFilter:['class', 'hidden', 'open', 'data-snow-id']});
      if (win.ResizeObserver) {
        resizeObserver = new win.ResizeObserver(() => { dirty = true; });
        resizeObserver.observe(doc.body);
      }
    }
    function scan() {
      const matches = new Set(doc.querySelectorAll(snowTargets));
      for (const e of attached.values()) {
        if (!matches.has(e.el) || e.el.closest('dialog,[hidden]') || e.key !== keyFor(e.el)) release(e);
        else if (e.canvas && e.canvas.parentNode !== e.el) { e.canvas = null; e.redraw = true; }
      }
      for (const el of matches) {
        if (attached.has(el) || el.closest('dialog,[hidden]')) continue;
        const key = keyFor(el);
        const entry = { el, key, field: fields.get(key), canvas: null, oldPosition: el.style.position,
          relative: win.getComputedStyle(el).position === 'static', width: 0, redraw: true };
        attached.set(el, entry);
        if (resizeObserver) resizeObserver.observe(el);
      }
      if (fields.size > 200) {
        const here = new Set(Array.from(attached.values(), e => e.key));
        for (const key of fields.keys()) {
          if (!here.has(key)) fields.delete(key);
          if (fields.size <= 150) break;
        }
      }
      scanPending = false;
      dirty = true;
    }
    function geometry(moving) {
      const found = [], all = [];
      // Batch layout reads before attaching or painting any new element.
      const tabs = doc.querySelector('.tabs'), rail = tabs && tabs.getBoundingClientRect();
      for (const e of attached.values()) {
        const box = e.el.getBoundingClientRect();
        if (box.width < 18 || box.height < 12 || box.right < 0 || box.left > width ||
            box.bottom < 0 || box.top > height + maxDepth) {
          e.box = null;
          continue;
        }
        // On a pure scroll only the screen coordinates change. Keep measuring
        // sticky and moving edges, but don't resolve CSS for every card each frame.
        if (dirty || moving || !e.box || box.width !== e.box.width || box.height !== e.box.height) {
          const w = e.el.offsetWidth || box.width, h = e.el.offsetHeight || box.height;
          const style = win.getComputedStyle(e.el);
          if (style.visibility === 'hidden' || style.display === 'none') { e.box = null; continue; }
          const radius = v => Math.min(parseFloat(v) || 0, w * .5, h * .5);
          const left = radius(style.borderTopLeftRadius), right = radius(style.borderTopRightRadius);
          const bx = parseFloat(style.borderLeftWidth) || 0, by = parseFloat(style.borderTopWidth) || 0;
          if (!e.field) {
            e.field = createField(w);
            fields.set(e.key, e.field);
          }
          if (e.width !== w || left !== e.left || right !== e.right || bx !== e.borderX || by !== e.borderY) {
            Object.assign(e, {width:w, left, right, borderX:bx, borderY:by, resized:true, redraw:true});
          }
          e.elHeight = h;
        }
        const tab = tabs && tabs.contains(e.el);
        e.limit = tab ? 3.6 : e.elHeight < 54 ? 4.4 : maxDepth;
        e.box = box;
        all.push(e);
        if (box.top < 0) continue;
        // Don't catch on the hidden part of the horizontal strip or behind a sticky header.
        if (rail && !tab && box.top >= rail.top && box.top < rail.bottom && box.left < rail.right && box.right > rail.left) continue;
        e.xmin = tab ? Math.max(box.left, rail.left) : box.left;
        e.xmax = tab ? Math.min(box.right, rail.right) : box.right;
        if (e.xmax > e.xmin) found.push(e);
      }
      targets = found.sort((a,b) => a.box.top - b.box.top);
      visible = all;
      dirty = scrolled = false;
    }
    function refreshPalette() {
      const mode = doc.documentElement.dataset.theme;
      const isDark = mode === 'dark' || (mode !== 'light' && win.matchMedia('(prefers-color-scheme: dark)').matches);
      if (dark !== isDark) {
        dark = isDark;
        sprites.clear();
        powder.length = 0;
        for (const e of attached.values()) e.redraw = true;
      }
    }
    function resize() {
      const w = doc.documentElement.clientWidth, h = win.innerHeight;
      limits = budget(w, h, win.devicePixelRatio, win.navigator.deviceMemory, win.navigator.hardwareConcurrency,compact);
      layer.width = Math.max(1, Math.ceil(w * limits.scale));
      layer.height = Math.max(1, Math.ceil(h * limits.scale));
      density = S.powderBudget(w,h,compact);
      slowScale = S.scaleGuard();
      paced = false;
      layer.style.imageRendering = '';
      ctx.setTransform(limits.scale, 0, 0, limits.scale, 0, 0);
      if (width && w !== width) for (const p of particles) p.x *= w / width;
      width = w; height = h;
      resizePending = false;
      dirty = scanPending = true;
      refreshPalette();
    }

    // Small distant flakes have a soft optical edge. Nearby ones rotate around
    // their centres. Cache the outlines instead of drawing paths for every frame.
    function sprite(crystal) {
      if (sprites.has(crystal)) return sprites.get(crystal);
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 48;
      const c = canvas.getContext('2d');
      c.translate(24, 24);
      const halo = c.createRadialGradient(0,0,1,0,0,24);
      halo.addColorStop(0, dark ? '#f5fcff' : '#81acd8');
      halo.addColorStop(.45, dark ? 'rgba(230,246,255,.82)' : 'rgba(105,157,205,.74)');
      halo.addColorStop(1, dark ? 'rgba(199,226,255,0)' : 'rgba(137,186,228,0)');
      c.fillStyle = halo;
      c.globalAlpha = crystal ? .45 : 1;
      c.fillRect(-24,-24,48,48);
      c.globalAlpha = 1;
      if (crystal) {
        c.lineCap = 'round';
        c.beginPath();
        for (let i=0; i<6; i++) {
          c.moveTo(0,0); c.lineTo(0,-18);
          c.moveTo(-5,-14); c.lineTo(0,-9); c.lineTo(5,-14);
          c.rotate(Math.PI / 3);
        }
        c.strokeStyle = dark ? '#dff3ff' : '#6193bf';
        c.lineWidth = 3.2;
        c.stroke();
        c.strokeStyle = '#fff';
        c.lineWidth = dark ? 1.8 : 1;
        c.stroke();
      } else {
        c.beginPath(); c.arc(0,0,10,0,2*Math.PI);
        c.fillStyle = dark ? '#f6fcff' : '#deefff'; c.fill();
      }
      sprites.set(crystal, canvas);
      return canvas;
    }
    function flake(initial) {
      const x = random(0, width), z = Math.random(), near = z > .84;
      const r = near ? random(2.9,4.1) : .85 + z * 1.68;
      const speed = 26 + 40 * z + random(-3, 10);
      // Air also enters from depth, between rows. Fade newly arriving flakes in
      // *below* higher ledges, never tunnel through them to seed the lower cards.
      let y = initial ? random(0, height) : -r - random(1, 25);
      if (!initial && Math.random() < .72) {
        y = random(0, height * .9);
        for (const e of targets) {
          if (x >= e.xmin && x <= e.xmax && y < e.box.top && e.box.top - y < speed * .58 + 10) {
            y = e.box.top + 6;
          }
        }
      }
      return { x, y, r, speed, vy:speed * weather.speed, vx:random(-5,5), parallax:.6 + .65*z,
        phase:random(0,6.28), frequency:random(1.1,2.4), spin:random(-1.3,1.3), angle:random(0,6.28),
        age:initial || y < 0 ? 1 : 0, crystal:near, alpha:.48 + .49*z };
    }
    function deposit(p, x0, y0) {
      let best = null, edge;
      const foot = p.r * weather.size * (p.crystal ? .96 : .82);
      for (const e of targets) {
        const b = e.box;
        if (b.top - maxDepth > p.y + foot) break;
        if (Math.max(p.x,x0) < e.xmin || Math.min(p.x,x0) > e.xmax || y0 + foot > b.top + Math.max(e.left,e.right)) continue;
        const sx = e.width / b.width, sy = e.elHeight / b.height;
        const hit = S.contact((x0-b.left)*sx, (y0+foot-b.top)*sy,
          (p.x-b.left)*sx, (p.y+foot-b.top)*sy, e);
        if (!hit || (best && hit.t >= best.t)) continue;
        const x = hit.x / sx + b.left;
        if (x < e.xmin || x > e.xmax) continue;
        best = hit; edge = e;
      }
      if (!edge) return false;
      // Surface normal controls sticking. A steep or already loaded lip sheds powder.
      const grip = S.grip(best.x,edge);
      const amount = (.64 + p.r * .48) * grip;
      const limit = edge.limit * (.62 + .38 * prefs.intensity / 100);
      if (amount > .06 && p.age > .12) {
        const u = best.x / edge.width;
        if (S.sample(edge.field, u) > limit * .88 && prefs.physics && p.r > 2.3) {
          drop(edge, S.shake(edge.field, u, edge.width));
        }
        impact(edge.field, u, amount, limit, edge.width, p.vx * .009);
        edge.redraw = true;
      } else if (grip < .15 && prefs.physics && debris.length < limits.debris) {
        debris.push({x:p.x, y:p.y, vx:(best.x < edge.width/2 ? -1 : 1) * 16,
          vy:p.vy * .55, r:p.r*.6, life:.32});
      }
      return true;
    }
    // Keep only snow samples. Repeating four mostly transparent, screen-size
    // patterns cost more than drawing the visible grains once per refresh.
    function powderLayer(index) {
      const [side, n, radius, speed] = [
        [373, 40, 1.6, 30], [467, 42, 2.65, 53],
        [421, 24, 4.65, 87], [547, 114, 3.25, 122]
      ][index];
      return { grains:[], speed, density:n/(side*side), radius };
    }
    function paintSnow(dt, canSettle) {
      for (let i=0; i<weather.powder.length; i++) {
        const a = weather.powder[i];
        if (a < .055) continue;
        const f = powder[i] || (powder[i] = powderLayer(i));
        const wind = weather.wind * (.76 + .47 * Math.sin(clock*.84)) + 11 * Math.sin(clock*.75 + i*.75);
        const dx = dt * (wind + (visual.wind || 0)) * f.speed / 58;
        const dy = dt * f.speed * weather.speed;
        const n = Math.ceil(f.density * density.area);
        const pad = 2.2 * f.radius * density.size, spanX = width + pad*2, spanY = height + pad*2;
        while (f.grains.length < n) {
          const crystal = i === 2 && f.grains.length % 4 === 0;
          f.grains.push({ x:Math.random(), y:Math.random(), drift:random(.88,1.12),
            radius:f.radius*random(.5,1.3)*(crystal ? 1.55 : 1), image:sprite(crystal), alpha:random(.48,1) });
        }
        for(let j=0; j<n; j++) {
          const g = f.grains[j], size = g.radius*density.size;
          g.x += dx*g.drift/spanX;
          g.y += dy*g.drift/spanY;
          g.x -= Math.floor(g.x);
          g.y -= Math.floor(g.y);
          ctx.globalAlpha = a*g.alpha;
          ctx.drawImage(g.image,g.x*spanX-pad-size,g.y*spanY-pad-size,2*size,2*size);
        }
      }
      const count = Math.ceil(limits.count * weather.amount);
      while (particles.length < count) particles.push(flake(true));
      particles.length = count;
      for (let i=0; i<count; i++) {
        const p = particles[i], x0 = p.x, y0 = p.y;
        S.advance(p, dt, clock, visual.wind || 0, weather);
        if (p.y > height+7 || p.x < -9 || p.x > width+9 || (canSettle && deposit(p,x0,y0))) {
          particles[i] = flake(false);
          continue;
        }
        const size = 1.44 * p.r * weather.size;
        ctx.globalAlpha = p.alpha * Math.min(1,p.age * 2.3);
        if (p.crystal) {
          ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.angle);
          ctx.drawImage(sprite(true), -size,-size,2*size,2*size);
          ctx.restore();
        } else {
          ctx.drawImage(sprite(false),p.x-size,p.y-size,2*size,2*size);
        }
      }
    }
    function drop(e, dislodged) {
      if (!dislodged.length) return;
      const n = Math.min(limits.debris - debris.length, Math.ceil(dislodged.length * .65));
      for (let i = 0; i < n; i++) {
        const piece = dislodged[Math.floor((i + Math.random()) * dislodged.length / n)];
        debris.push({ x:e.box.left + piece.x,
          y:e.box.top + S.arc(piece.x,e.width,e.left,e.right) - piece.height,
          vx:random(-34,34), vy:random(-40,-6), r:clamp(piece.amount * .75,.7,2.5), life:random(.35,.68) });
      }
    }
    function paintDebris(dt) {
      ctx.fillStyle = dark ? '#e5f4ff' : '#92b8d9';
      for (let i=debris.length-1;i>=0;i--) {
        const p=debris[i];
        p.life-=dt; p.x+=p.vx*dt; p.vy+=315*dt; p.y+=p.vy*dt;
        if (p.life<=0 || p.y>height) { debris.splice(i,1); continue; }
        ctx.globalAlpha=Math.min(.94, p.life*3.1);
        ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,2*Math.PI);ctx.fill();
      }
    }

    function paintRain(dt, intensity) {
      // Reuse the capped drawing area for large monitors. Store positions as
      // fractions, so resizing the viewport doesn't restart the shower.
      // Keep the gentle range, then build up to a dense squall at 100%.
      const downpour = Math.max(0, 4 * intensity - 3) ** 2;
      const amount = density.area / 1e6 * intensity * (.38 + .62 * intensity) * (1 + 1.4 * downpour);
      const wind = prefs.mode === 'weather' ? (visual.wind || 0) * .045 : .08 + intensity * .13;
      const gust = .042 * Math.sin(clock * .93) + .023 * Math.sin(clock * 2.1);
      const slope = wind * (1 + .4 * downpour) + gust * (1 + .9 * downpour);
      ctx.strokeStyle = dark ? '#b5dbff' : '#276699';
      for (const band of rain) {
        const drops = band.drops, n = Math.round(band.count * amount);
        const speed = band.speed * density.size * (.60 + .40 * intensity + .10 * downpour);
        const length = speed * (.021 + .014 * intensity + .003 * downpour);
        const pad = length * (Math.abs(slope) + .04) * 1.25;
        const w = width + 2 * pad, h = height + 1.25 * length;
        while (drops.length < n) drops.push({
          x:Math.random(), y:Math.random(), velocity:random(.76,1.24), lean:random(-.035,.035)
        });
        drops.length = n;
        for (const p of drops) {
          const dy = speed * p.velocity * dt;
          p.x += dy * (slope + p.lean) / w;
          p.x -= Math.floor(p.x);
          p.y += dy / h;
          if (p.y >= 1) { p.y -= Math.floor(p.y); p.x = Math.random(); }
        }
        // A faint trail and a brighter leading edge, batched by depth. The
        // streak follows the same vector as the drop, even in a crosswind.
        for (let head = 0; head < 2; head++) {
          const span = length * (head ? .34 : 1);
          ctx.globalAlpha = band.alpha * (.68 + .32 * intensity + .10 * downpour) * (head ? 1 : .62);
          ctx.lineWidth = band.width * density.size * (head ? 1.12 : .84);
          ctx.beginPath();
          for (const p of drops) {
            const x = p.x * w - pad, y = p.y * h, dy = span * p.velocity;
            ctx.moveTo(x - dy * (slope + p.lean), y - dy);
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
    }

    // Leaves, petals and lights share one particle renderer.
    function particle(shape, initial) {
      return {x:random(0,width), y:initial ? random(-16,height+3):random(-80,-5),
        r:random(.75,2.5), speed:shape[1]+random(0,shape[2]), phase:random(0,Math.PI*2),
        color:shape[3][Math.floor(random(0,shape[3].length))], ornate:Math.random()<.2};
    }
    function paintParticles(dt, opacity) {
      const kind = visual.effect;
      const shape = shapes[kind];
      if (!shape || reduced) return;
      const count = Math.min(limits.count, Math.round(shape[0]*opacity*Math.min(1.2,width/560+.5)));
      while (particles.length < count) particles.push(particle(shape,true));
      particles.length = count;
      for (let i=0;i<count;i++) {
        const p=particles[i];
        p.phase += dt*(kind==='lights'?.9:1.5);
        p.y += p.speed*dt;
        p.x += (Math.sin(p.phase)*15 + (visual.wind || 0)*2)*dt;
        if (p.y > height+12) { particles[i]=particle(shape,false); continue; }
        if (p.x < -10) p.x=width+9;
        if (p.x > width+10) p.x=-9;
        ctx.globalAlpha = kind === 'lights' ? .44 : .48;
        ctx.fillStyle=ctx.strokeStyle=p.color;ctx.beginPath();
        if(kind==='lights' && p.ornate) {
          for(let k=0;k<8;k++){const a=k*Math.PI/4,r=p.r*(k%2?.42:1.45);ctx.lineTo(p.x+Math.cos(a)*r,p.y+Math.sin(a)*r);}ctx.fill();
        } else if(kind==='petals' && p.ornate) {
          for(let k=0;k<5;k++){const a=p.phase+k*Math.PI*.4,x=p.x+Math.cos(a)*p.r,y=p.y+Math.sin(a)*p.r;ctx.moveTo(x+p.r*.5,y);ctx.arc(x,y,p.r*.5,0,2*Math.PI);}ctx.fill();
        } else {
          if(kind==='lights')ctx.arc(p.x,p.y,p.r,0,2*Math.PI);
          else ctx.ellipse(p.x,p.y,p.r*1.6,p.r*.65,p.phase,0,2*Math.PI);ctx.fill();
        }
      }
    }
    function atmosphere(opacity) {
      const kind=visual.effect;
      if(kind==='sun'||kind==='cloud') {
        const h=Math.min(height*.23,170),g=ctx.createLinearGradient(0,0,0,h);
        g.addColorStop(0,kind==='sun'?'#efaf40':'#83a7cf');g.addColorStop(1,'transparent');
        ctx.globalAlpha=.13*opacity;ctx.fillStyle=g;ctx.fillRect(0,0,width,h);
      }
      if(visual.holiday) {
        const left=visual.holiday[5],right=visual.holiday[6];
        ctx.globalAlpha=.25+opacity*.27;ctx.fillStyle=visual.holiday[0]==='victory'?'#9d6841':'#bb8a44';
        ctx.font='18px system-ui,sans-serif';ctx.textAlign='center';
        ctx.fillText(left,18,height-17);ctx.fillText(right,width-18,height-17);
      }
    }
    function settle() {
      const falling = collecting();
      const elapsed = clock - lastMelt;
      if (elapsed < (falling ? 1 : .12)) return;
      lastMelt = clock;
      // Light settling continues under snowfall, so an old surface never turns into a flat bar.
      let any = false;
      for (const field of fields.values()) {
        if (falling) {
          const compact = Math.exp(-.012 * elapsed);
          for (let i=0; i<field.length; i++) field[i] *= compact;
        } else if (melt(field, elapsed) > .09) any = true;
      }
      if (!falling && !any) clearCaps();
      else for (const e of attached.values()) if (e.canvas) e.redraw = true;
    }
    function active() {
      return prefs.mode !== 'off' && prefs.intensity > 0 &&
        ((!reduced && !!shapes[visual.effect]) || visual.effect === 'sun' || visual.effect === 'cloud' ||
          !!visual.holiday || debris.length > 0 || attached.size > 0);
    }
    function tick(time) {
      raf = 0;
      if (covered || doc.hidden || !active()) { sync(); return; }
      if (resizePending) resize();
      const snow = visual.effect === 'snow' && !reduced;
      const raining = visual.effect === 'rain' && !reduced;
      if (paced && (snow || raining) && !S.motionDue(last, time)) {
        raf = win.requestAnimationFrame(tick);
        return;
      }
      const ledgesDue = time + 1 >= next;
      if (!snow && !raining && !ledgesDue) { raf = win.requestAnimationFrame(tick); return; }
      if ((snow || raining) && last && slowScale((time-last)/1000)) {
        // Keep the user's intensity and the existing snowbanks. Only the
        // transparent moving surface and particle budget change for this page.
        if (!compact) {
          compact = true;
          resize();
          // Avoid missing the first gust again on phones without hardware hints.
          doc.dispatchEvent(new win.CustomEvent('wintercompact'));
        } else {
          paced = true;
          layer.style.imageRendering='pixelated';
        }
      }
      const dt = last ? Math.min((time - last)/1000, .08) : (snow || raining ? 1/60 : limits.frameMs/1000);
      last = time;
      if (ledgesDue) next = (time-next >= limits.frameMs-1 ? time : next) + limits.frameMs;
      clock += dt;
      // Caps already move with their cards. Avoid measuring moving targets and
      // colliding against stale coordinates; remeasure on the first quiet frame.
      const gliding = paced && time < scrollUntil;
      if (!gliding && scanPending && observer) scan();
      if (!gliding && observer && (dirty || scrolled || time < movingUntil)) geometry(time < movingUntil);
      ctx.clearRect(0,0,width,height);
      const intensity = prefs.intensity / 100;
      atmosphere(intensity);
      if (snow) paintSnow(dt, !gliding && collecting());
      else if (raining) paintRain(dt,intensity);
      else if (!reduced && visual.effect !== 'snow') paintParticles(dt,intensity);
      paintDebris(dt);
      if (ledgesDue && !gliding) {
        if (fields.size) settle();
        for (const e of visible) if (e.redraw) { drawCap(e); e.redraw = false; }
      }
      ctx.globalAlpha=1;
      if ((!reduced && shapes[visual.effect]) || debris.length || fields.size) raf = win.requestAnimationFrame(tick);
      else if (!active()) layer.remove();
    }
    function sync() {
      if (raf) win.cancelAnimationFrame(raf);
      raf = last = next = 0;
      if (covered && active()) return;
      if (!allowed()) { clearCaps(); debris = []; }
      else if (collecting() || fields.size) { observe(); scanPending = dirty = true; }
      if (!active() || doc.hidden) {
        layer.remove();
        if (!active()) { particles = []; powder.length = 0; }
        return;
      }
      if (!layer.isConnected) { doc.body.appendChild(layer); resizePending=true; }
      raf=win.requestAnimationFrame(tick);
    }
    doc.addEventListener('click', event => {
      if (!prefs.physics || !allowed() || !limits) return;
      const el = event.target.closest(snowTargets), e = el && attached.get(el);
      if (!e || !e.field || !e.canvas) return;
      const rect = el.getBoundingClientRect();
      e.box = rect;
      const u = event.detail ? clamp((event.clientX - rect.left) / rect.width, 0, 1) : .5;
      drop(e, S.shake(e.field, u, e.width));
      e.redraw = dirty = true;
    }, true);
    doc.addEventListener('scroll', () => {
      scrolled = true;
      if (paced) scrollUntil = win.performance.now() + 80;
    }, {capture:true, passive:true});
    function motionStart(e) {
      if (!observer || !e.target.matches(snowTargets + ',.full,.list,.wrap,.tabs')) return;
      movingUntil = win.performance.now() + 700;
    }
    doc.addEventListener('transitionrun',motionStart,true);
    doc.addEventListener('animationstart',motionStart,true);
    doc.addEventListener('transitionend',()=>{ dirty=true; },true);
    doc.addEventListener('animationend',()=>{ dirty=true; },true);
    if (win.MutationObserver) {
      new win.MutationObserver(refreshPalette).observe(doc.documentElement, {attributes:true,attributeFilter:['data-theme']});
    }
    win.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',refreshPalette);
    win.addEventListener('resize',()=>{ resizePending=dirty=true; if(!raf && active()) sync(); },{passive:true});
    doc.addEventListener('visibilitychange',sync);
    doc.addEventListener('wintercover', event => { covered = event.detail; sync(); });
    return {
      configure(nextPrefs,nextVisual,motion) {
        if (visual.effect !== nextVisual.effect || motion || nextPrefs.mode === 'off') {
          particles=[];
          for (const band of rain) band.drops.length = 0;
          resizePending=true;
        }
        prefs=nextPrefs;visual=nextVisual;reduced=motion;
        weather=S.snowfall(prefs.intensity);
        sync();
      },
      visibility:sync
    };
  }
  return {create,budget,depth,shed,collision,createField,impact,melt,maxHeight,maxDepth};
});
