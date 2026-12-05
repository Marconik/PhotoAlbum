import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';

const here = path => new URL(path, import.meta.url);
const read = path => readFile(here(path), 'utf8');
const [template, style, renderer, metadata, zip, app, logos, sample] = await Promise.all([
  read('src/index.html'), read('src/style.css'), read('src/render.js'), read('src/metadata.js'),
  read('src/zip.js'), read('src/app.js'), read('src/logos.js'), readFile(here('src/sample.jpg')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }),
]);
const assetFiles = (await readdir(here('src/logos/'))).filter(name => /\.(svg|png)$/.test(name)).sort();
const assets = Object.fromEntries(await Promise.all(assetFiles.map(async file => {
  const [name, extension] = file.split('.');
  let asset = await readFile(here(`src/logos/${file}`));
  if (extension === 'svg') {
    const normalized = asset.toString('utf8').replace(/^[\s\S]*?(?=<svg\b)/, '').replace(/<svg\b[^>]*>/, root => {
      const width = Number.parseFloat(root.match(/\swidth="([^"]+)"/)?.[1]);
      const height = Number.parseFloat(root.match(/\sheight="([^"]+)"/)?.[1]);
      const viewBox = root.match(/\sviewBox="([^"]+)"/)?.[1] || `0 0 ${width} ${height}`;
      const [, , w, h] = viewBox.trim().split(/[,\s]+/).map(Number);
      if (!(w > 0 && h > 0)) throw new Error(`Invalid viewBox: ${file}`);
      const scale = 1200 / Math.max(w, h);
      return root.replace(/\s(?:width|height|viewBox)="[^"]+"/g, '').slice(0, -1)
        + ` viewBox="${viewBox}" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}">`;
    });
    asset = Buffer.from(normalized);
  }
  const type = extension === 'svg' ? 'image/svg+xml' : 'image/png';
  return [name, `data:${type};base64,${asset.toString('base64')}`];
})));
const sampleUrl = sample ? `data:image/jpeg;base64,${sample.toString('base64')}` : '';
const script = [renderer, metadata, zip, logos.replace('/* BRAND_ASSETS */ {}', JSON.stringify(assets)),
  app.replace('__SAMPLE__', sampleUrl)].join('\n');
const html = template.replace('<!-- STYLE -->', () => `<style>\n${style}</style>`)
  .replace('<!-- SCRIPT -->', () => `<script>\n${script}</script>`);
await mkdir(here('dist/'), { recursive: true });
await writeFile(here('dist/index.html'), html);
console.log('Built dist/index.html');
