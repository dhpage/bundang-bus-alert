import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
  backupPrivateKey,
  decryptMessage,
  encryptMessage,
  generateIdentity,
  generateRoomKey,
  restorePrivateKey,
  unwrapRoomKey,
  wrapRoomKey,
} from '../src/engine/e2eeCrypto.js';
import { deletePrivateKey, loadPrivateKey, savePrivateKey } from '../src/engine/e2eeKeyStore.js';

const { subtle } = webcrypto;
const bytes = value => Buffer.from(value, 'base64');
const pin = '736192';

test('RSA-OAEP 2048/SHA-256으로 AES-256 방 키를 교환하고 AES-GCM 메시지의 무결성을 확인한다', async () => {
  const [alice, bob, roomKey] = await Promise.all([generateIdentity(), generateIdentity(), generateRoomKey()]);
  assert.equal(roomKey.algorithm.name, 'AES-GCM');
  assert.equal(roomKey.algorithm.length, 256);
  assert.deepEqual(
    [bob.privateKey.algorithm.name, bob.privateKey.algorithm.modulusLength, bob.privateKey.algorithm.hash.name],
    ['RSA-OAEP', 2048, 'SHA-256'],
  );

  const bobSpki = await subtle.importKey('spki', bytes(bob.publicKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const fromApp = await wrapRoomKey(roomKey, bob.publicKey);
  assert.equal(bytes(fromApp).length, 256);
  const roomKeyBytes = await subtle.decrypt('RSA-OAEP', bob.privateKey, bytes(fromApp));
  assert.equal(roomKeyBytes.byteLength, 32);
  await assert.rejects(unwrapRoomKey(fromApp, alice.privateKey));
  const fromStandard = Buffer.from(await subtle.encrypt('RSA-OAEP', bobSpki, roomKeyBytes)).toString('base64');
  const bobRoomKey = await unwrapRoomKey(fromStandard, bob.privateKey);

  const content = '정류장 7번 출구에서 봐요 🚎';
  const messages = await Promise.all(Array.from({ length: 16 }, () => encryptMessage(roomKey, content, 1, 'room', 'alice')));
  assert.equal(new Set(messages.map(message => message.iv)).size, messages.length);
  assert.equal(new Set(messages.map(message => message.ciphertext)).size, messages.length);
  for (const message of messages) {
    assert.equal(message.key_version, 1);
    assert.equal(bytes(message.iv).length, 12);
    assert.equal(bytes(message.ciphertext).length, Buffer.byteLength(content) + 16);
    assert.equal(await decryptMessage(bobRoomKey, message, 'room', 'alice'), content);
  }
  const [message] = messages;
  const changed = bytes(message.ciphertext);
  changed[0] ^= 1;
  await assert.rejects(decryptMessage(bobRoomKey, { ...message, ciphertext: changed.toString('base64') }, 'room', 'alice'));
  await assert.rejects(decryptMessage(bobRoomKey, { ...message, key_version: 2 }, 'room', 'alice'));
  await assert.rejects(decryptMessage(bobRoomKey, message, 'another-room', 'alice'));
  await assert.rejects(decryptMessage(bobRoomKey, message, 'room', 'eve'));
});

test('복구 PIN 백업은 PBKDF2-SHA256 250,000회와 16바이트 무작위 salt를 사용한다', async t => {
  const appSubtle = globalThis.crypto.subtle;
  const deriveKey = appSubtle.deriveKey.bind(appSubtle);
  const derivations = [];
  t.mock.method(appSubtle, 'deriveKey', (...args) => {
    derivations.push(args[0]);
    return deriveKey(...args);
  });
  {
    const { publicKey, privateKey } = await generateIdentity();
    const [backup, second] = await Promise.all([backupPrivateKey(privateKey, pin), backupPrivateKey(privateKey, pin)]);
    assert.deepEqual([backup.v, backup.alg], [1, 'PBKDF2-SHA256+A256GCM']);
    assert.equal(bytes(backup.salt).length, 16);
    assert.equal(bytes(backup.iv).length, 12);
    assert.notEqual(backup.salt, second.salt);
    assert.notEqual(backup.iv, second.iv);
    assert.notEqual(backup.ciphertext, second.ciphertext);

    const roomKey = await generateRoomKey();
    const wrapped = await wrapRoomKey(roomKey, publicKey);
    const restored = await restorePrivateKey(backup, pin, publicKey);
    const restoredRoomKey = await unwrapRoomKey(wrapped, restored);
    const row = await encryptMessage(roomKey, '복구한 기기로 읽는 메시지', 1, 'room', 'alice');
    assert.equal(await decryptMessage(restoredRoomKey, row, 'room', 'alice'), '복구한 기기로 읽는 메시지');
    await assert.rejects(restorePrivateKey(backup, '123456', publicKey));
    const other = await generateIdentity();
    await assert.rejects(restorePrivateKey(backup, pin, other.publicKey));

    assert.ok(derivations.length >= 4);
    for (const { name, hash, iterations, salt } of derivations) {
      assert.equal(name, 'PBKDF2');
      assert.equal(typeof hash === 'string' ? hash : hash.name, 'SHA-256');
      assert.equal(iterations, 250_000);
      assert.equal(salt.byteLength, 16);
    }
  }
});

test('기기 키를 삭제한 뒤 백업과 PIN으로 복원하여 이전 암호문을 연다', async () => {
  const id = 'e2ee-key-store-fixture';
  try {
    const { privateKey, publicKey } = await generateIdentity();
    const backup = await backupPrivateKey(privateKey, pin);
    const roomKey = await generateRoomKey();
    const wrapped = await wrapRoomKey(roomKey, publicKey);
    const message = await encryptMessage(roomKey, '기기에서 보관하던 대화', 1, 'room', id);
    await savePrivateKey(id, privateKey);
    assert.equal((await loadPrivateKey(id)).extractable, false);
    await deletePrivateKey(id);
    assert.equal(await loadPrivateKey(id), null);
    await assert.rejects(restorePrivateKey(backup, '123456', publicKey));
    assert.equal(await loadPrivateKey(id), null);
    await savePrivateKey(id, await restorePrivateKey(backup, pin, publicKey));
    const restored = await unwrapRoomKey(wrapped, await loadPrivateKey(id));
    assert.equal(await decryptMessage(restored, message, 'room', id), '기기에서 보관하던 대화');
  } finally {
    await deletePrivateKey(id);
  }
});
