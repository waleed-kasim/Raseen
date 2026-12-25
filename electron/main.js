import { app, BrowserWindow, ipcMain, protocol, session } from 'electron';
import path from 'path';
import fs from 'fs';
import process from 'node:process';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_FILE = path.join(app.getPath('userData'), 'quran_data.json');

protocol.registerSchemesAsPrivileged([
    {
        scheme: 'raseen-tilawa',
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            corsEnabled: true,
            stream: true
        }
    }
]);

function getTilawaAssetRoot(versionDir = 'v6') {
    return app.isPackaged
        ? path.join(__dirname, '..', 'dist', 'tilawa', versionDir)
        : path.join(__dirname, '..', 'public', 'tilawa', versionDir);
}

function getTilawaMimeType(relPath) {
    if (relPath.endsWith('.json')) return 'application/json; charset=utf-8';
    if (relPath.endsWith('.mjs') || relPath.endsWith('.js')) return 'text/javascript; charset=utf-8';
    if (relPath.endsWith('.wasm')) return 'application/wasm';
    if (relPath.endsWith('.onnx')) return 'application/octet-stream';
    if (relPath.endsWith('.txt')) return 'text/plain; charset=utf-8';
    return 'application/octet-stream';
}

function registerTilawaAssetProtocol() {
    const versionConfigs = ['v6'].map((versionDir) => {
        const rootDir = getTilawaAssetRoot(versionDir);
        let allowlist = new Set();
        try {
            const manifestPath = path.join(rootDir, 'asset-manifest.json');
            if (fs.existsSync(manifestPath)) {
                const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                if (parsed && Array.isArray(parsed.files)) {
                    allowlist = new Set(parsed.files.map((f) => f.path));
                    allowlist.add('asset-manifest.json');
                }
            }
        } catch (err) {
            console.error(`Failed to load tilawa ${versionDir} asset-manifest.json:`, err);
        }
        return { prefix: `/tilawa/${versionDir}/`, rootDir, allowlist };
    });

    protocol.handle('raseen-tilawa', (request) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response('Method Not Allowed', { status: 405 });
        }
        let parsedUrl;
        try {
            parsedUrl = new URL(request.url);
        } catch {
            return new Response('Bad Request', { status: 400 });
        }
        if (parsedUrl.hostname !== 'bundle') {
            return new Response('Forbidden', { status: 403 });
        }
        const cfg = versionConfigs.find((c) => parsedUrl.pathname.startsWith(c.prefix));
        if (!cfg) {
            return new Response('Forbidden', { status: 403 });
        }
        const relPath = decodeURIComponent(parsedUrl.pathname.slice(cfg.prefix.length));
        if (!relPath || relPath.includes('..') || relPath.includes('\\') || !cfg.allowlist.has(relPath)) {
            return new Response('Not Found', { status: 404 });
        }
        const resolved = path.resolve(cfg.rootDir, relPath);
        const normalizedRoot = path.resolve(cfg.rootDir) + path.sep;
        if (!resolved.startsWith(normalizedRoot) || !fs.existsSync(resolved)) {
            return new Response('Not Found', { status: 404 });
        }

        const headers = {
            'Content-Type': getTilawaMimeType(relPath),
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=31536000, immutable'
        };
        if (request.method === 'HEAD') {
            return new Response(null, { status: 200, headers });
        }
        return new Response(fs.createReadStream(resolved), { status: 200, headers });
    });
}

function createWindow() {
    const isDev = !app.isPackaged;

    const win = new BrowserWindow({
        width: 1200,
        height: 800,
        icon: path.join(__dirname, '..', 'icon.png'),
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.cjs')
        }
    });

    if (isDev) {
        win.loadFile(path.join(__dirname, '..', 'index.html'));
    } else {
        win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
    }

    win.setMenuBarVisibility(false);
}

ipcMain.handle('load-data', async () => {
    try {
        if (fs.existsSync(DATA_FILE)) {
            const data = fs.readFileSync(DATA_FILE, 'utf8');
            return JSON.parse(data);
        }

        const defaultPath = path.join(__dirname, '..', 'data', 'quran_data.json');
        if (fs.existsSync(defaultPath)) {
            const data = fs.readFileSync(defaultPath, 'utf8');
            return JSON.parse(data);
        }

        return { pages: [], links: [], lastPageId: null };
    } catch (error) {
        console.error('Failed to load data:', error);
        return { pages: [], links: [], lastPageId: null };
    }
});

ipcMain.handle('save-data', async (event, data) => {
    try {
        fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');

        try {
            const localPath = path.join(__dirname, '..', 'data', 'quran_data.json');
            fs.writeFileSync(localPath, JSON.stringify(data, null, 2), 'utf8');
            console.log('Saved to local project file:', localPath);
        } catch (localErr) {
            console.log('Could not save to local file:', localErr.message);
        }

        return true;
    } catch (error) {
        console.error('Failed to save data:', error);
        return false;
    }
});

ipcMain.handle('run-build', async () => {
    return new Promise((resolve) => {
        const batPath = path.join(__dirname, '..', 'build_everything.bat');
        // Use 'start' to open in a new terminal window as requested
        exec(`start cmd /c "${batPath}"`, (error) => {
            if (error) {
                console.error('Build trigger failed:', error);
                resolve(false);
            } else {
                resolve(true);
            }
        });
    });
});

app.whenReady().then(() => {
    registerTilawaAssetProtocol();

    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
        if (permission === 'media') {
            return requestingOrigin.startsWith('file://');
        }
        return false;
    });

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
        if (permission === 'media') {
            const isTrustedOrigin = (details?.requestingUrl || '').startsWith('file://');
            const wantsAudioOnly = !details?.mediaTypes || (
                details.mediaTypes.includes('audio') && !details.mediaTypes.includes('video')
            );
            callback(Boolean(isTrustedOrigin && wantsAudioOnly));
            return;
        }
        callback(false);
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
