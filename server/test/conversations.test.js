import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import {
  app,
  makeUser,
  makeFamily,
  auth,
  resetState,
  missingId,
} from "./helpers.js";
import { Course } from "../src/models/Course.js";
import { Enrollment } from "../src/models/Enrollment.js";
import { Conversation } from "../src/models/Conversation.js";
import { Student } from "../src/models/Student.js";

/**
 * Starting a conversation on a database nobody seeded threads into.
 *
 * Every thread in the product used to exist because the seed had made one.
 * After `SEED_MODE=minimal` — which is what a new centre actually runs —
 * there were none, and no way to make one: the instructor's "Message
 * Student" button dropped them on a screen that said "No student
 * conversations", and the parent and pupil support screens said "Support is
 * currently unavailable", which was true and unfixable from the UI.
 *
 * So these tests start from nothing on purpose. The fixtures here build the
 * same shape a minimal seed leaves behind — accounts, and whatever
 * enrolment the rule under test needs — and never a conversation.
 */

let server;

beforeEach(async () => {
  await resetState();
  server = app();
});

const post = (user, path, body) =>
  request(server).post(path).set(auth(user)).send(body);
const get = (user, path) => request(server).get(path).set(auth(user));

function expectOk(res, expected = 200) {
  if (res.status !== expected) {
    throw new Error(
      `expected ${expected}, got ${res.status}: ${JSON.stringify(res.body)}`
    );
  }
}

/** A pupil enrolled on a course the instructor teaches. */
async function teachingPair() {
  const instructor = await makeUser({ role: "instructor" });
  const { parent, childUser, student } = await makeFamily();

  const course = await Course.create({
    title: "Scratch Programming",
    programme_track: "scratch",
    instructor_id: instructor._id,
    status: "published",
    price_kobo: 1500000,
    payment_type: "one_time",
  });
  await Enrollment.create({
    student_id: student._id,
    course_id: course._id,
    status: "active",
  });

  return { instructor, parent, childUser, student, course };
}

describe("POST /conversations", () => {
  it("creates the instructor's thread with a pupil they teach", async () => {
    const { instructor, childUser } = await teachingPair();

    const res = await post(instructor, "/conversations", {
      user_id: String(childUser._id),
    });

    expectOk(res);
    expect(res.body.participant_id).toBe(String(childUser._id));
    expect(res.body.participant_role).toBe("student");
    expect(await Conversation.countDocuments({})).toBe(1);
  });

  /**
   * Idempotent, because the button is a button: a double click, or a second
   * person opening the same thread, must not make two. The pair key is what
   * enforces it, and this is the test that it is actually used.
   */
  it("returns the same thread when asked twice", async () => {
    const { instructor, childUser } = await teachingPair();
    const body = { user_id: String(childUser._id) };

    const first = await post(instructor, "/conversations", body);
    const second = await post(instructor, "/conversations", body);

    expectOk(first);
    expectOk(second);
    expect(second.body.id).toBe(first.body.id);
    expect(await Conversation.countDocuments({})).toBe(1);
  });

  it("finds the thread the other person started", async () => {
    const { instructor, childUser } = await teachingPair();

    const theirs = await post(childUser, "/conversations", {
      user_id: String(instructor._id),
    });
    const mine = await post(instructor, "/conversations", {
      user_id: String(childUser._id),
    });

    expect(mine.body.id).toBe(theirs.body.id);
  });

  /** The rule the product exists to enforce, checked at the new door too. */
  it("refuses a pupil starting a thread with another pupil", async () => {
    const one = await makeFamily();
    const two = await makeFamily();

    const res = await post(one.childUser, "/conversations", {
      user_id: String(two.childUser._id),
    });

    expect(res.status).toBe(403);
    expect(res.body.reason).toMatch(/pupil-to-pupil/i);
  });

  it("refuses an instructor who does not teach that pupil", async () => {
    const stranger = await makeUser({ role: "instructor" });
    const { childUser } = await teachingPair();

    const res = await post(stranger, "/conversations", {
      user_id: String(childUser._id),
    });

    expect(res.status).toBe(403);
  });

  /**
   * instructor↔parent is in the pair table, which on its own let any
   * instructor at the school message any parent. The relationship is a
   * child in common, so that is the condition.
   */
  it("refuses an instructor who teaches none of that parent's children", async () => {
    const stranger = await makeUser({ role: "instructor" });
    const { parent } = await teachingPair();

    const res = await post(stranger, "/conversations", {
      user_id: String(parent._id),
    });

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/parent of a pupil you teach/i);
  });

  it("allows the instructor who does teach their child", async () => {
    const { instructor, parent } = await teachingPair();

    const res = await post(instructor, "/conversations", {
      user_id: String(parent._id),
    });

    expectOk(res);
    expect(res.body.participant_role).toBe("parent");
  });

  it("adds the parent as a read-only observer of their child's thread", async () => {
    const { instructor, childUser, parent } = await teachingPair();

    const res = await post(instructor, "/conversations", {
      user_id: String(childUser._id),
    });

    const row = await Conversation.findById(res.body.id);
    expect(row.observer_ids.map(String)).toContain(String(parent._id));

    // Read-only: the parent sees it, and may not write in it.
    const seen = await get(parent, "/conversations");
    expect(seen.body.find((c) => c.id === res.body.id)?.observing).toBe(true);

    const attempt = await post(parent, "/messages", {
      conversation_id: res.body.id,
      message: "Let me answer for my child",
    });
    expect(attempt.status).toBe(403);
  });

  it("rejects a body that names nobody, and one that names both", async () => {
    const admin = await makeUser({ role: "admin" });

    expect((await post(admin, "/conversations", {})).status).toBe(400);
    expect(
      (
        await post(admin, "/conversations", {
          user_id: missingId(),
          support: true,
        })
      ).status
    ).toBe(400);
  });

  it("404s for an account that does not exist", async () => {
    const admin = await makeUser({ role: "admin" });
    const res = await post(admin, "/conversations", { user_id: missingId() });
    expect(res.status).toBe(404);
  });
});

