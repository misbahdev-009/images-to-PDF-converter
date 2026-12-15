(() => {
  'use strict';
  const MAX_FILES = 50, MAX_MB = 15;
  const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const $ = (id) => document.getElementById(id);
  const el = { drop: $('drop'), file: $('file'), bar: $('bar'), count: $('count'), clear: $('clear'), grid: $('grid'),
    convert: $('convert'), progress: $('progress'), result: $('result'), info: $('resultInfo'), dl: $('download'),
    size: $('pageSize'), margin: $('margin'), quality: $('quality'), fname: $('fname'), preview: $('pagePreview'),
    label: $('pageLabel'), orient: document.querySelector('#orientField .seg'), toasts: $('toasts') };

  let items = [];      // { id, file, url }
  let nextId = 1, dragId = null, resultUrl = null, busy = false;

  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  const orientation = () => document.querySelector('input[name="orientation"]:checked').value;

  function toast(msg, error) {
    const t = document.createElement('div');
    t.className = 'toast' + (error ? ' error' : '');
    t.textContent = msg;
    el.toasts.appendChild(t);
    setTimeout(() => t.remove(), 4500);
  }

  function addFiles(list) {
    const rejected = [];
    for (const file of list) {
      if (items.length >= MAX_FILES) { toast(`Maximum ${MAX_FILES} images per PDF.`, true); break; }
      if (!TYPES.includes(file.type)) { rejected.push(`${file.name} (not JPG, PNG or WEBP)`); continue; }
      if (file.size > MAX_MB * 1048576) { rejected.push(`${file.name} (over ${MAX_MB} MB)`); continue; }
      items.push({ id: nextId++, file, url: URL.createObjectURL(file) });
    }
    if (rejected.length) toast('Skipped: ' + rejected.join(', '), true);
    clearResult();
    render();
  }

  function removeItem(id) {
    const i = items.findIndex((x) => x.id === id);
    if (i < 0) return;
    URL.revokeObjectURL(items[i].url);
    items.splice(i, 1);
    clearResult();
    render();
  }

  function move(from, to) {
    if (to < 0 || to >= items.length || from === to) return;
    items.splice(to, 0, items.splice(from, 1)[0]);
    clearResult();
    render();
  }

  function render() {
    el.grid.textContent = '';
    items.forEach((it, i) => {
      const li = document.createElement('li');
      li.className = 'card';
      li.draggable = true;
      li.dataset.id = it.id;

      const img = document.createElement('img');
      img.className = 'thumb'; img.src = it.url; img.alt = `Preview of ${it.file.name}`; img.loading = 'lazy';
      const num = document.createElement('span'); num.className = 'num'; num.textContent = i + 1;
      const meta = document.createElement('div'); meta.className = 'meta';
      const name = document.createElement('b'); name.textContent = it.file.name; name.title = it.file.name;
      const size = document.createElement('span'); size.textContent = fmtSize(it.file.size);
      meta.append(name, size);

      const actions = document.createElement('div'); actions.className = 'actions';
      const mk = (txt, label, cls, fn, disabled) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'icon ' + (cls || ''); b.textContent = txt;
        b.setAttribute('aria-label', label); b.disabled = !!disabled; b.addEventListener('click', fn);
        return b;
      };
      actions.append(
        mk('←', `Move ${it.file.name} earlier`, '', () => move(i, i - 1), i === 0),
        mk('→', `Move ${it.file.name} later`, '', () => move(i, i + 1), i === items.length - 1),
        mk('✕', `Remove ${it.file.name}`, 'del', () => removeItem(it.id))
      );
      li.append(img, num, meta, actions);

      li.addEventListener('dragstart', (e) => { dragId = it.id; li.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(it.id)); });
      li.addEventListener('dragend', () => { dragId = null; li.classList.remove('dragging'); document.querySelectorAll('.target').forEach((n) => n.classList.remove('target')); });
      li.addEventListener('dragover', (e) => { if (dragId === null) return; e.preventDefault(); li.classList.add('target'); });
      li.addEventListener('dragleave', () => li.classList.remove('target'));
      li.addEventListener('drop', (e) => {
        if (dragId === null) return;
        e.preventDefault();
        move(items.findIndex((x) => x.id === dragId), i);
      });
      el.grid.appendChild(li);
    });

    el.bar.hidden = items.length === 0;
    el.count.textContent = `${items.length} image${items.length === 1 ? '' : 's'}`;
    el.convert.disabled = items.length === 0 || busy;
  }

  function updatePreview() {
    const sizes = { a4: [210, 297, 'A4'], a3: [297, 420, 'A3'], a5: [148, 210, 'A5'], letter: [216, 279, 'Letter'], legal: [216, 356, 'Legal'], fit: [4, 3, 'Fit'] };
    const [w, h, name] = sizes[el.size.value];
    const fit = el.size.value === 'fit';
    const o = orientation();
    const landscape = fit || o === 'landscape';
    el.preview.style.aspectRatio = landscape ? `${Math.max(w, h)} / ${Math.min(w, h)}` : `${w} / ${h}`;
    el.preview.style.height = landscape ? '90px' : '120px';
    el.label.textContent = fit ? 'Fit' : name + (o === 'auto' ? ' · auto' : '');
    el.orient.classList.toggle('off', fit);
  }

  function clearResult() {
    el.result.hidden = true;
    if (resultUrl) { URL.revokeObjectURL(resultUrl); resultUrl = null; }
  }

  function convert() {
    if (!items.length || busy) return;
    busy = true; clearResult(); render();
    el.progress.hidden = false;
    const bar = el.progress.firstElementChild; bar.style.width = '0';
    el.progress.classList.remove('busy');

    const fd = new FormData();
    fd.append('pageSize', el.size.value);
    fd.append('orientation', orientation());
    fd.append('margin', el.margin.value);
    fd.append('quality', el.quality.value);
    items.forEach((it) => fd.append('images', it.file, it.file.name));

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/convert');
    xhr.responseType = 'blob';
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) bar.style.width = Math.round((e.loaded / e.total) * 100) + '%'; };
    xhr.upload.onload = () => el.progress.classList.add('busy'); // server is building the PDF
    const done = () => { busy = false; el.progress.hidden = true; render(); };
    xhr.onerror = () => { done(); toast('Network error. Check your connection and try again.', true); };
    xhr.onload = async () => {
      if (xhr.status === 200) {
        const name = (el.fname.value.trim().replace(/[^\w\- ]+/g, '').slice(0, 60) || 'images') + '.pdf';
        resultUrl = URL.createObjectURL(xhr.response);
        el.dl.href = resultUrl; el.dl.download = name;
        el.info.textContent = `${items.length} page${items.length === 1 ? '' : 's'} · ${fmtSize(xhr.response.size)}`;
        done();
        el.result.hidden = false;
        el.dl.focus();
      } else {
        let msg = 'Could not create the PDF.';
        try { msg = JSON.parse(await xhr.response.text()).error || msg; } catch { /* keep default */ }
        done(); toast(msg, true);
      }
    };
    xhr.send(fd);
  }

  // Events
  el.drop.addEventListener('click', () => el.file.click());
  el.drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.file.click(); } });
  el.file.addEventListener('change', () => { addFiles([...el.file.files]); el.file.value = ''; });
  ['dragenter', 'dragover'].forEach((t) => el.drop.addEventListener(t, (e) => { e.preventDefault(); el.drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => el.drop.addEventListener(t, (e) => { e.preventDefault(); el.drop.classList.remove('over'); }));
  el.drop.addEventListener('drop', (e) => addFiles([...e.dataTransfer.files]));
  // Stop the browser opening files dropped outside the drop zone
  window.addEventListener('dragover', (e) => { if (dragId === null) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (dragId === null) e.preventDefault(); });
  el.clear.addEventListener('click', () => { items.forEach((i) => URL.revokeObjectURL(i.url)); items = []; clearResult(); render(); });
  el.convert.addEventListener('click', convert);
  [el.size, el.margin, el.quality].forEach((n) => n.addEventListener('change', clearResult));
  el.size.addEventListener('change', updatePreview);
  document.querySelectorAll('input[name="orientation"]').forEach((r) => r.addEventListener('change', () => { updatePreview(); clearResult(); }));

  updatePreview();
  render();
})();
