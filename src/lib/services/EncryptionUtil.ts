/**
 * Encryption Utility
 *
 * Handles symmetric encryption/decryption of sensitive device credentials
 * Uses AES-256-GCM for authenticated encryption at rest
 *
 * Environment variable required:
 * DEVICE_ENCRYPTION_KEY (32 bytes hex-encoded for AES-256)
 */

import crypto from 'crypto';
import { derivedSecrets } from '@/lib/security/server-secret';

class EncryptionUtil {
  /**
   * Keys this server can read with, the one it writes with first. Without
   * DEVICE_ENCRYPTION_KEY the key comes from another secret of this server;
   * before January 2027 it was a key of zeros that anyone could read in the code.
   */
  private keys(): Buffer[] {
    const own = process.env.DEVICE_ENCRYPTION_KEY;
    if (own && !EncryptionUtil.isValidKeyFormat(own)) throw new Error('Invalid DEVICE_ENCRYPTION_KEY format: must be 64 hex characters');
    return [...(own ? [Buffer.from(own, 'hex')] : []), ...derivedSecrets('device-password').map((k) => Buffer.from(k, 'hex'))];
  }

  /**
   * Encrypt sensitive data using AES-256-GCM
   * Returns: IV + AuthTag + Ciphertext (hex encoded)
   */
  encrypt(plaintext: string): string {
    try {
      const [key] = this.keys();
      if (!key) throw new Error('this server has no DEVICE_ENCRYPTION_KEY, so a machine password cannot be kept safely');
      const iv = crypto.randomBytes(16); // 128-bit IV
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

      let encrypted = cipher.update(plaintext, 'utf8', 'hex');
      encrypted += cipher.final('hex');

      const authTag = cipher.getAuthTag();

      // Format: IV(32) + AuthTag(32) + Ciphertext(variable)
      return `${iv.toString('hex')}${authTag.toString('hex')}${encrypted}`;
    } catch (error: any) {
      throw new Error(`Encryption failed: ${error.message}`);
    }
  }

  /**
   * Decrypt AES-256-GCM encrypted data
   * Expects format: IV + AuthTag + Ciphertext (hex encoded)
   */
  decrypt(encryptedData: string): string {
    const iv = Buffer.from(encryptedData.slice(0, 32), 'hex'); // First 16 bytes = 32 hex chars
    const authTag = Buffer.from(encryptedData.slice(32, 64), 'hex'); // Next 16 bytes = 32 hex chars
    const ciphertext = encryptedData.slice(64); // Remaining
    let last = 'no key';
    // GCM refuses a wrong key, so trying them in turn cannot give a wrong password. The zeros only still read what was saved with them.
    for (const key of [...this.keys(), Buffer.alloc(32)]) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);
        return decipher.update(ciphertext, 'hex', 'utf8') + decipher.final('utf8');
      } catch (error: any) { last = error.message; }
    }
    throw new Error(`Decryption failed: ${last}`);
  }

  /**
   * Generate a secure encryption key (for setup/initialization only)
   */
  static generateKey(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Verify encryption key format
   */
  static isValidKeyFormat(key: string): boolean {
    return /^[0-9a-f]{64}$/i.test(key);
  }
}

/** For columns that used to hold the password as it is: says whether a value is encrypted, so old ones still work. */
const MARK = 'enc1:';
export const sealPassword = (v: string | null | undefined) => (v ? MARK + encryptionUtil.encrypt(v) : v ?? null);
export const openPassword = (v: string | null | undefined) => (v?.startsWith(MARK) ? encryptionUtil.decrypt(v.slice(MARK.length)) : v ?? '');

export const encryptionUtil = new EncryptionUtil();
export default EncryptionUtil;
