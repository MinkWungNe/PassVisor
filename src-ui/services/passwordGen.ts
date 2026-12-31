// ============================================================================
// File: passwordGen.ts
// Description: Cryptographically secure random password generator and Shannon
//              entropy calculation utilizing Web Crypto CSPRNG.
// ============================================================================

import { PASSPHRASE_WORDLIST } from "./effWordlist";

export type GeneratorMode = "password" | "passphrase";
export type PassphraseSeparator = "-" | " " | "." | "_";

export interface GeneratorOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
}

export interface PassphraseOptions {
  wordCount: number;
  separator: PassphraseSeparator;
  capitalize: boolean;
  includeNumber: boolean;
}

export interface StrengthResult {
  entropy: number;
  score: 0 | 1 | 2 | 3 | 4; // 0: Empty, 1: Weak, 2: Fair, 3: Strong, 4: Very Strong
  label: string;
  colorClass: string;
  badgeClass: string;
}

const CHAR_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const CHAR_LOWER = "abcdefghijklmnopqrstuvwxyz";
const CHAR_NUMBERS = "0123456789";
const CHAR_SYMBOLS = "!@#$%^&*()_+-=[]{}|;:,.<>?";

// ----------------------------------------------------------------------------
// 1. getRandomInt
// - Generates an unbiased random integer in the range [0, max - 1] via CSPRNG.
//
// Args:
//   - max: Exclusive upper bound for the random integer.
//
// Return:
//   - number: Securely generated random integer.
// ----------------------------------------------------------------------------
function getRandomInt(max: number): number {
  if (max <= 1) return 0;
  const maxUint32 = 0x100000000;
  const range = maxUint32 - (maxUint32 % max);
  const randomBuf = new Uint32Array(1);

  // Rejection sampling to prevent modulo bias
  while (true) {
    window.crypto.getRandomValues(randomBuf);
    if (randomBuf[0] < range) {
      return randomBuf[0] % max;
    }
  }
}

// ----------------------------------------------------------------------------
// 2. generatePassword
// - Generates a secure random password using Web Crypto CSPRNG with guaranteed sets.
//
// Args:
//   - options: Configuration options specifying length and character sets.
//
// Return:
//   - string: Generated cryptographic random password.
// ----------------------------------------------------------------------------
export function generatePassword(options: GeneratorOptions): string {
  // Step 1. Build character pool and guarantee at least one of each active set
  let pool = "";
  const guaranteedChars: string[] = [];

  if (options.uppercase) {
    pool += CHAR_UPPER;
    guaranteedChars.push(CHAR_UPPER[getRandomInt(CHAR_UPPER.length)] || CHAR_UPPER[0]);
  }
  if (options.lowercase) {
    pool += CHAR_LOWER;
    guaranteedChars.push(CHAR_LOWER[getRandomInt(CHAR_LOWER.length)] || CHAR_LOWER[0]);
  }
  if (options.numbers) {
    pool += CHAR_NUMBERS;
    guaranteedChars.push(CHAR_NUMBERS[getRandomInt(CHAR_NUMBERS.length)] || CHAR_NUMBERS[0]);
  }
  if (options.symbols) {
    pool += CHAR_SYMBOLS;
    guaranteedChars.push(CHAR_SYMBOLS[getRandomInt(CHAR_SYMBOLS.length)] || CHAR_SYMBOLS[0]);
  }

  // Fallback if no set is checked
  if (pool.length === 0) {
    pool = CHAR_LOWER + CHAR_NUMBERS;
    guaranteedChars.push(pool[getRandomInt(pool.length)]);
  }

  const length = Math.max(options.length, guaranteedChars.length);
  const passwordChars: string[] = [...guaranteedChars];

  // Step 2. Fill remaining characters from random pool
  for (let i = guaranteedChars.length; i < length; i++) {
    passwordChars.push(pool[getRandomInt(pool.length)]);
  }

  // Step 3. Fisher-Yates shuffle using CSPRNG to prevent guaranteed positions
  for (let i = passwordChars.length - 1; i > 0; i--) {
    const j = getRandomInt(i + 1);
    const temp = passwordChars[i];
    passwordChars[i] = passwordChars[j];
    passwordChars[j] = temp;
  }

  return passwordChars.join("");
}

