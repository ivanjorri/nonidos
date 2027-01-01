window.createSimulator = function(api) {
'use strict';
const {state, getFilterModel, getPlan, labelStyleFor, tierDisplayLabel, itemArt, showToast} = api;
const root = document.querySelector('#page-sim'), $ = selector => root.querySelector(selector);
const ctx = $('canvas').getContext('2d');
const engine = window.NonidosEngine, market = window.NonidosMarket;
const statuses = {show:'Visible',hide:'Oculto',mixed:'Condicional'};
let active=false, drawn=false, model, project, mine=true, choice, batch=[], entries=[], byId, pools;
let request=0, refreshTimer, audioCtx, gain, generation=0, hideTimer;
const playing = new Set(), timers = new Set();
const option = (text,value)=>new Option(text,value);
const label = e => tierDisplayLabel(e.tier);
const fmt = n => n>0 ? n.toLocaleString('es-ES',{maximumSignificantDigits:4}) : '0';
const view = e => mine ? e.live : e.base;
const changed = e => e.live.status!==e.base.status || e.live.tier!==e.base.tier || !!e.live.audio&&!e.live.audio.imported;
function arena(){
 let seed=3514
 const rand=()=>((seed=seed*16807%2147483647)/2147483647)
 const c=ctx
 function glow(x,y,r,a,b){
 let g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,a);g.addColorStop(1,b);c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r)}
 c.fillStyle='#101317';c.fillRect(0,0,1500,900)
 c.save();c.translate(750,455);c.scale(1,.63);c.rotate(Math.PI/4)
 for(let i=-13;i<13;i++)for(let j=-13;j<13;j++){
  const n=32+Math.floor(rand()*21),x=100*i,y=100*j
  c.fillStyle='rgb('+n+','+(n+4)+','+(n+5)+')';c.strokeStyle='#69695e';c.lineWidth=1.5
  c.beginPath();c.roundRect(x+2,y+2,96,96,rand()*12);c.fill();c.stroke()
  for(let k=0;k<4;k++){c.strokeStyle='#0002';c.beginPath();c.moveTo(x+rand()*99,y);c.lineTo(x+rand()*99,y+70);c.stroke()}
 }
 c.fillStyle='#151a1ac0';c.beginPath();c.arc(0,0,495,0,Math.PI*2);c.fill()
 for(let r of [62,75,137,284,295,376,415,430,480,489]){
  c.beginPath();c.arc(0,0,r,0,Math.PI*2);c.strokeStyle='#aa8f5d99';c.lineWidth=r%2?5:1.6;c.stroke()
 }
 for(let i=0;i<96;i++){
  c.rotate(Math.PI/48);c.strokeStyle='#c2a87690';c.lineWidth=2;c.beginPath();c.moveTo(0,430);c.lineTo(0,i%4?450:478);c.stroke()
  if(i%8===0){c.beginPath();c.moveTo(0,62);c.lineTo(72,269);c.lineTo(0,410);c.lineTo(-72,269);c.closePath();c.stroke()}
 }
 c.restore()
 const pix=c.getImageData(0,0,1500,900)
 for(let j=0;j<pix.data.length;j+=4){let z=rand()*28-14;for(let i=0;i<3;i++)pix.data[j+i]+=z}
 c.putImageData(pix,0,0)
 glow(750,450,900,'#080e1100','#030609ee')
 for(const x of [105,1395])for(const y of [145,755]){
  glow(x,y,295,'#e7681a91','#a3490700')
  for(let r=48;r>15;r-=8){c.fillStyle=r%16?'#453628':'#191a1c';c.beginPath();c.ellipse(x,y,r,r*.75,0,0,Math.PI*2);c.fill()}
  glow(x,y,72,'#ffb32f','#ff6f0000')
  for(let k=0;k<28;k++)glow(x+rand()*40-20,y-rand()*45,rand()*18+6,'#fff6b8','#ff730000')
  for(let k=0;k<46;k++){c.fillStyle='#ffc67f';c.fillRect(x+rand()*75-38,y-rand()*120,2,3)}
 }
}

