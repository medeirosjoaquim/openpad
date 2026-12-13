import { randomUUID } from 'node:crypto';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { WebSocket } from 'ws';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { activity } from './activity.ts';

export type Role = 'candidate' | 'interviewer' | 'admin';

// Binary frames carry the standard y-websocket protocol; text frames carry JSON control messages.
const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

export interface Client {
  id: string;
  role: Role;
  name: string;
  socket: WebSocket;
  awarenessIds: Set<number>;
  /** Bytes of document updates accepted from this connection in the current window. */
  updateBytes: number;
  windowStart: number;
}

interface Room {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  clients: Set<Client>;
  /** Languages the pad allows: the only `code:<language>` texts clients may create or edit. */
  languages: Set<string>;
  /** Awareness (cursor) client ids and the connection that owns each one. */
  owners: Map<number, Client>;
  readOnly: boolean;
  saveTimer?: NodeJS.Timeout;
}

export interface RoomStore {
  /** Current code per language and whether the pad still accepts edits. */
  load(padId: string): Promise<{ codes: Record<string, string>; languages: string[]; active: boolean } | undefined>;
  save(padId: string, codes: Record<string, string>): Promise<void>;
  onError?(e: unknown): void;
}

const textName = (language: string) => `code:${language}`;
const MAX_DOC_CHARS = 200_000;
/** Per connection: document update bytes allowed per minute (a 200k-character paste is well under this). */
const UPDATE_BYTES_PER_MINUTE = 4 * 1024 * 1024;
/** A cursor/selection update is tiny; anything bigger is not from our editor. */
const MAX_AWARENESS_BYTES = 8 * 1024;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Checks that an update only inserts plain text into the pad's own `code:<language>` texts: no other
 * root types, no maps or nested types, no embeds. Without this, anyone with a candidate link could grow
 * the server's memory and the stored pad without bound (other shared types are not size-capped).
 */
export function isAllowedUpdate(update: Uint8Array, languages: Set<string>): boolean {
  const { structs } = Y.decodeUpdate(update);
  for (const s of structs) {
    if (!(s instanceof Y.Item)) continue; // GC / Skip: deleted ranges, no content
    if (!(s.content instanceof Y.ContentString) && !(s.content instanceof Y.ContentDeleted)) return false;
    if (s.parentSub !== null) return false; // map-style entry
    const parent = s.parent as unknown;
    if (parent === null) continue; // positioned by origin: inherits its neighbour's (already checked) parent
    if (typeof parent !== 'string' || !parent.startsWith('code:') || !languages.has(parent.slice(5))) return false;
  }
  return true;
}

/**
 * Real-time collaboration hub (single instance). Each pad has one Yjs document with a Y.Text per
 * language, so any number of interviewers and the candidate can type at the same time without
 * overwriting each other. The server is the only one that seeds initial/starter code, persists
 * the document, and it rejects edits once a pad has ended.
 */
export class Hub {
  private rooms = new Map<string, Room>();
  private loading = new Map<string, Promise<Room | undefined>>();
  private store: RoomStore;
  constructor(store: RoomStore) {
    this.store = store;
    activity.countConnections(() => {
      let n = 0;
      for (const room of this.rooms.values()) n += room.clients.size;
      return n;
    });
  }

  private async room(padId: string): Promise<Room | undefined> {
    const existing = this.rooms.get(padId);
    if (existing) return existing;
    // Concurrent joins must share one document: reuse an in-flight load.
    let pending = this.loading.get(padId);
    if (!pending) {
      pending = this.createRoom(padId).finally(() => this.loading.delete(padId));
      this.loading.set(padId, pending);
    }
    return pending;
  }

  private async createRoom(padId: string): Promise<Room | undefined> {
    const state = await this.store.load(padId);
    if (!state) return undefined;
    const doc = new Y.Doc();
    doc.transact(() => {
      for (const [lang, code] of Object.entries(state.codes)) if (code && state.languages.includes(lang)) doc.getText(textName(lang)).insert(0, code);
    }, 'server');
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);
    const room: Room = { doc, awareness, clients: new Set(), languages: new Set(state.languages), owners: new Map(), readOnly: !state.active };

