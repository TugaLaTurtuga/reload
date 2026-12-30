const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadVolumeContext() {
  const mathsCode = fs.readFileSync(
    path.join(__dirname, "../../app/js/maths.js"),
    "utf8",
  );
  const playerCode = fs.readFileSync(
    path.join(__dirname, "../../app/js/player.js"),
    "utf8",
  );

  const iconElements = new Map();
  for (const name of ["Mute", "None", "Low", "Normal", "High"]) {
    const classes = new Set();
    iconElements.set(`volumeIcon${name}`, {
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
    });
  }

  const audioPlayer = {
    _volume: 1,
    muted: false,
    get volume() {
      return this._volume;
    },
    set volume(v) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) {
        throw new RangeError(
          `The volume provided (${v}) is outside the range [0, 1].`,
        );
      }
      this._volume = v;
    },
  };

  const context = {
    Math,
    Number,
    parseFloat,
    isNaN,
    console,
    require: (mod) => {
      if (mod === "electron") {
        return { ipcRenderer: {}, BrowserWindow: {} };
      }
      return require(mod);
    },
    document: {
      getElementById: (id) => iconElements.get(id) || null,
    },
    navigator: {},
    window: {},
    audioPlayer,
    volumeSlider: { value: "0.8" },
    settings: { volume: 0.8 },
  };

  vm.runInNewContext(mathsCode, context);
  vm.runInNewContext(playerCode, context);
  return { context, audioPlayer, iconElements };
}

describe("Renderer - Volume & linearToDB", () => {
  test("linearToDB converts linear amplitude to decibels and handles <= 0", () => {
    const { context } = loadVolumeContext();
    assert.strictEqual(context.linearToDB(1), 0);
    assert.strictEqual(context.linearToDB(0.1), -20);
    assert.strictEqual(context.linearToDB(0), -Infinity);
    assert.strictEqual(context.linearToDB(-0.5), -Infinity);
  });

  test("setVolume maps linear slider values to perceptually linear dB-scaled [0, 1] audioPlayer.volume", () => {
    const { context, audioPlayer, iconElements } = loadVolumeContext();

    for (const [sliderVal, expectedLinear, expectedMin, expectedMax] of [
      ["0", 0, 0, 0],
      ["0.25", 0.25, 0.005, 0.006],
      ["0.5", 0.5, 0.031, 0.032],
      ["0.8", 0.8, 0.25, 0.252],
      ["1", 1, 1, 1],
    ]) {
      context.volumeSlider.value = sliderVal;
      assert.doesNotThrow(() => context.setVolume());
      assert.strictEqual(context.settings.volume, expectedLinear);
      assert.ok(
        audioPlayer.volume >= expectedMin && audioPlayer.volume <= expectedMax,
        `Expected volume for ${sliderVal} to be in [${expectedMin}, ${expectedMax}], got ${audioPlayer.volume}`,
      );
    }

    assert.ok(iconElements.get("volumeIconHigh").classList.contains("visible"));
  });
});
