'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {rooms}=require('../site/zachet/subjects.js');
const engine=require('../site/zachet/session.js');
const {pairs}=require('../tools/zachet-roster.cjs');
const groups=require('../site/zachet/roster.js');
const game=engine.profile(groups,'11-А','en','quick');

test('У каждого билета четыре разных варианта и объяснение',()=>{
  const texts=new Set();
  for(const subject of Object.values(engine.bank)){
    assert.ok(subject.questions.length>=3);
    for(const [text,a,b,c,d,why] of subject.questions){
      assert.ok(!texts.has(text));texts.add(text);
      assert.ok([text,a,b,c,d,why].every(v=>typeof v==='string'&&v.trim()));
      assert.equal(new Set([a,b,c,d]).size,4);
    }
  }
  assert.equal(new Set(rooms.map(r=>r.number)).size,rooms.length);
});

test('До кабинета нужно дойти. Ошибка меняет билет и сохраняет верный ответ',()=>{
  const s=game.fresh();
  assert.equal(game.answer(s,0),null);
  const t=s.tasks[0];
  assert.equal(rooms[t.room].building,0);
  game.arrive(s,t.room);
  const q=game.current(s);
  assert.equal(q.choices[q.answer],game.subjects[t.id].questions[t.deck[0]][1]);
  assert.ok(game.answer(s,q.answer).ok);
  const old=game.current(s);
  assert.equal(game.answer(s,(old.answer+1)%4).ok,false);
  assert.equal(t.correct,1);
  assert.equal(s.errors,1);
  assert.notEqual(game.current(s).text,old.text);
  assert.equal(game.answer(s,game.current(s).answer).complete,true);
  assert.equal(game.done(s),1);
  game.arrive(s,t.room);
  assert.equal(game.answer(s,0),null);
  assert.equal(game.done(s),1);
});

test('Кот помогает один раз в каждом корпусе. 50/50 не удаляет верный ответ',()=>{
  const s=game.fresh();
  assert.equal(game.cat(s),true);
  assert.equal(game.cat(s),false);
  assert.equal(game.useNote(s),false);
  game.arrive(s,s.tasks[0].room);
  assert.equal(game.useNote(s),true);
  const loaded=JSON.parse(JSON.stringify(s)),q=game.current(loaded);
  assert.ok(game.valid(loaded));
  assert.equal(q.remove.length,2);
  assert.equal(q.remove.includes(q.answer),false);
  assert.equal(game.answer(loaded,q.remove[0]),null);
  assert.equal(game.useNote(loaded),false);
  assert.equal(game.answer(loaded,q.answer).ok,true);
  assert.deepEqual(game.current(loaded).remove,[]);
  loaded.building=1;
  assert.equal(game.cat(loaded),true);
  assert.equal(loaded.notes,1);
});

test('50/50 не выдаёт ответ позицией, и два оставшихся варианта не меняются при загрузке',()=>{
  const visible=[0,0,0,0], incorrect=[0,0,0,0];
  for(let seed=1;seed<=256;seed++){
    const s=game.fresh(1,seed);
    game.arrive(s,s.tasks[0].room);
    game.cat(s);
    assert.ok(game.useNote(s));
    const q=game.current(s);
    assert.equal(new Set(q.remove).size,2);
    assert.ok(!q.remove.includes(q.answer));
    assert.deepEqual(game.current(JSON.parse(JSON.stringify(s))),q);
    for(let i=0;i<4;i++)if(!q.remove.includes(i)){
      visible[i]++;
      if(q.answer!==i)incorrect[i]++;
    }
  }
  assert.ok(visible.every(n=>n>0&&n<256));
  assert.ok(incorrect.every(n=>n>0));
});

test('Кабинеты не пересекаются и раунд можно пройти в любом порядке',()=>{
  for(let n=1;n<=40;n++){
    const s=game.fresh(n);
    assert.ok(game.valid(s));
    assert.deepEqual(s.tasks.map(t=>rooms[t.room].building),[0,0,1,1]);
    for(const i of [3,0,2,1]){
      const t=s.tasks[i];
      s.building=rooms[t.room].building;
      assert.equal(game.arrive(s,t.room),i);
      assert.equal(s.target,i);
      const q=game.current(s);
      game.answer(s,q.answer);
      assert.notEqual(q.text,game.current(s).text);
      const stamp=game.answer(s,game.current(s).answer);
      assert.equal(stamp.complete,true);
      assert.equal(stamp.finished,i===1);
      assert.ok(game.valid(s));
    }
    assert.equal(game.done(s),4);
  }
});

test('Повреждённое сохранение нельзя загрузить',()=>{
  assert.equal(game.valid(null),false);
  assert.equal(game.valid({round:1}),false);
  const bad=game.fresh();
  bad.tasks[1].room=bad.tasks[0].room;
  assert.equal(game.valid(bad),false);
  const second=game.fresh();
  second.tasks[3].order=[3,3,2,1];
  assert.equal(game.valid(second),false);
});

