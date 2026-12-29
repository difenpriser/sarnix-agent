export function normalizeBase(input) {
  const u = new URL(input);
  if (u.username || u.password || u.search || u.hash) throw new Error('آدرس API باید بدون نام کاربری، پارامتر و # باشد.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(u.hostname))) throw new Error('سرویس API باید HTTPS باشد.');
  return u.href.replace(/\/+$/, '');
}
export async function completion(config, key, messages, tools, signal) {
  if (!key) throw new Error('ابتدا کلید API ساینو را در تنظیمات ذخیره کنید.');
  const body = {model: config.model, messages, stream: false};
  if (tools?.length) {body.tools = tools; body.tool_choice = 'auto';}
  const response = await fetch(normalizeBase(config.baseUrl) + '/chat/completions', {
    method: 'POST', headers: {'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json'},
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(120000)])
  });
  if (!response.ok) {
    // Provider bodies can contain request credentials or content; never echo them to the UI.
    throw new Error(`خطای API (${response.status}). اعتبار، نام مدل و پشتیبانی مدل از tools را بررسی کنید؛ برای مشاهدهٔ تصویری پنجره، مدل باید ورودی تصویر هم بپذیرد.`);
  }
  const data = await response.json(); const message = data.choices?.[0]?.message;
  if (!message || message.role !== 'assistant') throw new Error('قالب پاسخ API سازگار نیست.');
  return message;
}
