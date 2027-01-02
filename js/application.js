// Ordered application entry. These same files are edited and distributed.
window.BolxivApplicationFiles = [
  "js/edit-model.js",
  "js/edit-operations.js",
  "js/canvas.js",
  "js/data-io.js",
  "js/embedded-images.js",
  "js/editor.js",
  "js/phase-masters.js",
  "js/interface.js",
  "js/png-preview.js",
  "js/panels.js",
  "js/phase-tools.js",
  "js/sequence-groups.js",
  "js/motion.js",
  "js/workspace-background.js",
  "js/drive-sync.js"
];

// Included in distribution and integrity checks, but never prefetched at startup.
window.BolxivDeferredFiles = Object.freeze({usage:"js/help-usage-images.js",screen:"js/help-screen-images.js",intro:"js/help-intro-content.js"});
