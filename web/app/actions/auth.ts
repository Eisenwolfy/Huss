"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { PASSWORD_MAX_LENGTH, decoyHash, verifyPassword } from "@/lib/auth/password";
import { clearHits, rateLimited, recordHit } from "@/lib/auth/rate-limit";
import { createSession, deleteSession } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";

export type AuthState = {
  error?: string;
  email?: string;
};

const MINUTE = 60_000;
const TOO_MANY = "Too many attempts. Wait a few minutes and try again.";

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "That email address is too long.")
  .email("Enter a valid email address.");

const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password.").max(PASSWORD_MAX_LENGTH),
});

async function clientIp() {
  const list = await headers();
  return (
    list.get("cf-connecting-ip") ??
    list.get("x-forwarded-for")?.split(",").at(-1)?.trim() ??
    "local"
  );
}

function field(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function signIn(_state: AuthState, formData: FormData): Promise<AuthState> {
  const typed = { email: field(formData, "email") };
  const parsed = signInSchema.safeParse({ email: typed.email, password: field(formData, "password") });
  if (!parsed.success) return { ...typed, error: parsed.error.issues[0]?.message };

  const ipKey = `sign-in:ip:${await clientIp()}`;
  const emailKey = `sign-in:email:${parsed.data.email}`;
  if (rateLimited(ipKey, 30, 15 * MINUTE) || rateLimited(emailKey, 8, 15 * MINUTE)) {
    return { ...typed, error: TOO_MANY };
  }

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email },
    select: { id: true, passwordHash: true },
  });
  const valid = await verifyPassword(parsed.data.password, user?.passwordHash ?? (await decoyHash()));
  if (!user?.passwordHash || !valid) {
    recordHit(ipKey);
    recordHit(emailKey);
    return { ...typed, error: "That email and password don't match an account." };
  }

  clearHits(emailKey);
  await createSession(user.id);
  redirect("/dashboard");
}

export async function signOut() {
  await deleteSession();
  redirect("/");
}
