import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export function runPowerShell(script, input = '') {
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {windowsHide: true, stdio: ['pipe','pipe','pipe']});
    let out = ''; let err = '';
    const timer = setTimeout(() => {p.kill(); reject(new Error('مهلت عملیات ویندوز تمام شد.'));}, 15000);
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    p.on('error', e => {clearTimeout(timer); reject(e);});
    p.on('close', code => {clearTimeout(timer); code === 0 ? resolve(out.trim()) : reject(new Error('عملیات حفاظت اطلاعات ویندوز ناموفق بود.'));});
    p.stdin.on('error', () => {}); p.stdin.end(input);
  });
}
const prefix = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $raw=[Console]::In.ReadToEnd(); ";
export async function protect(text) {
  if (process.platform !== 'win32') throw new Error('ذخیرهٔ رمزها در این نسخه فقط روی ویندوز پشتیبانی می‌شود.');
  return runPowerShell(prefix + '$bytes=[Convert]::FromBase64String($raw); $enc=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([Convert]::ToBase64String($enc))', Buffer.from(text).toString('base64'));
}
export async function unprotect(text) {
  const encoded = await runPowerShell(prefix + '$bytes=[Convert]::FromBase64String($raw); $dec=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([Convert]::ToBase64String($dec))', text);
  return Buffer.from(encoded, 'base64').toString('utf8');
}
export async function writeJson(file, data) {
  await fs.mkdir(path.dirname(file), {recursive: true});
  const temp = file + '.tmp';
  await fs.writeFile(temp, JSON.stringify(data, null, 2), {mode: 0o600});
  await fs.rename(temp, file);
}
export class Vault {
  constructor(dir) {this.file = path.join(dir, 'credentials.dpapi'); this.values = {}; this.pending = Promise.resolve();}
  async load() {
    try {this.values = JSON.parse(await unprotect(await fs.readFile(this.file, 'utf8')));}
    catch (e) {if (e.code !== 'ENOENT') throw new Error('باز کردن مخزن کلیدها ناموفق بود؛ با همان حساب ویندوز اجرا کنید.');}
  }
  update(patch) {
    const job = this.pending.then(async () => {
      const next = {...this.values, ...patch};
      await fs.mkdir(path.dirname(this.file), {recursive: true});
      await fs.writeFile(this.file + '.tmp', await protect(JSON.stringify(next)), {mode: 0o600});
      await fs.rename(this.file + '.tmp', this.file); this.values = next;
    });
    this.pending = job.catch(() => {}); return job;
  }
  redact(value) {
    let text = typeof value === 'string' ? value : JSON.stringify(value);
    const sensitive = [this.values.telegramToken, this.values.apiKey, this.values.azureSpeechKey, this.values.googleClientSecret, this.values.gmail?.refreshToken, this.values.gmail?.accessToken];
    for (const secret of sensitive) if (secret) text = text.split(secret).join('[REDACTED]');
    return text;
  }
}
