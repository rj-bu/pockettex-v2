'use strict';
/* LaTeX helpers: log parsing, outline, word count, autocomplete data. */

/* ---------- Log parsing ---------- */
// Returns [{type:'error'|'warning'|'badbox', file, line, message, context}]
function parseTeXLog(log, mainFile) {
  const issues = [];
  if (!log) return issues;
  const lines = log.split('\n');
  // Track which file TeX is reading using the "(./file.tex" ... ")" nesting in the log.
  const stack = [];
  const fileAt = [];
  for (const raw of lines) {
    const re = /\((\.\/[^\s()]+|[^\s()]+\.(?:tex|sty|cls|bbl|aux))|\)/g;
    let m;
    while ((m = re.exec(raw))) {
      if (m[0] === ')') stack.pop();
      else stack.push(m[1].replace(/^\.\//, ''));
    }
    const local = [...stack].reverse().find((f) => !f.startsWith('/'));
    fileAt.push(local || mainFile);
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('! ') || l.startsWith('!pdfTeX error') || /^\S+:\d+: /.test(l)) {
      let message = l.replace(/^!\s*/, '');
      let line = null, context = '';
      for (let j = i + 1; j < Math.min(i + 12, lines.length); j++) {
        const lm = /^l\.(\d+)\s?(.*)$/.exec(lines[j]);
        if (lm) { line = +lm[1]; context = lm[2] + (lines[j + 1] ? '\n' + lines[j + 1] : ''); break; }
      }
      if (/==> Fatal error occurred|Emergency stop/.test(message) && issues.some((x) => x.type === 'error')) continue;
      if (message === 'Emergency stop.' && issues.length) continue;
      issues.push({ type: 'error', file: fileAt[i], line, message, context: context.trim() });
      continue;
    }
    let w = /^(?:LaTeX|Package (\S+)|Class (\S+)) Warning: (.*)$/.exec(l);
    if (w) {
      let msg = w[3];
      let j = i + 1;
      while (j < lines.length && /^\(\S*\)\s+/.test(lines[j])) { msg += ' ' + lines[j].replace(/^\(\S*\)\s+/, ''); j++; }
      if (!/^\s*$/.test(lines[j] || '') && !/^(?:LaTeX|Package|Class)/.test(lines[j] || '') && msg.length < 300 && !/\.$/.test(msg)) msg += ' ' + (lines[j] || '').trim();
      const lm = /on input line (\d+)/.exec(msg);
      if (/Rerun to get|There were undefined references|Label\(s\) may have changed|There were multiply-defined/.test(msg) && issues.some((x) => x.message === msg)) continue;
      issues.push({ type: 'warning', file: fileAt[i], line: lm ? +lm[1] : null, message: (w[1] ? `[${w[1]}] ` : w[2] ? `[${w[2]}] ` : '') + msg.replace(/\s+/g, ' ').trim() });
      continue;
    }
    const b = /^(Overfull|Underfull) \\[hv]box .*? (?:in paragraph |detected )?at lines? (\d+)/.exec(l);
    if (b) issues.push({ type: 'badbox', file: fileAt[i], line: +b[2], message: l.trim() });
  }
  const seen = new Set();
  return issues.filter((x) => { const k = x.type + x.file + x.line + x.message; if (seen.has(k)) return false; seen.add(k); return true; });
}

/* ---------- Outline ---------- */
const OUTLINE_RE = /\\(part|chapter|section|subsection|subsubsection|frametitle)\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}|\\begin\{frame\}(?:<[^>]*>)?(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;
const LEVEL = { part: 0, chapter: 0, section: 0, subsection: 1, subsubsection: 2, frametitle: 3, frame: 3 };
function outlineOf(files, main) {
  const out = [];
  const seen = new Set();
  const walk = (path) => {
    if (seen.has(path) || typeof files[path] !== 'string') return;
    seen.add(path);
    const text = files[path];
    const lines = text.split('\n');
    lines.forEach((ln, idx) => {
      const code = ln.replace(/(^|[^\\])%.*$/, '$1');
      OUTLINE_RE.lastIndex = 0;
      let m;
      while ((m = OUTLINE_RE.exec(code))) {
        const kind = m[1] || 'frame';
        out.push({ level: LEVEL[kind], title: (m[2] ?? m[3] ?? '').trim() || '(untitled)', file: path, line: idx + 1 });
      }
      const inc = /\\(?:input|include|subfile)\{([^}]+)\}/g;
      let im;
      while ((im = inc.exec(code))) {
        let p = im[1].trim();
        if (!/\.tex$/.test(p)) p += '.tex';
        walk(p);
      }
    });
  };
  walk(main);
  return out;
}

