function getRequiredSecret(name) {
  const secret = process.env[name];
  if (!secret) {
    throw new Error(`${name} must be configured`);
  }
  return secret;
}

module.exports = {
  getRequiredSecret,
  getEncryptionSecret: () => getRequiredSecret("DB_ENCRYPTION_SECRET"),
  getJwtSecret: () => getRequiredSecret("JWT_SECRET"),
};
