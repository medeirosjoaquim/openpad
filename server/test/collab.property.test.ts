// Property tests for the collaboration filter (isAllowedUpdate in realtime.ts). Clients send raw Yjs
// updates, so a candidate can send anything the Yjs API can produce. These properties check that only
// plain text edits to the pad's own `code:<language>` texts reach the server's document, and that the
// edits real editors make are never refused.

import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { gen, property, type Gen } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';
import * as Y from 'yjs';
import { isAllowedUpdate } from '../src/realtime.ts';

const LANGUAGES = new Set(['javascript', 'python']);
const ALLOWED = ['code:javascript', 'code:python'];
const OTHER = ['code:java', 'code:', 'Code:javascript', 'notes', 'code:javascript ', '__proto__'];

type Op =
  | { kind: 'insert'; name: string; pos: number; text: string }
  | { kind: 'delete'; name: string; pos: number; len: number }
  | { kind: 'insertFormatted'; name: string; pos: number; text: string }
  | { kind: 'format'; name: string; pos: number; len: number }
  | { kind: 'embed'; name: string; pos: number }
  | { kind: 'mapSet'; name: string; key: string; value: string }
  | { kind: 'arrayPush'; name: string; value: string }
  | { kind: 'nestedText'; name: string; key: string }
  | { kind: 'xml'; name: string }
  | { kind: 'stringEntry'; name: string; key: string; value: string };

const anyName = gen.constantFrom(...ALLOWED, ...OTHER);
const pos = gen.int(0, 50);
const text = gen.string({ minLength: 1, maxLength: 10, charset: 'unicode' });
const plainOp: Gen<Op> = gen.oneOf(
  gen.record({ kind: gen.constant('insert' as const), name: gen.constantFrom(...ALLOWED), pos, text }),
  gen.record({ kind: gen.constant('delete' as const), name: gen.constantFrom(...ALLOWED), pos, len: gen.int(1, 10) }),
);
const anyOp: Gen<Op> = gen.oneOf(
  gen.record({ kind: gen.constant('insert' as const), name: anyName, pos, text }),
  gen.record({ kind: gen.constant('delete' as const), name: anyName, pos, len: gen.int(1, 10) }),
  gen.record({ kind: gen.constant('insertFormatted' as const), name: anyName, pos, text }),
  gen.record({ kind: gen.constant('format' as const), name: anyName, pos, len: gen.int(1, 10) }),
  gen.record({ kind: gen.constant('embed' as const), name: anyName, pos }),
  gen.record({ kind: gen.constant('mapSet' as const), name: anyName, key: gen.string({ maxLength: 4 }), value: gen.string({ maxLength: 8 }) }),
  gen.record({ kind: gen.constant('arrayPush' as const), name: anyName, value: gen.string({ maxLength: 8 }) }),
  gen.record({ kind: gen.constant('nestedText' as const), name: anyName, key: gen.string({ maxLength: 4 }) }),
  gen.record({ kind: gen.constant('xml' as const), name: anyName }),
  gen.record({ kind: gen.constant('stringEntry' as const), name: anyName, key: gen.string({ maxLength: 4 }), value: gen.string({ minLength: 1, maxLength: 8 }) }),
);

/** Applies `op` to `doc` the way a (possibly hostile) client would, and returns the update it produced. */
function apply(doc: Y.Doc, op: Op): Uint8Array | null {
  let update: Uint8Array | null = null;
  const capture = (u: Uint8Array) => { update = u; };
  doc.on('update', capture);
  try {
    doc.transact((tr) => {
      switch (op.kind) {
        case 'insert': { const t = doc.getText(op.name); t.insert(Math.min(op.pos, t.length), op.text); break; }
        case 'delete': { const t = doc.getText(op.name); const p = Math.min(op.pos, t.length); t.delete(p, Math.min(op.len, t.length - p)); break; }
        case 'insertFormatted': { const t = doc.getText(op.name); t.insert(Math.min(op.pos, t.length), op.text, { bold: true }); break; }
        case 'format': { const t = doc.getText(op.name); const p = Math.min(op.pos, t.length); t.format(p, Math.min(op.len, t.length - p), { italic: true }); break; }
        case 'embed': { const t = doc.getText(op.name); t.insertEmbed(Math.min(op.pos, t.length), { image: 'x' }); break; }
        case 'mapSet': doc.getMap(op.name).set(op.key, op.value); break;
        case 'arrayPush': doc.getArray(op.name).push([op.value]); break;
        case 'nestedText': doc.getMap(op.name).set(op.key, new Y.Text('nested')); break;
        case 'xml': doc.getXmlFragment(op.name).push([new Y.XmlText('x')]); break;
        case 'stringEntry': {
          // Not possible through the public API: a hand-built map entry holding plain text, as a
          // client crafting raw updates could send.
          const parent = doc.getText(op.name);
          const id = Y.createID(doc.clientID, Y.getState(doc.store, doc.clientID));
          new Y.Item(id, null, null, null, null, parent, op.key, new Y.ContentString(op.value)).integrate(tr, 0);
          break;
        }
      }
    });
  } catch {
    // A type clash (e.g. getMap on a name already used as text) throws locally: nothing is sent.
  } finally {
    doc.off('update', capture);
  }
  return update;
}

