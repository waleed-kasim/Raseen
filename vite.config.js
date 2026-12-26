import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { exec, execFileSync, execSync } from 'child_process'
import process from 'node:process'

function getShortGitHash() {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
  } catch {
    return 'local'
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  define: {
    __APP_COMMIT__: JSON.stringify(getShortGitHash()),
  },
  plugins: [
    react(),
    {
      name: 'tilawa-asset-guard',
      buildStart() {
        if (command === 'build') {
          execFileSync(process.execPath, ['scripts/sync-tilawa-assets.mjs', '--check'], {
            stdio: 'inherit'
          })
        }
      }
    },
    {
      name: 'run-build-plugin',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/api/run-build') {
            console.log('🚀 Build triggered via browser dev button');
            // Open in a new terminal window to show progress
            exec('start cmd /c "build_everything.bat"', (error) => {
              if (error) {
                res.statusCode = 500;
                res.end(JSON.stringify({ success: false, error: error.message }));
              } else {
                res.end(JSON.stringify({ success: true }));
              }
            });
            return;
          }
          next();
        });
      }
    }
  ],
  base: './',
}))
