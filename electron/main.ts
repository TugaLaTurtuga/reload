// @ts-nocheck
// This module is intentionally CommonJS while the application finishes its
// migration from JavaScript. TypeScript compiles it to the Electron runtime.
const { toScreenCoords, rgbToHex, extractVarFromBlock } = require("./main/utils");

let electron = null;
try {
  electron = require("electron");
} catch {}

const isElectronApp =
  typeof electron === "object" && electron !== null && Boolean(electron.app);

const app = isElectronApp
  ? electron.app
  : {
      setName: () => {},
      getPath: (name) => path.join(os.tmpdir(), "reload-test", name || "userData"),
      on: () => {},
      whenReady: () => Promise.resolve(),
      quit: () => {},
      dock: { setIcon: () => {} },
      isQuiting: false,
    };

const BrowserWindow = isElectronApp
  ? electron.BrowserWindow
  : class {
      constructor(opts = {}) {
        this.opts = opts;
        this.webContents = {
          send: () => {},
          executeJavaScript: async () => "",
          toggleDevTools: () => {},
          on: () => {},
        };
      }
      loadFile() {}
      on() {}
      hide() {}
      show() {}
      focus() {
        this.focused = true;
      }
      close() {
        this.destroyed = true;
        this.emit("closed");
      }
      on(event, handler) {
        if (!this._events) this._events = {};
        if (!this._events[event]) this._events[event] = [];
        this._events[event].push(handler);
      }
      emit(event, ...args) {
        if (this._events && this._events[event]) {
          this._events[event].forEach((h) => h(...args));
        }
      }
      isMaximized() { return false; }
      maximize() {}
      unmaximize() {}
      isDestroyed() { return false; }
      isVisible() { return true; }
      getBounds() { return { x: 0, y: 0, width: 800, height: 600 }; }
      static fromWebContents() { return new BrowserWindow(); }
      static getFocusedWindow() { return null; }
      static getAllWindows() { return []; }
    };

const rawIpcMain = isElectronApp
  ? electron.ipcMain
  : {
      handle: () => {},
      on: () => {},
      removeHandler: () => {},
    };

const ipcHandlers = new Map();
const ipcListeners = new Map();

const ipcMain = {
  handle: (channel, handler) => {
    ipcHandlers.set(channel, handler);
    if (rawIpcMain && typeof rawIpcMain.handle === "function") {
      try {
        rawIpcMain.handle(channel, handler);
      } catch {}
    }
  },
  on: (channel, listener) => {
    ipcListeners.set(channel, listener);
    if (rawIpcMain && typeof rawIpcMain.on === "function") {
      try {
        rawIpcMain.on(channel, listener);
      } catch {}
    }
  },
  removeHandler: (channel) => {
    ipcHandlers.delete(channel);
    if (rawIpcMain && typeof rawIpcMain.removeHandler === "function") {
      try {
        rawIpcMain.removeHandler(channel);
      } catch {}
    }
  },
};

const Menu = isElectronApp
  ? electron.Menu
  : {
      buildFromTemplate: (t) => t,
      setApplicationMenu: () => {},
    };

const nativeTheme = isElectronApp
  ? electron.nativeTheme
  : {
      shouldUseDarkColors: false,
      themeSource: "system",
      on: () => {},
    };

const dialog = isElectronApp
  ? electron.dialog
  : {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    };

const shell = isElectronApp
  ? electron.shell
  : {
      openPath: async () => {},
    };

const screen = isElectronApp
  ? electron.screen
  : {
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    };

const { spawn, execSync } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
// TypeScript is emitted to dist/electron; app assets remain in electron/.
const electronSourceDir = path.resolve(__dirname, "../../electron");
const mm = require("music-metadata");
const ColorThief = require("colorthief");
const { getFonts } = require("font-list");
const nut = require("@nut-tree-fork/nut-js");
const { mouse, Button } = nut;

if (app && typeof app.setName === "function") {
  app.setName("TugaLaTurtuga/reload");
}
const userDataPath = path.join(app.getPath("userData"), "user-data");

async function setDefaultConfig() {
  const isNewUserData = !fs.existsSync(userDataPath);
  if (isNewUserData) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }

  const defaultUserDataPath = path.join(electronSourceDir, "user-data");
  // Copy missing contents from defaultUserDataPath to userDataPath if it exists
  if (fs.existsSync(defaultUserDataPath)) {
    const copyRecursivelyIfMissing = (src, dest) => {
      const entries = fs.readdirSync(src, { withFileTypes: true });
      for (const entry of entries) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);

        if (entry.isDirectory()) {
          if (!fs.existsSync(destPath)) {
            fs.mkdirSync(destPath, { recursive: true });
          }
          copyRecursivelyIfMissing(srcPath, destPath);
        } else {
          if (!fs.existsSync(destPath)) {
            fs.copyFileSync(srcPath, destPath);
          }
        }
      }
    };

    copyRecursivelyIfMissing(defaultUserDataPath, userDataPath);
  }

  if (isNewUserData && mainWindow && mainWindow.webContents) {
    mainWindow.webContents.send("get-default-settings");
  }
}

const settingsFilePath = path.join(userDataPath, "settings.json");
const libraryFilePath = path.join(userDataPath, "library.json");
const jsonToLoadPath = path.join(userDataPath, "jsonToLoad.txt");
let libraryPaths = [path.join(app.getPath("documents"), "reload")];
const changeLogsPath = path.join(electronSourceDir, "changeLogs.json");
const albumsPathData = path.join(userDataPath, "albumsPath.json");
const nonAlbumsPathData = path.join(userDataPath, "nonAlbumsPath.json");
const subsonicSettingsPath = path.join(userDataPath, "subsonicSettings.json");
const openedWindows = new Map();
const miniPlayerWindowPath = path.resolve(
  path.join(electronSourceDir, "../app/html/miniPlayer.html"),
);

const settingsDir = path.join(userDataPath, "settings");
const lookFile = path.join(settingsDir, "looks.css");
const themesFile = path.join(settingsDir, "themes.css");
const looksDir = path.join(userDataPath, "looks");
const shortcutsDir = path.join(userDataPath, "shortcuts");

let mainWindow;

// Lazy-load wrapper
let subsonicBackend = null;
async function getSubsonicBackend() {
  if (subsonicBackend) return subsonicBackend;

  // Load only when needed
  const { startSubsonicBackend } = require("./subsonic-backend.js");
  subsonicBackend = startSubsonicBackend({
    userDataPath,
    subsonicSettingsPath,
  });
  return subsonicBackend;
}

