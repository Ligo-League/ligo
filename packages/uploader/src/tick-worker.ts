// The watcher's clock: a page in a hidden tab, as while the game is played full screen, runs its
// timers once a minute at most; a worker's run on time, and its messages wake the page.
setInterval(() => {
  postMessage(Date.now());
}, 2_000);