// ----------------------------------------------------------------------------
// 3. generatePassphrase
// - Generates a Diceware-style memorable passphrase using Web Crypto CSPRNG.
//
// Args:
//   - options: Word count, separator, capitalization, and numeric suffix flags.
//
// Return:
//   - string: Cryptographically random passphrase string.
// ----------------------------------------------------------------------------
export function generatePassphrase(options: PassphraseOptions): string {
  const count = Math.min(10, Math.max(4, Math.floor(options.wordCount)));
  const words: string[] = [];

  for (let i = 0; i < count; i++) {
    let word = PASSPHRASE_WORDLIST[getRandomInt(PASSPHRASE_WORDLIST.length)] || "key";
    if (options.capitalize) {
      word = word.charAt(0).toUpperCase() + word.slice(1);
    }
    words.push(word);
  }

  if (options.includeNumber && words.length > 0) {
    const targetIdx = getRandomInt(words.length);
    const num = getRandomInt(100);
    words[targetIdx] = `${words[targetIdx]}${num}`;
  }

  return words.join(options.separator);
}

// ----------------------------------------------------------------------------
// 4. strengthFromEntropy
// - Maps an entropy bit estimate into PassVisor's 0..4 visual strength scale.
//
// Args:
//   - entropy: Rounded entropy bits.
//
// Return:
//   - StrengthResult: Score tier, label, and color styling classes.
// ----------------------------------------------------------------------------
function strengthFromEntropy(entropy: number): StrengthResult {
  if (entropy < 36) {
    return {
      entropy,
      score: 1,
      label: "Very Weak",
      colorClass: "bg-rose-500",
      badgeClass: "text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20",
    };
  } else if (entropy < 50) {
    return {
      entropy,
      score: 1,
      label: "Weak",
      colorClass: "bg-orange-500",
      badgeClass: "text-orange-600 dark:text-orange-400 bg-orange-500/10 border-orange-500/20",
    };
  } else if (entropy < 65) {
    return {
      entropy,
      score: 2,
      label: "Fair",
      colorClass: "bg-amber-500",
      badgeClass: "text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20",
    };
  } else if (entropy < 80) {
    return {
      entropy,
      score: 3,
      label: "Strong",
      colorClass: "bg-emerald-500",
      badgeClass: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
    };
  } else {
    return {
      entropy,
      score: 4,
      label: "Very Strong",
      colorClass: "bg-emerald-500",
      badgeClass: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
    };
  }
}

// ----------------------------------------------------------------------------
// 5. calculatePassphraseStrength
// - Computes exact Diceware entropy bits based on wordlist size and word count.
//
// Args:
//   - options: Active passphrase configuration.
//
// Return:
//   - StrengthResult: Calculated entropy, numeric score, label, and style.
// ----------------------------------------------------------------------------
export function calculatePassphraseStrength(options: PassphraseOptions): StrengthResult {
  const count = Math.min(10, Math.max(4, Math.floor(options.wordCount)));
  const wordBits = count * Math.log2(PASSPHRASE_WORDLIST.length);
  const numberBits = options.includeNumber ? Math.log2(count * 100) : 0;
  return strengthFromEntropy(Math.round(wordBits + numberBits));
}

// ----------------------------------------------------------------------------
// 6. calculatePasswordStrength
// - Computes password Shannon entropy bits and returns visual rating score.
//
// Args:
//   - password: Input password string to evaluate.
//
// Return:
//   - StrengthResult: Calculated entropy, numeric score, label, and style.
// ----------------------------------------------------------------------------
export function calculatePasswordStrength(password: string): StrengthResult {
  if (!password) {
    return {
      entropy: 0,
      score: 0,
      label: "Empty",
      colorClass: "bg-zinc-600",
      badgeClass: "text-zinc-500 bg-zinc-100 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700",
    };
  }

  // Step 1. Determine size of character pool (R)
  let poolSize = 0;
  if (/[a-z]/.test(password)) poolSize += 26;
  if (/[A-Z]/.test(password)) poolSize += 26;
  if (/[0-9]/.test(password)) poolSize += 10;
  if (/[^a-zA-Z0-9]/.test(password)) poolSize += 33;

  if (poolSize === 0) poolSize = 26;

  // Step 2. Compute Entropy E = L * log2(R)
  const entropy = Math.round(password.length * Math.log2(poolSize));

  // Step 3. Map entropy to security tiers
  return strengthFromEntropy(entropy);
}
