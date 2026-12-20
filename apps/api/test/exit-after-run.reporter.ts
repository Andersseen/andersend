import type { Reporter, TestModule, TestSpecification, Vitest } from "vitest/node";

/**
 * Exits the test process as soon as every test file has finished.
 *
 * The Workers test pool (vitest-pool-workers on workerd) intermittently never
 * finishes tearing down after the last file: every test has already passed, but
 * vitest neither prints its summary nor exits, so `pnpm test` (and CI) hangs
 * forever. This reproduces on the unchanged `main` commit too.
 *
 * Once all files are reported, this prints its own summary and exits with the
 * right code (0 only if no file failed). It is a no-op in watch mode, and when
 * vitest finishes normally first, the normal exit path wins.
 */
export default class ExitAfterRunReporter implements Reporter {
  private vitest?: Vitest;
  private expected = 0;
  private seen = 0;
  private failedFiles = 0;
  private tests = 0;

  onInit(vitest: Vitest) {
    this.vitest = vitest;
  }

  onTestRunStart(specifications: ReadonlyArray<TestSpecification>) {
    this.expected = specifications.length;
    this.seen = 0;
    this.failedFiles = 0;
    this.tests = 0;
  }

  onTestModuleEnd(testModule: TestModule) {
    if (this.vitest?.config.watch) return;
    this.seen += 1;
    this.tests += [...testModule.children.allTests()].length;
    if (!testModule.ok()) this.failedFiles += 1;
    if (this.expected === 0 || this.seen < this.expected) return;

    const code = this.failedFiles === 0 ? 0 : 1;
    const timer = setTimeout(() => {
      console.log(
        `\n[exit-after-run] ${this.seen} files, ${this.tests} tests, ${this.failedFiles} failed files; exiting ${code}`,
      );
      process.exit(code);
    }, 5000);
    // Do not keep a run that finishes by itself alive for this timer.
    timer.unref();
  }
}
