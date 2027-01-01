(() => {
  'use strict';

  const account=document.body.dataset.account;
  const suffix=':cloud:'+account;
  const STORAGE_KEY = 'nonidos:local:v1'+suffix;
  let refreshGroup;
  const DB_NAME = 'nonidos-assets'+suffix;
  const DB_VERSION = 3;
  // Follow NeverSink's official main branch; the selected .filter header is
  // read and shown so users can verify the exact upstream version.
  const REPO = 'https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/';
  const STRICTNESS_TYPES = {
    0: '0-SOFT', 1: '1-REGULAR', 2: '2-SEMI-STRICT', 3: '3-STRICT',
    4: '4-VERY-STRICT', 5: '5-UBER-STRICT', 6: '6-UBER-PLUS-STRICT'
  };
  const STRICTNESS = {
    0: "NeverSink's filter 2 - 0-SOFT.filter",
    1: "NeverSink's filter 2 - 1-REGULAR.filter",
    2: "NeverSink's filter 2 - 2-SEMI-STRICT.filter",
    3: "NeverSink's filter 2 - 3-STRICT.filter",
    4: "NeverSink's filter 2 - 4-VERY-STRICT.filter",
    5: "NeverSink's filter 2 - 5-UBER-STRICT.filter",
    6: "NeverSink's filter 2 - 6-UBER-PLUS-STRICT.filter"
  };
  const state = loadState();
  let pendingAction = null;
  let toastTimer = null;
  let dbPromise = null;
  let soundDisplayLimit = 120;
  const familyDisplayLimits = {};
  let activeTierListKey = 'currency';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function loadState() {
    const defaults = {
      projectId: makeId(), projectName:'Mi filtro 1', playerName: 'Jugador 1', strictness: '6', filterText: '', filterFileName: '', filterVersion: '',
      appearances: {}, sounds: {}, tierSounds: {}, library: [], hidden: [], hideTierFrom: '', itemOverrides: {}, groupOverrides: {}, tierOverrides: {}, customTiers: {}, activities: [], noticeDismissed: false
    };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      const legacyItemOverrides = Object.fromEntries((saved.hidden || []).map(name => [name, 'hide']));
      return { ...defaults, ...saved, sounds: saved.sounds || {}, library: saved.library || [], hidden: saved.hidden || [], itemOverrides: saved.itemOverrides || legacyItemOverrides, groupOverrides: saved.groupOverrides || {}, tierOverrides: saved.tierOverrides || {}, customTiers: saved.customTiers || {}, activities: saved.activities || [] };
    } catch (error) {
      console.warn('No se pudo leer el estado local de Ñonidos:', error);
      return defaults;
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      showToast('No se pudo guardar todo el estado local. Exporta el filtro para conservar los cambios.', true);
      console.error(error);
    }
  }

  function openAssetDb() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB no está disponible en este navegador.'));
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          for (const name of ['projects','summaries']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
          if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
        };
        request.onsuccess = () => {
          request.result.onversionchange = () => request.result.close();
          resolve(request.result);
        };
        request.onblocked = () => { $('#projectStatus').textContent = 'Cierra las otras pestañas de Ñonidos para actualizar la biblioteca.'; };
        request.onerror = () => reject(request.error || new Error('No se pudo abrir la biblioteca de sonidos.'));
      });
    }
    return dbPromise;
  }

  async function storeAudio(id, file) {
    const db = await openAssetDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('audio', 'readwrite');
      tx.objectStore('audio').put({ id, blob: file, name: file.name, type: file.type || 'application/octet-stream', size: file.size });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('No se pudo guardar el audio.'));
    });
  }

  const pack = new Map((window.NonidosPack || []).map(clip => [clip.id, clip]));
  function audioLibrary() {
    return [...(state.library || []), ...pack.values()];
  }

  async function getAudio(id) {
    const clip = pack.get(id);
    if (clip) {
      const blob = await cloud.clip(id);
      if (blob.size !== clip.size) throw new Error('Archivo incompleto en el pack de audio.');
      return { id, blob, type:clip.type, name:clip.fileName, size:blob.size };
    }
    const db = await openAssetDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction('audio', 'readonly').objectStore('audio').get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('No se pudo recuperar el audio.'));
    });
  }

  async function deleteAudio(id) {
    const db = await openAssetDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('audio', 'readwrite');
      tx.objectStore('audio').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('No se pudo borrar el audio.'));
    });
  }

  // Only the active document lives in localStorage. Archive complete, independent
  // documents in IndexedDB before replacing it. Audio blobs already have unique IDs.
  const ruleKeys = ['tierOverrides','itemOverrides','groupOverrides','hidden','hideTierFrom'];
  const projectKeys = ['shared','projectId','projectName','filterText','filterFileName','filterVersion','filterSource',
    'strictness','mix','appearances','sounds','tierSounds','customTiers','activities','pausedRules','resumeRules',...ruleKeys];
  const pick = (obj,keys) => Object.fromEntries(keys.map(key => [key,obj[key]]));
  let projectRows = [], projectBusy = false, listRevision = 0;
  function describeProject(doc) {
    const sounds = (doc.filterText?.match(/^[ \t]*CustomAlertSound(?:Optional)?\b/gmi)?.length||0) + Object.keys(doc.sounds || {}).length + Object.keys(doc.tierSounds || {}).length;
    const changes = ruleSummary(doc.resumeRules || doc).length;
    return [doc.filterText ? ((doc.filterSource==='Importado'&&!/^#\s*TYPE:\s*[0-6]/mi.test(doc.filterText))?'Local':STRICTNESS_TYPES[doc.strictness] || 'Local') : 'Sin base',
      doc.filterVersion, sounds + ' asignaciones de audio', Object.keys(doc.appearances||{}).length+' estilos', changes + ' ajustes de reglas'].filter(Boolean).join(' · ');
  }
  async function projectStore(operation) {
    const db = await openAssetDb();
    return new Promise((resolve,reject) => {
      const tx = db.transaction(['projects','summaries'], 'readwrite');
      const req = operation(tx.objectStore('projects'),tx.objectStore('summaries'));
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = () => reject(tx.error || new Error('No se pudo guardar el filtro.'));
    });
  }
  async function archiveProject(copyName) {
    const doc = pick(state,projectKeys);
    if (copyName) { delete doc.shared; doc.projectId = makeId(); doc.projectName = copyName; }
    const summary = {id:doc.projectId,name:doc.projectName,info:describeProject(doc),saved:Date.now()};
    await projectStore((docs,rows) => {
      docs.put(doc,summary.id);
      rows.put(summary,summary.id);
    });
  }
  function renderProjects() {
    $('#deleteActive').hidden=!state.filterText;
    $('#projectTitle').textContent = state.projectName;
    $('#projectInfo').textContent = describeProject(state);
    $('#copyProject').disabled = !state.filterText || projectBusy;
    $('#projectList').innerHTML = projectRows.filter(row => row.id !== state.projectId).map(row =>
      `<div class="project-entry"><div><strong>${esc(row.name)}</strong><small>${esc(row.info)} · Guardado ${esc(friendlyTime(new Date(row.saved)))}</small></div>
        <div class="project-buttons"><button class="button button-quiet del10" data-delete-project="${esc(row.id)}">Borrar</button><button class="button button-outline" data-open-project="${esc(row.id)}">Abrir</button></div></div>`).join('');
  }
  async function refreshProjects() {
    const revision = ++listRevision;
    try {
      const rows = await projectStore((docs,store) => store.getAll());
      if (revision !== listRevision) return;
      projectRows = rows.sort((a,b) => b.saved-a.saved);
      renderProjects();
    } catch {
      $('#projectStatus').textContent = 'No se pudo leer Mis filtros. Comprueba el almacenamiento del navegador.';
    }
  }
  async function projectTask(run) {
    if (projectBusy) return;
    projectBusy = true;
    document.body.inert = true;
    $('#projectStatus').textContent = 'Preparando el filtro…';
    try {
      await run();
    } catch (e) {
      console.error(e);
      $('#projectStatus').textContent = 'No se completó el cambio. ' + (e.name === 'QuotaExceededError' ? 'Falta espacio en el navegador.' : e.message);
      showToast('Revisa el aviso en Mis filtros.',true);
    } finally {
      projectBusy = false;
      await refreshProjects();
      document.body.inert = false;
    }
  }
  async function switchProject(doc,fromGroup=false) {
    if (!doc?.filterText || !window.NonidosEngine.parseFilterModel(doc.filterText).rules.length) throw new Error('Base no disponible.');
    if (state.filterText || Object.keys(state.sounds).length || Object.keys(state.tierSounds).length) await archiveProject();
    // Commit local storage before changing the editor so a quota failure leaves it intact.
    const next = {...state,...pick(doc,projectKeys)};
    localStorage.setItem(STORAGE_KEY,JSON.stringify(next));
    Object.assign(state,next);
    ++loadId;
    $('#loadGithubBtn').disabled = false;
    protectRules(true);
    if(fromGroup && state.resumeRules){
      Object.assign(state,state.resumeRules);
      delete state.resumeRules;
      delete state.pausedRules;
      editingRules=true;
    }
    resetViews();
    activeTierListKey = soundCategory = 'currency';
    soundTier = 's';
    for (const id of ['tierSearch','currencySearch','restrictionSearch']) $('#'+id).value = '';
    $('#soundFilterSelect').selectedIndex = 0;
    $('#historyFilter').value = 'all';
    $('#loadStatus').textContent = state.filterFileName;
    updateApp();
    $('#projectStatus').textContent = state.resumeRules
      ? 'Reglas en pausa. Pulsa «Reanudar ajustes» para aplicar los cambios guardados.'
      : 'Filtro abierto. Los cambios se guardan en este navegador.';
    showToast('Filtro activo · ' + state.projectName);
  }
  function projectDialog(mode) {
    const fresh = mode === 'new', rename = mode === 'rename';
    $('#projectForm').dataset.mode = mode;
    $('#projectAction').textContent = fresh ? 'Nuevo desde NeverSink' : rename ? 'Renombrar filtro' : 'Guardar una copia';
    $('#projectSubmit').textContent = fresh ? 'Crear filtro' : 'Guardar';
    $('#projectName').value = fresh ? 'Mi filtro ' + (projectRows.filter(r=>r.id!==state.projectId).length+(state.filterText ? 2 : 1)) :
      rename ? state.projectName : state.projectName.slice(0,51)+' · copia';
    $('#levelLabel').hidden = !fresh;
    $('#projectLevel').value = state.strictness;
    $('#projectNote').textContent = fresh ? 'Guardaremos el filtro actual y descargaremos la base oficial sin tus ajustes ni asignaciones. Los audios seguirán en la biblioteca.' :
      rename ? 'Solo cambia el nombre en Mis filtros.' : 'La copia se guardará por separado. Seguirás editando el filtro actual.';
    const used = projectRows.filter(r=>r.id!==state.projectId).map(r=>r.name.toLowerCase());
    if (state.filterText) used.push(state.projectName.toLowerCase());
    const field = $('#projectName');
    const proposed = field.value;
    for (let i=2; !rename && used.includes(field.value.toLowerCase()); i++) field.value = proposed.slice(0,53)+' ('+i+')';
    $('#projectName').setCustomValidity('');
    $('#projectDialog').showModal();
    $('#projectName').select();
  }
  function bindProjects() {
    $('#projectLevel').innerHTML = $('#strictnessSelect').innerHTML;
    $('#newProject').onclick = () => projectDialog('new');
    $('#renameProject').onclick = () => projectDialog('rename');
    $('#copyProject').onclick = () => projectDialog('copy');
    $('#projectCancel').onclick = () => $('#projectDialog').close();
    $('#projectName').oninput = e => e.target.setCustomValidity('');
    $('#projectForm').onsubmit = event => {
      event.preventDefault();
      const mode = event.target.dataset.mode, name = $('#projectName').value.trim();
      const names = projectRows.filter(r=>r.id!==state.projectId).map(r=>r.name);
      if (mode !== 'rename' && state.filterText) names.push(state.projectName);
      if (!name || names.some(n => n.toLowerCase() === name.toLowerCase())) {
        $('#projectName').setCustomValidity('Elige otro nombre para distinguir los filtros.');
        return $('#projectName').reportValidity();
      }
      $('#projectDialog').close();
      projectTask(async () => {
        if (mode === 'new') return loadFilterFromGithub({newName:name,level:$('#projectLevel').value});
        if (mode === 'copy') await archiveProject(name);
        else {
          localStorage.setItem(STORAGE_KEY,JSON.stringify({...state,projectName:name}));
          state.projectName = name;
        }
        $('#projectStatus').textContent = mode === 'copy' ? 'Copia guardada · '+name : 'Nombre guardado.';
      });
    };
    $('#deleteActive').onclick=()=>deleteProject(state.projectId);
    $('#import10').onclick=()=>$('#filterFileInput').click();
    $('#projectList').onclick = event => {
      const del=event.target.closest('[data-delete-project]');
      if(del)return deleteProject(del.dataset.deleteProject);
      const id = event.target.closest('[data-open-project]')?.dataset.openProject;
      if (!id || id === state.projectId) return;
      projectTask(async () => {
        ++loadId;
        $('#loadGithubBtn').disabled = false;
        const doc = await projectStore(docs => docs.get(id));
        await switchProject(doc);
      });
    };
    refreshProjects();
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function showToast(message, isError = false) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.toggle('error', isError);
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3300);
  }

  function navigate(page) {
    stopPreview();
    const valid = ['dashboard', 'sounds', 'studio', 'tiers', 'sim', 'restrictions', 'history', 'gear', 'download'];
    if (!valid.includes(page)) return;
    $$('.page').forEach(element => element.classList.toggle('active', element.id === `page-${page}`));
    $$('.nav-item').forEach(element => element.classList.toggle('active', element.dataset.page === page));
    const names = { gear:'Mi personaje', dashboard: 'Resumen', sounds: 'Sonidos', studio: 'Estudio de sonido', tiers: 'Tierlists', sim:'Simulador', restrictions: 'Restricciones', history: 'Historial', download: 'Descargar' };
    $('#breadcrumbCurrent').textContent = names[page];
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (page === 'sounds') { renderGroupSounds(); renderSoundTable(); renderAudioLibrary(); }
    if (page === 'studio') window.NonidosStudio?.onOpen();
    if (page === 'gear') import('./gear.js?v=0.13.1').then(m=>m.openGear()).catch(e=>showToast(e.message,true));
    window.NonidosMarket.close();
    if (page === 'sim') simulator.open();
    else simulator.close();
    if (page === 'tiers') { renderTierlists(); window.NonidosMarket.init(); }
    if (page === 'restrictions') renderRestrictions();
    if (page === 'history') renderHistory();
    if (page === 'download') renderDownload();
  }

  function currentActor() {
    return document.body.dataset.display || account;
  }

  function addActivity(type, target, detail, oldValue = null, newValue = null) {
    state.activities.unshift({
      id: makeId(), type, target, detail, oldValue, newValue,
      actor: currentActor(), timestamp: new Date().toISOString()
    });
    state.activities = state.activities.slice(0, 250);
    saveState();
    updateApp();
  }

  function makeId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function friendlyTime(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return 'Fecha desconocida';
    return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date).replace('.', '');
  }

  function fullDate(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return 'Fecha desconocida';
    return new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  let cachedFilterText = null;
  let cachedFilterModel = null;

  function getFilterModel() {
    if (!state.filterText) return null;
    if (cachedFilterText !== state.filterText || !cachedFilterModel) {
      cachedFilterText = state.filterText;
      cachedFilterModel = window.NonidosEngine.parseFilterModel(state.filterText);
    }
    return cachedFilterModel;
  }

  function getCatalogue() {
    const model = getFilterModel();
    return model?.items || [];
  }

  function getItemMode(item) {
    const model = getFilterModel();
    if (!model) return 'inherit';
    return window.NonidosEngine.resolveItemMode(item, model, state.itemOverrides || {}, state.groupOverrides || {});
  }

  function getConfiguredOverrideCount() {
    const itemCount = Object.values(state.itemOverrides || {}).filter(value => value === 'show' || value === 'hide').length;
    const groupCount = Object.values(state.groupOverrides || {}).filter(value => {
      const mode = typeof value === 'object' ? value.mode : value;
      return mode === 'show' || mode === 'hide';
    }).length;
    return itemCount + groupCount;
  }

  function getEffectivelyHiddenCount() {
    const model = getFilterModel();
    if (!model) return 0;
    return model.items.filter(item => getItemMode(item) === 'hide').length;
  }

  function getActiveShowCount() {
    const model = getFilterModel();
    if (!model) return 0;
    return model.items.filter(item => getItemMode(item) === 'show').length;
  }

  function modeLabel(mode, isGroup = false) {
    if (mode === 'show') return 'Mostrar siempre';
    if (mode === 'hide') return 'Ocultar siempre';
    return isGroup ? 'Seguir NeverSink' : 'Heredar familia / NeverSink';
  }

  function getOriginalActionLabel(item) {
    const actions = item.originalActions || [];
    if (actions.includes('show') && actions.includes('hide')) return 'NeverSink: depende de condiciones';
    if (actions.includes('hide')) return 'NeverSink: oculto en alguna regla';
    if (actions.includes('show')) return 'NeverSink: regla Show';
    return 'Sin regla BaseType explícita';
  }

  // Editing visibility is a session-only decision. Never infer consent from
  // localStorage, an old filter version, an imported file or a tier label.
  let editingRules = false;

  function ruleSummary(settings) {
    const changes = [];
    for (const [name, mode] of Object.entries(settings.itemOverrides || {}))
      changes.push(name + ' · ' + modeLabel(window.NonidosEngine.normalizeMode(mode)));
    for (const [id, mode] of Object.entries(settings.groupOverrides || {}))
      changes.push(id + ' · ' + modeLabel(window.NonidosEngine.normalizeMode(mode)));
    for (const [list, entries] of Object.entries(settings.tierOverrides || {})) {
      for (const [name, dest] of Object.entries(entries || {})) {
        const key = window.NonidosEngine.normalizeTierOverride(dest);
        const label = settings.customTiers?.[list]?.find(t => t.id === key)?.label;
        changes.push(name + ' · ' + list + ' → ' + (label || tierDisplayLabel({key})));
      }
    }
    if (settings.hideTierFrom) changes.push('Restricción desde ' + settings.hideTierFrom);
    return changes;
  }

  function protectRules(keep = false) {
    resetBatch();
    undoBatch = null;
    $('#undoBatch').hidden = true;
    editingRules = false;
    const changes = ruleSummary(state);
    if (!keep) { delete state.resumeRules; $('#projectStatus').textContent = ''; }
    if (changes.length) {
      if (keep) state.resumeRules = pick(state,ruleKeys);
      state.pausedRules = {changes, source:state.filterFileName || 'Filtro anterior'};
    }
    state.tierOverrides = {};
    state.itemOverrides = {};
    state.groupOverrides = {};
    state.hidden = [];
    state.hideTierFrom = '';
    selectedTierItem = null;
    $('#tierCreatePanel').hidden = true;
  }

  function renderProtection() {
    const panel = $('#protection');
    panel.hidden = !state.filterText;
    if (panel.hidden) return;
    const active = ruleSummary(state);
    const paused = state.pausedRules;
    const local = !state.filterSource?.startsWith('GitHub');
    const customSource = /#\s*ÑONIDOS\s*-/i.test(state.filterText);
    const title = editingRules ? 'Edición manual de reglas' : local || customSource ? 'Reglas del archivo protegidas' : 'Reglas de NeverSink protegidas';
    const note = editingRules ? 'Los cambios de tier y visibilidad pueden ocultar objetos. Solo se aplican en esta sesión.' :
      'Puedes cambiar los sonidos y la apariencia. Se mantienen los tiers y la visibilidad del filtro base.';
    const list = rows => '<ul>' + rows.map(row => '<li>' + esc(row) + '</li>').join('') + '</ul>';
    panel.classList.toggle('editing',editingRules);
    panel.innerHTML = `<div class="guard-row"><div><strong>${editingRules ? '⚠' : '✓'} ${title}</strong><p>${note}</p></div>
      ${state.resumeRules ? '<button class="button button-primary" id="resumeRules">Reanudar ajustes</button>' : ''}
      <button class="button button-outline" id="toggleRules">${editingRules ? 'Volver al original' : 'Editar reglas'}</button></div>
      ${local ? '<p>La base es el archivo cargado. Para comprobar la versión oficial, actualiza desde NeverSink en Resumen.</p>' : ''}
      ${customSource ? '<p class="guard-warning">La base ya contiene cambios de Ñonidos. Actualiza desde NeverSink antes de usarla en el juego.</p>' : ''}
      ${active.length ? `<details open><summary>Cambios activos · ${active.length}</summary>${list(active)}</details>` : ''}
      ${paused?.changes?.length ? `<details><summary>Ajustes anteriores sin aplicar · ${paused.changes.length}</summary><p>${esc(paused.source)}</p>${list(paused.changes)}</details>` : ''}`;
  }

  function requestEdit(action) {
    if (editingRules) return action();
    const source = state.filterText;
    const resume = state.resumeRules;
    const summary = resume ? ruleSummary({...resume,customTiers:state.customTiers}) : [];
    const warning = summary.length ? 'Se aplicarán los ajustes guardados de «' + state.projectName + '» (' + summary.length + '). ' +
      summary.slice(0,4).join(' · ') + (summary.length > 4 ? '… ' : '. ') : '';
    openConfirm(resume ? '¿Reanudar los ajustes guardados?' : '¿Activar la edición de reglas?', warning + 'Mover objetos u ocultarlos puede cambiar lo que se ve en el juego. La edición se desactivará al recargar la página o cargar un filtro.', () => {
      closeModal();
      if (state.filterText !== source) return;
      if (resume) {
        Object.assign(state,resume);
        delete state.resumeRules;
        delete state.pausedRules;
        $('#projectStatus').textContent = 'Ajustes reanudados.';
      }
      editingRules = true;
      renderProtection();
      action();
    }, resume ? 'Reanudar ajustes' : 'Activar edición');
  }

  async function decodeFilter(source) {
    // Preserve the UTF-8 BOM, whitespace and line endings for byte-exact export.
    return new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(await source.arrayBuffer());
  }

  function downloadOriginal() {
    if (!state.filterText) return;
    const url = URL.createObjectURL(new Blob([new TextEncoder().encode(state.filterText)]));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Original - ' + (state.filterFileName || 'NeverSink.filter');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function setItemVisibility(itemName, mode) {
    if (!editingRules) { renderRestrictions(); return requestEdit(() => setItemVisibility(itemName, mode)); }
    const previous = state.itemOverrides[itemName] || 'inherit';
    if (mode === previous) return;
    if (mode === 'inherit') delete state.itemOverrides[itemName];
    else state.itemOverrides[itemName] = mode;
    addActivity('hide', `item:${itemName}`, `Cambió la visibilidad de ${itemName}: ${modeLabel(previous)} → ${modeLabel(mode)}.`, previous, mode);
    showToast(`${itemName}: ${modeLabel(mode)}.`);
  }

  function setGroupVisibility(groupId, mode, title) {
    if (!editingRules) { renderRestrictions(); return requestEdit(() => setGroupVisibility(groupId, mode, title)); }
    const current = state.groupOverrides[groupId];
    const previous = current && typeof current === 'object' ? current.mode : (current || 'inherit');
    if (mode === previous) return;
    if (mode === 'inherit') delete state.groupOverrides[groupId];
    else state.groupOverrides[groupId] = { mode, updatedAt: new Date().toISOString() };
    addActivity('hide', `group:${groupId}`, `Cambió la familia ${title}: ${modeLabel(previous, true)} → ${modeLabel(mode, true)}.`, previous, mode);
    showToast(`${title}: ${modeLabel(mode, true)}.`);
  }

  function buildCustomizedFilter() {
    const result=buildBeforeAppearance();
    result.text=window.NonidosEngine.applyVolumes(window.NonidosEngine.applyAppearance(result.text,state.appearances),state);
    return result;
  }

  function buildBeforeAppearance() {
    if (!state.filterText) throw new Error('Primero carga un filtro real de NeverSink.');
    if (!editingRules || !ruleSummary(state).length) {
      return window.NonidosEngine.buildOriginalFilter(state.filterText, state.sounds, state.tierSounds);
    }
    return window.NonidosEngine.buildCustomizedFilter(state.filterText, state.sounds, state.groupOverrides || {}, state.itemOverrides || {}, state.tierOverrides || {}, state.customTiers || {}, state.tierSounds);
  }

  function safeFileName(name) {
    const clean = String(name || 'audio').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 70);
    return clean || 'audio';
  }

  function makeSoundZipName(itemName, originalName) {
    const extMatch = String(originalName).match(/\.[a-zA-Z0-9]{2,5}$/);
    const extension = extMatch ? extMatch[0].toLowerCase() : '.mp3';
    const base = safeFileName(String(originalName).replace(/\.[^.]+$/, ''));
    const item = safeFileName(itemName.toLowerCase().replace(/\s+/g, '-'));
    return `${item}__${base}${extension}`;
  }

  async function assignSound(itemName, file) {
    if (!file) return;
    if (!file.type.startsWith('audio/') && !/\.(mp3|ogg|wav|m4a|flac)$/i.test(file.name)) {
      showToast('El archivo no parece ser un audio compatible.', true); return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast('El audio supera el límite de 25 MB del prototipo.', true); return;
    }
    const id = makeId();
    const meta = { id, fileName: file.name, zipName: makeSoundZipName(itemName, file.name), size: file.size, assignedAt: new Date().toISOString() };
    try {
      const projectId = state.projectId;
      await storeAudio(id, file);
      if (state.projectId !== projectId) return;
      const previous = state.sounds[itemName] ? { ...state.sounds[itemName] } : null;
      state.sounds[itemName] = meta;
      addActivity('sound', itemName, previous ? `Sustituyó ${previous.fileName} por ${file.name} en ${itemName}.` : `Asignó ${file.name} a ${itemName}.`, previous, meta);
      showToast(`Sonido asignado a ${itemName}.`);
    } catch (error) {
      console.error(error);
      showToast(error.message || 'No se pudo guardar el audio en este navegador.', true);
    }
  }

  function removeSound(itemName) {
    const previous = state.sounds[itemName];
    if (!previous) return;
    delete state.sounds[itemName];
    addActivity('sound', itemName, `Quitó el sonido ${previous.fileName} de ${itemName}.`, previous, null);
    showToast(`${itemName} · ${plan.effective[itemName] ? 'Vuelve a usar el audio del grupo' : 'Sonido original'}`);
  }

  const statusLabels = {show: 'Activo', mixed: 'Condicional', hide: 'Oculto'};
  const visibilityFilters = {sound: 'all', tier: 'all'};

  function visibilityBar(scope, entries) {
    const bar = $('#' + scope + 'Visibility');
    const model = getFilterModel();
    bar.hidden = !model;
    if (!model) return;
    const counts = {all: entries.length, show: 0, mixed: 0, hide: 0};
    entries.forEach(entry => counts[entry.status]++);
    const labels = {all: 'Todos', show: 'Activos', mixed: 'Condicionales', hide: 'Ocultos'};
    const buttons = Object.keys(labels).map(key =>
      `<button type="button" class="vis-${key}" data-status="${key}" aria-pressed="${visibilityFilters[scope] === key}">${labels[key]} <b>${counts[key]}</b></button>`).join('');
    bar.innerHTML = `<strong>${esc(model.type || state.filterFileName)}</strong>${buttons}
      <small>Según las reglas explícitas ${scope === 'tier' ? 'de esta categoría' : 'del archivo'}. Los condicionales dependen del nivel, la rareza u otros requisitos. ${scope === 'tier' ? 'Selecciona un objeto oculto para recuperarlo.' : 'Los audios ocultos se guardan y quedan fuera del ZIP.'}</small>`;
  }

  function soundEntries() {
    const model = getFilterModel();
    if (!model) return [];
    const visibility = window.NonidosEngine.visibilityIndex(model, state);
    const groups = new Map(model.groups.map(g => [g.id, g.title]));
    const order = {show: 0, mixed: 1, hide: 2};
    return model.items.map(item => {
      const rule = model.rules[item.ruleIndices[0]];
      return {...item, status: visibility(item), family: groups.get(rule.parentId),
        subfamily: groups.get(rule.childId) || '', families: item.groupIds.map(id => groups.get(id))};
    }).sort((a,b) => order[a.status] - order[b.status] || a.family.localeCompare(b.family,'es')
      || a.subfamily.localeCompare(b.subfamily,'es') || a.name.localeCompare(b.name,'en'));
  }

  let plan = window.NonidosEngine.soundPlan(null, state);
  let soundCategory = 'currency', soundTier = 's', solo = '';
  const groupPrefix = 'tier-sound:';
  const soundGroup = () => plan.groups.get(soundCategory + ':' + soundTier);
  const groupTitle = group => group.list.label + ' · Tier ' + tierDisplayLabel(group.tier);
  const ownCount = () => Object.values(state.sounds).filter(meta => meta.id).length;
  function assignmentOrigin(name) {
    if(plan.effective[name]?.imported){
      const choices=plan.imported.alternatives.get(name);
      return choices?.size>1?'Según regla · '+[...choices].join(' / '):'Del archivo · según regla';
    }
    if (state.sounds[name]?.excluded) return imported()?'Original del archivo':'Original de NeverSink';
    if (state.sounds[name]) return 'Individual';
    return plan.byItem.get(name)?.map(groupTitle).join(' / ') || '';
  }

  function mixMeta(id){
    return [...audioLibrary(),...Object.values(state.sounds),...Object.values(state.tierSounds)].find(m=>m.id===id);
  }
  function boostButton(m){
    if(!m?.fileName||!Mix13.supports(m.fileName))return '';
    const on=Mix13.enabled(state.mix,m.fileName);
    return `<button type="button" class="assign-button" data-boost13="${esc(m.id)}" aria-pressed="${on}" title="${esc(m.fileName)}">${on?'Restaurar':'Normalizar'}</button>`;
  }
  function renderGroupSounds() {
    $('#mixMaster13').innerHTML=Mix13.slider('master','master','General',state.mix||{});
    const panel = $('#groupStudio');
    const groups = [...plan.groups.values()].filter(g => g.members.length || g.audio || g.tier.custom);
    const lists = [...new Set(groups.map(g => g.list))].sort((a,b) => a.label.localeCompare(b.label,'es'));
    if (!lists.length) {
      panel.innerHTML = '<h3>Sonidos por tier</h3><p class="panel-subcopy">Carga un filtro con tiers en Resumen para asignar un audio a todo un grupo.</p>';
      return;
    }
    const list = lists.find(l => l.key === soundCategory) || lists.find(l => l.key === 'currency') || lists[0];
    soundCategory = list.key;
    const tiers = groups.filter(g => g.list === list);
    const selected = tiers.find(g => g.tier.key === soundTier) || tiers[0];
    if (!selected) { panel.textContent = 'Sin entradas en esta categoría.'; return; }
    soundTier = selected.tier.key;
    const {members, audio} = selected;
    const visibility = window.NonidosEngine.visibilityIndex(getFilterModel(), state);
    const chosen = members.find(item => !item.key && item.name === solo);
    if (!chosen) solo = '';
    const target = solo || groupTitle(selected);
    const own = solo ? state.sounds[solo] : audio;
    const active = solo ? plan.forRule(solo, chosen.ruleIndices[0]) : audio||selected.sourceAudio;
    const excluded = members.filter(item => !item.key && state.sounds[item.name]).length;
    const hidden = members.filter(item => visibility(item) === 'hide').length;
    const assigned = Object.keys(state.tierSounds);
    const library = audioLibrary();
    const scope = solo ? 'OBJETO INDIVIDUAL' : 'GRUPO';
    const status = active ? esc(active.fileName)+(active.imported?' · del archivo':'') : selected.tier.ruleIndices?.some(i=>plan.imported?.byIndex.has(i))?'Varios audios del archivo':'Audio de la base';
    const membersHtml = members.map(item => {
      const own = !item.key && state.sounds[item.name];
      const off = visibility(item) === 'hide';
      const note = own?.excluded ? 'Original' : own ? 'Individual' : audio ? 'Grupo' : plan.forRule(item.key||item.name,item.ruleIndices[0])?.fileName||'Base';
      return `<button type="button" class="member ${off ? 'muted-member' : ''}" data-member="${esc(item.name)}"
        aria-pressed="${solo === item.name}" title="${esc(item.name)} · ${note}${off ? ' · Oculto' : ''}" ${item.key ? 'disabled' : ''}>
        ${itemArt(item.name,list.key)}<span>${esc(item.name)}</span>
        ${own ? `<b>${own.excluded ? 'Original' : 'Propio'}</b>` : item.key ? '<b>Regla</b>' : ''}
      </button>`;
    }).join('');
    const scroll = panel.dataset.group === selected.key ? panel.querySelector('.members')?.scrollTop : 0;
    panel.dataset.group = selected.key;
    panel.innerHTML = `<div class="section-heading"><div><div class="panel-kicker">ASIGNACIÓN POR GRUPO</div><h3>Sonidos por tier</h3></div>
      <select class="compact-select" id="soundCategory" aria-label="Categoría de tier">${lists.map(l => `<option value="${esc(l.key)}" ${l===list?'selected':''}>${esc(l.label)}</option>`).join('')}</select></div>
      <div class="audio-tiers">${tiers.map(g => `<button data-sound-tier="${esc(g.tier.key)}" aria-pressed="${g===selected}" style="--accent:${tierColor(g.tier)}"><strong>${esc(tierDisplayLabel(g.tier))}</strong> ${g.members.length} ${g.audio||g.sourceAudio?'♫':''}</button>`).join('')}</div>
      <div class="audio-target">
        <div class="target-name">${solo ? itemArt(solo) : `<strong class="audio-badge" style="--accent:${tierColor(selected.tier)}">${esc(tierBadgeText(selected.tier))}</strong>`}
          <div><small>${scope}</small><h4>${esc(target)}</h4><span>${status}${solo && !own && audio ? ' · heredado del tier' : ''}</span></div></div>
        <div class="target-actions">
          ${boostButton(active)}${active ? `<button class="icon-button" data-clip="play" data-id="${esc(active.id)}" aria-label="Escuchar audio">▶︎</button>` : ''}
          <button class="button button-primary" data-clip="upload">${solo?'Subir para este objeto':'Subir para el grupo'}</button>
          ${library.length ? `<select id="groupLibrary" class="compact-select" aria-label="Elegir audio de la biblioteca"><option value="">Usar biblioteca…</option>${library.map(m=>`<option value="${esc(m.id)}">${esc(m.fileName)}</option>`).join('')}</select>` : ''}
          ${own ? `<button class="assign-button" data-clip="remove">${solo ? 'Volver al grupo' : 'Quitar del grupo'}</button>` : ''}
          ${solo && !own?.excluded ? '<button class="assign-button" data-clip="exclude">Usar original</button>' : ''}
          ${solo ? '<button class="assign-button" data-clip="back">← Editar grupo</button>' : ''}
        </div>
      </div>
      ${Mix13.slider(solo?'items':'tiers',esc(solo||selected.key),solo?'Volumen del objeto':'Volumen del tier',state.mix||{},esc(selected.key))}
      <div class="member-heading"><strong>${members.length} ${members.length === 1 ? 'entrada' : 'entradas'} · ${excluded} ${excluded === 1 ? 'excepción' : 'excepciones'} · ${hidden} ${hidden === 1 ? 'oculta' : 'ocultas'}</strong>
      <span>${solo ? 'La excepción se aplica a este objeto en todas las categorías.' : 'Elige un objeto para personalizarlo. Los ocultos no sonarán.'}</span></div>
      <div class="members">${membersHtml || '<span>El sonido se aplicará cuando el tier tenga objetos.</span>'}</div>
      ${assigned.length ? `<div class="assigned-groups"><strong>Grupos con audio</strong>${assigned.map(key => {
        const g = plan.groups.get(key);
        const title = g ? groupTitle(g) : state.tierSounds[key].label || key;
        return g ? `<button data-open-group="${esc(key)}">${esc(title)} · ${esc(g.audio.fileName)}</button>` :
          `<button data-drop-group="${esc(key)}">Quitar ${esc(title)} · fuera del filtro ×</button>`;
      }).join('')}</div>` : ''}`;
    if (scroll) panel.querySelector('.members').scrollTop = scroll;
  }

  function changeGroup(key, meta) {
    const previous = state.tierSounds[key] || null;
    const label = meta?.label || previous?.label || key;
    if (meta) state.tierSounds[key] = meta;
    else delete state.tierSounds[key];
    addActivity('sound', groupPrefix + key, meta ? `Asignó ${meta.fileName} a ${label}.` : `Quitó el audio de ${label}.`, previous, meta);
    showToast(`${label} · ${meta ? 'Audio asignado' : 'Audio retirado'}`);
  }

  async function assignTarget(file, group, name) {
    if (!file) return;
    if (name) return assignSound(name, file);
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|flac)$/i.test(file.name)) return showToast('Elige un archivo de audio.', true);
    if (file.size > 25*1024*1024) return showToast('El audio supera los 25 MB.', true);
    const id = makeId();
    try {
      const projectId = state.projectId;
      await storeAudio(id,file);
      if (state.projectId !== projectId) return;
      changeGroup(group.key, {id, label:groupTitle(group), fileName:file.name, zipName:makeSoundZipName('tier-'+id,file.name), size:file.size, assignedAt:new Date().toISOString()});
    } catch (error) { showToast(error.message,true); }
  }

  function excludeFromSounds(name) {
    const previous = state.sounds[name] || null;
    const original = {excluded:true, fileName:imported()?'Original del archivo':'Original de NeverSink'};
    state.sounds[name] = original;
    addActivity('sound', name, `Dejó el sonido de la base en ${name}.`,previous,original);
    showToast(`${name} · Sonido original`);
  }

  function bindGroupSounds() {
    const panel = $('#groupStudio');
    panel.addEventListener('change', async event => {
      if (event.target.id === 'soundCategory') {
        soundCategory = event.target.value; solo = ''; soundTier = 's'; renderGroupSounds();
      } else if (event.target.id === 'groupLibrary' && event.target.value) {
        const meta = audioLibrary().find(a=>a.id===event.target.value);
        const group = soundGroup(), name = solo;
        event.target.value = '';
        try {
          const projectId = state.projectId;
          const record = await getAudio(meta.id);
          if (state.projectId !== projectId) return;
          if (!record?.blob) throw new Error('No se encuentra el audio elegido.');
          await assignTarget(new File([record.blob],meta.fileName,{type:meta.type}), group, name);
        } catch (error) { showToast(error.message,true); }
      }
    });
    panel.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if(button.closest(".mix13")||button.dataset.boost13)return;
      const {member,soundTier:tier,clip,openGroup,dropGroup} = button.dataset;
      const group = soundGroup(), name = solo;
      if (tier) { soundTier = tier; solo = ''; }
      else if (member) solo = solo === member ? '' : member;
      else if (openGroup) { const g = plan.groups.get(openGroup); soundCategory=g.list.key; soundTier=g.tier.key; solo=''; }
      else if (dropGroup) return changeGroup(dropGroup,null);
      else if (clip === 'back') solo = '';
      else if (clip === 'remove') return name ? removeSound(name) : changeGroup(group.key,null);
      else if (clip === 'exclude') return excludeFromSounds(name);
      else if (clip === 'play') {
        const meta=name?plan.forRule(name,group.members.find(m=>m.name===name)?.ruleIndices[0]):group.audio||group.sourceAudio;
        return playLibraryAudio(button.dataset.id,name||null,group.key,meta);
      }
      else if (clip === 'upload') {
        const input = document.createElement('input');
        input.type='file'; input.accept='audio/*,.wav,.ogg,.mp3,.m4a';
        input.onchange=()=>assignTarget(input.files[0],group,name);
        input.click(); return;
      }
      renderGroupSounds();
    });
  }

  function renderSoundTable() {
    const catalogue = soundEntries();
    const familySelect = $('#soundFamily');
    const previous = familySelect.value;
    const families = [...new Set(catalogue.map(item => item.family))].sort((a,b) => a.localeCompare(b,'es'));
    familySelect.innerHTML = '<option value="">Todas las familias</option>' + families.map(f =>
      `<option value="${esc(f)}">${esc(f)}</option>`).join('');
    if (families.includes(previous)) familySelect.value = previous;
    const query = $('#currencySearch').value.trim().toLowerCase();
    const filter = $('#soundFilterSelect').value;
    const matches = catalogue.filter(item => {
      if (familySelect.value && item.family !== familySelect.value) return false;
      const sound = plan.effective[item.name];
      const searchable = [item.name, sound?.fileName, ...(plan.imported?.alternatives.get(item.name)||[]), ...item.classes, ...item.rarities, ...item.rarityConditions, ...item.families];
      return searchable.join(' ').toLowerCase().includes(query) &&
        (filter === 'all' || (filter === 'assigned' ? !!sound : !sound));
    });
    visibilityBar('sound', matches);
    const list = matches.filter(item => visibilityFilters.sound === 'all' || visibilityFilters.sound === item.status);
    const visible = list.slice(0, soundDisplayLimit);
    $('#currencySourceLabel').textContent = state.filterText ? `${list.length} resultados` : 'Carga un filtro';
    let lastGroup = '';
    const tierKeys=new Map();
    for(const g of plan.groups.values())for(const m of g.members)if(!tierKeys.has(m.name))tierKeys.set(m.name,g.key);
    $('#currencyTableBody').innerHTML = visible.map(item => {
      const group = [item.family, item.subfamily].filter(Boolean).join('  /  ');
      const groupKey = item.status + group;
      const heading = lastGroup === groupKey ? '' : `<tr class="sound-group"><th colspan="4"><span class="vis-${item.status}">${statusLabels[item.status]}</span> ${esc(group)}</th></tr>`;
      lastGroup = groupKey;
      const action = item.status === 'hide' ? 'show' : state.itemOverrides[item.name] === 'show' ? 'inherit' : '';
      const restore = action ? `<button class="restore-item" data-action="restore-item" data-mode="${action}" data-item="${esc(item.name)}">${action === 'show' ? 'Mostrar siempre' : 'Heredar'}</button>` : '';
      const sound = plan.effective[item.name];
      const origin = assignmentOrigin(item.name);
      const own = state.sounds[item.name];
      const inherited = plan.byItem.get(item.name);
      const target = own || !inherited ? item.name : groupPrefix + inherited[0].key;
      const activity = state.activities.find(entry => entry.type === 'sound' && entry.target === target);
      const meta = [...(item.rarities || []), ...(item.classes || [])].slice(0, 3).join(' · ') || (item.tiers?.length ? `TIER ${item.tiers.join('/')}` : 'BASE DE OBJETO');
      return `${heading}<tr data-visibility="${item.status}">
        <td><div class="currency-name">${itemArt(item.name,item.classes?.[0])}<div><strong>${esc(item.name)}</strong><small><b class="vis-${item.status}">${statusLabels[item.status]}</b> · ${esc(meta)}</small>${restore}</div></div></td>
        <td>${origin ? `<small class="sound-origin">${esc(origin)}</small>` : ''}${sound ? `<div class="sound-assigned"><span class="sound-file-icon">♫</span><span class="sound-file-name" title="${esc(sound.fileName)}">${esc(sound.fileName)}</span></div>` : '<span class="no-sound">Sin sonido asignado</span>'}${Mix13.slider('items',esc(item.name),'Volumen',state.mix||{},esc(inherited?.[0]?.key||tierKeys.get(item.name)||''))}${boostButton(sound)}</td>
        <td><span class="table-last-change">${activity ? `${esc(activity.actor)} · ${esc(friendlyTime(activity.timestamp))}` : '—'}</span></td>
        <td><div class="table-actions">${sound ? `<button class="icon-button" data-action="play" data-item="${esc(item.name)}" title="Previsualizar">▶</button>` : ''}${own ? `<button class="assign-button" data-action="remove-sound" data-item="${esc(item.name)}">${inherited ? 'Volver al grupo' : own.excluded ? 'Heredar' : 'Quitar'}</button>` : inherited ? `<button class="assign-button" data-action="exclude-sound" data-item="${esc(item.name)}">Usar original</button>` : ''}<button class="assign-button" data-action="assign-sound" data-item="${esc(item.name)}">${sound ? own ? 'Cambiar' : 'Personalizar' : '+ Asignar audio'}</button></div></td>
      </tr>`;
    }).join('');
    $('#emptyCurrencyState').hidden = list.length !== 0;
    if (!list.length) $('#currencyTableBody').innerHTML = '';
    const pagination = $('#soundPagination');
    if (pagination) {
      const remaining = Math.max(0, list.length - visible.length);
      pagination.hidden = remaining === 0;
      $('#soundPaginationText').textContent = `Mostrando ${visible.length.toLocaleString('es-ES')} de ${list.length.toLocaleString('es-ES')} resultados.`;
      $('#loadMoreSoundsBtn').textContent = `Cargar 120 más (${remaining.toLocaleString('es-ES')} restantes)`;
    }
    $('#soundSummaryTitle').textContent = `${Object.keys(state.tierSounds).length} grupos · ${ownCount()} sonidos individuales${plan.imported?' · '+plan.imported.rows.length+' referencias del archivo':''}`;
  }

  async function addAudioToLibrary(file, source = 'Importado desde el ordenador', duration = null) {
    if (!file) return null;
    const fileName = file.name || 'sonido.wav';
    const type = file.type || 'application/octet-stream';
    if (!type.startsWith('audio/') && !/\.(mp3|ogg|wav|m4a|flac|aac|webm)$/i.test(fileName)) {
      showToast('El archivo no parece ser un audio compatible.', true); return null;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast('El audio supera el límite de 25 MB de la biblioteca local.', true); return null;
    }
    const id = makeId();
    const meta = { id, fileName, type, size: file.size, duration: Number.isFinite(duration) ? duration : null, source, createdAt: new Date().toISOString() };
    try {
      await storeAudio(id, file);
      state.library = [meta, ...(state.library || [])];
      addActivity('library', fileName, `Añadió ${fileName} a la biblioteca de audios.`, null, { fileName, id });
      showToast(`${fileName} añadido a la biblioteca.`);
      window.dispatchEvent(new CustomEvent('nonidos:library-saved', { detail: { id, fileName } }));
      return meta;
    } catch (error) {
      console.error(error);
      showToast(error.message || 'No se pudo guardar el audio en la biblioteca.', true);
      return null;
    }
  }

  function renderAudioLibrary() {
    const container = $('#audioLibraryGrid');
    if (!container) return;
    const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const query = normalize($('#librarySearch').value.trim());
    const scope = $('#libraryScope').value;
    const library = audioLibrary().filter(item =>
      (scope === 'all' || scope === (pack.has(item.id) ? 'pack' : 'local')) &&
      normalize(item.fileName).includes(query));
    $('#libraryCount').textContent = library.length === 1 ? '1 audio' : library.length + ' audios';
    if (!library.length) {
      container.innerHTML = '<div class="library-empty"><strong>No hay audios para esta selección</strong><small>Prueba otro nombre o importa un archivo.</small></div>';
      return;
    }
    container.innerHTML = library.map(item => {
      const duration = Number.isFinite(item.duration) ? `${item.duration.toFixed(1)} s` : 'Duración no detectada';
      const size = `${(item.size / (1024 * 1024)).toFixed(2)} MB`;
      return `<article class="library-audio-card"><div class="library-audio-icon">♫</div><div class="library-audio-meta"><strong title="${esc(item.fileName)}">${esc(item.fileName)}</strong><small>${esc(duration)} · ${esc(size)}</small><small class="library-source">${esc(item.source || 'Biblioteca local')}</small></div><div class="library-audio-actions">${boostButton(item)}<button class="icon-button" data-action="library-play" data-id="${esc(item.id)}" title="Escuchar">▶</button><button class="assign-button" data-action="library-assign" data-id="${esc(item.id)}">Asignar</button>${pack.has(item.id) ? '' : `<button class="icon-button danger" data-action="library-delete" data-id="${esc(item.id)}" title="Eliminar de la biblioteca">×</button>`}</div></article>`;
    }).join('');
    updatePreviewButtons();
  }

  let preview = null;
  function updatePreviewButtons() {
    for (const button of $$('[data-action="library-play"]')) {
      const active = preview?.id === button.dataset.id&&!preview.name&&!preview.tier;
      button.textContent = active ? '■' : '▶';
      button.title = active ? 'Detener' : 'Escuchar';
    }
  }

  function stopPreview() {
    if (!preview) return;
    preview.audio?.pause();
    if (preview.url) URL.revokeObjectURL(preview.url);
    preview = null;
    updatePreviewButtons();
  }

  function previewTier(name,meta){
    const fromGroup=plan.byItem.get(name)?.find(g=>g.audio?.id===meta?.id);
    if(fromGroup)return fromGroup.key;
    const groups=[...plan.groups.values()].filter(g=>g.members.some(m=>m.name===name));
    return groups.find(g=>meta?.imported&&g.tier.ruleIndices?.some(i=>plan.imported?.byIndex.get(i)?.id===meta.id))?.key||groups[0]?.key;
  }
  async function playLibraryAudio(id,name=null,tier=null,assigned=null,original=false) {
    const target=JSON.stringify([id,name,tier,original]);
    const same = preview?.target === target;
    stopPreview();
    if (same) return;
    const current = preview = { id,target,name,tier };
    const level=()=>NonidosEngine.alertVolume(original?null:state.mix,name,tier,assigned?.sourceLevel??300);
    if(!level())showToast('Volumen del filtro a 0 · alerta silenciada.');
    updatePreviewButtons();
    try {
      const record = await getAudio(id);
      if (preview !== current) return;
      if (!record?.blob) throw new Error('El archivo no está disponible en el almacenamiento local.');
      const meta=assigned||mixMeta(id);
      const played=meta&&!original?await Mix13.output(record.blob,meta.fileName,state.mix):record.blob;
      if(preview!==current)return;
      current.url = URL.createObjectURL(played);
      current.audio = webSound.audio(current.url,level);
      current.audio.onended = () => { if (preview === current) stopPreview(); };
      current.audio.onerror = () => {
        if (preview === current) { stopPreview(); showToast('No se pudo reproducir este archivo.', true); }
      };
      await current.audio.play();
    } catch (error) {
      if (preview === current) { stopPreview(); showToast(error.message, true); }
    }
  }

  async function assignLibraryAudio(id) {
    stopPreview();
    try {
      const meta = audioLibrary().find(item => item.id === id);
      if (!meta) return;
      const record = await getAudio(id);
      if (!record?.blob) throw new Error('No se encuentra el archivo de audio.');
      const file = new File([record.blob], meta.fileName, { type: meta.type || record.type || 'audio/mpeg' });
      openSoundAssignmentModal(file);
    } catch (error) { showToast(error.message, true); }
  }

  async function removeLibraryAudio(id) {
    const meta = (state.library || []).find(item => item.id === id);
    if (!meta) return;
    openConfirm('Eliminar audio de la biblioteca', `Se eliminará ${meta.fileName} de la biblioteca local. Las asignaciones que ya hayas hecho a objetos no se modificarán.`, async () => {
      state.library = state.library.filter(item => item.id !== id);
      try { await deleteAudio(id); } catch (error) { console.warn(error); }
      addActivity('library', meta.fileName, `Eliminó ${meta.fileName} de la biblioteca.`, { fileName: meta.fileName, id }, null);
      closeModal();
      showToast('Audio eliminado de la biblioteca.');
    }, 'Eliminar');
  }

  const familyArt = {
    currency:'Divine Orb', gold:'Gold', sockets:'Adept Rune', jewels:'Emerald', gems:'Uncut Skill Gem',
    uniques:'Heavy Belt', relics:'Amphora Relic', fragments:'Breach Splinter', maplike:'Abyss Tablet',
    endgame:'Amethyst Ring', exoticbases:'Aberrant Sledge', exotic:'Abyssal Cuirass',
    chancing:'Orb of Chance', ut:'Regal Orb', rr:'Amber Amulet', leveling:'Scroll of Wisdom',
    verisium:'Verisium', xenotiering:'Auric Gold', miscmapitemsextra:'Djinn Barya',
    specialcurrency:'Vaal Orb', special:'Mirror of Kalandra', waystones:'Abyss Tablet',
    decorators:"Gemcutter's Prism", exoticmods:'Fracturing Orb', questlikeexception:'Chaos Orb'
  };

  function itemArt(name, family = '') {
    const gem = name.match(/Uncut (Skill|Support|Spirit) Gem/)?.[0];
    const id = window.NonidosIcons?.[gem || name];
    const key = family.split('->')[0];
    const symbol = ({gems:'◇',currency:'◉',sockets:'⬡',waystones:'▧',uniques:'✧',hidelayer:'⊘'})[key] || '◆';
    const grade = name.match(/\(Level (\d+)\)/)?.[1] || (/^Perfect /.test(name) ? 'III' : /^Greater /.test(name) ? 'II' : /^Lesser /.test(name) ? 'I' : '');
    const img = id ? `<img loading="lazy" decoding="async" draggable="false" alt="" data-game-icon="${id}">` : '';
    return `<span class="item-art" aria-hidden="true" data-symbol="${symbol}" data-grade="${grade}">${img}</span>`;
  }

  function renderQuickLoot(catalogue) {
    const bar = $('#quickLoot');
    const names = ['Mirror of Kalandra','Divine Orb','Exalted Orb','Chaos Orb','Orb of Annulment','Vaal Orb','Regal Orb','Orb of Alchemy'];
    const entries = names.filter(name => catalogue.some(item => item.name === name));
    bar.hidden = !entries.length;
    bar.innerHTML = `<div><strong>Sonidos rápidos</strong><small>Elige una moneda</small></div><div class="loot-links">${entries.map(name =>
      `<button data-coin="${esc(name)}" title="Sonido de ${esc(name)}" aria-label="Sonido de ${esc(name)}">${itemArt(name)}<span>${esc(name.replace(/ Orb$/, '').replace('Mirror of Kalandra','Mirror').replace('Orb of ',''))}</span>${plan.effective[name] ? '<i>♫</i>' : ''}</button>`).join('')}</div>`;
  }

  function setTierView(view) {
    state.tierView = ['inventory','icons','labels'].includes(view) ? view : 'inventory';
    $('#tierBoard').dataset.view = state.tierView;
    $$('#tierViews button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === state.tierView)));
  }

  function renderModeOptions(value, isGroup, dataAttrs) {
    const options = isGroup
      ? [['inherit', 'Seguir NeverSink'], ['show', 'Mostrar siempre'], ['hide', 'Ocultar siempre']]
      : [['inherit', 'Heredar familia / NeverSink'], ['show', 'Mostrar siempre'], ['hide', 'Ocultar siempre']];
    return `<select class="visibility-select" ${dataAttrs}>${options.map(([mode, label]) => `<option value="${mode}" ${value === mode ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
  }

  function renderItemVisibilityRow(item) {
    const explicit = state.itemOverrides[item.name] || 'inherit';
    const effective = getItemMode(item);
    const metadata = [...(item.rarities || []), ...(item.classes || [])].join(' · ') || 'BaseType de NeverSink';
    const effectiveLabel = explicit !== 'inherit' ? 'AJUSTE INDIVIDUAL' : effective !== 'inherit' ? `HEREDA: ${effective === 'hide' ? 'OCULTAR' : 'MOSTRAR'}` : getOriginalActionLabel(item).toUpperCase();
    const stateClass = effective === 'hide' ? 'is-hidden' : effective === 'show' ? 'is-shown' : 'is-inherited';
    return `<div class="filter-item-row ${stateClass}">
      ${itemArt(item.name,item.classes?.[0])}<div class="filter-item-copy"><strong>${esc(item.name)}</strong><small>${esc(metadata)} · ${item.ruleIndices.length} regla(s) · ${item.occurrences} aparición(es)</small><em>${esc(effectiveLabel)}</em></div>
      ${renderModeOptions(explicit, false, `data-action="set-item-mode" data-item="${esc(item.name)}" aria-label="Visibilidad de ${esc(item.name)}"`)}
    </div>`;
  }

  function matchesRestrictionSearch(item, query) {
    if (!query) return true;
    return [item.name, ...(item.classes || []), ...(item.rarities || []), ...(item.rarityConditions || [])]
      .join(' ').toLowerCase().includes(query);
  }

  function renderGenericDescriptors(group) {
    const descriptors = (group.genericDescriptors || []).slice(0, 4);
    if (!descriptors.length) return '';
    return `<div class="generic-selector-list"><span>Reglas no enumeradas:</span>${descriptors.map(line => `<code>${esc(line.length > 150 ? `${line.slice(0, 147)}…` : line)}</code>`).join('')}${group.genericDescriptors.length > descriptors.length ? `<small>+${group.genericDescriptors.length - descriptors.length} condiciones</small>` : ''}</div>`;
  }

  function renderFamilyItems(group, items, query, familyMatches) {
    const matches = items.filter(item => familyMatches || matchesRestrictionSearch(item, query));
    const limit = familyDisplayLimits[group.id] || 70;
    const shown = matches.slice(0, query ? Math.max(limit, 200) : limit);
    let html = shown.map(renderItemVisibilityRow).join('');
    if (matches.length > shown.length) {
      html += `<div class="family-more-row"><span>Mostrando ${shown.length} de ${matches.length} objetos.</span><button type="button" class="button button-quiet" data-action="load-more-family" data-group="${esc(group.id)}">Mostrar 70 más</button></div>`;
    }
    if (!matches.length && group.genericRuleCount) {
      const classes = group.classNames.length ? group.classNames.join(', ') : 'condiciones generales del filtro';
      html = `<div class="family-generic-note"><strong>${group.genericRuleCount} regla(s) genérica(s) por clase o condición</strong><span>Esta sección también cubre objetos que NeverSink agrupa mediante selectores generales, sin enumerar cada BaseType. Clases detectadas: ${esc(classes)}.</span>${renderGenericDescriptors(group)}</div>`;
    } else if (!matches.length) {
      html = '<div class="family-generic-note">No hay BaseType explícitos en esta subsección; consulta las reglas generales de la familia.</div>';
    }
    return { html, count: matches.length };
  }

  function tierDisplayLabel(tier) {
    if (!tier) return 'Sin tier';
    if (tier.custom) return tier.label;
    if(tier.key?.startsWith('fb_'))return 'Excepción · '+tier.key.slice(3);
    if (tier.key === 'untiered') return 'Sin tier';
    const special = {
      s: 'S', a: 'A', b: 'B', c: 'C', d: 'D', e: 'E',
      t1: 'T1', t2: 'T2', t3: 'T3', t4: 'T4', t5: 'T5',
      t3boss: 'T3 · Jefes', restex: 'Otras excepciones',
      multispecialhigh: 'Bases múltiples destacadas', hideable: 'Ocultables',
      exhide: 'Excepciones ocultas', earlyleague: 'Inicio de liga',
      vaaltypeuniques: 'Únicos Vaal', assassincoins: 'Assassin Coins',
      stack3: 'Pilas grandes', stack2: 'Pilas medianas', stack1: 'Pilas pequeñas',
      spirit20: 'Gema espíritu · nivel 20', skill20: 'Gema habilidad · nivel 20',
      supportearlymaps: 'Gema de apoyo · mapas tempranos',
      waystone_t16: 'Waystone · tier 16',
      superexoticbases: 'Bases exóticas destacadas', kalandrabases: 'Bases Kalandra',
      overqual1q1: 'Calidad excepcional',
      rest: 'Resto', any: 'Cualquier nivel'
    };
    if (special[tier.key]) return special[tier.key];
    return String(tier.label || tier.key).replace(/[_-]+/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
  }

  function tierBadgeText(tier) {
    if (!tier) return '—';
    if (tier.custom) return String(tier.label || 'NEW').trim().slice(0, 4).toUpperCase();
    const key = String(tier.key || '').toLowerCase();
    if (/^[sabcde]$/.test(key)) return key.toUpperCase();
    if (/^t[1-5]$/.test(key)) return key.toUpperCase();
    if (/^waystone_t(\d+)/.test(key)) return `T${key.match(/^waystone_t(\d+)/)[1]}`;
    if (key === 'exhide') return 'HIDE';
    if (key === 'restex') return 'REST';
    if (key === 'untiered') return '—';
    if (/^stack\d$/.test(key)) return `×${key.slice(5)}`;
    if (/20$/.test(key)) return '20';
    return key.replace(/[^a-z0-9]/g, '').slice(0, 4).toUpperCase() || 'TIER';
  }

  function rgbaFromFilter(values, fallback) {
    if (!Array.isArray(values) || values.length < 3 || values.some(value => !Number.isFinite(value))) return fallback;
    const [r, g, b, rawAlpha = 255] = values;
    const alpha = Math.max(0, Math.min(255, rawAlpha)) / 255;
    return `rgba(${Math.max(0, Math.min(255, r))}, ${Math.max(0, Math.min(255, g))}, ${Math.max(0, Math.min(255, b))}, ${alpha.toFixed(3)})`;
  }

  function effectColor(value) {
    const map = { red: '#ed5750', blue: '#62a9ed', green: '#68be8a', yellow: '#e9c15c', white: '#e5e9e4', purple: '#ae83dc', brown: '#b9835c', orange: '#e99a43', cyan: '#56d5df', pink: '#e28ac6', grey: '#aeb7b2', gray: '#aeb7b2' };
    return map[String(value || '').trim().toLowerCase()] || '#b58d57';
  }

  function tierVisualFor(list, tier) {
    if (!tier) return {};
    if (tier.custom) {
      const source = list.tiers.find(item => item.key === tier.styleSourceTier);
      return source?.visual || {};
    }
    return tier.visual || {};
  }

  // ---------------------------------------------------------------------------
  // Clasificación visual (0.2.0): filas de tier estilo FilterBlade, etiquetas de
  // loot compactas, carril de categorías y panel inferior de acciones.
  // ---------------------------------------------------------------------------
  let selectedTierItem = null;      // { list, key } del objeto abierto en el panel inferior
  let lastMovedTier = null;         // { list, key } para destacar el objeto tras moverlo
  let refocusChip = false;          // devolver el foco al objeto seleccionado con teclado
  const tierGroupState = new Map(); // grupo del carril -> desplegado (true/false)
  const tierRowLimits = {};

  const TIER_COLORS = {
    s: '#e2624f', a: '#e98a4a', b: '#e5be5b', c: '#77c08f', d: '#6aaed6', e: '#9aa6b2',
    t1: '#e2624f', t2: '#e98a4a', t3: '#e5be5b', t4: '#77c08f', t5: '#6aaed6'
  };

  function tierColor(tier) {
    if (!tier) return '#c9a463';
    if (tier.custom) return '#b894e6';
    const key = String(tier.key || '').toLowerCase();
    if (TIER_COLORS[key]) return TIER_COLORS[key];
    if (/^t3boss/.test(key)) return TIER_COLORS.t3;
    if (/^(rest|restex|untiered|any)$/.test(key)) return '#9aa6b2';
    if (String(tier.action || '').toLowerCase() === 'hide') return '#cf7d71';
    return '#c9a463';
  }

  function minimapGlyph(word) {
    const value = String(word || '').toLowerCase();
    if (!value) return '·';
    const glyphs = [['star', '★'], ['diamond', '◆'], ['kite', '◆'], ['cross', '✚'], ['triangle', '▲'], ['square', '■'], ['pentagon', '⬟'], ['circle', '●'], ['hexagon', '⬢'], ['house', '⌂'], ['raindrop', '◗'], ['moon', '☾']];
    for (const [name, glyph] of glyphs) if (value.includes(name)) return glyph;
    return '●';
  }

  // Aspecto de un objeto cuando está dentro de un tier concreto (colores, tamaño,
  // rayo y minimapa tal y como los define la regla del filtro).
  function labelStyleFor(item, list, tier, originalTierKey, original=false) {
    const base = tierVisualFor(list, tier);
    const visual = {...base,...(tier.key===originalTierKey?item.visual:{}),
      ...(!original && item.name ? state.appearances?.[appearanceId(item)] : {})};
    const iconWord = visual.minimapIcon ? String(visual.minimapIcon).split(/\s+/).slice(-1)[0] : '';
    const rawSize = Number(visual.fontSize) || 36;
    return {
      visual,
      isHide: String(tier.action || 'Show').toLowerCase() === 'hide',
      text: rgbaFromFilter(visual.textColor, 'rgba(226,232,226,.95)'),
      border: rgbaFromFilter(visual.borderColor, 'rgba(122,136,130,.75)'),
      bg: rgbaFromFilter(visual.backgroundColor, 'rgba(26,34,33,.96)'),
      size: Math.max(10.5, Math.min(14.5, 7 + rawSize * 0.17)),
      beam: effectColor(visual.effect),
      mark: minimapGlyph(iconWord)
    };
  }

  function chipVars(style) {
    return `--chip-text:${style.text};--chip-border:${style.border};--chip-bg:${style.bg};--chip-size:${style.size.toFixed(1)}px;--chip-beam:${style.beam}`;
  }

  function tierRowTitle(tier) {
    const title = tierDisplayLabel(tier);
    return /^[A-Za-z]$/.test(title) ? `Tier ${title}` : title;
  }

  function tierStyleSummary(visual, isHide) {
    const lines = [];
    if (visual.alertSound) lines.push(['♫', `Alerta ${String(visual.alertSound).split(/\s+/)[0]}`]);
    else if (visual.customAlertSound) lines.push(['♫', 'Audio propio']);
    if (visual.effect) lines.push(['✦', `Efecto ${visual.effect}${visual.effectTemporary ? ' (temp.)' : ''}`]);
    if (visual.minimapIcon) lines.push(['◆', `Minimapa ${String(visual.minimapIcon).split(/\s+/).slice(-1)[0]}`]);
    if (!lines.length) lines.push(['·', isHide ? 'Oculto en el suelo' : 'Sin alerta ni efectos']);
    return lines;
  }

  function tierChipMarkup(item, list, tier, extraClass = '') {
    const style = labelStyleFor(item, list, tier, item.originalTier);
    const itemKey = item.key || item.name;
    const isSelector = item.kind === 'selector';
    const moved = item.originalTier !== tier.key;
    const selected = selectedTierItem && selectedTierItem.list === list.key && selectedTierItem.key === itemKey;
    const classes = ['tier-chip'];
    if (item.status === 'hide') classes.push('is-hide');
    if (isSelector) classes.push('is-selector');
    if (moved) classes.push('is-moved');
    if (selected) classes.push('is-selected');
    if (item.forcedMode === 'hide') classes.push('is-forced-hide');
    if (extraClass) classes.push(extraClass);
    const originalLabel = tierDisplayLabel({ key: item.originalTier });
    const notes = [statusLabels[item.status],
      isSelector ? 'Grupo de objetos de NeverSink (se mueve el conjunto completo)' : '',
      moved ? `Movido por ti desde ${originalLabel}` : `Tier original ${originalLabel}`,
      item.forcedMode === 'hide' ? 'Oculto siempre desde Restricciones' : item.forcedMode === 'show' ? 'Mostrar siempre desde Restricciones' : ''
    ].filter(Boolean);
    const flags = `${item.status === "mixed" ? '<i class="chip-flag">?</i>' : ""}${isSelector ? '<i class="chip-flag">GRUPO</i>' : ''}${item.forcedMode === 'hide' ? '<i class="chip-flag chip-flag-hide" title="Oculto siempre desde Restricciones">⊘</i>' : ''}${item.forcedMode === 'show' ? '<i class="chip-flag" title="Mostrar siempre desde Restricciones">◉</i>' : ''}`;
    const hidden = item.status === 'hide';
    const ownHide = state.itemOverrides[itemKey] === 'hide';
    const quickLabel = hidden ? (ownHide ? 'Quitar ocultación de ' : 'Mostrar ') : 'Ocultar ';
    const tools = `<button type="button" class="tile-tool eye" data-action="price" data-price="${esc(item.name)}" ${isSelector ? 'data-generic="1"' : ''} aria-label="Precio de ${esc(item.name)}" aria-describedby="priceTip" title=""><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></button>` +
      (isSelector ? '' : `<button type="button" class="tile-tool quick ${hidden ? 'restore' : ''}" data-action="quick" data-mode="${hidden ? (ownHide ? 'inherit' : 'show') : 'hide'}" title="${quickLabel}${esc(item.name)}" aria-label="${quickLabel}${esc(item.name)}">${hidden ? '↶' : '×'}</button>`);
    return `<div class="${classes.join(' ')}" role="button"  tabindex="0" draggable="true" aria-label="${esc(item.name)} · ${statusLabels[item.status]}" data-tier-card="1" data-list="${esc(list.key)}" data-item="${esc(itemKey)}" aria-pressed="${selected ? 'true' : 'false'}" style="${chipVars(style)}" title="${esc(`${item.name} — ${notes.join(' · ')}`)}">${tools}${itemArt(item.name, list.key)}<span class="chip-mark">${style.mark}</span><span class="chip-name">${esc(item.name)}</span><span class="tile-badges">${flags}${plan.forRule(itemKey,item.ruleIndices[0]) ? '<i class="assigned-note" title="Audio personalizado">♫</i>' : ''}</span></div>`;
  }

  function tierGroupInfo(list) {
    const first = String(list.typeTag || list.key).split('->')[0];
    const parts = String(list.label || '').split(' · ');
    return {
      key: first.toLowerCase(),
      label: window.NonidosEngine.friendlyTypeLabel(first, list.waypoint),
      childLabel: parts.length > 1 ? parts.slice(1).join(' · ') : 'General'
    };
  }

  function renderTierRail(lists) {
    const rail = $('#tierCategoryTabs');
    if (!rail) return;
    const previousScroll = rail.scrollTop;
    const groups = new Map();
    for (const list of lists) {
      const info = tierGroupInfo(list);
      if (!groups.has(info.key)) groups.set(info.key, { ...info, lists: [] });
      groups.get(info.key).lists.push({ list, childLabel: info.childLabel });
    }
    const activeGroup = lists.find(list => list.key === activeTierListKey) ? tierGroupInfo(lists.find(list => list.key === activeTierListKey)).key : '';
    const ordered = [...groups.values()].sort((a,b) => Number(b.key === 'currency') - Number(a.key === 'currency'));
    rail.innerHTML = ordered.map(group => {
      const open = tierGroupState.has(group.key) ? tierGroupState.get(group.key) : group.key === activeGroup;
      const total = group.lists.reduce((sum, entry) => sum + entry.list.items.length + (entry.list.selectors?.length || 0), 0);
      const changes = group.lists.reduce((sum, entry) => sum + Object.keys(state.tierOverrides?.[entry.list.key] || {}).length, 0);
      const buttons = open ? group.lists.map(({ list, childLabel }) => {
        const count = list.items.length + (list.selectors?.length || 0);
        const edited = Object.keys(state.tierOverrides?.[list.key] || {}).length;
        return `<button type="button" class="tier-cat ${list.key === activeTierListKey ? 'active' : ''}" data-action="select-tier-category" data-list="${esc(list.key)}"><span class="tier-cat-name">${esc(childLabel)}${edited ? `<i class="tier-cat-dot" title="${edited} cambio(s) tuyos"></i>` : ''}</span><small>${count.toLocaleString('es-ES')}</small></button>`;
      }).join('') : '';
      return `<div class="tier-group ${open ? 'is-open' : ''}"><button type="button" class="tier-group-head" data-action="toggle-tier-group" data-group="${esc(group.key)}" aria-expanded="${open ? 'true' : 'false'}"><span class="tier-group-caret">${open ? '▾' : '▸'}</span>${itemArt(familyArt[group.key] || group.lists[0].list.items[0]?.name || "",group.key)}<span class="tier-group-name">${esc(group.label)}${changes ? `<i class="tier-cat-dot" title="${changes} cambio(s) tuyos"></i>` : ''}</span><small>${total.toLocaleString('es-ES')}</small></button>${buttons}</div>`;
    }).join('');
    rail.scrollTop = previousScroll;
  }

  function appearanceId(item) {
    if (item.kind!=='selector') return item.name;
    return window.NonidosEngine.appearanceKey(getFilterModel().rules[item.ruleIndices[0]]);
  }

  function setupAppearance(dock,item,list,tiers,items,assignments,currentTier,style) {
    const batch=multiMode && marked.size>0;
    const original=labelStyleFor(item,list,tiers.find(t=>t.key===item.originalTier)||currentTier,item.originalTier,true);
    const preview=dock.querySelector('.dock-preview');
    const caption=preview.querySelector('.dock-preview-caption');
    const label=preview.querySelector('.dock-label');
    const panel=dock.querySelector('.look-editor');
    const controls=dock.querySelector('.dock-controls');
    const visual=style.visual;
    const baseline={textColor:[226,232,226,255],backgroundColor:[26,34,33,245],borderColor:[122,136,130,191]};
    const fields={textColor:'Texto',backgroundColor:'Fondo',borderColor:'Borde'};
    const values={};
    const patch={};
    const rgbEdited=new Set(), alphaEdited=new Set();
    const currentMembers=items.filter(entry=>(window.NonidosEngine.normalizeTierOverride(assignments[entry.key])||entry.originalTier)===currentTier.key);
    const targets=()=>batch?items.filter(entry=>marked.has(entry.key)):panel.querySelector('#lookTier').checked?currentMembers:[item];
    const hex=v=>'#'+v.slice(0,3).map(n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();
    const font=Math.max(18,Math.min(45,Number(visual.fontSize)||36));
    const swatches=Object.entries(fields).map(([key,title])=>{
      const rgba=visual[key]||baseline[key];
      values[key]=[...rgba.slice(0,3),Number.isFinite(rgba[3])?rgba[3]:255];
      return `<div class="look-color" data-color="${key}"><div><label for="look-${key}">${title}</label>
        <input type="color" id="look-${key}" value="${hex(values[key])}"><input type="text" aria-label="${title} hexadecimal" maxlength="7" required pattern="#?[A-Fa-f0-9]{6}" value="${hex(values[key])}"></div>
        ${key==='textColor'?'':`<label class="look-alpha">Opacidad <input type="range" min="0" max="255" value="${values[key][3]}"><output>${Math.round(values[key][3]/2.55)}%</output></label>`}</div>`;
    }).join('');
    panel.innerHTML=`<div class="look-scope">${batch?`Selección · ${marked.size} entradas`:`<label><input type="radio" name="lookScope" checked> Solo ${esc(item.name)}</label>
      <label><input type="radio" name="lookScope" id="lookTier"> Todo el ${esc(tierRowTitle(currentTier))} (${currentMembers.length})</label>`}</div>
      <div class="look-palette">${swatches}</div>
      <label class="look-size">Tamaño de letra <input type="range" min="18" max="45" value="${font}" id="lookSize"><input type="number" aria-label="Tamaño exacto" min="18" max="45" value="${font}" id="lookNumber"></label>
      <div class="look-bottom"><button class="look-reset">Restaurar NeverSink</button><button class="button button-primary" id="lookApply">Aplicar</button></div>`;
    const originalLabel=document.createElement('div');
    originalLabel.className='look-original';
    originalLabel.innerHTML=`<small>Original de NeverSink</small><span style="color:${original.text};background:${original.bg};border:1px solid ${original.border};font-size:${(original.visual.fontSize||36)*.48}px">${esc(item.name)}</span>`;
    preview.append(originalLabel);
    const tabs=dock.querySelectorAll('.look-tabs button');
    function switchTab(open) {
      panel.hidden=!open;
      controls.hidden=open;
      originalLabel.hidden=!open;
      caption.hidden=open;
      dock.classList.toggle('editing-look',open);
      tabs.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===Number(open))));
      if (open) refresh();
      else {preview.style.cssText=chipVars(style);label.style.fontSize='';}
    }
    const apply=panel.querySelector('#lookApply');
    const reset=panel.querySelector('.look-reset');
    const size=panel.querySelector('#lookSize'),number=panel.querySelector('#lookNumber');
    function refresh(){
      const entries=targets();
      apply.textContent=entries.length>1?'Aplicar a '+entries.length+' entradas':'Aplicar al objeto';
      apply.disabled=!Object.keys(patch).length || !!panel.querySelector(':invalid') || !number.value;
      reset.disabled=!entries.some(e=>state.appearances?.[appearanceId(e)]);
      preview.style.cssText=chipVars({...style,text:rgbaFromFilter(values.textColor,style.text),
        bg:rgbaFromFilter(values.backgroundColor,style.bg),border:rgbaFromFilter(values.borderColor,style.border)});
      label.style.fontSize=(Number(size.value)*.58)+'px';
    }
    panel.oninput=e=>{
      const input=e.target,field=input.closest('[data-color]');
      if(field) {
        const key=field.dataset.color;
        const color=field.querySelector('[type=color]'),text=field.querySelector('[type=text]');
        if(input.type==='range'){
          alphaEdited.add(key);
          values[key][3]=Number(input.value);
          patch[key]=values[key];
          field.querySelector('output').textContent=Math.round(input.value/2.55)+'%';
        } else {
          if(input===text && !/^#?[\da-f]{6}$/i.test(text.value)) {apply.disabled=true;return;}
          rgbEdited.add(key);
          if(input===text) color.value='#'+text.value.replace('#','');
          else text.value=color.value.toUpperCase();
          values[key]=color.value.slice(1).match(/../g).map(s=>parseInt(s,16)).concat(values[key][3]);
          patch[key]=values[key];
        }
      } else if(input===size||input===number) {
        if(input===size) number.value=size.value;
        if(number.value && number.validity.valid) {size.value=number.value;patch.fontSize=Number(number.value);}
      }
      refresh();
    };
    function commit(clear) {
      const entries=targets();
      const next={...state.appearances};
      for(const entry of entries){
        const id=appearanceId(entry);
        if(clear) delete next[id];
        else {
          const tier=tiers.find(t=>t.key===(window.NonidosEngine.normalizeTierOverride(assignments[entry.key])||entry.originalTier))||currentTier;
          const previous=labelStyleFor(entry,list,tier,entry.originalTier).visual;
          const changed={...patch};
          for(const key of Object.keys(fields)) if(patch[key]){
            const old=previous[key]||baseline[key];
            const rgb=rgbEdited.has(key)?patch[key]:old;
            const alpha=alphaEdited.has(key)?patch[key][3]:Number.isFinite(old[3])?old[3]:255;
            changed[key]=[...rgb.slice(0,3),alpha];
          }
          next[id]={...next[id],...changed};
        }
      }
      const title=entries.length===1?entries[0].name:entries.length+' entradas';
      try {localStorage.setItem(STORAGE_KEY,JSON.stringify({...state,appearances:next}));}
      catch {return showToast('No hay espacio para guardar la apariencia.',true);}
      state.appearances=next;
      if(batch) resetBatch();
      addActivity('appearance',title,(clear?'Restauró la apariencia de ':'Personalizó la apariencia de ')+title+'.');
      showToast(clear?'Apariencia restaurada.':'Apariencia guardada.');
    }
    reset.onclick=()=>commit(true);
    apply.onclick=()=>commit(false);
    tabs[0].onclick=()=>switchTab(false);
    tabs[1].onclick=()=>switchTab(true);
    tabs[0].hidden=batch;
    switchTab(batch);
  }


  function renderTierDock(list, tiers, boardItems, assignments) {
    const dock = $('#tierDock');
    if (!dock) return;
    const selection = selectedTierItem;
    const item = selection && selection.list === list.key ? boardItems.find(entry => entry.key === selection.key) : null;
    if (!item) {
      if (selection && selection.list !== list.key) selectedTierItem = null;
      dock.hidden = true;
      dock.innerHTML = '';
      return;
    }
    const targetKey = window.NonidosEngine.normalizeTierOverride(assignments[item.key]);
    const currentKey = tiers.some(t => t.key === targetKey) ? targetKey : item.originalTier;
    const currentTier = tiers.find(tier => tier.key === currentKey) || tiers[0];
    const originalTier = tiers.find(tier => tier.key === item.originalTier);
    const style = labelStyleFor(item, list, currentTier, item.originalTier);
    style.isHide = item.status === 'hide';
    const moved = currentKey !== item.originalTier;
    const isSelector = item.kind === 'selector';
    const sound = plan.forRule(item.key,item.ruleIndices[0]);
    const facts = tierStyleSummary(style.visual, style.isHide).map(([icon, text]) => `<span class="dock-fact">${icon} ${esc(text)}</span>`).join('');
    const soundFact = sound ? `<span class="dock-fact dock-fact-sound">♫ ${sound.imported?'Archivo':'Tu sonido'} · ${esc(sound.fileName)}</span>` : '';
    const subtitle = [...(item.classes || []), ...(item.rarities || [])].join(' · ') || (isSelector ? 'Regla genérica de NeverSink: afecta a todo el grupo' : 'BaseType de NeverSink');
    const buttons = tiers.map(tier => {
      const tierStyle = labelStyleFor(item, list, tier, item.originalTier);
      const isCurrent = tier.key === currentKey;
      const isOriginal = tier.key === item.originalTier;
      return `<button type="button" class="dock-tier ${isCurrent ? 'is-current' : ''} ${tierStyle.isHide ? 'is-hide' : ''}" style="--tier-color:${tierColor(tier)}" data-action="dock-move" data-tier="${esc(tier.key)}" data-pv-style="${esc(chipVars(tierStyle))}" data-pv-mark="${esc(tierStyle.mark)}" data-pv-hide="${tierStyle.isHide ? '1' : '0'}" data-pv-label="${esc(tierRowTitle(tier))}" ${isCurrent ? 'aria-current="true"' : ''} title="${isCurrent ? 'Está aquí ahora' : `Mover a ${esc(tierRowTitle(tier))}`}"><b>${esc(tierBadgeText(tier))}</b><span>${esc(tierRowTitle(tier))}</span>${isOriginal ? '<small>original</small>' : ''}</button>`;
    }).join('');
    const actions = [];
    if (moved) actions.push(`<button type="button" class="dock-action" data-action="dock-move" data-tier="${esc(item.originalTier)}">↶ Volver a ${esc(originalTier ? tierRowTitle(originalTier) : 'su tier original')}</button>`);
    if (!isSelector) {
      const addMode = (mode, label) => actions.push(`<button type="button" class="dock-action ${mode === 'hide' ? 'dock-action-danger' : ''}" data-action="dock-visibility" data-mode="${mode}" data-item="${esc(item.name)}">${label}</button>`);
      if (item.status !== 'show') addMode('show', 'Mostrar siempre');
      if (item.status !== 'hide') addMode('hide', 'Ocultar siempre');
      if (state.itemOverrides[item.name]) addMode('inherit', 'Heredar de nuevo');
    }
    const note = item.forcedMode !== 'inherit'
      ? `<p class="dock-note">Este objeto tiene un ajuste de <b>Restricciones</b> (${item.forcedMode === 'hide' ? 'ocultar' : 'mostrar'} siempre) y ese ajuste manda sobre el tier.</p>` : '';
    dock.dataset.baseStyle = chipVars(style);
    dock.dataset.baseMark = style.mark;
    dock.dataset.baseHide = style.isHide ? '1' : '0';
    dock.dataset.baseLabel = tierRowTitle(currentTier);
    dock.hidden = false;
    dock.innerHTML = `<div class="dock-preview" style="${chipVars(style)}"><span class="dock-beam"></span>${itemArt(item.name,list.key)}<div class="tier-chip dock-label ${style.isHide ? 'is-hide' : ''} ${isSelector ? 'is-selector' : ''}"><span class="chip-mark">${style.mark}</span><span class="chip-name">${esc(item.name)}</span></div><small class="dock-preview-caption">AHORA EN <b>${esc(tierRowTitle(currentTier).toUpperCase())}</b></small></div>
      <div class="dock-body">
        <div class="dock-title"><div><strong>${esc(item.name)}</strong><small>${esc(subtitle)}</small></div><button type="button" class="dock-close" data-action="tier-deselect" title="Cerrar (Esc)" aria-label="Cerrar panel">×</button></div>
        <div class="look-tabs"><button>Tier y visibilidad</button><button>Apariencia</button></div>
        <div class="look-editor" hidden></div>
        <div class="dock-controls"><div class="dock-facts"><span class="dock-fact vis-${item.status}">${statusLabels[item.status]}</span>${facts}${soundFact}${moved ? `<span class="dock-fact dock-fact-moved">↗ Movido desde ${esc(originalTier ? tierRowTitle(originalTier) : 'su tier original')}</span>` : ''}</div>
        <div class="dock-moves"><span class="dock-moves-label">MOVER A</span><div class="dock-tier-list">${buttons}</div></div>
        <div class="dock-actions">${actions.join('')}<span class="dock-hint">Pasa el ratón por un tier para ver cómo quedaría.</span></div>
        ${note}</div>
      </div>`;
    setupAppearance(dock,item,list,tiers,boardItems,assignments,currentTier,style);
  }

  function renderTierlists() {
    window.NonidosMarket.close();
    $('#multiToggle').disabled = true;
    const tabs = $('#tierCategoryTabs');
    const board = $('#tierBoard');
    $('#lootHint').hidden = true;
    if (!tabs || !board) return;
    $('#tierVisibility').hidden = true;
    const model = getFilterModel();
    if (!model) {
      selectedTierItem = null;
      tabs.innerHTML = '<div class="tier-empty-inline">Carga un filtro de NeverSink para construir las categorías.</div>';
      board.innerHTML = '<div class="tier-empty-state"><span>◆</span><strong>Primero carga NeverSink</strong><small>La clasificación S/A/B/C/D/E y los tiers especiales se leen del archivo original.</small></div>';
      $('#tierDock').hidden = true;
      $('#tierCategoryCount').textContent = '—';
      $('#tierItemCount').textContent = '—';
      $('#tierMoveCount').textContent = '0';
      $('#tierSourceTag').textContent = 'SIN FILTRO';
      $('#tierBoardTitle').textContent = 'Carga un filtro para empezar';
      $('#tierBoardDescription').textContent = 'Cada etiqueta imita cómo se ve el objeto en el suelo con los colores, tamaño, rayo y minimapa del tier.';
      return;
    }
    const lists = model.tierLists || [];
    const totalItems = lists.reduce((sum, list) => sum + list.items.length + (list.selectors?.length || 0), 0);
    const moveCount = Object.values(state.tierOverrides || {}).reduce((sum, group) => sum + Object.keys(group || {}).length, 0);
    $('#tierCategoryCount').textContent = lists.length.toLocaleString('es-ES');
    $('#tierItemCount').textContent = totalItems.toLocaleString('es-ES');
    $('#tierMoveCount').textContent = (moveCount+Object.keys(state.appearances||{}).length).toLocaleString('es-ES');
    $('#tierSourceTag').textContent = `${model.type || "FILTRO LOCAL"} · ${state.filterVersion || model.version || ''}`.trim();
    if (!lists.length) {
      tabs.innerHTML = '<div class="tier-empty-inline">Este filtro no contiene reglas $type/$tier interpretables. Puedes seguir utilizando la pantalla Restricciones.</div>';
      board.innerHTML = '<div class="tier-empty-state"><span>◆</span><strong>No se han detectado tierlists</strong><small>El filtro puede tener objetos y reglas, pero no etiquetas de tiers para construir filas.</small></div>';
      $('#tierDock').hidden = true;
      $('#tierBoardTitle').textContent = 'Sin tierlists en este archivo';
      $('#tierBoardDescription').textContent = `${model.rules.length} reglas analizadas · ${model.items.length} bases enumeradas`;
      return;
    }
    if (!lists.some(list => list.key === activeTierListKey)) activeTierListKey = lists[0].key;
    renderTierRail(lists);
    const list = lists.find(entry => entry.key === activeTierListKey) || lists[0];
    const query = ($('#tierSearch')?.value || '').trim().toLowerCase();
    const custom = state.customTiers?.[list.key] || [];
    const tiers = [...list.tiers, ...custom.map(entry => {
      const source = list.tiers.find(tier => tier.key === entry.styleSourceTier);
      return { ...source, ...entry, key: entry.id, custom: true, visual: source?.visual || {}, action: source?.action || 'Show', items: [] };
    })];
    const assignments = state.tierOverrides?.[list.key] || {};
    const modelItems = new Map(model.items.map(item => [item.name, item]));
    const visibility = window.NonidosEngine.visibilityIndex(model, state);
    const boardItems = [
      ...list.items.map(item => ({ ...item, key: item.name, kind: 'base' })),
      ...(list.selectors || []).map(item => ({ ...item, kind: 'selector' }))
    ].map(item => ({
      ...item,
      status: visibility(item),
      originalTier: item.tiers[0] || 'untiered',
      forcedMode: item.kind === 'selector' || !modelItems.has(item.name) ? 'inherit' : getItemMode(modelItems.get(item.name))
    }));
    const matches = boardItems.filter(item => !query ||
      [item.name, ...item.classes, ...item.rarities, ...(item.selectorLines || [])].join(' ').toLowerCase().includes(query));
    visibilityBar('tier', matches);
    const buckets = new Map(tiers.map(tier => [tier.key, []]));
    for (const item of matches) {
      const current = window.NonidosEngine.normalizeTierOverride(assignments[item.key]);
      buckets.get(buckets.has(current) ? current : item.originalTier).push(item);
    }
    const sections = {show: 'Activos', mixed: 'Condicionales', hide: 'Ocultos'};
    const rows = Object.entries(sections).map(([status, title]) => {
      if (visibilityFilters.tier !== 'all' && status !== visibilityFilters.tier) return '';
      const content = tiers.map(tier => {
        const all = buckets.get(tier.key);
        const items = all.filter(item => item.status === status);
        const normal = tier.action.toLowerCase();
        if (!items.length && (all.length || status !== normal || query || visibilityFilters.tier !== 'all')) return '';
        const isHide = status === 'hide';
        const visual = tierVisualFor(list, tier);
        const badge = tierBadgeText(tier);
        const limitKey = `${list.key}|${tier.key}`;
        const limit = tierRowLimits[limitKey] || 200;
        const visibleItems = items.slice(0, query ? Math.max(limit, 400) : limit);
        const summary = tierStyleSummary(visual, isHide).map(([icon, text]) => `<li><i>${icon}</i>${esc(text)}</li>`).join('');
        const deleteButton = tier.custom && (!all.length || all[0].status === status) ? `<button type="button" class="tier-delete-button" data-action="delete-custom-tier" data-list="${esc(list.key)}" data-tier="${esc(tier.key)}" title="Eliminar tier personalizado" aria-label="Eliminar tier personalizado">×</button>` : '';
        const genericNote = tier.genericRuleCount ? `<details class="tier-generic"><summary>ⓘ ${tier.genericRuleCount} regla(s) genérica(s) de NeverSink también afectan a este tier</summary><p>Cubren clases o grupos que el filtro no enumera objeto por objeto${tier.classNames?.length ? `: ${esc(tier.classNames.join(', '))}` : ''}.</p>${(tier.genericRuleDescriptors || []).slice(0, 3).map(line => `<code>${esc(line)}</code>`).join('')}</details>` : '';
        const empty = `<div class="tier-row-empty">${query ? 'Ningún objeto de este tier coincide con la búsqueda.' : isHide ? 'Los objetos que sueltes aquí quedarán ocultos en el suelo.' : `Suelta aquí un objeto para moverlo a ${esc(tierRowTitle(tier))}.`}</div>`;
        const more = items.length > visibleItems.length ? `<button type="button" class="tier-more-button" data-action="tier-more" data-list="${esc(list.key)}" data-tier="${esc(tier.key)}">Mostrando ${visibleItems.length} de ${items.length} · Mostrar 200 más</button>` : '';
        const classes = ['tier-row'];
        if (isHide) classes.push('tier-row-hide');
        if (tier.custom) classes.push('tier-row-custom');
        if (query && !items.length) classes.push('is-dim');
        return `<section class="${classes.join(' ')}" data-tier-drop="1" data-list="${esc(list.key)}" data-tier="${esc(tier.key)}" style="--tier-color:${tierColor(tier)}" aria-label="${esc(tierRowTitle(tier))}">
          <header class="tier-row-head">
            <span class="tier-badge ${badge.length > 2 ? 'tier-badge-wide' : ''}">${esc(badge)}</span>
            <div class="tier-row-title"><strong>${esc(tierRowTitle(tier))}</strong><small>${items.length.toLocaleString('es-ES')} objeto(s)</small></div>
            <div class="tier-row-flags"><span class="tier-flag ${isHide ? 'tier-flag-hide' : 'tier-flag-show'}">${statusLabels[status]}</span><span class="tier-flag tier-flag-source">${tier.custom ? 'PROPIO' : 'NEVERSINK'}</span>${deleteButton}</div>
            <ul class="tier-row-style">${summary}</ul>
          </header>
          <div class="tier-row-body">${visibleItems.length ? visibleItems.map(item => tierChipMarkup(item, list, tier)).join('') : empty}${more}${genericNote}</div>
        </section>`;
      }).join('');
      return content ? `<div class="visibility-heading vis-${status}">${title} · ${matches.filter(item => item.status === status).length}</div>${content}` : '';
    }).join('');
    const queryNote = !rows && query ? `<div class="tier-board-note">Ningún objeto de «${esc(query)}» con estos filtros.</div>` : rows ? '' : '<div class=tier-board-note>No hay entradas con este estado. Selecciona Todos para ver el resto.</div>';
    $('#tierBoardTitle').textContent = list.label;
    $('#tierBoardDescription').textContent = `${(list.items.length + (list.selectors?.length || 0)).toLocaleString('es-ES')} ${(list.items.length + (list.selectors?.length || 0)) === 1 ? 'entrada' : 'entradas'} · ${list.tiers.length} ${list.tiers.length === 1 ? 'tier original' : 'tiers originales'}${custom.length ? ` · ${custom.length} tiers tuyos` : ''}${list.genericRuleCount ? ` · ${list.genericRuleCount} ${list.genericRuleCount === 1 ? 'regla genérica' : 'reglas genéricas'}` : ''}${list.waypoint?.title ? ` · ${list.waypoint.title}` : ''}`;
    board.innerHTML = `${queryNote}${rows}`;
    const sourceSelect = $('#tierStyleSource');
    if (sourceSelect) sourceSelect.innerHTML = list.tiers.map(tier => `<option value="${esc(tier.key)}">${esc(tierDisplayLabel(tier))}</option>`).join('');
    renderTierDock(list, tiers, boardItems, assignments);
    batchContext = {list,tiers,items:boardItems};
    $('#multiToggle').disabled = false;
    $('#batchMove').replaceChildren(new Option('Mover a…',''),...tiers.map(t => new Option(tierDisplayLabel(t),t.key)));
    syncBatch();

    const chips = [...board.querySelectorAll('[data-tier-card]')];
    if (lastMovedTier && lastMovedTier.list === list.key) {
      const chip = chips.find(element => element.dataset.item === lastMovedTier.key);
      if (chip) {
        chip.classList.add('is-flash');
        if ($('#page-tiers')?.classList.contains('active')) {
          const rect = chip.getBoundingClientRect();
          if (rect.top < 80 || rect.bottom > window.innerHeight - 230) chip.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
    }
    lastMovedTier = null;
    if (refocusChip && selectedTierItem) {
      chips.find(element => element.dataset.item === selectedTierItem.key)?.focus({ preventScroll: true });
    }
    refocusChip = false;
  }

  let multiMode = false, anchor = null, batchContext, undoBatch;
  const marked = new Set();
  function resetBatch() {
    marked.clear();
    anchor = null;
    multiMode = false;
    $('#batchBar').hidden = true;
    $('#multiToggle').setAttribute('aria-pressed','false');
  }

  function syncBatch() {
    const cards = $$('#tierBoard [data-tier-card]');
    const visible = new Set(cards.map(card => card.dataset.item));
    for (const key of marked) if (!visible.has(key)) marked.delete(key);
    $('#multiToggle').setAttribute('aria-pressed',String(multiMode));
    $('#undoBatch').hidden = !undoBatch || undoBatch.id !== state.activities[0]?.id;
    const bar = $('#batchBar');
    bar.hidden = !multiMode;
    if (!multiMode) return;
    selectedTierItem = null;
    $('#tierDock').hidden = true;
    for (const card of cards) {
      const on = marked.has(card.dataset.item);
      card.classList.toggle('is-selected',on);
      card.setAttribute('aria-pressed',String(on));
    }
    const group = cards.some(card => marked.has(card.dataset.item) && card.classList.contains('is-selector'));
    $('#batchCount').textContent = marked.size + (marked.size === 1 ? ' seleccionado' : ' seleccionados');
    $('#batchHelp').textContent = group ? 'En grupos puedes cambiar el tier o la apariencia.' : 'Mayús para marcar un intervalo';
    $('#batchAppearance').disabled=!marked.size;
    $('#batchMove').disabled = !marked.size;
    for (const btn of $$('[data-batch]',bar)) btn.disabled = !marked.size || group;
  }

  function markCard(key,event) {
    if (!multiMode && selectedTierItem) {
      anchor = selectedTierItem.key;
      marked.add(anchor);
    }
    multiMode = true;
    const order = $$('#tierBoard [data-tier-card]').map(card => card.dataset.item);
    const start = order.indexOf(anchor), end = order.indexOf(key);
    if (event.shiftKey && start >= 0) {
      order.slice(Math.min(start,end), Math.max(start,end)+1).forEach(name => marked.add(name));
    } else {
      if (marked.has(key)) marked.delete(key);
      else marked.add(key);
      anchor = key;
    }
    syncBatch();
  }

  function applyBatch(action, dest) {
    const {list,items,tiers} = batchContext;
    const chosen = items.filter(item => marked.has(item.key));
    const target = tiers.find(tier => tier.key === dest);
    if (!chosen.length || (action === 'move' ? !target : chosen.some(item => item.kind === 'selector'))) return;
    requestEdit(() => {
      const before = JSON.stringify({itemOverrides:state.itemOverrides,tierOverrides:state.tierOverrides});
      for (const item of chosen) {
        const key = item.key;
        if (action === 'move') {
          const moves = state.tierOverrides[list.key] ||= {};
          if (dest === item.originalTier) delete moves[key];
          else moves[key] = dest;
        } else if (action === 'inherit') delete state.itemOverrides[key];
        else state.itemOverrides[key] = action;
      }
      if (!Object.keys(state.tierOverrides[list.key] || {}).length) delete state.tierOverrides[list.key];
      const label = action === 'move' ? 'Mover a ' + tierDisplayLabel(target) : modeLabel(action);
      const detail = list.label + ' · ' + label + ' · ' + chosen.length + ' entradas';
      const restricted = action === 'move' && chosen.some(item => item.forcedMode !== 'inherit');
      resetBatch();
      addActivity('tier','batch:' + list.key,detail);
      undoBatch = {before,id:state.activities[0].id};
      syncBatch();
      showToast(detail + (restricted ? '. Las restricciones siguen teniendo prioridad.' : ''));
    });
  }

  function bindBatch() {
    $('#multiToggle').onclick = () => {
      if (multiMode) { resetBatch(); renderTierlists(); return; }
      if (selectedTierItem) marked.add(anchor = selectedTierItem.key);
      multiMode = true;
      syncBatch();
    };
    $('#batchAppearance').onclick=()=>{
      const {list,items,tiers}=batchContext;
      selectedTierItem={list:list.key,key:[...marked][0]};
      renderTierDock(list,tiers,items,state.tierOverrides[list.key]||{});
      $('#tierDock').scrollIntoView({block:'nearest'});
    };
    $('#batchAll').onclick = () => {
      for (const card of $$('#tierBoard [data-tier-card]')) marked.add(card.dataset.item);
      syncBatch();
    };
    $('#batchClear').onclick = () => { marked.clear(); anchor = null; syncBatch(); };
    $('#batchExit').onclick = () => { resetBatch(); renderTierlists(); };
    $('#batchMove').onchange = e => {
      const dest = e.target.value;
      e.target.value = '';
      if (dest) applyBatch('move',dest);
    };
    for (const button of $$('[data-batch]')) button.onclick = () => applyBatch(button.dataset.batch);
    $('#undoBatch').onclick = () => {
      if (!editingRules || !undoBatch || undoBatch.id !== state.activities[0]?.id) return;
      Object.assign(state,JSON.parse(undoBatch.before));
      undoBatch = null;
      resetBatch();
      addActivity('tier','batch:undo','Deshizo el último cambio en bloque.');
    };
  }

  function toggleTierSelection(listKey, itemKey, fromKeyboard = false,event = {}) {
    if (multiMode || event.ctrlKey || event.metaKey || event.shiftKey) return markCard(itemKey,event);
    const same = selectedTierItem && selectedTierItem.list === listKey && selectedTierItem.key === itemKey;
    selectedTierItem = same ? null : { list: listKey, key: itemKey };
    refocusChip = fromKeyboard && !!selectedTierItem;
    renderTierlists();
  }

  function setItemTier(listKey, itemName, targetTierKey) {
    if (!editingRules) return requestEdit(() => setItemTier(listKey, itemName, targetTierKey));
    const model = getFilterModel();
    const list = model?.tierLists?.find(entry => entry.key === listKey);
    const item = list?.items?.find(entry => entry.name === itemName) || list?.selectors?.find(entry => entry.key === itemName);
    if (!list || !item) { showToast('No se pudo encontrar el objeto en la tierlist original.', true); return; }
    const originalTier = item.tiers[0] || 'untiered';
    const itemKey = item.key || item.name;
    const previousTier = state.tierOverrides?.[listKey]?.[itemKey] || originalTier;
    const targetTier = targetTierKey === originalTier ? '' : targetTierKey;
    if (previousTier === (targetTier || originalTier)) return;
    if (!state.tierOverrides[listKey]) state.tierOverrides[listKey] = {};
    if (targetTier) state.tierOverrides[listKey][itemKey] = targetTier;
    else delete state.tierOverrides[listKey][itemKey];
    if (!Object.keys(state.tierOverrides[listKey]).length) delete state.tierOverrides[listKey];
    lastMovedTier = { list: listKey, key: itemKey };
    const labelOf = key => {
      const tier = list.tiers.find(entry => entry.key === key) || (state.customTiers[listKey] || []).map(entry => ({ ...entry, key: entry.id, custom: true })).find(entry => entry.key === key);
      return tier ? tierDisplayLabel(tier) : 'Tier original';
    };
    addActivity('tier', `tier-item:${listKey}:${itemKey}`, `Movió ${item.name} en ${list.label}: ${labelOf(previousTier)} → ${labelOf(targetTier || originalTier)}.`, { tier: previousTier, label: labelOf(previousTier) }, { tier: targetTier || originalTier, label: labelOf(targetTier || originalTier) });
    showToast(`${item.name}: ${labelOf(targetTier || originalTier)}.`);
  }

  function createCustomTier() {
    if (!editingRules) return requestEdit(() => createCustomTier());
    const model = getFilterModel();
    const list = model?.tierLists?.find(entry => entry.key === activeTierListKey);
    if (!list) { showToast('Selecciona una categoría con tiers originales.', true); return; }
    const label = ($('#tierNewName').value || '').trim();
    const styleSourceTier = $('#tierStyleSource').value;
    if (!label) { showToast('Escribe un nombre para el tier.', true); $('#tierNewName').focus(); return; }
    const existing = [...list.tiers.map(tier => tier.label.toLowerCase()), ...(state.customTiers[list.key] || []).map(tier => tier.label.toLowerCase())];
    if (existing.includes(label.toLowerCase())) { showToast('Ya existe un tier con ese nombre en esta categoría.', true); return; }
    const entry = { id: `custom-${makeId()}`, label, styleSourceTier, createdAt: new Date().toISOString() };
    if (!state.customTiers[list.key]) state.customTiers[list.key] = [];
    state.customTiers[list.key].push(entry);
    addActivity('tier', `tier-custom:${list.key}:${entry.id}`, `Creó el tier personalizado «${label}» en ${list.label}, copiando el aspecto de ${styleSourceTier.toUpperCase()}.`, null, { tier: entry.id, label });
    $('#tierNewName').value = '';
    $('#tierCreatePanel').hidden = true;
    showToast(`Tier «${label}» creado.`);
  }

  function deleteCustomTier(listKey, tierKey) {
    if (!editingRules) return requestEdit(() => deleteCustomTier(listKey, tierKey));
    const tier = (state.customTiers[listKey] || []).find(entry => entry.id === tierKey);
    const list = getFilterModel()?.tierLists?.find(entry => entry.key === listKey);
    if (!tier || !list) return;
    openConfirm('Eliminar tier personalizado', `Se eliminará «${tier.label}». Los objetos que hayas movido a él volverán a su tier original de NeverSink.`, () => {
      delete state.tierSounds[listKey + ':' + tierKey];
      state.customTiers[listKey] = state.customTiers[listKey].filter(entry => entry.id !== tierKey);
      for (const [itemName, assignedTier] of Object.entries(state.tierOverrides[listKey] || {})) {
        if (assignedTier === tierKey) delete state.tierOverrides[listKey][itemName];
      }
      if (!state.customTiers[listKey].length) delete state.customTiers[listKey];
      if (state.tierOverrides[listKey] && !Object.keys(state.tierOverrides[listKey]).length) delete state.tierOverrides[listKey];
      addActivity('tier', `tier-custom:${listKey}:${tierKey}`, `Eliminó el tier personalizado «${tier.label}» de ${list.label}. Los objetos asignados volvieron a su tier original.`, { tier: tierKey, label: tier.label }, null);
      closeModal();
      showToast(`Tier «${tier.label}» eliminado.`);
    }, 'Eliminar tier');
  }

  function renderRestrictions() {
    const model = getFilterModel();
    const container = $('#restrictionList');
    if (!model) {
      container.innerHTML = '<div class="family-empty"><strong>Primero carga un filtro de NeverSink</strong><span>Ñonidos leerá todas sus reglas Show/Hide, familias, BaseType y selectores genéricos.</span></div>';
      $('#hiddenCountTag').textContent = 'SIN FILTRO';
      $('#restrictionFamilyCount').textContent = '—';
      $('#restrictionItemCount').textContent = '—';
      $('#restrictionGenericCount').textContent = '—';
      return;
    }
    const query = ($('#restrictionSearch')?.value || '').trim().toLowerCase();
    const parents = model.groups.filter(group => group.depth === 0);
    const html = [];
    for (const parent of parents) {
      const familyItems = model.items.filter(item => item.groupIds.includes(parent.id));
      const children = model.groups.filter(group => group.parentId === parent.id);
      const childIds = new Set(children.map(child => child.id));
      const parentOnlyItems = familyItems.filter(item => !item.groupIds.some(id => childIds.has(id)));
      const parentMatches = !query || [parent.title, ...(parent.classNames || [])].join(' ').toLowerCase().includes(query);
      const matchingParentItems = parentOnlyItems.filter(item => parentMatches || matchesRestrictionSearch(item, query));
      const matchingChildren = children.map(child => {
        const childItems = model.items.filter(item => item.groupIds.includes(child.id));
        const childMatches = !query || parentMatches || [child.title, ...(child.classNames || [])].join(' ').toLowerCase().includes(query);
        const itemResult = renderFamilyItems(child, childItems, query, childMatches);
        const raw = state.groupOverrides[child.id];
        const childMode = raw && typeof raw === 'object' ? raw.mode : (raw || 'inherit');
        const shouldShow = !query || childMatches || itemResult.count > 0 || (child.genericRuleCount && child.classNames.some(name => name.toLowerCase().includes(query)));
        if (!shouldShow) return '';
        return `<div class="subfamily-block"><div class="subfamily-control"><div><strong>${esc(child.title)}</strong><small>${childItems.length.toLocaleString('es-ES')} bases · ${child.ruleIndices.length} reglas${child.genericRuleCount ? ` · ${child.genericRuleCount} genéricas` : ''}</small></div>${renderModeOptions(childMode, true, `data-action="set-group-mode" data-group="${esc(child.id)}" data-title="${esc(child.title)}"`)}</div><details class="subfamily-items" ${query ? 'open' : ''}><summary>Ver ${itemResult.count.toLocaleString('es-ES')} objetos y reglas de esta subsección</summary><div class="filter-family-items">${itemResult.html}</div></details>${child.genericRuleCount ? `<div class="family-generic-note compact"><strong>${child.genericRuleCount} regla(s) genérica(s)</strong><span>También afecta a objetos no enumerados individualmente${child.classNames.length ? ` · clases: ${esc(child.classNames.join(', '))}` : ''}.</span>${renderGenericDescriptors(child)}</div>` : ''}</div>`;
      }).filter(Boolean).join('');
      if (query && !parentMatches && !matchingParentItems.length && !matchingChildren) continue;
      const childMarkup = matchingChildren;
      const rawFamily = state.groupOverrides[parent.id];
      const familyState = rawFamily && typeof rawFamily === 'object' ? rawFamily.mode : (rawFamily || 'inherit');
      const parentItemResult = renderFamilyItems(parent, parentOnlyItems, query, parentMatches);
      const familyHasContent = familyItems.length || parent.genericRuleCount || children.length;
      if (!familyHasContent) continue;
      const classes = parent.classNames.length ? `<div class="family-class-list">${parent.classNames.slice(0, 8).map(name => `<span>${esc(name)}</span>`).join('')}${parent.classNames.length > 8 ? `<span>+${parent.classNames.length - 8}</span>` : ''}</div>` : '';
      const parentItemsBlock = parentItemResult.count
        ? `<details class="family-items-details" ${query ? 'open' : ''}><summary>Ver ${parentItemResult.count.toLocaleString('es-ES')} objetos de esta familia</summary><div class="filter-family-items">${parentItemResult.html}</div></details>`
        : '';
      const parentGenericNote = parent.genericRuleCount ? `<div class="family-generic-note"><strong>${parent.genericRuleCount} regla(s) genérica(s) dentro de esta sección</strong><span>Además de los BaseType enumerados, NeverSink aplica reglas por clase o condiciones generales${parent.classNames.length ? ` a: ${esc(parent.classNames.join(', '))}` : ''}. Los ajustes de esta familia también incluyen esos objetos.</span>${renderGenericDescriptors(parent)}</div>` : '';
      html.push(`<section class="filter-family-card">
        <div class="filter-family-heading"><div class="filter-family-title"><span class="family-marker">▦</span><div><strong>${esc(parent.title)}</strong><small>${familyItems.length.toLocaleString('es-ES')} bases/objetos · ${parent.ruleIndices.length} reglas${parent.genericRuleCount ? ` · ${parent.genericRuleCount} genéricas` : ''}</small></div></div>${renderModeOptions(familyState, true, `data-action="set-group-mode" data-group="${esc(parent.id)}" data-title="${esc(parent.title)}"`)}</div>
        ${classes}
        ${childMarkup ? `<div class="subfamily-list">${childMarkup}</div>` : ''}
        ${parentItemsBlock}
        ${parentGenericNote}
      </section>`);
    }
    container.innerHTML = html.join('');
    $('#emptyRestrictionState').hidden = html.length > 0;
    $('#emptyRestrictionState').textContent = query ? 'No se encontraron familias, clases ni objetos con esa búsqueda.' : 'El filtro no contiene reglas interpretables.';
    $('#hiddenCountTag').textContent = `${getConfiguredOverrideCount()} AJUSTES`;
    $('#restrictionFamilyCount').textContent = parents.length.toLocaleString('es-ES');
    $('#restrictionItemCount').textContent = model.items.length.toLocaleString('es-ES');
    $('#restrictionGenericCount').textContent = model.genericRuleCount.toLocaleString('es-ES');
  }

  function iconForType(type) { return type==='appearance'?'Aa': type === 'hide' ? '◉' : type === 'filter' ? '◈' : type === 'tier' ? '◆' : '♫'; }
  function cssForType(type) { return type === 'hide' ? 'hide' : type === 'filter' ? 'filter' : type === 'library' ? 'library' : type === 'tier' ? 'tier' : ''; }

  function renderActivityItem(entry) {
    return `<div class="activity-item"><div class="activity-marker ${cssForType(entry.type)}">${iconForType(entry.type)}</div><div class="activity-body"><strong>${esc(entry.actor)}</strong><p>${esc(entry.detail)}</p></div><div class="activity-time">${esc(friendlyTime(entry.timestamp))}</div></div>`;
  }

  function renderDashboardActivity() {
    const entries = state.activities.slice(0, 4);
    $('#dashboardActivity').innerHTML = entries.length ? entries.map(renderActivityItem).join('') : '<div class="activity-empty">Todavía no hay cambios. La primera modificación aparecerá aquí.</div>';
  }

  function renderHistory() {
    const filter = $('#historyFilter')?.value || 'all';
    const entries = state.activities.filter(entry => filter === 'all' || entry.type === filter);
    $('#historyList').innerHTML = entries.map(entry => {
      const restoreButton = (entry.type === 'sound' || entry.type === 'hide' || (entry.type === 'tier' && entry.target.startsWith('tier-item:')))
        ? `<button class="history-restore" data-action="restore" data-id="${esc(entry.id)}">↶ Restaurar estado anterior</button>` : '';
      const visibilityValue = value => value === 'show' ? 'Mostrar siempre' : value === 'hide' ? 'Ocultar siempre' : 'Seguir NeverSink';
      const oldText = entry.type === 'tier' ? (entry.oldValue?.label || entry.oldValue?.tier || entry.oldValue || 'Tier original') : entry.type === 'sound' ? (entry.oldValue?.fileName || 'Sin sonido') : entry.type === 'hide' ? (entry.target.startsWith('item:') || entry.target.startsWith('group:') ? visibilityValue(entry.oldValue) : (entry.target === 'Restricción por tier' ? (entry.oldValue || 'Desactivada') : (entry.oldValue ? 'Oculto' : 'Visible'))) : '';
      const newText = entry.type === 'tier' ? (entry.newValue?.label || entry.newValue?.tier || entry.newValue || 'Tier original') : entry.type === 'sound' ? (entry.newValue?.fileName || 'Sin sonido') : entry.type === 'hide' ? (entry.target.startsWith('item:') || entry.target.startsWith('group:') ? visibilityValue(entry.newValue) : (entry.target === 'Restricción por tier' ? (entry.newValue || 'Desactivada') : (entry.newValue ? 'Oculto' : 'Visible'))) : '';
      const comparison = oldText || newText ? `<small>ANTES: ${esc(oldText)} &nbsp;·&nbsp; DESPUÉS: ${esc(newText)}</small>` : '';
      return `<div class="history-entry"><div class="history-icon ${cssForType(entry.type)}">${iconForType(entry.type)}</div><div class="history-content"><strong>${esc(entry.actor)} · ${esc(entry.target)}</strong><p>${esc(entry.detail)}</p>${comparison}${restoreButton}</div><div class="history-date">${esc(fullDate(entry.timestamp))}</div></div>`;
    }).join('');
    $('#emptyHistoryState').style.display = entries.length ? 'none' : 'flex';
    $('#historyTotal').textContent = state.activities.length;
    $('#historyUsers').textContent = new Set(state.activities.map(item => item.actor)).size;
    $('#historyLatest').textContent = state.activities.length ? friendlyTime(state.activities[0].timestamp) : '—';
  }

  function renderDownload() {
    const sounds = (plan.imported?.rows.length||0) + ownCount() + Object.keys(state.tierSounds).length;
    let included = null, error = '', warning='';
    if (state.filterText && $('#page-download').classList.contains('active')) {
      try {
        const preview = buildCustomizedFilter();
        const refs=zipRefs(preview);included=refs.paths.size;if(refs.missing.length)warning='Sin vincular: '+refs.missing.join(', ');
        if (!editingRules && preview.unsupported.length) error = 'Comprueba los audios de ' + preview.unsupported.join(', ') + '. No se pueden aplicar sin alterar la regla.';
      }
      catch (reason) { error = reason.message; }
    }
    const overrides = ruleSummary(state).length;
    $('#downloadBaseStatus').textContent = state.filterText ? (state.filterVersion ? `v${state.filterVersion}` : 'Cargado') : 'Pendiente';
    $('#downloadSoundStatus').textContent = included == null ? `${sounds} asignaciones` : `${included} archivos de audio en el ZIP`;
    $('#downloadHideStatus').textContent = `${overrides} ajustes`;
    $('#generateZipBtn').disabled = !state.filterText || !!error;
    $('#originalBtn').disabled = !state.filterText;
    $('#downloadFeedback').textContent = error || warning || (!state.filterText ? 'Carga primero un filtro.' : overrides ?
      'El ZIP incluye cambios manuales. Revisa la lista de cambios activos antes de exportar.' :
      Object.keys(state.appearances||{}).length ? 'Se aplicarán las apariencias personalizadas a las reglas visibles coincidentes.' : included ? 'Visibilidad comprobada. Solo cambian los sonidos seleccionados.' : 'El .filter del ZIP será idéntico al archivo base.');
  }

  function updateApp() {
    refreshGroup?.();
    state.playerName=currentActor();
    saveState();
    renderProjects();
    renderProtection();
    const catalogue = getCatalogue();
    plan = window.NonidosEngine.soundPlan(getFilterModel(),state);
    if(imported())markSource(plan,getFilterModel());
    showReport(getFilterModel());
    renderGroupSounds();
    const soundsCount = (plan.imported?.rows.filter(x=>x.meta).length||0) + ownCount() + Object.keys(state.tierSounds).length;
    const hiddenCount = ruleSummary(state).length;
    $('#playerName').value = state.playerName || 'Jugador 1';
    $('#playerAvatar').textContent = (state.playerName || 'J').trim().charAt(0).toUpperCase() || 'J';
    $('#strictnessSelect').value = state.strictness || '6';
    $('#filterFilename').textContent = state.filterFileName || 'Todavía no has cargado un filtro original.';
    $('#filterVersion').textContent = state.filterVersion ? `${state.filterSource || 'Versión detectada'} · ${state.filterVersion}` : 'Fuente oficial de GitHub';
    $('#filterStatusTag').textContent = state.filterText ? 'FILTRO CARGADO' : 'SIN CARGAR';
    $('#filterStatusTag').classList.toggle('tag-green', !!state.filterText);
    $('#statCurrencyCount').textContent = state.filterText ? catalogue.length.toLocaleString('es-ES') : '—';
    $('#statSoundCount').textContent = soundsCount;
    $('#statHiddenCount').textContent = hiddenCount;
    $('#statActivityCount').textContent = state.activities.length;
    $('#navSoundCount').textContent = soundsCount;
    $('#navHideCount').textContent = hiddenCount;
    $('#navHistoryCount').textContent = state.activities.length;
    $('#groupSoundSummary').textContent = `${soundsCount} asignados`;
    $('#groupHideSummary').textContent = `${hiddenCount} ajustes`;
    $('#groupHistorySummary').textContent = `${state.activities.length} cambios`;
    $('#localNotice').hidden = !!state.noticeDismissed;
    renderQuickLoot(catalogue);
    renderDashboardActivity();
    renderSoundTable();
    renderAudioLibrary();
    renderRestrictions();
    renderTierlists();
    renderHistory();
    renderDownload();
    simulator.refresh();
  }

  let loadId = 0;
  function resetViews() {
    solo = '';
    visibilityFilters.sound = visibilityFilters.tier = 'all';
    selectedTierItem = null;
    soundDisplayLimit = 120;
    $('#soundFamily').value = '';
  }

  function validateSource(text, level) {
    if (!text) throw new Error('No se encontró el filtro.');
    const model = window.NonidosEngine.parseFilterModel(text);
    if (!model.version || model.type !== STRICTNESS_TYPES[level] || !model.rules.length || !model.items.length) {
      throw new Error('El filtro recibido está incompleto o corresponde a otro nivel.');
    }
    return {text, model};
  }

  async function fetchSource(url, local) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), local ? 16000 : 8000);
    try {
      const response = await (local?cloud.edge:fetch)(url, {cache: 'no-store', signal: controller.signal});
      if (!response.ok) {
        throw new Error(response.headers.get('X-Nonidos-Error') || `HTTP ${response.status}`);
      }
      const text = await decodeFilter(response);
      const route = local ? response.headers.get('X-Nonidos-Source') || 'servidor' : 'directo';
      return {text, route};
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('tiempo agotado');
      if (error instanceof TypeError) throw new Error('conexión fallida');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function loadFilterFromGithub({newName,level = $('#strictnessSelect').value} = {}) {
    if(!newName&&imported()){
      if(!confirm('El archivo importado se guardará en Mis filtros. ¿Abrir NeverSink como un filtro nuevo?')){$('#strictnessSelect').value=state.strictness;return}
      newName='NeverSink '+level+' · '+new Date().toLocaleString('es-ES');
    }
    const id = ++loadId;

    const filename = STRICTNESS[level];
    if (!filename) return;
    const button = $('#loadGithubBtn');
    const status = $('#loadStatus');
    button.disabled = true;
    status.textContent = 'Consultando el repositorio oficial de NeverSink…';
    let stage = 'Descarga';
    try {
      // Restore the direct request used in 0.2. The local server can also
      // reach GitHub via the Contents API if the raw host is blocked.
      const routes = [{url: REPO + encodeURIComponent(filename), label: 'Navegador'}];
      if (location.protocol==='https:' || ['127.0.0.1', 'localhost'].includes(location.hostname)) {
        routes.push({url: '/api/neversink/' + level, label: 'Servidor', local: true});
      }
      let result;
      let source;
      const errors = [];
      for (const route of routes) {
        try {
          const response = await fetchSource(route.url, route.local);
          if (id !== loadId) return;
          stage = 'Lectura del filtro';
          result = validateSource(response.text, level);
          source = 'GitHub · ' + response.route;
          break;
        } catch (error) {
          if (id !== loadId) return;
          errors.push(`${route.label} (${stage}): ${error.message}`);
          if (routes.length > 1) status.textContent = 'Consultando GitHub mediante el servidor de Ñonidos…';
          stage = 'Descarga';
        }
      }
      if (!result) {
        $('#strictnessSelect').value = state.strictness;
        status.textContent = `Sin actualizar · ${errors.join(' · ')}. ${state.filterText ? 'Se conserva el filtro anterior.' : 'No se ha cargado ningún filtro.'}` +
          (routes.length === 1 ? ' Abre iniciar-nonidos.bat para habilitar la segunda vía.' : '');
        if (newName) $('#projectStatus').textContent = 'No se pudo descargar NeverSink. Tu filtro sigue intacto. Comprueba la conexión e inténtalo otra vez.';
        showToast('No se pudo actualizar. Revisa el detalle en Resumen.', true);
        return;
      }
      stage = 'Preparación de las vistas';
      const unchanged = result.text === state.filterText;
      const checked = new Date().toLocaleTimeString('es-ES');
      const {text, model} = result;
      if (newName) {
        await switchProject({
          projectId:makeId(), projectName:newName, strictness:level, filterText:text, filterFileName:filename,
          filterVersion:model.version,filterSource:source,appearances:{},sounds:{},tierSounds:{},customTiers:{},tierOverrides:{},
          itemOverrides:{},groupOverrides:{},hidden:[],hideTierFrom:'',
          activities:[{id:makeId(),type:'filter',target:'Filtro base',detail:'Creó un filtro desde '+filename,
            actor:currentActor(),timestamp:new Date().toISOString()}]
        });
        return;
      }
      const previous = state.filterFileName || 'Sin filtro';
      protectRules();
      resetViews();
      state.strictness = level;
      state.filterText = cachedFilterText = text;
      cachedFilterModel = model;
      state.filterFileName = filename;
      state.filterVersion = model.version;
      state.filterSource = source;
      stage = 'Presentación del filtro';
      addActivity('filter', 'Filtro base', `Cargó ${filename} (${source} · ${model.version} · ${model.items.length} bases).`, previous, filename);
      const message = unchanged ? 'Ya tienes la última versión publicada' : 'Filtro actualizado';
      status.textContent = `${message} · ${source} · ${checked} · NeverSink ${model.version} · ${model.type} · ${model.items.length} bases.`;
      showToast(`${message} · ${model.type}`);
    } catch (error) {
      if (id !== loadId) return;
      if (newName) throw error;
      $('#strictnessSelect').value = state.strictness;
      console.error(error);
      status.textContent = `Filtro descargado. Error en ${stage} · ${error.message}`;
      showToast('El filtro llegó, pero hubo un error al mostrarlo.', true);
    } finally {
      if (id === loadId) button.disabled = false;
    }
  }

  // Imported audio describes the source rules. Never turn it into overrides.
  const imported = () => state.filterText && ['Archivo local','Importado'].includes(state.filterSource);
  const levelOf = m => m.type.match(/^([0-6])(?:\b|_)/)?.[1];
  function sourceRefs(text) {
    const paths=[];
    for(const m of text.matchAll(/^[ \t]*CustomAlertSound(?:Optional)?\s+(?:"([^"\r\n]+)"|([^\s#]+))/gmi))
      for(const path of (m[1]||m[2]).split(';'))if(path.trim()&&!/^none$/i.test(path.trim()))paths.push(path.trim().replaceAll('\\','/'));
    return [...new Set(paths)];
  }
  function lookupAudio(path) {
    const key=s=>s.normalize('NFC').toLowerCase();
    const name=key(path.split('/').pop());
    const library=audioLibrary();
    const matches=library.filter(m=>key(m.fileName)===name);
    const exact=matches.filter(m=>m.fileName===path.split('/').pop());
    const found=exact.length===1?exact[0]:matches.length===1?matches[0]:null;
    return found?{...found,imported:true,path}:null;
  }
  function markSource(plan,model) {
    const byIndex=new Map(),refs=new Map(),rows=[],alternatives=new Map();
    for(const rule of model.rules){
      for(const path of sourceRefs(rule.ruleLines.join('\n'))){
        if(!refs.has(path))refs.set(path,lookupAudio(path));
        const meta=refs.get(path);
        rows.push({rule,path,meta});
        if(meta&&!byIndex.has(rule.index))byIndex.set(rule.index,{...meta,sourceLevel:NonidosEngine.sourceVolume(rule.visual)});
      }
    }
    const original=plan.forRule;
    plan.forRule=(name,i)=>original(name,i)||byIndex.get(i);
    plan.imported={refs,rows,byIndex,alternatives};
    for(const item of model.items){
      for(const i of item.ruleIndices){
        const r=model.rules[i];
        if(byIndex.has(i)&&r.action.toLowerCase()==='show'){
          const clip=byIndex.get(i);
          plan.effective[item.name]??=clip;
          if(!alternatives.has(item.name))alternatives.set(item.name,new Set());
          alternatives.get(item.name).add(clip.fileName);
        }
        if(!r.ruleLines.slice(1).some(l=>!/^(\s*)(Class|BaseType|Set\w+|Play\w+|CustomAlertSound\w*|MinimapIcon|Disable\w+|Enable\w+)\b/i.test(l)))break;
      }
    }
    for(const g of plan.groups.values()){
      const indices=g.tier.ruleIndices||[];
      const first=byIndex.get(indices[0]);
      if(first&&indices.every(i=>byIndex.get(i)?.path===first.path))g.sourceAudio=first;
    }
  }
  function zipRefs(result){
    const paths=new Map(result.audioFiles.map(m=>['sounds/'+m.zipName,m]));
    const missing=[];
    for(const path of sourceRefs(result.text)){
      if(paths.has(path))continue;
      if(path.split('/').some(s=>!s||s==='.'||s==='..'||/[<>:"|?*\x00-\x1f]/.test(s))||!/\.(mp3|wav|ogg)$/i.test(path)){
        missing.push(path);continue;
      }
      const meta=lookupAudio(path);
      if(meta)paths.set(path,meta);else missing.push(path);
    }
    return {paths,missing};
  }
  let reportSource,reportLibrary;
  function showReport(model){
    const panel=$('#sourceReport');
    panel.hidden=!imported();
    if(panel.hidden){reportSource=null;panel.replaceChildren();return}
    const {refs,rows}=plan.imported;
    const library=audioLibrary().map(m=>m.id).join('|');
    if(reportSource===model&&library===reportLibrary)return;
    reportSource=model;reportLibrary=library;
    const level=levelOf(model);
    const missing=[...refs].filter(([,m])=>!m).map(([p])=>p);
    const visibility=NonidosEngine.visibilityIndex(model);
    const explicit=model.rules.filter(r=>r.action.toLowerCase()==='hide'&&r.tier?.startsWith('fb_')).flatMap(r=>r.baseTypes);
    const hidden=model.items.filter(i=>visibility(i)==='hide').map(i=>i.name);
    const chips=names=>names.map(n=>`<span>${esc(n)}</span>`).join('');
    const section=(label,names)=>`<details><summary>${esc(label)} · ${names.length}</summary><div class="impNames">${chips(names)}</div></details>`;
    panel.innerHTML=`<div class="panel-kicker">ARCHIVO IMPORTADO · ${esc(model.type||'NIVEL SIN IDENTIFICAR')}</div>
      <h3>${esc(state.filterFileName)}</h3>
      <div class="impNumbers"><strong>${model.showRuleCount} reglas Show</strong><strong>${model.hideRuleCount} reglas Hide</strong><strong>${refs.size-missing.length}/${refs.size} audios encontrados</strong></div>
      <p>Estado del archivo al importarlo. Tus ediciones se ven en Sonidos y Tierlists. La comparación usa las bases con nombre exacto. Las reglas generales y las condiciones pueden cambiar el resultado en el juego.</p>
      ${missing.length?`<p class="impWarn">Faltan archivos o hay nombres duplicados. Revisa la biblioteca antes de exportar.</p>${section('Sin vincular',missing)}`:''}
      ${explicit.length?section('Ocultaciones en reglas sin tier',explicit):''}
      <div id="impDiff" role="status"></div>
      <div class="project-buttons"><button class="button button-outline" id="impRetry">Comparar con NeverSink</button><button class="button button-quiet" id="impChoose">Elegir original .filter</button><input id="impBase" type="file" accept=".filter" hidden></div>
      ${section('Ocultos en el archivo',hidden)}
      <details><summary>Reglas de ocultación · ${model.hideRuleCount}</summary><div class="impScroll">${model.rules.filter(r=>r.action.toLowerCase()==='hide').map(r=>`<div><b>Línea ${r.start+1}</b> ${esc(r.ruleLines.slice(1).filter(l=>!/^\s*(Set|Play|Disable|Enable|Minimap|Custom)/i.test(l)).join(' · ')||'Sin condiciones')}</div>`).join('')}</div></details>
      <details><summary>Asignaciones de audio · ${new Set(rows.map(r=>r.rule.index)).size} reglas</summary>
      <div class="impScroll">${rows.map(({rule:r,path,meta})=>`<div>${meta?`<button class="icon-button" data-sourceindex="${r.index}" data-sourceplay="${esc(meta.id)}" aria-label="Escuchar ${esc(path)}">▶</button>`:'⚠'} <b>${esc(path)}</b> · ${esc(r.typeTags.join(' / ')||'Excepción')} ${esc(r.tier||'')} · línea ${r.start+1}<p>${esc(r.ruleLines.slice(1).filter(l=>!/^\s*(Set|Play|Disable|Enable|Minimap|Custom)/i.test(l)).join(' · '))}</p></div>`).join('')}</div></details>`;
    panel.onclick=e=>{const b=e.target.closest('[data-sourceplay]');if(b)playLibraryAudio(b.dataset.sourceplay,null,null,{...mixMeta(b.dataset.sourceplay),sourceLevel:NonidosEngine.sourceVolume(model.rules[+b.dataset.sourceindex]?.visual)},true)};
    const output=$('#impDiff');
    let seq=0;
    async function compare(file){
      const token=++seq;
      output.textContent='Comparando con el original…';
      try{
        if(!file&&!level)throw Error('Nivel desconocido. Elige el archivo original para comparar.');
        let base;
        if(file)base=NonidosEngine.parseFilterModel(await decodeFilter(file));
        else{
          let res;
          try{res=await fetchSource(REPO+encodeURIComponent(STRICTNESS[level]),false)}
          catch{res=await fetchSource('/api/neversink/'+level,true)}
          base=validateSource(res.text,level).model;
        }
        if(token!==seq)return;
        if(!base.rules.length||!base.items.length)throw Error('El original no contiene bases comparables.');
        if(level&&levelOf(base)&&levelOf(base)!==level)throw Error('Selecciona el mismo nivel de exigencia.');
        const baseline=NonidosEngine.visibilityIndex(base);
        const was=new Map(base.items.map(i=>[i.name,baseline(i)]));
        const changes=(from,to)=>model.items.filter(i=>was.get(i.name)===from&&visibility(i)===to).map(i=>i.name);
        const same=model.version&&model.version===base.version&&level&&level===levelOf(base);
        output.innerHTML=`<p class="${same?'':'impWarn'}">${esc(file?.name||'NeverSink actual')} · ${esc(base.version||'sin versión')} frente a ${esc(model.version||'sin versión')}${same?'':' · Referencia aproximada. Las diferencias pueden deberse a la versión o al nivel.'}</p>`+
          section('Antes visibles, ahora ocultos',changes('show','hide'))+
          section('Antes condicionales, ahora ocultos',changes('mixed','hide'))+
          section('Antes ocultos, ahora visibles',changes('hide','show'))+
          section('Ocultos sin referencia exacta',hidden.filter(n=>!was.has(n)));
      }catch(e){if(token===seq)output.textContent='Sin comparación. '+e.message}
    }
    $('#impRetry').onclick=()=>compare();
    $('#impChoose').onclick=()=>$('#impBase').click();
    $('#impBase').onchange=e=>{const f=e.target.files[0];if(f)compare(f);e.target.value=''};
    compare();
  }
  function emptyProject(name){
    return {projectId:makeId(),projectName:name,filterText:'',filterVersion:'',filterFileName:'',filterSource:'',strictness:'6',
      sounds:{},tierSounds:{},customTiers:{},appearances:{},tierOverrides:{},itemOverrides:{},groupOverrides:{},hidden:[],hideTierFrom:'',activities:[]};
  }
  function deleteProject(id){
    const active=id===state.projectId;
    const title=active?state.projectName:projectRows.find(p=>p.id===id)?.name;
    if(!title||!confirm('¿Borrar «'+title+'» de este navegador? Se perderán sus cambios locales. Los filtros del grupo y la biblioteca seguirán intactos.'))return;
    projectTask(async()=>{
      await projectStore((docs,rows)=>{docs.delete(id);rows.delete(id)});
      if(active){
        Object.assign(state,pick(emptyProject('Mi filtro 1'),projectKeys));
        ++loadId;protectRules();resetViews();$('#loadStatus').textContent='Importa un filtro o crea uno nuevo.';
        updateApp();
      }
      $('#projectStatus').textContent='Filtro local eliminado.';
    });
  }


  async function loadFilterFile(file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.filter')) throw Error('Selecciona un archivo con extensión .filter.');
    const id = ++loadId;
    $('#loadGithubBtn').disabled = false;
    try {
      const text = await decodeFilter(file);
      if (id !== loadId) return;
      const model = window.NonidosEngine.parseFilterModel(text);
      if (!model.rules.length || !model.groups.length) throw new Error('No se han detectado bloques Show/Hide válidos en el archivo.');
      const base=file.name.replace(/\.filter$/i,'').trim().slice(0,50)||'Importado';
      const names=new Set([state.projectName,...projectRows.map(r=>r.name)]);
      let name=base,n=2;
      while(names.has(name))name=base+' ('+(n++)+')';
      const doc={...emptyProject(name),filterSource:'Importado',filterFileName:file.name,filterText:text,
        filterVersion:model.version||'versión local',strictness:levelOf(model)||state.strictness,
        activities:[{id:makeId(),type:'filter',target:'Filtro base',detail:'Importó '+file.name,actor:currentActor(),timestamp:new Date().toISOString()}]};
      await switchProject(doc);
      $('#loadStatus').textContent='Importado · '+model.items.length+' bases · '+model.rules.length+' reglas.';
      $('#sourceReport').scrollIntoView({block:'nearest'});
    } catch (error) {
      $('#projectStatus').textContent='Importación cancelada. '+error.message;showToast(error.message || 'No se pudo leer el filtro.', true);
    }
  }

  // Load the existing GIF only after a successful download request.
  let dismissDrop;
  function showZipDrop(){
    dismissDrop?.();
    const modal=document.createElement('dialog');
    modal.className='zip-drop';
    modal.setAttribute('aria-label','Ha caído el ZIP');
    modal.innerHTML='<img alt="Gragas cayendo del cielo" width="281" height="498"><div><small>✦ &nbsp; DROP LEGENDARIO &nbsp; ✦</small><strong>Ha caído el ZIP.</strong></div><button type="button" aria-label="Cerrar" autofocus>×</button>';
    const img=modal.querySelector('img');
    let timer=setTimeout(clear,8000);
    function clear(){
      clearTimeout(timer);
      img.onload=img.onerror=null;
      if(modal.open)modal.close();
      modal.remove();
      if(dismissDrop===clear)dismissDrop=null;
    }
    dismissDrop=clear;
    modal.onclick=clear;
    modal.oncancel=clear;
    img.onerror=clear;
    img.onload=()=>{
      clearTimeout(timer);
      if(!modal.isConnected||document.hidden){clear();return}
      modal.showModal();
      timer=setTimeout(clear,2600);
    };
    document.body.append(modal);
    img.src='assets/drop.gif';
  }

  async function generateZip() {
    try {
      const generated = buildCustomizedFilter();
      if (generated.unsupported.length && (!editingRules || !ruleSummary(state).length)) throw new Error('No se pudo aplicar audio sin cambiar las condiciones de estas bases: ' + generated.unsupported.join(', '));
      const inputName = ($('#downloadName').value || 'Ñonidos - Grupo PoE2').trim();
      const baseName = safeFileName(inputName).replace(/\.filter$/i, '') || 'Nonidos-Grupo-PoE2';
      const entries = [
        { name: `${baseName}.filter`, data: new TextEncoder().encode(generated.text) },
        { name: 'README-INSTALACION.txt', data: new TextEncoder().encode(makeInstallReadme(baseName)) }
      ];
      const missingSounds = [];
      const {paths,missing}=zipRefs(generated);
      if(missing.length&&!confirm('No se incluirán estos audios: '+missing.join(', ')+'. Se conservan las referencias originales. ¿Descargar igualmente?'))return;
      for (const [path,meta] of paths) {
        const stored = await getAudio(meta.id);
        if (!stored?.blob) { missingSounds.push(meta.fileName); continue; }
        entries.push({ name: path, data: await Mix13.output(stored.blob,meta.fileName,state.mix) });
      }
      if (missingSounds.length) throw new Error(`Faltan archivos de audio guardados: ${missingSounds.join(', ')}. Vuelve a asignarlos antes de exportar.`);
      if (generated.unsupported.length) showToast(`Aviso: ${generated.unsupported.length} sonidos no coinciden con reglas visibles del filtro y no se aplicarán.`, true);
      const blob = await window.NonidosZip.createZip(entries);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `${baseName}.zip`; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      $('#downloadFeedback').textContent = `ZIP generado: ${entries.length} archivos · ${paths.size} audios · ${generated.matchedSounds.length} entradas personalizadas · ${generated.hiddenCount} ocultaciones · ${generated.shownCount} recuperaciones.`;
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches && typeof HTMLDialogElement!=='undefined') showZipDrop();
      else showToast(`ZIP generado correctamente (${entries.length} archivos, ${generated.ruleOverrideCount} reglas de excepción).`);
    } catch (error) {
      console.error(error);
      $('#downloadFeedback').textContent = error.message;
      showToast(error.message || 'No se pudo generar el ZIP.', true);
    }
  }

  function makeInstallReadme(filterName) {
    return `ÑONIDOS - INSTALACION DEL FILTRO\n\n` +
      `1. Cierra Path of Exile 2 antes de sustituir archivos.\n` +
      `2. Extrae el contenido de este ZIP en:\n` +
      `%USERPROFILE%\\Documents\\My Games\\Path of Exile 2\\\n\n` +
      `3. Mantén juntos el archivo ${filterName}.filter y todos los audios, conservando las subcarpetas del ZIP.\n` +
      `4. Abre Path of Exile 2 y ve a Opciones > Interfaz > Filtro de objetos.\n` +
      `5. Selecciona ${filterName}.filter.\n\n` +
      `Este archivo fue generado por Ñonidos a partir de tu filtro base.\n` +
      `El comportamiento del archivo original se conserva si no configuras excepciones.\n` +
      `Cambios manuales de tier o visibilidad: ${ruleSummary(state).length}.\n` +
      `En PC, mantén los nombres y rutas de los audios tal como aparecen en el filtro.\n`;
  }

  function exportHistory() {
    const data = {
      exportedAt: new Date().toISOString(),
      project: 'Ñonidos — Filtro de grupo PoE2',
      mode: 'local-prototype',
      activities: state.activities
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'nonidos-historial.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast('Historial exportado.');
  }

  function restoreActivity(id) {
    const entry = state.activities.find(item => item.id === id);
    if (!entry) return;
    if (entry.type === 'sound') {
      if (entry.target.startsWith(groupPrefix)) {
        changeGroup(entry.target.slice(groupPrefix.length),entry.oldValue);
        return;
      }
      const current = state.sounds[entry.target] ? { ...state.sounds[entry.target] } : null;
      if (entry.oldValue) state.sounds[entry.target] = { ...entry.oldValue };
      else delete state.sounds[entry.target];
      addActivity('sound', entry.target, `Restauró el estado anterior del sonido de ${entry.target}.`, current, entry.oldValue || null);
      showToast(`Estado anterior restaurado para ${entry.target}.`);
    } else if (entry.type === 'hide' && entry.target.startsWith('item:')) {
      const name = entry.target.slice(5);
      const current = state.itemOverrides[name] || 'inherit';
      if (entry.oldValue === 'inherit') delete state.itemOverrides[name];
      else state.itemOverrides[name] = entry.oldValue;
      addActivity('hide', entry.target, `Restauró la visibilidad anterior de ${name}.`, current, entry.oldValue || 'inherit');
      showToast(`Visibilidad anterior restaurada para ${name}.`);
    } else if (entry.type === 'hide' && entry.target.startsWith('group:')) {
      const idValue = entry.target.slice(6);
      const currentRaw = state.groupOverrides[idValue];
      const current = currentRaw && typeof currentRaw === 'object' ? currentRaw.mode : (currentRaw || 'inherit');
      if (entry.oldValue === 'inherit') delete state.groupOverrides[idValue];
      else state.groupOverrides[idValue] = { mode: entry.oldValue, updatedAt: new Date().toISOString() };
      addActivity('hide', entry.target, 'Restauró la visibilidad anterior de la familia.', current, entry.oldValue || 'inherit');
      showToast('Visibilidad anterior de la familia restaurada.');
    } else if (entry.type === 'tier' && entry.target.startsWith('tier-item:')) {
      const [, listKey, ...nameParts] = entry.target.split(':');
      const itemName = nameParts.join(':');
      if (!state.tierOverrides[listKey]) state.tierOverrides[listKey] = {};
      const current = state.tierOverrides[listKey][itemName] || '';
      const targetList = getFilterModel()?.tierLists?.find(list => list.key === listKey);
      const original = targetList?.items?.find(item => item.name === itemName)?.tiers?.[0]
        || targetList?.selectors?.find(item => item.key === itemName)?.tiers?.[0] || '';
      const oldTier = entry.oldValue?.tier || entry.oldValue || '';
      if (!oldTier || oldTier === original) delete state.tierOverrides[listKey][itemName];
      else state.tierOverrides[listKey][itemName] = oldTier;
      addActivity('tier', entry.target, `Restauró el tier anterior de ${itemName}.`, { tier: current || original, label: current || original }, { tier: oldTier || original, label: entry.oldValue?.label || oldTier || original });
      showToast(`Tier anterior restaurado para ${itemName}.`);
    } else if (entry.type === 'hide' && entry.target === 'Restricción por tier') {
      const current = state.hideTierFrom || '';
      state.hideTierFrom = entry.oldValue || '';
      addActivity('hide', entry.target, 'Restauró la restricción automática por tier.', current, state.hideTierFrom);
      showToast('Restricción por tier restaurada.');
    }
  }

  function openSoundAssignmentModal(file) {
    if (!file) return;
    const items = soundEntries();
    if (!items.length) return showToast('Carga un filtro con objetos antes de asignar audio.', true);
    if (file.size > 25*1024*1024 || (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|flac)$/i.test(file.name)))
      return showToast('Elige un audio compatible de hasta 25 MB.',true);
    stopPreview();
    const project = state.projectId;
    const model = getFilterModel();
    const visibility = window.NonidosEngine.visibilityIndex(model,state);
    const groups = [...plan.groups.values()].filter(g=>g.members.length);
    const memberships = new Map(items.map(item=>[item.name,[]]));
    for (const g of groups) {
      for (const item of g.members) if (!item.key) memberships.get(item.name)?.push(g);
    }
    const rows = items.map(item=>({
      name:item.name, status:item.status, tags:memberships.get(item.name).map(g=>[g.list.label,tierDisplayLabel(g.tier)])
    }));
    for (const [i,row] of rows.entries()) {
      if (!row.tags.length) row.tags.push([items[i].family || 'Otros','Sin tier']);
    }
    const tiers = groups.map(group=>{
      const active = group.members.filter(m=>visibility(m)==='show').length;
      const hidden = group.members.every(m=>visibility(m)==='hide');
      return {group,name:groupTitle(group),status:active?'show':hidden?'hide':'mixed',
        tags:[[group.list.label,tierDisplayLabel(group.tier)]],active};
    });
    const dialog = document.createElement('dialog');
    dialog.id='soundPicker';
    dialog.setAttribute('aria-labelledby','spTitle');
    dialog.innerHTML=`
      <header><button id="spX" aria-label="Cerrar">×</button><h2 id="spTitle">Asignar sonido</h2>
      <div class="spTrack"><button id="spPlay" aria-label="Escuchar">▶</button><strong>${esc(file.name)}</strong><small id="spTime"></small></div>
      <nav><button id="spItems">Objetos</button><button id="spGroups">Grupos y tiers</button></nav></header>
      <section>
        <input id="spQuery" type="search" aria-label="Buscar" autofocus>
        <div class="spFilters"><select id="spFamily" aria-label="Familia"></select><select id="spTier" aria-label="Tier"></select>
        <label><input id="spActive" type="checkbox" checked> Solo activos</label></div>
        <div id="spGrid"></div>
        <div id="spPages"><button id="spPrev" aria-label="Página anterior">‹</button><span id="spPage" aria-live="polite"></span><button id="spNext" aria-label="Página siguiente">›</button></div>
      </section>
      <footer><button id="spCount" aria-pressed="false"></button><button id="spCancel">Cancelar</button><button id="spApply">Asignar</button></footer>`;
    document.body.append(dialog);
    const volumeBox=document.createElement('div');
    dialog.querySelector('.spTrack').after(volumeBox);
    webSound.mount(volumeBox);
    const el = key=>dialog.querySelector('#sp'+key);
    const chosen=new Set();
    function pickerVolume(){
      const row=chosen.size===1?[...chosen][0]:null;
      const name=row&&!row.group?row.name:null;
      return NonidosEngine.alertVolume(state.mix,name,row?.group?.key||(name?previewTier(name):null),300);
    }
    const audio = webSound.audio(URL.createObjectURL(file),pickerVolume);
    if(Mix13.enabled(state.mix,file.name)){
      el('Play').disabled=true;
      Mix13.output(file,file.name,state.mix).then(blob=>{
        if(!dialog.isConnected)return;
        URL.revokeObjectURL(audio.src);audio.src=URL.createObjectURL(blob);
        el('Play').disabled=false;
      }).catch(e=>showToast(e.message,true));
    }
    audio.onloadedmetadata=()=>{if(Number.isFinite(audio.duration)) el('Time').textContent=audio.duration.toFixed(1)+' s';};
    function player(playing) {
      el('Play').textContent=playing?'■':'▶';
      el('Play').setAttribute('aria-label',playing?'Detener':'Escuchar');
    }
    el('Play').onclick=()=>{
      if (!audio.paused) {audio.pause();audio.currentTime=0;player(false);}
      else audio.play().then(()=>player(true)).catch(()=>el('Time').textContent='Audio no disponible');
    };
    audio.onended=()=>player(false);
    dialog.onclose=()=>{audio.pause();URL.revokeObjectURL(audio.src);dialog.remove();};
    el('Cancel').onclick=el('X').onclick=()=>dialog.close();
    const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const compact=matchMedia('(max-width: 600px)');
    let groupMode=false, page=0, review=false, busy=false;
    const source=()=>groupMode?tiers:rows;
    function options(key,label,values) {
      el(key).replaceChildren(new Option(label,''),...[...new Set(values)].sort((a,b)=>a.localeCompare(b,'es',{numeric:true})).map(v=>new Option(v,v)));
    }
    function resetTiers() {
      const family=el('Family').value;
      options('Tier','Todos los tiers',source().flatMap(r=>r.tags.filter(([f])=>!family||family===f).map(t=>t[1])));
    }
    function mode(groupsOnly) {
      if (chosen.size && groupsOnly!==groupMode && !confirm('Al cambiar de pestaña se borrará la selección pendiente. ¿Continuar?')) return;
      if (groupsOnly!==groupMode) chosen.clear();
      groupMode=groupsOnly;
      el('Items').setAttribute('aria-pressed',!groupMode);
      el('Groups').setAttribute('aria-pressed',groupMode);
      el('Query').placeholder=groupMode?'Buscar grupo o tier…':'Buscar objeto…';
      el('Query').value='';
      options('Family','Todas las familias',source().flatMap(r=>r.tags.map(t=>t[0])));
      resetTiers();
      resetPage();
    }
    function resetPage(){review=false;page=0;draw();}
    function draw() {
      const family=el('Family').value,tier=el('Tier').value,q=normalize(el('Query').value.trim());
      el('Query').hidden=review;
      el('Family').parentElement.style.display=review?'none':'';
      const matches=review?[...chosen]:source().filter(row=>
        (!el('Active').checked||row.status==='show') && normalize(row.name).includes(q) &&
        row.tags.some(([f,t])=>(!family||family===f)&&(!tier||tier===t)));
      const size=compact.matches?4:8, pages=Math.max(1,Math.ceil(matches.length/size));
      page=Math.min(page,pages-1);
      const grid=el('Grid');
      grid.replaceChildren();
      grid.style.display=matches.length?'grid':'block';
      if (!matches.length) grid.textContent='Sin resultados. Prueba otra búsqueda o desmarca «Solo activos».';
      for (const row of matches.slice(page*size,(page+1)*size)) {
        const card=document.createElement('button');
        const gem = row.name.match(/^(Uncut (?:Skill|Support|Spirit) Gem) \(Level \d+\)$/);
        const id=!groupMode && window.NonidosIcons?.[gem?.[1] || row.name];
        const description=groupMode?row.active+' activos de '+row.group.members.length:
          statusLabels[row.status]+' · '+row.tags[0].join(' · ');
        card.title=row.name+' · '+description;
        card.className='spCard '+row.status;
        card.setAttribute('aria-pressed',chosen.has(row));
        if (typeof id==='string' && /^[a-f0-9]{14}$/.test(id)) {
          const image=new Image();
          image.alt='';
          image.dataset.gameIcon=id;
          image.onerror=()=>image.remove();
          card.append(image);
        }
        const label=document.createElement('strong');
        label.textContent=row.name;
        card.append(label);
        if (groupMode||row.status!=='show') {
          const note=document.createElement('small');
          note.textContent=groupMode?description:statusLabels[row.status];
          card.append(note);
        }
        card.onclick=()=>{
          if (chosen.has(row)) chosen.delete(row); else chosen.add(row);
          if (!chosen.size) review=false;
          if (review || el('Count').getAttribute('aria-pressed')==='true') draw();
          else {card.setAttribute('aria-pressed',chosen.has(row));count();}
        };
        grid.append(card);
      }
      el('Prev').disabled=!page;
      el('Next').disabled=page>=pages-1;
      el('Page').textContent=`${page+1} / ${pages} · ${matches.length} resultados`;
      count();
    }
    function count(){
      audio.refreshLevel();
      el('Play').title=(chosen.size===1?'Selección':'General')+' · '+pickerVolume()+'/300';
      const n=chosen.size;
      el('Count').disabled=!n;
      el('Count').setAttribute('aria-pressed',review);
      el('Count').textContent=review?'Volver a resultados ('+n+')':n+' seleccionado'+(n===1?'':'s');
      el('Apply').disabled=!n;
      el('Apply').textContent=n?`Asignar a ${n} ${groupMode?'grupo':'objeto'}${n===1?'':'s'}`:'Asignar';
    }
    el('Count').onclick=()=>{review=!review;page=0;draw();};
    el('Items').onclick=()=>mode(false);
    el('Groups').onclick=()=>mode(true);
    el('Family').onchange=()=>{resetTiers();resetPage();};
    el('Query').oninput=el('Tier').onchange=el('Active').onchange=resetPage;
    el('Prev').onclick=()=>{page--;draw();};
    el('Next').onclick=()=>{page++;draw();};
    dialog.oncancel=e=>{if(busy)e.preventDefault();};
    el('Apply').onclick=async()=>{
      if (busy||!chosen.size) return;
      busy=true;
      dialog.inert=true;
      const id=makeId();
      try {
        await storeAudio(id,file);
        if (state.projectId!==project || model!==getFilterModel()) throw Error('Ha cambiado el filtro. Abre de nuevo la asignación.');
        const meta={id,fileName:file.name,size:file.size,assignedAt:new Date().toISOString(),zipName:makeSoundZipName('audio-'+id,file.name)};
        const next={...state,sounds:{...state.sounds},tierSounds:{...state.tierSounds},activities:[...state.activities]};
        for (const row of chosen) {
          const map=groupMode?next.tierSounds:next.sounds;
          const key=groupMode?row.group.key:row.name;
          const value=groupMode?{...meta,label:row.name}:meta;
          next.activities.unshift({id:makeId(),type:'sound',target:groupMode?groupPrefix+key:key,
            detail:`Asignó ${file.name} a ${row.name}.`,oldValue:map[key]||null,newValue:value,actor:currentActor(),timestamp:meta.assignedAt});
          map[key]=value;
        }
        next.activities=next.activities.slice(0,250);
        localStorage.setItem(STORAGE_KEY,JSON.stringify(next));
        Object.assign(state,next);
      } catch(error) {
        busy=false;dialog.inert=false;
        deleteAudio(id).catch(()=>{});
        el('Time').textContent='Error al guardar. '+error.message;
        return;
      }
      dialog.close();
      updateApp();
      showToast(`Audio asignado · ${chosen.size} ${groupMode?'grupo':'objeto'}${chosen.size===1?'':'s'}`);
    };
    mode(false);
    dialog.showModal();
  }


  function openConfirm(title, message, action, confirmText = 'Confirmar') {
    $('#modalSymbol').textContent = '↺';
    $('#modalTitle').textContent = title;
    $('#modalMessage').textContent = message;
    $('#modalConfirm').textContent = confirmText;
    pendingAction = action;
    $('#modalBackdrop').hidden = false;
  }

  function closeModal() {
    $('#modalBackdrop').hidden = true;
    pendingAction = null;
    $('#modalConfirm').textContent = 'Confirmar';
  }

  async function playSound(itemName) {
    const meta=plan.effective[itemName];
    if(meta)return playLibraryAudio(meta.id,itemName,previewTier(itemName,meta),meta);
  }

  function bindEvents() {
    bindBatch();
    $$('.nav-item').forEach(button => button.addEventListener('click', () => navigate(button.dataset.page)));
    $$('[data-goto]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.goto)));
    $('#openHistoryBtn').addEventListener('click', () => navigate('history'));
    $('#dashboardDownload').addEventListener('click', () => navigate('download'));
    bindGroupSounds();
    setTierView(state.tierView);
    const hint = $('#lootHint');
    const board = $('#tierBoard');
    function previewItem(event) {
      if (event.target.closest('button')) { hint.hidden = true; return; }
      const chip = event.target.closest('[data-tier-card]');
      if (!chip || board.dataset.view === 'labels') return;
      const rect = chip.getBoundingClientRect();
      hint.style.cssText = chip.style.cssText;
      hint.textContent = chip.querySelector('.chip-name').textContent;
      hint.hidden = false;
      const x = Math.min(innerWidth - hint.offsetWidth - 8, rect.left + (rect.width - hint.offsetWidth) / 2);
      hint.style.left = Math.max(8, x) + 'px';
      hint.style.top = (rect.top > hint.offsetHeight + 16 ? rect.top - hint.offsetHeight - 8 : rect.bottom + 8) + 'px';
    }
    for (const type of ['mouseover','focusin']) board.addEventListener(type, previewItem);
    for (const type of ['mouseout','focusout','dragstart','pointerdown']) board.addEventListener(type, () => { hint.hidden = true; });
    window.addEventListener('scroll', () => { hint.hidden = true; }, true);
    $('#tierViews').addEventListener('click', event => {
      const button = event.target.closest('[data-view]');
      if (button) { setTierView(button.dataset.view); saveState(); }
    });
    $('#quickLoot').addEventListener('click', event => {
      const coin = event.target.closest('[data-coin]');
      if (!coin) return;
      visibilityFilters.sound = 'all';
      $('#soundFamily').value = '';
      $('#soundFilterSelect').value = 'all';
      $('#currencySearch').value = coin.dataset.coin;
      navigate('sounds');
      $('#currencySearch').focus({preventScroll: true});
      $('#currencySearch').select();
      $('#currencySearch').scrollIntoView({block:'center',behavior:'instant'});
    });
    document.addEventListener('error', event => {
      if (event.target.matches?.('.item-art img')) event.target.remove();
    }, true);
    $('#tierSearch').addEventListener('input', () => { resetBatch(); selectedTierItem = null; renderTierlists(); });
    $('#tierCategoryTabs').addEventListener('click', event => {
      const group = event.target.closest('[data-action="toggle-tier-group"]');
      if (group) {
        tierGroupState.set(group.dataset.group, group.getAttribute('aria-expanded') !== 'true');
        renderTierRail(getFilterModel()?.tierLists || []);
        return;
      }
      const button = event.target.closest('[data-action="select-tier-category"]');
      if (!button) return;
      resetBatch();
      activeTierListKey = button.dataset.list;
      selectedTierItem = null;
      renderTierlists();
    });
    $('#tierAddBtn').addEventListener('click', () => {
      if (!editingRules) return requestEdit(() => $('#tierAddBtn').click());
      const panel = $('#tierCreatePanel');
      panel.hidden = !panel.hidden;
      if (!panel.hidden) { $('#tierNewName').focus(); renderTierlists(); }
    });
    $('#tierCreateCancel').addEventListener('click', () => { $('#tierCreatePanel').hidden = true; });
    $('#tierCreateConfirm').addEventListener('click', createCustomTier);
    $('#tierBoard').addEventListener('click', event => {
      const button = event.target.closest('button[data-action]');
      if (button) {
        if (button.dataset.action === 'quick') setItemVisibility(button.closest('[data-tier-card]').dataset.item,button.dataset.mode);
        if (button.dataset.action === 'delete-custom-tier') deleteCustomTier(button.dataset.list, button.dataset.tier);
        if (button.dataset.action === 'tier-more') {
          const limitKey = `${button.dataset.list}|${button.dataset.tier}`;
          tierRowLimits[limitKey] = (tierRowLimits[limitKey] || 200) + 200;
          renderTierlists();
        }
        return;
      }
      const chip = event.target.closest('[data-tier-card]');
      if (chip) toggleTierSelection(chip.dataset.list, chip.dataset.item,false,event);
    });
    $('#tierBoard').addEventListener('keydown', event => {
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-tier-card]')) {
        event.preventDefault();
        toggleTierSelection(event.target.dataset.list, event.target.dataset.item, true,event);
      }
    });
    // Panel inferior: mover, volver al original y ocultar siempre.
    const dock = $('#tierDock');
    dock.addEventListener('click', event => {
      const button = event.target.closest('button[data-action]');
      if (!button || !selectedTierItem) return;
      const { list, key } = selectedTierItem;
      if (button.dataset.action === 'dock-move') setItemTier(list, key, button.dataset.tier);
      else if (button.dataset.action === 'dock-visibility') setItemVisibility(button.dataset.item, button.dataset.mode);
      else if (button.dataset.action === 'tier-deselect') { selectedTierItem = null; renderTierlists(); }
    });
    // Al pasar el ratón por un tier, la vista previa muestra cómo quedaría el objeto allí.
    const previewTier = button => {
      const preview = dock.querySelector('.dock-preview');
      if (!preview) return;
      const style = button ? button.dataset.pvStyle : dock.dataset.baseStyle;
      const mark = button ? button.dataset.pvMark : dock.dataset.baseMark;
      const hide = (button ? button.dataset.pvHide : dock.dataset.baseHide) === '1';
      preview.style.cssText = style;
      preview.querySelector('.chip-mark').textContent = mark;
      preview.querySelector('.dock-label').classList.toggle('is-hide', hide);
      const caption = preview.querySelector('.dock-preview-caption');
      caption.innerHTML = button ? `SI LO MUEVES A <b>${esc(button.dataset.pvLabel.toUpperCase())}</b>` : `AHORA EN <b>${esc(String(dock.dataset.baseLabel || '').toUpperCase())}</b>`;
      caption.classList.toggle('is-preview', !!button);
    };
    dock.addEventListener('mouseover', event => { const button = event.target.closest('.dock-tier'); if (button) previewTier(button); });
    dock.addEventListener('mouseout', event => { if (event.target.closest('.dock-tier') && !event.relatedTarget?.closest?.('.dock-tier')) previewTier(null); });
    dock.addEventListener('focusin', event => { const button = event.target.closest('.dock-tier'); if (button) previewTier(button); });
    dock.addEventListener('focusout', event => { if (event.target.closest('.dock-tier')) previewTier(null); });
    $('#tierBoard').addEventListener('dragstart', event => {
      const card = event.target.closest('[data-tier-card]');
      if (!card) return;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', JSON.stringify({ list: card.dataset.list, item: card.dataset.item }));
      card.classList.add('tier-dragging');
    });
    $('#tierBoard').addEventListener('dragend', event => {
      event.target.closest?.('[data-tier-card]')?.classList.remove('tier-dragging');
      $$('.tier-row.drag-over', $('#tierBoard')).forEach(row => row.classList.remove('drag-over'));
    });
    $('#tierBoard').addEventListener('dragover', event => {
      const row = event.target.closest('[data-tier-drop]');
      if (!row) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      row.classList.add('drag-over');
    });
    $('#tierBoard').addEventListener('dragleave', event => {
      const row = event.target.closest('[data-tier-drop]');
      if (row && !row.contains(event.relatedTarget)) row.classList.remove('drag-over');
    });
    $('#tierBoard').addEventListener('drop', event => {
      const row = event.target.closest('[data-tier-drop]');
      if (!row) return;
      event.preventDefault();
      row.classList.remove('drag-over');
      try {
        const dragged = JSON.parse(event.dataTransfer.getData('text/plain'));
        if (dragged.list === row.dataset.list) {
          if (multiMode && marked.has(dragged.item)) applyBatch('move',row.dataset.tier);
          else setItemTier(dragged.list, dragged.item, row.dataset.tier);
        }
      } catch (error) { console.warn('No se pudo interpretar el objeto arrastrado:', error); }
    });
    $('#loadGithubBtn').addEventListener('click', loadFilterFromGithub);
    $('#strictnessSelect').addEventListener('change', loadFilterFromGithub);
    $('#uploadFilterBtn').addEventListener('click', () => $('#filterFileInput').click());
    $('#filterFileInput').addEventListener('change', event => { const file=event.target.files[0];if(file)projectTask(()=>loadFilterFile(file)); event.target.value = ''; });
    $('#currencySearch').addEventListener('input', () => { soundDisplayLimit = 120; renderSoundTable(); });
    for (const id of ['soundFilterSelect', 'soundFamily']) {
      $('#' + id).addEventListener('change', () => { soundDisplayLimit = 120; renderSoundTable(); });
    }
    for (const scope of ['sound', 'tier']) {
      const bar = $('#' + scope + 'Visibility');
      bar.addEventListener('click', event => {
        const button = event.target.closest('[data-status]');
        if (!button) return;
        visibilityFilters[scope] = button.dataset.status;
        if (scope === 'sound') { soundDisplayLimit = 120; renderSoundTable(); }
        else { resetBatch(); selectedTierItem = null; renderTierlists(); }
        bar.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
      });
    }
    $('#restrictionSearch').addEventListener('input', renderRestrictions);
    $('#loadMoreSoundsBtn').addEventListener('click', () => { soundDisplayLimit += 120; renderSoundTable(); });
    $('#restrictionList').addEventListener('click', event => {
      const button = event.target.closest('[data-action="load-more-family"]');
      if (!button) return;
      const groupId = button.dataset.group;
      familyDisplayLimits[groupId] = (familyDisplayLimits[groupId] || 70) + 70;
      renderRestrictions();
    });
    $('#historyFilter').addEventListener('change', renderHistory);
    $('#currencyTableBody').addEventListener('click', async event => {
      const button = event.target.closest('[data-action]'); if (!button) return;
      const itemName = button.dataset.item;
      if (button.dataset.action === 'restore-item') setItemVisibility(button.dataset.item, button.dataset.mode);
      if (button.dataset.action === 'assign-sound') {
        const input = document.createElement('input'); input.type = 'file'; input.accept = 'audio/*,.mp3,.ogg,.wav,.m4a';
        input.addEventListener('change', () => assignSound(itemName, input.files[0])); input.click();
      } else if (button.dataset.action === 'remove-sound') removeSound(itemName);
      else if (button.dataset.action === 'exclude-sound') excludeFromSounds(itemName);
      else if (button.dataset.action === 'play') playSound(itemName);
    });
    $('#restrictionList').addEventListener('change', event => {
      const select = event.target.closest('select[data-action]'); if (!select) return;
      if (select.dataset.action === 'set-item-mode') setItemVisibility(select.dataset.item, select.value);
      if (select.dataset.action === 'set-group-mode') setGroupVisibility(select.dataset.group, select.value, select.dataset.title || 'Familia');
    });
    $('#historyList').addEventListener('click', event => {
      const button = event.target.closest('[data-action="restore"]'); if (!button) return;
      const entry = state.activities.find(item => item.id === button.dataset.id);
      if (!entry) return;
      if (!editingRules && ['hide','tier'].includes(entry.type)) {
        return requestEdit(() => restoreActivity(entry.id));
      }
      openConfirm('Restaurar estado anterior', `Se restaurará el valor anterior de ${entry.target}. El cambio actual quedará registrado en el historial.`, () => { restoreActivity(entry.id); closeModal(); }, 'Restaurar');
    });
    $('#originalBtn').addEventListener('click', downloadOriginal);
    $('#protection').addEventListener('click', event => {
      if (!event.target.closest('#toggleRules,#resumeRules')) return;
      if (!editingRules) return requestEdit(() => updateApp());
      protectRules();
      updateApp();
      showToast('Reglas originales restauradas. Tus sonidos se conservan.');
    });
    $('#generateZipBtn').addEventListener('click', () => {
      const changes = ruleSummary(state);
      if (!editingRules || !changes.length) return generateZip();
      openConfirm('¿Exportar reglas modificadas?', `Hay ${changes.length} cambios de tier o visibilidad. Pueden ocultar objetos. Para exportar solo sonidos, cancela y pulsa «Volver al original».`, () => {
        closeModal(); generateZip();
      }, 'Exportar con cambios');
    });
    $('#exportHistoryBtn').addEventListener('click', exportHistory);
    $('#copyPathBtn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText('%USERPROFILE%\\Documents\\My Games\\Path of Exile 2'); showToast('Ruta copiada.'); }
      catch { showToast('No se pudo copiar. Selecciona la ruta manualmente.', true); }
    });
    $('#dismissNotice').addEventListener('click', () => { state.noticeDismissed = true; saveState(); $('#localNotice').hidden = true; });
    $('#playerName').addEventListener('change', event => { state.playerName = event.target.value.trim() || 'Jugador'; saveState(); updateApp(); });
    $('#soundUploadTop').addEventListener('click', () => $('#soundFileTop').click());
    $('#soundFileTop').addEventListener('change', event => { openSoundAssignmentModal(event.target.files[0]); event.target.value = ''; });
    for (const [selector, event] of [['#librarySearch','input'], ['#libraryScope','change']]) {
      $(selector).addEventListener(event, () => {
        stopPreview();
        renderAudioLibrary();
        $('#audioLibraryGrid').scrollTop = 0;
      });
    }
    $('#libraryImportBtn').addEventListener('click', () => $('#libraryImportInput').click());
    $('#libraryImportInput').addEventListener('change', async event => { await addAudioToLibrary(event.target.files[0]); event.target.value = ''; });
    $('#audioLibraryGrid').addEventListener('click', event => {
      const button = event.target.closest('[data-action]'); if (!button) return;
      if (button.dataset.action === 'library-play') playLibraryAudio(button.dataset.id);
      if (button.dataset.action === 'library-assign') assignLibraryAudio(button.dataset.id);
      if (button.dataset.action === 'library-delete') removeLibraryAudio(button.dataset.id);
    });
    window.addEventListener('nonidos:add-audio-to-library', async event => {
      const detail = event.detail || {};
      if (detail.blob) {
        const safeName = detail.fileName || 'nonidos-audio.mp3';
        const file = new File([detail.blob], safeName, { type: detail.blob.type || 'audio/mpeg' });
        const saved = await addAudioToLibrary(file, detail.source || 'Editado en Estudio de sonido', detail.duration);
        if (!saved) window.dispatchEvent(new CustomEvent('nonidos:library-save-failed', { detail: { fileName: safeName } }));
      }
    });
    $('#modalCancel').addEventListener('click', closeModal);
    $('#modalBackdrop').addEventListener('click', event => { if (event.target === $('#modalBackdrop')) closeModal(); });
    $('#modalConfirm').addEventListener('click', async () => { if (typeof pendingAction === 'function') await pendingAction(); });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!$('#modalBackdrop').hidden) closeModal();
      else if (multiMode && $('#page-tiers').classList.contains('active')) $('#batchExit').click();
      else if (selectedTierItem && $('#page-tiers').classList.contains('active')) { selectedTierItem = null; renderTierlists(); }
    });
  }

  function resetSimItem(list,name) {
    openConfirm('¿Restaurar este objeto?', 'Se quitarán el movimiento de tier en esta categoría, la visibilidad individual y el audio individual de '+name+'. Se mantienen los ajustes de grupo.', () => {
      closeModal();
      const apply = () => {
        delete state.itemOverrides[name];
        delete state.sounds[name];
        const moves = state.tierOverrides[list];
        if (moves) {
          delete moves[name];
          if (!Object.keys(moves).length) delete state.tierOverrides[list];
        }
        addActivity('tier','sim:'+name,'Restauró los ajustes individuales de '+name+'.');
      };
      if (state.itemOverrides[name] || state.tierOverrides[list]?.[name]) requestEdit(apply);
      else apply();
    }, 'Restaurar');
  }

  const simulator = window.createSimulator({state,getFilterModel,getPlan:()=>plan,labelStyleFor,tierDisplayLabel,
    setItemTier,setItemVisibility,resetSimItem,itemArt,getAudio,audioLibrary,assignSound,removeSound,showToast});

  window.NonidosApp = { toast: showToast };

  function init() {
    const status = $('#loadStatus');
    if (window.NonidosEngine?.build !== '0.13.1' || !$('#soundFamily') || !$('#tierVisibility')) {
      status.textContent = 'Faltan archivos o hay versiones mezcladas. Recarga la página para obtener la última versión.';
      $('#loadGithubBtn').disabled = true;
      return;
    }
    status.textContent = 'Cada pulsación consulta el filtro de NeverSink en GitHub.';
    protectRules(true);
    refreshGroup=window.startGroup({state,pick,projectKeys,getAudio,storeAudio,switchProject,makeId,saveState,updateApp,ruleSummary});
    Mix13.bind({state,refresh:updateApp,save:saveState,getAudio,meta:mixMeta,toast:showToast,stop:stopPreview});
    bindProjects();
    const toggle=$("#toggleGear"), gearKey="gear-visible:"+document.body.dataset.account;
    toggle.checked=localStorage.getItem(gearKey)!=="off";
    toggle.onchange=()=>{localStorage.setItem(gearKey,toggle.checked?"on":"off");$(".nav-item[data-page=gear]").hidden=!toggle.checked;};
    $(".nav-item[data-page=gear]").hidden=!toggle.checked;
    bindEvents();
    if (state.filterText && !state.filterVersion) state.filterVersion = (state.filterText.match(/^#\s*VERSION:\s*(.+)$/mi) || [])[1]?.trim() || '';
    updateApp();
  }

  try {
    init();
  } catch (error) {
    console.error(error);
    $('#loadStatus').textContent = 'Error al iniciar el editor · ' + error.message;
  }
})();
