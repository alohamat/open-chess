try {
  var t = localStorage.getItem("open-chess:theme");
  if (
    [
      "classic",
      "dark",
      "glass",
      "tournament",
      "midnight",
      "arcade",
      "nordic",
      "wood",
      "marble",
      "ocean",
    ].indexOf(t) !== -1
  ) {
    document.documentElement.dataset.theme = t;
  }
} catch {
  // Ignore storage access errors in private/restricted browser contexts.
}