function createAppMenu() {
  const template = [
    {
      label: "Reload",
      submenu: [
        {
          label: "Settings",
          accelerator: "CmdOrCtrl+,",
          click: () => {
            const settingsPath = path.join(
              electronSourceDir,
              "../app/html/settings.html",
            );
            openExternal(settingsPath, true);
          },
        },
        { type: "separator" },
        {
          label: "Mini player",
          accelerator: "CmdOrCtrl+m",
          click: () => {
            const musicWatcherPath = path.join(
              electronSourceDir,
              "../app/html/miniPlayer.html",
            );
            openExternal(musicWatcherPath, true);
          },
        },
        {
          label: "Themes",
          accelerator: "CmdOrCtrl+T",
          click: () => {
            const themePath = path.join(
              electronSourceDir,
              "../app/html/themeEditor.html",
            );
            openExternal(themePath, true);
          },
        },
        {
          label: "CSS",
          accelerator: "CmdOrCtrl+L",
          click: () => {
            const themePath = path.join(electronSourceDir, "../app/look.html");
            openExternal(themePath, true);
          },
        },
        {
          label: "Edit",
          accelerator: "CmdOrCtrl+E",
          click: () => {
            mainWindow.webContents.send("edit-album");
          },
        },
        { type: "separator" },
        {
          role: "quit",
          label: "Quit",
        },
      ],
    },
    {
      label: "Dev tools",
      submenu: [
        {
          label: "Toggle Debug Mode",
          accelerator: "CmdOrCtrl+Alt+I",
          click: () => {
            const win = BrowserWindow.getFocusedWindow();
            if (win) {
              win.webContents.toggleDevTools();
            }
          },
        },
        { role: "reload", label: "Reload (the window)" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "togglefullscreen" },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function getMacIconPath() {
  const basePath = path.join(electronSourceDir, "images/reloadIconApple");

  // Determine appearance
  const isDark = nativeTheme.shouldUseDarkColors;
  const appearance = nativeTheme.themeSource;

  const mode = process.env.MAC_ICON_MODE || "default";

  // Build the filename pattern
  let iconName = "reloadIcon-iOS-Default-1024x1024@1x.png";

  if (mode === "clear") {
    iconName = isDark
      ? "reloadIcon-iOS-ClearDark-1024x1024@1x.png"
      : "reloadIcon-iOS-ClearLight-1024x1024@1x.png";
  } else if (mode === "tinted") {
    iconName = isDark
      ? "reloadIcon-iOS-TintedDark-1024x1024@1x.png"
      : "reloadIcon-iOS-TintedLight-1024x1024@1x.png";
  } else if (isDark) {
    iconName = "reloadIcon-iOS-Dark-1024x1024@1x.png";
  }

  const iconPath = path.join(basePath, iconName);
  return fs.existsSync(iconPath) ? iconPath : null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 570,
    minHeight: 100,
    frame: false,
    transparent: true,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  mainWindow.loadFile("app/index.html");

  // Set app icon
  if (process.platform === "darwin") {
    const macIcon = getMacIconPath();
    if (macIcon) {
      app.dock.setIcon(macIcon);
      mainWindow.icon = macIcon;
    } else {
      const iconPath = path.join(electronSourceDir, "images/reloadIcon.png");
      if (fs.existsSync(iconPath)) {
        app.dock.setIcon(macIcon);
        mainWindow.icon = iconPath;
      }
    }

    nativeTheme.on("updated", () => {
      const newIcon = getMacIconPath();
      if (newIcon !== macIcon && fs.existsSync(newIcon)) {
        mainWindow.icon = newIcon;
        app.dock.setIcon(newIcon);
      }
    });
  } else {
    const iconPath = path.join(electronSourceDir, "images/reloadIcon.png");
    if (fs.existsSync(iconPath)) {
      options.icon = iconPath;
    }
  }

  mainWindow.on("close", (e) => {
    if (!app.isQuiting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  app.on("activate", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      } else {
        mainWindow.focus();
      }
    }
  });

}

function sendPlayerCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    throw new Error("Main player window is not available");
  }

  mainWindow.webContents.send("player-command", command);
  return true;
}

function isMiniPlayerPath(absolutePath) {
  return path.resolve(absolutePath) === miniPlayerWindowPath;
}

function getOpenedWindowPath(targetWindow) {
  for (const [windowPath, win] of openedWindows.entries()) {
    if (win === targetWindow) {
      return windowPath;
    }
  }

  return null;
}

ipcMain.on("window-minimize", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  win.close();
});

ipcMain.on("window-toggle-maximize", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win.isMaximized()) {
    win.unmaximize();
  } else {
    win.maximize();
  }
});

ipcMain.on("window-close", () => {
  app.isQuiting = true;
  app.quit();
});

if (app && typeof app.on === "function") {
  app.on("before-quit", () => {
    app.isQuiting = true;
  });
}

if (
  app &&
  typeof app.whenReady === "function" &&
  isElectronApp &&
  process.env.NODE_ENV !== "test"
) {
  app.whenReady().then(() => {
    getSystemTheme();
    createWindow();
    createAppMenu();
    getSubsonicBackend();
  });
}

if (app && typeof app.on === "function") {
  app.on("window-all-closed", () => {
    /*
    if (process.platform !== 'darwin') {
      app.quit();
    }
    */

    app.quit(); // plain better + IT'S MY FUCKING APP
  });
}

