// Run with java -cp rhino-1.7.15.jar org.mozilla.javascript.tools.shell.Main tools/engine-smoke.js
load('app/src/main/assets/agenda.js');load('app/src/main/assets/calendar.js');
var root='app/src/main/assets/';function json(p){return JSON.parse(readFile(root+p));}
var index=json('data/groups/index.json'),bells=json('data/bells.json'),cal=json('data/calendar.json'),order=json('data/zameny/2026-12-03.json');
var tested=0;
function assert(x,s){if(!x)throw new Error(s);}
index.groups.forEach(function(g){var schedule=json('data/groups/'+g.file);['2026-12-03','2026-12-06','2027-01-01','2027-02-01'].forEach(function(date){['английский','немецкий',null].forEach(function(lang){var z=Agenda.zamenaForGroup(date==='2026-12-03'?order:null,g.group);var a=Agenda.forLanguage(Agenda.groupDay(date,schedule,bells,z,Calendar.dayOff(date,cal,g.group),index.valid_to),lang);a.items.forEach(function(it){assert(it.start<it.end,g.group+' invalid bell');assert(typeof it.subject==='string','subject');if(lang)assert(!Agenda.langOf(it.subject)||Agenda.langOf(it.subject)===lang,'subgroup');});if(date>index.valid_to)assert(a.expired&&a.items.length===0,'semester expiry');if(date==='2027-01-01')assert(a.items.length===0,'holiday');tested++;});});});
print('PASS: '+tested+' real group/date/language cases through bundled Rhino + exact site agenda/calendar');
var fresh=json('data/zameny/index.json').days.slice(-2),freshCases=0,cancelled=0;
fresh.forEach(function(date){var raw=json('data/zameny/'+date+'.json');index.groups.forEach(function(g){var schedule=json('data/groups/'+g.file);[null,'английский','немецкий'].forEach(function(lang){var z=Agenda.zamenaForGroup(raw,g.group),a=Agenda.forLanguage(Agenda.groupDay(date,schedule,bells,z,Calendar.dayOff(date,cal,g.group),index.valid_to),lang);a.items.forEach(function(it){assert(it.start<it.end,'fresh bell');});cancelled+=a.cancelled.length;freshCases++;});});});
assert(cancelled>0,'fresh fixtures must exercise cancellations');
print('PASS: '+freshCases+' current order/group/language cases; cancellations checked: '+cancelled);
// Remote JSON must stay data even when it contains JavaScript syntax or a trailing expression.
var ran=false;
function bridge(raw){return eval('JSON.parse('+JSON.stringify(raw)+')');}
var hostile='{"subject":"\\\"); ran=true; //","room":"1-1"}';
assert(bridge(hostile).room==='1-1'&&!ran,'hostile subject executed');
['{}; ran=true','{}); ran=true; ({','{subject:(ran=true)}'].forEach(function(raw){var failed=false;try{bridge(raw);}catch(e){failed=true;}assert(failed&&!ran,'non JSON/trailing code executed');});
print('PASS: JSON bridge rejects trailing code and JavaScript object syntax; subject payload remains data');
