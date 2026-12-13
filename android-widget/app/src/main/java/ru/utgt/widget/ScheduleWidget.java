package ru.utgt.widget;
import android.app.*;import android.appwidget.*;import android.content.*;import android.content.res.Configuration;import android.net.Uri;import android.os.Bundle;import android.util.TypedValue;import android.view.View;import android.widget.RemoteViews;import org.json.*;import java.text.SimpleDateFormat;import java.util.*;
public class ScheduleWidget extends AppWidgetProvider {
 static final String PAGE="ru.utgt.widget.PAGE";
 static String date(){SimpleDateFormat d=new SimpleDateFormat("yyyy-MM-dd",Locale.US);d.setTimeZone(TimeZone.getTimeZone("Europe/Moscow"));return d.format(new Date());}
 static int[] ids(Context c){return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c,ScheduleWidget.class));}
 public void onUpdate(Context c,AppWidgetManager m,int[] ids){for(int id:ids)render(c,id);UpdateJob.request(c,true);}
 public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle o){render(c,id);}
 public void onDeleted(Context c,int[] ids){for(int id:ids){android.content.SharedPreferences.Editor e=Store.prefs(c).edit();for(String k:new String[]{"group","lang","theme","interval","page","page_context"})e.remove("w"+id+"_"+k);e.apply();}UpdateJob.schedule(c);}
 public void onReceive(Context c,Intent i){
  super.onReceive(c,i);
  if(Intent.ACTION_CONFIGURATION_CHANGED.equals(i.getAction()))for(int id:ids(c))render(c,id);
  if(Intent.ACTION_DATE_CHANGED.equals(i.getAction())||Intent.ACTION_TIME_CHANGED.equals(i.getAction())||Intent.ACTION_TIMEZONE_CHANGED.equals(i.getAction())||Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction())){
   UpdateJob.dayChanged(c);
  }
  if("ru.utgt.widget.REFRESH".equals(i.getAction())){for(int id:ids(c))render(c,id);UpdateJob.request(c,true);}
  if(PAGE.equals(i.getAction())){
   int id=i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,-1),step=i.getIntExtra("step",0);
   if(step!=-1&&step!=1)return;
   for(int active:ids(c))if(active==id){String key="w"+id+"_page";Store.prefs(c).edit().putInt(key,Store.prefs(c).getInt(key,0)+step).apply();render(c,id);break;}
  }
 }
 static void render(Context c,int id){
  android.content.SharedPreferences p=Store.prefs(c);String k="w"+id+"_";
  if(!p.contains(k+"group"))p.edit().putString(k+"group",p.getString("default_group","11-А")).putInt(k+"lang",p.getInt("default_lang",0)).putInt(k+"theme",p.getInt("default_theme",0)).putInt(k+"interval",p.getInt("default_interval",0)).apply();
  int t=p.getInt(k+"theme",0);boolean dark=t==2||(t==0&&(c.getResources().getConfiguration().uiMode&48)==32);
  int fg=dark?0xfff0f3fa:0xff192740,muted=dark?0xffaebbd0:0xff56657d;String group=p.getString(k+"group","11-А"),today=date();
  int height=AppWidgetManager.getInstance(c).getAppWidgetOptions(id).getInt(c.getResources().getConfiguration().orientation==Configuration.ORIENTATION_LANDSCAPE?AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT:AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,300);
  boolean tiny=height<190,compact=height<260;
  RemoteViews v=new RemoteViews(c.getPackageName(),R.layout.widget);
  v.setInt(R.id.root,"setBackgroundResource",dark?R.drawable.card_dark:R.drawable.card_light);v.setTextViewText(R.id.title,group+" · "+(tiny?today.substring(8)+"."+today.substring(5,7):"УТЖТ"));
  for(int text:new int[]{R.id.title,R.id.date,R.id.settings,R.id.refresh,R.id.footer,R.id.position,R.id.previous,R.id.next,R.id.substitutions})v.setTextColor(text,text==R.id.title?fg:muted);
  v.setTextViewTextSize(R.id.title,TypedValue.COMPLEX_UNIT_SP,tiny?14:19);
  v.setTextViewTextSize(R.id.substitutions,TypedValue.COMPLEX_UNIT_SP,tiny?11:12);
  float density=c.getResources().getDisplayMetrics().density;int pad=(int)((tiny?4:compact?8:12)*density);v.setViewPadding(R.id.root,pad,pad,pad,pad);
  for(int control:new int[]{R.id.settings,R.id.refresh})v.setInt(control,"setHeight",(int)((tiny?28:40)*density));
  v.setViewVisibility(R.id.date,tiny?View.GONE:View.VISIBLE);v.setViewVisibility(R.id.footer,compact?View.GONE:View.VISIBLE);v.setInt(R.id.substitutions,"setMaxLines",compact?1:2);
  v.removeAllViews(R.id.items);v.setViewVisibility(R.id.pager,View.GONE);
  long last=p.getLong("last_success",0);boolean stale=p.getBoolean("offline",true)||System.currentTimeMillis()-last>3*3600000L;
  String status="Нет обновлений · сохранённые данные";
  long bundled=Store.bundledAt(c);
  if(bundled>last)stale=true;
  if(last>0||bundled>0){SimpleDateFormat f=new SimpleDateFormat("dd.MM HH:mm",Locale.forLanguageTag("ru"));f.setTimeZone(TimeZone.getTimeZone("Europe/Moscow"));status=(bundled>last?"⚠ Снимок из APK · ":stale?"⚠ Нет свежих данных · ":"Обновлено ")+f.format(new Date(Math.max(last,bundled)));}
  try{
   JSONObject a=Engine.day(c,group,p.getInt(k+"lang",0),today);
   JSONArray countdown=a.optJSONArray("countdown");
   v.setTextViewText(R.id.date,a.optString("caption")+" · "+a.optInt("week")+" неделя"+(!compact&&countdown!=null&&countdown.length()>0?"\n"+countdown.optJSONObject(0).optString("short"):""));
   String badge=WidgetPresentation.substitutions(a.optBoolean("hasOrder"),a.optBoolean("hasChanges"),a.optBoolean("uncertain"),a.optBoolean("expired"));
   if(stale||a.optBoolean("sourceStale")){
    if(!a.optBoolean("hasOrder")&&!a.optBoolean("expired"))badge="⚠ Замены не проверены";
    badge+=" · сохранённые данные";
    if(compact)badge=a.optBoolean("uncertain")?"⚠ Замены не проверены":a.optBoolean("expired")?"⚠ Обновите расписание":a.optBoolean("hasChanges")?"С заменами · сохранено":a.optBoolean("hasOrder")?"Без замен · сохранено":"⚠ Замены не проверены";
   }
   v.setTextViewText(R.id.substitutions,badge);v.setTextColor(R.id.substitutions,a.optBoolean("uncertain")||stale||a.optBoolean("sourceStale")?0xffc48a33:a.optBoolean("hasChanges")?(dark?0xff72cfaf:0xff19765c):muted);
   JSONArray items=a.getJSONArray("items");int count=WidgetPresentation.capacity(height,c.getResources().getConfiguration().fontScale,items.length());
   String context=today+"|"+group+"|"+p.getInt(k+"lang",0);int requested=context.equals(p.getString(k+"page_context",""))?p.getInt(k+"page",0):0;
   int page=WidgetPresentation.page(requested,count,items.length()),start=page*count,end=Math.min(items.length(),start+count);
   p.edit().putString(k+"page_context",context).putInt(k+"page",page).apply();
   for(int i=start;i<end;i++){
    JSONObject item=items.getJSONObject(i);boolean changed=item.optBoolean("changed")||!item.isNull("manual_correction");String sub=item.optString("subject");
    RemoteViews r=row(c,(changed?"• ":"")+sub,item.optString("startText")+"–"+item.optString("endText")+" · "+WidgetPresentation.room(item.optString("room"),item.optBoolean("roomUnspecified"),item.optJSONObject("event")!=null||sub.toLowerCase(java.util.Locale.ROOT).startsWith("мероприятие"))+(item.optBoolean("maybeCancel")?" · возможно отменена":item.optBoolean("uncertain")?" · сверить замену":""),fg,muted,tiny);
    int[] colors={0xff5b7cfa,0xff23a597,0xffa277db,0xffe6a246};r.setInt(R.id.strip,"setBackgroundColor",changed?0xffe59c38:colors[Math.floorMod(sub.hashCode(),4)]);v.addView(R.id.items,r);
   }
   if(items.length()==0){
    JSONObject off=a.optJSONObject("off");
    boolean saved=stale||a.optBoolean("sourceStale");
    boolean study=off!=null&&"selfStudy".equals(off.optString("kind"))&&!a.optBoolean("uncertain")&&!a.optBoolean("expired");
    String title=a.optBoolean("expired")?"Нужно расписание нового семестра":study?"День самоподготовки":a.optBoolean("uncertain")?"Пары не подтверждены":saved?"В сохранённом расписании пар нет":"Сегодня пар нет";
    String note=study?(saved?"По сохранённому распоряжению":"По распоряжению"):off!=null?off.optString("reason"):"Откройте сайт для подробностей";
    v.addView(R.id.items,row(c,title,note,fg,muted,tiny));
   }
   if(items.length()>count){
    v.setViewVisibility(R.id.pager,View.VISIBLE);v.setTextViewText(R.id.position,(start+1==end?String.valueOf(end):(start+1)+"–"+end)+" из "+items.length());
    for(int step:new int[]{-1,1}){int view=step<0?R.id.previous:R.id.next;boolean enabled=step<0?start>0:end<items.length();v.setBoolean(view,"setEnabled",enabled);v.setTextColor(view,enabled?fg:muted);
     Intent nav=new Intent(c,ScheduleWidget.class).setAction(PAGE).setData(Uri.parse("utgt://page/"+id+"/"+step)).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id).putExtra("step",step);
     v.setOnClickPendingIntent(view,PendingIntent.getBroadcast(c,id,nav,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
    }
   }
   if(a.getJSONArray("cancelled").length()>0)status="Отменено: "+a.getJSONArray("cancelled").length()+" · "+status;
  }catch(Exception e){v.setTextViewText(R.id.date,"Расписание пока недоступно");v.setTextViewText(R.id.substitutions,"Замены не проверены");status="Нажмите ↻ для загрузки";android.util.Log.e("UTGTWidget","render",e);}
  v.setTextViewText(R.id.footer,status);v.setTextColor(R.id.footer,stale?0xffc48a33:muted);
  v.setOnClickPendingIntent(R.id.root,PendingIntent.getActivity(c,id,new Intent(Intent.ACTION_VIEW,Uri.parse(Store.SITE+"?group="+Uri.encode(group))),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
  Intent settings=new Intent(c,SettingsActivity.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id).setData(Uri.parse("utgt://settings/"+id));v.setOnClickPendingIntent(R.id.settings,PendingIntent.getActivity(c,id,settings,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
  v.setOnClickPendingIntent(R.id.refresh,PendingIntent.getBroadcast(c,0,new Intent(c,ScheduleWidget.class).setAction("ru.utgt.widget.REFRESH"),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));AppWidgetManager.getInstance(c).updateAppWidget(id,v);
 }
 static RemoteViews row(Context c,String subject,String detail,int fg,int muted,boolean tiny){RemoteViews r=new RemoteViews(c.getPackageName(),R.layout.row);r.setTextViewText(R.id.subject,subject);r.setTextViewText(R.id.detail,detail);r.setTextColor(R.id.subject,fg);r.setTextColor(R.id.detail,muted);if(tiny){r.setViewPadding(R.id.row_root,0,0,0,0);r.setInt(R.id.subject,"setMaxLines",c.getResources().getConfiguration().fontScale>1.1f?1:2);r.setTextViewTextSize(R.id.subject,TypedValue.COMPLEX_UNIT_SP,11);r.setTextViewTextSize(R.id.detail,TypedValue.COMPLEX_UNIT_SP,10);r.setInt(R.id.strip,"setHeight",(int)(28*c.getResources().getDisplayMetrics().density));}return r;}
}
