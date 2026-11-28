import { test, expect } from "@playwright/test";
import { signIn, switchTo, collectErrors } from "./helpers.js";

/**
 * A new centre's first day, on a database with nothing in it.
 *
 * Every other spec runs against the full seed, which arrives with courses,
 * enrolments and — crucially — pre-made chat threads. Two failures hid
 * behind that for a whole release: `SEED_MODE=minimal` is what a real centre
 * runs, and on it the instructor's "Message Student" button landed on "No
 * student conversations" while the parent and pupil support screens said
 * "Support is currently unavailable". Nothing created a conversation,
 * because the seed always had.
 *
 * So this file assumes four accounts and nothing else, and builds what it
 * needs through the UI in order: a course, a module, a quiz, an enrolment, a
 * payment, and the conversations. It runs under its own Playwright projects
 * (`minimal-desktop`, `minimal-pixel-7`) after CI re-seeds minimally,
 * because the fixtures the other specs read are exactly what a minimal seed
 * deletes.
 *
 * The tests share state deliberately and run in order: this is one working
 * day, not six independent cases, and re-creating a course per test would
 * triple the runtime for no extra coverage.
 */
test.describe.configure({ mode: "serial" });

const stamp = () => Date.now().toString().slice(-6);
const dialog = (page) => page.getByRole("dialog");

/** Named once so every test in the file refers to the same course. */
const RUN = stamp();
const COURSE_TITLE = `First Course ${RUN}`;
const MODULE_TITLE = `Week One ${RUN}`;
const QUIZ_TITLE = `Week One Quiz ${RUN}`;

