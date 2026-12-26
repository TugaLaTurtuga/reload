/**
 * Converts a local filesystem cover path (or existing URL) into a URL safe for
 * use in CSS `url("...")` and HTML media `src` attributes.
 *
 * `pathToFileURL` handles spaces, `#`, `?`, `%`, `"`, and backslashes, while
 * `'` is percent-encoded explicitly so single-quoted CSS/HTML contexts cannot
 * be broken by album/folder names like "Sky's the limit".
 */
function toCoverFileUrl(coverPath) {
  if (!coverPath || typeof coverPath !== "string") {
    return "";
  }

  if (/^data:/i.test(coverPath)) {
    return coverPath;
  }

  if (/^(file|https?):/i.test(coverPath)) {
    return coverPath.replace(/'/g, "%27").replace(/"/g, "%22");
  }

  try {
    return require("url")
      .pathToFileURL(coverPath)
      .href.replace(/'/g, "%27");
  } catch (err) {
    console.error("Failed to convert cover path to file URL:", coverPath, err);
    return "";
  }
}

/**
 * Formats a cover path as a CSS `url("...")` value, or `"none"` when absent.
 */
function toCoverCssUrl(coverPath) {
  const fileUrl = toCoverFileUrl(coverPath);
  return fileUrl ? `url("${fileUrl}")` : "none";
}

/**
 * Safely applies a cover image path as `element.style.backgroundImage`.
 */
function applyCoverBackground(element, coverPath) {
  if (!element) {
    return;
  }

  const cssUrl = toCoverCssUrl(coverPath);
  if (cssUrl === "none") {
    element.style.backgroundImage = "none";
    return;
  }

  element.style.backgroundImage = cssUrl;
  if (element.style.backgroundImage !== cssUrl) {
    element.style.backgroundImage = "none";
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    toCoverFileUrl,
    toCoverCssUrl,
    applyCoverBackground,
  };
}
