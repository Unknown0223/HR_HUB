/**
 * Ensure demo ACL users exist for local smoke (employee / hr / manager).
 * Links employee@ via user.meta.employeeId — does NOT rewrite other employees' emails.
 * Run from apps/api so Prisma resolves: node ../../scripts/ensure-demo-acl-users.mjs
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const PASSWORD = 'Demo1234!';

const USERS = [
  { email: 'employee@demo.local', role: 'employee', fullName: 'Ali Karimov' },
  { email: 'hr@demo.local', role: 'hr', fullName: 'Demo HR' },
  { email: 'manager@demo.local', role: 'manager', fullName: 'Dilnoza Rahimova' },
];

async function main() {
  const tenant =
    (await prisma.tenant.findFirst({ where: { code: 'demo' } })) ||
    (await prisma.tenant.findFirst());
  if (!tenant) throw new Error('no tenant');
  console.log('tenant', tenant.id, tenant.code);
  const passwordHash = await bcrypt.hash(PASSWORD, 10);

  for (const u of USERS) {
    const data = {
      passwordHash,
      role: u.role,
      isActive: true,
      tenantId: tenant.id,
      fullName: u.fullName,
    };
    const row = await prisma.user.upsert({
      where: { email: u.email },
      update: data,
      create: { email: u.email, ...data },
    });
    console.log('upsert', row.email, row.role);
  }

  // Prefer email match; else reuse an existing active card via meta.employeeId only.
  let emp = await prisma.employee.findFirst({
    where: { tenantId: tenant.id, email: { equals: 'employee@demo.local', mode: 'insensitive' } },
    select: { id: true, email: true, firstName: true, lastName: true },
  });
  if (!emp) {
    emp = await prisma.employee.findFirst({
      where: { tenantId: tenant.id, status: 'active' },
      orderBy: { createdAt: 'asc' },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    if (emp) {
      console.log('link via meta.employeeId (email unchanged)', emp.id, emp.email);
    } else {
      console.warn('no employee card to link');
    }
  } else {
    console.log('employee email already matches', emp.id);
  }

  const existing = await prisma.user.findUnique({
    where: { email: 'employee@demo.local' },
    select: { meta: true },
  });
  const prev =
    existing?.meta && typeof existing.meta === 'object' && !Array.isArray(existing.meta)
      ? { ...(existing.meta) }
      : {};
  await prisma.user.update({
    where: { email: 'employee@demo.local' },
    data: {
      meta: emp ? { ...prev, employeeId: emp.id } : prev,
    },
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
