-- CreateTable
CREATE TABLE "outgoing_emails" (
    "id" SERIAL NOT NULL,
    "user_id" TEXT NOT NULL,
    "recipient_name" TEXT,
    "goal" TEXT,
    "facts" TEXT,
    "language" TEXT,
    "signature" TEXT,
    "to_email" TEXT NOT NULL,
    "reply_to" TEXT,
    "from_name" TEXT,
    "subject" TEXT,
    "body" TEXT,
    "attachments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "approved_at" TIMESTAMP(3),
    "approved_hash" TEXT,
    "sent_via" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "journey_id" TEXT,
    "tool_call_id" TEXT,

    CONSTRAINT "outgoing_emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mail_accounts" (
    "user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "refresh_token" TEXT NOT NULL,

    CONSTRAINT "mail_accounts_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outgoing_emails_tool_call_id_key" ON "outgoing_emails"("tool_call_id");

-- CreateIndex
CREATE INDEX "outgoing_emails_status_id_idx" ON "outgoing_emails"("status", "id");

-- CreateIndex
CREATE INDEX "outgoing_emails_user_id_idx" ON "outgoing_emails"("user_id");

-- AddForeignKey
ALTER TABLE "outgoing_emails" ADD CONSTRAINT "outgoing_emails_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Fingerprint of what the user approved. The web app stores it when the user
-- approves an email, and the mail worker recomputes it before sending, so an
-- email changed after approval goes back to being a draft.
CREATE OR REPLACE FUNCTION email_content_hash(
  to_email text,
  subject text,
  body text,
  attachments text[]
) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT encode(
    sha256(
      convert_to(
        coalesce(to_email, '') || chr(31) ||
        coalesce(subject, '') || chr(31) ||
        coalesce(body, '') || chr(31) ||
        array_to_string(coalesce(attachments, ARRAY[]::text[]), chr(30)),
        'UTF8'
      )
    ),
    'hex'
  )
$$;
