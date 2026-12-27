import {randomBytes} from 'node:crypto'
import {readFileSync,existsSync,writeFileSync} from 'node:fs'
const file = new URL('.env', import.meta.url)
const env = existsSync(file) ? readFileSync(file, 'utf8') : ''
if (!/^ADMIN_KEY=.{32,}$/m.test(env)) {
  writeFileSync(file, env.replace(/^ADMIN_KEY=.*$/gm, '') + '\nADMIN_KEY=' + randomBytes(32).toString('hex') + '\n', {mode:0o600})
}
console.log('Sign in with the ADMIN_KEY in the local .env file. Keep it private.')
