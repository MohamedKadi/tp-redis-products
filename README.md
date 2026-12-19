# TP Redis — API de produits

Cette API Express importe le catalogue de [DummyJSON](https://dummyjson.com/docs/products) dans MongoDB. Elle sert des pages de produits et les conserve cinq minutes dans Redis. Pour observer le cache, il suffit d'ouvrir deux fois la même URL.

## Démarrage avec Docker Compose

Avec Git et Docker Compose installés, lancer les trois services depuis un terminal.

```bash
git clone https://github.com/MohamedKadi/tp-redis-products.git
cd tp-redis-products
docker compose up --build -d
docker compose logs -f api
```

Quand le message « API disponible » apparaît, quitter les logs avec Ctrl+C. Les conteneurs continuent de tourner.

1. Ouvrir [l'import des produits](http://127.0.0.1:3000/seed/products). Le champ `inserted` indique combien de documents MongoDB a ajoutés. Un nouvel import du même catalogue donne `inserted: 0`.
2. Ouvrir [les deux premiers produits](http://127.0.0.1:3000/products?limit=2&skip=0). Pour une URL absente du cache, `cache` vaut `"MISS"`.
3. Actualiser la page dans les cinq minutes. Redis renvoie les données et `cache` vaut `"HIT"`.
4. Ouvrir [les deux produits suivants](http://127.0.0.1:3000/products?limit=2&skip=2). Cette URL possède sa propre entrée de cache.

Pour arrêter les services, exécuter `docker compose down`. Le volume MongoDB conserve les produits.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| POST ou GET | `/seed/products` | Importe tous les produits manquants. GET permet de tester depuis le navigateur. |
| GET | `/products?limit=10&skip=0` | Renvoie les produits par ordre croissant de `id`, avec le total, la pagination, la source et la durée. |

`limit` fixe la taille de la page (10 par défaut). La valeur 0 retourne tous les produits après le décalage. `skip` indique combien de produits ignorer (0 par défaut). Les deux paramètres doivent être des entiers de 0 à 2 147 483 647. Une valeur invalide provoque une réponse HTTP 400.

### Exemple avec curl

```bash
curl -X POST http://127.0.0.1:3000/seed/products
curl "http://127.0.0.1:3000/products?limit=2&skip=0"
curl "http://127.0.0.1:3000/products?limit=2&skip=0"
```

Extrait de la deuxième lecture, avec les fiches produits abrégées pour faciliter la lecture.

```json
{
  "cache": "HIT",
  "duration": 2.736,
  "total": 194,
  "limit": 2,
  "skip": 0,
  "products": [
    { "id": 1, "title": "Essence Mascara Lash Princess" },
    { "id": 2, "title": "Eyeshadow Palette with Mirror" }
  ]
}
```

Le catalogue peut évoluer. Le champ numérique `duration` mesure le temps de traitement côté serveur en millisecondes, jusqu'à la préparation de la réponse. Il est recalculé à chaque requête.

## Fonctionnement

- **Import** — L'API appelle `https://dummyjson.com/products?limit=0` pour récupérer tout le catalogue. Un index unique sur `id` et des opérations `upsert` avec `$setOnInsert` évitent les doublons et préservent les documents existants.
- **Lecture** — L'API utilise l'URL complète comme partie de la clé Redis, par exemple `tp_redis:1:/products?limit=2&skip=0`. Sur un `MISS`, MongoDB fournit la page et Redis l'enregistre pour 300 secondes. Sur un `HIT`, l'API lit la page directement dans Redis.
- **Actualisation** — Quand un import ajoute des produits, l'API incrémente la version des clés. Les anciennes pages deviennent immédiatement inaccessibles à l'API puis expirent dans Redis.

## Démarrage sans Docker

Utiliser Node.js 22 ou plus récent avec MongoDB et Redis déjà démarrés. Depuis le dossier du projet, exécuter les commandes suivantes.

```bash
npm ci
npm start
```

Les variables d'environnement facultatives sont `PORT` (3000), `MONGO_URL` (`mongodb://127.0.0.1:27017`) et `REDIS_URL` (`redis://127.0.0.1:6379`). Les produits sont stockés dans la collection `products` de la base `tp_redis`.

## Tests d'intégration

Laisser l'API en marche et ouvrir un deuxième terminal dans le dossier du projet. Les tests importent les produits depuis DummyJSON et nécessitent une connexion Internet.

| Environnement | Commande |
| --- | --- |
| Docker Compose | `docker compose exec api npm test` |
| Installation locale | `npm test` |

Les sept tests couvrent l’import sans doublons, l’invalidation des pages après insertion, le passage de `MISS` à `HIT`, la pagination, les pages vides, les paramètres invalides et le tri du catalogue complet.
