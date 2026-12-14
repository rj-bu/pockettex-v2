'use strict';
/* ---------- Engine (BusyTeX: pdfTeX + BibTeX compiled to WebAssembly, packages bundled) ---------- */
const BT = 'busytex/';
const ENGINE_ASSETS = {
  worker: BT + 'busytex_worker.js',
  js: BT + 'busytex.js',
  wasm: BT + 'busytex.wasm',
  basic: BT + 'texlive-basic.js',
  packages: ['texlive-basic', 'ubuntu-texlive-latex-recommended', 'ubuntu-texlive-latex-extra', 'ubuntu-texlive-science'].map((n) => BT + n + '.js'),
};
// Every file the engine needs, so "Prepare for offline" can store them all.
const ALL_ENGINE_FILES = [ENGINE_ASSETS.worker, BT + 'busytex_pipeline.js', ENGINE_ASSETS.js, ENGINE_ASSETS.wasm,
  ...ENGINE_ASSETS.packages, ...ENGINE_ASSETS.packages.map((p) => p.replace(/\.js$/, '.data')), 'extras.zip'];

class TeXEngine {
  constructor() { this.worker = null; this.ready = false; this.pending = null; this.out = []; }
  load() {
    return new Promise((resolve, reject) => {
      const abs = (p) => new URL(p, location.href).href;
      const w = new Worker(ENGINE_ASSETS.worker);
      this.worker = w;
      w.onmessage = ({ data }) => {
        if (data.print !== undefined) { this.out.push(data.print); return; }
        if (data.initialized !== undefined) { this.ready = true; resolve(); return; }
        if (data.exception) {
          const err = new Error(data.exception);
          if (!this.ready) reject(err);
          if (this.pending) { this.pending.reject(err); this.pending = null; }
          return;
        }
        if (data.exit_code !== undefined && this.pending) {
          const p = this.pending; this.pending = null;
          const ok = data.exit_code === 0 && data.pdf && data.pdf.length > 0;
          p.resolve({ status: ok ? 0 : 1, pdf: ok ? data.pdf : null, log: cleanLog(data, this.out) });
        }
      };
      w.onerror = (e) => {
        const err = new Error('TeX engine crashed' + (e.message ? ': ' + e.message : ''));
        if (!this.ready) reject(err);
        if (this.pending) { this.pending.reject(err); this.pending = null; }
        this.ready = false;
      };
      w.postMessage({
        busytex_js: abs(ENGINE_ASSETS.js), busytex_wasm: abs(ENGINE_ASSETS.wasm),
        texmf_local: ['./texmf'],
        preload_data_packages_js: [abs(ENGINE_ASSETS.basic)],
        data_packages_js: ENGINE_ASSETS.packages.map(abs),
        preload: true,
      });
    });
  }
  isReady() { return this.ready && !this.pending; }
  compile(files, main) {
    return new Promise((resolve, reject) => {
      this.out = [];
      this.pending = { resolve, reject };
      this.worker.postMessage({ files, main_tex_path: main, bibtex: true, verbose: 'silent', driver: 'pdftex_bibtex8', data_packages_js: null });
    });
  }
}

// Show the useful part of the log: the LaTeX log of the last run, with errors first.
function cleanLog(data, out) {
  const runs = data.logs || [];
  const last = runs[runs.length - 1] || {};
  const tex = runs.filter((r) => /pdflatex/.test(String(r.cmd)) && r.log).pop() || last;
  const errors = (tex.log || '').split('\n').reduce((acc, line, i, arr) => {
    if (line.startsWith('!')) acc.push(arr.slice(i, i + 4).join('\n'));
    return acc;
  }, []);
  let s = '';
  if (errors.length) s += 'ERRORS\n======\n' + errors.join('\n\n') + '\n\n';
  s += (tex.log || '') + '\n\n';
  if (tex.stdout) s += 'OUTPUT\n======\n' + tex.stdout + '\n';
  if (runs.some((r) => /bibtex/.test(String(r.cmd)))) {
    const b = runs.find((r) => /bibtex/.test(String(r.cmd)));
    s += '\nBIBTEX\n======\n' + (b.stdout || '') + '\n';
  }
  if (!s.trim()) s = out.join('\n') || data.log || '';
  return s;
}

// Font substitutions: the bundled TeX Live lacks Times/Helvetica/Courier and the cm-super fonts,
// so map them to the (bundled, scalable) Latin Modern fonts. Files in the project folder win.
const FONT_FIX = (() => {
  const shapes = ['m/n', 'm/it', 'm/sl', 'm/sc', 'b/n', 'b/it', 'b/sl', 'b/sc', 'bx/n', 'bx/it', 'bx/sl', 'bx/sc'];
  const fd = (enc, fam, to) => {
    let t = `\\ProvidesFile{${enc.toLowerCase()}${fam}.fd}[PocketTeX substitution]\n\\DeclareFontFamily{${enc}}{${fam}}{}\n`;
    for (const sh of shapes) {
      const [ser, shp] = sh.split('/');
      t += `\\DeclareFontShape{${enc}}{${fam}}{${ser}}{${shp}}{<->ssub * ${to}/${ser}/${shp}}{}\n`;
    }
    return t;
  };
  const files = [];
  const map = { ptm: 'lmr', phv: 'lmss', pcr: 'lmtt', cmr: 'lmr', cmss: 'lmss', cmtt: 'lmtt' };
  for (const [fam, to] of Object.entries(map)) {
    for (const enc of ['OT1', 'T1', 'TS1']) {
      if (enc === 'OT1' && fam.startsWith('cm')) continue; // plain Computer Modern is bundled
      files.push({ path: `${enc.toLowerCase()}${fam}.fd`, contents: fd(enc, fam, to) });
    }
  }
  return files;
})();

// Extra packages not in the bundled TeX Live (TikZ/PGF, IEEEtran), built by the deploy workflow.
let extraFiles = null;
async function loadExtras() {
  if (extraFiles) return extraFiles;
  extraFiles = [];
  try {
    const r = await fetch('extras.zip');
    if (!r.ok) return extraFiles;
    const zip = await JSZip.loadAsync(await r.arrayBuffer());
    for (const z of Object.values(zip.files)) {
      if (!z.dir) extraFiles.push({ path: 'texmf/' + z.name, contents: await z.async('uint8array') });
    }
  } catch (e) { console.warn('extras', e); }
  return extraFiles;
}

async function initEngine() {
  try {
    status('Starting TeX engine (first time can take a minute)…');
    $('#btnCompile').disabled = true;
    if (engine && engine.worker) engine.worker.terminate();
    engine = new TeXEngine();
    await Promise.all([engine.load(), loadExtras()]);
    $('#btnCompile').disabled = false;
    status('Ready');
  } catch (e) {
    console.error(e);
    status('Engine failed to load: ' + e.message, true);
  }
}

async function compileFiles(files, main) {
  status('Compiling…');
  const list = Object.entries(files).map(([path, contents]) => ({ path, contents }));
  // Use the scalable Latin Modern fonts (the bundled TeX Live lacks the cm-super fonts).
  // Added on the same line as the first line, so error line numbers stay correct.
  const m = list.find((f) => f.path === main);
  if (m && typeof m.contents === 'string' && !/\\usepackage(\[[^\]]*\])?\{lmodern\}/.test(m.contents)) {
    m.contents = '\\RequirePackage{lmodern}' + m.contents;
  }
  const names = new Set(list.map((f) => f.path));
  const fixes = FONT_FIX.filter((f) => !names.has(f.path));
  return engine.compile(list.concat(fixes, await loadExtras()), main);
}

