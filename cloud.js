(async()=>{
'use strict';
const el=id=>document.getElementById(id);
const notice=el('notice98');
try {
 const {url,key}=window.config99;
 if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)||!key.startsWith('sb_publishable_'))throw Error('Configuración de la nube incompleta.');
 const db=supabase.createClient(url,key,{auth:{flowType:'pkce'}});
 const bucket=db.storage.from('nonidos');
 const check=({data,error})=>{if(error)throw error;return data};
 const logout=async()=>{await db.auth.signOut({scope:'local'});location.replace('./')};
 el('leave99').onclick=logout;
 el('google98').onsubmit=async e=>{
   e.preventDefault();
   try{check(await db.auth.signInWithOAuth({provider:'google',options:{redirectTo:new URL('./',location.href).href,queryParams:{prompt:'select_account'}}}))}
   catch(e){notice.textContent=e.message}
 };
 const session=check(await db.auth.getSession()).session;
 if(!session){el('google98').hidden=false;if(location.search.includes('error'))notice.textContent='Google no completó la autorización.';return}
 el('leave99').hidden=false;
 const user=check(await db.auth.getUser()).user;
 const rpc=async(op,payload={})=>{
   const result=await db.rpc('n_group',{op,payload});
   if(result.error?.message.includes('Acceso restringido')&&document.body.dataset.account)location.reload();
   return check(result)
 };
 const list=await rpc('list');
 let pack={manifest:[],clips:{}};
 const catalog=check(await db.from('n_audio').select('meta').order('position'));
 const objects=catalog.length?[]:check(await bucket.list('',{search:'pack.json'}));
 pack.manifest=catalog.map(row=>row.meta);
 if(objects.some(o=>o.name==='pack.json')){
   notice.textContent='Cargando biblioteca privada…';
   const cache='nonidos:pack:'+user.id+':'+objects.find(o=>o.name==='pack.json').id;
   const file=await caches.open(cache);
   const cached=await file.match('./pack.json');
   if(cached)pack=await cached.json();
   else {
     const blob=check(await bucket.download('pack.json'));
     pack=JSON.parse(await blob.text());
     await file.put('./pack.json',new Response(blob)).catch(()=>{});
   }
 }
 window.NonidosPack=pack.manifest;
 window.cloud={
   async gear(expected=null,items=null){return check(await db.rpc("n_gear_sync",{expected,items}))},
   async clip(id){
     if(!pack.clips[id]){
       const row=check(await db.from('n_audio').select('mp3').eq('id',id).single());
       pack.clips[id]=row.mp3;
     }
     return new Blob([Uint8Array.from(atob(pack.clips[id]),c=>c.charCodeAt(0))],{type:'audio/mpeg'});
   },
   async upload(file){
     const data=JSON.parse(await file.text());
     if(!data.manifest?.length||!data.manifest.every(m=>/^pack-\d+$/.test(m.id)&&atob(data.clips[m.id]).length===m.size))throw Error('Pack no válido');
     check(await bucket.upload('pack.json',file));location.reload()
   },
   watch:fn=>db.channel('grupo').on('postgres_changes',{event:'INSERT',schema:'public',table:'n_versions'},fn).subscribe(),
   async edge(path,options={}){
     if(!path.startsWith('/api/'))throw Error('Ruta desconocida');
     const jwt=check(await db.auth.getSession()).session?.access_token;
     return fetch(url+'/functions/v1/poe'+path,{...options,headers:{apikey:key,Authorization:'Bearer '+jwt}})
   },
   async feedback(op,payload={}){
     return check(await db.rpc('n_feedback',{op,payload}));
   },
   async notifyTicket(id){
     const jwt=check(await db.auth.getSession()).session?.access_token;
     if(!jwt)return false;
     const res=await fetch(url+'/functions/v1/ticket-mail',{method:'POST',
       headers:{apikey:key,Authorization:'Bearer '+jwt,'Content-Type':'application/json'},
       body:JSON.stringify({id}),signal:AbortSignal.timeout(15000)});
     return res.ok&&(await res.json()).sent===true;
   },
   async api(op,d={}){
     if(op==="poe")return check(await db.rpc("n_poe",{op:d.action,payload:d.payload||{}}));
     if(op==='removeAccess')return check(await db.rpc('n_remove_access',{target_email:d.email}));
     if(op==='logout')return logout();
     if(op==='open'){
       const v=(await rpc('list')).versions.find(v=>v.id===d.id&&v.rev===d.rev);
       if(!v)throw Error('Versión no disponible');
       const blob=check(await bucket.download(v.path));
       return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).json()
     }
     if(op!=='save'&&op!=='delete')return rpc(op,d);
     const args={id:d.id,rev:d.rev};
     if(op==='save'){
       const raw=new Blob([JSON.stringify({doc:d.doc,clips:d.clips})]);
       const blob=await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).blob();
       args.title=d.doc.projectName||'Mi filtro';
       args.path=user.id+'/'+crypto.randomUUID()+'.bin';
       check(await bucket.upload(args.path,blob,{contentType:'application/octet-stream'}))
     }
     let result;
     try{result=await rpc(op,args)}
     catch(e){if(args.path)await bucket.remove([args.path]);throw e}
     const {id,rev,obsolete}=result;
     if(obsolete?.length)await bucket.remove(obsolete);
     return {id,rev}
   }
 };
 const res=await fetch('./editor.html',{cache:'no-store'});
 if(!res.ok)throw Error('No se pudo abrir el editor');
 const doc=new DOMParser().parseFromString(await res.text(),'text/html');
 const scripts=Array.from(doc.scripts,s=>s.getAttribute('src'));
 doc.querySelectorAll('script').forEach(s=>s.remove());
 document.head.replaceChildren(...doc.head.childNodes);
 document.body.style.visibility='hidden';document.body.className='';document.body.dataset.account=user.id;document.body.dataset.display=list.display;
 document.body.replaceChildren(...doc.body.childNodes);
 const icons=new Map();
 const loadIcon=async image=>{
   const id=image.dataset.gameIcon;
   if(!/^[a-f0-9]+$/i.test(id))return;
   const n=parseInt(id.slice(0,2),16)%32;
   try{
     if(!icons.has(n))icons.set(n,fetch('assets/icons-'+n+'.json').then(r=>r.json()));
     const data=(await icons.get(n))[id];
     if(data&&image.dataset.gameIcon===id)image.src='data:image/webp;base64,'+data;
   }catch{icons.delete(n)}
 };
 const visible=new IntersectionObserver(rows=>{for(const r of rows)if(r.isIntersecting){visible.unobserve(r.target);loadIcon(r.target)}},{rootMargin:'200px'});
 new MutationObserver(rows=>{
   for(const row of rows){
     if(row.type==='attributes'){visible.observe(row.target);continue}
     for(const n of row.addedNodes)if(n.nodeType===1){
       if(n.matches('img[data-game-icon]'))visible.observe(n);
       n.querySelectorAll('img[data-game-icon]').forEach(i=>visible.observe(i))
     }
   }
 }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-game-icon']});
 db.auth.onAuthStateChange((event,s)=>{if(!s||s.user.id!==user.id)location.replace('./')});
 for(const src of scripts)await new Promise((ok,fail)=>{
   const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=()=>fail(Error('No se pudo cargar '+src));document.body.append(s)
 })
document.body.style.visibility='';
} catch(e){document.body.style.visibility='';notice.textContent=e.message;if(!notice.isConnected)alert(e.message)}
})();
