const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs').promises;

let mainWindow;
let splashWindow;

const SPLASH_DURATION = 2500; // Show splash for 2.5 seconds

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 500,
    height: 400,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  splashWindow.loadFile('splash.html');
  splashWindow.center();
  splashWindow.show();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: true,
      webSecurity: true
    },
    icon: path.join(__dirname, 'assets', 'logo.ico'),
    titleBarStyle: 'default',
    show: false
  });

  mainWindow.loadFile('index.html');
  mainWindow.setTitle('Kai PDF Editor');

  mainWindow.once('ready-to-show', () => {
    // Wait for splash duration, then show main window and close splash
    setTimeout(() => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
        splashWindow = null;
      }
      mainWindow.show();
      mainWindow.focus();
    }, SPLASH_DURATION);
  });

  // Open DevTools in development
  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Create application menu
function createMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open PDF',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const result = await dialog.showOpenDialog(mainWindow, {
              properties: ['openFile'],
              filters: [
                { name: 'PDF Files', extensions: ['pdf'] },
                { name: 'All Files', extensions: ['*'] }
              ]
            });

            if (!result.canceled && result.filePaths.length > 0) {
              mainWindow.webContents.send('file-opened', result.filePaths[0]);
            }
          }
        },
        {
          label: 'Save PDF',
          accelerator: 'CmdOrCtrl+S',
          click: () => {
            mainWindow.webContents.send('save-pdf');
          }
        },
        {
          label: 'Save As...',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: async () => {
            const result = await dialog.showSaveDialog(mainWindow, {
              filters: [
                { name: 'PDF Files', extensions: ['pdf'] }
              ],
              defaultPath: 'edited.pdf'
            });

            if (!result.canceled) {
              mainWindow.webContents.send('save-pdf-as', result.filePath);
            }
          }
        },
        { type: 'separator' },
        {
          role: 'quit'
        }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectall' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

// IPC handlers
ipcMain.handle('read-file', async (event, filePath) => {
  try {
    const data = await fs.readFile(filePath);
    // Convert Buffer to ArrayBuffer for transfer
    // Create a completely new ArrayBuffer with a copy of the data
    // This prevents detached buffer issues when transferring via IPC
    // We create it directly from the Buffer, not from buffer.slice()
    const newArrayBuffer = new ArrayBuffer(data.length);
    const sourceView = new Uint8Array(data);
    const targetView = new Uint8Array(newArrayBuffer);
    targetView.set(sourceView);
    
    console.log('File read successfully, size:', newArrayBuffer.byteLength, 'bytes');
    return { success: true, data: newArrayBuffer };
  } catch (error) {
    console.error('Error reading file:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('write-file', async (event, filePath, data) => {
  try {
    console.log('[main.js] write-file handler called');
    console.log('[main.js] File path:', filePath);
    console.log('[main.js] Path type:', typeof filePath);
    console.log('[main.js] Data type:', typeof data, 'Is ArrayBuffer:', data instanceof ArrayBuffer);
    console.log('[main.js] Data byteLength:', data?.byteLength);
    
    // Normalize the file path (handle both relative and absolute paths)
    const normalizedPath = path.resolve(filePath);
    console.log('[main.js] Normalized path:', normalizedPath);
    
    // Check if file exists and get its info
    try {
      const stats = await fs.stat(normalizedPath);
      console.log('[main.js] File exists, size:', stats.size, 'bytes');
    } catch (statError) {
      console.log('[main.js] File does not exist yet, will be created');
    }
    
    // Handle ArrayBuffer
    let buffer;
    if (data instanceof ArrayBuffer) {
      buffer = Buffer.from(data);
    } else if (data && data.byteLength !== undefined) {
      // It's a typed array or similar
      buffer = Buffer.from(data);
    } else {
      buffer = Buffer.from(data);
    }
    
    console.log('[main.js] Buffer created, size:', buffer.length, 'bytes');
    
    // Write file with explicit flag to overwrite
    await fs.writeFile(normalizedPath, buffer, { flag: 'w' });
    
    // Verify the file was written
    const verifyStats = await fs.stat(normalizedPath);
    console.log('[main.js] File written successfully, new size:', verifyStats.size, 'bytes');
    
    if (verifyStats.size !== buffer.length) {
      console.warn('[main.js] WARNING: File size mismatch! Expected:', buffer.length, 'Got:', verifyStats.size);
    }
    
    return { success: true };
  } catch (error) {
    console.error('[main.js] Error in write-file handler:', error);
    console.error('[main.js] Error stack:', error.stack);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('open-file-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'PDF Files', extensions: ['pdf'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (!result.canceled && result.filePaths.length > 0) {
    return { success: true, filePath: result.filePaths[0] };
  }
  return { success: false };
});

ipcMain.handle('save-file-dialog', async () => {
  const result = await dialog.showSaveDialog(mainWindow, {
    filters: [
      { name: 'PDF Files', extensions: ['pdf'] }
    ],
    defaultPath: 'edited.pdf'
  });

  if (!result.canceled) {
    return { success: true, filePath: result.filePath };
  }
  return { success: false };
});

app.whenReady().then(() => {
  // Show splash screen first
  createSplashWindow();
  
  // Create main window (it will show after splash)
  createWindow();
  createMenu();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createSplashWindow();
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

