// The docked editor must register before the preview iframe's load event,
// which can precede hydration and the first camera frame.
if (process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_INTRO_EDITOR === '1') {
  const { editor } = require('@animatorkit/editor') as typeof import('@animatorkit/editor');
  // The launcher always starts this project's save server on the same port.
  const settings = {
    serverEndpoint: 'http://localhost:7348/__docked__/',
    defaultLayout: { timelineVisible: true },
  };
  editor.config(settings);
}
