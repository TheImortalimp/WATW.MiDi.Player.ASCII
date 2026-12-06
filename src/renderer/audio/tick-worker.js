/* A timer that is not throttled with the page: the main thread asks for the next slice of events every 25 ms while the song plays. */
'use strict';
let id = 0;
onmessage = function (e) {
  if (e.data === 'start') { if (!id) id = setInterval(function () { postMessage(0); }, 25); }
  else if (e.data === 'stop') { clearInterval(id); id = 0; }
};
