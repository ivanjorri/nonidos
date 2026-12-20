(() => {
  'use strict';
  const select = document.querySelector('#priceLeague');
  const status = document.querySelector('#priceState');
  const tip = document.querySelector('#priceTip');
  const cache = new Map(), pending = new Map();
  const currencyNames = {exalted:'Exalted Orb', chaos:'Chaos Orb', divine:'Divine Orb'};
  const fmt = new Intl.NumberFormat('es-ES', { maximumSignificantDigits: 4 });
  let active, pinned, timer, refresh, requestId = 0, leagueId = 0, ready;

  async function get(url) {
    const saved = cache.get(url);
    if (saved && saved.expires * 1000 > Date.now()) return saved;
    if (pending.has(url)) return pending.get(url);
    const task = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15500);
      try {
        const response = await cloud.edge('/api/market/' + url, {cache:'no-store',signal:controller.signal});
        if (!response.ok) throw new Error('market');
        const result = await response.json();
        if (!result.data || !result.expires) throw new Error('market');
        cache.set(url,result);
        return result;
      } finally { clearTimeout(timeout); }
    })();
    pending.set(url,task);
    try { return await task; } finally { pending.delete(url); }
  }

  function query(route, league, type) {
    const params = new URLSearchParams({league});
    if (type) params.set('type',type);
    return get(route + '?' + params);
  }

  function close() {
    clearTimeout(timer);
    clearTimeout(refresh);
    requestId++;
    tip.hidden = true;
    active = pinned = null;
  }

  async function init() {
    if (ready) return ready;
    ready = (async () => {
      const {data} = await get('leagues');
      let saved;
      try { saved = localStorage.getItem('nonidos:priceLeague'); } catch {}
      select.replaceChildren(...data.map(league => new Option(league,league)));
      if (data.includes(saved)) select.value = saved;
      select.disabled = false;
      await prepare();
    })().catch(() => {
      ready = null;
      select.replaceChildren(new Option('Sin ligas disponibles',''));
      status.textContent = 'Sin conexión · Reintentar';
      status.disabled = false;
    });
    return ready;
  }

  async function prepare() {
    const id = ++leagueId;
    const league = select.value;
    status.textContent = 'Consultando mercado…';
    status.disabled = true;
    try {
      const catalog = await query('catalog',league);
      if (Object.values(catalog.data).includes('Currency')) await query('prices',league,'Currency');
      if (id === leagueId) status.textContent = 'poe.ninja · cada 10 min';
    } catch {
      if (id === leagueId) {
        status.disabled = false;
        status.textContent = 'Mercado no disponible · Reintentar';
      }
    }
  }

  function paint(button, message, result) {
    const name = button.dataset.price;
    const heading = document.createElement('strong');
    heading.textContent = name;
    const sub = document.createElement('small');
    sub.textContent = (select.value || 'PoE2') + ' · poe.ninja';
    tip.replaceChildren(heading,sub);
    if (result?.data[name]) {
      for (const [unit,label] of Object.entries(currencyNames)) {
        const row = document.createElement('div');
        const icon = document.createElement('img');
        icon.alt = '';
        icon.dataset.gameIcon=window.NonidosIcons[label];
        const price = document.createElement('b');
        const value = result.data[name][unit];
        price.textContent = value > 0 ? fmt.format(value) : '—';
        row.append(icon,document.createTextNode(label),price);
        tip.append(row);
      }
    }
    const note = document.createElement('small');
    note.textContent = message;
    if (result?.stale) note.className = 'old-price';
    tip.append(note);
    tip.hidden = false;
    const r = button.getBoundingClientRect();
    tip.style.left = Math.max(6, Math.min(innerWidth-tip.offsetWidth-6,r.left+r.width/2-tip.offsetWidth/2))+'px';
    const y = r.top >= tip.offsetHeight+12 ? r.top-tip.offsetHeight-8 : r.bottom+8;
    tip.style.top = Math.max(6, Math.min(innerHeight-tip.offsetHeight-6,y))+'px';
  }

  async function show(button) {
    const id = ++requestId;
    const current = () => id === requestId && active === button && button.isConnected;
    const name = button.dataset.price;
    if (button.dataset.generic) return paint(button,'Esta regla agrupa varios objetos. No tiene un precio único.');
    paint(button,'Buscando precio…');
    try {
      if (!select.value) await init();
      if (!current()) return;
      const league = select.value;
      if (!league) throw new Error('market');
      const catalog = await query('catalog',league);
      if (!current()) return;
      const category = catalog.data[name];
      if (!category) return paint(button,'Sin cotización exacta en esta liga. Las bases con variantes no tienen un precio único.');
      const result = await query('prices',league,category);
      if (!current()) return;
      if (!result.data[name]) return paint(button,'Sin cotización disponible para esta liga.');
      const age = Math.max(0,Math.floor((Date.now()/1000 - result.checked + result.age)/60));
      const time = age === 0 ? 'menos de 1 min' : age + ' min';
      paint(button, (result.stale ? 'Dato antiguo' : 'Estimación por unidad') + ' · hace ' + time, result);
      refresh = setTimeout(() => { if (current()) show(button); }, Math.max(1000,result.expires*1000-Date.now()+100));
    } catch {
      if (current()) paint(button,'No se pudo consultar poe.ninja. Comprueba la conexión y el servidor de Ñonidos.');
    }
  }

  function open(button, pin) {
    if (pinned === button && pin) return close();
    if (button === active && !pin) return;
    close();
    active = button;
    if (pin) pinned = button;
    document.querySelector('#lootHint').hidden = true;
    if (pin) show(button);
    else timer = setTimeout(() => show(button), 125);
  }
  select.addEventListener('change', () => {
    close();
    try { localStorage.setItem('nonidos:priceLeague',select.value); } catch {}
    prepare();
  });
  status.addEventListener('click',() => ready ? prepare() : init());
  const board = document.querySelector('#tierBoard');
  for (const event of ['mouseover','focusin']) board.addEventListener(event,e => {
    const button = e.target.closest('[data-price]');
    if (button && !pinned) open(button,false);
  });
  for (const event of ['mouseout','focusout']) board.addEventListener(event,e => {
    if (active && !pinned && e.target.closest('[data-price]') && !active.contains(e.relatedTarget)) close();
  });
  board.addEventListener('click',e => {
    const button = e.target.closest('[data-price]');
    if (button) open(button,true);
  });
  document.addEventListener('pointerdown', e => { if (active && !active.contains(e.target)) close(); });
  document.addEventListener('keydown', e => {if (e.key === 'Escape' && active) { close(); e.stopImmediatePropagation(); }});
  window.addEventListener('scroll',close,true);
  window.addEventListener('resize',close);
  async function quotes(names,league) {
    const catalog = await query('catalog',league);
    const categories = [...new Set(names.map(n=>catalog.data[n]).filter(Boolean))];
    const prices = new Map();
    await Promise.all(categories.map(async category=>{
      try {
        const response = await query('prices',league,category);
        for (const n of names) if (catalog.data[n]===category && response.data[n])
          prices.set(n,{...response.data[n],stale:response.stale});
      } catch { /* Other categories may still be available. */ }
    }));
    return prices;
  }
  window.NonidosMarket = {init,close,quotes};
})();