ipcMain.handle("click-cursor", async (event, button) => {
  let btnEnum;

  if (typeof button === "number") {
    btnEnum = button;
  } else if (typeof button === "string") {
    // Normalize string
    button = button.toLowerCase();

    if (!isNaN(Number(button))) {
      return await ipcMain.handle("click-cursor-btn", event, Number(button));
    } else if (button === "left") btnEnum = 0;
    else if (button === "middle") btnEnum = 1;
    else if (button === "right") btnEnum = 2;
    else throw new Error(`Unknown button string: ${button}`);
  } else {
    throw new Error(`Unsupported button type: ${typeof button}`);
  }

  try {
    await mouse.click(btnEnum);
    return { ok: true, button };
  } catch (err) {
    console.error("click-cursor-btn failed", err);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("sticky-click-cursor", async (event, button, stick) => {
  let btnEnum;

  if (typeof button === "number") {
    btnEnum = button;
  } else if (typeof button === "string") {
    // Normalize string
    button = button.toLowerCase();

    if (!isNaN(Number(button))) {
      return await ipcMain.handle("click-cursor-btn", event, Number(button));
    } else if (button === "left") btnEnum = 0;
    else if (button === "middle") btnEnum = 1;
    else if (button === "right") btnEnum = 2;
    else throw new Error(`Unknown button string: ${button}`);
  } else {
    throw new Error(`Unsupported button type: ${typeof button}`);
  }

  try {
    if (stick) {
      // press & hold
      await mouse.pressButton(btnEnum);
      return { ok: true, action: "pressed", button };
    } else {
      // release
      await mouse.releaseButton(btnEnum);
      return { ok: true, action: "released", button };
    }
  } catch (err) {
    console.error("sticky-click-cursor failed", err);
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("scroll-cursor", async (event, x, y) => {
  if (y !== 0) {
    const a = Math.abs(y);
    const signIsPositive = y > 0 ? true : false;
    if (signIsPositive) {
      await mouse.scrollUp(a);
      return { ok: true, action: "scrolled-up", a };
    } else {
      await mouse.scrollDown(a);
      return { ok: true, action: "scrolled-down", a };
    }
  }
  if (x !== 0) {
    const a = Math.abs(x);
    const signIsPositive = x > 0 ? true : false;
    if (signIsPositive) {
      await mouse.scrollLeft(a);
      return { ok: true, action: "scrolled-left", a };
    } else {
      await mouse.scrollRight(a);
      return { ok: true, action: "scrolled-right", a };
    }
  }
});

ipcMain.handle("get-cursor-pos", async (event) => {
  const cursorPos = screen.getCursorScreenPoint();
  const win = BrowserWindow.fromWebContents(event.sender);
  const winBounds = win.getBounds();
  return { x: cursorPos.x - winBounds.x, y: cursorPos.y - winBounds.y };
});

// set-cursor-pos: moves the system cursor to (x,y) relative to the window top-left
ipcMain.handle("set-cursor-pos", async (event, x, y) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) throw new Error("Could not resolve BrowserWindow for caller.");

  const { x: sx, y: sy } = toScreenCoords(win, x, y);

  try {
    await mouse.setPosition({ x: sx, y: sy }); // nut.js API
    return { ok: true, screenX: sx, screenY: sy };
  } catch (err) {
    console.error("mouse.setPosition failed", err);
    throw err;
  }
});

ipcMain.handle("show-open-dialog", async (event, options) => {
  return await dialog.showOpenDialog(options);
});

ipcMain.handle("get-change-logs", () => {
  if (fs.existsSync(changeLogsPath)) {
    const data = fs.readFileSync(changeLogsPath, "utf8");
    return JSON.parse(data);
  } else {
    return {};
  }
});

ipcMain.handle("get-system-fonts", async () => {
  try {
    const fonts = await getFonts(); // returns string[] (may include quoted names)
    return fonts;
  } catch (err) {
    console.error("getFonts error", err);
    return [];
  }
});

// Get music library
ipcMain.handle("get-library", async () => {
  try {
    const startTime = Date.now();
    albums = [];
    albumsPathLoaded.clear();
    loadAlbumsPath();

    libraryPaths = await loadLibraryPaths();
    for (const path of libraryPaths) {
      await scanMusicFolder(path);
    }
    saveAlbumsPath();
    console.log(
      "Time to load all songs reload.json:",
      Date.now() - startTime + "ms",
    );

    sortAlbums();

    // Give the renderer the cached reload.json data immediately, then refresh
    // it in the background. The refresh notifies the existing window with the
    // replacement data instead of reloading the page.
    queueMicrotask(() => {
      startLibraryRescan().catch((error) => {
        console.error("Error rescanning music library after startup:", error);
      });
    });

    return albums;
  } catch (error) {
    console.error("Error scanning music library:", error);
    return [];
  }
});

let libraryRescanPromise = null;

function sortAlbums() {
  try {
    albums.sort((a, b) =>
      a.info.description.name.localeCompare(b.info.description.name),
    );
  } catch (error) {
    albums.sort((a, b) => a.name.localeCompare(b.name));
  }
}

async function rescanLibrary() {
  try {
    const startTime = Date.now();
    albums = [];
    albumsPathLoaded.clear();
    albumsPath = new Map();
    nonAlbumsPath = new Set();

    libraryPaths = await loadLibraryPaths();
    for (const path of libraryPaths || []) {
      await scanMusicFolder(path);
    }
    saveAlbumsPath();
    sortAlbums();
    console.log(
      "Time to scan all songs reload.json:",
      Date.now() - startTime + "ms",
    );

    return albums;
  } catch (error) {
    console.error("Error scanning music library:", error);
    return [];
  }
}

function sendRescannedLibrary(updatedAlbums) {
  if (
    mainWindow &&
    !mainWindow.isDestroyed?.() &&
    mainWindow.webContents
  ) {
    mainWindow.webContents.send("library-rescanned", updatedAlbums);
  }
}

function startLibraryRescan() {
  if (!libraryRescanPromise) {
    libraryRescanPromise = rescanLibrary()
      .then((updatedAlbums) => {
        sendRescannedLibrary(updatedAlbums);
        return updatedAlbums;
      })
      .finally(() => {
        libraryRescanPromise = null;
      });
  }

  return libraryRescanPromise;
}

ipcMain.handle("rescan-library", async () => startLibraryRescan());

function loadLibraryPaths() {
  try {
    if (fs.existsSync(libraryFilePath)) {
      const data = fs.readFileSync(libraryFilePath, "utf8");
      return JSON.parse(data);
    } else {
      // create default settings if none exist
      fs.writeFileSync(
        libraryFilePath,
        JSON.stringify(libraryPaths, null, 4),
        "utf8",
      );
      return libraryPaths;
    }
  } catch (error) {
    console.error("Error loading last played info:", error);
    return null;
  }
}

ipcMain.handle("get-library-paths", loadLibraryPaths);
ipcMain.handle("save-library-paths", (event, paths) => {
  if (paths.length !== 0 && Array.isArray(paths)) {
    try {
      fs.writeFileSync(libraryFilePath, JSON.stringify(paths, null, 4), "utf8");
    } catch (error) {
      console.error("Error saving library paths:", error);
    }
  }
});

let albums = [];
let albumsPathLoaded = new Set();
let albumsPath = new Map();
let nonAlbumsPath = new Set();

function normalizeLibraryPathKey(targetPath) {
  return typeof targetPath === "string" ? targetPath.toLowerCase() : targetPath;
}

function canonicalizeExistingPath(targetPath) {
  if (typeof targetPath !== "string" || targetPath.length === 0) {
    return targetPath;
  }

  try {
    return fs.realpathSync.native(targetPath);
  } catch {
    return targetPath;
  }
}

function normalizeCachedAlbumPaths(album) {
  if (!album || typeof album !== "object") return album;

  const normalizedPath = canonicalizeExistingPath(album.path);
  const normalizedJsonPath = canonicalizeExistingPath(
    album.jsonPath || path.join(normalizedPath || "", "reload.json"),
  );
  const normalizeTrackPath = (trackPath) => {
    if (!trackPath) return trackPath;
    // Cached reload.json entries do not need a realpath syscall per track.
    // Resolve relative paths only; the background scan validates them later.
    return path.isAbsolute(trackPath)
      ? trackPath
      : path.join(normalizedPath || "", trackPath);
  };
  const normalizeCachedPath = (filePath) => {
    if (!filePath) return filePath;
    return path.isAbsolute(filePath)
      ? filePath
      : path.join(normalizedPath || "", filePath);
  };

  let refreshedInfo = album.info;
  if (normalizedJsonPath && fs.existsSync(normalizedJsonPath)) {
    try {
      const parsedInfo = JSON.parse(
        fs.readFileSync(normalizedJsonPath, "utf8"),
      );
      if (parsedInfo && typeof parsedInfo === "object") {
        refreshedInfo = parsedInfo;
      }
    } catch (err) {
      console.error(
        `Failed to refresh cached album info from ${normalizedJsonPath}:`,
        err,
      );
    }
  }

  const cachedTracks = Array.isArray(album.tracks) ? album.tracks : [];
  const refreshedTrackList = Array.isArray(refreshedInfo?.trackList)
    ? refreshedInfo.trackList
    : cachedTracks;
  const trackList = refreshedTrackList.map((track, index) => {
    const cachedTrack = cachedTracks[index];
    const mergedTrack =
      cachedTrack && typeof cachedTrack === "object"
        ? { ...cachedTrack, ...track }
        : track;

    return mergedTrack && typeof mergedTrack === "object"
      ? { ...mergedTrack, path: normalizeTrackPath(mergedTrack.path) }
      : mergedTrack;
  });

  const normalizedAlbum = {
    ...album,
    path: normalizedPath,
    jsonPath: normalizedJsonPath,
    info:
      refreshedInfo && typeof refreshedInfo === "object"
        ? {
            ...refreshedInfo,
            trackList,
            description:
              refreshedInfo.description &&
              typeof refreshedInfo.description === "object"
                ? {
                    ...refreshedInfo.description,
                    cover: normalizeCachedPath(refreshedInfo.description.cover),
                  }
                : refreshedInfo.description,
          }
        : refreshedInfo,
  };

  delete normalizedAlbum.tracks;
  return normalizedAlbum;
}

function loadAlbumsPath() {
  if (fs.existsSync(albumsPathData)) {
    try {
      const data = JSON.parse(fs.readFileSync(albumsPathData, "utf8"));
      albumsPath = new Map(
        data.map(([folderPath, album]) => [
          normalizeLibraryPathKey(folderPath),
          normalizeCachedAlbumPaths(album),
        ]),
      );
    } catch (err) {
      console.error("Failed to load albumsPath:", err);
      albumsPath = new Map();
    }
  }
  if (fs.existsSync(nonAlbumsPathData)) {
    try {
      const data = JSON.parse(fs.readFileSync(nonAlbumsPathData, "utf8"));
      nonAlbumsPath = new Set(data.map(normalizeLibraryPathKey));
    } catch (err) {
      console.error("Failed to load nonAlbumsPath:", err);
      nonAlbumsPath = new Set();
    }
  }
}

function saveAlbumsPath() {
  try {
    const arrayData0 = [...albumsPath]; // Map → array of [key,value]
    fs.writeFileSync(albumsPathData, JSON.stringify(arrayData0, null, 2));

    const arrayData1 = [...nonAlbumsPath]; // Set → array
    fs.writeFileSync(nonAlbumsPathData, JSON.stringify(arrayData1, null, 2));
  } catch (err) {
    console.error("Failed to save albumsPath:", err);
  }
}

function getPlacementInfo(title) {
  // EX: disc-idx <name>
  // EX: idx <name>
  // EX: idx. <name>
  // EX: idx - <name>
  // EX: <name>
  title = title.toString();
  const match = title.match(
    /^(?:(\d+)-(\d+)|(\d+))\s*\.?\s*-?\s*(.+)$/i
  );

  if (!match) {
    return {
      disc: null,
      idx: null,
      name: title.trim(),
    };
  }

  return {
    disc: match[1] ? Number(match[1]) : null,
    idx: Number(match[2] ?? match[3]),
    name: match[4].trim(),
  };
}

function getTrackPlacement(track) {
  const fileBaseName = track?.path
    ? path.basename(track.path, path.extname(track.path)).trim()
    : "";
  if (fileBaseName) {
    const fromPath = getPlacementInfo(fileBaseName);
    if (fromPath.idx !== null) {
      return fromPath;
    }
  }

  if (track?.title) {
    const fromTitle = getPlacementInfo(track.title);
    if (fromTitle.idx !== null) {
      return fromTitle;
    }
  }

  const disc =
    track?.disc != null && Number.isFinite(Number(track.disc))
      ? Number(track.disc)
      : null;
  const idx =
    track?.index != null && Number.isFinite(Number(track.index))
      ? Number(track.index)
      : null;
  return {
    disc,
    idx,
    name: (track?.title || fileBaseName || "").toString().trim(),
  };
}

function sortByTrackNumber(a, b) {
  const placementA = getTrackPlacement(a);
  const placementB = getTrackPlacement(b);

  const hasIdxA = placementA.idx !== null;
  const hasIdxB = placementB.idx !== null;

  if (!hasIdxA && !hasIdxB) {
    return 0;
  }
  if (!hasIdxA) return 1;
  if (!hasIdxB) return -1;

  const discA = placementA.disc;
  const discB = placementB.disc;
  if (discA !== null && discB !== null && discA !== discB) {
    return discA - discB;
  }
  if (discA !== null && discB === null) return -1;
  if (discA === null && discB !== null) return 1;

  return placementA.idx - placementB.idx;
}

function changePlacementInfo(path, disc, idx, title) {
  const { disc: old_disc, idx: old_idx, name } = getPlacementInfo(title);
  let new_title = name;

  if (disc !== null || disc !== undefined) {
    if (idx !== null || idx !== undefined) idx = -1;
    new_title = `${disc}-${idx} ${name}`;
  } else if (idx !== null || idx !== undefined) {
    new_title = `${idx} ${name}`;
  }
}

function gitMusic(dir, newTrack, oldTrack) {
  const ext = path.extname(oldTrack.path).replace('.', '')
  dir = `${dir}/${path.basename(oldTrack.path, path.extname(oldTrack.path)).trim()}`
  const { disc, idx, name } = getPlacementInfo(oldTrack.title);

  let changedIdx = 0;
  while (fs.existsSync(`${dir}/${changedIdx}.${ext}`)) {
    changedIdx++;
  }
  fs.rename(oldTrack, `${dir}/${changedIdx}.${ext}`, function (err) {
    throw err;
  });

  changePlacementInfo(dir, disc, idx, newTrack.title);
}

async function processMusicFolder(folderPath, directoryEntries = null) {
  const folderKey = normalizeLibraryPathKey(folderPath);
  if (albumsPath.has(folderKey)) {
    if (!albumsPathLoaded.has(folderKey)) {
      albums.push(albumsPath.get(folderKey));
      albumsPathLoaded.add(folderKey);
    }
    return;
  } else if (nonAlbumsPath.has(folderKey)) return;

  let mtCovers = [];

  folderPath = canonicalizeExistingPath(folderPath);
  const entries =
    directoryEntries || fs.readdirSync(folderPath, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);

  // Look for audio files in this folder
  let audioFiles = files.filter((file) => {
    const ext = path.extname(file).toLowerCase();
    return [
      ".mp3",
      ".wav",
      ".aac",
      ".aif",
      ".aiff",
      ".alac",
      ".flac",
      ".ogg",
      ".m4a",
      ".m4p",
      ".movpkg",
    ].includes(ext);
  });
  if (audioFiles.length === 0) {
    nonAlbumsPath.add(folderKey);
    return;
  }

  // Sort audio files by the leading number in the filename
  audioFiles.sort((a, b) => {
    const numA = parseInt(a.match(/^\d+/)?.[0], 10) || Infinity;
    const numB = parseInt(b.match(/^\d+/)?.[0], 10) || Infinity;
    return numA - numB;
  });

  const album = {
    name: (() => {
      const base = path.basename(folderPath);
      return base.charAt(0).toUpperCase() + base.slice(1);
    })(),
    path: folderPath,
    info: {
      trackList: [],
      description: {
        name: (() => {
          const base = path.basename(folderPath);
          return base.charAt(0).toUpperCase() + base.slice(1);
        })(),
        author: path.basename(path.dirname(folderPath)),
        label: "none",
        description: "",
        isAlbum: undefined,
        year: "year",
        genre: "genre",
        color: "#AAAAAA",
        palette: null,
        cover: null,
        copyrightFree: false,
        favourite: false,
      },
    },
  };

  // Initialize or read music.json
  const confPath = path.join(folderPath, "reload.json");
  //deleteConfPath(folderPath, 'reload1.json')

  let shouldExtractColor = false;

  if (!fs.existsSync(confPath)) {
    // New albums are built from the single metadata pass below.

    const possible_txts = [
      ["Author.txt", "author"],
      ["Genre.txt", "genre"],
      ["Year.txt", "year"],
      ["color.txt", "color"],
    ];
    for (const [txtFile, key] of possible_txts) {
      const txtPath = path.join(folderPath, txtFile);
      if (fs.existsSync(txtPath)) {
        try {
          let content = fs.readFileSync(txtPath, "utf8").trim();
          if (content) {
            content = content.trim();
            const contentToLowerCase = content.toLowerCase();
            // ignore unknown values from python
            if (
              !(
                contentToLowerCase === "unknown" ||
                contentToLowerCase === "n/a" ||
                contentToLowerCase === "0000"
              )
            ) {
              album.info.description[key] = content;
            }
          }
        } catch (err) {
          console.error(`Error reading ${txtFile}:`, err);
        }
      }
    }
    shouldExtractColor = true; // the python code might be shit.

  } else {
    // json exists → load it
    try {
      const data = fs.readFileSync(confPath, "utf8");
      const parsedData = JSON.parse(data);
      // Merge parsed data with default structure to ensure all properties exist
      if (parsedData) {
        album.info.description = {
          ...album.info.description,
          ...parsedData.description,
        };
        const savedTrackList = Array.isArray(parsedData.trackList)
          ? parsedData.trackList
          : [];

        // Keep the saved values until the single metadata pass below updates
        // paths, titles, durations, and modification timestamps.
        album.info.trackList = savedTrackList;
      }

      // mark for extraction only if color missing/placeholder
      if (
        !album.info.description.color ||
        ["#AAAAAA", "#FFFFFF"].includes(album.info.description.color)
      ) {
        shouldExtractColor = true;
      }
    } catch (err) {
      console.error("Error reading or parsing json:", err);
      shouldExtractColor = true;
    }
  }
 
  // Process audio files
  const ungarnizedTracks = await Promise.all(
    audioFiles.map(async (audioFile) => {
      const trackPath = path.join(folderPath, audioFile);
      const fallbackTitle = path.basename(
        audioFile,
        path.extname(audioFile),
      ).trim();
      let title = fallbackTitle;

      try {
        const metadata = await mm.parseFile(trackPath);
        if (!metadata.common) {
          metadata.common = {};
        }

        metadata.common.title =
          metadata.common.title?.trim() || fallbackTitle;
        title = metadata.common.title;

        if (
          (!album.info.description.cover ||
            !fs.existsSync(album.info.description.cover)) &&
          metadata.common?.picture
        ) {
          if (Array.isArray(metadata.common.picture)) {
            mtCovers.push(...metadata.common.picture);
          } else {
            mtCovers.push(metadata.common.picture);
          }
        }

        if (metadata.common && shouldExtractColor) {
          const {
            artist,
            album: alb,
            year,
            genre,
            label,
            copyright,
            comment,
            description,
          } = metadata.common;

          if (artist) album.info.description.author = artist;
          if (alb) album.name = alb;
          if (year) album.info.description.year = year;
          if (genre?.length) album.info.description.genre = genre[0];
          if (label) album.info.description.label = label;

          // Set copyright as true/false
          album.info.description.copyrightFree = !(
            copyright && copyright.trim() !== ""
          );

          // Add description (from comment or description tag)
          const descText = Array.isArray(comment)
            ? comment.join(" ")
            : description || null;

          if (descText) album.info.description.description = descText.trim();
        }

        const metaDisc =
          metadata.common?.disk?.no != null &&
          Number.isFinite(Number(metadata.common.disk.no))
            ? Number(metadata.common.disk.no)
            : null;
        const metaIdx =
          metadata.common?.track?.no != null &&
          Number.isFinite(Number(metadata.common.track.no))
            ? Number(metadata.common.track.no)
            : null;

        return {
          title,
          path: trackPath,
          duration: metadata.format.duration || 0,
          lastModified: fs.statSync(trackPath).mtimeMs,
          disc: metaDisc,
          index: metaIdx,
        };
      } catch (err) {
        console.error(`Error parsing metadata for ${title}:`, err);
        return {
          title: title,
          path: trackPath,
          duration: 0,
          lastModified: fs.statSync(trackPath).mtimeMs,
          label: null,
          copyright: null,
        };
      }
    }),
  );

  // Build lookup map for efficient matching
  const trackMap = new Map(
    ungarnizedTracks.map((track) => [
      getPlacementInfo(track.title).name.toLowerCase(),
      track,
    ]),
  );
  const trackByPath = new Map(
    ungarnizedTracks.map((track) => [track.path, track]),
  );

  // Match with trackList
  const alreadyMatchedTracks = new Map();
  const matchedTracks = album.info.trackList
    .map((track) => {
      const { disc, idx, name } = getPlacementInfo(track.title);
      const key = name.toLowerCase();
      const match = trackMap.get(key);

      const existingPath = track.path
        ? path.isAbsolute(track.path)
          ? track.path
          : path.join(folderPath, track.path)
        : null;
      const pathMatch = existingPath ? trackByPath.get(existingPath) : null;
      const matchedTrack = pathMatch || match;

      if (alreadyMatchedTracks.has(key)) {
        const otherTrack = alreadyMatchedTracks.get(key);
        if (track.lastModified > otherTrack.lastModified) {
          gitMusic(album.path, track, otherTrack);
        } else {
          gitMusic(album.path, otherTrack, track);
        }
        const matchedPlacement = getTrackPlacement(matchedTrack);
        track = {
          ...track,
          path: matchedTrack.path,
          duration: matchedTrack.duration,
          disc: matchedPlacement.disc ?? disc,
          index: matchedPlacement.idx ?? idx,
          rating: track.rating ?? 5,
          lastModified: matchedTrack.lastModified,
        };
        alreadyMatchedTracks.set(key, track)
        return track
      } else if (matchedTrack) {
        const matchedPlacement = getTrackPlacement(matchedTrack);
        track = {
          ...track,

          path: matchedTrack.path,
          duration: matchedTrack.duration,
          disc: matchedPlacement.disc ?? disc,
          index: matchedPlacement.idx ?? idx,
          rating: track.rating ?? 5,
          lastModified: matchedTrack.lastModified,
        };
        alreadyMatchedTracks.set(key, track)
        return track
      }
      return null;
    })
    .filter(Boolean);

  // Add missing tracks from trackMap that aren’t in album.info.trackList
  const savedTrackPaths = new Set(
    album.info.trackList
      .map((track) => {
        if (!track?.path) return null;
        return path.isAbsolute(track.path)
          ? track.path
          : path.join(folderPath, track.path);
      })
      .filter(Boolean),
  );
  const savedTrackNames = new Set(
    album.info.trackList
      .filter((track) => track?.title)
      .map((track) => getPlacementInfo(track.title).name.toLowerCase()),
  );
  const missingTrackList = [];
  for (const [key, track] of trackMap.entries()) {
    const exists = savedTrackPaths.has(track.path) || savedTrackNames.has(key);
    if (!exists) {
      const { disc, idx } = getTrackPlacement(track);
      missingTrackList.push({
        title: track.title,
        path: track.path,
        duration: track.duration,
        rating: 5,
        lastModified: track.lastModified,
        disc,
        index: idx,
      });
    }
  }

  album.info.trackList = [...matchedTracks, ...missingTrackList];

  if (album.info.description.isAlbum === undefined) {
    album.info.description.isAlbum = album.info.trackList.length > 1;
  }

  // Sort both arrays
  album.info.trackList.sort(sortByTrackNumber);

  // Cover
  if (
    !album.info.description.cover ||
    !fs.existsSync(album.info.description.cover)
  ) {
    album.info.description.cover = lookForCover(folderPath, files);
  }

  if (
    (!album.info.description.cover ||
      !fs.existsSync(album.info.description.cover)) &&
    mtCovers.length !== 0
  ) {
    const coversOrganized = [];

    for (const picture of mtCovers) {
      if (!picture || !picture.data) continue;
      let existing = coversOrganized.find(
        (item) =>
          item.cover.format === picture.format &&
          item.cover.data?.length === picture.data.length &&
          Buffer.from(item.cover.data).equals(Buffer.from(picture.data)),
      );

      if (existing) {
        existing.amount++;
      } else {
        coversOrganized.push({
          cover: picture,
          amount: 1,
        });
      }
    }

    // Pick the cover occurring in the most tracks
    let bestBet = null;

    for (const item of coversOrganized) {
      if (!bestBet || item.amount > bestBet.amount) {
        bestBet = item;
      }
    }

    if (bestBet) {
      const picture = bestBet.cover;

      // music-metadata normally gives formats such as image/jpeg or image/png
      const format = (picture.format || "image/jpeg").toLowerCase();

      const extensionMap = {
        "image/jpeg": "jpg",
        "image/jpg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
        "image/bmp": "bmp",
        "image/tiff": "tiff",
        "image/avif": "avif",
      };

      const ext =
        extensionMap[format] ||
        format.split("/")[1]?.split("+")[0] ||
        "jpg";

      const coverPath = path.join(folderPath, `cover.${ext}`);

      try {
        fs.writeFileSync(coverPath, Buffer.from(picture.data));
        album.info.description.cover = coverPath;
        shouldExtractColor = true;
      } catch (err) {
        console.error("Error saving extracted cover:", err);
      }
    }
  }

  if (
    album.info.description.cover &&
    fs.existsSync(album.info.description.cover) &&
    shouldExtractColor
  ) {
    album.info.description.color = await getImgColor(
      album.info.description.cover,
    );
    album.info.description.palette = await getImgPalette(
      album.info.description.cover,
    );
  }

  try {
    fs.writeFileSync(confPath, JSON.stringify(album.info, null, 4), "utf8");
  } catch (err) {
    console.error("Error updating json with track info:", err);
  }

  album.jsonPath = confPath;

  if (album.info.trackList.length > 0) {
    albums.push(album);
    albumsPath.set(folderKey, album);
    albumsPathLoaded.add(folderKey);
  } else {
    nonAlbumsPath.add(folderKey);
  }
}

async function scanMusicFolder(rootPath) {
  async function processFolder(folderPath) {
    try {
      const entries = fs.readdirSync(folderPath, { withFileTypes: true });
      await processMusicFolder(folderPath, entries);
      const dirs = entries.filter((entry) => entry.isDirectory());

      // Recurse into subdirectories
      for (const dir of dirs) {
        await processFolder(path.join(folderPath, dir.name));
      }
    } catch (error) {
      console.error(`Error processing folder ${folderPath}:`, error);
    }
  }

  if (fs.existsSync(rootPath)) {
    await processFolder(rootPath);
  } else {
    console.error(`Music library path does not exist: ${rootPath}`);
  }

  return true;
}

function getSystemTheme() {
  saveSettings(
    { themeMode: nativeTheme.shouldUseDarkColors ? "dark" : "light" },
    true,
  );
}

nativeTheme.on("updated", () => {
  getSystemTheme();
});

// Handle saving last played track info
ipcMain.handle("save-settings", (event, unsavedSettings) => {
  saveSettings(unsavedSettings);
});

ipcMain.handle("reset-settings", (event) => {
  // delete everything inside user-data and add the default one
  try {
    fs.rmSync(userDataPath, { recursive: true, force: true });
  } catch (err) {
    console.error("Failed to reset settings:", err);
  }
  setDefaultConfig();
});

function saveSettings(unsavedSettings, fromsystemTheme = false) {
  try {
    let settings = {};
    const saveNewAsSettings = false;

    if (fs.existsSync(settingsFilePath)) {
      const data = fs.readFileSync(settingsFilePath, "utf8");
      settings = JSON.parse(data);
    }

    if (settings == {}) saveNewAsSettings = true;

    if (fromsystemTheme) {
      if (settings.getSystemTheme) {
        settings.themeMode = unsavedSettings.themeMode;
        settings.new = { themeMode: settings.themeMode };
      }
    } else {
      settings.new = {};
      if (unsavedSettings.getSystemTheme)
        unsavedSettings.themeMode = nativeTheme.shouldUseDarkColors
          ? "dark"
          : "light";

      // Merge: overwrite existing keys, keep old if not in unsavedSettings
      for (const key of Object.keys(unsavedSettings)) {
        if (unsavedSettings[key] !== undefined && unsavedSettings[key] !== "") {
          settings[key] = unsavedSettings[key];
          settings.new[key] = unsavedSettings[key];
        }
      }
    }

    if (saveNewAsSettings) {
      settings = settings.new;
      settings.new = settings;
    }

    fs.writeFileSync(
      settingsFilePath,
      JSON.stringify(settings, null, 4),
      "utf8",
    );

    // Broadcast to all windows that settings have been updated
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send("settings-updated", settings);
    });

    return true;
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      error.message.startsWith("Unexpected end of JSON input")
    ) {
      try {
        fs.writeFileSync(settingsFilePath, JSON.stringify({}, null, 4), "utf8");
        return saveSettings(unsavedSettings, fromsystemTheme);
      } catch {}
    }
    console.error("Error saving last played info:", error);
    return false;
  }
}

ipcMain.handle("clean-new-settings", () => {
  try {
    let settings = {};
    if (fs.existsSync(settingsFilePath)) {
      const data = fs.readFileSync(settingsFilePath, "utf8");
      settings = JSON.parse(data);
    }
    settings.new = {};
    fs.writeFileSync(
      settingsFilePath,
      JSON.stringify(settings, null, 4),
      "utf8",
    );
  } catch (err) {
    console.error(err);
  }
});

ipcMain.handle("changed-json-data", () => {
  // Broadcast to all windows that a album json has been updated
  BrowserWindow.getAllWindows().forEach((win) => {
    win.webContents.send("music-json-updated");
  });
});

// Handle loading last played track info
ipcMain.handle("get-settings", () => {
  try {
    if (fs.existsSync(settingsFilePath)) {
      const data = fs.readFileSync(settingsFilePath, "utf8");
      return JSON.parse(data);
    } else {
      // create default settings if none exist
      fs.writeFileSync(settingsFilePath, JSON.stringify({}, null, 4), "utf8");
      return {};
    }
  } catch (error) {
    console.error("Error loading last played info:", error);
    return null;
  }
});

ipcMain.handle("player-toggle-playpause", () => {
  return sendPlayerCommand("toggle-playpause");
});

ipcMain.handle("player-next", () => {
  return sendPlayerCommand("next");
});

ipcMain.handle("player-prev", () => {
  return sendPlayerCommand("prev");
});

ipcMain.handle("decode-aif", async (event, filePath) => {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (e) {
    stat = { mtimeMs: 0 };
  }
  const hash = crypto
    .createHash("md5")
    .update(filePath + String(stat.mtimeMs))
    .digest("hex");
  const tempOutputPath = path.join(
    app.getPath("temp"),
    `decoded-${hash}.wav`,
  );

  if (fs.existsSync(tempOutputPath)) {
    return tempOutputPath;
  }

  return new Promise((resolve, reject) => {
    const process = spawn("ffmpeg", [
      "-i",
      filePath,
      "-vn", // No video
      "-y", // Overwrite output file
      tempOutputPath,
    ]);

    let stderr = "";

    process.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    process.on("close", (code) => {
      if (code === 0) {
        resolve(tempOutputPath);
      } else {
        console.error(`FFmpeg exited with code ${code}`);
        console.error("Full stderr:", stderr);
        reject(new Error(`FFmpeg conversion failed with code ${code}`));
      }
    });
  });
});

ipcMain.handle("decode-m4p", async (event, filePath) => {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (e) {
    stat = { mtimeMs: 0 };
  }
  const hash = crypto
    .createHash("md5")
    .update(filePath + String(stat.mtimeMs))
    .digest("hex");
  const tempOutputPath = path.join(
    app.getPath("temp"),
    `decoded-${hash}.m4a`,
  );

  if (fs.existsSync(tempOutputPath)) {
    return tempOutputPath;
  }

  return new Promise((resolve, reject) => {
    const process = spawn("ffmpeg", [
      "-i",
      filePath,
      "-vn", // No video
      "-c:a",
      "copy", // Copy audio codec (no re-encode)
      "-f",
      "mp4", // M4A = MP4 container for audio
      "-y", // Overwrite output file
      tempOutputPath,
    ]);

    let stderr = "";

    process.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    process.on("close", (code) => {
      if (code === 0) {
        resolve(tempOutputPath);
      } else {
        console.error(`FFmpeg exited with code ${code}`);
        console.error("Full stderr:", stderr);
        reject(new Error(`FFmpeg extraction failed with code ${code}`));
      }
    });
  });
});

ipcMain.handle("open-external", (event, absolutePath) => {
  openExternal(absolutePath);
});

function openExternal(absolutePath, onlyOpenOnce = false) {
  if (onlyOpenOnce) {
    // if already opened, just focus it
    if (openedWindows.has(absolutePath)) {
      const existingWin = openedWindows.get(absolutePath);
      existingWin.focus();
      return;
    }
  }

  // create new BrowserWindow
  const win = new BrowserWindow({
    width: 950,
    height: 700,
    minWidth: 800,
    minHeight: 400,
    transparent: true,
    frame: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  win.loadFile(absolutePath);
  openedWindows.set(absolutePath, win);

  // clean up on close
  win.on("closed", () => {
    openedWindows.delete(absolutePath);


  });
}

function toggleHidden(html, id, shouldHide) {
  const regex = new RegExp(`<div id="${id}"([^>]*)>`);
  return html.replace(regex, (match, attrs) => {
    const classMatch = attrs.match(/class="([^"]*)"/);
    if (classMatch) {
      let classes = classMatch[1].trim().split(/\s+/).filter(Boolean);
      if (shouldHide) {
        if (!classes.includes("hidden")) classes.push("hidden");
      } else {
        classes = classes.filter((c) => c !== "hidden");
      }
      return `<div id="${id}"${attrs.replace(
        /class="[^"]*"/,
        `class="${classes.join(" ")}"`,
      )}>`;
    } else {
      return shouldHide
        ? `<div id="${id}"${attrs} class="hidden">`
        : `<div id="${id}"${attrs}>`;
    }
  });
}

ipcMain.handle("get-main-reload-html", async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return [null, null];

  // grab snapshot of renderer DOM
  const state = await mainWindow.webContents.executeJavaScript(
    "document.documentElement.outerHTML",
  );

  const states = [];

  // -----------------------------
  // State 0: player hidden, library visible, app clean
  // -----------------------------
  states[0] = toggleHidden(state, "player-container", true);
  states[0] = toggleHidden(states[0], "library-container", false);
  states[0] = states[0].replace(/<div id="app"[^>]*>/, '<div id="app">');

  // -----------------------------
  // State 1: player visible, library hidden, style moved to app
  // -----------------------------

  // extract the style string from player-container
  const styleMatch = state.match(
    /<div id="player-container"[^>]*style="([^"]*)"/,
  );
  const playerStyle = styleMatch ? styleMatch[1] : "";

  states[1] = toggleHidden(state, "player-container", false);
  states[1] = toggleHidden(states[1], "library-container", true);

  // merge style with existing #app attributes
  states[1] = states[1].replace(/<div id="app"([^>]*)>/, (match, attrs) => {
    // check if app already has a style attribute
    const styleMatchApp = attrs.match(/style="([^"]*)"/);
    if (styleMatchApp) {
      // merge styles
      const merged = styleMatchApp[1].trim();
      return `<div id="app"${attrs.replace(
        /style="[^"]*"/,
        `style="${merged}; ${playerStyle}"`,
      )}>`;
    } else {
      return `<div id="app"${attrs} style="${playerStyle}">`;
    }
  });

  return states;
});

