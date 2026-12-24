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

// Only return fixed labels. A product token is a self-description, not proof of identity.
const botNames = new Map([
  ['chatgpt-user', 'ChatGPT'],
  ['gptbot', 'GPTBot'],
  ['oai-searchbot', 'OAI-SearchBot'],
  ['claude-agent', 'Claude'],
  ['claude-user', 'Claude'],
  ['claude-searchbot', 'Claude Search'],
  ['claudebot', 'ClaudeBot'],
  ['perplexity-user', 'Perplexity'],
  ['perplexitybot', 'PerplexityBot'],
  ['mistralai-user', 'Mistral'],
  ['googlebot', 'Googlebot'],
  ['googlebot-image', 'Googlebot'],
  ['googlebot-video', 'Googlebot'],
  ['googleother', 'GoogleOther'],
  ['bingbot', 'Bingbot'],
  ['duckduckbot', 'DuckDuckBot'],
  ['duckassistbot', 'DuckAssist'],
  ['applebot', 'Applebot'],
  ['baiduspider', 'Baiduspider'],
  ['yandexbot', 'YandexBot'],
  ['amazonbot', 'Amazonbot'],
  ['amzn-searchbot', 'Amazon Search'],
  ['amzn-user', 'Amazon'],
  ['bytespider', 'Bytespider'],
  ['ccbot', 'CCBot'],
  ['facebookexternalhit', 'Facebook'],
  ['meta-externalagent', 'Meta'],
  ['meta-externalfetcher', 'Meta'],
  ['linkedinbot', 'LinkedIn'],
  ['twitterbot', 'Twitter'],
  ['slackbot', 'Slack'],
  ['slackbot-linkexpanding', 'Slack'],
  ['discordbot', 'Discord'],
  ['telegrambot', 'Telegram'],
]);

function botName(agent, verifiedBot) {
  let fallback = verifiedBot ? 'Bot' : null;
  // Match whole products, including tokens in browser compatibility comments.
  // Ignore URLs, phone brands like CUBOT and ordinary in-app browser names.
  for (const [, token] of agent.matchAll(/(?:^|[\s;(])([\w.-]+)(?=\/|[\s;)]|$)/g)) {
    const product = token.toLowerCase();
    const name = botNames.get(product);
    if (name) return name;
    if (product !== 'cubot' && /(?:bot|crawler|spider)$/.test(product)) fallback = 'Bot';
  }
  return fallback;
}

function deviceType(os, agent) {
  if (/\b(?:SmartTV|SMART-TV|Android TV|Watch|Xbox|PlayStation)\b/i.test(agent)) return null;
  if (os === 'iPadOS' || /\b(?:Tablet|Kindle|Silk)\b/i.test(agent)) return 'Tablet';
  if (os === 'iOS' || os === 'Windows Phone' || /\bMobile\b/i.test(agent)) return 'Mobile';
  if (os === 'Android') return 'Tablet';
  if (['Windows', 'macOS', 'Linux', 'ChromeOS'].includes(os)) return 'Desktop';
  return null;
}

export function platform(headers, verifiedBot = false) {
  const agent = (headers.get('User-Agent') || '').slice(0, 1024);
  const os = match(systems, agent);
  const browser = match(browsers, agent);
  const name = botName(agent, verifiedBot);
  return { os, browser, device: deviceType(os, agent), ...(name && { agent: name }) };
}
