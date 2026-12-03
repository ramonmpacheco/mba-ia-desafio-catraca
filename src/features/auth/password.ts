import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;

function scryptAsync(password: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derivedKey = await scryptAsync(password, salt, SCRYPT_KEYLEN);
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const [, salt, hashHex] = parts;
  if (!salt || !hashHex || hashHex.length !== SCRYPT_KEYLEN * 2 || !/^[0-9a-f]+$/i.test(hashHex)) {
    return false;
  }

  const expectedBuffer = Buffer.from(hashHex, 'hex');
  const actualBuffer = await scryptAsync(password, salt, SCRYPT_KEYLEN);

  if (expectedBuffer.byteLength !== actualBuffer.byteLength) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}
