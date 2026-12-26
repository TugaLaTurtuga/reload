const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function loadInputManager() {
  const listeners = new Map();
  const sandbox = {
    document: {
      addEventListener(event, handler) {
        listeners.set(event, handler);
      },
      elementFromPoint: () => null,
    },
    window: {
      addEventListener(event, handler) {
        listeners.set(`window:${event}`, handler);
      },
    },
    navigator: {
      getGamepads: () => [],
    },
    requestAnimationFrame: () => {},
    console,
  };

  const source = fs.readFileSync(
    path.join(__dirname, "../../app/js/input/inputManagement.js"),
    "utf8",
  );
  vm.runInNewContext(`${source}\nthis.InputManager = InputManager;`, sandbox);
  return { InputManager: sandbox.InputManager, listeners };
}

describe("Renderer - InputManager space key recognition", () => {
  test('recognizes spacebar press for " ", "Space", "space", and key combos', () => {
    const { InputManager, listeners } = loadInputManager();
    const manager = new InputManager();
    const keydown = listeners.get("keydown");
    const keyup = listeners.get("keyup");

    keydown({
      key: " ",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault() {},
    });

    assert.strictEqual(manager.Get(" "), true);
    assert.strictEqual(manager.Get("Space"), true);
    assert.strictEqual(manager.Get("space"), true);

    keydown({
      key: "Control",
      metaKey: false,
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      preventDefault() {},
    });

    assert.strictEqual(manager.Get("ctrl+Space"), true);
    assert.strictEqual(manager.Get("ctrl + space"), true);

    keyup({
      key: " ",
      metaKey: false,
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
    });

    assert.strictEqual(manager.Get(" "), false);
    assert.strictEqual(manager.Get("Space"), false);
    assert.strictEqual(manager.Get("ctrl+Space"), false);
  });

  test('inputs.js does not double-fire togglePlayPause when config uses "Space" instead of " "', async () => {
    const { InputManager, listeners } = loadInputManager();
    const manager = new InputManager();
    let toggleCount = 0;

    const customShortcut = {
      opts: { logKeyPress: false, gamepadDeadzone: 0.1 },
      keyboard: {
        whenPressed: {
          Space: "togglePlayPause()",
        },
        whenUnpressed: {},
        whenDown: {},
        whenUp: {},
      },
      gamepad: { whenPressed: {}, whenUnpressed: {}, whenDown: {}, whenUp: {} },
      mouse: { whenPressed: {}, whenUnpressed: {}, whenDown: {}, whenUp: {} },
    };

    const sandbox = {
      InputManager,
      inp: manager,
      fs: {
        readFileSync: () => JSON.stringify(customShortcut),
      },
      ipcRenderer: {
        invoke: async () => "/fake/shortcuts/default.json",
        on: () => {},
      },
      togglePlayPause: () => {
        toggleCount += 1;
      },
      console,
      setTimeout: () => {},
    };
    sandbox.globalThis = sandbox;

    const inputsSource = fs.readFileSync(
      path.join(__dirname, "../../app/js/input/inputs.js"),
      "utf8",
    );
    vm.runInNewContext(
      `${inputsSource}\nthis._getNormalizedInputs = () => normalizedInputs;\nthis._processType = processType;`,
      sandbox,
    );

    // Wait for async startInputs() -> loadInputs()
    await new Promise((resolve) => setImmediate(resolve));

    const norm = sandbox._getNormalizedInputs();
    assert.deepStrictEqual(Array.from(norm.keyboard.allKeys), [" "]);

    const keydown = listeners.get("keydown");
    keydown({
      key: " ",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      preventDefault() {},
    });

    sandbox._processType("keyboard", norm.keyboard);
    assert.strictEqual(toggleCount, 1);
  });
});
