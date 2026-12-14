# PocketTeX v2 – offline, Overleaf-style LaTeX editor for iPad

An Overleaf-style editor that compiles LaTeX **on your iPad**, with no internet connection, using pdfTeX + BibTeX compiled to WebAssembly (BusyTeX, TeX Live 2023). The TeX packages are bundled with the app (~230 MB), so no package server is needed.

## One-time setup (≈10 minutes)

1. **Create the repository.** On github.com: **New repository** → name it `pockettex` → **Public**. The free GitHub Pages plan needs a public repo. → **Create**.
2. **Upload the files.** On the new repo page, click **uploading an existing file**. Drag in **everything** from this folder, including the `.github` folder (it holds the deploy workflow), then click **Commit changes**.
   - On iPad: unzip `pockettex.zip` in the Files app first. If the `.github` folder doesn't upload, create it by hand: **Add file → Create new file**, name it `.github/workflows/deploy.yml`, and paste in the file's contents.
3. **Turn on Pages.** In the repo, open **Settings → Pages → Source** and choose **GitHub Actions**.
4. **Wait for the build.** Open the **Actions** tab. The "Build and deploy PocketTeX" run downloads the TeX engine and publishes the site (about 1 minute). If it ran before Pages was turned on, click **Run workflow** to run it again.
5. **Open it on the iPad.** In Safari, go to `https://YOUR-USERNAME.github.io/pockettex/`.
6. **Install it.** In Safari, tap **Share → Add to Home Screen**. From now on, always open PocketTeX from the Home Screen icon.
7. **Prepare it for offline use (while online).** Open the app → **☰ → Prepare for offline use**. This compiles the IEEE and Beamer templates once, which downloads and stores every package they use.
8. **Test it.** Turn on Airplane Mode, open the app, and press Compile.

## What's new in v2
- **Code editor** with LaTeX syntax highlighting, line numbers, bracket matching, code folding, find & replace (🔍 or ⌘F), and comment toggle (⌘/).
- **Autocomplete** for `\commands`, `\begin{environment}` (adds the `\end` too), `\ref{…}` labels, `\cite{…}` keys from your `.bib` files, and file names in `\includegraphics`, `\input`.
- **Errors & warnings panel** (Logs tab): click an entry to jump to the line. Errors and warnings are also marked in the editor margin.
- **Outline** of sections and Beamer frames; tap to jump.
- **Folders** in the file tree (＋📁), rename/move files (✎), and image previews.
- **Formatting toolbar**: bold, italic, sections, math, equation, list, figure, table, frame, Python code slide, cite, ref. ⌘B / ⌘I work too.
- **Auto-compile** (toggle "Auto") a few seconds after you stop typing.
- **Version history** (🕘): a snapshot is saved on each compile (last 30 kept); download or restore any of them.
- **Word count**, page counter, fit-width zoom, project duplication.
- References and the table of contents now resolve in one compile (LaTeX runs 3 passes).

## Daily use
- **☰ Projects:** create new projects (IEEE paper, Beamer + Python, blank), switch, rename, delete.
- **Files pane:** ＋ new file, ⇧ import files or a .zip from the Files app. ★ marks the main file.
- **Compile:** the ▶ button or ⌘S / ⌘↩ on a keyboard. If it fails, the Logs tab opens with the errors; tap one to jump to it.
- **PDF ⇩** saves the PDF. **Export project (.zip)** backs up everything to Files/iCloud.
- **⇆** switches between split, editor-only and preview-only layouts.

## Good to know
- **Back up regularly** with *Export project*. iPadOS can clear website storage if the app goes unused for weeks.
- **Packages included:** LaTeX base + recommended + extra + science collections, plus TikZ/PGF and IEEEtran. Packages outside these can be added by putting their `.sty` files in your project.
- **Fonts:** documents use Latin Modern (looks like the standard LaTeX font). Times/Helvetica are not bundled, so IEEE papers render in Latin Modern instead of Times – fine for drafting; compile the final submission version in Overleaf or on a computer.
- **Python code in slides:** use `listings` with `\begin{frame}[fragile]`. `minted` cannot work offline, because it needs Python while compiling.
- Engine: pdfLaTeX + BibTeX. `biber` (biblatex's default backend) is not available; use `\usepackage[backend=bibtex]{biblatex}` or plain BibTeX.

## Updating the app
Edit files in the repo and commit; the site rebuilds automatically. Bump `VERSION` in `sw.js` so the iPad picks up the change. It then updates the next time you open the app online.
