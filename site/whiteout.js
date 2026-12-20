// A gust over the timetable. The first transparent canvas keeps the snow
// already deposited on the page. Only the falling flakes move every frame.
(function (win, doc) {
  'use strict';
  const dialog = doc.getElementById('whiteout');
  const [glass, air] = dialog.querySelectorAll('canvas');
  const snow = glass.getContext('2d'), flakes = air.getContext('2d');
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
  const S = win.UTGTSnow, random = Math.random, tau = Math.PI * 2;
  const layers = 64, buildTime = 3.8, duration = 9;
  let compact = win.navigator.deviceMemory <= 4 || win.navigator.hardwareConcurrency <= 4;
  let storm, paced = false;
  let width, height, size, ledges, dust, brush, mask, lastPoint, pointer;
  let ridges, buildFrom;
  let raf = 0, last = 0, elapsed, deposited, deadline, leaving, resizePending, slowScale;

  function surface(side) {
    const canvas = doc.createElement('canvas');
    canvas.width = canvas.height = side;
    return canvas;
  }

  // Cache a soft flake, tightly packed snow, and a loose spray of ice grains.
  function stamp(kind) {
    const canvas = surface(kind === 'wipe' ? 160 : kind === 'spray' ? 96 : 32);
    const c = canvas.getContext('2d'), r = canvas.width / 2;
    const gradient = c.createRadialGradient(r,r,0,r,r,r);
    if (kind === 'wipe') {
      gradient.addColorStop(.63,'#fff');
      gradient.addColorStop(.8,'#ffffff70');
      gradient.addColorStop(1,'#ffffff00');
      c.fillStyle=gradient;
      c.fillRect(0,0,r*2,r*2);
      return canvas;
    }
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(kind === 'packed' ? .64 : .28, kind === 'packed' ? '#ebf6ff' : '#f5fbffbe');
    gradient.addColorStop(1, '#cde6ff00');
    c.fillStyle = gradient;
    if (kind === 'streak') {
      c.translate(r,r); c.rotate(.57); c.scale(1,.44); c.translate(-r,-r);
    }
    c.fillRect(0,0,r*2,r*2);
    if (kind === 'spray') {
      for (let i=0; i<180; i++) {
        const angle = random()*tau, d = Math.sqrt(random())*r;
        c.fillStyle = i%3 ? '#ffffff' : '#cbe5fe';
        c.globalAlpha = (.18 + .82*random()) * (1-d/r);
        c.beginPath();
        c.arc(r+Math.cos(angle)*d, r+Math.sin(angle)*d, .35+random()*1.75, 0, tau);
        c.fill();
      }
    }
    return canvas;
  }

  function fit(canvas, context, pixels, maxScale) {
    const scale = Math.min(win.devicePixelRatio || 1, maxScale, Math.sqrt(pixels/(width*height)));
    canvas.width = Math.ceil(width*scale);
    canvas.height = Math.ceil(height*scale);
    context.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
  }

  function fitSurfaces(preserve) {
    // The moving canvas is cleared on every frame. Use it as scratch space
    // when reducing resolution, keeping both the snow and any wiped paths.
    fit(air,flakes,compact ? 320000 : 960000,compact ? .8 : 1);
    if (preserve) flakes.drawImage(glass,0,0,width,height);
    fit(glass,snow,compact ? 420000 : 1450000,compact ? 1 : 2);
    if (preserve) snow.drawImage(air,0,0,width,height);
  }

  // Measure only when opening or rotating. The same corner model as the
  // everyday snow keeps caps attached to the real tabs and lesson cards.
  function banks() {
    const result = [];
    const rail = doc.querySelector('.tabs')?.getBoundingClientRect();
    for (const el of doc.querySelectorAll('.lesson, .tile, .tabs button, .group-chip, .theme-btn, .banner, details.news > summary, .images')) {
      if (el.closest('dialog,[hidden]')) continue;
      const b = el.getBoundingClientRect();
      if (b.width<18 || b.height<12 || b.top<1 || b.top>height+40 || b.right<=0 || b.left>=width) continue;
      const tab = el.closest('.tabs');
      if (rail && !tab && b.top>=rail.top && b.top<rail.bottom) continue;
      const css = win.getComputedStyle(el);
      if (css.visibility === 'hidden') continue;
      const radius = v => Math.min(parseFloat(v)||0,b.width/2,b.height/2);
      const edge = {width:b.width, left:radius(css.borderTopLeftRadius), right:radius(css.borderTopRightRadius)};
      const min = Math.max(0,tab ? rail.left : 0,b.left), max = Math.min(width,tab ? rail.right : width,b.right);
      if (max-min<15) continue;
      result.push({x:b.left, y:b.top, min, max, edge, phase:random()*tau,
        peak:Math.min(b.width*.19,b.height*.45, 37*size) * (.72+.44*random())});
    }
    result.push({y:height+3, min:0, max:width, phase:random()*tau, peak:height*.24});
    return result;
  }

  function reset() {
    width = dialog.clientWidth; height = dialog.clientHeight;
    if (!width || !height) return false;
    if(!brush) brush={packed:stamp('packed'),streak:stamp('streak'),flake:stamp('flake'),wipe:stamp('wipe')};
    fitSurfaces(false);
    size = Math.max(1,Math.sqrt(width*height/1100000));
    slowScale = S.scaleGuard();
    paced = false;
    dialog.classList.remove('fast-scale','wiping');
    ledges = null;
    ridges = 0;
    buildFrom = null;
    deposited = 0;
    mask = lastPoint = pointer = null;
    storm = S.stormBudget(width,height,compact);
    dust = Array.from({length:storm.count},()=>{
      const z = random(), near = z>.95;
      return {x:random()*(width+60),y:random()*(height+60),phase:random()*tau,
        speed:(50+210*z*z)*(.8+.4*random()), depth:.6+.65*z, near,
        alpha:near ? .45 : .4+.58*z, r:(.9+z*z*(near ? 8.3 : 3.2))*size};
    });
    resizePending = false;
    return true;
  }

  // Keep the contour fixed while it grows. Using one continuous crest
  // avoids rows of round snow stamps and prevents flicker at the rim.
  function drift(b) {
    const path = new Path2D(), span = b.max-b.min;
    const steps = Math.ceil(span/Math.max(1.7,2*size));
    const relief = Math.min(1,span/(b.peak*7));
    let fine = 0, mid = 0, top = 0;
    for(let i=0; i<=steps; i++) {
      const u=i/steps, x=b.min+span*u;
      const grip=b.edge ? S.grip(x-b.x,b.edge) : 1;
      mid = mid*.84 + (random()-.5)*.028;
      fine = fine*.43 + (random()-.5)*size*.9;
      const crest=.72+relief*(.19*Math.sin(u*7+b.phase)+.075*Math.sin(u*16-b.phase)+
        .025*Math.sin(u*40+b.phase)+mid);
      const y=-(b.peak*crest+fine)*grip;
      top = Math.max(top,-y);
      if (!i) path.moveTo(x,y); else path.lineTo(x,y);
    }
    const ridge=new Path2D(path);
    path.lineTo(b.max,1.5); path.lineTo(b.min,1.5); path.closePath();
    // Rasterize the ridge only once. Grow this small transparent strip
    // with the pile instead of stroking the same detailed path 64 times.
    const tile=surface(1), scale=glass.width/width, x=b.min-2;
    const w=span+4, h=Math.ceil(top)+3;
    tile.width=Math.ceil(w*scale); tile.height=Math.ceil(h*scale);
    const c=tile.getContext('2d');
    c.scale(tile.width/w,tile.height/h);
    c.translate(-x,h-1);
    const ice=c.createLinearGradient(0,-b.peak,0,2);
    ice.addColorStop(0,'#ffffff');
    ice.addColorStop(.48,'#ecf7ff');
    ice.addColorStop(.88,'#d3e8fa');
    ice.addColorStop(1,b.edge ? '#a2c2e0' : '#c4e0fa');
    c.fillStyle=ice;
    c.fill(path);
    c.strokeStyle='#fff';
    c.lineWidth=1.1*size;
    c.stroke(ridge);
    return {tile,x,y:b.y,w,h};
  }

  // Start the gust immediately. On slower phones use its lead-in for the
  // one-off measurements and ridge textures instead of blocking the first frame.
  function grow() {
    if (deposited===layers) return;
    const stagger = compact && !motion.matches;
    if (stagger && !elapsed) return;
    if (!brush.spray) {
      brush.spray = stamp('spray');
      if (stagger) return;
    }
    if (!ledges) {
      ledges = banks();
      if (stagger) return;
    }
    if (ridges < ledges.length) {
      const start = win.performance.now();
      while (ridges < ledges.length) {
        ledges[ridges] = drift(ledges[ridges]);
        ridges++;
        if (stagger && win.performance.now()-start >= 5) return;
      }
    }
    // A slow preparation must not trigger a burst of catch-up deposits.
    if (buildFrom==null) buildFrom=Math.max(.18,elapsed);
    const next=motion.matches ? layers : Math.floor(layers*Math.min(1,Math.max(0,elapsed-buildFrom)/buildTime));
    while(deposited<next) deposit(++deposited,next);
  }

  // Build once, in small increments independent of the screen refresh rate.
  // Powder is heaviest along the edges. Never replace the page with a backdrop.
  function deposit(level, next) {
    const t = level/layers;
    const area = width*height/(size*size);
    for (let i=0; i<Math.ceil(area/43500); i++) {
      const x=random()*width, y=random()*height;
      const edge=Math.max(Math.abs(x/width-.5),Math.abs(y/height-.5))*2;
      const r=size*(38+random()*57);
      snow.globalAlpha=(.07+.22*edge*edge)*(.55+t);
      snow.drawImage(brush.spray,x-1.25*r,y-r,2.5*r,2*r);
    }
    // On a slow frame or in reduced-motion mode only the final ridge is visible.
    if (level < next) return;
    snow.globalAlpha=1;
    for(const b of ledges) {
      snow.drawImage(b.tile,b.x,b.y-(b.h-1)*t,b.w,b.h*t);
    }
    if (level===layers) ledges=null;
  }

  function wind(dt) {
    flakes.clearRect(0,0,width,height);
    const gust = 1.15+.62*Math.sin(elapsed*2.7)+.24*Math.sin(elapsed*6.4);
    for(const p of dust) {
      const sway = Math.sin(elapsed*2.3+p.phase);
      const turn = Math.sin(elapsed*1.6+p.y*.006);
      p.x=(p.x+dt*p.speed*(gust+.46*turn+.28*sway)*p.depth)%(width+60);
      p.y=(p.y+dt*p.speed*(1+.22*sway))%(height+60);
      if (p.x<0) p.x+=width+60;
      const moving = !p.near && p.speed>120 && gust>.65;
      const r=p.r*storm.radius*(moving ? 1.65 : 1);
      flakes.globalAlpha=p.alpha;
      flakes.drawImage(p.near ? brush.flake : moving ? brush.streak : brush.packed,p.x-30-r,p.y-30-r,2*r,2*r);
    }
    flakes.globalAlpha=1;
  }

  function erase(context) {
    context.globalCompositeOperation='destination-out';
    context.drawImage(mask,0,0,width,height);
    context.globalCompositeOperation='source-over';
  }

  function request() {
    if (!raf && dialog.open && !doc.hidden) raf=win.requestAnimationFrame(tick);
  }
  function stop() {
    if (raf) win.cancelAnimationFrame(raf);
    raf=last=0;
  }
  function clear() {
    if (motion.matches || leaving!=null) {dialog.close();return;}
    leaving=elapsed;
    dialog.classList.add('departing');
    request();
  }
  function tick(now) {
    raf=0;
    if (!dialog.open || doc.hidden) return;
    if (resizePending && !reset()) return;
    if (paced && !motion.matches && !S.motionDue(last,now)) {request();return;}
    const delta=last ? (now-last)*.001 : 0;
    const dt=Math.min(.1,delta);
    last=now; elapsed+=dt;
    if (leaving!=null && (motion.matches || elapsed-leaving>=.34)) {dialog.close();return;}
    if (!motion.matches && slowScale(delta)) {
      if (!compact) {
        compact=true;
        fitSurfaces(true);
        storm=S.stormBudget(width,height,true);
        dust.length=storm.count;
        slowScale=S.scaleGuard();
      } else paced=true;
      dialog.classList.add('fast-scale');
    }
    if (leaving==null && pointer==null && elapsed>=deadline) clear();

    if (!mask && leaving==null) grow();
    wind(motion.matches ? 0 : dt);
    if (mask) erase(flakes);
    if (!motion.matches) request();
  }

  // Erase the same swath from today's accumulation and from incoming flakes.
  function wipe(event) {
    if (event.pointerId!==pointer || leaving!=null) return;
    if (!mask) {
      ledges=null;
      mask = surface(1);
      mask.width=air.width; mask.height=air.height;
      mask.getContext('2d').setTransform(air.width/width,0,0,air.height/height,0,0);
    }
    const x=event.clientX, y=event.clientY;
    const r=Math.min(width*.19,height*.19,110*size);
    const from=lastPoint || {x,y};
    const m=mask.getContext('2d');
    // Stop depositing when the user starts clearing. Each new stroke touches
    // just the strip being rubbed, instead of re-erasing the entire viewport.
    const steps=Math.max(1,Math.ceil(Math.hypot(x-from.x,y-from.y)/(r*.19)));
    snow.globalCompositeOperation='destination-out';
    for(let i=1;i<=steps;i++) {
      const px=from.x+(x-from.x)*i/steps, py=from.y+(y-from.y)*i/steps;
      snow.drawImage(brush.wipe,px-r,py-r,2*r,2*r);
      m.drawImage(brush.wipe,px-r,py-r,2*r,2*r);
    }
    snow.globalCompositeOperation='source-over';
    lastPoint={x,y};
    deadline=elapsed+duration;
    dialog.classList.add('wiping');
    request();
  }

  glass.addEventListener('pointerdown',event=>{
    if(!event.isPrimary || event.button!==0 || resizePending) return;
    pointer=event.pointerId; lastPoint=null;
    glass.setPointerCapture?.(pointer); wipe(event);
  });
  glass.addEventListener('pointermove',wipe);
  function lift(){pointer=lastPoint=null;}
  glass.addEventListener('pointerup',lift);
  glass.addEventListener('pointercancel',lift);
  glass.addEventListener('lostpointercapture',lift);
  dialog.querySelector('.storm-close').onclick=()=>dialog.close();
  doc.getElementById('clearSnow').onclick=clear;
  function cover(on){doc.dispatchEvent(new CustomEvent('wintercover',{detail:on}));}
  dialog.addEventListener('close',()=>{
    stop(); lift(); cover(false);
    dialog.classList.remove('departing','wiping','fast-scale');
    ledges=dust=mask=null;
    glass.width=glass.height=air.width=air.height=1;
  });
  doc.addEventListener('wintercompact',()=>{compact=true;});
  win.addEventListener('resize',()=>{resizePending=true;request();},{passive:true});
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden) stop(); else request();});
  motion.addEventListener?.('change',()=>{last=0;request();});

  win.UTGTWhiteout = {
    open(){
      if(doc.querySelector('dialog[open]') || !snow || !flakes || !S) return;
      doc.getElementById('stormHint').textContent=win.matchMedia('(pointer:coarse)').matches ?
        'Смахни снег пальцем' : 'Зажми и проведи мышью';
      resizePending=true;
      leaving=null; last=elapsed=0; deadline=duration;
      dialog.showModal();
      cover(true);
      // On slower phones let the close and clear controls appear before
      // measuring the ledges and preparing the first set of snow textures.
      if (compact && !motion.matches) raf=win.requestAnimationFrame(()=>{raf=0;request();});
      else request();
    }
  };
})(window, document);
