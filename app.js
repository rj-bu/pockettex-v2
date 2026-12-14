'use strict';
/* PocketTeX v2 – offline, Overleaf-style LaTeX editor for iPad (PWA). */

const $ = (s) => document.querySelector(s);
const TEXT_EXT = /\.(tex|bib|sty|cls|bst|txt|md|csv|dat|py|tikz|def|cfg|bbx|cbx|lbx|clo|ist)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp)$/i;
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
const { view: V, state: S, commands: C, search: SR, autocomplete: AC, language: L, lint: LN, highlight: H } = CM;

/* ---------- Storage (IndexedDB) ---------- */
const db = {
  _p: null,
  open() {
    return this._p ||= new Promise((res, rej) => {
      const r = indexedDB.open('pockettex', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('projects', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const d = await this.open();
    return new Promise((res, rej) => {
      const t = d.transaction('projects', mode);
      const out = fn(t.objectStore('projects'));
      t.oncomplete = () => res(out && out.result);
      t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx('readonly', (s) => s.getAll()); },
  put(p) { return this.tx('readwrite', (s) => s.put(p)); },
  del(id) { return this.tx('readwrite', (s) => s.delete(id)); },
};
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

/* ---------- State ---------- */
let project = null;   // {id, name, main, files:{path: string|Uint8Array}, dirs:[], history:[], updated}
let curFile = null;
let engine = null;
let lastPdf = null;
let zoom = +(localStorage.getItem('zoom') || 0) || null; // null = fit width
let saveTimer = null, autoTimer = null, outlineTimer = null;
let issues = [];
const editorStates = new Map(); // path -> EditorState (keeps undo history per file)
const openDirs = new Set(JSON.parse(localStorage.getItem('openDirs') || '[]'));

const status = (msg, err = false) => { const s = $('#status'); s.textContent = msg; s.classList.toggle('err', err); };

/* ---------- Editor (CodeMirror 6) ---------- */
const hl = L.HighlightStyle.define([
  { tag: H.tags.keyword, color: '#7cb7ff' },            // \commands
  { tag: H.tags.tagName, color: '#7cb7ff' },
  { tag: H.tags.atom, color: '#e3b341' },
  { tag: H.tags.bracket, color: '#c792ea' },
  { tag: H.tags.comment, color: '#6a9955', fontStyle: 'italic' },
  { tag: H.tags.string, color: '#ce9178' },
  { tag: H.tags.number, color: '#b5cea8' },
  { tag: H.tags.variableName, color: '#9cdcfe' },
  { tag: H.tags.meta, color: '#c586c0' },
  { tag: H.tags.labelName, color: '#4ec9b0' },
]);
const darkTheme = V.EditorView.theme({
  '&': { color: '#e6e6e6', backgroundColor: '#1e1f22' },
  '.cm-content': { caretColor: '#fff' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#fff' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: '#264f78 !important' },
  '.cm-gutters': { backgroundColor: '#1e1f22', color: '#6e7681', border: 'none' },
  '.cm-activeLine': { backgroundColor: '#ffffff08' },
  '.cm-activeLineGutter': { backgroundColor: '#ffffff10' },
  '.cm-panels': { backgroundColor: '#26282c', color: '#e6e6e6' },
  '.cm-panels input, .cm-panels button': { fontSize: '14px' },
  '.cm-tooltip': { backgroundColor: '#2d2f34', border: '1px solid #3a3d42' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: '#264f78' },
  '.cm-searchMatch': { backgroundColor: '#e3b34155' },
  '.cm-matchingBracket': { backgroundColor: '#ffffff22', outline: '1px solid #ffffff44' },
}, { dark: true });

function wrapSelection(view, tpl) {
  const [before, after] = tpl.split('|');
  view.dispatch(view.state.changeByRange((r) => {
    const sel = view.state.sliceDoc(r.from, r.to);
    return {
      changes: { from: r.from, to: r.to, insert: before + sel + (after ?? '') },
      range: sel ? S.EditorSelection.range(r.from + before.length, r.from + before.length + sel.length)
                 : S.EditorSelection.cursor(r.from + before.length),
    };
  }));
  view.focus();
  return true;
}
function insertSnippet(view, tpl) {
  const pos = view.state.selection.main.from;
  const line = view.state.doc.lineAt(pos);
  const indent = /^\s*/.exec(line.text)[0];
  const text = tpl.replace(/\n/g, '\n' + indent);
  const cursor = text.indexOf('|');
  const ins = (line.text.trim() && pos !== line.from ? '\n' + indent : '') + text.replace('|', '');
  const off = ins.length - (text.length - 1) + cursor;
  view.dispatch({ changes: { from: pos, to: view.state.selection.main.to, insert: ins }, selection: { anchor: pos + off } });
  view.focus();
}

// Autocomplete: \commands, \begin{env}, \ref{label}, \cite{key}, file names
function latexCompletions(ctx) {
  const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos);
  let m;
  if ((m = /\\(?:[a-zA-Z]*ref|[cC]ref)\{([^}]*)$/.exec(before))) {
    return { from: ctx.pos - m[1].length, options: collectLabels(project.files).map((l) => ({ label: l, type: 'variable' })), validFor: /^[^}]*$/ };
  }
  if ((m = /\\(?:no)?cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]*)$/.exec(before))) {
    const part = m[1].split(',').pop().trimStart();
    return { from: ctx.pos - part.length, options: collectCites(project.files).map((c) => ({ label: c.key, detail: c.info.slice(0, 60), type: 'text' })), validFor: /^[^,}]*$/ };
  }
  if ((m = /\\(?:includegraphics|input|include|lstinputlisting|bibliography|addbibresource)(?:\[[^\]]*\])?\{([^}]*)$/.exec(before))) {
    const isGfx = /includegraphics/.test(m[0]);
    const files = Object.keys(project.files).filter((f) => isGfx ? /\.(png|jpe?g|pdf|eps)$/i.test(f) : !IMAGE_EXT.test(f));
    return { from: ctx.pos - m[1].length, options: files.map((f) => ({ label: /input|include\{/.test(m[0]) && !/lstinput/.test(m[0]) ? f.replace(/\.tex$/, '') : /bibliography\{/.test(m[0]) ? f.replace(/\.bib$/, '') : f, type: 'constant' })), validFor: /^[^}]*$/ };
  }
  if ((m = /\\begin\{([a-zA-Z*]*)$/.exec(before))) {
    return {
      from: ctx.pos - m[1].length,
      options: LATEX_ENVS.map((e) => ({
        label: e, type: 'type',
        apply: (view, c, from, to) => {
          const line = view.state.doc.lineAt(from);
          const indent = /^\s*/.exec(line.text)[0];
          const after = view.state.sliceDoc(to, to + 1) === '}' ? 1 : 0;
          const ins = `${e}}\n${indent}  \n${indent}\\end{${e}}`;
          view.dispatch({ changes: { from, to: to + after, insert: ins }, selection: { anchor: from + e.length + 2 + indent.length + 2 } });
        },
      })),
      validFor: /^[a-zA-Z*]*$/,
    };
  }
  if ((m = /\\([a-zA-Z]*)$/.exec(before)) && (m[1].length || ctx.explicit)) {
    return {
      from: ctx.pos - m[1].length,
      options: LATEX_COMMANDS.map((c) => {
        const name = c.replace(/[[{<(].*$/, '');
        const hasArgs = c.length > name.length;
        return {
          label: name, detail: hasArgs ? c.slice(name.length).replace(/\{\}/g, '{…}') : '', type: 'function',
          apply: hasArgs ? (view, comp, from, to) => {
            const rest = c.slice(name.length);
            const idx = rest.indexOf('{}') >= 0 ? rest.indexOf('{}') + 1 : rest.length;
            view.dispatch({ changes: { from, to, insert: name + rest }, selection: { anchor: from + name.length + idx } });
          } : name,
        };
      }),
      validFor: /^[a-zA-Z]*$/,
    };
  }
  return null;
}

const extensions = [
  V.lineNumbers(), V.highlightActiveLineGutter(), V.highlightSpecialChars(), C.history(), L.foldGutter(), V.drawSelection(),
  S.EditorState.allowMultipleSelections.of(true), L.indentOnInput(), L.bracketMatching(), AC.closeBrackets(),
  AC.autocompletion({ override: [latexCompletions], activateOnTyping: true, maxRenderedOptions: 60 }),
  V.highlightActiveLine(), SR.highlightSelectionMatches(), V.EditorView.lineWrapping,
  L.StreamLanguage.define(CM.stex), L.syntaxHighlighting(hl), darkTheme, LN.lintGutter(),
  V.keymap.of([
    { key: 'Mod-s', run: () => { compile(); return true; }, preventDefault: true },
    { key: 'Mod-Enter', run: () => { compile(); return true; } },
    { key: 'Mod-b', run: (v) => wrapSelection(v, '\\textbf{|}') },
    { key: 'Mod-i', run: (v) => wrapSelection(v, '\\textit{|}') },
    { key: 'Mod-/', run: C.toggleComment },
    ...AC.closeBracketsKeymap, ...AC.completionKeymap, ...SR.searchKeymap, ...C.historyKeymap, ...L.foldKeymap,
    C.indentWithTab, ...C.defaultKeymap,
  ]),
  L.indentUnit.of('  '),
  V.EditorView.updateListener.of((u) => { if (u.docChanged) onEdit(u.state.doc.toString()); }),
];
const editor = new V.EditorView({ parent: $('#editor'), state: S.EditorState.create({ doc: '', extensions }) });

function onEdit(text) {
  if (!curFile || typeof project.files[curFile] !== 'string') return;
  project.files[curFile] = text;
  scheduleSave();
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(() => { renderOutline(); updateWordCount(); }, 500);
  if ($('#autoCompile').checked) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => compile(true), 2500);
  }
}

/* ---------- Projects ---------- */
function newProject(kind) {
  const t = TEMPLATES[kind];
  return { id: crypto.randomUUID(), name: t.name, main: t.main, files: { ...t.files }, dirs: [], history: [], updated: Date.now() };
}
async function create(kind) { const p = newProject(kind); await db.put(p); return p; }

async function openProject(p) {
  p.dirs ||= []; p.history ||= [];
  project = p;
  editorStates.clear();
  localStorage.setItem('lastProject', p.id);
  $('#projName').textContent = p.name;
  lastPdf = null; issues = [];
  $('#pdfView').innerHTML = '<p class="hint">Press Compile (⌘S) to see your PDF.</p>';
  renderIssues();
  openFile(p.files[p.main] !== undefined ? p.main : Object.keys(p.files)[0]);
  renderOutline();
}
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 600); }
async function saveNow() {
  clearTimeout(saveTimer);
  if (!project) return;
  project.updated = Date.now();
  await db.put(project);
}

/* ---------- File tree with folders ---------- */
function allDirs() {
  const d = new Set(project.dirs);
  for (const f of Object.keys(project.files)) {
    const parts = f.split('/'); parts.pop();
    for (let i = 1; i <= parts.length; i++) d.add(parts.slice(0, i).join('/'));
  }
  return [...d].sort();
}
let selectedDir = '';
function renderTree() {
  const ul = $('#fileTree');
  ul.innerHTML = '';
  const dirs = allDirs();
  const add = (dir, depth) => {
    const subdirs = dirs.filter((d) => d.split('/').slice(0, -1).join('/') === dir && d !== dir);
    const files = Object.keys(project.files).filter((f) => f.split('/').slice(0, -1).join('/') === dir).sort();
    for (const d of subdirs) {
      const li = document.createElement('li');
      const open = openDirs.has(d);
      li.className = 'dir' + (selectedDir === d ? ' active' : '');
      li.style.paddingLeft = 10 + depth * 14 + 'px';
      li.textContent = (open ? '▾ 📂 ' : '▸ 📁 ') + d.split('/').pop();
      li.onclick = () => {
        open ? openDirs.delete(d) : openDirs.add(d);
        selectedDir = d;
        localStorage.setItem('openDirs', JSON.stringify([...openDirs]));
        renderTree();
      };
      ul.appendChild(li);
      if (open) add(d, depth + 1);
    }
    for (const f of files) {
      const li = document.createElement('li');
      li.className = (f === curFile ? 'active' : '') + (f === project.main ? ' main' : '');
      li.style.paddingLeft = 10 + depth * 14 + 'px';
      const icon = IMAGE_EXT.test(f) || /\.pdf$/i.test(f) ? '🖼 ' : /\.bib$/i.test(f) ? '📚 ' : /\.tex$/i.test(f) ? '📄 ' : '📎 ';
      li.textContent = icon + f.split('/').pop();
      li.title = f;
      li.onclick = () => { selectedDir = dir; openFile(f); };
      ul.appendChild(li);
    }
  };
  add('', 0);
}

function openFile(f, line) {
  if (curFile && typeof project.files[curFile] === 'string') editorStates.set(curFile, editor.state);
  curFile = f;
  const v = project.files[f];
  const isText = typeof v === 'string';
  $('#editor').hidden = !isText;
  $('#toolbar').hidden = !isText;
  $('#imageView').hidden = isText;
  $('#curFile').textContent = f || '—';
  if (isText) {
    let st = editorStates.get(f);
    if (!st || st.doc.toString() !== v) st = S.EditorState.create({ doc: v, extensions });
    editor.setState(st);
    applyDiagnostics();
    if (line) gotoLine(line);
  } else if (v) {
    const iv = $('#imageView');
    iv.innerHTML = '';
    const type = /\.svg$/i.test(f) ? 'image/svg+xml' : /\.pdf$/i.test(f) ? 'application/pdf' : 'image/' + f.split('.').pop().replace('jpg', 'jpeg');
    const url = URL.createObjectURL(new Blob([v], { type }));
    if (/\.pdf$/i.test(f)) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = `PDF file, ${(v.length / 1024).toFixed(0)} KB – use it with \\includegraphics.`; iv.appendChild(p); }
    else { const img = new Image(); img.src = url; iv.appendChild(img); }
  }
  updateWordCount();
  renderTree();
}
function gotoLine(line) {
  const n = Math.max(1, Math.min(line, editor.state.doc.lines));
  const pos = editor.state.doc.line(n).from;
  editor.dispatch({ selection: { anchor: pos }, effects: V.EditorView.scrollIntoView(pos, { y: 'center' }) });
  editor.focus();
}
function updateWordCount() {
  const v = project && project.files[curFile];
  $('#wordCount').textContent = typeof v === 'string' && /\.tex$/i.test(curFile) ? `${wordCount(v)} words` : '';
}

const askPath = (msg, def) => {
  const p = prompt(msg, def);
  return p ? p.trim().replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/') : null;
};
$('#btnNewFile').onclick = () => {
  const name = askPath('New file name (e.g. sections/intro.tex)', selectedDir ? selectedDir + '/' : '');
  if (!name) return;
  if (project.files[name] !== undefined) return alert('A file with that name already exists.');
  project.files[name] = '';
  const parts = name.split('/'); parts.pop();
  for (let i = 1; i <= parts.length; i++) openDirs.add(parts.slice(0, i).join('/'));
  openFile(name); scheduleSave();
};
$('#btnNewFolder').onclick = () => {
  const name = askPath('New folder name (e.g. figures)', selectedDir ? selectedDir + '/' : '');
  if (!name) return;
  if (!project.dirs.includes(name)) project.dirs.push(name);
  openDirs.add(name); selectedDir = name;
  renderTree(); scheduleSave();
};
$('#btnRename').onclick = () => {
  if (!curFile) return;
  const name = askPath('Rename or move file to:', curFile);
  if (!name || name === curFile) return;
  if (project.files[name] !== undefined) return alert('A file with that name already exists.');
  project.files[name] = project.files[curFile];
  delete project.files[curFile];
  editorStates.delete(curFile);
  if (project.main === curFile) project.main = name;
  curFile = null;
  openFile(name); scheduleSave(); renderOutline();
};
$('#btnDelFile').onclick = () => {
  if (selectedDir && !curFile) return;
  if (!curFile) return;
  if (curFile === project.main) return alert('This is the main document. Set another file as main (★) first.');
  if (!confirm(`Delete ${curFile}?`)) return;
  delete project.files[curFile];
  editorStates.delete(curFile);
  curFile = null;
  openFile(project.main); scheduleSave(); renderOutline();
};
$('#btnSetMain').onclick = () => {
  if (!/\.tex$/i.test(curFile || '')) return alert('The main document must be a .tex file.');
  project.main = curFile; renderTree(); renderOutline(); scheduleSave();
  status(`Main document: ${curFile}`);
};
$('#btnImport').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async (e) => {
  for (const file of e.target.files) {
    if (/\.zip$/i.test(file.name)) await mergeZip(file, project);
    else project.files[(selectedDir ? selectedDir + '/' : '') + file.name] = await readFile(file);
  }
  e.target.value = '';
  renderTree(); renderOutline(); await saveNow();
};
async function readFile(file) {
  return TEXT_EXT.test(file.name) ? await file.text() : new Uint8Array(await file.arrayBuffer());
}

/* ---------- Toolbar ---------- */
document.querySelectorAll('#toolbar [data-wrap]').forEach((b) => b.onclick = () => wrapSelection(editor, b.dataset.wrap));
document.querySelectorAll('#toolbar [data-snippet]').forEach((b) => b.onclick = () => insertSnippet(editor, SNIPPETS[b.dataset.snippet]));
$('#btnSearch').onclick = () => { SR.openSearchPanel(editor); };

/* ---------- Outline ---------- */
function renderOutline() {
  const ul = $('#outline');
  ul.innerHTML = '';
  if (!project) return;
  for (const o of outlineOf(project.files, project.main)) {
    const li = document.createElement('li');
    li.className = 'l' + o.level;
    li.textContent = (o.level === 3 ? '▭ ' : '') + o.title;
    li.onclick = () => openFile(o.file, o.line);
    ul.appendChild(li);
  }
}

/* ---------- Zip import / export ---------- */
async function mergeZip(file, p) {
  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((z) => !z.dir && !z.name.startsWith('__MACOSX') && !/(^|\/)\./.test(z.name));
  const tops = new Set(entries.map((z) => z.name.split('/')[0]));
  const strip = tops.size === 1 && entries.every((z) => z.name.includes('/')) ? [...tops][0].length + 1 : 0;
  for (const z of entries) {
    const path = z.name.slice(strip);
    p.files[path] = TEXT_EXT.test(path) ? await z.async('string') : await z.async('uint8array');
  }
  return p;
}
async function exportZip() {
  await saveNow();
  const zip = new JSZip();
  for (const [k, v] of Object.entries(project.files)) zip.file(k, v);
  for (const d of project.dirs) zip.folder(d);
  if (lastPdf) zip.file(project.main.replace(/\.tex$/i, '.pdf'), lastPdf);
  download(await zip.generateAsync({ type: 'blob' }), `${safeName(project.name)}.zip`);
}
const safeName = (s) => s.replace(/[^\w\- ]+/g, '').trim() || 'project';
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

/* ---------- Compile ---------- */
let compiling = false, compileAgain = false;
async function compile(auto = false) {
  if (!engine || !engine.isReady()) { if (!auto) status('Engine not ready yet…'); return; }
  if (compiling) { compileAgain = true; return; }
  compiling = true;
  await saveNow();
  $('#btnCompile').disabled = true;
  const t0 = performance.now();
  try {
    const r = await compileFiles(project.files, project.main);
    $('#rawLog').textContent = r.log || '';
    issues = parseTeXLog(r.log, project.main);
    renderIssues(r.status === 0);
    applyDiagnostics();
    if (r.status === 0 && r.pdf) {
      lastPdf = r.pdf;
      showTab('pdf');
      await renderPdf(r.pdf);
      const nErr = issues.filter((i) => i.type === 'error').length;
      const nWarn = issues.length - nErr;
      status(`Compiled in ${((performance.now() - t0) / 1000).toFixed(1)} s` + (nErr ? ` · ${nErr} error(s)` : '') + (nWarn ? ` · ${nWarn} warning(s)` : ''));
      if (!auto) snapshot('Compile');
      showTab('pdf');
    } else {
      status(`Compile failed – ${issues.filter((i) => i.type === 'error').length || 'see'} error(s) in Logs`, true);
      showTab('log');
    }
  } catch (e) {
    console.error(e);
    status('Compile failed: ' + e.message, true);
    if (!engine.ready) await initEngine();
  } finally {
    compiling = false;
    $('#btnCompile').disabled = false;
    if (compileAgain) { compileAgain = false; compile(true); }
  }
}
$('#btnCompile').onclick = () => compile();
$('#autoCompile').checked = localStorage.getItem('autoCompile') === '1';
$('#autoCompile').onchange = (e) => localStorage.setItem('autoCompile', e.target.checked ? '1' : '0');

/* ---------- Errors & warnings ---------- */
function renderIssues(ok) {
  const ul = $('#issues');
  ul.innerHTML = '';
  const nErr = issues.filter((i) => i.type === 'error').length;
  const nWarn = issues.length - nErr;
  const badge = $('#issueCount');
  badge.hidden = !issues.length;
  badge.textContent = issues.length;
  badge.style.background = nErr ? 'var(--err)' : 'var(--warn)';
  if (!issues.length) {
    if (ok !== undefined) ul.innerHTML = `<li class="ok"><b>${ok ? 'No errors or warnings 🎉' : 'Compilation failed – see the raw log below.'}</b></li>`;
    return;
  }
  const order = { error: 0, warning: 1, badbox: 2 };
  for (const it of [...issues].sort((a, b) => order[a.type] - order[b.type])) {
    const li = document.createElement('li');
    li.className = it.type;
    const where = `${it.file || ''}${it.line ? ':' + it.line : ''}`;
    li.innerHTML = `<b></b><span></span>${it.context ? '<pre></pre>' : ''}`;
    li.querySelector('b').textContent = `${it.type === 'error' ? '⛔ Error' : it.type === 'warning' ? '⚠️ Warning' : '▫️ Box'}${where ? ' · ' + where : ''}`;
    li.querySelector('span').textContent = it.message;
    if (it.context) li.querySelector('pre').textContent = it.context;
    li.onclick = () => {
      if (it.file && project.files[it.file] !== undefined && it.line) {
        if ($('#main').className === 'view') $('#main').className = 'split';
        openFile(it.file, it.line);
      }
    };
    ul.appendChild(li);
  }
}
function applyDiagnostics() {
  if (!curFile || typeof project.files[curFile] !== 'string') return;
  const doc = editor.state.doc;
  const diags = issues.filter((i) => i.file === curFile && i.line && i.line <= doc.lines).map((i) => {
    const ln = doc.line(i.line);
    return { from: ln.from, to: ln.to, severity: i.type === 'error' ? 'error' : i.type === 'warning' ? 'warning' : 'info', message: i.message };
  });
  editor.dispatch(LN.setDiagnostics(editor.state, diags));
}

/* ---------- PDF preview ---------- */
let pdfDoc = null, lastScale = 1.3;
async function renderPdf(bytes) {
  const view = $('#pdfView');
  const scrollRatio = view.scrollTop / (view.scrollHeight || 1);
  pdfDoc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
  const frag = document.createDocumentFragment();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const first = await pdfDoc.getPage(1);
  const fitScale = Math.max(0.3, ($('#previewPane').clientWidth - 40) / first.getViewport({ scale: 1 }).width);
  const scale = zoom || fitScale;
  lastScale = scale;
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = i === 1 ? first : await pdfDoc.getPage(i);
    const vp = page.getViewport({ scale: scale * dpr });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    c.style.width = vp.width / dpr + 'px';
    c.dataset.page = i;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    frag.appendChild(c);
  }
  view.innerHTML = '';
  view.appendChild(frag);
  view.scrollTop = scrollRatio * view.scrollHeight;
  updatePageInfo();
}
function updatePageInfo() {
  const view = $('#pdfView');
  const pages = [...view.querySelectorAll('canvas')];
  if (!pages.length) { $('#pageInfo').textContent = ''; return; }
  const mid = view.scrollTop + view.clientHeight / 3;
  let cur = 1;
  for (const c of pages) if (c.offsetTop <= mid) cur = +c.dataset.page;
  $('#pageInfo').textContent = `${cur} / ${pages.length}`;
}
$('#pdfView').addEventListener('scroll', updatePageInfo, { passive: true });
const setZoom = (z) => { zoom = z; localStorage.setItem('zoom', z || 0); if (lastPdf) renderPdf(lastPdf); };
$('#btnZoomIn').onclick = () => setZoom(lastScale * 1.2);
$('#btnZoomOut').onclick = () => setZoom(lastScale / 1.2);
$('#btnFit').onclick = () => setZoom(null);
function showTab(t) {
  $('#pdfView').hidden = t !== 'pdf';
  $('#logPane').hidden = t !== 'log';
  $('#tabPdf').classList.toggle('active', t === 'pdf');
  $('#tabLog').classList.toggle('active', t === 'log');
}
$('#tabPdf').onclick = () => showTab('pdf');
$('#tabLog').onclick = () => showTab('log');
$('#btnPdf').onclick = () => lastPdf ? download(new Blob([lastPdf], { type: 'application/pdf' }), project.main.split('/').pop().replace(/\.tex$/i, '.pdf')) : alert('Compile first.');
const layouts = ['split', 'edit', 'view'];
$('#btnLayout').onclick = () => {
  const m = $('#main');
  m.className = layouts[(layouts.indexOf(m.className) + 1) % layouts.length];
  if (m.className !== 'edit' && lastPdf && !zoom) setTimeout(() => renderPdf(lastPdf), 50);
};

