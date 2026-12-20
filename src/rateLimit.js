function createRateLimiter(limit, windowMs) {
  const attemptsByIp = new Map();
  let nextCleanup = 0;

  return (req, res, next) => {
    const now = Date.now();
    if (now >= nextCleanup) {
      for (const [ip, record] of attemptsByIp) {
        if (record.resetAt <= now) {
          attemptsByIp.delete(ip);
        }
      }
      nextCleanup = now + windowMs;
    }

    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    let record = attemptsByIp.get(ip);
    if (!record || record.resetAt <= now) {
      record = { count: 0, resetAt: now + windowMs };
      attemptsByIp.set(ip, record);
    }

    const secondsUntilReset = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Reset', String(Math.ceil(record.resetAt / 1000)));

    if (record.count >= limit) {
      res.setHeader('RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(secondsUntilReset));
      return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' });
    }

    record.count += 1;
    res.setHeader('RateLimit-Remaining', String(limit - record.count));
    next();
  };
}

module.exports = { createRateLimiter };
