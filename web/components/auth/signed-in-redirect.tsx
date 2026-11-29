import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/dal";

export async function SignedInRedirect() {
  if (await getCurrentUser()) redirect("/dashboard");
  return null;
}