ipcMain.handle("save-file", async (event, absolutePath, data) => {
  try {
    fs.writeFileSync(absolutePath, data, "utf8");
    return true;
  } catch (error) {
    console.error("Error saving file:", error);
    return false;
  }
});

ipcMain.handle("reload-main-page", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.reload();
    return true; // let renderer know it succeeded
  }
  return false; // failed
});

function lookForCover(folderPath, files) {
  const coverFiles = files.filter((file) =>
    [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(
      path.extname(file).toLowerCase(),
    ),
  );
  if (coverFiles.length > 0) {
    let leading_candidate = -1;
    let leading_candidate_score = -1;
    for (let i = 0; i < coverFiles.length; i++) {
      const file = coverFiles[i].toLowerCase();
      let score = 0;
      let nameHasCoverInit = false;

      if (file.endsWith(".gif")) score += 15;
      if (file.includes("cover")) {
        score += 10;
        nameHasCoverInit = true;
      }

      if (file.includes("front")) {
        if (nameHasCoverInit)
          score -= 3; // this allows to have 'Cover.png' to win over 'FrontCover.png'
        else score += 5;
      } else if (file.includes("back")) {
        if (nameHasCoverInit) score -= 4;
        else score += 4;
      } else if (file.includes("album")) {
        if (nameHasCoverInit) score -= 2;
        else score += 3;
      } else if (file.includes("folder")) {
        if (nameHasCoverInit) score -= 1;
        else score += 2;
      }

      if (score > leading_candidate_score) {
        leading_candidate = i;
        leading_candidate_score = score;
      }
    }
    if (leading_candidate === -1) leading_candidate = 0; // fallback
    return path.join(folderPath, coverFiles[leading_candidate]);
  } else {
    return null;
  }
}

async function getImgColor(imgPath) {
  if (imgPath && fs.existsSync(imgPath)) {
    try {
      const color = await ColorThief.getColor(imgPath);
      return rgbToHex(color);
    } catch (error) {
      console.error(
        "\x1b[38;5;160mError extracting color from image:\x1b[38;5;38m",
        error,
      );
      return "#AAAAAA"; // default color on error
    }
  }
  return "#AAAAAA"; // default color if no image
}

async function getImgPalette(imgPath) {
  if (imgPath && fs.existsSync(imgPath)) {
    try {
      const arrColors = await ColorThief.getPalette(imgPath, 10);
      const colors = arrColors.map((color) => rgbToHex(color));
      return colors;
    } catch (error) {
      console.error(
        "\x1b[38;5;160mError extracting color from image:\x1b[38;5;38m",
        error,
      );
      return "#AAAAAA"; // default color on error
    }
  }
  return "#AAAAAA"; // default color if no image
}

function deleteConfPath(folderPath, confFileName) {
  const confPath = path.join(folderPath, confFileName);
  // Delete old <<>>.json if it exists
  if (fs.existsSync(confPath)) {
    try {
      fs.unlinkSync(confPath);
      console.log(`\x1b[38;5;107mDeleted old json at ${confPath}\x1b[38;5;38m`);
    } catch (err) {
      console.error(
        `\x1b[38;5;160mFailed to delete old json at ${confPath}:\x1b[38;5;38m`,
        err,
      );
    }
  }
}

ipcMain.handle("get-all-user-looks", async () => {
  try {
    // ensure directory exists
    await fs.promises.mkdir(looksDir, { recursive: true });

    const files = await fs.promises.readdir(looksDir);
    const cssFiles = files
      .filter((file) => file.toLowerCase().endsWith(".css"))
      .map((file) => path.join(looksDir, file));

    // Sort so that files ending with "default.css" come first
    cssFiles.sort((a, b) => {
      const aIsDefault = a.toLowerCase().endsWith("default.css");
      const bIsDefault = b.toLowerCase().endsWith("default.css");

      if (aIsDefault && !bIsDefault) return -1;
      if (!aIsDefault && bIsDefault) return 1;
      return 0;
    });

    return cssFiles;
  } catch (err) {
    console.error("Failed to load user looks:", err);
    return [];
  }
});

ipcMain.handle("get-look", async () => {
  try {
    await fs.promises.mkdir(settingsDir, { recursive: true });

    try {
      const file = await fs.promises.readFile(lookFile, "utf8");
      return lookFile
    } catch (err) {
      if (err.code !== "ENOENT") throw err;

      await fs.promises.writeFile(lookFile, "", "utf8");
      return lookFile;
    }
  } catch (err) {
    console.error("Failed to get look:", err);
    return "";
  }
});

ipcMain.handle("open-looks-dir", async () => {
  await shell.openPath(looksDir);
  return looksDir;
});

ipcMain.handle("open-shortcuts-dir", async () => {
  await shell.openPath(shortcutsDir);
  return shortcutsDir;
});

ipcMain.handle("get-all-shortcuts", async () => {
  const defaultShortcutsDir = path.join(electronSourceDir, "user-data/shortcuts");
  if (!fs.existsSync(shortcutsDir)) {
    fs.mkdirSync(shortcutsDir, { recursive: true });
  }
  if (fs.existsSync(defaultShortcutsDir)) {
    try {
      const defaultFiles = await fs.promises.readdir(defaultShortcutsDir);
      for (const file of defaultFiles) {
        const dest = path.join(shortcutsDir, file);
        if (!fs.existsSync(dest)) {
          await fs.promises.copyFile(path.join(defaultShortcutsDir, file), dest);
        }
      }
    } catch (e) {
      console.error("Failed to copy default shortcuts:", e);
    }
  }

  try {
    const files = await fs.promises.readdir(shortcutsDir);
    return files
      .filter((file) => file.toLowerCase().endsWith(".json"))
      .map((file) => path.join(shortcutsDir, file));
  } catch (err) {
    console.error("Failed to load user shortcuts:", err);
    return [];
  }
});

ipcMain.handle("get-current-shortcut", async () => {
  const defaultShortcutsDir = path.join(electronSourceDir, "user-data/shortcuts");
  if (!fs.existsSync(shortcutsDir)) {
    fs.mkdirSync(shortcutsDir, { recursive: true });
  }
  if (fs.existsSync(defaultShortcutsDir)) {
    try {
      const defaultFiles = await fs.promises.readdir(defaultShortcutsDir);
      for (const file of defaultFiles) {
        const dest = path.join(shortcutsDir, file);
        if (!fs.existsSync(dest)) {
          await fs.promises.copyFile(path.join(defaultShortcutsDir, file), dest);
        }
      }
    } catch (e) {
      console.error("Failed to copy default shortcuts:", e);
    }
  }

  const currTxt = path.join(shortcutsDir, "curr.txt");

  try {
    let contentOfCurrTxt;
    if (fs.existsSync(currTxt)) contentOfCurrTxt = await fs.promises.readFile(currTxt, "utf8");
    if (!contentOfCurrTxt || contentOfCurrTxt.trim().length === 0) {
      contentOfCurrTxt = "default.json";
    }
    const currShortcut = path.join(shortcutsDir, contentOfCurrTxt.trim());
    return currShortcut;
  } catch (err) {
    // If currTxt doesn't exist, create it with default.json
    if (err.code === "ENOENT") {
      try {
        const contentOfCurrTxt = "default.json";
        await fs.promises.writeFile(currTxt, contentOfCurrTxt);
        const currShortcut = path.join(shortcutsDir, contentOfCurrTxt);
        return currShortcut;
      } catch (writeErr) {
        console.error("Failed to create curr.txt:", writeErr);
        return false;
      }
    }
    console.error("Failed to load user shortcuts:", err);
    return false;
  }
});

ipcMain.handle("get-theme-path", () => {
  if (!fs.existsSync(themesFile)) {
    const defaultThemesFile = path.join(electronSourceDir, "user-data/themes.css");

    if (fs.existsSync(defaultThemesFile)) {
      fs.copyFileSync(defaultThemesFile, themesFile);
    }
  }
  return themesFile;
});

ipcMain.handle("save-theme", async (event, newCSS) => {
  if (!fs.existsSync(themesFile)) {
    const defaultThemesFile = path.join(electronSourceDir, "user-data/themes.css");

    if (fs.existsSync(defaultThemesFile)) {
      fs.copyFileSync(defaultThemesFile, themesFile);
    }
  }

  try {
    fs.writeFileSync(themesFile, newCSS, "utf8");
    return true;
  } catch (error) {
    console.error("Error saving file:", error);
    return false;
  }
});

ipcMain.handle("set-current-shortcut", async (event, shortcutPath) => {
  if (!shortcutPath) {
    mainWindow.webContents.send("shortcuts-updated");
    return;
  }

  const currTxt = path.join(shortcutsDir, "curr.txt");

  try {
    await fs.promises.writeFile(currTxt, path.basename(shortcutPath));
    mainWindow.webContents.send("shortcuts-updated");
    return true;
  } catch (err) {
    console.error("Failed to set current shortcut:", err);
    return false;
  }
});

ipcMain.handle("add-shortcut", async (event, shortcutName, json = {}) => {
  if (!shortcutName) return false;
  if (shortcutName.endsWith(".json")) shortcutName = shortcutName.slice(0, -5);
  const DEFAULT_INPUTS = {
    opts: { logKeyPress: false, gamepadDeadzone: 0.1 },
    keyboard: {
      whenPressed: {},
      whenUnpressed: {},
      whenDown: {},
      whenUp: {},
      whenUnpressed: {},
    },
    gamepad: {
      whenPressed: {},
      whenUnpressed: {},
      whenDown: {},
      whenUp: {},
    },
    mouse: {
      whenPressed: {},
      whenUnpressed: {},
      whenDown: {},
      whenUp: {},
    },
  };

  if (Object.keys(json).length === 0) {
    json = DEFAULT_INPUTS;
  }

  const newShortcutPath = path.join(shortcutsDir, `${shortcutName}.json`);

  try {
    await fs.promises.writeFile(
      newShortcutPath,
      JSON.stringify(json, null, 4),
      "utf8",
    );
    return true;
  } catch (err) {
    console.error("Failed to add new shortcut:", err);
    return false;
  }
});

ipcMain.handle("remove-shortcut", async (event, shortcutName) => {
  if (shortcutName.endsWith(".json")) shortcutName = shortcutName.slice(0, -5);
  const newShortcutPath = path.join(shortcutsDir, `${shortcutName}.json`);
  if (!shortcutName) {
    return false;
  }

  try {
    await fs.promises.unlink(newShortcutPath);
    return true;
  } catch (err) {
    console.error("Failed to remove shortcut:", err);
    return false;
  }
});

// Path to pywal theme
const pywalThemePath = path.join(os.homedir(), ".cache", "wal", "colors.json");

// Read current theme
function loadPywalTheme() {
  try {
    if (!fs.existsSync(pywalThemePath)) {
      return null;
    }
    const data = fs.readFileSync(pywalThemePath, "utf8");
    return JSON.parse(data);
  } catch (err) {
    console.error("Failed to read Pywal theme:", err);
    return null;
  }
}

// Watch for Pywal theme changes
function watchPywalTheme() {
  if (!fs.existsSync(pywalThemePath)) return;

  // Send theme on startup
  let theme = loadPywalTheme();
  if (theme) {
    transformPywalTheme(theme);
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send("settings-updated");
    });
  }

  // Watch for changes
  fs.watch(pywalThemePath, { persistent: true }, () => {
    theme = loadPywalTheme();
    if (theme) {
      transformPywalTheme(theme);
      BrowserWindow.getAllWindows().forEach((win) => {
        win.webContents.send("settings-updated");
      });
    }
  });
}

