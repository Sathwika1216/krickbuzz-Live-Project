import { describe, expect, it } from 'vitest';
import {
  assertLocalTestAccountSeedAllowed,
  LOCAL_TEST_ACCOUNTS,
} from '../src/modules/auth/testAccounts';

describe('local test accounts', () => {
  it('publishes one fan and one admin with distinct emails', () => {
    const roles = LOCAL_TEST_ACCOUNTS.map((account) => account.role).sort();
    const emails = new Set(LOCAL_TEST_ACCOUNTS.map((account) => account.email));
    expect(roles).toEqual(['admin', 'fan']);
    expect(emails.size).toBe(LOCAL_TEST_ACCOUNTS.length);
    for (const account of LOCAL_TEST_ACCOUNTS) {
      expect(account.password.length).toBeGreaterThanOrEqual(12);
    }
  });

  it('refuses to seed test accounts in production unless explicitly allowed', () => {
    expect(() => assertLocalTestAccountSeedAllowed('production', undefined)).toThrow(/production/);
    expect(() => assertLocalTestAccountSeedAllowed('production', 'true')).not.toThrow();
    expect(() => assertLocalTestAccountSeedAllowed('development', undefined)).not.toThrow();
  });
});
