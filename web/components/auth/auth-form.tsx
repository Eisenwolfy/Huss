"use client";

import { useActionState } from "react";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { signIn, type AuthState } from "@/app/actions/auth";

export function SignInForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(signIn, {});

  return (
    <form key={JSON.stringify(state)} action={action} className="flex w-full flex-col gap-4 text-left">
      <Field>
        <FieldLabel className="text-sm font-bold">Email</FieldLabel>
        <Input
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          defaultValue={state.email}
          className="h-12 w-full"
        />
      </Field>
      <Field>
        <FieldLabel className="text-sm font-bold">Password</FieldLabel>
        <Input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={200}
          className="h-12 w-full"
        />
      </Field>

      {state.error ? (
        <p role="alert" className="text-sm text-(--ui-destructive)">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" data-variant="solid" disabled={pending} className="mt-2 h-14 w-full text-base">
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