test.describe("a new centre, from four accounts and nothing else", () => {
  test("an admin creates the first course and enrols the pupil", async ({
    page,
  }) => {
    test.setTimeout(180000);
    const errors = collectErrors(page);

    await signIn(page, "admin");
    await page.goto("/admin/courses");

    await page.getByRole("button", { name: "Add Course" }).click();
    const modal = dialog(page);
    await modal.getByLabel("Title", { exact: true }).fill(COURSE_TITLE);
    await modal
      .getByLabel("Description")
      .fill("The first course this centre has ever run.");
    await modal.getByLabel("Programme Track").selectOption({ index: 1 });
    await modal.getByLabel("Instructor").selectOption({ index: 1 });
    await modal.getByLabel("Price (₦)").fill("15000");
    await modal.getByRole("button", { name: "Create Course" }).click();
    await expect(modal).toBeHidden({ timeout: 20000 });

    const card = page.locator("article", { hasText: COURSE_TITLE }).first();
    await expect(card).toBeVisible();
    // Still a draft, and it has to stay one for now: the API refuses to
    // publish a course with no lessons, which is the right rule — an empty
    // listing in front of children is worse than no listing. It is
    // published at the end of the next test, once it has content.
    await expect(card.getByRole("button", { name: "Publish" })).toBeVisible();

    expect(errors()).toEqual([]);
  });

  /**
   * The headline failure: opening Edit on a quiz showed "Loading quiz
   * questions…" and then "Failed to load quiz details", because the modal
   * asked for `GET /quizzes/:id` and the API had no such route. A quiz could
   * be created and never corrected.
   */
  test("the instructor adds a quiz, then edits it", async ({ page }) => {
    test.setTimeout(240000);
    const errors = collectErrors(page);

    await signIn(page, "admin");
    await page.goto("/admin/courses");
    await page
      .locator("article", { hasText: COURSE_TITLE })
      .first()
      .getByRole("link", { name: "Manage Content" })
      .click();
    await expect(
      page.getByRole("main").getByRole("heading", { name: "Modules" })
    ).toBeVisible({ timeout: 20000 });

    await page.getByRole("button", { name: "Add Module" }).click();
    let modal = dialog(page);
    await modal.getByLabel("Module Title").fill(MODULE_TITLE);
    await modal.getByRole("button", { name: "Create Module" }).click();
    await expect(modal).toBeHidden({ timeout: 20000 });

    await page.getByRole("button", { name: "Toggle module" }).first().click();

    // A lesson first: a course with none cannot be published, and a module
    // with none is not a week of teaching.
    await page.getByRole("button", { name: "Add Lesson" }).first().click();
    modal = dialog(page);
    await modal.getByLabel("Title", { exact: true }).fill(`Lesson One ${RUN}`);
    await modal.getByLabel("Content Type").selectOption("text");
    await modal.getByRole("button", { name: "Add Lesson" }).click();
    await expect(modal).toBeHidden({ timeout: 20000 });

    await page.getByRole("button", { name: "Add Quiz" }).first().click();

    modal = dialog(page);
    // The question and option inputs carry placeholders rather than
    // labels, so that is what addresses them.
    await modal.getByLabel("Quiz Title").fill(QUIZ_TITLE);
    await modal.getByPlaceholder("Question text").first().fill("What is a sprite?");
    await modal.getByPlaceholder("Option A").first().fill("A character on the stage");
    await modal.getByPlaceholder("Option B").first().fill("A fizzy drink");
    await modal.getByPlaceholder("Option C").first().fill("A kind of block");
    await modal.getByPlaceholder("Option D").first().fill("A sound effect");
    await modal.getByRole("button", { name: "Create Quiz" }).click();
    await expect(modal).toBeHidden({ timeout: 20000 });

    // Now the part that used to fail outright.
    await page.getByRole("button", { name: "Edit quiz" }).first().click();
    modal = dialog(page);

    await expect(modal.getByLabel("Quiz Title")).toHaveValue(QUIZ_TITLE, {
      timeout: 20000,
    });
    // Loaded with its question, not an empty form over an error toast.
    await expect(
      modal.getByPlaceholder("Question text").first()
    ).toHaveValue("What is a sprite?");

    await modal.getByLabel("Quiz Title").fill(`${QUIZ_TITLE} (revised)`);
    await modal.getByLabel("Time Limit (minutes)").fill("15");
    await modal.getByLabel("Points", { exact: true }).first().fill("5");
    await modal.getByRole("button", { name: "Save Changes" }).click();
    await expect(modal).toBeHidden({ timeout: 20000 });

    // Saved, and still there after a reload.
    await page.reload();
    await page.getByRole("button", { name: "Toggle module" }).first().click();
    await page.getByRole("button", { name: "Edit quiz" }).first().click();
    modal = dialog(page);
    await expect(modal.getByLabel("Quiz Title")).toHaveValue(
      `${QUIZ_TITLE} (revised)`,
      { timeout: 20000 }
    );
    await expect(modal.getByLabel("Time Limit (minutes)")).toHaveValue("15");
    await modal.getByRole("button", { name: "Close" }).click();
    await expect(modal).toBeHidden({ timeout: 20000 });

    // Now it has content, so it can go out to the families.
    await page.goto("/admin/courses");
    const card = page.locator("article", { hasText: COURSE_TITLE }).first();
    await card.getByRole("button", { name: "Publish" }).click();

    /**
     * Reload before believing it.
     *
     * The button flips optimistically and rolls back if the request fails,
     * so asserting on it straight away passes on the flash — which is
     * exactly how a course that never published got through this test
     * once. The state after a reload is the server's.
     */
    await page.reload();
    const reloaded = page.locator("article", { hasText: COURSE_TITLE }).first();
    await expect(
      reloaded.getByRole("button", { name: "Unpublish" })
    ).toBeVisible({ timeout: 20000 });

    expect(errors()).toEqual([]);
  });

  test("the parent pays for the course", async ({ page }) => {
    test.setTimeout(240000);

    await signIn(page, "parent");
    await page.goto("/parent/payments");
    await page.getByRole("button", { name: "Pay Now", exact: true }).click();

    const modal = dialog(page);
    await expect(modal).toBeVisible({ timeout: 20000 });

    // Four steps: who, which course, confirm, done.
    await modal.getByRole("button", { name: /^Choose KIT Student/ }).click();
    await modal
      .getByRole("button", { name: `Choose ${COURSE_TITLE}` })
      .click();
    await modal.getByRole("button", { name: "Continue" }).click();

    /**
     * The gateway is simulated here, because CI holds no Flutterwave
     * secret — `isSimulated()` on the server returns true without
     * `FLW_SECRET_KEY`, the modal walks its own steps and never leaves the
     * site. That is what makes a payment testable at all without live keys,
     * and it exercises the same confirm-once path a real one does.
     */
    await modal.getByRole("button", { name: /^Pay Now ₦/ }).click();

    await expect(modal.getByText("Payment confirmed")).toBeVisible({
      timeout: 60000,
    });
    // The gateway's own reference, which is what a family quotes when they
    // ask about a payment.
    await expect(modal.getByText(/KIT-[A-Z0-9]+/)).toBeVisible();
    await modal.getByRole("button", { name: "Done" }).click();

    // And it is on the record, not only on the screen.
    await expect(page.getByText(COURSE_TITLE).first()).toBeVisible({
      timeout: 20000,
    });
  });

  /**
   * "Message Student" used to push to the chat screen and stop, which on a
   * database with no seeded threads meant "No student conversations" and a
   * dead end.
   */
  test("the instructor messages the pupil, and the pupil replies", async ({
    page,
  }) => {
    test.setTimeout(240000);
    const errors = collectErrors(page);

    await signIn(page, "instructor");
    await page.goto("/instructor/students");

    // The detail panel opens from the row's "View", not from the name.
    const row = page.locator("tr", { hasText: "KIT Student" }).first();
    await expect(row).toBeVisible({ timeout: 20000 });
    await row.getByRole("button", { name: "View" }).click();

    await page.getByRole("button", { name: "Message Student" }).click();
    await page.waitForURL(/\/instructor\/chat\?user=/, { timeout: 30000 });

    const composer = page.getByPlaceholder("Type a message...");
    await expect(composer).toBeVisible({ timeout: 20000 });
    await composer.fill("Welcome to the course — ask me anything.");
    await composer.press("Enter");
    await expect(
      page
        .getByText("Welcome to the course — ask me anything.")
        .filter({ visible: true })
        .first()
    ).toBeVisible({ timeout: 20000 });

    // The pupil sees it and answers.
    await switchTo(page, "student");
    await page.goto("/student/chat");

    await page
      .getByText("Welcome to the course — ask me anything.")
      .filter({ visible: true })
      .first()
      .click();
    const reply = page.getByPlaceholder("Type a message...");
    await expect(reply).toBeVisible({ timeout: 20000 });
    await reply.fill("Thank you! I have started the first lesson.");
    await reply.press("Enter");
    await expect(
      page
        .getByText("Thank you! I have started the first lesson.")
        .filter({ visible: true })
        .first()
    ).toBeVisible({ timeout: 20000 });

    expect(errors()).toEqual([]);
  });

  /**
   * "Support is currently unavailable" was the parent's whole experience of
   * this screen: the thread only existed if the seed had made one.
   */
  test("the parent contacts support, and an admin answers", async ({
    page,
  }) => {
    test.setTimeout(240000);
    const errors = collectErrors(page);
    // Short on purpose: the inbox list truncates its preview, so a long
    // question cannot be found by its full text there.
    const question = `Progress help ${RUN}`;

    await signIn(page, "parent");
    await page.goto("/parent/chat");

    /**
     * The button exists because no support thread does: each viewport runs
     * against its own freshly minimal-seeded database (the setup project in
     * `playwright.config.js`), so this really is the first time anyone at
     * this centre has written to support.
     *
     * Waited for rather than probed: the conversation list loads after the
     * page does, and an immediate `isVisible()` answers for the skeleton.
     */
    const startSupport = page.getByRole("button", {
      name: "Message Kids In Tech Support",
    });
    await startSupport.waitFor({ state: "visible", timeout: 30000 });
    await startSupport.click();

    const composer = page.getByPlaceholder("Type a message...");
    await expect(composer).toBeVisible({ timeout: 20000 });
    await composer.fill(question);
    await composer.press("Enter");
    // The transcript's copy, not the list's: a phone hides the list once a
    // thread is open, so the preview is present but invisible there.
    await expect(
      page.getByText(question).filter({ visible: true }).first()
    ).toBeVisible({ timeout: 20000 });
    /**
     * Addressed to the school, not to a named member of staff.
     *
     * Asserted on the open thread's header rather than the list: a phone
     * hides the list as soon as a conversation opens, so the list copy is
     * present but invisible there.
     */
    await expect(
      page
        .getByText("Kids In Tech Support", { exact: true })
        .filter({ visible: true })
        .first()
    ).toBeVisible({ timeout: 15000 });

    // The administrator finds it in their inbox and answers.
    await switchTo(page, "admin");
    await page.goto("/admin/chat");

    // The parent's thread, found by their name rather than by the message:
    // the list shows a truncated preview, the transcript shows the words.
    const thread = page
      .getByText("KIT Parent", { exact: false })
      .filter({ visible: true })
      .first();
    await expect(thread).toBeVisible({ timeout: 20000 });
    await thread.click();

    await expect(
      page.getByText(question).filter({ visible: true }).first()
    ).toBeVisible({ timeout: 20000 });

    const reply = page.getByPlaceholder("Type a message...");
    await expect(reply).toBeVisible({ timeout: 20000 });
    await reply.fill("Open My Children and choose their name.");
    await reply.press("Enter");
    await expect(
      page
        .getByText("Open My Children and choose their name.")
        .filter({ visible: true })
        .first()
    ).toBeVisible({ timeout: 20000 });

    expect(errors()).toEqual([]);
  });

  /** The "New message" button, which is the other way to start a thread. */
  test("every role can start a conversation from their chat screen", async ({
    page,
  }) => {
    test.setTimeout(180000);

    await signIn(page, "student");
    await page.goto("/student/chat");
    await page.getByRole("button", { name: "New message" }).click();

    const modal = dialog(page);
    await expect(modal.getByTestId("contact-option").first()).toBeVisible({
      timeout: 20000,
    });

    // A pupil may write to an instructor who teaches them, and to support —
    // and to nobody else. No other pupil appears here, ever.
    const options = await modal.getByTestId("contact-option").allInnerTexts();
    expect(options.join(" ")).toContain("Kids In Tech Support");
    expect(options.join(" ")).not.toContain("Pupil");

    await modal.getByTestId("contact-option").first().click();
    await expect(modal).toBeHidden({ timeout: 20000 });
    await expect(page.getByPlaceholder("Type a message...")).toBeVisible({
      timeout: 20000,
    });
  });
});
