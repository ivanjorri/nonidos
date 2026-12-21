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
  function render(){
    body.replaceChildren();
    for(const b of room.querySelectorAll('nav button'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
    if(view==='filters')filters();else admins();
  }
  for(const b of room.querySelectorAll('nav button'))b.onclick=()=>run(async()=>{view=b.dataset.view;await refresh();render();});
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
