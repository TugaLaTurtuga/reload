const { test, describe } = require("node:test");
const assert = require("node:assert");
const {
  toCoverFileUrl,
  toCoverCssUrl,
  applyCoverBackground,
} = require("../../app/js/helper/coverUrl");

describe("Renderer - Cover URL formatting", () => {
  test("toCoverFileUrl percent-encodes apostrophes and special URL characters", () => {
    const coverPath = "/Users/pedro/Music/Sky's the limit/cover #1?.jpg";
    const result = toCoverFileUrl(coverPath);

    assert.strictEqual(
      result,
      "file:///Users/pedro/Music/Sky%27s%20the%20limit/cover%20%231%3F.jpg",
    );
    assert.ok(!result.includes("'"));
  });

  test("toCoverCssUrl wraps encoded URL in double-quoted CSS url()", () => {
    const coverPath = "/Users/pedro/Music/Sky's the limit/cover.jpg";
    assert.strictEqual(
      toCoverCssUrl(coverPath),
      'url("file:///Users/pedro/Music/Sky%27s%20the%20limit/cover.jpg")',
    );
  });

  test("toCoverCssUrl returns 'none' for empty or null paths", () => {
    assert.strictEqual(toCoverCssUrl(null), "none");
    assert.strictEqual(toCoverCssUrl(undefined), "none");
    assert.strictEqual(toCoverCssUrl(""), "none");
  });

  test("toCoverFileUrl preserves data URLs and sanitizes existing file/http URLs", () => {
    assert.strictEqual(
      toCoverFileUrl("data:image/png;base64,AAA"),
      "data:image/png;base64,AAA",
    );
    assert.strictEqual(
      toCoverFileUrl("file:///Music/Sky's%20the%20limit/cover.jpg"),
      "file:///Music/Sky%27s%20the%20limit/cover.jpg",
    );
  });

  test("applyCoverBackground sets backgroundImage and falls back to 'none' if rejected", () => {
    const validElement = { style: { backgroundImage: "" } };
    applyCoverBackground(
      validElement,
      "/Users/pedro/Music/Sky's the limit/cover.jpg",
    );
    assert.strictEqual(
      validElement.style.backgroundImage,
      'url("file:///Users/pedro/Music/Sky%27s%20the%20limit/cover.jpg")',
    );

    const emptyElement = { style: { backgroundImage: 'url("old.jpg")' } };
    applyCoverBackground(emptyElement, null);
    assert.strictEqual(emptyElement.style.backgroundImage, "none");

    // Simulate browser rejecting an invalid CSS value (assignment leaves "")
    const rejectingElement = {
      style: {
        _val: "",
        get backgroundImage() {
          return this._val;
        },
        set backgroundImage(v) {
          this._val = v === "none" ? "none" : "";
        },
      },
    };
    applyCoverBackground(rejectingElement, "/Users/pedro/Music/bad.jpg");
    assert.strictEqual(rejectingElement.style.backgroundImage, "none");
  });
});