describe("support conversations", () => {
  it("opens a parent's support thread with no seeding at all", async () => {
    const admin = await makeUser({ role: "admin" });
    const { parent } = await makeFamily();

    const res = await post(parent, "/conversations", { support: true });

    expectOk(res);
    expect(res.body.participant_id).toBe(String(admin._id));
    expect(res.body.is_support).toBe(true);
  });

  /**
   * A parent writes to the school, not to a named member of staff — so the
   * thread is labelled "Kids In Tech Support" on their side. The admin
   * answering sees the parent's real name, because they are answering a
   * person.
   */
  it("labels it for the family and names the person for the admin", async () => {
    const admin = await makeUser({ role: "admin", name: "Mrs Yakubu" });
    const { parent } = await makeFamily();

    const started = await post(parent, "/conversations", { support: true });
    expect(started.body.participant_name).toBe("Kids In Tech Support");

    const theirs = await get(admin, "/conversations");
    const row = theirs.body.find((c) => c.id === started.body.id);
    expect(row.participant_name).toBe("Test Parent");
    expect(row.is_support).toBeUndefined();
  });

  it("returns the same support thread every time", async () => {
    await makeUser({ role: "admin" });
    const { parent } = await makeFamily();

    const first = await post(parent, "/conversations", { support: true });
    const second = await post(parent, "/conversations", { support: true });

    expect(second.body.id).toBe(first.body.id);
    expect(await Conversation.countDocuments({})).toBe(1);
  });

  /**
   * Two administrators is the ordinary case for a centre with a manager and
   * an assistant. The thread must not depend on which of them the picker
   * happens to land on.
   */
  it("stays on one thread when the school has several admins", async () => {
    await makeUser({ role: "admin", name: "First Admin" });
    await makeUser({ role: "admin", name: "Second Admin" });
    const { parent } = await makeFamily();

    const first = await post(parent, "/conversations", { support: true });
    const second = await post(parent, "/conversations", { support: true });

    expect(second.body.id).toBe(first.body.id);
  });

  it("lets a pupil reach support too", async () => {
    await makeUser({ role: "admin" });
    const { childUser } = await makeFamily();

    const res = await post(childUser, "/conversations", { support: true });

    expectOk(res);
    expect(res.body.participant_name).toBe("Kids In Tech Support");
  });

  it("says so plainly when there is no administrator to receive it", async () => {
    const { parent } = await makeFamily();

    const res = await post(parent, "/conversations", { support: true });

    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/support is unavailable/i);
  });

  it("refuses an administrator asking for support", async () => {
    const admin = await makeUser({ role: "admin" });
    const res = await post(admin, "/conversations", { support: true });
    expect(res.status).toBe(400);
  });
});

