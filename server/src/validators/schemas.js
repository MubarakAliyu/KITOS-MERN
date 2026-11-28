import { z } from "zod";
import { objectIdSchema } from "../middleware/validate.js";
import { paginationQuery } from "../lib/pagination.js";
import {
  ROLES,
  LANGUAGES,
  PASSWORD_RULE,
  PASSWORD_RULE_MESSAGE,
  CONSENT_SCOPES,
  LESSON_CONTENT_TYPES,
} from "../config/constants.js";

/**
 * Every request body, param and query shape (PRD §10, "Input").
 *
 * `.strict()` is deliberate on write bodies: an unexpected field is a sign the
 * client and the API disagree, and silently ignoring it hides the bug. Read
 * queries are lenient, since a stray `?t=` cache-buster should not 400.
 *
 * Strictness earns its keep only if the schemas actually name everything the
 * retained forms send. They did not, and nine of sixteen admin and instructor
 * writes answered 400 in production as a result — see `blank` below, and
 * `test/admin-forms.test.js`, which posts the exact payload each form builds.
 */

/**
 * An HTML form's "not filled in" is an empty string, not an absent key.
 *
 * A `<select>` with no choice made submits `""`; a cleared number input
 * coerces to `0` or `NaN`; a field the UI hides for the chosen role still
 * sits in the form state and is sent. `z.optional()` accepts none of those,
 * so an optional field that the user simply left alone failed validation —
 * which is how creating an instructor died on `age` and `programme_track`,
 * two fields the form does not even show for that role.
 *
 * This maps those three spellings of "nothing" onto `undefined` before the
 * inner schema sees them. It is applied per field rather than globally,
 * because `""` is a legitimate value in a few places (clearing a bio) and
 * guessing wrong in bulk would be its own bug.
 */
const blank = (schema) =>
  z.preprocess((value) => {
    if (value === "" || value === null) return undefined;
    if (typeof value === "number" && Number.isNaN(value)) return undefined;
    return value;
  }, schema.optional());

/**
 * A key the UI sends that the API neither stores nor needs.
 *
 * Accepted and dropped, rather than rejected. These are values a form
 * derived for its own display — the instructor's name looked up from the id
 * it is already sending, say — and refusing the whole request over one is a
 * 400 the user cannot act on. Each use names what the field is and why it is
 * safe to lose, so this cannot quietly become a dumping ground: anything
 * that carries information the API should keep belongs in the schema
 * properly, with a model field behind it.
 */
const ignored = z.any().optional().transform(() => undefined);

const password = z
  .string({ error: "A password is required" })
  .regex(PASSWORD_RULE, PASSWORD_RULE_MESSAGE);

const name = z
  .string({ error: "A name is required" })
  .trim()
  .min(2, "Name must be at least 2 characters")
  .max(80, "Name must be 80 characters or fewer");

const email = z
  .string({ error: "An email address is required" })
  .trim()
  .toLowerCase()
  .email("Enter a valid email address");

/** 8–18 is the programme's age range (PRD §3.1). */
const age = z.coerce
  .number({ error: "An age is required" })
  .int("Age must be a whole number")
  .min(8, "Kids In Tech is for ages 8 to 18")
  .max(18, "Kids In Tech is for ages 8 to 18");

/** Accepts either a track slug or the label the frontend's forms submit. */
const programmeTrack = z
  .string({ error: "A programme track is required" })
  .trim()
  .min(1, "A programme track is required");

const phone = z
  .string()
  .trim()
  .max(32, "Phone number is too long")
  .nullish();

// ── Auth ────────────────────────────────────────────────────────────────────

/**
 * The frontend sends the identifier as `email` whether it is an email address
 * or an admission number (`auth-options.js`), so this is a plain non-empty
 * string; `auth.service.js` decides which it is.
 */
