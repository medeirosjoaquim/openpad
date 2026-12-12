import { useEffect, useRef } from 'react';
import { monaco } from '../monaco';

interface Props {
  value: string;
  language: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  /** Called on Ctrl/Cmd+Enter. */
  onRun?: () => void;
  minimal?: boolean;
}

/**
 * Thin Monaco wrapper. External value changes (e.g. from a collaborator) are applied as a minimal
 * edit so the local cursor and undo stack survive.
 */
export function CodeEditor({ value, language, onChange, readOnly, onRun, minimal }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const applyingRemote = useRef(false);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  onChangeRef.current = onChange;
  onRunRef.current = onRun;

  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      value,
      language,
      theme: 'openpad',
      automaticLayout: true,
      fontSize: 14,
      fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, Menlo, monospace",
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      tabSize: language === 'python' || language === 'java' ? 4 : 2,
      readOnly,
      padding: { top: 12 },
      lineNumbersMinChars: minimal ? 3 : 4,
      renderLineHighlight: 'line',
      smoothScrolling: true,
    });
    editor.current = ed;
    const sub = ed.onDidChangeModelContent(() => {
      if (!applyingRemote.current) onChangeRef.current?.(ed.getValue());
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => onRunRef.current?.());
    return () => {
      sub.dispose();
      ed.getModel()?.dispose();
      ed.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const model = editor.current?.getModel();
    if (model) monaco.editor.setModelLanguage(model, language);
    editor.current?.updateOptions({ tabSize: language === 'python' || language === 'java' ? 4 : 2 });
  }, [language]);

  useEffect(() => {
    editor.current?.updateOptions({ readOnly });
  }, [readOnly]);

  useEffect(() => {
    const ed = editor.current;
    const model = ed?.getModel();
    if (!ed || !model) return;
    const current = model.getValue();
    if (current === value) return;
    // Minimal diff: common prefix / suffix.
    let start = 0;
    const max = Math.min(current.length, value.length);
    while (start < max && current[start] === value[start]) start++;
    let endCur = current.length;
    let endNew = value.length;
    while (endCur > start && endNew > start && current[endCur - 1] === value[endNew - 1]) {
      endCur--;
      endNew--;
    }
    const range = monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(endCur));
    applyingRemote.current = true;
    try {
      ed.executeEdits('remote', [{ range, text: value.slice(start, endNew), forceMoveMarkers: false }]);
    } finally {
      applyingRemote.current = false;
    }
  }, [value]);

  return <div className="editor-host" ref={host} />;
}
