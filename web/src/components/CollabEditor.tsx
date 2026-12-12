import { useEffect, useRef, useState } from 'react';
import { MonacoBinding } from 'y-monaco';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';
import { monaco } from '../monaco';

interface Props {
  ytext: Y.Text;
  awareness: Awareness;
  language: string;
  readOnly?: boolean;
  onRun?: () => void;
}

/** Monaco bound to a shared Y.Text: concurrent edits merge, remote cursors are shown with names. */
export function CollabEditor({ ytext, awareness, language, readOnly, onRun }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onRunRef = useRef(onRun);
  onRunRef.current = onRun;

  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      value: '',
      language,
      theme: 'openpad',
      automaticLayout: true,
      fontSize: 14,
      fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, Menlo, monospace",
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 14 },
      smoothScrolling: true,
    });
    editor.current = ed;
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => onRunRef.current?.());
    return () => {
      ed.getModel()?.dispose();
      ed.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // (Re)bind whenever the shared text changes (language switch).
  useEffect(() => {
    const ed = editor.current!;
    const model = ed.getModel()!;
    // y-monaco destroys the binding itself when the model is disposed (editor unmount); don't do it twice.
    let disposed = false;
    const sub = model.onWillDispose(() => (disposed = true));
    const binding = new MonacoBinding(ytext, model, new Set([ed]), awareness);
    return () => {
      sub.dispose();
      if (!disposed) binding.destroy();
    };
  }, [ytext, awareness]);

  useEffect(() => {
    const model = editor.current?.getModel();
    if (model) monaco.editor.setModelLanguage(model, language);
    editor.current?.updateOptions({ tabSize: language === 'python' || language === 'java' ? 4 : 2 });
  }, [language]);

  useEffect(() => {
    editor.current?.updateOptions({ readOnly, readOnlyMessage: { value: 'This interview has ended.' } });
  }, [readOnly]);

  return (
    <>
      <RemoteCursorStyles awareness={awareness} />
      <div className="editor-host" ref={host} />
    </>
  );
}

const safeColor = (c: unknown) => (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#8a8ea3');
// Names come from other clients: strip everything that could break out of a CSS string.
const safeLabel = (n: unknown) => (typeof n === 'string' ? n.replace(/[^\p{L}\p{N} ._@()-]/gu, '').slice(0, 32) : '');

/** y-monaco tags remote selections with per-client classes; generate the matching colors/labels. */
function RemoteCursorStyles({ awareness }: { awareness: Awareness }) {
  const [css, setCss] = useState('');
  useEffect(() => {
    const update = () => {
      const rules: string[] = [];
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === awareness.clientID) return;
        const user = (state as { user?: { name?: string; color?: string; role?: string } }).user;
        const color = safeColor(user?.color);
        const label = safeLabel(user?.name) + (user?.role === 'candidate' ? '' : user?.role ? ` · ${safeLabel(user.role)}` : '');
        const id = Number(clientId);
        rules.push(
          `.yRemoteSelection-${id}{background-color:${color}33}`,
          `.yRemoteSelectionHead-${id}{position:absolute;border-left:2px solid ${color};height:100%;box-sizing:border-box}`,
          `.yRemoteSelectionHead-${id}::after{content:"${label}";position:absolute;bottom:100%;left:-2px;background:${color};color:#fff;font:600 10px/1.5 Inter,system-ui,sans-serif;padding:0 4px;border-radius:3px 3px 3px 0;white-space:nowrap;pointer-events:none;z-index:20}`,
        );
      });
      setCss(rules.join('\n'));
    };
    update();
    awareness.on('change', update);
    return () => awareness.off('change', update);
  }, [awareness]);
  return <style>{css}</style>;
}