export const loginBody = z
  .object({
    email: z.string().trim().min(1, "Enter your email or admission number").optional(),
    identifier: z.string().trim().min(1).optional(),
    password: z.string().min(1, "Enter your password"),
  })
  .refine((data) => Boolean(data.email || data.identifier), {
    message: "Enter your email or admission number",
    path: ["email"],
  });

export const forgotPasswordBody = z.object({ email }).strict();

export const resetPasswordBody = z
  .object({
    token: z.string().trim().min(1).optional(),
    temp_token: z.string().trim().min(1).optional(),
    // Required by the service on the `temp_token` path only — the temporary
    // password the account signed in with. Not a `password` because it is
    // checked against a hash, never set, so the strength rules do not apply.
    current_password: z.string().min(1).optional(),
    password: password.optional(),
    new_password: password.optional(),
  })
  .refine((data) => Boolean(data.password || data.new_password), {
    message: PASSWORD_RULE_MESSAGE,
    path: ["password"],
  })
  .refine((data) => Boolean(data.token || data.temp_token), {
    message: "A reset token is required",
    path: ["token"],
  });

/**
 * `temp_token` is the forced-reset path, where there is no current password to
 * supply; otherwise the current password is required and the service enforces
 * it. `token` is accepted as an alias because the frontend's force-reset
 * screen sends either name.
 */
export const changePasswordBody = z
  .object({
    current_password: z.string().min(1).optional(),
    new_password: password,
    temp_token: z.string().trim().min(1).optional(),
    token: z.string().trim().min(1).optional(),
  })
  .strict();

// ── Own profile ─────────────────────────────────────────────────────────────

export const updateProfileBody = z
  .object({
    name: name.optional(),
    phone,
    avatar_url: z.string().trim().url("Enter a valid URL").nullish(),
  })
  .strict();

export const updateLanguageBody = z
  .object({
    language_preference: z.enum(LANGUAGES, {
      error: "Invalid language code",
    }),
  })
  .strict();

// ── Admin users ─────────────────────────────────────────────────────────────

export const listUsersQuery = z.object({
  role: z.enum(ROLES).optional(),
  status: z.enum(["active", "inactive"]).optional(),
  q: z.string().trim().max(120).optional(),
  ...paginationQuery,
  // The users table renders every row client-side, so default to a ceiling
  // high enough to hold a real school rather than the usual 20.
  limit: paginationQuery.limit.removeDefault().default(100),
});

export const createUserBody = z
  .object({
    role: z.enum(ROLES).default("student"),
    name,
    /**
     * Optional for everyone here, and required for staff and parents by the
     * refinement below.
     *
     * A pupil signs in with an admission number and is not required to have
     * an email at all (FR16, PRD §10) — so the form sends `null` for them,
     * and `email.optional()` rejected it, because `.optional()` admits
     * `undefined` and not `null`. Creating a pupil without an email address
     * was therefore impossible, which is the one case the field exists to
     * allow.
     */
    email: blank(email),
    age: blank(age),
    programme_track: blank(programmeTrack),
    parent_id: blank(objectIdSchema),
    language_preference: blank(z.enum(LANGUAGES)),
    // A profile note the Add User modal collects. `User.bio` has always
    // existed; only the schema was missing it.
    bio: z.string().trim().max(200).nullish(),
    // The admin "Add User" modal posts this when it is draining a pending
    // enrolment request.
    pending_id: blank(objectIdSchema),
  })
  .strict()
  .superRefine((data, ctx) => {
    // Everyone who signs in with an address needs one. A pupil does not.
    if (data.role !== "student" && !data.email) {
      ctx.addIssue({
        code: "custom",
        path: ["email"],
        message: "An email address is required for this role",
      });
    }
  });

export const updateUserBody = z
  .object({
    name: name.optional(),
    email: blank(email),
    role: z.enum(ROLES).optional(),
    age: blank(age),
    programme_track: blank(programmeTrack),
    language_preference: blank(z.enum(LANGUAGES)),
    bio: z.string().trim().max(200).nullish(),
    phone,
  })
  .strict();

