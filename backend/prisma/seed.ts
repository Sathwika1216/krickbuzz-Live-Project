import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export const DEMO_MATCH_ID = 'demo';

async function main() {
  const demoMatch = await prisma.match.upsert({
    where: { id: DEMO_MATCH_ID },
    update: {},
    create: {
      id: DEMO_MATCH_ID,
      name: 'Krikbuzz Live Demo T20',
      homeTeam: 'India',
      awayTeam: 'Australia',
      status: 'live',
      currentInnings: 1,
      oversPerInnings: 20,
      lastSeq: 0,
      cycleNumber: 1,
    },
  });

  console.log(`Seeded match: ${demoMatch.id} (${demoMatch.homeTeam} vs ${demoMatch.awayTeam})`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
