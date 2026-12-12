// Monaco is bundled locally (no CDN) so it works under a strict Content-Security-Policy.
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';

(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === 'typescript' || label === 'javascript') return new TsWorker();
    return new EditorWorker();
  },
};

// Candidates write standalone scripts; don't flag "duplicate identifier" across files or missing libs.
const ts = (monaco.languages as unknown as { typescript?: { typescriptDefaults: { setCompilerOptions(o: object): void; setDiagnosticsOptions(o: object): void } } }).typescript;
ts?.typescriptDefaults.setCompilerOptions({ target: 99, allowNonTsExtensions: true, moduleDetection: 3, lib: ['esnext'] });
ts?.typescriptDefaults.setDiagnosticsOptions({ diagnosticCodesToIgnore: [2304, 2580, 2584, 1375, 1378] });

monaco.editor.defineTheme('openpad', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#14151b',
    'editorGutter.background': '#14151b',
    'editor.lineHighlightBackground': '#1c1e27',
    'editorLineNumber.foreground': '#4a4d5e',
  },
});

export { monaco };