/** `{ user_id }` — the body `activateUser`/`deactivateUser` send. */
export const userIdBody = z.object({ user_id: objectIdSchema }).strict();

export const assignInstructorBody = z
  .object({
    user_id: objectIdSchema,
    course_id: z.string().trim().min(1).optional(),
  })
  .strict();

/**
 * Permissions, in either of the two shapes this endpoint serves (ADR-021):
 * the PRD's role matrix (`{ "users.manage": ["admin"] }`) or the roles
 * screen's per-administrator sections (`{ "<id>": { dashboard: true } }`).
 *
 * Validated loosely on purpose. The services decide which keys, roles and
 * ids are real and report back what they ignored; restating those lists here
 * would only let the two drift apart.
 */
export const savePermissionsBody = z
  .object({
    permissions: z
      .record(
        z.string(),
        z.union([z.array(z.enum(ROLES)), z.record(z.string(), z.boolean())])
      )
      .optional(),
  })
  .passthrough();

// ── Parents, students ───────────────────────────────────────────────────────

/**
 * A parent adding a child. `consent` is required and must be accepted: the
 * API will not create a child account on an unticked box, even though the
 * student record would simply stay `pending`.
 */
export const addChildBody = z
  .object({
    name,
    age,
    programme_track: programmeTrack,
    consent: z
      .object({
        version: z.string().trim().min(1, "A consent version is required"),
        accepted: z.literal(true, {
          error: "Parental consent must be accepted to add a child",
        }),
        scopes: z.array(z.enum(CONSENT_SCOPES)).optional(),
      })
      .strict(),
  })
  .strict();

export const studentIdParam = z.object({ id: objectIdSchema });

// ── Platform settings ───────────────────────────────────────────────────────

export const updateSettingsBody = z
  .object({
    platform_name: z.string().trim().min(1).max(80).optional(),
    welcome_message: z.string().trim().max(500).optional(),
    primary_color: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/, "Enter a hex colour such as #10B981")
      .optional(),
    logo_url: z.string().trim().min(1).optional(),
    permissions: z.record(z.string(), z.array(z.enum(ROLES))).optional(),
  })
  .strict();

// ── Notifications ───────────────────────────────────────────────────────────

/** Lenient: the frontend appends `?user_id=` from its mock-era habit. */
export const listNotificationsQuery = z.object({
  user_id: objectIdSchema.optional(),
});

export const sendNotificationBody = z
  .object({
    type: z.string().trim().max(60).optional(),
    title: z.string().trim().min(1, "A title is required").max(120),
    message: z.string().trim().max(1000).optional(),
    link: z.string().trim().max(300).nullish(),
    audience: z.enum(["all", "role", "course"]).optional(),
    target: z.string().trim().max(60).nullish(),
    /** Batch 3: a course audience reaches its pupils, their parents and its instructor. */
    course_id: objectIdSchema.optional(),
    // adminNotify.js sends an arbitrary event payload alongside the copy.
    priority: z.boolean().optional(),
  })
  .passthrough();

// ── Programme tracks ────────────────────────────────────────────

export const listTracksQuery = z.object({
  /** The admin page asks for archived tracks too; the forms do not. */
  include_archived: z
    .preprocess(
      (v) => (v === "" || v === undefined ? undefined : v),
      z.enum(["0", "1", "true", "false"])
    )
    .optional(),
});

export const createTrackBody = z
  .object({
    name: z
      .string({ error: "A track name is required" })
      .trim()
      .min(2, "Track name must be at least 2 characters")
      .max(60, "Track name must be 60 characters or fewer"),
    description: z.string().trim().max(500).optional(),
  })
  .strict();

/**
 * `slug` is deliberately absent: it is derived from the name on creation and
 * never changes, because every course and student stores it.
 */
export const updateTrackBody = z
  .object({
    name: z.string().trim().min(2).max(60).optional(),
    description: z.string().trim().max(500).optional(),
    status: blank(z.enum(["active", "archived"])),
  })
  .strict();

