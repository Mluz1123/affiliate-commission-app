
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log("--- EventLog ---");
  const events = await prisma.eventLog.findMany({
    orderBy: { processedAt: 'desc' },
    take: 5
  });
  console.log(JSON.stringify(events, null, 2));

  console.log("\n--- ReferralSale ---");
  const sales = await prisma.referralSale.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5
  });
  console.log(JSON.stringify(sales, null, 2));
  
  await prisma.$disconnect();
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
