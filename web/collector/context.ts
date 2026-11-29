import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";

export type StageOptions = {
  only: string[];
  force: boolean;
  limit?: number;
  parallel?: number;
  log: (line: string) => void;
};

export type StageResult = {
  summary: string[];
  problems: string[];
};

let client: PrismaClient | undefined;

export function db() {
  if (!client) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");
    client = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  }
  return client;
}

export async function closeDb() {
  await client?.$disconnect();
  client = undefined;
}
