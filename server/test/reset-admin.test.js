import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { app, makeUser, auth, resetState, PASSWORD } from "./helpers.js";
import { User } from "../src/models/User.js";
import { ActivityLog } from "../src/models/ActivityLog.js";
import {
  assertSafeDestination,
  assertUsablePassword,
  resetAdminPassword,
} from "../src/scripts/reset-admin.js";

/**
 * The way back into a locked-out administrator account.
 *
 * It is the one account the product cannot recover by itself: an
 * administrator resets anyone's password from the Users screen, but has to be
 * signed in to get there, and the forgotten-password email cannot leave
 * Render's free tier (ADR-035). Before this script the only way back was a
 * re-seed, which fixes a password by destroying every real record.
 *
 * So what is tested here is mostly what the script *refuses* to do. It writes
 * to a live database by design; the guards are the whole product.
 */

let server;

beforeEach(async () => {
  await resetState();
  server = app();
});

const NEW_PASSWORD = "A-long-enough-1";

describe("the destination guard", () => {
  /** The seed's guard, for the same reason: NODE_ENV is a thing people forget. */
  it("refuses a remote database when NODE_ENV is not production", () => {
    expect(() =>
      assertSafeDestination("mongodb+srv://cluster.example.net/kitos", "development")
    ).toThrow(/refusing to write to a remote database/i);

    expect(() =>
      assertSafeDestination("mongodb://db.example.net:27017/kitos", undefined)
    ).toThrow(/refusing to write to a remote database/i);
  });

  it("allows this machine's database whatever NODE_ENV says", () => {
    expect(() =>
      assertSafeDestination("mongodb://127.0.0.1:27017/kitos", "development")
    ).not.toThrow();
    expect(() =>
      assertSafeDestination("mongodb://localhost:27017/kitos", undefined)
    ).not.toThrow();
  });

  /**
   * A connection string the guard cannot read is not one it can vouch for,
   * so the safe answer to "might this be production?" is yes.
   */
  it("treats an unreadable connection string as remote", () => {
    expect(() => assertSafeDestination("not-a-uri", "development")).toThrow(
      /refusing to write/i
    );
  });
});

describe("the password check", () => {
  it("refuses an absent password and says how to set one", () => {
    expect(() => assertUsablePassword(undefined)).toThrow(
      /NEW_ADMIN_PASSWORD is not set/
    );
    expect(() => assertUsablePassword("")).toThrow(/NEW_ADMIN_PASSWORD is not set/);
  });

  it("refuses one that is too short, or has no digit", () => {
    expect(() => assertUsablePassword("Short-1")).toThrow(/at least 10 characters/);
    expect(() => assertUsablePassword("no-digits-here")).toThrow(/not usable/);
  });

  /** A rejection message that quotes the password would defeat the point. */
  it("never puts the password in the message", () => {
    const secret = "Hunter2";
    let message = "";
    try {
      assertUsablePassword(secret);
    } catch (error) {
      message = error.message;
    }
    expect(message).not.toContain(secret);
    expect(message).toContain("7"); // its length, which is safe to say
  });

  it("accepts a usable one", () => {
    expect(() => assertUsablePassword(NEW_PASSWORD)).not.toThrow();
  });
});

