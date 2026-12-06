/* A steady beat for windows that talk to each other (see popout.js): a page that is hidden slows its own timers down to one a second,
   a worker keeps its pace. {cmd: 'start', ms} begins, {cmd: 'stop'} ends it; every beat is a message. */
'use strict';
let id = 0;
onmessage = function (e) {
  const d = e.data;
  if (d && d.cmd === 'start' && d.ms > 0) {
    if (id) clearInterval(id);
    id = setInterval(function () { postMessage(0); }, Math.min(1000, Math.max(10, d.ms | 0)));
  } else if (d && d.cmd === 'stop') { clearInterval(id); id = 0; }
};
