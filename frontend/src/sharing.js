import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { aes, digest, seal, token, unseal } from './crypto.js';

// One fresh ML-KEM exchange per guest. Bind each encrypted frame to its
// direction, connection challenge and position in the WebSocket stream.
async function channel(secret, challenge, owner, send) {
  const key = await aes(secret);
  secret.fill(0);
  let incoming = 0;
  let outgoing = 0;
  let queue = Promise.resolve();
  return {
    read: packet => unseal(key, ['share-v1', challenge, !owner, incoming++], packet),
    write(message, kem) {
      queue = queue.then(async () => {
        const payload = await seal(key, ['share-v1', challenge, owner, outgoing++], message);
        send(JSON.stringify({ kem, ...payload }));
      });
      return queue;
    },
  };
}

function socket(id, role, receive, disconnected) {
  const ws = new WebSocket('/api/sharing/' + id + '/' + role);
  let queue = Promise.resolve();
  ws.onmessage = event => {
    queue = queue.then(() => {
      if (ws.readyState === WebSocket.OPEN) return receive(event.data);
    }).catch(() => ws.close());
  };
  ws.onclose = disconnected;
  return ws;
}

export async function host({ ready, request, leave, disconnected }) {
  const pair = ml_kem768.keygen();
  const publicKey = pair.publicKey.toBase64();
  const id = await digest(publicKey);
  const peers = new Map();
  const ws = socket(id, 'owner', receive, () => {
    pair.secretKey.fill(0);
    peers.clear();
    disconnected();
  });

  function remove(peer) {
    peers.delete(peer);
    leave(peer);
  }

  async function receive(frame) {
    if (frame === 'ready') return ready(location.origin + '/#share=' + id);
    const split = frame.indexOf(':');
    const peer = frame.slice(0, split);
    const data = frame.slice(split + 1);
    const send = text => ws.send(peer + ':' + text);
    if (data === 'join') {
      const challenge = token();
      peers.set(peer, { challenge });
      send(JSON.stringify({ publicKey, challenge }));
      return;
    }
    if (data === 'left') return remove(peer);

    const guest = peers.get(peer);
    try {
      const packet = JSON.parse(data);
      if (!guest.session) {
        const secret = ml_kem768.decapsulate(Uint8Array.fromBase64(packet.kem), pair.secretKey);
        guest.session = await channel(secret, guest.challenge, true, send);
        const { name } = await guest.session.read(packet);
        if (typeof name !== 'string' || !name.trim() || name.length > 64) throw new Error();
        guest.name = name;
        guest.pending = true;
        request({ peer, name, type: 'access' });
      } else {
        const { row, nonce } = await guest.session.read(packet);
        if (!guest.accepted || guest.pending || !/^[a-f0-9]{12}$/.test(row)
            || typeof nonce !== 'string' || nonce.length !== 36) throw new Error();
        guest.pending = true;
        request({ peer, name: guest.name, type: 'copy', row, nonce });
      }
    } catch {
      // A malformed guest must not disconnect the owner or other guests.
      remove(peer);
      send('close');
    }
  }

  return {
    close: () => ws.close(),
    async answer({ peer, type, nonce }, result) {
      const guest = peers.get(peer);
      if (!guest?.pending) return;
      guest.pending = false;
      if (type === 'access') guest.accepted = !!result;
      await guest.session.write({ type, nonce, result });
    },
    sync(catalog) {
      for (const guest of peers.values()) {
        if (guest.accepted) guest.session.write({ type: 'catalog', result: catalog }).catch(() => ws.close());
      }
    },
  };
}

export function visit(id, name, { catalog, result, disconnected }) {
  let session;
  let pending;
  const ws = socket(id, 'guest', async data => {
    const packet = JSON.parse(data);
    if (!session) {
      if (await digest(packet.publicKey) !== id) throw new Error('Wrong invitation');
      const { cipherText, sharedSecret } = ml_kem768.encapsulate(Uint8Array.fromBase64(packet.publicKey));
      session = await channel(sharedSecret, packet.challenge, false, text => ws.send(text));
      await session.write({ name }, cipherText.toBase64());
      return;
    }

    const message = await session.read(packet);
    if (message.type === 'copy' && pending && pending.nonce === message.nonce) {
      result(pending.id, message.result);
      pending = null;
    } else if (message.type === 'access' || message.type === 'catalog') {
      catalog(message.result);
    }
  }, disconnected);

  return {
    close: () => ws.close(),
    async copy(id) {
      if (!session || pending || ws.readyState !== WebSocket.OPEN) return;
      pending = { id, nonce: crypto.randomUUID() };
      await session.write({ row: id, nonce: pending.nonce });
    },
  };
}

// The full record ID authorizes ciphertext reads. Use only its display prefix
// in the shared tree and look it up in the owner's private catalog on approval.
export function sharedCatalog(profile, folders) {
  return {
    name: profile.email.split('@')[0],
    folders: folders.map(({ id, name, tables }) => ({
      id, name,
      tables: tables.map(({ id, name, rows }) => ({
        id, name, rows: rows.map(row => ({ id: row.id.slice(0, 12), count: row.count })),
      })),
    })),
  };
}

export function findRecord(folders, prefix) {
  const matches = [];
  for (const folder of folders) {
    for (const table of folder.tables) {
      for (const row of table.rows) {
        if (row.id.startsWith(prefix)) matches.push({ folder: folder.name, table: table.name, id: row.id });
      }
    }
  }
  return matches.length === 1 ? matches[0] : null;
}
