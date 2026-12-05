(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const sampleUrl = '__SAMPLE__';
  if (sampleUrl.startsWith('data:')) document.documentElement.style.setProperty('--sample', `url("${sampleUrl}")`);
  const render = makeRenderer();
  const domCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const maxBatchPhotos = 64;
  const initial = {
    frame: 'solid', frameColor: '#ffffff', borderMode: 'ring', spacing: 'equal', border: 2.7, footer: 13.5,
    blur: 5.5, blurTint: 0, zoom: 100, frameOpacity: 55, radius: 0,
    shadow: false, shadowStrength: 56, shadowRange: 4, glow: false, glowStrength: 60, glowRange: 3.5,
    watermark: 'split', watermarkArea: 'auto', textSize: 2.75, textColor: '#1a2733', textOpacity: 100,
    textShadow: false, textShadowStrength: 70, textShadowRange: 28,
    logoFollowsText: false, logoEffect: 'none', logoStrength: 78, logoRange: 28,
    logoShadowColor: '#000000', logoGlowColor: '#ffffff', logoOutlineColor: '#ffffff',
    showDevice: true, showParams: true, showDate: true, showLocation: false,
    devicePosition: 'mr', paramsPosition: 'ml', datePosition: 'ml', locationPosition: 'ml',
    dateFormat: 'YYYY.MM.DD TIME', customDate: 'YYYY-MM-DD HH:mm:ss',
    format: 'image/jpeg', quality: 94, resolution: 2048,
  };
  const presets = {
    center: { devicePosition: 'mc', paramsPosition: 'mc', datePosition: 'mc', locationPosition: 'mc', textColor: '#f9f9f9', textShadow: true },
    split: { devicePosition: 'mr', paramsPosition: 'ml', datePosition: 'ml', locationPosition: 'ml', textColor: '#1a2733', textShadow: false },
    float: { devicePosition: 'br', paramsPosition: 'bl', datePosition: 'bl', locationPosition: 'bl', textColor: '#ffffff', textShadow: true },
    off: {},
  };
  const positions = [
    ['tl', '左上'], ['tc', '上方居中'], ['tr', '右上'], ['ml', '左侧居中'], ['mc', '正中央'],
    ['mr', '右侧居中'], ['bl', '左下'], ['bc', '下方居中'], ['br', '右下'],
  ];
  const photos = new Map();
  const selected = new Set();
  const logoImages = new Map();
  let activeId = 0;
  let nextId = 1;
  let settings = { ...initial };
  let compare = false;
  let previewBitmap = null;
  let previewVersion = 0;
  let previewFrame = 0;
  let toastTimer = 0;
  let pendingImports = Promise.resolve();
  let worker = null;
  let workerUrl = '';
  let workerUnavailable = false;
  let workerRequest = null;
  let exportRun = null;
  let dragDepth = 0;
  let sampleAllowed = true;
  let loadingSample = sampleUrl.startsWith('data:');
  if (loadingSample) {
    if (brandAssets.sony) $('#sample-logo').src = brandAssets.sony;
    $('#sample-placeholder').hidden = false;
    $('#preview-empty').hidden = true;
  }

  const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const active = () => photos.get(activeId);
  const metadata = photo => ({ ...photo.exif, ...photo.manual });
  const context = canvas => canvas.getContext('2d');

  function logoFor(meta, options) {
    if (!options.showDevice || options.watermark === 'off') return null;
    const brand = cameraBrand(meta);
    const source = brandAssets[brand];
    if (!source) return null;
    if (!logoImages.has(brand)) {
      const asset = { brand, image: null };
      const image = new Image();
      image.src = source;
      asset.ready = image.decode().then(() => {
        asset.image = image;
        queuePreview();
      }).catch(() => {});
      logoImages.set(brand, asset);
    }
    return logoImages.get(brand);
  }

  function notify(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4200);
  }

  function updateControls() {
    const ring = settings.frame !== 'none' && settings.borderMode === 'ring';
    const visibility = {
      frame: settings.frame !== 'none', ring, color: settings.frame !== 'none',
      inside: settings.frame === 'inside', blur: settings.frame === 'blur',
      outer: ring && settings.frame !== 'inside', shadow: settings.shadow, glow: settings.glow,
      watermark: settings.watermark !== 'off', textShadow: settings.textShadow, date: settings.showDate,
      brand: settings.watermark !== 'off' && settings.showDevice, independentLogo: !settings.logoFollowsText,
      logoEffect: !settings.logoFollowsText && settings.logoEffect !== 'none',
      logoShadow: settings.logoEffect === 'shadow', logoGlow: settings.logoEffect === 'glow', logoOutline: settings.logoEffect === 'outline',
      customDate: settings.dateFormat === 'custom', quality: settings.format !== 'image/png',
    };
    for (const el of $$('[data-visible]')) el.hidden = !visibility[el.dataset.visible];
    $('#logo-range-label').textContent = visibility.logoOutline ? '描边宽度' : '模糊范围';
    for (const el of $$('[data-setting]')) {
      if (el.dataset.setting === 'zoom') el.min = ring ? 60 : 100;
      const value = settings[el.dataset.setting];
      if (el.type === 'checkbox') el.checked = value;
      else if (el.value !== String(value)) el.value = value;
      if (el.type === 'range') {
        const displayed = Number(el.value);
        el.previousElementSibling.textContent = `${displayed}${el.dataset.unit || ''}`;
        el.style.setProperty('--progress', `${100 * (displayed - el.min) / (el.max - el.min)}%`);
      }
      if (el.type === 'color') el.nextElementSibling.textContent = value.toUpperCase();
      if (el.dataset.requires) el.disabled = !settings[el.dataset.requires];
    }
    for (const el of $$('[data-frame], [data-watermark], [data-set]')) {
      const { frame, watermark, set, value } = el.dataset;
      el.setAttribute('aria-pressed', frame ? frame === settings.frame : watermark ? watermark === settings.watermark : settings[set] === value);
    }
  }

  for (const [key, text, position] of [
    ['showDevice', '相机与镜头', 'devicePosition'], ['showParams', '拍摄参数', 'paramsPosition'],
    ['showDate', '日期时间', 'datePosition'], ['showLocation', '地理位置', 'locationPosition'],
  ]) {
    const row = document.createElement('div');
    row.className = 'field-row';
    row.innerHTML = `<label class="check-row"><input type="checkbox" data-setting="${key}">${text}</label>
      <select aria-label="${text}位置" data-setting="${position}" data-requires="${key}">${positions.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>`;
    $('#group-options').append(row);
  }

  document.addEventListener('input', event => {
    const el = event.target;
    const key = el.dataset.setting;
    if (!key) return;
    settings[key] = el.type === 'checkbox' ? el.checked : typeof initial[key] === 'number' ? Number(el.value) : el.value;
    updateControls();
    queuePreview();
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if ('import' in button.dataset) $('#files').click();
    const { frame, watermark, set, value, tab } = button.dataset;
    if (tab) selectTab(tab);
    if (!frame && !watermark && !set) return;
    if (frame) {
      const defaultColor = settings.frame === 'solid' ? '#1a2733' : '#ffffff';
      settings.frame = frame;
      if (settings.watermark === 'center' && settings.textColor === defaultColor) settings.textColor = frame === 'solid' ? '#1a2733' : '#ffffff';
    }
    if (watermark) {
      Object.assign(settings, { watermark, watermarkArea: 'auto' }, presets[watermark]);
      if (watermark === 'center' && settings.frame === 'solid') settings.textColor = '#1a2733';
    }
    if (set) settings[set] = value;
    updateControls();
    queuePreview();
  });
  function selectTab(tab) {
    for (const el of $$('[data-tab]')) {
      const open = el.dataset.tab === tab;
      el.setAttribute('aria-selected', open);
      el.tabIndex = open ? 0 : -1;
      $(`#panel-${el.dataset.tab}`).hidden = !open;
    }
  }
  $('.tabbar').addEventListener('keydown', event => {
    const tabs = $$('[data-tab]');
    const index = tabs.indexOf(event.target);
    const move = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 }[event.key];
    if (index < 0 || move == null) return;
    event.preventDefault();
    selectTab(tabs[move].dataset.tab);
    tabs[move].focus();
  });
  $('#reset-settings').addEventListener('click', () => {
    const { format, quality, resolution } = settings;
    settings = { ...initial, format, quality, resolution };
    updateControls();
    queuePreview();
    notify('已恢复默认效果');
  });

  async function decode(file) {
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(file); } catch { /* Try the browser's image element decoder. */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } catch {
      throw new Error('浏览器无法解码此图片。可先转换为 JPG、PNG 或 WebP。');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function encode(canvas, format, quality) {
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
      if (!blob || blob.type !== format) reject(new Error('当前浏览器无法编码该格式或图片尺寸过大。'));
      else resolve(blob);
    }, format, quality));
  }
  function reduced(image, max) {
    const scale = Math.min(1, max / Math.max(image.width, image.height));
    const canvas = domCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    const ctx = context(canvas);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  async function makePhoto(id, file) {
    const reading = readMetadata(file).catch(() => ({}));
    const image = await decode(file);
    try {
      const thumb = reduced(image, 230);
      const blob = await encode(thumb, 'image/jpeg', 0.79);
      return { id, file, exif: await reading, manual: {},
        w: image.width, h: image.height, thumb: URL.createObjectURL(blob) };
    } finally { image.close?.(); }
  }
  function dropPhoto(id) {
    const photo = photos.get(id);
    if (photo && !photo.demo) URL.revokeObjectURL(photo.thumb);
    photos.delete(id);
    selected.delete(id);
  }
  function selectPhoto(id) {
    activeId = id;
    compare = false;
    previewBitmap = null;
    const version = ++previewVersion;
    const photo = active();
    updateFilmState();
    refreshMetadata(true);
    queuePreview();
    if (!photo) return;
    decode(photo.file).then(image => {
      try {
        if (version !== previewVersion) return;
        previewBitmap = reduced(image, 1750);
        queuePreview();
      } finally { image.close?.(); }
    }).catch(error => {
      if (version === previewVersion) notify(`${photo.file.name} · ${error.message}`);
    });
  }
  function makeThumb(photo) {
    const tile = document.createElement('div');
    tile.className = 'film-item';
    tile.dataset.id = photo.id;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', `预览 ${photo.file.name}`);
    button.addEventListener('click', () => selectPhoto(photo.id));
    const image = new Image();
    image.src = photo.thumb;
    image.alt = '';
    const name = document.createElement('span');
    name.className = 'thumb-name';
    name.textContent = photo.demo ? '示例 · Dolomites' : photo.file.name;
    name.title = photo.file.name;
    button.append(image, name);
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.setAttribute('aria-label', `勾选 ${photo.file.name}`);
    check.addEventListener('change', () => {
      if (check.checked) selected.add(photo.id);
      else selected.delete(photo.id);
      updateFilmState();
    });
    tile.append(button, check);
    return tile;
  }
  function refreshFilm() {
    $('#film-items').replaceChildren(...[...photos.values()].map(makeThumb));
    updateFilmState();
  }
  function updateFilmState() {
    const all = photos.size > 0 && selected.size === photos.size;
    $('#file-count').textContent = photos.size;
    $('#selection-count').textContent = selected.size ? `已选 ${selected.size} 张` : '';
    $('#select-all').textContent = all ? '取消全选' : '全选';
    $('#select-all').disabled = !photos.size;
    $('#remove-selected').disabled = !selected.size;
    $('#open-export').disabled = !photos.size;
    if (dialog.open && !exportRun) updateBatchHint();
    for (const tile of $$('.film-item')) {
      const id = Number(tile.dataset.id);
      tile.classList.toggle('active', id === activeId);
      tile.firstChild.setAttribute('aria-pressed', id === activeId);
      tile.lastChild.checked = selected.has(id);
    }
  }
  $('#select-all').addEventListener('click', () => {
    const all = selected.size === photos.size;
    selected.clear();
    if (!all) for (const id of photos.keys()) selected.add(id);
    updateFilmState();
  });
  $('#remove-selected').addEventListener('click', () => {
    for (const id of selected) dropPhoto(id);
    refreshFilm();
    if (!active()) selectPhoto(photos.keys().next().value ?? 0);
  });

  async function importFiles(files) {
    let added = 0;
    const failures = [];
    for (const file of files) {
      if (!file.size || /\.svgz?$/i.test(file.name) || file.type === 'image/svg+xml') {
        failures.push(`${file.name} · 请选择栅格图片。`);
        continue;
      }
      try {
        const photo = await makePhoto(nextId++, file);
        const first = ![...photos.values()].some(item => !item.demo);
        if (first) for (const item of photos.values()) if (item.demo) dropPhoto(item.id);
        photos.set(photo.id, photo);
        selected.add(photo.id);
        $('#film-items').append(makeThumb(photo));
        if (first || !active()) { refreshFilm(); selectPhoto(photo.id); }
        else updateFilmState();
        added++;
      } catch (error) { failures.push(`${file.name} · ${error.message}`); }
    }
    notify([added ? `已导入 ${added} 张照片` : '', failures.length ? `${failures.length} 张导入失败。${failures[0]}` : ''].filter(Boolean).join(' · '));
  }
  function enqueueFiles(files) {
    const chosen = [...files];
    if (chosen.length) {
      sampleAllowed = false;
      queuePreview();
      pendingImports = pendingImports.then(() => importFiles(chosen));
    }
  }
  $('#files').addEventListener('change', event => {
    enqueueFiles(event.target.files);
    event.target.value = '';
  });
  for (const event of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    $('.preview-card').addEventListener(event, e => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      if (event === 'dragenter') dragDepth++;
      if (event === 'dragleave') dragDepth = Math.max(0, dragDepth - 1);
      if (event === 'drop') { dragDepth = 0; enqueueFiles(e.dataTransfer.files); }
      if (event === 'dragover') e.dataTransfer.dropEffect = 'copy';
      $('#drop-target').hidden = !dragDepth;
    });
  }

  const preview = $('#preview');
  function queuePreview() {
    if (!previewFrame) previewFrame = requestAnimationFrame(showPreview);
  }
  function fitPreview() {
    if (preview.hidden) return;
    const area = $('#stage-fit');
    const scale = Math.min(area.clientWidth / preview.width, area.clientHeight / preview.height);
    preview.style.width = `${Math.floor(preview.width * scale)}px`;
    preview.style.height = `${Math.floor(preview.height * scale)}px`;
  }
  function showPreview() {
    previewFrame = 0;
    const photo = active();
    const ready = Boolean(photo && previewBitmap);
    const placeholder = !ready && loadingSample && sampleAllowed;
    preview.hidden = !ready;
    $('#sample-placeholder').hidden = !placeholder;
    $('#preview-empty').hidden = ready || placeholder;
    $('#empty-text').textContent = photo ? '正在准备预览…' : '拖放相片到这里';
    $('#active-name').textContent = photo?.file.name || (placeholder ? 'Dolomites.jpg' : '尚未导入照片');
    $('#compare').disabled = !ready;
    $('#compare').setAttribute('aria-pressed', compare);
    $('#compare span').textContent = compare ? '返回效果' : '查看原图';
    $('#preview-label').textContent = compare ? '原图' : '实时预览';
    $('#preview-dimensions').textContent = '—';
    if (!ready) return;

    const previewSettings = compare ? { ...settings, frame: 'none', watermark: 'off', format: 'image/png' } : settings;
    const { w, h } = photo;
    const maximum = compare ? Infinity : settings.resolution || Infinity;
    const longEdge = Math.min(maximum, 1640, Math.max(1050, $('#stage-fit').clientWidth * devicePixelRatio));
    const meta = metadata(photo);
    render.render(preview, previewBitmap, photo, previewSettings, meta, longEdge, domCanvas, logoFor(meta, previewSettings));
    const resized = render.outputGeometry({ w, h }, previewSettings, maximum);
    $('#preview-dimensions').textContent = `${resized.width} × ${resized.height} px`;
    fitPreview();
  }
  new ResizeObserver(fitPreview).observe($('#stage-fit'));
  $('#compare').addEventListener('click', () => { compare = !compare; queuePreview(); });
  $('#fullscreen').addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $('.preview-card').requestFullscreen();
    } catch { notify('当前浏览器无法进入全屏预览。'); }
  });

  for (const [key, label, hint] of META_FIELDS) {
    const row = document.createElement('label');
    row.className = ['date', 'lens', 'location'].includes(key) ? 'field wide' : 'field';
    row.innerHTML = `<div><span>${label}</span><span class="meta-source"></span></div><input type="text" name="${key}" maxlength="${key === 'location' ? 180 : 100}" placeholder="${hint}">`;
    $('#meta-grid').append(row);
  }
  function refreshMetadata(clearInputs) {
    const photo = active();
    const info = photo ? metadata(photo) : {};
    $('#metadata-summary').textContent = photo
      ? `${photo.demo ? '示例数据' : Object.keys(photo.exif).length ? `读取 ${Object.keys(photo.exif).length} 项 EXIF` : '无可用 EXIF'} · ${photo.file.name}` : '请先导入照片';
    $('#metadata-form button[type="submit"]').disabled = !photo;
    $('#clear-meta').disabled = !photo || !Object.keys(photo.manual).length;
    for (const [key, , hint] of META_FIELDS) {
      const input = $('#metadata-form').elements.namedItem(key);
      if (clearInputs) input.value = '';
      input.placeholder = info[key] || hint;
      input.title = info[key] || '';
      input.closest('.field').querySelector('.meta-source').textContent = photo?.manual[key] ? '手动' : photo?.exif[key] ? (photo.demo ? '示例' : 'EXIF') : '';
    }
  }
  function targets(mode) {
    if (mode === 'all') return [...photos.values()];
    if (mode === 'selected') return [...photos.values()].filter(photo => selected.has(photo.id));
    return active() ? [active()] : [];
  }
  $('#metadata-form').addEventListener('submit', event => {
    event.preventDefault();
    const chosen = targets($('#metadata-target').value);
    if (!chosen.length) { notify('请在照片队列中勾选要修改的照片。'); return; }
    const draft = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    if (!Object.keys(draft).length) { notify('请先填写要应用的拍摄信息。'); return; }
    const overwrite = $('#overwrite-meta').checked;
    let changed = 0;
    for (const photo of chosen) {
      const info = metadata(photo);
      let edited = false;
      for (const [key, value] of Object.entries(draft)) {
        if ((overwrite || !info[key]) && info[key] !== value) { photo.manual[key] = value; edited = true; }
      }
      if (edited) changed++;
    }
    refreshMetadata(Boolean(changed));
    queuePreview();
    notify(changed ? `已更新 ${changed} 张照片的拍摄信息` : '所填字段已有值。勾选覆盖后即可修改。');
  });
  $('#clear-meta').addEventListener('click', () => {
    if (!active()) return;
    active().manual = {};
    refreshMetadata(true);
    queuePreview();
    notify('已清除当前照片的手动值');
  });

  function exportWorker() {
    const engine = makeRenderer();
    self.onmessage = async ({ data: { file, photo, settings, meta, logo } }) => {
      let image;
      const canvas = new OffscreenCanvas(1, 1);
      try {
        image = await createImageBitmap(file);
        engine.render(canvas, image, photo, settings, meta, settings.resolution || Infinity, (w, h) => new OffscreenCanvas(w, h), logo);
        const blob = await canvas.convertToBlob({ type: settings.format, quality: settings.quality / 100 });
        if (blob.type !== settings.format) throw new Error('浏览器无法编码此格式。');
        self.postMessage({ blob });
      } catch (error) { self.postMessage({ error: error.message }); }
      finally { logo?.image.close(); image?.close(); canvas.width = 0; }
    };
  }
  function stopWorker(reason) {
    worker?.terminate();
    worker = null;
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    workerUrl = '';
    workerRequest?.reject(reason);
    workerRequest = null;
  }
  function requestExport(message, transfer) {
    if (!worker) {
      const script = `${makeRenderer.toString()}\n(${exportWorker.toString()})();`;
      workerUrl = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
      worker = new Worker(workerUrl);
      worker.addEventListener('error', () => {
        workerUnavailable = true;
        stopWorker(new Error('后台导出不可用。'));
      });
      worker.addEventListener('message', ({ data }) => {
        const request = workerRequest;
        workerRequest = null;
        if (data.error) request?.reject(new Error(data.error));
        else request?.resolve(data.blob);
      });
    }
    return new Promise((resolve, reject) => {
      workerRequest = { resolve, reject };
      worker.postMessage(message, transfer);
    });
  }
  async function exportPhoto(job, options, run) {
    const { file, w, h, meta } = job;
    const logo = logoFor(meta, options);
    await logo?.ready;
    if (run.cancelled) throw new Error('导出已取消。');
    if (!workerUnavailable && typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined') {
      let bitmap;
      try {
        bitmap = logo?.image ? await createImageBitmap(logo.image) : null;
        if (run.cancelled) throw new Error('导出已取消。');
        return await requestExport({ file, photo: { w, h }, settings: options, meta,
          logo: bitmap ? { brand: logo.brand, image: bitmap } : null }, bitmap ? [bitmap] : []);
      }
      catch (error) {
        if (run.cancelled) throw error;
        if (!worker) workerUnavailable = true;
      } finally { bitmap?.close(); }
    }
    if (run.cancelled) throw new Error('导出已取消。');
    await tick();
    const image = await decode(file);
    const canvas = domCanvas(1, 1);
    try {
      render.render(canvas, image, { w, h }, options, meta, options.resolution || Infinity, domCanvas, logo);
      return await encode(canvas, options.format, options.quality / 100);
    } finally { image.close?.(); canvas.width = 0; }
  }
  function outputName(file, options, used) {
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[options.format];
    const stem = file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 145) || 'Photo';
    let name = `${stem}-PhotoAlbum.${extension}`;
    for (let index = 2; used.has(name.toLowerCase()); index++) name = `${stem}-PhotoAlbum-${index}.${extension}`;
    used.add(name.toLowerCase());
    return name;
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  const dialog = $('#export-dialog');
  const exportForm = $('#export-form');
  const exportTarget = $('#export-target');
  const exportMethod = $('#export-method');
  const sharePhotos = $('#share-photos');
  const downloadPhotos = $('#download-photos');
  const preparedFeedback = $('#prepared-feedback');
  let preparedFiles = [];
  function updateBatchHint() {
    const hint = $('#batch-export-hint');
    const mode = exportTarget.value;
    hint.hidden = mode === 'active';
    const count = mode === 'all' ? photos.size : selected.size;
    hint.textContent = hint.hidden ? '' : `当前范围 ${count} 张，单次批量导出最多 ${maxBatchPhotos} 张。`;
  }
  function updateExportOptions() {
    const batch = exportTarget.value !== 'active';
    $('#export-method-row').hidden = !batch;
    $('#start-export span').textContent = batch && exportMethod.value === 'files' ? '准备照片' : '下载';
    updateBatchHint();
  }
  function showPreparedFiles(files) {
    preparedFiles = files;
    const ready = files.length > 0;
    const canShare = ready && typeof navigator.share === 'function'
      && typeof navigator.canShare === 'function' && navigator.canShare({ files });
    $('#prepared-photos').hidden = !ready;
    $('#start-export').hidden = ready;
    $('#cancel-export').textContent = ready ? '关闭' : '取消';
    sharePhotos.hidden = !canShare;
    sharePhotos.disabled = false;
    preparedFeedback.textContent = canShare ? '在系统菜单中选择「存储图像」或「保存到相册」（如有提供）。' : '';
    $('#individual-photos').open = false;
    $('#photo-download-list').replaceChildren(...files.map(file => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-button';
      button.textContent = file.name;
      button.addEventListener('click', () => download(file, file.name));
      item.append(button);
      return item;
    }));
    if (ready) (canShare ? sharePhotos : downloadPhotos).focus();
  }
  sharePhotos.addEventListener('click', async () => {
    const files = preparedFiles;
    if (!files.length || sharePhotos.disabled) return;
    sharePhotos.disabled = true;
    try {
      await navigator.share({ files });
      if (files === preparedFiles) preparedFeedback.textContent = '照片已交给系统处理。';
    } catch (error) {
      if (files === preparedFiles && error.name !== 'AbortError') {
        preparedFeedback.textContent = '系统未能分享这批照片。可以下载图片，或减少张数后重试。';
      }
    } finally {
      if (files === preparedFiles) sharePhotos.disabled = false;
    }
  });
  downloadPhotos.addEventListener('click', () => {
    for (const file of preparedFiles) download(file, file.name);
    preparedFeedback.textContent = '已请求下载。如果浏览器限制多文件下载，请使用下方的「逐张下载」。';
  });
  const closeExport = () => {
    if (exportRun) {
      exportRun.cancelled = true;
      stopWorker(new Error('导出已取消。'));
    } else dialog.close();
  };
  $('#open-export').addEventListener('click', () => {
    exportTarget.value = selected.size > 1 ? 'selected' : 'active';
    $('#export-progress').hidden = true;
    showExportErrors([]);
    updateExportOptions();
    dialog.showModal();
  });
  exportForm.addEventListener('change', () => {
    if (exportRun) return;
    $('#export-progress').hidden = true;
    updateExportOptions();
    showPreparedFiles([]);
    showExportErrors([]);
  });
  $('#close-export').addEventListener('click', closeExport);
  $('#cancel-export').addEventListener('click', closeExport);
  dialog.addEventListener('cancel', event => {
    if (!exportRun) return;
    event.preventDefault();
    closeExport();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) showPreparedFiles([]);
  });

  function showExportErrors(errors) {
    $('#export-errors').replaceChildren(...errors.map(text => Object.assign(document.createElement('p'), { textContent: text })));
    $('#export-errors').hidden = !errors.length;
  }
  async function processExport(method, options, jobs, run) {
    const archive = method === 'zip' ? makeZip() : null;
    const files = [];
    const names = new Set();
    const errors = [];
    let exported = 0;
    const progress = $('#progress');
    progress.max = jobs.length;
    progress.value = 0;
    $('#export-progress').hidden = false;
    showExportErrors([]);
    for (const [index, job] of jobs.entries()) {
      if (run.cancelled) break;
      $('#progress-label').textContent = `正在处理 ${index + 1} / ${jobs.length} · ${job.file.name}`;
      try {
        const blob = await exportPhoto(job, options, run);
        if (run.cancelled) break;
        const name = outputName(job.file, options, names);
        if (archive) await archive.add(name, blob);
        else if (method === 'files') files.push(new File([blob], name, { type: blob.type }));
        else download(blob, name);
        exported++;
      } catch (error) {
        if (run.cancelled) break;
        errors.push(`${job.file.name} · ${error.message}`);
        if (error.code === 'ZIP_LIMIT') break;
      }
      progress.value = index + 1;
    }
    if (run.cancelled) {
      $('#progress-label').textContent = '导出已取消';
      return;
    }
    if (archive && exported) download(archive.finish(), 'PhotoAlbum.zip');
    const result = method === 'files' ? '已准备' : '已导出';
    $('#progress-label').textContent = exported ? `${result} ${exported} / ${jobs.length} 张照片` : '导出失败';
    showExportErrors(errors);
    if (files.length) showPreparedFiles(files);
    else if (exported && !errors.length) { dialog.close(); notify(`已导出 ${exported} 张照片`); }
  }
  exportForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (exportRun) return;
    const mode = exportTarget.value;
    const chosen = targets(mode);
    if (!chosen.length) { showExportErrors(['请在照片队列中勾选要导出的照片。']); return; }
    if (chosen.length > maxBatchPhotos) {
      showExportErrors([`本次选择了 ${chosen.length} 张照片。请在照片队列中每次勾选至多 ${maxBatchPhotos} 张，分批导出。`]);
      return;
    }
    const jobs = chosen.map(({ file, w, h, ...photo }) => ({ file, w, h, meta: metadata(photo) }));
    const method = mode === 'active' ? 'single' : exportMethod.value;
    showPreparedFiles([]);
    const run = { cancelled: false };
    exportRun = run;
    const disabledWhileRunning = $$('#export-form select, #export-form input, #start-export');
    for (const control of disabledWhileRunning) control.disabled = true;
    try { await processExport(method, { ...settings }, jobs, run); }
    catch (error) { showExportErrors([error.message]); }
    finally {
      exportRun = null;
      stopWorker(new Error('导出结束。'));
      for (const control of disabledWhileRunning) control.disabled = false;
      updateBatchHint();
    }
  });

  async function loadSample() {
    if (!loadingSample) { queuePreview(); return; }
    try {
      const image = new Image();
      image.src = sampleUrl;
      await image.decode();
      if (!sampleAllowed || photos.size) return;
      const string = atob(sampleUrl.slice(sampleUrl.indexOf(',') + 1));
      const data = Uint8Array.from(string, char => char.charCodeAt(0));
      const file = new File([data], 'Dolomites.jpg', { type: 'image/jpeg' });
      const id = nextId++;
      const exif = { make: 'SONY', model: 'ILCE-7M4', lens: 'FE 24-105mm F4 G OSS', date: '2025:11:07 16:44:51',
        focal: '35', aperture: '4', shutter: '1/250', iso: '100' };
      photos.set(id, { id, file, exif, manual: {}, demo: true, w: image.width, h: image.height, thumb: sampleUrl });
      activeId = id;
      previewBitmap = reduced(image, 1750);
      refreshFilm();
      refreshMetadata(true);
    } finally {
      loadingSample = false;
      queuePreview();
    }
  }
  updateControls();
  refreshFilm();
  refreshMetadata(true);
  loadSample().catch(() => {});
})();
