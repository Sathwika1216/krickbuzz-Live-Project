import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import {
  assertLocalTestAccountSeedAllowed,
  LOCAL_TEST_ACCOUNTS,
} from '../src/modules/auth/testAccounts';

const prisma = new PrismaClient();

async function main() {
  assertLocalTestAccountSeedAllowed();

  for (const account of LOCAL_TEST_ACCOUNTS) {
    const passwordHash = await bcrypt.hash(account.password, 12);
    const user = await prisma.user.upsert({
      where: { email: account.email },
      update: {
        name: account.name,
        passwordHash,
        role: account.role,
      },
      create: {
        email: account.email,
        name: account.name,
        passwordHash,
        role: account.role,
      },
      select: { email: true, role: true },
    });
    console.log(`Provisioned local test account: ${user.email} (${user.role})`);
  }
}

main()
  .catch((err) => {
    console.error('Test account seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