// Resolve only explicit bases. Keep the same classification and audio precedence as the editor.
function catalogue() {
  const original=engine.visibilityIndex(model,{}), custom=engine.visibilityIndex(model,state);
  const forced=engine.getEffectiveItemModes(model,state.itemOverrides,state.groupOverrides);
  const plan=getPlan();
  entries=[]; pools=new Map();
  for (const list of model.tierLists) {
    if (!list.items.length) continue;
    const tiers=[...list.tiers,...(state.customTiers[list.key]||[]).filter(t=>list.tiers.some(x=>x.key===t.styleSourceTier))
      .map(t=>({...t,key:t.id,custom:true}))];
    pools.set(list.key,{list,tiers});
    for (const item of list.items) {
      const n=item.name, id=JSON.stringify([list.key,n]), index=item.ruleIndices[0];
      const first=tiers.find(t=>t.key===(item.tiers[0]||'untiered')) || tiers[0];
      if (!first) continue;
      const dest=engine.normalizeTierOverride(state.tierOverrides[list.key]?.[n]);
      const tier=tiers.find(t=>t.key===dest)||first;
      const restricted=['hide','show'].includes(forced[n]);
      const base={tier:first,status:original(item),style:labelStyleFor(item,list,first,first.key,true)};
      let style=restricted ? labelStyleFor(item,list,first,first.key) : labelStyleFor(item,list,tier,first.key);
      if(forced[n]==='show' && base.status==='hide'){
        const show=item.ruleIndices.map(i=>model.rules[i]).find(r=>r.action==='Show');
        style=labelStyleFor({name:n,visual:show?.visual||{}},list,{key:first.key,visual:{}},first.key);
      }
      // A shared tier style may include another rule's alert. Use the actual rule for audio.
      base.ruleAudio=model.rules[index].visual;base.audio=plan.imported?.byIndex.get(index);
      const live={tier,status:custom(item),audio:plan.forRule(n,index),style,
        ruleAudio:style===base.style || tier===first&&!restricted ? base.ruleAudio : style.visual};
      const entry={id,n,list,item,tier,base,live,restricted,line:model.rules[index].start+1};
      entries.push(entry);
    }
  }
  byId=new Map(entries.map(e=>[e.id,e]));
}
function picker(){
  const q=$('#simSearch').value.toLowerCase().trim();
  const matches=entries.filter(e=>(e.n+' '+e.list.label).toLowerCase().includes(q)).sort((a,b)=>a.n.localeCompare(b.n));
  $('#pick').replaceChildren(...matches.map(e=>option(e.n+' · '+e.list.label,e.id)));
  $('#pick').disabled=$('#single').disabled=!matches.length;
  $('.inspect').hidden=!matches.length;
  if(!matches.length){$('#pick').add(option('Sin coincidencias',''));return}
  if(!matches.includes(choice))choice=matches[0];
  $('#pick').value=choice.id;
}
function ranks(){
  const input=$('#rank'), prior=input.value;
  const pool=entries.filter(e=>e.list.key===$('#pool').value);
  const options=new Map(pool.map(e=>[e.tier.key,label(e)]));
  input.replaceChildren(option('Todos',''),...[...options].map(([key,title])=>option(title,key)));
  if(options.has(prior))input.value=prior;
}
function refresh(){
  if(!active)return;
  const latest=getFilterModel(), reset=latest!==model || project!==state.projectId;
  model=latest; project=state.projectId;
  if(model)catalogue(); else entries=[];
  $('#simReady').hidden=!entries.length;
  $('#simEmpty').hidden=!!entries.length;
  if(!entries.length){stop();return}
  if(!drawn){arena();drawn=true}
  const pool=$('#pool'), last=pool.value;
  pool.replaceChildren(...[...pools.values()].map(({list})=>option(list.label,list.key)));
  pool.value=pools.has(last)&&!reset ? last : pools.has('currency')?'currency':pool.options[0].value;
  ranks();
  $('#base').textContent=state.filterSource?.startsWith('GitHub')?'NeverSink':'Archivo base';
  $('#simSource').textContent=state.projectName+' · '+state.filterFileName+' · '+state.filterVersion;
  $('#simLibrary').replaceChildren(option('Asignar desde biblioteca…',''),...api.audioLibrary().map(m=>option(m.fileName,m.id)));
  if(reset){
    mine=true;
    $('#simSearch').value='';
    $('#hidden').checked=false;
    $('#simEdit').open=false;
    const defaults=['Chaos Orb','Exalted Orb','Orb of Alchemy','Vaal Orb','Divine Orb','Orb of Annulment','Regal Orb','Orb of Chance','Fracturing Orb'];
    batch=defaults.map(n=>entries.find(e=>e.n===n&&e.list.key==='currency')).filter(Boolean);
    choice=batch.find(e=>e.n==='Divine Orb')||batch[0]||entries[0];
  } else {
    batch=batch.map(e=>byId.get(e.id)).filter(Boolean);
    choice=byId.get(choice?.id)||entries[0];
  }
  if(!batch.length)batch=entries.slice(0,9);
  picker(); render(); alertButtons();
}
function roll(){
  const level=$('#type').selectedIndex;
  let candidates=entries.filter(e=>e.list.key===(level===3?$('#pool').value:'currency'));
  if(!candidates.length)candidates=entries;
  let count=9;
  if(level===3){
    count=Math.min(30,Math.max(1,Math.floor(+$('#qty').value)||1));
    $('#qty').value=count;
    if($('#rank').value)candidates=candidates.filter(e=>e.tier.key===$('#rank').value);
  }
  if(!candidates.length)return showToast('No hay objetos con esos criterios.',true);
  const pick=a=>a[Math.floor(Math.random()*a.length)];
  const presets=['bcd','sab','s'];
  batch=Array.from({length:count},(_,i)=>{
    if(level===3)return pick(candidates);
    const tier=level===0?'bcddcabbc'[i]:level===1?'abscsabac'[i]:'s';
    const tierItems=candidates.filter(e=>e.tier.key===tier);
    const best=candidates.filter(e=>presets[level].includes(e.tier.key)&&e.tier.key.length===1);
    return pick(tierItems.length?tierItems:best.length?best:candidates);
  });
  choice=batch[Math.floor(count/2)];
  $('#simSearch').value='';picker();render(true);
}

