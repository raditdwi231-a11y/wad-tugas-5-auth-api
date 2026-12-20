function normalizeEmail(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const email = value.trim().toLowerCase();
  if (
    email.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return null;
  }

  return email;
}

function isValidPassword(value) {
  return typeof value === 'string'
    && value.length >= 12
    && Buffer.byteLength(value, 'utf8') <= 72;
}

module.exports = { isValidPassword, normalizeEmail };
