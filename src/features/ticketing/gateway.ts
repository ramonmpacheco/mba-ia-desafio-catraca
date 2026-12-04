export type GatewayTargetStatus = 'confirmed' | 'declined';

export const CARD_NUMBER_REGEX = /^\d{16}$/;

export function isValidCardNumber(cardNumber: unknown): cardNumber is string {
  return typeof cardNumber === 'string' && CARD_NUMBER_REGEX.test(cardNumber);
}

export interface SimulatedGatewayResolution {
  targetStatus: GatewayTargetStatus;
  baseDelayMs: number;
  delayMs: number;
  dueAt: Date;
}

export interface SimulatedGatewayOptions {
  now?: Date;
  random?: () => number;
}

export function resolveSimulatedGateway(
  cardNumber: string,
  gatewayDelayScale = 1,
  options?: SimulatedGatewayOptions,
): SimulatedGatewayResolution {
  if (!isValidCardNumber(cardNumber)) {
    throw new Error('Invalid card number: expected 16 digits');
  }

  const suffix = cardNumber.slice(-4);
  let targetStatus: GatewayTargetStatus;
  let minMs: number;
  let maxMs: number;

  switch (suffix) {
    case '0001':
      targetStatus = 'confirmed';
      minMs = 2200;
      maxMs = 4200;
      break;
    case '0002':
      targetStatus = 'declined';
      minMs = 2200;
      maxMs = 4200;
      break;
    case '0003':
      targetStatus = 'confirmed';
      minMs = 31000;
      maxMs = 38000;
      break;
    case '0004':
      targetStatus = 'declined';
      minMs = 31000;
      maxMs = 38000;
      break;
    default:
      targetStatus = 'declined';
      minMs = 2200;
      maxMs = 4200;
      break;
  }

  const now = options?.now ?? new Date();
  const randomFn = options?.random ?? Math.random;
  const clampedRandom = Math.min(1, Math.max(0, randomFn()));
  const rawBaseDelayMs = minMs + clampedRandom * (maxMs - minMs);
  const baseDelayMs = Math.round(rawBaseDelayMs);
  const scale =
    Number.isFinite(gatewayDelayScale) && gatewayDelayScale >= 0
      ? gatewayDelayScale
      : 1;
  const delayMs = Math.round(rawBaseDelayMs * scale);
  const dueAt = new Date(now.getTime() + delayMs);

  return {
    targetStatus,
    baseDelayMs,
    delayMs,
    dueAt,
  };
}