function transformPywalTheme(theme) {

  fs.readFile(themesFile, "utf8", (err, css) => {
    if (err) {
      console.error("Failed to read theme CSS:", err);
      return;
    }

    // --- 1. Extract ONLY the current Pywal block ---
    const pywalBlockRegex =
      /\/\* Pywal mode \*\/[\s\S]*?\[theme="pywal"\][\s\S]*?}/i;

    const oldPywalBlock = css.match(pywalBlockRegex)?.[0] || "";

    // Extract old values (if they exist)
    const oldColorBlend = extractVarFromBlock(oldPywalBlock, "--colorBlend");
    const oldFont = extractVarFromBlock(oldPywalBlock, "--font");

    const colorBlend = oldColorBlend ?? "0.5"; // default fallback
    const font = oldFont ?? "Rubik, sans-serif";

    // --- 2. Remove the old block completely ---
    const cssWithoutOld = css.replace(pywalBlockRegex, "").trim();

    // --- 3. Generate the new Pywal theme block ---
    const newPywalBlock = `
/* Pywal mode */
[theme="pywal"] {
  --activeColor: ${theme.colors.color1};
  --bg-1: ${theme.colors.color1}22;
  --bg-2: ${theme.colors.color0};
  --colorBlend: ${colorBlend};
  --ControlsBtnsColor: ${theme.colors.color2};
  --font: ${font};
  --sidebarColor: ${theme.colors.color3}33;
  --sliderBgColor: ${theme.colors.color3};
  --spinnerColor: ${theme.colors.color1};
  --textColor: ${theme.colors.color7};
  --textSubColor: ${theme.colors.color15};
  --trackItemColor: ${theme.colors.color3}77;
  --trackItemOddColor: ${theme.colors.color3}55;
  --trackItemOnHover: ${theme.colors.color4}77;
}
`.trim();

    const finalCSS = cssWithoutOld + "\n\n" + newPywalBlock + "\n";

    // --- 4. Save back to file ---
    fs.writeFile(themesFile, finalCSS, (err) => {
      if (err) {
        console.error("Failed to write theme CSS:", err);
      }
    });
  });
}

