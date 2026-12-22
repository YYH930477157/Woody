/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Requirement workbooks list communication keys and passwords in clear text. They are masked as the
 * workbook is read, so they reach neither the stored text nor the embedding model nor an agent.
 */

export const MASK = '******';

/** A column or row label that names an encryption or authentication key. */
const KEY_LABEL = /(?:^|[^a-z])(?:[a-z]*key|kek|guek|gbek|gak)(?![a-z])|密钥|秘钥/i;
/** A label that names a password; an LLS key is a password too. */
const PASSWORD_LABEL = /passw(?:or)?d|(?:^|[^a-z])(?:pwd|lls[\s_-]*key)(?![a-z])|密码|口令/i;

/** Eight bytes or more in hexadecimal, with or without separators, also as a C array has them. */
const HEX_BYTES = /(?<![0-9a-z])(?:0x)?[0-9a-f]{2}(?:(?:\s*[,:-]\s*|\s+)?(?:0x)?[0-9a-f]{2}){7,}(?![0-9a-z])/gi;
/** A key of 128, 192 or 256 bits written without separators, whatever its label. */
const BARE_KEY = /(?<![0-9a-z])(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})(?![0-9a-z])/gi;
/** In a password column: letters, digits and signs without a space, long enough for a password. */
const PASSWORD_TOKEN = /[\x21-\x7e]{6,}/g;
/** In a row about a password, whose other cells also explain and give codes: letters and digits only. */
const PASSWORD_WORD = /(?<![0-9a-z.:-])[0-9a-z_@#$!]{6,}(?![0-9a-z:-]|\.[0-9a-z])/gi;
/** Names of methods, which stand beside passwords and are none. */
const METHOD = /^(?:aes|sha|hmac|gmac|cmac|gcm|ecdsa|ecdh|rsa|md|hls|lls)[_-]?\d+$/i;

/** Bit masks and fillers (all ones and zeros, or one repeated digit) are values, not keys. */
const isPattern = (hex: string): boolean => /^[01]+$/.test(hex) || /^(.)\1+$/i.test(hex);

const withDigit = (found: string): string => (/\d/.test(found) && !METHOD.test(found) ? MASK : found);

/**
 * A cell's text with keys and passwords masked. `column` is the header above the cell and `row`
 * the texts beside it (or its own text, for a note): either may say that it holds a key.
 */
export function maskSecrets(text: string, column: string, row: readonly string[]): string {
  if (!text) return text;
  let masked = text.replace(BARE_KEY, (found) => (isPattern(found) ? found : MASK));
  if ([column, ...row].some((label) => KEY_LABEL.test(label) || PASSWORD_LABEL.test(label))) {
    masked = masked.replace(HEX_BYTES, MASK);
  }
  if (PASSWORD_LABEL.test(column)) {
    // A cell of one word under such a title is the password itself, whatever it is made of.
    masked = /^[\x21-\x7e]{6,}$/.test(masked.trim()) ? MASK : masked.replace(PASSWORD_TOKEN, withDigit);
  } else if (row.some((label) => PASSWORD_LABEL.test(label))) masked = masked.replace(PASSWORD_WORD, withDigit);
  return masked;
}
