window.startGroup=({state,pick,projectKeys,getAudio,storeAudio,switchProject,makeId,saveState,updateApp,ruleSummary})=>{
  const $=s=>document.querySelector(s);
  const me=document.body.dataset.account;
  const room=$('#room97'),msg=$('#msg97'),body=$('#body97'),group=$('#group97');
  let list={versions:[],members:[]},view='filters',busy=false;
  const api=cloud.api;
  function node(parent,tag,text,cls){
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    if(cls)n.className=cls;
    parent.append(n);return n;
  }
  function button(parent,title,fn,cls){
    const b=node(parent,'button',title,cls);
    b.type='button';b.onclick=()=>run(fn);return b;
  }
  async function run(fn){
    if(busy)return;
    busy=true;msg.textContent='';
    try{await fn();}
    catch(e){msg.textContent=e.message;room.scrollTop=0;}
    finally{busy=false;}
  }
  const time=t=>new Date(t*1000).toLocaleString('es-ES');
  const latest=id=>list.versions.find(v=>v.id===id);
  function badge(){
    const v=latest(state.shared?.id);
    group.textContent=v && v.rev>state.shared.rev?'Grupo · Nueva versión':state.shared?'Grupo · v'+state.shared.rev:'Mi grupo';
  }
  async function refresh(){
    list=await api('list');
    const admin=list.role==='admin';
    room.querySelector('nav [data-view=admins]').hidden=!admin;
    room.querySelector('small').textContent=list.display+' · '+roles[list.role];
    document.body.dataset.display=list.display;
    $('#playerName').value=list.display;
    $('#playerAvatar').textContent=list.display.slice(0,1).toUpperCase();
    $('.group-meta span').textContent=roles[list.role]+' · PoE2';
    if(list.picture && !$('.player-chip img')){
      portrait($('.player-chip'),list.picture);
      $('#playerAvatar').hidden=true;
    }
    if(!admin && view==='admins'){view='filters';render();}
    badge();
  }
  async function snapshot(){
    if(!state.filterText)throw Error('Carga primero un filtro de NeverSink.');
    const doc=structuredClone(pick(state,projectKeys));
    if(doc.resumeRules)Object.assign(doc,doc.resumeRules);
    delete doc.resumeRules;delete doc.pausedRules;delete doc.shared;
    const clips=Object.create(null);
    const assignments=[...Object.values(doc.sounds),...Object.values(doc.tierSounds)];
    let bytes=0;
    for(const m of assignments){
      if(!m.id||Object.hasOwn(clips,m.id))continue;
      const rec=await getAudio(m.id);
      if(!rec?.blob)throw Error('Falta el audio '+m.fileName+'. Reasígnalo antes de compartir.');
      bytes+=rec.blob.size;
      if(bytes>35*1024*1024)throw Error('Los audios asignados superan los 35 MiB.');
      clips[m.id]=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=()=>reject(Error('No se pudo leer '+m.fileName));
        reader.readAsDataURL(rec.blob);
      });
    }
    return {doc,clips};
  }
  async function publish(copy){
    msg.textContent='Preparando el filtro y sus audios…';
    const data=await snapshot();
    const ref=copy?{rev:0}:state.shared;
    const result=await api('save',{...data,...ref});
    if(state.projectId===data.doc.projectId){state.shared=result;saveState();}
    await refresh();render();
    msg.textContent='Versión '+result.rev+' guardada. Ya está disponible para los tres.';
  }
  async function load(v){
    if(state.filterText&&!confirm('Se archivará el filtro actual en este navegador. ¿Abrir «'+v.title+'» v'+v.rev+' con sus ajustes de visibilidad y tiers?'))return;
    msg.textContent='Abriendo versión '+v.rev+'…';
    const {doc,clips}=await api('open',{id:v.id,rev:v.rev});
    if(!state.filterText && ruleSummary(doc).length && !confirm('Esta versión incluye cambios de tier y visibilidad. ¿Abrir con estos ajustes activos?')){
      msg.textContent='Apertura cancelada.';return;
    }
    const ids=new Map();
    for(const meta of [...Object.values(doc.sounds),...Object.values(doc.tierSounds)]){
      if(!meta.id)continue;
      const old=meta.id;
      if(!ids.has(old)){
        const key=makeId(),bytes=Uint8Array.from(atob(clips[old]),x=>x.charCodeAt(0));
        await storeAudio(key,new File([bytes],meta.fileName,{type:'audio/'+(/\.mp3$/i.test(meta.fileName)?'mpeg':meta.fileName.split('.').pop())}));
        ids.set(old,key);
      }
      meta.id=ids.get(old);
    }
    for(const activity of doc.activities||[]){
      if(activity.type!=='sound')continue;
      for(const field of ['oldValue','newValue']){
        const meta=activity[field];
        if(!meta?.id)continue;
        if(ids.has(meta.id))meta.id=ids.get(meta.id);
        else {activity.type='archived';activity[field]=null;}
      }
    }
    doc.projectId=makeId();
    doc.shared={id:v.id,rev:v.rev};
    await switchProject(doc,true);
    badge();room.close();
  }
  function row(parent,title,sub){
    const box=node(parent,'div',null,'row97'),desc=node(box,'div');
    node(desc,'strong',title);node(desc,'p',sub);
    return box;
  }
  function filters(){
    node(body,'small','BORRADOR DE ESTE NAVEGADOR');
    node(body,'h3',state.filterText?state.projectName:'Aún no has cargado un filtro');
    const v=latest(state.shared?.id);
    const rules=ruleSummary(state.resumeRules||state).length;
    if(list.role==='guest')node(body,'p','Puedes abrir, probar y descargar los filtros. Necesitas permiso de edición para guardar cambios en el grupo.');
    else if(state.filterText){
      node(body,'p','Al guardar compartes el filtro, sus ajustes, el historial y los audios asignados. '+(rules?rules+' ajustes de visibilidad o tier incluidos, también si están en pausa.':''));
      const tools=node(body,'div',null,'tools97');
      if(state.shared){
        const outdated=!v||v.rev!==state.shared.rev;
        button(tools,'Guardar cambios en el grupo',()=>publish(false),'primary97').disabled=outdated;
        button(tools,'Compartir como copia',()=>publish(true));
        node(body,'p',outdated?'Tu borrador parte de una versión anterior. Guárdalo como copia antes de abrir la última.':'Basado en la versión '+v.rev+' de '+v.actor+'.',outdated?'pending97':'');
      }else button(tools,'Compartir filtro actual',()=>publish(true),'primary97');
    }
    node(body,'h3','Filtros del grupo');
    if(!list.versions.length)node(body,'p','Aquí aparecerán los filtros que compartáis.');
    for(const entry of list.versions){
      if(latest(entry.id)!==entry)continue;
      const revisions=list.versions.filter(r=>r.id===entry.id);
      const line=row(body,entry.title,'v'+entry.rev+' · '+entry.actor+' · '+time(entry.stamp));
      button(line,'Abrir',()=>load(entry));
      if(list.role==='admin')button(line,'Eliminar',async()=>{
        if(!confirm('¿Eliminar «'+entry.title+'» y todas sus versiones del grupo? No se podrá deshacer.'))return;
        await api('delete',{id:entry.id,rev:entry.rev});
        if(state.shared?.id===entry.id){delete state.shared;saveState();}
        await refresh();render();
      });
      if(revisions.length>1){
        const history=node(body,'details');
        node(history,'summary','Ver versiones anteriores de '+entry.title);
        for(const v of revisions.slice(1))button(row(history,v.title,'v'+v.rev+' · '+v.actor+' · '+time(v.stamp)),'Abrir copia',()=>load(v));
      }
    }
    node(body,'p','Se conservan las 10 últimas versiones de cada filtro. Los cambios locales se comparten cuando pulsas Guardar.');
    button(body,'Actualizar lista',async()=>{await refresh();render();});
  }
  function input(form,title,type='text'){
    const label=node(form,'label',title),i=node(label,'input');
    i.type=type;i.required=true;i.autocomplete=type==='password'?'current-password':'off';
    return i;
  }
  const roles={admin:'Administrador',editor:'Editor',guest:'Invitado'};
  function portrait(parent,url){
    if(!/^https:\/\/lh\d+\.googleusercontent\.com\//.test(url))return;
    const image=node(parent,'img',null,'photo98');
    image.alt='';image.referrerPolicy='no-referrer';image.src=url;
    image.onerror=()=>image.remove();
    parent.prepend(image);
  }
  function googlePanel(){
    const members=list.members;
    node(body,'h3','Acceso con Google');
    node(body,'p','Los administradores gestionan accesos y filtros. Los editores pueden compartir cambios. Los invitados pueden abrir y descargar versiones.');
    function selector(parent,role){
      const select=node(parent,'select');
      select.setAttribute('aria-label','Permiso de acceso');
      Object.entries(roles).forEach(([key,label])=>select.add(new Option(label,key)));
      select.value=role;
      return select;
    }
    async function change(op,email,id,role){
      const text={remove:'¿Eliminar '+email+' del grupo? Perderá el acceso hasta que vuelvas a autorizarlo. Se conservarán los filtros compartidos y el historial.',grant:'¿Autorizar a '+email+' como '+roles[role]+'?',invite:'¿Reservar acceso para '+email+' como '+roles[role]+'?',block:'¿Bloquear a '+email+' en la nube?',revoke:'¿Cerrar las sesiones de '+email+'?',cancel:'¿Retirar la autorización de '+email+'?'};
      if(!confirm(text[op]))return;
      await api(op==='remove'?'removeAccess':'googleManage',{op,email,id,role});
      await refresh();render();msg.textContent='Acceso actualizado.';room.scrollTop=0;
    }
    const form=node(body,'form',null,'grant98');
    const email=input(form,'Autorizar un correo','email');
    email.placeholder='amigo@gmail.com';
    const role=selector(form,'guest');
    node(form,'button','Autorizar','primary97');
    form.onsubmit=e=>{e.preventDefault();run(()=>change('invite',email.value.trim(),null,role.value));};
    node(body,'p','No se envía un correo. Comparte la dirección de la web. Escribe el correo exacto de Google. Solo las cuentas autorizadas acceden al grupo.');
    for(const [status,title] of Object.entries({active:'Miembros',invited:'Autorizaciones previas',blocked:'Cuentas bloqueadas'})){
      const users=members.filter(u=>u.status===status);
      if(!users.length && status!=='pending')continue;
      node(body,'h3',title+' · '+users.length);
      for(const u of users){
        const line=row(body,(u.display||u.email)+(u.email===list.display?' · Tú':''),[u.display?u.email:'',u.status==='active'?roles[u.role]:'',u.last?time(u.last):''].filter(Boolean).join(' · '));
        portrait(line,u.picture);
        if(u.email===list.display)continue;
        const options=selector(line,u.role);
        const act=(op,title,style)=>button(line,title,()=>change(op,u.email,u.id,options.value),style);
        act('grant',status==='pending'?'Aprobar':status==='blocked'?'Desbloquear':'Guardar',status==='pending'?'primary97':'');
        
        if(status==='invited')act('cancel','Retirar');
        else if(status!=='blocked')act('block',status==='pending'?'Rechazar':'Bloquear');
        act('remove','Eliminar correo','del10');
      }
    }
    button(body,'Actualizar permisos',async()=>{await refresh();render();});
  }


  function admins(){
    googlePanel();
    node(body,'h3','Importar desde la versión local');
    node(body,'p','Selecciona un filtro .nonidos exportado con migrar.py. Se publicará como copia independiente.');
    const file=node(body,'input');file.type='file';file.accept='.nonidos';
    file.onchange=()=>run(async()=>{
      if(!file.files[0])return;
      const {doc,clips}=JSON.parse(await file.files[0].text());
      if(!doc?.filterText||!clips||!doc.sounds||!doc.tierSounds)throw Error('Copia no válida');
      if(!confirm('¿Compartir '+doc.projectName+' y sus audios con el grupo?'))return;
      await api('save',{doc,clips,rev:0});view='filters';await refresh();render();
    });
    if(!window.NonidosPack?.length){
      node(body,'h3','Biblioteca privada');
      node(body,'p','Selecciona pack.json una sola vez para los tres.');
      const pack=node(body,'input');pack.type='file';pack.accept='.json';
      pack.onchange=()=>run(async()=>{if(pack.files[0])await cloud.upload(pack.files[0]);});
    }
  }
  const poe=(action,payload)=>api('poe',{action,payload});
  function link(parent,title,path){
    const a=node(parent,'a',title+' ↗');a.href='https://www.pathofexile.com/'+path;a.target='_blank';a.rel='noopener noreferrer';
  }
  async function packZip(){
    const items=window.NonidosPack,entries=[],names=new Set();
    if(items.length!==107)throw Error('El pack está incompleto. Recarga la página.');
    for(let i=0;i<items.length;i+=5){
      msg.textContent='Descargando audios · '+i+' / '+items.length;
      await Promise.all(items.slice(i,i+5).map(async m=>{
        const name=m.fileName;
        if(!/^[^\\/:*?"<>|;\x00-\x1f]+\.mp3$/i.test(name)||names.has(name.toLowerCase()))throw Error('Nombre no válido o repetido en el pack.');
        names.add(name.toLowerCase());
        entries.push({name,data:(await getAudio(m.id)).blob});
      }));
    }
    const a=document.createElement('a');
    a.href=URL.createObjectURL(await NonidosZip.createZip(entries));a.download='Nonidos-107-originales.zip';
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);msg.textContent='107 MP3 preparados. Extrae los archivos directamente en Path of Exile 2.';
  }
  function flat(text,files=[]){
    const byName=new Map(),aliases=new Map(),used=new Set(),extras=new Set();
    for(const m of window.NonidosPack){
      byName.set(m.fileName.toLowerCase(),m.fileName);
      aliases.set(m.id+'.mp3',m.fileName);
    }
    for(const m of files){
      const key='sounds/'+m.zipName;
      if(aliases.has(key)&&aliases.get(key)!==m.fileName)throw Error('Conflicto de nombres en '+key);
      aliases.set(key,m.fileName);
    }
    const body=text.replace(/^([ \t]*CustomAlertSound(?:Optional)?[ \t]+)(?:"([^"\r\n]*)"|([^\s#]+))/gmi,(match,p,q,b)=>{
      const raw=q??b;
      if(!raw||/^none$/i.test(raw))return match;
      const names=raw.split(';').map(path=>{
        const full=path.trim().replaceAll('\\','/'),base=full.split('/').pop();
        const name=aliases.get(full)||aliases.get(base)||byName.get(base.toLowerCase())||base;
        if(!/^[^\\/:*?"<>|;\x00-\x1f]+\.(mp3|wav|ogg)$/i.test(name))throw Error('Revisa el audio '+path);
        if(!byName.has(name.toLowerCase()))extras.add(name);
        used.add(name);return name;
      });
      return p+'"'+names.join(';')+'"';
    });
    return {body,used,extras};
  }
  async function prepare(v){
    msg.textContent='Preparando la versión compartida…';
    const {doc,clips}=await api('open',{id:v.id,rev:v.rev});
    const e=NonidosEngine,changes=ruleSummary(doc).length;
    const g=changes?e.buildCustomizedFilter(doc.filterText,doc.sounds,doc.groupOverrides||{},doc.itemOverrides||{},doc.tierOverrides||{},doc.customTiers||{},doc.tierSounds):
      e.buildOriginalFilter(doc.filterText,doc.sounds,doc.tierSounds);
    if(g.unsupported.length&&!changes)throw Error('Revisa las asignaciones de '+g.unsupported.join(', '));
    const seen=new Map();
    for(const m of g.audioFiles){
      const name=m.fileName.toLowerCase(),orig=window.NonidosPack.find(a=>a.fileName.toLowerCase()===name);
      if(!clips[m.id]||seen.has(name)&&seen.get(name)!==clips[m.id])throw Error('Falta el audio o hay dos distintos con el nombre '+m.fileName);
      seen.set(name,clips[m.id]);
      if(orig){
        const bytes=Uint8Array.from(atob(clips[m.id]),c=>c.charCodeAt(0));
        const ref=new Uint8Array(await (await getAudio(orig.id)).blob.arrayBuffer());
        if(bytes.length!==ref.length||bytes.some((b,i)=>b!==ref[i]))throw Error('Hay un audio diferente con el mismo nombre que '+orig.fileName+'.');
      }
    }
    const result=flat(e.applyVolumes(e.applyAppearance(g.text,doc.appearances||{}),doc),g.audioFiles);
    const boosted=[...result.used].filter(name=>Mix13.enabled(doc.mix,name));
    async function getCopies(original){
      const entries=[];
      for(const name of boosted){
        msg.textContent='Preparando '+name;
        const data=seen.get(name.toLowerCase()),ref=window.NonidosPack.find(a=>a.fileName===name);
        const blob=data?new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))]):ref?(await getAudio(ref.id)).blob:null;
        if(!blob)throw Error('Falta el archivo '+name+' en el grupo.');
        entries.push({name,data:original?blob:await Mix13.output(blob,name,doc.mix)});
      }
      Mix13.download(await NonidosZip.createZip(entries),original?'Originales.zip':'Normalizados.zip');
      msg.textContent='Extrae los archivos en la carpeta de filtros de PoE 2.';
    }
    return {...result,changes,unsupported:g.unsupported,boosted,getCopies};
  }
  async function online(){
    await refresh();
    const {id,seq,history}=await poe('list'),admin=list.role==='admin',v=latest(id);
    view='poe';render();msg.textContent='';room.scrollTop=0;
    const hero=node(body,'div',null,'release11');
    node(hero,'small','FILTRO OFICIAL · PUBLICACIÓN MANUAL');
    node(hero,'h3',v?v.title+' · v'+v.rev:'Elige un filtro del grupo');
    node(hero,'p',v?'Se usará la última versión compartida. Guarda antes los cambios locales en Filtros compartidos.':'Comparte un filtro desde Filtros compartidos y selecciónalo aquí.');
    if(v&&admin)button(hero,'Preparar publicación',async()=>stage(v,await prepare(v)),'primary97');
    const info=node(hero,'p');link(info,'Seguir NONIDOS','item-filter/ANegepIM');
    if(admin){
      const pick=node(hero,'details');pick.open=!v;
      node(pick,'summary',v?'Cambiar filtro oficial':'Filtros disponibles');
      for(const f of list.versions.filter(x=>latest(x.id)===x&&x.id!==id)){
        button(row(pick,f.title,'v'+f.rev+' · '+f.actor),'Elegir',async()=>{
          if(!confirm('¿Usar «'+f.title+'» como filtro oficial para todos? Esto no modifica PoE.'))return;
          await poe('select',{id:f.id,rev:f.rev,seq});await online();
        });
      }
    }
    function stage(entry,result,restore=false){
      msg.textContent='';hero.replaceChildren();room.scrollTop=0;
      node(hero,'small',restore?'RESTAURAR PUBLICACIÓN':'PUBLICAR EN NONIDOS');
      node(hero,'h3',entry.title+' · v'+entry.rev);
      node(hero,'p',result.used.size+' audios · '+new Blob([result.body]).size.toLocaleString('es-ES')+' bytes'+(result.changes?' · '+result.changes+' ajustes de reglas incluidos':''));
      if(result.boosted?.length){
        node(hero,'p','Cada jugador debe instalar estas copias en la carpeta del juego. PoE solo sincroniza el texto. Archivos: '+result.boosted.join(', '));
        button(hero,'Descargar normalizados',()=>result.getCopies(false));
        button(hero,'Descargar originales',()=>result.getCopies(true));
      }
      if(result.extras.size)node(hero,'p','Fuera del pack. Instalad también estos archivos en los tres equipos antes de publicar: '+[...result.extras].join(', '),'pending97');
      if(result.unsupported?.length)node(hero,'p','Sonidos sin aplicar: '+result.unsupported.join(', '),'pending97');
      node(hero,'p','El filtro será público. Revisa el texto y sus comentarios antes de copiarlo.');
      const details=node(hero,'details');node(details,'summary','Revisar texto y audios');
      node(details,'p',[...result.used].join(' · '));
      const area=node(details,'textarea');area.value=result.body;area.readOnly=true;area.setAttribute('aria-label','Contenido del filtro');
      const copy=button(hero,'1 · Copiar filtro',async()=>{
        try{await navigator.clipboard.writeText(result.body);msg.textContent='Copiado. Pégalo en NONIDOS y guarda en PoE.'}
        catch{details.open=true;area.focus();area.select();msg.textContent='Copia manualmente el texto seleccionado.'}
        done.disabled=false;
      },'primary97');
      const step=node(hero,'p');link(step,'2 · Abrir mis filtros de PoE','my-account/item-filters');
      node(hero,'p','Con la cuenta propietaria, pulsa Edit en NONIDOS, sustituye el contenido completo y guarda. La sincronización puede tardar varios minutos.');
      const tools=node(hero,'div',null,'tools97');
      const done=button(tools,'3 · Ya lo guardé en PoE',async()=>{
        if(!confirm('¿Registrar que has guardado esta versión en PoE? Ñonidos no puede comprobarlo automáticamente.'))return;
        await poe(restore?'restore':'confirm',restore?{seq,source:entry.seq}:{seq,id:entry.id,rev:entry.rev,body:result.body});
        await online();msg.textContent='Publicación registrada en el historial del grupo.';
      });done.disabled=true;
      button(tools,'Cancelar',online);
    }
    const pack=row(body,'Biblioteca original · 107 MP3','Extrae los MP3 sueltos en Documentos → My Games → Path of Exile 2. Solo una vez por equipo.');
    button(pack,'Descargar MP3 (.zip)',packZip);
    node(body,'h3','Historial de publicaciones');
    node(body,'p',history.length?'Últimas 10 confirmaciones manuales. Restaurar recupera el texto para volver a publicarlo sin modificar el borrador ni el filtro elegido.':'Todavía no se ha confirmado ninguna publicación.');
    for(const h of history){
      const line=row(body,h.title+' · v'+h.rev+(h.restored?' · Restaurada':''),new Date(h.stamp).toLocaleString('es-ES')+' · '+h.actor);
      if(admin)button(line,'Restaurar',async()=>{
        const {body:text}=await poe('read',{source:h.seq});
        stage(h,{...flat(text),body:text},true);
      });
    }
  }
  $('#publish11').onclick=()=>run(async()=>{room.showModal();await online()});
  function render(){
    body.replaceChildren();
    for(const b of room.querySelectorAll('nav button'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
    if(view==='filters')filters();else if(view==='admins')admins();
  }
  for(const b of room.querySelectorAll('nav button'))b.onclick=()=>run(async()=>{if(b.dataset.view==='poe')return online();view=b.dataset.view;await refresh();render();});
  group.onclick=()=>run(async()=>{
    room.showModal();await refresh();view='filters';render();
  });
  $('.group-switcher').onclick=()=>group.click();
  $('.group-switcher').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();group.click();}};
  $('#close97').onclick=()=>{if(!busy)room.close();};
  room.oncancel=e=>{if(busy)e.preventDefault();};
  room.onclose=()=>{body.replaceChildren();msg.textContent='';};
  $('#leave97').onclick=async()=>{
    try{await api('logout');location.replace('./');}catch(e){alert(e.message);}
  };
  async function poll(){
    if(document.hidden||busy)return;
    try{await refresh();}catch{group.textContent='Sin conexión';}
  }
  cloud.watch(poll);poll();setInterval(poll,30000);
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  document.addEventListener('visibilitychange',poll);
  return badge;
};
