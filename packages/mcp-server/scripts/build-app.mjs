import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, '..');

async function main() {
  const res = await build({
    entryPoints: [resolve(pkgRoot, 'src/ui/app-client.ts')],
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    write: false,
  });

  const bundledJs = res.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Twiggy Genie MCP App</title>
<style>
  :root {
    --bg: var(--color-background-primary, oklch(97.5% 0.006 75));
    --card: var(--color-background-secondary, oklch(99.6% 0.002 75));
    --ink: var(--color-text-primary, oklch(20.5% 0.019 46));
    --muted: var(--color-text-secondary, oklch(47% 0.015 55));
    --border: var(--color-border-primary, oklch(89% 0.014 72));
    --accent: oklch(57.5% 0.165 36);
    --accent-hover: oklch(51% 0.175 36);
    --sage: oklch(46.5% 0.102 152);
    --crimson: oklch(52% 0.18 24);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 12px;
    background: var(--bg);
    color: var(--ink);
    font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
    font-size: 13px;
    line-height: 1.4;
  }
  .shell { display: flex; flex-direction: column; gap: 10px; }
  .section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .eyebrow { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: var(--muted); }
  .title { font-size: 15px; font-weight: 700; margin-top: 2px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; }
  .stack { display: flex; flex-direction: column; gap: 8px; }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 12px;
  }
  .dish-card { display: flex; flex-direction: column; justify-content: space-between; gap: 6px; }
  .dish-name { font-weight: 700; font-size: 13px; }
  .item-title { font-weight: 600; font-size: 12.5px; }
  .muted { color: var(--muted); font-size: 11.5px; }
  .price { font-family: ui-monospace, monospace; font-weight: 700; font-size: 13px; }
  .mono { font-family: ui-monospace, monospace; font-size: 11.5px; }
  .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .row-gap { display: flex; align-items: center; gap: 6px; }
  .card-foot { border-top: 1px solid var(--border); padding-top: 8px; margin-top: 4px; }
  .meta { display: flex; gap: 8px; font-size: 11px; color: var(--muted); }
  .idx-badge {
    display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center;
    border-radius: 999px; background: var(--ink); color: var(--bg); font-size: 10px; font-weight: 700;
  }
  .veg-box {
    display: inline-flex; width: 13px; height: 13px; align-items: center; justify-content: center;
    border-radius: 3px; border: 1.5px solid currentColor;
  }
  .veg-box i { width: 6px; height: 6px; border-radius: 999px; background: currentColor; display: block; }
  .dot-veg { color: var(--sage); }
  .dot-egg { color: oklch(60% 0.145 68); }
  .dot-nonveg { color: var(--crimson); }
  .pill { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 999px; }
  .pill-sage { background: color-mix(in oklch, var(--sage) 15%, transparent); color: var(--sage); }
  .item-row { padding: 6px 0; border-top: 1px solid var(--border); }
  .summary-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 12px;
  }
  .total-line { font-weight: 700; margin-top: 2px; }
  .btn {
    border: 0; border-radius: 10px; padding: 6px 12px; font-size: 11.5px; font-weight: 600;
    cursor: pointer; transition: opacity 150ms ease;
  }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-accent { background: var(--accent); color: #fff; }
  .btn-accent:hover:not(:disabled) { background: var(--accent-hover); }
  .btn-sage { background: var(--sage); color: #fff; }
  .btn-danger { background: color-mix(in oklch, var(--crimson) 15%, transparent); color: var(--crimson); }
  .btn-ghost { background: transparent; border: 1px solid var(--border); color: var(--ink); }
  .btn-qty { padding: 2px 8px; border: 1px solid var(--border); background: var(--bg); color: var(--ink); }
  .btn-full { width: 100%; padding: 9px 14px; }
  .empty { text-align: center; padding: 20px; color: var(--muted); border: 1px dashed var(--border); border-radius: 14px; }
  .banner { padding: 8px 12px; border-radius: 10px; font-size: 12px; font-weight: 600; }
  .banner-ok { background: color-mix(in oklch, var(--sage) 14%, transparent); color: var(--sage); }
  .banner-err { background: color-mix(in oklch, var(--crimson) 14%, transparent); color: var(--crimson); }
  .stages { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; text-align: center; }
  .stage { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 10px; color: var(--muted); text-transform: capitalize; }
  .stage-dot {
    width: 22px; height: 22px; border-radius: 999px; border: 1px solid var(--border);
    display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 10px;
  }
  .stage-done .stage-dot { background: var(--sage); border-color: var(--sage); color: #fff; }
  .stage-done { color: var(--ink); font-weight: 600; }
</style>
</head>
<body>
<div id="app"></div>
<script>${bundledJs}</script>
</body>
</html>`;

  const outPath = resolve(pkgRoot, 'src/ui/genie-app-html.generated.ts');
  writeFileSync(
    outPath,
    `// Auto-generated by scripts/build-app.mjs — single-file SEP-1865 MCP App HTML\nexport const GENIE_APP_HTML = ${JSON.stringify(html)};\n`,
    'utf8',
  );
  console.log(`Built SEP-1865 MCP App HTML (${(html.length / 1024).toFixed(1)} KiB) -> ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
