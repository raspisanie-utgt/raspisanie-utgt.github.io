package ru.utgt.widget;

/** Layout/pagination is local only: changing pages never starts a download. */
final class WidgetPresentation {
 static long nextMoscowDayDelay(long now){java.time.ZoneId zone=java.time.ZoneId.of("Europe/Moscow");long next=java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate().plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();return Math.max(1,next-now);}
 static int capacity(int height,float scale,int total){
  boolean tiny=height<190,compact=height<260;
  int fixed=(tiny?36:compact?62:112)+(compact?0:22)+(compact?8:24);
  int row=(int)Math.ceil((tiny?39:52)*Math.max(1,scale));
  int all=Math.max(1,(height-fixed)/row);
  return total<=all?Math.max(1,total):Math.max(1,(height-fixed-28)/row);
 }
 static int page(int requested,int count,int total){return Math.max(0,Math.min(requested,Math.max(0,(total-1)/count)));}
 static String room(String room,boolean unspecified,boolean event){
  if(unspecified)return event?"место уточнить":"кабинет не указан · возможен дистант";
  return room==null||room.trim().isEmpty()?"кабинет не указан":"ауд. "+room;
 }
 static String substitutions(boolean known,boolean changes,boolean uncertain,boolean expired){
  if(expired)return "Расписание требует обновления";
  if(uncertain)return "⚠ Замены требуют проверки";
  if(!known)return "Замены не опубликованы";
  return changes?"С учётом замен":"Без замен для группы";
 }
}
