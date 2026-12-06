/* Runs in <head> before the first paint: puts the saved theme on the page so a dark theme never flashes white. */
(function (W) {
  'use strict';
  if (W.themes && W.settings) W.themes.apply(W.settings.peekTheme());
})(window.W = window.W || {});
