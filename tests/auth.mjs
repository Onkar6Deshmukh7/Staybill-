import { readFileSync } from 'node:fs'
const key =
  process.env.ADMIN_KEY ||
  readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/^ADMIN_KEY=(.+)$/m)[1]
export const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }
