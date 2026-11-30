import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const katex = fileURLToPath(new URL('../node_modules/katex/dist/', import.meta.url));
const runtime = fileURLToPath(new URL('../public/deck-math.js', import.meta.url));
export async function packageMath(output) {
  await fs.cp(katex, path.join(output,'vendor/katex'), {recursive:true});
  await fs.copyFile(runtime, path.join(output,'vendor/deck-math.js'));
  const file = path.join(output,'index.html');
  let html = await fs.readFile(file,'utf8');
  if (!html.includes('data-presentation-lab-math')) {
    const tags = '\n<link data-presentation-lab-math rel="stylesheet" href="vendor/katex/katex.min.css">\n<script defer src="vendor/katex/katex.min.js"></script>\n<script defer src="vendor/katex/contrib/auto-render.min.js"></script>\n<script defer src="vendor/deck-math.js"></script>\n';
    html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, tags + '</head>') : tags + html;
    await fs.writeFile(file,html);
  }
}
