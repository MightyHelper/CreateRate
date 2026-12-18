export function createHistory<T>(initial: T, limit = 100) {
  const past: string[] = [];
  const future: string[] = [];
  let current = JSON.stringify(initial);

  return {
    rebase(state: T) { current = JSON.stringify(state); },
    commit(state: T) {
      const next = JSON.stringify(state);
      if (next === current) return;
      past.push(current);
      if (past.length > limit) past.shift();
      current = next;
      future.length = 0;
    },
    undo(): T | undefined {
      const previous = past.pop();
      if (previous === undefined) return;
      future.push(current);
      current = previous;
      return JSON.parse(current);
    },
    redo(): T | undefined {
      const next = future.pop();
      if (next === undefined) return;
      past.push(current);
      current = next;
      return JSON.parse(current);
    },
  };
}
