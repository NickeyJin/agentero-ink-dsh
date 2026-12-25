// Register mhchem once before any KaTeX consumer renders. `\ce{H2O}` and
// `\pu{123 kJ/mol}` then work in inline and display equations alike.
// Mirrors Motif `src/lib/math/katex-setup.ts` (be1678dc2). The contrib module
// imports `../katex.mjs`, the same file the bare `katex` import resolves to,
// so esbuild registers the macros on the instance the editor renders with.
import 'katex/contrib/mhchem'