describe("resetting the administrator", () => {
  it("sets a password that signs in, and retires the old one", async () => {
    const admin = await makeUser({
      role: "admin",
      email: "admin@kidsintech.school",
    });

    await resetAdminPassword({
      email: "admin@kidsintech.school",
      password: NEW_PASSWORD,
    });

    const signedIn = await request(server)
      .post("/login")
      .send({ email: "admin@kidsintech.school", password: NEW_PASSWORD });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user.role).toBe("admin");

    const withOld = await request(server)
      .post("/login")
      .send({ email: "admin@kidsintech.school", password: PASSWORD });
    expect(withOld.status).toBe(401);

    expect(String(admin._id)).toBe(signedIn.body.user.id);
  });

  it("signs the account out everywhere", async () => {
    const admin = await makeUser({ role: "admin", email: "a@kit.test" });
    const before = await User.findById(admin._id).select("+token_version");

    const result = await resetAdminPassword({
      email: "a@kit.test",
      password: NEW_PASSWORD,
    });

    const after = await User.findById(admin._id).select("+token_version");
    expect(after.token_version).toBe((before.token_version ?? 0) + 1);
    expect(result.token_version_to).toBe(result.token_version_from + 1);

    // A token minted before the reset is refused from here on.
    const stale = await request(server).get("/user/me").set(auth(before));
    expect(stale.status).toBe(401);
  });

  it("reactivates a deactivated account and clears the forced change", async () => {
    const admin = await makeUser({
      role: "admin",
      email: "a@kit.test",
      is_active: false,
      must_reset_password: true,
    });

    const result = await resetAdminPassword({
      email: "a@kit.test",
      password: NEW_PASSWORD,
    });

    expect(result.reactivated).toBe(true);
    expect(result.cleared_must_reset).toBe(true);

    const stored = await User.findById(admin._id);
    expect(stored.is_active).toBe(true);
    expect(stored.must_reset_password).toBe(false);

    // Straight in, with no forced-change detour.
    const signedIn = await request(server)
      .post("/login")
      .send({ email: "a@kit.test", password: NEW_PASSWORD });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.must_reset_password).toBeUndefined();
  });

  /** A half-finished "forgot password" must not stay usable afterwards. */
  it("voids an outstanding reset link", async () => {
    const admin = await makeUser({ role: "admin", email: "a@kit.test" });
    await User.updateOne(
      { _id: admin._id },
      {
        reset_token_hash: "whatever-was-emailed",
        reset_token_expires_at: new Date(Date.now() + 3600_000),
      }
    );

    const result = await resetAdminPassword({
      email: "a@kit.test",
      password: NEW_PASSWORD,
    });

    expect(result.cleared_pending_reset).toBe(true);
    const stored = await User.findById(admin._id).select(
      "+reset_token_hash +reset_token_expires_at"
    );
    expect(stored.reset_token_hash).toBeNull();
    expect(stored.reset_token_expires_at).toBeNull();
  });

  /**
   * A script that could promote an account would be a privilege-escalation
   * tool with a friendly name.
   */
  it.each(["instructor", "parent", "student"])(
    "refuses to touch a %s account, and does not promote it",
    async (role) => {
      const user = await makeUser({ role, email: "someone@kit.test" });

      await expect(
        resetAdminPassword({ email: "someone@kit.test", password: NEW_PASSWORD })
      ).rejects.toThrow(/not an administrator/);

      const stored = await User.findById(user._id).select("+password_hash");
      expect(stored.role).toBe(role);
      // Untouched: the old password still works.
      expect(await stored.verifyPassword(PASSWORD)).toBe(true);
    }
  );

  it("says so plainly when there is no such account", async () => {
    await makeUser({ role: "admin", email: "admin@kidsintech.school" });

    await expect(
      resetAdminPassword({ email: "nobody@kit.test", password: NEW_PASSWORD })
    ).rejects.toThrow(/No account found for nobody@kit.test/);
  });

  it("changes nothing but that one account", async () => {
    await makeUser({ role: "admin", email: "a@kit.test" });
    const other = await makeUser({ role: "admin", email: "b@kit.test" });
    const instructor = await makeUser({ role: "instructor" });

    await resetAdminPassword({ email: "a@kit.test", password: NEW_PASSWORD });

    for (const untouched of [other, instructor]) {
      const stored = await User.findById(untouched._id).select(
        "+password_hash +token_version"
      );
      expect(await stored.verifyPassword(PASSWORD)).toBe(true);
      expect(stored.token_version ?? 0).toBe(0);
    }
  });

  /** Every security event writes a row, and the row never holds the credential. */
  it("writes an audit row that does not contain the password", async () => {
    await makeUser({ role: "admin", email: "a@kit.test" });

    await resetAdminPassword({ email: "a@kit.test", password: NEW_PASSWORD });

    const entry = await ActivityLog.findOne({
      action: "admin_password_reset_by_script",
    });
    expect(entry).toBeTruthy();
    expect(entry.description).toContain("a@kit.test");
    expect(JSON.stringify(entry.toObject())).not.toContain(NEW_PASSWORD);
  });

  it("returns what it changed, and not the password", async () => {
    await makeUser({ role: "admin", email: "a@kit.test" });

    const result = await resetAdminPassword({
      email: "a@kit.test",
      password: NEW_PASSWORD,
    });

    expect(result).toMatchObject({
      email: "a@kit.test",
      reactivated: false,
      cleared_must_reset: false,
      cleared_pending_reset: false,
    });
    expect(JSON.stringify(result)).not.toContain(NEW_PASSWORD);
  });

  it("matches the address whatever case it is given in", async () => {
    await makeUser({ role: "admin", email: "admin@kidsintech.school" });

    const result = await resetAdminPassword({
      email: "  ADMIN@KidsInTech.school  ",
      password: NEW_PASSWORD,
    });

    expect(result.email).toBe("admin@kidsintech.school");
  });
});
