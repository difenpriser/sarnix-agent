import path from 'node:path';
import fs from 'node:fs/promises';

export const SCOPES = {
  filesRead: 'خواندن فایل‌ها و ارسال محتوای موردنیاز به مدل',
  filesWrite: 'ساخت و ویرایش فایل‌ها',
  shell: 'اجرای PowerShell با تمام اختیارات حساب ویندوز',
  open: 'باز کردن برنامه و لینک',
  desktopRead: 'خواندن پنجره‌ها و عناصر رابط؛ ارسال متن و تصویر پنجرهٔ انتخابی به مدل',
  desktopControl: 'کنترل رابط برنامه‌ها: کلیک، تایپ و پیمایش؛ اقدام نهایی با تأیید جداگانه',
  gmailRead: 'خواندن Gmail و ارسال محتوای موردنیاز به مدل',
  gmailDraft: 'ساخت پیش‌نویس در Gmail',
  gmailSend: 'ارسال ایمیل از Gmail'
};
export const DEFAULT_PERMISSIONS = Object.fromEntries(Object.keys(SCOPES).map(k => [k, k === 'gmailSend' || k === 'shell' ? 'deny' : 'ask']));
export function validatePermissions(input) {
  const output = {};
  for (const k of Object.keys(SCOPES)) {
    if (!['deny', 'ask', 'allow'].includes(input?.[k])) throw new Error('سطح دسترسی نامعتبر است: ' + k);
    output[k] = input[k];
  }
  return output;
}
export function isInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
// Resolve the closest existing ancestor too, so junctions and symlinks cannot leave the workspace.
export async function canonical(target) {
  const tail = []; let current = path.resolve(target);
  while (true) {
    try { return path.join(await fs.realpath(current), ...tail.reverse()); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      const parent = path.dirname(current);
      if (parent === current) throw e;
      tail.push(path.basename(current)); current = parent;
    }
  }
}
export async function checkedPath(input, config, privateDir) {
  if (typeof input !== 'string' || !input || input.includes('\0')) throw new Error('مسیر معتبر نیست.');
  const root = await canonical(config.workspace);
  const resolved = await canonical(path.resolve(root, input));
  if (privateDir && isInside(await canonical(privateDir), resolved)) throw new Error('پوشهٔ تنظیمات خصوصی قابل دسترسی نیست.');
  if (!config.allFiles && !isInside(root, resolved)) throw new Error('مسیر خارج از پوشهٔ مجاز پروژه است.');
  return resolved;
}
