/**
 * One-shot: keep exactly 2 active branches + site social contacts.
 * Run: npm run db:sync-contacts --workspace=@kadamedu/database
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const PHONE_DISPLAY = '+7 771 358 2846';
const PHONE_E164 = '+77713582846';
const INSTAGRAM = 'seakrg.kz';

const BRANCHES = [
  {
    slug: 'stepnoy-4',
    name: 'Kadam English — Степной-4',
    sortOrder: 1,
    city: 'Караганда',
    address: 'микрорайон Степной-4, 20',
    phone: PHONE_DISPLAY,
    whatsapp: PHONE_E164,
    workHours: 'Пн–Сб 09:00–20:00',
  },
  {
    slug: 'karbysheva-15',
    name: 'CyberKids English Academy — Карбышева 15',
    sortOrder: 2,
    city: 'Караганда',
    address: 'улица Карбышева, 15, н.п. 2',
    phone: PHONE_DISPLAY,
    whatsapp: PHONE_E164,
    workHours: 'Пн–Сб 09:00–20:00',
  },
] as const;

async function main() {
  await prisma.siteSettings.upsert({
    where: { id: 'singleton' },
    create: {
      id: 'singleton',
      orgName: 'KADAMEDU',
      phone: PHONE_DISPLAY,
      whatsapp: PHONE_E164,
      telegram: PHONE_E164,
      instagram: INSTAGRAM,
      workHours: 'Пн–Сб 09:00–20:00',
    },
    update: {
      phone: PHONE_DISPLAY,
      whatsapp: PHONE_E164,
      telegram: PHONE_E164,
      instagram: INSTAGRAM,
      workHours: 'Пн–Сб 09:00–20:00',
    },
  });

  for (const branch of BRANCHES) {
    await prisma.branch.upsert({
      where: { slug: branch.slug },
      create: {
        ...branch,
        photos: [],
        isActive: true,
      },
      update: {
        name: branch.name,
        city: branch.city,
        address: branch.address,
        phone: branch.phone,
        whatsapp: branch.whatsapp,
        workHours: branch.workHours,
        sortOrder: branch.sortOrder,
        isActive: true,
      },
    });
  }

  const keep = BRANCHES.map((b) => b.slug);
  const deactivated = await prisma.branch.updateMany({
    where: { slug: { notIn: [...keep] }, isActive: true },
    data: { isActive: false },
  });

  console.log(`Synced settings + 2 branches; deactivated ${deactivated.count} extras`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
