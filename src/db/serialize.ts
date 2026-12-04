/**
 * Runs tasks one at a time. SQLite has one transaction per connection: a second BEGIN fails, and
 * expo-sqlite then issues ROLLBACK, which would undo the first caller's work. Never nest calls.
 */
export function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };
}