describe("GET /chat/contacts", () => {
  it("offers an instructor their pupils and those pupils' parents", async () => {
    const { instructor, childUser, parent } = await teachingPair();
    await makeFamily(); // A family they do not teach.

    const res = await get(instructor, "/chat/contacts");

    expectOk(res);
    const ids = res.body.map((c) => c.id);
    expect(ids).toContain(String(childUser._id));
    expect(ids).toContain(String(parent._id));
    expect(res.body.filter((c) => c.role === "parent")).toHaveLength(1);
  });

  it("offers a parent their children's instructors and support", async () => {
    await makeUser({ role: "admin" });
    const { parent, instructor } = await teachingPair();
    await makeUser({ role: "instructor", name: "Unrelated Teacher" });

    const res = await get(parent, "/chat/contacts");

    const ids = res.body.map((c) => c.id);
    expect(ids).toContain(String(instructor._id));
    expect(ids).toContain("support");
    // Not every instructor at the school.
    expect(res.body.filter((c) => c.role === "instructor")).toHaveLength(1);
  });

  /**
   * One "Kids In Tech Support" entry, not a staff rota. A family choosing
   * who to write to should see the school.
   */
  it("hides the individual administrators behind one support entry", async () => {
    await makeUser({ role: "admin", name: "First Admin" });
    await makeUser({ role: "admin", name: "Second Admin" });
    const { childUser } = await teachingPair();

    const res = await get(childUser, "/chat/contacts");

    const admins = res.body.filter((c) => c.role === "admin");
    expect(admins).toHaveLength(1);
    expect(admins[0]).toMatchObject({ id: "support", support: true });
  });

  it("offers an admin the real people, because they may message anyone", async () => {
    const admin = await makeUser({ role: "admin" });
    const { instructor, parent, childUser } = await teachingPair();

    const res = await get(admin, "/chat/contacts");

    const ids = res.body.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        String(instructor._id),
        String(parent._id),
        String(childUser._id),
      ])
    );
    expect(ids).not.toContain("support");
  });

  it("offers a pupil nobody until they are enrolled", async () => {
    const { childUser } = await makeFamily();
    await makeUser({ role: "instructor" });

    const res = await get(childUser, "/chat/contacts");

    expect(res.body.filter((c) => c.role === "instructor")).toHaveLength(0);
  });
});

describe("a conversation started this way carries messages", () => {
  it("delivers an instructor's message and the pupil's reply", async () => {
    const { instructor, childUser } = await teachingPair();

    const conversation = await post(instructor, "/conversations", {
      user_id: String(childUser._id),
    });

    const sent = await post(instructor, "/messages", {
      conversation_id: conversation.body.id,
      message: "Well done on this week's project.",
    });
    expectOk(sent, 201);

    const reply = await post(childUser, "/messages", {
      conversation_id: conversation.body.id,
      message: "Thank you!",
    });
    expectOk(reply, 201);

    const transcript = await get(
      childUser,
      `/messages?conversation_id=${conversation.body.id}`
    );
    expect(transcript.body.map((m) => m.message)).toEqual([
      "Well done on this week's project.",
      "Thank you!",
    ]);
  });

  it("shows the thread in both inboxes without a reload of the seed", async () => {
    const { instructor, childUser, student } = await teachingPair();
    expect(student).toBeTruthy();

    const conversation = await post(instructor, "/conversations", {
      user_id: String(childUser._id),
    });
    await post(instructor, "/messages", {
      conversation_id: conversation.body.id,
      message: "Hello",
    });

    const theirs = await get(childUser, "/conversations");
    const mine = await get(instructor, "/conversations");

    expect(theirs.body).toHaveLength(1);
    expect(mine.body).toHaveLength(1);
    expect(theirs.body[0].last_message).toBe("Hello");
  });

  it("leaves no orphaned student profile behind", async () => {
    const { childUser } = await teachingPair();
    expect(await Student.countDocuments({ user_id: childUser._id })).toBe(1);
  });
});
