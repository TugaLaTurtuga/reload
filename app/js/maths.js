const { ipcRenderer, BrowserWindow } = require("electron");
const path = require("path");
const fs = require("fs");

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
}

function easeIn(t) {
  return t * t;
}

function easeOut(t) {
  return t * (2 - t);
}

function linearToDB(t) {
  if (t <= 0) return -Infinity;
  return 20 * Math.log10(t);
}

function dbToLinear(db) {
  if (!Number.isFinite(db)) return 0;
  return Math.pow(10, db / 20);
}
