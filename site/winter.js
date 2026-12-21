// The site already measures class progress along an SVG rectangle. Follow
// that very path, including its rounding, wherever a live class is rendered.
(function (win, doc) {
  'use strict';
  const byId = id => doc.getElementById(id);
  const form = byId('appearanceForm'), settings = byId('appearanceDialog');
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const nodes = new Map(), colors = ['#ff515b','#ffc332','#2ce0a7','#41bcff','#ff6ba6','#ffd461'];
  let enabled = false, armed = false, snowing = false;
  function svg(name, attrs, parent) {
    const n = doc.createElementNS('http://www.w3.org/2000/svg',name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    parent.append(n);
    return n;
  }
  function paint(ring) {
    const { frame, line, track, lamps, tip } = ring;
    const pct = Math.max(0, Math.min(1, 1 - parseFloat(line.style.strokeDashoffset) / 100));
    const here = ring.at(pct);
    track.style.strokeDashoffset = 100-pct*100;
    tip.setAttribute('transform','translate(' + here.x + ' ' + here.y + ')');
    for (const b of lamps) {
      const on = pct >= b.u;
      if (on !== b.on) {
        b.el.classList.toggle('off',!on);
        b.on = on;
      }
    }
    frame.classList.add('lit');
  }
  function layout(frame) {
    const ring = nodes.get(frame);
    if (!ring || !frame.isConnected || !frame.clientWidth) return;
    const {line, lights, wire, track} = ring;
    const length = line.getTotalLength();
    if (!length || length === ring.length && frame.clientWidth === ring.width) return;
    ring.width = frame.clientWidth;
    ring.length = length;
    ring.lamps = [];
    lights.replaceChildren();
    // The live label covers the top left. Use the exposed arc so even
    // the very first and last minute are visible at the ends of the wire.
    const start = Math.max(0, Math.min(93,ring.width*.46) - line.getPointAtLength(0).x);
    const span = length - start - 12;
    ring.at = u => line.getPointAtLength(start+u*span);
    const count = Math.max(12,Math.min(96,Math.round(span / (ring.width < 440 ? 23 : 28))));
    let path = '';
    for (let i=0; i<=count*9; i++) {
      const p = ring.at(i / (count*9));
      path += (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + p.y.toFixed(2);
    }
    wire.setAttribute('d',path);
    track.setAttribute('d',path);
    for (let i=0; i<count; i++) {
      const u = (i+.5) / count;
      const p = ring.at(u), q = ring.at(u+1/span);
      const rotation = Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI + (i%2 ? 10 : -10);
      const el = svg('g',{transform:'translate('+p.x+' '+p.y+') rotate('+rotation+')'},lights);
      const color = colors[i % colors.length];
      svg('path',{d:'M-1.6 .8h3.2v-3.1h-3.2Z',fill:'#173e43'},el);
      svg('circle',{cy:-4,r:8.6,fill:color,opacity:.18,class:'halo'},el);
      svg('circle',{cy:-4,r:5.7,fill:color,opacity:.32,class:'halo'},el);
      svg('ellipse',{cy:-4,rx:2.9,ry:3.85,fill:color,stroke:'#fffae5','stroke-width':.67,class:'glass'},el);
      svg('ellipse',{cx:-.72,cy:-4.8,rx:1.04,ry:1.68,fill:'#fffbdc',class:'shine'},el);
      ring.lamps.push({u,el});
    }
    const tip = svg('g',{},lights);
    ring.tip = tip;
    const star = svg('g',{class:'light-tip'},tip);
    svg('circle',{r:9,fill:'#ffb828',opacity:.24},star);
    svg('path',{d:'M0-8 2-2 7.5 0 2 2 0 8-2 2-7.5 0-2-2Z',fill:'#fff7bb',stroke:'#e79416','stroke-width':1.26},star);
    paint(ring);
  }
  const sizes = win.ResizeObserver && new win.ResizeObserver(list => {
    for (const entry of list) layout(entry.target);
  });
  function add(frame) {
    if (nodes.has(frame)) return;
    const line = frame.querySelector('rect');
    if (!line || !line.getPointAtLength || !line.getTotalLength) return;
    const wire = svg('path',{class:'light-wire'},frame);
    frame.insertBefore(wire,line);
    const track = svg('path',{class:'light-progress', pathLength:100},frame);
    nodes.set(frame,{frame,line,wire,track,lights:svg('g',{class:'light-bulbs'},frame)});
    if (sizes) sizes.observe(frame);
    layout(frame);
  }
  function remove(frame) {
    const ring = nodes.get(frame);
    if (!ring) return;
    if (sizes) sizes.unobserve(frame);
    ring.wire.remove(); ring.track.remove(); ring.lights.remove(); frame.classList.remove('lit');
    nodes.delete(frame);
  }
  function refresh() {
    for (const frame of nodes.keys()) {
      if (!enabled || !frame.isConnected) remove(frame);
    }
    if (enabled) for (const f of doc.querySelectorAll('.lesson.now .timer')) {
      add(f);
    }
  }
  // Day, teacher and minute changes rebuild cards. Ignore snow canvases and
  // our own SVG nodes so a decoration never starts an update loop.
  const cards = new MutationObserver(list=>{
    const hasTimer = n => n.nodeType === 1 && (n.matches('.timer') || n.querySelector('.timer'));
    for (const r of list) {
      if (Array.from(r.addedNodes).some(hasTimer) || Array.from(r.removedNodes).some(hasTimer)) {
        refresh(); break;
      }
    }
  });
  if (!sizes) win.addEventListener('resize',()=>{ for (const frame of nodes.keys()) layout(frame); });
  // Only an explicit move to 100 and closing the preferences can launch the
  // whiteout. Never trap someone who reloads, switches tabs or has 100 stored.
  const storm = () => win.UTGTWhiteout.open();
  form.addEventListener('input',e=>{
    if (e.target === form.elements.intensity) armed = Number(e.target.value) === 100;
  });
  settings.addEventListener('cancel',()=>{ armed=false; });
  settings.addEventListener('close',()=>{
    const launch = armed && snowing && !motion.matches && !doc.hidden && Number(form.elements.intensity.value) === 100;
    armed = false;
    if (launch) storm();
  });
  win.UTGTWinter = {
    configure(prefs,visual,reduced) {
      const next = prefs.mode !== 'off' && prefs.holidays && prefs.intensity > 0 &&
        (prefs.mode !== 'winter' || visual.effect === 'snow');
      if (enabled !== next) {
        enabled = next;
        if (enabled) cards.observe(doc.body,{childList:true,subtree:true});
        else cards.disconnect();
        refresh();
      }
      snowing = visual.effect === 'snow';
      doc.documentElement.classList.toggle('polar-night', enabled && snowing);
      // Changing another effect's slider must not trigger a storm on return.
      if (!snowing) armed = false;
      const showSnowOptions = prefs.mode === 'manual' ? prefs.manual === 'snow' : snowing;
      form.elements.accumulation.closest('label').hidden = !showSnowOptions;
      form.elements.physics.closest('label').hidden = !showSnowOptions;
      const hint = byId('snowHint');
      hint.hidden = !snowing;
      // The slider references this text via aria-describedby, even while hidden.
      if (!snowing) { hint.textContent = ''; return; }
      hint.textContent = reduced ? 'В системе включено ограничение движения. Падающий снег отключён.' :
        prefs.intensity === 100 && armed ? 'Закрой настройки, чтобы увидеть метель. Снег можно смахнуть.' :
        'На 100% расписание на несколько секунд засыплет снегом.';
    }
  };
})(window, document);
