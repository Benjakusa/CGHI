const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

let loaded = false;

function loadEnv() {
  if (loaded) return;
  loaded = true;
  const backendRoot = path.resolve(__dirname, '..');
  if (process.env.DOTENV_CONFIG_PATH) {
    dotenv.config({ path: process.env.DOTENV_CONFIG_PATH });
    return;
  }
  const localEnv = path.join(backendRoot, '.env.local');
  if (fs.existsSync(localEnv)) {
    dotenv.config({ path: localEnv });
    return;
  }
  const defaultEnv = path.join(backendRoot, '.env');
  if (fs.existsSync(defaultEnv)) {
    dotenv.config({ path: defaultEnv });
  }
}

loadEnv();

module.exports = { loadEnv };