    doc.on('update', (update: Uint8Array, origin: unknown) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      const msg = encoding.toUint8Array(enc);
      for (const c of room.clients) if (c !== origin) send(c, msg);
      this.scheduleSave(padId, room);
    });
    awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const changed = [...added, ...updated, ...removed];
      if (origin && typeof origin === 'object' && 'awarenessIds' in origin) {
        const ids = (origin as Client).awarenessIds;
        added.forEach((id) => ids.add(id));
        removed.forEach((id) => ids.delete(id));
      }
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
      const msg = encoding.toUint8Array(enc);
      for (const c of room.clients) send(c, msg);
    });
    this.rooms.set(padId, room);
    return room;
  }

  private scheduleSave(padId: string, room: Room) {
    if (room.saveTimer) return;
    room.saveTimer = setTimeout(() => void this.saveRoom(padId, room), 400);
  }

  async flush(padId: string): Promise<void> {
    const room = this.rooms.get(padId);
    if (room) await this.saveRoom(padId, room);
  }

  private async saveRoom(padId: string, room: Room): Promise<void> {
    if (room.saveTimer) clearTimeout(room.saveTimer);
    room.saveTimer = undefined;
    const codes: Record<string, string> = {};
    for (const [name, type] of room.doc.share) {
      if (name.startsWith('code:') && room.languages.has(name.slice(5)) && type instanceof Y.Text) codes[name.slice(5)] = type.toString();
    }
    try {
      await this.store.save(padId, codes);
    } catch (e) {
      this.store.onError?.(e);
    }
  }

  /** Current text for a language if the pad is live in memory. */
  text(padId: string, language: string): string | undefined {
    const room = this.rooms.get(padId);
    if (!room || !room.doc.share.has(textName(language))) return undefined;
    return room.doc.getText(textName(language)).toString();
  }

  /** Seeds a language's text (e.g. with starter code) if nobody has written to it yet. */
  ensureText(padId: string, language: string, initial: string) {
    const room = this.rooms.get(padId);
    if (!room) return;
    const t = room.doc.getText(textName(language));
    if (t.length === 0 && initial) room.doc.transact(() => t.insert(0, initial), 'server');
  }

  setReadOnly(padId: string, readOnly: boolean) {
    const room = this.rooms.get(padId);
    if (room) room.readOnly = readOnly;
  }

  async join(padId: string, socket: WebSocket, role: Role, name: string): Promise<Client | undefined> {
    const room = await this.room(padId);
    if (!room) return undefined;
    const client: Client = { id: randomUUID(), role, name, socket, awarenessIds: new Set(), updateBytes: 0, windowStart: Date.now() };
    room.clients.add(client);

    socket.on('close', () => {
      room.clients.delete(client);
      for (const id of client.awarenessIds) if (room.owners.get(id) === client) room.owners.delete(id);
      awarenessProtocol.removeAwarenessStates(room.awareness, [...client.awarenessIds], null);
      this.presence(padId);
      if (room.clients.size === 0) {
        this.rooms.delete(padId);
        void this.saveRoom(padId, room).finally(() => {
          room.awareness.destroy();
          room.doc.destroy();
        });
      }
    });

    // Initial sync: our state vector (client answers with what we lack) + current awareness.
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeSyncStep1(enc, room.doc);
    send(client, encoding.toUint8Array(enc));
    const states = [...room.awareness.getStates().keys()];
    if (states.length) {
      const a = encoding.createEncoder();
      encoding.writeVarUint(a, MSG_AWARENESS);
      encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(room.awareness, states));
      send(client, encoding.toUint8Array(a));
    }
    this.presence(padId);
    return client;
  }

  /** Handles a binary Yjs frame. Returns false if the client should be disconnected. */
  handleBinary(padId: string, client: Client, data: Uint8Array): boolean {
    const room = this.rooms.get(padId);
    if (!room) return false;
    try {
      const dec = decoding.createDecoder(data);
      const kind = decoding.readVarUint(dec);
      if (kind === MSG_SYNC) {
        const step = decoding.readVarUint(dec);
        if (step === syncProtocol.messageYjsSyncStep1) {
          const enc = encoding.createEncoder();
          encoding.writeVarUint(enc, MSG_SYNC);
          syncProtocol.readSyncStep1(dec, enc, room.doc);
          send(client, encoding.toUint8Array(enc));
        } else if (!room.readOnly) {
          const update = decoding.readVarUint8Array(dec);
          const t = Date.now();
          if (t - client.windowStart > 60_000) {
            client.windowStart = t;
            client.updateBytes = 0;
          }
          client.updateBytes += update.length;
          if (client.updateBytes > UPDATE_BYTES_PER_MINUTE) return false;
          if (!isAllowedUpdate(update, room.languages)) return false;
          Y.applyUpdate(room.doc, update, client);
          // Edits count as use; awareness doesn't (clients re-send it every 15 s even when idle).
          activity.touch();
          for (const [name, type] of room.doc.share) {
            if (name.startsWith('code:') && type instanceof Y.Text && type.length > MAX_DOC_CHARS) {
              room.doc.transact(() => type.delete(MAX_DOC_CHARS, type.length - MAX_DOC_CHARS), 'server');
            }
          }
        }
      } else if (kind === MSG_AWARENESS) {
        const update = sanitizeAwareness(decoding.readVarUint8Array(dec), room, client);
        if (!update) return false;
        awarenessProtocol.applyAwarenessUpdate(room.awareness, update, client);
      }
      return true;
    } catch {
      return false;
    }
  }

  /** JSON broadcast. `audience` limits delivery: 'staff' never reaches candidates (notes, hidden tests). */
  broadcast(padId: string, msg: unknown, exceptId?: string, audience: 'all' | 'staff' | 'candidate' = 'all') {
    const room = this.rooms.get(padId);
    if (!room) return;
    const data = JSON.stringify(msg);
    for (const c of room.clients) {
      if (c.id === exceptId) continue;
      if (audience === 'staff' && c.role === 'candidate') continue;
      if (audience === 'candidate' && c.role !== 'candidate') continue;
      send(c, data);
    }
  }

  rename(padId: string, client: Client, name: string) {
    client.name = name;
    this.presence(padId);
  }

  /** Close connections for a pad (e.g. when it is deleted), or only those with the given role. */
  kick(padId: string, role?: Role) {
    for (const c of this.rooms.get(padId)?.clients ?? []) if (!role || c.role === role) c.socket.close(4004, 'pad closed');
  }

  private presence(padId: string) {
    const room = this.rooms.get(padId);
    const peers = [...(room?.clients ?? [])].map((c) => ({ id: c.id, role: c.role, name: c.name }));
    this.broadcast(padId, { t: 'presence', peers });
  }
}

