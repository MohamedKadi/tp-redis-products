import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
// Une URL inédite garantit que le test commence sur une page absente du cache.
const run = randomUUID();

async function request(path, method = 'GET', status = 200) {
  const response = await fetch(base + path, { method });
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body.error));
  return body;
}

test('Un second import ne crée pas de doublons', async () => {
  const url = `/products?limit=1&test=${run}`;
  const before = await request(url);
  const first = await request('/seed/products', 'POST');
  const after = await request(url);
  assert.equal(after.total, before.total + first.inserted);
  assert.equal(after.cache, first.inserted > 0 ? 'MISS' : 'HIT');
  const second = await request('/seed/products');
  assert.ok(first.received > 0);
  assert.equal(first.received, first.inserted + first.existing);
  assert.equal(second.received, first.received);
  assert.equal(second.inserted, 0);
  assert.equal(second.existing, first.received);
});

test('La même URL donne MISS puis HIT, avec une durée en millisecondes', async () => {
  const url = `/products?limit=2&skip=0&test=${run}`;
  const first = await request(url);
  const second = await request(url);
  assert.equal(first.cache, 'MISS');
  assert.equal(second.cache, 'HIT');
  assert.equal(first.products.length, 2);
  assert.deepEqual(second.products, first.products);
  for (const page of [first, second]) {
    assert.ok(Number.isFinite(page.duration) && page.duration >= 0);
  }
});

test('Changer skip ou limit produit une autre page en cache', async () => {
  const a = await request(`/products?limit=2&skip=1&test=${run}`);
  const b = await request(`/products?limit=3&skip=0&test=${run}`);
  assert.equal(a.cache, 'MISS');
  assert.equal(b.cache, 'MISS');
  assert.equal(a.products.length, 2);
  assert.equal(b.products.length, 3);
  assert.deepEqual(a.products, b.products.slice(1));
});

test('Une page vide peut également être servie par Redis', async () => {
  const url = `/products?limit=1&skip=999999&test=${run}`;
  const empty = await request(url);
  assert.deepEqual(empty.products, []);
  assert.equal(empty.cache, 'MISS');
  assert.equal((await request(url)).cache, 'HIT');
});

test('Les paramètres invalides donnent une erreur HTTP 400', async () => {
  for (const query of ['limit=-1', 'skip=1.5', 'limit=abc', 'skip=1&skip=2']) {
    const body = await request('/products?' + query, 'GET', 400);
    assert.ok(body.error);
  }
});

test('Sans limite explicite, la page contient dix produits au maximum', async () => {
  const page = await request(`/products?test=${run}`);
  assert.equal(page.limit, 10);
  assert.equal(page.skip, 0);
  assert.equal(page.products.length, Math.min(10, page.total));
});

test('limit=0 renvoie tout le catalogue dans l’ordre, sans doublons', async () => {
  const page = await request(`/products?limit=0&test=${run}`);
  const ids = page.products.map(product => product.id);
  assert.equal(ids.length, page.total);
  assert.ok(ids.every((id, index) => index === 0 || ids[index - 1] < id));
});