// ── Batch 2: courses, modules, lessons ──────────────────────────────────────

const courseTitle = z
  .string({ error: "A title is required" })
  .trim()
  .min(3, "Title must be at least 3 characters")
  .max(160, "Title must be 160 characters or fewer");

export const listCoursesQuery = z.object({
  status: z.enum(["draft", "published"]).optional(),
  programme_track: z.string().trim().max(60).optional(),
  q: z.string().trim().max(120).optional(),
});

export const createCourseBody = z
  .object({
    title: courseTitle,
    description: z.string().trim().max(2000).optional(),
    thumbnail: z.string().trim().max(500).nullish(),
    /**
     * The course modals send this as `thumbnail_url`, and a picked file
     * arrives as a base64 data URI, which is why the cap is generous here
     * and not the 500 characters a hosted URL needs. The service stores
     * whichever of the two arrived.
     */
    thumbnail_url: z.string().trim().max(2_000_000).nullish(),
    /**
     * Required — `Course.programme_track` is a required enum, so making this
     * optional would only move the failure from Zod to Mongoose, where the
     * message is worse. Preprocessed so an untouched `<select>` sending `""`
     * produces "A programme track is required" rather than a type error.
     */
    programme_track: z.preprocess(
      (value) => (value === "" || value === null ? undefined : value),
      z
        .string({ error: "A programme track is required" })
        .trim()
        .min(1, "A programme track is required")
    ),
    instructor_id: blank(objectIdSchema),
    // Looked up by the modal from the instructor_id it is already sending,
    // for its own optimistic update. The server reads the id.
    instructor_name: ignored,
    status: blank(z.enum(["draft", "published"])),
    price: z.coerce.number().min(0).optional(),
    price_kobo: z.coerce.number().int().min(0).optional(),
    payment_type: blank(z.enum(["subscription", "one_time"])),
  })
  .strict();

export const updateCourseBody = createCourseBody.partial().strict();

export const createModuleBody = z
  .object({
    course_id: objectIdSchema,
    title: courseTitle,
    description: z.string().trim().max(2000).optional(),
    order_index: z.coerce.number().int().min(1).optional(),
  })
  .strict();

/** Renaming, re-describing and reordering a module. `course_id` is fixed. */
export const updateModuleBody = createModuleBody
  .partial()
  .omit({ course_id: true })
  .strict();

/**
 * An attached resource: a name and a link.
 *
 * `name` is accepted alongside `title` because the lesson editor's rail has
 * always built its rows as `{ id, name, url }`. Sending that shape failed
 * twice over — `title` missing, `id` unrecognised — and took the whole save
 * with it. The id is dropped (it is a React key, not data) and `name` is
 * folded into `title`, so either client works and only one shape is stored.
 */
const lessonResource = z
  .object({
    id: ignored,
    title: z.string().trim().min(1).max(160).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    url: z.string().trim().url("Enter a valid URL"),
  })
  .transform(({ title, name, url }) => ({ title: title ?? name, url }))
  .refine((r) => Boolean(r.title), {
    message: "Every resource needs a name",
    path: ["title"],
  });

export const createLessonBody = z
  .object({
    module_id: objectIdSchema,
    title: courseTitle,
    content_type: z.enum(LESSON_CONTENT_TYPES).optional(),
    youtube_url: z.string().trim().max(500).nullish(),
    /**
     * The editor's Published/Draft switch. It sent this on every save while
     * the body was `.strict()` and knew nothing about it, which is why
     * toggling it — or editing anything at all, since the switch is always
     * sent — answered 400 "Unrecognized key".
     */
    is_published: z.coerce.boolean().optional(),
    // Rich text: length-capped here, sanitised in the service.
    body_content: z.string().max(100000).optional(),
    resources: z.array(lessonResource).max(20).optional(),
    order_index: z.coerce.number().int().min(1).optional(),
    duration_minutes: z.coerce.number().int().min(1).max(600).nullish(),
  })
  .strict();