test('Обе подгруппы и оба режима используют свой состав и проходят до последней печати',()=>{
  const index=require('../data/groups/index.json');
  assert.deepEqual(Object.keys(groups),index.groups.map(g=>g.group));
  const covered=new Set();
  for(const [name,rows] of Object.entries(groups)){
    for(const [,topic] of rows){
      assert.ok(engine.bank[topic],name+' '+topic);
      covered.add(topic);
    }
    for(const lang of ['en','de']){
      const relevant=rows.filter(pair=>pair[1]!== (lang==='en'?'de':'en'));
      const teachers=new Set(relevant.map(pair=>pair[0]));
      for(const mode of ['quick','all']){
        const g=engine.profile(groups,name,lang,mode);
        const s=g.fresh(1,182045);
        assert.equal(s.tasks.length,mode==='all'?teachers.size:4);
        const seen=new Set();
        for(const t of s.tasks){
          const sub=g.subjects[t.id];
          assert.ok(relevant.some(([person,code])=>person===sub.teacher&&code===sub.topic));
          assert.ok(!seen.has(sub.teacher));seen.add(sub.teacher);
          s.building=rooms[t.room].building;
          g.arrive(s,t.room);
          for(let j=0;j<2;j++){
            const item=g.current(s);
            assert.equal(item.choices[item.answer],sub.questions[t.deck[0]][1]);
            assert.ok(g.answer(s,item.answer).ok);
            assert.ok(g.valid(s));
          }
        }
        if(mode==='all')assert.deepEqual(seen,teachers);
        assert.equal(g.done(s),g.count);
        assert.equal(g.score(s),1000);
      }
    }
  }
  assert.ok(covered.size>=60);
});

test('Отдельные преподаватели для двух языков, никаких выдуманных назначений',()=>{
  const pair=pairs({subject:'Иностранный язык (английский) / Иностранный язык (немецкий)',
    teacher:'Баякчан Л.А. / Хаменева И.И.'});
  assert.deepEqual(pair,[['Баякчан Л.А.','en'],['Хаменева И.И.','de']]);
  assert.ok(pair.every(([who,code])=>groups['21-С'].some(p=>p[0]===who&&p[1]===code)));
  assert.equal(pairs({teacher:'',subject:'Разговоры о важном'}).length,0);
  assert.throws(()=>pairs({teacher:'Хаменева И.И.',subject:'Иностранный язык (английский) / Иностранный язык (немецкий)'}));
  assert.equal(engine.canonical(' 31a ',groups),'31-А');
  assert.equal(engine.canonical('41–С',groups),'41-С');
  assert.equal(engine.canonical('__proto__',groups),null);
  assert.equal(engine.profile(groups,'51-А','en','quick'),null);
});

test('У разных групп, подгрупп и режимов раздельный прогресс',()=>{
  const s=game.fresh();
  game.arrive(s,s.tasks[0].room);
  game.answer(s,game.current(s).answer);
  assert.equal(s.tasks[0].correct,1);
  for(const args of [['11-П','en','quick'],['11-А','de','quick'],['11-А','en','all']])
    assert.equal(engine.profile(groups,...args).valid(s),false);
  assert.equal(game.valid(JSON.parse(JSON.stringify(s))),true);
});

test('Вызов сам задаёт группу, подгруппу, режим, маршрут и счёт, в том числе нулевой',()=>{
  const ref='group=31-А&lang=de&mode=all&run=zz&points=0';
  const parse=query=>engine.invitation(new URLSearchParams(query),groups);
  assert.deepEqual(parse(ref),{seed:1295,points:0});
  assert.deepEqual(parse(ref.replace('points=0','points=1000')),{seed:1295,points:1000});
  for(const name of ['group','lang','mode','run','points']){
    const params=new URLSearchParams(ref);
    params.append(name,params.get(name));
    assert.equal(parse(params),null);
    params.delete(name);
    assert.equal(parse(params),null);
  }
  for(const value of ['','-1','1e2','7','1010','9.5',' 80','0x64'])
    assert.equal(parse(ref.replace('points=0','points='+value)),null);
  for(const value of ['','0','zzzzzzz','?','-8'])
    assert.equal(parse(ref.replace('run=zz','run='+value)),null);
  for(const invalid of ['group=91-Ф','mode=wrong','lang=es']){
    const params=new URLSearchParams(ref);
    params.set(...invalid.split('='));
    assert.equal(parse(params),null);
  }
});

test('Ссылка повторяет маршрут и билеты независимо от номера раунда и порядка посещения',()=>{
  const first=game.fresh(1,98452),second=game.fresh(7,98452);
  assert.deepEqual(first.tasks,second.tasks);
  game.arrive(first,first.tasks[0].room);
  game.answer(first,(game.current(first).answer+1)%4);
  first.tasks[0].hint=true;
  const empty=rooms.findIndex((r,i)=>!r.building&&!first.tasks.some(t=>t.room===i));
  game.arrive(first,empty);game.arrive(first,empty);
  assert.equal(game.score(first),920);
  for(const s of [first,second]){
    game.arrive(s,s.tasks[1].room);
    game.answer(s,game.current(s).answer);
  }
  assert.deepEqual(game.current(first),game.current(second));
});

test('Старая зачётка 11-А сохраняет печати, текущий билет и котов только у прежней группы',()=>{
  const s={round:1,target:1,building:0,visits:[1,2],pos:[2,-1],notes:1,cats:[true,false],errors:0,
    tasks:[0,1,3,4].map((id,i)=>({id,room:[1,2,7,10][i],correct:i?0:2,seen:i<2,hint:false,half:false,
      order:[3,0,1,2],deck:i?[5,6,0,1,2,3,4]:[0,1,2,3,4]}))};
  const moved=game.migrate(s);
  assert.equal(game.done(moved),1);
  assert.deepEqual(moved.cats,s.cats);
  assert.equal(game.current(moved).text,engine.bank.math.questions[5][0]);
  assert.equal(engine.profile(groups,'21-Д','en','quick').migrate(s),null);
});
