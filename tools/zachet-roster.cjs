'use strict';
// Обновлять вместе с игрой, отдельно от ежедневной публикации замен:
// node tools/zachet-roster.cjs data/groups site/zachet/roster.js
// Build the public game catalogue using just subject names and abbreviated
// teachers. Never embed raw lessons, comments, room guesses or contact fields.
const fs=require('node:fs');
const path=require('node:path');
const tidy=s=>s.trim().replace(/\s+/g,' ');
const normalize=s=>tidy(s).toLowerCase().replace(/ё/g,'е').replace(/[\s.]/g,'');
const aliases=new Map([
  ["География", 'geo'],
  ["Основы безопасности и защиты Родины", 'civil'],
  ["Математика", 'math'],
  ["Физика", 'physics'],
  ["История", 'history'],
  ["Информатика", 'it'],
  ["Биология", 'bio'],
  ["Литература", 'lit'],
  ["Иностранный язык (немецкий)", 'de'],
  ["Иностранный язык (английский)", 'en'],
  ["Физическая культура", 'pe'],
  ["Обществознание", 'society'],
  ["Химия", 'chem'],
  ["Русский язык", 'rus'],
  ["Геодезия", 'survey'],
  ["История России", 'rusHistory'],
  ["Общий курс железных дорог", 'rail'],
  ["Прикладная математика", 'applied'],
  ["Электротехника и электроника", 'electricity'],
  ["Метрология, стандартизация и сертификация", 'metrology'],
  ["Инженерная графика", 'drawing'],
  ["Станции и узлы", 'hubs'],
  ["Транспортная система России", 'transport'],
  ["Технические средства (по видам транспорта)", 'vehicles'],
  ["Основы финансовой грамотности", 'finance'],
  ["МДК.03.01 Технология рем.-регулирир. работ устр. и приборов систем жел.дор. автом. и телемех.", 'repair'],
  ["МДК.03.01 Технология рем.-регулирировочных работ устройств и приборов систем железнодорожной автоматики и телемеханики", 'repair'],
  ["Электротехническое черчение", 'schematics'],
  ["Электронная техника", 'electronics'],
  ["Электрические измерения", 'electricalMeters'],
  ["Электротехника", 'electric'],
  ["Теория электрических цепей", 'circuits'],
  ["МДК.01.01 Технология монтажа электронных устройств и систем", 'mounting'],
  ["Основы электронной и вычислительной техники", 'computing'],
  ["Экология на железнодорожном транспорте", 'ecology'],
  ["Математические методы решения прикладных профессиональных задач", 'equations'],
  ["Материаловедение", 'materials'],
  ["Основы бережливого производства", 'lean'],
  ["Охрана труда", 'labour'],
  ["МДК.01.02 Изыскания и проектирование железных дорог", 'design'],
  ["МДК.03.01 Контроль технического состояния и устройств железнодорожного пути", 'trackCheck'],
  ["МДК.02.02 Техническое обслуживание и ремонт железнодорожного пути", 'trackRepair'],
  ["Безопасность жизнедеятельности", 'life'],
  ["Техническая эксплуатация железных дорог и безопасность движения", 'operations'],
  ["Информационные технологии в профессиональной деятельности", 'profIT'],
  ["МДК.03.01 Обеспечение грузовых перевозок (по видам транспорта)", 'freight'],
  ["МДК.01.01 Технология перевозочного процесса (по видам транспорта)", 'process'],
  ["МДК.01.03 Автоматизированные системы управления на транспорте (по видам транспорта)", 'dispatch'],
  ["МДК.02.02 Техническая эксплуатация железных дорог и безопасность движения", 'operations'],
  ["МДК.02.01 Организация движения (по видам транспорта)", 'traffic'],
  ["МДК.02.01 Основы технического обслуживания устройств систем СЦБ и ЖАТ", 'signals'],
  ["МДК.01.01 Теор. основы постр. и экспл. станц. систем жд автом.", 'stations'],
  ["МДК.01.02 Теоретические основы построения и эксплуатации перегонных систем железнодорожной автоматики", 'blocks'],
  ["МДК.01.01 Теоретические основы построения и эксплуатации станционных систем железнодорожной автоматики", 'stations'],
  ["МДК.03.01 Технология ремонтно-регулирир. работ устройств и приборов систем СЦБ и ЖАТ", 'repair'],
  ["МДК.01.02 Теор. основы постр. и экспл. перег. систем жд автом.", 'blocks'],
  ["МДК.02.02 Основы построения и технической эксплуатации систем связи", 'comms'],
  ["МДК.02.01 Монтаж и техническая эксплуатация линий связи", 'lines'],
  ["МДК.03.01 Технология обслуживания и ремонта ТРО", 'radio'],
  ["МДК.02.01 Строительство и реконструкция железных дорог", 'build'],
  ["МДК.02.03 Машины, механизмы для ремонтных и строительных работ", 'equipment'],
  ["МДК.04.01 Экономика, организация и планирование в путевом хозяйстве", 'trackEconomy'],
  ["МДК.03.03 Неразрушающий контроль рельсов", 'ndt'],
  ["МДК.03.01 Транспортно-экспедиционная деятельность (по видам транспорта)", 'forwarding'],
  ["МДК.03.02 Обеспечение грузовых перевозок (по видам транспорта)", 'freight'],
  ["МДК.03.03 Перевозка грузов на особых условиях", 'specialCargo'],
  ["МДК.01.03 Теоретические основы построения и эксплуатации микропроц. и диагност. систем автоматики", 'micro'],
  ["Экономика организации", 'economy'],
  ["МДК.04.01 Планирование и организация работы структурного подразделения", 'planning'],
  ["МДК.03.01 Технологии программирования, инсталляции и ввода в действие транспорт. радиоэлектрон. оборуд. (по видам тр.-та)", 'installation'],
  ["Основы философии", 'philosophy'],
  ["Транспортная безопасность", 'transportSafety']
].map(([name,id])=>[normalize(name),id]));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));

