import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';

const adminEnvSchema = z.object({
  ADMIN_EMAIL: z.string().trim().toLowerCase().email('ADMIN_EMAIL must be a valid email'),
  ADMIN_PASSWORD: z
    .string()
    .min(12, 'ADMIN_PASSWORD must be at least 12 characters')
    .max(72, 'ADMIN_PASSWORD must be at most 72 characters'),
  ADMIN_NAME: z.string().trim().min(1, 'ADMIN_NAME is required').max(100).default('Match Admin'),
});

const prisma = new PrismaClient();

async function main() {
  const parsed = adminEnvSchema.safeParse({
    ADMIN_EMAIL: process.env.ADMIN_EMAIL,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_NAME: process.env.ADMIN_NAME ?? 'Match Admin',
  });

  if (!parsed.success) {
    console.error('Invalid admin provisioning env vars:', parsed.error.flatten().fieldErrors);
    process.exitCode = 1;
    return;
  }

  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = parsed.data;
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);

  const admin = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: {
      name: ADMIN_NAME,
      passwordHash,
      role: 'admin',
    },
    create: {
      email: ADMIN_EMAIL,
      name: ADMIN_NAME,
      passwordHash,
      role: 'admin',
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
    },
  });

  console.log(`Provisioned admin account: ${admin.email} (id: ${admin.id}, role: ${admin.role})`);
}

main()
  .catch((err) => {
    console.error('Admin provisioning failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
