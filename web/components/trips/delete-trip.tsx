"use client";

import { Trash2Icon } from "lucide-react";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";

export function DeleteTrip({
  route,
  onDelete,
}: {
  route: string;
  onDelete: () => Promise<void>;
}) {
  return (
    <AlertDialog pendingAnnouncement="Deleting trip">
      <AlertDialogTrigger data-variant="ghost" aria-label={`Delete trip: ${route}`}>
        <Trash2Icon aria-hidden="true" className="size-4" />
      </AlertDialogTrigger>
      <AlertDialogBackdrop className="fixed inset-0 z-40 bg-(--hus-ink)/40" />
      <AlertDialogContent className="rounded-3xl border-2 border-(--hus-line)">
        <div className="flex flex-col gap-2">
          <AlertDialogTitle className="hus-display text-2xl">Delete this trip?</AlertDialogTitle>
          <AlertDialogDescription className="text-(--ui-muted-foreground)">
            Your conversation and plan for <strong>{route}</strong> will be removed for good.
          </AlertDialogDescription>
        </div>
        <AlertDialogClose
          value="confirm"
          action={() => onDelete()}
          data-agent-confirm={`Deletes the trip ${route} and its whole conversation`}
          render={(props, state) => (
            <div className="flex flex-col gap-3">
              {state.error ? (
                <p role="alert" className="text-sm text-(--ui-destructive)">
                  The trip could not be deleted. Try again.
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <AlertDialogClose>Keep it</AlertDialogClose>
                <button {...props} data-variant="destructive">
                  {state.pending ? "Deleting…" : "Delete forever"}
                </button>
              </div>
            </div>
          )}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}
