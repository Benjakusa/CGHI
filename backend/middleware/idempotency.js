const db = require('../db');

function idempotencyMiddleware() {
  return async function handleIdempotency(req, res, next) {
    const key = req.headers['idempotency-key'];
    if (!key || !req.erpUser || !['POST', 'PUT', 'PATCH'].includes(req.method)) {
      return next();
    }
    const cleanKey = String(key).trim().slice(0, 128);
    if (!cleanKey) return next();

    try {
      const existing = await db.get(
        `SELECT status_code, response_body FROM erp_idempotency_keys
         WHERE user_id = $1 AND method = $2 AND path = $3 AND idempotency_key = $4`,
        [req.erpUser.id, req.method, req.originalUrl, cleanKey],
      );
      if (existing) {
        res.setHeader('X-Idempotent-Replay', 'true');
        return res.status(existing.status_code).json(existing.response_body);
      }

      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          db.run(
            `INSERT INTO erp_idempotency_keys (user_id, method, path, idempotency_key, status_code, response_body)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (user_id, method, path, idempotency_key) DO NOTHING`,
            [req.erpUser.id, req.method, req.originalUrl, cleanKey, res.statusCode, JSON.stringify(body)],
          ).catch(() => {});
        }
        return originalJson(body);
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { idempotencyMiddleware };
