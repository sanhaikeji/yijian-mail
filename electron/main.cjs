const { app, BrowserWindow, shell } = require("electron");
const path = require("path");
const { spawn } = require("child_process");

const isDev = !app.isPackaged;
const WEB_URL = process.env.YIJIAN_MAIL_DEV_URL || "http://127.0.0.1:4317";
const API_PORT = "4317";
const APP_URL = `http://127.0.0.1:${API_PORT}`;
let serverProc = null;

function startProductionServer() {
  if (serverProc) return;
  const serverEntry = path.join(__dirname, "..", "server", "index.js");
  serverProc = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      YIJIAN_DESKTOP: "1",
      PORT: API_PORT,
      HOST: "127.0.0.1",
      ELECTRON_RUN_AS_NODE: "1",
    },
    stdio: "inherit",
  });
  serverProc.on("exit", () => {
    serverProc = null;
  });
}

function waitForApiReady(maxMs = 20000) {
  const http = require("http");
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(
        `${APP_URL}/api/health`,
        { timeout: 1500 },
        (res) => {
          res.resume();
          if (res.statusCode === 200) resolve();
          else if (Date.now() - started > maxMs) {
            reject(new Error("邮件服务启动超时"));
          } else setTimeout(tick, 200);
        },
      );
      req.on("error", () => {
        if (Date.now() - started > maxMs) reject(new Error("邮件服务启动超时"));
        else setTimeout(tick, 250);
      });
      req.on("timeout", () => {
        req.destroy();
        if (Date.now() - started > maxMs) reject(new Error("邮件服务启动超时"));
        else setTimeout(tick, 250);
      });
    };
    tick();
  });
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 880,
    minHeight: 600,
    title: "驿简 Mail",
    backgroundColor: "#faf9f5",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setMenuBarVisibility(false);

  if (isDev) {
    await win.loadURL(WEB_URL);
  } else {
    startProductionServer();
    try {
      await waitForApiReady();
    } catch (err) {
      console.error(err.message || err);
    }
    await win.loadURL(APP_URL);
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (serverProc) serverProc.kill();
  if (process.platform !== "darwin") app.quit();
});