/** The server document holds nothing but plain text in the allowed `code:<language>` texts. */
function assertOnlyPlainCode(doc: Y.Doc) {
  for (const [name, type] of doc.share) {
    assert.ok(ALLOWED.includes(name), `server document gained the root type ${JSON.stringify(name)}`);
    assert.equal(type._map.size, 0, `${name} gained map entries`);
    for (let item = type._start; item; item = item.right) {
      assert.ok(item.content instanceof Y.ContentString || item.content instanceof Y.ContentDeleted, `${name} gained ${item.content.constructor.name}`);
    }
  }
}

function seededServer(): Y.Doc {
  const server = new Y.Doc();
  server.getText('code:javascript').insert(0, 'function add(a, b) {\n}\n');
  return server;
}

function clientOf(server: Y.Doc): Y.Doc {
  const c = new Y.Doc();
  Y.applyUpdate(c, Y.encodeStateAsUpdate(server));
  return c;
}

describe('collaboration filter (property tests)', () => {
  propTest(
    'no sequence of client edits gets anything but plain code text into the document',
    { maxRuns: 400 },
    property(gen.array(anyOp, { maxLength: 15 }), (ops) => {
      const server = seededServer();
      const client = clientOf(server);
      for (const op of ops) {
        const update = apply(client, op);
        if (update && isAllowedUpdate(update, LANGUAGES)) Y.applyUpdate(server, update);
      }
      assertOnlyPlainCode(server);
    }),
  );

  propTest(
    'formatting, embeds, maps, arrays, nested and XML types are refused',
    { maxRuns: 400 },
    property(gen.array(plainOp, { maxLength: 5 }), anyOp.filter((op) => !['insert', 'delete'].includes(op.kind) || !ALLOWED.includes(op.name)), (setup, op) => {
      const client = clientOf(seededServer());
      for (const s of setup) apply(client, s);
      const update = apply(client, op);
      // A delete on an empty text sends nothing, and a delete only carries ids (no content).
      if (update && op.kind !== 'delete') assert.equal(isAllowedUpdate(update, LANGUAGES), false, `${op.kind} on ${op.name} was accepted`);
    }),
  );

  propTest(
    'concurrent plain edits from several editors are always accepted and converge',
    { maxRuns: 200 },
    property(gen.array(gen.tuple(gen.int(0, 2), plainOp, gen.bool()), { maxLength: 30 }), (steps) => {
      const server = seededServer();
      const clients = [0, 1, 2].map(() => clientOf(server));
      const outbox: Uint8Array[][] = [[], [], []];
      for (const [who, op, sync] of steps) {
        const update = apply(clients[who]!, op);
        if (update) outbox[who]!.push(update);
        if (sync) {
          // Deliver this editor's queued edits to the server, which relays them to everyone else.
          for (const u of outbox[who]!.splice(0)) {
            assert.ok(isAllowedUpdate(u, LANGUAGES), 'a plain edit was refused');
            Y.applyUpdate(server, u);
          }
          clients.forEach((c, i) => { if (i !== who) Y.applyUpdate(c, Y.encodeStateAsUpdate(server, Y.encodeStateVector(c))); });
        }
      }
      // Flush everything, then everyone has the same code and the server has nothing else.
      outbox.forEach((box) => box.splice(0).forEach((u) => { assert.ok(isAllowedUpdate(u, LANGUAGES)); Y.applyUpdate(server, u); }));
      clients.forEach((c) => Y.applyUpdate(c, Y.encodeStateAsUpdate(server, Y.encodeStateVector(c))));
      for (const name of ALLOWED) {
        for (const c of clients) assert.equal(c.getText(name).toString(), server.getText(name).toString());
      }
      assert.equal(server.store.pendingStructs, null, 'the server holds edits it could not place');
      assertOnlyPlainCode(server);
    }),
  );
});
