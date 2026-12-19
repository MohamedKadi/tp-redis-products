import express from 'express';
import { MongoClient } from 'mongodb';
import { createClient } from 'redis';

const app = express();
const port = Number(process.env.PORT || 3000);
const mongo = new MongoClient(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017');
const products = mongo.db('tp_redis').collection('products');
const redis = createClient({ url: process.env.REDIS_URL || 'redis://127.0.0.1:6379' });
const versionKey = 'tp_redis:products:version';
const ttl = 300; // secondes

redis.on('error', (error) => console.error('Redis', error.message));
app.disable('etag');
app.use((req, res, next) => {
  res.locals.start = performance.now();
  res.set('Cache-Control', 'no-store');
  next();
});

// On mesure chaque requête, même si la page vient de Redis.
function duration(res) {
  return Number((performance.now() - res.locals.start).toFixed(3));
}

async function seedProducts(req, res) {
  let data;
  try {
    const response = await fetch('https://dummyjson.com/products?limit=0', {
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`DummyJSON HTTP ${response.status}`);
    data = await response.json();
    if (!Array.isArray(data.products) || data.products.length !== data.total ||
        !data.products.every(p => Number.isInteger(p.id))) {
      throw new Error('Liste de produits incomplète');
    }
  } catch (error) {
    console.error(error.message);
    return res.status(502).json({ error: 'Impossible de charger les produits de DummyJSON.' });
  }

  // Un produit existant est conservé tel quel, même après plusieurs imports.
  const operations = data.products.map(product => ({
    updateOne: {
      filter: { id: product.id },
      update: { $setOnInsert: product },
      upsert: true
    }
  }));
  const result = operations.length ? await products.bulkWrite(operations) : null;
  const inserted = result?.upsertedCount ?? 0;

  // Les anciennes pages ne sont plus utilisées et expireront automatiquement.
  if (inserted > 0) await redis.incr(versionKey);
  res.json({ received: data.total, inserted, existing: data.total - inserted });
}

app.post('/seed/products', seedProducts);
app.get('/seed/products', seedProducts); // Permet aussi de lancer l'import depuis le navigateur.

function parseNumber(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n <= 2147483647 ? n : null;
}

// Le cache concerne uniquement les lectures sous /products.
app.use('/products', async (req, res, next) => {
  if (req.method !== 'GET') return next();
  // L'URL complète distingue les pages, y compris les paramètres de requête.
  const version = (await redis.get(versionKey)) ?? '0';
  const key = `tp_redis:${version}:${req.originalUrl}`;
  const cached = await redis.get(key);
  if (cached !== null) {
    const page = JSON.parse(cached);
    return res.json({ cache: 'HIT', duration: duration(res), ...page });
  }

  res.locals.cacheKey = key;
  next();
});

app.get('/products', async (req, res) => {
  const limit = parseNumber(req.query.limit, 10);
  const skip = parseNumber(req.query.skip, 0);
  if (limit === null || skip === null) {
    return res.status(400).json({
      error: 'limit et skip doivent être des entiers entre 0 et 2147483647.',
      cache: null, duration: duration(res)
    });
  }

  const [total, items] = await Promise.all([
    products.countDocuments(),
    products.find({}, { projection: { _id: 0 } })
      .sort({ id: 1 }).skip(skip).limit(limit).toArray()
  ]);
  const page = { total, limit, skip, products: items };
  if (res.locals.cacheKey) {
    await redis.set(res.locals.cacheKey, JSON.stringify(page), { EX: ttl });
  }
  res.json({ cache: 'MISS', duration: duration(res), ...page });
});

app.use((error, req, res, next) => {
  console.error(error.message);
  res.status(500).json({ error: 'Erreur interne du serveur.', cache: null, duration: duration(res) });
});

await Promise.all([mongo.connect(), redis.connect()]);
await products.createIndex({ id: 1 }, { unique: true });
const server = app.listen(port, () => console.log(`API disponible sur http://localhost:${port}`));

function stop() {
  server.close(async () => {
    await Promise.all([mongo.close(), redis.close()]);
  });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
