export interface LocalTestAccount {
  email: string;
  name: string;
  role: 'fan' | 'admin';
  password: string;
}

/**
 * Published local demo credentials. They are not production secrets.
 * `db:seed` and the Render start command never create these users.
 */
export const LOCAL_TEST_ACCOUNTS: readonly LocalTestAccount[] = [
  {
    email: 'fan@krikbuzz.test',
    name: 'Demo Fan',
    role: 'fan',
    password: 'KrikbuzzFan123!',
  },
  {
    email: 'admin@krikbuzz.test',
    name: 'Demo Admin',
    role: 'admin',
    password: 'KrikbuzzAdmin123!',
  },
];

export function assertLocalTestAccountSeedAllowed(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  allowFlag: string | undefined = process.env.ALLOW_TEST_ACCOUNTS
): void {
  if (nodeEnv === 'production' && allowFlag !== 'true') {
    throw new Error(
      'Refusing to create local test accounts while NODE_ENV=production. Set ALLOW_TEST_ACCOUNTS=true only against a disposable database.'
    );
  }
}
