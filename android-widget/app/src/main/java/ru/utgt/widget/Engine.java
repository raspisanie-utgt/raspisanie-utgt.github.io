package ru.utgt.widget;

import org.json.*;
import org.mozilla.javascript.*;

final class Engine {
 // Remote responses are JSON data only; quote the entire document before evaluating the fixed bridge.
 static String json(String raw){return "JSON.parse("+JSONObject.quote(raw)+")";}
 static JSONObject day(android.content.Context c,String group,int lang,String date)throws Exception {
  JSONObject index=new JSONObject(Store.read(c,"data/groups/index.json"));String file="";JSONArray gs=index.getJSONArray("groups");for(int i=0;i<gs.length();i++)if(gs.getJSONObject(i).getString("group").equals(group))file=gs.getJSONObject(i).getString("file");if(file.isEmpty())throw new Exception("group missing");
  String z="null";boolean known=false;try {JSONArray days=new JSONObject(Store.read(c,"data/zameny/index.json")).getJSONArray("days");for(int i=0;i<days.length();i++)if(date.equals(days.getString(i)))known=true;if(known)z=Store.read(c,"data/zameny/"+date+".json");}catch(Exception e){ z="{\"load_failed\":true}"; }
  String status="{}";try{status=Store.read(c,"status.json");}catch(Exception ignored){}
  org.mozilla.javascript.Context js=org.mozilla.javascript.Context.enter();try {js.setOptimizationLevel(-1);js.setLanguageVersion(Context.VERSION_ES6);Scriptable scope=js.initSafeStandardObjects();
   js.evaluateString(scope,Store.read(c,"agenda.js"),"agenda.js",1,null);js.evaluateString(scope,Store.read(c,"calendar.js"),"calendar.js",1,null);
   String script="var date="+JSONObject.quote(date)+",g="+JSONObject.quote(group)+",s="+json(Store.read(c,"data/groups/"+file))+",b="+json(Store.read(c,"data/bells.json"))+",cal="+json(Store.read(c,"data/calendar.json"))+",z=Agenda.zamenaForGroup("+json(z)+",g);var a=Agenda.forLanguage(Agenda.groupDay(date,s,b,z,Calendar.dayOff(date,cal,g),"+JSONObject.quote(index.optString("valid_to"))+"),"+(lang==0?"null":JSONObject.quote(lang==1?"английский":"немецкий"))+");var st="+json(status)+";a.sourceStale=!!Agenda.staleSince(st,new Date())||st.ok===false;a.caption=Agenda.humanDate(date);a.uncertain=!!(z&&(z.load_failed||z.ocr_uncertain||!z.ocr_ok||(z.manual_correction_checks||[]).some(function(x){return x.group===g&&x.status==='needs_review';})));a.hasChanges=!!(z&&z.changes&&z.changes.length);a.hasOrder="+known+";a.countdown=Calendar.countdown(date,cal,g);JSON.stringify(a);";
   return new JSONObject(Context.toString(js.evaluateString(scope,script,"widget",1,null)));
  }finally{Context.exit();}
 }
}
