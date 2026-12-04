"use strict";

const { app, BrowserWindow, desktopCapturer, dialog, session } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const appUrl = pathToFileURL(path.join(__dirname, "index.html")).href;

function configureMediaCapture() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const isAppPage = webContents.getURL() === appUrl;
    const audioOnly = permission === "media"
      && details.mediaTypes?.includes("audio")
      && !details.mediaTypes.includes("video");
    const isDisplayCapture = permission === "display-capture";
    callback(isAppPage && (audioOnly || isDisplayCapture));
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const isAppPage = request.frame?.url === appUrl;
    if (!isAppPage || !request.userGesture || !request.audioRequested || !request.videoRequested || process.platform !== "win32") {
      callback(null);
      return;
    }

    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      if (!sources.length) {
        callback(null);
        return;
      }

      const choice = await dialog.showMessageBox({
        type: "question",
        title: "Share system audio",
        message: "Choose the screen whose system audio you want to visualize.",
        detail: "Only audio is analyzed. Screen video is not displayed or recorded.",
        buttons: [...sources.map((source) => `Share ${source.name}`), "Cancel"],
        cancelId: sources.length,
        defaultId: 0,
        noLink: true,
      });
      if (choice.response >= sources.length) {
        callback(null);
        return;
      }
      callback({ video: sources[choice.response], audio: "loopback" });
    } catch (error) {
      console.error("Could not enumerate screens for system audio capture.", error);
      callback(null);
    }
  });
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 760,
    minHeight: 640,
    show: false,
    backgroundColor: "#090b10",
    title: "Pulse Audio Visualizer",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once("ready-to-show", () => {
    window.maximize();
    window.show();
  });
  window.loadFile(path.join(__dirname, "index.html"));
}

app.whenReady().then(() => {
  configureMediaCapture();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
