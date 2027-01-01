(()=>{
  'use strict';
  const key=name=>name.normalize('NFC').toLowerCase();
  const enabled=(mix,name)=>mix?.boost?.[key(name)]===true;
  const supports=name=>/\.(mp3|wav)$/i.test(name);
  function download(blob,name){
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
  async function normalize(blob,name){
    if(!supports(name))throw Error('Convierte este audio a WAV o MP3 desde Estudio de sonido.');
    const ctx=new OfflineAudioContext(2,1,44100);
    const src=await ctx.decodeAudioData(await blob.arrayBuffer());
    if(src.duration>60)throw Error('Recorta primero el audio a 60 segundos o menos.');
    const clip=ctx.createBuffer(2,src.length,44100);
    const channels=[src.getChannelData(0),src.getChannelData(src.numberOfChannels>1?1:0)];
    // Use the loudest 250 ms to avoid amplifying pauses between phrases.
    const size=Math.min(src.length,11025);
    let rms=0,peak=0;
    for(let i=0;i+size<=src.length;i+=Math.max(1,size>>1)){
      let energy=0;
      for(const ch of channels)for(let j=i;j<i+size;j++)energy+=ch[j]*ch[j];
      rms=Math.max(rms,Math.sqrt(energy/(2*size)));
    }
    for(const ch of channels)for(const x of ch)peak=Math.max(peak,Math.abs(x));
    if(peak<0.0001)throw Error('No se detecta señal suficiente en '+name);
    const gain=Math.min(15.85,0.18/Math.max(rms,0.0001),1.6/peak);
    if(gain<=1.01)return blob;
    for(let c=0;c<2;c++){
      const data=clip.getChannelData(c);
      for(let i=0;i<data.length;i++){
        const v=channels[c][i]*gain,a=Math.abs(v);
        data[i]=a<=0.65?v:Math.sign(v)*(0.65+0.20*Math.tanh((a-0.65)/0.20));
      }
    }
    return /\.wav$/i.test(name)?NonidosStudio.encodeWav(clip):NonidosStudio.encodeMp3(clip);
  }
  const output=(blob,name,mix)=>enabled(mix,name)?normalize(blob,name):blob;
  function slider(scope,id,label,mix,tier){
    const master=scope==='master',v=master?mix.master:mix[scope]?.[id];
    const parent=scope==='items'?mix.tiers?.[tier]??mix.master:mix.master;
    const value=v??parent;
    return `<div class="mix13" data-scope="${scope}" data-key="${id}" data-tier="${tier||''}">
      <label>${label}<input type="range" min="0" max="300" step="1" value="${value??300}"></label>
      <output>${value??'Base'}</output><button type="button" class="assign-button" data-reset13 ${v==null?'disabled':''}>${master?'Original':'Heredar'}</button>
    </div>`
  }
  function bind({state,refresh,save,getAudio,meta,toast,stop}){
    const page=document.querySelector('#page-sounds');
    function change(box,value){
      const {scope,key:id}=box.dataset;
      const mix=state.mix??={};
      const section=scope==='master'?mix:(mix[scope]??={});
      const k=scope==='master'?'master':id;
      if(value===undefined)delete section[k];else section[k]=value;
      save();
      document.dispatchEvent(new Event('nonidos:mix'));
      for(const el of page.querySelectorAll('.mix13')){
        const {scope:s,key:n,tier}=el.dataset;
        const own=s==='master'?mix.master:mix[s]?.[n];
        const v=own??(s==='items'?mix.tiers?.[tier]:undefined)??mix.master;
        el.querySelector('input').value=v??300;
        el.querySelector('output').textContent=v??'Base';
        el.querySelector('button').disabled=own==null;
      }
    }
    page.addEventListener('input',e=>{
      const box=e.target.closest('.mix13');if(box)change(box,+e.target.value);
    });
    page.addEventListener('click',async e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.hasAttribute('data-reset13')){change(b.closest('.mix13'),undefined);return}
      if(b.id==='resetMix13'){
        if(!confirm('¿Restablecer todos los volúmenes del juego? Se mantienen las normalizaciones.'))return;
        state.mix={boost:state.mix?.boost||{}};save();refresh();document.dispatchEvent(new Event("nonidos:mix"));return
      }
      if(!b.dataset.boost13)return;
      const m=meta(b.dataset.boost13);if(!m)return;
      const project=state.projectId,name=m.fileName;
      stop();b.disabled=true;b.textContent='Procesando…';
      try{
        const was=enabled(state.mix,name),stored=await getAudio(m.id);
        const blob=was?stored.blob:await normalize(stored.blob,name);
        if(project!==state.projectId)return;
        if(!was&&blob===stored.blob){toast('Este archivo ya tiene suficiente nivel. Se mantiene el original.');return}
        const mix=state.mix??={};mix.boost??={};
        if(was)delete mix.boost[key(name)];else mix.boost[key(name)]=true;
        save();refresh();download(blob,name);
        toast((was?'Original recuperado':'Copia normalizada')+'. Para PoE online sustituye el archivo local con el mismo nombre.');
      }catch(err){toast(err.message,true)}
      finally{if(b.isConnected){b.disabled=false;b.textContent=enabled(state.mix,name)?'Restaurar':'Normalizar'}}
    });
  }
  window.Mix13={bind,slider,output,enabled,supports,download};
})();
