import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end smoke tests (Batch 1 Part G).
 *
 * These run against a real API on a seeded database, not against mocks — the
 * whole point of Batch 1 is that the retained frontend works against the real
 * backend, and a mocked E2E run would prove nothing about that.
 *
 * Start the stack yourself before running:
 *   npm run db:local   (server/)
 *   npm run seed       (server/)
 *   npm run dev        (repository root — API on :4000, client on :3004)
 *
 * CI does the same in .github/workflows/ci.yml.
 */
const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3004";

/** The one spec that needs an empty database. See the projects below. */
const MINIMAL_SEED_SPEC = "**/from-scratch.spec.js";

/** The step that empties the database before each of those runs. */
const MINIMAL_SEED_SETUP = "**/seed-minimal.setup.js";

export default defineConfig({
  testDir: "./e2e",
  // The suite signs in as four roles and walks their dashboards; serial keeps
  // the shared seeded database predictable.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  timeout: 60000,
  expect: { timeout: 15000 },

  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },

  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } },
      testIgnore: [MINIMAL_SEED_SPEC, MINIMAL_SEED_SETUP],
    },
    {
      // The brief asks for a phone too: most KIT parents are on one.
      name: "pixel-7",
      use: { ...devices["Pixel 7"] },
      testIgnore: [MINIMAL_SEED_SPEC, MINIMAL_SEED_SETUP],
    },

    /**
     * The two below run against a **minimal** seed, and only that spec.
     *
     * `from-scratch.spec.js` starts from the four accounts a new centre
     * actually has and builds everything it needs — which is the condition
     * the quiz and chat failures were found in, and one the other specs
     * cannot share: they read fixtures the minimal seed deletes. So the two
     * worlds are separate projects, and CI runs the full-seed suite first,
     * re-seeds minimally, then runs these.
     *
     *   npm run test:e2e           the full-seed suite
     *   npm run test:e2e:minimal   this spec, after `SEED_MODE=minimal`
     */
    /**
     * Each viewport gets its own empty database, through a setup project.
     *
     * Without that the second run inherits everything the first created —
     * the pupil already enrolled, the support thread already open — and
     * "from scratch" stops being true for it. The setup projects re-seed;
     * the dependency makes Playwright run them first, in order.
     */
    { name: "minimal-seed-desktop", testMatch: MINIMAL_SEED_SETUP },
    {
      name: "minimal-desktop",
      testMatch: MINIMAL_SEED_SPEC,
      dependencies: ["minimal-seed-desktop"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } },
    },
    /**
     * The second seed depends on the first viewport's *tests*, not just on
     * nothing — a dependency graph with two independent setups runs both of
     * them up front, and the second wipe then lands before the first run
     * instead of between the two. Chained, the order is: seed, desktop,
     * seed, phone.
     */
    {
      name: "minimal-seed-pixel-7",
      testMatch: MINIMAL_SEED_SETUP,
      dependencies: ["minimal-desktop"],
    },
    {
      name: "minimal-pixel-7",
      testMatch: MINIMAL_SEED_SPEC,
      dependencies: ["minimal-seed-pixel-7"],
      use: { ...devices["Pixel 7"] },
    },
  ],
});
