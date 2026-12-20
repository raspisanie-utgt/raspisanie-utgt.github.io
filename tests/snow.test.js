const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../site/snow.js');
const edge = (width = 334, left = 14, right = 18) =>
  ({ width, left, right, field: S.createField(width) });

test('round arc, not a rectangular shelf, catches the first descending flake', () => {
  const e = edge(100, 10, 20);
  assert.equal(S.arc(0,100,10,20),10);
  assert.equal(S.arc(2,100,10,20),4);
  assert.equal(S.arc(100,100,10,20),20);
  assert.equal(S.contact(2,-1,2,2,e),null);
  assert.equal(S.contact(2,2,2,6,e).t,.5);
  assert.equal(S.contact(0,-10,-1,3,e),null);
  assert.equal(S.grip(1,e),0);
  assert.equal(S.grip(98,e),0);
  assert.equal(S.grip(52,e),1);
});

test('visible pile catches a flake before it reaches the original edge', () => {
  const e = edge();
  S.impact(e.field,.5,4,8,e.width);
  const x = e.width/2, level = S.top(x,e);
  assert.ok(level < -2);
  assert.equal(S.contact(x,level-1,x,level+1,e).t,.5);
  assert.equal(S.contact(x,level+.1,x,2,e),null);
  assert.equal(S.contact(x,level+2,x,level-1,e),null);
  assert.equal(S.contact(44,-5,44,-1,e),null);
});

test('swept collision finds a summit even when both segment ends miss', () => {
  const e = edge(200);
  S.impact(e.field,.5,4,8,e.width);
  const hit = S.contact(70,-2.5,130,-2,e);
  assert.ok(hit && hit.x>86 && hit.x<100);
  assert.ok(Math.abs(S.top(hit.x,e) - (-2.5 + hit.t*.5)) < .07);
  assert.equal(S.contact(70,-8,130,-5,e),null);
});

test('a flake lands locally, independently of CSS width, without leaving an unpainted stripe', () => {
  for (const w of [45, 326, 740]) {
    const e = edge(w);
    S.impact(e.field,.42,2,7,w);
    const occupied = Array.from(e.field).filter(h=>h>.1).length * w / (e.field.length-1);
    assert.ok(occupied < 34, String(occupied));
    assert.ok(S.sample(e.field,.42)>1.65);
    assert.equal(S.sample(e.field,.88),0);
  }
});

test('the pile cannot grow through the label or beyond the rounded corner', () => {
  const e = edge(48, 18,18);
  for (let i=0;i<500;i++) S.impact(e.field,.5,2,4,48,.21);
  assert.ok(S.maxHeight(e.field)<=4.001);
  assert.equal(S.top(0,e),18);
  assert.equal(S.top(48,e),18);
  assert.ok(S.top(24,e)>=-4.001);
});

test('shaking only removes existing snow near the pointer, and melt reaches zero', () => {
  const e = edge();
  S.impact(e.field,.18,2,7,e.width);
  S.impact(e.field,.8,2,7,e.width);
  const before = S.sample(e.field,.8);
  const pieces = S.shake(e.field,.18,e.width);
  assert.ok(pieces.length>0);
  assert.ok(pieces.every(p => p.x<e.width/2 && p.amount>0 && p.amount<=p.height));
  assert.ok(S.sample(e.field,.18)<.35);
  assert.equal(S.sample(e.field,.8),before);
  S.melt(e.field,1); assert.ok(S.sample(e.field,.8)<before);
  assert.equal(S.melt(e.field,40),0);
});

test('flutter and drag depend on elapsed time and never stop a flake mid-air', () => {
  const path = hz => {
    const p = {x:38,y:0,r:2,speed:57,vy:57,vx:0,age:0,phase:0,frequency:1.55,
      spin:.25,angle:0,parallax:.85};
    for (let i=0;i<5*hz;i++) {
      const was = p.y;
      S.advance(p,1/hz,(i+1)/hz,1);
      assert.ok(p.y>was);
    }
    return p;
  };
  const low = path(20), high = path(120);
  assert.ok(Math.abs(low.x-high.x)<1.5 && Math.abs(low.y-high.y)<1);
  assert.ok(low.x!==38 && low.y>245 && low.y<325);
});

test('bounded work on a phone, low-memory desktop and 4k panel', () => {
  for (const [w,h,mem,cores] of [[393,851,8,8],[3440,1440,4,4],[3840,2160,16,12]]) {
    const b = S.budget(w,h,3,mem,cores);
    assert.ok(b.scale*b.scale*w*h<=1600001);
    assert.ok(b.count<=60 && b.debris<=24 && b.frameMs>=1000/30);
    assert.ok(S.createField(w).length<=257);
  }
});

