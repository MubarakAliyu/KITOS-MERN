import { pathToFileURL } from "node:url";
import mongoose from "mongoose";

import { env, isProduction } from "../config/env.js";
import { connectDb, disconnectDb } from "../config/db.js";
import { isRemoteDatabase } from "../seed/seed.js";
import { User } from "../models/User.js";
import { logActivity } from "../lib/audit.js";
import { PASSWORD_RULE, PASSWORD_RULE_MESSAGE } from "../config/constants.js";

/**
 * Lets one administrator back into their own account.
 *
 * The recovery path for the one account that cannot be recovered from inside
 * the product: an administrator resets anybody's password from the Users
 * screen, but they have to be signed in to reach it, and the forgotten-password
 * email cannot leave Render's free tier (ADR-035). An administrator locked out
 * of production had nothing left but a re-seed, which would destroy every real
 * record on the way to fixing a password.
 *
 * So: the narrowest possible tool. One named account, which must already be an
 * administrator; a password supplied in the environment and never printed;
 * nothing created, nothing deleted, no other document touched.
 *
 *   NODE_ENV=production \
 *   MONGODB_URI="mongodb+srv://…" \
 *   NEW_ADMIN_PASSWORD="…" \
 *   npm run reset-admin
 *
 * `ADMIN_EMAIL` overrides which administrator, for a centre whose admin is
 * not the seeded address.
 */

const DEFAULT_ADMIN_EMAIL = "admin@kidsintech.school";

/**
 * The minimum this script accepts, which is longer than the product's own.
 *
 * `PASSWORD_RULE` (8 characters with a letter and a number) is what the API
 * asks of everyone. This is the one administrator account on a public URL,
 * set by someone with a shell open and no keyboard-entry limits, so it asks
 * for the same 10 the production seed asks of `DEMO_ADMIN_PASSWORD`.
 */
const MIN_LENGTH = 10;

/**
 * Refuses a database that is not on this machine unless NODE_ENV says
 * production — the seed's guard, and the same reasoning (see
 * `assertSafeDestination` there).
 *
 * The destination is checked as well as the label, because NODE_ENV is a
 * thing someone forgets and the host in the connection string is a fact
 * about where the write is going.
 */
export function assertSafeDestination(uri, nodeEnv) {
  if (isProduction()) return;
  if (!isRemoteDatabase(uri)) return;

  throw new Error(
    "Refusing to write to a remote database while NODE_ENV is not production.\n" +
      "MONGODB_URI points at a host that is not this machine, but NODE_ENV is " +
      `"${nodeEnv ?? "unset"}".\n\n` +
      'PowerShell:  $env:NODE_ENV="production"\n' +
      "bash:        NODE_ENV=production npm run reset-admin"
  );
}

/** Checks the supplied password without ever putting it in a message. */
export function assertUsablePassword(password) {
  const value = String(password ?? "");

  if (value === "") {
    throw new Error(
      "NEW_ADMIN_PASSWORD is not set.\n\n" +
        'PowerShell:  $env:NEW_ADMIN_PASSWORD="…"\n' +
        "bash:        NEW_ADMIN_PASSWORD='…' npm run reset-admin\n\n" +
        "Use quotes, and prefer a passphrase: it is typed once and stored as " +
        "a bcrypt hash."
    );
  }

  if (value.length < MIN_LENGTH) {
    // The length, never the value.
    throw new Error(
      `NEW_ADMIN_PASSWORD must be at least ${MIN_LENGTH} characters; the one ` +
        `supplied is ${value.length}.`
    );
  }

  if (!PASSWORD_RULE.test(value)) {
    throw new Error(`NEW_ADMIN_PASSWORD is not usable: ${PASSWORD_RULE_MESSAGE}`);
  }
}

/**
 * Resets one administrator's password and clears what blocks their sign-in.
 *
 * Returns what changed, so the caller can print it and a test can assert on
 * it. The password is not in the return value and never reaches the log.
 *
 * @param {{ email: string, password: string, ip?: string }} input
 */