if (
  app &&
  typeof app.whenReady === "function" &&
  isElectronApp &&
  process.env.NODE_ENV !== "test"
) {
  app.whenReady().then(() => {
    // Watch the theme file after window is ready
    if (
      mainWindow &&
      mainWindow.webContents &&
      typeof mainWindow.webContents.on === "function"
    ) {
      mainWindow.webContents.on("did-finish-load", () => {
        watchPywalTheme();
      });
    }
  });
}

ipcMain.handle("getJsonToLoad", () => {
  return getJsonToLoad();
});

ipcMain.handle("setJsonToLoad", (event, json) => {
  return setJsonToLoad(json);
});

function getJsonToLoad() {
  // load json
  if (fs.existsSync(jsonToLoadPath)) {
    return fs.readFileSync(jsonToLoadPath, "utf8");
  } else {
    return null;
  }
}

function setJsonToLoad(json) {
  return new Promise((resolve, reject) => {
    if (typeof json !== "string") {
      reject(new TypeError("json must be a string"));
      return;
    }

    fs.writeFile(jsonToLoadPath, json, (err) => {
      if (err) {
        console.error("Failed to write JSON:", err);
        reject(err);
      } else {
        resolve(true);
      }
    });
  });
}

let commitCount = "0";
let shortHash = "head";
try {
  commitCount = execSync("git rev-list --count HEAD")
    .toString()
    .trim();
  shortHash = execSync("git rev-parse --short HEAD")
    .toString()
    .trim();
} catch {}