export const updateLessonBody = createLessonBody
  .partial()
  .omit({ module_id: true })
  .strict();

// ── Batch 2: assessment ─────────────────────────────────────────────────────

const quizQuestion = z.object({
  // The editor sends back the id of a question it loaded. It is not writable
  // — questions are replaced wholesale — but refusing the request over it
  // would fail every edit, so it is accepted and dropped.
  id: ignored,
  question_text: z.string().trim().min(1, "A question needs text").max(500),
  question_type: z.enum(["mcq", "true_false"]).optional(),
  options: z.array(z.string().trim().max(200)).max(8).optional(),
  correct_answer: z.string().trim().min(1, "Mark the correct answer").max(200),
  /** What the question is worth. One, unless the instructor says otherwise. */
  points: z.coerce.number().int().min(1).max(100).optional(),
});

export const createQuizBody = z
  .object({
    module_id: objectIdSchema,
    lesson_id: blank(objectIdSchema),
    title: courseTitle,
    order_index: z.coerce.number().int().min(1).optional(),
    /**
     * Minutes, or no limit at all.
     *
     * Not `blank()`: that folds null into undefined, and undefined means
     * "leave it as it was". A limit that has been removed has to be
     * distinguishable from one that was not mentioned, so `""` becomes
     * `null` — an explicit "no limit" the update applies.
     */
    time_limit_minutes: z.preprocess(
      (value) => (value === "" ? null : value),
      z.coerce.number().int().min(1).max(240).nullish()
    ),
    questions: z.array(quizQuestion).max(50).optional(),
  })
  .strict();

export const updateQuizBody = createQuizBody
  .partial()
  .omit({ module_id: true })
  .strict();

export const submitQuizBody = z
  .object({
    quiz_id: objectIdSchema,
    // Keyed by question id; the service decides what is correct.
    answers: z.record(z.string(), z.string().max(200)).default({}),
  })
  .strict();

export const createAssignmentBody = z
  .object({
    module_id: objectIdSchema,
    course_id: blank(objectIdSchema),
    title: courseTitle,
    instructions: z.string().trim().max(4000).optional(),
    deadline: z.string().trim().max(40).nullish(),
    /**
     * How the work is handed in and marked.
     *
     * All five are collected by the Add Assignment modal and none was in the
     * schema, so every assignment an instructor created was refused. They
     * are stored rather than ignored: an instructor who sets a 50-point
     * assignment and a 10% late penalty has said something about how the
     * work is marked, and quietly keeping the defaults would be worse than
     * the 400 was.
     */
    submission_types: z
      .array(z.enum(["text", "link", "file"]))
      .min(1, "Pick at least one way to submit")
      .max(3)
      .optional(),
    max_score: z.coerce.number().int().min(1).max(1000).optional(),
    grade_type: z.enum(["letter", "percentage", "pass_fail"]).optional(),
    allow_late: z.coerce.boolean().optional(),
    late_penalty: blank(z.coerce.number().min(0).max(100)),
  })
  .strict();

/**
 * Editing an assignment.
 *
 * `module_id` is omitted as a writable field — an assignment does not move
 * between modules — but the Edit Assignment modal sends it back, along with
 * `course_title` and the `submissions` array it is holding for its own
 * display. Under `.strict()` those three refused the whole request, so
 * editing an assignment failed exactly as saving a lesson did. They are
 * accepted and dropped: echoing state back is a reasonable thing for a form
 * to do, and the server reads none of it.
 */
export const updateAssignmentBody = createAssignmentBody
  .partial()
  .omit({ module_id: true })
  .extend({
    module_id: ignored,
    course_title: ignored,
    submissions: ignored,
  })
  .strict();

