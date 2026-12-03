/**
 * Wraps an async task so calls never overlap: a call made while it runs
 * queues at most one trailing run, so the newest trigger is always served
 * and an older, slower response can never land after a newer one.
 */
export function coalesce(task: () => Promise<void>): () => void {
  let running = false;
  let again = false;
  const run = () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    const done = () => {
      running = false;
      if (again) {
        again = false;
        run();
      }
    };
    task().then(done, done);
  };
  return run;
}
