const brandAssets = /* BRAND_ASSETS */ {};

const cameraBrands = [
  ['apple', /^(?:apple\b|iphone\b|苹果)/i, /^iphone\b/i],
  ['huawei', /^(?:huawei\b|华为|華為)/i, /^huawei\b/i],
  ['canon', /^(?:canon\b|佳能|キヤノン)/i, /^(?:canon\b|eos\b|powershot\b)/i],
  ['sony', /^(?:sony\b|索尼|ソニー)/i, /^(?:sony\b|ilc[ae]-|nex-)/i],
  ['nikon', /^(?:nikon\b|尼康|ニコン)/i, /^nikon\b/i],
  ['fujifilm', /^(?:fuji(?:film)?\b|富士|フジフイルム|富士フイルム)/i, /^(?:fujifilm\b|gfx\b|x-(?:[tehps]\d|pro\d)|x100)/i],
  ['dji', /^(?:dji\b|大疆)/i, /^(?:dji\b|osmo\b)/i],
  ['hasselblad', /^(?:hasselblad\b|哈苏|哈蘇)/i, /^(?:hasselblad\b|x[12]d\b|907x\b)/i],
  ['leica', /^(?:leica\b|徕卡|徠卡)/i, /^leica\b/i],
];

function cameraBrand(meta) {
  const make = String(meta.make || '').normalize('NFKC').trim();
  const model = String(meta.model || '').normalize('NFKC').trim();
  const fromMake = cameraBrands.find(([, pattern]) => pattern.test(make))?.[0];
  if (fromMake === 'apple' && /^(?:ipad|ipod|mac)/i.test(model)) return '';
  if (fromMake || make) return fromMake || '';
  return cameraBrands.find(([, , pattern]) => pattern.test(model))?.[0] || '';
}