test('powder and wind increase up to 100% without increasing collision work', () => {
  const total = w => w.powder.reduce((sum,n) => sum + n, 0);
  const still = S.snowfall(0), normal = S.snowfall(65), storm = S.snowfall(100);
  assert.equal(total(still) + still.amount, 0);
  assert.ok(total(storm) > 3 * total(normal));
  assert.ok(storm.speed > normal.speed * 1.4 && storm.wind > 70);
  for (let i=1; i<=100; i++) {
    const weather = S.snowfall(i);
    assert.ok(total(weather)>total(S.snowfall(i-1)));
    assert.ok(weather.amount<=1 && weather.powder.every(a=>a>=0 && a<=1));
  }
  const path = w => {
    const p = {x:0,y:0,r:2,speed:45,vy:0,vx:0,age:0,phase:0,frequency:1,
      spin:0,angle:0,parallax:1};
    for (let n=1; n<=90; n++) S.advance(p,1/30,n/30,0,w);
    return p;
  };
  assert.ok(path(storm).x > path(normal).x + 100);
  assert.ok(path(storm).y > path(normal).y * 1.4);
});

test('powder stays sparse on 4K while preserving the area covered in snow', () => {
  for (const [w,h] of [[320,568],[390,844],[1366,800],[2560,1440],[3840,2160]]) {
    const b = S.powderBudget(w,h);
    assert.ok(b.area <= 950001 && b.size >= 1);
    assert.ok(Math.abs(b.area*b.size*b.size - w*h) < 1);
    if (w*h < 950000) assert.equal(b.size,1);
  }
});

test('switch resampling once per slow viewport, never for a single dropped frame', () => {
  const slow = S.scaleGuard();
  for (const delta of [0,5,.05,.016,.016,.008,.033,.016,1]) assert.equal(slow(delta),false);
  for (let i=0; i<5; i++) assert.equal(slow(1/30),false);
  assert.equal(slow(1/30),true);
  assert.equal(slow(1/30),false);
  assert.equal(S.scaleGuard()(1/30),false);
});

test('recurring dropped frames count even when the next frame is on time', () => {
  const slow = S.scaleGuard();
  for (let i=1; i<=47; i++) assert.equal(slow(i%6===0 ? 1/30 : 1/60),false);
  assert.equal(slow(1/30),true);
  assert.equal(slow(1/30),false);
  const steady = S.scaleGuard();
  for (let i=0; i<240; i++) assert.equal(steady(i%10===0 ? 1/30 : 1/60),false);
});

test('a severely overloaded viewport can also enter compact mode after sustained stalls', () => {
  const slow = S.scaleGuard();
  for (const dt of [0, 3, .24, .016, .016, .75]) assert.equal(slow(dt),false);
  for (let i=0; i<2; i++) assert.equal(slow(.2),false);
  assert.equal(slow(.2),true);
  assert.equal(slow(.2),false);
});

test('paced flakes leave frames for scrolling and keep time on 60, 90 and 120 Hz displays', () => {
  for (const hz of [60,90,120]) {
    let last = 0, draws = 0, elapsed = 0;
    for (let frame=0; frame<=hz; frame++) {
      const time = Math.round(1000 + frame*1000/hz);
      if (!S.motionDue(last,time)) continue;
      if (last) elapsed += time-last;
      last = time;
      draws++;
    }
    assert.equal(draws,31); // first paint plus 30 steps
    assert.equal(elapsed,1000);
    assert.equal(S.motionDue(last,last+125),true);
  }
});

test('compact rendering reduces work while keeping the shower and snowstorm visible', () => {
  for (const [w,h] of [[320,568],[390,844],[915,412],[1366,768],[3840,2160]]) {
    const regular = S.budget(w,h,3,2,4), low = S.budget(w,h,3,2,4,true);
    assert.ok(low.count > 0 && low.count < regular.count && low.debris < regular.debris);
    assert.ok(low.scale < regular.scale && low.scale**2*w*h <= 420001);
    const full = S.powderBudget(w,h), light = S.powderBudget(w,h,true);
    assert.ok(light.area < full.area/2 && light.size > full.size);
    assert.ok(light.area * light.size**2 > .6*w*h);
    const storm = S.stormBudget(w,h,false), small = S.stormBudget(w,h,true);
    assert.ok(small.count > 0 && small.count < storm.count && small.count <= 320);
    assert.ok(small.radius > storm.radius);
  }
});