/* ---------- Version history ---------- */
function textFiles() {
  return Object.fromEntries(Object.entries(project.files).filter(([, v]) => typeof v === 'string'));
}
function snapshot(label) {
  const files = textFiles();
  const last = project.history[project.history.length - 1];
  if (last && JSON.stringify(last.files) === JSON.stringify(files)) return;
  project.history.push({ t: Date.now(), label, main: project.main, files });
  if (project.history.length > 30) project.history.splice(0, project.history.length - 30);
  scheduleSave();
}
function renderHistory() {
  const ul = $('#histList');
  ul.innerHTML = '';
  if (!project.history.length) ul.innerHTML = '<li><span class="hint">No snapshots yet – compile to create one.</span></li>';
  [...project.history].reverse().forEach((h) => {
    const li = document.createElement('li');
    const s = document.createElement('span');
    const words = wordCount(h.files[h.main] || '');
    s.textContent = `${new Date(h.t).toLocaleString()} · ${h.label} · ${Object.keys(h.files).length} files · ${words} words`;
    const dl = document.createElement('button'); dl.textContent = 'Download';
    dl.onclick = async () => {
      const zip = new JSZip();
      for (const [k, v] of Object.entries(h.files)) zip.file(k, v);
      download(await zip.generateAsync({ type: 'blob' }), `${safeName(project.name)}-${new Date(h.t).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.zip`);
    };
    const rs = document.createElement('button'); rs.textContent = 'Restore';
    rs.onclick = () => {
      if (!confirm('Restore this version? Your current text is saved as a snapshot first.')) return;
      snapshot('Before restore');
      for (const k of Object.keys(project.files)) if (typeof project.files[k] === 'string') delete project.files[k];
      Object.assign(project.files, h.files);
      project.main = h.main;
      editorStates.clear(); curFile = null;
      openFile(project.main); renderOutline(); saveNow();
      $('#histDialog').close();
      status('Version restored');
    };
    li.append(s, dl, rs);
    ul.appendChild(li);
  });
}
$('#btnHistory').onclick = () => { renderHistory(); $('#histDialog').showModal(); };
$('#btnCloseHist').onclick = () => $('#histDialog').close();
$('#btnSnapshot').onclick = () => { snapshot('Manual'); renderHistory(); };

