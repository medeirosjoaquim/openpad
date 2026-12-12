import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { api, type Language, type Role, type Run } from './api';

export interface Peer {
  id: string;
  role: Role;
  name: string;
}

interface Options {
  /** Query string for /api/ws, e.g. "token=..." or "padId=...". */
  wsQuery: string;
  runUrl: string;
  initial: { language: Language; status: 'active' | 'ended' };
  initialRun?: Run | null;
  /** Name/role shown on this user's cursor. */
  me: { name: string; role: Role };
  /** Extra JSON control messages (e.g. 'tests', 'notes'). */
  onMessage?: (msg: { t: string; [k: string]: unknown }) => void;
}

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const PALETTE = ['#6d5dfc', '#e5484d', '#f5b74f', '#3ecf8e', '#0ea5e9', '#d946ef', '#f97316', '#14b8a6'];

export function colorFor(name: string, role: Role) {
  if (role === 'candidate') return '#3ecf8e';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

/**
 * One collaborative session: a Yjs document (one Y.Text per language) synced over the pad's
 * WebSocket, plus awareness (cursors/selections) and the JSON control channel (language, status,
 * runs, presence).
 */
export function usePadSession({ wsQuery, runUrl, initial, initialRun = null, me, onMessage }: Options) {
  const doc = useMemo(() => new Y.Doc(), []);
  const awareness = useMemo(() => new awarenessProtocol.Awareness(doc), [doc]);
  const [language, setLanguage] = useState<Language>(initial.language);
  const [status, setStatus] = useState(initial.status);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [synced, setSynced] = useState(false);
  const [running, setRunning] = useState<{ mode: 'run' | 'test'; actor: string } | null>(null);
  const [lastRun, setLastRun] = useState<Run | null>(initialRun);
  const [error, setError] = useState<string | null>(null);

  const ws = useRef<WebSocket | null>(null);
  const langRef = useRef(language);
  langRef.current = language;
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  useEffect(() => {
    awareness.setLocalStateField('user', { name: me.name, role: me.role, color: colorFor(me.name, me.role) });
  }, [awareness, me.name, me.role]);

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer: number | undefined;
    let pingTimer: number | undefined;

    const sendBinary = (data: Uint8Array) => {
      if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(data as Uint8Array<ArrayBuffer>);
    };
    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      sendBinary(encoding.toUint8Array(enc));
    };
    const onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === 'remote') return;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]));
      sendBinary(encoding.toUint8Array(enc));
    };
    doc.on('update', onDocUpdate);
    awareness.on('update', onAwarenessUpdate);

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const sock = new WebSocket(`${proto}://${location.host}/api/ws?${wsQuery}`);
      sock.binaryType = 'arraybuffer';
      ws.current = sock;
      sock.onopen = () => {
        retry = 0;
        setConnected(true);
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        syncProtocol.writeSyncStep1(enc, doc);
        sock.send(encoding.toUint8Array(enc));
        const a = encoding.createEncoder();
        encoding.writeVarUint(a, MSG_AWARENESS);
        encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID]));
        sock.send(encoding.toUint8Array(a));
        pingTimer = window.setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('{"t":"ping"}'), 25_000);
      };
      sock.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          const dec = decoding.createDecoder(new Uint8Array(ev.data));
          const kind = decoding.readVarUint(dec);
          if (kind === MSG_SYNC) {
            const enc = encoding.createEncoder();
            encoding.writeVarUint(enc, MSG_SYNC);
            const step = syncProtocol.readSyncMessage(dec, enc, doc, 'remote');
            if (encoding.length(enc) > 1) sock.send(encoding.toUint8Array(enc));
            if (step === syncProtocol.messageYjsSyncStep2) setSynced(true);
          } else if (kind === MSG_AWARENESS) {
            awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), 'remote');
          }
          return;
        }
        const m = JSON.parse(ev.data);
        switch (m.t) {
          case 'state':
            setMyId(m.you);
            setStatus(m.status);
            setLanguage(m.language);
            break;
          case 'lang':
            setLanguage(m.language);
            break;
          case 'presence':
            setPeers(m.peers);
            break;
          case 'status':
            setStatus(m.status);
            break;
          case 'run':
            if (m.phase === 'start') {
              setRunning({ mode: m.mode, actor: m.actorName ?? m.actor });
              setError(null);
            } else if (m.phase === 'end') {
              setRunning(null);
              setLastRun(m.run);
            } else {
              setRunning(null);
              setError(m.error);
            }
            break;
          default:
            onMessageRef.current?.(m);
        }
      };
      sock.onclose = (ev) => {
        setConnected(false);
        window.clearInterval(pingTimer);
        // Other people's cursors are stale while we're offline.
        awarenessProtocol.removeAwarenessStates(awareness, [...awareness.getStates().keys()].filter((id) => id !== doc.clientID), 'remote');
        if (closed || [4001, 4003, 4004].includes(ev.code)) return;
        retry = Math.min(retry + 1, 6);
        timer = window.setTimeout(connect, 300 * 2 ** retry);
      };
    };
    connect();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.clearInterval(pingTimer);
      doc.off('update', onDocUpdate);
      awareness.off('update', onAwarenessUpdate);
      ws.current?.close();
    };
  }, [wsQuery, doc, awareness]);

  // No explicit doc.destroy(): child editor bindings unobserve it during their own cleanup, and the
  // document is garbage-collected with the component.

  const changeLanguage = useCallback((lang: Language) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: 'lang', language: lang }));
  }, []);

  const run = useCallback(
    async (mode: 'run' | 'test') => {
      setError(null);
      setRunning({ mode, actor: 'me' });
      try {
        const res = await api<{ run: Run }>(runUrl, { method: 'POST', body: { mode, language: langRef.current } });
        setLastRun(res.run);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setRunning(null);
      }
    },
    [runUrl],
  );

  const ytext = useMemo(() => doc.getText(`code:${language}`), [doc, language]);

  return { doc, awareness, ytext, language, status, peers, myId, connected, synced, running, lastRun, error, changeLanguage, run, setStatus };
}