export const submitAssignmentBody = z
  .object({
    assignment_id: objectIdSchema,
    // The client calls it `kind`; the schema calls it `submission_type`.
    kind: z.enum(["text", "link", "file"]).optional(),
    submission_type: z.enum(["text", "link", "file"]).optional(),
    content: z.string().max(10000).optional(),
    link: z.string().trim().max(500).optional(),
    file_name: z.string().trim().max(200).optional(),
    file: z
      .object({
        name: z.string().trim().max(200),
        // Base64; the 10 MB cap is enforced on the decoded bytes in storage.
        data: z.string().max(15_000_000),
      })
      .optional(),
  })
  .strict();

export const assignmentFeedbackBody = z
  .object({
    student_id: objectIdSchema.optional(),
    submission_id: objectIdSchema.optional(),
    grade: z.union([z.string().trim().max(20), z.number()]).nullish(),
    feedback: z.string().trim().max(4000).optional(),
  })
  .strict();

export const enrolBody = z
  .object({
    student_id: objectIdSchema,
    course_id: objectIdSchema,
  })
  .strict();

// ── Batch 2: sessions ───────────────────────────────────────────────────────

export const listSessionsQuery = z.object({
  filter: z.enum(["all", "live", "upcoming", "completed", "cancelled"]).optional(),
});

export const createSessionBody = z
  .object({
    title: courseTitle,
    description: z.string().trim().max(2000).optional(),
    course_id: objectIdSchema,
    cohort_id: objectIdSchema.nullish(),
    instructor_id: objectIdSchema.optional(),
    scheduled_at: z.string({ error: "A date and time is required" }).trim().min(1),
    duration_minutes: z.coerce.number().int().min(5).max(480).optional(),
    session_number: z.coerce.number().int().min(1).nullish(),
    mode: blank(z.enum(["online", "physical", "hybrid"])),
    meeting_url: z.string().trim().max(500).nullish(),
    // What the session form calls the meeting link. The service takes
    // whichever arrived.
    join_url: z.string().trim().max(500).nullish(),
    venue: z.string().trim().max(200).nullish(),
    max_students: z.coerce.number().int().min(1).max(500).nullish(),
    /** Whether learners can see it yet; the form has a toggle for it. */
    is_published: z.coerce.boolean().optional(),
  })
  .strict();

/**
 * Editing a session.
 *
 * A session does not change course — the form's course picker is disabled
 * when editing — but the modal builds one payload for both verbs and so
 * sends `course_id` back on every save. Under `.strict()` that refused the
 * whole request, and editing a session failed for a field nobody could even
 * change. Accepted and dropped, which is what the disabled picker means.
 */
export const updateSessionBody = createSessionBody
  .partial()
  .omit({ course_id: true })
  .extend({ course_id: ignored })
  .strict();

export const cancelSessionBody = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict();

export const rescheduleSessionBody = z
  .object({ scheduled_at: z.string().trim().min(1, "A new date and time is required") })
  .strict();

export const saveAttendanceBody = z
  .object({
    records: z
      .array(
        z.object({
          student_id: objectIdSchema,
          status: z.enum(["present", "absent", "late", "excused"]),
        })
      )
      .max(500),
  })
  .strict();

export const checkInBody = z
  .object({
    token: z.string().trim().max(2000).optional(),
    method: z.enum(["qr", "auto"]).optional(),
  })
  .strict();

export const addRecordingBody = z
  .object({
    title: z.string().trim().max(160).optional(),
    url: z.string().trim().url("Enter a valid URL"),
    source: z.enum(["youtube", "drive", "other"]).optional(),
  })
  .strict();

export const adminSessionsQuery = z.object({
  status: z.enum(["all", "scheduled", "live", "completed", "cancelled"]).optional(),
  course_id: objectIdSchema.optional(),
  instructor_id: objectIdSchema.optional(),
});

/** The verification code is 10 unambiguous characters. */
export const verifyCodeParam = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{6,16}$/, "That does not look like a verification code"),
});

// ── Batch 3: chat, notifications, payments and admin ────────────────────────

