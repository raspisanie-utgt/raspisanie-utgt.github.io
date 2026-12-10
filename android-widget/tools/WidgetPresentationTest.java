package ru.utgt.widget;
public class WidgetPresentationTest {
 static void check(boolean value){if(!value)throw new AssertionError();}
 public static void main(String[] args){
  int cases=0;
  for(int h:new int[]{120,150,180,240,300,480})for(float scale:new float[]{1f,1.3f})for(int total=0;total<=8;total++){
   int count=WidgetPresentation.capacity(h,scale,total),pages=Math.max(1,(total+count-1)/count),seen=0;
   check(count>=1);check(WidgetPresentation.page(-1,count,total)==0);check(WidgetPresentation.page(999,count,total)==pages-1);
   for(int page=0;page<pages;page++)seen+=Math.max(0,Math.min(count,total-page*count));
   check(seen==total);cases++;
  }
  check(WidgetPresentation.substitutions(true,true,false,false).equals("С учётом замен"));
  check(WidgetPresentation.substitutions(true,false,false,false).equals("Без замен для группы"));
  check(WidgetPresentation.substitutions(false,false,false,false).contains("не опубликованы"));
  check(WidgetPresentation.substitutions(true,true,true,false).contains("требуют проверки"));
  check(WidgetPresentation.substitutions(true,true,false,true).contains("обновления"));
  check(WidgetPresentation.room("2-10",true,false).equals("кабинет не указан · возможен дистант"));
  check(WidgetPresentation.room("1-25",true,true).equals("место уточнить"));
  check(WidgetPresentation.room("2-10",false,false).equals("ауд. 2-10"));
  check(WidgetPresentation.room("",false,false).equals("кабинет не указан"));
  check(WidgetPresentation.nextMoscowDayDelay(java.time.Instant.parse("2026-12-10T20:59:59Z").toEpochMilli())==1000);
  check(WidgetPresentation.nextMoscowDayDelay(java.time.Instant.parse("2026-12-10T21:00:00Z").toEpochMilli())==86400000);
  check(WidgetPresentation.nextMoscowDayDelay(java.time.Instant.parse("2026-12-31T20:59:59Z").toEpochMilli())==1000);
  System.out.println("PASS: "+cases+" size/font/page cases; 5 substitution states");
 }
}
