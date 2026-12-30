/* The game runs separately from the timetable and never calls its network APIs. */
(()=>{
  'use strict';
  if(typeof Roster==='undefined'||typeof QuestEngine==='undefined'||!QuestEngine||
     typeof Pixels==='undefined'||!getComputedStyle(document.documentElement).getPropertyValue('--base'))return;
  const {rooms}=Campus;
  const $=id=>document.getElementById(id);
  const icon=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
  const safe=value=>String(value).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const prefix='utgt-zachet-v2',legacy='utgt-zachet-v1';
  const soundKey=legacy+'-sound';
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const ctx=$('actors').getContext('2d'), scene=$('scene').getContext('2d');
  const dialog=$('dialog'),content=$('content'),main=document.querySelector('main');
  const uri=new URL(location.href),query=uri.searchParams;
  // Keep the selected group and date when the player came from the timetable.
  // A shared challenge or a third-party page must not change the back link.
  if(document.referrer&&/^https?:$/.test(uri.protocol)){
    const back=document.querySelector('header a'),home=new URL(back.href);
    const from=new URL(document.referrer);
    if(from.origin===home.origin&&(from.pathname===home.pathname||from.pathname===home.pathname+'index.html')){
      back.href=from.href;
    }
  }
  // Use memory only if storage is unavailable. A cached successful read
  // would hide a newer save made by another tab.
  const memory=new Map();
  let lastSave=null,personal=null;
  let s,Session,subjects,duel=null,choice={},sound=false,ac,frame=0,route=null,blink=0,tip=0,focusBefore=null,view='',paper=null,rendered=-1;
  let lit=null;
  function read(k){
    if(memory.has(k))return memory.get(k);
    try{return localStorage.getItem(k)}catch(_){return null}
  }
  function keep(k,value){
    try{localStorage.setItem(k,value);memory.delete(k)}
    catch(_){memory.set(k,value);$('temporary').hidden=false}
  }
  function parsed(k){
    try{return JSON.parse(read(k))}catch(_){return null}
  }
  const gameKey=(engine,challenge)=>prefix+':'+engine.key+(challenge?':challenge:'+challenge.seed.toString(36):'');
  function stored(engine,challenge){
    const val=parsed(gameKey(engine,challenge))||
      (challenge?parsed(gameKey(engine,null)+':challenge'):null);
    if(engine.valid(val)&&(!challenge||val.seed===challenge.seed))return val;
    return !challenge&&!val?engine.migrate(parsed(legacy)):null;
  }
  function syncSave(){
    if(!s)return false;
    const raw=read(gameKey(Session,duel));
    if(!raw||raw===lastSave)return false;
    let update;
    try{update=JSON.parse(raw)}catch(_){return false}
    if(!Session.valid(update)||(duel&&duel.seed!==update.seed))return false;
    stop();quiet();
    if(dialog.open)dialog.close();
    view='';paper=null;s=update;lastSave=raw;
    if(main.hidden)updateChoice();
    else{
      refresh();
      tell('Зачётка обновлена','Продолжаем с того же места, что и в другой вкладке.',true);
    }
    return true;
  }
  function save(){
    // The storage event may still be queued when a background tab resumes.
    if(syncSave())return false;
    const raw=JSON.stringify(s);
    if(raw!==lastSave)keep(gameKey(Session,duel),raw);
    lastSave=raw;
    return true;
  }
  window.addEventListener('storage',e=>{
    if(s&&e.key===gameKey(Session,duel))syncSave();
    else if(main.hidden&&e.key?.startsWith(prefix+':'))updateChoice();
  });
  window.addEventListener('pageshow',syncSave);
  function address(engine,challenge){
    const next=new URL(location.href);
    next.search='';next.hash='';
    next.searchParams.set('group',engine.group);
    next.searchParams.set('lang',engine.lang);
    next.searchParams.set('mode',engine.mode);
    if(challenge){
      next.searchParams.set('run',challenge.seed.toString(36));
      next.searchParams.set('points',String(challenge.points));
    }
    return next;
  }
  function switchTo(engine,challenge=null){
    if(!engine)return;
    stop();quiet();
    Session=engine;subjects=engine.subjects;duel=challenge;
    lastSave=read(gameKey(engine,challenge));
    s=stored(engine,challenge)||engine.fresh(1,challenge?.seed);
    if(!duel){personal=engine;keep(prefix+':profile',engine.key)}
    if(location.protocol!=='file:'){
      try{history.replaceState(null,'',address(engine,challenge))}catch(_){}
    }
    // Do not fill storage with unopened, untouched challenges.
    if(!challenge||lastSave||s.visits.length||s.cats.some(Boolean)||s.tasks.some(t=>t.hint))save();
    $('inviteError').hidden=true;
    $('duelInfo').textContent=duel?'Цель — больше '+duel.points+' из 1000 очков.':'';
    if(duel?.points===1000)$('duelInfo').textContent='Повтори идеальный результат — 1000 очков.';
    showGame();
  }
  function showGame(){
    $('picker').hidden=true;main.hidden=false;
    document.title=Session.group+' · Зачётный квест · УТЖТ';
    $('badge').hidden=false;$('badge').querySelector('span').textContent=Session.group;
    $('badge').setAttribute('aria-label','Сменить группу или режим. Сейчас '+Session.group);
    $('duel').hidden=!duel;
    $('new').hidden=!!duel;
    document.body.classList.toggle('marathon',Session.count>5);
    $('badge').title='Сменить группу, язык или режим';
    window.scrollTo(0,0);
    refresh();
  }
  function setup(group,lang,mode){
    stop();quiet();main.hidden=true;$('duel').hidden=true;
    document.title='Выбери группу · Зачётный квест';
    choice={group,lang,mode};
    $('badge').hidden=!s;
    if(s){
      $('badge').querySelector('span').textContent='К игре';
      $('badge').setAttribute('aria-label','Вернуться к игре');
      $('badge').title='Вернуться к игре без изменений';
    }
    $('groups').innerHTML=[...new Set(Object.keys(Roster).map(g=>g[0]))].sort().map(year=>
      '<div class="groupSet" role="group" aria-label="'+year+' курс"><div class="label">'+year+' курс</div><div class="groupRow">'+
      Object.keys(Roster).filter(g=>g[0]===year).map(g=>'<button data-group="'+safe(g)+'">'+safe(g)+'</button>').join('')+'</div></div>').join('');
    $('picker').hidden=false;
    const c=$('illustration').getContext('2d');
    Pixels.landscape(c,0,rooms);Pixels.hero(c,121,146);Pixels.cat(c,174,225);
    updateChoice();
    window.scrollTo(0,0);
    if(s)$('pickTitle').focus({preventScroll:true});
  }
  function updateChoice(){
    for(const key of ['group','mode','lang']){
      $('picker').querySelectorAll('[data-'+key+']').forEach(el=>{
        el.setAttribute('aria-pressed',String(el.dataset[key]===choice[key]));
      });
    }
    const {group,lang,mode}=choice;
    const engine=group?QuestEngine.profile(Roster,group,lang,mode):null;
    const saved=engine&&stored(engine,null);
    $('marathonSize').textContent=engine?'Весь состав · '+engine.staffSize:'Все преподаватели';
    $('play').disabled=!engine;
    $('play').querySelector('span').textContent=engine?(saved?'Продолжить · ':'Играть за ')+group:'Выбери группу';
    $('pickNote').textContent=saved?'В зачётке '+engine.done(saved)+' из '+engine.count+'. Можно начать заново на карте.':
      engine?'В раунде '+engine.count+(engine.count===4?' зачёта.':' зачётов.')+' Два верных ответа на каждый.':'Прогресс каждой группы сохраняется отдельно.';
  }
  $('picker').onclick=e=>{
    const button=e.target.closest('button');
    if(!button||button.disabled)return;
    if(button.id==='play'){
      switchTo(QuestEngine.profile(Roster,choice.group,choice.lang,choice.mode));
      $('badge').focus({preventScroll:true});return;
    }
    for(const k of ['group','lang','mode'])if(button.dataset[k]){
      choice[k]=button.dataset[k];updateChoice();return;
    }
  };
  $('badge').onclick=()=>main.hidden?showGame():setup(Session.group,Session.lang,Session.mode);
  function leaveChallenge(){
    if(dialog.open)dialog.close();
    switchTo(personal||Session);
  }
  $('leave').onclick=leaveChallenge;
  sound=read(soundKey)==='on';
  function start(){
    const [prev,prevLang,prevMode]=(read(prefix+':profile')||'').split(':');
    const getGroup=value=>QuestEngine.canonical(value,Roster);
    personal=QuestEngine.profile(Roster,prev,prevLang,prevMode);
    const group=query.has('group')?getGroup(query.get('group')):
      getGroup(prev)||getGroup(read('utgt-group'))||getGroup(read('utgt-home-group'));
    const lang=['en','de'].includes(query.get('lang'))?query.get('lang'):
      group===prev&&prevLang==='de'?'de':group===prev&&prevLang==='en'?'en':
        read('utgt-lang')==='немецкий'?'de':'en';
    const mode=(query.get('mode')||(group===prev?prevMode:null))==='all'?'all':'quick';
    const hasInvite=query.has('run')||query.has('points');
    const challenge=hasInvite?QuestEngine.invitation(query,Roster):null;
    const engine=group&&QuestEngine.profile(Roster,group,lang,mode);
    if(hasInvite&&!challenge){
      $('inviteError').hidden=false;
      setup(getGroup(prev)||group,personal?.lang||lang,personal?.mode||mode);
    }else if(!engine||query.get('pick')==='1')setup(group,lang,mode);
    else switchTo(engine,challenge);
  }
  function toggleSoundLabel(){
    $('sound').querySelector('use').setAttribute('href',sound?'#loud':'#muted');
    $('sound').setAttribute('aria-label',sound?'Выключить звук':'Включить звук');
    $('sound').title=$('sound').getAttribute('aria-label');
  }
  // Short, local sound effects. No audio files, no background track.
  function fx(kind){
    if(!sound||document.hidden)return;
    try{
      if(!ac)ac=new AudioContext();
      if(ac.state==='suspended')ac.resume().catch(()=>{});
      const t=ac.currentTime;
      const [from,to,duration]=({door:[140,83,.09],yes:[560,1120,.14],no:[200,79,.16],stamp:[125,41,.19],cat:[520,960,.16],clue:[410,600,.08]})[kind];
      const osc=ac.createOscillator(),gain=ac.createGain();
      osc.type=kind==='stamp'||kind==='door'?'triangle':'sine';
      osc.frequency.setValueAtTime(from,t);osc.frequency.exponentialRampToValueAtTime(to,t+duration*.8);
      gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(kind==='stamp'?.20:.079,t+.008);
      gain.gain.exponentialRampToValueAtTime(.0001,t+duration);
      osc.connect(gain);gain.connect(ac.destination);osc.start(t);osc.stop(t+duration+.01);
    }catch(_){sound=false;toggleSoundLabel()}
  }
  $('sound').onclick=()=>{
    sound=!sound;fx('clue');toggleSoundLabel();
    keep(soundKey,sound?'on':'off');
  };
  const task=()=>s.tasks[s.target];
  const roomOf=()=>rooms[task().room];
  const full=()=>Session.done(s)===Session.count;
  const fmtFloor=r=>r.floor==='Цоколь'?'цоколь':r.floor;
  function avatar(root,id){
    const c=root.querySelector('.avatar');
    if(c)Pixels.portrait(c.getContext('2d'),subjects[id].portrait);
  }
  function sight(){
    const t=task(),sub=subjects[t.id],r=roomOf(),finished=full();
    const label=finished?'Зачётка заполнена':(duel?'Вызов · ':Session.mode==='all'?'Марафон · ':'')+(t.seen?'Кабинет найден':'Кого ищем');
    let clue=finished?'Все печати на месте.':t.seen||t.hint?fmtFloor(r)+', '+r.wing+' · кабинет '+r.number:r.clue;
    if(!finished && s.building!==r.building)clue='Нажми на его название над картой.';
    $('mission').innerHTML='<div class="person"><canvas class="avatar" width="40" height="40" aria-hidden="true"></canvas>'+
      '<div class="who"><div class="tag">'+label+'</div><h2>'+(finished?'Сессия закрыта!':safe(sub.teacher))+'</h2>'+
      '<p>'+(finished?'Можно отдыхать':safe(sub.name)+' · '+t.correct+' из 2')+'</p></div></div>'+
      '<div class="detail">'+icon(finished?'check':'pin')+'<span>'+(finished?'':'<b>Корпус '+(r.building+1)+'.</b> ')+safe(clue)+'</span></div>';
    avatar($('mission'),t.id);
    for(const i of [0,1]){
      $('b'+i).setAttribute('aria-pressed',String(i===s.building));
      $('b'+i).classList.toggle('goal',!finished&&r.building===i);
    }
    const label2=finished?'Итоги':r.building!==s.building?'В корпус '+(r.building+1):t.hint||t.seen?'Войти в '+r.number:'Подсказка';
    for(const btn of [$('hint'),$('hintMobile')]){
      btn.querySelector('span').textContent=label2;
      btn.querySelector('use').setAttribute('href',finished?'#check':t.hint||t.seen||r.building!==s.building?'#right':'#clue');
    }
    $('score').textContent=Session.done(s)+'/'+Session.count;
    $('ledger').innerHTML=bookRows(false)+'<small class="book-tip">'+(finished?'Зачётка заполнена.':'Выбери предмет, чтобы сменить цель.')+'</small>';
    $('perks').innerHTML=icon('note')+'Шпаргалки · '+s.notes;
    $('perks').setAttribute('aria-label','Шпаргалки, осталось '+s.notes+'. Как получить?');
    $('cat').setAttribute('aria-label',s.cats[s.building]?'Кот уже дал шпаргалку':'Погладить кота');
    $('cat').title=$('cat').getAttribute('aria-label');
  }
  function bookRows(modal){
    return '<div class="booktitle"><span '+(modal?'id="modalHeading"':'')+'><img class="pixel" alt="" src="book.svg">Зачётка</span><b>'+Session.done(s)+'/'+Session.count+'</b></div>'+
      s.tasks.map((t,i)=>{
        const sub=subjects[t.id],earned=t.correct===2,now=i===s.target&&!earned;
        const dots='<span class="dots" aria-label="Правильных ответов '+t.correct+' из 2"><i class="'+(t.correct?'yes':'')+'"></i><i></i></span>';
        return '<button class="course '+(now?'now':'')+'" data-task="'+i+'" '+(earned?'disabled':now?'aria-current="true"':'')+'>'+
          '<span class="num" aria-hidden="true">'+(now?'▸':'0'+(i+1))+'</span><span><span class="name">'+safe(sub.name)+'</span><small>'+safe(sub.teacher)+'</small></span>'+
          (earned?'<span class="stamp">Зачтено</span>':dots)+'</button>';
      }).join('');
  }
  function book(){
    modal('book','<div class="ledger">'+bookRows(true)+'</div><p>'+(full()?'Все зачёты получены.':'Выбери предмет, чтобы искать этого преподавателя.')+'</p>');
  }
  function choose(i){
    if(!Session.selectTask(s,i))return;
    if(dialog.open)dialog.close();
    stop();quiet();if(!save())return;refresh();fx('door');
  }
  function quiet(){clearTimeout(tip);$('bubble').hidden=true;}
  function tell(title,text,above=false){
    quiet();$('bubble').classList.toggle('up',above);$('bubble').hidden=false;
    $('notice').innerHTML='<b>'+safe(title)+'</b>'+safe(text);
    tip=setTimeout(quiet,5400);
  }
  $('closeTip').onclick=quiet;
  function modal(name,body){
    stop();quiet();clearTimeout(blink);
    view=name;dialog.className=name+'-dialog';
    content.innerHTML=body;
    if(!dialog.open){focusBefore=document.activeElement;dialog.showModal()}
    dialog.scrollTop=0;
    $('dismiss').focus({preventScroll:true});
  }
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    view='';paper=null;if(!main.hidden)refresh();
    if(focusBefore?.isConnected)focusBefore.focus({preventScroll:true});
    focusBefore=null;
  });
  $('dismiss').onclick=()=>dialog.close();
  $('help').onclick=()=> {
    modal('help','<h2 class="dialogtitle" id="modalHeading">Как играть</h2>'+
      '<div class="helpRow">'+icon('pin')+'<p>Ищи преподавателя по обстановке. Нажми на дверь, и студент сам пойдёт туда.</p></div>'+
      '<div class="helpRow">'+icon('book')+'<p>В быстрой игре найди четырёх преподавателей. В марафоне найди всех, кто ведёт пары у твоей подгруппы. Для зачёта нужны два верных ответа. После ошибки можно пересдать. В зачётке можно выбрать другой предмет.</p></div>'+
      '<div class="helpRow"><canvas id="helpCat" width="26" height="18"></canvas><p>Погладь рыжего кота у входа в каждом корпусе. За это он даст шпаргалку, которая уберёт два неверных варианта.</p></div>'+
      '<div class="helpRow">'+icon('clue')+'<p>Заблудился? Подсказка покажет нужный кабинет.</p></div>'+
      '<p><small>В начале 1000 очков. Ошибка стоит 50, подсказка — 20, каждый лишний кабинет — 10. За шпаргалку очки не снимаются. После финиша можно скопировать ссылку с маршрутом и счётом для друга.</small></p>'+
      '<p><small>С клавиатуры — стрелки и Enter, в вопросах — цифры 1–4.</small></p>'+
      '<p><small>Предметы и преподаватели — из расписания группы. Кабинеты и зачёты игровые. Прогресс хранится на устройстве. В ссылке на вызов будут группа, язык, режим, код маршрута и счёт.</small></p>'+
      action('close','Понятно'));
    Pixels.cat($('helpCat').getContext('2d'),11,17);
  };
  function action(id,text,sym='right'){
    return '<button type="button" class="call gold" data-act="'+id+'">'+safe(text)+icon(sym)+'</button>';
  }
  function newGame(){
    if(duel)return leaveChallenge();
    const round=s.round+1;s=Session.fresh(round);if(!save())return;quiet();
    if(dialog.open)dialog.close();
    refresh();fx('clue');
  }
  $('new').onclick=()=>{
    if(duel)return leaveChallenge();
    if(full())return newGame();
    modal('new','<h2 id="modalHeading" class="dialogtitle">Начать заново?</h2><p>Текущая зачётка обнулится. В новом раунде изменятся предметы или кабинеты.</p>'+
      action('restart','Новый раунд','retry')+'<button class="call" data-act="close">Продолжить игру</button>');
  };
  $('bookBtn').onclick=book;
  $('ledger').onclick=e=>{const b=e.target.closest('[data-task]');if(b)choose(+b.dataset.task)};
  // Corridor movement
  function spot(id){
    if(id===-1)return s.building?[120,202,2]:[120,146,1];
    return [id%2?179:61,90+rooms[id].row*56,rooms[id].row];
  }
  function position(){return spot(s.pos[s.building])}
  const reduce=()=>motion.matches||!!navigator.connection?.saveData;
  function paint(x,y,step=0,right=true,walk=false,nap=false){
    ctx.clearRect(0,0,240,236);
    for(let i=6*s.building;i<6*s.building+6;i++){
      const t=s.tasks.find(t=>t.room===i);
      const mark=t?.correct===2?'done':t?.hint?'hint':t?.seen?'found':s.visits.includes(i)?'empty':'';
      const [dx,dy]=spot(i);
      if(mark)Pixels.marker(ctx,dx+(i%2?-21:21),dy-39,mark);
    }
    const stroked=s.cats[s.building];
    Pixels.cat(ctx,s.building?67:174,225,nap||stroked,nap);
    Pixels.hero(ctx,x,y,step,right,walk);
    if(!walk&&s.pos[s.building]===-1)Pixels.marker(ctx,x,y-40,'hero');
  }
  function idle(){
    clearTimeout(blink);
    if(main.hidden||route||dialog.open||document.hidden)return;
    const [x,y]=position();paint(x,y,0,x<=120);
    if(reduce())return;
    blink=setTimeout(()=>{
      if(route||dialog.open||document.hidden)return;
      paint(x,y,0,x<=120,false,true);blink=setTimeout(idle,350);
    },3100);
  }
  function drawBuilding(){
    if(rendered===s.building)return;
    rendered=s.building;
    $('cat').style.left=s.building?'19.5%':'64%';
    Pixels.landscape(scene,s.building,rooms);
    $('doors').innerHTML='';
    for(let i=6*s.building;i<6*s.building+6;i++){
      const el=document.createElement('button');
      el.className='door '+(i%2?'right':'left');el.dataset.room=i;
      el.style.top=(44+56*rooms[i].row)/236*100+'%';
      el.onclick=()=>walk(i);$('doors').append(el);
    }
  }
  function refresh(){
    sight();drawBuilding();
    const t=task();
    lit=!full()&&roomOf().building===s.building&&(t.hint||t.seen)?t.room:null;
    $('doors').querySelectorAll('button').forEach(el=>{
      const i=+el.dataset.room,r=rooms[i],known=s.tasks.find(a=>a.room===i&&a.seen);
      el.classList.toggle('lit',lit===i);
      const who=known?subjects[known.id].teacher:s.visits.includes(i)?'Пусто':'';
      el.setAttribute('aria-label','Кабинет '+r.number+', '+r.floor+', '+r.prop+(who?'. '+who:'')+(i===lit?'. Цель':''));
    });
    $('instructionText').textContent=full()?'Зачётка заполнена!':roomOf().building!==s.building?
      'Переключись на корпус '+(roomOf().building+1):lit!==null?'Открой выделенный кабинет':'Нажми на дверь, чтобы войти';
    idle();
  }
  function stop(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;route=null;clearTimeout(blink);
    if(s&&rendered===s.building){const [x,y]=position();paint(x,y,0,x<=120)}
  }
  function visitBuilding(b){
    if(s.building===b)return;
    stop();quiet();s.building=b;if(!save())return;refresh();fx('door');
  }
  $('b0').onclick=()=>visitBuilding(0);
  $('b1').onclick=()=>visitBuilding(1);
  function walk(id){
    if(dialog.open||rooms[id].building!==s.building)return;
    if(full())return finish();
    if(route)stop();
    quiet();clearTimeout(blink);
    const start=position(),end=spot(id);
    if(reduce()||s.pos[s.building]===id)return enter(id);
    const path=[start];
    const landing=r=>[r===1?102:137,90+56*r];
    if(start[2]!==end[2]){
      const step=Math.sign(end[2]-start[2]);
      for(let r=start[2];r!==end[2]+step;r+=step)path.push(landing(r));
    }
    path.push(end);
    const lens=path.slice(1).map((b,i)=>Math.hypot(path[i][0]-b[0],path[i][1]-b[1]));
    const total=lens.reduce((a,b)=>a+b,0),duration=Math.min(1050,Math.max(330,total*5.2));
    route={id,path};let t0;
    function tick(now){
      if(!route||route.id!==id)return;
      if(t0===undefined)t0=now;
      const elapsed=now-t0;
      if(elapsed>=duration){frame=0;route=null;enter(id);return}
      let d=total*(elapsed/duration),i=0;
      while(i<lens.length-1&&d>lens[i]){d-=lens[i++];}
      const u=d/(lens[i]||1),from=path[i],to=path[i+1];
      paint(from[0]+u*(to[0]-from[0]),from[1]+u*(to[1]-from[1]),Math.floor(elapsed/72),to[0]>=from[0],true);
      frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
  }
  function hint(){
    if(full())return finish();
    const t=task(),r=roomOf();
    if(s.building!==r.building)return visitBuilding(r.building);
    if(t.hint||t.seen)return walk(t.room);
    stop();quiet();t.hint=true;if(!save())return;refresh();fx('clue');
  }
  $('hint').onclick=hint;$('hintMobile').onclick=hint;
  const emptyLines=[
    'Часы спешат, а ты успеваешь.', 'Системники гудят, но преподавателя нет.',
    'На доске мелом дописали «Пять!».', 'Мяч есть. Преподавателя нет.',
    'Аптечка на месте. Тут больше никого.', 'Под ёлкой лежит пустая зачётка.',
    'В наушниках тишина.', 'Кто-то забыл закладку на странице 42.',
    'Глобус крутится сам по себе.', 'Здесь остались одни древние греки.',
    'Зелёный! Следуй дальше.', 'Лампочка горит. В кабинете пусто.'
  ];
  function enter(id){
    const i=Session.arrive(s,id);
    if(!save())return;
    refresh();fx('door');
    if(i===-1){
      let r=roomOf(),near='Ищи в корпусе '+(r.building+1)+'.';
      if(r.building===s.building){
        const d=rooms[id].row-r.row;
        near=d===0?'Попробуй дверь напротив.':Math.abs(d)===2?(d>0?'Поднимись на два этажа.':'Спустись на два этажа.'):(d>0?'Поднимись на этаж.':'Спустись на этаж.');
      }
      tell('Кабинет '+rooms[id].number,emptyLines[id]+' '+near,rooms[id].row!==0);
    }else if(s.tasks[i].correct===2){
      tell('Здесь уже зачтено',subjects[s.tasks[i].id].name+' — печать в зачётке.',rooms[id].row!==0);
    }else quiz();
  }
  $('perks').onclick=()=>{
    const b=s.cats.indexOf(false);
    const clue=!s.cats[s.building]?'Погладь рыжего кота в снегу перед зданием.':
      b!==-1?'Ещё один кот живёт у корпуса '+(b+1)+'.':'Ты уже нашёл обоих котов.';
    tell('Шпаргалка 50/50',clue+' В билете она уберёт два неверных варианта.',true);
  };
  $('cat').onclick=()=>{
    stop();idle();
    if(Session.cat(s)){
      if(!save())return;
      refresh();fx('cat');
      tell('Мяу! +1 шпаргалка','В билете нажми «50/50». Два неверных ответа исчезнут.',true);
    }else tell('Мур-р-р…','Этот кот уже помог. Пусть поспит.',true);
  };
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){stop();quiet()}else if(!syncSave())idle();
  });
  if(motion.addEventListener)motion.addEventListener('change',()=>{stop();idle()});
  // Tickets
  function quiz(){
    const t=task(),sub=subjects[t.id],q=Session.current(s);
    paper=q;
    const canUse=s.notes>0&&!t.half;
    const noteTitle=canUse?'Убрать два неверных варианта':t.half?'Шпаргалка использована':'Погладь кота у входа, чтобы получить шпаргалку';
    const choices=q.choices.map((txt,i)=>'<button data-answer="'+i+'" class="opt'+(q.remove.includes(i)?' dim':'')+'"'+
      (q.remove.includes(i)?' disabled':'')+'><b>'+(i+1)+'</b><span>'+safe(q.remove.includes(i)?'—':txt)+'</span></button>').join('');
    modal('quiz','<div class="modalhead"><canvas width="40" height="40" class="avatar" aria-hidden="true"></canvas>'+
        '<div><h2 id="modalHeading">'+safe(sub.teacher)+'</h2><p>'+safe(sub.name)+' · ауд. '+rooms[t.room].number+'</p></div></div>'+
        '<div class="quizline"><b>Верно '+t.correct+' из 2</b>'+
        '<button class="noteAction" data-act="note" title="'+noteTitle+'" aria-label="'+noteTitle+'" '+(canUse?'':'disabled')+'>'+icon('note')+
        (t.half?'Использовано':'50/50 · '+s.notes)+'</button></div>'+
        '<div class="question">'+safe(q.text)+'</div><div class="answers">'+choices+'</div><div id="reply" aria-live="polite"></div>');
    avatar(content,t.id);
  }
  function submit(slot){
    if(view!=='quiz'||!paper)return;
    const q=paper,t=task(),a=Session.answer(s,slot);
    if(!a)return;
    paper=null;
    if(!save())return;
    sight();
    const sub=subjects[t.id];
    if(a.complete){
      fx('stamp');
      modal('stamp','<div class="endcard"><div class="tag">Зачёт '+Session.done(s)+' из '+Session.count+'</div>'+
        '<h2 id="modalHeading">Есть печать!</h2><div class="receipt"><strong>'+safe(sub.name)+'</strong>'+safe(sub.teacher)+
        '<div><span class="stamp">Зачтено</span></div></div><p>'+(a.finished?'Последний зачёт получен!':
          'Дальше — '+safe(subjects[task().id].teacher)+'. Корпус '+(roomOf().building+1)+'.')+'</p>'+
        action(a.finished?'finish':'close',a.finished?'Итоги сессии':'Продолжить поиск')+'</div>');
      return;
    }
    view='reply';fx(a.ok?'yes':'no');
    const btns=content.querySelectorAll('.opt');
    btns.forEach((b,i)=>{
      b.disabled=true;
      const correct=i===q.answer;
      b.classList.add(correct?'yes':i===slot?'no':'dim');
      if(correct||i===slot)b.insertAdjacentHTML('beforeend',icon(correct?'check':'x'));
    });
    content.querySelector('.noteAction').disabled=true;
    content.querySelector('.quizline b').textContent='Верно '+t.correct+' из 2';
    $('reply').innerHTML='<div class="reply'+(a.ok?'':' wrong')+'"><strong>'+(a.ok?'Верно!':'Пока мимо')+'</strong><p>'+
      safe(q.explanation)+'</p></div>'+action('next',a.ok?'Следующий вопрос':'Пересдать');
    const next=content.querySelector('[data-act="next"]');
    next.focus({preventScroll:true});next.scrollIntoView({block:'nearest'});
  }
  function finish(){
    if(!full())return;
    const title=s.errors?'Сессия закрыта!':'Без единой ошибки!';
    const max=Session.count*2,points=Session.score(s);
    const gameResult=duel?(points===duel.points?'Ничья!':points>duel.points?'Ты выиграл!':'Соперник впереди.')+' '+points+' против '+duel.points+'.':
      points+' из 1000 очков';
    modal('finish','<div class="endcard"><canvas id="win" aria-hidden="true" width="82" height="42"></canvas>'+
      '<div class="tag">'+Session.group+' · Все зачёты получены</div><h2 id="modalHeading">'+title+'</h2>'+
      '<p class="resultScore">'+gameResult+'</p><div class="stats">'+
      '<span><b>'+max+' из '+(max+s.errors)+'</b>Верно</span><span><b>'+s.visits.length+'/12</b>Кабинеты</span>'+
      '<span><b>'+s.cats.filter(Boolean).length+'/2</b>Коты</span></div>'+
      (s.legacy||location.protocol==='file:'?'':'<button class="call" data-act="challenge">'+icon('note')+'Скопировать вызов другу</button>'+
       '<div id="copyMessage" aria-live="polite">Другу достанутся те же кабинеты и вопросы.</div>')+
      action('restart',duel?'В свою игру':'Сыграть ещё','retry')+'<button class="linkButton" data-act="close">На карту</button></div>');
    const c=$('win').getContext('2d');Pixels.hero(c,32,38);Pixels.cat(c,55,38);
    for(let i=0;i<22;i++){
      c.fillStyle=['#ffe477','#78f7c5','#f393a5'][i%3];
      const x=(i*17+2)%82,y=i*11%31;
      if(x<21||x>44&&y<18||x>67)c.fillRect(x,y,2,2);
    }
  }
  async function copyChallenge(){
    if(!full()||s.legacy||view!=='finish')return;
    const url=address(Session,{seed:s.seed,points:Session.score(s)}).href;
    const msg=$('copyMessage');
    try{
      await navigator.clipboard.writeText(url);
      msg.textContent='Ссылка скопирована. Отправь её одногруппнику.';
    }catch(_){
      if(!msg.isConnected)return;
      msg.textContent='Выдели и скопируй ссылку';
      const input=document.createElement('input');
      input.readOnly=true;input.value=url;input.setAttribute('aria-label','Ссылка на вызов');
      msg.append(input);input.focus();input.select();
    }
  }
  content.addEventListener('click',e=>{
    const button=e.target.closest('button');
    if(!button||button.disabled)return;
    if(button.dataset.task!==undefined)return choose(+button.dataset.task);
    if(button.dataset.answer!==undefined)return submit(+button.dataset.answer);
    switch(button.dataset.act){
      case 'close':dialog.close();break;
      case 'finish':finish();break;
      case 'challenge':copyChallenge();break;
      case 'restart':newGame();break;
      case 'note':
        if(view==='quiz'&&Session.useNote(s)&&save()){sight();quiz();fx('clue')}
        break;
      case 'next':if(view==='reply')quiz();break;
    }
  });
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
    if(main.hidden){
      if(e.key==='Escape'&&s&&!dialog.open)showGame();
      return;
    }
    if(dialog.open){
      if(view==='quiz'&&/^[1234]$/.test(e.key)){e.preventDefault();submit(+e.key-1)}
      return;
    }
    if(e.key==='Escape'){quiet();return}
    const dir={ArrowUp:-2,ArrowDown:2,ArrowRight:1,ArrowLeft:-1}[e.key];
    if(!dir)return;
    e.preventDefault();
    const current=document.activeElement.closest('.door');
    let index=current?Number(current.dataset.room)%6:(s.pos[s.building]===-1?2:s.pos[s.building]%6);
    if(current)index=Math.abs(dir)===1?index^1:(index+dir+6)%6;
    $('doors').children[index].focus();
  });
  toggleSoundLabel();start();
  document.documentElement.dataset.questReady='1';
})();
