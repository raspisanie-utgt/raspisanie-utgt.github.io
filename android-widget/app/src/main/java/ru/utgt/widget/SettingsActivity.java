package ru.utgt.widget;

import android.content.*;
import android.appwidget.*;
import android.app.*;
import android.os.*;
import android.graphics.Color;
import android.widget.*;
import org.json.*;

public class SettingsActivity extends Activity {
 int widget; Spinner group, language, theme, interval; JSONArray groups;
 public void onCreate(Bundle b) {
  super.onCreate(b); widget=getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,-1);
  setResult(RESULT_CANCELED); LinearLayout panel=new LinearLayout(this); panel.setOrientation(LinearLayout.VERTICAL); panel.setPadding(28,36,28,24); panel.setBackgroundColor(Color.rgb(247,248,252)); setContentView(panel);
  TextView title=new TextView(this); title.setText("Расписание УТЖТ"); title.setTextSize(27); title.setTextColor(Color.rgb(28,39,65)); panel.addView(title);
  TextView desc=new TextView(this); desc.setText("Пары и замены на главном экране\nДанные открытого сайта · без аккаунта"); desc.setTextSize(15); desc.setPadding(0,12,0,24); panel.addView(desc);
  try { groups=new JSONObject(Store.read(this,"data/groups/index.json")).getJSONArray("groups"); } catch(Exception e){ groups=new JSONArray(); }
  String[] names=new String[groups.length()]; for(int i=0;i<names.length;i++) names[i]=groups.optJSONObject(i).optString("group");
  group=add(panel,"Группа", names); language=add(panel,"Иностранный язык",new String[]{"Все подгруппы","Английский","Немецкий"}); theme=add(panel,"Оформление",new String[]{"Как на устройстве","Светлое","Тёмное"}); interval=add(panel,"Обновление в фоне",new String[]{"Каждый час","Каждые 3 часа","Только вручную"});
  android.content.SharedPreferences p=Store.prefs(this); String key=widget>=0?"w"+widget+"_":"default_";
  for(int i=0;i<names.length;i++) if(names[i].equals(p.getString(key+"group","11-А")))group.setSelection(i);
  language.setSelection(p.getInt(key+"lang",0)); theme.setSelection(p.getInt(key+"theme",0)); interval.setSelection(p.getInt(key+"interval",0));
  Button save=new Button(this); save.setText(widget>=0?"Сохранить виджет":"Добавить виджет"); panel.addView(save); save.setOnClickListener(v->{
   if(group.getSelectedItem()==null)return;
   p.edit().putString(key+"group",group.getSelectedItem().toString()).putInt(key+"lang",language.getSelectedItemPosition()).putInt(key+"theme",theme.getSelectedItemPosition()).putInt(key+"interval",interval.getSelectedItemPosition()).apply();
   if(widget>=0){ ScheduleWidget.render(this,widget); UpdateJob.request(this,true); setResult(RESULT_OK,new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,widget)); finish(); }
   else { AppWidgetManager m=AppWidgetManager.getInstance(this); if(m.isRequestPinAppWidgetSupported())m.requestPinAppWidget(new ComponentName(this,ScheduleWidget.class),null,null); else Toast.makeText(this,"Добавьте виджет через меню главного экрана",Toast.LENGTH_LONG).show(); }
  });
  TextView note=new TextView(this); note.setText("Интернет нужен только для обновлений. Сохранённое расписание доступно без сети. Система может откладывать фоновые проверки для экономии заряда. Нажмите на виджет, чтобы открыть сайт и исходные замены."); note.setPadding(0,24,0,0); note.setTextSize(13); panel.addView(note);
 }
 Spinner add(LinearLayout p,String label,String[] values){ TextView t=new TextView(this);t.setText(label);t.setTextSize(14);t.setPadding(0,12,0,2);p.addView(t);Spinner s=new Spinner(this);s.setAdapter(new ArrayAdapter<String>(this,android.R.layout.simple_spinner_dropdown_item,values));p.addView(s,new LinearLayout.LayoutParams(-1,52));return s; }
}
