import argparse
import base64
import json
import mimetypes
import os
import smtplib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage
from email.utils import formataddr

import psycopg2
from psycopg2.extras import RealDictCursor

DATABASE_URL = os.getenv("DATABASE_URL", "")
MODEL_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")

MODEL_NAME = os.getenv("OLLAMA_MODEL", "gemma3n:e4b")
MODEL_API_KEY = os.getenv("MODEL_API_KEY", "")

DEFAULT_LANGUAGE = os.getenv("EMAIL_LANGUAGE", "English")
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "")
ALLOW_SHARED_SMTP = os.getenv("ALLOW_SHARED_SMTP", "1") == "1"
SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "465"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SENDER_NAME = os.getenv("SENDER_NAME", "Visa Assistant")


#model

def build_prompt(name: str, goal: str, facts: str, language: str) -> str:
    prompt = (
        f"Write a short, polite, formal email in this language: {language}.\n"
        f"Recipient: {name}.\n"
        f"Purpose of the email: {goal}.\n"
    )
    if facts:
        prompt += f"Exact facts to use as they are, without changing them: {facts}.\n"
    prompt += (
        "STRICT RULES: use ONLY the information given above. Do NOT invent or guess "
        "any dates, numbers, names, document titles or other details. If a detail is "
        "missing, leave it out. Do not add a signature or placeholders like [Name].\n"
        "Output format: the first line is only the subject, then an empty line, "
        "then the body of the email. No comments, no markdown."
    )
    return prompt


def call_model(prompt: str) -> str:
    openai_style = "/v1/" in MODEL_URL or MODEL_URL.rstrip("/").endswith("/completions")
    payload = {"model": MODEL_NAME, "messages": [{"role": "user", "content": prompt}]}
    if not openai_style:
        payload["stream"] = False

    headers = {"Content-Type": "application/json"}
    if MODEL_API_KEY:
        headers["Authorization"] = f"Bearer {MODEL_API_KEY}"

    req = urllib.request.Request(MODEL_URL, data=json.dumps(payload).encode("utf-8"),
                                 headers=headers)
    with urllib.request.urlopen(req, timeout=300) as resp:
        data = json.load(resp)

    if "choices" in data:
        return data["choices"][0]["message"]["content"].strip()
    return data["message"]["content"].strip()


def write_email(name, goal, facts, language, signature):
    text = call_model(build_prompt(name, goal, facts or "", language or DEFAULT_LANGUAGE))
    subject, _, body = text.partition("\n")
    for prefix in ("Subject:", "Тема:", "Betreff:"):
        subject = subject.replace(prefix, "")
    subject = subject.strip(" *#\"")
    body = body.strip()
    if not subject or not body:
        raise RuntimeError("Empty mail")
    if signature:
        body += f"\n\n{signature}"
    return subject, body


#draft

def generate_pending(conn, limit: int = 20) -> int:
    done = 0
    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            """SELECT id, recipient_name, goal, facts, language, signature
               FROM outgoing_emails
               WHERE status = 'pending'
               ORDER BY id
               LIMIT %s
               FOR UPDATE SKIP LOCKED""",
            (limit,),
        )
        for row in cur.fetchall():
            try:
                subject, body = write_email(row["recipient_name"], row["goal"], row["facts"], row["language"], row["signature"])
                cur.execute(
                    """UPDATE outgoing_emails
                       SET subject = %s, body = %s, status = 'draft', error = NULL,
                           approved_at = NULL, approved_hash = NULL, updated_at = now()
                       WHERE id = %s""",
                    (subject, body, row["id"]),
                )
                done += 1
                print(f"[generate] #{row['id']}:draft is ready, waiting for the approve")
            except Exception as e:
                cur.execute(
                    "UPDATE outgoing_emails SET status = 'failed', error = %s, updated_at = now() WHERE id = %s",
                    (f"generate: {e}", row["id"]),
                )
                print(f"[generate] #{row['id']}: Error: {e}")
    conn.commit()
    return done


# sending

def build_message(from_header, to, subject, body, reply_to, attachments) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = from_header
    msg["To"] = to
    msg["Subject"] = subject
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(body)
    for path in attachments or []:
        if not os.path.isfile(path):
            raise FileNotFoundError(f"no such attachment is found: {path}")
        ctype, _ = mimetypes.guess_type(path)
        maintype, subtype = (ctype or "application/octet-stream").split("/", 1)
        with open(path, "rb") as f:
            msg.add_attachment(f.read(), maintype=maintype, subtype=subtype,
                               filename=os.path.basename(path))
    return msg


