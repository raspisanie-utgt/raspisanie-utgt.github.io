package ru.utgt.widget;
import android.content.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;

final class Store {
 static final String SITE="https://raspisanie-utgt.github.io/";
 static android.content.SharedPreferences prefs(Context c){ return c.getSharedPreferences("widget",0); }
 static String read(Context c,String path)throws Exception {
  File f=new File(c.getFilesDir(),path.replace('/','_'));
  try(InputStream in=f.exists()?new FileInputStream(f):c.getAssets().open(path)){ return new String(bytes(in),StandardCharsets.UTF_8); }
 }
 static byte[] bytes(InputStream in)throws IOException { ByteArrayOutputStream out=new ByteArrayOutputStream(); byte[] b=new byte[8192]; int n; while((n=in.read(b))!=-1)out.write(b,0,n);return out.toByteArray(); }
 static synchronized String fetch(Context c,String path)throws Exception {
  HttpURLConnection conn=(HttpURLConnection)new URL(SITE+path).openConnection();conn.setConnectTimeout(6000);conn.setReadTimeout(6000);conn.setRequestProperty("Cache-Control","no-cache");
  try { if(conn.getResponseCode()!=200)throw new IOException("HTTP "+conn.getResponseCode());String data;try(InputStream in=conn.getInputStream()){data=new String(bytes(in),StandardCharsets.UTF_8);}data=new org.json.JSONObject(data).toString();
   File dest=new File(c.getFilesDir(),path.replace('/','_')), temp=new File(dest+".tmp"); try(FileOutputStream out=new FileOutputStream(temp)){out.write(data.getBytes(StandardCharsets.UTF_8));}if(!temp.renameTo(dest))throw new IOException("cache write");return data;
  } finally {conn.disconnect();}
 }
}
