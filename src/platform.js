// Only emit fixed family names. Never copy a header value, model or version.
// More specific browsers advertise Chrome and/or Safari compatibility too.
const browsers = [
  [/\b(?:Edg|EdgA|EdgiOS|Edge)\//i, 'Edge'],
  [/\b(?:Opera Mini|Opera Mobi|OPR|OPiOS|Opera)\//i, 'Opera'],
  [/\bSamsungBrowser\//i, 'Samsung Internet'],
  [/\bVivaldi\//i, 'Vivaldi'],
  [/\b(?:Firefox|FxiOS|Focus)\//i, 'Firefox'],
  [/\b(?:DuckDuckGo|Ddg)\//i, 'DuckDuckGo'],
  [/\b(?:MicroMessenger|FBAV|Instagram|wv\b)/i, 'In-app browser'],
  [/\bChromium\//i, 'Chromium'],
  [/\b(?:Chrome|CriOS|HeadlessChrome)\//i, 'Chrome'],
  [/\bVersion\/[^ ]+ .*\bSafari\//i, 'Safari'],
];
const systems = [
  [/\bWindows Phone\b/i, 'Windows Phone'],
  [/\biPad\b|Macintosh.*\bMobile\//i, 'iPadOS'],
  [/\b(?:iPhone|iPod)\b/i, 'iOS'],
  [/\bAndroid\b/i, 'Android'],
  [/\bCrOS\b/i, 'ChromeOS'],
  [/\bWindows\b/i, 'Windows'],
  [/\b(?:Macintosh|Mac OS X)\b/i, 'macOS'],
  [/\bLinux\b/i, 'Linux'],
];
const match = (patterns, value) => patterns.find(([pattern]) => pattern.test(value))?.[1] || null;

function deviceType(os, agent) {
  if (/\b(?:SmartTV|SMART-TV|Android TV|Watch|Xbox|PlayStation)\b/i.test(agent)) return null;
  if (os === 'iPadOS' || /\b(?:Tablet|Kindle|Silk)\b/i.test(agent)) return 'Tablet';
  if (os === 'iOS' || os === 'Windows Phone' || /\bMobile\b/i.test(agent)) return 'Mobile';
  if (os === 'Android') return 'Tablet';
  if (['Windows', 'macOS', 'Linux', 'ChromeOS'].includes(os)) return 'Desktop';
  return null;
}

export function platform(headers) {
  const agent = (headers.get('User-Agent') || '').slice(0, 1024);
  const os = match(systems, agent);
  const browser = match(browsers, agent);
  return { os, browser, device: deviceType(os, agent) };
}
