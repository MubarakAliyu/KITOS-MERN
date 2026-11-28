import { execFileSync } from "node:child_process";
import path from "node:path";
import { test as setup } from "@playwright/test";

/**
 * Empties the database back to the four starting accounts.
 *
 * `from-scratch.spec.js` is about what a new centre can do on the day it
 * opens, so it has to start from nothing — and it runs at two viewports,
 * which without this would mean the second one inheriting everything the
 * first created. It did, and the symptoms were the kind that waste an
 * afternoon: support "already exists" so the button to create it is gone,
 * a pupil already enrolled so the course is no longer offered at checkout.
 *
 * Playwright runs this as a project dependency, once before each viewport's
 * run (see `playwright.config.js`), so each gets its own empty database.
 *
 * It shells out to the server's own seed script rather than reimplementing
 * it: the seed is the thing a centre actually runs, and a second
 * implementation here would be one more thing to keep in step.
 */
/**
 * Resolved from the working directory, which Playwright sets to the folder
 * holding its config — `client/`. Not from `import.meta.url`: Playwright
 * transpiles specs to CommonJS, where that is not defined.
 */
const SERVER_DIR = path.resolve(process.cwd(), "..", "server");

setup("reset the database to a minimal seed", async () => {
  setup.setTimeout(180000);

  execFileSync("npm", ["run", "seed"], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      SEED_MODE: "minimal",
      // The seed refuses a remote database without this, which is the
      // guard that stops it ever running against Atlas by accident.
      NODE_ENV: process.env.NODE_ENV ?? "development",
    },
    stdio: "pipe",
    // `npm` is a shell script on Windows runners as well as POSIX ones.
    shell: process.platform === "win32",
  });
});