ipcMain.handle("get-git-info", () => ({
  commitCount,
  shortHash,
}));

if (process.env.NODE_ENV !== "test" && isElectronApp) {
  setDefaultConfig();
}

module.exports = {
  setDefaultConfig,
  getSubsonicBackend,
  createAppMenu,
  getMacIconPath,
  createWindow,
  sendPlayerCommand,
  isMiniPlayerPath,
  getOpenedWindowPath,
  toScreenCoords,
  loadLibraryPaths,
  normalizeLibraryPathKey,
  canonicalizeExistingPath,
  normalizeCachedAlbumPaths,
  loadAlbumsPath,
  saveAlbumsPath,
  processMusicFolder,
  scanMusicFolder,
  getSystemTheme,
  saveSettings,
  openExternal,
  toggleHidden,
  rgbToHex,
  lookForCover,
  getImgColor,
  getImgPalette,
  deleteConfPath,
  loadPywalTheme,
  watchPywalTheme,
  extractVarFromBlock,
  transformPywalTheme,
  getJsonToLoad,
  setJsonToLoad,
  getPlacementInfo,
  getTrackPlacement,
  sortByTrackNumber,
  changePlacementInfo,
  gitMusic,
  _state: {
    getUserDataPath: () => userDataPath,
    getSettingsFilePath: () => settingsFilePath,
    getLibraryFilePath: () => libraryFilePath,
    getJsonToLoadPath: () => jsonToLoadPath,
    getThemesFile: () => themesFile,
    getLookFile: () => lookFile,
    getShortcutsDir: () => shortcutsDir,
    getLooksDir: () => looksDir,
    getChangeLogsPath: () => changeLogsPath,
    getAlbumsPathData: () => albumsPathData,
    getNonAlbumsPathData: () => nonAlbumsPathData,
    getLibraryPaths: () => libraryPaths,
    setLibraryPaths: (p) => {
      libraryPaths = p;
    },
    getAlbums: () => albums,
    setAlbums: (a) => {
      albums = a;
    },
    getAlbumsPath: () => albumsPath,
    setAlbumsPath: (m) => {
      albumsPath = m;
    },
    getNonAlbumsPath: () => nonAlbumsPath,
    setNonAlbumsPath: (s) => {
      nonAlbumsPath = s;
    },
    getAlbumsPathLoaded: () => albumsPathLoaded,
    getOpenedWindows: () => openedWindows,
    getMainWindow: () => mainWindow,
    setMainWindow: (win) => {
      mainWindow = win;
    },
    getSubsonicBackendInstance: () => subsonicBackend,
    setSubsonicBackendInstance: (inst) => {
      subsonicBackend = inst;
    },
  },
  _ipcHandlers: ipcHandlers,
  _ipcListeners: ipcListeners,
};

