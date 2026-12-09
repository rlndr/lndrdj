// Timer in a worker: main-thread setInterval is throttled to ~1s in background
// tabs, which would make the music stutter. Worker timers keep firing.
const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent<'start' | 'stop'>) => void) | null;
};

let timer: ReturnType<typeof setInterval> | undefined;

scope.onmessage = (e) => {
  if (e.data === 'start' && timer === undefined) {
    timer = setInterval(() => scope.postMessage('tick'), 25);
  } else if (e.data === 'stop' && timer !== undefined) {
    clearInterval(timer);
    timer = undefined;
  }
};
