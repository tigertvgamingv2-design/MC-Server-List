// Applies the saved (or system) colour theme before the page paints, so there's no flash.
(function () {
  var t = null;
  try { t = localStorage.getItem('theme'); } catch (e) { /* private mode */ }
  if (t !== 'light' && t !== 'dark') t = window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
})();
