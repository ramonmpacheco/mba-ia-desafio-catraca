export interface AppConfig {
  port: number;
  host: string;
  databaseUrl: string;
  partnerApiKey: string;
  sessionSecret: string;
  gatewayDelayScale: number;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const gatewayScaleRaw = Number(process.env.GATEWAY_DELAY_SCALE ?? '1');
  const gatewayDelayScale =
    Number.isFinite(gatewayScaleRaw) && gatewayScaleRaw >= 0 ? gatewayScaleRaw : 1;

  return {
    port: Number(process.env.PORT ?? '3000'),
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl:
      process.env.DATABASE_URL ??
      `postgresql://catraca:catraca@127.0.0.1:${process.env.POSTGRES_HOST_PORT ?? '54329'}/catraca`,
    partnerApiKey: process.env.PARTNER_API_KEY ?? 'catraca_partner_secret_key_2026',
    sessionSecret: process.env.SESSION_SECRET ?? 'catraca_local_session_secret_2026',
    gatewayDelayScale,
    ...overrides,
  };
}