/* ---------- Projects dialog ---------- */
async function renderProjects() {
  const ul = $('#projList');
  ul.innerHTML = '';
  const all = (await db.all()).sort((a, b) => b.updated - a.updated);
  for (const p of all) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = p.name + (project && p.id === project.id ? '  (open)' : '');
    name.onclick = async () => { await saveNow(); await openProject(p); $('#projDialog').close(); };
    const ren = document.createElement('button'); ren.textContent = 'Rename';
    ren.onclick = async () => {
      const n = prompt('Project name', p.name); if (!n) return;
      p.name = n;
      if (project && project.id === p.id) { project.name = n; $('#projName').textContent = n; await saveNow(); } else await db.put(p);
      renderProjects();
    };
    const dup = document.createElement('button'); dup.textContent = 'Copy';
    dup.onclick = async () => {
      await saveNow();
      const c = { ...structuredClone(p), id: crypto.randomUUID(), name: p.name + ' (copy)', history: [], updated: Date.now() };
      await db.put(c); renderProjects();
    };
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.onclick = async () => {
      if (!confirm(`Delete "${p.name}"? Export it first if you need a backup.`)) return;
      await db.del(p.id);
      if (project && project.id === p.id) { const rest = await db.all(); await openProject(rest[0] || await create('blank')); }
      renderProjects();
    };
    li.append(name, ren, dup, del);
    ul.appendChild(li);
  }
  updateOfflineInfo();
}
$('#btnProjects').onclick = async () => { await saveNow(); await renderProjects(); $('#projDialog').showModal(); };
$('#btnCloseDlg').onclick = () => $('#projDialog').close();
document.querySelectorAll('[data-new]').forEach((b) => b.onclick = async () => {
  await saveNow(); await openProject(await create(b.dataset.new)); $('#projDialog').close();
});
$('#btnExport').onclick = exportZip;
$('#btnImportZip').onclick = () => $('#zipInput').click();
$('#zipInput').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const p = { id: crypto.randomUUID(), name: f.name.replace(/\.zip$/i, ''), main: 'main.tex', files: {}, dirs: [], history: [], updated: Date.now() };
  await mergeZip(f, p);
  const texs = Object.keys(p.files).filter((k) => /\.tex$/i.test(k));
  p.main = texs.find((k) => /\\documentclass/.test(p.files[k])) || texs[0] || 'main.tex';
  await db.put(p); await openProject(p);
  e.target.value = ''; $('#projDialog').close();
};

