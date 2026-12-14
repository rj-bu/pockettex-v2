#!/usr/bin/env bash
# Builds the complete PocketTeX website into ./site, ready to copy to any web server.
# Needs: bash, curl, unzip, zip, python3 (macOS or Linux).
set -euo pipefail
BUSYTEX_TAG=build_wasm_4499aa69fd3cf77ad86a47287d9a5193cf5ad993_7936974349_1
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/site"
TMP="$(mktemp -d)"

rm -rf "$OUT" && mkdir -p "$OUT/busytex"
cp -R "$HERE"/index.html "$HERE"/style.css "$HERE"/app.js "$HERE"/engine.js "$HERE"/latex.js "$HERE"/templates.js "$HERE"/sw.js \
      "$HERE"/manifest.webmanifest "$HERE"/icon-192.png "$HERE"/icon-512.png "$HERE"/vendor "$OUT/"

echo "Downloading the TeX engine and packages (~230 MB)…"
for f in busytex_pipeline.js busytex_worker.js busytex.js busytex.wasm \
         texlive-basic.js texlive-basic.data \
         ubuntu-texlive-latex-recommended.js ubuntu-texlive-latex-recommended.data \
         ubuntu-texlive-latex-extra.js ubuntu-texlive-latex-extra.data \
         ubuntu-texlive-science.js ubuntu-texlive-science.data; do
  curl -fSL --retry 3 -o "$OUT/busytex/$f" "https://github.com/busytex/busytex/releases/download/$BUSYTEX_TAG/$f"
done
# Fix a BusyTeX bug: the second LaTeX pass (after BibTeX) received a corrupted command.
python3 - "$OUT/busytex/busytex_pipeline.js" <<'PY'
import sys; p=sys.argv[1]; s=open(p).read()
s=s.replace("const exit_code = Module.callMain(args);","const exit_code = Module.callMain([...args]);")
# Always run all LaTeX passes so cross-references and the table of contents resolve, even without a bibliography.
s=s.replace("if(is_bibtex && this.read_all_text(FS, bbl_path).trim() == '' && (exit_code == 0 || exit_code == 2))","if(false)")
assert "if(false)" in s
assert "callMain([...args])" in s; open(p,"w").write(s)
PY

echo "Adding TikZ/PGF and IEEEtran…"
cd "$TMP"
curl -fSL --retry 3 -o pgf.tds.zip https://mirrors.ctan.org/install/graphics/pgf/base/pgf.tds.zip
curl -fSL --retry 3 -o IEEEtran.zip https://mirrors.ctan.org/macros/latex/contrib/IEEEtran.zip
mkdir -p texmf-dist && unzip -q -o pgf.tds.zip -d texmf-dist
unzip -q -o IEEEtran.zip -d ieee
mkdir -p texmf-dist/tex/latex/IEEEtran texmf-dist/bibtex/bst/IEEEtran
find ieee -name '*.cls' -exec cp {} texmf-dist/tex/latex/IEEEtran/ \;
find ieee -name '*.bst' -exec cp {} texmf-dist/bibtex/bst/IEEEtran/ \;
rm -rf texmf-dist/doc texmf-dist/source
python3 - <<'PY'
import os
root = 'texmf-dist'
out = ['% ls-R -- filename database for kpathsea; do not change this line.', '']
for d, subdirs, files in sorted(os.walk(root)):
    subdirs.sort()
    rel = './' + os.path.relpath(d, root) if d != root else '.'
    out.append(rel + ':' if rel != '.' else './:')
    out += sorted(subdirs) + sorted(files)
    out.append('')
open(os.path.join(root, 'ls-R'), 'w').write('\n'.join(out) + '\n')
PY
zip -q -r -9 "$OUT/extras.zip" texmf-dist
rm -rf "$TMP"
echo "Done: $OUT is ready to upload ($(du -sh "$OUT" | cut -f1))."
