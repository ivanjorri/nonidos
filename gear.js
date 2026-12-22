const root=document.querySelector('#page-gear'), $=q=>root.querySelector(q)
const slots=['Weapon 1','Helmet','Weapon 2','Amulet','Body Armour','Gloves','Ring 1','Belt','Ring 2','Boots']
const names=['Arma','Casco','Secundaria','Amuleto','Pechera','Guantes','Anillo 1','Cinturón','Anillo 2','Botas']
const bases=['Gemini Bow','Soldier Greathelm','Broadhead Quiver','Amber Amulet','Dastard Armour','Sombre Gloves','Ruby Ring','Rawhide Belt','Sapphire Ring','Laced Boots']
const labels=['Vida','Escudo de energía','Armadura','Evasión','Movimiento %','Fuego %','Frío %','Rayo %','Caos %','Fuerza','Destreza','Inteligencia','Maná','DPS físico del arma','Vel. de ataque %','Crítico del arma %']
const scale=[10,10,50,50,1,5,5,5,5,5,5,5,10,10,1,1]
const weights=[1,0,0,0,2,1,1,1,1,0,0,0,0,0,0,0]
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const norm=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
const round=x=>Math.round(x*100)/100
const uid=()=>crypto.randomUUID()
const btn=(a,t,c='')=>`<button type="button" class="${c}" data-act="${a}">${esc(t)}</button>`
const field=(key,label,val='',type='text',extra='')=>`<label>${esc(label)}<input name="${key}" type="${type}" value="${esc(val)}" ${extra}></label>`
const num=(k,t,v,ex='')=>field(k,t,v,'number','step="any" '+ex)
const currencies=['Divine','Exalted','Chaos']
const money=(key,value)=>`<label>Moneda<select name="${key}">${currencies.map(t=>`<option ${t===value?'selected':''}>${t}</option>`).join('')}</select></label>`
function parse(text){
 const raw=text.trim().slice(0,16000),stats=labels.map(()=>0)
 const lines=raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
 const rar=lines.findIndex(x=>/^(rarity|rareza):/i.test(x))
 const title=lines[rar+1]||'Pieza',base=lines.slice(0,6).find(x=>Object.hasOwn(window.NonidosIcons,x))||''
 let damage=0,aps=0
 for(const orig of lines){
  const line=norm(orig).replace(/\{[^}]*\}/g,'').trim()
  if(/while | if | per | por cada | mientras |^si |requirements|requisitos|^level:|^nivel:|^quality:|^calidad:|enemies|enemigos/.test(line))continue
  const n=Number(line.match(/[+-]?\d+(?:[.,]\d+)?/)?.[0]?.replace(',','.'))
  if(!Number.isFinite(n))continue
  const range=line.match(/^(?:physical damage|dano fisico):\s*(\d+)\s*[-–]\s*(\d+)/)
  if(range)damage=(+range[1]+ +range[2])/2
  if(/^(attacks per second|ataques por segundo):/.test(line))aps=n
  if(/^(critical hit chance|critical strike chance|probabilidad de golpe critico):/.test(line))stats[15]=n
  if(/^(energy shield|escudo de energia):/.test(line))stats[1]=n
  if(/^(armour|armadura):/.test(line))stats[2]=n
  if(/^(evasion( rating)?|evasion total):/.test(line))stats[3]=n
  if(!/^[+-]?\d/.test(line))continue
  if(/maximum life|vida maxima/.test(line)&&!line.includes('%'))stats[0]+=n
  if(/maximum mana|mana maximo/.test(line)&&!line.includes('%'))stats[12]+=n
  if(/movement speed|velocidad de movimiento/.test(line))stats[4]+=n
  if(/attack speed|velocidad de ataque/.test(line))stats[14]+=n
  if(/resist/.test(line)&&!/maxim|penetr|reduc/.test(line)){
   const all=/all elemental|todas las resistencias elementales/.test(line)
   ;[/fire|fuego/,/cold|frio/,/lightning|rayo/,/chaos|caos/].forEach((re,i)=>{if((all&&i<3)||re.test(line))stats[5+i]+=n})
  }
  if(line.startsWith('+')&&!line.includes('%'))[/strength|fuerza/,/dexterity|destreza/,/intelligence|inteligencia/].forEach((re,i)=>{
   if(re.test(line)||/all attributes|todos los atributos/.test(line))stats[9+i]+=n
  })
 }
 stats[13]=round(damage*aps)
 return {title:title.slice(0,100),base,raw,stats}
}
async function pob(input){
 let xml=input.trim()
 if(!xml.startsWith('<')){
  const data=Uint8Array.from(atob(xml.replace(/\s/g,'').replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
  const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))
  const chunks=[];let size=0
  for await(const part of stream){if((size+=part.length)>8000000)throw Error('Exportación demasiado grande.');chunks.push(part)}
  xml=await new Blob(chunks).text()
 }
 if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('XML no admitido.')
 const dom=new DOMParser().parseFromString(xml,'application/xml'),items=dom.querySelector('Items'),build=dom.querySelector('Build')
 if(!items||!build||dom.querySelector('parsererror'))throw Error('Revisa el XML o el código de Path of Building 2.')
 const set=[...items.querySelectorAll('ItemSet')].find(x=>x.getAttribute('id')===items.getAttribute('activeItemSet'))||items.querySelector('ItemSet')||items
 const equip={},map=new Map([...items.querySelectorAll('Item')].map(x=>[x.getAttribute('id'),x.textContent]))
 for(const slot of set.querySelectorAll('Slot')){
  const i=slots.indexOf(slot.getAttribute('name')),raw=map.get(slot.getAttribute('itemId'))
  if(i>=0&&raw)equip[i]=parse(raw)
 }
 if(!Object.keys(equip).length)throw Error('No he encontrado piezas equipadas en el conjunto activo.')
 return {equip,level:build.getAttribute('level'),job:[build.getAttribute('className'),build.getAttribute('ascendClassName')].filter(s=>s&&s!=='None').join(' · ')}
}
let db,active,slot=9,selected='',busy=false
const current=()=>db.items.find(x=>x.id===active)
const selectionKey='gear12:'+document.body.dataset.account
function fresh(){return {id:uid(),name:'',level:1,job:'',league:'',budget:5,currency:'Divine',equip:{},offers:[],log:[],weights:[...weights],res:['','','',''],targets:{}}}
const notice=t=>window.NonidosApp.toast(t,true)
async function save(c,remove=false){
 if(busy)return
 busy=true
 try{
  const items=db.items.filter(x=>x.id!==c.id)
  if(!remove)items.unshift(c)
  if(items.length>25||new Blob([JSON.stringify(items)]).size>2800000)throw Error('Límite de espacio. Elimina candidatos antiguos.')
  db=await cloud.gear(db.rev,items)
  active=db.items[0]?.id;localStorage.setItem(selectionKey,active||'')
  $('dialog')?.close();render()
 }catch(e){if($('dialog[open]'))$('.gerror').textContent=e.message;else notice(e.message)}
 finally{busy=false}
}
function dialog(title,content,submit,action='Guardar'){
 const el=$('dialog')
 el.innerHTML=`<form><div class="grow"><h2>${esc(title)}</h2>${btn('close','×')}</div>${content}<p role="alert" class="gerror"></p><footer>${btn('close','Cancelar')}<button class="hot" type="submit">${action}</button></footer></form>`
 el.querySelector('form').onsubmit=async ev=>{
  ev.preventDefault();if(busy)return
  try{await submit(Object.fromEntries(new FormData(ev.target)))}catch(e){$('.gerror').textContent=e.message}
 }
 el.showModal()
}
function profile(c,imported=false){
 dialog(imported?'Revisar importación':c.name?'Editar personaje':'Nuevo personaje',
 `${imported?'<p>'+Object.keys(c.equip).length+' piezas importadas. Se creará otro personaje. Revisa los valores antes de comparar.</p>':''}
 <div class="gfields">${field('name','Nombre',c.name,'text','required maxlength="45"')}${field('level','Nivel',c.level,'number','min="1" max="100" required')}
 ${field('job','Clase / ascendencia',c.job,'text','maxlength="70"')}${field('league','Liga',c.league,'text','required maxlength="60"')}
 ${num('budget','Presupuesto',c.budget,'min="0" required')}${money('currency',c.currency)}</div>
 <h3>Resistencias totales sin limitar</h3><p>Opcional. Introduce los porcentajes del personaje con su equipo actual, incluyendo el exceso sobre 75 %.</p>
 <div class="gfields">${c.res.map((n,i)=>num('r'+i,labels[5+i],n)).join('')}</div>
 ${c.name&&!imported?btn('delete','Eliminar personaje','bad'):''}`,
 f=>{
  if(!f.name.trim()||!f.league.trim())throw Error('Completa nombre y liga.')
  selected=''
  return save({...c,name:f.name.trim(),level:+f.level,job:f.job,league:f.league.trim(),budget:+f.budget,currency:f.currency,res:c.res.map((_,i)=>f['r'+i])})
 })
}
function importBuild(){
 dialog('Importar de Path of Building 2',`<p>Elige un XML o pega el código exportado. Se leerán las diez ranuras principales del primer par de armas en el conjunto activo. Las pasivas, frascos y efectos especiales quedan fuera del cálculo.</p>
 <input type="file" name="file" accept=".xml,.txt"><textarea name="code" placeholder="Código de exportación o XML"></textarea>`,async f=>{
 if(f.file.size>8000000||f.code.length>8000000)throw Error('Archivo demasiado grande.')
 const result=await pob(f.file.size?await f.file.text():f.code)
 $('dialog').close();profile({...fresh(),...result,level:result.level||1},true)
 },'Leer equipo')
}
function icon(piece,i){
 const id=window.NonidosIcons[piece?.base||bases[i]]
 return typeof id==='string'?`<img alt="" data-game-icon="${id}">`:''
}
function editPiece(c,offer=false,old){
 const p=old||parse('')
 dialog((offer?'Candidata · ':'Equipada · ')+names[slot],`<p>En el juego, pasa el ratón sobre la pieza y pulsa Ctrl+C. Pega el texto en español o inglés. También puedes rellenar los campos a mano.</p>
 <textarea name="raw" maxlength="16000" placeholder="Pega aquí el objeto completo">${esc(p.raw)}</textarea>
 ${btn('parse','Detectar estadísticas')}<div class="gfields">${field('title','Nombre',old?.title||'','text','required maxlength="100"')}${field('base','Base para el icono',p.base,'text','list="gbases" maxlength="100"')}
 ${offer?num('price','Precio',p.price??'','min="0" required')+money('currency',p.currency||c.currency)+field('url','Enlace a PoE Trade',p.url,'url','maxlength="500"'):''}</div>
 <p>Revisa los números. Un cero puede indicar un modificador que no se ha reconocido. Los efectos especiales y condicionales requieren revisión manual.</p>
 <div class="gfields stats">${labels.map((l,i)=>num('v'+i,l,p.stats[i],'required min="-1000000" max="1000000"')).join('')}</div>
 ${old?btn('remove','Quitar pieza','bad'):''}`,f=>{
 if(f.url&&!/^https:\/\/www\.pathofexile\.com\/trade2\//.test(f.url))throw Error('Usa un enlace de https://www.pathofexile.com/trade2/')
 const piece={raw:f.raw,title:f.title,base:f.base,stats:labels.map((_,i)=>+f['v'+i])}
 const next=structuredClone(c)
 if(offer){
  selected=p.id||uid()
  next.offers=[{...piece,id:selected,slot,price:+f.price,currency:f.currency,url:f.url},...c.offers.filter(o=>o.id!==selected)]
 }else equip(next,piece)
 return save(next)
 })
 const form=$('dialog form')
 const detect=()=>{
  const f=form.elements,obj=parse(f.raw.value)
  if(!obj.raw)return
  f.title.value=obj.title;f.base.value=obj.base
  obj.stats.forEach((v,i)=>f['v'+i].value=v)
  $('.gerror').textContent=obj.stats.some(Boolean)?'':'No se han detectado valores. Rellena los campos manualmente.'
 }
 form.querySelector('[data-act=parse]').onclick=detect
 form.elements.raw.oninput=detect
 const remove=form.querySelector('[data-act=remove]')
 if(remove)remove.onclick=()=>{
  if(!confirm('¿Quitar esta pieza del personaje?'))return
  const next=structuredClone(c)
  if(offer)next.offers=next.offers.filter(o=>o.id!==old.id)
  else equip(next,null)
  save(next)
 }
}
function equip(c,p){
 const old=c.equip[slot]
 c.log.unshift({at:Date.now(),slot,old:old?.title||'Vacío',now:p?.title||'Vacío'})
 c.log.length=Math.min(30,c.log.length)
 if(old)c.res=c.res.map((n,i)=>n===''?'':round(+n+(p?.stats[i+5]||0)-(old?.stats[i+5]||0)))
 if(p)c.equip[slot]=p;else delete c.equip[slot]
}
function grade(c,o){
 const base=c.equip[o.slot],goal=c.targets[o.slot]||{}
 const delta=o.stats.map((v,i)=>round(v-(base?.stats[i]||0)))
 const score=round(delta.reduce((a,v,i)=>a+v*c.weights[i]/scale[i],0))
 const issues=[]
 c.res.forEach((n,i)=>{
  const d=delta[i+5],end=round(+n+d)
  if(n!==''&&d<0&&end<75)issues.push(labels[5+i]+' de '+n+' a '+end)
 })
 for(const [i,n] of Object.entries(goal))if(n!==''&&o.stats[i]<+n)issues.push(labels[i]+' por debajo de '+n)
 if(o.currency!==c.currency)issues.push('Otra moneda')
 else if(o.price>c.budget)issues.push('Supera el presupuesto')
 if(!base)issues.push('Falta la pieza actual')
 return {o,score,issues,delta,ratio:o.price?score/o.price:score>0?Infinity:0}
}
function priorities(c){
 dialog('Prioridades y búsqueda',`<p>Un peso de 0 ignora la estadística. Con peso 1, ganar 10 de vida aporta 1 punto. Los mínimos de ${names[slot]} son para la pieza completa.</p>
 <div class="gline"><b>Por cada</b><b>Peso global</b><b>Mínimo</b></div>${labels.map((t,i)=>`<div class="gline"><span>${scale[i]} · ${t}</span>${num('w'+i,'',c.weights[i],`min="0" max="100" required aria-label="Peso ${t}"`)}${num('t'+i,'',c.targets[slot]?.[i]??'',`aria-label="Mínimo ${t}"`)}</div>`).join('')}`,f=>{
  const next=structuredClone(c)
  next.weights=labels.map((_,i)=>+f['w'+i]);next.targets[slot]=labels.map((_,i)=>f['t'+i])
  return save(next)
 })
}
function trade(c){
 const criteria=[names[slot]+' · '+c.league,'Máximo '+c.budget+' '+c.currency]
 ;(c.targets[slot]||[]).forEach((v,i)=>{if(v!=='')criteria.push(labels[i]+' ≥ '+v)})
 dialog('Buscar en PoE Trade',`<p>Aplica estos criterios en Trade. Vuelve aquí con el texto o los valores de la pieza y pulsa «Añadir candidata». Los anuncios y los precios se introducen a mano.</p>
 <textarea readonly>${esc(criteria.join('\n'))}</textarea>
 <a href="https://www.pathofexile.com/trade2" target="_blank" rel="noopener noreferrer">Abrir PoE Trade ↗</a>`,async()=>{
  const area=$('dialog textarea');area.select()
  try{await navigator.clipboard.writeText(area.value);$('.gerror').textContent='Criterios copiados.'}catch{$('.gerror').textContent='Copia el texto seleccionado.'}
 },'Copiar criterios')
}
const signed=v=>(v>0?'+':'')+v
function render(){
 const c=current(),head=`<div class="grow gtitle"><div><div class="eyebrow">EQUIPAMIENTO · PRIVADO</div><h1>Mi personaje</h1></div><div class="gtools">${btn('pob','Importar PoB 2')}${btn('new','+ Personaje','hot')}</div></div>`
 root.innerHTML=head+'<dialog></dialog><datalist id="gbases"></datalist>'
 if(!c){
 root.insertAdjacentHTML('beforeend',`<div class="gintro"><div class="gicons">${[0,1,4,5,9].map(i=>icon(null,i)).join('')}</div><h2>¿Qué pieza cambiarías primero?</h2><p>Crea tu personaje para comparar objetos, vigilar resistencias y decidir dónde gastar tus divines. También puedes importar tu equipo desde Path of Building 2.</p>${btn('new','Crear mi personaje','hot')} ${btn('demo','Probar con un ejemplo')}</div>`)
 return
 }
 const list=c.offers.filter(o=>o.slot===slot),o=list.find(x=>x.id===selected)||list[0],p=c.equip[slot],g=o&&grade(c,o)
 selected=o?.id||''
 const rows=labels.map((t,i)=>{
  const v=p?.stats[i]||0,u=o?.stats[i]||0,d=g?.delta[i]
  return v||u?`<div class="gstat"><span>${t}</span><b>${v}</b><b>${o?u:'—'}</b><b class="${d>0?'plus':d<0?'minus':''}">${o?signed(d):'—'}</b></div>`:''
 }).join('')
 const ranked=c.offers.map(x=>grade(c,x)).sort((a,b)=>Number(!!a.issues.length)-Number(!!b.issues.length)||b.ratio-a.ratio||b.score-a.score)
 root.insertAdjacentHTML('beforeend',`<div class="grow gcard gprofile"><div><select aria-label="Personaje activo" id="gselect">${db.items.map(x=>`<option value="${esc(x.id)}" ${x.id===active?'selected':''}>${esc(x.name)}</option>`).join('')}</select>
 <p>Nivel ${c.level} · ${esc(c.job)} · ${esc(c.league)}</p></div><div class="gtools"><b>${c.budget} ${c.currency}</b>${btn('share','Compartir ficha')}${btn('profile','Editar perfil')}</div></div>
 <div class="glayout"><div class="gcard"><div class="grow"><h2>Equipo</h2><small>${Object.keys(c.equip).length} / 10</small></div>
 <div class="gslots">${names.map((n,i)=>`<button data-act="slot" data-i="${i}" aria-pressed="${i===slot}" title="${esc(c.equip[i]?.title||n)}" class="${c.equip[i]?'':'empty'}">${icon(c.equip[i],i)}<span>${n}</span></button>`).join('')}</div>
 <p>Los huecos atenuados están vacíos. Selecciona una ranura para compararla.</p>
 <div class="gres">${c.res.map((n,i)=>`<div>${labels[i+5]}<b>${n===''?'—':n}${g&&n!==''&&g.delta[i+5]?' → '+round(+n+g.delta[i+5]):''}</b></div>`).join('')}</div>
 <p>Totales sin limitar. Introduce el total del juego en Editar perfil tras registrar tu equipo. Solo se ajusta al sustituir o quitar una pieza.</p></div>
 <div class="gcard"><div class="grow"><h2>${names[slot]}</h2>${btn('trade','Buscar en Trade ↗')}</div>
 <div class="gpair"><div><small>ACTUAL</small><h3>${esc(p?.title||'Sin equipar')}</h3>${btn('piece',p?'Editar pieza':'+ Equipar')}</div>
 <div><small>CANDIDATA</small>${o?`<select aria-label="Candidata" id="goffer">${list.map(x=>`<option value="${esc(x.id)}" ${x.id===selected?'selected':''}>${esc(x.title)} · ${x.price} ${x.currency}</option>`).join('')}</select>${btn('edit','Editar')}`:''}${btn('offer','+ Añadir candidata','hot')}</div></div>
 <div class="gstat ghead"><span>Estadística</span><span>Actual</span><span>Nueva</span><span>Cambio</span></div>
 ${rows||'<p>Pega una pieza del juego o introduce sus estadísticas para ver las diferencias.</p>'}
 ${g?`<p class="${g.issues.length?'minus':'plus'}">${esc(g.issues.join(' · ')||signed(g.score)+' puntos según tus prioridades')}</p><div class="gtools">${btn('apply','Usar en mi perfil')} ${o.url?`<a href="${esc(o.url)}" target="_blank" rel="noreferrer">Ver oferta ↗</a>`:''}</div>`:''}
 <p>${btn('prefs','Prioridades y mínimos')} </p>
 <p>Compara valores directos. No calcula el DPS de la build, pasivas ni requisitos. Revisa las piezas únicas a mano.</p></div></div>
 <div class="gcard"><div class="grow"><h2>Mejoras por presupuesto</h2><small>${c.budget} ${c.currency}</small></div>
 <p>Ordenadas por puntos ganados por unidad de moneda. Las que incumplen mínimos, bajan resistencias por debajo del 75 % o exceden tu presupuesto aparecen al final. Cada cambio se calcula por separado.</p>
 ${ranked.map(({o:x,score,issues,ratio})=>`<button class="grank" data-act="rank" data-id="${esc(x.id)}"><span>${names[x.slot]} · ${esc(x.title)}<small>${esc(issues.join(' · ')||(x.price?round(ratio)+' pts / '+x.currency:'Gratis'))}</small></span><b>${x.price} ${x.currency}</b><b class="${score>0&&!issues.length?'plus':'minus'}">${signed(score)} pts</b></button>`).join('')||'<p>Añade una candidata para empezar.</p>'}
 <details><summary>Historial de equipo · ${c.log.length}</summary>${c.log.map(h=>`<p>${new Date(h.at).toLocaleDateString('es-ES')} · ${names[h.slot]} · ${esc(h.old)} → ${esc(h.now)}</p>`).join('')}</details></div>`)
 $('#gselect').onchange=e=>{active=e.target.value;localStorage.setItem(selectionKey,active);selected='';render()}
 if(o)$('#goffer').onchange=e=>{selected=e.target.value;render()}
}
async function demo(){
 const c={...fresh(),name:'Ejemplo · Nara',job:'Exploradora',level:82,league:'Ejemplo',res:[80,77,82,30]}
 bases.forEach((base,i)=>c.equip[i]=parse(base))
 c.equip[9]=parse('Laced Boots\n+85 to maximum Life\n25% increased Movement Speed\n+32% to Fire Resistance\n+21% to Cold Resistance')
 c.offers=[{...parse('Embossed Boots\n+124 to maximum Life\n35% increased Movement Speed\n+40% to Fire Resistance\n+15% to Cold Resistance\n+24% to Chaos Resistance'),slot:9,id:uid(),currency:'Divine',price:2}]
 slot=9;await save(c)
}
root.onclick=e=>{
 const b=e.target.closest('button[data-act]')
 if(!b||busy)return
 const c=current(),o=c?.offers.find(x=>x.id===selected)
 switch(b.dataset.act){
 case 'close':$('dialog').close();break
 case 'new':profile(fresh());break
 case 'profile':profile(c);break
 case 'demo':demo();break
 case 'pob':importBuild();break
 case 'delete':if(confirm('¿Eliminar este personaje y sus candidatas de tu cuenta?'))save(c,true);break
 case 'slot':slot=+b.dataset.i;selected='';render();break
 case 'rank':selected=b.dataset.id;slot=c.offers.find(x=>x.id===selected).slot;render();$('.glayout').scrollIntoView();break
 case 'share':{
  const sheet=[c.name+' · '+c.job+' · '+c.level+' · '+c.league,...names.flatMap((name,i)=>{
    const it=c.equip[i]
    return it?[name+' — '+it.title,...it.stats.flatMap((v,j)=>v?['  '+labels[j]+' '+v]:[])]:[]
  })].join('\n')
  dialog('Compartir ficha','<p>Solo se copia el texto que ves aquí. Puedes enviárselo a tus amigos sin dar acceso a tu perfil.</p><textarea readonly>'+esc(sheet)+'</textarea>',async()=>{
   $('dialog textarea').select()
   try{await navigator.clipboard.writeText(sheet);$('.gerror').textContent='Ficha copiada.'}catch{$('.gerror').textContent='Copia el texto seleccionado.'}
  },'Copiar ficha')
  break
 }
 case 'trade':trade(c);break
 case 'prefs':priorities(c);break
 case 'apply':if(confirm('¿Reemplazar la pieza en tu perfil de Ñonidos? El juego no se modifica.')){
  const next=structuredClone(c);equip(next,o);next.offers=next.offers.filter(x=>x.id!==o.id);save(next)
 }break
 case 'piece':case 'offer':case 'edit':
  editPiece(c,b.dataset.act!=='piece',b.dataset.act==='piece'?c.equip[slot]:b.dataset.act==='edit'?o:null)
  $('#gbases').innerHTML=Object.keys(window.NonidosIcons).map(t=>`<option value="${esc(t)}"></option>`).join('')
  break
 case 'retry':openGear()
 }
}
export async function openGear(){
 if(busy)return
 busy=true
 root.innerHTML='<p>Cargando personajes…</p>'
 try{
  db=await cloud.gear()
  active=localStorage.getItem(selectionKey)
  if(!current())active=db.items[0]?.id
  render()
 }catch(e){root.innerHTML='<p>No se han podido abrir tus personajes. '+esc(e.message)+'</p>'+btn('retry','Reintentar')}
 finally{busy=false}
}