/* ---------- Offline preparation ---------- */
$('#btnWarm').onclick = async () => {
  if (!navigator.onLine) return alert('Connect to the internet first.');
  const btn = $('#btnWarm'); btn.disabled = true;
  const info = $('#offlineInfo');
  try {
    let i = 0;
    for (const f of ALL_ENGINE_FILES) {
      info.textContent = `Downloading engine files ${++i}/${ALL_ENGINE_FILES.length}: ${f.split('/').pop()}…`;
      const r = await fetch(f, { cache: 'reload' });
      if (!r.ok && f !== 'extras.zip') throw new Error(`${f}: HTTP ${r.status}`);
      await r.arrayBuffer();
    }
    if (engine && engine.isReady()) {
      for (const kind of ['ieee', 'beamer']) {
        info.textContent = `Test-compiling: ${TEMPLATES[kind].name}…`;
        const r = await compileFiles(TEMPLATES[kind].files, TEMPLATES[kind].main);
        if (r.status !== 0) { $('#rawLog').textContent = r.log; throw new Error(`${TEMPLATES[kind].name} did not compile – see Logs`); }
      }
    }
    localStorage.setItem('warmed', new Date().toISOString());
    info.textContent = 'Done. Turn on Airplane Mode and try compiling to confirm it works.';
  } catch (e) {
    info.textContent = 'Failed: ' + e.message;
  } finally {
    btn.disabled = false; status('Ready');
  }
};
async function updateOfflineInfo() {
  let txt = '';
  const w = localStorage.getItem('warmed');
  txt += w ? `Prepared for offline on ${new Date(w).toLocaleString()}. ` : 'Not yet prepared for offline use. ';
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate();
    txt += `Storage used: ${(e.usage / 1048576).toFixed(0)} MB.`;
  }
  $('#offlineInfo').textContent = txt;
}

/* ---------- Boot ---------- */
(async function boot() {
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('sw.js'); } catch (e) { console.warn('SW failed', e); }
    if (!navigator.serviceWorker.controller) {
      await new Promise((r) => {
        navigator.serviceWorker.addEventListener('controllerchange', r, { once: true });
        setTimeout(r, 4000);
      });
    }
  }
  const all = await db.all();
  const last = all.find((p) => p.id === localStorage.getItem('lastProject'));
  await openProject(last || all[0] || await create('ieee'));
  await initEngine();
})();
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => document.hidden && saveNow());