export const listConversationsQuery = z.object({
  /**
   * The retained client appends `?user_id=` because the mock handlers were
   * keyed that way. The service ignores it for anyone but an admin — a
   * conversation list is private, and honouring it would let one pupil read
   * another's by guessing an id.
   */
  user_id: z.string().trim().max(64).optional(),
});

export const listMessagesQuery = z.object({
  conversation_id: objectIdSchema,
});

export const sendMessageBody = z
  .object({
    conversation_id: objectIdSchema.optional(),
    /** Ignored: the sender is whoever holds the token. */
    sender_id: z.string().trim().max(64).optional(),
    receiver_id: objectIdSchema.optional(),
    message: z.string().max(4000).optional(),
    file_url: z.string().trim().max(500).nullish(),
    file_type: z.string().trim().max(60).nullish(),
  })
  .strict()
  .refine((body) => body.conversation_id || body.receiver_id, {
    message: "A conversation or a recipient is required",
    path: ["conversation_id"],
  });

export const markReadBody = z
  .object({ conversation_id: objectIdSchema })
  .strict();

/**
 * `POST /conversations`: one person, or the support team.
 *
 * Exactly one of the two, because "both" and "neither" are each a client
 * bug and a silent default would hide it.
 */
export const startConversationBody = z
  .object({
    user_id: blank(objectIdSchema),
    support: z.coerce.boolean().optional(),
  })
  .strict()
  .refine((body) => Boolean(body.user_id) !== Boolean(body.support), {
    message: "Name a person to message, or ask for support",
    path: ["user_id"],
  });

export const reportConversationBody = z
  .object({
    conversation_id: objectIdSchema,
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

// ── Payments ────────────────────────────────────────────────────────────────

export const initiatePaymentBody = z
  .object({
    student_id: objectIdSchema,
    course_id: objectIdSchema,
    type: z.enum(["subscription", "one_time"]).optional(),
    /**
     * Accepted for shape compatibility with the retained modal and then
     * ignored: the amount comes from the course, never from the browser.
     */
    amount: z.coerce.number().optional(),
    parent_id: z.string().trim().max(64).optional(),
    parent_name: z.string().trim().max(120).optional(),
    student_name: z.string().trim().max(120).optional(),
    course_title: z.string().trim().max(200).optional(),
  })
  .strict();

export const verifyPaymentBody = z
  .object({
    reference: z.string().trim().min(4, "A payment reference is required").max(120),
    student_id: objectIdSchema.optional(),
    course_id: objectIdSchema.optional(),
    type: z.enum(["subscription", "one_time"]).optional(),
    amount: z.coerce.number().optional(),
    parent_id: z.string().trim().max(64).optional(),
    parent_name: z.string().trim().max(120).optional(),
    student_name: z.string().trim().max(120).optional(),
    course_title: z.string().trim().max(200).optional(),
  })
  .strict();

export const listPaymentsQuery = z.object({
  parent_id: z.string().trim().max(64).optional(),
  student_id: z.string().trim().max(64).optional(),
  status: z.enum(["all", "pending", "paid", "failed"]).optional(),
  type: z.enum(["all", "subscription", "one_time"]).optional(),
  q: z.string().trim().max(120).optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
});

export const cancelSubscriptionBody = z
  .object({ plan_id: objectIdSchema })
  .strict();

export const receiptQuery = z.object({
  format: z.enum(["json", "pdf"]).optional(),
});

// ── Admin analytics and audit ───────────────────────────────────────────────

export const activityLogQuery = z.object({
  // `paginationQuery` is a field map to spread, not a schema to extend.
  ...paginationQuery,
  action: z.string().trim().max(60).optional(),
  actor_role: z.enum([...ROLES, "system"]).optional(),
  target_type: z.string().trim().max(60).optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
});

export const analyticsQuery = z.object({
  /** How many months of history the charts cover; the UI shows six. */
  months: z.coerce.number().int().min(1).max(24).optional(),
});
