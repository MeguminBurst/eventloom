import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'
export async function launch() {
  const executablePath = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((p) => p && existsSync(p))
  if (!executablePath) throw new Error('Set CHROME_PATH to an installed Chromium browser')
  return chromium.launch({ executablePath, headless: true })
}
