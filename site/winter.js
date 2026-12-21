// The site already measures class progress along an SVG rectangle. Follow
// that very path, including its rounding, wherever a live class is rendered.
(function (win, doc) {
  'use strict';
  const byId = id => doc.getElementById(id);
  const form = byId('appearanceForm'), settings = byId('appearanceDialog');
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const nodes = new Map();
  const colors = ['#ff354c','#ffb332','#0bd795','#309cff','#fe5c93','#ffc955'];
  let serial = 0;
  let enabled = false, armed = false, snowing = false;
  function svg(name, attrs, parent) {
    const n = doc.createElementNS('http://www.w3.org/2000/svg',name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    parent.append(n);
    return n;
  }
  // Shared gradients and sockets are built once per timer, even when a card changes height.
  function makeGlass(frame) {
    const id = 'festoon-' + (++serial) + '-';
    const defs = svg('defs',{},frame);
    function gradient(name, stops, options) {
      const g = svg('radialGradient',{id:id+name,...options},defs);
      stops.forEach(([offset,color,alpha=1])=>svg('stop',{offset,'stop-color':color,'stop-opacity':alpha},g));
    }
    const metal = svg('linearGradient',{id:id+'metal'},defs);
    ['#081e1c','#55867a','#274c42','#10261e'].forEach((color,i)=>
      svg('stop',{offset:i/3,'stop-color':color},metal));
    const socket = svg('g',{id:id+'socket'},defs);
    svg('path',{d:'M-1.6 1H1.6L2.5 -1V-3.7H-2.5V-1Z',fill:'url(#'+id+'metal)'},socket);
    svg('path',{d:'M-2.5 -2.7h5M-2 -1.3h4',stroke:'#9ba982','stroke-width':.55,opacity:.8},socket);
    const shape = 'M-2.2 -3.2C-2.35 -4.1 -4.3 -5 -4.3 -7.5C-4.3 -10.5 -1.8 -13 0 -13C1.8 -13 4.3 -10.5 4.3 -7.5C4.3 -5 2.35 -4.1 2.2 -3.2Z';
    colors.forEach((color,i)=>{
      gradient('glass'+i,[[0,color],[.48,color,.88],[.84,'#12213a',.86],[1,color]],{cx:'.36',cy:'.47',r:'.69'});
      gradient('hot'+i,[[0,'#fffef3'],[.18,'#fff9ca'],[.5,color],[.86,color,.55],[1,color,.08]],{cy:'.56',r:'.67'});
      gradient('glow'+i,[[0,color,.94],[.26,color,.68],[.58,color,.2],[1,color,0]]);
      const lamp = svg('g',{id:id+'on'+i},defs);
      svg('circle',{cy:-8,r:17,fill:'url(#'+id+'glow'+i+')'},lamp);
      svg('path',{d:shape,fill:'url(#'+id+'hot'+i+')',stroke:color,'stroke-width':.65},lamp);
      svg('path',{d:'M-1.25 -7.1Q0 -10.7 1.25 -7.1',stroke:'#fffdea','stroke-width':1.05,fill:'none'},lamp);
    });
    const highlight = svg('g',{id:id+'reflection'},defs);
    svg('path',{d:'M-2.7 -8.7Q-2.35 -10.2 -1.15 -11.05M2.25 -5.95l.46 -.95',stroke:'white','stroke-width':.94,'stroke-linecap':'round',fill:'none',opacity:.87},highlight);
    return {defs,id,shape};
  }
  function paint(ring) {
    const { frame, line, track, lamps, tip } = ring;
    const pct = Math.max(0, Math.min(1, 1 - parseFloat(line.style.strokeDashoffset) / 100));
    const here = ring.wire.getPointAtLength(pct*ring.cordLength);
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
    const count = Math.max(10,Math.min(64,Math.round(span / (ring.width < 440 ? 29 : 33))));
    // Sample the rounded border once. Bend the cord between sockets and put
    // a small loose loop in every fourth gap, away from the rounded corners.
    const steps = 16, points = [];
    for (let i=0; i<=count*steps; i++) points.push(line.getPointAtLength(start+span*i/(count*steps)));
    let path='', first, last, distance=0;
    const xy = (x,y) => x.toFixed(2)+' '+y.toFixed(2);
    const anchors=[];
    points.forEach((p,i)=>{
      const left = points[i-1] || p, right = points[i+1] || p;
      const angle = Math.atan2(right.y-left.y,right.x-left.x);
      const dx = Math.cos(angle), dy = Math.sin(angle), t = i/steps;
      const gap = Math.round(t), phase = t-gap;
      let along=0, bend=1.35-1.25*Math.cos(2*Math.PI*phase)+.45*Math.sin(3.9*t);
      if (gap%4===2 && gap<count && Math.abs(phase)<.25) {
        const a = points[gap*steps-4], b = points[gap*steps+4];
        const turn = 4*Math.PI*(phase+.25);
        if (a.x === b.x || a.y === b.y) {
          along = 5.2*Math.sin(turn);
          bend -= 3*(1-Math.cos(turn));
        }
      }
      const x = p.x + dx*along - dy*bend, y = p.y + dy*along + dx*bend;
      if (last) {
        distance += Math.hypot(x-last.x,y-last.y);
        path += 'Q'+xy(last.x,last.y)+' '+xy((x+last.x)/2,(y+last.y)/2);
      } else {
        first = {x,y};
        path = 'M'+xy(x,y);
      }
      last = {x,y};
      if (i%steps===steps/2) anchors.push({x,y,angle,distance});
    });
    path += 'L'+xy(last.x,last.y);
    // Close the circuit under the badge without counting the hidden section as lesson time.
    svg('path',{class:'light-lead',d:'M'+xy(last.x,last.y)+'Q1 1 16 1T'+xy(first.x,first.y)},lights);
    wire.setAttribute('d',path);
    track.setAttribute('d',path);
    ring.cordLength = wire.getTotalLength();
    anchors.forEach((p,i)=>{
      const rotation = p.angle*180/Math.PI + 16*Math.sin(i*2.35) + 6*Math.cos(i*.86);
      const el = svg('g',{transform:'translate('+p.x+' '+p.y+') rotate('+rotation+')'},lights);
      const k = i % colors.length;
      svg('path',{d:ring.shape,fill:'url(#'+ring.id+'glass'+k+')',stroke:colors[k],'stroke-width':.55,class:'glass'},el);
      svg('use',{href:'#'+ring.id+'on'+k,class:'halo'},el);
      svg('use',{href:'#'+ring.id+'socket'},el);
      svg('use',{href:'#'+ring.id+'reflection',transform:'rotate('+(-rotation)+' 0 -7.7)'},el);
      ring.lamps.push({u:p.distance/distance,el});
    });
    const tip = svg('g',{class:'light-tip'},lights);
    ring.tip = tip;
    svg('circle',{r:8,fill:'url(#'+ring.id+'glow1)'},tip);
    svg('circle',{r:2.1,fill:'#fff8ca',stroke:'#ffa834','stroke-width':.8},tip);
    paint(ring);
  }
  const sizes = win.ResizeObserver && new win.ResizeObserver(list => {
    for (const entry of list) {
      const ring = nodes.get(entry.target);
      if (!ring) continue;
      // A card expands over multiple frames. Refit the string once it has settled.
      clearTimeout(ring.pending);
      ring.pending = setTimeout(()=>layout(entry.target),80);
    }
  });
  function add(frame) {
    if (nodes.has(frame)) return;
    const line = frame.querySelector('rect');
    if (!line || !line.getPointAtLength || !line.getTotalLength) return;
    const wire = svg('path',{class:'light-wire'},frame);
    frame.insertBefore(wire,line);
    const track = svg('path',{class:'light-progress', pathLength:100},frame);
    nodes.set(frame,{frame,line,wire,track,...makeGlass(frame),lights:svg('g',{class:'light-bulbs'},frame)});
    if (sizes) sizes.observe(frame);
    layout(frame);
  }
  function remove(frame) {
    const ring = nodes.get(frame);
    if (!ring) return;
    if (sizes) sizes.unobserve(frame);
    clearTimeout(ring.pending);
    ring.wire.remove(); ring.track.remove(); ring.lights.remove(); ring.defs.remove(); frame.classList.remove('lit');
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
