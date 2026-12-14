// Starter projects. Also used by "Prepare for offline use" to download every package they need.
const TEMPLATES = {
  ieee: {
    name: 'IEEE paper',
    main: 'main.tex',
    files: {
      'main.tex': String.raw`\documentclass[conference]{IEEEtran}
\usepackage{cite}
\usepackage{amsmath,amssymb,amsfonts}
\usepackage{graphicx}
\usepackage{textcomp}
\usepackage{xcolor}
\usepackage{booktabs}
\usepackage{siunitx}
\usepackage{hyperref}

\begin{document}

\title{A Sample IEEE Conference Paper\\Written Offline on iPad}
\author{\IEEEauthorblockN{Your Name}
\IEEEauthorblockA{Your Department, Your University\\ City, Country\\ you@example.com}}
\maketitle

\begin{abstract}
This document is a template for an IEEE conference paper compiled entirely in the browser.
\end{abstract}

\begin{IEEEkeywords}
LaTeX, offline, WebAssembly
\end{IEEEkeywords}

\section{Introduction}
LaTeX remains the standard for scientific writing~\cite{lamport1994}. Equation~\eqref{eq:energy} is an example.
\begin{equation}
  E = mc^2 \label{eq:energy}
\end{equation}

\section{Results}
Table~\ref{tab:res} reports a measurement of \SI{9.81}{\metre\per\second\squared}.
\begin{table}[htbp]
\caption{Example results}\label{tab:res}
\centering
\begin{tabular}{lcc}
\toprule
Method & Accuracy & Time (s) \\
\midrule
Baseline & 0.81 & 12.3 \\
Ours & \textbf{0.92} & 9.8 \\
\bottomrule
\end{tabular}
\end{table}

\section{Conclusion}
Compile twice (the app does this for you) to resolve references.

\bibliographystyle{IEEEtran}
\bibliography{refs}
\end{document}
`,
      'refs.bib': String.raw`@book{lamport1994,
  author    = {Leslie Lamport},
  title     = {{\LaTeX}: A Document Preparation System},
  publisher = {Addison-Wesley},
  year      = {1994},
  edition   = {2nd}
}
`
    }
  },
  beamer: {
    name: 'Beamer slides',
    main: 'slides.tex',
    files: {
      'slides.tex': String.raw`\documentclass[aspectratio=169]{beamer}
\usetheme{Madrid}
\usepackage{amsmath}
\usepackage{listings}
\usepackage{xcolor}
\usepackage{tikz}

\lstdefinestyle{py}{
  language=Python,
  basicstyle=\ttfamily\footnotesize,
  keywordstyle=\color{blue!70!black}\bfseries,
  commentstyle=\color{green!45!black}\itshape,
  stringstyle=\color{red!60!black},
  showstringspaces=false,
  numbers=left, numberstyle=\tiny\color{gray},
  frame=single, rulecolor=\color{gray!50},
  backgroundcolor=\color{gray!8},
  breaklines=true
}

\title{Offline Beamer Demo}
\author{Your Name}
\date{\today}

\begin{document}

\begin{frame}
  \titlepage
\end{frame}

\begin{frame}{Outline}
  \tableofcontents
\end{frame}

\section{Code}
% Slides with code MUST use [fragile]
\begin{frame}[fragile]{Python example}
\begin{lstlisting}[style=py]
import numpy as np

def mse(y, y_hat):
    """Mean squared error."""
    return np.mean((y - y_hat) ** 2)

print(mse(np.array([1, 2]), np.array([1.5, 2.5])))
\end{lstlisting}
\end{frame}

\section{Math}
\begin{frame}{An equation}
  \begin{block}{Loss}
    \[ \mathcal{L}(\theta) = \frac{1}{N}\sum_{i=1}^{N} (y_i - f_\theta(x_i))^2 \]
  \end{block}
  \begin{tikzpicture}
    \draw[->] (0,0) -- (3,0) node[right]{$x$};
    \draw[->] (0,0) -- (0,2) node[above]{$y$};
    \draw[blue, thick] (0,0) parabola (2,1.8);
  \end{tikzpicture}
\end{frame}

\end{document}
`
    }
  },
  blank: {
    name: 'Untitled',
    main: 'main.tex',
    files: {
      'main.tex': String.raw`\documentclass{article}
\usepackage{amsmath}
\begin{document}
Hello, offline \LaTeX!
\end{document}
`
    }
  }
};
