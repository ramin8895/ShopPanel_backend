export default () => ({
  port: parseInt(process.env.PORT ?? '', 10) || 4000,
  nodeEnv: process.env.NODE_ENV || 'development',
  platformDomain: process.env.PLATFORM_DOMAIN || 'platform.com',
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '30d',
  },
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT ?? '', 10) || 6379,
  },
  domain: {
    serverIp: process.env.SERVER_IP,
    acmeEmail: process.env.ACME_EMAIL,
    provisionScript:
      process.env.PROVISION_SCRIPT || '/usr/local/bin/provision-domain.sh',
  },
});