// Unlock during the click, and invalidate pending IndexedDB reads when the user leaves.
function stop(){
  generation++;
  timers.forEach(clearTimeout);timers.clear();
  for(const node of playing)node.stop();
  playing.clear();
}
function unlock(){
  if(!$('#audio').checked)return;
  if(!audioCtx){
    audioCtx=new AudioContext();
    gain=audioCtx.createGain();gain.connect(webSound.output(audioCtx));
  }
  gain.gain.value=1;
  if(audioCtx.state==='suspended')audioCtx.resume();
}
function track(node){
  if(playing.size>=5){const oldest=playing.values().next().value;oldest.stop();playing.delete(oldest)}
  playing.add(node);
  node.onended=()=>playing.delete(node);
  node.start();
}
const samples=new Map(), decoded=new Map();
function sampleInfo(visual){
  if(!visual?.alertSound || visual.customAlertSound)return null;
  const [id,level='100']=String(visual.alertSound).trim().split(/\s+/);
  if(!/^(?:[1-9]|1[0-6])$/.test(id))return null;
  const volume=Number.isFinite(+level)?Math.min(300,Math.max(0,+level)):300;
  return {id,volume};
}
function previewVolume(e,v){
  const base=v.audio&&!v.audio.imported?300:engine.sourceVolume(v.ruleAudio);
  return engine.alertVolume(mine?state.mix:null,e.n,e.list.key+':'+v.tier.key,base);
}
function alertLabel(visual,volume){
  if(visual?.customAlertSound)return 'Audio externo del filtro no disponible';
  if(!visual?.alertSound || /^none\b/i.test(visual.alertSound))return 'Sin alerta';
  const info=sampleInfo(visual);
  return info?'Alerta '+info.id+' · '+volume+'/300 · FilterBlade':'Alerta sin muestra disponible';
}
function alertButtons(){
  const ids=new Set(model.rules.map(r=>sampleInfo(r.visual)?.id).filter(Boolean));
  $('#simAlerts').hidden=!ids.size;
  $('#alertButtons').replaceChildren(...Array.from(ids).sort((a,b)=>a-b).map(id=>{
    const button=document.createElement('button');
    button.textContent='▶ Alerta '+id;
    button.disabled=!$('#audio').checked;
    button.onclick=()=>{stop();playClip(null,{id,volume:300},generation)};
    return button;
  }));
}
// Share in-flight requests and decoded buffers across the whole roll. Retry after network errors.
function sampleData(id){
  if(!samples.has(id)){
    const task=cloud.edge('/api/alerts/'+id).then(response=>{
      if(!response.ok)throw Error('sample');
      return response.arrayBuffer();
    }).catch(error=>{samples.delete(id);throw error});
    samples.set(id,task);
  }
  return samples.get(id);
}
function decodeSample(id){
  if(!decoded.has(id)){
    decoded.set(id,sampleData(id).then(bytes=>audioCtx.decodeAudioData(bytes.slice(0)))
      .catch(error=>{decoded.delete(id);throw error}));
  }
  return decoded.get(id);
}
function sound(e,token=generation){
  const v=view(e);
  if(v.status==='show')return playClip(v.audio,sampleInfo(v.ruleAudio),token,e.n,previewVolume(e,v));
}
async function playClip(custom,info,token,name,volume=info?.volume){
  const current=()=>active&&token===generation&&$('#audio').checked;
  if(!current()||!volume||(!custom&&!info))return;
  try{
    unlock();
    let buffer;
    if(custom){
      const record=await api.getAudio(custom.id);
      if(!record?.blob)throw Error('audio');
      const blob=mine?await Mix13.output(record.blob,custom.fileName,state.mix):record.blob;
      buffer=await audioCtx.decodeAudioData(await blob.arrayBuffer());
    }else{
      buffer=await decodeSample(info.id);
    }
    if(!current())return;
    const src=audioCtx.createBufferSource();
    src.buffer=buffer;
    {
      const level=audioCtx.createGain();
      level.gain.value=volume/300;
      src.connect(level).connect(gain);
    }
    track(src);
  }catch{
    if(current())showToast(custom?'No se pudo reproducir el audio de '+name+'.':
      'Alerta '+info.id+' no disponible. Comprueba la conexión y vuelve a probar.',true);
  }
}
function inspect(e){
  choice=e;
  if($('#simSearch').value && ![...$('#pick').options].some(o=>o.value===e.id)){
    $('#simSearch').value='';picker();
  }
  $('#pick').value=e.id;
  const v=view(e), vis=v.status, name=e.n;
  $('#simArt').innerHTML=itemArt(name,e.list.key);
  $('#name').textContent=name;
  $('#tags').textContent=e.list.label+' · '+tierDisplayLabel(v.tier)+' · '+statuses[vis];
  const audio=v.audio ? (v.audio.imported?'Archivo':state.sounds[name]?'Individual':'Grupo')+' · '+v.audio.fileName+' · '+previewVolume(e,v)+'/300' :
    alertLabel(v.ruleAudio,previewVolume(e,v));
  const note=mine&&e.restricted?'La restricción '+(state.itemOverrides[name]?'individual':'de grupo')+' tiene prioridad. ':'';
  $('#reason').textContent='Base · línea '+e.line+'. '+note+(vis==='show'?audio:vis==='hide'?'Oculto, sin sonido.':'Depende de las condiciones de la regla. Sin sonido.');
  $('#play').disabled=vis!=='show'||!$('#audio').checked||!previewVolume(e,v)||!(v.audio||sampleInfo(v.ruleAudio));
  $('#simEdit').hidden=!mine;
  $('#toggle').textContent=vis==='hide'?'Mostrar siempre':'Ocultar siempre';
  $('#inherit').hidden=!state.itemOverrides[name];
  $('#removeClip').hidden=!state.sounds[name];
  $('#simLibrary').hidden=!api.audioLibrary().length;
  $('#simMove').replaceChildren(option('Mover a otro tier…',''),...pools.get(e.list.key).tiers.map(t=>option(tierDisplayLabel(t),t.key)));
  $('#resetItem').disabled=!state.sounds[name]&&!state.itemOverrides[name]&&!state.tierOverrides[e.list.key]?.[name];
  root.querySelectorAll('.loot').forEach(el=>el.classList.toggle('chosen',el.dataset.id===e.id));
}
function render(play=false){
  stop();
  if(play)unlock();
  if($('#audio').checked){
    for(const entry of batch){
      const v=view(entry), info=sampleInfo(v.ruleAudio);
      if(v.status==='show'&&!v.audio&&info?.volume)sampleData(info.id).catch(()=>{});
    }
  }
  $('#mine').setAttribute('aria-pressed',String(mine));
  $('#base').setAttribute('aria-pressed',String(!mine));
  const drops=$('#drops'), width=drops.clientWidth;
  drops.replaceChildren();
  const cols=width>=630?3:width>=420?2:1, rows=Math.ceil(batch.length/cols);
  $('.world').style.minHeight=Math.max(410,rows*54+65)+'px';
  const counts={show:0,hide:0,mixed:0};
  batch.forEach((e,j)=>{
    const v=view(e), status=v.status, style=v.style;
    counts[status]++;
    if(status==='hide'&&!$('#hidden').checked)return;
    const el=document.createElement('button');
    el.className='loot'+(status==='hide'?' ghost':'')+(play?' fall':'');
    el.textContent=(status==='hide'?'⊘ ':status==='mixed'?'? ':'')+e.n;
    el.title=e.n+' · '+statuses[status];
    el.dataset.id=e.id;
    const row=Math.floor(j/cols), col=j%cols;
    const rowSize=Math.min(cols,batch.length-row*cols);
    const x=100*(col+(cols-rowSize)/2+.5)/cols;
    const offset=cols===3&&rows<=3?[.1,-.08,.12][col]:0;
    el.style.left=x+'%';
    el.style.top=(100*(row+.62+offset)/(rows+.24))+'%';
    el.style.maxWidth=(95/cols)+'%';
    if(status!=='hide'){
      Object.assign(el.style,{background:style.bg,borderColor:style.border,color:style.text,
        fontSize:Math.min(width<500?14:20,style.size*1.17)+'px'});
      if(status==='show'&&style.visual.effect)el.style.setProperty('--ray',style.beam);
    }
    const delay=j*165;
    el.style.animationDelay=delay+'ms';
    if(play&&status==='show'&&$('#audio').checked){
      const token=generation;
      timers.add(setTimeout(()=>sound(e,token),delay+245));
    }
    el.onclick=()=>{
      if($('#pick').disabled){$('#simSearch').value='';picker()}
      inspect(e);stop();sound(e);prices()
    };
    drops.append(el);
  });
  if(!drops.childElementCount){
    const msg=document.createElement('button');
    msg.textContent='Todo oculto · Revelar'; msg.className='reveal';
    msg.onclick=()=>{$('#hidden').checked=true;render()};
    drops.append(msg);
  }
  $('#numbers').innerHTML=[['Caídas',batch.length],['Visibles',counts.show],['Ocultos',counts.hide],['Condicionales',counts.mixed],['Cambios',batch.filter(changed).length]].map(([k,v])=>'<span><b>'+v+'</b>'+k+'</span>').join('');
  if(!$('#pick').disabled)inspect(choice);
  prices();
}
async function prices(){
  const rev=++request;
  clearTimeout(refreshTimer);
  $('#simPrice').textContent='Consultando precio…';
  $('#values').textContent='';$('#warning').textContent='';
  $('#marketNote').textContent='Consultando poe.ninja…';
  try {
    await market.init();
    if(rev!==request||!active)return;
    const source=document.querySelector('#priceLeague'),league=source.value;
    $('#simLeague').replaceChildren(...Array.from(source.options,o=>option(o.text,o.value)));
    $('#simLeague').value=league;
    if(!league)throw Error('offline');
    const names=[...new Set([choice.n,...batch.map(e=>e.n)])];
    const quotes=await market.quotes(names,league);
    if(rev!==request||!active)return;
    const price=quotes.get(choice.n);
    $('#simPrice').textContent=price?['exalted','chaos','divine'].map((k,i)=>(price[k]?fmt(price[k]):'—')+[' ex',' c',' div'][i]).join(' · '):'Sin precio disponible';
    let visible=0,hidden=0,known=0;
    const expensive=new Set();
    for(const entry of batch){
      const quote=quotes.get(entry.n), status=view(entry).status;
      if(!quote || status==='mixed')continue;
      if(status==='hide'&&quote.exalted>10)expensive.add(entry.n);
      if(!quote.divine)continue;
      known++;
      if(status==='show')visible+=quote.divine;
      else hidden+=quote.divine;
    }
    const value=(n,status)=>batch.some(e=>view(e).status===status&&!quotes.get(e.n)?.divine)&&!n?'—':fmt(n);
    if(known)$('#values').textContent='Visible '+value(visible,'show')+'　·　Oculto '+value(hidden,'hide')+'　·　Total estimado '+fmt(visible+hidden)+' div';
    $('#warning').textContent=expensive.size?'⚠ Ocultos de más de 10 Exalted por unidad · '+[...expensive].join(', '):'';
    const old=[...quotes.values()].some(q=>q.stale);
    $('#marketNote').textContent='poe.ninja · '+league+' · '+known+' de '+batch.length+' caídas valoradas'+(old?' · Datos antiguos':'')+' · Una unidad por caída';
  }catch{
    if(rev!==request||!active)return;
    $('#simPrice').textContent='Precio no disponible';
    $('#marketNote').textContent='Mercado sin conexión. Puedes seguir simulando.';
  }
  refreshTimer=setTimeout(prices,600000);
}
$('#simLeague').onchange=e=>{
  const source=document.querySelector('#priceLeague');
  source.value=e.target.value;source.dispatchEvent(new Event('change'));prices();
};
$('#type').onchange=()=>{$('#customRoll').hidden=$('#type').selectedIndex!==3};
$('#pool').onchange=ranks;
$('#rain').onclick=roll;
$('#again').onclick=()=>render(true);
$('#base').onclick=()=>{mine=false;render()};
$('#mine').onclick=()=>{mine=true;render()};
$('#hidden').onchange=()=>render();
$('#simSearch').oninput=()=>{picker();if(!$('#pick').disabled){inspect(choice);prices()}};
$('#pick').onchange=()=>{inspect(byId.get($('#pick').value));prices()};
$('#single').onclick=()=>{batch=[choice];render(true)};
$('#play').onclick=()=>{stop();sound(choice)};
$('#audio').onchange=()=>{stop();inspect(choice);alertButtons()};