function pairs(lesson) {
  if(!lesson.teacher || !lesson.subject)return [];
  const topic=lesson.subject.split(/\s+\/\s+/);
  const names=lesson.teacher.split(/\s+\/\s+/);
  if(names.length!==topic.length)throw Error('Разное число предметов и преподавателей');
  return topic.map((name,i)=>{
    const code=aliases.get(normalize(name));
    if(!code)throw Error('Для предмета нужен набор билетов: '+name);
    const teacher=tidy(names[i]).replace(/\. +/g,'.');
    if(!/^[А-ЯЁ][а-яёА-ЯЁ-]+ [А-ЯЁ]\.[А-ЯЁ]\.$/.test(teacher))throw Error('Ожидались фамилия и инициалы преподавателя');
    return [teacher,code];
  });
}
function compile(dir) {
  const groups={};
  const index=read(path.join(dir,'index.json'));
  for(const entry of index.groups) {
    if(!/^[1-4]\d-[А-ЯЁ]+$/.test(entry.group)||!/^\d+[a-z]+\.json$/.test(entry.file))throw Error('Неизвестный формат группы');
    const data=read(path.join(dir,entry.file));
    if(!entry.verified || !data.verified || data.group!==entry.group)throw Error('Проверьте источник для '+entry.group);
    const roster=new Map();
    for(const lesson of Object.values(data.days).flat()){
      for(const pair of pairs(lesson))roster.set(pair.join('|'),pair);
    }
    const rows=[...roster.values()].sort(([a,x],[b,y])=>a<b?-1:a>b?1:x<y?-1:x>y?1:0);
    for(const excluded of ['de','en']){
      const n=new Set(rows.filter(r=>r[1]!==excluded).map(r=>r[0])).size;
      if(n<4||n>12)throw Error('Проверьте вместимость карты для '+entry.group);
    }
    groups[entry.group]=rows;
  }
  if(!index.groups.length||Object.keys(groups).length!==index.groups.length)throw Error('Пустой или повторяющийся список групп');
  return groups;
}
if(require.main===module){
  const [dir,out]=process.argv.slice(2);
  const groups=compile(dir);
  const names=new Set(Object.values(groups).flat().map(r=>r[0]));
  const topics=new Set(Object.values(groups).flat().map(r=>r[1]));
  const text='const Roster = '+JSON.stringify(groups).replaceAll('<','\\u003c')+';\n';
  fs.writeFileSync(out,text+"if(typeof module!=='undefined')module.exports=Roster;\n");
  console.log('Зачётный квест:',Object.keys(groups).length,'групп,',names.size,'преподавателей,',topics.size,'тем.');
}
module.exports={pairs,compile};
