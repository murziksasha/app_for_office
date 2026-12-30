// WebDriverIO + tauri-driver configuration for Windows desktop E2E tests.
// Run on Windows after building the desktop binary:
//   cargo install tauri-driver
//   npm run desktop:build
//   npx wdio run wdio.tauri.conf.mjs
import path from 'node:path';
import { spawn } from 'node:child_process';

let tauriDriver;

export const config = {
  hostname: '127.0.0.1',
  port: 4444,
  specs: ['./e2e-desktop/**/*.spec.mjs'],
  maxInstances: 1,
  capabilities: [
    {
      maxInstances: 1,
      'tauri:options': {
        application: path.resolve('./src-tauri/target/release/folio.exe'),
      },
    },
  ],
  reporters: ['spec'],
  framework: 'mocha',
  mochaOpts: {
    ui: 'bdd',
    timeout: 60000,
  },
  onPrepare() {
    tauriDriver = spawn('tauri-driver', [], { stdio: [null, process.stdout, process.stderr] });
  },
  onComplete() {
    tauriDriver?.kill();
  },
};
