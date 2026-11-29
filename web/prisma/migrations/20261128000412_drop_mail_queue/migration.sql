/*
  Warnings:

  - You are about to drop the `mail_accounts` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `outgoing_emails` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "mail_accounts" DROP CONSTRAINT "mail_accounts_user_id_fkey";

-- DropForeignKey
ALTER TABLE "outgoing_emails" DROP CONSTRAINT "outgoing_emails_user_id_fkey";

-- DropTable
DROP TABLE "mail_accounts";

-- DropTable
DROP TABLE "outgoing_emails";

-- The fingerprint the mail worker checked before sending.
DROP FUNCTION IF EXISTS email_content_hash(text, text, text, text[]);