/* ---------- Word count (text only, rough) ---------- */
function wordCount(text) {
  const body = (text.split('\\begin{document}')[1] || text)
    .replace(/%.*$/gm, '')
    .replace(/\\begin\{(equation|align|figure|table|lstlisting|tikzpicture)\*?\}[\s\S]*?\\end\{\1\*?\}/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\[a-zA-Z@]+\*?(\[[^\]]*\])?/g, ' ')
    .replace(/[{}\\&~^_#]/g, ' ');
  return (body.match(/[A-Za-zÀ-ÿ0-9]+(?:['’-][A-Za-zÀ-ÿ0-9]+)*/g) || []).length;
}

/* ---------- Project-wide labels and citation keys ---------- */
function collectLabels(files) {
  const out = new Set();
  for (const [p, t] of Object.entries(files)) {
    if (typeof t !== 'string' || !/\.tex$/i.test(p)) continue;
    for (const m of t.matchAll(/\\label\{([^}]+)\}/g)) out.add(m[1]);
  }
  return [...out];
}
function collectCites(files) {
  const out = [];
  for (const [p, t] of Object.entries(files)) {
    if (typeof t !== 'string') continue;
    if (/\.bib$/i.test(p)) {
      for (const m of t.matchAll(/@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g)) {
        if (/^(comment|string|preamble)$/i.test(m[1])) continue;
        const field = (name) => {
          const f = new RegExp('\\b' + name + '\\s*=\\s*(\\{(?:[^{}]|\\{[^{}]*\\})*\\}|"[^"]*"|\\w+)', 'i').exec(m[3]);
          return f ? f[1].replace(/^[{"]|[}"]$/g, '') : '';
        };
        const title = field('title'), author = field('author').split(/\s+and\s+/)[0];
        out.push({ key: m[2], info: [author, title].filter(Boolean).join(' — ').replace(/[{}]/g, '') });
      }
    } else if (/\.tex$/i.test(p)) {
      for (const m of t.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)) out.push({ key: m[1], info: 'bibitem' });
    }
  }
  return out;
}

/* ---------- Commands / environments for autocomplete ---------- */
const LATEX_COMMANDS = [
  // structure
  'documentclass{}', 'usepackage{}', 'begin{}', 'end{}', 'title{}', 'author{}', 'date{}', 'maketitle', 'tableofcontents',
  'part{}', 'chapter{}', 'section{}', 'subsection{}', 'subsubsection{}', 'paragraph{}', 'appendix',
  'label{}', 'ref{}', 'eqref{}', 'autoref{}', 'cref{}', 'pageref{}', 'cite{}', 'citep{}', 'citet{}', 'nocite{}',
  'bibliography{}', 'bibliographystyle{}', 'printbibliography', 'addbibresource{}', 'footnote{}', 'url{}', 'href{}{}',
  'input{}', 'include{}', 'includegraphics[width=\\linewidth]{}', 'caption{}', 'centering', 'newpage', 'clearpage',
  'textbf{}', 'textit{}', 'emph{}', 'underline{}', 'texttt{}', 'textsc{}', 'textsuperscript{}', 'textsubscript{}',
  'small', 'footnotesize', 'large', 'Large', 'tiny', 'normalsize', 'item', 'hline', 'toprule', 'midrule', 'bottomrule',
  'vspace{}', 'hspace{}', 'linewidth', 'textwidth', 'columnwidth', 'noindent', 'newcommand{}{}', 'renewcommand{}{}',
  'IEEEauthorblockN{}', 'IEEEauthorblockA{}', 'IEEEPARstart{}{}',
  // beamer
  'frametitle{}', 'framesubtitle{}', 'pause', 'only<>{}', 'onslide<>{}', 'usetheme{}', 'usecolortheme{}', 'titlepage', 'alert{}', 'column{}',
  // listings / misc
  'lstinputlisting[language=Python]{}', 'lstset{}', 'SI{}{}', 'si{}', 'num{}', 'textcolor{}{}', 'color{}',
  // math
  'frac{}{}', 'dfrac{}{}', 'sqrt{}', 'sum', 'prod', 'int', 'oint', 'lim', 'infty', 'partial', 'nabla', 'cdot', 'times', 'leq', 'geq', 'neq',
  'approx', 'equiv', 'sim', 'propto', 'in', 'notin', 'subset', 'subseteq', 'cup', 'cap', 'forall', 'exists', 'rightarrow', 'leftarrow',
  'Rightarrow', 'Leftrightarrow', 'mapsto', 'to', 'mathbb{}', 'mathcal{}', 'mathbf{}', 'mathrm{}', 'boldsymbol{}', 'operatorname{}', 'text{}',
  'left(', 'right)', 'hat{}', 'bar{}', 'tilde{}', 'vec{}', 'dot{}', 'overline{}', 'underbrace{}_{}', 'log', 'exp', 'sin', 'cos', 'tan', 'max', 'min', 'arg', 'det',
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho',
  'sigma', 'tau', 'phi', 'varphi', 'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Phi', 'Psi', 'Omega',
];
const LATEX_ENVS = ['document', 'abstract', 'IEEEkeywords', 'equation', 'equation*', 'align', 'align*', 'gather', 'multline', 'cases', 'matrix',
  'pmatrix', 'bmatrix', 'array', 'itemize', 'enumerate', 'description', 'figure', 'figure*', 'table', 'table*', 'tabular', 'center', 'minipage',
  'frame', 'block', 'alertblock', 'exampleblock', 'columns', 'column', 'lstlisting', 'verbatim', 'tikzpicture', 'axis', 'theorem', 'lemma', 'proof',
  'definition', 'quote', 'thebibliography'];

const SNIPPETS = {
  equation: '\\begin{equation}\n  |\n  \\label{eq:}\n\\end{equation}',
  itemize: '\\begin{itemize}\n  \\item |\n\\end{itemize}',
  figure: '\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.9\\linewidth]{|}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}',
  table: '\\begin{table}[htbp]\n  \\caption{|}\n  \\label{tab:}\n  \\centering\n  \\begin{tabular}{lcc}\n    \\toprule\n    A & B & C \\\\\n    \\midrule\n    1 & 2 & 3 \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}',
  frame: '\\begin{frame}{|}\n  \n\\end{frame}',
  code: '\\begin{frame}[fragile]{|}\n\\begin{lstlisting}[language=Python]\n\n\\end{lstlisting}\n\\end{frame}',
};
