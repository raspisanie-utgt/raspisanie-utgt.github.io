// Separate from the homework bot. Only public owner posts of the college are accepted.
const GROUP=214137;
const MAX_POSTS=50,MAX_BODY=262144;
function configured(env){return typeof env.NEWS_CALLBACK_SECRET==='string'&&env.NEWS_CALLBACK_SECRET.length>=16&&env.NEWS_CALLBACK_SECRET.length<=50&&/^[a-zA-Z0-9_-]{1,100}$/.test(env.NEWS_CONFIRMATION_CODE||'');}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let d=a.length^b.length;for(let i=0;i<b.length;i++)d|=(a.charCodeAt(i)||0)^b.charCodeAt(i);return d===0;}
function json(value,status=200){return Response.json(value,{status,headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':'https://raspisanie-utgt.github.io'}});}
async function body(request){
 const reader=request.body?.getReader();if(!reader)throw Error();let size=0;const chunks=[];
 for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>MAX_BODY){await reader.cancel();throw Error();}chunks.push(r.value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 return JSON.parse(new TextDecoder().decode(bytes));
}
export default {async fetch(request,env,ctx){
 const path=new URL(request.url).pathname;
 if(request.method==='GET'&&path==='/health')return json({service:'utgt-vk-news',group_id:GROUP,configured:configured(env)});
 if(request.method==='GET'&&path==='/news.json'){
  if(!env.NEWS)return json({error:'not configured'},503);
  return env.NEWS.get(env.NEWS.idFromName(String(GROUP))).fetch('https://news/feed');
 }
 if(path!=='/callback')return new Response('not found',{status:404});
 if(request.method!=='POST')return new Response('POST required',{status:405});
 if(!configured(env)||!env.NEWS)return new Response('setup required',{status:503});
 let event;try{event=await body(request);}catch{return new Response('bad event',{status:400});}
 if(event?.group_id!==GROUP||!equal(event.secret,env.NEWS_CALLBACK_SECRET))return new Response('forbidden',{status:403});
 if(event.type==='confirmation'){
  // An authenticated request reached this Worker. Only VK can confirm it accepted the reply.
  ctx.waitUntil(env.NEWS.get(env.NEWS.idFromName(String(GROUP))).fetch('https://news/confirmation',{method:'POST'}).catch(()=>{}));
  return new Response(env.NEWS_CONFIRMATION_CODE,{headers:{'Content-Type':'text/plain','Cache-Control':'no-store'}});
 }
 if(event.type!=='wall_post_new')return new Response('ok');
 return env.NEWS.get(env.NEWS.idFromName(String(GROUP))).fetch(new Request('https://news/event',{method:'POST',body:JSON.stringify(event.object)}));
}};
export class NewsFeed {
 constructor(ctx){this.ctx=ctx;}
 async fetch(request){
  const path=new URL(request.url).pathname;
  if(path==='/confirmation'){
   await this.ctx.storage.put('confirmationSeen',true);
   return new Response('ok');
  }
  const saved=await this.ctx.storage.get('feed')||{schema:1,group_id:GROUP,initialized:false,updated_at:null,items:[]};
  if(path==='/feed'){
   const seen=await this.ctx.storage.get(['confirmationSeen','filteredPostSeen']);
   return json({...saved,confirmation_seen:seen.has('confirmationSeen'),post_seen:saved.initialized||seen.has('filteredPostSeen')});
  }
  const post=await request.json();
  // Never publish private/paid/suggested/user-wall material, attachments, credentials or identity metadata.
  const valid=post&&Number.isSafeInteger(post.id)&&post.id>0&&post.owner_id===-GROUP&&post.from_id===-GROUP&&post.post_type==='post'&&Number.isSafeInteger(post.date)&&post.date>0&&post.date<=Date.now()/1000+300&&typeof post.text==='string'&&post.text.trim().length>0&&post.text.length<=30000;
  if(!valid||post.friends_only||post.marked_as_ads||post.donut?.is_donut){
   // Record only that a signed wall event arrived. Discard its content.
   if(!saved.initialized)await this.ctx.storage.put('filteredPostSeen',true);
   return new Response('ok');
  }
  // Serialized by storage transaction: duplicate/retried events never create duplicate posts.
  await this.ctx.storage.transaction(async store=>{
   const current=await store.get('feed')||saved;
   if(current.items.some(p=>p.id===post.id))return;
   const item={id:post.id,owner_id:-GROUP,from_id:-GROUP,post_type:'post',date:post.date,text:post.text};
   const items=[...current.items,item].sort((a,b)=>b.date-a.date||b.id-a.id).slice(0,MAX_POSTS);
   await store.put('feed',{schema:1,group_id:GROUP,initialized:true,updated_at:new Date().toISOString(),items});
  });
  return new Response('ok');
 }
}
