import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "@/lib/auth/password";
import { Prisma, PrismaClient } from "@/lib/generated/prisma/client";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? "" }) });
const [command, rawEmail, ...nameWords] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase() ?? "";
const usage = 'usage: users.mts add <email> "<name>" | password <email> | list';

const newPassword = () => randomBytes(12).toString("base64url");
const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;

function fail(message: string, code = 1) {
  console.error(message);
  process.exitCode = code;
}

try {
  if (command === "list") {
    const users = await prisma.user.findMany({
      select: { email: true, name: true, passwordHash: true, createdAt: true, _count: { select: { journeys: true } } },
      orderBy: { createdAt: "asc" },
    });
    for (const user of users) {
      const trips = `${user._count.journeys} trip${user._count.journeys === 1 ? "" : "s"}`;
      console.log(`${user.passwordHash ? "password" : "none    "}  ${user.email}  (${user.name}, ${trips})`);
    }
  } else if (command === "add") {
    const name = nameWords.join(" ").trim();
    if (!looksLikeEmail(email) || !name) {
      fail(usage, 2);
    } else {
      const password = newPassword();
      try {
        await prisma.user.create({ data: { email, name: name.slice(0, 100), passwordHash: await hashPassword(password) } });
        console.log(`Account made for ${name} <${email}>. Password: ${password}`);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          fail(`There is already an account with ${email}. To give it a new password: npm run user:password -- ${email}`);
        } else throw error;
      }
    }
  } else if (command === "password") {
    if (!email) {
      fail(usage, 2);
    } else {
      const password = newPassword();
      const { count } = await prisma.user.updateMany({ where: { email }, data: { passwordHash: await hashPassword(password) } });
      if (count === 0) {
        fail(`No account with the email ${email}.`);
      } else {
        await prisma.session.deleteMany({ where: { user: { email } } });
        console.log(`New password for ${email}: ${password}`);
      }
    }
  } else {
    fail(usage, 2);
  }
} finally {
  await prisma.$disconnect();
}
