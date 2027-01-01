(()=>{
  'use strict';
  const $=s=>document.querySelector(s);
  const key='nonidos:volume:'+document.body.dataset.account;
  let volume=100,previous=100;
  try{
    const saved=Number(localStorage.getItem(key)??100);
    if(Number.isFinite(saved)&&saved>=0&&saved<=100)volume=saved;
    previous=volume||100;
  }catch{}
  const outputs=new Map(),playing=new Set();
  function output(context){
    if(!outputs.has(context)){
      const node=context.createGain();
      node.gain.value=volume/100;
      node.connect(context.destination);
      outputs.set(context,node);
    }
    return outputs.get(context);
  }
  let mediaContext;
  function audio(src,level=()=>300){
    const player=new Audio(src);
    let node;
    player.volume=.37;
    if(Math.abs(player.volume-.37)>.01){
      try{
        const C=window.AudioContext||window.webkitAudioContext;
        mediaContext??=new C();
        node=mediaContext.createGain();
        mediaContext.createMediaElementSource(player).connect(node).connect(output(mediaContext));
        player.addEventListener('play',()=>mediaContext.resume().catch(()=>{}));
      }catch{node=null}
    }
    player.refreshLevel=()=>{
      const factor=Math.min(300,Math.max(0,level()))/300;
      if(node)node.gain.value=factor;
      else player.volume=volume/100*factor;
      player.muted=!volume||!factor;
    };
    player.refreshLevel();
    player.onplay=()=>{playing.add(player);player.refreshLevel()};
    for(const ev of ['pause','ended','error','emptied'])player.addEventListener(ev,()=>playing.delete(player));
    return player;
  }
  function refreshLevels(){for(const player of playing)player.refreshLevel()}
  document.addEventListener('nonidos:mix',refreshLevels);
  function apply(value){
    volume=value;
    if(volume)previous=volume;
    try{localStorage.setItem(key,String(volume))}catch{}
    refreshLevels();
    for(const [ctx,node] of outputs){
      if(ctx.state==='closed')outputs.delete(ctx);
      else node.gain.setTargetAtTime(volume/100,ctx.currentTime,.008);
    }
    document.querySelectorAll('.master11').forEach(render);
  }
  function render(box){
    box.querySelector('input').value=volume;
    box.querySelector('output').textContent=volume+'%';
    const button=box.querySelector('button');
    button.setAttribute('aria-label',volume?'Silenciar la web':'Activar sonido de la web');
    button.setAttribute('aria-pressed',String(!volume));
    box.querySelector('.waves').style.display=volume?'':'none';
    box.querySelector('.mute').style.display=volume?'none':'';
  }
  function mount(box){
    box.classList.add('master11');
    box.title='Volumen de la web · No afecta al filtro ni al ZIP';
    box.innerHTML=`<button type="button"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h4l5-4v14l-5-4H3z"/><path class="waves" d="M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="mute" d="m16 9 6 6m0-6-6 6"/></svg></button><input type="range" min="0" max="100" step="1" aria-label="Volumen general de la web"><output></output>`;
    box.querySelector('button').onclick=()=>apply(volume?0:previous);
    box.querySelector('input').oninput=e=>apply(+e.target.value);
    render(box);
  }
  window.webSound={audio,output,mount};
  mount($('#volume11'));

  const dialog=$('#tickets11'),form=$('#write11'),msg=$('#feedback11'),history=$('#inbox11'),manual=$('#mail11');
  let busy=false,requestId;
  async function refresh(){
    try{
      const data=await cloud.feedback('list');
      $('#history11').textContent=(data.owner?'Bandeja de entrada':'Mis tickets')+' · '+data.items.length;
      history.replaceChildren();
      for(const row of data.items){
        const article=document.createElement('article');
        const title=document.createElement('strong'),meta=document.createElement('small'),detail=document.createElement('p');
        title.textContent=row.kind+' #'+row.id.slice(0,8);
        meta.textContent=row.sender+' · '+new Date(row.created_at).toLocaleString('es-ES');
        detail.textContent=row.detail;
        article.append(title,meta,detail);
        history.append(article);
      }
      if(!data.items.length)history.textContent='Todavía no hay tickets.';
    }catch{history.textContent='No se ha podido cargar el historial.'}
  }
  $('#suggest11').onclick=()=>{dialog.showModal();refresh()};
  $('#close11').onclick=()=>dialog.close();
  form.oninput=()=>{requestId=null;manual.hidden=true;msg.textContent=''};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy)return;
    const detail=$('#text11').value.trim(),kind=$('#kind11').value;
    if(detail.length<3){msg.textContent='Escribe al menos tres caracteres.';return}
    const id=requestId??=crypto.randomUUID();
    busy=true;form.querySelector('fieldset').disabled=true;
    manual.hidden=true;msg.textContent='Guardando ticket…';
    try{
      const ticket=await cloud.feedback('submit',{id,kind,detail});
      requestId=null;form.reset();refresh();
      const code='#'+ticket.id.slice(0,8);
      msg.textContent='Ticket '+code+' guardado. Enviando aviso…';
      const sent=await cloud.notifyTicket(id).catch(()=>false);
      if(sent)msg.textContent='Ticket '+code+' guardado. El servicio de correo ha aceptado el aviso.';
      else{
        msg.textContent='Ticket '+code+' guardado en Ñonidos. El aviso automático no se pudo enviar. Puedes enviarlo desde Gmail.';
        const query=new URLSearchParams({view:'cm',fs:'1',to:ticket.recipient,su:'[Ñonidos] '+ticket.kind+' '+code,body:ticket.detail});
        manual.href='https://mail.google.com/mail/?'+query;manual.hidden=false;
      }
    }catch(e){msg.textContent=e.message?.includes('cinco tickets')?e.message:'No pudimos confirmar el guardado. Comprueba tu conexión e inténtalo otra vez.'}
    finally{busy=false;form.querySelector('fieldset').disabled=false}
  };
})();