export async function resetAdminPassword({ email, password, ip = "script" }) {
  /**
   * `token_version` is `select: false`, so without asking for it the bump
   * below would start from `undefined` and be silently lost — the old
   * sessions would stay signed in, which is the opposite of what a password
   * reset is for.
   */
  const user = await User.findOne({
    email: String(email).trim().toLowerCase(),
  }).select("+token_version +password_hash +reset_token_hash +reset_token_expires_at");

  if (!user) {
    throw new Error(
      `No account found for ${email}.\n` +
        "Check the address, or set ADMIN_EMAIL to the right one. This script " +
        "does not create accounts."
    );
  }

  /**
   * Only an administrator, and only one that already is one.
   *
   * A script that could promote an account would be a privilege-escalation
   * tool with a friendly name. The role is read, never written.
   */
  if (user.role !== "admin") {
    // "an instructor", "a parent": the article follows the word.
    const article = /^[aeiou]/i.test(user.role) ? "an" : "a";
    throw new Error(
      `${email} is ${article} ${user.role} account, not an administrator.\n` +
        "This script only resets an administrator's password, and never " +
        "changes anybody's role."
    );
  }

  const before = {
    is_active: user.is_active !== false,
    must_reset_password: Boolean(user.must_reset_password),
    token_version: user.token_version ?? 0,
    had_pending_reset: Boolean(user.reset_token_hash),
  };

  await user.setPassword(password);

  // Deactivation is the only lock this product actually persists; the
  // sign-in rate limit is in memory and clears itself (see the note below).
  user.is_active = true;
  user.must_reset_password = false;

  // A half-finished "forgot password" must not stay usable after this.
  user.reset_token_hash = null;
  user.reset_token_expires_at = null;

  // Every session and every token issued before now stops working.
  user.revokeTokens();

  await user.save();

  await logActivity({
    actor: { id: user._id, role: user.role, name: user.name },
    action: "admin_password_reset_by_script",
    description: `Administrator password reset from the command line for ${user.email}`,
    target_type: "user",
    target_id: String(user._id),
    meta: {
      reactivated: !before.is_active,
      cleared_must_reset: before.must_reset_password,
      cleared_pending_reset: before.had_pending_reset,
      token_version: user.token_version,
    },
    ip,
  });

  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    reactivated: !before.is_active,
    cleared_must_reset: before.must_reset_password,
    cleared_pending_reset: before.had_pending_reset,
    token_version_from: before.token_version,
    token_version_to: user.token_version,
  };
}

/** What the script says it did. Never the password. */
function report(result) {
  const lines = [
    "",
    "  Administrator password reset.",
    "",
    `    Account        ${result.name} <${result.email}>`,
    `    Password       set (stored as a bcrypt hash; not shown here)`,
    `    Must change    ${
      result.cleared_must_reset
        ? "cleared — they sign in straight to the dashboard"
        : "was already clear"
    }`,
    `    Active         ${
      result.reactivated ? "reactivated — the account was deactivated" : "already active"
    }`,
    `    Pending reset  ${
      result.cleared_pending_reset
        ? "a forgotten-password link was outstanding and is now void"
        : "none outstanding"
    }`,
    `    Sessions       all signed out (token version ${result.token_version_from} → ${result.token_version_to})`,
    "",
    "  Sign in with the new password, then change it from Settings if it was",
    "  shared with anyone on the way here.",
    "",
  ];

  /**
   * The one thing this script cannot fix, said plainly.
   *
   * Ten failed attempts in fifteen minutes blocks that address and identifier
   * (PRD §10). That counter lives in the API process's memory, not in the
   * database, so nothing here clears it — and someone who has just been
   * locked out would otherwise read a cheerful success message and conclude
   * the reset had failed.
   */
  lines.push(
    "  If sign-in still refuses you right away, you have probably hit the rate",
    "  limit from trying: it is 10 attempts per 15 minutes per address, it is",
    "  held in the API's memory rather than the database, and it clears on its",
    "  own. Wait a quarter of an hour.",
    ""
  );

  console.log(lines.join("\n"));
}

async function main() {
  const email = (process.env.ADMIN_EMAIL ?? DEFAULT_ADMIN_EMAIL).trim();
  const password = process.env.NEW_ADMIN_PASSWORD ?? "";

  assertSafeDestination(env.MONGODB_URI, process.env.NODE_ENV);
  assertUsablePassword(password);

  await connectDb();
  try {
    const result = await resetAdminPassword({ email, password });
    report(result);
  } finally {
    await disconnectDb();
  }
}

/**
 * Run only when invoked directly, so the tests can import the pieces above
 * without a script executing against whatever database they are pointed at.
 */
const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main().catch(async (error) => {
    console.error(`\n  ${error.message}\n`);
    // Mongoose keeps the process alive on its own.
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
  });
}