def gmail_send(msg: EmailMessage, refresh_token: str) -> None:
    if not (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET):
        raise RuntimeError("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET is not found")

    token_req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=urllib.parse.urlencode({
            "client_id": GOOGLE_CLIENT_ID,
            "client_secret": GOOGLE_CLIENT_SECRET,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        }).encode("utf-8"),
    )
    with urllib.request.urlopen(token_req, timeout=30) as resp:
        access_token = json.load(resp)["access_token"]

    raw = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")
    send_req = urllib.request.Request(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        data=json.dumps({"raw": raw}).encode("utf-8"),
        headers={"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(send_req, timeout=60):
        pass


def smtp_send(msg: EmailMessage) -> None:
    if not (SMTP_USER and SMTP_PASSWORD):
        raise RuntimeError("No SMTP_USER / SMTP_PASSWORD")
    with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT) as server:
        server.login(SMTP_USER, SMTP_PASSWORD)
        server.send_message(msg)


def deliver(row) -> str:
    if row["refresh_token"] and row["account_email"]:
        from_header = formataddr((row["from_name"] or "", row["account_email"]))
        msg = build_message(from_header, row["to_email"], row["subject"], row["body"],
                            row["reply_to"], row["attachments"])
        gmail_send(msg, row["refresh_token"])
        return "gmail"

    if ALLOW_SHARED_SMTP:
        display = f"{row['from_name']} via {SENDER_NAME}" if row["from_name"] else SENDER_NAME
        msg = build_message(formataddr((display, SMTP_USER)), row["to_email"], row["subject"],
                            row["body"], row["reply_to"], row["attachments"])
        smtp_send(msg)
        return "shared_smtp"

    raise RuntimeError("Run time error")


def describe_error(e: Exception) -> str:
    if isinstance(e, urllib.error.HTTPError):
        try:
            return f"HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:300]}"
        except Exception:
            return f"HTTP {e.code}"
    return str(e)


def send_approved(conn, limit: int = 20) -> int:
    with conn.cursor() as cur:
        cur.execute(
            """UPDATE outgoing_emails
               SET status = 'draft', approved_at = NULL, approved_hash = NULL,
                   error = 'Waiting for user to approve the new version',
                   updated_at = now()
               WHERE status = 'approved'
                 AND approved_hash IS DISTINCT FROM
                     email_content_hash(to_email, subject, body, attachments)"""
        )
        if cur.rowcount:
            print(f"[send] {cur.rowcount} an email again is a draft")
    conn.commit()

    with conn.cursor(cursor_factory=RealDictCursor) as cur:
        cur.execute(
            """SELECT o.id, o.to_email, o.reply_to, o.from_name, o.subject, o.body, o.attachments,
                      m.email AS account_email, m.refresh_token
               FROM outgoing_emails o
               LEFT JOIN mail_accounts m ON m.user_id = o.user_id
               WHERE o.status = 'approved'
               ORDER BY o.id
               LIMIT %s
               FOR UPDATE OF o SKIP LOCKED""",
            (limit,),
        )
        rows = cur.fetchall()
        if rows:
            cur.execute(
                "UPDATE outgoing_emails SET status = 'sending', updated_at = now() WHERE id = ANY(%s)",
                ([r["id"] for r in rows],),
            )
    conn.commit()

    sent = 0
    for row in rows:
        try:
            via = deliver(row)
            status, error = "sent", None
            sent += 1
            print(f"[send] #{row['id']}: sent to {row['to_email']} ({via})")
        except Exception as e:
            via, status, error = None, "failed", f"send: {describe_error(e)}"
            print(f"[send] #{row['id']}: error: {error}")
        with conn.cursor() as cur:
            cur.execute(
                """UPDATE outgoing_emails
                   SET status = %s, error = %s, sent_via = %s, updated_at = now(),
                       sent_at = CASE WHEN %s = 'sent' THEN now() ELSE NULL END
                   WHERE id = %s""",
                (status, error, via, status, row["id"]),
            )
        conn.commit()
    return sent


#start

def main() -> None:
    parser = argparse.ArgumentParser(description="Visa center mail writter")
    parser.add_argument("command", choices=["generate", "send", "loop"])
    parser.add_argument("--interval", type=int, default=30, help="pause for n seconds for loop")
    parser.add_argument("--limit", type=int, default=20, help="number of mails per loop")
    args = parser.parse_args()

    if not DATABASE_URL:
        sys.exit("Create DATABASE_URL")
    conn = psycopg2.connect(DATABASE_URL)

    try:
        if args.command == "generate":
            generate_pending(conn, args.limit)
        elif args.command == "send":
            send_approved(conn, args.limit)
        else:
            while True:
                generate_pending(conn, args.limit)
                send_approved(conn, args.limit)
                time.sleep(args.interval)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