/**
 * Rewrites a client's awareness (cursor) update so it can only describe that client's own cursors, under
 * the name and role the server knows for the connection: nobody can label a cursor "Interviewer Alice"
 * or move or hide someone else's. Returns null for a malformed or oversized update.
 */
function sanitizeAwareness(update: Uint8Array, room: Room, client: Client): Uint8Array | null {
  if (update.length > MAX_AWARENESS_BYTES) return null;
  const dec = decoding.createDecoder(update);
  const enc = encoding.createEncoder();
  const count = decoding.readVarUint(dec);
  if (count > 4) return null;
  const entries: [number, number, string][] = [];
  for (let i = 0; i < count; i++) {
    const id = decoding.readVarUint(dec);
    const clock = decoding.readVarUint(dec);
    const raw = JSON.parse(decoding.readVarString(dec)) as unknown;
    const owner = room.owners.get(id);
    if (owner && owner !== client) continue; // someone else's cursor
    if (!owner) {
      if (client.awarenessIds.size >= 4) continue;
      room.owners.set(id, client);
    }
    let state: Record<string, unknown> | null = null;
    if (raw && typeof raw === 'object') {
      const r = raw as { user?: { color?: unknown }; selection?: unknown };
      const color = typeof r.user?.color === 'string' && COLOR_RE.test(r.user.color) ? r.user.color : undefined;
      state = { user: { name: client.name, role: client.role, color } };
      if (r.selection !== undefined) state.selection = r.selection;
    }
    entries.push([id, clock, JSON.stringify(state)]);
  }
  encoding.writeVarUint(enc, entries.length);
  for (const [id, clock, state] of entries) {
    encoding.writeVarUint(enc, id);
    encoding.writeVarUint(enc, clock);
    encoding.writeVarString(enc, state);
  }
  return encoding.toUint8Array(enc);
}

function send(c: Client, data: Uint8Array | string) {
  if (c.socket.readyState === c.socket.OPEN) c.socket.send(data);
}
