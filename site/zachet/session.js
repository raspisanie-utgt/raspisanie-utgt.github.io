/* One engine per group, language and mode. Real teaching assignments never
   imply that the teacher will be in a particular room in the game. */
const QuestEngine = (()=>{
  'use strict';
  if(typeof module==='undefined'&&(typeof Campus==='undefined'||typeof Specialties==='undefined'))return null;
  const base=typeof module==='undefined'?Campus:require('./subjects.js');
  const extra=typeof module==='undefined'?Specialties:require('./specialties.js');
  const {rooms}=base;
  const bank={...base.basic,...extra};
  const common=new Set(['en','de','pe','history','rusHistory','life','civil','philosophy','labour','society']);
  const integers=n=>Array.from({length:n},(_,i)=>i);
  const uint=n=>Number.isSafeInteger(n)&&n>0&&n<=0xffffffff;
  // Reproducible shuffles for a shared route. Answers in one classroom
  // cannot change the deck or the option order in another classroom.
  function random(seed){
    let state=seed>>>0;
    return ()=>{
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      return state/4294967296;
    };
  }
  function shuffle(items,rng){
    const copy=items.slice();
    for(let i=copy.length-1;i>0;i--){
      const j=Math.floor(rng()*(i+1));
      [copy[i],copy[j]]=[copy[j],copy[i]];
    }
    return copy;
  }
  function orderFor(seed,room,card){
    return shuffle([0,1,2,3],random(seed+Math.imul(room+1,74297)+Math.imul(card+1,47111)));
  }
  function canonical(value,roster){
    const str=String(value||'').trim().toUpperCase().replace(/[–—−‑]/g,'-').replace(/\s/g,'')
      .replace(/^(\d\d)-?([A-ZА-Я])$/,(_,n,a)=>n+'-'+({A:'А',V:'В',B:'В',C:'С',S:'С',L:'Л',D:'Д',P:'П'}[a]||a));
    return Object.hasOwn(roster,str)?str:null;
  }
  function invitation(params,roster){
    if(!['group','lang','mode','run','points'].every(k=>params.getAll(k).length===1)||
       !canonical(params.get('group'),roster)||!['en','de'].includes(params.get('lang'))||
       !['quick','all'].includes(params.get('mode')))return null;
    const run=params.get('run'),score=params.get('points');
    if(!/^[a-z0-9]{1,7}$/.test(run)||!/^(0|[1-9]\d{0,3})$/.test(score))return null;
    const seed=parseInt(run,36),points=Number(score);
    return uint(seed)&&points<=1000&&points%10===0?{seed,points}:null;
  }
  function profile(roster,group,lang,mode){
    if(!Object.hasOwn(roster,group)||!['en','de'].includes(lang)||!['quick','all'].includes(mode))return null;
    const subjects=Object.create(null),staff=new Map();
    const people=[...new Set(Object.values(roster).flat().map(x=>x[0]))].sort();
    for(const [teacher,topic] of roster[group]){
      if((topic==='en'||topic==='de')&&topic!==lang)continue;
      if(!Object.hasOwn(bank,topic))throw Error('Нет билетов для темы '+topic);
      const id=teacher+'|'+topic;
      subjects[id]={...bank[topic],teacher,topic,id,portrait:people.indexOf(teacher)};
      if(!staff.has(teacher))staff.set(teacher,[]);
      staff.get(teacher).push(id);
    }
    if(staff.size<4||staff.size>rooms.length)return null;
    const count=mode==='all'?staff.size:4;
    const key=[group,lang,mode].join(':');
    function fresh(round=1,seed=Math.floor(Math.random()*0xffffffff)+1){
      if(!uint(seed))throw Error('Invalid game seed');
      const rng=random(seed);
      const later=group[0]!=='1';
      const options=shuffle([...staff.values()],rng).map(list=>{
        const profileSubjects=later&&mode==='quick'?list.filter(id=>!common.has(subjects[id].topic)):[];
        return shuffle(profileSubjects.length?profileSubjects:list,rng)[0];
      });
      // Keep vocational subjects in senior rounds, even when many teachers
      // also teach common subjects. Mix their order after selection.
      if(later)options.sort((a,b)=>Number(common.has(subjects[a].topic))-Number(common.has(subjects[b].topic)));
      const chosen=shuffle(options.slice(0,count),rng);
      const split=Math.ceil(count/2);
      const doors=[...shuffle(integers(6),rng).slice(0,split),...shuffle(integers(6).map(i=>i+6),rng)];
      const tasks=chosen.map((id,i)=>{
        const room=doors[i],deck=shuffle(integers(subjects[id].questions.length),rng);
        return {id,room,correct:0,seen:false,hint:false,half:false,deck,order:orderFor(seed,room,deck[0])};
      });
      return {key,seed,round,tasks,target:0,building:0,pos:[-1,-1],cats:[false,false],notes:0,visits:[],errors:0};
    }
    const done = s=>s.tasks.filter(t=>t.correct===2).length;
    function selectTask(s,i) {
      const t=s.tasks[i];
      if(!t || t.correct===2)return false;
      s.target=i;
      return true;
    }
    function arrive(s,room) {
      if(!rooms[room]||rooms[room].building!==s.building)return -1;
      s.pos[s.building]=room;
      if(!s.visits.includes(room))s.visits.push(room);
      const i=s.tasks.findIndex(t=>t.room===room);
      if(i>=0){
        s.tasks[i].seen=true;
        selectTask(s,i);
      }
      return i;
    }
    function cat(s) {
      if(s.cats[s.building])return false;
      s.cats[s.building]=true;s.notes++;
      return true;
    }
    function current(s) {
      const t=s.tasks[s.target];
      const subject=subjects[t.id], [text,...a]=subject.questions[t.deck[0]];
      const choices=t.order.map(n=>a[n]);
      // Pick distractors by identity, not screen position. The same ticket
      // must keep its two remaining choices across reloads and challenges.
      const remove=t.half?shuffle([1,2,3],random(Math.imul(s.seed,2654435761)+t.room*31+t.deck[0]*701))
        .slice(0,2).map(id=>t.order.indexOf(id)):[];
      return {text,choices,remove,answer:t.order.indexOf(0),explanation:a[4]};
    }
    function useNote(s) {
      const t=s.tasks[s.target];
      if(!s.notes || t.half || t.correct>=2 || s.pos[s.building]!==t.room)return false;
      s.notes--; t.half=true;
      return true;
    }
    function answer(s,slot) {
      const t=s.tasks[s.target],q=current(s);
      if(!Number.isInteger(slot)||slot<0||slot>=4||t.correct>=2||s.pos[s.building]!==t.room||q.remove.includes(slot))return null;
      const ok=slot===q.answer;
      const card=t.deck.shift();
      if(ok)t.correct++;
      else {s.errors++;t.deck.push(card);}
      t.half=false;
      t.order=orderFor(s.seed,t.room,t.deck[0]);
      if(t.correct===2) {
        const next=s.tasks.findIndex(a=>a.correct<2 && rooms[a.room].building===s.building);
        const other=s.tasks.findIndex(a=>a.correct<2);
        if(other!==-1)s.target=next!==-1?next:other;
      }
      return {ok, complete:t.correct===2, finished:done(s)===s.tasks.length};
    }
    const unique=(list,n,max)=>Array.isArray(list)&&list.length===n&&new Set(list).size===n&&
      list.every(i=>Number.isInteger(i)&&i>=0&&i<max);
    function valid(s){
      if(!s||s.key!==key||!uint(s.seed)||!Array.isArray(s.tasks)||s.tasks.length!==count||
         ![0,1].includes(s.building)||!Number.isSafeInteger(s.round)||s.round<1||
         !Number.isSafeInteger(s.errors)||s.errors<0||!Number.isInteger(s.target)||!s.tasks[s.target]||
         !Array.isArray(s.pos)||s.pos.length!==2||
         !s.pos.every((i,b)=>i===-1||(Number.isInteger(i)&&rooms[i]?.building===b))||
         !Array.isArray(s.visits)||!unique(s.visits,s.visits.length,rooms.length)||
         !Array.isArray(s.cats)||s.cats.length!==2||!s.cats.every(c=>typeof c==='boolean')||
         !Number.isInteger(s.notes)||s.notes<0||s.notes>s.cats.filter(Boolean).length||
         s.tasks.some(t=>!t||typeof t.id!=='string'||!subjects[t.id])||
         new Set(s.tasks.map(t=>subjects[t.id].teacher)).size!==count||
         !unique(s.tasks.map(t=>t.room),count,rooms.length))return false;
      return s.tasks.every(t=>[0,1,2].includes(t.correct)&&
        [t.seen,t.hint,t.half].every(flag=>typeof flag==='boolean')&&unique(t.order,4,4)&&
        unique(t.deck,subjects[t.id].questions.length-t.correct,subjects[t.id].questions.length))&&
        (done(s)===count||s.tasks[s.target].correct<2);
    }
    // Old numeric IDs were created exclusively for this first demo profile.
    function migrate(old){
      if(key!=='11-А:en:quick'||!Array.isArray(old?.tasks))return null;
      const codes=['it','math','pe','physics','history','chem','rus','en'];
      const tasks=old.tasks.map(t=>({...t,id:Object.keys(subjects).find(id=>subjects[id].topic===codes[t?.id])}));
      const migrated={...old,key,seed:1,legacy:true,tasks};
      return valid(migrated)?migrated:null;
    }
    function score(s){
      const hints=s.tasks.filter(t=>t.hint).length;
      const extra=s.visits.filter(i=>!s.tasks.some(t=>t.room===i)).length;
      return Math.max(0,1000-50*s.errors-20*hints-10*extra);
    }
    return {fresh,done,arrive,cat,selectTask,current,useNote,answer,valid,migrate,score,
      group,lang,mode,subjects,count,key,staffSize:staff.size};
  }
  return {profile,canonical,invitation,bank};
})();
if(typeof module!=='undefined')module.exports=QuestEngine;