$('#scene').onchange=e=>{
  $('.caption').textContent='◆　'+e.target.value.toUpperCase();
  $('canvas').style.filter=['none','hue-rotate(177deg) saturate(.85)','sepia(.7) saturate(1.7)'][e.target.selectedIndex];
};
$('#toggle').onclick=()=>api.setItemVisibility(choice.n,choice.live.status==='hide'?'show':'hide');
$('#inherit').onclick=()=>api.setItemVisibility(choice.n,'inherit');
$('#simMove').onchange=e=>{
  const dest=e.target.value;e.target.value='';
  if(dest)api.setItemTier(choice.list.key,choice.n,dest);
};
$('#uploadClip').onclick=()=>$('#simFile').click();
$('#simFile').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file)api.assignSound(choice.n,file)};
$('#simLibrary').onchange=async e=>{
  const meta=api.audioLibrary().find(m=>m.id===e.target.value),target=choice;
  e.target.value='';
  if(!meta)return;
  try{
    const record=await api.getAudio(meta.id);
    if(!active||target!==choice)return;
    if(!record?.blob)throw Error();
    await api.assignSound(target.n,new File([record.blob],meta.fileName,{type:record.blob.type}));
  }catch{showToast('No se pudo leer el audio guardado.',true)}
};
$('#removeClip').onclick=()=>api.removeSound(choice.n);
$('#resetItem').onclick=()=>api.resetSimItem(choice.list.key,choice.n);
window.addEventListener('resize',()=>{
  clearTimeout(hideTimer);
  hideTimer=setTimeout(()=>{if(active&&entries.length)render()},160);
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
return {
  open(){active=true;refresh()},
  close(){active=false;stop();request++;clearTimeout(refreshTimer)},
  refresh
};
};
