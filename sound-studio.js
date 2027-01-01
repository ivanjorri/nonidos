/* Ñonidos 0.1.3 — editor de audio local. MP3 encoding uses lamejs (LGPL-3.0), loaded on demand. */
(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const state = {
    context: null,
    buffer: null,
    originalFile: null,
    start: 0,
    end: 0,
    source: null,
    sourceGain: null,
    dragMarker: null,
    lastExport: null,
    isBusy: false,
    objectUrl: null
  };

  const controls = [
    '#studioStartTime', '#studioEndTime', '#studioPlaySelection', '#studioPlayOriginal',
    '#studioStopPlayback', '#studioVolume', '#studioFadeIn', '#studioFadeOut',
    '#studioOutputName', '#studioExportWav', '#studioExportMp3'
  ];

  function getContext() {
    if (!state.context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Este navegador no es compatible con Web Audio. Prueba con Chrome o Edge actualizado.');
      state.context = new AudioContextClass();
    }
    return state.context;
  }

  function setStatus(message, isError = false) {
    const subtitle = $('#studioTrackSubtitle');
    if (subtitle) {
      subtitle.textContent = message;
      subtitle.classList.toggle('error-text', isError);
    }
  }

  function setBusy(busy, message = '') {
    state.isBusy = busy;
    $('#studioProgress').hidden = !busy;
    if (message) $('#studioProgressText').textContent = message;
    controls.forEach(selector => {
      const element = $(selector);
      if (element) element.disabled = busy || !state.buffer;
    });
    $('#studioChooseFile').disabled = busy;
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return '00:00';
    const safe = Math.max(0, seconds);
    const minutes = Math.floor(safe / 60);
    const rest = safe - minutes * 60;
    return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
  }

  function formatFileSize(bytes) {
    return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function setEditorEnabled(enabled) {
    controls.forEach(selector => {
      const element = $(selector);
      if (element) element.disabled = !enabled || state.isBusy;
    });
    $('#studioWaveEmpty').hidden = enabled;
    $('#studioWaveform').classList.toggle('has-audio', enabled);
    $('#studioSourceInfo').hidden = !enabled;
    $('#studioPlaySelection').disabled = !enabled;
    $('#studioPlayOriginal').disabled = !enabled;
    $('#studioStopPlayback').disabled = !enabled;
    $('#studioExportWav').disabled = !enabled;
    $('#studioExportMp3').disabled = !enabled;
    $('#studioStartTime').disabled = !enabled;
    $('#studioEndTime').disabled = !enabled;
    $('#studioVolume').disabled = !enabled;
    $('#studioFadeIn').disabled = !enabled;
    $('#studioFadeOut').disabled = !enabled;
    $('#studioOutputName').disabled = !enabled;
  }

  async function decodeAudioBytes(bytes) {
    const context = getContext();
    const copy = bytes.slice(0);
    return context.decodeAudioData(copy);
  }

  function waitForMedia(video) {
    return new Promise((resolve, reject) => {
      const clean = () => {
        video.removeEventListener('loadedmetadata', loaded);
        video.removeEventListener('error', failed);
      };
      const loaded = () => { clean(); resolve(); };
      const failed = () => { clean(); reject(new Error('El navegador no pudo abrir el vídeo. Prueba con MP3, WAV u OGG.')); };
      video.addEventListener('loadedmetadata', loaded, { once: true });
      video.addEventListener('error', failed, { once: true });
      if (video.readyState >= 1) loaded();
    });
  }

  // Browser fallback for local video files: records only the media element's audio track in real time.
  async function extractAudioFromLocalVideo(file) {
    if (!window.MediaRecorder || !HTMLMediaElement.prototype.captureStream && !window.MediaStream) {
      throw new Error('Este navegador no puede extraer el audio del vídeo local. Importa un archivo MP3, WAV u OGG.');
    }
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'auto';
    video.playsInline = true;
    video.src = url;
    video.style.display = 'none';
    document.body.appendChild(video);
    let source;
    let recorder;
    try {
      await waitForMedia(video);
      if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('No se pudo detectar la duración del vídeo.');
      if (video.duration > 180) throw new Error('Para vídeos de más de 3 minutos, extrae primero el audio y después impórtalo aquí.');
      const context = getContext();
      await context.resume();
      source = context.createMediaElementSource(video);
      const destination = context.createMediaStreamDestination();
      const silentMonitor = context.createGain();
      silentMonitor.gain.value = 0;
      source.connect(destination);
      source.connect(silentMonitor);
      silentMonitor.connect(context.destination);

      const preferred = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus'];
      const mimeType = preferred.find(type => MediaRecorder.isTypeSupported(type));
      recorder = mimeType ? new MediaRecorder(destination.stream, { mimeType }) : new MediaRecorder(destination.stream);
      const chunks = [];
      const recorded = new Promise((resolve, reject) => {
        recorder.addEventListener('dataavailable', event => { if (event.data?.size) chunks.push(event.data); });
        recorder.addEventListener('error', () => reject(new Error('No se pudo extraer el sonido del vídeo.')));
        recorder.addEventListener('stop', () => resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })), { once: true });
      });
      video.addEventListener('timeupdate', () => {
        const percent = Math.min(100, Math.round((video.currentTime / video.duration) * 100));
        $('#studioProgressText').textContent = `Extrayendo audio del vídeo… ${percent}%`;
      });
      $('#studioProgressText').textContent = 'Extrayendo audio del vídeo en tiempo real…';
      recorder.start(250);
      await video.play();
      await new Promise((resolve, reject) => {
        video.addEventListener('ended', resolve, { once: true });
        video.addEventListener('error', () => reject(new Error('Se interrumpió la lectura del vídeo.')), { once: true });
      });
      recorder.stop();
      const result = await recorded;
      if (result.size < 512) throw new Error('No se ha encontrado una pista de audio utilizable en el vídeo.');
      const bytes = await result.arrayBuffer();
      const buffer = await decodeAudioBytes(bytes);
      const peak = getPeakLevel(buffer);
      if (peak < 0.0005) throw new Error('El vídeo parece no contener audio audible.');
      return buffer;
    } finally {
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* recorder already stopped */ }
      try { if (source) source.disconnect(); } catch { /* already disconnected */ }
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      URL.revokeObjectURL(url);
    }
  }

  function getPeakLevel(buffer) {
    let peak = 0;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      const stride = Math.max(1, Math.floor(data.length / 50000));
      for (let index = 0; index < data.length; index += stride) peak = Math.max(peak, Math.abs(data[index]));
    }
    return peak;
  }

  async function loadFile(file) {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      window.NonidosApp?.toast('El archivo supera el límite de 50 MB del estudio.', true);
      return;
    }
    stopPlayback();
    setBusy(true, 'Leyendo el archivo…');
    $('#studioResultPanel').hidden = true;
    try {
      const bytes = await file.arrayBuffer();
      let decoded;
      try {
        decoded = await decodeAudioBytes(bytes);
      } catch (decodeError) {
        const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
        if (!isVideo) throw new Error('No se pudo leer este audio. Prueba con MP3, WAV, OGG o M4A.');
        decoded = await extractAudioFromLocalVideo(file);
      }
      if (!decoded || !decoded.length) throw new Error('El archivo no contiene audio utilizable.');
      state.buffer = decoded;
      state.originalFile = file;
      state.start = 0;
      state.end = decoded.duration;
      $('#studioTrackTitle').textContent = file.name;
      $('#studioTrackSubtitle').textContent = `${decoded.numberOfChannels} canal(es) · ${decoded.sampleRate.toLocaleString('es-ES')} Hz · ${formatFileSize(file.size)}`;
      $('#studioSourceName').textContent = file.name;
      $('#studioSourceMeta').textContent = `${formatTime(decoded.duration)} · ${formatFileSize(file.size)} · ${decoded.numberOfChannels} canal(es)`;
      $('#studioOutputName').value = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._ -]/g, '').trim().slice(0, 64) || 'nonidos-sonido';
      $('#studioDurationBadge').textContent = formatTime(decoded.duration);
      $('#studioStartTime').value = '0.00';
      $('#studioEndTime').value = decoded.duration.toFixed(2);
      setEditorEnabled(true);
      updateTrimDisplay();
      drawWaveform();
      setStatus('Audio cargado. Ajusta los marcadores y escucha el fragmento antes de exportar.');
      window.NonidosApp?.toast('Audio cargado en el estudio.');
    } catch (error) {
      console.error(error);
      state.buffer = null;
      state.originalFile = null;
      setEditorEnabled(false);
      $('#studioTrackTitle').textContent = 'No se pudo cargar el archivo';
      setStatus(error.message || 'No se pudo importar el archivo.', true);
      window.NonidosApp?.toast(error.message || 'No se pudo cargar el audio.', true);
    } finally {
      setBusy(false);
    }
  }

  function updateTrimDisplay() {
    if (!state.buffer) return;
    const duration = state.buffer.duration;
    state.start = Math.max(0, Math.min(state.start, duration));
    state.end = Math.max(state.start + 0.05, Math.min(state.end, duration));
    if (state.end > duration) { state.end = duration; state.start = Math.min(state.start, duration - 0.05); }
    $('#studioStartTime').value = state.start.toFixed(2);
    $('#studioEndTime').value = state.end.toFixed(2);
    $('#studioStartTime').max = duration.toFixed(2);
    $('#studioEndTime').max = duration.toFixed(2);
    $('#studioSelectionDuration').textContent = `${(state.end - state.start).toFixed(2)} s`;
    drawWaveform();
  }

  function drawWaveform() {
    const canvas = $('#studioWaveform');
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(320, Math.round(rect.width || 800));
    const height = 190;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const context = canvas.getContext('2d');
    context.scale(dpr, dpr);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#11191a';
    context.fillRect(0, 0, width, height);
    for (let y = 31; y < height; y += 32) {
      context.strokeStyle = 'rgba(130,150,140,.08)';
      context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
    }
    if (!state.buffer) return;
    const duration = state.buffer.duration;
    const startX = (state.start / duration) * width;
    const endX = (state.end / duration) * width;
    const peakData = state.buffer.getChannelData(0);
    const samplesPerPixel = Math.max(1, Math.floor(peakData.length / width));
    const middle = height / 2;
    const maxBar = height * 0.41;
    for (let x = 0; x < width; x++) {
      const from = x * samplesPerPixel;
      const to = Math.min(peakData.length, from + samplesPerPixel);
      let min = 1; let max = -1;
      for (let index = from; index < to; index += Math.max(1, Math.floor(samplesPerPixel / 80))) {
        const sample = peakData[index];
        if (sample < min) min = sample;
        if (sample > max) max = sample;
      }
      if (min === 1 && max === -1) { min = 0; max = 0; }
      const active = x >= startX && x <= endX;
      context.fillStyle = active ? '#d9af68' : '#596960';
      const top = middle - Math.max(1, max * maxBar);
      const bottom = middle - Math.min(-1, min * maxBar);
      context.fillRect(x, top, 1, Math.max(2, bottom - top));
    }
    context.fillStyle = 'rgba(5,9,10,.63)';
    context.fillRect(0, 0, startX, height);
    context.fillRect(endX, 0, width - endX, height);
    context.fillStyle = '#e6bf7d';
    context.fillRect(startX - 1, 0, 3, height);
    context.fillRect(endX - 1, 0, 3, height);
    context.fillRect(Math.max(0, startX - 5), 0, 10, 7);
    context.fillRect(Math.max(0, endX - 5), 0, 10, 7);
    context.font = '10px monospace';
    context.fillStyle = '#d9c49d';
    context.fillText(formatTime(state.start), Math.min(width - 62, startX + 8), 18);
    context.fillText(formatTime(state.end), Math.max(3, endX - 65), 18);
  }

  function canvasTimeFromEvent(event) {
    const rect = $('#studioWaveform').getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    return ratio * state.buffer.duration;
  }

  function handleCanvasPointerDown(event) {
    if (!state.buffer) return;
    const time = canvasTimeFromEvent(event);
    state.dragMarker = Math.abs(time - state.start) <= Math.abs(time - state.end) ? 'start' : 'end';
    updateMarker(time);
    $('#studioWaveform').setPointerCapture?.(event.pointerId);
  }

  function handleCanvasPointerMove(event) {
    if (!state.dragMarker || !state.buffer) return;
    updateMarker(canvasTimeFromEvent(event));
  }

  function handleCanvasPointerUp() { state.dragMarker = null; }

  function updateMarker(time) {
    const minGap = Math.min(0.05, state.buffer.duration / 10);
    if (state.dragMarker === 'start') state.start = Math.max(0, Math.min(time, state.end - minGap));
    else state.end = Math.min(state.buffer.duration, Math.max(time, state.start + minGap));
    updateTrimDisplay();
  }

  function stopPlayback() {
    if (state.source) {
      try { state.source.stop(); } catch { /* source already ended */ }
      try { state.source.disconnect(); } catch { /* already disconnected */ }
      state.source = null;
    }
    if (state.sourceGain) {
      try { state.sourceGain.disconnect(); } catch { /* already disconnected */ }
      state.sourceGain = null;
    }
  }

  async function playAudio(selectionOnly) {
    if (!state.buffer) return;
    stopPlayback();
    const context = getContext();
    await context.resume();
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = state.buffer;
    source.connect(gain); gain.connect(webSound.output(context));
    const start = selectionOnly ? state.start : 0;
    const end = selectionOnly ? state.end : state.buffer.duration;
    const duration = Math.max(0.05, end - start);
    const volume = Number($('#studioVolume').value) / 100;
    const fadeIn = selectionOnly ? Math.min(Number($('#studioFadeIn').value) || 0, duration / 2) : 0;
    const fadeOut = selectionOnly ? Math.min(Number($('#studioFadeOut').value) || 0, duration / 2) : 0;
    const now = context.currentTime;
    gain.gain.setValueAtTime(fadeIn ? 0 : volume, now);
    if (fadeIn > 0) gain.gain.linearRampToValueAtTime(volume, now + fadeIn);
    if (fadeOut > 0) {
      gain.gain.setValueAtTime(volume, now + Math.max(fadeIn, duration - fadeOut));
      gain.gain.linearRampToValueAtTime(0, now + duration);
    }
    source.onended = () => {
      if (state.source === source) stopPlayback();
    };
    state.source = source; state.sourceGain = gain;
    source.start(0, start, duration);
  }

  function getSelectedChannels() {
    const buffer = state.buffer;
    const from = Math.max(0, Math.floor(state.start * buffer.sampleRate));
    const to = Math.min(buffer.length, Math.ceil(state.end * buffer.sampleRate));
    const frameCount = Math.max(1, to - from);
    const channelCount = Math.min(2, buffer.numberOfChannels);
    const selected = [];
    for (let channel = 0; channel < channelCount; channel++) {
      selected.push(buffer.getChannelData(channel).slice(from, to));
    }
    if (channelCount === 1) selected.push(selected[0]);
    return { selected, frameCount, sampleRate: buffer.sampleRate, channelCount: 2 };
  }

  async function createProcessedBuffer() {
    const selected = getSelectedChannels();
    let clip;
    if (selected.sampleRate === 44100) {
      clip = getContext().createBuffer(2, selected.frameCount, 44100);
      clip.copyToChannel(selected.selected[0], 0);
      clip.copyToChannel(selected.selected[1], 1);
    } else {
      const sourceClip = getContext().createBuffer(2, selected.frameCount, selected.sampleRate);
      sourceClip.copyToChannel(selected.selected[0], 0);
      sourceClip.copyToChannel(selected.selected[1], 1);
      const outputLength = Math.max(1, Math.ceil(sourceClip.duration * 44100));
      const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const offline = new OfflineContext(2, outputLength, 44100);
      const source = offline.createBufferSource(); source.buffer = sourceClip; source.connect(offline.destination); source.start(0);
      clip = await offline.startRendering();
    }
    const volume = Math.max(0, Number($('#studioVolume').value) / 100);
    const duration = clip.duration;
    const fadeIn = Math.min(Math.max(0, Number($('#studioFadeIn').value) || 0), duration / 2);
    const fadeOut = Math.min(Math.max(0, Number($('#studioFadeOut').value) || 0), duration / 2);
    const fadeInFrames = Math.floor(fadeIn * clip.sampleRate);
    const fadeOutFrames = Math.floor(fadeOut * clip.sampleRate);
    for (let channel = 0; channel < clip.numberOfChannels; channel++) {
      const data = clip.getChannelData(channel);
      for (let index = 0; index < data.length; index++) {
        let envelope = volume;
        if (fadeInFrames > 0 && index < fadeInFrames) envelope *= index / fadeInFrames;
        if (fadeOutFrames > 0 && index >= data.length - fadeOutFrames) envelope *= Math.max(0, (data.length - index) / fadeOutFrames);
        data[index] = Math.max(-1, Math.min(1, data[index] * envelope));
      }
    }
    return clip;
  }

  function encodeWav(buffer) {
    const channels = buffer.numberOfChannels;
    const frames = buffer.length;
    const bytesPerSample = 2;
    const dataLength = frames * channels * bytesPerSample;
    const output = new ArrayBuffer(44 + dataLength);
    const view = new DataView(output);
    const writeString = (offset, value) => { for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index)); };
    writeString(0, 'RIFF'); view.setUint32(4, 36 + dataLength, true); writeString(8, 'WAVE');
    writeString(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
    view.setUint16(32, channels * bytesPerSample, true); view.setUint16(34, 16, true); writeString(36, 'data'); view.setUint32(40, dataLength, true);
    const channelData = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
    let offset = 44;
    for (let frame = 0; frame < frames; frame++) {
      for (let channel = 0; channel < channels; channel++) {
        const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      }
    }
    return new Blob([output], { type: 'audio/wav' });
  }

  function loadMp3Encoder() {
    if (window.lamejs?.Mp3Encoder) return Promise.resolve(window.lamejs);
    if (window.__nonidosLamePromise) return window.__nonidosLamePromise;
    const sources = [
      'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/lamejs/1.2.1/lame.min.js'
    ];
    window.__nonidosLamePromise = new Promise((resolve, reject) => {
      const trySource = index => {
        if (window.lamejs?.Mp3Encoder) { resolve(window.lamejs); return; }
        if (index >= sources.length) { window.__nonidosLamePromise = null; reject(new Error('No se pudo cargar el codificador MP3. Comprueba tu conexión a Internet o exporta en WAV.')); return; }
        const script = document.createElement('script');
        script.src = sources[index]; script.async = true;
        script.onload = () => window.lamejs?.Mp3Encoder ? resolve(window.lamejs) : trySource(index + 1);
        script.onerror = () => { script.remove(); trySource(index + 1); };
        document.head.appendChild(script);
      };
      trySource(0);
    });
    return window.__nonidosLamePromise;
  }

  function toInt16(floatData) {
    const output = new Int16Array(floatData.length);
    for (let index = 0; index < floatData.length; index++) {
      const sample = Math.max(-1, Math.min(1, floatData[index]));
      output[index] = sample < 0 ? sample * 32768 : sample * 32767;
    }
    return output;
  }

  async function encodeMp3(buffer) {
    const lame = await loadMp3Encoder();
    const encoder = new lame.Mp3Encoder(2, 44100, 192);
    const left = toInt16(buffer.getChannelData(0));
    const right = toInt16(buffer.getChannelData(1));
    const blockSize = 1152;
    const chunks = [];
    for (let index = 0; index < left.length; index += blockSize) {
      const encoded = encoder.encodeBuffer(left.subarray(index, index + blockSize), right.subarray(index, index + blockSize));
      if (encoded?.length) chunks.push(new Uint8Array(encoded));
    }
    const finalChunk = encoder.flush();
    if (finalChunk?.length) chunks.push(new Uint8Array(finalChunk));
    if (!chunks.length) throw new Error('El codificador MP3 no ha generado datos.');
    return new Blob(chunks, { type: 'audio/mpeg' });
  }

  function cleanOutputName() {
    const raw = ($('#studioOutputName').value || 'nonidos-sonido').trim();
    const safe = raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+|\.+$/g, '').slice(0, 55);
    return safe || 'nonidos-sonido';
  }

  function downloadBlob(blob, fileName) {
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
    state.objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = state.objectUrl; anchor.download = fileName;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => { if (state.objectUrl) { URL.revokeObjectURL(state.objectUrl); state.objectUrl = null; } }, 5000);
  }

  async function exportAudio(format) {
    if (!state.buffer || state.isBusy) return;
    stopPlayback();
    setBusy(true, format === 'mp3' ? 'Preparando el fragmento y cargando el codificador MP3…' : 'Preparando el archivo WAV…');
    $('#studioResultPanel').hidden = true;
    try {
      const clip = await createProcessedBuffer();
      let blob;
      let extension;
      if (format === 'mp3') {
        $('#studioProgressText').textContent = 'Codificando MP3…';
        blob = await encodeMp3(clip);
        extension = 'mp3';
      } else {
        blob = encodeWav(clip);
        extension = 'wav';
      }
      const fileName = `${cleanOutputName()}.${extension}`;
      downloadBlob(blob, fileName);
      state.lastExport = { blob, fileName, duration: clip.duration, mimeType: blob.type };
      $('#studioResultTitle').textContent = `${fileName} está listo`;
      $('#studioResultMessage').textContent = '¿Quieres añadir este sonido a la biblioteca de Ñonidos?';
      $('#studioResultPanel').hidden = false;
      window.NonidosApp?.toast(`${extension.toUpperCase()} exportado correctamente.`);
    } catch (error) {
      console.error(error);
      window.NonidosApp?.toast(error.message || 'No se pudo exportar el audio.', true);
      setStatus(error.message || 'No se pudo exportar el audio.', true);
    } finally {
      setBusy(false);
    }
  }

  function chooseFile() { $('#studioFileInput').click(); }

  function clearFile() {
    stopPlayback();
    state.buffer = null; state.originalFile = null; state.lastExport = null;
    $('#studioFileInput').value = '';
    $('#studioTrackTitle').textContent = 'Ningún archivo cargado';
    setStatus('Selecciona un archivo para mostrar su forma de onda y empezar a editar.');
    $('#studioTrackSubtitle').classList.remove('error-text');
    $('#studioSourceInfo').hidden = true;
    $('#studioDurationBadge').textContent = '00:00';
    $('#studioStartTime').value = '0'; $('#studioEndTime').value = '0';
    $('#studioSelectionDuration').textContent = '—';
    $('#studioResultPanel').hidden = true;
    setEditorEnabled(false);
    drawWaveform();
  }

  function bind() {
    $('#studioChooseFile').addEventListener('click', chooseFile);
    $('#studioDropzone').addEventListener('click', event => { if (!event.target.closest('button')) chooseFile(); });
    $('#studioDropzone').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); chooseFile(); } });
    $('#studioDropzone').addEventListener('dragover', event => { event.preventDefault(); $('#studioDropzone').classList.add('dragover'); });
    $('#studioDropzone').addEventListener('dragleave', () => $('#studioDropzone').classList.remove('dragover'));
    $('#studioDropzone').addEventListener('drop', event => {
      event.preventDefault(); $('#studioDropzone').classList.remove('dragover');
      const file = event.dataTransfer?.files?.[0]; if (file) loadFile(file);
    });
    $('#studioFileInput').addEventListener('change', event => { loadFile(event.target.files?.[0]); event.target.value = ''; });
    $('#studioClearFile').addEventListener('click', clearFile);
    $('#studioWaveform').addEventListener('pointerdown', handleCanvasPointerDown);
    $('#studioWaveform').addEventListener('pointermove', handleCanvasPointerMove);
    $('#studioWaveform').addEventListener('pointerup', handleCanvasPointerUp);
    $('#studioWaveform').addEventListener('pointercancel', handleCanvasPointerUp);
    $('#studioStartTime').addEventListener('change', event => {
      state.start = Math.max(0, Math.min(Number(event.target.value) || 0, state.end - 0.05)); updateTrimDisplay();
    });
    $('#studioEndTime').addEventListener('change', event => {
      state.end = Math.min(state.buffer?.duration || 0, Math.max(Number(event.target.value) || 0, state.start + 0.05)); updateTrimDisplay();
    });
    $('#studioVolume').addEventListener('input', event => { $('#studioVolumeValue').textContent = `${event.target.value}%`; });
    $('#studioPlaySelection').addEventListener('click', () => playAudio(true).catch(error => window.NonidosApp?.toast(error.message, true)));
    $('#studioPlayOriginal').addEventListener('click', () => playAudio(false).catch(error => window.NonidosApp?.toast(error.message, true)));
    $('#studioStopPlayback').addEventListener('click', stopPlayback);
    $('#studioExportWav').addEventListener('click', () => exportAudio('wav'));
    $('#studioExportMp3').addEventListener('click', () => exportAudio('mp3'));
    $('#studioResultDismiss').addEventListener('click', () => { $('#studioResultPanel').hidden = true; state.lastExport = null; });
    $('#studioSaveToLibrary').addEventListener('click', () => {
      if (!state.lastExport) return;
      window.dispatchEvent(new CustomEvent('nonidos:add-audio-to-library', { detail: { ...state.lastExport, source: 'Editado en Estudio de sonido' } }));
      $('#studioResultMessage').textContent = 'Guardando el resultado en la biblioteca local…';
      $('#studioSaveToLibrary').disabled = true;
    });
    window.addEventListener('nonidos:library-saved', event => {
      if (event.detail?.fileName && state.lastExport?.fileName === event.detail.fileName) {
        $('#studioResultPanel').hidden = true;
        $('#studioSaveToLibrary').disabled = false;
        state.lastExport = null;
      }
    });
    window.addEventListener('nonidos:library-save-failed', event => {
      if (event.detail?.fileName && state.lastExport?.fileName === event.detail.fileName) {
        $('#studioSaveToLibrary').disabled = false;
        $('#studioResultMessage').textContent = 'No se ha podido guardar. Comprueba el almacenamiento del navegador e inténtalo de nuevo.';
      }
    });
    window.addEventListener('resize', () => { if (state.buffer) drawWaveform(); });
  }

  function onOpen() { if (state.buffer) drawWaveform(); }

  bind();
  setEditorEnabled(false);
  window.NonidosStudio = { onOpen, loadFile, clearFile, encodeWav, encodeMp3 };
})();
