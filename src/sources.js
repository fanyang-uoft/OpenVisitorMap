// The report, feed and filters share one allowlist.
// Only explicitly listed suffixes match arbitrary subdomains.
const groups = new Map();
const aliases = new Map();
const suffixes = new Map();
function group(name, domains, includeSubdomains = false) {
  const key = domains[0];
  groups.set(key, { name, domains, includeSubdomains });
  for (const domain of domains) {
    aliases.set(domain, key);
    if (includeSubdomains) suffixes.set(domain, key);
  }
}

// Do not fold unrelated Google services (e.g. mail or docs) into search.
const google = (
  'com ca co.uk com.au de fr it es nl ch co.jp co.kr com.hk com.tw com.sg co.in co.nz ' +
  'com.br com.mx com.tr com.ar com.my com.ph co.id co.th co.za co.il com.vn ae ' +
  'ie at be dk se fi no pt pl cz gr ru hu ro cl co.ve com.co com.pe com.pk com.sa'
)
  .split(' ')
  .map((suffix) => 'google.' + suffix);
group(
  'Google Scholar',
  google.map((domain) => 'scholar.' + domain),
);
group('Google', google);
group('Bing', ['bing.com', 'cn.bing.com', 'global.bing.com']);
group('DuckDuckGo', ['duckduckgo.com', 'html.duckduckgo.com', 'lite.duckduckgo.com']);
group('Baidu', ['baidu.com', 'm.baidu.com']);
group('Baidu Scholar', ['xueshu.baidu.com']);
group('Yahoo Search', ['search.yahoo.com', 'search.yahoo.co.jp']);
group('Brave Search', ['search.brave.com']);
group('Yandex', ['yandex.com', 'yandex.ru']);
group('ChatGPT', ['chatgpt.com', 'chat.openai.com']);
group('Perplexity', ['perplexity.ai']);
group('Claude', ['claude.ai']);
group('Gemini', ['gemini.google.com']);
group('Google Docs', ['docs.google.com']);
group('Gmail', ['mail.google.com']);

group('ResearchGate', ['researchgate.net'], true);
group('Semantic Scholar', ['semanticscholar.org'], true);
group('arXiv', ['arxiv.org', 'export.arxiv.org', 'ar5iv.labs.arxiv.org']);
group('OpenReview', ['openreview.net']);
group('ORCID', ['orcid.org']);
group('DBLP', ['dblp.org', 'dblp.uni-trier.de']);
group('PubMed', ['pubmed.ncbi.nlm.nih.gov']);
group('PubMed Central', ['pmc.ncbi.nlm.nih.gov']);
group('IEEE Xplore', ['ieeexplore.ieee.org']);
group('ACM Digital Library', ['dl.acm.org']);
group('ScienceDirect', ['sciencedirect.com']);
group('Springer Nature Link', ['link.springer.com']);
group('Nature', ['nature.com']);
group('Scopus', ['scopus.com']);
group('Web of Science', ['webofscience.com']);
group('Academia.edu', ['academia.edu'], true);
group('SSRN', ['ssrn.com', 'papers.ssrn.com']);
group('DOI', ['doi.org', 'dx.doi.org']);
group('OpenAlex', ['openalex.org']);
group('ACL Anthology', ['aclanthology.org']);
group('CSRankings', ['csrankings.org']);

group('GitHub', ['github.com', 'gist.github.com']);
group('LinkedIn', ['linkedin.com', 'lnkd.in'], true);
group('X', ['x.com', 'twitter.com', 't.co', 'mobile.twitter.com']);
group('Facebook', ['facebook.com', 'fb.me'], true);
group('Instagram', ['instagram.com', 'l.instagram.com']);
group('Reddit', ['reddit.com', 'redd.it'], true);
group('YouTube', ['youtube.com', 'm.youtube.com', 'youtu.be']);
group('Zhihu', ['zhihu.com'], true);
group('WeChat', ['mp.weixin.qq.com', 'weixin.qq.com']);
group('Bluesky', ['bsky.app']);
group('Hacker News', ['news.ycombinator.com']);

// Reloads and history navigation never reuse a source.
export function sourceKey(host, navigation = 'navigate') {
  if (!host || navigation !== 'navigate') return null;
  if (aliases.has(host)) return aliases.get(host);
  for (const [domain, key] of suffixes) {
    if (host.endsWith('.' + domain)) return key;
  }
  return host;
}

export function sourceLabel(key) {
  if (!key) return '';
  if (key === 'cv') return 'CV';
  return groups.get(sourceKey(key))?.name || key;
}

export function restrictSource(key, conditions, values) {
  conditions.push("navigation = 'navigate'");
  const group = groups.get(key);
  if (!group) {
    conditions.push('referrer = ?');
    values.push(key);
    return;
  }
  const { domains, includeSubdomains } = group;
  const alternatives = ['referrer IN (' + domains.map(() => '?').join(',') + ')'];
  values.push(...domains);
  if (includeSubdomains) {
    for (const domain of domains) {
      alternatives.push('referrer LIKE ?');
      values.push('%.' + domain);
    }
  }
  conditions.push('(' + alternatives.join(' OR ') + ')');
}
